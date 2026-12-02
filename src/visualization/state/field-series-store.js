/*
 * Copyright (c) 2026 Terry Packer.
 *
 * Licensed under the Apache License, Version 2.0 (the "License");
 * you may not use this file except in compliance with the License.
 * You may obtain a copy of the License at
 *
 *     http://www.apache.org/licenses/LICENSE-2.0
 */

import { get } from '../../finance/monte-carlo/mc-param-paths.js';
import { keptByRewind } from '../../simulation-framework/bus-messages.js';

/**
 * Path-keyed time-series store for the state-panel field history modal.
 *
 * Live buffers (appended from EXECUTION_END events) carry full simulation
 * resolution. A path with no live buffer is backfilled from the sim's undo log when
 * it has one — one point per event date, read from the log's before-images (design
 * 139 Q3) — and otherwise from SimulationHistory checkpoints, at snapshot granularity,
 * flagged backfilled: true (D2).
 *
 * Injected into StatePanelView via the `fieldSeriesStore` setter.
 * The undo log and SimulationHistory are injected via the `undoLog` and
 * `simulationHistory` setters.
 */
export class FieldSeriesStore {
  constructor() {
    this._buffers = new Map(); // path → [{date,value}]
    this._simHistory = null;
    this._undoLog = null;
  }

  /** Inject the active sim's undo log (null when it is off) after buildSim(). */
  set undoLog(log) {
    this._undoLog = log ?? null;
  }

  /** Inject the active SimulationHistory after buildSim(). */
  set simulationHistory(h) {
    this._simHistory = h ?? null;
  }

  /**
   * Append a live data point for a path (full simulation resolution).
   * No-op for non-finite values. Unbounded: the *count* of buffered paths is
   * bounded by the active set (design 31 / R10.2), so per-series length need not be.
   */
  /**
   * @param {string} path
   * @param {*} date
   * @param {*} value  ignored unless a finite number
   * @param {number} [n] the sim's event count at the event that made the point, so a
   *   rewind keeps exactly the points of events still done (`rewound`)
   */
  append(path, date, value, n) {
    if (typeof value !== 'number' || !isFinite(value)) return;
    if (!this._buffers.has(path)) this._buffers.set(path, []);
    const p = { date: new Date(date), value };
    if (n !== undefined) p.n = n;
    this._buffers.get(path).push(p);
  }

  /**
   * Get the live buffer for a path, or null if not yet buffered.
   */
  get(path) {
    return this._buffers.get(path) ?? null;
  }

  /**
   * Backfill a path from SimulationHistory snapshots at snapshot granularity.
   * Each point carries backfilled: true so the UI can show the coarser
   * resolution affordance (D2).
   *
   * @returns {{ date: Date, value: number, backfilled: true }[]} — empty if no history available
   */
  backfill(path) {
    if (this._undoLog?.length > 0) {
      return this._undoLog.seriesOf(path, get)
        .filter(p => typeof p.value === 'number' && isFinite(p.value))
        .map(p => ({ date: p.date, value: p.value, backfilled: true }));
    }
    if (!this._simHistory) return [];
    const series = [];
    for (const snap of this._simHistory.snapshots) {
      const value = get(snap.state, path);
      if (typeof value === 'number' && isFinite(value)) {
        series.push({ date: new Date(snap.date), value, backfilled: true });
      }
    }
    return series;
  }

  /**
   * Return the best available history for a path:
   *   - live buffer if it has data (full resolution, backfilled: false)
   *   - snapshot backfill otherwise (coarse resolution, backfilled: true)
   *
   * @returns {{ series: {date,value}[], backfilled: boolean }}
   */
  getOrBackfill(path) {
    const live = this.get(path);
    if (live && live.length > 0) return { series: live, backfilled: false };
    // The log gives every event date, as fine as a live buffer: not a coarse series.
    if (this._undoLog?.length > 0) return { series: this.backfill(path), backfilled: false };
    const series = this.backfill(path);
    return { series, backfilled: series.length > 0 };
  }

  /**
   * Drop the live points after `date`: the sim was stepped back to it (design 139 §5).
   * @param {Date|number|string} date
   */
  truncateTo(date) {
    const t = new Date(date).getTime();
    for (const buf of this._buffers.values()) {
      let n = buf.length;
      while (n > 0 && buf[n - 1].date.getTime() > t) n--;
      buf.length = n;
    }
  }

  /**
   * The sim was rewound (SIM_REWOUND): keep the points of events still done, by event
   * count (`keptByRewind`). A reset (eventCount 0) empties the buffers; a step back
   * among events that share a date drops exactly the undone ones (#818).
   * @param {{date: *, eventCount?: number|null}} msg
   */
  rewound(msg) {
    for (const buf of this._buffers.values()) {
      let w = 0;
      for (const p of buf) if (keptByRewind(msg, p.n, p.date.getTime())) buf[w++] = p;
      buf.length = w;
    }
  }

  /** Clear all live buffers (call on rewind/replay). */
  clear() {
    this._buffers.clear();
  }
}

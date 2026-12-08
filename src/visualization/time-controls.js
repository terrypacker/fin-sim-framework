/*
 * Copyright (c) 2026 Terry Packer.
 *
 * Licensed under the Apache License, Version 2.0 (the "License");
 * you may not use this file except in compliance with the License.
 * You may obtain a copy of the License at
 *
 *     http://www.apache.org/licenses/LICENSE-2.0
 */

import { BaseComponent }              from './components/base-component.js';
import { PlaybackProgressComponent } from './simulation/playback-progress-component.js';
import { APP_EVENTS }                from './app-display-settings.js';

export class TimeControls extends BaseComponent {
  constructor({ scenario, timelineView, chartView, timeLabel, timeSlider, displaySettings, appBus, onReset }) {
    super();
    this.scenario = scenario;
    this._appBus         = appBus ?? null;
    this.timelineView = timelineView;
    this.chartView = chartView;
    this.timeLabel = timeLabel;
    this.timeSlider = timeSlider;
    this.formatDate = displaySettings?.formatDate ?? (d => d.toDateString());
    this.displayCurrency = displaySettings?.displayCurrency ?? 'USD';
    this.onReset = onReset ?? null;
    // Stack of fractional positions (0–1) visited by stepForward(),
    // so stepBack() can return to exactly the previous event's position.
    this._stepHistory = [];

    this._progress = new PlaybackProgressComponent({
      scenario:        this.scenario,
      timeSlider:      this.timeSlider,
      timeLabel:       this.timeLabel,
      displaySettings: displaySettings,
      appBus,
    });
    this._registerChild(this._progress);

    if (appBus) {
      this.onCleanup(appBus.subscribe(APP_EVENTS.DISPLAY_SETTINGS_CHANGED, ({ formatDate, currency }) => {
        this.formatDate = formatDate;
        this.displayCurrency = currency;
        const current = this.scenario?.sim?.currentDate;
        if (current) this.timeLabel.textContent = formatDate(current);
      }));
    }
  }

  stepForward() {
    const next = this.scenario.sim.queue.peek();
    if (!next || next.date > this.scenario.simEnd) return null;
    const pct = Math.min(1,
        (next.date.getTime() - this.scenario.simStart.getTime()) /
        (this.scenario.simEnd.getTime() - this.scenario.simStart.getTime())
    );
    this._stepHistory.push(pct);
    this.timeSlider.value = Math.round(pct * 100);
    return this.stepTo(pct);
  }

  /**
   * Step back to exactly where the previous stepForward() landed.
   * If no stepForward() history exists (e.g. arrived here via play or the
   * slider), steps back to the previous event's date: from the undo log when the sim
   * keeps one, else by scanning the history checkpoints.
   */
  stepBack() {
    // Paused inside an event: one reducer back (design 139 Q1), by undoing the half-run
    // event and running it again to the pause before the reducer that ran last.
    const sim = this.scenario.sim;
    if (sim.undoLog && sim.control?.pendingExecution) {
      sim.stepBackReducer();
      this.timelineView?.update();
      this.timeLabel.textContent = this.formatDate(sim.currentDate);
      this.onReset?.(sim.currentDate, sim.state);
      return sim.currentDate;
    }

    if (this._stepHistory.length > 0) {
      this._stepHistory.pop();  // discard current position
      const prev = this._stepHistory[this._stepHistory.length - 1] ?? 0;
      this.timeSlider.value = Math.round(prev * 100);
      return this._doRewindTo(prev);
    }

    // No step-forward history — find the previous event date.
    const currentDate = this.scenario.sim.currentDate;
    const log         = this.scenario.sim.undoLog;
    const marks       = log ? log.records.map(r => r.event) : this.scenario.sim.history.snapshots;
    let prevDate = null;
    for (let i = marks.length - 1; i >= 0; i--) {
      if (marks[i].date < currentDate) {
        prevDate = marks[i].date;
        break;
      }
    }
    // With the log, the oldest record's start is as far back as it reaches (an edit
    // clears it, design 139 Q4): step back stops there rather than replaying.
    if (log && !prevDate) prevDate = log.records[0]?.date ?? currentDate;

    const pct = prevDate
      ? Math.max(0, (prevDate.getTime() - this.scenario.simStart.getTime()) /
          (this.scenario.simEnd.getTime() - this.scenario.simStart.getTime()))
      : 0;

    this.timeSlider.value = Math.round(pct * 100);
    return this._doRewindTo(pct);
  }

  /**
   * True reset: restore the simulation to its pristine pre-run state.
   * Unlike rewindTo(0), this does NOT call stepTo() — the event queue is
   * left intact at simStart so the next stepForward()/play() starts fresh.
   */
  reset() {
    this._stepHistory = [];

    // Per-run state kept outside the sim (the graph's execution layer) clears itself on this.
    this._appBus?.publish({ type: APP_EVENTS.SIM_RESET, date: this.scenario.simStart });
    this.chartView?.resetHistory();
    this.scenario.sim.journal.reset();
    this.scenario.sim.history.resetForReplay();
    this.timelineView?.reset();
    this.scenario.sim.rewindToStart();

    const ctrl = this.scenario.sim.control;
    if (ctrl) {
      ctrl.breakpointsEnabled = true;
      ctrl.pendingExecution = null;
      ctrl.paused = false;
    }

    this.timeSlider.value = 0;
    this.timeLabel.textContent = this.formatDate(this.scenario.simStart);
    this.onReset?.(this.scenario.simStart, this.scenario.sim.state);
  }


  /** Called by the app when playback starts so step-back uses snapshot scanning. */
  clearStepHistory() {
    this._stepHistory = [];
  }

  stepTo(pct) {
    const targetTime = new Date(
        this.scenario.simStart.getTime() +
        pct * (this.scenario.simEnd.getTime() - this.scenario.simStart.getTime())
    );
    this.scenario.sim.stepTo(targetTime);
    this.timelineView?.update();
    this.timeLabel.textContent = this.formatDate(targetTime);
    return targetTime;
  }

  /**
   * Step the live sim forward to a specific date (forward-only, like stepTo).
   * Used by the MPC cockpit's Advance so the real clock + all panels move in
   * lockstep with the cockpit (design 39 Step 5a). Clamped to [simStart, simEnd].
   */
  stepToDate(date) {
    const start = this.scenario.simStart.getTime();
    const end   = this.scenario.simEnd.getTime();
    if (end <= start) return this.scenario.sim.currentDate;
    const t = Math.max(start, Math.min(end, new Date(date).getTime()));
    return this.stepTo((t - start) / (end - start));
  }

  rewindTo(pct) {
    // Manual slider/timeline rewind clears the stepForward history since the
    // user is now navigating freely, not stepping event-by-event.
    this._stepHistory = [];
    return this._doRewindTo(pct);
  }

  _doRewindTo(pct) {
    if (this.scenario.sim.undoLog) return this._undoTo(pct);
    this.chartView?.resetHistory();
    // Journal entries are not part of the snapshot; clear them (and the seq counter
    // and per-day snapshots, #810) so replay doesn't accumulate duplicates on top of
    // the original run.
    this.scenario.sim.journal.reset();
    // Reset the action graph and ID counter so replay produces clean nodes.
    this.scenario.sim.history.resetForReplay();
    this.timelineView?.reset();
    this.scenario.sim.rewindToStart();

    // Disable breakpoints during replay so they don't halt the rewind.
    const ctrl = this.scenario.sim.control;
    if (ctrl) {
      ctrl.breakpointsEnabled = false;
      ctrl.pendingExecution = null; // mid-event state is invalid after a rewind
      ctrl.paused = false;
    }
    const t = this.stepTo(pct);  // stepTo calls timelineView.update()
    if (ctrl) {
      ctrl.breakpointsEnabled = true;
      ctrl.paused = false;
    }
    return t;
  }

  /**
   * Move to `pct` by the undo log (design 139): back by undoing the events after it, or
   * forward by running to it. No replay from the start, so a step back costs the
   * re-render. The stores that accumulate per event (chart, field series, the execution
   * graph's views) cut themselves back on the SIM_REWOUND the sim publishes; the
   * timeline re-reads the shortened journal; `onReset` repaints the state panel and the
   * dashboard cards.
   *
   * Never further back than the log reaches: an edit clears it (Q4), so the oldest
   * record's start is a floor.
   */
  _undoTo(pct) {
    const sim    = this.scenario.sim;
    const log    = sim.undoLog;
    const start  = this.scenario.simStart.getTime();
    const span   = this.scenario.simEnd.getTime() - start;
    let target   = new Date(start + pct * span);
    const floor  = log.records[0]?.date ?? log.current?.date ?? sim.currentDate;
    if (target < floor) target = new Date(floor);

    if (target < sim.currentDate || sim.control?.pendingExecution) {
      sim.undoTo(target);
      this.timelineView?.update();
      this.timeLabel.textContent = this.formatDate(target);
      this.timeSlider.value = Math.round(((target.getTime() - start) / span) * 100);
      this.onReset?.(target, sim.state);
      return target;
    }

    // Forward: run to it, with breakpoints off as a replay had them.
    const ctrl = sim.control;
    if (ctrl) ctrl.breakpointsEnabled = false;
    try {
      return this.stepTo(pct);
    } finally {
      if (ctrl) { ctrl.breakpointsEnabled = true; ctrl.paused = false; }
    }
  }

  /**
   * Wire the playback-progress component to the simulation bus.
   * Call once per scenario after scenario.buildSim().
   */
  wireSimBus(simBus) {
    this._progress.wireSimBus(simBus);
  }

  /**
   * Update the slider and label to reflect the current date.
   * Delegates to PlaybackProgressComponent so updates are coalesced via
   * scheduleRender and respect the active render-throttle setting.
   */
  onDateChanged(date) {
    this._progress.update(date);
  }

  /** Cascade render throttle to the progress component. */
  setRenderThrottle(ms) {
    this._progress.setRenderThrottle(ms);
  }

}

/*
 * Copyright (c) 2026 Terry Packer.
 *
 * Licensed under the Apache License, Version 2.0 (the "License");
 * you may not use this file except in compliance with the License.
 * You may obtain a copy of the License at
 *
 *     http://www.apache.org/licenses/LICENSE-2.0
 */

import { deepClone } from './state-utils.js';

/**
 * The event-level undo log (design 139 §4).
 *
 * One record per event, opened just before the event leaves the queue and closed at the
 * end of `execute()`. A record holds what the event changed and the value it had before:
 *
 * - **state**: for each top-level key the event changed, its value at event start. A
 *   copy-on-write key keeps the old reference, which nothing writes into once replaced.
 *   A record that a reducer may write IN PLACE is copied one level deep before the first
 *   such reducer runs in the event (`beforeInPlace`), and undo writes that copy back into
 *   the ORIGINAL object, so identities survive. A reference is never trusted for a record
 *   that was written in place and then replaced in the same event (design 139 §2.4 trap 2).
 *   `metrics` is copied before derived metrics write it in place (trap 1).
 * - **engine**: the clock, the RNG cursor, `nextEventInstanceId`, the execution counters
 *   (first touch of each `_executionCounts` / `unreducedActionTypes` entry), the queue
 *   operations, the journal and history positions, the sampler's position, and the
 *   execution graph's (its pending SCHEDULES edges at once; its nodes once per rewind,
 *   in `trimObservers`).
 *
 * Stores outside the engine (chart, field series, watch capture, timeline) cut
 * themselves back on the SIM_REWOUND message the sim publishes (design 139 §5).
 *
 * `verify` (UNDO_VERIFY=on) checks every record as it closes, without undoing anything:
 * it rebuilds the event-start state and queue from the record and compares them,
 * byte for byte, with what they were. A mismatch names the event and the keys, which is
 * how a write outside the log is found (design 139 §7).
 */
export class UndoLog {
  /**
   * @param {import('./simulation.js').Simulation} sim
   * @param {{ verify?: boolean }} [opts]
   */
  constructor(sim, { verify = false } = {}) {
    this._sim    = sim;
    this.verify  = verify;
    /** Closed records, oldest first. */
    this.records = [];
    /** The record of the event in progress (open from the pop to the end of execute). */
    this.current = null;
    /** Sampler position taken before stepTo's year-boundary sampling for `event`. */
    this._preSample = null;
    /** Execution-graph node count to trim back to, once per rewind. */
    this._graphTo = Infinity;
  }

  /** Number of undoable events, counting one in progress. */
  get length() { return this.records.length + (this.current ? 1 : 0); }

  /** The newest undoable event (in progress or closed), or null. */
  newestEvent() {
    return this.current?.event ?? this.records.at(-1)?.event ?? null;
  }

  /** Forget everything: a workbench edit, or a rewind to the start (design 139 Q4). */
  clear() {
    this.records.length = 0;
    this.current = null;
    this._preSample = null;
    this._graphTo = Infinity;
  }

  /**
   * stepTo is about to file the year-boundary samples due before `event`. Take the
   * sampler's position first, so the record undoes them with the event.
   */
  markSamples(event) {
    if (this._preSample?.event !== event) this._preSample = { event, pos: this._samplePos() };
  }

  _samplePos() {
    const sim = this._sim;
    const n = sim._samples.length;
    // A year-boundary upsert only ever rewrites the last record (years ascend).
    return { len: n, last: n > 0 ? sim._samples[n - 1] : undefined, since: sim._eventsSinceSample };
  }

  // ── recording ──────────────────────────────────────────────────────────────

  /**
   * Open a record for `event`, which is about to leave the queue.
   * @param {object} event the queued item, with its instanceId
   */
  begin(event) {
    if (this.current) this.end();
    const sim   = this._sim;
    const state = sim.state;
    const keys  = Object.keys(state);
    this.current = {
      event,
      stateObj:    state,
      keys,
      refs:        Object.values(state),
      copies:      null,               // index → one-level copy, at first in-place write
      metricsCopy: undefined,          // deep copy of state.metrics before derived metrics
      date:        sim.currentDate,
      rngState:    sim.rngState,
      nextId:      sim.nextEventInstanceId,
      counters:    [sim.eventExecutions, sim.handlerExecutions, sim.actionExecutions, sim.reducerExecutions],
      execCounts:  new Map(),          // nodeId → value before the event (undefined = absent)
      unreduced:   null,               // type → value before the event
      scheduled:   [],                 // instanceIds pushed during the event
      removed:     [],                 // queued items removed during the event (not the event itself)
      journalLen:  sim.journal.journal.length,
      journalSeq:  sim.journal._seq,
      eventCounter: sim.history.eventCounter,
      checkpoints:  sim.history.snapshots.length,
      samples:     this._preSample?.event === event ? this._preSample.pos : this._samplePos(),
      graphNodes:  sim.executionGraph ? sim.executionGraph.graph.nodes.size : 0,
      pending:     sim.graphRecorder?._pendingSchedules ?? null,
      pendingLen:  sim.graphRecorder?._pendingSchedules.length ?? 0,
      // filled by end()
      before:      null,               // [key, value, fields|null, ...] triples
      keyOrder:    null,
      verifyState: this.verify ? JSON.stringify(state) : null,
      verifyQueue: this.verify ? _queueJson([...sim.queue.data]) : null,
    };
    this._preSample = null;
  }

  /** A newly scheduled event's id. */
  noteScheduled(instanceId) {
    if (this.current) this.current.scheduled.push(instanceId);
  }

  /** Queued items about to be removed (unschedule, the terminal tax flush). */
  noteRemoved(items) {
    if (this.current) for (const it of items) this.current.removed.push(it);
  }

  /** `_executionCounts.get(nodeId)` before its first change in this event. */
  noteExecCount(nodeId) {
    const rec = this.current;
    if (rec && !rec.execCounts.has(nodeId)) rec.execCounts.set(nodeId, this._sim._executionCounts.get(nodeId));
  }

  /** `unreducedActionTypes.get(type)` before its first change in this event. */
  noteUnreduced(type) {
    const rec = this.current;
    if (!rec) return;
    rec.unreduced ??= new Map();
    if (!rec.unreduced.has(type)) rec.unreduced.set(type, this._sim.unreducedActionTypes.get(type));
  }

  /**
   * About to run a reducer that may write records in place. Copy every such record not
   * yet copied in this event and still the object the event started with.
   *
   * @param {((v: object, k: string) => boolean)|null} predicate the in-place rule for
   *   this reducer (`inPlacePredicateFor`); null = every object is in-place
   */
  beforeInPlace(predicate) {
    const rec = this.current;
    if (!rec) return;
    const state = this._sim.state;
    const { keys, refs } = rec;
    for (let i = 0; i < keys.length; i++) {
      const v = refs[i];
      if (v === null || typeof v !== 'object') continue;
      if (rec.copies?.[i] !== undefined) continue;
      if (state[keys[i]] !== v) continue;          // already replaced: its start value is the ref
      if (keys[i] === 'metrics') {                 // nested: copied whole, once
        if (rec.metricsCopy === undefined) rec.metricsCopy = deepClone(v);
        continue;
      }
      if (predicate && (Array.isArray(v) || !predicate(v, keys[i]))) continue;
      rec.copies ??= new Array(keys.length);
      rec.copies[i] = Array.isArray(v) ? [...v] : { ...v };
    }
  }

  /** Derived metrics are about to write `state.metrics` in place. */
  beforeMetrics() {
    const rec = this.current;
    if (!rec || rec.metricsCopy !== undefined) return;
    const m = this._sim.state.metrics;
    rec.metricsCopy = (m && typeof m === 'object') ? deepClone(m) : null;
  }

  /** Close the record of the event in progress. */
  end() {
    const rec = this.current;
    if (!rec) return;
    this.current = null;
    this._seal(rec);
    if (this.verify) this._verify(rec);
    // What only verify and sealing needed.
    rec.refs = rec.copies = rec.keys = null;
    rec.metricsCopy = undefined;
    this.records.push(rec);
  }

  /**
   * Work out, from the event-start references and copies, what to put back.
   * `before` is flat triples: key, the object or value to restore, and for an in-place
   * record the field copy to write back into that object (else null).
   */
  _seal(rec) {
    const state = this._sim.state;
    const { keys, refs, copies } = rec;
    const n = keys.length;
    // Positional fast path, as diffCaptured has it: when the key set and order are
    // unchanged (all but a handful of events), compare by index with no per-key lookup.
    const nowKeys = Object.keys(state);
    let aligned = nowKeys.length === n;
    for (let i = 0; aligned && i < n; i++) if (nowKeys[i] !== keys[i]) aligned = false;
    const nowVals = aligned ? Object.values(state) : null;
    const before = [];
    for (let i = 0; i < n; i++) {
      const k   = keys[i];
      const v   = refs[i];
      const now = aligned ? nowVals[i] : state[k];
      const copy = copies?.[i];
      if (k === 'metrics' && rec.metricsCopy) {
        if (now !== v || !_equalTree(now, rec.metricsCopy)) before.push(k, v, rec.metricsCopy);
      } else if (copy !== undefined) {
        if (now !== v || _shallowChanged(v, copy)) before.push(k, v, copy);
      } else if (now !== v || (!aligned && now === undefined && !(k in state))) {
        before.push(k, v, null);
      }
    }
    rec.before = before;
    if (state !== rec.stateObj || !aligned) rec.keyOrder = keys;
  }

  // ── undoing ────────────────────────────────────────────────────────────────

  /**
   * Undo the newest event: the one in progress if paused inside it, else the last closed.
   * @returns {object|null} the record undone, or null when there is nothing to undo
   */
  undoOne() {
    let rec = this.current;
    if (rec) {
      this.current = null;
      this._seal(rec);
    } else {
      rec = this.records.pop();
      if (!rec) return null;
    }
    this._restore(rec);
    return rec;
  }

  _restore(rec) {
    const sim = this._sim;

    // State, into the object the event started with.
    const target = rec.stateObj;
    if (rec.keyOrder) {
      const live = sim.state;
      const vals = rec.keyOrder.map(k => live[k]);
      for (const k of Object.keys(target)) delete target[k];
      rec.keyOrder.forEach((k, i) => { target[k] = vals[i]; });
    }
    const b = rec.before;
    for (let i = 0; i < b.length; i += 3) {
      const k = b[i], v = b[i + 1], fields = b[i + 2];
      if (fields) _writeBack(v, fields);
      target[k] = v;
    }
    sim.state = target;

    // Queue: drop what the event scheduled, put back what it removed, and the event.
    const q = sim.queue;
    for (const id of rec.scheduled) q.removeByKey(id);
    for (const it of rec.removed) q.push(it);
    q.push(rec.event);

    // Engine scalars and counters.
    sim.currentDate         = rec.date;
    sim.rngState            = rec.rngState;
    sim.nextEventInstanceId = rec.nextId;
    [sim.eventExecutions, sim.handlerExecutions, sim.actionExecutions, sim.reducerExecutions] = rec.counters;
    for (const [id, n] of rec.execCounts) n === undefined ? sim._executionCounts.delete(id) : sim._executionCounts.set(id, n);
    if (rec.unreduced) for (const [t, n] of rec.unreduced) n === undefined ? sim.unreducedActionTypes.delete(t) : sim.unreducedActionTypes.set(t, n);
    sim._executionStack = [];
    sim._carryStateSnapshot = null;

    // Journal and history positions.
    const j = sim.journal;
    j.journal.length = rec.journalLen;
    j._seq = rec.journalSeq;
    sim.history.eventCounter = rec.eventCounter;
    if (sim.history.snapshots.length > rec.checkpoints) {
      sim.history.snapshots.length = rec.checkpoints;
      sim.history.snapshotCursor = rec.checkpoints - 1;
    }

    // Sampler: drop what was filed since, and put back a year record rewritten since.
    const sp = rec.samples;
    const samples = sim._samples;
    if (samples.length > sp.len) samples.length = sp.len;
    if (sp.len > 0) samples[sp.len - 1] = sp.last;
    for (const [year, i] of sim._sampleYearIndex) if (i >= sp.len) sim._sampleYearIndex.delete(year);
    sim._eventsSinceSample = sp.since;
    this._preSample = null;

    // Execution graph: pending SCHEDULES edges now; nodes once, in trimObservers().
    const rcd = sim.graphRecorder;
    if (rcd) {
      if (rec.pending) { rec.pending.length = rec.pendingLen; rcd._pendingSchedules = rec.pending; }
      rcd._nodeStack = [];
      if (rec.graphNodes < this._graphTo) this._graphTo = rec.graphNodes;
    }
  }

  /**
   * After a rewind: remove the execution-graph nodes the undone events created (they are
   * the newest in the graph's insertion order), with their edges.
   */
  trimObservers() {
    const to = this._graphTo;
    this._graphTo = Infinity;
    const g = this._sim.executionGraph?.graph;
    if (!g || g.nodes.size <= to) return;
    const ids = [...g.nodes.keys()];
    for (let i = ids.length - 1; i >= to; i--) {
      if (g.nodes.get(ids[i])?.layer === 'execution') g.removeNode(ids[i]);
    }
  }

  // ── reading ────────────────────────────────────────────────────────────────

  /**
   * The value at `path` at the end of each date the log covers, oldest first, read from
   * the before-images without undoing anything: the field-series backfill (design 139
   * Q3), at one point per date rather than one per checkpoint.
   *
   * @param {string} path dotted state path
   * @param {(obj: object, rest: string) => *} get reads the rest of the path under the
   *   top-level value
   * @returns {{ date: Date, value: * }[]}
   */
  seriesOf(path, get) {
    const dot  = path.indexOf('.');
    const top  = dot < 0 ? path : path.slice(0, dot);
    const rest = dot < 0 ? null : path.slice(dot + 1);
    const read = v => (rest === null ? v : (v == null ? undefined : get(v, rest)));
    let cur = this._sim.state[top];
    const out = [];
    let day = null;
    for (let r = this.records.length - 1; r >= 0; r--) {
      const rec = this.records[r];
      const t = +rec.event.date;
      if (t !== day) { out.push({ date: new Date(t), value: read(cur) }); day = t; }
      const b = rec.before;
      for (let i = 0; i < b.length; i += 3) {
        if (b[i] === top) { cur = b[i + 2] ?? b[i + 1]; break; }
      }
    }
    return out.reverse();
  }

  // ── verification ───────────────────────────────────────────────────────────

  /** Rebuild the event-start state and queue from the record, without undoing. */
  _verify(rec) {
    const sim = this._sim;
    const live = sim.state;
    const restoreOf = new Map();
    for (let i = 0; i < rec.before.length; i += 3) {
      const fields = rec.before[i + 2];
      restoreOf.set(rec.before[i], fields ?? rec.before[i + 1]);
    }
    const rebuilt = {};
    for (const k of rec.keys) rebuilt[k] = restoreOf.has(k) ? restoreOf.get(k) : live[k];
    const got = JSON.stringify(rebuilt);
    if (got !== rec.verifyState) {
      const want = JSON.parse(rec.verifyState);
      const have = JSON.parse(got);
      const bad = rec.keys.filter(k => JSON.stringify(want[k]) !== JSON.stringify(have[k]));
      throw new Error(`UNDO_VERIFY: event ${rec.event.type} on ${_iso(rec.event.date)} wrote state the `
        + `undo log does not cover: ${bad.slice(0, 8).join(', ') || '(key order)'}`);
    }
    const scheduled = new Set(rec.scheduled);
    const items = sim.queue.data.filter(e => !scheduled.has(e.instanceId)).concat(rec.removed, [rec.event]);
    if (_queueJson(items) !== rec.verifyQueue) {
      throw new Error(`UNDO_VERIFY: event ${rec.event.type} on ${_iso(rec.event.date)} changed the queue `
        + 'in a way the undo log does not cover');
    }
    rec.verifyState = rec.verifyQueue = null;
  }
}

function _shallowChanged(obj, copy) {
  if (Array.isArray(obj)) {
    if (obj.length !== copy.length) return true;
    for (let i = 0; i < obj.length; i++) if (obj[i] !== copy[i]) return true;
    return false;
  }
  // The copy is a spread of `obj` at event start, so its keys are the start keys in order.
  const ck = Object.keys(copy);
  for (let i = 0; i < ck.length; i++) {
    const f = ck[i];
    const v = copy[f];
    if (obj[f] !== v || (v === undefined && !(f in obj))) return true;
  }
  return Object.keys(obj).length !== ck.length;
}

/** Structural equality for the small `metrics` tree (numbers, strings, nested plain objects). */
function _equalTree(a, b) {
  if (a === b) return true;
  if (a === null || b === null || typeof a !== 'object' || typeof b !== 'object') return false;
  const ka = Object.keys(a);
  const kb = Object.keys(b);
  if (ka.length !== kb.length) return false;
  for (let i = 0; i < ka.length; i++) {
    if (ka[i] !== kb[i] || !_equalTree(a[ka[i]], b[ka[i]])) return false;
  }
  return true;
}

/** Make `obj` hold exactly `fields`, in their order, keeping its identity. */
function _writeBack(obj, fields) {
  if (Array.isArray(obj)) {
    obj.length = 0;
    for (const v of fields) obj.push(v);
    return;
  }
  const have = Object.keys(obj);
  const want = Object.keys(fields);
  const sameKeys = have.length === want.length && have.every((k, i) => k === want[i]);
  if (!sameKeys) for (const k of have) delete obj[k];
  for (const k of want) obj[k] = fields[k];
}

function _queueJson(items) {
  return JSON.stringify(items.slice().sort((a, b) =>
    (a.date - b.date) || ((a.order ?? 0) - (b.order ?? 0)) || ((a.instanceId ?? 0) - (b.instanceId ?? 0))));
}

function _iso(d) {
  try { return new Date(d).toISOString().slice(0, 10); } catch { return String(d); }
}

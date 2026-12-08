/*
 * Copyright (c) 2026 Terry Packer.
 *
 * This file is part of Terry Packer's Work.
 * See www.terrypacker.com for further info.
 *
 * Licensed under the Apache License, Version 2.0 (the "License");
 * you may not use this file except in compliance with the License.
 * You may obtain a copy of the License at
 *
 *     http://www.apache.org/licenses/LICENSE-2.0
 *
 * Unless required by applicable law or agreed to in writing, software
 * distributed under the License is distributed on an "AS IS" BASIS,
 * WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
 * See the License for the specific language governing permissions and
 * limitations under the License.
 */

import { IndexedMinHeap } from './indexed-min-heap.js';
import { EventBus }  from './event-bus.js';
import { JournalEntry, Journal } from './journal.js'
import { ReducerPipeline, FieldReducer, AccountTransactionReducer, inPlacePredicateFor, swapEmitSink, NO_IN_PLACE } from './reducers.js'
import { HandlerRegistry, handlerMayWriteInPlace, markQueueOnly } from './handlers.js'
import { DateUtils } from "./date-utils.js";
import {
  ExecutionBusMessage, BreakpointHitMessage, SimRewoundMessage,
  EXECUTION_KINDS, EXECUTION_PHASES,
} from "./bus-messages.js";
import { generateActionId } from "./actions.js";
import { uncounted } from "./work-counters.js";
import { SimulationHistory } from "./simulation-history.js";
import { mulberry32, mulberry32Cursor } from "./prng.js";
import { UndoLog } from "./undo-log.js";
import { SimulationState } from "./simulation-state.js";
import { diffStates, MutationTracker, deepClone, cloneState, snapshotForDiff, captureForEventDiff,
         captureForDiff, diffCaptured } from "./state-utils.js";
import { buildExecutionId } from "./execution-utils.js";
import { ExecutionGraph } from "./execution-graph.js";
import { GraphRecorder } from "./graph-recorder.js";

const INTERNAL_SCHEDULING_HANDLER_NAME = 'INTERNAL_SCHEDULING_HANDLER_NAME';

// Fallback framework-field block-list used when no TypeRegistry is available
// (e.g. bare Simulation created without a ServiceRegistry in test fixtures).
const _FRAMEWORK_FIELDS = new Set(['id', 'type', 'name', 'kind', 'layer']);

function _heuristicPickPayload(action) {
  const out = {};
  for (const k of Object.keys(action)) {
    if (_FRAMEWORK_FIELDS.has(k)) continue;
    if (k.startsWith('_'))       continue;
    if (action[k] != null)       out[k] = action[k];
  }
  return out;
}

/**
 * Thrown (not as a real error) when the simulation hits a breakpoint.
 * Caught inside stepTo() — never surfaces to user code.
 */
/**
 * The (seed, label, year) substream as a pure function, for a draw made where no live
 * `Simulation` cursor exists yet — design 126 §3.3: a shock's random arrival is drawn at
 * compile. `Simulation.keyedRng` delegates here, so the two can never disagree.
 *
 * @param {number} seed   the run's ORIGINAL seed (`sim.rngSeed`), not the moving cursor
 * @param {string} label  the drawing process
 * @param {number} year   the calendar year the draw belongs to
 * @returns {() => number} a uniform [0,1) generator
 */
export function keyedRng(seed, label, year) {
  // FNV-1a over the three inputs: cheap, stable across platforms, and — unlike seed+year
  // arithmetic — it does not put adjacent years on adjacent states, which for this
  // generator would make consecutive years visibly correlated.
  let h = 0x811c9dc5;
  for (const ch of `${seed}|${label}|${year}`) {
    h ^= ch.charCodeAt(0);
    h = Math.imul(h, 0x01000193);
  }
  return mulberry32(h);
}

export class BreakpointSignal extends Error {
  constructor(context) {
    super('Simulation paused at breakpoint');
    this.name = 'BreakpointSignal';
    this.context = context;
  }
}

/**
 * Thrown by stepTo() when asked to step past the simulation's horizon (simEnd).
 *
 * A scenario's toolsets schedule their event series out to simEnd and no further,
 * while self-rescheduling monthly ticks keep going forever. So past simEnd the run
 * is HALF-advanced rather than simply stalled: income, expenses and tax settles have
 * stopped, some tick families still compound, and `currentDate` walks on. On the
 * reference scenario, nine years past a 2041 simEnd inflates terminal net worth by
 * ~45% — growth with no spending and no tax.
 *
 * Nothing about that output announces itself as broken, which is how a caller-side
 * date error gets filed as a modelling bug. The UI can't reach it (the timeline
 * clamps to [simStart, simEnd]); headless callers passing a date directly can.
 *
 * @property {Date} target - the requested date
 * @property {Date} simEnd - the simulation's horizon
 */
export class SimulationHorizonError extends Error {
  constructor(message, { target, simEnd } = {}) {
    super(message);
    this.name   = 'SimulationHorizonError';
    this.target = target;
    this.simEnd = simEnd;
  }
}

/**
 * Thrown when a call would move the clock where the state cannot follow (#620): stepTo()
 * to a date behind the clock (it only runs events forward, so the clock would read the
 * earlier date over the later state), or a rewind to before the simulation's start.
 */
export class SimulationClockError extends Error {
  constructor(message, { target, clock } = {}) {
    super(message);
    this.name   = 'SimulationClockError';
    this.target = target;
    this.clock  = clock;
  }
}

const _isoDay = d => new Date(d).toISOString().slice(0, 10);

/**
 * Design 136 §6.3 — check every dirty-key reducer diff against the two-level one.
 *
 * `captureForDiff` copies only account records and compares the rest by reference,
 * which is exact only while no reducer mutates a NON-account value in place. That
 * is an empirical property, so the test scripts (`npm run test:unit` / `test:viz`)
 * set `SIM_VERIFY_DIFFS=on`, and every reducer diff in the suite is then also
 * computed the old way and compared: a reducer that breaks the bound throws at
 * itself, the first time any test runs it, instead of leaving a journal that looks
 * well-formed and under-reports. Off by default — it costs what the old path cost.
 */
/**
 * UNDO_VERIFY=on turns the undo log on for every sim and checks each event's record as it
 * closes (design 139 §7). Off by default; the log observes, so it changes no output.
 */
const _UNDO_VERIFY = (() => {
  try {
    if (typeof process !== 'undefined' && process.env?.UNDO_VERIFY === 'on') return true;
  } catch { /* no process (browser) */ }
  return globalThis.__UNDO_VERIFY__ === true;
})();

const _VERIFY_DIFFS = (() => {
  try {
    if (typeof process !== 'undefined' && process.env?.SIM_VERIFY_DIFFS === 'on') return true;
  } catch { /* no process (browser) */ }
  return globalThis.__SIM_VERIFY_DIFFS__ === true;
})();

const _diffRecordKey = d => `${d.field}\u0000${JSON.stringify(d.before)}\u0000${JSON.stringify(d.after)}\u0000${d.delta}`;

function _verifyCapturedDiff(got, want, reducer, label = null) {
  const g = (got ?? []).map(_diffRecordKey);
  const w = (want ?? []).map(_diffRecordKey);
  if (g.length === w.length && g.every((x, i) => x === w[i])) return;
  const name = label ?? reducer?.constructor?.name ?? reducer?.name ?? 'reducer';
  const missed = (want ?? []).filter((d, i) => !g.includes(w[i])).map(d => d.field);
  const extra  = (got ?? []).filter((d, i) => !w.includes(g[i])).map(d => d.field);
  throw new Error(
    `${name}: the dirty-key diff disagrees with the two-level diff (design 136 §6.3). ` +
    `Missed ${JSON.stringify(missed.slice(0, 8))}, extra ${JSON.stringify(extra.slice(0, 8))}, ` +
    `order ${g.length === w.length && !missed.length && !extra.length ? 'differs' : 'n/a'}. ` +
    'A reducer (or, for an event, a handler) mutated a value in place that the in-place predicate does not name: make it ' +
    'copy-on-write, or extend the predicate (BaseScenario.buildSim inPlaceMutable).');
}

/** 31 December of `year`, UTC — the instant a year-boundary sample is stamped at. */
const _yearEnd = year => new Date(Date.UTC(year, 11, 31));

/**
 * Telemetry levels (design 78 §4.3).
 *
 * A run's *observation* cost is governed by independent switches — silent,
 * journal.enabled, history.enableSnapshots and the execution graph — which callers had to set one at a time at each site,
 * with no name for the combination being asked for and no way to state one up
 * front. These name the combinations that are wanted.
 *
 * The contract: **telemetry suppresses observation, never computation.** Derived
 * metrics write real state that downstream code reads, so they run at every
 * level, including `off`.
 *
 *   full     everything — the workbench UI. Default.
 *   diffs    the journal WITH per-reducer `stateDiff`, and nothing else that
 *            accumulates: no history snapshots, no execution graph. What a spending
 *            cube reads (design 89) — Monte Carlo's `spending` telemetry. `full` also
 *            records those two (and, before design 139 retired them, per-day journal
 *            snapshots); on the reference plan they were ~470 MB of a ~540 MB run that
 *            nobody reads, and eight pool workers holding that at once crashed the tab.
 *   stream   `diffs`, but the journal keeps nothing (design 136 §7): each entry goes to
 *            the journal's sinks as it is written and is then dropped. No entry gets a
 *            UUID (nothing stores it to look it up by), and its action payload is
 *            picked only when a sink asks for it. Monte Carlo's `spending` telemetry:
 *            the spending fold is a sink, so a path never holds its journal.
 *   journal  journal only, no bus/clones/diffs — ScenarioCompareRunner, which
 *            diffs journal entries between two scenarios.
 *   metrics  history snapshots only — for callers that need to look back at
 *            whole past states.
 *   off      nothing — the scripts/ batch tooling, the optimizer's rollouts, and
 *            Monte Carlo, which collects its yearly series via a `sampler`
 *            instead (§4.5).
 *
 * `eventDiffs` is the event-level `stateDiff` carried on every EXECUTION_END(EVENT)
 * message. Its one reader is the workbench's graph renderer. The message used to carry
 * a whole-state clone as well, which was 52% of a `diffs` run that no reader saw
 * (design 136 §5.2); the views that read a few paths now read them from live state as
 * the message is published, and the diff is taken against a capture of the event's
 * start rather than two clones (§5.3). Off at `full`, `diffs` and `stream` (#823): the
 * message is still published, with `stateDiff` null, and the graph panel merges an event's
 * changes from its reducers' diffs instead. `opts.eventDiffs: true` turns it back on.
 *
 * `graph` and `eventDiffs` only mean anything when `silent`
 * is false, so on the silent levels they are moot — and left `true`, so a caller that
 * overrides `opts.silent: false` on one of them keeps exactly the behaviour it had
 * before these switches existed. Only `diffs` and `stream` turn them off (and `full`
 * turns off `eventDiffs`, #823).
 *
 * `retain` says whether the journal keeps its entries; only `stream` turns it off.
 *
 * @type {Object<string, {silent: boolean, journal: boolean, retain: boolean, snapshots: boolean,
 *   graph: boolean, eventDiffs: boolean}>}
 */
export const TELEMETRY_LEVELS = {
  full:    { silent: false, journal: true,  retain: true,  snapshots: true,  graph: true,  eventDiffs: false },
  diffs:   { silent: false, journal: true,  retain: true,  snapshots: false, graph: false, eventDiffs: false },
  stream:  { silent: false, journal: true,  retain: false, snapshots: false, graph: false, eventDiffs: false },
  journal: { silent: true,  journal: true,  retain: true,  snapshots: false, graph: true,  eventDiffs: true  },
  metrics: { silent: true,  journal: false, retain: true,  snapshots: true,  graph: true,  eventDiffs: true  },
  off:     { silent: true,  journal: false, retain: true,  snapshots: false, graph: true,  eventDiffs: true  },
};

/**
 *
 * // run baseline
 * sim.stepTo(midPoint);
 *
 * // branch
 * const simA = sim.branch();
 * const simB = sim.branch();
 *
 * // try different strategies
 * simA.applyStrategy("conservative");
 * simB.applyStrategy("aggressive");
 *
 * simA.stepTo(end);
 * simB.stepTo(end);
 *
 */
export class Simulation {
  constructor(startDate, { bus = new EventBus(), seed = 1, initialState = {}, opts = {}, graph = null } = {}) {
    this.currentDate = this.normalizeDate(startDate);
    // The earliest the clock can read: nothing is restorable before it (#620).
    this.startDate   = new Date(this.currentDate);

    // ── Horizon (optional) ─────────────────────────────────────────────────
    //
    // The scenario's simEnd, stamped by BaseScenario.buildSim(). Nothing is
    // scheduled past it, so stepTo() refuses to walk beyond it rather than
    // leaving a half-advanced world — see SimulationHorizonError. Null for bare
    // framework sims (unit-test fixtures, sims built without a scenario), which
    // have no declared horizon and so keep the unguarded behaviour.
    this.simEnd = opts.simEnd != null ? this.normalizeDate(new Date(opts.simEnd)) : null;
    // What stepTo() does when the target is past simEnd:
    //   'throw' (default) — SimulationHorizonError, nothing advances
    //   'warn'            — console.warn, then clamp the step to simEnd
    //   'off'             — legacy behaviour: advance the clock over an empty queue
    this.pastEndPolicy = opts.pastEndPolicy ?? 'throw';

    // The TypeRegistry that gates journal payloads (design 91 §2). Optional: a sim
    // without one journals heuristic payloads, which is the right behaviour for a bare
    // framework fixture that has no toolsets and so no manifest to gate against.
    this._typeRegistry = opts.typeRegistry ?? null;

    // Total order: by date, then by event `order` (lower runs first), then by `instanceId`
    // (first scheduled runs first). The order band makes same-date sequencing explicit —
    // income/earnings default to 0 and tax settlements sit in a high band so they always
    // process after the year's income (federal before state). See design 34 §13.
    //
    // The `instanceId` tiebreak is what makes it a TOTAL order (design 39 §14.10). Without it,
    // two events on the same `(date, order)` ran in whatever order the heap's layout happened
    // to produce, so adding or removing ANY event re-resolved ties elsewhere: deleting thirty
    // conversion events that converted nothing moved a real plan by several percent of
    // terminal wealth. `instanceId` is unique and increasing, assigned in `schedule()` and
    // carried through every snapshot and restore, so the order it gives is FIFO and does not
    // depend on the heap.
    this.queue = new IndexedMinHeap((a, b) => (a.date - b.date)
            || ((a.order ?? 0) - (b.order ?? 0))
            || ((a.instanceId ?? 0) - (b.instanceId ?? 0)),
            item => item.instanceId, item => item.type);
    this.bus = bus;

    this.handlers = new HandlerRegistry();   // eventType -> [HandlerEntry]
    this.reducers = new ReducerPipeline();   // actionType -> reducer

    this.state = cloneState(
      initialState instanceof SimulationState ? initialState.toPlain() : initialState
    );

    this.rng = this.createRNG(seed);

    // Telemetry level supplies the defaults for the three observation switches;
    // an explicit opts.silent / opts.enableSnapshots / opts.enableJournal still
    // wins, so callers that predate the levels are unaffected.
    const level = TELEMETRY_LEVELS[opts.telemetry] ?? TELEMETRY_LEVELS.full;

    this.history = new SimulationHistory(this);
    this.history.enableSnapshots = opts.enableSnapshots ?? level.snapshots;
    this.history.snapshotInterval = opts.snapshotInterval ?? 12; // every N events, at the event's end
    this.debug = opts.debug ?? false;
    // Optional registry of derived-metric functions (DerivedMetricsRegistry) or
    // a single function to populate display metrics (e.g. netWorth) into state
    // just before each EXECUTION_END snapshot. Domain-agnostic: the finance
    // layer wires this via buildSim(). Runs at EVERY telemetry level — these
    // write state that downstream code reads, so they are computation, not
    // observation (design 78 §4.2).
    this._derivedMetrics = opts.derivedMetrics ?? opts.deriveMetrics ?? null;

    // Optional ReducerObserverRegistry bracketing every reducer invocation, for
    // invariants that are properties of a TRANSITION rather than of an action — no
    // single reducer can maintain those, because no single reducer knows it is the one
    // that moved the thing. Domain-agnostic in the same way `derivedMetrics` is: the
    // finance layer registers what it needs and the engine only knows "call these".
    // Runs at EVERY telemetry level, for the same reason derived metrics do.
    this._reducerObservers = opts.reducerObservers ?? null;
    this.silent = opts.silent ?? level.silent; // when true: skip bus, clones, diffs
    this.journal = new Journal({
      enabled: opts.enableJournal ?? level.journal,
      retain:  opts.retainJournal ?? level.retain,
      sinks:   opts.journalSinks  ?? [],
    });
    // The event-level diff on EXECUTION_END(EVENT). Off at 'diffs' (design 136 §5.2):
    // nothing on an MC worker's bus reads it.
    this._eventDiffs = opts.eventDiffs ?? level.eventDiffs;
    // (value, key) => true for the top-level state values a reducer may mutate IN
    // PLACE — the domain's account records. The per-reducer diff copies only these
    // and compares everything else by reference (design 136 §6). Null = treat every
    // object as in-place, which is the two-level snapshot exactly.
    this._inPlaceMutable = opts.inPlaceMutable ?? null;

    // Optional (state, date) => record. Lets a caller collect a time series
    // without paying for full-state history snapshots — see design 78 §4.5 and
    // Simulation#samples.
    //
    // Two cadences (design 82 §4/§5.1b), because the right one depends on what is
    // being sampled:
    //
    //   'interval'       every `snapshotInterval` events — the original, and the
    //                    default so design 78's MC series stays bit-identical.
    //   'year-boundary'  once per calendar year, at the boundary: the state after
    //                    the LAST event dated in year Y. Identical to what
    //                    stepTo(31 Dec Y) produces, since events are the only
    //                    thing that changes state.
    //
    // The distinction matters for anything the year-end sequence itself moves. A
    // net-worth line barely notices where in December it was read; an ASSET MIX is
    // precisely sensitive to whether the year-end rebalance has fired yet, so an
    // event-count cadence would make the rebalancer's effect appear and disappear
    // with event volume.
    this._sampler        = opts.sampler ?? null;
    this._samplerCadence = opts.samplerCadence ?? 'interval';
    this._samples        = [];
    // year → index in _samples, for the year-boundary cadence's upsert (see
    // _recordSample). Unused by 'interval'.
    this._sampleYearIndex   = new Map();
    this._eventsSinceSample = 0;

    this.nextEventInstanceId = 0;

    if (graph && !this.silent && (opts.executionGraph ?? level.graph)) {
      this.executionGraph = new ExecutionGraph(graph);
      this.graphRecorder  = new GraphRecorder(this.executionGraph);
    } else {
      this.executionGraph = null;
      this.graphRecorder  = null;
    }

    this.eventExecutions = 0;
    this.handlerExecutions = 0;
    this.actionExecutions = 0;
    this.reducerExecutions = 0;

    // Action types dispatched with no reducer and no transform: type → count. Such an
    // action does nothing, and the engine used to finish it without a word — which is
    // how a single-country plan's INTL_TRANSFER_APPLY escalation (the only route to
    // OUT_OF_FUNDS) vanished for every unfunded month. Tracked at every telemetry level
    // so a silent MC run can still be asked; warned once per type when not silent.
    this.unreducedActionTypes = new Map();

    // The event-level undo log (design 139). Off unless asked for (`opts.undo`, or
    // `enableUndo()` before the run): every hook below is one null check when off. The
    // workbench turns it on, and with it on the periodic checkpoints are not taken.
    this._undo = null;
    if (opts.undo || _UNDO_VERIFY) this._undo = new UndoLog(this, { verify: _UNDO_VERIFY || opts.undo === 'verify' });
    // Only a log the caller asked for replaces the checkpoints: UNDO_VERIFY turns the log
    // on to check it, and must not change what else the run keeps.
    this._undoReplacesCheckpoints = !!opts.undo;

    // Hierarchical execution ID tracking — reset on rewind.
    // _executionCounts: configNodeId → number of times that node has executed this run.
    // _executionStack:  ancestry stack of full executionIds for the current call frame.
    this._executionCounts = new Map();
    this._executionStack  = [];

    // ── Breakpoint / pause control ─────────────────────────────────────────
    //
    // paused:             true when execution has stopped at a breakpoint
    // breakpointHit:      context object describing what triggered the pause
    // resuming:           skip the NEXT breakpoint check (so we step past the
    //                     node we're currently paused on)
    // breakpointsEnabled: disabled during rewind/replay to avoid false triggers
    // pendingExecution:   saved mid-event state so stepTo() can resume exactly
    //                     where it paused (handler/action/reducer level)
    // breakpointNodes:  Map of config-graph node IDs that have breakpoints;
    //                     managed by the UI layer (workbench-app)
    this.control = {
      paused: false,
      breakpointHit: null,
      resuming: false,
      breakpointsEnabled: true,
      pendingExecution: null,
      breakpointNodes: new Map(),
      // One-shot: pause before the n-th reducer run of the event (stepBackReducer).
      pauseAtReducerRun: null,
    };
    // Reducer runs so far in the event in progress; reset as each event starts.
    this._eventReducerRun = 0;
  }

  /**
   * The journal payload for `action` — the toolset manifest's `fields:` block when a
   * TypeRegistry is reachable, else the heuristic (every non-null, non-framework key).
   *
   * Resolution order matters (design 91 §2). `opts.typeRegistry` is first because it is
   * the only path that a sim built by BaseScenario can use: every such sim gets its OWN
   * EventBus so per-run telemetry dies with the run, and that private bus carries no
   * `serviceRegistry`. Reading the registry off the bus alone therefore meant the
   * manifest NEVER gated a payload in the product — every journal entry was heuristic,
   * and the toolset declarations decided nothing. The bus lookup is kept as the second
   * source for sims constructed directly against a ServiceRegistry bus (framework
   * fixtures, older tests) which have no opts to pass.
   */
  _pickPayload(action) {
    const reg = this._typeRegistry ?? this.bus.serviceRegistry?.typeRegistry;
    if (reg) return reg.pickPayload(action);
    return _heuristicPickPayload(action);
  }

  deepClone(obj) {
    return deepClone(obj);
  }

  /**
   * Records produced by the optional `sampler` opt, in run order. Empty when no
   * sampler was configured. See design 78 §4.5.
   *
   * Under the 'year-boundary' cadence there is exactly one record per calendar
   * year, in ascending year order (see _recordSample).
   */
  get samples() { return this._samples; }

  /**
   * Invoke the sampler and file the record.
   *
   * 'interval' appends. 'year-boundary' UPSERTS on the stamp's year, which is what
   * makes the cadence safe under playback: scrubbing to mid-2040 records a partial
   * 2040 sample, and stepping on through 2041 replaces it with the completed one.
   * Without the upsert the partial reading would win permanently, which is the
   * quiet kind of wrong — a chart with one bad point and no way to see it.
   *
   * @param {Date} date - the instant this record is stamped "as of"
   * @private
   */
  _recordSample(date) {
    if (!this._sampler) return;
    const record = this._sampler(this.state, date);
    if (this._samplerCadence !== 'year-boundary') { this._samples.push(record); return; }

    const year = new Date(date).getUTCFullYear();
    const at   = this._sampleYearIndex.get(year);
    if (at === undefined) {
      this._sampleYearIndex.set(year, this._samples.length);
      this._samples.push(record);
    } else {
      this._samples[at] = record;
    }
  }

  /**
   * Year-boundary cadence: about to execute an event dated in a later year than
   * the clock currently reads, so every year from the current one up to that
   * event's year is now COMPLETE — sample them before the event lands.
   *
   * Each sample is stamped at **the last year-end instant at which this state is
   * still unchanged** (31 December of the completed year). A run with a gap year —
   * events jumping 2040 → 2042 — emits a 2041 sample carrying the 2040 state,
   * because that IS the state throughout 2041; skipping it would punch a hole in
   * an x-axis whose whole purpose is being comparable across runs.
   *
   * @param {Date} nextEventDate
   * @private
   */
  _sampleCompletedYearsBefore(nextEventDate) {
    if (!this._sampler || this._samplerCadence !== 'year-boundary') return;
    if (!this.currentDate) return;
    const from = new Date(this.currentDate).getUTCFullYear();
    const to   = new Date(nextEventDate).getUTCFullYear();
    for (let year = from; year < to; year++) this._recordSample(_yearEnd(year));
  }

  /**
   * Year-boundary cadence: record where the clock stopped, so the terminal year is
   * present. Without this the most-quoted point on the chart — the end of the plan —
   * is the one that is missing, because no later event ever arrives to trigger its
   * boundary.
   *
   * The stamp follows the same rule as a boundary sample: the last instant at which
   * this state is still current. With the queue drained that is the year's end (or
   * the horizon, whichever comes first); with events still pending it is the clock
   * itself, so a mid-year playback sample is visibly not a year-end reading.
   *
   * @private
   */
  _flushFinalSample() {
    if (!this._sampler || this._samplerCadence !== 'year-boundary') return;
    // Nothing ran, so any record would duplicate one already filed at this instant.
    if (this._eventsSinceSample === 0) return;
    this._eventsSinceSample = 0;
    if (!this.currentDate) return;

    let stamp = new Date(this.currentDate);
    if (this.queue.size() === 0) {
      stamp = _yearEnd(stamp.getUTCFullYear());
      if (this.simEnd && stamp > this.simEnd) stamp = new Date(this.simEnd);
      if (stamp < this.currentDate) stamp = new Date(this.currentDate);
    }
    this._recordSample(stamp);
  }

  unschedule(type) {
    if (this._undo) this._undo.noteRemoved(this.queue.data.filter(e => e.type === type));
    return this.queue.removeAllByType(type);
  }

  clearAllBreakpoints() {
    for (const node of this.control.breakpointNodes.values()) {
      if (node.data) node.data = { ...node.data, breakpoint: false };
    }
    this.control.breakpointNodes.clear();
  }

  toggleNodeBreakpoint(node) {
    if (this.control.breakpointNodes.has(node.id)) {
      this.control.breakpointNodes.delete(node.id);
      node.data = { ...node.data, breakpoint: false };
    } else {
      this.control.breakpointNodes.set(node.id, node);
      node.data = { ...node.data, breakpoint: true };
    }
  }

  schedule(event) {
    // Guarantee id and name are always present in the queued event so the
    // journal and execution graph always have stable references.
    const id   = event.id   ?? crypto.randomUUID();
    const name = event.name ?? event.type;

    if (this.graphRecorder) {
      this.graphRecorder.recordPendingSchedule({
        targetDefinitionId: id,
        scheduledFor: event.date,
      });
    }
    const instanceId = this.nextEventInstanceId++;
    this.queue.push({
      data: {},
      meta: {},
      ...event,
      id,
      name,
      instanceId,
      date: this.normalizeDate(event.date),
    });
    if (this._undo) this._undo.noteScheduled(instanceId);
  }

  scheduleRecurring({startDate, type, intervalFn, ...eventFields}) {
    this.register(type, markQueueOnly(({ sim, date }) => {
      sim.schedule({ type, ...eventFields, date: intervalFn(date) });
    }));

    // Initial event
    this.schedule({ type, ...eventFields, date: startDate });
  }

  scheduleQuarterly(opts) {
    return this.scheduleRecurring({
      ...opts,
      intervalFn: (d) => DateUtils.addMonths(d, 3)
    });
  };

  scheduleAnnually(opts) {
    return this.scheduleRecurring({
      ...opts,
      intervalFn: (d) => DateUtils.addYears(d, 1)
    });
  };

  normalizeDate(d) {
    return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));
  }

  /**
   * Re-seed the in-loop RNG in place.
   *
   * `createRNG` returns a closure that reads `this.rngState` on every call, so the
   * generator can be repointed after construction without rebuilding it — and
   * without invalidating any handler that already captured `sim.rng`.
   *
   * Only meaningful BEFORE the run starts drawing. ScenarioLoader uses it to apply
   * the scenario's `randomSeed` parameter, which is not known at `buildSim()` time
   * because the params are loaded afterwards.
   *
   * @param {number} seed
   */
  reseed(seed) {
    if (seed == null || !Number.isFinite(Number(seed))) return;
    this.rngState = Math.trunc(Number(seed));
    this.rngSeed  = Math.trunc(Number(seed));
  }

  /**
   * A NAMED, YEAR-KEYED substream — the generator a study needs when it compares two arms
   * (design 107 §15.5).
   *
   * `this.rng` is one shared, sequential cursor: every stochastic process draws from it in
   * whatever order the event queue happens to run them. That is fine for one run and useless
   * for comparing two, and the reason is subtler than "different random numbers". Measured on
   * a paycheck-vs-no-paycheck pair: **both arms drew the identical 1,862 values in the
   * identical order** — and still diverged, because from draw 484 onward the same value landed
   * on a different DATE. A z that is 2035's equity shock in one arm is 2036's in the other, so
   * the two arms are run against different worlds while appearing to share a seed. Where the
   * arms also reach different years (ruin, a sale, a death), even the COUNTS part company.
   *
   * A substream removes the coupling by construction: the value is a pure function of
   * (seed, label, year), so nothing any other process does — or fails to do — can shift it.
   * Two arms then share a genuine realised path and their difference is causal.
   *
   * Deliberately NOT the default. Switching every process onto substreams changes the draw
   * any existing run sees, which would move every stochastic golden for no modelling reason;
   * `useRngStreams` opts in, and `rngStream` falls back to the shared cursor while it is off,
   * so a scenario that never asks is byte-identical.
   *
   * Snapshot/replay safety: a substream holds its state in the returned closure and derives it
   * from the seed, so it needs no entry in `SimulationHistory.takeSnapshot` — re-deriving it
   * at the same (label, year) reproduces the same values, which a cursor cannot promise.
   *
   * @param {string} label  the drawing process, e.g. 'equity' — distinct per process
   * @param {number} year   the calendar year the draw belongs to
   * @returns {() => number} a uniform [0,1) generator
   */
  rngStream(label, year) {
    if (!this.useRngStreams) return this.rng;
    return this.keyedRng(label, year);
  }

  /**
   * The (seed, label, year) substream, whatever `useRngStreams` says. For a process added
   * AFTER the shared cursor's draw order was fixed (design 121 §6: gold): drawing it from the
   * cursor would shift every later draw in every stochastic run, including plans that never
   * read it. A keyed stream leaves the cursor exactly where it was.
   *
   * @param {string} label
   * @param {number} year
   * @returns {() => number} a uniform [0,1) generator
   */
  keyedRng(label, year) {
    return keyedRng(this.rngSeed, label, year);
  }

  createRNG(seed) {
    this.rngState = seed;
    // The ORIGINAL seed, kept because `rngState` is a moving cursor and a substream must be
    // derivable from something that does not move.
    this.rngSeed  = seed;

    // The state lives on the sim, not in a closure: snapshot/restore, the undo log and
    // clone() rewind and replay by writing `rngState` (prng.js).
    return mulberry32Cursor(this);
  }

  register(type, handlerOrEntry) {
    this.handlers.register(type, handlerOrEntry, INTERNAL_SCHEDULING_HANDLER_NAME);
  }

  // ── Breakpoint helpers ─────────────────────────────────────────────────────

  /**
   * Returns true if node `id` has a breakpoint set, breakpoints are enabled,
   * and we are not currently in "resuming" mode (stepping past the current node).
   */
  _shouldPause(id) {
    if (!this.control.breakpointsEnabled) return false;
    if (this.control.resuming) return false;
    if (id == null) return false;
    return this.control.breakpointNodes.has(id);
  }

  /**
   * The one-shot pause a reducer step back sets (`stepBackReducer`): true once, at the
   * `run`-th reducer run of the event, whatever the breakpoints say.
   */
  _pauseAtReducerRun(run) {
    if (this.control.pauseAtReducerRun !== run) return false;
    this.control.pauseAtReducerRun = null;
    return true;
  }

  // ── Hierarchical execution ID helpers ──────────────────────────────────────

  /**
   * Increment the execution counter for `nodeId`, build the next hierarchical
   * execution ID using the current stack top as parent, push it onto the stack,
   * and return it.  Call _popExecutionId() when the node finishes.
   */
  _nextExecutionId(nodeId) {
    if (this._undo) this._undo.noteExecCount(nodeId);
    const index = (this._executionCounts.get(nodeId) ?? 0) + 1;
    this._executionCounts.set(nodeId, index);
    const parentId   = this._executionStack.at(-1) ?? null;
    const executionId = buildExecutionId(parentId, nodeId, index);
    this._executionStack.push(executionId);
    return executionId;
  }

  /** Pop and return the top execution ID when the current node finishes. */
  _popExecutionId() {
    return this._executionStack.pop() ?? null;
  }

  /** Peek at the current execution ID without removing it. */
  _currentExecutionId() {
    return this._executionStack.at(-1) ?? null;
  }

  /**
   * Count an action that reached dispatch with nothing to reduce it, warning on the
   * first occurrence of each type unless the run is silent.
   * @param {string} type
   */
  _noteUnreducedAction(type) {
    if (this._undo) this._undo.noteUnreduced(type);
    const n = this.unreducedActionTypes.get(type) ?? 0;
    this.unreducedActionTypes.set(type, n + 1);
    if (n === 0 && !this.silent) {
      console.warn(`[Simulation] action '${type}' has no reducer — dropped`);
    }
  }

  /**
   * Increment the per-node execution counter and return a new hierarchical ID.
   * Does NOT touch _executionStack — safe to call from breakpoint-resume paths.
   *
   * @param {string|null} nodeId    Config-graph node ID (e.g. 'e1', 'h2').
   * @param {string|null} parentId  Full execution path of the parent, or null.
   * @returns {string|null}  null when nodeId is falsy (anonymous nodes skipped).
   */
  _makeExecutionId(nodeId, parentId) {
    if (!nodeId) return null;
    if (this._undo) this._undo.noteExecCount(nodeId);
    const index = (this._executionCounts.get(nodeId) ?? 0) + 1;
    this._executionCounts.set(nodeId, index);
    return buildExecutionId(parentId, nodeId, index);
  }

  // ── Core execution ─────────────────────────────────────────────────────────

  /**
   * Execute one event.  Supports mid-event resume by accepting a startHandlerIdx
   * (skip handlers that already ran) and the original stateBefore snapshot.
   *
   * Throws BreakpointSignal when it hits a handler breakpoint; saves resume
   * context in this.control.pendingExecution before throwing.
   *
   * @param {object}  event
   * @param {object}  [opts]
   * @param {number}  [opts.startHandlerIdx=0]   Resume from this handler index.
   * @param {object}  [opts.stateBefore=null]    The event-start capture (from a prior partial run).
   * @param {string}  [opts.eventExecId=null]    Saved execution ID for resume paths.
   */
  execute(event, { startHandlerIdx = 0, stateBefore: savedStateBefore = null, eventExecId: savedEventExecId = null, eventNodeId: savedEventNodeId = null } = {}) {
    const handlers = this.handlers.get(event.type) || [];

    // Capture the event's start once (at true event start, not on resume), for the
    // event-level diff: references, plus copies of what is written in place — not a
    // whole-state clone (design 136 §5.3). Under SIM_VERIFY_DIFFS the clone is still
    // taken, and the diff checked against the one it gives.
    let stateBefore = null;
    if (!this.silent && this._eventDiffs) {
      stateBefore = savedStateBefore;
      if (!stateBefore) {
        stateBefore = captureForEventDiff(this.state, this._inPlaceMutable);
        if (_VERIFY_DIFFS) stateBefore.verifyClone = uncounted(() => cloneState(this.state));
      }
    }

    let eventExecId;
    let eventNodeId;
    if (startHandlerIdx === 0) {
      this.eventExecutions++;
      eventExecId = this._makeExecutionId(event.id ?? event.type, null);
      if (!this.silent) {
        const now = new Date(this.currentDate);
        this.bus.publish(new ExecutionBusMessage({
          phase:       EXECUTION_PHASES.BEGIN,
          kind:        EXECUTION_KINDS.EVENT,
          executionId: eventExecId,
          parentId:    null,
          nodeId:      event.id ?? null,
          date:        now,
          sim:         this,
          data:        { event, eventCount: this.eventExecutions }
        }));
        if (this.graphRecorder) {
          eventNodeId = this.graphRecorder.beginNode({
            kind:         'event',
            name:         event.type,
            definitionId: event.id ?? null,
            parentNodeId: null,
            date:         now,
          });
          this.graphRecorder.resolvePendingSchedules(event.id ?? event.type, eventNodeId);
        }
      }
    } else {
      eventExecId  = savedEventExecId;
      eventNodeId  = savedEventNodeId;
    }

    for (let i = startHandlerIdx; i < handlers.length; i++) {
      const entry = handlers[i];

      // ── Handler breakpoint ──────────────────────────────────────────────
      if (this._shouldPause(entry.id)) {
        this.control.pendingExecution = {
          type: 'handler',
          reducerRun: this._eventReducerRun,
          event,
          handlerIdx: i,
          stateBefore,
          eventExecId,
          eventNodeId,
        };
        this.control.breakpointHit = { stage: 'handler:before', node: entry };
        this.control.paused = true;
        throw new BreakpointSignal({ stage: 'handler:before', node: entry });
      }
      // Past this handler's breakpoint check — clear resuming flag so subsequent
      // handlers (and their nested action/reducer loops) get checked normally.
      this.control.resuming = false;

      const isInternal = entry.name === INTERNAL_SCHEDULING_HANDLER_NAME;
      const handlerExecId = isInternal
        ? null
        : this._makeExecutionId(entry.id ?? entry.name, eventExecId);

      let handlerNodeId = null;
      if (!isInternal) {
        this.handlerExecutions++;
        if (!this.silent) {
          const hDate = new Date(this.currentDate);
          this.bus.publish(new ExecutionBusMessage({
            phase:       EXECUTION_PHASES.BEGIN,
            kind:        EXECUTION_KINDS.HANDLER,
            executionId: handlerExecId,
            parentId:    eventExecId,
            nodeId:      entry.id ?? null,
            date:        hDate,
            sim:         this,
            data:        { handler: entry, event }
          }));
          if (this.graphRecorder) {
            handlerNodeId = this.graphRecorder.beginNode({
              kind:         'handler',
              name:         entry.name ?? entry.id ?? 'handler',
              definitionId: entry.id ?? null,
              parentNodeId: eventNodeId,
              date:         hDate,
            });
          }
        }
      }

      // Handlers are bracketed by observers for the same reason reducers are, and it is
      // not a symmetry nicety: a handler may reach AccountService directly and move a
      // balance without any reducer running — `FxTransferToHandler` calls
      // `replenishSavings` to top up its source before emitting a single action. Those
      // moves used to be invisible here, and invisibility was WORSE than absence: the next
      // transition rebuilt the pool from the current balance and a stale basis, silently
      // pricing currency at a rate that never applied to it.
      const hObsTokens = this._reducerObservers && !this._reducerObservers.isEmpty
        ? this._reducerObservers.before(this.state) : null;
      // The undo log copies the in-place records before a handler that may write them
      // (the top-up above), as before a declared reducer (design 139 §4.2).
      if (this._undo && handlerMayWriteInPlace(entry)) this._undo.beforeInPlace(this._inPlaceMutable);

      const actions = entry.call({
        sim: this,
        date: this.currentDate,
        data: event.data,
        meta: event.meta,
        state: this.state
      });

      // No action exists at this point, so there is no character declaration to read and
      // observers see mechanics only — a credit establishes basis, a debit is a
      // non-recognition withdrawal. That is the correct default for the top-up case, and
      // any site needing to declare a DISPOSE does it on an action, in a reducer.
      const hObsActions = hObsTokens
        ? this._reducerObservers.after(this.state, hObsTokens, { type: 'HANDLER' }, this.currentDate)
        : [];

      if (!isInternal && !this.silent) {
        this.bus.publish(new ExecutionBusMessage({
          phase:       EXECUTION_PHASES.END,
          kind:        EXECUTION_KINDS.HANDLER,
          executionId: handlerExecId,
          parentId:    eventExecId,
          nodeId:      entry.id ?? null,
          date:        new Date(this.currentDate),
          sim:         this,
          data:        { handler: entry, event, handlerCount: this.handlerExecutions }
        }));
        if (this.graphRecorder && handlerNodeId) {
          this.graphRecorder.endNode(handlerNodeId);
        }
      }

      // Pass handlerContext so that if applyActions pauses mid-queue we know
      // which handler to resume from (the NEXT one: i + 1).
      this.applyActions(hObsActions.length ? [...(actions ?? []), ...hObsActions] : actions, event, {
        handlerContext: { event, handlerIdx: i + 1, stateBefore, eventExecId, eventNodeId },
        handlerExecId:  handlerExecId ?? eventExecId, // anonymous handlers use event as parent
        eventNodeId,
        handlerNodeId,
      });
    }

    // Derived metrics are COMPUTATION, not observation (design 78 §4.2): they
    // write real state (state.metrics.netWorth, .netLiquidity, …) that callers
    // read after the run. Gating them on `!silent` used to leave netWorth at
    // *0* — not absent — in every silent run, a trap every batch caller had to
    // know to route around. They now run at every telemetry level.
    if (this._derivedMetrics) {
      if (this._undo) this._undo.beforeMetrics();
      typeof this._derivedMetrics.run === 'function'
        ? this._derivedMetrics.run(this.state, this.currentDate)
        : this._derivedMetrics(this.state, this.currentDate);
    }

    // Checkpoint logic, once per EVENT and only here, at the event's end: every
    // handler has run and derived metrics are current, so the state is consistent.
    // This used to sit inside the handler loop, which counted handler runs and took
    // most checkpoints between two handlers of one event — a state no fresh run
    // passes through, so restoring one diverged (#809, design 139 §2.1).
    this.history.eventCounter++;
    if (handlers.length > 0) this._eventsSinceSample++;
    // 'interval' cadence: the sampler runs at the same cadence and the same
    // point as a history snapshot, so a series built from samples has identical
    // provenance to one built from snapshots (design 78 §4.5) — but it records a
    // few numbers instead of deep-cloning the whole state. It receives LIVE
    // state and must not retain references into it. ('year-boundary' fires from
    // stepTo instead, where the next event's date is visible.)
    if (this.history.eventCounter % this.history.snapshotInterval === 0) {
      if (this._sampler && this._samplerCadence !== 'year-boundary') {
        this._recordSample(this.currentDate);
      }
      // With the undo log on, it is what steps back (design 139 Q3): only the start
      // checkpoint, which reset() restores, is kept.
      if (this.history.enableSnapshots && !this._undoReplacesCheckpoints) this.history.takeSnapshot();
    }

    // Publish EXECUTION_END(EVENT), with the event-level diff when the level asks for
    // it (design 136 §5.2). The message carries no state: a subscriber reads the paths
    // it wants from `msg.sim.state` WHILE it is being published, when live state is the
    // event's end state (design 136 §5.3). Without the diff the message still goes out,
    // so subscribers that only count or date events keep working.
    if (!this.silent) {
      let stateDiff = null;
      if (stateBefore) {
        stateDiff = diffCaptured(stateBefore, this.state, true);
        if (stateBefore.verifyClone) {
          _verifyCapturedDiff(stateDiff, uncounted(() => diffStates(stateBefore.verifyClone, cloneState(this.state))),
            null, `event ${event.type}`);
        }
      }
      const now = new Date(this.currentDate);
      this.bus.publish(new ExecutionBusMessage({
        phase:         EXECUTION_PHASES.END,
        kind:          EXECUTION_KINDS.EVENT,
        executionId:   eventExecId,
        parentId:      null,
        nodeId:        event.id ?? null,
        date:          now,
        sim:           this,
        data:          { event, sourceEvent: event },
        stateDiff
      }));
      if (this.graphRecorder && eventNodeId) {
        this.graphRecorder.endNode(eventNodeId);
      }
    }

    if(this.debug) {
      const execNodes = this.executionGraph?.getExecutionNodes().length ?? 0;
      console.log(`
         Date: ${this.currentDate}
         Queue: ${this.queue.size()}
         Journal: ${this.journal.journal.length}
         ExecutionNodes: ${execNodes}
         History Snapshots: ${this.history.enableSnapshots}
         History Size: ${this.history.snapshots.length}
         Bus History: ${this.bus.history.length}
         Handler Registry: (${this.handlers.map.size}): ${this.handlers.getStats(5).map(e => `${e.type}: ${e.count}`).join(' ')}
         Reducer Pipeline: (${this.reducers.map.size}): ${this.reducers.getStats(5).map(e => `${e.type}: ${e.count}`).join(' ')}
      `)
    }

    this.control.pendingExecution = null; // Completed cleanly
    if (this._undo) this._undo.end();
  }

  /**
   * Apply a list of actions produced by a handler.
   *
   * @param {Array|object|null} actions        Actions to apply (may be null).
   * @param {object}            sourceEvent    The originating simulation event.
   * @param {object}            [opts]
   * @param {Array}             [opts.existingQueue]   Pre-built action queue for resume.
   * @param {object}            [opts.handlerContext]  { event, handlerIdx, stateBefore, eventExecId }.
   * @param {string|null}       [opts.handlerExecId]   Execution ID of the producing handler.
   */
  applyActions(actions, sourceEvent, { existingQueue = null, handlerContext = null, handlerExecId = null, eventNodeId = null, handlerNodeId = null } = {}) {
    if (!actions && !existingQueue) return;

    let queue;
    if (existingQueue) {
      queue = existingQueue;
    } else {
      const rawActions = Array.isArray(actions) ? [...actions] : [actions];
      // Handler-generated actions are siblings — they all share parent=null.
      // (Using the previous action as parent was wrong: it implied A emitted B.)
      queue = rawActions.map((a, i) => {
        const decorated = this.decorateAction(a, null);
        decorated.siblingIndex = i;
        return decorated;
      });
    }

    this._processActionQueue(queue, sourceEvent, handlerContext, handlerExecId, eventNodeId, handlerNodeId);
  }

  /**
   * Inner loop: process all actions in `queue`, running their reducers.
   * May throw BreakpointSignal — saves pendingExecution before doing so.
   *
   * @param {Array}       queue          Mutable action queue (shifted from front).
   * @param {object}      sourceEvent
   * @param {object}      handlerContext { event, handlerIdx, stateBefore, eventExecId } for resume.
   * @param {string|null} handlerExecId  Execution ID of the producing handler.
   */
  _processActionQueue(queue, sourceEvent, handlerContext, handlerExecId, eventNodeId = null, handlerNodeId = null) {
    const sourceEventType = sourceEvent.type;
    const MAX_ACTIONS = 10000;
    let processed = 0;

    while (queue.length > 0) {
      if (processed++ > MAX_ACTIONS) {
        throw new Error("Infinite action loop detected");
      }

      const action = queue.shift();

      // ── Action breakpoint ─────────────────────────────────────────────
      if (this._shouldPause(action._actionId)) {
        this.control.pendingExecution = {
          type: 'action',
          reducerRun: this._eventReducerRun,
          actionQueue: [action, ...queue],  // put action back so it runs on resume
          sourceEvent,
          handlerContext,
          handlerExecId,
          eventNodeId,
          handlerNodeId,
        };
        this.control.breakpointHit = { stage: 'action', node: action };
        this.control.paused = true;
        throw new BreakpointSignal({ stage: 'action', node: action });
      }
      this.control.resuming = false;

      const reducers = this.reducers.get(action.type);

      const unwrappedReducers = [];
      if (reducers && reducers.length > 0) {
        reducers.forEach(r => unwrappedReducers.push(r.reducer));
      }

      if (action.transform) {
        const newActions = action.transform(this.state, {
          date: this.currentDate,
          sourceEvent,
          handlerContext
        });
        if (newActions?.length) {
          queue.unshift(...newActions.map((a, i) => {
            const decorated = this.decorateAction(a, action);
            decorated.siblingIndex = i;
            return decorated;
          }));
        }
      }

      this.actionExecutions++;
      const actionExecId = this._makeExecutionId(action._actionId ?? action.type, handlerExecId);

      let actionNodeId = null;
      if (!this.silent) {
        const now = new Date(this.currentDate);
        this.bus.publish(new ExecutionBusMessage({
          phase:       EXECUTION_PHASES.BEGIN,
          kind:        EXECUTION_KINDS.ACTION,
          executionId: actionExecId,
          parentId:    handlerExecId ?? null,
          nodeId:      action._actionId ?? null,
          date:        now,
          sim:         this,
          data:        { action, reducers: unwrappedReducers, sourceEvent, actionCount: this.actionExecutions }
        }));
        if (this.graphRecorder) {
          actionNodeId = this.graphRecorder.beginNode({
            uuid:         action._instanceId,
            kind:         'action',
            name:         action.type,
            definitionId: action._actionId ?? null,
            parentNodeId: handlerNodeId ?? eventNodeId,
            date:         now,
          });
          if (action._emittedByNodeId) {
            this.graphRecorder.addEmitsEdge(action._emittedByNodeId, actionNodeId);
          }
        }
      }

      if (!reducers || reducers.length === 0) {
        if (!action.transform) this._noteUnreducedAction(action.type);
        if (!this.silent) {
          this.bus.publish(new ExecutionBusMessage({
            phase:       EXECUTION_PHASES.END,
            kind:        EXECUTION_KINDS.ACTION,
            executionId: actionExecId,
            parentId:    handlerExecId ?? null,
            nodeId:      action._actionId ?? null,
            date:        new Date(this.currentDate),
            sim:         this,
            data:        { action, sourceEvent }
          }));
          if (this.graphRecorder && actionNodeId) {
            this.graphRecorder.endNode(actionNodeId);
          }
        }
        continue;
      }

      // Run all reducers for this action.  Emitted actions are unshifted onto
      // `queue` so they execute before the remaining queued actions.
      this._processReducers(action, 0, reducers, queue, sourceEvent, sourceEventType, handlerContext, actionExecId, handlerExecId, actionNodeId);

      if (!this.silent) {
        this.bus.publish(new ExecutionBusMessage({
          phase:       EXECUTION_PHASES.END,
          kind:        EXECUTION_KINDS.ACTION,
          executionId: actionExecId,
          parentId:    handlerExecId ?? null,
          // _actionId (config-graph node id), consistent with the BEGIN and the
          // no-reducer END above. Using `actionId` (no underscore) — a field that
          // doesn't exist — published nodeId:null, so an action WITH reducers
          // never lit up as "fired" in the graph overlay even though it ran.
          nodeId:      action._actionId ?? null,
          date:        new Date(this.currentDate),
          sim:         this,
          data:        { action, sourceEvent }
        }));
        if (this.graphRecorder && actionNodeId) {
          this.graphRecorder.endNode(actionNodeId);
        }
      }
    }
  }

  /**
   * Run reducers for `action` starting at `startIdx`.
   * Emits new actions by unshifting them onto the shared `actionQueue`.
   * May throw BreakpointSignal — saves pendingExecution before doing so.
   *
   * @param {object}      action
   * @param {number}      startIdx        First reducer index to run.
   * @param {Array}       reducers        All reducers registered for this action type.
   * @param {Array}       actionQueue     Shared queue (mutated — emitted actions prepended).
   * @param {object}      sourceEvent
   * @param {string}      sourceEventType
   * @param {object}      handlerContext
   * @param {string|null} actionExecId    Execution ID of the owning action.
   * @param {string|null} handlerExecId   Execution ID of the owning handler (for resume).
   */
  _processReducers(action, startIdx, reducers, actionQueue, sourceEvent, sourceEventType, handlerContext, actionExecId, handlerExecId, actionNodeId = null) {
    for (let j = startIdx; j < reducers.length; j++) {
      const reducerWrapper = reducers[j];

      // ── Reducer breakpoint ──────────────────────────────────────────
      // `run` counts the reducer runs of this event so far: the position a step back
      // one reducer returns to (design 139 Q1), through the one-shot pauseAtReducerRun.
      const run = this._eventReducerRun;
      if (this._shouldPause(reducerWrapper.reducer?.id) || this._pauseAtReducerRun(run)) {
        this.control.pendingExecution = {
          type: 'reducer',
          reducerRun: run,
          action,
          reducerIdx: j,
          reducers,
          actionQueue: [...actionQueue],  // snapshot of remaining queue
          sourceEvent,
          sourceEventType,
          handlerContext,
          actionExecId,
          handlerExecId,
          actionNodeId,
        };
        this.control.breakpointHit = { stage: 'reducer:before', node: reducerWrapper.reducer };
        this.control.paused = true;
        throw new BreakpointSignal({ stage: 'reducer:before', node: reducerWrapper.reducer });
      }
      this.control.resuming = false;
      this._eventReducerRun = run + 1;

      // Use MutationTracker for FieldReducer/AccountTransactionReducer (records
      // writes as they happen — no snapshot at all). Every other reducer type
      // (account-rules, plain fns) is diffed against a before-snapshot instead.
      //
      // That before-snapshot is `captureForDiff` (design 136 §6): every top-level
      // value by REFERENCE, plus a one-level copy of the values `_inPlaceMutable`
      // names (account records). `diffCaptured` then walks only the keys whose
      // reference changed plus those copies — the same records, in the same order,
      // as the two-level `snapshotForDiff` it replaces (design 78 §5.5), for a
      // fraction of the copying and walking. The bound is empirical; under
      // SIM_VERIFY_DIFFS (the test scripts) every diff is checked against the
      // `snapshotForDiff` one and a mismatch throws here, at the reducer.
      //
      // Only reducers that declare `mutatesInPlace` get the record copies (design
      // 136 §6.6): the high-volume reducers are copy-on-write, and for them a
      // reference capture is complete. A plain-function reducer (no Reducer
      // instance) cannot declare, so it is treated as declared.
      const r = reducerWrapper.reducer;
      const useTracker = !this.silent && (
        r instanceof FieldReducer || r instanceof AccountTransactionReducer
      );
      if (useTracker) MutationTracker.begin();
      const inPlace = inPlacePredicateFor(r, this._inPlaceMutable);
      if (this._undo && inPlace !== NO_IN_PLACE) this._undo.beforeInPlace(inPlace);
      const prevCapture = (!this.silent && !useTracker)
        ? captureForDiff(this.state, inPlace) : null;
      const prevVerify  = (prevCapture && _VERIFY_DIFFS) ? uncounted(() => snapshotForDiff(this.state)) : null;
      const reducerExecId = this._makeExecutionId(reducerWrapper.reducer?.id ?? null, actionExecId);

      let reducerNodeId = null;
      const rDate = new Date(this.currentDate);
      if (!this.silent && reducerExecId) {
        this.bus.publish(new ExecutionBusMessage({
          phase:       EXECUTION_PHASES.BEGIN,
          kind:        EXECUTION_KINDS.REDUCER,
          executionId: reducerExecId,
          parentId:    actionExecId ?? null,
          nodeId:      reducerWrapper.reducer?.id ?? null,
          date:        rDate,
          sim:         this,
          data:        { reducer: reducerWrapper.reducer, action, sourceEvent }
        }));
      }
      if (!this.silent && this.graphRecorder) {
        reducerNodeId = this.graphRecorder.beginNode({
          kind:         'reducer',
          name:         reducerWrapper.reducer?.id ?? reducerWrapper.name ?? 'reducer',
          definitionId: reducerWrapper.reducer?.id ?? null,
          parentNodeId: actionNodeId,
          date:         rDate,
        });
      }

      // Reducer observers bracket the call. `before` must capture by VALUE: reducers
      // reached through AccountService mutate state entries IN PLACE, so a token holding
      // an object reference would be compared against itself and see nothing.
      const obsTokens = this._reducerObservers && !this._reducerObservers.isEmpty
        ? this._reducerObservers.before(this.state) : null;

      // The reducer writes the working state in place and emits into a sink the engine
      // owns (design 137 §4.1). Restored in `finally`, so a throw cannot leave a later
      // direct `reduce()` call writing into this one's sink.
      const sink = [];
      const prevSink = swapEmitSink(sink);
      let result;
      try {
        result = reducerWrapper.fn(this.state, action, this.currentDate);
      } finally {
        swapEmitSink(prevSink);
      }
      this.reducerExecutions++;

      if (!result) {
        // A falsy return means "no NEW state object", not "nothing happened": a reducer
        // that delegated to AccountService may have mutated entries in place and still
        // returned nothing. That is exactly the case a by-value observer catches and the
        // diff below cannot, so observers run on this path too.
        // Whatever it emitted is queued as well (design 137 §4.2): a sink does not lose
        // an action because no state object came back with it. Queued before the
        // observers' actions are, matching the order on the main path.
        if (sink.length) {
          actionQueue.unshift(...sink.map((a, i) => {
            const decorated = this.decorateAction(a, action);
            decorated.siblingIndex = i;
            if (reducerNodeId) decorated._emittedByNodeId = reducerNodeId;
            return decorated;
          }));
        }
        if (obsTokens) {
          const obsActions = this._reducerObservers.after(
            this.state, obsTokens, action, this.currentDate);
          if (obsActions.length) {
            actionQueue.unshift(...obsActions.map((a, i) => {
              const decorated = this.decorateAction(a, action);
              decorated.siblingIndex = i;
              if (reducerNodeId) decorated._emittedByNodeId = reducerNodeId;
              return decorated;
            }));
          }
        }
        if (useTracker) MutationTracker.flush(); // discard — no state change
        if (!this.silent && reducerExecId) {
          this.bus.publish(new ExecutionBusMessage({
            phase:       EXECUTION_PHASES.END,
            kind:        EXECUTION_KINDS.REDUCER,
            executionId: reducerExecId,
            parentId:    actionExecId ?? null,
            nodeId:      reducerWrapper.reducer?.id ?? null,
            date:        new Date(this.currentDate),
            sim:         this,
            data:        { reducer: reducerWrapper.reducer, action, sourceEvent, reducerCount: this.reducerExecutions },
            stateDiff:   null
          }));
        }
        if (!this.silent && this.graphRecorder && reducerNodeId) {
          this.graphRecorder.endNode(reducerNodeId);
        }
        continue;
      }

      let nextState;
      let emitted = [];

      if (result.state) {
        nextState = result.state;
      } else {
        nextState = result;
      }

      // Sink first, then a `next` the result carries itself: a plain-function reducer
      // (or one returning `{ state, next }`) still emits the older way.
      let nextArr = sink;
      if (result.next) nextArr = sink.concat(Array.isArray(result.next) ? result.next : [result.next]);
      if (nextArr.length) {
        emitted = nextArr.map((a, i) => {
          const decorated = this.decorateAction(a, action);
          decorated.siblingIndex = i;
          return decorated;
        });
        // Tag each emitted action so _processActionQueue can add the EMITS edge
        // once the action node exists in the graph.
        if (reducerNodeId) {
          for (const a of emitted) { a._emittedByNodeId = reducerNodeId; }
        }
        actionQueue.unshift(...emitted);
      }

      // Only a result that brought its own `next` carries the key; drop it so it never
      // reaches this.state. Rare (plain-function reducers), so the copy is affordable.
      if (Object.hasOwn(nextState, 'next')) {
        const { next: _discarded, ...clean } = nextState;
        nextState = clean;
      }

      this.state = nextState;

      // Observers run AFTER the assignment and BEFORE the diff below, so anything they
      // write is attributed in the journal to the reducer that caused it — a credit and
      // the basis lot it created appear as one entry rather than the ledger drifting in
      // invisibly. Emitted actions are unshifted exactly as `result.next` was above, so
      // they are reduced immediately after the movement that produced them.
      if (obsTokens) {
        const obsActions = this._reducerObservers.after(
          this.state, obsTokens, action, this.currentDate);
        if (obsActions.length) {
          actionQueue.unshift(...obsActions.map((a, i) => {
            const decorated = this.decorateAction(a, action);
            decorated.siblingIndex = i;
            if (reducerNodeId) decorated._emittedByNodeId = reducerNodeId;
            return decorated;
          }));
        }
      }

      let sd = null;
      if (!this.silent) {
        sd = useTracker ? MutationTracker.flush() : diffCaptured(prevCapture, this.state);
        if (prevVerify) _verifyCapturedDiff(sd, uncounted(() => diffStates(prevVerify, this.state)), r ?? reducerWrapper);
        if (reducerExecId) {
          this.bus.publish(new ExecutionBusMessage({
            phase:       EXECUTION_PHASES.END,
            kind:        EXECUTION_KINDS.REDUCER,
            executionId: reducerExecId,
            parentId:    actionExecId ?? null,
            nodeId:      reducerWrapper.reducer?.id ?? null,
            date:        new Date(this.currentDate),
            sim:         this,
            data:        { reducer: reducerWrapper.reducer, action, sourceEvent, reducerCount: this.reducerExecutions },
            stateDiff:   sd
          }));
        }
        if (this.graphRecorder && reducerNodeId) {
          this.graphRecorder.endNode(reducerNodeId, { stateDiff: sd });
        }
      }

      // Journal is recorded regardless of silent so that batch/MC-isolated runs
      // (e.g. ScenarioCompareRunner) can still read journal entries. stateDiff is
      // null in silent mode (state cloning is skipped for performance).
      if (this.journal.enabled) {
        // A journal that keeps nothing (`stream`) gives no entry a UUID, and picks the
        // payload only when a sink asks for it (design 136 §7.2).
        const retain = this.journal.retain;
        const entry = new JournalEntry({
          id:          retain ? crypto.randomUUID() : null,
          date:        new Date(this.currentDate),
          executionId: reducerExecId ?? null,
          event: {
            nodeId: sourceEvent?.id    ?? null,
            type:   sourceEventType,
            name:   sourceEvent?.name  ?? sourceEventType,
            color:  sourceEvent?.color ?? null,
          },
          action: {
            instanceId:   action._instanceId,
            parentId:     action._parentInstanceId ?? null,
            rootId:       action._rootInstanceId   ?? null,
            siblingIndex: action.siblingIndex      ?? 0,
            nodeId:       action._actionId         ?? null,
            type:         action.type,
            name:         action.name              ?? action.type,
            data:         retain ? this._pickPayload(action) : null,
          },
          reducer: {
            nodeId: reducerWrapper.reducer?.id   ?? null,
            name:   reducerWrapper.reducer?.name ?? reducerWrapper.reducer?.id ?? 'unknown',
          },
          stateDiff:          sd,
          emittedInstanceIds: emitted.map(a => a._instanceId),
          emittedTypes:       emitted.map(a => a.type),
        });
        if (!retain && this.journal.needsPayload(entry)) entry.action.data = this._pickPayload(action);
        this.journal.addEntry(entry);
      }
    }
  }

  // ── Breakpoint resume ──────────────────────────────────────────────────────

  /**
   * Re-enter execution from wherever we paused (handler, action, or reducer).
   *
   * The resume strategy per pause type:
   *   handler  → call execute() from the saved handler index
   *   action   → process the saved action queue, then continue remaining handlers
   *   reducer  → finish reducers for the current action, process remaining
   *               action queue, then continue remaining handlers
   *
   * Sets control.resuming = true before re-entering so the node we paused ON
   * (the one with the breakpoint) is not re-triggered immediately.
   *
   * May throw BreakpointSignal if another breakpoint is hit during the resume.
   */
  _resumeFromPendingExecution() {
    const pe = this.control.pendingExecution;
    this.control.pendingExecution = null;
    this.control.resuming = true;

    if (pe.type === 'handler') {
      // Re-enter execute() starting from the handler that triggered the break.
      // resuming=true skips its breakpoint check, then clears itself.
      this.execute(pe.event, {
        startHandlerIdx: pe.handlerIdx,
        stateBefore:     pe.stateBefore,
        eventExecId:     pe.eventExecId,
        eventNodeId:     pe.eventNodeId,
      });

    } else if (pe.type === 'action') {
      // Process the action queue (first entry is the one with the breakpoint).
      // After the queue drains, continue the handler loop.
      this._processActionQueue(pe.actionQueue, pe.sourceEvent, pe.handlerContext, pe.handlerExecId, pe.eventNodeId, pe.handlerNodeId);
      if (pe.handlerContext) {
        this.execute(pe.handlerContext.event, {
          startHandlerIdx: pe.handlerContext.handlerIdx,
          stateBefore:     pe.handlerContext.stateBefore,
          eventExecId:     pe.handlerContext.eventExecId,
          eventNodeId:     pe.handlerContext.eventNodeId,
        });
      }

    } else if (pe.type === 'reducer') {
      // 1. Finish reducers for the current action starting from the saved index.
      //    Emitted actions are prepended to pe.actionQueue for step 2.
      const liveQueue = [...pe.actionQueue];
      this._processReducers(
        pe.action, pe.reducerIdx, pe.reducers,
        liveQueue, pe.sourceEvent, pe.sourceEventType, pe.handlerContext,
        pe.actionExecId, pe.handlerExecId, pe.actionNodeId
      );
      // Publish EXECUTION_END(ACTION) now that all its reducers have completed.
      if (!this.silent) {
        this.bus.publish(new ExecutionBusMessage({
          phase:       EXECUTION_PHASES.END,
          kind:        EXECUTION_KINDS.ACTION,
          executionId: pe.actionExecId,
          parentId:    pe.handlerExecId ?? null,
          nodeId:      pe.action._actionId ?? null,
          date:        new Date(this.currentDate),
          sim:         this,
          data:        { action: pe.action, sourceEvent: pe.sourceEvent }
        }));
        if (this.graphRecorder && pe.actionNodeId) {
          this.graphRecorder.endNode(pe.actionNodeId);
        }
      }
      // 2. Process remaining actions (including anything emitted in step 1).
      this._processActionQueue(liveQueue, pe.sourceEvent, pe.handlerContext, pe.handlerExecId, pe.eventNodeId, pe.handlerNodeId);
      // 3. Continue remaining handlers.
      if (pe.handlerContext) {
        this.execute(pe.handlerContext.event, {
          startHandlerIdx: pe.handlerContext.handlerIdx,
          stateBefore:     pe.handlerContext.stateBefore,
          eventExecId:     pe.handlerContext.eventExecId,
          eventNodeId:     pe.handlerContext.eventNodeId,
        });
      }
    }
  }

  // ── Undo (design 139) ─────────────────────────────────────────────────────

  /**
   * Turn the undo log on from this point of the run. Events before it cannot be undone.
   * @param {{ verify?: boolean }} [o] verify: check every record as it closes (§7)
   * @returns {UndoLog}
   */
  enableUndo({ verify = false } = {}) {
    if (!this._undo) this._undo = new UndoLog(this, { verify: verify || _UNDO_VERIFY });
    this._undoReplacesCheckpoints = true;
    return this._undo;
  }

  /** The undo log, or null when it is off. */
  get undoLog() { return this._undo; }

  /**
   * Undo the newest event, or the event paused inside if a breakpoint stopped it.
   * The state, the queue, the clock, the RNG cursor, the ids, the counters, the journal
   * and the history checkpoints return to where they were before it.
   * @returns {object|null} the undone event, or null when there is nothing to undo
   */
  undoEvent() {
    if (!this._undo) throw new Error('undoEvent: the undo log is off (opts.undo or enableUndo())');
    const rec = this._undoOne();
    if (rec) this._afterUndo();
    return rec?.event ?? null;
  }

  /**
   * Undo back to a position: a date (the state a fresh `stepTo(date)` leaves: every event
   * dated after it is undone, the clock reads it, and a year-boundary sampler has filed
   * where the clock stopped), or `{ eventIndex }` (that many events remain done).
   * Publishes one SIM_REWOUND for the whole rewind.
   * @param {Date|{eventIndex: number}} target
   * @returns {number} events undone
   */
  undoTo(target) {
    if (!this._undo) throw new Error('undoTo: the undo log is off (opts.undo or enableUndo())');
    let n = 0;
    if (target && !(target instanceof Date) && typeof target === 'object' && 'eventIndex' in target) {
      while (this._undo.length > target.eventIndex && this._undoOne()) n++;
    } else {
      const t = this.normalizeDate(new Date(target));
      this._assertNotBeforeStart(t, 'undoTo');
      while (this._undo.newestEvent() && this._undo.newestEvent().date > t && this._undoOne()) n++;
      if (n === 0 && !(this.currentDate > t)) return 0;   // nothing after t: never forward
      this.currentDate = t;
      // A fresh stepTo(t) ends by filing the sample where the clock stopped.
      this._flushFinalSample();
    }
    this._afterUndo();
    return n;
  }

  /**
   * Paused inside an event, step back one reducer (design 139 Q1, phase 3): undo the
   * half-run event, then run it again to a pause before the reducer that ran last.
   * Breakpoints are off for that replay, so one set earlier in the event cannot stop it
   * short. Paused before the event's first reducer, this undoes the event and leaves the
   * sim before it, unpaused.
   *
   * @returns {{ event: object, reducerRun: number|null }|null} the event, and the reducer
   *   run now paused before (null when the event was undone whole); null when not paused
   *   inside an event
   */
  stepBackReducer() {
    if (!this._undo) throw new Error('stepBackReducer: the undo log is off (opts.undo or enableUndo())');
    const pe = this.control.pendingExecution;
    if (!pe || !this._undo.current) return null;
    const event = this._undo.current.event;
    const done  = pe.reducerRun ?? 0;
    this.undoEvent();
    if (done === 0) return { event, reducerRun: null };

    const c = this.control;
    const enabled = c.breakpointsEnabled;
    c.breakpointsEnabled = false;
    c.pauseAtReducerRun  = done - 1;
    try {
      this.stepTo(new Date(event.date));
    } finally {
      c.breakpointsEnabled = enabled;
      c.pauseAtReducerRun  = null;
    }
    if (!c.pendingExecution) {
      throw new Error(`stepBackReducer: replaying ${event.type} did not reach reducer run ${done - 1}`);
    }
    return { event, reducerRun: done - 1 };
  }

  /** Remove the runtime layer of the execution graph and the recorder's open state. */
  /** Empty the sampler's series: the state before any event has filed no sample (#816). */
  _clearSamples() {
    this._samples = [];          // new array: a caller may still hold the old run's
    this._sampleYearIndex.clear();
    this._eventsSinceSample = 0;
  }

  _clearExecutionGraph() {
    if (!this.executionGraph) return;
    this.executionGraph.graph.clearLayer('execution');
    this.graphRecorder._pendingSchedules = [];
    this.graphRecorder._nodeStack = [];
  }

  /** Undo one record and clear the pause it may have been taken in. */
  _undoOne() {
    const rec = this._undo.undoOne();
    if (!rec) return null;
    const c = this.control;
    c.pendingExecution = null;
    c.paused           = false;
    c.breakpointHit    = null;
    c.resuming         = false;
    return rec;
  }

  /** Cut back what is cheaper to cut once per rewind, and say the sim moved. */
  _afterUndo() {
    this._undo.trimObservers();
    if (this.silent) return;
    this.bus.publish(new SimRewoundMessage({
      date:       new Date(this.currentDate),
      seq:        this.journal._seq,
      eventIndex: this._undo.length,
      eventCount: this.eventExecutions,
      sim:        this,
    }));
  }

  /*  SNAPSHOT SUPPORT — delegated to SimulationHistory */
  takeSnapshot()            { return this.history.takeSnapshot(); }
  /**
   * A copy of the pending queue, for a snapshot.
   *
   * `data` is copied a level down, not shared. A shallow `{ ...e }` leaves every snapshot event
   * pointing at the LIVE sim's `data` object, and design 39 §14.9.4 measured what that costs: the
   * MPC's forward-effective re-target shims rewrite `sim.queue.data` in place on a rollout, wrote
   * straight through into the controller's snapshot, and the next candidate in the same fan
   * inherited the previous one's committed amounts. A snapshot has to be a value.
   */
  cloneQueue() {
    return this.queue.data.map(e => ({
      ...e, date: new Date(e.date), ...(e.data ? { data: { ...e.data } } : {}),
    }));
  }
  restoreSnapshot(i)        { return this.history.restoreSnapshot(i); }
  rewind(steps)             { return this.history.rewind(steps); }
  /** A rewind target before the start has no state to restore (#620). */
  _assertNotBeforeStart(t, op) {
    if (t < this.startDate) {
      throw new SimulationClockError(
        `${op}(${_isoDay(t)}) is before this simulation's start ${_isoDay(this.startDate)}: there is `
        + 'no state to restore before it. Rewind to the start (rewindToStart) instead.',
        { target: t, clock: new Date(this.currentDate) });
    }
  }

  /**
   * Back to the start checkpoint: no event done. Publishes SIM_REWOUND, as an undo does
   * for its position, so the stores that accumulate per event (chart, field series, the
   * execution graph's views) empty themselves (#818).
   */
  rewindToStart() {
    const out = this.history.rewindToStart();
    if (!this.silent) {
      this.bus.publish(new SimRewoundMessage({
        date:       new Date(this.currentDate),
        seq:        this.journal._seq,
        eventIndex: this._undo?.length ?? 0,
        eventCount: 0,                 // no event done, whichever branch restored
        sim:        this,
      }));
    }
    return out;
  }
  /** Back (or forward) to `date`: by the undo log when it is on, else checkpoint + replay. */
  rewindToDate(date) {
    this._assertNotBeforeStart(this.normalizeDate(new Date(date)), 'rewindToDate');
    if (this._undo && this.normalizeDate(new Date(date)) < this.currentDate) {
      this.undoTo(date);
      return;
    }
    return this.history.rewindToDate(date);
  }
  replayTo(date)            { return this.history.replayTo(date); }

  /**
   * Run every queued event up to and including `targetDate`, then park the clock
   * there. Forward-only: a target behind the clock throws SimulationClockError.
   *
   * @param {Date}   targetDate
   * @param {object} [o]
   * @param {'throw'|'warn'|'off'} [o.pastEnd] Override this sim's
   *   `pastEndPolicy` for this call — see the constructor. Use `'off'` only when a
   *   half-advanced world past simEnd is genuinely what you're after.
   * @throws {SimulationHorizonError} when `targetDate` is past simEnd and the
   *   policy is `'throw'` (the default for any sim built from a scenario).
   */
  stepTo(targetDate, { pastEnd = this.pastEndPolicy } = {}) {
    let end = this.normalizeDate(targetDate);

    // ── Horizon guard ─────────────────────────────────────────────────────
    // Past simEnd the bounded event series are exhausted, so the loop below runs
    // whatever self-rescheduling ticks remain and then parks the clock at `end` —
    // a world that keeps compounding without earning, spending or paying tax.
    // See SimulationHorizonError.
    if (this.simEnd && end > this.simEnd && pastEnd !== 'off') {
      const msg =
        `stepTo(${_isoDay(end)}) is past this simulation's horizon simEnd=${_isoDay(this.simEnd)}. `
        + 'The scenario schedules its event series only out to simEnd, so past it the world is '
        + 'half-advanced: income, expenses and tax settles have stopped while self-rescheduling '
        + 'ticks keep compounding. Step to simEnd or earlier, raise the scenario\'s simEnd, or '
        + "pass { pastEnd: 'off' } if that is genuinely what you want.";
      if (pastEnd === 'warn') {
        console.warn(`[Simulation] ${msg} Clamping to simEnd.`);
        end = this.simEnd;
      } else {
        throw new SimulationHorizonError(msg, { target: end, simEnd: this.simEnd });
      }
    }

    // ── Forward only (#620) ───────────────────────────────────────────────
    // Running events cannot undo them: parking the clock behind the state would make every
    // later step date the state wrongly. Going back is a rewind (rewindToDate / undoTo).
    if (end < this.currentDate) {
      throw new SimulationClockError(
        `stepTo(${_isoDay(end)}) is behind the clock ${_isoDay(this.currentDate)}. stepTo runs `
        + 'events forward only; to go back, use rewindToDate (or undoTo with the undo log on).',
        { target: end, clock: new Date(this.currentDate) });
    }

    // ── Resume from a mid-event pause (handler / action / reducer) ─────────
    if (this.control.pendingExecution) {
      try {
        this._resumeFromPendingExecution();
      } catch (e) {
        if (e instanceof BreakpointSignal) return; // paused again, control.paused set by thrower
        throw e;
      }
      if (this.control.paused) return;
    }

    while (this.queue.size() > 0) {
      const next = this.queue.peek();
      if (next.date > end) break;

      // Year-boundary sampling (design 82 §4): this event belongs to a later year
      // than the clock reads, so the intervening years are complete — sample them
      // BEFORE it lands, while the state is still the state they ended on.
      if (this._undo) this._undo.markSamples(next);
      this._sampleCompletedYearsBefore(next.date);

      // Take the initial snapshot before the first event fires so that
      // rewindToStart() + stepTo() replays ALL events (queue still contains this event).
      if (this.history.enableSnapshots && this.history.snapshots.length === 0) {
        this.history.takeSnapshot();
      }

      // ── Event-level breakpoint ────────────────────────────────────────
      if (
        this.control.breakpointsEnabled &&
        !this.control.resuming &&
        this.control.breakpointNodes.has(next.id ?? '')
      ) {
        this.control.paused = true;
        this.control.breakpointHit = { stage: 'event:start', node: next };
        this.bus.publish(new BreakpointHitMessage({
          date:   new Date(this.currentDate),
          nodeId: next.id,
          kind:   next.kind ?? 'event',
          stage:  'event:start'
        }));
        return; // Leave event in the queue — resume will execute it
      }

      // Past the event-level check — clear resuming for the rest of this cycle.
      this.control.resuming = false;

      if (this._undo) this._undo.begin(next);
      this.queue.pop();
      this.currentDate = next.date;

      try {
        this._eventReducerRun = 0;
        this.execute(next);
      } catch (e) {
        if (e instanceof BreakpointSignal) {
          const node = e.context.node;
          // ActionDefinition workaround: actions use _actionId, others use id. See #134
          const nodeId = node.kind === 'action' ? node._actionId : node.id;
          this.bus.publish(new BreakpointHitMessage({
            date:   new Date(this.currentDate),
            nodeId: nodeId,
            kind:   node.kind ?? 'unknown',
            stage:  e.context.stage
          }));
          return; // control.paused set by _shouldPause path
        }
        throw e;
      }

      // Soft-end: a reducer set scenarioComplete (e.g. all persons deceased).
      // simEnd remains the hard cap; this is Path A from design/27 §2.1. Before
      // breaking, settle the final partial tax year so its accrued liability is
      // not stranded out of the terminal snapshot (design/68 Gap 2).
      if (this.state?.scenarioComplete) {
        this._flushTerminalTaxSettles();
        break;
      }
    }

    this.currentDate = end;
    // Year-boundary sampling: record where the clock stopped. After the assignment
    // above, so a mid-year scrub is stamped at the instant the caller asked for
    // rather than at whatever event happened to be last.
    this._flushFinalSample();
  }

  /**
   * design/68 Gap 2 — on last-survivor termination, fire the current partial
   * fiscal year's pending tax settle for each country before the run loop
   * breaks. The settle series reschedules one occurrence at a time, so at most
   * one TAX_SETTLE_US, one TAX_SETTLE_AU and one TAX_FILE_US sit in the queue at any moment:
   * exactly the settles whose fiscal year contains the death, covering the
   * income accrued up to death. They are executed in date order against the live
   * state — currentPeriods is still the active period, since no PERIOD_ADVANCE
   * for that country falls between a mid-year death and its own year-end settle.
   * Without this, the final year's income tax (both countries) vanishes from the
   * ending net worth / bequest. Composes with Gap 1 (the AU settle files the
   * now-deceased's per-person return) and Gap 4 (super death benefit).
   */
  _flushTerminalTaxSettles() {
    // TAX_FILE_US joins them (design 94 §8.1l): it is scheduled only when a §1091 amendment
    // is outstanding, so a death before the April filing would otherwise lose the correction
    // entirely. Inert when none is pending — nothing of that type is in the queue.
    const SETTLE_TYPES = new Set(['TAX_SETTLE_US', 'TAX_SETTLE_AU', 'TAX_FILE_US']);
    // Earliest still-pending node per settle type (the current partial year).
    const earliest = new Map();
    for (const node of this.queue.data) {
      if (!SETTLE_TYPES.has(node.type)) continue;
      const cur = earliest.get(node.type);
      if (!cur || node.date < cur.date) earliest.set(node.type, node);
    }

    const pending = [...earliest.values()].sort((a, b) => a.date - b.date);
    for (const node of pending) {
      if (this._undo) this._undo.begin(node);
      this.queue.removeByKey(node.instanceId);
      this.currentDate = node.date;
      try {
        this._eventReducerRun = 0;
        this.execute(node);
      } catch (e) {
        // Ignore breakpoints during the terminal flush — the run is ending.
        if (e instanceof BreakpointSignal) continue;
        throw e;
      }
    }
  }

  findSnapshotIndex(target) { return this.history.findSnapshotIndex(target); }

  branch() {
    // The branch inherits the horizon: it replays the same queue, so stepping it
    // past simEnd is the same mistake as stepping the parent past simEnd.
    const clone = new Simulation(this.currentDate, {
      opts: { simEnd: this.simEnd, pastEndPolicy: this.pastEndPolicy },
    });

    // From where the sim stands, not from its latest checkpoint: a checkpoint is up to
    // `snapshotInterval` events old, and with the undo log on only the start one exists.
    clone.currentDate = new Date(this.currentDate);
    clone.state = cloneState(this.state);
    clone.rngState = this.rngState;
    clone.nextEventInstanceId = this.nextEventInstanceId;
    clone.queue.restoreData(this.cloneQueue());

    return clone;
  }

  /**
   * Prepare an Action instance for the queue: assign a UUID instanceId if not
   * already set (e.g. legacy manually-constructed actions), then record
   * parentage and broadcast the instance on the simulation bus.
   *
   * @param {Action} action
   * @param {Action|null} parent
   * @returns {Action}
   */
  decorateAction(action, parent = null) {
    const clone = Object.create(Object.getPrototypeOf(action));
    Object.assign(clone, action);

    if (!clone._instanceId) {
      clone._instanceId = generateActionId();
    }
    clone._parentInstanceId = parent?._instanceId ?? null;
    clone._rootInstanceId   = parent?._rootInstanceId ?? parent?._instanceId ?? null;

    return clone;
  }

  /**
   * Extract the field information for the graph, must become a structuredClonable object
   * @param action
   * @param parent
   * @returns {*&{_id: number, _parent, _root}}
   */
  cloneObjectFields(action) {
    return {...action };
  }

}


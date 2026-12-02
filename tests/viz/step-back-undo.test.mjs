/*
 * Copyright (c) 2026 Terry Packer.
 *
 * Licensed under the Apache License, Version 2.0 (the "License");
 * you may not use this file except in compliance with the License.
 * You may obtain a copy of the License at
 *
 *     http://www.apache.org/licenses/LICENSE-2.0
 */

/**
 * Step back by the undo log in the workbench (design 139 phase 2): TimeControls undoes
 * instead of replaying, the sim publishes one SIM_REWOUND, and the stores that
 * accumulate per event cut themselves back on it.
 */

import assert from 'node:assert/strict';

import { TimeControls }      from '../../src/visualization/time-controls.js';
import { Simulation }        from '../../src/simulation-framework/simulation.js';
import { Reducer }           from '../../src/simulation-framework/reducers.js';
import { onSimStateChange, ExecutionBusMessage, SimRewoundMessage,
         EXECUTION_KINDS, EXECUTION_PHASES } from '../../src/simulation-framework/bus-messages.js';
import { EventBus }          from '../../src/simulation-framework/event-bus.js';
import { ChartView }         from '../../src/visualization/chart/chart-view.js';
import { FieldSeriesStore }  from '../../src/visualization/state/field-series-store.js';
import { ChartPresenter }    from '../../src/visualization/chart/chart-presenter.js';
import { ChartController }   from '../../src/visualization/chart/chart-controller.js';
import { WatchCapture }      from '../../src/visualization/watchlist/watch-capture.js';
import { SimulationSync }    from '../../src/services/simulation-sync.js';

global.requestAnimationFrame = cb => { cb(0); return 1; };
global.cancelAnimationFrame  = () => {};

// ─── A small sim with the log on ─────────────────────────────────────────────

class Add extends Reducer {
  constructor() { super(); this.id = 'r-add'; }
  reduce(state, action) { return this.newState(state, { n: state.n + action.by }); }
}

const START = new Date(Date.UTC(2025, 0, 1));
const END   = new Date(Date.UTC(2030, 0, 1));

/** Quarterly ticks; each adds its month's index, so every date has its own value. */
function makeSim({ undo = true } = {}) {
  const sim = new Simulation(START, { initialState: { n: 0 }, opts: { undo } });
  // Derived from the date alone, so a replay from the start adds the same amounts.
  sim.register('TICK', ({ date }) => [{ type: 'ADD', by: 1 + date.getUTCMonth() + 12 * (date.getUTCFullYear() - 2025) }]);
  sim.reducers.registerReducer('ADD', new Add());
  sim.scheduleQuarterly({ startDate: START, type: 'TICK' });
  return sim;
}

/** The value a fresh run has at `date`. */
function freshN(date) {
  const sim = makeSim({ undo: false });
  sim.stepTo(date);
  return sim.state.n;
}

function makeControls(sim) {
  const slider = { value: 0 };
  const label  = { textContent: '' };
  const resets = [];
  const timelineUpdates = [];
  const tc = new TimeControls({
    scenario:        { sim, simStart: START, simEnd: END },
    configPresenter: { resetForReplay() {} },
    timelineView:    { update() { timelineUpdates.push(1); }, reset() {} },
    chartView:       null,
    timeLabel:       label,
    timeSlider:      slider,
    onReset:         (date, state) => resets.push({ date: new Date(date), n: state.n }),
  });
  return { tc, slider, label, resets, timelineUpdates };
}

const pctOf = d => (d.getTime() - START.getTime()) / (END.getTime() - START.getTime());

// ─── TimeControls ─────────────────────────────────────────────────────────────

test('stepBack after stepForward undoes to the previous step, with no replay', () => {
  const sim = makeSim();
  const { tc, resets, timelineUpdates } = makeControls(sim);
  for (let i = 0; i < 4; i++) tc.stepForward();
  const rewound = [];
  sim.bus.subscribe('SIM_REWOUND', m => rewound.push(m));
  const stepTo = sim.stepTo.bind(sim);
  let replayed = 0;
  sim.stepTo = d => { replayed++; return stepTo(d); };

  const at = tc.stepBack();
  assert.equal(replayed, 0, 'step back must not replay');
  assert.equal(rewound.length, 1, 'one SIM_REWOUND');
  assert.equal(sim.state.n, freshN(at), 'the state a fresh run has at the target');
  assert.deepEqual(resets.at(-1), { date: at, n: sim.state.n }, 'state panel and cards repainted');
  assert.ok(timelineUpdates.length > 0, 'the timeline re-reads the journal');
});

test('stepBack with no step history goes to the previous event date in the log', () => {
  const sim = makeSim();
  const { tc } = makeControls(sim);
  sim.stepTo(new Date(Date.UTC(2026, 6, 15)));
  const events = sim.undoLog.records.map(r => r.event.date);
  // The clock is parked after the newest event: the first step back lands on it, the
  // next on the one before.
  tc.stepBack();
  assert.equal(+sim.currentDate, +events.at(-1));
  assert.equal(sim.state.n, freshN(events.at(-1)));
  tc.stepBack();
  assert.equal(+sim.currentDate, +events.at(-2));
  assert.equal(sim.state.n, freshN(events.at(-2)));
});

test('a rewind cannot go behind an edit: the log is the floor (design 139 Q4)', () => {
  const sim = makeSim();
  const { tc } = makeControls(sim);
  sim.stepTo(new Date(Date.UTC(2026, 0, 2)));
  // An edit applied to the live sim clears the log.
  const sync = new SimulationSync({ bus: new EventBus(), simulationRegistry: { getPrimary: () => sim } });
  sync._handle({ actionType: 'NONE', item: null });
  assert.equal(sim.undoLog.length, 0);
  const editAt = new Date(sim.currentDate);
  sim.stepTo(new Date(Date.UTC(2027, 0, 2)));
  const nAtEdit = freshN(editAt);
  tc.rewindTo(0);
  assert.equal(+sim.currentDate, +editAt, 'stopped at the edit');
  assert.equal(sim.state.n, nAtEdit);
});

test('rewindTo forward runs on to the target, with breakpoints off', () => {
  const sim = makeSim();
  const { tc } = makeControls(sim);
  sim.stepTo(new Date(Date.UTC(2026, 0, 2)));
  const target = new Date(Date.UTC(2028, 0, 2));
  let enabledDuring = null;
  const stepTo = sim.stepTo.bind(sim);
  sim.stepTo = d => { enabledDuring = sim.control.breakpointsEnabled; return stepTo(d); };
  tc.rewindTo(pctOf(target));
  assert.equal(enabledDuring, false);
  assert.equal(sim.control.breakpointsEnabled, true);
  assert.equal(sim.state.n, freshN(sim.currentDate));
});

test('without the log, rewindTo still replays from the start', () => {
  const sim = makeSim({ undo: false });
  const { tc } = makeControls(sim);
  sim.stepTo(new Date(Date.UTC(2028, 0, 2)));
  const at = new Date(Date.UTC(2026, 3, 2));
  tc.rewindTo(pctOf(at));
  assert.equal(sim.state.n, freshN(sim.currentDate));
});

// ─── Stores ───────────────────────────────────────────────────────────────────

test('ChartView.truncateTo drops points and rate samples after the date, keeps those on it', () => {
  document.body.innerHTML = '<div><canvas id="c"></canvas></div>';
  const view = new ChartView({ canvas: document.getElementById('c'), simStart: START, simEnd: END });
  const d = m => new Date(Date.UTC(2025, m, 1));
  for (let m = 0; m < 6; m++) {
    view.addSnapshot(d(m), { a: m, b: 10 * m });
    view.addRateSample(d(m), { effectiveExchangeRates: { USD_AUD: 1 + m / 10 } });
  }
  const dataA = view._seriesMap.get('a').dataArr;
  view.truncateTo(d(3));
  assert.equal(view._seriesMap.get('a').dataArr, dataA, 'the series array keeps its identity');
  assert.deepEqual(dataA.map(p => p[1]), [0, 1, 2, 3]);
  assert.deepEqual(view._seriesMap.get('b').dataArr.map(p => p[1]), [0, 10, 20, 30]);
  assert.deepEqual(view._rateTrack.map(r => r.t), [0, 1, 2, 3].map(m => +d(m)));
});

test('FieldSeriesStore: truncateTo drops live points after the date; backfill reads the log', () => {
  const store = new FieldSeriesStore();
  const d = m => new Date(Date.UTC(2025, m, 1));
  for (let m = 0; m < 5; m++) store.append('n', d(m), m);
  store.truncateTo(d(2));
  assert.deepEqual(store.get('n').map(p => p.value), [0, 1, 2]);

  const sim = makeSim();
  sim.stepTo(new Date(Date.UTC(2026, 6, 15)));
  const fromLog = new FieldSeriesStore();      // no live buffer: the backfill answers
  fromLog.undoLog = sim.undoLog;
  const { series, backfilled } = fromLog.getOrBackfill('n');
  assert.equal(backfilled, false, 'one point per event date is not a coarse series');
  assert.equal(series.length, sim.undoLog.records.length);
  for (const { date, value } of series) assert.equal(value, freshN(date));
});

test('onSimStateChange fires after an event and after a rewind, and unsubscribes both', () => {
  const bus = new EventBus();
  const got = [];
  const off = onSimStateChange(bus, m => got.push(m.type));
  bus.publish(new ExecutionBusMessage({ phase: EXECUTION_PHASES.END, kind: EXECUTION_KINDS.EVENT,
    executionId: 'x', nodeId: null, date: START, sim: null }));
  bus.publish(new ExecutionBusMessage({ phase: EXECUTION_PHASES.END, kind: EXECUTION_KINDS.REDUCER,
    executionId: 'y', nodeId: null, date: START, sim: null }));
  bus.publish(new SimRewoundMessage({ date: START, seq: 0, eventIndex: 0 }));
  assert.deepEqual(got, ['EXECUTION_END', 'SIM_REWOUND']);
  off();
  bus.publish(new SimRewoundMessage({ date: START, seq: 0, eventIndex: 0 }));
  assert.equal(got.length, 2);
});

test('paused inside an event, stepBack goes back one reducer, not one date', () => {
  const sim = new Simulation(START, { initialState: { a: 0, b: 0 }, opts: { undo: true } });
  class Inc extends Reducer {
    constructor(id, f) { super(); this.id = id; this.f = f; }
    reduce(s) { return this.newState(s, { [this.f]: s[this.f] + 1 }); }
  }
  sim.register('TICK', () => [{ type: 'STEP' }]);
  sim.reducers.registerReducer('STEP', new Inc('r-a', 'a'));
  sim.reducers.registerReducer('STEP', new Inc('r-b', 'b'));
  sim.scheduleQuarterly({ startDate: START, type: 'TICK' });
  const { tc, resets } = makeControls(sim);
  sim.stepTo(new Date(Date.UTC(2025, 6, 2)));            // three TICKs done
  sim.control.breakpointNodes.set('r-b', true);
  sim.stepTo(new Date(Date.UTC(2025, 9, 2)));            // fourth paused before r-b
  assert.deepEqual([sim.state.a, sim.state.b], [4, 3]);

  tc.stepBack();
  assert.equal(sim.control.breakpointHit.node.id, 'r-a');
  assert.deepEqual([sim.state.a, sim.state.b], [3, 3]);
  assert.deepEqual(resets.at(-1).date, sim.currentDate);

  tc.stepBack();                                          // before the first reducer: the event goes
  assert.equal(sim.control.paused, false);
  assert.deepEqual([sim.state.a, sim.state.b], [3, 3]);
  // Now date steps. The clock was parked after the third TICK, so the first lands on it.
  tc.stepBack();
  assert.equal(+sim.currentDate, Date.UTC(2025, 6, 1));
  assert.deepEqual([sim.state.a, sim.state.b], [3, 3]);
  tc.stepBack();
  assert.deepEqual([sim.state.a, sim.state.b], [2, 2]);
});

// ─── #818: stores keep the points of events still done, not of a date ─────────────

class AddWithRate extends Reducer {
  constructor() { super(); this.id = 'r-add-rate'; }
  reduce(state, action) {
    const n = state.n + action.by;
    return this.newState(state, { n, effectiveExchangeRates: { USD_AUD: 1 + n / 1000 } });
  }
}

/** Two events on every quarterly date, each changing `n` and the rate. */
function sharedDateSim() {
  const sim = new Simulation(START, {
    initialState: { n: 0, effectiveExchangeRates: { USD_AUD: 1 }, inflationAccumulator: {} },
    opts: { undo: true },
  });
  sim.register('A', () => [{ type: 'ADD', by: 1 }]);
  sim.register('B', () => [{ type: 'ADD', by: 100 }]);
  sim.reducers.registerReducer('ADD', new AddWithRate());
  sim.scheduleQuarterly({ startDate: START, type: 'A' });
  sim.scheduleQuarterly({ startDate: START, type: 'B' });
  return sim;
}

/** The workbench's per-event stores, wired to `sim` as workbench-app wires them. */
function wireStores(sim) {
  document.body.innerHTML = '<div><canvas id="c"></canvas></div>';
  const view      = new ChartView({ canvas: document.getElementById('c'), simStart: START, simEnd: END });
  const presenter = new ChartPresenter({ controller: new ChartController(), view });
  presenter.wireSimBus(sim.bus);
  presenter.activatePath('n');
  const store   = new FieldSeriesStore();
  const capture = new WatchCapture({ fieldStore: store });
  capture.setPaths(['n']);
  capture.wireSimBus(sim.bus);
  sim.bus.subscribe('SIM_REWOUND', (m) => store.rewound(m));
  const points = () => (store.get('n') ?? []).map(p => p.value);
  const chart  = () => { presenter._doRender(); return (view._seriesMap.get('n')?.dataArr ?? []).map(p => [...p]); };
  const rates  = () => { presenter._doRender(); return view._rateTrack.map(r => [r.t, r.state.effectiveExchangeRates.USD_AUD]); };
  return { points, chart, rates };
}

test('#818: stepping back one of two events on a date drops exactly its points', () => {
  const sim = sharedDateSim();
  const { points, chart, rates } = wireStores(sim);
  const D = new Date(Date.UTC(2026, 0, 1));
  sim.stepTo(D);
  const all = points(), allChart = chart(), allRates = rates();
  assert.equal(all.length, sim.eventExecutions, 'one point per event');
  assert.equal(allChart.at(-1)[0], D.getTime(), 'the last date has two events');

  sim.undoEvent();                           // the second event on D
  assert.deepEqual(points(), all.slice(0, -1), 'the store keeps every event still done');
  const back = chart();
  assert.equal(back.length, allChart.length, 'D still has a done event, so its point stays…');
  assert.deepEqual(back.at(-1), [D.getTime(), sim.state.n], '…with the value after that event');
  assert.deepEqual(rates().at(-1), [D.getTime(), sim.state.effectiveExchangeRates.USD_AUD]);

  sim.undoEvent();                           // the first event on D too
  assert.deepEqual(points(), all.slice(0, -2));
  assert.deepEqual(chart(), allChart.slice(0, -1), 'no event on D is done: its point goes');
  assert.ok(rates().every(([t]) => t < D.getTime()));

  sim.stepTo(D);                             // forward again: the same as the first time
  assert.deepEqual(points(), all);
  assert.deepEqual(chart(), allChart);
  assert.deepEqual(rates(), allRates);
});

test('#818: a step back after an edit keeps the points before the edit; a reset empties all', () => {
  const sim = sharedDateSim();
  const { points, chart } = wireStores(sim);
  sim.stepTo(new Date(Date.UTC(2026, 0, 1)));
  const before = points();
  sim.undoLog.clear();                       // an edit clears the log (design 139 Q4)
  sim.stepTo(new Date(Date.UTC(2026, 3, 1)));
  sim.undoEvent();
  sim.undoEvent();                           // the log is empty again: eventIndex 0
  assert.equal(sim.undoLog.length, 0);
  assert.deepEqual(points(), before, 'the events before the edit are still done');
  assert.equal(chart().length, before.length / 2);

  sim.history.resetForReplay();
  sim.rewindToStart();
  assert.deepEqual(points(), []);
  assert.deepEqual(chart(), []);
});

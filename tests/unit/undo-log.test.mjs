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
 * The event-level undo log (design 139 phase 1, gates §7).
 *
 * UNDO-1  undo lands where a fresh run lands (state, queue, RNG, ids, counters, journal)
 * UNDO-2  forward, undo, forward equals forward
 * UNDO-3  a half-run event (paused at a reducer breakpoint) undoes to the event's start
 * UNDO-4…  the traps design 139 §2.4 found, the handler declaration (§4.2), and what
 *          UNDO_VERIFY must catch
 */

import { test } from 'node:test';
import assert   from 'node:assert/strict';

import { Simulation }                     from '../../src/simulation-framework/simulation.js';
import { HandlerEntry }                   from '../../src/simulation-framework/handlers.js';
import { Reducer }                        from '../../src/simulation-framework/reducers.js';
import { loadScenarioSim }                from '../helpers/scenario-harness.js';

const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi;

/** Everything the engine owns that undo must put back, as one comparable string. */
function fingerprint(sim, { checkpoints = true } = {}) {
  const q = sim.queue.data.slice().sort((a, b) =>
    (a.date - b.date) || ((a.order ?? 0) - (b.order ?? 0)) || (a.instanceId - b.instanceId));
  return JSON.stringify({
    date:     sim.currentDate,
    state:    sim.state,
    queue:    q,
    rng:      sim.rngState,
    nextId:   sim.nextEventInstanceId,
    counters: [sim.eventExecutions, sim.handlerExecutions, sim.actionExecutions, sim.reducerExecutions],
    execCounts: [...sim._executionCounts],
    unreduced:  [...sim.unreducedActionTypes],
    eventCounter: sim.history.eventCounter,
    checkpoints:  checkpoints ? sim.history.snapshots.length : null,
    journalSnaps: [...sim.journal.snapshots.keys()],
  }).replace(UUID, 'U');
}

function journalOf(sim) {
  return JSON.stringify(sim.journal.journal).replace(UUID, 'U');
}

const PLAN = { simStart: Date.UTC(2026, 0, 1), simEnd: Date.UTC(2027, 6, 1), telemetry: 'full' };

function planSim({ undo = true } = {}) {
  const { sim } = loadScenarioSim(PLAN);
  if (undo) sim.enableUndo({ verify: true });
  return sim;
}

// ─── UNDO-0: off unless asked for ─────────────────────────────────────────────

test('UNDO-0: the log is off by default, so a run pays nothing for it', { skip: process.env.UNDO_VERIFY === 'on' }, () => {
  const sim = new Simulation(new Date(Date.UTC(2025, 0, 1)));
  assert.equal(sim.undoLog, null);
  const { sim: plan } = loadScenarioSim({ ...PLAN, telemetry: 'off' });
  assert.equal(plan.undoLog, null);
  assert.throws(() => plan.undoEvent(), /undo log is off/);
});

// ─── UNDO-1: undo lands where a fresh run lands ───────────────────────────────

test('UNDO-1: on the default plan, undoing to a date equals a fresh run to that date', () => {
  const end = new Date(PLAN.simEnd);
  const sim = planSim();
  sim.stepTo(end);
  assert.ok(sim.undoLog.length > 100, `expected a run with many events, got ${sim.undoLog.length}`);

  // Walk back through the run, comparing against a fresh run at each stop.
  const stops = [];
  for (let t = PLAN.simEnd - 17 * 86400000; t > PLAN.simStart; t -= 41 * 86400000) stops.push(new Date(t));
  stops.push(new Date(PLAN.simStart));
  for (const at of stops) {
    sim.undoTo(at);
    const fresh = planSim({ undo: false });
    fresh.stepTo(at);
    assert.equal(fingerprint(sim), fingerprint(fresh), `engine state at ${at.toISOString().slice(0, 10)}`);
    assert.equal(journalOf(sim), journalOf(fresh), `journal at ${at.toISOString().slice(0, 10)}`);
  }
});

test('UNDO-1: undoing every event returns the sim to its loaded state', () => {
  const sim = planSim();
  // stepTo takes checkpoint 0 before the first event, outside any record; checkpoints
  // are dropped in phase 2, so the comparison leaves them out.
  const before = fingerprint(sim, { checkpoints: false });
  sim.stepTo(new Date(PLAN.simEnd));
  const n = sim.undoLog.length;
  assert.equal(sim.undoTo({ eventIndex: 0 }), n);
  assert.equal(sim.undoEvent(), null, 'nothing left to undo');
  // undo leaves the clock at the first event's date only if the run started there; the
  // loaded sim's clock is simStart either way.
  assert.equal(fingerprint(sim, { checkpoints: false }), before);
});

// ─── UNDO-2: forward, undo, forward equals forward ────────────────────────────

test('UNDO-2: forward, undo to midway, forward again equals a single forward run', () => {
  const end = new Date(PLAN.simEnd);
  const single = planSim({ undo: false });
  single.stepTo(end);

  const sim = planSim();
  sim.stepTo(end);
  sim.undoTo(new Date(Date.UTC(2026, 4, 10)));
  sim.stepTo(end);
  assert.equal(fingerprint(sim), fingerprint(single));
  assert.equal(journalOf(sim), journalOf(single));
});

// ─── UNDO-3: a half-run event ─────────────────────────────────────────────────

class AddReducer extends Reducer {
  constructor(id, field, by) { super(); this.id = id; this.field = field; this.by = by; }
  reduce(state) { return this.newState(state, { [this.field]: state[this.field] + this.by }); }
}

function twoStepSim(opts = {}) {
  const start = new Date(Date.UTC(2026, 0, 1));
  const sim = new Simulation(start, { initialState: { a: 0, b: 0 }, opts });
  sim.register('TICK', () => [{ type: 'STEP' }]);
  sim.reducers.registerReducer('STEP', new AddReducer('r-a', 'a', 1));
  const rb = new AddReducer('r-b', 'b', 10);
  sim.reducers.registerReducer('STEP', rb);
  sim.scheduleAnnually({ startDate: start, type: 'TICK' });
  return { sim, rb };
}

test('UNDO-3: paused at a reducer breakpoint, undo puts back the half-run event', () => {
  const end = new Date(Date.UTC(2030, 0, 1));
  const { sim: fresh } = twoStepSim();
  fresh.stepTo(new Date(Date.UTC(2027, 11, 31)));

  const { sim, rb } = twoStepSim({ undo: 'verify' });
  sim.stepTo(new Date(Date.UTC(2027, 11, 31)));
  sim.toggleNodeBreakpoint(rb);
  sim.stepTo(end);
  assert.ok(sim.control.paused, 'paused inside the 2028 event');
  assert.equal(sim.state.a, sim.state.b / 10 + 1, 'half-run: a moved, b did not');

  const undone = sim.undoEvent();
  assert.equal(undone.type, 'TICK');
  assert.equal(sim.control.paused, false);
  assert.equal(sim.control.pendingExecution, null);
  // A fresh run to 31 Dec 2027 leaves the clock there; undo leaves it at the last event.
  fresh.currentDate = sim.currentDate;
  assert.equal(fingerprint(sim), fingerprint(fresh));

  sim.toggleNodeBreakpoint(rb);
  sim.stepTo(end);
  const { sim: whole } = twoStepSim();
  whole.stepTo(end);
  assert.equal(fingerprint(sim), fingerprint(whole));
});

// ─── The traps (design 139 §2.4) ──────────────────────────────────────────────

class InPlaceThenReplace extends Reducer {
  static mutatesInPlace = true;
  reduce(state) {
    state.acct.balance += 5;                               // in place …
    return this.newState(state, { acct: { ...state.acct, balance: state.acct.balance * 2 } }); // … then replaced
  }
}

test('UNDO-4: a record written in place then replaced in one event undoes to its start value', () => {
  const sim = new Simulation(new Date(Date.UTC(2026, 0, 1)), {
    initialState: { acct: { stateKey: 'acct', balance: 100 } },
    opts: { undo: 'verify', inPlaceMutable: v => typeof v.balance === 'number' },
  });
  const original = sim.state.acct;
  sim.register('TICK', () => [{ type: 'GO' }]);
  sim.reducers.registerReducer('GO', new InPlaceThenReplace());
  sim.schedule({ type: 'TICK', date: new Date(Date.UTC(2026, 0, 1)) });
  sim.stepTo(new Date(Date.UTC(2026, 0, 2)));
  assert.equal(sim.state.acct.balance, 210);
  sim.undoEvent();
  assert.equal(sim.state.acct.balance, 100);
  assert.equal(sim.state.acct, original, 'the original object is back, not a copy');
});

test('UNDO-5: metrics written in place by derived metrics are put back', () => {
  const sim = new Simulation(new Date(Date.UTC(2026, 0, 1)), {
    initialState: { n: 0, metrics: { total: 0, nested: { x: 0 } } },
    opts: {
      undo: 'verify',
      derivedMetrics: (state) => { state.metrics.total = state.n * 2; state.metrics.nested.x = state.n; },
    },
  });
  sim.reducers.register('INC', s => ({ ...s, n: s.n + 1 }));
  sim.register('TICK', () => [{ type: 'INC' }]);
  sim.scheduleAnnually({ startDate: new Date(Date.UTC(2026, 0, 1)), type: 'TICK' });
  sim.stepTo(new Date(Date.UTC(2028, 0, 1)));
  assert.deepEqual(sim.state.metrics, { total: 6, nested: { x: 3 } });
  sim.undoEvent();
  assert.deepEqual(sim.state.metrics, { total: 4, nested: { x: 2 } });
});

// ─── Handlers (design 139 §4.2) ───────────────────────────────────────────────

class TopUpHandler extends HandlerEntry {
  static mutatesInPlace = true;
  constructor() { super(null, 'TopUp'); }
  call({ state }) { state.cash.balance += 50; return []; }
}

class UndeclaredTopUpHandler extends TopUpHandler {
  static mutatesInPlace = false;
}

function handlerSim(entry) {
  const sim = new Simulation(new Date(Date.UTC(2026, 0, 1)), {
    initialState: { cash: { stateKey: 'cash', balance: 0 } },
    opts: { undo: 'verify', inPlaceMutable: v => typeof v.balance === 'number' },
  });
  sim.register('TICK', entry);
  sim.scheduleAnnually({ startDate: new Date(Date.UTC(2026, 0, 1)), type: 'TICK' });
  return sim;
}

test('UNDO-6: a handler that declares mutatesInPlace has its in-place write undone', () => {
  const sim = handlerSim(new TopUpHandler());
  sim.stepTo(new Date(Date.UTC(2027, 0, 1)));
  assert.equal(sim.state.cash.balance, 100);
  sim.undoEvent();
  assert.equal(sim.state.cash.balance, 50);
});

test('UNDO-6: a plain-function handler is treated as declared', () => {
  const sim = handlerSim(({ state }) => { state.cash.balance += 50; return []; });
  sim.stepTo(new Date(Date.UTC(2027, 0, 1)));
  sim.undoEvent();
  assert.equal(sim.state.cash.balance, 50);
});

test('UNDO-7: UNDO_VERIFY names an undeclared in-place handler write', () => {
  const sim = handlerSim(new UndeclaredTopUpHandler());
  assert.throws(() => sim.stepTo(new Date(Date.UTC(2027, 0, 1))),
    /UNDO_VERIFY: event TICK on 2026-01-01 wrote state the undo log does not cover: cash/);
});

test('UNDO-7: UNDO_VERIFY names a write below a record\'s first level', () => {
  const sim = new Simulation(new Date(Date.UTC(2026, 0, 1)), {
    initialState: { acct: { stateKey: 'acct', balance: 0, lots: [{ units: 1 }] } },
    opts: { undo: 'verify', inPlaceMutable: v => typeof v.balance === 'number' },
  });
  sim.register('TICK', ({ state }) => { state.acct.lots[0].units = 2; return []; });
  sim.schedule({ type: 'TICK', date: new Date(Date.UTC(2026, 0, 1)) });
  assert.throws(() => sim.stepTo(new Date(Date.UTC(2026, 0, 2))), /does not cover: acct/);
});

// ─── Queue, ids and housekeeping ──────────────────────────────────────────────

test('UNDO-8: an event that unschedules and schedules is undone in the queue', () => {
  const start = new Date(Date.UTC(2026, 0, 1));
  const sim = new Simulation(start, { opts: { undo: 'verify' } });
  sim.schedule({ type: 'LATER', date: new Date(Date.UTC(2026, 5, 1)) });
  sim.schedule({ type: 'LATER', date: new Date(Date.UTC(2026, 6, 1)) });
  sim.register('CANCEL', ({ sim: s }) => {
    s.unschedule('LATER');
    s.schedule({ type: 'NEW', date: new Date(Date.UTC(2026, 8, 1)) });
    return [];
  });
  sim.schedule({ type: 'CANCEL', date: start });
  const before = fingerprint(sim, { checkpoints: false });
  sim.stepTo(new Date(Date.UTC(2026, 0, 2)));
  assert.deepEqual(sim.queue.data.map(e => e.type), ['NEW']);
  sim.undoEvent();
  assert.equal(fingerprint(sim, { checkpoints: false }), before);
});

test('UNDO-9: restoring a checkpoint clears the log', () => {
  const { sim } = twoStepSim({ undo: true, snapshotInterval: 1 });
  sim.stepTo(new Date(Date.UTC(2029, 0, 1)));
  assert.ok(sim.undoLog.length > 0);
  sim.history.restoreSnapshot(1);
  assert.equal(sim.undoLog.length, 0);
  assert.equal(sim.undoEvent(), null);
});

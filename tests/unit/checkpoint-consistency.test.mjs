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
 * History checkpoints are consistent states (#809, design 139 §2.1 / phase 0).
 *
 * A checkpoint used to be taken inside the handler loop, counted per handler run, so
 * most landed between two handlers of one event: a state no fresh run passes through.
 * Restoring one and running on diverged. The gate here is the design's: restore ANY
 * checkpoint, run to the end, and get exactly what a fresh run gets — state, ids and
 * counters. Plus the journal's reset for a replay (#810).
 */

import { test } from 'node:test';
import assert   from 'node:assert/strict';

import { Simulation }        from '../../src/simulation-framework/simulation.js';
import { Journal }           from '../../src/simulation-framework/journal.js';
import { loadScenarioSim }   from '../helpers/scenario-harness.js';

/**
 * One TICK event with two user handlers, the second reading what the first's
 * reducer wrote. A checkpoint between them would hold `a` incremented and `b` not.
 */
function makeTwoHandlerSim({ snapshotInterval = 1 } = {}) {
  const sim = new Simulation(new Date(Date.UTC(2025, 0, 1)), {
    initialState: { a: 0, b: 0 },
    opts: { snapshotInterval },
  });
  sim.reducers.register('INC_A', s => ({ ...s, a: s.a + 1 }));
  sim.reducers.register('SET_B', (s, action) => ({ ...s, b: action.value }));
  sim.register('TICK', () => [{ type: 'INC_A' }]);
  sim.register('TICK', ({ state }) => [{ type: 'SET_B', value: state.a * 10 }]);
  sim.scheduleAnnually({ startDate: new Date(Date.UTC(2025, 0, 1)), type: 'TICK' });
  return sim;
}

test('CKPT-1: the checkpoint counter counts events, not handler runs', () => {
  const sim = makeTwoHandlerSim();
  sim.stepTo(new Date(Date.UTC(2029, 0, 1)));
  assert.equal(sim.eventExecutions, 5);
  assert.equal(sim.history.eventCounter, 5, 'one count per event');
  // snapshot 0 (before the first event) + one per event at interval 1
  assert.equal(sim.history.snapshots.length, 6);
  for (const snap of sim.history.snapshots.slice(1)) {
    assert.equal(snap.state.b, snap.state.a * 10,
      `a checkpoint must not split an event: a=${snap.state.a} b=${snap.state.b}`);
  }
});

test('CKPT-2: every checkpoint of a two-handler run, restored and run on, equals a fresh run', () => {
  const end = new Date(Date.UTC(2029, 0, 1));
  const fresh = makeTwoHandlerSim();
  fresh.stepTo(end);
  const want = JSON.stringify(fresh.state);

  const sim = makeTwoHandlerSim();
  sim.stepTo(end);
  const n = sim.history.snapshots.length;
  for (let i = 0; i < n; i++) {
    sim.history.restoreSnapshot(i);
    sim.stepTo(end);
    assert.equal(JSON.stringify(sim.state), want, `checkpoint ${i}`);
  }
});

test('CKPT-3: on the default plan, any checkpoint restored and run to the end equals a fresh run', () => {
  const opts = {
    simStart: Date.UTC(2026, 0, 1), simEnd: Date.UTC(2028, 0, 1), telemetry: 'metrics',
  };
  const end = new Date(opts.simEnd);
  const { sim: fresh } = loadScenarioSim(opts);
  fresh.stepTo(end);
  const want = {
    state:       JSON.stringify(fresh.state),
    nextId:      fresh.nextEventInstanceId,
    events:      fresh.eventExecutions,
    reducers:    fresh.reducerExecutions,
    eventCount:  fresh.history.eventCounter,
  };

  const { sim } = loadScenarioSim(opts);
  sim.stepTo(end);
  const n = sim.history.snapshots.length;
  assert.ok(n > 10, `expected a run long enough to checkpoint often, got ${n}`);
  // Every other checkpoint keeps the test fast and still covers both halves of the run.
  for (let i = 1; i < n; i += 2) {
    sim.history.restoreSnapshot(i);
    sim.stepTo(end);
    assert.equal(JSON.stringify(sim.state), want.state, `checkpoint ${i}: state`);
    assert.equal(sim.nextEventInstanceId, want.nextId, `checkpoint ${i}: nextEventInstanceId`);
    assert.equal(sim.eventExecutions, want.events, `checkpoint ${i}: eventExecutions`);
    assert.equal(sim.reducerExecutions, want.reducers, `checkpoint ${i}: reducerExecutions`);
    assert.equal(sim.history.eventCounter, want.eventCount, `checkpoint ${i}: eventCounter`);
  }
});

test('CKPT-4: a checkpoint\'s queued event data is its own, not shared with the live queue', () => {
  const sim = new Simulation(new Date(Date.UTC(2025, 0, 1)), { initialState: {} });
  sim.schedule({ date: new Date(Date.UTC(2030, 0, 1)), type: 'LATER', data: { amount: 1 } });
  sim.history.takeSnapshot();
  sim.queue.data.find(e => e.type === 'LATER').data.amount = 999;
  const saved = sim.history.snapshots[0].queue.find(e => e.type === 'LATER');
  assert.equal(saved.data.amount, 1);
});

test('JRN-RESET: Journal.reset() clears entries, the seq counter and the per-day snapshots', () => {
  const j = new Journal({ enabled: true });
  j.addEntry({ stateDiff: [] });
  j.addEntry({ stateDiff: [] });
  j.addSnapshot(new Date(Date.UTC(2025, 0, 1)), { x: 1 });
  j.reset();
  assert.equal(j.journal.length, 0);
  assert.equal(j.snapshots.size, 0);
  const e = { stateDiff: [] };
  j.addEntry(e);
  assert.equal(e.seq, 0, 'the first entry after a reset is numbered as in a fresh run');
});

test('JRN-RESET: a rewind-and-replay numbers journal entries exactly as the first run did (#810)', () => {
  const sim = makeTwoHandlerSim({ snapshotInterval: 12 });
  const end = new Date(Date.UTC(2029, 0, 1));
  sim.stepTo(end);
  const first = sim.journal.journal.map(e => `${e.seq}:${e.actionType ?? e.action?.type}`);
  assert.ok(first.length > 0);

  // What TimeControls._doRewindTo does.
  sim.journal.reset();
  sim.history.resetForReplay();
  sim.rewindToStart();
  sim.stepTo(end);
  const second = sim.journal.journal.map(e => `${e.seq}:${e.actionType ?? e.action?.type}`);
  assert.deepEqual(second, first);
});

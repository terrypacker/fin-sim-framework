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
 * reducer-next-key.test.mjs — design 137 §4 (replacing design 136 §6.7).
 *
 * A reducer writes the engine's working state in place and emits actions into a sink
 * the engine owns, not onto the state. These pin the emission contract:
 *  - an emitted action runs exactly once, even when a later reducer spreads the state;
 *  - no `next` key ever reaches `sim.state`;
 *  - an action emitted through a `newState` result the reducer then discards is still
 *    queued, and so is one from a reducer that returns nothing (§4.2);
 *  - a plain-function reducer returning its own `next` still emits the older way;
 *  - outside the engine, `newState` still puts emitted actions on the result's `next`.
 */

import { test }       from 'node:test';
import assert         from 'node:assert/strict';
import { Simulation } from '../../src/simulation-framework/simulation.js';
import { Reducer, swapEmitSink } from '../../src/simulation-framework/reducers.js';

class EmitPing extends Reducer {
  constructor() { super('Emit ping', 10); }
  reduce(state) { return this.newState(state, { emitted: (state.emitted ?? 0) + 1 }, [{ type: 'PING' }]); }
}

function build(telemetry) {
  const sim = new Simulation(new Date(Date.UTC(2026, 0, 1)), { initialState: {}, telemetry });
  new EmitPing().registerWith(sim.reducers, 'START');
  // Runs after EmitPing on the same action and spreads its result: the state it is
  // handed still carries EmitPing's `next` key, so this is the re-emission case.
  sim.reducers.register('START', (state) => ({ ...state, spread: true }), 20, 'Spread');
  sim.reducers.register('PING', (state) => ({ ...state, pings: (state.pings ?? 0) + 1 }), 10, 'Ping');
  sim.register('GO', () => [{ type: 'START' }]);
  sim.schedule({ date: new Date(Date.UTC(2026, 0, 10)), type: 'GO' });
  sim.schedule({ date: new Date(Date.UTC(2026, 0, 20)), type: 'GO' });
  sim.stepTo(new Date(Date.UTC(2026, 0, 31)));
  return sim;
}

for (const telemetry of ['off', 'diffs', 'full']) {
  test(`NEXT-1 (${telemetry}): an emitted action runs once, even when a later reducer spreads the state`, () => {
    const sim = build(telemetry);
    assert.equal(sim.state.emitted, 2);
    assert.equal(sim.state.pings, 2, 'one PING per START — a stale `next` would queue it again');
    assert.equal(sim.state.spread, true);
  });

  test(`NEXT-2 (${telemetry}): no \`next\` key survives the event`, () => {
    const sim = build(telemetry);
    assert.equal('next' in sim.state, false);
  });
}

test('NEXT-3: no reducer diff records the `next` key', () => {
  const sim = build('diffs');
  const fields = sim.journal.journal.flatMap(e => (e.stateDiff ?? []).map(d => d.path ?? d.field ?? d.key));
  assert.ok(fields.length > 0, 'the diffs level must record something');
  assert.equal(fields.some(f => f === 'next' || String(f).startsWith('next.')), false);
});

/** One reducer on GO2, plus a PING counter, run over one GO event. */
function runOne(register) {
  const sim = new Simulation(new Date(Date.UTC(2026, 0, 1)), { initialState: {}, telemetry: 'diffs' });
  register(sim);
  sim.reducers.register('PING', (state) => ({ ...state, pings: (state.pings ?? 0) + 1 }), 50, 'Ping');
  sim.register('GO', () => [{ type: 'GO2' }]);
  sim.schedule({ date: new Date(Date.UTC(2026, 0, 5)), type: 'GO' });
  sim.stepTo(new Date(Date.UTC(2026, 0, 10)));
  return sim;
}

test('NEXT-4: an action emitted through a discarded newState result is still queued (§4.2)', () => {
  class Discards extends Reducer {
    constructor() { super('Discards', 10); }
    reduce(state) { this.newState(state, {}, [{ type: 'PING' }]); return { ...state, x: 1 }; }
  }
  const sim = runOne(s => new Discards().registerWith(s.reducers, 'GO2'));
  assert.equal(sim.state.pings, 1);
  assert.equal(sim.state.x, 1);
});

test('NEXT-5: a reducer that emits and returns nothing still has its action queued', () => {
  class EmitsOnly extends Reducer {
    constructor() { super('Emits only', 10); }
    reduce(state) { this.newState(state, {}, [{ type: 'PING' }]); return null; }
  }
  const sim = runOne(s => new EmitsOnly().registerWith(s.reducers, 'GO2'));
  assert.equal(sim.state.pings, 1);
});

test('NEXT-6: a plain-function reducer returning its own `next` still emits it, once', () => {
  const sim = runOne(s => s.reducers.register('GO2',
    (state) => ({ ...state, y: 2, next: [{ type: 'PING' }] }), 10, 'Plain'));
  assert.equal(sim.state.pings, 1);
  assert.equal(sim.state.y, 2);
  assert.equal('next' in sim.state, false);
});

test('NEXT-7: outside the engine, newState writes in place and puts emitted actions on `next`', () => {
  const state = { a: 1 };
  const out = new EmitPing().reduce(state);
  assert.equal(out, state, 'the state it was given, written in place');
  assert.equal(out.emitted, 1);
  assert.deepEqual(out.next.map(a => a.type), ['PING']);
});

test('NEXT-8: under a sink, newState puts nothing on the state', () => {
  const sink = [];
  const prev = swapEmitSink(sink);
  try {
    const out = new EmitPing().reduce({});
    assert.equal('next' in out, false);
    assert.deepEqual(sink.map(a => a.type), ['PING']);
  } finally {
    swapEmitSink(prev);
  }
});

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
 * reducer-next-key.test.mjs — design 136 §6.7.
 *
 * A reducer emits actions through `next` on the state it returns. The engine used to
 * copy the whole state without that key after every reducer; it now clears `next` to
 * `undefined` in place and drops the key once per event. Two things must still hold:
 * a later reducer that spreads the state does NOT re-emit the earlier reducer's
 * actions, and no `next` key survives the event.
 */

import { test }       from 'node:test';
import assert         from 'node:assert/strict';
import { Simulation } from '../../src/simulation-framework/simulation.js';
import { Reducer }    from '../../src/simulation-framework/reducers.js';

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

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
 * residency-move-from-au.test.mjs — issue #776.
 *
 * The residency move models US→AU only. A plan that started AU-resident and set a move date
 * stayed AU-resident at the move and ran the s855-45 entry step-up again, resetting every
 * non-TAP AU cost base to market value: an untaxed step-up with no exit. Until the outbound
 * move is modelled (#777), such a plan does not schedule the move, and the reducer never steps
 * up a household that is already AU-resident.
 */

import { test } from 'node:test';
import assert   from 'node:assert/strict';

import { ChangeResidencyApplyReducer } from '../../src/finance/reducers/change-residency-apply-reducer.js';
import { ScenarioLoader }         from '../../src/scenarios/scenario-loader.js';
import { BaseScenario }           from '../../src/scenarios/base-scenario.js';
import { ServiceRegistry }        from '../../src/services/service-registry.js';
import { IntlRetirementScenario } from '../../src/scenarios/intl-retirement-scenario.js';
import { isParamInert }           from '../../src/finance/param-schema-utils.js';

const quiet = (fn) => { const w = console.warn; console.warn = () => {}; try { return fn(); } finally { console.warn = w; } };

function run(params) {
  ServiceRegistry.resetAll();
  const services = ServiceRegistry.getInstance();
  // The intl scenario writes its own `startingResidency: 'US'`, so the bag is set directly.
  const cfg = IntlRetirementScenario.buildDefaultConfig({},
    '2026-01-01T00:00:00.000Z', '2034-01-01T00:00:00.000Z');
  delete cfg.parameters.moveDate;
  Object.assign(cfg.parameters, params);
  const scenario = new BaseScenario({
    context: services.simulationContext, initialState: cfg.initialState ?? {},
    simStart: new Date(cfg.simStart), simEnd: new Date(cfg.simEnd),
  });
  scenario.buildSim({ telemetry: 'off' });
  new ScenarioLoader().load(cfg, services);
  scenario.sim.stepTo(new Date(Date.UTC(2032, 0, 1)));
  return { cfg, state: JSON.stringify(scenario.sim.state) };
}

test('a plan that starts in AU does not schedule the move, and runs as if no date were set', () => quiet(() => {
  const moved = run({ startingResidency: 'AU', moveDate: '2028-07-01' });
  assert.ok(!moved.cfg.events.some(e => e.type === 'CHANGE_RESIDENCY'), 'no move event');
  const stayed = run({ startingResidency: 'AU' });
  assert.equal(moved.state, stayed.state, 'the AU cost bases are not stepped up again at the date');
}));

test('a plan that starts in the US still moves', () => quiet(() => {
  const { cfg } = run({ moveDate: '2028-07-01' });
  assert.ok(cfg.events.some(e => e.type === 'CHANGE_RESIDENCY'));
}));

test('Move Date says it is not read when the plan starts in AU', () => quiet(() => {
  const { cfg } = run({ startingResidency: 'AU', moveDate: '2028-07-01' });
  const entry = cfg.params.find(p => p.name === 'moveDate');
  assert.ok(isParamInert(entry, k => cfg.parameters[k]));
  assert.match(entry.inertReason, /INTO Australia only/);
  assert.ok(!isParamInert(entry, k => (k === 'startingResidency' ? 'US' : cfg.parameters[k])));
}));

test('the reducer leaves an already-AU household alone: no step-up, no re-stamp', () => {
  const calls = [];
  const r = new ChangeResidencyApplyReducer({
    accountService: { recordResidencyChange: (...a) => calls.push(a) },
    stateRegistry:  { getAccounts: () => [{ stateKey: 'acct' }] },
  });
  const state = { people: { p1: { residency: 'AU', residencySinceMs: 1 }, p2: { residency: 'AU' } } };
  const next = r.reduce(state, { type: 'CHANGE_RESIDENCY_APPLY' }, new Date(Date.UTC(2030, 6, 1)));
  assert.equal(calls.length, 0, 'recordResidencyChange is never called');
  assert.deepEqual(next.people, state.people);
});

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
 * roth-window-inert.test.mjs — #767.
 *
 * Under a non-empty REPLACE schedule the toolset never reads the window
 * (start/end/maxBracket), and the Parameters panel must say so. The `inertWhen` each
 * of the three declares is a claim about the RUN, so it is tested against the run:
 * whenever it says inert, moving the param changes no compiled event; whenever it says
 * live, moving it changes some.
 *
 * RWI-1  the predicate agrees with the compiled events, for every schedule/mode pairing
 * RWI-2  the loader stamps inertWhen/inertReason onto the three entries, fresh and on drift
 */

import { test }   from 'node:test';
import assert     from 'node:assert/strict';

import { US_ROTH_CONVERSION }     from '../../src/scenarios/toolsets/us-roth-conversion-toolset.js';
import { isParamInert }           from '../../src/finance/param-schema-utils.js';
import { ServiceRegistry }        from '../../src/services/service-registry.js';
import { IntlRetirementScenario } from '../../src/scenarios/intl-retirement-scenario.js';
import { BaseScenario }           from '../../src/scenarios/base-scenario.js';
import { ScenarioLoader }         from '../../src/scenarios/scenario-loader.js';

const TYPE   = 'ROTH_CONVERSION_POLICY_EVALUATE';
const WINDOW = { rothConversionEnabled: true, rothConversionStartYear: 2031,
                 rothConversionEndYear: 2034, rothConversionMaxBracket: 0.22,
                 usInflationStartRate: null };
const KEYS   = ['rothConversionStartYear', 'rothConversionEndYear', 'rothConversionMaxBracket'];
const MOVED  = { rothConversionStartYear: 2032, rothConversionEndYear: 2036, rothConversionMaxBracket: 0.12 };

function eventsFor(params) {
  const context = {
    parameters: params,
    startDate: new Date(Date.UTC(2030, 0, 1)),
    people:   [{ id: 'primary', name: 'P', birthDate: '1978-04-15' }],
    accounts: [{ role: 'ira', ownerId: 'primary', stateKey: 'iraAccount' },
               { role: 'roth-ira', ownerId: 'primary', stateKey: 'rothAccount' }],
  };
  return US_ROTH_CONVERSION.schedules(context)
    .filter(e => e.type === TYPE)
    .map(e => [new Date(e.date).getUTCFullYear(), e.data.targetIncome, e.data.bracketRate ?? null]);
}

const schemaFor = (key) => US_ROTH_CONVERSION.paramSchema({}).find(s => s.key === key);

const ROW = [{ year: 2033, incomeTarget: 50_000 }];
const CASES = [
  ['empty schedule',          {}],
  ['REPLACE, non-empty',      { rothConversionSchedule: ROW, rothConversionScheduleMode: 'REPLACE' }],
  ['no mode, non-empty',      { rothConversionSchedule: ROW }],
  ['OVERLAY, non-empty',      { rothConversionSchedule: ROW, rothConversionScheduleMode: 'OVERLAY' }],
  ['REPLACE, empty schedule', { rothConversionSchedule: [], rothConversionScheduleMode: 'REPLACE' }],
];

test('RWI-1: inertWhen holds exactly when moving the param changes no compiled event', () => {
  for (const [name, extra] of CASES) {
    const bag = { ...WINDOW, ...extra };
    for (const key of KEYS) {
      const inert = isParamInert(schemaFor(key), (n) => bag[n]);
      const moved = JSON.stringify(eventsFor({ ...bag, [key]: MOVED[key] }))
                 !== JSON.stringify(eventsFor(bag));
      assert.equal(inert, !moved, `${name}: ${key} ${inert ? 'marked inert but moved the run' : 'live but moved nothing'}`);
    }
  }
  // And the cases cover both verdicts.
  const verdicts = CASES.map(([, extra]) =>
    isParamInert(schemaFor('rothConversionMaxBracket'), (n) => ({ ...WINDOW, ...extra })[n]));
  assert.deepEqual(verdicts, [false, true, true, false, false]);
});

function load(cfg) {
  ServiceRegistry.resetAll();
  const services = ServiceRegistry.getInstance();
  const scenario = new BaseScenario({
    context: services.simulationContext, initialState: cfg.initialState ?? {},
    simStart: new Date(cfg.simStart), simEnd: new Date(cfg.simEnd),
  });
  scenario.buildSim();
  new ScenarioLoader().load(cfg, services);
}

test('RWI-2: the loader carries inertWhen/inertReason onto the entries, fresh and on drift', () => {
  const fresh = IntlRetirementScenario.buildDefaultConfig({}, undefined, undefined);
  fresh.initialState = {};
  fresh.params = [];
  load(fresh);
  for (const key of KEYS) {
    const p = fresh.params.find(x => x.name === key);
    assert.deepEqual(p.inertWhen, schemaFor(key).inertWhen, key);
    assert.match(p.inertReason, /REPLACE/, key);
  }

  // Saved before #767: no condition on the entry. Load stamps it and keeps the value.
  const saved = IntlRetirementScenario.buildDefaultConfig({}, undefined, undefined);
  saved.initialState = {};
  saved.params = [{ name: 'rothConversionMaxBracket', label: 'Roth Conversion Max Bracket Rate',
                    type: 'Number', group: 'Roth Conversion', value: 0.24 }];
  load(saved);
  const p = saved.params.find(x => x.name === 'rothConversionMaxBracket');
  assert.deepEqual(p.inertWhen, schemaFor('rothConversionMaxBracket').inertWhen);
  assert.equal(p.value, 0.24);
  // Unrelated params carry nothing.
  assert.equal(saved.params.find(x => x.name === 'rothConversionOwner')?.inertWhen, undefined);
});

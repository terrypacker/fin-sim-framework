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
 * feie-calendar-year.test.mjs — #851. The §911 cap reads each person's AU-source earned
 * income for the US (calendar) year. Its map used to be reset by the AU settle on 30 June,
 * so the 31 December US settle saw only July–December and excluded about half the wages.
 */

import { test } from 'node:test';
import assert   from 'node:assert/strict';

import { ScenarioLoader }         from '../../src/scenarios/scenario-loader.js';
import { BaseScenario }           from '../../src/scenarios/base-scenario.js';
import { ServiceRegistry }        from '../../src/services/service-registry.js';
import { IntlRetirementScenario } from '../../src/scenarios/intl-retirement-scenario.js';

const quiet = (fn) => { const w = console.warn; console.warn = () => {}; try { return fn(); } finally { console.warn = w; } };

test('FEIE-CY-1: the earned-income map runs the calendar year, and the exclusion takes all of it', () => quiet(() => {
  ServiceRegistry.resetAll();
  const services = ServiceRegistry.getInstance();
  const cfg = IntlRetirementScenario.buildDefaultConfig({},
    '2026-01-01T00:00:00.000Z', '2028-01-01T00:00:00.000Z');
  delete cfg.parameters.moveDate;
  Object.assign(cfg.parameters, { startingResidency: 'AU', usFeieElected: true });
  for (const p of cfg.persons) { p.wageCurrency = 'AUD'; p.workCountry = 'AU'; }
  const scenario = new BaseScenario({
    context: services.simulationContext, initialState: cfg.initialState ?? {},
    simStart: new Date(cfg.simStart), simEnd: new Date(cfg.simEnd),
  });
  scenario.buildSim();
  new ScenarioLoader().load(cfg, services);
  const sim = scenario.sim;
  const monthly = Object.fromEntries(cfg.persons.map(p => [p.id, p.monthlyWage]));

  sim.stepTo(new Date('2026-07-02T00:00:00Z'));
  const july = { ...sim.state.auPersonEarnedIncomeYTD };
  assert.ok(july.primary > 0, 'the AU settle on 30 June leaves it alone');
  sim.stepTo(new Date('2026-12-30T00:00:00Z'));
  for (const [id, m] of Object.entries(monthly)) {
    assert.equal(sim.state.auPersonEarnedIncomeYTD[id] - july[id], 5 * m, `${id}: August–December added on`);
  }
  const yearAud = sim.state.auPersonEarnedIncomeYTD.primary + sim.state.auPersonEarnedIncomeYTD.spouse;

  sim.stepTo(new Date('2027-01-02T00:00:00Z'));
  const settle = sim.journal.journal.find(e => e.action?.type === 'US_TAX_SETTLE_APPLY' && e.action.data?.taxDetail);
  const feie = settle.action.data.taxDetail.feieExcluded;
  const rate = feie / yearAud;
  assert.ok(rate > 0.5 && rate < 1, `the whole year's AUD wages, converted (rate ${rate})`);
  assert.equal(sim.state.auPersonEarnedIncomeYTD.primary < 2 * monthly.primary, true, 'reset by the US settle');
}));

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
 * price-step-finished-year.test.mjs — design 154 phases 2 and 3 (#901): with the random
 * inflation path on, a price step credits the year that ended, not the draw that just went
 * live, and a TIPS yield forecasts from the finished year.
 */

import { test } from 'node:test';
import assert   from 'node:assert/strict';

import { loadScenarioSim } from '../helpers/scenario-harness.js';
import { calendarYears }   from '../../src/finance/economic-regimes/inflation-ledger.js';
import { InflationStepReducer } from '../../src/finance/economic-regimes/inflation-step-reducer.js';
import { expectedInflation, tipsExpectationSpec } from '../../src/finance/economic-regimes/yield-curve.js';

const day  = (y, m = 1, d = 1) => new Date(Date.UTC(y, m - 1, d));
const near = (a, b, msg, tol = 1e-12) => assert.ok(Math.abs(a - b) < tol, `${msg}: ${a} vs ${b}`);
const JOINT = {
  inflationStochastic: true, inflationModel: 'HISTORICAL_JOINT',
  equityReturnStochastic: true, equityReturnModel: 'HISTORICAL_BOOTSTRAP',
  primeRateMode: 'INFLATION_LINKED', randomSeed: 7,
};
const load = (params, start) => loadScenarioSim({ params, simStart: start, simEnd: day(2036), telemetry: 'none' }).sim;

/** Per calendar year, the deviation in force; and both price levels after every step. */
function walk(sim, startYear, to) {
  const dev = {}, us = {}, au = {};
  for (let y = startYear; y < to; y++) {
    if (day(y, 5) > sim.currentDate) sim.stepTo(day(y, 5));
    else sim.stepTo(day(y, 12, 15));
    dev[y] = { ...sim.state.inflationDev };
    us[y]  = sim.state.inflationAccumulator.US;
    sim.stepTo(day(y, 12, 15));
    au[y]  = sim.state.inflationAccumulator.AU;
  }
  return { dev, us, au };
}

for (const [mode, extra] of [['joint', {}], ['gaussian', { inflationModel: 'GAUSSIAN' }]]) {
  test(`YEAR-1 (${mode}): the step on 1 January credits the finished year's inflation`, () => {
    const sim = load({ ...JOINT, ...extra }, day(2026));
    const { dev, us } = walk(sim, 2026, 2034);
    const anchor = sim.state.baseInflationRates.US;
    const gaps = [];
    for (let y = 2027; y < 2034; y++) {
      near(us[y] / us[y - 1], 1 + anchor + dev[y - 1].US, `step on 1 Jan ${y}`);
      gaps.push(Math.abs(dev[y].US - dev[y - 1].US));
    }
    assert.ok(Math.max(...gaps) > 0.005, 'the draws differ enough to tell the years apart');
  });
}

test('YEAR-2: the 1 July step credits each of its two calendar years for its part', () => {
  const sim = load(JOINT, day(2026));
  const { dev, au } = walk(sim, 2026, 2033);
  const anchor = sim.state.baseInflationRates.AU;
  for (let y = 2027; y < 2033; y++) {
    const w0 = day(y) - day(y - 1, 7), w1 = day(y, 7) - day(y);
    const mean = (dev[y - 1].AU * w0 + dev[y].AU * w1) / (w0 + w1);
    near(au[y] / au[y - 1], 1 + anchor + mean, `step on 1 Jul ${y}`);
  }
});

test('YEAR-3: a mid-year start credits the first draw for the stub', () => {
  const start = day(2026, 10, 30);
  const sim = load(JOINT, start);
  sim.stepTo(day(2026, 12, 15));
  const d0 = sim.state.inflationDev.US;
  sim.stepTo(day(2027, 1, 2));
  near(sim.state.inflationAccumulator.US,
    (1 + sim.state.baseInflationRates.US + d0) ** calendarYears(+start, +day(2027)), 'the stub at the start year\'s draw');
});

test('YEAR-4: the live rate during a year is that year\'s own draw', () => {
  const sim = load(JOINT, day(2026));
  sim.stepTo(day(2029, 5));
  near(sim.state.effectiveInflationRates.US, sim.state.baseInflationRates.US + sim.state.inflationDev.US, 'in force');
});

test('YEAR-5: with the path off no path ledger is written', () => {
  const sim = load({}, day(2026));
  sim.stepTo(day(2028, 2));
  assert.equal('inflationPathLedger' in sim.state, false);
});

test('YEAR-6: a TIPS yield does not know the draw for the year under way', () => {
  const spec = tipsExpectationSpec({});
  const base = { baseInflationRates: { US: 0.03 }, inflationLatent: { g: 0.4, US: 0.2, AU: 0 } };
  const after = (latent, dev) => {
    const s = new InflationStepReducer().reduce(structuredClone(base),
      { type: 'INFLATION_STEP_APPLY', deviation: { US: dev, AU: 0 }, latent });
    return { ...s, effectiveInflationRates: { US: 0.03 + dev } };
  };
  const hot  = expectedInflation(after({ g: 2, US: 2, AU: 0 }, 0.08), 'US', 5, spec);
  const cool = expectedInflation(after({ g: -1, US: -1, AU: 0 }, -0.02), 'US', 5, spec);
  near(hot, cool, 'two different draws, one forecast');
  assert.ok(hot > 0.03, 'but it still knows the finished year ran above the anchor');
});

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
 * starting-inflation.test.mjs — design 141 §6 (phase 3): inflation that starts at today's rate
 * and reverts to its long-run anchor.
 *
 *   - the sourced anchors are the library defaults, and the built-in plans use them;
 *   - no start, or a start equal to the anchor ⇒ no inflation plan, byte-identical state;
 *   - the gap decays at the process's own autocorrelation, w·e^(−k_g·t) + (1 − w)·e^(−k·t),
 *     and each fold is its MEAN over the year just ended (inflation is credited backward);
 *   - e2e: the accumulator compounds the decaying rate; the stochastic path stacks on top
 *     while the prime link never sees the start; VALUATION converts at the expected mean.
 */

import { test, describe } from 'node:test';
import assert             from 'node:assert/strict';

import {
  startingRatesPlan, startingInflationAt, applyStartingInflation, expectedMeanInflation,
  expectedMeanInflationFor, inflationAnchorsFor, StartingRatesReducer, STARTING_INFLATION_PARAMS,
  expectedPriceFactor, priceFactorForParams,
} from '../../src/finance/economic-regimes/starting-rates.js';
import { DEFAULT_INFLATION_ANCHOR } from '../../src/finance/economic-regimes/market-returns.js';
import { valuationGap, capeFitReal } from '../../src/finance/economic-regimes/equity-anchor.js';
import { CAPE_FIT, MARKET_GROWTH_PARAMS } from '../../src/finance/economic-regimes/market-returns.js';
import { loadScenarioSim } from '../helpers/scenario-harness.js';

const START = new Date(Date.UTC(2027, 0, 1));
const YEAR  = 365.25 * 24 * 3600 * 1000;
const close = (a, b, msg, eps = 1e-12) => assert.ok(Math.abs(a - b) < eps, `${msg}: ${a} vs ${b}`);
const NONE  = { usInflationStartRate: null, auInflationStartRate: null,
                usFixedIncomeStartRate: null, auFixedIncomeStartRate: null, usPrimeStartRate: null, auPrimeStartRate: null };
const ANCH  = { US: 0.023, AU: 0.027 };

/** The mean of e^(−k·s) over [a, b]. */
const meanExp = (k, a, b) => (Math.exp(-k * a) - Math.exp(-k * b)) / (k * (b - a));
/** The default (GAUSSIAN) process: w 0.4, k_g 0.1, k 0.33. */
const rhoMean = (a, b) => 0.4 * meanExp(0.1, a, b) + 0.6 * meanExp(0.33, a, b);

describe('the sourced defaults', () => {
  test('anchors US 2.3 %, AU 2.7 %; starts at today\'s CPI', () => {
    assert.deepEqual({ ...DEFAULT_INFLATION_ANCHOR }, ANCH);
    assert.deepEqual(inflationAnchorsFor({}), ANCH);
    assert.deepEqual(STARTING_INFLATION_PARAMS.map(r => r.defaultValue), [0.0374, 0.039]);
  });

  test('a plan\'s own rates are its anchors: per-country first, then the shared key for its country', () => {
    // `inflationRate` is the US rate unless the plan is AU-only.
    assert.deepEqual(inflationAnchorsFor({ inflationRate: 0.03 }), { US: 0.03, AU: 0.027 });
    assert.deepEqual(inflationAnchorsFor({ inflationRate: 0.03 }, ['US_RETIREMENT', 'AU_RETIREMENT']), { US: 0.03, AU: 0.027 });
    assert.deepEqual(inflationAnchorsFor({ inflationRate: 0.03 }, ['AU_TAX', 'AU_RETIREMENT']), { US: 0.023, AU: 0.03 });
    assert.deepEqual(inflationAnchorsFor({ inflationRate: 0.03 }, ['AU_RETIREMENT', 'US_AU_CROSS_BORDER']), { US: 0.03, AU: 0.027 },
      'with the cross-border toolset it is the US rate, as that toolset\'s state reads it');
    assert.deepEqual(inflationAnchorsFor({ inflationRate: 0.03, auInflationRate: 0.025 }), { US: 0.03, AU: 0.025 });
  });
});

describe('the plan and its decay', () => {
  test('every start null, or equal to its anchor, makes no inflation plan', () => {
    assert.equal(startingRatesPlan(NONE, {}, START, ANCH), null);
    assert.equal(startingRatesPlan({ ...NONE, usInflationStartRate: 0.023 }, {}, START, ANCH), null);
  });

  test('an unset start defaults to today\'s CPI, with the process\'s own speeds', () => {
    const plan = startingRatesPlan({}, {}, START, ANCH);
    close(plan.inflation.dev.US, 0.0374 - 0.023, 'US gap');
    close(plan.inflation.dev.AU, 0.039 - 0.027, 'AU gap');
    assert.deepEqual({ w: plan.inflation.w, kg: plan.inflation.kg, k: plan.inflation.k }, { w: 0.4, kg: 0.1, k: { US: 0.33, AU: 0.33 } });
  });

  test('joint mode decays at its own global share', () => {
    const joint = { inflationStochastic: true, inflationModel: 'HISTORICAL_JOINT',
                    equityReturnStochastic: true, equityReturnModel: 'HISTORICAL_BOOTSTRAP' };
    assert.equal(startingRatesPlan({ ...NONE, usInflationStartRate: 0.04, ...joint }, {}, START, ANCH).inflation.w, 0.2);
  });

  test('the fold is d at the start, then the mean of d·ρ over the year just ended', () => {
    const plan = startingRatesPlan({ ...NONE, usInflationStartRate: 0.04 }, {}, START, ANCH);
    const d = 0.04 - 0.023;
    close(startingInflationAt(plan, START.getTime()).US, d, 't = 0');
    close(startingInflationAt(plan, START.getTime() + 0.5 * YEAR).US, d * rhoMean(0, 0.5), 'half a year in: the mean since the start');
    close(startingInflationAt(plan, START.getTime() + YEAR).US, d * rhoMean(0, 1), 'year 1');
    close(startingInflationAt(plan, START.getTime() + 4 * YEAR).US, d * rhoMean(3, 4), 'year 4');
    assert.ok(!('AU' in startingInflationAt(plan, START.getTime())), 'a country without a start has no fold');
  });

  test('about half the gap is left after three years and a sixth after ten (the param text)', () => {
    const rho = (t) => 0.4 * Math.exp(-0.1 * t) + 0.6 * Math.exp(-0.33 * t);
    close(rho(3), 0.52, 'three years', 0.01);
    close(rho(10), 1 / 6, 'ten years', 0.01);
  });

  test('the expected mean over a span is the anchor plus the mean decay', () => {
    const plan = startingRatesPlan({ ...NONE, usInflationStartRate: 0.04 }, {}, START, ANCH);
    close(expectedMeanInflation(plan, 0.023, 'US', 10), 0.023 + 0.017 * rhoMean(0, 10), 'ten years');
    assert.equal(expectedMeanInflation(plan, 0.027, 'AU', 10), 0.027, 'no AU start ⇒ the anchor');
  });

  test('the reducer adds to the effective map it is given, so a reset map never accumulates', () => {
    const plan = startingRatesPlan({ ...NONE, usInflationStartRate: 0.04 }, {}, START, ANCH);
    const r = new StartingRatesReducer();
    const s = { startingRates: plan, effectiveInflationRates: { ...ANCH } };
    const at = new Date(START.getTime() + YEAR);
    const once = r.reduce(s, { type: 'US_PERIOD_ADVANCE' }, at);
    close(once.effectiveInflationRates.US, 0.023 + 0.017 * rhoMean(0, 1), 'once');
    assert.equal(once.effectiveInflationRates.AU, 0.027);
    assert.equal(once.effectiveInterestRates, undefined, 'no rate start ⇒ the interest map is not written');
    assert.deepEqual(applyStartingInflation(ANCH, {}), ANCH);
  });
});

describe('VALUATION converts the fit at the inflation the model deflates by', () => {
  test('with a start, the near term\'s expected mean; without one, the anchor', () => {
    const us = MARKET_GROWTH_PARAMS[0].defaultValue;
    const real = capeFitReal(CAPE_FIT.startingCape);
    close(valuationGap({ ...NONE }), (1 + real) * 1.023 - 1 - us, 'no start');
    const infl = expectedMeanInflationFor({}, 'US', 10);
    assert.ok(infl > 0.023 && infl < 0.0374, `a mean between anchor and start: ${infl}`);
    close(valuationGap({}), (1 + real) * (1 + infl) - 1 - us, 'default start');
  });
});

describe('e2e', () => {
  const END = '2040-01-01';
  const run = (params, stepTo = END) => loadScenarioSim({
    telemetry: 'off', simStart: START, simEnd: new Date(END), stepTo, params: { ...NONE, ...params },
  }).sim.state;

  test('a start equal to its anchor leaves the whole state as with no start', () => {
    const a = { usInflationRate: 0.025 };
    assert.equal(JSON.stringify(run({ ...a, usInflationStartRate: 0.025 })), JSON.stringify(run(a)));
  });

  test('the plan opens at today\'s rate; each year compounds that year\'s mean', () => {
    const p = { usInflationRate: 0.023, usInflationStartRate: 0.04 };
    close(run(p, '2027-01-02').effectiveInflationRates.US, 0.04, 'opening');
    const s = run(p, '2029-06-01');
    // Advances on 1 Jan 2028 (365 days in) and 1 Jan 2029 (731): each folds the year before it.
    const b1 = 365 / 365.25, b2 = 731 / 365.25;
    const expected = (1 + 0.023 + 0.017 * rhoMean(0, b1)) * (1 + 0.023 + 0.017 * rhoMean(b2 - 1, b2));
    close(s.inflationAccumulator.US / run({ usInflationRate: 0.023 }, '2029-06-01').inflationAccumulator.US,
      expected / (1.023 ** 2), 'two years of decaying inflation', 1e-9);
    assert.equal(s.baseInflationRates.US, 0.023, 'base stays the long-run anchor');
  });

  test('the stochastic path stacks on top; the prime link sees only the stochastic part', () => {
    const p = { usInflationRate: 0.023, usInflationStartRate: 0.04, inflationStochastic: true,
                primeRateModel: 'INFLATION_LINKED', randomSeed: 5 };
    const s = run(p, '2031-06-01');
    const t = (Date.UTC(2031, 0, 1) - START.getTime()) / YEAR;
    close(s.effectiveInflationRates.US - s.inflationDev.US, 0.023 + 0.017 * rhoMean(t - 1, t), 'anchor + start', 1e-9);
    const off = run({ ...p, usInflationStartRate: null }, '2031-06-01');
    assert.deepEqual(s.primeDev, off.primeDev, 'the prime link is the same with or without the start');
    assert.deepEqual(s.inflationDev, off.inflationDev, 'the stochastic path draws the same');
  });
});

describe('the expected price factor (real ↔ nominal targets)', () => {
  test('without a start it is exactly the flat rule', () => {
    assert.equal(expectedPriceFactor(null, 0.023, 'US', 2025, 2040), Math.pow(1.023, 15));
    assert.equal(priceFactorForParams({ ...NONE }, START, ['US_RETIREMENT', 'ECONOMIC_REGIMES'], 'US', 2025)(2040), Math.pow(1.023, 15));
  });

  test('with a start, each plan year compounds at the anchor plus its mean gap', () => {
    const plan = startingRatesPlan({ ...NONE, usInflationStartRate: 0.04 }, {}, START, ANCH);
    // 2026 is before the plan starts: anchor only. 2027 and 2028 are plan years 1 and 2.
    const y1 = 0.017 * rhoMean(0, 1), y2 = 0.017 * rhoMean(1, 2);
    close(expectedPriceFactor(plan, 0.023, 'US', 2025, 2028), 1.023 * (1.023 + y1) * (1.023 + y2), 'three years', 1e-6);
  });

  test('a plan without ECONOMIC_REGIMES has no start to compound', () => {
    const f = priceFactorForParams({ usInflationStartRate: 0.04, inflationRate: 0.023 }, START, ['US_RETIREMENT'], 'US', 2025);
    assert.equal(f(2030), Math.pow(1.023, 5));
  });
});

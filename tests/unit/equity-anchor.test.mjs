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
 * equity-anchor.test.mjs — design 141 §4: a near-term and a long-run anchor per equity market.
 *
 *   - the glide weight, including a glide of 0, and the near term's total weight;
 *   - long-run = near-term (or unset) ⇒ no schedule, and the run is byte-identical;
 *   - the Monte Carlo draw split: share 1 reproduces today's draw;
 *   - VALUATION applies the β-scaled gap and leaves the long run unchanged;
 *   - EquityAnchorReducer moves the base anchor once a calendar year, under regimes;
 *   - the §9 note: a starting value and an early dated equity shock;
 *   - e2e: the anchor a plan runs at in year 1, mid-glide and after it.
 */

import { test, describe } from 'node:test';
import assert             from 'node:assert/strict';

import {
  anchorWeight, anchorRatesFor, equityAnchorPlan, valuationGap, capeFitReal, EquityAnchorReducer,
} from '../../src/finance/economic-regimes/equity-anchor.js';
import { startingShockNote }             from '../../src/scenarios/starting-shock-note.js';
import { paramAdvisory }                 from '../../src/visualization/scenario/param-advisories.js';
import { MARKET_GROWTH_PARAMS, CAPE_FIT } from '../../src/finance/economic-regimes/market-returns.js';
import { RATE_KEYS, DEFAULT_EQUITY_BETA } from '../../src/finance/economic-regimes/rate-keys.js';
import { loadScenarioSim }               from '../helpers/scenario-harness.js';

const US = RATE_KEYS.EQUITY_US, AU = RATE_KEYS.EQUITY_AU;
const START = new Date(Date.UTC(2027, 0, 1));
const near  = (m) => m.defaultValue;
const close = (a, b, msg) => assert.ok(Math.abs(a - b) < 1e-12, `${msg}: ${a} vs ${b}`);

describe('anchorWeight', () => {
  test('a 4-year glide centred on 10 runs from 8 to 12 years in, sampled mid-year', () => {
    const w = Array.from({ length: 14 }, (_, i) => anchorWeight(i + 1, 10, 4));
    assert.deepEqual(w, [0, 0, 0, 0, 0, 0, 0, 0, 0.125, 0.375, 0.625, 0.875, 1, 1]);
  });

  test('glide 0 is a step after the horizon', () => {
    assert.deepEqual([9, 10, 11].map(k => anchorWeight(k, 10, 0)), [0, 0, 1]);
  });

  test('the near-term value carries exactly H years of weight, whatever the glide', () => {
    for (const g of [0, 2, 4, 6, 9]) {
      const nearWeight = Array.from({ length: 40 }, (_, i) => 1 - anchorWeight(i + 1, 10, g)).reduce((a, b) => a + b);
      close(nearWeight, 10, `glide ${g}`);
    }
  });
});

describe('equityAnchorPlan', () => {
  test('no long-run value ⇒ no schedule, and the anchor is forecast + shift exactly as before', () => {
    const p = { equityAnchorShift: 0.0123 };
    const { near, schedule } = equityAnchorPlan(p, START);
    assert.equal(schedule, null);
    for (const m of MARKET_GROWTH_PARAMS) assert.equal(near[m.rateKey], m.defaultValue + 0.0123);
  });

  test('a long-run value equal to the near-term one makes no schedule', () => {
    const p = Object.fromEntries(MARKET_GROWTH_PARAMS.map(m => [m.longRunKey, m.defaultValue]));
    assert.equal(equityAnchorPlan(p, START).schedule, null);
  });

  test('a long-run value makes a schedule; year 1 is the near-term value', () => {
    const { near, schedule } = equityAnchorPlan({ usEquityLongRunReturn: 0.06 }, START);
    assert.ok(schedule);
    assert.equal(schedule.startYear, 2027);
    assert.equal(near[US], MARKET_GROWTH_PARAMS[0].defaultValue);
    assert.equal(schedule.long[US], 0.06);
    assert.equal(schedule.long[AU], schedule.near[AU], 'a market without one keeps its near-term value');
    assert.equal(anchorRatesFor(schedule, 2040)[US], 0.06);
    close(anchorRatesFor(schedule, 2036)[US], 0.07 + 0.375 * (0.06 - 0.07), 'year 10 (2036) is 3/8 of the way');
  });

  test('the Monte Carlo shift: share 1 moves both values by z; share s moves the near term by s·z', () => {
    const z = 0.02;
    const one = equityAnchorPlan({ usEquityLongRunReturn: 0.06, equityAnchorShift: z }, START).schedule;
    assert.equal(one.near[US], near(MARKET_GROWTH_PARAMS[0]) + z);
    assert.equal(one.long[US], 0.06 + z);
    const part = equityAnchorPlan({ usEquityLongRunReturn: 0.06, equityAnchorShift: z, equityAnchorNearShare: 2 / 3 }, START).schedule;
    close(part.near[US], 0.07 + z * 2 / 3, 'near');
    assert.equal(part.long[US], 0.06 + z);
  });

  test('a near-term share below 1 alone makes a schedule, since the two values then differ', () => {
    assert.ok(equityAnchorPlan({ equityAnchorShift: 0.01, equityAnchorNearShare: 0.5 }, START).schedule);
    assert.equal(equityAnchorPlan({ equityAnchorShift: 0, equityAnchorNearShare: 0.5 }, START).schedule, null);
  });
});

describe('VALUATION', () => {
  const p = { equityNearTermBasis: 'VALUATION', usInflationRate: 0.025 };

  test('the US near term is the CAPE fit made nominal at the plan\'s US inflation', () => {
    const { schedule } = equityAnchorPlan(p, START);
    close(schedule.near[US], (1 + capeFitReal(CAPE_FIT.startingCape)) * 1.025 - 1, 'US near');
  });

  test('every market moves by the gap × its beta; the long run stays at the forecast', () => {
    const gap = valuationGap(p);
    assert.ok(gap < 0, 'at today\'s CAPE the fit is below the forecast');
    const { schedule } = equityAnchorPlan(p, START);
    for (const m of MARKET_GROWTH_PARAMS) {
      close(schedule.near[m.rateKey], m.defaultValue + DEFAULT_EQUITY_BETA[m.rateKey] * gap, m.rateKey);
      assert.equal(schedule.long[m.rateKey], m.defaultValue);
    }
  });

  test('a plan\'s own betas and starting CAPE are used', () => {
    const own = equityAnchorPlan({ ...p, equityReturnBeta: { [AU]: 1 }, equityStartingCape: 20 }, START).schedule;
    const gap = valuationGap({ ...p, equityStartingCape: 20 });
    close(own.near[AU], 0.067 + gap, 'AU at beta 1');
    assert.ok(gap > valuationGap(p), 'a cheaper start gives a higher near term');
  });
});

describe('EquityAnchorReducer', () => {
  const schedule = equityAnchorPlan({ usEquityLongRunReturn: 0.05 }, START).schedule;
  const base = { ...anchorRatesFor(schedule, 2027), GOLD: 0.05 };
  const reducer = new EquityAnchorReducer();
  const advance = (state, iso) => reducer.reduce(state, { type: 'US_PERIOD_ADVANCE' }, new Date(iso));

  test('without a schedule it changes nothing', () => {
    const s = { baseGrowthRates: base };
    assert.equal(advance(s, '2040-01-01').baseGrowthRates, base);
  });

  test('it rewrites the markets for the new year and leaves other keys', () => {
    const next = advance({ baseGrowthRates: base, equityAnchor: schedule }, '2036-01-01').baseGrowthRates;
    close(next[US], 0.07 + 0.375 * (0.05 - 0.07), 'US in 2036, year 10');
    assert.equal(next.GOLD, 0.05);
    assert.deepEqual(Object.keys(next), Object.keys(base), 'key order is kept');
  });

  test('within a year it is a no-op', () => {
    const s = { baseGrowthRates: base, equityAnchor: schedule };
    assert.equal(advance(s, '2027-07-01').baseGrowthRates, base);
  });
});

describe('the starting-shock note (§9)', () => {
  const crash = (startDate) => ({ preset: 'MARKET_CRASH_2008_LITE', startDate });

  test('a long-run value or Valuation, plus a dated equity shock in the near term, gets the note', () => {
    for (const p of [{ usEquityLongRunReturn: 0.06 }, { equityNearTermBasis: 'VALUATION' }]) {
      const note = startingShockNote({ ...p, shocks: [crash('2028-06-01')] }, START);
      assert.match(note, /MARKET_CRASH_2008_LITE \(2028-06-01\)/);
      assert.match(note, /count it twice/);
    }
  });

  test('no note without a starting value, after the near term, or for a random arrival', () => {
    assert.equal(startingShockNote({ shocks: [crash('2028-06-01')] }, START), null);
    assert.equal(startingShockNote({ usEquityLongRunReturn: 0.06, shocks: [crash('2038-06-01')] }, START), null);
    assert.equal(startingShockNote({ usEquityLongRunReturn: 0.06,
      shocks: [{ preset: 'MARKET_CRASH_2008_LITE', startDate: '2028-06-01',
        arrival: { mode: 'WINDOW', fromYears: 0, toYears: 15, probability: 0.6 } }] }, START), null);
    assert.equal(startingShockNote({ usEquityLongRunReturn: 0.07 }, START), null, 'equal to the near term');
  });

  test('the Parameters row shows it under the basis and the long-run rows', () => {
    const values = { equityNearTermBasis: 'VALUATION', shocks: [crash('2028-06-01')] };
    assert.match(paramAdvisory('equityNearTermBasis', values, { simStart: '2027-01-01T00:00:00.000Z' }).text, /count it twice/);
    assert.equal(paramAdvisory('equityNearTermBasis', values, {}), null, 'no start, no note');
    assert.ok(paramAdvisory('usEquityLongRunReturn', { ...values, equityNearTermBasis: 'FORECAST', usEquityLongRunReturn: 0.05 },
      { simStart: '2027-01-01T00:00:00.000Z' }));
  });
});

describe('e2e', () => {
  const END = '2045-01-01';
  const run = (params, stepTo = END) => loadScenarioSim({
    telemetry: 'off', simStart: START, simEnd: new Date(END), stepTo, params,
  }).sim.state;

  test('long-run values equal to the near-term ones leave the whole state byte-identical', () => {
    const same = Object.fromEntries(MARKET_GROWTH_PARAMS.map(m => [m.longRunKey, m.defaultValue]));
    assert.equal(JSON.stringify(run(same)), JSON.stringify(run({})));
  });

  test('the plan runs the near-term anchor first, glides, then the long-run one; regimes stack on top', () => {
    const p = { usEquityLongRunReturn: 0.05 };
    assert.equal(run(p, '2027-06-01').effectiveGrowthRates[US], 0.07);
    close(run(p, '2036-06-01').baseGrowthRates[US], 0.07 + 0.375 * (0.05 - 0.07), 'year 10');
    assert.equal(run(p, '2041-06-01').baseGrowthRates[US], 0.05);
    assert.ok(!('equityAnchor' in run({}, '2027-06-01')), 'no schedule in state without a long-run value');
    const shocked = run({ ...p, shocks: [{ preset: 'MARKET_CRASH_2008_LITE', startDate: '2040-03-01' }] }, '2041-01-02');
    assert.equal(shocked.baseGrowthRates[US], 0.05);
    assert.notEqual(shocked.effectiveGrowthRates[US], 0.05, 'the regime moves effective, on top of the long-run base');
  });
});

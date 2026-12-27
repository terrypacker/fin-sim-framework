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
 * price-step-share.test.mjs — design 154 phase 1 (#898): the first price step credits only
 * the time since the run started; what an authority resets once a year keeps the whole year.
 */

import { test } from 'node:test';
import assert   from 'node:assert/strict';

import { InflationAdjustReducer } from '../../src/finance/reducers/inflation-adjust-reducer.js';
import { RegimeApplyReducer }     from '../../src/finance/economic-regimes/regime-apply-reducer.js';
import { calendarYears, openingPriceWindows, priceLevelAt, priceStepShare } from '../../src/finance/economic-regimes/inflation-ledger.js';
import { specByName } from '../helpers/golden-specs.js';
import { runGolden }  from '../helpers/golden-harness.js';

const utc  = (y, m, d) => Date.UTC(y, m - 1, d);
const near = (a, b, msg) => assert.ok(Math.abs(a - b) < 1e-12, `${msg ?? ''} ${a} vs ${b}`);
const START = utc(2026, 10, 30);
const STUB  = calendarYears(START, utc(2027, 1, 1));

const stateAt = (from) => ({
  inflationRates: { US: 0.03, AU: 0.05 },
  baseInflationRates: { US: 0.03, AU: 0.05 },
  inflationAccumulator: { US: 1, AU: 1, RESIDENCE: 1 },
  limitIndexAccumulator: { US: 1 },
  people: { primary: { residency: 'US', monthlyWage: 10_000, wageCurrency: 'USD', socialSecurityMonthly: 2_000 } },
  monthlyExpenses: 5_000,
  currentPeriods: { US: { startMs: utc(2026, 1, 1) }, AU: { startMs: utc(2026, 7, 1) } },
  ...(from ? { priceStepFrom: { US: from, AU: from } } : {}),
});
const step = (state, cc, ms) => {
  state.currentPeriods = { ...state.currentPeriods, [cc]: { startMs: ms } };
  return new InflationAdjustReducer().reduce(state, { type: `${cc}_PERIOD_ADVANCE` }, new Date(ms));
};

test('STEP-1: prices, expenses and wages move by the stub; brackets and Social Security by a year', () => {
  const s = step(stateAt(START), 'US', utc(2027, 1, 1));
  const f = 1.03 ** STUB;
  near(s.inflationAccumulator.US, f);
  near(s.cpiAccumulator.US, f);
  near(s.inflationAccumulator.RESIDENCE, f);
  near(s.monthlyExpenses / 5_000, f);
  near(s.people.primary.monthlyWage / 10_000, f);
  near(s.people.primary.socialSecurityMonthly / 2_000, 1.03);
  near(s.bracketIndexAccumulator.US, 1.03);
});

test('STEP-2: each country\'s window closes on its own step, and the next one is a full year', () => {
  let s = step(stateAt(START), 'US', utc(2027, 1, 1));
  assert.deepEqual(s.priceStepFrom, { AU: START });
  s = step(s, 'AU', utc(2027, 7, 1));
  near(s.inflationAccumulator.AU, 1.05 ** calendarYears(START, utc(2027, 7, 1)));
  assert.equal(s.priceStepFrom, null);
  const before = s.inflationAccumulator.US;
  s = step(s, 'US', utc(2028, 1, 1));
  near(s.inflationAccumulator.US / before, 1.03);
});

test('STEP-3: without a marker a step is exactly 1 + rate', () => {
  assert.equal(step(stateAt(null), 'US', utc(2027, 1, 1)).inflationAccumulator.US, 1.03);
});

test('STEP-4: only a country whose window is already open gets a marker', () => {
  const at = (us, au) => ({ US: { startMs: us }, AU: { startMs: au } });
  assert.equal(openingPriceWindows({ US: { startMs: utc(2026, 1, 1) } }, utc(2026, 1, 1)), null);
  assert.deepEqual(openingPriceWindows(at(utc(2026, 1, 1), utc(2025, 7, 1)), utc(2026, 1, 1)), { AU: utc(2026, 1, 1) });
  assert.deepEqual(openingPriceWindows(at(utc(2026, 1, 1), utc(2026, 7, 1)), utc(2026, 7, 1)), { US: utc(2026, 7, 1) });
  assert.equal(priceStepShare({}, 'US', utc(2027, 1, 1)), 1);
});

test('STEP-5: a regime\'s rate is averaged over the time since the start, not since 1 January', () => {
  // The shock covers the whole stub, so the stub runs at the shocked rate throughout.
  const reg = { id: 'r', startDate: new Date(START), endDate: new Date(utc(2028, 10, 30)), durationMonths: 24,
                recoveryProfile: 'L', inflationAdjustment: { US: 0.05 } };
  let s = { ...stateAt(START), activeRegimes: [reg] };
  const apply = new RegimeApplyReducer();
  s = apply.reduce(s, { type: 'ADD_REGIME_APPLY' }, new Date(START));
  s = apply.reduce(s, { type: 'US_PERIOD_ADVANCE' }, new Date(utc(2027, 1, 1)));
  s = step(s, 'US', utc(2027, 1, 1));
  near(s.inflationAccumulator.US, 1.08 ** STUB);
});

test('STEP-6: a compiled run credits the stub, and a 1 January start a full US year', () => {
  const run = (name, start, end) => runGolden({ ...specByName(name), simStart: new Date(start), simEnd: new Date(end) }).sim.state;
  // The US steps on 1 January, so a 1 January start gives its price level the whole year,
  // exactly as the brackets get it.
  const jan = run('us-single-homeowner', utc(2026, 1, 1), utc(2027, 2, 1));
  near(jan.inflationAccumulator.US, jan.bracketIndexAccumulator.US - jan.bracketIndexSpreads.US);
  const s = run('us-single-homeowner', START, utc(2027, 2, 1));
  assert.equal(s.priceStepFrom?.US, undefined, 'used and cleared');
  const full = s.bracketIndexAccumulator.US - s.bracketIndexSpreads.US;
  near(s.inflationAccumulator.US, full ** STUB, 'the stub share of the year the brackets moved by');
});

test('STEP-7: part-years are counted in months, so a half year is a half year', () => {
  assert.equal(calendarYears(utc(2026, 1, 1), utc(2026, 7, 1)), 0.5);
  assert.equal(calendarYears(utc(2028, 1, 1), utc(2028, 7, 1)), 0.5, 'in a leap year too');
  near(calendarYears(START, utc(2027, 1, 1)), (2 + 2 / 31) / 12);
});

test('STEP-8: two countries at equal inflation have equal price levels at any one date', () => {
  let s = { ...stateAt(START), inflationRates: { US: 0.03, AU: 0.03 } };
  for (const [cc, ms] of [['US', utc(2027, 1, 1)], ['AU', utc(2027, 7, 1)], ['US', utc(2028, 1, 1)], ['AU', utc(2028, 7, 1)], ['US', utc(2029, 1, 1)]]) {
    s = step(s, cc, ms);
    near(priceLevelAt(s, 'AU', ms) / priceLevelAt(s, 'US', ms), 1, new Date(ms).toISOString());
  }
});

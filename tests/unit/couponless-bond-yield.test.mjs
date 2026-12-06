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
 * couponless-bond-yield.test.mjs — design 99 P5a (D-6): a BOND lot with no contractual
 * coupon floats on the regime-adjusted curve at its remaining tenor; one that names a
 * coupon keeps it; TIPS and zero-coupon lots keep their existing fallback.
 */

import { test } from 'node:test';
import assert   from 'node:assert/strict';

import { couponlessYield, yearsToMaturity } from '../../src/finance/economic-regimes/couponless-yield.js';
import { tipsRealYield }                    from '../../src/finance/economic-regimes/yield-curve.js';
import { computeHoldingsCoupons, mergeCouponReinvestLots } from '../../src/finance/holdings/holdings-earnings.js';
import { distributeHoldingsCredit } from '../../src/finance/holdings/holding-utils.js';

const CURVE = [{ tenor: 1, spread: -0.010 }, { tenor: 5, spread: 0 }, { tenor: 10, spread: 0.006 }];
// A rate regime has pushed the US fixed-income level from the 4% param to 5.5%.
const STATE = { effectiveInterestRates: { FIXED_INCOME_US: 0.055 }, yieldCurve: { US: CURVE } };
const AS_OF = new Date(Date.UTC(2030, 0, 1));
const near  = (a, b) => Math.abs(a - b) < 1e-12;

test('CBY-1: a fund (no maturity) earns the regime-adjusted level at the 5y anchor', () => {
  assert.ok(near(couponlessYield(STATE, { rateKey: 'FIXED_INCOME_US' }, { asOf: AS_OF }), 0.055));
});

test('CBY-2: a dated lot earns the curve at its REMAINING tenor', () => {
  const tenYear = { rateKey: 'FIXED_INCOME_US', maturityDate: new Date(Date.UTC(2040, 0, 1)) };
  const oneYear = { rateKey: 'FIXED_INCOME_US', maturityDate: new Date(Date.UTC(2031, 0, 1)) };
  assert.ok(Math.abs(yearsToMaturity(tenYear, AS_OF.getTime()) - 10) < 0.01);
  assert.ok(Math.abs(couponlessYield(STATE, tenYear, { asOf: AS_OF }) - (0.055 + 0.006)) < 1e-4);
  assert.ok(Math.abs(couponlessYield(STATE, oneYear, { asOf: AS_OF }) - (0.055 - 0.010)) < 1e-4);
});

test('CBY-3: a TIPS lot earns the REAL yield; zero-coupon does not float; no curve in state ⇒ null', () => {
  // Its principal is CPI-indexed, so a nominal coupon would pay inflation twice. It earns the
  // market real yield at its tenor: the nominal curve less expected inflation.
  const S       = { ...STATE, inflationRates: { US: 0.03 }, effectiveInflationRates: { US: 0.03 } };
  const tips    = couponlessYield(S, { rateKey: 'FIXED_INCOME_US', inflationLinked: true }, { asOf: AS_OF });
  const nominal = couponlessYield(S, { rateKey: 'FIXED_INCOME_US' }, { asOf: AS_OF });
  assert.equal(tips, tipsRealYield(S, { rateKey: 'FIXED_INCOME_US', tenorYears: null }));
  assert.ok(tips < nominal, `real ${tips} below nominal ${nominal}`);
  assert.equal(couponlessYield(STATE, { rateKey: 'FIXED_INCOME_US', zeroCoupon: true }, { asOf: AS_OF }), null);
  assert.equal(couponlessYield({}, { rateKey: 'FIXED_INCOME_US' }, { asOf: AS_OF }), null);
  assert.equal(couponlessYield({}, { rateKey: 'FIXED_INCOME_US', inflationLinked: true }, { asOf: AS_OF }), null);
});

test('CBY-3b: a coupon-less TIPS lot is not paid the flat nominal param on top of its CPI accretion', () => {
  const state = { ...STATE, inflationRates: { US: 0.03 }, effectiveInflationRates: { US: 0.03 }, acct: { holdings: [
    { id: 'tips', allocation: 'BOND', rateKey: 'FIXED_INCOME_US', marketValue: 100_000, inflationLinked: true },
  ] } };
  const { amount } = computeHoldingsCoupons({ state, stateKey: 'acct', fallbackRate: 0.04, currentDate: AS_OF });
  const real = tipsRealYield(state, { rateKey: 'FIXED_INCOME_US', tenorYears: null });
  assert.ok(Math.abs(real - 0.025) < 1e-12, `nominal 5.5 % less 3 % expected: ${real}`);
  assert.equal(amount, +(100_000 * real).toFixed(2), 'the real yield, not 4 %');
});

test('CBY-4: the coupon path — an authored coupon is fixed; a coupon-less lot floats; flat param is the last resort', () => {
  const state = {
    ...STATE,
    acct: { holdings: [
      { id: 'fixed', allocation: 'BOND', rateKey: 'FIXED_INCOME_US', marketValue: 100_000, couponRate: 0.03 },
      { id: 'fund',  allocation: 'BOND', rateKey: 'FIXED_INCOME_US', marketValue: 100_000 },
    ] },
  };
  const { amount } = computeHoldingsCoupons({ state, stateKey: 'acct', fallbackRate: 0.04, currentDate: AS_OF });
  assert.equal(amount, 3_000 + 5_500, 'the fund earns the regime-adjusted 5.5%, not the flat 4% param');

  const noCurve = { acct: state.acct };
  assert.equal(computeHoldingsCoupons({ state: noCurve, stateKey: 'acct', fallbackRate: 0.04, currentDate: AS_OF }).amount,
    3_000 + 4_000, 'with no curve in state the flat param still pays');
});

// ── An inflation-linked sleeve stays inflation-linked when new money arrives ─────────────

test('CBY-6: new money into a TIPS sleeve opens an inflation-linked vintage lot, kept apart from nominal bonds', () => {
  const holdings = [
    { id: 'tips', allocation: 'BOND', rateKey: 'FIXED_INCOME_AU', marketValue: 300_000, costBasis: 300_000, inflationLinked: true, taxExemption: 'none' },
    { id: 'nom',  allocation: 'BOND', rateKey: 'FIXED_INCOME_AU', marketValue: 100_000, costBasis: 100_000, inflationLinked: false, taxExemption: 'none' },
  ];
  const next = distributeHoldingsCredit(holdings, 40_000, { stateKey: 'au', year: 2035, purchaseMs: Date.UTC(2035, 0, 31) });
  const fresh = next.filter(h => h.id.startsWith('reinvest-'));
  assert.equal(fresh.length, 2, 'one vintage lot per bucket: linked and nominal are separate buckets');
  const il  = fresh.find(h => h.inflationLinked === true);
  const nom = fresh.find(h => h.inflationLinked !== true);
  assert.ok(il && nom, 'one linked, one nominal');
  assert.equal(il.marketValue, 30_000, 'split by market value: 3/4 to the linked bucket');
  assert.equal(nom.marketValue, 10_000);
  assert.ok(il.id.endsWith('|IL-2035'), il.id);
  assert.ok(!nom.id.includes('|IL'), 'a nominal lot keeps its historical id');
});

// ── A linker's reinvested coupon buys linkers, not a nominal bond ───────────────────────

test('CBY-7: coupons from an inflation-linked lot reinvest into an inflation-linked, coupon-less vintage lot', () => {
  const state = {
    effectiveInterestRates: { FIXED_INCOME_AU: 0.04 },
    inflationRates: { AU: 0.03 }, effectiveInflationRates: { AU: 0.03 },
    au: { holdings: [
      { id: 'il',  allocation: 'BOND', rateKey: 'FIXED_INCOME_AU', marketValue: 100_000, costBasis: 100_000, inflationLinked: true, couponFrequency: 1 },
      { id: 'nom', allocation: 'BOND', rateKey: 'FIXED_INCOME_AU', marketValue: 100_000, costBasis: 100_000, couponRate: 0.04, couponFrequency: 1 },
    ] },
  };
  const { reinvestBuckets } = computeHoldingsCoupons({ state, stateKey: 'au', fallbackRate: 0.04, firingIndex: 0, firingsPerYear: 1 });
  assert.equal(reinvestBuckets.length, 2, 'linked and nominal coupons are separate buckets');
  const ilB = reinvestBuckets.find(b => b.inflationLinked === true);
  assert.ok(ilB && ilB.amount > 0 && ilB.amount < 4_000, `linked coupon is at the real yield: ${ilB?.amount}`);

  let next = mergeCouponReinvestLots(state.au.holdings, { stateKey: 'au', buckets: reinvestBuckets, prevailingRate: 0.046, year: 2035 });
  const il  = next.find(h => h.id.startsWith('reinvest-') && h.inflationLinked === true);
  const nom = next.find(h => h.id.startsWith('reinvest-') && h.inflationLinked !== true);
  assert.ok(il && nom);
  assert.equal(il.couponRate, null, 'floats on the real curve; no nominal coupon stamped');
  assert.equal(nom.couponRate, 0.046, 'a nominal coupon still buys at the prevailing nominal yield');
  assert.ok(il.id.endsWith('|IL-2035') && !nom.id.includes('|IL'));
  // A second firing the same year merges into the same linked vintage without stamping a rate.
  next = mergeCouponReinvestLots(next, { stateKey: 'au', buckets: [ilB], prevailingRate: 0.046, year: 2035 });
  const il2 = next.find(h => h.id === il.id);
  assert.equal(il2.marketValue, +(il.marketValue + ilB.amount).toFixed(2));
  assert.equal(il2.couponRate, null);
  assert.equal(il2.inflationLinked, true);
});

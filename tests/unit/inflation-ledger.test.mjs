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
 * The inflation ledger (src/finance/economic-regimes/inflation-ledger.js) and the living
 * debit's deflator pair (livingExpenseDeflator).
 *
 *   - A regime inflation leg that ENDS on an advance date is still credited for its last
 *     period. Before the ledger, RegimeApplyReducer dropped it earlier in the same tick and
 *     the whole year was credited at the base rate.
 *   - A leg landing one day after the advance credits almost the same year, not a year less.
 *   - A leg starting mid-period is credited its time-weighted share.
 *   - A run with no regime never opens a ledger (byte-identical state).
 *   - RESIDENCE-mode living spend restates to the authored base-year figure after a move.
 */

import { test } from 'node:test';
import assert   from 'node:assert/strict';

import { RegimeApplyReducer }     from '../../src/finance/economic-regimes/regime-apply-reducer.js';
import { InflationAdjustReducer } from '../../src/finance/reducers/inflation-adjust-reducer.js';
import { livingExpenseDeflator }  from '../../src/finance/spending/expense-price-level.js';
import { realBaseYearUsd }        from '../../src/finance/reducers/accumulate-consumption-reducer.js';

const regimeApply = new RegimeApplyReducer();
const inflation   = new InflationAdjustReducer();

const utc = (y, m, d) => new Date(Date.UTC(y, m - 1, d));

function baseState() {
  return {
    inflationRates:          { US: 0.03, AU: 0.03 },
    baseInflationRates:      { US: 0.03, AU: 0.03 },
    effectiveInflationRates: { US: 0.03, AU: 0.03 },
    inflationAccumulator:    { US: 1.0,  AU: 1.0 },
    people: { primary: { residency: 'US' } },
    monthlyExpenses: 6_000,
    activeRegimes: [],
    // As TaxService seeds it: the periods open when the regime lands.
    currentPeriods: { US: { startMs: utc(2027, 1, 1).getTime() },
                      AU: { startMs: utc(2026, 7, 1).getTime() } },
  };
}

function regime(start, months, adj) {
  const end = new Date(start); end.setUTCMonth(end.getUTCMonth() + months);
  return { id: 'r', startDate: start, endDate: end, durationMonths: months,
           recoveryProfile: 'L', inflationAdjustment: adj };
}

/** Add the regime on its start date, then run the US advance on `advanceAt`. */
function runYear(reg, advanceAt) {
  let s = { ...baseState(), activeRegimes: [reg] };
  s = regimeApply.reduce(s, { type: 'ADD_REGIME_APPLY' }, reg.startDate);
  const adv = { type: 'US_PERIOD_ADVANCE', period: { startMs: advanceAt.getTime() } };
  s = regimeApply.reduce(s, adv, advanceAt);
  s = inflation.reduce(s, adv, advanceAt);
  return s;
}

test('a leg ending on the advance date is credited for its last year', () => {
  const s = runYear(regime(utc(2027, 1, 1), 12, { US: 0.05 }), utc(2028, 1, 1));
  assert.equal(s.activeRegimes.length, 0, 'the leg has expired');
  assert.equal(s.effectiveInflationRates.US, 0.03, 'the rate going forward is the base');
  assert.ok(Math.abs(s.inflationAccumulator.US - 1.08) < 1e-12,
    `2027 credited at 8 %, not the 3 % base: ${s.inflationAccumulator.US}`);
});

test('landing one day later credits almost the same year, not a year less', () => {
  const a = runYear(regime(utc(2027, 1, 1), 12, { US: 0.05 }), utc(2028, 1, 1));
  const b = runYear(regime(utc(2027, 1, 2), 12, { US: 0.05 }), utc(2028, 1, 1));
  const expected = 1 + 0.03 + 0.05 * (364 / 365);
  assert.ok(Math.abs(b.inflationAccumulator.US - expected) < 1e-12, `${b.inflationAccumulator.US}`);
  assert.ok(a.inflationAccumulator.US - b.inflationAccumulator.US < 0.0002);
});

test('a leg starting mid-period is credited its time-weighted share', () => {
  const start = utc(2027, 7, 1), adv = utc(2028, 1, 1);
  const s = runYear(regime(start, 24, { US: 0.05 }), adv);
  const share = (adv - start) / (adv - utc(2027, 1, 1));
  assert.ok(Math.abs(s.inflationAccumulator.US - (1.03 + 0.05 * share)) < 1e-12);
  // The leg is still live, so the NEXT year is credited in full.
  assert.equal(s.effectiveInflationRates.US, 0.08);
  const level1 = s.inflationAccumulator.US;   // reducers assign in place: copy first
  const adv2 = utc(2029, 1, 1);
  const act  = { type: 'US_PERIOD_ADVANCE', period: { startMs: adv2.getTime() } };
  const s2   = inflation.reduce(regimeApply.reduce(s, act, adv2), act, adv2);
  assert.ok(Math.abs(s2.inflationAccumulator.US / level1 - 1.08) < 1e-12);
});

test('a run with no regime opens no ledger', () => {
  const adv = utc(2028, 1, 1);
  const act = { type: 'US_PERIOD_ADVANCE', period: { startMs: adv.getTime() } };
  const s = inflation.reduce(regimeApply.reduce(baseState(), act, adv), act, adv);
  assert.equal('inflationLedger' in s, false);
  assert.ok(Math.abs(s.inflationAccumulator.US - 1.03) < 1e-15);
});

test('the AU window is credited independently of the US one', () => {
  // AU leg from 1 Jan to 1 Jul 2027. The AU window (Jul 2026 → Jul 2027) ran at the base
  // for its first half and the leg ends exactly on its advance date: the second half is
  // still credited.
  const reg = regime(utc(2027, 1, 1), 6, { AU: 0.10 });
  let s = { ...baseState(), activeRegimes: [reg] };
  s = regimeApply.reduce(s, { type: 'ADD_REGIME_APPLY' }, reg.startDate);
  const julAdv = utc(2027, 7, 1);
  const au = { type: 'AU_PERIOD_ADVANCE', period: { startMs: julAdv.getTime() } };
  s = inflation.reduce(regimeApply.reduce(s, au, julAdv), au, julAdv);
  const share = (julAdv - reg.startDate) / (julAdv - utc(2026, 7, 1));
  assert.ok(Math.abs(s.inflationAccumulator.AU - (1.03 + 0.10 * share)) < 1e-12, `${s.inflationAccumulator.AU}`);
  assert.equal(s.inflationAccumulator.US, 1.0, 'the US index is untouched by an AU advance');
});

test('RESIDENCE living spend restates to the authored figure after a move', () => {
  // The line was authored at 6 000 USD/month, moved at a rebase rate of 1.55 AUD/USD with
  // the US index at 1.0609; RESIDENCE carries the US index to the move. Half a year after
  // the 1 Jul AU step the AU index has run a year ahead of the line; RESIDENCE has not.
  const state = {
    people: { primary: { residency: 'AU' } },
    inflationAccumulator: { US: 1.0609, AU: 1.092727, RESIDENCE: 1.0609 },
    expenseRebaseRates:   { USD_AUD: 1.55 },
    baseExchangeRates:    { USD_AUD: 1.50 },
  };
  const { priceLevel, fxRate } = livingExpenseDeflator(state);
  assert.equal(priceLevel, 1.0609);
  assert.equal(fxRate, 1.55);
  const debitAud = 6_000 * 1.55 * 1.0609;
  assert.ok(Math.abs(realBaseYearUsd(debitAud, 'AUD', priceLevel, state, fxRate) - 6_000) < 1e-9);
  // Falls back to the residence country's index when RESIDENCE has not been seeded.
  const pre = livingExpenseDeflator({ people: { primary: { residency: 'US' } },
    inflationAccumulator: { US: 1.0, AU: 1.0 } });
  assert.equal(pre.priceLevel, 1.0);
});


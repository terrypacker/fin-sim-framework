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
 * #795 — Nebraska's return sees the federal §461(l) add-back and has its own NOL, the federal
 * one adjusted by 77-2716's modifications (docs/ne-law/, and the 2025 Form NOL in
 * docs/us-tax/state/). EVT-SNOL-1…12; #859's interest, EVT-SNOL-13…14; #861's part-year
 * share of the excess, EVT-SNOL-15…16; #860's returns before the run, EVT-SNOL-17…19.
 */

import { test, describe } from 'node:test';
import assert             from 'node:assert/strict';

import { stateNolFor, stateNolPatches, priorStateReturnRows } from '../../src/finance/tax/state/state-nol.js';
import { StateTaxSettleService } from '../../src/finance/tax/state/state-tax-settle-service.js';
import { validateUsPriorReturns } from '../../src/finance/payroll/business-income.js';
import { NeStateTaxRates2024 } from '../../src/finance/tax/state/ne/ne-state-tax-rates-2024.js';
import { carryLossBack } from '../../src/finance/tax/loss-carryback.js';
import { applyBrackets } from '../../src/finance/tax/bracket-schedule.js';
import { NeStateTaxRates2025 } from '../../src/finance/tax/state/ne/ne-state-tax-rates-2025.js';
import { HiStateTaxRates2025 } from '../../src/finance/tax/state/hi/hi-state-tax-rates-2025.js';
import { InflationAdjustedStateTaxRates } from '../../src/finance/tax/state/inflation-adjusted-state-tax-rates.js';
import { UsTaxModule2026 } from '../../src/finance/tax/us/us-tax-module-2026.js';
import { UsTaxSettleApplyReducer } from '../../src/finance/tax/tax-settle-classes.js';
import { GOLDEN_SPECS } from '../helpers/golden-specs.js';
import { runGolden } from '../helpers/golden-harness.js';

const NE = new NeStateTaxRates2025();
const close = (a, b, eps = 1e-6) => assert.ok(Math.abs(a - b) < eps, `${a} ≈ ${b}`);
const Y = 2025;
const period = { currentPeriods: { US: { startMs: Date.UTC(Y, 0, 1) } } };
/** A state at the 2025 settle, with the federal figures the federal settle left. */
const at = ({ rec, carry, ss = 0, ordinary = 0, history, ...rest } = {}) => ({
  ...period,
  usReturnHistory: [],
  stateOrdinaryIncomeYTD: ordinary,
  stateSsIncomeYTD: ss,
  ...(rec ? { usNolForState: { year: Y, excessBusinessLoss: 0, arising: 0, allowedLoss: 0, base: 0, ...rec } } : {}),
  ...(carry != null ? { stateNolCarryforward: { NE: carry } } : {}),
  ...(history ? { stateReturnHistory: { NE: history } } : {}),
  ...rest,
});

describe('the state NOL figures (state-nol.js)', () => {
  test('EVT-SNOL-1: only a state that follows the federal NOL, in a plan that can make one', () => {
    assert.strictEqual(stateNolFor(new HiStateTaxRates2025(), at({ rec: { excessBusinessLoss: 1 } }), {}), null);
    // No business rows, no carry, no federal figures: nothing, so no other plan changes.
    assert.strictEqual(stateNolFor(NE, { ...period }, {}), null);
    // A stale record (last year's) counts as none.
    const stale = { ...period, usNolForState: { year: Y - 1, excessBusinessLoss: 5 } };
    assert.strictEqual(stateNolFor(NE, stale, stale), null);
    assert.strictEqual(new InflationAdjustedStateTaxRates(NE, 1.1)._nolFollowsFederal, true);
  });

  test('EVT-SNOL-2: the §461(l) excess is added back and is the Nebraska NOL (line 1)', () => {
    // 400,000 loss, 264,000 allowed and absorbed by the wage, 136,000 excess.
    const s = at({ rec: { excessBusinessLoss: 136_000, allowedLoss: 264_000, base: 20_000 } });
    const n = stateNolFor(NE, s, s);
    assert.strictEqual(n.excessBusinessLoss, 136_000);
    assert.strictEqual(n.arising, 136_000);
    assert.strictEqual(n.carriedBack, 0, 'the §461(l) part carries forward only');
    assert.strictEqual(n.closing, 136_000);
  });

  test('EVT-SNOL-3: Social Security federal AGI held increases it (line 15), up to the loss it absorbed', () => {
    // A 100,000 loss beside 20,000 of Social Security and nothing else. Federally 85% is in
    // AGI, so the return absorbed 1,000 of the loss and carries 99,000.
    const s = at({ ss: 20_000, rec: { arising: 99_000, allowedLoss: 100_000 } });
    const n = stateNolFor(NE, s, s);
    close(n.adjustments, 17_000);
    close(n.arising, 100_000);   // not 116,000: never more than the loss
    // Where the wage absorbed most of the loss, the whole 17,000 comes back.
    const w = at({ ss: 20_000, rec: { arising: 30_000, allowedLoss: 100_000 } });
    close(stateNolFor(NE, w, w).arising, 47_000);
    // No federal NOL, no Nebraska NOL, whatever the adjustments.
    const none = at({ ss: 20_000, rec: { allowedLoss: 50_000 } });
    assert.strictEqual(stateNolFor(NE, none, none).arising, 0);
  });

  test('EVT-SNOL-4: the carry is deducted up to 80% of Nebraska modified taxable income', () => {
    // Federal NOL base 60,000, less the 8,500 of Social Security Nebraska leaves out: 51,500.
    const s = at({ ss: 10_000, carry: 100_000, rec: { base: 60_000 } });
    const n = stateNolFor(NE, s, s);
    close(n.modifiedTaxable, 51_500);
    close(n.deduction, 41_200);
    close(n.closing, 58_800);
    const small = at({ carry: 5_000, rec: { base: 60_000 } });
    assert.strictEqual(stateNolFor(NE, small, small).closing, 0);
  });

  test('EVT-SNOL-5: a part-year return caps the loss and the deduction at the Nebraska part (Schedule I)', () => {
    const year = { stateOrdinaryIncomeYTD: -150_000 };
    // The Nebraska months hold a 40,000 loss, so that is the Nebraska NOL (line 46).
    const s = at({ rec: { arising: 150_000, allowedLoss: 150_000 } });
    const n = stateNolFor(NE, s, year, { stateOrdinaryIncomeYTD: -40_000 });
    assert.strictEqual(n.arising, 40_000);
    // A later part-year: 30,000 of Nebraska-source income takes only 30,000 of the carry.
    const d = at({ carry: 100_000, rec: { base: 200_000 } });
    const m = stateNolFor(NE, d, { stateOrdinaryIncomeYTD: 220_000 }, { stateOrdinaryIncomeYTD: 30_000 });
    assert.strictEqual(m.deduction, 30_000);
    assert.strictEqual(m.closing, 70_000);
  });

  test('EVT-SNOL-6: the farming part is carried back two years, oldest first, refunding Nebraska tax', () => {
    const B = NE._brackets_single;
    const history = [
      { year: Y - 2, taxable: 20_000, nolBase: 25_000, nolUsed: 0, ratio: 1, brackets: B },
      { year: Y - 1, taxable: 60_000, nolBase: 65_000, nolUsed: 0, ratio: 0.5, brackets: B },
    ];
    const s = at({ history, rec: { arising: 50_000, allowedLoss: 50_000 } });
    const n = stateNolFor(NE, s, s);
    // 2023 takes 80% of 25,000 = 20,000; 2024 takes the other 30,000.
    assert.deepStrictEqual(n.carryback.map(c => [c.year, c.absorbed]), [[Y - 2, 20_000], [Y - 1, 30_000]]);
    close(n.carrybackRefund, applyBrackets(20_000, B)
      + (applyBrackets(60_000, B) - applyBrackets(30_000, B)) * 0.5);
    assert.strictEqual(n.closing, 0);
    // The election waived: all of it carries forward.
    const w = at({ history, usFarmingLossCarryback: false, rec: { arising: 50_000, allowedLoss: 50_000 } });
    assert.strictEqual(stateNolFor(NE, w, w).closing, 50_000);
  });

  test('EVT-SNOL-7: the shared carryback helper is the federal one\'s loop', () => {
    const history = [{ year: 2020, nolBase: 10_000, nolUsed: 2_000, brackets: [] }];
    const c = carryLossBack({ loss: 50_000, history, years: [2020, 2021], refundOf: (r, a) => a / 10 });
    assert.deepStrictEqual(c, { carriedBack: 6_000, refund: 600, years: [{ year: 2020, absorbed: 6_000, refund: 600 }] });
  });

  test('EVT-SNOL-8: the settle keeps the pool and the last two returns, amended by the carryback', () => {
    const rows = [
      { year: 2023, taxable: 20_000, nolBase: 25_000, nolUsed: 0, ratio: 1, brackets: [] },
      { year: 2024, taxable: 60_000, nolBase: 65_000, nolUsed: 0, ratio: 1, brackets: [] },
    ];
    const p = stateNolPatches({ stateReturnHistory: { NE: rows } }, {
      stateCode: 'NE', closing: 0, carryback: [{ year: 2023, absorbed: 20_000 }],
      historyRow: { year: 2025, taxable: 0, nolBase: 0, nolUsed: 0, ratio: 1, brackets: [] },
    });
    assert.ok(!('stateNolCarryforward' in p), 'no carry, no key');
    assert.deepStrictEqual(p.stateReturnHistory.NE.map(r => [r.year, r.taxable, r.nolUsed]),
      [[2024, 60_000, 0], [2025, 0, 0]]);
    // Once a pool exists it is written every year, so it clears to 0.
    const q = stateNolPatches({ stateNolCarryforward: { NE: 10 } }, { stateCode: 'NE', closing: 0, carryback: [] });
    assert.deepStrictEqual(q, { stateNolCarryforward: { NE: 0 } });
  });

  test('EVT-SNOL-9: the return adds the excess back and takes the deduction off its base', () => {
    const base = { ...period, stateOrdinaryIncomeYTD: 50_000 };
    const plain = NE.computeTax(base);
    const add = at({ ordinary: 50_000, rec: { excessBusinessLoss: 10_000, allowedLoss: 60_000 } });
    close(NE.computeTax(add).taxableIncome, plain.taxableIncome + 10_000);
    assert.ok(NE.computeTax(add).lineItems.some(l => l.label.startsWith('Excess Business Loss Added Back')));
    const ded = at({ ordinary: 50_000, carry: 5_000, rec: { base: 50_000 } });
    const r = NE.computeTax(ded);
    close(r.taxableIncome, plain.taxableIncome - 5_000);
    assert.strictEqual(r.stateNol.historyRow.nolUsed, 5_000);
    assert.strictEqual(r.stateNol.historyRow.taxable, +r.taxableIncome.toFixed(2));
  });

  test('EVT-SNOL-13: Treasury interest increases it (line 3); out-of-state muni interest decreases it (line 31)', () => {
    // A 100,000 loss beside 8,000 of Treasury interest: federal AGI held it, the return
    // absorbed 8,000 of the loss and carries 92,000. Nebraska never taxed the interest, so
    // its NOL is the whole loss.
    const t = at({ rec: { arising: 92_000, allowedLoss: 100_000, stateExemptInterest: 8_000 } });
    const n = stateNolFor(NE, t, t);
    close(n.adjustments, 8_000);
    close(n.arising, 100_000);
    // Capped like the other increases at the loss the federal return absorbed.
    const big = at({ rec: { arising: 95_000, allowedLoss: 100_000, stateExemptInterest: 8_000 } });
    close(stateNolFor(NE, big, big).arising, 100_000);
    // Out-of-state muni interest is a negative total: Nebraska taxed it and federal AGI did
    // not, so it comes off the NOL whole, to no less than zero.
    const m = at({ rec: { arising: 50_000, allowedLoss: 50_000, stateExemptInterest: -3_000 } });
    close(stateNolFor(NE, m, m).arising, 47_000);
    const all = at({ rec: { arising: 2_000, allowedLoss: 2_000, stateExemptInterest: -3_000 } });
    assert.strictEqual(stateNolFor(NE, all, all).arising, 0);
    // In a later year it moves Nebraska modified taxable income, the 80% limit's base.
    const later = at({ carry: 100_000, rec: { base: 50_000, stateExemptInterest: 10_000 } });
    close(stateNolFor(NE, later, later).modifiedTaxable, 40_000);
    close(stateNolFor(NE, later, later).deduction, 32_000);
    const muni = at({ carry: 100_000, rec: { base: 50_000, stateExemptInterest: -10_000 } });
    close(stateNolFor(NE, muni, muni).modifiedTaxable, 60_000);
  });

  test('EVT-SNOL-14: the federal return keeps the year\'s total, only in a plan that can make an NOL', () => {
    const coupon = new UsTaxModule2026().getReducerFns().get('BOND_COUPON_TAX');
    const base = { usOrdinaryIncomeYTD: 0, usNetInvestmentIncomeYTD: 0 };
    // 10,000 coupon: 6,000 Treasury (state-exempt), 1,000 out-of-state muni (federal-exempt),
    // 3,000 taxable everywhere. Federal 9,000, state 4,000: federal AGI holds 5,000 more.
    const action = { amount: 10_000, federalTaxableAmount: 9_000, stateTaxableAmount: 4_000, residency: 'US' };
    assert.ok(!('usStateExemptInterestYTD' in coupon(base, action)), 'no business rows, no key');
    const farm = { ...base, usReturnHistory: [] };
    const once = coupon(farm, action);
    assert.strictEqual(once.usStateExemptInterestYTD, 5_000);
    assert.strictEqual(coupon(once, action).usStateExemptInterestYTD, 10_000);
    // A coupon with no exempt part writes nothing.
    const plain = { amount: 1_000, federalTaxableAmount: 1_000, stateTaxableAmount: 1_000, residency: 'US' };
    assert.ok(!('usStateExemptInterestYTD' in coupon(farm, plain)));
    // An unsplit coupon: the state takes the whole amount, so nothing differs.
    assert.ok(!('usStateExemptInterestYTD' in coupon(farm, { amount: 1_000, residency: 'US' })));

    // The settle hands it to the state in usNolForState and resets it.
    const r = new UsTaxSettleApplyReducer();
    const nol = { excessBusinessLoss: 0, arising: 0, allowedLoss: 0, base: 0, closing: 0 };
    const pre = { ...period, usReturnHistory: [], usStateExemptInterestYTD: 5_000 };
    const out = r.reduce(pre, { type: 'US_TAX_SETTLE_APPLY', tax: 0, taxDetail: { nol } }, new Date('2025-12-31'));
    assert.strictEqual(out.usNolForState.stateExemptInterest, 5_000);
    assert.strictEqual(out.usStateExemptInterestYTD, 0);
    const none = r.reduce({ ...pre, usStateExemptInterestYTD: 0 },
      { type: 'US_TAX_SETTLE_APPLY', tax: 0, taxDetail: { nol } }, new Date('2025-12-31'));
    assert.ok(!('stateExemptInterest' in none.usNolForState), 'a year without it gains no field');
  });

  test('EVT-SNOL-15: a part adds back its share of the year\'s business loss (#861)', () => {
    const s = at({ rec: { excessBusinessLoss: 100_000, allowedLoss: 300_000 } });
    // 400,000 of business loss in the year, 300,000 of it in the Nebraska months, beside a
    // 200,000 wage that hides most of it from the part's ordinary income.
    const year = { stateOrdinaryIncomeYTD: -200_000, stateBusinessNetYTD: -400_000 };
    const part = { stateOrdinaryIncomeYTD: -100_000, stateBusinessNetYTD: -300_000 };
    close(stateNolFor(NE, s, year, part).addBackPart, 75_000);
    // The old approximation, for a part without the business net: capped by the ordinary loss.
    close(stateNolFor(NE, s, year, { stateOrdinaryIncomeYTD: -40_000 }).addBackPart, 40_000);
    // A part whose loss exceeds the year's (the other months made a profit) takes all of it.
    close(stateNolFor(NE, s, { ...year, stateBusinessNetYTD: -250_000 }, part).addBackPart, 100_000);
    // A part with a business profit adds back nothing.
    close(stateNolFor(NE, s, year, { ...part, stateBusinessNetYTD: 50_000 }).addBackPart, 0);
  });

  test('EVT-SNOL-17: a prior return\'s state columns are validated (#860)', () => {
    const ok = { year: 2025, taxableIncome: 50_000, stateCode: 'NE', stateTaxableIncome: 45_000 };
    assert.deepStrictEqual(validateUsPriorReturns([ok]), []);
    assert.deepStrictEqual(validateUsPriorReturns([{ ...ok, stateNolBase: 48_000, stateRatio: 0.5, stateCredits: 342 }]), []);
    assert.match(validateUsPriorReturns([{ year: 2025, taxableIncome: 1, stateTaxableIncome: 1 }]).join(), /needs a stateCode/);
    assert.match(validateUsPriorReturns([{ ...ok, stateCode: 'XX' }]).join(), /not a US state/);
    assert.match(validateUsPriorReturns([{ ...ok, stateTaxableIncome: undefined }]).join(), /stateTaxableIncome must be a number/);
    assert.match(validateUsPriorReturns([{ ...ok, stateRatio: 0 }]).join(), /stateRatio/);
    assert.match(validateUsPriorReturns([{ ...ok, stateRatio: 1.2 }]).join(), /stateRatio/);
    assert.match(validateUsPriorReturns([{ ...ok, stateCredits: -1 }]).join(), /negative/);
    assert.match(validateUsPriorReturns([{ ...ok, stateNolBase: 'x' }]).join(), /stateNolBase must be a number/);
  });

  test('EVT-SNOL-18: the rows a run starts with, at each year\'s published table (#860)', () => {
    const rates = new StateTaxSettleService();
    const rows = priorStateReturnRows([
      { year: 2022, taxableIncome: 1, stateCode: 'NE', stateTaxableIncome: 10 },
      { year: 2024, taxableIncome: 1, stateCode: 'NE', stateTaxableIncome: 30_000, stateRatio: 0.4 },
      { year: 2025, taxableIncome: 1, stateCode: 'NE', stateTaxableIncome: 40_000, stateNolBase: 44_000, stateCredits: 500 },
      { year: 2023, taxableIncome: 1 },                                              // no state return
      { year: 2021, taxableIncome: 1, stateCode: 'HI', stateTaxableIncome: 9 },      // HI keeps none
    ], { single: false, rates });
    assert.deepStrictEqual(Object.keys(rows), ['NE']);
    // The last two, oldest first; 2022 falls off.
    const [r24, r25] = rows.NE;
    assert.deepStrictEqual([r24.year, r25.year], [2024, 2025]);
    assert.deepStrictEqual(r24.brackets, new NeStateTaxRates2024()._brackets_mfj);
    assert.deepStrictEqual(r25.brackets, NE._brackets_mfj);
    assert.deepStrictEqual([r24.taxable, r24.nolBase, r24.ratio, r24.credits], [30_000, 30_000, 0.4, 2 * 166]);
    assert.deepStrictEqual([r25.taxable, r25.nolBase, r25.ratio, r25.credits], [40_000, 44_000, 1, 500]);
    // A year before the oldest table takes the oldest; single takes the single table.
    const one = priorStateReturnRows([{ year: 2020, taxableIncome: 1, stateCode: 'NE', stateTaxableIncome: 5 }],
      { single: true, rates });
    assert.deepStrictEqual(one.NE[0].brackets, new NeStateTaxRates2024()._brackets_single);
    assert.strictEqual(one.NE[0].credits, 166);
  });
});

describe('a Nebraska farmer\'s loss years, in a household run', () => {
  const base = GOLDEN_SPECS.find(s => s.name === 'us-farm-operator');
  /** The household run with its own business rows; each year's federal and state taxDetail. */
  const run = (rows, simEnd = new Date(Date.UTC(2030, 0, 1))) => {
    const { sim, state } = runGolden({ ...base, simEnd, mutateCfg: (cfg) => { cfg.businessIncome = rows; } });
    const us = new Map();
    const ne = new Map();
    const refunds = [];
    for (const e of sim.journal.journal) {
      const a = e.action?.data ?? e.action;
      const y = new Date(e.date).getUTCFullYear();
      if (e.action?.type === 'US_TAX_SETTLE_APPLY' && !us.has(y)) us.set(y, a.taxDetail);
      if (e.action?.type === 'STATE_TAX_SETTLE_APPLY' && !ne.has(y)) ne.set(y, a.taxDetail);
      if (e.action?.type === 'STATE_TAX_REFUND_CREDIT' && a.carryback && !refunds.some(r => r.y === y)) refunds.push({ y, amount: a.amount });
    }
    return { state, us, ne, refunds };
  };

  test('EVT-SNOL-16: a move-year return takes the Nebraska months\' share of the excess (#861)', () => {
    const { sim, state } = runGolden({
      ...base, simEnd: new Date(Date.UTC(2029, 0, 1)),
      mutateCfg: (cfg) => {
        cfg.parameters.stateMoveDate = '2027-07-01';
        cfg.parameters.stateMoveDestination = 'HI';
        cfg.businessIncome = [
          { id: 'ne', personId: 'primary', kind: 'SCHEDULE_F', startDate: '2027-01-01', endDate: '2027-12-31', net: -300_000, paymentDay: '03-15' },
          { id: 'hi', personId: 'primary', kind: 'SCHEDULE_F', startDate: '2027-01-01', endDate: '2027-12-31', net: -100_000, paymentDay: '10-01' },
        ];
      },
    });
    let us = null;
    const states = [];
    for (const e of sim.journal.journal) {
      const a = e.action?.data ?? e.action;
      if (new Date(e.date).getUTCFullYear() !== 2027) continue;
      if (e.action?.type === 'US_TAX_SETTLE_APPLY' && !us) us = a.taxDetail;
      if (e.action?.type === 'STATE_TAX_SETTLE_APPLY' && a.taxDetail) states.push(a.taxDetail);
    }
    const ebl = us.nol.excessBusinessLoss;
    assert.ok(ebl > 0, 'the year makes an excess');
    const neNol = states.find(t => t.stateNol)?.stateNol;
    assert.ok(neNol, 'the Nebraska part-year return carries the NOL figures');
    // Three quarters of the year's business loss fell in the Nebraska months. The rows are
    // indexed by CPI from their first payment, so the share is 300/400 to a cent or so.
    close(neNol.addBackPart, ebl * 0.75, 1);
    // The buckets are dropped with the whole-year column once the move year is settled.
    assert.ok(!('stateYearBusinessNetYTD' in state) && !('stateBusinessNetYTD' in state));
  });

  test('EVT-SNOL-19: a first-year loss is carried back into the plan file\'s Nebraska returns (#860)', () => {
    const drought = [{ id: 'wreck', personId: 'primary', kind: 'SCHEDULE_F', startDate: '2026-01-01', endDate: '2026-12-31', net: -250_000 }];
    const prior = [
      { year: 2024, taxableIncome: 60_000, stateCode: 'NE', stateTaxableIncome: 20_000 },
      { year: 2025, taxableIncome: 70_000, stateCode: 'NE', stateTaxableIncome: 60_000 },
    ];
    const go = (p) => {
      const { sim } = runGolden({ ...base, simEnd: new Date(Date.UTC(2027, 0, 1)),
        mutateCfg: (cfg) => { cfg.businessIncome = drought; cfg.usPriorReturns = p; } });
      let ne = null;
      const refunds = [];
      for (const e of sim.journal.journal) {
        const a = e.action?.data ?? e.action;
        if (e.action?.type === 'STATE_TAX_SETTLE_APPLY' && !ne) ne = a.taxDetail;
        if (e.action?.type === 'STATE_TAX_REFUND_CREDIT' && a.carryback) refunds.push(a.amount);
      }
      return { nol: ne.stateNol, refunds: [...new Set(refunds)] };
    };
    const { nol, refunds } = go(prior);
    assert.ok(nol.arising > 0, 'the drought makes a Nebraska NOL');
    // 2024 first, up to 80% of its 20,000; then 2025.
    assert.deepStrictEqual(nol.carryback.map(c => c.year), [2024, 2025]);
    close(nol.carryback[0].absorbed, 16_000);
    const B = new NeStateTaxRates2024()._brackets_single;
    // Single, at 2024's table, after the 166 exemption credit (the default); the 4,000 left
    // owes less than the credit, so its tax is 0.
    close(nol.carryback[0].refund, (applyBrackets(20_000, B) - 166) - Math.max(0, applyBrackets(4_000, B) - 166), 1e-6);
    close(refunds[0], +nol.carrybackRefund.toFixed(2), 0.006);
    // Federal rows only: nothing is carried back on the Nebraska return.
    const fed = go(prior.map(({ year, taxableIncome }) => ({ year, taxableIncome })));
    assert.strictEqual(fed.nol.carriedBack, 0);
    assert.strictEqual(fed.refunds.length, 0);
  });

  test('EVT-SNOL-10: a drought year adds back the excess; the next year deducts it, and the pool clears', () => {
    const { state, us, ne } = run([
      { id: 'drought', personId: 'primary', kind: 'SCHEDULE_F', startDate: '2027-01-01', endDate: '2027-12-31', net: -400_000 },
      { id: 'farm', personId: 'primary', kind: 'SCHEDULE_F', startDate: '2028-01-01', net: 150_000 },
    ]);
    const ebl = us.get(2027).nol.excessBusinessLoss;
    assert.ok(ebl > 100_000);
    close(ne.get(2027).stateNol.excessBusinessLoss, ebl, 0.01);
    close(ne.get(2027).stateNol.closing, ebl, 0.01);
    const n28 = ne.get(2028).stateNol;
    close(n28.opening, ebl, 0.01);
    close(n28.deduction, n28.opening, 0.01);   // well inside 80% of 2028's income
    assert.ok(ne.get(2028).lineItems.some(l => l.label === 'Net Operating Loss Deduction'));
    assert.strictEqual(state.stateNolCarryforward.NE, 0, 'written once there was a carry, then cleared');
  });

  test('EVT-SNOL-11: a loss beyond all income is carried back into the run\'s past Nebraska returns', () => {
    const { us, ne, refunds, state } = run([
      { id: 'farm', personId: 'primary', kind: 'SCHEDULE_F', startDate: '2026-01-01', endDate: '2027-12-31', net: 120_000 },
      { id: 'wreck', personId: 'primary', kind: 'SCHEDULE_F', startDate: '2028-01-01', endDate: '2028-12-31', net: -250_000 },
    ], new Date(Date.UTC(2029, 0, 1)));
    assert.ok(us.get(2028).nol.arising > 0, 'the federal return makes an NOL');
    const n = ne.get(2028).stateNol;
    close(n.arising, us.get(2028).nol.arising, 0.01);   // no Social Security: the federal NOL
    // 2026, the second year back, has room for all of it (80% of its base), so 2027 takes none.
    assert.deepStrictEqual(n.carryback.map(c => c.year), [2026]);
    close(n.carriedBack, n.arising, 0.01);
    assert.strictEqual(n.closing, 0);
    // Wholly inside 2026's 4.55% bands (#858: 2026 has its own table), and 2026's tax stays
    // above its exemption credit, so the refund is that rate on the loss.
    assert.ok(Math.abs(n.carrybackRefund / n.carriedBack - 0.0455) < 1e-9);
    close(refunds.find(r => r.y === 2028).amount, +n.carrybackRefund.toFixed(2), 0.01);
    // Two years are kept: 2027 and the loss year, whose Nebraska taxable income is 0.
    assert.deepStrictEqual(state.stateReturnHistory.NE.map(r => [r.year, r.taxable]), [[2027, state.stateReturnHistory.NE[0].taxable], [2028, 0]]);
    assert.ok(!('stateNolCarryforward' in state), 'all carried back: nothing carries forward');
  });

  test('EVT-SNOL-12: a loss the wage absorbs leaves no carry', () => {
    const { state } = run([
      { id: 'farm', personId: 'primary', kind: 'SCHEDULE_F', startDate: '2027-01-01', net: -9_000 },
    ], new Date(Date.UTC(2029, 0, 1)));
    assert.deepStrictEqual([state.usNolForState.excessBusinessLoss, state.usNolForState.arising], [0, 0]);
    assert.ok(!('stateNolCarryforward' in state));
    assert.ok(Array.isArray(state.stateReturnHistory.NE));
  });
});

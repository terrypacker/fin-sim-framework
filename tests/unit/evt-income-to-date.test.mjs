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
 * evt-income-to-date.test.mjs — issue #891: a plan that starts part-way through a tax year
 * taxes what the household earned in that year before it began.
 */

import { test }   from 'node:test';
import assert     from 'node:assert/strict';

import { loadScenarioSim } from '../helpers/scenario-harness.js';
import { ScenarioSerializer } from '../../src/scenarios/scenario-serializer.js';
import { usIncomeToDatePatches, stateIncomeToDatePatches, validateUsIncomeToDate, validateAuIncomeToDate,
  INCOME_TO_DATE_STATE_KEYS } from '../../src/finance/tax/income-to-date.js';

const D = (y, m, d) => new Date(Date.UTC(y, m - 1, d));
const START = D(2026, 11, 1);

/** A plan from `simStart` to `stepTo`, with the tables given. */
function run({ us, au, simStart = START, stepTo = D(2027, 1, 2), params = {}, mutate } = {}) {
  let persons;
  const r = loadScenarioSim({
    params: { residencyState: 'NE', monthlyExpenses: 0, inflationAdjust: false, ...params },
    simStart, simEnd: D(2030, 1, 1), stepTo,
    mutateCfg: cfg => {
      persons = cfg.persons.map(p => p.id);
      if (us) cfg.usIncomeToDate = us(persons);
      if (au) cfg.auIncomeToDate = au(persons);
      mutate?.(cfg);
    },
  });
  const of = type => r.sim.journal.journal.filter(e => e.action?.type === type).map(e => e.action.data ?? e.action);
  return { ...r, persons, of };
}

const WAGES = ([id]) => [{ personId: id, wages: 200_000, federalTaxPaid: 45_000, stateTaxPaid: 9_000 }];

test('ITD-1: wages before the start are taxed on the first return, and tax already paid is credited', () => {
  const bare = run(), full = run({ us: WAGES });
  const [b] = bare.of('US_TAX_SETTLE_APPLY'), [f] = full.of('US_TAX_SETTLE_APPLY');
  assert.ok(f.tax > b.tax + 30_000, `income tax and FICA on 200k: ${b.tax} → ${f.tax}`);
  // Payroll sees the wage base already filled, so November and December withhold Medicare only.
  assert.ok(f.withheld > 45_000 && f.withheld - 45_000 < b.withheld / 2, `${b.withheld} → ${f.withheld}`);
  // The household pays, or gets back, only the difference.
  const paid = full.of('US_TAX_PAYMENT_DEBIT').reduce((s, a) => s + a.amount, 0);
  const back = full.of('US_TAX_REFUND_CREDIT').reduce((s, a) => s + a.amount, 0);
  assert.ok(Math.abs(paid - back - (f.tax - f.withheld)) < 0.02);
});

test('ITD-2: the state return takes the same income, and credits state tax already paid once', () => {
  const bare = run(), full = run({ us: WAGES });
  const [b] = bare.of('STATE_TAX_SETTLE_APPLY'), [f] = full.of('STATE_TAX_SETTLE_APPLY');
  assert.ok(f.tax > (b?.tax ?? 0) + 5_000);
  const paid = full.of('STATE_TAX_PAYMENT_DEBIT').reduce((s, a) => s + a.amount, 0);
  const back = full.of('STATE_TAX_REFUND_CREDIT').reduce((s, a) => s + a.amount, 0);
  assert.ok(Math.abs(paid - back - (f.tax - 9_000)) < 0.02, `paid ${paid}, refunded ${back}, tax ${f.tax}`);
  assert.equal(full.sim.state.statePrepaidTaxYTD, 0, 'spent');
});

test('ITD-3: only the first year moves; the accumulators reset with the settle', () => {
  const { sim } = run({ us: WAGES });
  for (const k of ['usOrdinaryIncomeYTD', 'usSsWagesYTD', 'usWithheldYTD', 'stateOrdinaryIncomeYTD']) {
    assert.ok(Math.abs(sim.state[k] ?? 0) < 5_000, `${k} is the new year's: ${sim.state[k]}`);
  }
});

test('ITD-4: an empty table changes nothing', () => {
  const strip = s => JSON.stringify(s);
  assert.equal(strip(run({ us: () => [], au: () => [] }).sim.state), strip(run().sim.state));
});

test('ITD-5: the gain harvest runs in a partial start year once the income is given', () => {
  const strat = { behavioralStrategies: ['TAX_GAIN_HARVEST'] };
  const offset = r => r.cfg.events.find(e => e.type === 'TAX_GAIN_HARVEST')?.startOffset;
  assert.equal(offset(run({ params: strat })), 1);
  assert.equal(offset(run({ params: strat, us: WAGES })), 0);
});

test('ITD-6: Australia — pay, a franked dividend and a gain land on the person who earned them', () => {
  const au = ([id]) => [{ personId: id, income: 150_000, frankedDividends: 7_000, frankingCredits: 3_000,
    discountGain: 20_000, otherGain: -5_000, employerSuper: 18_000, taxPaid: 40_000 }];
  const params = { startingResidency: 'AU', residencyState: null };
  const open = run({ au, params, stepTo: START });
  const [id, other] = open.persons, s = open.sim.state;
  assert.equal(s.auPersonOrdinaryIncomeYTD[id], 160_000, 'cash, dividend and its credit');
  assert.equal(s.auPersonFrankingCreditYTD[id], 3_000);
  assert.equal(s.auPersonCapitalGainsYTD[id], 15_000);
  assert.equal(s.auPersonDiscountableGainsYTD[id], 20_000);
  assert.equal(s.auSuperCapsByPerson[id].concessionalYTD, 18_000);
  if (other) assert.equal(s.auPersonOrdinaryIncomeYTD[other], 0);

  const stepTo = D(2027, 7, 2);
  const [b] = run({ params, stepTo }).of('AU_TAX_SETTLE_APPLY');
  const full = run({ au, params, stepTo }), [f] = full.of('AU_TAX_SETTLE_APPLY');
  assert.ok(f.tax > b.tax + 35_000, `${b.tax} → ${f.tax}`);
  const moved = [...full.of('AU_TAX_PAYMENT_DEBIT').map(a => a.amount), ...full.of('AU_TAX_REFUND_CREDIT').map(a => -a.amount)]
    .reduce((s, a) => s + a, 0);
  assert.ok(Math.abs(moved - (f.tax - 40_000)) < 0.02, `moved ${moved}, tax ${f.tax}`);
  assert.equal(full.sim.state.taxInstalmentsPaid.AU, 0);
});

test('ITD-7: each amount lands where the run books its own', () => {
  const rows = [
    { personId: 'a', wages: 100, socialSecurityWages: 120, investmentIncome: 10, stateExemptInterest: 4, retirementIncome: 7,
      socialSecurity: 20, shortTermGain: -3, longTermGain: 9, k401Deferral: 20, k401Employer: 5, federalTaxPaid: 30 },
    { personId: 'b', selfEmployment: 50, qualifiedBusinessIncome: 40, foreignWages: 11, foreignInvestmentIncome: 2, foreignTaxPaid: 3 },
  ];
  const p = usIncomeToDatePatches(rows);
  assert.equal(p.usOrdinaryIncomeYTD, 100 + 50 + 10 + 7 + 17 + 11 + 2);
  assert.equal(p.usSsWagesYTD, 120, 'before the deferral');
  assert.deepEqual(p.usSsWagesByPersonYTD, { a: 120, b: 0 });
  assert.equal(p.usNetInvestmentIncomeYTD, 12);
  assert.deepEqual([p.usCapitalGainsYTD, p.usShortTermCapitalGainsYTD], [9, -3]);
  assert.deepEqual([p.usSeEarningsYTD, p.usQbiJobYTD], [50, 40]);
  assert.deepEqual([p.foreignGeneralIncomeYTD, p.foreignPassiveIncomeYTD, p.ftcCurrentForeignTax], [11, 2, 3]);
  assert.deepEqual(p.k401ContributionsYTD, { a: { deferral: 20, additions: 25 } });
  const st = stateIncomeToDatePatches(rows);
  assert.deepEqual([st.stateOrdinaryIncomeYTD, st.statePensionIncomeYTD, st.stateSsIncomeYTD, st.stateCapitalGainsYTD],
    [100 + 50 + 10 - 4 + 11 + 2, 7, 20, 6]);
  assert.deepEqual([usIncomeToDatePatches([]), stateIncomeToDatePatches(null)], [{}, {}]);
});

test('ITD-8: a table that cannot be right is an error', () => {
  const us = (row, start = START) => validateUsIncomeToDate([{ personId: 'a', ...row }], [{ id: 'a' }], start).join('\n');
  assert.equal(us({ wages: 5, federalTaxPaid: 0 }), '');
  assert.match(us({ wages: 5 }), /federalTaxPaid/);
  assert.match(us({ wage: 5 }), /not a column/);
  assert.match(us({ wages: -5, federalTaxPaid: 0 }), /cannot be negative/);
  assert.match(us({ investmentIncome: 1, stateExemptInterest: 2 }), /part of/);
  assert.match(us({ personId: 'z' }), /names no person/);
  assert.match(us({ otherIncome: 5 }, D(2026, 1, 1)), /starts on 1 January/);
  const au = (row, start) => validateAuIncomeToDate([{ personId: 'a', ...row }], [{ id: 'a' }], start).join('\n');
  assert.match(au({ income: 5 }, START), /taxPaid/);
  assert.match(au({ otherGain: 5 }, D(2026, 7, 1)), /starts on 1 July/);
  assert.throws(() => run({ us: ([id]) => [{ personId: id, wages: 5 }] }), /federalTaxPaid/);
});

test('ITD-9: the tables round-trip, and clearing one leaves nothing behind', () => {
  const first = run({ us: WAGES, stepTo: START });
  const saved = JSON.parse(JSON.stringify(ScenarioSerializer.serializeScenario(first.cfg)));
  assert.equal(saved.usIncomeToDate[0].wages, 200_000);
  assert.equal(first.sim.state.usWithheldYTD, 45_000);
  // Reopen the saved plan's state without the table.
  const again = run({ stepTo: START, mutate: cfg => { cfg.initialState = structuredClone(first.cfg.initialState); } });
  const clean = run({ stepTo: START }).sim.state;
  for (const k of [...INCOME_TO_DATE_STATE_KEYS, 'usOrdinaryIncomeYTD', 'stateOrdinaryIncomeYTD']) {
    assert.deepEqual(again.sim.state[k], clean[k], k);
  }
});

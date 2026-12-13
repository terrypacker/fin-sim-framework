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
 * evt-dependent-care-credit.test.mjs — design 144 phase 4: §21 on the US return, and the care
 * cost it credits paid as household spending.
 *
 * The credit is figured as Form 2441 (2025) does: care paid, capped at \$3,000 / \$6,000
 * (§21(c)) and at the lower spouse's earned income (§21(d)), at the applicable percentage of
 * AGI (§21(a)(2), rewritten from 2026 by P.L. 119-21 §70405), limited to tax after the foreign
 * tax credit, and taken before the child tax credit (Schedule 8812 Worksheet A).
 */

import { test } from 'node:test';
import assert   from 'node:assert/strict';

import { UsTaxRates2026 } from '../../src/finance/tax/us/us-tax-rates-2026.js';
import { UsTaxRates2025 } from '../../src/finance/tax/us/us-tax-rates-2025.js';
import { dependentCareRate } from '../../src/finance/tax/us/us-tax-rates-base.js';
import { UsTaxDocument2026 } from '../../src/finance/tax/us/us-tax-document-2026.js';
import { dependentsInYear, dependentCareRows, dependentCareThisMonth, validateDependents }
  from '../../src/finance/dependents.js';
import { ScenarioLoader }         from '../../src/scenarios/scenario-loader.js';
import { BaseScenario }           from '../../src/scenarios/base-scenario.js';
import { ServiceRegistry }        from '../../src/services/service-registry.js';
import { IntlRetirementScenario } from '../../src/scenarios/intl-retirement-scenario.js';

const Y2026 = { US: { startMs: Date.UTC(2026, 0, 1) } };
const kid = (id, birthDate = '2020-05-01', o = {}) => ({ id, birthDate, relationship: 'CHILD', ...o });
const twoEarners = (primary, spouse) => ({
  usOrdinaryIncomeYTD: primary + spouse, usSsWagesYTD: primary + spouse,
  usSsWagesByPersonYTD: { primary, spouse },
});
const household = (o = {}) => ({
  usFilingSingle: false,
  currentPeriods: Y2026,
  effectiveExchangeRates: { USD_AUD: 1 },
  people: { primary: { residency: 'US' }, spouse: { residency: 'US' } },
  dependents: [kid('a')],
  usDependentCareYTD: 5_000,
  ...twoEarners(100_000, 60_000),
  ...o,
});
const tax = (state, rates = new UsTaxRates2026()) => rates.computeTax(state);
const near = (a, b, msg) => assert.ok(Math.abs(a - b) < 0.01, `${msg}: ${a} vs ${b}`);

test('EVT-DCC-1: the applicable percentage — 35% to 20% through 2025, 50% down in two stages from 2026', () => {
  // §21(a)(2) as on disk: 1 point per $2,000 or fraction over $15,000, not below 20%.
  assert.equal(dependentCareRate(15_000, 2025, true), 0.35);
  assert.equal(dependentCareRate(15_001, 2025, true), 0.34, 'a fraction of $2,000 is a whole step');
  assert.equal(dependentCareRate(43_000, 2025, false), 0.21);
  assert.equal(dependentCareRate(45_000, 2025, false), 0.20);
  // P.L. 119-21 §70405: 50% down to 35% from $15,000; then from $75,000 ($150,000 joint).
  assert.equal(dependentCareRate(15_000, 2026, false), 0.50);
  assert.equal(dependentCareRate(43_000, 2026, false), 0.36);
  assert.equal(dependentCareRate(45_000, 2026, false), 0.35, 'the first stage stops at 35%');
  assert.equal(dependentCareRate(75_000, 2026, false), 0.35);
  assert.equal(dependentCareRate(75_001, 2026, false), 0.34);
  assert.equal(dependentCareRate(105_000, 2026, false), 0.20);
  assert.equal(dependentCareRate(150_000, 2026, true), 0.35, 'joint threshold $150,000');
  assert.equal(dependentCareRate(150_001, 2026, true), 0.34);
  assert.equal(dependentCareRate(154_000, 2026, true), 0.34, '$4,000 steps on a joint return');
  assert.equal(dependentCareRate(210_000, 2026, true), 0.20);
});

test('EVT-DCC-2: no care paid, no credit, and no Form 2441 line', () => {
  const r = tax(household({ usDependentCareYTD: undefined }));
  assert.equal(r.dependentCareCredit.credit, 0);
  const doc = new UsTaxDocument2026().generate(r, 2026);
  const credits = doc.sections.find(s => s.heading === 'Credits').lineItems;
  assert.equal(credits.some(li => /§21/.test(li.label)), false);
});

test('EVT-DCC-3: one child, two earners — $3,000 at 32% on $160,000 joint AGI, before the child credit', () => {
  const r = tax(household());
  const d = r.dependentCareCredit;
  assert.equal(d.qualifying, 1);
  near(d.agi, 160_000, 'AGI');
  assert.equal(d.rate, 0.32, '35 − ceil(10,000 / 4,000)');
  near(d.allowedExpenses, 3_000, '§21(c)(1)');
  near(d.nonrefundable, 960, 'credit');
  // Schedule 8812 Worksheet A: the child credit's limit is regular tax less FTC and this.
  near(r.childTaxCredit.limit, r.regularTax - r.credits - 960, 'the child credit comes after');
  const without = tax(household({ usDependentCareYTD: undefined }));
  near(without.netLiability - r.netLiability, 960, 'the liability is lower by the credit');
});

test('EVT-DCC-4: §21(d) — the lower earner limits the care; one earner gets nothing', () => {
  near(tax(household(twoEarners(100_000, 2_000))).dependentCareCredit.allowedExpenses, 2_000,
    'the spouse earned $2,000');
  const oneEarner = tax(household(twoEarners(160_000, 0))).dependentCareCredit;
  assert.equal(oneEarner.earnedLimit, 0);
  assert.equal(oneEarner.credit, 0);
  // A single parent is limited by their own earned income alone.
  const single = tax(household({
    usFilingSingle: true, people: { primary: { residency: 'US' } },
    usOrdinaryIncomeYTD: 40_000, usSsWagesYTD: 40_000, usSsWagesByPersonYTD: { primary: 40_000 },
  })).dependentCareCredit;
  near(single.allowedExpenses, 3_000, 'single filer');
  assert.equal(single.rate, 0.37, '$40,000 AGI: 50 − ceil(25,000 / 2,000)');
});

test('EVT-DCC-5: earned income is wages less deferrals, and SE profit less its share of half the SE tax', () => {
  const r = tax(household({
    usOrdinaryIncomeYTD: 110_000, usSsWagesYTD: 100_000, usSsWagesByPersonYTD: { primary: 100_000 },
    usSeEarningsYTD: 10_000, usSeEarningsByPersonYTD: { spouse: 10_000 },
    k401ContributionsYTD: { primary: { deferral: 20_000, additions: 20_000 } },
  })).dependentCareCredit;
  const byKey = Object.fromEntries(r.earnedBySpouse.map(e => [e.key, e.earned]));
  near(byKey.primary, 80_000, 'box-1 wages');
  const seDeduction = 10_000 * 0.9235 * 0.153 / 2;
  near(byKey.spouse, 10_000 - seDeduction, 'Schedule SE line 3 less Schedule 1 line 15');
  near(r.earnedLimit, byKey.spouse, 'the lower of the two');
});

test('EVT-DCC-6: two qualifying persons raise the cap to $6,000; a disabled adult dependent counts', () => {
  const two = tax(household({ dependents: [kid('a'), kid('b', '2022-01-01')], usDependentCareYTD: 8_000 }));
  near(two.dependentCareCredit.allowedExpenses, 6_000, '§21(c)(2)');
  // A 30-year-old disabled child living there is a §21(b)(1)(B) qualifying person; a
  // 14-year-old who is not disabled is not.
  const year = dependentsInYear([kid('adult', '1996-03-01', { disabled: true }), kid('teen', '2012-01-01')], 2026);
  assert.deepEqual(year.careQualifying, ['adult']);
  assert.deepEqual(year.careUnder13, []);
});

test('EVT-DCC-7: the §911 exclusion comes out of earned income, and the FTC comes first', () => {
  // Both spouses AU-resident with AU wages; AU tax cancels the US regular tax.
  const au = household({
    people: { primary: { residency: 'AU' }, spouse: { residency: 'AU' } },
    usOrdinaryIncomeYTD: 160_000, usSsWagesYTD: 0, usSsWagesByPersonYTD: {},
    foreignGeneralIncomeYTD: 160_000,
    auPersonEarnedIncomeYTD: { primary: 100_000, spouse: 60_000 }, ftcCurrentGeneral: 60_000,
  });
  const r = tax(au);
  assert.ok(r.dependentCareCredit.credit > 0, 'AU wages are earned income');
  assert.equal(r.dependentCareCredit.nonrefundable, 0, 'Credit Limit Worksheet: FTC first, nothing left');
  // Electing the FEIE excludes each spouse's wages up to the cap: the spouse's $60,000 is all
  // excluded, so the lower earned income is nil.
  const feie = tax({ ...au, usFeieElected: true }).dependentCareCredit;
  assert.equal(feie.earnedLimit, 0);
  assert.equal(feie.credit, 0);
});

test('EVT-DCC-8: 2025 uses the old percentage', () => {
  const r = tax(household({ currentPeriods: { US: { startMs: Date.UTC(2025, 0, 1) } } }), new UsTaxRates2025());
  assert.equal(r.dependentCareCredit.rate, 0.20, '$160,000 AGI: 35% less 15 points, floored');
  near(r.dependentCareCredit.credit, 600, '20% of $3,000');
});

test('EVT-DCC-9: the 1040 shows Form 2441 before Schedule 8812, and the summary still foots', () => {
  const r = tax(household());
  const doc = new UsTaxDocument2026().generate(r, 2026);
  const credits = doc.sections.find(s => s.heading === 'Credits').lineItems;
  const at = credits.findIndex(li => /Child and Dependent Care Credit/.test(li.label));
  assert.ok(at >= 0 && Math.abs(credits[at].amount + 960) < 0.01);
  assert.ok(at < credits.findIndex(li => /§24/.test(li.label)), 'Schedule 3 line 2 comes first');
  near(doc.summary.grossTax - doc.summary.credits, doc.summary.netLiability, 'gross − credits = net');
});

test('EVT-DCC-10: the care is paid each month in care, and stops at the 13th birthday', () => {
  const rows = dependentCareRows([
    kid('a', '2014-07-15', { careExpenseAnnual: 12_000 }),
    kid('d', '2000-01-01', { careExpenseAnnual: 6_000, disabled: true }),
    kid('none', '2020-01-01'),
    kid('later', '2020-01-01', { careExpenseAnnual: 1_200, fromDate: '2027-03-01', untilDate: '2027-06-01' }),
  ]);
  assert.deepEqual(rows.map(r => r.id), ['a', 'd', 'later'], 'a row with no care cost is not paid');
  const month = (d) => dependentCareThisMonth(rows, new Date(`${d}T00:00:00Z`));
  near(month('2027-07-01'), 1_000 + 500, 'a is still 12; d has no age limit');
  near(month('2027-07-15'), 500, 'a turns 13 on the 15th');
  near(month('2027-04-01'), 1_000 + 500 + 100, 'later lives there March to May');
  near(month('2027-06-01'), 1_000 + 500, 'until is the day they leave');
  assert.equal(dependentCareThisMonth([], new Date()), 0);
  assert.deepEqual(validateDependents([kid('x', '2020-01-01', { careExpenseAnnual: -1 })]),
    ['Dependent in row 1: careExpenseAnnual must be an amount of zero or more.']);
});

// ── end to end ──────────────────────────────────────────────────────────────

const quiet = (fn) => { const w = console.warn; console.warn = () => {}; try { return fn(); } finally { console.warn = w; } };
const runPlan = (dependents, mutate = () => {}) => quiet(() => {
  ServiceRegistry.resetAll();
  const services = ServiceRegistry.getInstance();
  const cfg = IntlRetirementScenario.buildDefaultConfig({},
    '2026-01-01T00:00:00.000Z', '2027-01-02T00:00:00.000Z');
  if (dependents) cfg.dependents = dependents;
  mutate(cfg);
  const scenario = new BaseScenario({
    context: services.simulationContext, initialState: cfg.initialState ?? {},
    simStart: new Date(cfg.simStart), simEnd: new Date(cfg.simEnd),
  });
  scenario.buildSim();
  new ScenarioLoader().load(cfg, services);
  scenario.sim.stepTo(new Date(cfg.simEnd));
  const journal = scenario.sim.journal.journal;
  return {
    settle: journal.find(e => e.action?.type === 'US_TAX_SETTLE_APPLY' && e.action.data?.taxDetail)?.action.data.taxDetail,
    carePaid: journal.filter(e => e.action?.type === 'DEPENDENT_CARE_PAID')
      .reduce((sum, e) => sum + (e.action.data?.amount ?? e.action.amount ?? 0), 0),
    // One living debit a month; the journal records it once for each reducer that reads it.
    living: [...new Map(journal
      .filter(e => e.action?.type === 'EXPENSE_DEBIT' && e.action.data?.spendCategory === 'LIVING')
      .map(e => [e.date.getTime(), e.action.data.amount])).values()].reduce((a, b) => a + b, 0),
  };
});

test('EVT-DCC-11: a plan with a child in care pays the care as spending and books it for the return', () => {
  const plain   = runPlan([kid('a', '2020-05-01')]);
  const inCare  = runPlan([kid('a', '2020-05-01', { careExpenseAnnual: 12_000 })]);
  assert.equal(plain.carePaid, 0, 'no care cost, nothing booked');
  assert.equal(plain.settle.dependentCareCredit.credit, 0);
  // Twelve months of $1,000 in 2026, in today's money and in USD (the plan lives in the US).
  near(inCare.carePaid, 12_000, 'twelve months booked');
  near(inCare.settle.dependentCareCredit.expensesPaid, 12_000, 'the settle reads what was paid');
  near(inCare.living - plain.living, 12_000, 'and it was spent');
});

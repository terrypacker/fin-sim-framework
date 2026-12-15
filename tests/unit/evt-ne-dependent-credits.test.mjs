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
 * evt-ne-dependent-credits.test.mjs — design 144 phase 5: the Nebraska return with dependents.
 *
 * From the sources in docs/ne-law/ and docs/us-tax/state/:
 *   - the filing status follows the federal one, and a head of household has its own brackets
 *     and standard deduction (2025 Tax Calculation Schedule; booklet line 6 chart);
 *   - the personal exemption credit, one per exemption: two on a joint return, one otherwise,
 *     plus one per dependent the federal return claims a child or other dependent credit for
 *     (77-2716.01(1)(b); booklet lines 4 and 18). Nonrefundable;
 *   - the child/dependent care credit, 25% of the federal §21 credit when federal AGI is over
 *     \$29,000 (booklet line 23). Nonrefundable;
 *   - at \$29,000 or less, a REFUNDABLE care credit instead (77-2715.07(2)(b), Form 2441N, #864):
 *     the federal §21 credit before its tax limit, all of it to \$22,000 and 10 points less per
 *     \$1,000 or part above that. A part-year resident takes it times the ratio (line 12);
 *   - a part-year resident takes both off the whole year's tax before the ratio (Schedule III
 *     lines 6c, 7-9).
 */

import { test } from 'node:test';
import assert   from 'node:assert/strict';

import { NeStateTaxRates2025 } from '../../src/finance/tax/state/ne/ne-state-tax-rates-2025.js';
import { HiStateTaxRates2025 } from '../../src/finance/tax/state/hi/hi-state-tax-rates-2025.js';
import { InflationAdjustedStateTaxRates } from '../../src/finance/tax/state/inflation-adjusted-state-tax-rates.js';
import { refundableCareCreditShare } from '../../src/finance/tax/state/base-state-tax-rates-module.js';
import { UsTaxSettleApplyReducer } from '../../src/finance/tax/tax-settle-classes.js';
import { stateNolFor } from '../../src/finance/tax/state/state-nol.js';
import { StateTaxDocumentReporter } from '../../src/finance/tax/state/state-tax-document.js';
import { ScenarioLoader }            from '../../src/scenarios/scenario-loader.js';
import { BaseScenario }              from '../../src/scenarios/base-scenario.js';
import { ServiceRegistry }           from '../../src/services/service-registry.js';
import { UsSingleHomeownerScenario } from '../../src/scenarios/us-single-homeowner-scenario.js';

const near = (a, b, msg) => assert.ok(Math.abs(a - b) < 0.01, `${msg}: ${a} vs ${b}`);
const Y2025 = { US: { startMs: Date.UTC(2025, 0, 1) } };
const kid = (id, birthDate = '2018-05-01', o = {}) => ({ id, birthDate, relationship: 'CHILD', ...o });
const ne = new NeStateTaxRates2025();
const household = (o = {}) => ({
  currentPeriods: Y2025,
  people: { primary: { residency: 'US', residencyState: 'NE' } },
  stateOrdinaryIncomeYTD: 100_000,
  ...o,
});
const line = (r, prefix) => r.lineItems.find(li => li.label.startsWith(prefix))?.amount;

test('EVT-NEX-1: a single filer takes one exemption, a joint return two (77-2716.01(1)(b))', () => {
  const single = ne.computeTax(household({ usFilingSingle: true }));
  // 100,000 − 8,600 = 91,400: 1,543.28 + 5.20% × (91,400 − 38,870) = 4,274.84; − \$171.
  near(single.netLiability, 4_274.84 - 171, 'single');
  assert.equal(line(single, 'Personal Exemption Credit (1 × $171)'), -171);
  const joint = ne.computeTax(household({ usFilingSingle: false }));
  near(joint.netLiability, 3_086.10 + 0.052 * (82_800 - 77_730) - 342, 'joint');
  assert.equal(joint.filingStatus, 'Married Filing Jointly');
});

test('EVT-NEX-2: a head of household with two children reads the HOH table and takes three exemptions', () => {
  const r = ne.computeTax(household({ usFilingSingle: true, usFilingStatus: 'HOH',
    dependents: [kid('a'), kid('b', '2020-02-02')] }));
  assert.equal(r.filingStatus, 'Head of Household');
  assert.equal(r.brackets.table, 'HOH');
  assert.equal(r.inputs.standardDeduction, 12_600, 'booklet line 6 chart, head of household');
  // 87,400 taxable: 2,229.56 + 5.20% × (87,400 − 57,630) = 3,777.60; − 3 × \$171.
  near(r.netLiability, 2_229.56 + 0.052 * (87_400 - 57_630) - 513, 'HOH tax');
  assert.equal(line(r, 'Personal Exemption Credit (3 × $171)'), -513);
});

test('EVT-NEX-3: a qualifying surviving spouse reads the joint table but takes one exemption for the filer', () => {
  const r = ne.computeTax(household({ usFilingSingle: true, usFilingStatus: 'QSS', dependents: [kid('a')] }));
  assert.equal(r.brackets.table, 'MFJ', 'the schedule: "Married, Filing Jointly and Qualifying Surviving Spouses"');
  assert.equal(r.inputs.standardDeduction, 17_200);
  assert.equal(line(r, 'Personal Exemption Credit'), -342, '1 for the filer + 1 dependent');
});

test('EVT-NEX-4: an other dependent counts; one the federal return claims nothing for does not', () => {
  // A 17-year-old gets the credit for other dependents (§24(h)(4)), so an exemption.
  const teen = ne.computeTax(household({ usFilingSingle: true, dependents: [kid('t', '2008-01-01')] }));
  assert.equal(line(teen, 'Personal Exemption Credit'), -342);
  // A dependent who has left the household by the tax year is claimed by no one.
  const gone = ne.computeTax(household({ usFilingSingle: true,
    dependents: [kid('g', '2018-05-01', { untilDate: '2024-06-01' })] }));
  assert.equal(line(gone, 'Personal Exemption Credit'), -171);
});

test('EVT-NEX-5: the credits are nonrefundable — they take the tax to zero, never below', () => {
  const r = ne.computeTax(household({ usFilingSingle: true, usFilingStatus: 'HOH', stateOrdinaryIncomeYTD: 14_000,
    dependents: [kid('a'), kid('b'), kid('c')] }));
  // 1,400 taxable × 2.46% = 34.44, far below 4 × \$171.
  assert.equal(r.netLiability, 0);
  // The refundable community-college credit still pays out beside them.
  const cc = ne.computeTax(household({ usFilingSingle: true, stateOrdinaryIncomeYTD: 14_000,
    stateCommunityCollegeTaxYTD: 250 }));
  assert.equal(cc.netLiability, -250);
});

test('EVT-NEX-6: the care credit is 25% of the federal §21 credit when federal AGI is over \$29,000', () => {
  const care = (rec) => ne.computeTax(household({ usFilingSingle: true, usFilingStatus: 'HOH', dependents: [kid('a')],
    ...(rec ? { usDependentCareForState: rec } : {}) }));
  const base = care(null);
  const withCare = care({ year: 2025, credit: 600, agi: 100_000 });
  assert.equal(line(withCare, 'Child/Dependent Care Credit'), -150);
  near(withCare.netLiability, base.netLiability - 150, 'a quarter of the federal credit');
  // At \$29,000 or less the nonrefundable credit is not available (the refundable one takes
  // its place, EVT-NEX-13); a record for another year is stale.
  assert.equal(line(care({ year: 2025, credit: 600, agi: 29_000 }), 'Child/Dependent Care Credit (nonrefundable)'), undefined);
  assert.equal(care({ year: 2024, credit: 600, agi: 100_000 }).netLiability, base.netLiability);
});

test('EVT-NEX-7: a part-year resident takes both credits off the whole year\'s tax, then the ratio', () => {
  const state = household({ usFilingSingle: true, usFilingStatus: 'HOH', dependents: [kid('a')],
    usDependentCareForState: { year: 2025, credit: 800, agi: 100_000 } });
  const part = { stateOrdinaryIncomeYTD: 25_000 };
  const year = { stateOrdinaryIncomeYTD: 100_000 };
  const r = ne.computePartYearTax(part, year, state);
  const full = ne.computeTax({ ...state, ...year });
  // Schedule III: line 6 = tax − care credit (6c); line 8 = line 6 − exemption credit; line 9
  // = line 8 × the ratio (0.25).
  const line6a = full.ordinaryTax;
  near(r.netLiability, (line6a - 200 - 342) * 0.25, 'line 9');
  near(line(r, 'Tax on Ordinary Income') + line(r, 'Personal Exemption Credit')
    + line(r, 'Child/Dependent Care Credit') + line(r, 'Nonresident-Period Share'), r.netLiability, 'the lines foot');
});

test('EVT-NEX-8: Hawaii has no head-of-household table or credits on disk, so a head of household files Single', () => {
  const hi = new HiStateTaxRates2025();
  const s = { currentPeriods: Y2025, stateOrdinaryIncomeYTD: 90_000, dependents: [kid('a')] };
  const hoh = hi.computeTax({ ...s, usFilingSingle: true, usFilingStatus: 'HOH' });
  const single = hi.computeTax({ ...s, usFilingSingle: true });
  assert.equal(hoh.netLiability, single.netLiability);
  assert.equal(hoh.brackets.table, 'Single');
  assert.equal(hoh.credits, undefined);
});

test('EVT-NEX-9: past the last published year the HOH table and the exemption credit are indexed too', () => {
  const wrapped = new InflationAdjustedStateTaxRates(ne, 1.1);
  near(wrapped._personalExemptionCredit, 171 * 1.1, 'credit');
  near(wrapped._stdDeduction_hoh, 12_600 * 1.1, 'HOH deduction');
  near(wrapped._brackets_hoh[3][0], 57_630 * 1.1, 'HOH top threshold');
  assert.equal(wrapped._dependentCareCreditRate, 0.25);
  assert.equal(wrapped._dependentCareCreditAgiFloor, 29_000, 'a fixed figure, not indexed');
});

test('EVT-NEX-10: a carryback refund is the fall in tax AFTER the year\'s nonrefundable credits', () => {
  // A past year with \$300 of tax and \$342 of credits paid nothing, so absorbing a loss there
  // refunds nothing.
  const brackets = [[0, 0.0246]];
  const row = { year: 2023, taxable: 12_195.12, nolBase: 50_000, nolUsed: 0, ratio: 1, brackets, credits: 342 };
  const state = {
    currentPeriods: { US: { startMs: Date.UTC(2025, 0, 1) } },
    usNolForState: { year: 2025, excessBusinessLoss: 0, arising: 5_000, allowedLoss: 0, base: 0 },
    stateReturnHistory: { NE: [row] },
  };
  const nol = stateNolFor(ne, state, state);
  assert.ok(nol.carriedBack > 0, 'the loss is carried back');
  assert.equal(nol.carrybackRefund, 0);
});

test('EVT-NEX-12: the return document puts the credits where the form does, and foots', () => {
  const doc = (taxDetail) => new StateTaxDocumentReporter().generate({
    date: new Date(Date.UTC(2025, 11, 31)), action: { type: 'STATE_TAX_SETTLE_APPLY', data: { taxDetail } } });
  const section = (d, h) => d.sections.find(x => x.heading === h)?.lineItems.map(li => li.label) ?? [];
  const state = household({ usFilingSingle: true, usFilingStatus: 'HOH', dependents: [kid('a')],
    stateCommunityCollegeTaxYTD: 100, usDependentCareForState: { year: 2025, credit: 800, agi: 100_000 } });

  // Full year: Form 1040N takes the credits after the tax (lines 18-25).
  const full = doc(ne.computeTax(state));
  assert.deepEqual(section(full, 'Credits'), ['Personal Exemption Credit (2 × $171)',
    'Child/Dependent Care Credit (nonrefundable)', 'Community College Tax Credit (refundable)']);
  near(full.summary.grossTax - full.summary.credits, full.summary.netLiability, 'gross − credits = net');

  // Part year: Schedule III takes them before the ratio, inside the computation; only the
  // refundable community-college credit follows Gross Tax.
  const partDetail = ne.computePartYearTax({ stateOrdinaryIncomeYTD: 25_000, stateCommunityCollegeTaxYTD: 100 },
    { stateOrdinaryIncomeYTD: 100_000 }, state);
  // The settle service adds the part's dates (state-tax-settle-service.js).
  partDetail.partYear = { ...partDetail.partYear, fromMs: Date.UTC(2025, 0, 1), toMs: Date.UTC(2025, 3, 1) };
  const part = doc(partDetail);
  assert.ok(section(part, 'Tax Computation').includes('Personal Exemption Credit (2 × $171)'));
  assert.deepEqual(section(part, 'Credits'), ['Community College Tax Credit (refundable)']);
  near(part.summary.grossTax - part.summary.credits, part.summary.netLiability, 'gross − credits = net');
});

test('EVT-NEX-13: at \$29,000 or less the care credit is refundable, on Form 2441N\'s scale (#864)', () => {
  // Line 9's table: 1.00 to \$22,000; .90 over 22,000 to 23,000; … .30 over 28,000 to 29,000.
  for (const [agi, share] of [[-5_000, 1], [0, 1], [22_000, 1], [22_000.01, 0.9], [23_000, 0.9],
    [23_000.01, 0.8], [25_500, 0.6], [28_000, 0.4], [28_999, 0.3], [29_000, 0.3]]) {
    assert.equal(refundableCareCreditShare(agi, 22_000), share, `AGI ${agi}`);
  }
  // A household with almost no Nebraska tax: the credit takes the return below zero, and the
  // settle refunds it. The federal credit before its limit is what counts (77-2715.07(2)(b):
  // "whether or not the federal credit was limited by the federal tax liability").
  const low = (rec) => ne.computeTax(household({ usFilingSingle: true, usFilingStatus: 'HOH', dependents: [kid('a')],
    stateOrdinaryIncomeYTD: 24_500, usDependentCareForState: rec }));
  const base = low({ year: 2024, credit: 0, agi: 0 });   // stale: no credit
  const r = low({ year: 2025, credit: 0, allowable: 900, agi: 24_500 });
  near(r.refundableCareCredit.amount, 900 * 0.7, 'line 11: 70% at \$24,500');
  near(r.netLiability, base.netLiability - 630, 'refundable: off the net, not capped at the tax');
  assert.ok(r.netLiability < 0, 'it pays out');
  assert.equal(line(r, 'Child/Dependent Care Credit (refundable'), -630);
  assert.equal(line(r, 'Child/Dependent Care Credit (nonrefundable)'), undefined, 'not both');
  // Without `allowable` the federal credit was not limited, so it is `credit`.
  near(low({ year: 2025, credit: 400, agi: 21_000 }).refundableCareCredit.amount, 400, 'all of it to \$22,000');
  // Indexed years keep the fixed figures.
  assert.equal(new InflationAdjustedStateTaxRates(ne, 1.2)._refundableCareCreditFullAgi, 22_000);
  // Hawaii has none.
  const hi = new HiStateTaxRates2025().computeTax(household({ usDependentCareForState: { year: 2025, credit: 400, agi: 20_000 } }));
  assert.equal(hi.refundableCareCredit, undefined);
});

test('EVT-NEX-14: a part-year resident takes the refundable care credit times the ratio (Form 2441N line 12)', () => {
  const state = household({ usFilingSingle: true, usFilingStatus: 'HOH', dependents: [kid('a')],
    usDependentCareForState: { year: 2025, credit: 0, allowable: 1_000, agi: 20_000 } });
  const r = ne.computePartYearTax({ stateOrdinaryIncomeYTD: 5_000 }, { stateOrdinaryIncomeYTD: 20_000 }, state);
  near(r.refundableCareCredit.amount, 1_000 * 0.25, 'the ratio is 0.25');
  assert.equal(r.lineItems.filter(li => li.label.startsWith('Child/Dependent Care Credit (refundable')).length, 1);
  near(r.lineItems.filter(li => li.label !== 'Net State Tax Liability' && !li.label.startsWith('State Ordinary')
    && !li.label.startsWith('Pension') && !li.label.startsWith('Social') && !li.label.startsWith('Capital Gains (in')
    && li.label !== 'Standard Deduction' && li.label !== 'Taxable Income')
    .reduce((t, li) => t + li.amount, 0), r.netLiability, 'the lines foot');
  const doc = new StateTaxDocumentReporter().generate({ date: new Date(Date.UTC(2025, 11, 31)),
    action: { type: 'STATE_TAX_SETTLE_APPLY', data: { taxDetail: { ...r,
      partYear: { ...r.partYear, fromMs: Date.UTC(2025, 0, 1), toMs: Date.UTC(2025, 3, 1) } } } } });
  assert.deepEqual(doc.sections.find(x => x.heading === 'Credits').lineItems.map(li => li.label),
    ['Child/Dependent Care Credit (refundable, Form 2441N)']);
  near(doc.summary.grossTax - doc.summary.credits, doc.summary.netLiability, 'gross − credits = net');
});

test('EVT-NEX-15: the federal settle hands over the credit before its limit, even when none was taken', () => {
  const r = new UsTaxSettleApplyReducer();
  const settle = (dcc, pre = {}) => r.reduce({ currentPeriods: Y2025, ...pre },
    { type: 'US_TAX_SETTLE_APPLY', tax: 0, taxDetail: { dependentCareCredit: dcc } }, new Date('2025-12-31'));
  // No federal tax: nothing taken, 900 allowable.
  assert.deepEqual(settle({ credit: 900, nonrefundable: 0, agi: 24_500 }).usDependentCareForState,
    { year: 2025, credit: 0, agi: 24_500, allowable: 900 });
  // Not limited: no `allowable`, as before.
  assert.deepEqual(settle({ credit: 600, nonrefundable: 600, agi: 90_000 }).usDependentCareForState,
    { year: 2025, credit: 600, agi: 90_000 });
  // No care: no key.
  assert.ok(!('usDependentCareForState' in settle({ credit: 0, nonrefundable: 0, agi: 90_000 })));
});

// ── end to end ──────────────────────────────────────────────────────────────

const quiet = (fn) => { const w = console.warn; console.warn = () => {}; try { return fn(); } finally { console.warn = w; } };
const runPlan = (dependents, mutate) => quiet(() => {
  ServiceRegistry.resetAll();
  const services = ServiceRegistry.getInstance();
  const cfg = UsSingleHomeownerScenario.buildDefaultConfig({},
    '2026-01-01T00:00:00.000Z', '2027-01-02T00:00:00.000Z');
  if (dependents) cfg.dependents = dependents;
  mutate?.(cfg);
  const scenario = new BaseScenario({
    context: services.simulationContext, initialState: cfg.initialState ?? {},
    simStart: new Date(cfg.simStart), simEnd: new Date(cfg.simEnd),
  });
  scenario.buildSim();
  new ScenarioLoader().load(cfg, services);
  scenario.sim.stepTo(new Date(cfg.simEnd));
  const journal = scenario.sim.journal.journal;
  const data = (type) => journal.find(e => e.action?.type === type && e.action.data?.taxDetail)?.action.data.taxDetail;
  return { us: data('US_TAX_SETTLE_APPLY'), ne: data('STATE_TAX_SETTLE_APPLY'), state: scenario.sim.state };
});

test('EVT-NEX-11: a Nebraska single parent with care files HOH, takes the exemptions and a quarter of §21', () => {
  const plain = runPlan(null);
  assert.equal(plain.ne.filingStatus, 'Single');
  assert.equal(line(plain.ne, 'Personal Exemption Credit'), -176, '2026: \$176, one exemption');
  assert.ok(!('usDependentCareForState' in plain.state), 'no care, no key');

  const parent = runPlan([kid('a', '2020-05-01', { careExpenseAnnual: 9_000 })]);
  assert.equal(parent.ne.filingStatus, 'Head of Household');
  assert.equal(parent.ne.brackets.table, 'HOH');
  assert.equal(line(parent.ne, 'Personal Exemption Credit'), -352, 'the filer and the child');
  const federal = parent.us.dependentCareCredit.nonrefundable;
  assert.ok(federal > 0, 'the federal return takes §21');
  near(-line(parent.ne, 'Child/Dependent Care Credit'), 0.25 * federal, 'Nebraska takes 25% of it');
  assert.equal(parent.state.usDependentCareForState.year, 2026);
});

test('EVT-NEX-16: a low-income Nebraska parent is refunded part of the federal care credit (#864)', () => {
  const parent = runPlan([kid('a', '2020-05-01', { careExpenseAnnual: 3_000 })],
    (cfg) => { cfg.persons[0].monthlyWage = 600; });
  const fed = parent.us.dependentCareCredit;
  assert.ok(fed.agi <= 29_000, `federal AGI ${fed.agi} is at or below the floor`);
  assert.ok(fed.credit > fed.nonrefundable, 'the federal tax limits the federal credit');
  const share = refundableCareCreditShare(fed.agi, 22_000);
  near(parent.ne.refundableCareCredit.amount, fed.credit * share, 'Form 2441N line 11');
  assert.equal(line(parent.ne, 'Child/Dependent Care Credit (nonrefundable)'), undefined);
  assert.equal(parent.state.usDependentCareForState.allowable, +fed.credit.toFixed(2));
});

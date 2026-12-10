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
 * evt-child-tax-credit.test.mjs — design 144 phase 2: §24 on the US return.
 *
 * The credit is figured as Schedule 8812 (2025) does: the phase-out, the nonrefundable part
 * after the foreign tax credit (Credit Limit Worksheet A), and the refundable ACTC, which the
 * §911 exclusion forbids (§24(d)(3)).
 */

import { test } from 'node:test';
import assert   from 'node:assert/strict';

import { UsTaxRates2026 } from '../../src/finance/tax/us/us-tax-rates-2026.js';
import { UsTaxRates2027 } from '../../src/finance/tax/us/us-tax-rates-2027.js';
import { InflationAdjustedUsTaxRates } from '../../src/finance/tax/inflation-adjusted-tax-rates.js';
import { UsTaxDocument2026 } from '../../src/finance/tax/us/us-tax-document-2026.js';
import { ScenarioLoader }         from '../../src/scenarios/scenario-loader.js';
import { BaseScenario }           from '../../src/scenarios/base-scenario.js';
import { ServiceRegistry }        from '../../src/services/service-registry.js';
import { IntlRetirementScenario } from '../../src/scenarios/intl-retirement-scenario.js';

const Y2026 = { US: { startMs: Date.UTC(2026, 0, 1) } };
const kid = (id, birthDate = '2018-05-01', o = {}) => ({ id, birthDate, relationship: 'CHILD', ...o });
const usHousehold = (o = {}) => ({
  usFilingSingle: false,
  currentPeriods: Y2026,
  effectiveExchangeRates: { USD_AUD: 1 },
  people: { primary: { residency: 'US' }, spouse: { residency: 'US' } },
  dependents: [kid('a'), kid('b', '2020-02-02')],
  ...o,
});
const tax = (state, rates = new UsTaxRates2026()) => rates.computeTax(state);
const near = (a, b, msg) => assert.ok(Math.abs(a - b) < 0.01, `${msg}: ${a} vs ${b}`);

test('EVT-CTC-1: no dependents, no credit, and the liability is what it was', () => {
  const base = { usFilingSingle: false, currentPeriods: Y2026, usOrdinaryIncomeYTD: 100_000, usSsWagesYTD: 100_000 };
  const r = tax(base);
  assert.equal(r.childTaxCredit.credit, 0);
  assert.equal(r.childTaxCredit.refundable, 0);
  assert.equal(r.lineItems.some(li => /Child Tax/.test(li.label)), false);
});

test('EVT-CTC-2: two children against enough tax — the whole credit is nonrefundable', () => {
  // 100k wages: 100k − 32,200 = 67,800 taxable; 2,480 + 12% × 43,000 = 7,640 regular tax.
  const r = tax(usHousehold({ usOrdinaryIncomeYTD: 100_000, usSsWagesYTD: 100_000 }));
  near(r.regularTax, 7_640, 'regular tax');
  assert.equal(r.childTaxCredit.children, 2);
  near(r.childTaxCredit.nonrefundable, 4_400, '2 × $2,200');
  assert.equal(r.childTaxCredit.refundable, 0);
  near(r.netLiability, 7_640 - 4_400 + r.ficaTax, 'net = regular − credit + FICA');
});

test('EVT-CTC-3: no income tax left — the ACTC is the lesser of the cap and 15% over $2,500', () => {
  // 30k wages: no taxable income. Cap 2 × 1,700 = 3,400; 15% × 27,500 = 4,125.
  const r = tax(usHousehold({ usOrdinaryIncomeYTD: 30_000, usSsWagesYTD: 30_000 }));
  assert.equal(r.childTaxCredit.nonrefundable, 0);
  near(r.childTaxCredit.refundable, 3_400, 'capped at $1,700 a child');
  near(r.netLiability, r.ficaTax - 3_400, 'refunded past zero');
  assert.ok(r.netLiability < 0);
  // 12k wages: 15% × 9,500 = 1,425 binds below the cap.
  near(tax(usHousehold({ usOrdinaryIncomeYTD: 12_000, usSsWagesYTD: 12_000 })).childTaxCredit.refundable,
    1_425, 'earned-income limit');
  // A retiree's income is not earned: no ACTC at all.
  assert.equal(tax(usHousehold({ usOrdinaryIncomeYTD: 20_000 })).childTaxCredit.refundable, 0);
});

test('EVT-CTC-4: 401(k) deferrals are not earned income; SE profit less half the SE tax is', () => {
  const deferred = tax(usHousehold({ usOrdinaryIncomeYTD: 10_000, usSsWagesYTD: 12_000,
    k401ContributionsYTD: { primary: { deferral: 2_000, additions: 2_000 } } }));
  near(deferred.childTaxCredit.earnedIncome, 10_000, 'box-1 wages');
  const se = tax(usHousehold({ usOrdinaryIncomeYTD: 20_000, usSeEarningsYTD: 20_000 }));
  near(se.childTaxCredit.earnedIncome, 20_000 - se.selfEmploymentTaxDeduction, 'Earned Income Worksheet');
});

test('EVT-CTC-5: the phase-out is $50 per $1,000 OR FRACTION of modified AGI over $400,000', () => {
  const at = (income) => tax(usHousehold({ usOrdinaryIncomeYTD: income })).childTaxCredit;
  assert.equal(at(400_000).phaseOut, 0);
  assert.equal(at(400_001).phaseOut, 50, 'one dollar over is a whole $1,000');
  assert.equal(at(401_000).phaseOut, 50);
  assert.equal(at(401_001).phaseOut, 100);
  assert.equal(at(600_000).credit, 0, '4,400 gone by 488,000');
  const single = tax(usHousehold({ usFilingSingle: true, usOrdinaryIncomeYTD: 210_000 })).childTaxCredit;
  assert.equal(single.phaseOut, 500, '$200,000 for any other return');
});

test('EVT-CTC-6: a child turning 17 gets the $500 credit, and only children count toward the ACTC', () => {
  const r = tax(usHousehold({ dependents: [kid('teen', '2009-12-31')], usOrdinaryIncomeYTD: 30_000, usSsWagesYTD: 30_000 }));
  assert.equal(r.childTaxCredit.children, 0);
  assert.equal(r.childTaxCredit.others, 1);
  near(r.childTaxCredit.credit, 500, 'other-dependent credit');
  assert.equal(r.childTaxCredit.refundable, 0, '§24(h)(5): no refundable part for other dependents');
});

test('EVT-CTC-7: the FTC comes first — a return it cancels gets only the refundable part', () => {
  // An AU-resident US citizen with AU wages and AU tax: the FTC cancels the regular tax.
  const state = usHousehold({
    people: { primary: { residency: 'AU' }, spouse: { residency: 'AU' } },
    usOrdinaryIncomeYTD: 120_000, foreignGeneralIncomeYTD: 120_000,
    auPersonEarnedIncomeYTD: { primary: 120_000 }, ftcCurrentGeneral: 40_000,
  });
  const r = tax(state);
  assert.ok(r.credits >= r.regularTax - 0.01, 'the FTC takes all the regular tax');
  assert.equal(r.childTaxCredit.nonrefundable, 0, 'Credit Limit Worksheet A: nothing left');
  near(r.childTaxCredit.refundable, 3_400, 'AU wages are earned income');
  // Electing the FEIE excludes the wages and forbids the ACTC (§24(d)(3)); MAGI adds it back.
  const feie = tax({ ...state, usFeieElected: true });
  assert.ok(feie.feieExcluded > 0);
  assert.equal(feie.childTaxCredit.refundable, 0);
  assert.equal(feie.childTaxCredit.feieTaken, true);
  near(feie.childTaxCredit.threshold, 400_000, 'joint threshold');
  near(feie.modifiedAgi, r.modifiedAgi, 'the exclusion is added back to modified AGI');
});

test('EVT-CTC-8: three children may use social security taxes when 15% of earned income is smaller', () => {
  const three = [kid('a'), kid('b', '2019-01-01'), kid('c', '2021-01-01')];
  // 20k wages: 15% × 17,500 = 2,625; FICA 7.65% × 20k = 1,530 — the earned figure wins.
  near(tax(usHousehold({ dependents: three, usOrdinaryIncomeYTD: 20_000, usSsWagesYTD: 20_000 }))
    .childTaxCredit.refundable, 2_625, 'larger of the two');
  // 5k wages, but SE income: 15% × earned is small; half the SE tax plus FICA is larger.
  const r = tax(usHousehold({ dependents: three, usOrdinaryIncomeYTD: 23_000, usSsWagesYTD: 3_000, usSeEarningsYTD: 20_000 }));
  near(r.childTaxCredit.socialSecurityTaxes, r.ficaTax + 0.5 * r.selfEmploymentTax, '§24(d)(2)');
  assert.ok(r.childTaxCredit.refundable >= r.childTaxCredit.earnedPart);
});

test('EVT-CTC-9: a non-citizen child in Australia gives nothing; living in the US gives $500', () => {
  const abroad = { primary: { residency: 'AU' }, spouse: { residency: 'AU' } };
  const nc = [kid('a', '2018-05-01', { usCitizen: false })];
  assert.equal(tax(usHousehold({ people: abroad, dependents: nc, usOrdinaryIncomeYTD: 100_000 })).childTaxCredit.credit, 0);
  near(tax(usHousehold({ dependents: nc, usOrdinaryIncomeYTD: 100_000 })).childTaxCredit.credit, 500,
    'a US resident without an SSN: the other-dependent credit');
});

test('EVT-CTC-10: year figures — 2027 is $2,300 / $1,800; a projected year rounds DOWN to $100', () => {
  const y27 = new UsTaxRates2027();
  const r = tax(usHousehold({ currentPeriods: { US: { startMs: Date.UTC(2027, 0, 1) } },
    usOrdinaryIncomeYTD: 30_000, usSsWagesYTD: 30_000 }), y27);
  near(r.childTaxCredit.credit, 4_600, '2 × $2,300');
  near(r.childTaxCredit.refundable, 3_600, '2 × $1,800');
  const projected = new InflationAdjustedUsTaxRates(y27, { bracket: 1.04 });
  assert.equal(projected._ctcPerChild, 2_300 * 1.04 - (2_300 * 1.04) % 100, '2,392 → 2,300');
  assert.equal(projected._ctcPerChild, 2_300);
  assert.equal(new InflationAdjustedUsTaxRates(y27, { bracket: 1.05 })._ctcPerChild, 2_400, '2,415 → 2,400');
  assert.equal(projected._ctcOtherDependent, 500, 'not indexed');
});

test('EVT-CTC-11: the 1040 shows Schedule 8812, and the summary still foots', () => {
  const r = tax(usHousehold({ usOrdinaryIncomeYTD: 30_000, usSsWagesYTD: 30_000 }));
  const doc = new UsTaxDocument2026().generate(r, 2026);
  const credits = doc.sections.find(s => s.heading === 'Credits').lineItems;
  assert.ok(credits.some(li => li.label === 'Additional Child Tax Credit (refundable)' && Math.abs(li.amount + 3_400) < 0.01));
  near(doc.summary.grossTax - doc.summary.credits, doc.summary.netLiability, 'gross − credits = net');
});

// ── end to end ──────────────────────────────────────────────────────────────

test('EVT-CTC-12: a plan with two children pays less US tax, by the credit, at each settle', () => {
  const quiet = (fn) => { const w = console.warn; console.warn = () => {}; try { return fn(); } finally { console.warn = w; } };
  const run = (dependents) => quiet(() => {
    ServiceRegistry.resetAll();
    const services = ServiceRegistry.getInstance();
    const cfg = IntlRetirementScenario.buildDefaultConfig({},
      '2026-01-01T00:00:00.000Z', '2028-01-01T00:00:00.000Z');
    if (dependents) cfg.dependents = dependents;
    const scenario = new BaseScenario({
      context: services.simulationContext, initialState: cfg.initialState ?? {},
      simStart: new Date(cfg.simStart), simEnd: new Date(cfg.simEnd),
    });
    scenario.buildSim();
    new ScenarioLoader().load(cfg, services);
    scenario.sim.stepTo(new Date(cfg.simEnd));
    return scenario.sim.journal.journal
      .filter(e => e.action?.type === 'US_TAX_SETTLE_APPLY' && e.action.data?.taxDetail)
      .map(e => e.action.data.taxDetail);
  });
  const without = run(null);
  const withKids = run([kid('a'), kid('b', '2020-02-02')]);
  assert.ok(without.length > 0 && without.length === withKids.length);
  assert.equal(without[0].childTaxCredit.credit, 0);
  const c = withKids[0].childTaxCredit;
  assert.equal(c.children, 2);
  assert.ok(c.nonrefundable + c.refundable > 0, 'the default household claims it');
  near(without[0].netLiability - withKids[0].netLiability, c.nonrefundable + c.refundable,
    'the settle is lower by exactly the credit taken');
});

test('EVT-CTC-13: the nonrefundable credit shrinks the US tax handed to the FITO, in proportion', () => {
  const quiet = (fn) => { const w = console.warn; console.warn = () => {}; try { return fn(); } finally { console.warn = w; } };
  // AU-resident, US-source (USD) wages: Australia credits the US tax on them (Art. 22(2)).
  const run = (dependents) => quiet(() => {
    ServiceRegistry.resetAll();
    const services = ServiceRegistry.getInstance();
    const cfg = IntlRetirementScenario.buildDefaultConfig({},
      '2026-01-01T00:00:00.000Z', '2027-06-01T00:00:00.000Z');
    delete cfg.parameters.moveDate;
    cfg.parameters.startingResidency = 'AU';
    if (dependents) cfg.dependents = dependents;
    const scenario = new BaseScenario({
      context: services.simulationContext, initialState: cfg.initialState ?? {},
      simStart: new Date(cfg.simStart), simEnd: new Date(cfg.simEnd),
    });
    scenario.buildSim();
    new ScenarioLoader().load(cfg, services);
    scenario.sim.stepTo(new Date(cfg.simEnd));
    return scenario.sim.journal.journal
      .find(e => e.action?.type === 'US_TAX_SETTLE_APPLY' && e.action.data?.taxDetail).action.data;
  });
  const without = run(null);
  const withKids = run([kid('a'), kid('b', '2020-02-02')]);
  assert.ok(without.usTaxPaidOnUsSourceAud > 0, 'a 22(2) portion exists');
  const td = withKids.taxDetail;
  const ctc = td.childTaxCredit.nonrefundable;
  assert.ok(ctc > 0);
  const before = td.regularTax - td.credits;
  near(withKids.usTaxPaidOnUsSourceAud, without.usTaxPaidOnUsSourceAud * (before - ctc) / before,
    'scaled by the share of post-FTC regular tax the credit leaves');
});

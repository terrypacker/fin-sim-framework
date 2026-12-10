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
 * evt-filing-status.test.mjs — design 144 phase 3: MFJ, Single, head of household (§2(b))
 * and qualifying surviving spouse (§2(a)), and which statute gives which status what.
 */

import { test } from 'node:test';
import assert   from 'node:assert/strict';

import {
  usFilingStatusForYear, usFilingStatusPatch, usFilingStatusOf,
} from '../../src/finance/tax/us/us-filing-status.js';
import { UsPeriodAdvanceReducer } from '../../src/finance/tax/period-advance-classes.js';
import { UsTaxRates2024 } from '../../src/finance/tax/us/us-tax-rates-2024.js';
import { UsTaxRates2025 } from '../../src/finance/tax/us/us-tax-rates-2025.js';
import { UsTaxRates2026 } from '../../src/finance/tax/us/us-tax-rates-2026.js';
import { UsTaxRates2027 } from '../../src/finance/tax/us/us-tax-rates-2027.js';
import { UsTaxRatesBase } from '../../src/finance/tax/us/us-tax-rates-base.js';
import { InflationAdjustedUsTaxRates } from '../../src/finance/tax/inflation-adjusted-tax-rates.js';
import { TaxSettleService } from '../../src/finance/tax-settle-service.js';
import { ScenarioLoader }         from '../../src/scenarios/scenario-loader.js';
import { BaseScenario }           from '../../src/scenarios/base-scenario.js';
import { ServiceRegistry }        from '../../src/services/service-registry.js';
import { IntlRetirementScenario } from '../../src/scenarios/intl-retirement-scenario.js';

const kid = (id, birthDate = '2018-05-01', o = {}) => ({ id, birthDate, relationship: 'CHILD', ...o });
const died = (date) => ({ spouse: { date, taxJurisdiction: 'US' } });
const year = (y) => ({ US: { startMs: Date.UTC(y, 0, 1) } });
const near = (a, b, msg) => assert.ok(Math.abs(a - b) < 0.01, `${msg}: ${a} vs ${b}`);
const status = (o) => usFilingStatusForYear({ singleBase: false, taxYear: 2031, usResident: true, ...o });

test('EVT-FS-1: a married couple files jointly, children or not', () => {
  assert.equal(status({}), 'MFJ');
  assert.equal(status({ dependents: [kid('a')] }), 'MFJ');
});

test('EVT-FS-2: a survivor with a child — QSS for the two years after the death, then HOH', () => {
  const deceased = died('2030-06-15');
  const deps = [kid('a', '2020-01-01')];
  assert.equal(status({ deceased, dependents: deps, taxYear: 2031 }), 'QSS');
  assert.equal(status({ deceased, dependents: deps, taxYear: 2032 }), 'QSS');
  assert.equal(status({ deceased, dependents: deps, taxYear: 2033 }), 'HOH');
  // Without a dependent, Single from the year after the death, as before phase 3.
  assert.equal(status({ deceased, taxYear: 2031 }), 'SINGLE');
  // A Date or epoch-ms death date reads the same.
  assert.equal(status({ deceased: died(new Date(Date.UTC(2030, 5, 15))), dependents: deps }), 'QSS');
  assert.equal(status({ deceased: died(Date.UTC(2030, 5, 15)), dependents: deps }), 'QSS');
});

test('EVT-FS-3: QSS wants a son or daughter (or step-) at home ALL year; HOH takes any qualifying person', () => {
  const deceased = died('2030-06-15');
  // §2(a)(1)(B): a foster child is no son or daughter — head of household instead.
  assert.equal(status({ deceased, dependents: [kid('f', '2020-01-01', { relationship: 'FOSTER_CHILD' })] }), 'HOH');
  assert.equal(status({ deceased, dependents: [kid('s', '2020-01-01', { relationship: 'STEPCHILD' })] }), 'QSS');
  // A child who leaves in August is home over half the year but not all of it.
  const leaves = [kid('a', '2000-01-01', { disabled: true, untilDate: '2031-08-01' })];
  assert.equal(status({ deceased, dependents: leaves }), 'HOH');
  // A dependent parent: HOH, never QSS.
  assert.equal(status({ deceased, dependents: [kid('p', '1950-01-01', { relationship: 'PARENT' })] }), 'HOH');
});

test('EVT-FS-4: a configured single filer is HOH with a qualifying person, never QSS', () => {
  assert.equal(status({ singleBase: true, dependents: [kid('a')] }), 'HOH');
  assert.equal(status({ singleBase: true, deceased: died('2030-01-01'), dependents: [kid('a')] }), 'HOH');
  assert.equal(status({ singleBase: true }), 'SINGLE');
  // Once the child is 19 and no student, they are another dependent: still HOH (§2(b)(1)(A)(ii)).
  assert.equal(status({ singleBase: true, dependents: [kid('a', '2010-01-01')] }), 'HOH');
  // Gone from the household: Single.
  assert.equal(status({ singleBase: true, dependents: [kid('a', '2010-01-01', { untilDate: '2030-12-01' })] }), 'SINGLE');
  // §2(b)(1)(A)(i): a non-citizen child abroad is no dependent but still a qualifying child.
  assert.equal(status({ singleBase: true, usResident: false,
    dependents: [kid('a', '2020-01-01', { usCitizen: false })] }), 'HOH');
});

test('EVT-FS-5: the 1 Jan reducer writes usFilingStatus only for a plan with dependents', () => {
  const r = new UsPeriodAdvanceReducer();
  const advance = (state, y) => r.reduce(state, { type: 'US_PERIOD_ADVANCE',
    period: { startMs: Date.UTC(y, 0, 1), endMs: Date.UTC(y + 1, 0, 1) } });
  const plain = advance({ usFilingSingleBase: false, deceased: died('2030-06-15') }, 2031);
  assert.equal(plain.usFilingSingle, true);
  assert.equal('usFilingStatus' in plain, false, 'no new key without dependents');
  const base = { usFilingSingleBase: false, deceased: died('2030-06-15'),
    people: { primary: { residency: 'US' } }, dependents: [kid('a', '2020-01-01')] };
  // §8: MFJ in the death year, QSS for two years, then HOH.
  // A fresh state each year: outside the engine `newState` writes into the state it is given.
  const seq = [2030, 2031, 2032, 2033].map(y =>
    advance(y === 2030 ? { ...base, deceased: {} } : { ...base }, y));
  assert.deepEqual(seq.map(s => s.usFilingStatus), ['MFJ', 'QSS', 'QSS', 'HOH']);
  assert.deepEqual(seq.map(s => s.usFilingSingle), [false, true, true, true]);
  assert.equal(usFilingStatusOf({ usFilingSingle: true }), 'SINGLE');
  assert.equal(usFilingStatusOf({}), 'MFJ');
});

test('EVT-FS-6: HOH has its own brackets and standard deduction (Rev. Proc. 2025-32)', () => {
  const st = (usFilingStatus) => ({ usFilingSingle: usFilingStatus !== 'MFJ', usFilingStatus,
    currentPeriods: year(2026), usOrdinaryIncomeYTD: 100_000 });
  const rates = new UsTaxRates2026();
  const hoh = rates.computeTax(st('HOH'));
  // 100,000 − 24,150 = 75,850; 7,740 + 22% × 8,400 = 9,588.
  near(hoh.regularTax, 9_588, 'HOH tax');
  assert.equal(hoh.filingStatus, 'Head of Household');
  // Single: 100,000 − 16,100 = 83,900; 5,800 + 22% × 33,500 = 13,170.
  near(rates.computeTax(st('SINGLE')).regularTax, 13_170, 'Single tax');
  // LTCG: the 0% band runs to $66,200 for a head of household.
  const gain = rates.computeTax({ ...st('HOH'), usOrdinaryIncomeYTD: 24_150, usCapitalGainsYTD: 66_200 });
  near(gain.regularTax, 0, 'all gain in the 0% band');
  const over = rates.computeTax({ ...st('HOH'), usOrdinaryIncomeYTD: 24_150, usCapitalGainsYTD: 67_200 });
  near(over.regularTax, 150, '$1,000 over at 15%');
});

test('EVT-FS-7: QSS takes the joint rates, deduction and NIIT threshold, and the single "joint return" limits', () => {
  const st = (usFilingStatus, o = {}) => ({ usFilingSingle: usFilingStatus !== 'MFJ', usFilingStatus,
    currentPeriods: year(2026), people: { primary: { residency: 'US' } }, ...o });
  const rates = new UsTaxRates2026();
  const income = { usOrdinaryIncomeYTD: 300_000, usSsWagesYTD: 220_000,
    usNetInvestmentIncomeYTD: 80_000, dependents: [kid('a', '2020-01-01')] };
  const qss = rates.computeTax(st('QSS', income));
  const mfj = rates.computeTax(st('MFJ', income));
  const single = rates.computeTax(st('SINGLE', income));
  assert.equal(qss.filingStatus, 'Qualifying Surviving Spouse');
  near(qss.regularTax, mfj.regularTax, '§1(a) rates and the joint standard deduction');
  // §1411(b)(1): a surviving spouse takes $250,000.
  near(qss.niitTax, mfj.niitTax, 'NIIT as joint');
  assert.ok(single.niitTax > qss.niitTax);
  // §3101(b)(2): $200,000 "in any other case": 0.9% × 20,000.
  near(qss.additionalMedicareTax, 180, 'Additional Medicare as single');
  near(mfj.additionalMedicareTax, 0, 'MFJ under $250,000');
  // §24(h)(3): $200,000 "in any other case": MAGI 300k → (100 × $50) = $5,000 phase-out.
  assert.equal(qss.childTaxCredit.threshold, 200_000);
  assert.equal(mfj.childTaxCredit.threshold, 400_000);
});

test('EVT-FS-8: every year module carries its HOH table, and the projection indexes it', () => {
  // The last figure is each Rev. Proc. Table 2's own "plus" amount on the 37% line, the tax at
  // that edge: the module's bands must reproduce it, so a mistyped edge cannot hide. The 2025
  // standard deduction is P.L. 119-21 §70102(b)(1)'s $23,625, not Rev. Proc. 2024-40's $22,500.
  const published = [
    [new UsTaxRates2024(), 16_550, 63_000, 21_900, 181_954.50],
    [new UsTaxRates2025(), 17_000, 64_750, 23_625, 187_031.50],
    [new UsTaxRates2026(), 17_700, 66_200, 24_150, 191_171],
    [new UsTaxRates2027(), 18_250, 68_350, 24_925, 197_360],
  ];
  const taxAtTopEdge = (b) => b.slice(0, -1).reduce((t, [lo, r], i) => t + (b[i + 1][0] - lo) * r, 0);
  for (const [m, b12, ltcg15, std, plus37] of published) {
    assert.equal(m._brackets_hoh.length, 7, `${m.year} seven bands`);
    assert.equal(m._brackets_hoh[1][0], b12, `${m.year} 12% band`);
    assert.equal(m._ltcg_hoh[1][0], ltcg15, `${m.year} 15% breakpoint`);
    assert.equal(m._stdDeduction_hoh, std, `${m.year} standard deduction`);
    near(taxAtTopEdge(m._brackets_hoh), plus37, `${m.year} tax at the 37% edge`);
  }
  const projected = new InflationAdjustedUsTaxRates(new UsTaxRates2027(), 1.1);
  near(projected._brackets_hoh[1][0], 18_250 * 1.1, 'brackets indexed');
  near(projected._stdDeduction_hoh, 24_925 * 1.1, 'deduction indexed');
  // A module with no HOH table files a head of household on the Single one.
  const bare = new UsTaxRatesBase();
  bare._brackets_single = [[0, 0.1]]; bare._stdDeduction_single = 1;
  assert.equal(bare.tablesFor('HOH').stdDeduction, 1);
});

test('EVT-FS-9: the in-year estimates read the same status as the settle', () => {
  const svc = new TaxSettleService();
  const st = { currentPeriods: year(2026), usFilingSingle: true, usFilingStatus: 'HOH',
    bracketIndexAccumulator: { US: 1 } };
  near(svc.usStandardDeduction(st), 24_150, 'HOH deduction');
  near(svc.usStandardDeduction({ ...st, usFilingStatus: 'QSS' }), 32_200, 'QSS joint deduction');
  near(svc.usLtcgZeroBandGrossCeilingForState(st), 66_200 + 24_150, '0% band top');
  near(svc.usBracketGrossCeilingForState(st, 0.10), 17_700 + 24_150, '10% band top');
});

test('EVT-FS-10: in a run, a single parent files as HOH and a widowed parent keeps the joint rates', () => {
  const quiet = (fn) => { const w = console.warn; console.warn = () => {}; try { return fn(); } finally { console.warn = w; } };
  const run = (edit) => quiet(() => {
    ServiceRegistry.resetAll();
    const services = ServiceRegistry.getInstance();
    const cfg = IntlRetirementScenario.buildDefaultConfig({},
      '2026-01-01T00:00:00.000Z', '2030-01-01T00:00:00.000Z');
    edit(cfg);
    const scenario = new BaseScenario({
      context: services.simulationContext, initialState: cfg.initialState ?? {},
      simStart: new Date(cfg.simStart), simEnd: new Date(cfg.simEnd),
    });
    scenario.buildSim();
    new ScenarioLoader().load(cfg, services);
    scenario.sim.stepTo(new Date(cfg.simEnd));
    // One status per tax year: the journal can hold more than one entry for a settle.
    const byYear = new Map();
    for (const e of scenario.sim.journal.journal) {
      if (e.action?.type !== 'US_TAX_SETTLE_APPLY' || !e.action.data?.taxDetail) continue;
      byYear.set(new Date(e.date).getUTCFullYear(), e.action.data.taxDetail.filingStatus);
    }
    return [...byYear.values()];
  });
  const single = run(cfg => { cfg.parameters.usFilingSingle = true; cfg.dependents = [kid('a')]; });
  assert.ok(single.length >= 3);
  assert.ok(single.every(s => s === 'Head of Household'), single.join());
  // The spouse dies in 2026 (born 1983, life expectancy 43).
  const widowed = (deps) => run(cfg => {
    cfg.persons.find(p => p.id === 'spouse').lifeExpectancy = 43;
    if (cfg.parameters.people?.spouse) cfg.parameters.people.spouse.lifeExpectancy = 43;
    if (deps) cfg.dependents = deps;
  });
  assert.deepEqual(widowed([kid('a')]).slice(0, 4),
    ['Married Filing Jointly', 'Qualifying Surviving Spouse', 'Qualifying Surviving Spouse', 'Head of Household']);
  assert.deepEqual(widowed(null).slice(0, 4),
    ['Married Filing Jointly', 'Single', 'Single', 'Single']);
});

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
 * evt-nra-spouse.test.mjs — design 146: a US citizen married to a nonresident alien.
 * §6013(a)(1) bars the joint return without the §6013(g) election; the citizen files MFS,
 * or HOH with a qualifying person, and the spouse's income and AU tax leave the return.
 */

import { test } from 'node:test';
import assert   from 'node:assert/strict';

import {
  usNraSpouseRecord, usNraSpouseInYear, usFilingStatusForYear, usFilingStatusPatch,
} from '../../src/finance/tax/us/us-filing-status.js';
import { usReturnShare, reduceOnUsReturn } from '../../src/finance/tax/us/us-return-share.js';
import { US_YTD_FIELDS, PER_PERSON_US_SCALAR_FIELDS } from '../../src/finance/tax/us/us-return-fields.js';
import { UsTaxRates2024 } from '../../src/finance/tax/us/us-tax-rates-2024.js';
import { UsTaxRates2025 } from '../../src/finance/tax/us/us-tax-rates-2025.js';
import { UsTaxRates2026 } from '../../src/finance/tax/us/us-tax-rates-2026.js';
import { UsTaxRates2027 } from '../../src/finance/tax/us/us-tax-rates-2027.js';
import { _regularTaxOn, _computeCapitalLossLimitation } from '../../src/finance/tax/us/us-tax-rates-base.js';
import { AuTaxSettleApplyReducer } from '../../src/finance/tax/tax-settle-classes.js';
import { ScenarioLoader }         from '../../src/scenarios/scenario-loader.js';
import { BaseScenario }           from '../../src/scenarios/base-scenario.js';
import { ServiceRegistry }        from '../../src/services/service-registry.js';
import { IntlRetirementScenario } from '../../src/scenarios/intl-retirement-scenario.js';

const CITIZEN = { id: 'primary', citizen: ['US'] };
const AUSSIE  = { id: 'spouse',  citizen: ['AU'] };
const kid = (id, birthDate = '2020-05-01') => ({ id, birthDate, relationship: 'CHILD' });
const near = (a, b, msg) => assert.ok(Math.abs(a - b) < 0.01, `${msg}: ${a} vs ${b}`);

test('EVT-NRA-1: the record exists only for one citizen married to one non-citizen, without the election', () => {
  const r = usNraSpouseRecord([CITIZEN, AUSSIE], 'NONE', { startingResidency: 'AU' });
  assert.deepEqual(r, { personKey: 'spouse', citizenKey: 'primary', startingResidency: 'AU', timeline: [] });
  // The default is no election.
  assert.ok(usNraSpouseRecord([CITIZEN, AUSSIE], undefined, {}));
  assert.equal(usNraSpouseRecord([CITIZEN, AUSSIE], 'ELECT', {}), null);
  assert.equal(usNraSpouseRecord([CITIZEN, { id: 'spouse', citizen: ['US', 'AU'] }], 'NONE', {}), null);
  assert.equal(usNraSpouseRecord([CITIZEN, { id: 'spouse' }], 'NONE', {}), null, 'no list = a citizen');
  assert.equal(usNraSpouseRecord([CITIZEN], 'NONE', {}), null);
  assert.equal(usNraSpouseRecord([{ id: 'a', citizen: ['AU'] }, AUSSIE], 'NONE', {}), null);
});

test('EVT-NRA-2: a nonresident alien at ANY time in the year (§6013(a)(1))', () => {
  const out = usNraSpouseRecord([CITIZEN, AUSSIE], 'NONE', { startingResidency: 'US',
    moves: [{ date: '2031-07-01', country: 'AU' }, { date: '2040-03-01', country: 'US' }] });
  const years = [2030, 2031, 2032, 2039, 2040, 2041].map(y => usNraSpouseInYear(out, y));
  assert.deepEqual(years, [false, true, true, true, true, false]);
  // A move that lands on 1 January leaves the year before untouched.
  const jan = usNraSpouseRecord([CITIZEN, AUSSIE], 'NONE', { moves: [{ date: '2031-01-01', country: 'AU' }] });
  assert.equal(usNraSpouseInYear(jan, 2030), false);
  assert.equal(usNraSpouseInYear(jan, 2031), true);
  const au = usNraSpouseRecord([CITIZEN, AUSSIE], 'NONE', { startingResidency: 'AU' });
  assert.equal(usNraSpouseInYear(au, 2026), true);
  assert.equal(usNraSpouseInYear(null, 2026), false);
});

test('EVT-NRA-3: MFS, or HOH with a qualifying person; never QSS after such a spouse dies', () => {
  const st = (o) => usFilingStatusForYear({ singleBase: false, taxYear: 2031, usResident: false, ...o });
  assert.equal(st({ nraSpouse: true }), 'MFS');
  assert.equal(st({ nraSpouse: true, dependents: [kid('a')] }), 'HOH');
  assert.equal(st({}), 'MFJ');
  // §2(a)(2)(B): a joint return could not have been made for the year of the death.
  const deceased = { spouse: { date: '2030-06-15' } };
  assert.equal(st({ deceased, dependents: [kid('a')], usResident: true }), 'QSS');
  assert.equal(st({ deceased, dependents: [kid('a')], usResident: true, qssBarred: true }), 'HOH');
});

test('EVT-NRA-4: the 1 January patch names the spouse off the return, and only in their NRA years', () => {
  const usNraSpouse = usNraSpouseRecord([CITIZEN, AUSSIE], 'NONE', { moves: [{ date: '2031-07-01', country: 'AU' }] });
  const base = { usFilingSingleBase: false, deceased: {}, people: { primary: {}, spouse: {} }, usNraSpouse };
  assert.deepEqual(usFilingStatusPatch(base, 2030),
    { usFilingSingle: false, usFilingStatus: 'MFJ', usOffReturnPersons: null });
  assert.deepEqual(usFilingStatusPatch(base, 2031),
    { usFilingSingle: true, usFilingStatus: 'MFS', usOffReturnPersons: ['spouse'] });
  // The spouse died in 2033: the citizen is a survivor; the spouse is on no return.
  const widowed = { ...base, deceased: { spouse: { date: '2033-05-01' } }, people: { primary: {} },
    dependents: [kid('a', '2025-01-01')] };
  assert.deepEqual(usFilingStatusPatch(widowed, 2034),
    { usFilingSingle: true, usFilingStatus: 'HOH', usOffReturnPersons: null });
  // A plan without a record gains no key.
  assert.deepEqual(usFilingStatusPatch({ usFilingSingleBase: false }, 2031), { usFilingSingle: false });
});

test('EVT-NRA-5: the MFS tables are Rev. Proc. Table 4, tax at the 37% edge to the cent', () => {
  // [module, 37% edge, the Rev. Proc.'s tax there, zero-rate max, 15% max]
  const rows = [
    [new UsTaxRates2024(), 365_600, 98_334.75, 47_025, 291_850],
    [new UsTaxRates2025(), 375_800, 101_077.25, 48_350, 300_000],
    [new UsTaxRates2026(), 384_350, 103_291.75, 49_450, 306_850],
    [new UsTaxRates2027(), 396_825, 106_645.25, 51_050, 316_800],
  ];
  for (const [m, edge, tax, z, f] of rows) {
    const t = m.tablesFor('MFS');
    near(_regularTaxOn(edge, 0, t.brackets, t.ltcgBrackets), tax, `${m.constructor.name} 37% edge`);
    assert.deepEqual(t.ltcgBrackets.map(([b]) => b), [0, z, f]);
    assert.equal(t.stdDeduction, m._stdDeduction_single, '§63(c)(2)(C) "any other case"');
  }
});

test('EVT-NRA-6: §1211(b) allows $1,500 on a separate return', () => {
  const loss = { usCapitalGainsYTD: -10_000 };
  assert.equal(_computeCapitalLossLimitation({ ...loss, usFilingStatus: 'MFS' }).allowance, 1_500);
  assert.equal(_computeCapitalLossLimitation({ ...loss, usFilingStatus: 'HOH' }).allowance, 3_000);
  assert.equal(_computeCapitalLossLimitation(loss).allowance, 3_000);
});

test('EVT-NRA-7: §21(e)(2) — no dependent care credit for MFS or for HOH with an NRA spouse', () => {
  const m = new UsTaxRates2026();
  const state = { dependents: [kid('a')], usDependentCareYTD: 5_000, people: { primary: {}, spouse: {} },
    usOffReturnPersons: ['spouse'] };
  const args = { taxYear: 2026, regularTax: 20_000, ftcCredit: 0, agi: 100_000, seDeduction: 0, usSeEarningsYTD: 0 };
  for (const status of ['MFS', 'HOH']) {
    const r = m._computeDependentCareCredit(state, { ...args, status });
    assert.equal(r.nonrefundable, 0, status);
    assert.equal(r.marriedNotJoint, true);
  }
  // A single parent (no spouse off the return) is not caught by the rule.
  const single = m._computeDependentCareCredit({ ...state, usOffReturnPersons: undefined, people: { primary: {} },
    usSsWagesByPersonYTD: { primary: 80_000 } }, { ...args, status: 'HOH' });
  assert.ok(!single.marriedNotJoint);
});

test('EVT-NRA-8: the share — the spouse\'s own income leaves, joint income halves, unowned stays', () => {
  const people = { primary: { id: 'primary' }, spouse: { id: 'spouse' } };
  const state = { people, usOffReturnPersons: ['spouse'],
    joint: { ownershipType: 'joint' }, mine: { ownershipType: 'sole', ownerId: 'primary' } };
  assert.equal(usReturnShare(state, { personKey: 'spouse' }), 0);
  assert.equal(usReturnShare(state, { personKey: 'primary' }), 1);
  assert.equal(usReturnShare(state, { stateKey: 'joint' }), 0.5);
  assert.equal(usReturnShare(state, { stateKey: 'mine' }), 1);
  assert.equal(usReturnShare(state, {}), 1, 'design 146 Q4: unresolved stays on the return');
  assert.equal(usReturnShare({ ...state, usOffReturnPersons: null }, { personKey: 'spouse' }), 1);
});

test('EVT-NRA-9: every return input a handler books is scaled, and nothing else', () => {
  const people = { primary: { id: 'primary' }, spouse: { id: 'spouse' } };
  const fields = [...US_YTD_FIELDS.filter(k => !k.startsWith('ftcCurrent')), ...PER_PERSON_US_SCALAR_FIELDS];
  // A handler that books 100 to every return input, and to things that are not return inputs.
  const handler = (state) => {
    const next = { ...state };
    for (const k of fields) {
      next[k] = typeof state[k] === 'object' && state[k] != null
        ? { ...state[k], spouse: (state[k].spouse ?? 0) + 100 }
        : (state[k] ?? 0) + 100;
    }
    next.auOrdinaryIncomeYTD = (state.auOrdinaryIncomeYTD ?? 0) + 100;
    next.usShortTermCapitalLossCarryforward = 100;
    return next;
  };
  const state = { people, usOffReturnPersons: ['spouse'], usOrdinaryIncomeYTD: 50, usSsWagesByPersonYTD: { primary: 7 } };
  const out = reduceOnUsReturn(handler, state, { personKey: 'spouse' }, new Date());
  for (const k of fields) {
    const v = out[k];
    if (typeof v === 'object') assert.equal(v.spouse ?? 0, 0, k);
    else assert.equal(v, k === 'usOrdinaryIncomeYTD' ? 50 : 0, k);
  }
  assert.equal(out.usSsWagesByPersonYTD.primary, 7);
  assert.equal(out.auOrdinaryIncomeYTD, 100, 'the AU return is the spouse\'s own and keeps it');
  assert.equal(out.usShortTermCapitalLossCarryforward, 100, 'a pool is not a return input');
  // Joint: half. And the fast path is the handler itself.
  const half = reduceOnUsReturn(handler, { ...state, j: { ownershipType: 'joint' } }, { stateKey: 'j' }, new Date());
  assert.equal(half.usOrdinaryIncomeYTD, 100);
  const plain = { usOrdinaryIncomeYTD: 1 };
  assert.equal(reduceOnUsReturn(handler, plain, { personKey: 'spouse' }, new Date()).usOrdinaryIncomeYTD, 101);
});

test('EVT-NRA-10: only the citizen\'s AU tax is staged as the US return\'s foreign tax', () => {
  const reducer = new AuTaxSettleApplyReducer({});
  const fx = { effectiveExchangeRates: { USD_AUD: 1 }, baseExchangeRates: { USD_AUD: 1 } };
  const action = { type: 'AU_TAX_SETTLE_APPLY', tax: 50_000, fxRate: 1, personTaxDetails: [
    { personKey: 'primary', taxDetail: { netLiability: 20_000, div293Tax: 0 } },
    { personKey: 'spouse',  taxDetail: { netLiability: 30_000, div293Tax: 0 } },
  ] };
  assert.equal(reducer._extraStatePatches({ ...fx, usOffReturnPersons: ['spouse'] }, action).ftcCurrentForeignTax, 20_000);
  assert.equal(reducer._extraStatePatches(fx, action).ftcCurrentForeignTax, 50_000);
});

test('EVT-NRA-11: in a run, the move year and after are MFS without the spouse; ELECT is today\'s joint return', () => {
  const quiet = (fn) => { const w = console.warn; console.warn = () => {}; try { return fn(); } finally { console.warn = w; } };
  const run = (election, spouseCitizen = ['AU']) => quiet(() => {
    ServiceRegistry.resetAll();
    const services = ServiceRegistry.getInstance();
    const cfg = IntlRetirementScenario.buildDefaultConfig({},
      '2026-01-01T00:00:00.000Z', '2033-01-01T00:00:00.000Z');
    cfg.persons.find(p => p.id === 'spouse').citizen = spouseCitizen;
    if (cfg.parameters.people?.spouse) cfg.parameters.people.spouse.citizen = spouseCitizen;
    cfg.parameters.moveDate = '2031-07-01';
    if (election) cfg.parameters.usNraSpouseElection = election;
    const scenario = new BaseScenario({
      context: services.simulationContext, initialState: cfg.initialState ?? {},
      simStart: new Date(cfg.simStart), simEnd: new Date(cfg.simEnd),
    });
    scenario.buildSim();
    new ScenarioLoader().load(cfg, services);
    scenario.sim.stepTo(new Date(cfg.simEnd));
    const byYear = new Map();
    for (const e of scenario.sim.journal.journal) {
      if (e.action?.type !== 'US_TAX_SETTLE_APPLY' || !e.action.data?.taxDetail) continue;
      const t = e.action.data.taxDetail;
      byYear.set(new Date(e.date).getUTCFullYear(),
        { status: t.filingStatus, agi: t.adjustedGrossIncome, niit: t.niitThreshold, tax: e.action.data.tax });
    }
    return { byYear, state: scenario.sim.state };
  });
  const none  = run(undefined);
  const elect = run('ELECT');
  const usSpouse = run('NONE', ['US']);
  const usSpouseElect = run('ELECT', ['US']);
  assert.equal(none.byYear.get(2030).status, 'Married Filing Jointly', 'resident alien while in the US');
  assert.equal(none.byYear.get(2031).status, 'Married Filing Separately', 'the move year');
  assert.equal(none.byYear.get(2032).status, 'Married Filing Separately');
  assert.equal(none.byYear.get(2031).niit, 125_000, '§1411(b)(2)');
  assert.deepEqual(none.byYear.get(2030), elect.byYear.get(2030));
  assert.ok(none.byYear.get(2031).agi < elect.byYear.get(2031).agi - 1_000, 'the spouse\'s income left');
  assert.equal(elect.byYear.get(2032).status, 'Married Filing Jointly');
  assert.equal(elect.state.usNraSpouse, undefined, 'ELECT seeds nothing');
  assert.equal(usSpouse.state.usNraSpouse, undefined, 'two citizens seed nothing');
  // Two citizens: the election changes nothing. (A citizen list also sets a person's default
  // wage currency, so the comparison is against the same household, not against `elect`.)
  assert.deepEqual([...usSpouse.byYear.values()], [...usSpouseElect.byYear.values()]);
});

test('EVT-NRA-12: the load-time note names both people and the unowned accounts, and only without the election', async () => {
  const { nraSpouseWarnings } = await import('../../src/scenarios/nra-spouse-advisory.js');
  const cfg = { persons: [{ ...CITIZEN, name: 'Pat' }, { ...AUSSIE, name: 'Norman' }],
    accounts: [{ name: 'Joint Savings' }, { name: 'Pat IRA', ownerId: 'primary' }], parameters: {} };
  const [msg, ...rest] = nraSpouseWarnings(cfg);
  assert.equal(rest.length, 0);
  assert.match(msg, /Norman is not a US citizen and Pat is/);
  assert.match(msg, /"Joint Savings"/);
  assert.doesNotMatch(msg, /Pat IRA/);
  assert.deepEqual(nraSpouseWarnings({ ...cfg, parameters: { usNraSpouseElection: 'ELECT' } }), []);
  assert.deepEqual(nraSpouseWarnings({ ...cfg, persons: [CITIZEN, { id: 'spouse' }] }), []);
});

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
 * state-part-year.test.mjs — design 145 phase 1: part-year US state residency.
 *
 * Units: the two ratios against the instructions' own examples and boundary rules; each
 * state's part-year method by hand; closing a part at a residency change; the whole-year
 * column. End to end: a US→AU move year pays the state tax of the months before it (it
 * paid none before), an AU→US return prorates, both returns foot, and a plan without a
 * move carries none of the new fields.
 */

import { test }  from 'node:test';
import assert    from 'node:assert/strict';

import { hawaiiRatio, nebraskaRatio } from '../../src/finance/tax/state/base-state-tax-rates-module.js';
import { HiStateTaxRates2025 } from '../../src/finance/tax/state/hi/hi-state-tax-rates-2025.js';
import { NeStateTaxRates2025 } from '../../src/finance/tax/state/ne/ne-state-tax-rates-2025.js';
import { SdStateTaxRates2024 } from '../../src/finance/tax/state/sd/sd-state-tax-rates-2024.js';
import { closeStatePart, statePartsOfYear, STATE_YEAR_YTD_FIELDS }
  from '../../src/finance/tax/state/state-part-year.js';
import { StateIncomeClassificationReducer } from '../../src/finance/tax/state/state-income-classification.js';
import { StateTaxDocumentReporter } from '../../src/finance/tax/state/state-tax-document.js';
import { buildTaxWorksheetRows, verifyWorksheetRows } from '../../src/finance/tax/tax-worksheet-export.js';
import { ServiceRegistry }        from '../../src/services/service-registry.js';
import { BaseScenario }           from '../../src/scenarios/base-scenario.js';
import { IntlRetirementScenario } from '../../src/scenarios/intl-retirement-scenario.js';
import { ScenarioLoader }         from '../../src/scenarios/scenario-loader.js';

const ytd = (o = {}) => ({
  stateOrdinaryIncomeYTD: 0, statePensionIncomeYTD: 0, stateSsIncomeYTD: 0, stateCapitalGainsYTD: 0, ...o,
});

// ─── Ratios ──────────────────────────────────────────────────────────────────

test('SPY-1: Hawaii line 37 — 3 places, then 2; the boundary rules', () => {
  assert.equal(hawaiiRatio(60_000, 90_000), 0.67, 'the instructions\' example');
  // Computed to 3 places FIRST: 0.6649 → 0.665 → 0.67 (rounding once would give 0.66).
  assert.equal(hawaiiRatio(6_649, 10_000), 0.67);
  assert.equal(hawaiiRatio(0, 90_000), 0, 'Hawaii AGI ≤ 0 → 0.00');
  assert.equal(hawaiiRatio(-5, 90_000), 0);
  assert.equal(hawaiiRatio(5, 0), 1, 'total ≤ 0 < Hawaii AGI → 1.00');
  assert.equal(hawaiiRatio(5, -10), 1);
  assert.equal(hawaiiRatio(10, 5), 1, 'Hawaii AGI above total → 1.00');
});

test('SPY-2: Nebraska line 4 — 6 places, then 5; never above 1', () => {
  assert.equal(nebraskaRatio(123_467, 1_000_000), 0.12347, 'the booklet\'s example');
  assert.equal(nebraskaRatio(10, 5), 1);
  assert.equal(nebraskaRatio(5, -1), 1);
  assert.equal(nebraskaRatio(0, 100), 0);
});

// ─── Each state's method ─────────────────────────────────────────────────────

test('SPY-3: Hawaii prorates the standard deduction and taxes only the part\'s income', () => {
  const hi = new HiStateTaxRates2025();
  const r = hi.computePartYearTax(ytd({ stateOrdinaryIncomeYTD: 60_000 }),
    ytd({ stateOrdinaryIncomeYTD: 90_000 }), {});
  const std = hi._stdDeduction_mfj;
  assert.equal(r.partYear.ratio, 0.67);
  assert.equal(r.inputs.standardDeduction, std * 0.67);
  assert.equal(r.taxableIncome, 60_000 - std * 0.67);
  // The same schedule as a full-year resident with that taxable income.
  const same = hi.computeTax(ytd({ stateOrdinaryIncomeYTD: 60_000 - std * 0.67 + std }));
  assert.equal(r.ordinaryTax, same.ordinaryTax);
  assert.equal(r.netLiability, same.netLiability);
});

test('SPY-4: Hawaii\'s ratio is after its own exclusions (pension, SS)', () => {
  const hi = new HiStateTaxRates2025();
  // The pension is excluded on both columns, so the ratio is 50k/100k, not 80k/130k.
  const r = hi.computePartYearTax(ytd({ stateOrdinaryIncomeYTD: 50_000, statePensionIncomeYTD: 30_000 }),
    ytd({ stateOrdinaryIncomeYTD: 100_000, statePensionIncomeYTD: 30_000 }), {});
  assert.equal(r.partYear.ratio, 0.5);
});

test('SPY-5: Nebraska taxes the whole year, keeps its share, and credits the part\'s CC tax', () => {
  const ne = new NeStateTaxRates2025();
  const full = ne.computeTax(ytd({ stateOrdinaryIncomeYTD: 100_000 }));
  const r = ne.computePartYearTax(ytd({ stateOrdinaryIncomeYTD: 40_000, stateCommunityCollegeTaxYTD: 300 }),
    ytd({ stateOrdinaryIncomeYTD: 100_000 }), {});
  assert.equal(r.partYear.ratio, 0.4);
  assert.equal(r.partYear.fullYearTax, full.ordinaryTax);
  // Schedule III lines 7-9 (design 144 phase 5): the exemption credit (2 × \$171 on a joint
  // return) comes off the whole year's tax BEFORE the ratio, so the part keeps 40% of it.
  assert.ok(Math.abs(r.netLiability - ((full.ordinaryTax - 342) * 0.4 - 300)) < 1e-9);
  // The bracket base is the whole year's, so it is ABOVE what the part alone would pay.
  const alone = ne.computeTax(ytd({ stateOrdinaryIncomeYTD: 40_000 }));
  assert.ok(r.netLiability + 300 > alone.ordinaryTax - 342);
  // Tax lines foot to line 9: full-year tax, less the credit, less the non-Nebraska share.
  const at = l => r.lineItems.find(li => li.label.startsWith(l)).amount;
  assert.equal(at('Personal Exemption Credit (2 × $171)'), -342);
  assert.ok(Math.abs(at('Tax on Ordinary Income') + at('Personal Exemption Credit')
    + at('Nonresident-Period Share of Tax') - (r.netLiability + 300)) < 1e-9);
});

test('SPY-6: a no-income-tax state has a zero part-year return', () => {
  const r = new SdStateTaxRates2024().computePartYearTax(ytd({ stateOrdinaryIncomeYTD: 1 }), ytd(), {});
  assert.equal(r.netLiability, 0);
});

// ─── Parts ───────────────────────────────────────────────────────────────────

const people = (residency, residencyState) => ({ primary: { residency, residencyState }, spouse: { residency, residencyState } });
const tracked = extra => ({ ...Object.fromEntries(STATE_YEAR_YTD_FIELDS.map(f => [f, 0])), ...ytd(), ...extra });
const JUL1 = Date.UTC(2031, 6, 1);

test('SPY-7: a mid-year move closes the state residency into a part and zeroes the accumulators', () => {
  const s = tracked({ people: people('US', 'NE'), stateOrdinaryIncomeYTD: 5_000 });
  const p = closeStatePart(s, JUL1);
  assert.equal(p.statePartFromMs, JUL1);
  assert.equal(p.stateOrdinaryIncomeYTD, 0);
  assert.deepEqual(p.stateClosedParts, [{ stateCode: 'NE', fromMs: Date.UTC(2031, 0, 1), toMs: JUL1,
    buckets: { ...ytd({ stateOrdinaryIncomeYTD: 5_000 }), stateCommunityCollegeTaxYTD: 0 } }]);
});

test('SPY-8: no part without tracking, at the year\'s first instant, or for an AU resident', () => {
  assert.equal(closeStatePart({ ...ytd(), people: people('US', 'NE') }, JUL1), null, 'a plan without a move');
  assert.equal(closeStatePart(tracked({ people: people('US', 'NE') }), Date.UTC(2031, 0, 1)), null,
    'the 1 January state move closes nothing');
  const abroad = closeStatePart(tracked({ people: people('AU', 'NE') }), JUL1);
  assert.deepEqual(abroad, { statePartFromMs: JUL1 }, 'arriving in the US only starts a part');
});

test('SPY-9: the open part runs from the return to 31 December', () => {
  const s = tracked({ people: people('US', 'HI'), statePartFromMs: JUL1, stateOrdinaryIncomeYTD: 7 });
  const [open] = statePartsOfYear(s, 2031);
  assert.equal(open.stateCode, 'HI');
  assert.equal(open.fromMs, JUL1);
  assert.equal(open.toMs, Date.UTC(2031, 11, 31));
  assert.equal(open.buckets.stateOrdinaryIncomeYTD, 7);
});

test('SPY-10: the whole-year column takes income while abroad; the state column does not', () => {
  const r = new StateIncomeClassificationReducer('WAGES_INCOME_TAX');
  const abroad = r.reduce(tracked({ people: people('AU', 'NE') }), { amount: 100 });
  assert.equal(abroad.stateYearOrdinaryIncomeYTD, 100);
  assert.equal(abroad.stateOrdinaryIncomeYTD, 0);
  const home = r.reduce(tracked({ people: people('US', 'NE') }), { amount: 100 });
  assert.equal(home.stateYearOrdinaryIncomeYTD, 100);
  assert.equal(home.stateOrdinaryIncomeYTD, 100);
  // A plan without a move: unchanged, and no new field appears.
  const plain = r.reduce({ ...ytd(), people: people('US', 'NE') }, { amount: 100 });
  assert.equal(plain.stateOrdinaryIncomeYTD, 100);
  assert.ok(!('stateYearOrdinaryIncomeYTD' in plain));
});

// ─── End to end ──────────────────────────────────────────────────────────────

function run(params, mutate) {
  ServiceRegistry.resetAll();
  const services = ServiceRegistry.getInstance();
  const cfg = IntlRetirementScenario.buildDefaultConfig(params, undefined, undefined);
  mutate?.(cfg);
  const scenario = new BaseScenario({
    context: services.simulationContext, initialState: cfg.initialState ?? {},
    simStart: new Date(cfg.simStart), simEnd: new Date(cfg.simEnd),
  });
  scenario.buildSim();
  new ScenarioLoader().load(cfg, services);
  return scenario.sim;
}

/** One entry per STATE_TAX_SETTLE_APPLY action of a year (the journal fans each out). */
function stateSettles(sim, year) {
  const seen = new Set();
  return sim.journal.journal.filter(e => {
    if (e.action?.type !== 'STATE_TAX_SETTLE_APPLY') return false;
    if (new Date(e.date).getUTCFullYear() !== year) return false;
    const key = e.action.instanceId ?? e.action;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}
const detailOf = e => (e.action.data ?? e.action).taxDetail;

test('SPY-E1: a US→AU move on 1 July pays the state tax of January–June (it paid none before)', () => {
  const sim = run({ residencyState: 'NE' });   // the default plan moves to AU on 2031-07-01
  sim.stepTo(new Date(Date.UTC(2032, 0, 2)));
  const [settle, ...rest] = stateSettles(sim, 2031);
  assert.equal(rest.length, 0, 'one part, one return');
  const t = detailOf(settle);
  assert.equal(t.stateCode, 'NE');
  assert.equal(t.partYear.method, 'tax-times-ratio');
  assert.equal(t.partYear.toMs, JUL1);
  assert.ok(t.partYear.ratio > 0.3 && t.partYear.ratio < 0.7, `ratio ${t.partYear.ratio}`);
  assert.ok(t.netLiability > 1_000, `move-year NE tax ${t.netLiability}`);
  for (const f of ['stateClosedParts', 'statePartFromMs']) assert.ok(!(f in sim.state), `${f} cleared at settle`);

  const doc = new StateTaxDocumentReporter().generate(settle);
  assert.match(doc.title, /^NE Part-Year Resident Income Tax \(2031-01-01 to 2031-07-01\)/);
  assert.equal(doc.notes.length, 3, 'states what the part-year return leaves out');
  const rows = buildTaxWorksheetRows(stateSettles(sim, 2031), { cc: 'STATE' });
  assert.deepEqual(verifyWorksheetRows(rows).failures, [], 'the part-year return foots');
});

test('SPY-E1b: the whole-year column exists only during a move year', () => {
  const sim = run({ residencyState: 'NE' });
  const open = () => STATE_YEAR_YTD_FIELDS.every(f => f in sim.state);
  const none = () => STATE_YEAR_YTD_FIELDS.every(f => !(f in sim.state));
  assert.deepEqual(sim.state.stateMoveYears, [2031]);
  sim.stepTo(new Date(Date.UTC(2030, 5, 1)));
  assert.ok(none(), 'a year without a move runs untracked');
  sim.stepTo(new Date(Date.UTC(2031, 2, 1)));
  assert.ok(open(), 'the 2030 settle opens the column for 2031');
  assert.ok(sim.state.stateYearOrdinaryIncomeYTD > 0);
  sim.stepTo(new Date(Date.UTC(2032, 2, 1)));
  assert.ok(none(), 'the 2031 settle drops it');
});

test('SPY-E2: an AU→US return to Hawaii prorates the standard deduction', () => {
  const sim = run({ residencyState: 'NE' }, cfg => {
    delete cfg.parameters.moveDate;
    cfg.residencyMoves = [
      { id: 'in',  date: '2027-07-01', country: 'AU' },
      { id: 'out', date: '2030-03-15', country: 'US', usState: 'HI' },
    ];
  });
  sim.stepTo(new Date(Date.UTC(2031, 0, 2)));
  const [settle, ...rest] = stateSettles(sim, 2030);
  assert.equal(rest.length, 0);
  const t = detailOf(settle);
  assert.equal(t.stateCode, 'HI');
  assert.equal(t.partYear.method, 'prorate-deductions');
  assert.equal(t.partYear.fromMs, Date.UTC(2030, 2, 15));
  assert.ok(t.partYear.ratio > 0 && t.partYear.ratio < 1);
  assert.ok(t.partYear.totalAgi > t.partYear.stateAgi, 'the whole year includes the AU months (Q2)');
  const rows = buildTaxWorksheetRows(stateSettles(sim, 2030), { cc: 'STATE' });
  assert.deepEqual(verifyWorksheetRows(rows).failures, []);
});

test('SPY-E3: a plan without a move carries none of the part-year fields', () => {
  const sim = run({ residencyState: 'NE' }, cfg => { delete cfg.parameters.moveDate; });
  sim.stepTo(new Date(Date.UTC(2027, 0, 2)));
  for (const f of [...STATE_YEAR_YTD_FIELDS, 'stateClosedParts', 'statePartFromMs']) {
    assert.ok(!(f in sim.state), `${f} absent`);
  }
  assert.equal(detailOf(stateSettles(sim, 2026)[0]).partYear, undefined);
});

// ─── Phase 2: a state move on any day ────────────────────────────────────────

test('SPY-E4: a NE→HI move on 1 July files two part-year returns, one per state', () => {
  const sim = run({ residencyState: 'NE', stateMoveDate: '2028-07-01', stateMoveDestination: 'HI' },
    cfg => { delete cfg.parameters.moveDate; });
  sim.stepTo(new Date(Date.UTC(2029, 0, 2)));
  const settles = stateSettles(sim, 2028);
  const details = settles.map(detailOf);
  assert.deepEqual(details.map(t => t.stateCode), ['NE', 'HI'], 'the closed part, then the open one');
  const [ne, hi] = details;
  assert.equal(ne.partYear.method, 'tax-times-ratio');
  assert.equal(hi.partYear.method, 'prorate-deductions');
  assert.equal(ne.partYear.toMs, Date.UTC(2028, 6, 1));
  assert.equal(hi.partYear.fromMs, Date.UTC(2028, 6, 1));
  assert.equal(ne.partYear.totalAgi, hi.partYear.totalAgi, 'both against the same whole year');
  for (const t of details) {
    assert.ok(t.partYear.ratio > 0.3 && t.partYear.ratio < 0.7, `${t.stateCode} ratio ${t.partYear.ratio}`);
    assert.ok(t.netLiability > 0, `${t.stateCode} pays its part`);
  }
  const rows = buildTaxWorksheetRows(settles, { cc: 'STATE' });
  assert.equal(new Set(rows.map(r => r.form)).size, 2, 'two forms, kept apart by their dates');
  assert.deepEqual(verifyWorksheetRows(rows).failures, [], 'both returns foot');
  // The next year is a full-year HI return again, and the column is gone.
  sim.stepTo(new Date(Date.UTC(2030, 0, 2)));
  const [next, ...more] = stateSettles(sim, 2029).map(detailOf);
  assert.equal(more.length, 0);
  assert.equal(next.stateCode, 'HI');
  assert.equal(next.partYear, undefined);
  assert.ok(STATE_YEAR_YTD_FIELDS.every(f => !(f in sim.state)));
});

test('SPY-E5: a move into a state mid-year from none files one part-year return from the move', () => {
  const sim = run({ residencyState: '', stateMoveDate: '2028-07-01', stateMoveDestination: 'NE' },
    cfg => { delete cfg.parameters.moveDate; });
  sim.stepTo(new Date(Date.UTC(2029, 0, 2)));
  const [t, ...rest] = stateSettles(sim, 2028).map(detailOf);
  assert.equal(rest.length, 0);
  assert.equal(t.stateCode, 'NE');
  assert.equal(t.partYear.fromMs, Date.UTC(2028, 6, 1));
  assert.ok(t.partYear.ratio < 1);
});

test('SPY-E6: a state move on 1 January is still the one full-year return', () => {
  const sim = run({ residencyState: 'NE', stateMoveDate: '2028-01-01', stateMoveDestination: 'HI' },
    cfg => { delete cfg.parameters.moveDate; });
  sim.stepTo(new Date(Date.UTC(2029, 0, 2)));
  const [t, ...rest] = stateSettles(sim, 2028).map(detailOf);
  assert.equal(rest.length, 0);
  assert.equal(t.stateCode, 'HI');
  assert.equal(t.partYear, undefined);
});

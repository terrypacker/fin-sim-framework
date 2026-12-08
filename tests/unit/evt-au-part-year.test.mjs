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
 * evt-au-part-year.test.mjs — design 143 phase 1b (#440): part-year AU residency.
 *
 * A move may fall on any day. The AU income year it falls in is a resident year (ITRA s3)
 * with the tax-free threshold pro-rated by part-year months (ITRA s18, s20(1)) and the
 * Medicare levy cut by the non-resident days (MLA s9(1)). A year spent in one country —
 * every year of a plan whose moves fall on 1 July — keeps exactly the arithmetic it had.
 */

import { test } from 'node:test';
import assert   from 'node:assert/strict';

import { auPartYear, proRatedThreshold, ITRA_S20_PRORATED_SLICE } from '../../src/finance/tax/au/au-part-year.js';
import { AuTaxRates2026 } from '../../src/finance/tax/au/au-tax-rates-2026.js';
import { InflationAdjustedAuTaxRates } from '../../src/finance/tax/inflation-adjusted-tax-rates.js';
import { ScenarioLoader }         from '../../src/scenarios/scenario-loader.js';
import { BaseScenario }           from '../../src/scenarios/base-scenario.js';
import { ServiceRegistry }        from '../../src/services/service-registry.js';
import { IntlRetirementScenario } from '../../src/scenarios/intl-retirement-scenario.js';

const quiet = (fn) => { const w = console.warn; console.warn = () => {}; try { return fn(); } finally { console.warn = w; } };
const ms = (iso) => Date.parse(`${iso}T00:00:00Z`);
// The AU income year 2028-29.
const FY = [ms('2028-07-01'), ms('2029-07-01')];

// ── the months and days ─────────────────────────────────────────────────────

test('EVT-PY-1: arriving on 15 March — 4 months (s18(1)(b)) and 257 non-resident days', () => {
  const py = auPartYear([{ fromMs: null, country: 'US' }, { fromMs: ms('2029-03-15'), country: 'AU' }], ...FY);
  // Resident 15 Mar–30 Jun: 17 + 30 + 31 + 30 = 108 of the year's 365 days.
  assert.deepEqual(py, { months: 4, nonResidentDays: 257, daysInYear: 365 });
});

test('EVT-PY-2: leaving 10 October and returning 2 May — two periods, s18(1)(a) and (b)', () => {
  const py = auPartYear([
    { fromMs: null, country: 'AU' },
    { fromMs: ms('2028-10-10'), country: 'US' },   // last resident day 9 Oct: Jul–Oct
    { fromMs: ms('2029-05-02'), country: 'AU' },   // May–Jun
  ], ...FY);
  // Resident 1 Jul–9 Oct (101 days) and 2 May–30 Jun (60 days).
  assert.deepEqual(py, { months: 6, nonResidentDays: 365 - 161, daysInYear: 365 });
});

test('EVT-PY-3: a 1 July move, or a year in one country, is no part-year year (s18(2)(b))', () => {
  assert.equal(auPartYear([{ fromMs: null, country: 'US' }, { fromMs: FY[0], country: 'AU' }], ...FY), null,
    'resident the whole year');
  assert.equal(auPartYear([{ fromMs: null, country: 'US' }, { fromMs: FY[1], country: 'AU' }], ...FY), null,
    'the move opens the NEXT year');
  assert.equal(auPartYear([{ fromMs: null, country: 'AU' }, { fromMs: FY[1], country: 'US' }], ...FY), null,
    'left on the first day of the next year');
  assert.equal(auPartYear([{ fromMs: null, country: 'US' }], ...FY), null);
  assert.equal(auPartYear(undefined, ...FY), null, 'no history: a plan that never moved');
});

test('EVT-PY-4: a stay inside one month counts that month once', () => {
  const py = auPartYear([
    { fromMs: null, country: 'AU' },
    { fromMs: ms('2028-09-03'), country: 'US' },
    { fromMs: ms('2028-09-20'), country: 'AU' },
  ], ...FY);
  assert.equal(py.months, 12, 'resident in every month, if not every day');
  assert.equal(py.nonResidentDays, 17);
});

// ── the threshold and the levy ──────────────────────────────────────────────

test('EVT-PY-5: s20(1) — (18,200 − 4,736) + 4,736 × 4/12, and the 15% band starts there', () => {
  const t = proRatedThreshold(18_200, ITRA_S20_PRORATED_SLICE, 4);
  assert.ok(Math.abs(t - (13_464 + 4_736 / 3)) < 1e-9);
  const brackets = new AuTaxRates2026()._residentBrackets({ months: 4 });
  assert.equal(brackets[1][0], t);
  assert.equal(brackets[1][1], 0.15);
  assert.deepEqual(brackets.slice(2), new AuTaxRates2026()._brackets.slice(2), 'only the first band moves');
});

const assess = (rates, partYear) => rates.computeTax({
  auOrdinaryIncomeYTD: 50_000,
  people: { primary: { residency: 'US' } },
  ...(partYear ? { auPartYear: partYear } : {}),
});

test('EVT-PY-6: a part-year resident is a resident taxpayer even when the year settles abroad (s3)', () => {
  const rates = new AuTaxRates2026();
  const full  = new AuTaxRates2026().computeTax({ auOrdinaryIncomeYTD: 50_000, people: { primary: { residency: 'AU' } } });
  const part  = assess(rates, { months: 4, nonResidentDays: 257, daysInYear: 365 });
  assert.equal(assess(rates, null).isResident, false, 'without part-year figures, the settle-day residency decides');
  assert.equal(part.isResident, true);
  // A lower threshold: 18,200 − 15,042.67 more dollars taxed at 15%.
  const extra = (18_200 - proRatedThreshold(18_200, 4_736, 4)) * 0.15;
  assert.ok(Math.abs(part.baseTax - full.baseTax - extra) < 0.01, `${part.baseTax} vs ${full.baseTax}`);
  // MLA s9(1): the 2% levy on 50,000 kept for 108 of 365 days.
  assert.equal(full.medicareLevy, 1_000);
  assert.ok(Math.abs(part.medicareLevy - 1_000 * 108 / 365) < 0.01, `levy ${part.medicareLevy}`);
  assert.ok(Math.abs(part.brackets.medicareLevy.rate * part.brackets.medicareLevy.income
    - part.medicareLevy) < 1e-9, 'the exported levy row still foots');
});

test('EVT-PY-7: the 4,736 slice is indexed with the threshold (Q12)', () => {
  const wrapped = new InflationAdjustedAuTaxRates(new AuTaxRates2026(), 1.1);
  assert.ok(Math.abs(wrapped._partYearSlice - 4_736 * 1.1) < 1e-9);
  assert.ok(Math.abs(wrapped._residentBrackets({ months: 6 })[1][0]
    - proRatedThreshold(18_200 * 1.1, 4_736 * 1.1, 6)) < 1e-9);
});

// ── end to end ──────────────────────────────────────────────────────────────

function build(mutate) {
  ServiceRegistry.resetAll();
  const services = ServiceRegistry.getInstance();
  const cfg = IntlRetirementScenario.buildDefaultConfig({},
    '2026-01-01T00:00:00.000Z', '2032-01-01T00:00:00.000Z');
  delete cfg.parameters.moveDate;
  mutate(cfg);
  const scenario = new BaseScenario({
    context: services.simulationContext, initialState: cfg.initialState ?? {},
    simStart: new Date(cfg.simStart), simEnd: new Date(cfg.simEnd),
  });
  scenario.buildSim();
  new ScenarioLoader().load(cfg, services);
  return { cfg, sim: scenario.sim };
}

function settles(sim) {
  const out = {};
  const seen = new Set();
  for (const e of sim.journal.journal) {
    if (e.action?.type !== 'AU_TAX_SETTLE_APPLY' || seen.has(e.action.instanceId)) continue;
    seen.add(e.action.instanceId);
    const d = e.action.data ?? e.action;
    out[new Date(e.date).toISOString().slice(0, 10)] = (d.personTaxDetails ?? []).map(p => p.taxDetail);
  }
  return out;
}

test('EVT-PY-8: a 15 March arrival settles 2028-29 as a part-year resident year', () => quiet(() => {
  const { cfg, sim } = build((c) => {
    c.residencyMoves = [{ id: 'in', date: '2029-03-15', country: 'AU' }];
  });
  sim.stepTo(new Date(cfg.simEnd));
  const s = settles(sim);
  const year = s['2029-06-30'];
  assert.ok(year?.length > 0, 'the year is settled per person');
  for (const d of year) {
    assert.equal(d.isResident, true);
    assert.deepEqual(d.partYear, { months: 4, nonResidentDays: 257, daysInYear: 365 });
  }
  for (const d of s['2028-06-30'] ?? []) assert.equal(d.isResident, false, 'the year before is foreign');
  for (const d of s['2030-06-30'] ?? []) {
    assert.equal(d.isResident, true);
    assert.equal(d.partYear, undefined, 'the next year is a whole resident year');
  }
}));

test('EVT-PY-9: leaving on 10 October settles that year as resident, though the household is in the US', () => quiet(() => {
  const { cfg, sim } = build((c) => {
    c.parameters.startingResidency = 'AU';
    c.residencyMoves = [{ id: 'out', date: '2028-10-10', country: 'US' }];
  });
  sim.stepTo(new Date(cfg.simEnd));
  const s = settles(sim);
  for (const d of s['2029-06-30']) {
    assert.equal(d.isResident, true, 's3: resident at some time in the year');
    assert.equal(d.partYear.months, 4);
  }
  for (const d of s['2030-06-30'] ?? []) assert.equal(d.isResident, false);
}));

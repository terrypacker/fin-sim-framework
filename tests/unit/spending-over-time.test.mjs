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
 * spending-over-time.test.mjs — design 140 §5: the shared definitions behind MC Results'
 * spending section.
 *
 * These tests pin:
 * - the full-year window (a stub first year and the zero year after a 1 January horizon are dropped)
 * - the CE score's properties: a constant path's CE is that constant; CE falls with γ on an
 *   uneven path; the subsistence clamp binds
 * - CE scale-invariance, which lets the panel compute on annual amounts and show monthly
 * - the badge figures, including "short before final year", which sets aside #819's final-month failures
 */

import { test } from 'node:test';
import assert   from 'node:assert/strict';

import { loadScenarioSim } from '../helpers/scenario-harness.js';
import { createMcSampler, extractYearlyTimeSeries } from '../../src/finance/monte-carlo/mc-sampling.js';
import {
  consumptionByYear, consumptionYears, fullYearWindow, spendingSeriesFromRuns, spendBands,
  ceSpending, pathSpendingQuality, spendingQualitySummary, crraUtility, crraInverse,
  CE_SUBSISTENCE_ANNUAL, isAdaptiveSpending, floorLine, yearsBelowFloor, FLOOR_TOLERANCE,
  cubeSeriesFromRuns, meanComposition, deepestCutOf, anchorUsdAudOf, pairedSpendingDeltas,
  deepestCutAcrossDeaths, survivorStepOf,
} from '../../src/finance/spending-reporting/spending-over-time.js';
import * as mcLib from '../../scripts/lib/mc.mjs';

const d = (y, m = 0, day = 1) => new Date(Date.UTC(y, m, day));

test('SOT-1: the CLI and the panel share one consumptionByYear', () => {
  assert.equal(mcLib.consumptionByYear, consumptionByYear);
  assert.equal(mcLib.consumptionYears, consumptionYears);
});

test('SOT-2: the window is the full calendar years between simStart and simEnd', () => {
  const ys = [2026, 2027, 2028, 2029, 2030];
  // A 1 January start keeps its first year, and a 1 January horizon drops the zero year at it.
  assert.deepEqual(fullYearWindow(ys, d(2026), d(2030)), { from: 2026, to: 2029, indices: [0, 1, 2, 3] });
  // A mid-year start drops the stub year.
  assert.deepEqual(fullYearWindow(ys, d(2026, 6), d(2030)).indices, [1, 2, 3]);
  // A mid-year end drops the partial last year.
  assert.deepEqual(fullYearWindow(ys, d(2026), d(2030, 6)).indices, [0, 1, 2, 3]);
  assert.deepEqual(fullYearWindow([2026, 2027, 2028, 2029], d(2026), d(2029, 6)).indices, [0, 1, 2]);
  // Without dates, both ends are dropped.
  assert.deepEqual(fullYearWindow(ys, null, null).indices, [1, 2, 3]);
});

test('SOT-3: on a real mid-year path, the window drops the stub year and the zero year', () => {
  const simStart = d(2026, 6), simEnd = d(2034);
  const { sim } = loadScenarioSim({ simStart, simEnd, stepTo: simEnd, telemetry: 'off',
    sampler: createMcSampler(), samplerCadence: 'year-boundary' });
  const ts = extractYearlyTimeSeries(sim);
  const raw = consumptionByYear(ts);
  assert.equal(raw[raw.length - 1], 0, 'the year after a 1 January horizon reads zero');
  assert.ok(raw[0] < raw[1] * 0.75, 'the first year is a stub');
  const s = spendingSeriesFromRuns([{ seed: 1, timeSeries: ts }], { simStart, simEnd });
  assert.deepEqual(s.years, [2027, 2028, 2029, 2030, 2031, 2032, 2033]);
  assert.deepEqual(s.paths[0].spend, raw.slice(1, -1));
  for (const c of s.paths[0].spend) assert.ok(c > 0);
});

test('SOT-4: a constant path\'s CE is that constant, at every γ', () => {
  for (const g of [1, 1.5, 2, 3, 5]) {
    const ce = ceSpending([[60_000, 60_000, 60_000], [60_000, 60_000]], { gamma: g });
    assert.ok(Math.abs(ce - 60_000) < 1e-6, `γ=${g}: ${ce}`);
  }
});

test('SOT-5: CE falls as γ rises on an uneven path, and stays under the mean', () => {
  const paths = [[40_000, 80_000, 60_000], [90_000, 30_000, 70_000]];
  const mean = 370_000 / 6;
  let prev = Infinity;
  for (const g of [1, 2, 3, 5]) {
    const ce = ceSpending(paths, { gamma: g });
    assert.ok(ce < prev, `γ=${g}: ${ce} should be below ${prev}`);
    assert.ok(ce < mean);
    prev = ce;
  }
});

test('SOT-6: the subsistence clamp binds, so a broke year cannot send utility to −∞', () => {
  const broke = [[60_000, 0, 60_000]];
  const ce = ceSpending(broke, { gamma: 3 });
  assert.ok(Number.isFinite(ce) && ce > 0);
  // Scoring 0 as the clamp gives the same CE as scoring the clamp itself.
  assert.equal(ce, ceSpending([[60_000, CE_SUBSISTENCE_ANNUAL, 60_000]], { gamma: 3 }));
  // Without the clamp, the same path scores no better than the clamp.
  assert.ok(ceSpending(broke, { gamma: 3, subsistence: 1 }) < ce);
});

test('SOT-7: an annual CE is 12× the study\'s monthly CE (CRRA is scale-invariant)', () => {
  // The study formula from the floor-spending study: monthly c, clamp $1,000/mo.
  const paths = [[48_000, 72_000, 66_000, 30_000], [96_000, 6_000, 84_000, 60_000]];
  for (const g of [1, 2, 5]) {
    const EU = paths.reduce((acc, p) => acc + p.reduce((a, c) => a + crraUtility(Math.max(c / 12, 1000), g), 0) / p.length, 0)
      / paths.length;
    const monthly = crraInverse(EU, g);
    const annual = ceSpending(paths, { gamma: g });
    assert.ok(Math.abs(annual / 12 - monthly) < 1e-6 * monthly, `γ=${g}: ${annual / 12} vs ${monthly}`);
  }
});

test('SOT-8: a path\'s quality: mean, worst year, deepest cut, lifetime, own CE', () => {
  const q = pathSpendingQuality([60_000, 45_000, 50_000, 25_000], { gamma: 2 });
  assert.equal(q.mean, 45_000);
  assert.equal(q.worst, 25_000);
  assert.equal(q.lifetime, 180_000);
  assert.ok(Math.abs(q.deepestCut - 35 / 60) < 1e-12);   // from the 60k high to 25k, not 50k → 25k
  assert.equal(pathSpendingQuality([10, 20, 30]).deepestCut, 0);
  // Three 10% cuts in a row are one 27.1% cut: what the household lived through.
  assert.ok(Math.abs(pathSpendingQuality([100, 90, 81, 72.9]).deepestCut - 0.271) < 1e-12);
  // With a cut series (living spend alone), the cut is read there, not on the spend.
  assert.equal(pathSpendingQuality([60, 30, 60], { cutSeries: [40, 40, 40] }).deepestCut, 0);
  assert.ok(q.ce < q.mean && q.ce > q.worst);
});

test('SOT-9: bands are per-year percentiles across paths', () => {
  const paths = [10, 20, 30, 40, 50].map(v => ({ spend: [v, v * 2] }));
  const b = spendBands(paths, { ps: [0.1, 0.5, 0.9] });
  assert.deepEqual(b[0.5], [30, 60]);
  assert.equal(b[0.1][0], 14);
  assert.equal(b[0.9][1], 92);
});

test('SOT-10: short before final year sets aside a failure in the final year', () => {
  const series = {
    to: 2069,
    paths: [
      { spend: [60_000], failed: true,  outOfFundsDate: d(2069, 11, 1) },  // final month: excluded
      { spend: [60_000], failed: true,  outOfFundsDate: d(2050, 3, 1) },   // a real early failure
      { spend: [60_000], failed: false, outOfFundsDate: null },
      { spend: [60_000], failed: false, outOfFundsDate: null },
    ],
  };
  const s = spendingQualitySummary(series, { gamma: 2 });
  assert.equal(s.shortBeforeFinalYear, 0.25);
  assert.equal(s.n, 4);
  assert.ok(Math.abs(s.ce - 60_000) < 1e-6);
});

test('SOT-11: the badge figures are P10 worst year, P50 mean, P50/P90 deepest cut', () => {
  const paths = [
    [60_000, 30_000], [60_000, 60_000], [60_000, 54_000], [60_000, 48_000], [60_000, 42_000],
  ].map(spend => ({ spend, failed: false, outOfFundsDate: null }));
  const s = spendingQualitySummary({ to: 2030, paths });
  assert.equal(s.typicalSpend, 54_000);
  assert.equal(s.floorSpend, 30_000 + 0.4 * 12_000);   // interpolated P10 of [30,42,48,54,60]k
  assert.ok(Math.abs(s.deepestCutP50 - 0.2) < 1e-12);
  assert.equal(s.shortBeforeFinalYear, 0);
});

test('SOT-12: GUARDRAIL, AMORTIZED and REGIME_AWARE are the adaptive rules', () => {
  assert.equal(isAdaptiveSpending(['FIXED']), false);
  assert.equal(isAdaptiveSpending(['FIXED', 'AMORTIZED']), true);
  assert.equal(isAdaptiveSpending('GUARDRAIL'), true);
  assert.equal(isAdaptiveSpending(null), false);
});

// ─── Phase 2: the essential floor ────────────────────────────────────────────

/** A run whose year i spends spend[i] against a monthly essential floor of floorMo[i]. */
function floorRun(seed, spend, floorMo) {
  let cum = 0;
  return { seed, timeSeries: spend.map((s, i) => {
    cum += s;
    return { date: d(2026 + i), consumption: cum, essentialReal: floorMo[i] };
  }) };
}

test('SOT-13: each path carries its own annual floor, and the line is their median', () => {
  const runs = [
    floorRun(1, [60_000, 60_000, 0], [4_000, 4_000, 4_000]),
    floorRun(2, [60_000, 60_000, 0], [4_000, 3_400, 3_400]),   // a survivor's trimmed floor
    floorRun(3, [60_000, 60_000, 0], [5_000, 5_000, 5_000]),
  ];
  const s = spendingSeriesFromRuns(runs, { simStart: d(2026), simEnd: d(2028) });
  assert.equal(s.hasFloor, true);
  assert.deepEqual(s.paths[1].floor, [48_000, 40_800]);
  assert.deepEqual(floorLine(s.paths), [48_000, 48_000]);
});

test('SOT-14: below the floor means below the path\'s own floor, past the tolerance', () => {
  assert.deepEqual(yearsBelowFloor([48_000, 47_900, 40_000, null], [48_000, 48_000, 48_000, 48_000]),
    { below: 1, years: 3 });   // 47,900 is inside the 0.5% slack; 40,000 is not
  assert.equal(FLOOR_TOLERANCE, 0.005);
  assert.deepEqual(yearsBelowFloor([10_000], [null]), { below: 0, years: 0 });
});

test('SOT-15: path-years below the floor, and paths with any such year', () => {
  const series = { to: 2027, paths: [
    { spend: [60_000, 30_000], floor: [48_000, 48_000], failed: true, outOfFundsDate: d(2027, 3) },
    { spend: [60_000, 60_000], floor: [48_000, 48_000], failed: false, outOfFundsDate: null },
  ] };
  const q = spendingQualitySummary(series);
  assert.equal(q.pathYearsBelowFloor, 0.25);
  assert.equal(q.pathsBelowFloor, 0.5);
  // Without floor readings (runs from before phase 2) it says nothing rather than 0%.
  const old = spendingQualitySummary({ to: 2027, paths: [{ spend: [1, 2], floor: [null, null] }] });
  assert.equal(old.pathYearsBelowFloor, null);
});

// ─── Phase 3: the cube per year ───────────────────────────────────────────────

/** A run with a consumption series and a cube summary over 2026–2029 (2026 a stub). */
function cubeRun(seed, failed, { living, repair, tax, livingConsumption }) {
  const years = [2026, 2027, 2028, 2029];
  let cum = 0;
  const spend = years.map((_, i) => living[i] + repair[i]);
  return {
    seed, scenarioFailed: failed,
    timeSeries: [...years, 2030].map((y, i) => { cum += spend[i] ?? 0; return { date: d(y), consumption: cum }; }),
    spending: { byYearReal: {
      years,
      categories: { LIVING: living, HOUSING_REPAIR: repair, TAX_AU: tax },
      tax, total: years.map((_, i) => living[i] + repair[i] + tax[i]),
      shortfall: years.map(() => 0), livingConsumption,
    } },
  };
}
const WIN = { simStart: d(2026, 6), simEnd: d(2030) };
const CUBE_RUNS = [
  cubeRun(1, false, { living: [30, 60, 60, 60], repair: [0, 0, 40, 0], tax: [5, 10, 10, 10], livingConsumption: [30, 60, 60, 60] }),
  cubeRun(2, true,  { living: [30, 60, 45, 30], repair: [0, 0, 0, 0],  tax: [5, 20, 20, 20], livingConsumption: [30, 60, 45, 30] }),
];

test('SOT-16: the cube series is windowed, carries TOTAL, TAX and each non-tax category', () => {
  const cs = cubeSeriesFromRuns(CUBE_RUNS, WIN);
  assert.deepEqual(cs.years, [2027, 2028, 2029]);
  assert.deepEqual(cs.measures, ['TOTAL', 'TAX', 'LIVING', 'HOUSING_REPAIR']);
  assert.deepEqual(cs.paths[0].values.TOTAL, [70, 110, 70]);
  assert.deepEqual(cs.paths[1].values.HOUSING_REPAIR, [0, 0, 0]);
  assert.equal(cubeSeriesFromRuns([{ seed: 1 }], WIN), null);
});

test('SOT-17: the composition is stacked MEANS, and the layers sum to the mean total', () => {
  const cs = cubeSeriesFromRuns(CUBE_RUNS, WIN);
  const all = meanComposition(cs);
  assert.deepEqual(all.layers, ['LIVING', 'HOUSING_REPAIR', 'TAX']);
  cs.years.forEach((_, t) => {
    const sum = all.layers.reduce((a, k) => a + all.means[k][t], 0);
    const meanTotal = cs.paths.reduce((a, p) => a + p.values.TOTAL[t], 0) / cs.paths.length;
    assert.equal(sum, meanTotal);
  });
  const failed = meanComposition(cs, { filter: p => p.failed });
  assert.equal(failed.n, 1);
  assert.deepEqual(failed.means.TAX, [20, 20, 20]);
});

test('SOT-18: with Record spending the cut is read on living spend, so a repair is not a cut', () => {
  // Path 1: a 40 repair in 2028 makes all-debit spend 60 → 100 → 60, a 40% "cut".
  // Its living spend never moves.
  const s = spendingSeriesFromRuns(CUBE_RUNS, WIN);
  assert.equal(s.hasLiving, true);
  assert.deepEqual(s.paths[0].living, [60, 60, 60]);
  const q = spendingQualitySummary(s);
  assert.equal(q.cutBasis, 'living');
  assert.equal(q.perPath[0].deepestCut, 0);
  assert.equal(q.perPath[1].deepestCut, 0.5);   // 60 → 30
  // Without the cube the same paths are read on all debits, and the repair reads as a cut.
  const bare = spendingSeriesFromRuns(CUBE_RUNS.map(r => ({ ...r, spending: null })), WIN);
  const q2 = spendingQualitySummary(bare);
  assert.equal(q2.cutBasis, 'all');
  assert.equal(q2.perPath[0].deepestCut, 0.4);
});

test('SOT-19: deepestCutOf is peak to trough', () => {
  assert.equal(deepestCutOf([]), null);
  assert.equal(deepestCutOf([50, 100, 80, 120, 60]), 0.5);
});

test('SOT-20: a path\'s anchor is its own rate, else the batch base, else today\'s default', () => {
  assert.equal(anchorUsdAudOf({ params: { exchangeRateUsdToAud: 1.62 } }, 1.5), 1.62);
  assert.equal(anchorUsdAudOf({ params: {} }, 1.5), 1.5);
  assert.equal(anchorUsdAudOf(null, null), 1.52);
});

// ─── Phase 4: against a kept baseline ─────────────────────────────────────────
const pairSeries = (rows) => ({ years: [2027, 2028, 2029], from: 2027, to: 2029, hasFloor: false, hasLiving: false,
  paths: rows.map(([seed, spend]) => ({ seed, failed: false, outOfFundsDate: null, spend, floor: spend.map(() => null), living: null })) });

test('SOT-21: identical arms pair as all ties, zero change, nothing settled', () => {
  const a = pairSeries([[1, [60e3, 60e3, 60e3]], [2, [50e3, 40e3, 45e3]]]);
  const d = pairedSpendingDeltas(a, a, { gamma: 2 });
  assert.equal(d.n, 2);
  assert.equal(d.ce.delta, 0);
  assert.equal(d.floor.delta, 0);
  assert.deepEqual([d.worstYear.better, d.worstYear.worse, d.worstYear.ties], [0, 0, 2]);
  assert.equal(d.worstYear.settled, 0);
  assert.equal(d.sameYears, true);
});

test('SOT-22: pairs by seed, only on shared seeds, and counts the worlds whose worst year rose', () => {
  const a = pairSeries([[1, [60e3, 50e3, 60e3]], [2, [60e3, 40e3, 60e3]], [3, [60e3, 60e3, 60e3]], [9, [1, 1, 1]]]);
  // Seed 1 better, seed 2 worse, seed 3 tied within PAIRED_TIE; seed 9 has no partner.
  const b = pairSeries([[3, [60e3, 60_030, 60e3]], [2, [60e3, 30e3, 60e3]], [1, [60e3, 55e3, 60e3]]]);
  const d = pairedSpendingDeltas(a, b);
  assert.equal(d.n, 3);
  assert.deepEqual([d.worstYear.better, d.worstYear.worse, d.worstYear.ties], [1, 1, 1]);
  assert.equal(d.worstYear.mean, 0);
});

test('SOT-23: a change that lifts every world settles as improved, and the CE change is b − a', () => {
  const rows = Array.from({ length: 200 }, (_, i) => [i + 1, [50e3 + i, 40e3 + i, 45e3 + i]]);
  const a = pairSeries(rows);
  const b = pairSeries(rows.map(([seed, s]) => [seed, s.map(v => v * 1.05)]));
  const d = pairedSpendingDeltas(a, b, { gamma: 2 });
  assert.equal(d.worstYear.better, 200);
  assert.equal(d.worstYear.settled, 1);
  assert.equal(d.pathCe.settled, 1);
  // CRRA CE scales with spending when no year hits the clamp.
  assert.ok(Math.abs(d.ce.delta - 0.05 * d.ce.a) < 1e-6 * d.ce.a);
  assert.ok(Math.abs(d.floor.delta - 0.05 * d.floor.a) < 1e-6 * d.floor.a);
});

test('SOT-24: different windows are flagged as not like for like', () => {
  const a = pairSeries([[1, [60e3, 60e3, 60e3]]]);
  const b = { ...pairSeries([[1, [60e3, 60e3, 60e3]]]), years: [2028, 2029, 2030] };
  assert.equal(pairedSpendingDeltas(a, b).sameYears, false);
});

// ─── The survivor trim is a statistic, not a cut (owner, 3 Dec) ────────────────

test('SOT-25: a death year is set aside and the cut is measured on each side of it', () => {
  // A 10% rule cut before the death, the survivor trim across it, a 20% cut after.
  const s = [100, 90, 70, 50, 50, 40];
  assert.ok(Math.abs(deepestCutOf(s) - 0.6) < 1e-12);               // across the death
  assert.ok(Math.abs(deepestCutAcrossDeaths(s, [2]) - 0.2) < 1e-12); // 50 → 40 after it
  assert.ok(Math.abs(deepestCutAcrossDeaths(s, []) - 0.6) < 1e-12);  // no death: unchanged
  assert.ok(Math.abs(survivorStepOf(s, [2]) - (90 - 50) / 90) < 1e-12);
  assert.equal(survivorStepOf(s, [0]), null);   // no full year before
  assert.equal(survivorStepOf(s, [5]), null);   // no full year after
  assert.equal(survivorStepOf(s, []), null);
});

test('SOT-26: deaths from the samples drive the summary; an older run without them reads as before', () => {
  let cum = 0;
  const mk = (seed, spend, deaths) => {
    cum = 0;
    return { seed, timeSeries: spend.map((v, i) => {
      cum += v;
      return { date: new Date(Date.UTC(2026 + i, 0, 1)), consumption: cum, ...(deaths ? { deaths: deaths[i] } : {}) };
    }) };
  };
  const win = { simStart: new Date(Date.UTC(2026, 0, 1)), simEnd: new Date(Date.UTC(2032, 0, 1)) };
  // Full years 2026..2031 (2032 is the zero year). Death during 2028.
  const spend = [100e3, 90e3, 70e3, 50e3, 50e3, 40e3, 0];
  const withDeaths = spendingSeriesFromRuns([mk(1, spend, [0, 0, 1, 1, 1, 1, 1])], win);
  assert.equal(withDeaths.hasDeaths, true);
  assert.deepEqual(withDeaths.paths[0].deathIdx, [2]);
  const q = spendingQualitySummary(withDeaths);
  assert.ok(Math.abs(q.deepestCutP50 - 0.2) < 1e-9);
  assert.ok(Math.abs(q.survivorStepP50 - 4 / 9) < 1e-9);
  assert.equal(q.survivorPaths, 1);
  const old = spendingQualitySummary(spendingSeriesFromRuns([mk(1, spend, null)], win));
  assert.equal(old.deathsRecorded, false);
  assert.ok(Math.abs(old.deepestCutP50 - 0.6) < 1e-9);
  assert.equal(old.survivorStepP50, null);
});


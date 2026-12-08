/*
 * Copyright (c) 2026 Terry Packer.
 *
 * Licensed under the Apache License, Version 2.0 (the "License");
 * you may not use this file except in compliance with the License.
 * You may obtain a copy of the License at
 *
 *     http://www.apache.org/licenses/LICENSE-2.0
 */

import { signedMeanSequence } from '../monte-carlo/confidence-sequence.js';
import { DEFAULT_USD_AUD_RATE } from '../fx/fx-long-run.js';
import { lastFullYear } from '../spending/terminal-shortfall.js';

/**
 * Spending over time across Monte Carlo paths (design 140).
 *
 * Every MC path's yearly samples carry LIFETIME real consumption so far
 * (`timeSeries[].consumption`, from `AccumulateConsumptionReducer`). That reading is free at
 * default telemetry. Differencing it gives what the household spent in each year. This module
 * holds the shared definitions built on that series:
 * - the full-year window
 * - the per-year bands
 * - each path's spending quality
 * - the certainty-equivalent (CE) score
 *
 * The panel, the CLI and any study then report one quantity.
 *
 * Units: every amount here is ANNUAL real base-year USD, in the consumption convention:
 * AUD at the base-year anchor rate, deflated by the residence index (design 140 §3). Never put
 * it on one axis with the spending cube, which converts at spot and deflates by the US index.
 * CRRA is scale-invariant, so a CE computed on annual amounts is exactly 12 times the CE of
 * the same path in monthly amounts, provided the clamp is scaled the same way. A caller that
 * shows "per month" divides by 12 at the end.
 */

/** Spending is clamped here before utility, so a broke year cannot send u to −∞: $1,000/mo. */
export const CE_SUBSISTENCE_ANNUAL = 12_000;

/**
 * Slack before a year counts as below the essential floor: 0.5%. The floor is read at the
 * year-end boundary, while the year's spend accrued over twelve months. A floor that is only
 * re-indexed once a year can therefore sit a hair off the spend that met it exactly. That is
 * an artefact of the sampling, not a missed meal.
 */
export const FLOOR_TOLERANCE = 0.005;

/** The γ values the panel offers beside the scenario's own `crraGamma` (design 140 §9 Q1). */
export const CE_GAMMA_CHOICES = [1, 2, 3, 5];

/** The scenario's `crraGamma` default (the toolsets' `p.crraGamma ?? 1.5`). */
export const DEFAULT_CRRA_GAMMA = 1.5;

/** The spending strategies that move spending with the portfolio, where OOF stops measuring plan quality (§1). */
export const ADAPTIVE_SPENDING_STRATEGIES = ['GUARDRAIL', 'AMORTIZED', 'REGIME_AWARE', 'PERCENT_OF_WEALTH'];

/**
 * Real spending per calendar year from a path's yearly samples. Each sample carries
 * lifetime real consumption up to that year's boundary, so year t's spending is the
 * difference from the previous sample. The first year is the (often partial) stretch
 * from simStart; see `fullYearWindow`. Rounded to whole base-year dollars. The entries sum
 * to the path's final `cumulativeConsumption`.
 * @param {Array<{consumption?: number}>} timeSeries
 * @returns {number[]}
 */
export function consumptionByYear(timeSeries) {
  const out = []; let prev = 0;
  for (const p of timeSeries ?? []) { const c = p.consumption ?? prev; out.push(Math.round(c - prev)); prev = c; }
  return out;
}

/** The calendar years `consumptionByYear` reports, in order. */
export function consumptionYears(timeSeries) {
  return (timeSeries ?? []).map(p => (p.date instanceof Date ? p.date : new Date(p.date)).getUTCFullYear());
}

/**
 * The full calendar years of a plan (design 140 §3). The window starts at the first year
 * that begins on or after `simStart` and ends at the last year that ends on or before
 * `simEnd`. A mid-year start has a stub first year, and a horizon on 1 January reads a zero
 * year after it. Either would drag the bands and the CE down, so both are dropped.
 *
 * Without dates, for example from a caller that does not know them, the first and last samples
 * are dropped. That is always safe, and costs one real year at most at each end.
 *
 * @param {number[]} years   calendar years, ascending, as `consumptionYears` gives them
 * @param {Date|string|null} simStart
 * @param {Date|string|null} simEnd
 * @returns {{ from: number|null, to: number|null, indices: number[] }}
 */
export function fullYearWindow(years, simStart, simEnd) {
  if (!years?.length) return { from: null, to: null, indices: [] };
  let from, to;
  if (simStart && simEnd) {
    const s = new Date(simStart), e = new Date(simEnd);
    const sy = s.getUTCFullYear();
    from = s.getTime() <= Date.UTC(sy, 0, 1) ? sy : sy + 1;
    to   = lastFullYear(e);   // the cut #819's excused shortfall uses too
  } else {
    from = years[0] + 1;
    to   = years[years.length - 1] - 1;
  }
  const indices = [];
  years.forEach((y, i) => { if (y >= from && y <= to) indices.push(i); });
  return { from, to, indices };
}

/**
 * Each path's real spending per full year, from the runner's runs. Paths without a
 * consumption reading (a lever-grid cell's runs carry no series) are skipped. Null when no path
 * has one.
 *
 * Each path also carries:
 * - `floor`: the essential floor per year, as an annual amount (12 × the year-end
 *   `essentialReal`; phase 2). Null for a year, or a whole path, recorded before the sampler
 *   read the floor.
 * - `living`: the LIVING category alone, in the same consumption convention, from the
 *   spending cube (phase 3). Null without *Record spending*. A spending cut is measured on
 *   it when present, because `spend` also moves with one-off costs and repairs.
 *
 * `scale(run)` multiplies a path's spend, floor and living by a per-path factor. MC Results
 * uses it to show base-year AUD: each path's own anchor rate (`anchorUsdAudOf`). That stays in
 * the consumption convention, which converts AUD at that same anchor.
 *
 * @param {Array<{seed?: number, scenarioFailed?: boolean, outOfFundsDate?: Date|null, timeSeries?: Array}>} runs
 * @param {{ simStart?: Date|string, simEnd?: Date|string }|null} [window]
 * @param {{ scale?: (run: object) => number }} [opts]
 * @returns {{ years: number[], from: number, to: number, hasFloor: boolean, hasLiving: boolean,
 *   paths: Array<{ seed, failed, outOfFundsDate, run, spend: number[], floor: Array<number|null>, living: Array<number>|null }> }|null}
 */
export function spendingSeriesFromRuns(runs, window = null, { scale = null } = {}) {
  const withSeries = (runs ?? []).filter(r => r?.timeSeries?.length && r.timeSeries.some(p => p.consumption != null));
  if (!withSeries.length) return null;
  // The longest series names the years: every path is sampled on the same boundaries.
  const longest = withSeries.reduce((a, r) => (r.timeSeries.length > a.timeSeries.length ? r : a));
  const allYears = consumptionYears(longest.timeSeries);
  const w = fullYearWindow(allYears, window?.simStart ?? null, window?.simEnd ?? null);
  if (!w.indices.length) return null;
  const years = w.indices.map(i => allYears[i]);
  const paths = withSeries.map((r) => {
    const byYear = new Map();
    const floorByYear = new Map();
    const ys = consumptionYears(r.timeSeries);
    consumptionByYear(r.timeSeries).forEach((v, i) => byYear.set(ys[i], v));
    // A year of death: deaths by its end exceed deaths by the end of the year before.
    const deathYears = new Set();
    r.timeSeries.forEach((p, i) => {
      if (typeof p.essentialReal === 'number' && Number.isFinite(p.essentialReal)) floorByYear.set(ys[i], p.essentialReal * 12);
      const prev = i > 0 ? r.timeSeries[i - 1].deaths : 0;
      if (Number.isFinite(p.deaths) && p.deaths > (prev ?? 0)) deathYears.add(ys[i]);
    });
    const recordsDeaths = r.timeSeries.some(p => Number.isFinite(p.deaths));
    const k = scale ? scale(r) : 1;
    const by = (v) => (v == null ? null : v * k);
    const living = livingSeries(r, years);
    return {
      seed: r.seed ?? null,
      failed: !!r.scenarioFailed,
      outOfFundsDate: r.outOfFundsDate ?? null,
      run: r,
      spend: years.map(y => by(byYear.get(y) ?? null)),
      floor: years.map(y => by(floorByYear.get(y) ?? null)),
      living: living ? living.map(by) : null,
      // Indices into `years` of the years a death happened in; null when the sampler did not
      // record deaths (an older run), so a cut there is read as before.
      deathIdx: recordsDeaths ? years.flatMap((y, t) => (deathYears.has(y) ? [t] : [])) : null,
    };
  });
  const hasFloor = paths.some(p => p.floor.some(f => f != null));
  const hasLiving = paths.some(p => p.living != null);
  const hasDeaths = paths.length > 0 && paths.every(p => p.deathIdx != null);
  return { years, from: w.from, to: w.to, hasFloor, hasLiving, hasDeaths, paths };
}

/** Linear-interpolated percentile of the finite values; null when there are none. */
export function percentileOf(xs, p) {
  const v = (xs ?? []).filter(x => x != null && Number.isFinite(x)).sort((a, b) => a - b);
  if (!v.length) return null;
  const idx = p * (v.length - 1);
  const lo = Math.floor(idx), hi = Math.ceil(idx);
  return lo === hi ? v[lo] : v[lo] + (v[hi] - v[lo]) * (idx - lo);
}

/**
 * Per-year percentiles of spending across paths. They are MARGINAL: the P10 in one year and
 * the P10 in the next come from different paths, so the bands are never stacked (§4.1).
 *
 * @param {Array<{spend: number[]}>} paths
 * @param {{ ps?: number[] }} [opts]
 * @returns {Object<number, Array<number|null>>}  p → value per year
 */
export function spendBands(paths, { ps = [0.1, 0.5, 0.9] } = {}) {
  const out = Object.fromEntries(ps.map(p => [p, []]));
  const n = Math.max(0, ...(paths ?? []).map(p => p.spend.length));
  for (let t = 0; t < n; t++) {
    const col = paths.map(p => p.spend[t]);
    for (const p of ps) out[p].push(percentileOf(col, p));
  }
  return out;
}

/**
 * The floor line: the median essential floor across paths, per year. The floor differs by
 * path after a death trims it for the survivor, so this is a reference line, not a
 * threshold. The below-floor count uses each path's own floor.
 *
 * @param {Array<{floor?: Array<number|null>}>} paths
 * @returns {Array<number|null>}
 */
export function floorLine(paths) {
  const n = Math.max(0, ...(paths ?? []).map(p => p.floor?.length ?? 0));
  const out = [];
  for (let t = 0; t < n; t++) out.push(percentileOf(paths.map(p => p.floor?.[t]), 0.5));
  return out;
}

/**
 * Years in which a path spent less than its own essential floor, less `FLOOR_TOLERANCE`.
 * The floor is the path's own, so a survivor's trimmed floor already counts.
 *
 * @param {Array<number|null>} spend
 * @param {Array<number|null>} floor
 * @returns {{ below: number, years: number }}  `years` counts only years with both readings
 */
export function yearsBelowFloor(spend, floor) {
  let below = 0, years = 0;
  for (let t = 0; t < (spend?.length ?? 0); t++) {
    const c = spend[t], f = floor?.[t];
    if (c == null || f == null || !Number.isFinite(c) || !Number.isFinite(f)) continue;
    years++;
    if (c < f * (1 - FLOOR_TOLERANCE)) below++;
  }
  return { below, years };
}

/** CRRA utility: ln c at γ = 1, else c^(1−γ)/(1−γ). */
export function crraUtility(c, gamma) {
  return gamma === 1 ? Math.log(c) : Math.pow(c, 1 - gamma) / (1 - gamma);
}

/** The spending level whose utility is `v`: the inverse of `crraUtility`. */
export function crraInverse(v, gamma) {
  return gamma === 1 ? Math.exp(v) : Math.pow((1 - gamma) * v, 1 / (1 - gamma));
}

/** Mean clamped utility of one path's years; null for an empty path. */
function pathMeanUtility(spend, gamma, subsistence) {
  let sum = 0, n = 0;
  for (const c of spend) {
    if (c == null || !Number.isFinite(c)) continue;
    sum += crraUtility(Math.max(c, subsistence), gamma); n++;
  }
  return n ? sum / n : null;
}

/**
 * The certainty-equivalent spending of a set of paths. This is the steady real spend for life
 * that is as good as the whole distribution, at risk aversion γ:
 *   per path i:   U_i = mean_t u(max(c_it, subsistence))
 *   across paths: CE  = u⁻¹(mean_i U_i)
 * It rewards a higher typical spend, and it penalizes bad worlds and uneven years more as γ
 * rises. Time-additive CRRA ties those two penalties to one γ. Wealth left at the end scores
 * nothing; the spend-vs-estate scatter shows it separately.
 *
 * @param {number[][]} spends  each path's annual spend over the window
 * @param {{ gamma?: number, subsistence?: number }} [opts]
 * @returns {number|null}  annual
 */
export function ceSpending(spends, { gamma = DEFAULT_CRRA_GAMMA, subsistence = CE_SUBSISTENCE_ANNUAL } = {}) {
  let sum = 0, n = 0;
  for (const s of spends ?? []) {
    const u = pathMeanUtility(s, gamma, subsistence);
    if (u == null) continue;
    sum += u; n++;
  }
  return n ? crraInverse(sum / n, gamma) : null;
}

/**
 * The deepest cut on a series: the largest fall from an earlier high, as a share of that high
 * (peak to trough). A rule that cuts 10% a year for three years cut about 27%, not 10%. A
 * year-over-year measure would say 10% and miss it. 0 when the series never falls below an
 * earlier year.
 *
 * @param {Array<number|null>} series
 * @returns {number|null}  null for an empty series
 */
export function deepestCutOf(series) {
  const v = (series ?? []).filter(c => c != null && Number.isFinite(c));
  if (!v.length) return null;
  let peak = v[0], cut = 0;
  for (const c of v) {
    if (c > peak) peak = c;
    else if (peak > 0) cut = Math.max(cut, (peak - c) / peak);
  }
  return cut;
}

/**
 * The deepest cut with each year of a death set aside (design 140, owner 3 Dec). The survivor
 * trim is a modelled fall in need, not a cut the household lived through, so the cut is
 * measured peak to trough within each stretch between deaths and the largest is kept. The
 * year of the death itself is part couple and part survivor, so it belongs to neither side.
 *
 * @param {Array<number|null>} series  aligned with the window's years
 * @param {number[]|null} deathIdx
 */
export function deepestCutAcrossDeaths(series, deathIdx) {
  if (!deathIdx?.length) return deepestCutOf(series);
  const cuts = [];
  let start = 0;
  for (const d of [...deathIdx, series.length]) {
    const seg = series.slice(start, d);
    if (seg.some(v => v != null)) cuts.push(deepestCutOf(seg));
    start = d + 1;
  }
  return cuts.length ? Math.max(...cuts) : null;
}

/**
 * The survivor step on one path: the fall from the last full year before its first death in
 * the window to the first full year after, as a share of the year before. Null without such a
 * death, or with no year on either side. It also holds whatever the spending rule did across
 * those two years, so it reads as "how much lower a survivor's spending sat", not as the
 * trim multipliers alone.
 *
 * @param {Array<number|null>} series
 * @param {number[]|null} deathIdx
 */
export function survivorStepOf(series, deathIdx) {
  const d = deathIdx?.[0];
  if (d == null || d < 1 || d + 1 >= series.length) return null;
  const before = series[d - 1], after = series[d + 1];
  if (!(before > 0) || after == null) return null;
  return (before - after) / before;
}

/**
 * One path's spending quality over the window:
 * - `mean`: its mean annual spend
 * - `worst`: its worst full year
 * - `deepestCut`: the deepest cut of the `cutSeries` if given (living spend alone), else of the
 *   spend; with `deathIdx`, measured within each side of a death (`deepestCutAcrossDeaths`)
 * - `survivorStep`: `survivorStepOf` that same series, when `deathIdx` is given
 * - `lifetime`: the sum of its years
 * - `ce`: its own certainty equivalent (§4.4's scatter, §4.5's Leanest spending)
 *
 * @param {number[]} spend
 * @param {{ gamma?: number, subsistence?: number, cutSeries?: Array<number|null>|null }} [opts]
 */
export function pathSpendingQuality(spend, { gamma = DEFAULT_CRRA_GAMMA, subsistence = CE_SUBSISTENCE_ANNUAL, cutSeries = null, deathIdx = null } = {}) {
  const v = (spend ?? []).filter(c => c != null && Number.isFinite(c));
  if (!v.length) return { mean: null, worst: null, deepestCut: null, survivorStep: null, lifetime: null, ce: null };
  const cutOn = cutSeries ?? spend;
  const lifetime = v.reduce((a, b) => a + b, 0);
  const u = pathMeanUtility(v, gamma, subsistence);
  return {
    mean: lifetime / v.length,
    worst: Math.min(...v),
    deepestCut: deathIdx ? deepestCutAcrossDeaths(cutOn, deathIdx) : deepestCutOf(cutOn),
    survivorStep: deathIdx ? survivorStepOf(cutOn, deathIdx) : null,
    lifetime,
    ce: u == null ? null : crraInverse(u, gamma),
  };
}

/**
 * The badge figures of design 140 §4.3, over a `spendingSeriesFromRuns` result. All are
 * annual. "Short before final year" counts paths that ran out of funds before 1 January of
 * the last full year. That is the failure rate without the end-of-plan artefact of #819.
 *
 * @param {{ paths: Array<{spend: number[], failed: boolean, outOfFundsDate: Date|null}>, to: number }} series
 * @param {{ gamma?: number, subsistence?: number }} [opts]
 */
export function spendingQualitySummary(series, { gamma = DEFAULT_CRRA_GAMMA, subsistence = CE_SUBSISTENCE_ANNUAL } = {}) {
  const paths = series?.paths ?? [];
  // The cut is read on living spend alone when every path has it (Record spending). Mixing
  // bases across paths would make the percentile a blend of two measures.
  const cutOnLiving = paths.length > 0 && paths.every(p => p.living != null);
  const q = paths.map(p => pathSpendingQuality(p.spend,
    { gamma, subsistence, cutSeries: cutOnLiving ? p.living : null, deathIdx: p.deathIdx ?? null }));
  const steps = q.map(x => x.survivorStep).filter(x => x != null);
  const finalYearStart = series?.to != null ? Date.UTC(series.to, 0, 1) : null;
  const shortEarly = finalYearStart == null ? null : paths.filter(p => {
    if (!p.failed || !p.outOfFundsDate) return false;
    return new Date(p.outOfFundsDate).getTime() < finalYearStart;
  }).length;
  // Path-years below the floor (design 140 §4.3). Null without floor readings, so the panel
  // shows a dash rather than a confident 0%.
  let below = 0, floorYears = 0, pathsBelow = 0;
  for (const p of paths) {
    const b = yearsBelowFloor(p.spend, p.floor);
    below += b.below; floorYears += b.years;
    if (b.below > 0) pathsBelow++;
  }
  return {
    n: paths.length,
    gamma,
    cutBasis: cutOnLiving ? 'living' : 'all',
    pathYearsBelowFloor: floorYears ? below / floorYears : null,
    pathsBelowFloor: floorYears ? pathsBelow / paths.length : null,
    subsistence,
    ce: ceSpending(paths.map(p => p.spend), { gamma, subsistence }),
    floorSpend: percentileOf(q.map(x => x.worst), 0.1),
    typicalSpend: percentileOf(q.map(x => x.mean), 0.5),
    deepestCutP50: percentileOf(q.map(x => x.deepestCut), 0.5),
    deepestCutP90: percentileOf(q.map(x => x.deepestCut), 0.9),
    // Null when the run recorded no deaths; 0 paths when it did and none had one in the window.
    deathsRecorded: !!series?.hasDeaths,
    survivorPaths: series?.hasDeaths && paths.length ? steps.length / paths.length : null,
    survivorStepP50: percentileOf(steps, 0.5),
    shortBeforeFinalYear: shortEarly == null || !paths.length ? null : shortEarly / paths.length,
    perPath: q,
  };
}

/**
 * A paired per-path change smaller than this share of the larger side is a tie. Paired arms on
 * the same seeds give bit-identical spending on worlds a change does not touch; this only
 * absorbs rounding, so it is far tighter than the floor's slack.
 */
export const PAIRED_TIE = 0.001;

/**
 * Spending against a kept baseline on the same worlds (design 140 §4.6), over the seeds both
 * series have, in seed order.
 *
 * - `ce` and `floor`: each arm's CE and floor spend over the shared paths, and the change
 *   (this − baseline). These are point readings: a CE is the inverse of a mean utility and the
 *   floor is a P10, neither a mean of bounded per-path values, so design 138's sequences do
 *   not cover them.
 * - `worstYear` and `pathCe`: the per-world sign of the change in that path's worst full year
 *   and in its own CE. The mean sign, (better − worse) / n, gets design 138's anytime-valid
 *   interval. `settled` = +1 means more worlds improved than got worse, with 95% confidence
 *   however often it is looked at.
 *
 * `sameYears` is false when the two arms' full-year windows differ; a worst year over
 * different years is not like for like, and the panel says so.
 *
 * @param {ReturnType<typeof spendingSeriesFromRuns>} aSeries  the baseline
 * @param {ReturnType<typeof spendingSeriesFromRuns>} bSeries  this run
 * @param {{ gamma?: number, subsistence?: number, tie?: number }} [opts]
 */
export function pairedSpendingDeltas(aSeries, bSeries,
  { gamma = DEFAULT_CRRA_GAMMA, subsistence = CE_SUBSISTENCE_ANNUAL, tie = PAIRED_TIE } = {}) {
  const byA = new Map((aSeries?.paths ?? []).map(p => [p.seed, p]));
  const shared = (bSeries?.paths ?? []).filter(p => byA.has(p.seed)).sort((x, y) => x.seed - y.seed);
  const aPaths = shared.map(p => byA.get(p.seed));
  const sign = (a, b) => {
    if (a == null || b == null) return null;
    const d = b - a;
    return Math.abs(d) <= tie * Math.max(Math.abs(a), Math.abs(b)) ? 0 : Math.sign(d);
  };
  const counts = (signs) => ({
    better: signs.filter(x => x > 0).length,
    worse:  signs.filter(x => x < 0).length,
    ties:   signs.filter(x => x === 0).length,
    ...signedMeanSequence(signs),
  });
  const worst = [], own = [];
  for (let i = 0; i < shared.length; i++) {
    const qa = pathSpendingQuality(aPaths[i].spend, { gamma, subsistence });
    const qb = pathSpendingQuality(shared[i].spend, { gamma, subsistence });
    const w = sign(qa.worst, qb.worst);
    const c = sign(qa.ce, qb.ce);
    if (w != null) worst.push(w);
    if (c != null) own.push(c);
  }
  const qa = spendingQualitySummary({ ...aSeries, paths: aPaths }, { gamma, subsistence });
  const qb = spendingQualitySummary({ ...bSeries, paths: shared }, { gamma, subsistence });
  const delta = (a, b) => (a == null || b == null ? null : b - a);
  const ay = aSeries?.years ?? [], by = bSeries?.years ?? [];
  return {
    n: shared.length,
    gamma,
    sameYears: ay.length === by.length && ay.every((y, i) => y === by[i]),
    ce:    { a: qa.ce,         b: qb.ce,         delta: delta(qa.ce, qb.ce) },
    floor: { a: qa.floorSpend, b: qb.floorSpend, delta: delta(qa.floorSpend, qb.floorSpend) },
    worstYear: counts(worst),
    pathCe:    counts(own),
  };
}

/**
 * The anchor AUD-per-USD rate a path's consumption was converted at: its own
 * `exchangeRateUsdToAud` where the path carries one, else `fallback` (the batch's base value),
 * else the framework default (today's rate). Monte Carlo draws the long-run rate, not this one
 * (design 141 §7), but an older batch's paths may carry their own. Multiplying the path's base-year USD by it gives base-year
 * AUD exactly: the consumption reducer divided by that same rate.
 *
 * @param {{ params?: object }} run
 * @param {number|null} [fallback]
 */
export function anchorUsdAudOf(run, fallback = null) {
  const v = run?.params?.exchangeRateUsdToAud ?? fallback;
  return Number.isFinite(v) && v > 0 ? v : DEFAULT_USD_AUD_RATE;
}

/** True when any active strategy moves spending with the portfolio (§9 Q3's pointer). */
export function isAdaptiveSpending(strategies) {
  const list = Array.isArray(strategies) ? strategies : strategies ? [strategies] : [];
  return list.some(s => ADAPTIVE_SPENDING_STRATEGIES.includes(s));
}

// ─── Phase 3: the spending cube per year (Record spending) ─────────────────────

/** The measures a cube-backed fan can show besides Living, in chip order. */
export const CUBE_MEASURE = Object.freeze({ TOTAL: 'TOTAL', TAX: 'TAX' });

const TAX_KEYS = new Set(['TAX_US_FEDERAL', 'TAX_US_STATE', 'TAX_AU']);

/** A run's cube series `field` (an array on `byYearReal.years`), re-indexed onto `years`. */
function onYears(byYearReal, arr, years) {
  if (!byYearReal?.years?.length || !Array.isArray(arr)) return null;
  const at = new Map(byYearReal.years.map((y, i) => [y, arr[i]]));
  return years.map(y => at.get(y) ?? 0);
}

/** The LIVING consumption-convention series of one run on `years`, or null without a cube. */
function livingSeries(run, years) {
  const b = run?.spending?.byYearReal;
  return b ? onYears(b, b.livingConsumption, years) : null;
}

/**
 * Each path's per-year cube measures over the full-year window (design 140 §4.1/§4.2). Every
 * value is the USD-cost convention (spot FX, US index), so it never shares an axis with Living
 * (§3). Null when no run carries `spending.byYearReal`.
 *
 * Measures: `TOTAL` (all tier-1 cost), `TAX` (the three tax categories), and each non-tax
 * category that moved money on some path. The composition stacks the non-tax categories and
 * TAX, which sum to TOTAL.
 *
 * @param {Array<object>} runs
 * @param {{ simStart?: Date|string, simEnd?: Date|string }|null} [window]
 * @returns {{ years: number[], measures: string[], categories: string[], paths: Array<{ seed, failed, values: Object<string, number[]> }> }|null}
 */
export function cubeSeriesFromRuns(runs, window = null) {
  const withCube = (runs ?? []).filter(r => r?.spending?.byYearReal?.years?.length);
  if (!withCube.length) return null;
  const allYears = [...new Set(withCube.flatMap(r => r.spending.byYearReal.years))].sort((a, b) => a - b);
  const w = fullYearWindow(allYears, window?.simStart ?? null, window?.simEnd ?? null);
  if (!w.indices.length) return null;
  const years = w.indices.map(i => allYears[i]);
  const lifetime = new Map();
  const paths = withCube.map((r) => {
    const b = r.spending.byYearReal;
    const values = {
      [CUBE_MEASURE.TOTAL]: onYears(b, b.total, years),
      [CUBE_MEASURE.TAX]:   onYears(b, b.tax, years),
    };
    for (const [cat, arr] of Object.entries(b.categories ?? {})) {
      if (TAX_KEYS.has(cat)) continue;
      values[cat] = onYears(b, arr, years);
      lifetime.set(cat, (lifetime.get(cat) ?? 0) + values[cat].reduce((a, v) => a + v, 0));
    }
    return { seed: r.seed ?? null, failed: !!r.scenarioFailed, values };
  });
  const categories = [...lifetime].filter(([, v]) => v > 0).sort((a, b) => b[1] - a[1]).map(([k]) => k);
  // A path that never fired a category holds a real zero there, not a gap.
  for (const p of paths) for (const c of categories) p.values[c] ??= years.map(() => 0);
  return { years, measures: [CUBE_MEASURE.TOTAL, CUBE_MEASURE.TAX, ...categories], categories, paths };
}

/**
 * The composition (design 140 §4.2): the MEAN of each category per year, over the paths
 * `filter` keeps. Means add up and percentiles do not, so this is the one stacked view that
 * is honest about what the cost is made of. The layers are the non-tax categories plus TAX,
 * and they sum to the mean TOTAL.
 *
 * @param {ReturnType<typeof cubeSeriesFromRuns>} cs
 * @param {{ filter?: (path) => boolean }} [opts]
 * @returns {{ layers: string[], means: Object<string, number[]>, n: number }}
 */
export function meanComposition(cs, { filter = () => true } = {}) {
  const kept = (cs?.paths ?? []).filter(filter);
  const layers = [...(cs?.categories ?? []), CUBE_MEASURE.TAX];
  const means = {};
  for (const k of layers) {
    means[k] = (cs?.years ?? []).map((_, t) => (kept.length
      ? kept.reduce((a, p) => a + (p.values[k]?.[t] ?? 0), 0) / kept.length
      : null));
  }
  return { layers, means, n: kept.length };
}


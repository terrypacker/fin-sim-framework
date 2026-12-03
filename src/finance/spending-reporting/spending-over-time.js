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
export const ADAPTIVE_SPENDING_STRATEGIES = ['GUARDRAIL', 'AMORTIZED', 'REGIME_AWARE'];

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
    to   = e.getUTCFullYear() - 1;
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
 * @param {Array<{seed?: number, scenarioFailed?: boolean, outOfFundsDate?: Date|null, timeSeries?: Array}>} runs
 * @param {{ simStart?: Date|string, simEnd?: Date|string }|null} [window]
 * Each path also carries `floor`: the essential floor per year, as an annual amount (12 × the
 * year-end `essentialReal`; design 140 phase 2). It is null for a year, or a whole path,
 * recorded before the sampler read the floor.
 *
 * @returns {{ years: number[], from: number, to: number, hasFloor: boolean, paths: Array<{ seed, failed, outOfFundsDate, run, spend: number[], floor: Array<number|null> }> }|null}
 */
export function spendingSeriesFromRuns(runs, window = null) {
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
    r.timeSeries.forEach((p, i) => {
      if (typeof p.essentialReal === 'number' && Number.isFinite(p.essentialReal)) floorByYear.set(ys[i], p.essentialReal * 12);
    });
    return {
      seed: r.seed ?? null,
      failed: !!r.scenarioFailed,
      outOfFundsDate: r.outOfFundsDate ?? null,
      run: r,
      spend: years.map(y => byYear.get(y) ?? null),
      floor: years.map(y => floorByYear.get(y) ?? null),
    };
  });
  const hasFloor = paths.some(p => p.floor.some(f => f != null));
  return { years, from: w.from, to: w.to, hasFloor, paths };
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
 * One path's spending quality over the window:
 * - `mean`: its mean annual spend
 * - `worst`: its worst full year
 * - `deepestCut`: the largest year-over-year fall, as a share of the year before; 0 if it never fell
 * - `lifetime`: the sum of its years
 * - `ce`: its own certainty equivalent (§4.4's scatter, §4.5's Leanest spending)
 *
 * @param {number[]} spend
 * @param {{ gamma?: number, subsistence?: number }} [opts]
 */
export function pathSpendingQuality(spend, { gamma = DEFAULT_CRRA_GAMMA, subsistence = CE_SUBSISTENCE_ANNUAL } = {}) {
  const v = (spend ?? []).filter(c => c != null && Number.isFinite(c));
  if (!v.length) return { mean: null, worst: null, deepestCut: null, lifetime: null, ce: null };
  const lifetime = v.reduce((a, b) => a + b, 0);
  let deepestCut = 0;
  for (let t = 1; t < v.length; t++) {
    if (v[t - 1] > 0) deepestCut = Math.max(deepestCut, (v[t - 1] - v[t]) / v[t - 1]);
  }
  const u = pathMeanUtility(v, gamma, subsistence);
  return {
    mean: lifetime / v.length,
    worst: Math.min(...v),
    deepestCut,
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
  const q = paths.map(p => pathSpendingQuality(p.spend, { gamma, subsistence }));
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
    pathYearsBelowFloor: floorYears ? below / floorYears : null,
    pathsBelowFloor: floorYears ? pathsBelow / paths.length : null,
    subsistence,
    ce: ceSpending(paths.map(p => p.spend), { gamma, subsistence }),
    floorSpend: percentileOf(q.map(x => x.worst), 0.1),
    typicalSpend: percentileOf(q.map(x => x.mean), 0.5),
    deepestCutP50: percentileOf(q.map(x => x.deepestCut), 0.5),
    deepestCutP90: percentileOf(q.map(x => x.deepestCut), 0.9),
    shortBeforeFinalYear: shortEarly == null || !paths.length ? null : shortEarly / paths.length,
    perPath: q,
  };
}

/** True when any active strategy moves spending with the portfolio (§9 Q3's pointer). */
export function isAdaptiveSpending(strategies) {
  const list = Array.isArray(strategies) ? strategies : strategies ? [strategies] : [];
  return list.some(s => ADAPTIVE_SPENDING_STRATEGIES.includes(s));
}

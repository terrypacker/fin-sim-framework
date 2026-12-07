/*
 * Copyright (c) 2026 Terry Packer.
 *
 * Licensed under the Apache License, Version 2.0 (the "License");
 * you may not use this file except in compliance with the License.
 * You may obtain a copy of the License at
 *
 *     http://www.apache.org/licenses/LICENSE-2.0
 */

import { Reducer, PRIORITY }                    from '../../simulation-framework/reducers.js';
import { MARKET_GROWTH_PARAMS, CAPE_FIT }      from './market-returns.js';
import { DEFAULT_EQUITY_BETA }                 from './rate-keys.js';
import { expectedMeanInflationFor }          from './starting-rates.js';

/**
 * equity-anchor.js — each equity market's anchor as a near-term and a long-run value
 * (design 141 §4).
 *
 * A market's anchor (its expected total return, the centre the stochastic path re-centres
 * on) is `near + w(k) · (long − near)` in plan year k. The weight rises linearly across a
 * glide centred on the near-term horizon H:
 *
 *   w(k) = clamp((k − ½ − (H − G/2)) / G, 0, 1)        G = glide years; G = 0 is a step
 *
 * evaluated at the middle of plan year k (year 1 is the calendar year the plan starts in).
 * The glide is symmetric about H, so the near-term value carries exactly H years of weight
 * in total, whatever G is: G only removes the jump.
 *
 *   near  = the sourced 10-year forecast (`FORECAST`), or under `VALUATION` the forecast plus
 *           β × the gap between the CAPE fit and the US forecast (§4.3);
 *   long  = `<market>LongRunReturn`, or when unset the forecast plus the market's sourced
 *           `longRunChange` (phase 1b);
 *   shift = the Monte Carlo draw z (`equityAnchorShift`), split z · s on the near value and
 *           z on the long one (§4.4), with s = `equityAnchorNearShare`.
 *
 * When near equals long in every market, there is no schedule: the anchor is one constant,
 * as before design 141.
 */

export const EQUITY_NEAR_TERM_BASES = Object.freeze(['FORECAST', 'VALUATION']);
export const EQUITY_NEAR_TERM_BASIS_LABELS = Object.freeze({
  FORECAST:  'Forecast: the forecasters\' 10-year figures',
  VALUATION: 'Valuation: the historical CAPE record',
});
export const DEFAULT_EQUITY_NEAR_TERM_YEARS  = 10;
export const DEFAULT_EQUITY_ANCHOR_GLIDE_YEARS = 4;
/** The near-term share of the Monte Carlo shift (§4.4, Q1): the near term is better known. */
export const DEFAULT_EQUITY_ANCHOR_NEAR_SHARE = 2 / 3;

/** The weight on the long-run value in plan year k (1-based). */
export function anchorWeight(k, nearYears, glideYears) {
  if (!(glideYears > 0)) return k > nearYears ? 1 : 0;
  const w = (k - 0.5 - (nearYears - glideYears / 2)) / glideYears;
  return w <= 0 ? 0 : w >= 1 ? 1 : w;
}

/**
 * The real 10-year return the CAPE fit gives at a starting CAPE (default: the sourced one).
 */
export function capeFitReal(cape = CAPE_FIT.startingCape) {
  return CAPE_FIT.intercept + CAPE_FIT.slope * Math.log(cape);
}

/**
 * `VALUATION`'s near-term gap, nominal: the CAPE fit's real return made nominal at the US
 * inflation the model deflates the near-term years by (the anchor, plus the mean of a starting
 * gap's decay over them, design 141 §6), less the US near-term forecast. Each market takes
 * β × this (§4.3, Q2).
 */
export function valuationGap(p) {
  const real = capeFitReal(p.equityStartingCape ?? CAPE_FIT.startingCape);
  const infl = expectedMeanInflationFor(p, 'US', p.equityNearTermYears ?? 10);
  const us   = MARKET_GROWTH_PARAMS[0];
  return (1 + real) * (1 + infl) - 1 - (p[us.key] ?? us.defaultValue);
}

/**
 * Each market's near-term and long-run anchor, Monte Carlo shift included, keyed by market
 * rate key. Without a schedule (every near equals its long) `schedule` is null and `near`
 * is the run's constant anchor, computed exactly as before design 141 (forecast + z).
 *
 * @param {object} p           - scenario parameters
 * @param {Date|number} start  - the plan's start date
 * @returns {{ near: object, schedule: object|null }}
 */
export function equityAnchorPlan(p, start) {
  const z     = p.equityAnchorShift ?? 0;
  const share = p.equityAnchorNearShare ?? DEFAULT_EQUITY_ANCHOR_NEAR_SHARE;
  const gap   = (p.equityNearTermBasis ?? 'FORECAST') === 'VALUATION' ? valuationGap(p) : null;
  const near = {}, long = {};
  let differs = false;
  for (const m of MARKET_GROWTH_PARAMS) {
    const forecast = p[m.key] ?? m.defaultValue;
    const beta     = p.equityReturnBeta?.[m.rateKey] ?? DEFAULT_EQUITY_BETA[m.rateKey];
    near[m.rateKey] = (gap === null ? forecast : forecast + beta * gap) + (share === 1 ? z : z * share);
    long[m.rateKey] = (p[m.longRunKey] ?? forecast + m.longRunChange) + z;
    if (near[m.rateKey] !== long[m.rateKey]) differs = true;
  }
  if (!differs) return { near, schedule: null };
  const startYear = new Date(start).getUTCFullYear();
  const schedule = {
    startYear,
    nearYears:  p.equityNearTermYears    ?? DEFAULT_EQUITY_NEAR_TERM_YEARS,
    glideYears: p.equityAnchorGlideYears ?? DEFAULT_EQUITY_ANCHOR_GLIDE_YEARS,
    near, long,
  };
  return { near: anchorRatesFor(schedule, startYear), schedule };
}

/** Every market's anchor in calendar year `year` under a schedule. */
export function anchorRatesFor(schedule, year) {
  const w = anchorWeight(year - schedule.startYear + 1, schedule.nearYears, schedule.glideYears);
  const out = {};
  for (const [k, n] of Object.entries(schedule.near)) {
    const l = schedule.long[k];
    out[k] = w === 0 ? n : w === 1 ? l : n + w * (l - n);
  }
  return out;
}

/**
 * EquityAnchorReducer — at each period advance, moves every market's `baseGrowthRates`
 * entry to its anchor for the calendar year the advance falls in (design 141 §4.2).
 *
 * Priority PRE_PROCESS + 0.25: after the period advance itself (10), before
 * RegimeApplyReducer (11) copies base to effective, so regimes and the stochastic path
 * stack on the new anchor exactly as they stacked on the old constant one. The US advance is
 * on 1 January, so a plan with a US calendar moves on 1 January; an AU-only plan moves at
 * its 1 July advance.
 *
 * No-op without `state.equityAnchor` (no schedule), and when the year's rates are already
 * in place, so it writes once a year at most.
 */
export class EquityAnchorReducer extends Reducer {
  static type        = 'EquityAnchorReducer';
  static description = 'Moves each equity market\'s baseGrowthRates entry along its near-term to long-run glide at each period advance (design 141 §4.2).';

  constructor() {
    super('Equity Anchor', PRIORITY.PRE_PROCESS + 0.25);
    this.reducedActionTypes = ['US_PERIOD_ADVANCE', 'AU_PERIOD_ADVANCE'];
  }

  reduce(state, action, currentDate) {
    const schedule = state.equityAnchor;
    if (!schedule) return this.newState(state);
    const when  = currentDate ?? action?.date;
    if (when == null) return this.newState(state);
    const rates = anchorRatesFor(schedule, new Date(when).getUTCFullYear());
    const base  = state.baseGrowthRates ?? {};
    if (Object.entries(rates).every(([k, v]) => base[k] === v)) return this.newState(state);
    return this.newState(state, { baseGrowthRates: { ...base, ...rates } });
  }
}

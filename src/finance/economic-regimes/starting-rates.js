/*
 * Copyright (c) 2026 Terry Packer.
 *
 * Licensed under the Apache License, Version 2.0 (the "License");
 * you may not use this file except in compliance with the License.
 * You may obtain a copy of the License at
 *
 *     http://www.apache.org/licenses/LICENSE-2.0
 */

import { Reducer, PRIORITY }      from '../../simulation-framework/reducers.js';
import { RATE_KEYS }              from './rate-keys.js';
import { inflationProcessConfig } from './inflation-tick-handler.js';
import { DEFAULT_INFLATION_ANCHOR } from './market-returns.js';

/**
 * starting-rates.js — bond yields and cash rates that start away from their long-run level
 * and revert to it (design 141 §5, phase 2).
 *
 * Each rate's level parameter is its LONG-RUN value. A start parameter (null ⇒ the level)
 * gives where it is today. The gap decays as
 *
 *   dev(t) = (start − level) · e^(−k·t)          t = years since the plan's start
 *
 * with k = `yieldCurveReversionSpeed`, the stochastic curve's own pull-back speed. For the
 * fixed-income level that is exactly the stochastic curve's expected path: an
 * Ornstein-Uhlenbeck walk started at x₀ is x₀·e^(−kt) plus the same mean-0 walk started at 0.
 * So the deterministic decay here and the curve's existing mean-0 deviation simply add, and
 * the stochastic curve, its joint-history mode and the stock–bond correlation are untouched.
 *
 * Cash (Q4, owner's decision 7 Dec 2026) gets its own pair on the policy rate (`PRIME_*`),
 * decaying at the same speed, because the forecasters' cash term structure is policy
 * normalisation, not inflation. In "follows inflation" mode (design 104) the inflation
 * response stacks on top, and its floor still applies.
 *
 * Inflation (design 141 §6, phase 3; owner's decisions 7 Dec 2026) gets the same pair: the
 * inflation-rate param is the long-run anchor, `<us|au>InflationStartRate` today's CPI. Its gap
 * decays at the inflation process's own autocorrelation, ρ(t) = w·e^(−k_g·t) + (1 − w)·e^(−k·t)
 * (the slow global factor and the country's own, design 103 §10): the expected path of the
 * latent, and the decay the TIPS forecast already gives a gap the stochastic path does not
 * carry (design 125). It is a separate fold, like the rates: the stochastic path, joint mode's
 * replayed surprises (Q5) and the floor add on top, while the prime link (prime has its own
 * start) and joint mode's equity pass-through (the equity anchors are already nominal) read
 * only the stochastic deviation, so neither counts the start a second time.
 *
 * Inflation is credited BACKWARD: each period advance compounds the period that just ended at
 * the effective rate. So the inflation fold is the deviation's MEAN over the year before the
 * fold (from the plan's start at the earliest), not its value at that instant, which would
 * credit the first year near its end-of-year level.
 *
 * Each start defaults to today's rate. A plan that sets every start to null (or to its level)
 * has no `startingRates` state and no reducer, and runs as before design 141 phase 2.
 */

/** Each start param, the level param it reverts to, and the rate key both live on. */
export const STARTING_RATE_PARAMS = Object.freeze([
  // Defaults: today's rates (docs/market-returns/SOURCES.md, "Starting rates").
  { key: 'usFixedIncomeStartRate', levelKey: 'fixedIncomeInterestRate',   rateKey: RATE_KEYS.FIXED_INCOME_US,
    label: 'US Fixed Income Rate (today)',  country: 'US', kind: 'FIXED_INCOME',
    defaultValue: 0.0492, asOf: 'the US 5-year Treasury, 3 Dec 2026' },
  { key: 'auFixedIncomeStartRate', levelKey: 'auFixedIncomeInterestRate', rateKey: RATE_KEYS.FIXED_INCOME_AU,
    label: 'AU Fixed Income Rate (today)',  country: 'AU', kind: 'FIXED_INCOME',
    defaultValue: 0.0459, asOf: 'the AU 5-year government bond, 2 Dec 2026' },
  { key: 'usPrimeStartRate',       levelKey: 'usPrimeRate',               rateKey: RATE_KEYS.PRIME_US,
    label: 'US Prime Rate (today)',          country: 'US', kind: 'PRIME',
    defaultValue: 0.03875, asOf: 'the middle of the Fed funds target range, 3.75–4.00%, 6 Dec 2026' },
  { key: 'auPrimeStartRate',       levelKey: 'auPrimeRate',               rateKey: RATE_KEYS.PRIME_AU,
    label: 'AU Prime Rate (today)',          country: 'AU', kind: 'PRIME',
    defaultValue: 0.0485, asOf: 'the RBA cash rate target, set 4 Nov 2026' },
].map(Object.freeze));

/** Each inflation start param (design 141 §6). Defaults: today's CPI (SOURCES.md, "Inflation"). */
export const STARTING_INFLATION_PARAMS = Object.freeze([
  { key: 'usInflationStartRate', country: 'US', label: 'US Inflation Rate (today)',
    defaultValue: 0.0374, asOf: 'US CPI-U, the 12 months to September 2026' },
  { key: 'auInflationStartRate', country: 'AU', label: 'AU Inflation Rate (today)',
    defaultValue: 0.039,  asOf: 'AU CPI, the year to the September 2026 quarter' },
].map(Object.freeze));

/** Every design 141 start param, rates and inflation: one list for the harness and the gate. */
export const ALL_STARTING_PARAMS = Object.freeze([...STARTING_RATE_PARAMS, ...STARTING_INFLATION_PARAMS]);

/** The start param's value: an explicit null means no start, so the key-present check matters. */
const startOf = (p, r) => (r.key in p ? p[r.key] : r.defaultValue);

/** Whether any start is set: the reducer is registered from this, before the levels are known. */
export function anyStartingParam(p = {}) {
  return ALL_STARTING_PARAMS.some(r => startOf(p, r) != null);
}

export const DEFAULT_RATE_REVERSION_SPEED = 0.3;

const YEAR_MS = 365.25 * 24 * 3600 * 1000;

/**
 * The starting deviations, or null when there are none.
 *
 * @param {object} p                   - scenario parameters
 * @param {object} baseInterestRates   - the seeded base map (levels on their rate keys)
 * @param {Date|number} start          - the plan's start date
 * @param {object} [baseInflationRates] - the long-run inflation anchor per country
 * @returns {{ startMs: number, speed: number, dev: object, inflation?: object }|null}
 */
export function startingRatesPlan(p, baseInterestRates, start, baseInflationRates = null) {
  const dev = {};
  for (const r of STARTING_RATE_PARAMS) {
    const s = startOf(p, r);
    const level = baseInterestRates?.[r.rateKey];
    if (s == null || level == null || s === level) continue;
    dev[r.rateKey] = s - level;
  }
  const inflation = startingInflationPlan(p, baseInflationRates);
  if (Object.keys(dev).length === 0 && !inflation) return null;
  return {
    startMs: new Date(start).getTime(),
    speed:   p.yieldCurveReversionSpeed ?? DEFAULT_RATE_REVERSION_SPEED,
    dev,
    ...(inflation ? { inflation } : {}),
  };
}

/**
 * Inflation's starting gaps and the decay that carries them home, or null when there are none.
 * The speeds and the global share are the inflation process's own (`inflationProcessConfig`),
 * read whether or not the stochastic path is on: they describe how inflation reverts, and a
 * deterministic run reverts the same way.
 */
function startingInflationPlan(p, anchors) {
  const dev = {};
  for (const r of STARTING_INFLATION_PARAMS) {
    const s = startOf(p, r);
    const a = anchors?.[r.country];
    if (s == null || a == null || s === a) continue;
    dev[r.country] = s - a;
  }
  if (Object.keys(dev).length === 0) return null;
  const cfg = inflationProcessConfig(p);
  const w   = Math.min(1, Math.max(0, cfg.model === 'HISTORICAL_JOINT' ? cfg.globalShareJoint : cfg.globalShare));
  const k   = {};
  for (const cc of Object.keys(dev)) k[cc] = cfg.reversionSpeed[cc];
  return { dev, w, kg: cfg.globalReversionSpeed, k };
}

/** The mean of e^(−k·s) over s in [a, b] (years); its value at b when the span is empty. */
function meanDecay(k, a, b) {
  if (!(b > a)) return Math.exp(-k * b);
  if (k === 0) return 1;
  return (Math.exp(-k * a) - Math.exp(-k * b)) / (k * (b - a));
}

/**
 * Each country's inflation deviation for the year that ends at `atMs`: the mean of
 * d·ρ(s) over that year, clipped at the plan's start. At the start itself it is d.
 *
 * @param {object} plan  startingRatesPlan's result
 * @param {number} atMs
 * @returns {object} country → deviation (empty without an inflation start)
 */
export function startingInflationAt(plan, atMs) {
  const inf = plan?.inflation;
  if (!inf) return {};
  const b = Math.max(0, (atMs - plan.startMs) / YEAR_MS);
  const a = Math.max(0, b - 1);
  const out = {};
  for (const [cc, d] of Object.entries(inf.dev)) {
    out[cc] = d * (inf.w * meanDecay(inf.kg, a, b) + (1 - inf.w) * meanDecay(inf.k[cc], a, b));
  }
  return out;
}

/** Add each country's inflation deviation onto an effective-inflation map. */
export function applyStartingInflation(eff, devs) {
  const next = { ...eff };
  for (const [cc, d] of Object.entries(devs)) if (d !== 0 && next[cc] != null) next[cc] = next[cc] + d;
  return next;
}

/**
 * Each country's long-run inflation anchor from a plan's params: `usInflationRate` /
 * `auInflationRate` where set, else the shared `inflationRate` for the country that owns it,
 * else the sourced default. `inflationRate` is the US rate unless the plan is AU-only
 * (AU_RETIREMENT without US_RETIREMENT or US_AU_CROSS_BORDER, whose state also reads it as
 * the US rate), where it is AU's. Before design 141 phase 3 it fed
 * both countries, which was harmless while both defaults were 3%; with the sourced 2.3% / 2.7%
 * a US-only plan would have given AU the US anchor. Without `toolsetIds` (a reader that has
 * only params) it is taken as the US rate.
 *
 * @param {object} p
 * @param {string[]|null} [toolsetIds]  the plan's resolved toolsets
 */
export function inflationAnchorsFor(p = {}, toolsetIds = null) {
  const auHome = !!toolsetIds?.includes('AU_RETIREMENT') && !toolsetIds.includes('US_RETIREMENT')
    && !toolsetIds.includes('US_AU_CROSS_BORDER');
  return {
    US: p.usInflationRate ?? (auHome ? null : p.inflationRate) ?? DEFAULT_INFLATION_ANCHOR.US,
    AU: p.auInflationRate ?? (auHome ? p.inflationRate : null) ?? DEFAULT_INFLATION_ANCHOR.AU,
  };
}

/**
 * The mean inflation country `cc` expects over a plan's first `years`, from its params alone
 * (its anchor plus its starting gap's mean decay): what the model deflates that stretch by.
 */
export function expectedMeanInflationFor(p, cc, years) {
  const anchors = inflationAnchorsFor(p);
  return expectedMeanInflation({ inflation: startingInflationPlan(p, anchors) }, anchors[cc], cc, years);
}

/** ∫ e^(−k·s) ds over [a, b] (years). */
function integralDecay(k, a, b) {
  if (!(b > a)) return 0;
  return k === 0 ? b - a : (Math.exp(-k * a) - Math.exp(-k * b)) / k;
}

/**
 * The expected price-index factor from the end of `fromYear` to the end of `toYear` (calendar
 * years), for turning a real `fromYear`-dollar amount into `toYear`'s nominal dollars: each
 * calendar year compounds at the anchor plus that year's mean starting gap (design 141 §6),
 * zero for the part of a year before the plan starts. Without a start for `cc` it is exactly
 * `(1 + anchor)^(toYear − fromYear)`, the flat rule it replaces.
 *
 * @param {object|null} plan   `state.startingRates` / startingRatesPlan's result
 * @param {number} anchor      the country's long-run inflation
 * @param {'US'|'AU'} cc
 * @param {number} fromYear
 * @param {number} toYear
 */
export function expectedPriceFactor(plan, anchor, cc, fromYear, toYear) {
  const inf = plan?.inflation;
  const d   = inf?.dev?.[cc];
  if (!d || !(toYear > fromYear)) return Math.pow(1 + anchor, toYear - fromYear);
  let f = 1;
  for (let y = fromYear + 1; y <= toYear; y++) {
    const y0 = Date.UTC(y, 0, 1), y1 = Date.UTC(y + 1, 0, 1);
    const a  = Math.max(0, (y0 - plan.startMs) / YEAR_MS);
    const b  = (y1 - plan.startMs) / YEAR_MS;
    const gap = b > a
      ? d * (inf.w * integralDecay(inf.kg, a, b) + (1 - inf.w) * integralDecay(inf.k[cc], a, b)) / ((y1 - y0) / YEAR_MS)
      : 0;
    f *= 1 + anchor + gap;
  }
  return f;
}

/**
 * The same factor from a plan's params, as a function of the target year: what a toolset
 * compiling real base-year amounts uses. `startDate` and `toolsetIds` come from its context.
 * The start is ECONOMIC_REGIMES' (it seeds and folds it), so a plan without that toolset
 * compounds at the plan's rate alone, as its inflation does.
 */
export function priceFactorForParams(p, startDate, toolsetIds, cc, fromYear) {
  const anchors = inflationAnchorsFor(p, toolsetIds);
  const regimes = !toolsetIds || toolsetIds.includes('ECONOMIC_REGIMES');
  const plan    = startDate == null || !regimes ? null : startingRatesPlan(p, {}, startDate, anchors);
  return (toYear) => expectedPriceFactor(plan, anchors[cc], cc, fromYear, toYear);
}

/**
 * The mean inflation a country expects over the first `years` of the plan: its anchor plus
 * the mean of its starting gap's decay over [0, years]. The anchor alone without a start.
 */
export function expectedMeanInflation(plan, anchor, cc, years) {
  const inf = plan?.inflation;
  const d   = inf?.dev?.[cc];
  if (!d || !(years > 0)) return anchor;
  return anchor + d * (inf.w * meanDecay(inf.kg, 0, years) + (1 - inf.w) * meanDecay(inf.k[cc], 0, years));
}

/** Each rate key's deviation at `atMs`. */
export function startingDeviationsAt(plan, atMs) {
  const t = Math.max(0, (atMs - plan.startMs) / YEAR_MS);
  const f = Math.exp(-plan.speed * t);
  const out = {};
  for (const [k, d] of Object.entries(plan.dev)) out[k] = d * f;
  return out;
}

/**
 * Add each deviation onto an effective-rates map, and onto the map's per-account
 * `<key>::<stateKey>` variants of a fixed-income key (bonds priced off their own rate see the
 * level move, as in YieldCurveReducer). Prime has no per-account keys; PrimeRelinkReducer
 * carries its move to every prime-linked cash account.
 */
export function applyStartingDeviations(eff, devs) {
  const next = { ...eff };
  for (const [key, d] of Object.entries(devs)) {
    if (d === 0) continue;
    if (next[key] != null) next[key] = next[key] + d;
    const prefix = key + '::';
    for (const k of Object.keys(eff)) if (k.startsWith(prefix)) next[k] = eff[k] + d;
  }
  return next;
}

/**
 * The effective map a plan opens with: the deviations at t = 0, and each prime-linked cash
 * account moved with its prime, as PrimeRelinkReducer would move it at the first period
 * advance (which may be a year away).
 *
 * @param {object} base        - baseInterestRates, per-account keys seeded
 * @param {object} plan        - startingRatesPlan's result
 * @param {object[]} [links]   - the prime links (`{ stateKey, savKey, primeKey }`)
 */
export function openingInterestRates(base, plan, links = []) {
  const devs = startingDeviationsAt(plan, plan.startMs);
  const eff  = applyStartingDeviations(base, devs);
  for (const { stateKey, savKey, primeKey } of links) {
    const d = devs[primeKey] ?? 0;
    const k = `${savKey}::${stateKey}`;
    if (d !== 0 && eff[k] != null) eff[k] = eff[k] + d;
  }
  return eff;
}

/**
 * StartingRatesReducer — folds the decaying starting deviations onto
 * `effectiveInterestRates`, and inflation's onto `effectiveInflationRates`, at each period
 * advance and regime change.
 *
 * Priority PRE_PROCESS + 1.25: after RegimeApplyReducer (11) resets effective from base, so it
 * never accumulates; before the +1.5 folds (the stochastic curve, and the inflation link with
 * its prime floor), which stack on top; and before BondPriceAdjustReducer and
 * PrimeRelinkReducer (12), which mark bonds and move cash accounts from the result.
 */
export class StartingRatesReducer extends Reducer {
  static type        = 'StartingRatesReducer';
  static description = 'Folds each starting bond-yield and cash-rate deviation onto effectiveInterestRates, and each starting inflation deviation (its mean over the year just ended) onto effectiveInflationRates, all decaying toward the long-run level, each period (design 141 §5–6).';

  constructor() {
    super('Starting Rates', PRIORITY.PRE_PROCESS + 1.25);
    this.reducedActionTypes = [
      'US_PERIOD_ADVANCE', 'AU_PERIOD_ADVANCE',
      'ADD_REGIME_APPLY', 'REMOVE_REGIME_APPLY',
      'RECOMPUTE_REGIMES',
    ];
  }

  reduce(state, action, currentDate) {
    const plan = state.startingRates;
    const when = currentDate ?? action?.date;
    if (!plan || when == null) return this.newState(state);
    const atMs  = new Date(when).getTime();
    const patch = {};
    if (state.effectiveInterestRates && Object.keys(plan.dev ?? {}).length > 0) {
      patch.effectiveInterestRates = applyStartingDeviations(state.effectiveInterestRates, startingDeviationsAt(plan, atMs));
    }
    if (plan.inflation && state.effectiveInflationRates) {
      patch.effectiveInflationRates = applyStartingInflation(state.effectiveInflationRates, startingInflationAt(plan, atMs));
    }
    return this.newState(state, patch);
  }
}

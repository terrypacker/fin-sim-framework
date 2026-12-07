/*
 * Copyright (c) 2026 Terry Packer.
 *
 * Licensed under the Apache License, Version 2.0 (the "License");
 * you may not use this file except in compliance with the License.
 * You may obtain a copy of the License at
 *
 *     http://www.apache.org/licenses/LICENSE-2.0
 */

import { Reducer, PRIORITY } from '../../simulation-framework/reducers.js';
import { RATE_KEYS }         from './rate-keys.js';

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

export const DEFAULT_RATE_REVERSION_SPEED = 0.3;

const YEAR_MS = 365.25 * 24 * 3600 * 1000;

/**
 * The starting deviations, or null when there are none.
 *
 * @param {object} p                   - scenario parameters
 * @param {object} baseInterestRates   - the seeded base map (levels on their rate keys)
 * @param {Date|number} start          - the plan's start date
 * @returns {{ startMs: number, speed: number, dev: object }|null}
 */
export function startingRatesPlan(p, baseInterestRates, start) {
  const dev = {};
  for (const r of STARTING_RATE_PARAMS) {
    const s = r.key in p ? p[r.key] : r.defaultValue;      // an explicit null ⇒ no start
    const level = baseInterestRates?.[r.rateKey];
    if (s == null || level == null || s === level) continue;
    dev[r.rateKey] = s - level;
  }
  if (Object.keys(dev).length === 0) return null;
  return {
    startMs: new Date(start).getTime(),
    speed:   p.yieldCurveReversionSpeed ?? DEFAULT_RATE_REVERSION_SPEED,
    dev,
  };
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
 * `effectiveInterestRates` at each period advance and regime change.
 *
 * Priority PRE_PROCESS + 1.25: after RegimeApplyReducer (11) resets effective from base, so it
 * never accumulates; before the +1.5 folds (the stochastic curve, and the inflation link with
 * its prime floor), which stack on top; and before BondPriceAdjustReducer and
 * PrimeRelinkReducer (12), which mark bonds and move cash accounts from the result.
 */
export class StartingRatesReducer extends Reducer {
  static type        = 'StartingRatesReducer';
  static description = 'Folds each starting bond-yield and cash-rate deviation, decaying toward the long-run level, onto effectiveInterestRates each period (design 141 §5).';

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
    if (!plan || when == null || !state.effectiveInterestRates) return this.newState(state);
    const devs = startingDeviationsAt(plan, new Date(when).getTime());
    return this.newState(state, { effectiveInterestRates: applyStartingDeviations(state.effectiveInterestRates, devs) });
  }
}

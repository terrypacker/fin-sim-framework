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
import { priceLevelAt } from '../economic-regimes/inflation-ledger.js';

/**
 * The AUD price of a US dollar implied by the realised AU/US price ratio since sim start
 * (design 122 §3). Both price levels are 1.0 at sim start, so the ratio IS the relative price
 * level, provided both are read at the SAME date: the US index steps on 1 January and the AU
 * one on 1 July, so each is carried to `nowMs` first (design 154). Null when either is missing
 * (a single-country plan), which means "no PPP".
 *
 * @param {object} state
 * @param {number} nowMs
 * @returns {?number}
 */
export function pppIndexUsdAud(state, nowMs) {
  // By the first sample both countries have had a step, so two indices still at exactly 1 mean
  // nothing steps them (`inflationAdjust` off): there is no price level to carry forward.
  const acc = state?.inflationAccumulator;
  if (acc?.AU === 1 && acc?.US === 1) return 1;
  const au = priceLevelAt(state, 'AU', nowMs);
  const us = priceLevelAt(state, 'US', nowMs);
  return au > 0 && us > 0 ? au / us : null;
}

/** Moves below this are float noise between two routes to the same price ratio. */
const INDEX_EPS = 1e-12;

/**
 * Which period advance to sample the index on (design 122 §3.1): the AU one when the plan
 * starts in July–December, the US one when it starts in January–June. Either gives the same
 * ratio, since both price levels are read at the sampling date (design 154); the choice only
 * fixes the time of year the exchange rate picks it up.
 *
 * @param {?Date} simStart
 * @returns {'AU_PERIOD_ADVANCE'|'US_PERIOD_ADVANCE'}
 */
export function pppSampleAdvance(simStart) {
  const month = simStart instanceof Date ? simStart.getUTCMonth() : 6;
  return month >= 6 ? 'AU_PERIOD_ADVANCE' : 'US_PERIOD_ADVANCE';
}

/**
 * FxPppReducer — moves the USD_AUD anchor with the AU/US inflation gap (design 122).
 *
 *     anchor = (authored rate + regime fxAdjustment) × fxPppIndex
 *
 * Sampled ONCE a year, on the advance {@link pppSampleAdvance} picks, at PRE_PROCESS + 3:
 * after InflationAdjustReducer (+2) has stepped that country's accumulator. At equal inflation
 * the index stays 1, to within rounding that is ignored — this reducer then writes nothing, and the run is byte-identical to
 * a run without it.
 *
 * It stores the index and nothing else. FxProcessReducer, the one place the rate is
 * composed, applies it to the next FRESH anchor: the other country's period advance (about six
 * months later) or the next regime recompute. Rescaling the rate here as well would be a second
 * formula for the same number, and the two round differently (an ulp is enough to break the
 * byte-identity the design depends on).
 */
export class FxPppReducer extends Reducer {
  static description = 'Samples the AU/US price ratio once a year (both price levels carried to that date) into fxPppIndex; FxProcessReducer scales the next fresh USD_AUD anchor by it (relative PPP, design 122).';
  static type        = 'FxPppReducer';

  constructor({ sampleOn = 'AU_PERIOD_ADVANCE' } = {}) {
    super('FX PPP', PRIORITY.PRE_PROCESS + 3);
    this.sampleOn             = sampleOn;
    this.reducedActionTypes   = [sampleOn];
    this.generatedActionTypes = [];
  }

  static fromJSON(d) {
    const r = new this({ sampleOn: d.sampleOn });
    r.id = d.id;
    return r;
  }

  toJSON() {
    return { ...super.toJSON(), sampleOn: this.sampleOn };
  }

  reduce(state, action, date) {
    const now  = date ?? action?.date ?? state.currentPeriods?.[this.sampleOn.slice(0, 2)]?.startMs;
    const next = pppIndexUsdAud(state, new Date(now ?? NaN).getTime());
    const prev = state.fxPppIndex?.USD_AUD ?? 1;
    if (next == null || Math.abs(next / prev - 1) < INDEX_EPS) return this.newState(state);
    return this.newState(state, { fxPppIndex: { ...(state.fxPppIndex ?? {}), USD_AUD: next } });
  }
}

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
import { fxLongRunShiftAt }  from './fx-long-run.js';

/**
 * FxProcessReducer — composes the final effective rate from the deterministic
 * anchor and the stochastic deviation (design 47 §3, §6.4):
 *
 *     effectiveExchangeRates[pair] = anchor[pair] × exp(fxDeviation[pair])
 *
 * where a fresh anchor is (base + regime drift) × fxPppIndex[pair] (design 122).
 *
 * Runs at PRIORITY.PRE_PROCESS + 2 (12), after FxRefreshReducer (10) and
 * RegimeApplyReducer (11) have written the anchor into effectiveExchangeRates.
 *
 * The pristine anchor is captured into state.fxAnchorRates on every action that
 * (re)writes it — the period advances (FxRefreshReducer/RegimeApplyReducer at
 * priority 10/11) AND the regime-recompute events (RegimeApplyReducer rewrites
 * effectiveExchangeRates = base + drift on ADD/REMOVE/RECOMPUTE). Because US/AU
 * period advances are annual (US Jan 1, AU Jul 1) but regimes decay monthly via
 * RECOMPUTE_REGIMES recovery ticks, listening to the regime events is required
 * for the drift to track the recovery curve instead of lagging to the next
 * fiscal boundary. On a mid-period FX_STEP_APPLY (when effectiveExchangeRates
 * already holds a composed value) the stored fxAnchorRates is read back, so
 * composition stays idempotent and order-independent.
 *
 * With the NONE process model, fxDeviation stays 0, exp(0) === 1, and the rate
 * is left exactly at its anchor — bit-for-bit identical to today.
 *
 * Design 141 §7 (phase 4): when the plan has a long-run rate (`state.fxLongRun`), the
 * deterministic shift ln(L/S)·(1 − e^(−k·t)) at the action's date adds to the deviation in
 * the exponent, carrying the rate from today's toward the long run. It is not stored in
 * fxAnchorRates or fxDeviation, so each composition reads it fresh and the walk is untouched.
 * The shift it composed is written to `fxLongRunShift`, so the currency overlay can tell the
 * expected part of a year's move from the rest (design 120 §5.5 as amended by design 141 §7).
 */
export class FxProcessReducer extends Reducer {
  static description = 'Composes effectiveExchangeRates = anchor × exp(fxDeviation + the long-run shift); recaptures the pristine anchor into fxAnchorRates on every period advance and regime recompute.';
  static type        = 'FxProcessReducer';

  constructor() {
    super('FX Process', PRIORITY.PRE_PROCESS + 2);
    this.reducedActionTypes   = [
      'US_PERIOD_ADVANCE', 'AU_PERIOD_ADVANCE',
      'ADD_REGIME_APPLY', 'REMOVE_REGIME_APPLY', 'RECOMPUTE_REGIMES',
      'FX_STEP_APPLY',
    ];
    this.generatedActionTypes = [];
  }

  static fromJSON(d) {
    const r = new this();
    r.id = d.id;
    return r;
  }

  toJSON() {
    return { ...super.toJSON() };
  }

  reduce(state, action, currentDate) {
    if (!state.effectiveExchangeRates) return this.newState(state);

    // Every trigger except FX_STEP_APPLY runs immediately after FxRefreshReducer
    // (10) / RegimeApplyReducer (11) have (re)written effectiveExchangeRates to
    // the pristine anchor (base + regime drift), so it IS the anchor and we
    // recapture it. On FX_STEP_APPLY it holds a previously-composed value, so we
    // read the stored anchor instead — avoiding a double exp(dev).
    const anchorIsFresh = action.type !== 'FX_STEP_APPLY';

    // Design 122 — a fresh anchor is (authored rate + regime drift); scale it to the
    // relative price level FxPppReducer last sampled. The stored anchor already carries it.
    const ppp    = state.fxPppIndex ?? {};
    const anchor = anchorIsFresh
      ? Object.fromEntries(Object.entries(state.effectiveExchangeRates)
          .map(([pair, a]) => [pair, ppp[pair] == null ? a : a * ppp[pair]]))
      : { ...(state.fxAnchorRates ?? state.effectiveExchangeRates) };

    const deviations = state.fxDeviation ?? {};
    const when       = currentDate ?? action?.date;
    const shift      = state.fxLongRun && when != null
      ? fxLongRunShiftAt(state.fxLongRun, new Date(when).getTime()) : null;
    const composed   = {};
    for (const [pair, a] of Object.entries(anchor)) {
      const d = deviations[pair] ?? 0;
      composed[pair] = a * Math.exp(shift?.[pair] == null ? d : d + shift[pair]);
    }

    const patch = { effectiveExchangeRates: composed };
    if (anchorIsFresh) patch.fxAnchorRates = anchor;
    // The shift inside the composed rate, for the currency overlay to net out (design 141 §7).
    if (shift) patch.fxLongRunShift = shift;
    return this.newState(state, patch);
  }
}

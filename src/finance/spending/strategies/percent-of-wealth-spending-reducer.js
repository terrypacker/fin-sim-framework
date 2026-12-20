/*
 * Copyright (c) 2026 Terry Packer.
 *
 * Licensed under the Apache License, Version 2.0 (the "License");
 * you may not use this file except in compliance with the License.
 * You may obtain a copy of the License at
 *
 *     http://www.apache.org/licenses/LICENSE-2.0
 */

import { Reducer, PRIORITY }    from '../../../simulation-framework/reducers.js';
import { usdToExpenseUnits }    from '../guardrail-portfolio-value.js';
import { annuityDueFactor }     from './amortized-spending-reducer.js';
import { computeWealthBasis, WEALTH_BASIS } from '../wealth-basis.js';
import { residencePriceLevel, livingExpenseDeflator } from '../expense-price-level.js';
import { getAge }               from './explicit-bands-spending-reducer.js';
import { toBaseCurrency }       from '../../fx/to-base-currency.js';

/** How the yearly rate is chosen (design 96 §5, VPW added 8 Dec 2026). */
export const WEALTH_RATE_MODE = Object.freeze({
  FIXED_RATE: 'FIXED_RATE',   // one authored rate, every year
  VPW:        'VPW',          // variable percentage withdrawal: an annuity to an end age
  YEARS:      'YEARS',        // design 151 §4.1: spend the basis over M years, 1 / min(M, years left)
});

const MS_PER_YEAR = 365.25 * 24 * 3600 * 1000;

/**
 * Design 151 §4.1 — the YEARS rate: spend the basis over `years` years, `1 / min(years, years
 * to the horizon)`. The `min` is what runs the basis to zero AT the horizon: a plain 1/M would
 * leave the last M years' tail unspent. One year or less left spends it all; no horizon (a
 * hand-built reducer) falls back to 1/M.
 */
/**
 * Design 151 §14 (F1) — the flow plan's net transfer into `poolId` on this same action, in USD;
 * 0 when the plan is from another action (already applied) or is absent. The plan is in the
 * graph's base currency.
 */
export function pendingInflowUsd(state, poolId, actionType, dateMs) {
  const p = state.poolRefillPlan?.pending;
  if (!p || p.action !== actionType || !(Math.abs((p.at ?? NaN) - dateMs) < 86_400_000)) return 0;
  const base = p.ccy ?? 'USD';
  const amt  = p.byPool?.[poolId] ?? 0;
  return base === 'USD' ? amt : toBaseCurrency(amt, base, 'USD', state);
}

/**
 * The YEARS rate (design 151 §4.1): spend the basis over min(M, years left), as an ANNUAL
 * rate. Design 151 §15 (F3) — in the final partial year it is the basis over the months that
 * are actually left, so a rate above 1 is the point: with half a year to go the monthly level
 * is the whole basis over six months. Before, it never spent over less than a year, and the
 * last year stranded the rest past the horizon. Floored at one month, the cadence it is paid at.
 */
export function yearsRate(years, dateMs, horizonMs) {
  const left = Number.isFinite(horizonMs) ? (horizonMs - dateMs) / MS_PER_YEAR : Infinity;
  return 1 / Math.max(1 / 12, Math.min(years, left));
}

/**
 * The VPW rate at `age`: the payment, made at the start of each year, that runs a balance of 1
 * to zero at `endAge` if it earns `realReturn`. It rises with age, and at the final year it is
 * 100%. At least one year is always left, so the rate never exceeds 1.
 */
export function vpwRate(age, { realReturn = 0.04, endAge = 100 } = {}) {
  const years = Math.max(1, endAge - age);
  return 1 / annuityDueFactor(realReturn, years);
}

/**
 * PercentOfWealthSpendingReducer — the PERCENT_OF_WEALTH spending strategy (design 96).
 *
 * Once a year, on the residence country's period advance and from the start date on, it SETS
 * the household's monthly spending (design 96 D5: a level, not a nudge):
 *
 *   rate    = wealthSpendRate, the VPW rate for the primary person's age, or YEARS' 1/min(M, years left)
 *   target  = rate × wealth basis / 12, in the expense figure's units
 *   target  = smoothing × last target (re-priced) + (1 − smoothing) × target      (§6.1)
 *   target  = within [last × (1 − floorPct), last × (1 + ceilingPct)], real          (§6.2)
 *   target  = max(target, realFloor × price level)                                   (§6.3)
 *
 * Every limiter is off by default (D6). `last` is last year's target re-priced to today by the
 * expense figure's own price level, so the bands bound REAL change.
 *
 * Slice (§5.2): `discretionary` holds essential where inflation left it and puts the whole
 * adjustment into discretionary, floored at zero; `both` splits the level by the
 * discretionary share. `additional` (design 151 §4.1) makes the level the discretionary slice
 * itself, ON TOP of essential: the money that pays it is not the money that pays the floor
 * (a harvest bucket over a laddered floor), so the floor must not be netted out of it. Every
 * limiter then bounds the discretionary slice. Units follow AMORTIZED: wealth is valued in spot USD and converted
 * into the expense figure's units (`usdToExpenseUnits`), so under PERCENT_OF_WEALTH an FX move
 * changes spending (§7), which FIXED's anchor deliberately prevents.
 *
 * Runs at PRE_PROCESS + 5, after inflation (+2), regime-aware (+3) and explicit bands (+4).
 * GUARDRAIL, EXPLICIT_BANDS and AMORTIZED also set the level and are rejected beside it at
 * load (§8; `spendingStrategyConflicts`).
 */
export class PercentOfWealthSpendingReducer extends Reducer {
  static description = 'PERCENT_OF_WEALTH spending: each year sets spending to a percentage (fixed, or VPW by age) of a chosen wealth measure, with optional smoothing, bands and a real floor.';
  static type        = 'PercentOfWealthSpendingReducer';
  static actionType  = null;

  constructor({
    rateMode = WEALTH_RATE_MODE.FIXED_RATE, rate = 0.04, vpwRealReturn = 0.04, vpwEndAge = 100,
    basis = WEALTH_BASIS.NET_LIQUIDITY, classes = null, slice = 'discretionary', discretionaryShare = 0.30,
    startDate = null, smoothing = 0, ceilingPct = null, floorPct = null, realFloor = null,
    expensesCurrency = 'RESIDENCE', baseCurrency = 'USD',
    poolId = null, years = 3, horizonEnd = null,
  } = {}) {
    super('Percent-of-Wealth Spending', PRIORITY.PRE_PROCESS + 5);
    this.reducedActionTypes = ['US_PERIOD_ADVANCE', 'AU_PERIOD_ADVANCE'];
    this.rateMode           = rateMode;
    this.rate               = rate;
    this.vpwRealReturn      = vpwRealReturn;
    this.vpwEndAge          = vpwEndAge;
    this.basis              = basis;
    this.classes            = Array.isArray(classes) && classes.length > 0 ? classes : null;
    this.slice              = slice;
    this.discretionaryShare = discretionaryShare;
    this.startMs            = startDate == null ? null : new Date(startDate).getTime();
    this.smoothing          = Math.min(0.99, Math.max(0, smoothing ?? 0));
    this.ceilingPct         = ceilingPct;
    this.floorPct           = floorPct;
    this.realFloor          = realFloor;
    this.expensesCurrency   = expensesCurrency;
    this.baseCurrency       = baseCurrency;
    // Design 151 §4.1 — the POOL basis's pool, and the YEARS rate's M and horizon (plan end).
    this.poolId             = poolId;
    this.years              = years;
    this.horizonMs          = horizonEnd == null ? null : new Date(horizonEnd).getTime();
  }

  /** The index the expense figure is grown by (same pairing as the essential floor). */
  _priceLevel(state) {
    return this.expensesCurrency === 'RESIDENCE'
      ? livingExpenseDeflator(state).priceLevel
      : residencePriceLevel(state);
  }

  reduce(state, action, date) {
    if (!state.expenses) return this.newState(state);

    // Residence gate: once a year, on the residence country's advance (as EXPLICIT_BANDS).
    const cc          = action.type === 'US_PERIOD_ADVANCE' ? 'US' : 'AU';
    const primaryKey  = Object.keys(state.people ?? {})[0];
    const primary     = state.people?.[primaryKey];
    if (cc !== (primary?.residency ?? 'US')) return this.newState(state);

    const when = date ?? action?.date ?? null;
    if (when == null) return this.newState(state);
    const dateMs = new Date(when).getTime();
    if (this.startMs != null && dateMs < this.startMs) return this.newState(state);   // D7

    let rate = this.rate;
    let age  = null;
    if (this.rateMode === WEALTH_RATE_MODE.VPW) {
      if (!primary?.birthDate) return this.newState(state);
      age  = getAge(new Date(primary.birthDate), new Date(dateMs));
      rate = vpwRate(age, { realReturn: this.vpwRealReturn, endAge: this.vpwEndAge });
    } else if (this.rateMode === WEALTH_RATE_MODE.YEARS) {
      rate = yearsRate(this.years, dateMs, this.horizonMs);
    }

    // Measured in USD, the unit usdToExpenseUnits reads; `wealth` is then reported in
    // baseCurrency. An AUD-base sum converted "from USD" overstated it by the rate (#877).
    let wealthUsd = computeWealthBasis(state, {
      basis: this.basis, classes: this.classes, date: new Date(dateMs), baseCurrency: 'USD', poolId: this.poolId,
    });
    // Design 151 §14 (F1) — the refill planned on THIS advance (+3) lands after this rule (+5)
    // runs. Without it every harvest is spent a year late, and the first year spends nothing.
    if (this.basis === WEALTH_BASIS.POOL) wealthUsd += pendingInflowUsd(state, this.poolId, action?.type, dateMs);
    const wealth = toBaseCurrency(wealthUsd, 'USD', this.baseCurrency, state);
    const raw    = usdToExpenseUnits(rate * Math.max(0, wealthUsd), state, this.expensesCurrency) / 12;
    const level  = this._priceLevel(state);

    let target = raw;
    const last = state.percentOfWealth;
    if (last && Number.isFinite(last.targetMonthly) && last.priceLevel > 0) {
      const repriced = last.targetMonthly * level / last.priceLevel;
      if (this.smoothing > 0) target = this.smoothing * repriced + (1 - this.smoothing) * target;
      if (this.ceilingPct != null) target = Math.min(target, repriced * (1 + this.ceilingPct));
      if (this.floorPct   != null) target = Math.max(target, repriced * (1 - this.floorPct));
    }
    if (this.realFloor != null) target = Math.max(target, this.realFloor * level);

    let essential = state.expenses.essential ?? 0;
    let discretionary;
    if (this.slice === 'both') {
      essential     = target * (1 - this.discretionaryShare);
      discretionary = target * this.discretionaryShare;
    } else if (this.slice === 'additional') {
      discretionary = Math.max(0, target);
    } else {
      discretionary = Math.max(0, target - essential);
    }

    return this.newState(state, {
      expenses:        { ...state.expenses, essential, discretionary },
      monthlyExpenses: essential + discretionary,
      percentOfWealth: {
        date: dateMs, rate, ...(age != null ? { age } : {}), wealth,
        rawMonthly: raw, targetMonthly: target, monthly: essential + discretionary, priceLevel: level,
      },
    });
  }
}

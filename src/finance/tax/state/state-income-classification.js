/*
 * Copyright (c) 2026 Terry Packer.
 *
 * Licensed under the Apache License, Version 2.0 (the "License");
 * you may not use this file except in compliance with the License.
 * You may obtain a copy of the License at
 *
 *     http://www.apache.org/licenses/LICENSE-2.0
 */

import { Reducer, PRIORITY } from '../../../simulation-framework/reducers.js';
import { primaryResidencyState, primaryPersonKey, getResidency } from '../../residency-utils.js';
import { toCcy, disposalCurrency } from '../tax-fx.js';
import { STATE_YEAR_BUCKET, STATE_BUSINESS_NET, STATE_YEAR_BUSINESS_NET } from './state-part-year.js';

/**
 * State income classification (design 34 §5).
 *
 * Unlike the federal classification (which varies year over year and so needs a
 * per-year BaseTaxModule), US state taxable income conforms to the same federal
 * income events — only the *rates/treatment* differ by state and year, and those
 * live in StateTaxSettleService. So classification is a single, shared routing
 * table that folds each federal income `*_TAX` action into one of four
 * household state accumulators; each state's rates module then decides what is
 * actually taxable (SS exclusion, pension exclusion, CG treatment).
 *
 * Gating: a row contributes only when (a) a state is configured on the primary
 * person (`primaryResidencyState`) and (b) the income is US-resident income —
 * `action.residency` when present (precise for a part-year move), else the
 * primary person's residency country.
 *
 * Part-year residency (design 145 D1): in a plan with a residency move, every routed amount
 * also folds into the bucket's whole-year twin (`stateYear*YTD`), whatever the residency or
 * state, because both states' part-year returns compare the state period with the year.
 *
 * Deliberately NOT classified: Roth qualified distributions / rollovers
 * (federally tax-free; states conform) and pre-tax IRA/401k contributions
 * (a state subtraction; deferred — see design 34 §12).
 */
export const STATE_INCOME_ROUTING = Object.freeze({
  // ── Credits, not income (design 134 step 4f) ──
  // Nebraska community-college property tax paid (77-6706). Each state's rates module
  // decides whether it earns a credit; the bucket only records what was paid.
  STATE_COMMUNITY_COLLEGE_TAX_PAID: { bucket: 'stateCommunityCollegeTaxYTD', field: 'amount' },
  // ── Ordinary income (action.amount) ──
  WAGES_INCOME_TAX:            { bucket: 'stateOrdinaryIncomeYTD', field: 'amount' },
  // `business` (#861): also the part's business net, in a move year that tracks it.
  SE_INCOME_US_TAX:            { bucket: 'stateOrdinaryIncomeYTD', field: 'amount', business: true },
  BONUS_TAX:                   { bucket: 'stateOrdinaryIncomeYTD', field: 'amount' },
  STOCK_DIVIDEND_TAX:          { bucket: 'stateOrdinaryIncomeYTD', field: 'amount' },
  FIXED_INCOME_EARNINGS_TAX:   { bucket: 'stateOrdinaryIncomeYTD', field: 'amount' },
  // Interest income. A state resident is taxed on worldwide income, so AU
  // savings/fixed-income interest (which also feeds federal usOrdinaryIncomeYTD
  // for a US resident) belongs in the state base too. US_SAVINGS_INTEREST_CREDIT
  // is not a `*_TAX` action — it bumps usOrdinaryIncomeYTD directly in its
  // reducer — but is state-taxable all the same. The reconciliation guard in
  // state-tax-rates / accounting tests keeps this list complete vs. the federal base.
  US_SAVINGS_INTEREST_CREDIT:  { bucket: 'stateOrdinaryIncomeYTD', field: 'amount' },
  // Bond coupon interest (design 59). Routes on `stateTaxableAmount` — the coupon
  // EXCLUDING direct U.S. Treasury holdings, which are state-exempt (31 U.S.C.
  // § 3124) — with `amount` as the fallback for any coupon action stamped without
  // the split. Federally the full `amount` is taxed (see the US tax module).
  BOND_COUPON_TAX:             { bucket: 'stateOrdinaryIncomeYTD', field: 'stateTaxableAmount', fallbackField: 'amount' },
  // AU-source interest is AUD; the state accumulator is USD-canonical (design 51),
  // so these rows carry `ccy: 'AUD'` to convert the amount before folding it in.
  AU_SAVINGS_EARNINGS_TAX:     { bucket: 'stateOrdinaryIncomeYTD', field: 'amount', ccy: 'AUD' },
  AU_FIXED_INCOME_EARNINGS_TAX:{ bucket: 'stateOrdinaryIncomeYTD', field: 'amount', ccy: 'AUD' },
  // AU-source dividends to a US person, on the same worldwide-income rule: the AU tax module
  // books both into federal usOrdinaryIncomeYTD. Missing until design 127, when quarterly
  // dividends put one inside EVT-STATE-4's early-year reconciliation window; the annual
  // 31 Dec dividend had always fallen outside it. The residency gate below keeps an AU
  // resident's (the UNFRANKED_RESIDENT branch's usual payer) out of a state base.
  AU_DIVIDEND_FRANKED_NONRESIDENT_TAX: { bucket: 'stateOrdinaryIncomeYTD', field: 'amount', ccy: 'AUD' },
  AU_DIVIDEND_UNFRANKED_NONRESIDENT_TAX: { bucket: 'stateOrdinaryIncomeYTD', field: 'amount', ccy: 'AUD' },
  AU_DIVIDEND_UNFRANKED_RESIDENT_TAX:  { bucket: 'stateOrdinaryIncomeYTD', field: 'amount', ccy: 'AUD' },

  // ── Pension / retirement distributions (action.amount), segregated for exclusions ──
  IRA_WITHDRAWAL_CONTRIB_TAX:  { bucket: 'statePensionIncomeYTD', field: 'amount' },
  IRA_WITHDRAWAL_EARNINGS_TAX: { bucket: 'statePensionIncomeYTD', field: 'amount' },
  K401_WITHDRAWAL_TAX:         { bucket: 'statePensionIncomeYTD', field: 'amount' },
  K401_RMD_TAX:                { bucket: 'statePensionIncomeYTD', field: 'amount' },
  IRA_RMD_TAX:                 { bucket: 'statePensionIncomeYTD', field: 'amount' },
  IRA_ROLLOVER_WITHDRAWAL_TAX: { bucket: 'statePensionIncomeYTD', field: 'amount' },
  ROTH_CONVERSION_TAX:         { bucket: 'statePensionIncomeYTD', field: 'amount' },

  // ── Social Security (gross action.amount; states decide taxability) ──
  SS_INCOME_TAX:               { bucket: 'stateSsIncomeYTD', field: 'amount' },

  // ── Capital gains (action.gain) ──
  // `ccy: 'action'` — a disposal states its own currency (`disposalCurrency`): an AU
  // brokerage lot, an AU-held collectible or an AU company stake is AUD (#875).
  STOCK_WITHDRAWAL_TAX:        { bucket: 'stateCapitalGainsYTD', field: 'gain', ccy: 'action' },
  US_HOUSE_SALE_TAX:           { bucket: 'stateCapitalGainsYTD', field: 'gain' },
  COMPANY_SALE_TAX:            { bucket: 'stateCapitalGainsYTD', field: 'gain', ccy: 'action' },
  COLLECTIBLE_SALE_TAX:        { bucket: 'stateCapitalGainsYTD', field: 'gain', ccy: 'action' },
});

/** The four household accumulators populated by classification (reset at settle). */
export const STATE_YTD_FIELDS = Object.freeze([
  'stateOrdinaryIncomeYTD',
  'statePensionIncomeYTD',
  'stateSsIncomeYTD',
  'stateCapitalGainsYTD',
]);

/**
 * Accumulators of amounts that earn a state CREDIT rather than being income (design 134
 * step 4f). Reset at the state settle like the income buckets, but kept out of
 * `STATE_YTD_FIELDS` because that list is seeded at 0 into every state-taxed plan's opening
 * state, and a plan with nothing creditable should gain no key.
 */
export const STATE_CREDIT_YTD_FIELDS = Object.freeze([
  'stateCommunityCollegeTaxYTD',
]);

/**
 * One reducer per classified action type, at PRIORITY.TAX_CALC (alongside the
 * federal dynamic reducers). Folds the action's amount/gain into its state
 * accumulator when the household is US-resident in a configured state.
 */
export class StateIncomeClassificationReducer extends Reducer {
  static type        = 'StateIncomeClassificationReducer';
  static category    = 'reducer';
  static description = 'Folds a federal income *_TAX action into a US state income accumulator when the primary is a US resident in a configured state (design 34).';

  constructor(actionType) {
    super(`state:classify:${actionType}`, PRIORITY.TAX_CALC);
    const route = STATE_INCOME_ROUTING[actionType] ?? OPTIONAL_STATE_INCOME_ROUTING[actionType];
    if (!route) throw new Error(`StateIncomeClassificationReducer: no routing for '${actionType}'`);
    this.reducedActionTypes = [actionType];
    this._bucket = route.bucket;
    this._field  = route.field;
    this._fallbackField = route.fallbackField ?? null;  // used when the primary field is absent (design 59)
    this._ccy    = route.ccy ?? 'USD';   // native currency of the routed amount (design 51)
    this._yearBucket = STATE_YEAR_BUCKET[route.bucket] ?? null;   // design 145; none for a credit
    this._business = route.business === true;                       // #861
  }

  static fromJSON(d) {
    const actionType = (d.reducedActionTypes ?? [])[0];
    const r = new this(actionType);
    r.id = d.id;
    return r;
  }

  reduce(state, action) {
    // Design 145 — a plan with a move keeps the whole-year column too; its field is the switch.
    if (this._yearBucket !== null && this._yearBucket in state) return this._reduceTracked(state, action);
    if (!primaryResidencyState(state)) return state;                 // no state configured
    const residency = action.residency ?? getResidency(state, primaryPersonKey(state));
    if (residency !== 'US') return state;                            // not US-resident income
    const v = this._amount(state, action);
    if (!v) return state;
    return { ...state, [this._bucket]: (state[this._bucket] ?? 0) + v };
  }

  /** The routed amount in USD, 0 when absent. @private */
  _amount(state, action) {
    // Prefer the primary field; fall back only when it's genuinely absent (not when
    // it's a legitimate 0 — a fully-Treasury coupon is state-exempt, i.e. 0). (design 59)
    let raw = action[this._field];
    if (raw == null && this._fallbackField) raw = action[this._fallbackField];
    raw = raw ?? 0;
    if (!raw) return 0;
    // State buckets are USD-canonical; convert an AU-source amount at the event rate.
    const ccy = this._ccy === 'action' ? disposalCurrency(action) : this._ccy;
    return toCcy(raw, ccy, 'USD', state);
  }

  /**
   * Design 145 D1 — the whole-year column takes every amount (Q2: AU-period income is in it,
   * as the states' "as if a full-year resident" figure requires); the state column only what
   * the gate above admits.
   * @private
   */
  _reduceTracked(state, action) {
    const v = this._amount(state, action);
    if (!v) return state;
    // In place through newState (design 137): this path runs for every routed action of
    // every year, abroad included, where the untracked path returns early, so a whole-state
    // spread here made a plan with a move measurably slower.
    const patch = { [this._yearBucket]: state[this._yearBucket] + v };
    const business = this._business && STATE_YEAR_BUSINESS_NET in state;   // #861
    if (business) patch[STATE_YEAR_BUSINESS_NET] = state[STATE_YEAR_BUSINESS_NET] + v;
    if (primaryResidencyState(state)
        && (action.residency ?? getResidency(state, primaryPersonKey(state))) === 'US') {
      patch[this._bucket] = (state[this._bucket] ?? 0) + v;
      if (business) patch[STATE_BUSINESS_NET] = (state[STATE_BUSINESS_NET] ?? 0) + v;
    }
    return this.newState(state, patch);
  }
}

/**
 * Routes a plan registers only when it needs them, so `buildStateClassificationReducers`
 * (every state plan's graph) does not change. The reducer reads them as it reads the rest.
 *
 * `PFIC_MTM_INCLUSION` (design 150): the §1296 inclusion less the deduction, in USD, the
 * net change to federal AGI that a conforming state starts from. Added by the state toolset
 * only in a plan that declares a PFIC_MTM security.
 */
export const OPTIONAL_STATE_INCOME_ROUTING = Object.freeze({
  PFIC_MTM_INCLUSION: { bucket: 'stateOrdinaryIncomeYTD', field: 'net' },
});

/** Build the full set of state-classification reducers (one per routed action type). */
export function buildStateClassificationReducers() {
  return Object.keys(STATE_INCOME_ROUTING).map(t => new StateIncomeClassificationReducer(t));
}

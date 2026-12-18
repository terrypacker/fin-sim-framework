/*
 * Copyright (c) 2026 Terry Packer.
 *
 * Licensed under the Apache License, Version 2.0 (the "License");
 * you may not use this file except in compliance with the License.
 * You may obtain a copy of the License at
 *
 *     http://www.apache.org/licenses/LICENSE-2.0
 */

import { Reducer, PRIORITY, AccountServiceReducer } from '../../../simulation-framework/reducers.js';
import { HandlerEntry }       from '../../../simulation-framework/handlers.js';
import { FieldValueAction, RecordBalanceAction } from '../../../simulation-framework/actions.js';
import { creditPay } from '../../payroll/wage-splits.js';
import { resolveCashKey, resolveDestinationCashKey, resolveSaleDestinationKey, creditSaleProceeds } from '../cash-routing.js';
import { singleAssetTermFields } from '../../holdings/holding-period.js';
import { toMs } from '../main-residence.js';
import { scalarDeferredGainFields } from '../../tax/au/au-cgt-2027-constants.js';
import { auScalarReform, scalarPost2027DiscountFields } from '../../tax/au/au-residency-tests.js';
import { wageAt, hasSpells } from '../../payroll/employment.js';
import { businessIncomeAmounts } from '../../payroll/business-income.js';

import { auBaseMul, auFxContext, assetCurrency } from '../../holdings/au-fx-basis.js';
import { usBaseMul, usFxAssetContext } from '../../holdings/us-fx-basis.js';
/** Resolve the US cash pool (legacy tail; prefer resolveCashKey for routing). */
const usCash = (state) => state.usSavingsAccount ?? state.checkingAccount;

/** Default US cash pool key when no saleDestinationAccount is provided. */
const defaultUsCashKey = (state) =>
  state.usSavingsAccount != null ? 'usSavingsAccount' : 'checkingAccount';

/**
 * Resolve the destination state key, falling back to the default US cash pool.
 * Delegates to the shared resolver so a `saleDestinationAccount` persisted as an
 * account *id* rather than a state key still finds its account (design 72 §2).
 */
const resolveDestinationKey = (state, saleDestinationAccount) =>
  resolveSaleDestinationKey(state, saleDestinationAccount, defaultUsCashKey(state));

// ─── Reducers ─────────────────────────────────────────────────────────────────

/**
 * EVT-37: Social Security Income — credit US cash pool, chain SS_INCOME_TAX.
 * 85% of the amount is US-taxable ordinary income.
 */
export class SsIncomeApplyReducer extends AccountServiceReducer {
  static mutatesInPlace = true;  // writes account records in place (design 136 §6.6)
  static type        = 'SsIncomeApplyReducer';
  static description = 'Credits the US cash pool with SS income; chains SS_INCOME_TAX (85% taxable).';
  static actionType  = 'SS_INCOME_APPLY';

  constructor({ accountService, stateRegistry }) {
    super('SS Income Apply', PRIORITY.CASH_FLOW);
    this.accountService = accountService;
    this.stateRegistry  = stateRegistry;
    this.reducedActionTypes   = ['SS_INCOME_APPLY'];
    this.generatedActionTypes = ['SS_INCOME_TAX'];
  }

  reduce(state, action) {
    const { amount, residency, personKey } = action;
    this.accountService.transaction(state[resolveCashKey(this.stateRegistry, 'US', state)], amount, null);
    // personKey carries through to the AU return (design 76 Gap B). Absent on the
    // bare-event path, which has no person — that falls back to the household scalar.
    return this.newState(state, {}, [{ type: 'SS_INCOME_TAX', amount, residency, personKey }]);
  }
}

/**
 * EVT-38: Wages (Gross) — credit US cash pool, chain WAGES_INCOME_TAX.
 */
export class WagesIncomeApplyReducer extends AccountServiceReducer {
  static mutatesInPlace = true;  // writes account records in place (design 136 §6.6)
  static type        = 'WagesIncomeApplyReducer';
  static description = 'Credits the US cash pool with gross wages; chains WAGES_INCOME_TAX.';
  static actionType  = 'WAGES_INCOME_APPLY';

  constructor({ accountService, stateRegistry }) {
    super('Wages Income Apply', PRIORITY.CASH_FLOW);
    this.accountService = accountService;
    this.stateRegistry  = stateRegistry;
    this.reducedActionTypes   = ['WAGES_INCOME_APPLY'];
    this.generatedActionTypes = ['WAGES_INCOME_TAX'];
  }

  reduce(state, action) {
    const { amount, residency, personKey } = action;
    // Credit the transaction account the handler resolved; fall back to the single
    // US cash pool for legacy actions saved without a targetKey.
    // Design 95 §6 phase 2 — honours `splits` when the handler stamped them,
    // otherwise credits the single targetKey exactly as before.
    creditPay(this.accountService, state, action, resolveCashKey(this.stateRegistry, 'US', state));
    return this.newState(state, {}, [{ type: 'WAGES_INCOME_TAX', amount, residency, personKey }]);
  }
}

/**
 * EVT-39: Wages Taxes Withheld — debit US cash pool, track usWithheldYTD.
 * No separate TAX action; withholding is bookkeeping, not a taxable event.
 */
export class WagesWithheldApplyReducer extends AccountServiceReducer {
  static mutatesInPlace = true;  // writes account records in place (design 136 §6.6)
  static type        = 'WagesWithheldApplyReducer';
  static description = 'Debits the US cash pool by the withheld amount and increments usWithheldYTD.';
  static actionType  = 'WAGES_WITHHELD_APPLY';

  constructor({ accountService, stateRegistry }) {
    super('Wages Withheld Apply', PRIORITY.CASH_FLOW);
    this.accountService = accountService;
    this.stateRegistry  = stateRegistry;
    this.reducedActionTypes = ['WAGES_WITHHELD_APPLY'];
  }

  reduce(state, action) {
    // Design 95 phase 5: when the payroll handler withheld at source, the wage was
    // already credited NET — the money never entered the household's cash, so there
    // is nothing to debit. Debiting anyway would take it twice: once by not crediting
    // it, once again here. A hand-authored WAGES_WITHHELD event carries no flag and
    // keeps the original debit-from-cash behaviour.
    if (action.alreadyNetted !== true) {
      this.accountService.transaction(state[resolveCashKey(this.stateRegistry, 'US', state)], -action.amount, null);
    }
    return this.newState(state, {
      usWithheldYTD: (state.usWithheldYTD ?? 0) + action.amount,
    });
  }
}

/**
 * EVT-48: Self-Employment Income (US) — credit US cash pool, chain SE_INCOME_US_TAX.
 */
export class SeIncomeUsApplyReducer extends AccountServiceReducer {
  static mutatesInPlace = true;  // writes account records in place (design 136 §6.6)
  static type        = 'SeIncomeUsApplyReducer';
  static description = 'Credits the US cash pool with US self-employment income; chains SE_INCOME_US_TAX, and QBI_US_TAX when the job is marked as a §199A qualified or specified service trade.';
  static actionType  = 'SE_INCOME_US_APPLY';

  constructor({ accountService, stateRegistry }) {
    super('SE Income US Apply', PRIORITY.CASH_FLOW);
    this.accountService = accountService;
    this.stateRegistry  = stateRegistry;
    this.reducedActionTypes   = ['SE_INCOME_US_APPLY'];
    this.generatedActionTypes = ['SE_INCOME_US_TAX', 'QBI_US_TAX'];
  }

  reduce(state, action) {
    const { amount, residency, personKey, qbiEligible } = action;
    // Credit the transaction account the handler resolved (design 69, parity with
    // wages); fall back to the single US cash pool for legacy actions.
    // Design 95 §6 phase 2 — honours `splits` when the handler stamped them,
    // otherwise credits the single targetKey exactly as before.
    creditPay(this.accountService, state, action, resolveCashKey(this.stateRegistry, 'US', state));
    // #796: a job marked as a qualified trade (or a specified service trade) is QBI too. The
    // whole amount, as for a business-income row; the SE-tax adjustment is made on the return.
    const qbi = qbiEligible === 'QBI' || qbiEligible === 'SSTB'
      ? [{ type: 'QBI_US_TAX', qbi: amount, source: qbiEligible === 'SSTB' ? 'SSTB' : 'JOB', personKey }]
      : [];
    return this.newState(state, {}, [{ type: 'SE_INCOME_US_TAX', amount, residency, personKey }, ...qbi]);
  }
}

/**
 * Design 134 step 4b: a person's business income (`cfg.businessIncome`), one signed amount a
 * year. Credits the US cash pool (a loss debits it: the household funds the farm's loss) and
 * chains SE_INCOME_US_TAX, so the Schedule F net is ordinary income AND the SECA base, exactly
 * as a self-employed wage is, and QBI_US_TAX, its §199A inputs (step 4e). Records the row's CPI
 * base on its first payment.
 */
export class BusinessIncomeApplyReducer extends AccountServiceReducer {
  static mutatesInPlace = true;  // writes account records in place (design 136 §6.6)
  static type        = 'BusinessIncomeApplyReducer';
  static description = 'Credits the US cash pool with a year of business income (a loss debits it); chains SE_INCOME_US_TAX.';
  static actionType  = 'BUSINESS_INCOME_APPLY';

  constructor({ accountService, stateRegistry }) {
    super('Business Income Apply', PRIORITY.CASH_FLOW);
    this.accountService = accountService;
    this.stateRegistry  = stateRegistry;
    this.reducedActionTypes   = ['BUSINESS_INCOME_APPLY'];
    this.generatedActionTypes = ['SE_INCOME_US_TAX', 'QBI_US_TAX', 'STATE_COMMUNITY_COLLEGE_TAX_PAID'];
  }

  reduce(state, action) {
    const { amount, residency, personKey, businessIncomeId, indexBase, qbiW2Wages = 0, qbiUbia = 0,
      communityCollegeTax = 0 } = action;
    this.accountService.transaction(state[resolveCashKey(this.stateRegistry, 'US', state)], amount, null);
    const bases = state.businessIncomeIndexBase ?? {};
    const updates = bases[businessIncomeId] == null
      ? { businessIncomeIndexBase: { ...bases, [businessIncomeId]: indexBase } }
      : {};
    return this.newState(state, updates, [
      { type: 'SE_INCOME_US_TAX', amount, residency, personKey },
      // §199A (design 134 step 4e): the whole net is QBI before the household's adjustments.
      { type: 'QBI_US_TAX', qbi: amount, w2Wages: qbiW2Wages, ubia: qbiUbia, personKey },
      // Nebraska's community-college credit (step 4f): the property tax inside the net.
      ...(communityCollegeTax > 0
        ? [{ type: 'STATE_COMMUNITY_COLLEGE_TAX_PAID', amount: communityCollegeTax, residency, personKey }]
        : []),
    ]);
  }
}

/**
 * EVT-50: Bonus — credit US cash pool, chain BONUS_TAX.
 */
export class BonusApplyReducer extends AccountServiceReducer {
  static mutatesInPlace = true;  // writes account records in place (design 136 §6.6)
  static type        = 'BonusApplyReducer';
  static description = 'Credits the US cash pool with the bonus amount; chains BONUS_TAX.';
  static actionType  = 'BONUS_APPLY';

  constructor({ accountService, stateRegistry }) {
    super('Bonus Apply', PRIORITY.CASH_FLOW);
    this.accountService = accountService;
    this.stateRegistry  = stateRegistry;
    this.reducedActionTypes   = ['BONUS_APPLY'];
    this.generatedActionTypes = ['BONUS_TAX'];
  }

  reduce(state, action) {
    const { amount, residency, personKey } = action;
    this.accountService.transaction(state[resolveCashKey(this.stateRegistry, 'US', state)], amount, null);
    // A bonus is W-2 wages and belongs wholly to the earner — Australia assesses it
    // to them alone. BonusHandler.resolveBonusEarner picks the person (explicit
    // data.personId, else the sole active earner, else the highest wage), so this
    // always carries a personKey in practice.
    return this.newState(state, {}, [{ type: 'BONUS_TAX', amount, residency, personKey }]);
  }
}

/**
 * EVT-51: Company Sale — credit the destination account with the sale proceeds,
 * zero out the CompanyEquity asset (when the sale is asset-backed), and chain
 * COMPANY_SALE_TAX with the capital gain. Gain = salePrice - costBasis; taxed as
 * a US long-term capital gain (and an AU capital gain when AU-resident).
 */
export class CompanySaleApplyReducer extends AccountServiceReducer {
  static mutatesInPlace = true;  // writes account records in place (design 136 §6.6)
  static type        = 'CompanySaleApplyReducer';
  static description = 'Credits the destination account with company sale proceeds, zeroes the CompanyEquity asset, and chains COMPANY_SALE_TAX with the capital gain.';
  static actionType  = 'COMPANY_SALE_APPLY';

  constructor({ accountService, stateRegistry }) {
    super('Company Sale Apply', PRIORITY.CASH_FLOW);
    this.accountService = accountService;
    this.stateRegistry  = stateRegistry;
    this.reducedActionTypes   = ['COMPANY_SALE_APPLY'];
    this.generatedActionTypes = ['COMPANY_SALE_TAX', 'INTL_TRANSFER_RECORD'];
  }

  reduce(state, action, date) {
    const { salePrice, costBasis, residency, stateKey, destinationKey } = action;
    const eq = stateKey ? state[stateKey] : null;
    // #875 — the stake's own currency, as CollectibleSaleApplyReducer reads it. Every money
    // field here and on COMPANY_SALE_TAX is in it; the tax modules convert on the way in.
    // This reducer used to credit and tax every stake as USD, so an AU stake's AUD price
    // reached a US cash pool and the US return at about 1.5 times its dollar value.
    const country  = eq?.country ?? 'US';
    const currency = assetCurrency(eq) ?? 'USD';
    // Design 149 — a stake priced outside USD has its US basis at its acquisition-date rate
    // (§1.988-2(a)(2)(ii)(B)), re-expressed at today's. A stake is never bought or inherited
    // during a run, so it stands at the plan's opening rate. Exactly `costBasis` for a USD
    // stake or a plan with the measure off.
    const usMul   = usBaseMul(eq, usFxAssetContext(state, eq));
    const usBasis = usMul === 1 ? costBasis : costBasis * usMul;
    const gain    = Math.max(0, salePrice - usBasis);
    const destKey = resolveDestinationCashKey(this.stateRegistry, country, state, destinationKey);
    const { transfer: fxLeg } = creditSaleProceeds(
      this.accountService, state, destKey, salePrice, currency, stateKey, date);
    const stateUpdate = {};
    if (stateKey && eq != null) {
      stateUpdate[stateKey] = { ...eq, value: 0 };
    }

    // AU gain from the s855-45 stepped-up basis (design 72 §3): a vested foreign
    // stake is deemed re-acquired at market value on commencing AU residency, so a
    // post-move sale is AU-assessable only on post-arrival appreciation. The US gain
    // above is unchanged — after the move the two countries hold different bases.
    // Falls back to the raw gain when no AU basis was stamped, so pre-move sales and
    // non-moving scenarios are byte-identical to pre-72 behavior.
    // Design 142 Q3 — the AU base at its acquisition rate, re-expressed at today's.
    // Design 143 phase 5 — s115-105 applies when the owners lived abroad while holding it:
    // after 2027 the stake is measured with its deemed sale undone and is not indexed.
    const saleMs0 = toMs(date) ?? state.currentPeriods?.US?.startMs ?? null;
    const reform  = auScalarReform(state, eq, saleMs0);
    const eqAu    = reform?.asset ?? eq;
    const auBasis = (eqAu?.costBaseByCountry?.AU ?? costBasis) * auBaseMul(eq, auFxContext(state, eq));
    const auGain  = Math.max(0, salePrice - auBasis);
    // AU CGT-reform indexation (design 57): index the stepped-up basis from the
    // deemed-acquisition price level to the sale-year level. Without a stamped level
    // there is nothing to index from, so the real gain is the nominal AU gain.
    let auIndexedGain = auGain;
    if (eq?.acquisitionPriceLevel != null && reform == null) {
      const nowLevel     = state.cpiAccumulator?.AU ?? state.inflationAccumulator?.AU ?? 1;
      const indexedBasis = auBasis * (nowLevel / eq.acquisitionPriceLevel);
      auIndexedGain = Math.max(0, salePrice - indexedBasis);
    }

    // Design 90 §9 step 2 — the signed, §1222-charactered split. A vested company stake
    // is a capital asset held for profit, so §165(c)(2) allows a loss on it; there is no
    // personal-use carve-out of the kind the residence disposal has to apply.
    // Design 83 G7 — the disposal date drives the holding-period split; the period
    // start is only a fallback for a replayed action dispatched without a date.
    const saleMs = toMs(date) ?? state.currentPeriods?.US?.startMs ?? null;
    const { usShortTermGain, usLongTermGain, auShortTermGain, auLongTermGain } =
      singleAssetTermFields({
        proceeds: salePrice, usBasis, auBasis,
        // CompanyEquity carries no US acquisition date — a vested stake is granted and
        // held for years, and the model has never needed the date. Null ⇒ long-term,
        // which is both the right answer here and the safe default (the alternative,
        // short-term, would tax it at ordinary rates on a missing field).
        acquisitionMs:   null,
        // AU DOES have a date: the s855-45 deemed acquisition stamped at the move
        // (design 72 §3). A stake sold within 12 months of arriving is AU short-term
        // even though it is US long-term, which is exactly the split this carries.
        auAcquisitionMs: eq?.acquisitionDateByCountry?.AU ?? null,
        saleMs,
      });

    // Design 76 Gap B: carry the equity's ownership so the AU gain is attributed to
    // its holder rather than halved across the household (mirrors AU_HOUSE_SALE_TAX).
    return this.newState(state, stateUpdate, [...(fxLeg ? [fxLeg] : []),
      { type: 'COMPANY_SALE_TAX', gain, auGain, auIndexedGain, residency,
      usShortTermGain, usLongTermGain, auShortTermGain, auLongTermGain,
      // Design 132 — the s112-160 deferred gain of a stake held across 1 July 2027.
      ...scalarDeferredGainFields(eqAu, saleMs, auBaseMul(eq, auFxContext(state, eq))),
      ...scalarPost2027DiscountFields(reform, auGain, saleMs),
      // Sale detail for Schedule D / Form 8949 (mirrors US_HOUSE_SALE_TAX). `gain`
      // alone identifies the tax, not the disposal — a return has to show what was
      // sold, for how much, and against what basis.
      proceeds: salePrice, costBasis, description: stateKey || 'Company Equity',
      // Written only for a stake priced outside USD, so a USD sale's action is unchanged.
      ...(currency === 'USD' ? {} : { currency, stateKey }),
      ...(usMul === 1 ? {} : { usCostBasis: +usBasis.toFixed(2) }),   // design 149
      ownershipType: eq?.ownershipType, ownerId: eq?.ownerId, owners: eq?.owners }]);
  }
}

// ─── Handlers ─────────────────────────────────────────────────────────────────

export class SsIncomeHandler extends HandlerEntry {
  static type        = 'SsIncomeHandler';
  static description = 'Dispatches SS_INCOME_APPLY with the monthly SS amount and AU residency flag.';
  static eventType   = 'SS_INCOME';

  constructor() {
    super(null, 'Social Security Income');
    this.generatedActionTypes = ['SS_INCOME_APPLY', 'RECORD_FIELD_VALUE', 'RECORD_BALANCE'];
  }

  call({ data, state }) {
    const cashKey = state.usSavingsAccount != null ? 'usSavingsAccount' : 'checkingAccount';
    return [
      { type: 'SS_INCOME_APPLY', amount: data.amount, residency: state.people?.[Object.keys(state.people ?? {})[0]]?.residency ?? null },
      new FieldValueAction('ss_income', 'Social Security Income', data.amount),
      new RecordBalanceAction(`${cashKey}.balance`, cashKey),
    ];
  }
}

export class WagesIncomeHandler extends HandlerEntry {
  static type        = 'WagesIncomeHandler';
  static description = 'Dispatches WAGES_INCOME_APPLY with gross wages amount and AU residency flag.';
  static eventType   = 'WAGES_INCOME';

  constructor() {
    super(null, 'Wages Income');
    this.generatedActionTypes = ['WAGES_INCOME_APPLY', 'RECORD_FIELD_VALUE', 'RECORD_BALANCE'];
  }

  call({ data, state }) {
    const cashKey = state.usSavingsAccount != null ? 'usSavingsAccount' : 'checkingAccount';
    return [
      { type: 'WAGES_INCOME_APPLY', amount: data.amount, residency: state.people?.[Object.keys(state.people ?? {})[0]]?.residency ?? null },
      new FieldValueAction('wages_income', 'Wages Income', data.amount),
      new RecordBalanceAction(`${cashKey}.balance`, cashKey),
    ];
  }
}

export class WagesWithheldHandler extends HandlerEntry {
  static type        = 'WagesWithheldHandler';
  static description = 'Dispatches WAGES_WITHHELD_APPLY with the withheld tax amount.';
  static eventType   = 'WAGES_WITHHELD';

  constructor() {
    super(null, 'Wages Withheld');
    this.generatedActionTypes = ['WAGES_WITHHELD_APPLY', 'RECORD_FIELD_VALUE', 'RECORD_BALANCE'];
  }

  call({ data, state }) {
    const cashKey = state.usSavingsAccount != null ? 'usSavingsAccount' : 'checkingAccount';
    return [
      { type: 'WAGES_WITHHELD_APPLY', amount: data.amount },
      new FieldValueAction('wages_withheld', 'Wages Withheld', data.amount),
      new RecordBalanceAction(`${cashKey}.balance`, cashKey),
    ];
  }
}

export class SeIncomeUsHandler extends HandlerEntry {
  static type        = 'SeIncomeUsHandler';
  static description = 'Dispatches SE_INCOME_US_APPLY with the self-employment income amount and AU residency flag.';
  static eventType   = 'SE_INCOME_US';

  constructor() {
    super(null, 'Self-Employment Income (US)');
    this.generatedActionTypes = ['SE_INCOME_US_APPLY', 'RECORD_FIELD_VALUE', 'RECORD_BALANCE'];
  }

  call({ data, state }) {
    const cashKey = state.usSavingsAccount != null ? 'usSavingsAccount' : 'checkingAccount';
    return [
      { type: 'SE_INCOME_US_APPLY', amount: data.amount, residency: state.people?.[Object.keys(state.people ?? {})[0]]?.residency ?? null },
      new FieldValueAction('se_income_us', 'Self-Employment Income (US)', data.amount),
      new RecordBalanceAction(`${cashKey}.balance`, cashKey),
    ];
  }
}

/**
 * Design 134 step 4b: one year of a `cfg.businessIncome` row. The row's figures are in the
 * money of its first payment; each later year is scaled by US CPI since then.
 */
export class BusinessIncomeHandler extends HandlerEntry {
  static type        = 'BusinessIncomeHandler';
  static description = 'Dispatches BUSINESS_INCOME_APPLY with a year of a business-income row, indexed by US CPI since its first payment.';
  static eventType   = 'BUSINESS_INCOME';

  constructor() {
    super(null, 'Business Income');
    this.generatedActionTypes = ['BUSINESS_INCOME_APPLY', 'RECORD_FIELD_VALUE', 'RECORD_BALANCE'];
  }

  call({ data, state }) {
    const cashKey   = state.usSavingsAccount != null ? 'usSavingsAccount' : 'checkingAccount';
    const personKey = data.personId;
    const residency = state.people?.[personKey]?.residency ?? null;
    const accNow    = state.inflationAccumulator?.US ?? 1;
    const accBase   = state.businessIncomeIndexBase?.[data.businessIncomeId] ?? null;
    const { net, neCommunityCollegeTax, factor } = businessIncomeAmounts(data, accNow, accBase);
    return [
      { type: 'BUSINESS_INCOME_APPLY', amount: net, residency, personKey,
        businessIncomeId: data.businessIncomeId, indexBase: accBase ?? accNow,
        // Which farm MC path paid this year (design 134 step 4d); null for the deterministic run.
        farmPathSeed: data.farmPathSeed ?? null,
        // §199A wage and property limits (design 134 Q30), in the row's first-year money.
        qbiW2Wages: Number(data.qbiW2Wages ?? 0) * factor, qbiUbia: Number(data.qbiUbia ?? 0) * factor,
        communityCollegeTax: neCommunityCollegeTax },
      new FieldValueAction('business_income', 'Business Income (Schedule F)', net),
      new RecordBalanceAction(`${cashKey}.balance`, cashKey),
    ];
  }
}

/** One warning per session for an unattributed bonus, not one per event. */
let _warnedBonusFallback = false;

/**
 * Resolve which person a bonus belongs to (design 76 P5).
 *
 * A bonus is W-2 wages and belongs wholly to the person who earned it — Australia
 * assesses it to them alone, and personal services income is never apportionable.
 * The BONUS event historically carried no person, so this resolves one:
 *
 *   1. `data.personId`, when the event names an earner. Always preferred.
 *   2. The only person still drawing wages on this date. Unambiguous whenever one
 *      spouse has retired, which is the common case for a bonus late in a career.
 *   3. The highest earner among those still working, else the highest earner overall.
 *      A deterministic tie-break rather than a coin flip.
 *
 * This used to be allowed to fall through to a household scalar, which
 * `computeAuTaxPerPerson` then split by headcount. That option is gone: the scalars
 * were deleted once every other income type attributed, and an unresolved bonus would
 * now be *dropped* from the AU return rather than merely mis-split. A documented
 * inference beats silently losing the income, and case 3 warns so it is visible.
 *
 * @returns {string|null} personKey, or null when the household has no people at all
 */
export function resolveBonusEarner(state, data, date) {
  const people = state?.people ?? {};
  const keys   = Object.keys(people).filter(k => people[k] != null);
  if (keys.length === 0) return null;

  // (1) Explicit.
  if (data?.personId != null && people[data.personId] != null) return data.personId;

  // (2) Exactly one person is still working. The same predicate PayrollHandler uses
  // (design 116: `employment.js` is the single definition).
  const working = keys.filter(k => wageAt(people[k], date, state) > 0);
  if (working.length === 1) return working[0];

  // (3) Highest wage among the plausible set; deterministic, and warned about. A person
  // with job spells is ranked by their wage on the date; a legacy person by their flat
  // wage, retired or not, exactly as before.
  const pool = working.length > 0 ? working : keys;
  const wageOf = k => (hasSpells(people[k]) ? wageAt(people[k], date, state)
                                            : (people[k].monthlyWage ?? 0));
  const best = pool.reduce((a, b) => (wageOf(b) > wageOf(a) ? b : a), pool[0]);
  if (keys.length > 1 && !_warnedBonusFallback) {
    _warnedBonusFallback = true;
    console.warn(
      `[design 76] A BONUS event carries no personId and more than one earner is plausible; `
      + `attributing it to "${people[best].name || best}" (highest wage). Australia assesses a bonus `
      + `to the person who earned it, so set the event's data.personId to make this explicit.`);
  }
  return best;
}

export class BonusHandler extends HandlerEntry {
  static type        = 'BonusHandler';
  static description = 'Dispatches BONUS_APPLY with the bonus amount, the earning person, and their AU residency flag.';
  static eventType   = 'BONUS';

  constructor() {
    super(null, 'Bonus');
    this.generatedActionTypes = ['BONUS_APPLY', 'RECORD_FIELD_VALUE', 'RECORD_BALANCE'];
  }

  call({ data, state, date }) {
    const cashKey   = state.usSavingsAccount != null ? 'usSavingsAccount' : 'checkingAccount';
    const personKey = resolveBonusEarner(state, data, date);
    // Residency of the EARNER, not of whoever happens to be first in state.people —
    // it decides whether Australia assesses this bonus at all.
    const residency = state.people?.[personKey]?.residency
      ?? state.people?.[Object.keys(state.people ?? {})[0]]?.residency ?? null;
    // An authored bonus (`cfg.bonuses`) is in today's money, like a job's wage, and is
    // paid in the money of its date. A bonus scheduled directly carries a nominal amount.
    const amount = data.todaysMoney ? data.amount * (state.inflationAccumulator?.US ?? 1) : data.amount;
    return [
      { type: 'BONUS_APPLY', amount, residency, personKey },
      new FieldValueAction('bonus', 'Bonus', amount),
      new RecordBalanceAction(`${cashKey}.balance`, cashKey),
    ];
  }
}

export class CompanySaleHandler extends HandlerEntry {
  static type        = 'CompanySaleHandler';
  static description = 'Dispatches COMPANY_SALE_APPLY with sale price, cost basis, residency, backing asset stateKey, and resolved destination account.';
  static eventType   = 'COMPANY_SALE';

  constructor() {
    super(null, 'Company Sale');
    this.generatedActionTypes = ['COMPANY_SALE_APPLY', 'RECORD_BALANCE'];
  }

  call({ data, state }) {
    const equityState    = data.stateKey ? state[data.stateKey] : null;
    const destinationKey = resolveDestinationKey(state, data.saleDestinationAccount);
    return [
      {
        type:         'COMPANY_SALE_APPLY',
        salePrice:    data.salePrice ?? equityState?.value ?? 0,
        costBasis:    data.costBasis,
        residency:    state.people?.[Object.keys(state.people ?? {})[0]]?.residency ?? null,
        stateKey:     data.stateKey ?? null,
        destinationKey,
      },
      new RecordBalanceAction(`${destinationKey}.balance`, destinationKey),
    ];
  }
}

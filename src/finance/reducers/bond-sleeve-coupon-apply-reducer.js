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
import { mergeCouponReinvestLots } from '../holdings/holdings-earnings.js';
import { addValue } from '../holdings/holding-utils.js';
import { creditDerivedIncome } from '../assets/investment-account.js';
import { Holding } from '../holdings/holding.js';
import { ALLOCATION } from '../holdings/allocation.js';
import { resolveRateKey } from '../holdings/default-allocations.js';
import { superFundTaxRateOn } from '../account-rules/au/au-super-classes.js';
import { auFxStampRate } from '../holdings/au-fx-basis.js';
import { usFxStamp } from '../holdings/us-fx-basis.js';

/**
 * Handles BOND_SLEEVE_COUPON_APPLY actions — coupon interest on the BOND sleeve of
 * an equity-served account (IRA / 401k / Roth / super / au-stock).
 *
 * Sibling of {@link CashSleeveInterestApplyReducer} (design 60). Credits `amount`
 * to the account balance (the paired HoldingTransactActions the handler emits
 * reinvest the coupon into the BOND holding and re-sync the balance to the same
 * value, so this reducer only bumps the scalar — mirroring StockEarningsApplyReducer).
 * Then applies tax by `taxMode`:
 *
 *   - 'deferred' → tax-deferred/free wrapper (401k/IRA/Roth): balance only,
 *                  no immediate tax; the eventual withdrawal taxes the grown balance.
 *   - 'super'    → an AU super fund (design 105 §8). A coupon is the FUND's ordinary
 *                  income (s6-5): it pays 15% in accumulation, 0% in pension phase
 *                  (s295-385/390), out of the coupon itself. The net is reinvested and
 *                  the tax chains SUPER_EARNINGS_TAX, into fund tax.
 *   - 'au'       → chains AU_SAVINGS_EARNINGS_TAX { amount, residency } so the AU
 *                  tax module folds the coupon into auOrdinaryIncomeYTD (interest is
 *                  AU ordinary income), matching cash-sleeve interest.
 *   - 'us'       → chains BOND_COUPON_TAX { amount, stateTaxableAmount, residency },
 *                  reusing the design-59 tax path: full coupon is federal ordinary
 *                  income (+NIIT) and, when AU-resident, AU-worldwide relieved by
 *                  FITO; `stateTaxableAmount` (coupon excluding Treasury holdings)
 *                  is the state-taxable portion (31 U.S.C. § 3124). No wired account
 *                  uses 'us' today (US_STOCK bonds use INTL_BOND_COUPON); present for
 *                  symmetry/completeness.
 */
export class BondSleeveCouponApplyReducer extends Reducer {
  static description = 'Credits bond-sleeve coupon interest to an equity-served account and applies tax per the action\'s taxMode (deferred: none / au: AU ordinary / us: BOND_COUPON_TAX federal+state+FITO).';
  static type        = 'BondSleeveCouponApplyReducer';
  static actionType  = 'BOND_SLEEVE_COUPON_APPLY';

  constructor({ accountService, stateRegistry } = {}) {  // deps accepted for API symmetry
    super('Bond Sleeve Coupon Apply', PRIORITY.CASH_FLOW);
    this.reducedActionTypes   = ['BOND_SLEEVE_COUPON_APPLY'];
    this.generatedActionTypes = ['AU_SAVINGS_EARNINGS_TAX', 'BOND_COUPON_TAX', 'SUPER_EARNINGS_TAX'];
  }

  reduce(state, action, date) {
    const { amount, federalTaxableAmount, stateTaxableAmount, taxMode = 'deferred', residency } = action;
    const key  = action.stateKey;
    const acct = state[key];
    if (!acct || !(amount > 0)) return this.newState(state);

    // Design 105 §8 — a super fund pays its tax out of the coupon, so only the net is
    // reinvested. Each bucket shrinks by the same rate, so the vintage lots are unchanged
    // in kind and simply smaller.
    const fundRate = taxMode === 'super' ? superFundTaxRateOn(state, acct, date) : 0;
    const rawBuckets = action._reinvestBuckets;
    const buckets = fundRate > 0 && Array.isArray(rawBuckets)
      ? rawBuckets.map(b => ({ ...b, amount: +((b.amount ?? 0) * (1 - fundRate)).toFixed(2) }))
      : rawBuckets;
    const credited = fundRate > 0
      ? (Array.isArray(buckets) && buckets.length
        ? +buckets.reduce((s, b) => s + (b.amount ?? 0), 0).toFixed(2)
        : +(amount * (1 - fundRate)).toFixed(2))
      : amount;

    // §G10b reinvestment risk: reinvest the coupon into a new-vintage BOND lot at the
    // prevailing yield (the handler no longer emits per-source reinvest actions). Sync
    // the balance to Σ marketValue so §4.4 holds. Absent buckets (direct-reduce unit
    // tests / pre-G10b callers) ⇒ credit the scalar balance only (holdings synced
    // elsewhere by the handler's HoldingTransactActions).
    let nextAcct;
    if (action._payToCash) {
      // Design 135 — the account elected payout: the coupon lands in its CASH sleeve (a ladder's
      // coupons are spending money, not a bond fund). Basis moves with it: cash is at par. A
      // sleeve spent to zero has been pruned, so the coupon opens a new one, built as the
      // pool-flow purchase opens a sleeve (a rateKey that matches its allocation).
      const holdings = (acct.holdings ?? []).slice();
      const cashIdx = holdings.findIndex(h => h?.allocation === ALLOCATION.CASH);
      if (cashIdx >= 0) {
        holdings[cashIdx] = addValue(holdings[cashIdx], credited);
      } else {
        holdings.push(new Holding({
          id: `coupon-cash-${key}-${action._reinvestYear ?? date?.getUTCFullYear?.() ?? 0}`,
          allocation: ALLOCATION.CASH, marketValue: credited, costBasis: credited,
          rateKey: resolveRateKey(acct.country, ALLOCATION.CASH, acct.role),
          purchaseDate: date ?? null, label: 'Coupons paid out',
        }));
      }
      const balance = +holdings.reduce((s, h) => s + (h?.marketValue ?? 0), 0).toFixed(2);
      nextAcct = { ...acct, ...creditDerivedIncome(acct, credited), holdings, balance };
    } else if (Array.isArray(buckets) && buckets.length) {
      const holdings = mergeCouponReinvestLots(acct.holdings ?? [], {
        stateKey: key, buckets, prevailingRate: action._prevailingRate,
        year: action._reinvestYear, purchaseMs: action._reinvestPurchaseMs,
        priceLevel: state.cpiAccumulator?.AU ?? state.inflationAccumulator?.AU ?? 1,
        securities: state.securities ?? null,
        auFxRate: auFxStampRate(state, acct),   // design 142
        ...usFxStamp(state, acct),              // design 149 phase 3
      });
      const balance = +holdings.reduce((s, h) => s + (h?.marketValue ?? 0), 0).toFixed(2);
      // Design 84 G2 — a coupon is DERIVED income; the ledger moves with the balance.
      nextAcct = { ...acct, ...creditDerivedIncome(acct, credited), holdings, balance };
    } else {
      nextAcct = { ...acct, ...creditDerivedIncome(acct, credited), balance: acct.balance + credited };
    }
    const base = { ...state, [key]: nextAcct };

    if (taxMode === 'deferred') {
      // 401k / IRA / Roth — no immediate tax; taxed (or not, for Roth) on withdrawal.
      return this.newState(base);
    }

    if (taxMode === 'super') {
      return this.newState(base, {}, fundRate > 0
        ? [{ type: 'SUPER_EARNINGS_TAX', amount, stateKey: key, taxRate: fundRate }]
        : []);
    }

    if (taxMode === 'au') {
      // AU-source coupon interest → AU ordinary income via the shared AU tax path.
      return this.newState(base, {}, [{ type: 'AU_SAVINGS_EARNINGS_TAX', amount, residency, stateKey: key }]);
    }

    // taxMode === 'us' — route through the design-59 bond-coupon tax classification
    // so the Treasury state-exemption split and FITO relief are applied consistently.
    return this.newState(base, {}, [{ type: 'BOND_COUPON_TAX', amount, federalTaxableAmount, stateTaxableAmount, residency, stateKey: key }]);
  }
}

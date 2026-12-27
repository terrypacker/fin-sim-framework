/*
 * Copyright (c) 2026 Terry Packer.
 *
 * Licensed under the Apache License, Version 2.0 (the "License");
 * you may not use this file except in compliance with the License.
 * You may obtain a copy of the License at
 *
 *     http://www.apache.org/licenses/LICENSE-2.0
 */

import { deferredGainFields, post2027DiscountFields } from '../../tax/au/au-cgt-2027-constants.js';
import { auSpellsForDisposal } from '../../tax/au/au-residency-tests.js';
import { Reducer, PRIORITY, AccountServiceReducer } from '../../../simulation-framework/reducers.js';
import { HandlerEntry }       from '../../../simulation-framework/handlers.js';
import { RecordBalanceAction } from '../../../simulation-framework/actions.js';
import { consumeHoldings } from '../../holdings/holdings-fifo.js';
import { usFxContext, usDisposalBases } from '../../holdings/us-fx-basis.js';
import { disposalTermFields, pficOrdinaryFields, auCpiRate } from '../../holdings/holding-period.js';
import { resolveDrawdownSelection, withRebalanceCoupling } from '../../holdings/holdings-selection.js';
import { resolveCashKey } from '../cash-routing.js';
import { reinvestDividend, lotVintage } from '../../holdings/holding-utils.js';
import { section988ForBondPrincipal } from '../bond-currency-basis.js';
import { toMs } from '../main-residence.js';
import { withoutTraditionalSecurity } from '../../tax/au/au-traditional-security.js';

/** Resolve the AU cash pool (legacy tail; prefer resolveCashKey for routing). */
const auCash = (state) => state.auSavingsAccount ?? state.checkingAccount;

/**
 * The franking facts an action states about its dividend, for the tax action it chains.
 * Design 90 §8 — the credit is sized from these on the tax side, so the reinvest and cash
 * branches must both forward them, or a partly franked dividend is grossed up as if fully
 * franked (#902). Absent ⇒ no key.
 */
const frankingFields = (action) => ({
  ...(action.frankedPercent   != null ? { frankedPercent:   action.frankedPercent }   : {}),
  ...(action.corporateTaxRate != null ? { corporateTaxRate: action.corporateTaxRate } : {}),
});

// ─── Reducers ─────────────────────────────────────────────────────────────────

/**
 * EVT-26: AU franked dividend (resident) — stays in account. Chains
 * AU_DIVIDEND_FRANKED_RESIDENT_TAX.
 *
 * Credits `balance` ONLY. `auStockAccount` is a brokerage, and a brokerage has no
 * contribution/earnings ledger — its basis lives per-lot on `Holding.costBasis`
 * (design 53 §2). `contributionBasis`/`earningsBasis` are the retirement-wrapper
 * deferral ledger, and ScenarioLoader's `_normalizeRetirementBasis` deliberately
 * skips brokerage roles, so on this account they are `undefined`.
 */
export class AuDividendFrankedResidentApplyReducer extends AccountServiceReducer {
  static type        = 'AuDividendFrankedResidentApplyReducer';
  static description = 'Adds franked dividend to auStockAccount; chains AU_DIVIDEND_FRANKED_RESIDENT_TAX.';
  static actionType  = 'AU_DIVIDEND_FRANKED_RESIDENT_APPLY';

  constructor({ accountService, stateRegistry }) {  // accountService unused but accepted for API symmetry
    super('AU Franked Dividend Resident Apply', PRIORITY.CASH_FLOW);
    this.reducedActionTypes   = ['AU_DIVIDEND_FRANKED_RESIDENT_APPLY'];
    this.generatedActionTypes = ['AU_DIVIDEND_FRANKED_RESIDENT_TAX'];
  }

  reduce(state, action) {
    // Per-account (design 55 §7 / 76 Gap C): honor a handler-stamped stateKey so
    // multiple AU brokerage accounts each credit — and are taxed to — their own
    // owner. Falls back to the canonical key for legacy dispatchers and old saves.
    const key = action.stateKey ?? 'auStockAccount';
    const sa = state[key];
    return this.newState(
      state,
      {
        [key]: {
          ...sa,
          balance: sa.balance + action.amount,
          // Design 106 §5 — the reinvestment is a PURCHASE: it opens this year's vintage
          // lot in the security that paid, carrying the basis the dividend was taxed on.
          // The AU path used to grow the PAYING lot instead, through `holdingActions` the
          // handler emitted, with `costBasisDelta: 0`. Both halves of that were wrong:
          // design 93 §5.0a says a purchase is a new lot (the paying lot was bought on a
          // different day, and FIFO, HIFO and the Division 115 12-month gate all read that
          // date), and a taxed dividend that adds no basis is taxed AGAIN as gain at
          // disposal — design 94 F3. The US path has done it this way since design 93.
          holdings: reinvestDividend(sa.holdings, action.amount, {
            slices: action._bySecurity, stateKey: key, ...lotVintage(state, sa),
            label: 'Reinvested dividends',
          }),
        },
      },
      [{ type: 'AU_DIVIDEND_FRANKED_RESIDENT_TAX', amount: action.amount, stateKey: key, ...frankingFields(action) }]
    );
  }
}

/**
 * EVT-27: AU franked dividend (non-resident) — stays in account, no AU tax.
 * Chains AU_DIVIDEND_FRANKED_NONRESIDENT_TAX (US ordinary income only — Australia
 * exempts the franked part under ITAA 1936 s128B(3)(ga), but a US citizen is taxed
 * on worldwide income regardless). See the tax module for the full reasoning.
 */
export class AuDividendFrankedNonResidentApplyReducer extends AccountServiceReducer {
  static type        = 'AuDividendFrankedNonResidentApplyReducer';
  static description = 'Adds franked dividend to auStockAccount for non-residents; chains AU_DIVIDEND_FRANKED_NONRESIDENT_TAX (US ordinary income, no AU tax).';
  static actionType  = 'AU_DIVIDEND_FRANKED_NONRESIDENT_APPLY';

  constructor({ accountService, stateRegistry }) {  // accountService unused but accepted for API symmetry
    super('AU Franked Dividend Non-Resident Apply', PRIORITY.CASH_FLOW);
    this.reducedActionTypes   = ['AU_DIVIDEND_FRANKED_NONRESIDENT_APPLY'];
    this.generatedActionTypes = ['AU_DIVIDEND_FRANKED_NONRESIDENT_TAX'];
  }

  reduce(state, action) {
    // Per-account (design 55 §7 / 76 Gap C) — see the sibling reducers above.
    const key = action.stateKey ?? 'auStockAccount';
    const sa = state[key];
    return this.newState(
      state,
      {
        // Credits `balance` ONLY, matching the resident sibling above. This used to
        // also add `action.amount` to `contributionBasis` and `earningsBasis` —
        // following the (now corrected) "increases all bases" note on EVT-26. Those
        // fields are `undefined` on a brokerage account, so `undefined + amount`
        // wrote NaN into state on the first non-resident franked dividend and it
        // stayed NaN for the rest of the run. Nothing recomputed them, and
        // ScenarioSerializer's `account.earningsBasis ?? 0` does not catch NaN
        // (nullish coalescing only guards null/undefined), so a save taken after
        // such a run persisted the NaN as JSON `null`.
        [key]: {
          ...sa,
          balance: sa.balance + action.amount,
          // Design 106 §5 — the reinvestment is a PURCHASE: it opens this year's vintage
          // lot in the security that paid, carrying the basis the dividend was taxed on.
          // The AU path used to grow the PAYING lot instead, through `holdingActions` the
          // handler emitted, with `costBasisDelta: 0`. Both halves of that were wrong:
          // design 93 §5.0a says a purchase is a new lot (the paying lot was bought on a
          // different day, and FIFO, HIFO and the Division 115 12-month gate all read that
          // date), and a taxed dividend that adds no basis is taxed AGAIN as gain at
          // disposal — design 94 F3. The US path has done it this way since design 93.
          holdings: reinvestDividend(sa.holdings, action.amount, {
            slices: action._bySecurity, stateKey: key, ...lotVintage(state, sa),
            label: 'Reinvested dividends',
          }),
        },
      },
      [{ type: 'AU_DIVIDEND_FRANKED_NONRESIDENT_TAX', amount: action.amount, stateKey: key }]
    );
  }
}

/**
 * EVT-26c / EVT-27c: AU franked dividend taken as CASH (design 106 §4a).
 *
 * The cash siblings of the two reducers above. Everything about the TAX is identical —
 * a dividend is derived when it is paid, and where the money lands afterwards is not a
 * tax fact — so these chain the same tax actions with the same amount, and the resident
 * branch keeps the s207-20 gross-up and offset it has always had.
 *
 * Two things they must get right, and both are one line:
 *
 *   · **The cash goes to the AU transaction account, not to the brokerage.** Routed
 *     through `resolveCashKey` like every other AU credit (design 55 §7.4), so a
 *     household that has flagged a checking account is paid there.
 *   · **The TAX action carries the SOURCE brokerage's stateKey, not the destination's.**
 *     `resolveAttributionAsset` uses it to attribute the income — and the franking
 *     credit — to an owner (design 76 Gap C). Stamping the cash account would hand a
 *     spouse's dividend, and the offset on it, to whoever owns the transaction account.
 *
 * And one thing they must NOT do: emit `holdingActions`. The reinvest path grows the
 * paying lots; on this path the money leaves the account, so the lots are untouched and
 * the balance follows Σ marketValue as it always does.
 */
class AuDividendFrankedCashApplyReducerBase extends AccountServiceReducer {
  static mutatesInPlace = true;  // writes account records in place (design 136 §6.6)
  constructor({ accountService, stateRegistry }, { name, actionType, taxType }) {
    super(name, PRIORITY.CASH_FLOW);
    this.accountService       = accountService;
    this.stateRegistry        = stateRegistry;
    this._taxType             = taxType;
    this.reducedActionTypes   = [actionType];
    this.generatedActionTypes = [taxType];
  }

  reduce(state, action, date) {
    const sourceKey = action.stateKey ?? 'auStockAccount';
    const cashKey   = resolveCashKey(this.stateRegistry, 'AU', state);
    this.accountService.transaction(state[cashKey], action.amount, date);
    return this.newState(
      state, {},
      [{
        type: this._taxType, amount: action.amount, stateKey: sourceKey,
        ...frankingFields(action),
      }]
    );
  }
}

/** EVT-26c: franked dividend (resident), paid out as cash. */
export class AuDividendFrankedResidentCashApplyReducer extends AuDividendFrankedCashApplyReducerBase {
  static type        = 'AuDividendFrankedResidentCashApplyReducer';
  static description = 'Pays a resident franked dividend out to the AU transaction account; chains AU_DIVIDEND_FRANKED_RESIDENT_TAX against the PAYING account (design 106 §4a).';
  static actionType  = 'AU_DIVIDEND_FRANKED_RESIDENT_CASH_APPLY';

  constructor(services) {
    super(services, {
      name:       'AU Franked Dividend Resident Cash Apply',
      actionType: 'AU_DIVIDEND_FRANKED_RESIDENT_CASH_APPLY',
      taxType:    'AU_DIVIDEND_FRANKED_RESIDENT_TAX',
    });
  }
}

/** EVT-27c: franked dividend (non-resident), paid out as cash. */
export class AuDividendFrankedNonResidentCashApplyReducer extends AuDividendFrankedCashApplyReducerBase {
  static type        = 'AuDividendFrankedNonResidentCashApplyReducer';
  static description = 'Pays a non-resident franked dividend out to the AU transaction account; chains AU_DIVIDEND_FRANKED_NONRESIDENT_TAX (US ordinary income, no AU tax) against the PAYING account (design 106 §4a).';
  static actionType  = 'AU_DIVIDEND_FRANKED_NONRESIDENT_CASH_APPLY';

  constructor(services) {
    super(services, {
      name:       'AU Franked Dividend Non-Resident Cash Apply',
      actionType: 'AU_DIVIDEND_FRANKED_NONRESIDENT_CASH_APPLY',
      taxType:    'AU_DIVIDEND_FRANKED_NONRESIDENT_TAX',
    });
  }
}

/**
 * EVT-28c: unfranked dividend (resident), paid out as cash.
 *
 * The cash sibling of the unfranked reinvest reducer below, and the branch an ex-AU lot's
 * distribution takes when its account pays dividends out. The base class is the franked
 * one's, unchanged: it moves the cash and forwards the franking fields only when the
 * action carries them, and an unfranked dividend carries none.
 */
export class AuDividendUnfrankedResidentCashApplyReducer extends AuDividendFrankedCashApplyReducerBase {
  static type        = 'AuDividendUnfrankedResidentCashApplyReducer';
  static description = 'Pays a resident unfranked dividend out to the AU transaction account; chains AU_DIVIDEND_UNFRANKED_RESIDENT_TAX against the PAYING account.';
  static actionType  = 'AU_DIVIDEND_UNFRANKED_RESIDENT_CASH_APPLY';

  constructor(services) {
    super(services, {
      name:       'AU Unfranked Dividend Resident Cash Apply',
      actionType: 'AU_DIVIDEND_UNFRANKED_RESIDENT_CASH_APPLY',
      taxType:    'AU_DIVIDEND_UNFRANKED_RESIDENT_TAX',
    });
  }
}

/** EVT-29c: unfranked dividend (non-resident), paid out as cash (#902). */
export class AuDividendUnfrankedNonResidentCashApplyReducer extends AuDividendFrankedCashApplyReducerBase {
  static type        = 'AuDividendUnfrankedNonResidentCashApplyReducer';
  static description = 'Pays a non-resident unfranked dividend out to the AU transaction account; chains AU_DIVIDEND_UNFRANKED_NONRESIDENT_TAX (US ordinary income, AU withholding) against the PAYING account.';
  static actionType  = 'AU_DIVIDEND_UNFRANKED_NONRESIDENT_CASH_APPLY';

  constructor(services) {
    super(services, {
      name:       'AU Unfranked Dividend Non-Resident Cash Apply',
      actionType: 'AU_DIVIDEND_UNFRANKED_NONRESIDENT_CASH_APPLY',
      taxType:    'AU_DIVIDEND_UNFRANKED_NONRESIDENT_TAX',
    });
  }
}

/**
 * EVT-28: AU unfranked dividend (resident) — stays in account.
 * Chains AU_DIVIDEND_UNFRANKED_RESIDENT_TAX.
 */
export class AuDividendUnfrankedResidentApplyReducer extends AccountServiceReducer {
  static type        = 'AuDividendUnfrankedResidentApplyReducer';
  static description = 'Adds unfranked dividend to auStockAccount; chains AU_DIVIDEND_UNFRANKED_RESIDENT_TAX.';
  static actionType  = 'AU_DIVIDEND_UNFRANKED_RESIDENT_APPLY';

  constructor({ accountService, stateRegistry }) {  // accountService unused but accepted for API symmetry
    super('AU Unfranked Dividend Resident Apply', PRIORITY.CASH_FLOW);
    this.reducedActionTypes   = ['AU_DIVIDEND_UNFRANKED_RESIDENT_APPLY'];
    this.generatedActionTypes = ['AU_DIVIDEND_UNFRANKED_RESIDENT_TAX'];
  }

  reduce(state, action) {
    // Per-account (design 55 §7 / 76 Gap C): honor a handler-stamped stateKey so
    // multiple AU brokerage accounts each credit — and are taxed to — their own
    // owner. Falls back to the canonical key for legacy dispatchers and old saves.
    const key = action.stateKey ?? 'auStockAccount';
    const sa = state[key];
    return this.newState(
      state,
      {
        [key]: {
          ...sa,
          balance: sa.balance + action.amount,
          // Design 106 §5 — the reinvestment is a PURCHASE: it opens this year's vintage
          // lot in the security that paid, carrying the basis the dividend was taxed on.
          // The AU path used to grow the PAYING lot instead, through `holdingActions` the
          // handler emitted, with `costBasisDelta: 0`. Both halves of that were wrong:
          // design 93 §5.0a says a purchase is a new lot (the paying lot was bought on a
          // different day, and FIFO, HIFO and the Division 115 12-month gate all read that
          // date), and a taxed dividend that adds no basis is taxed AGAIN as gain at
          // disposal — design 94 F3. The US path has done it this way since design 93.
          holdings: reinvestDividend(sa.holdings, action.amount, {
            slices: action._bySecurity, stateKey: key, ...lotVintage(state, sa),
            label: 'Reinvested dividends',
          }),
        },
      },
      [{ type: 'AU_DIVIDEND_UNFRANKED_RESIDENT_TAX', amount: action.amount, stateKey: key }]
    );
  }
}

/**
 * EVT-29: AU unfranked dividend (non-resident) — stays in account.
 * Chains AU_DIVIDEND_UNFRANKED_NONRESIDENT_TAX.
 */
export class AuDividendUnfrankedNonResidentApplyReducer extends AccountServiceReducer {
  static type        = 'AuDividendUnfrankedNonResidentApplyReducer';
  static description = 'Adds unfranked dividend to auStockAccount for non-residents; chains AU_DIVIDEND_UNFRANKED_NONRESIDENT_TAX.';
  static actionType  = 'AU_DIVIDEND_UNFRANKED_NONRESIDENT_APPLY';

  constructor({ accountService, stateRegistry }) {  // accountService unused but accepted for API symmetry
    super('AU Unfranked Dividend Non-Resident Apply', PRIORITY.CASH_FLOW);
    this.reducedActionTypes   = ['AU_DIVIDEND_UNFRANKED_NONRESIDENT_APPLY'];
    this.generatedActionTypes = ['AU_DIVIDEND_UNFRANKED_NONRESIDENT_TAX'];
  }

  reduce(state, action) {
    // Per-account (design 55 §7 / 76 Gap C): honor a handler-stamped stateKey so
    // multiple AU brokerage accounts each credit — and are taxed to — their own
    // owner. Falls back to the canonical key for legacy dispatchers and old saves.
    const key = action.stateKey ?? 'auStockAccount';
    const sa = state[key];
    return this.newState(
      state,
      {
        [key]: {
          ...sa,
          balance: sa.balance + action.amount,
          // Design 106 §5 — the reinvestment is a PURCHASE: it opens this year's vintage
          // lot in the security that paid, carrying the basis the dividend was taxed on.
          // The AU path used to grow the PAYING lot instead, through `holdingActions` the
          // handler emitted, with `costBasisDelta: 0`. Both halves of that were wrong:
          // design 93 §5.0a says a purchase is a new lot (the paying lot was bought on a
          // different day, and FIFO, HIFO and the Division 115 12-month gate all read that
          // date), and a taxed dividend that adds no basis is taxed AGAIN as gain at
          // disposal — design 94 F3. The US path has done it this way since design 93.
          holdings: reinvestDividend(sa.holdings, action.amount, {
            slices: action._bySecurity, stateKey: key, ...lotVintage(state, sa),
            label: 'Reinvested dividends',
          }),
        },
      },
      [{ type: 'AU_DIVIDEND_UNFRANKED_NONRESIDENT_TAX', amount: action.amount, stateKey: key }]
    );
  }
}

/** EVT-30: AU stock unrealized earnings — stay in account, no tax. */
export class AuStockEarningsApplyReducer extends AccountServiceReducer {
  static type        = 'AuStockEarningsApplyReducer';
  static description = 'Adds unrealized earnings to auStockAccount balance; no tax effect.';
  static actionType  = 'AU_STOCK_EARNINGS_APPLY';

  constructor({ accountService, stateRegistry }) {  // accountService unused but accepted for API symmetry
    super('AU Stock Earnings Apply', PRIORITY.CASH_FLOW);
    this.reducedActionTypes = ['AU_STOCK_EARNINGS_APPLY'];
  }

  reduce(state, action) {
    // Per-account (design 55 §7 / 76 Gap C), matching every sibling in this file and the
    // US `StockEarningsApplyReducer`. This one alone read `state.auStockAccount` outright
    // rather than honouring the stamped key, so a second AU brokerage's appreciation
    // landed on the first account's balance — design 106 §4b, F7a.
    const key = action.stateKey ?? 'auStockAccount';
    const sa = state[key];
    // Negative in a losing year (design 84 G12) — see the US sibling: no ledger to
    // split, floor is defensive.
    return this.newState(state, {
      [key]: { ...sa, balance: Math.max(0, sa.balance + action.amount) },
    });
  }
}

/**
 * EVT-31 (resident) / EVT-32 (non-resident): AU stock withdrawal (sale).
 * Credits AU cash pool, debits account.
 * Chains AU_STOCK_WITHDRAWAL_TAX (US cap gain always, AU cap gain + FTC if resident).
 */
export class AuStockWithdrawalApplyReducer extends AccountServiceReducer {
  static mutatesInPlace = true;  // writes account records in place (design 136 §6.6)
  static type        = 'AuStockWithdrawalApplyReducer';
  static description = 'Credits AU cash pool with sale proceeds, FIFO-consumes auStockAccount.holdings (design 25 §6.4), and chains AU_STOCK_WITHDRAWAL_TAX with the realized basis.';
  static actionType  = 'AU_STOCK_WITHDRAWAL_APPLY';

  constructor({ accountService, costBasisStrategy = 'FIFO', stateRegistry }) {
    super('AU Stock Withdrawal Apply', PRIORITY.CASH_FLOW);
    this.accountService    = accountService;
    this.stateRegistry     = stateRegistry;
    this.costBasisStrategy = costBasisStrategy;
    this.reducedActionTypes   = ['AU_STOCK_WITHDRAWAL_APPLY'];
    this.generatedActionTypes = ['AU_STOCK_WITHDRAWAL_TAX', 'COLLECTIBLE_SALE_TAX', 'SECTION_988_GAIN'];
  }

  reduce(state, action, date) {
    const { salePrice, residency } = action;
    // Per-account (design 55 §7 / 76 Gap C) — see the dividend reducers above.
    const key = action.stateKey ?? 'auStockAccount';
    const sa = state[key];

    // CGT cost-base indexation context (design 57 §6.3): current AU price level and
    // the as-of (sale) date from the current AU period. FIFO returns an indexed AU
    // basis alongside the un-indexed one; lots with no acquisitionPriceLevel index at
    // factor 1, so auIndexedGain === auGain until the 1 Jul 2027 reset stamps levels.
    // Indexation reads the dedicated ATO CPI series (design 57 Part 2, Item A),
    // falling back to inflationAccumulator (and 1) for old saves.
    const auLevel   = state.cpiAccumulator?.AU ?? state.inflationAccumulator?.AU ?? 1;
    // Design 83 G7 (F3) — the DISPOSAL date, not the start of the financial year the
    // disposal falls in. See the US sibling reducer for why: this same `asOfMs` ends
    // both Div 115's ≥12-month test and §1222's >1-year split, and the period start
    // understated the hold by up to a full year. Fallback only for a replayed action
    // dispatched without a date; the old `Date.now()` fallback is gone because a wall
    // clock in a reducer breaks the sim's bit-determinism.
    const asOfMs    = toMs(date) ?? state.currentPeriods?.AU?.startMs ?? null;
    // Allocation-aware liquidation (design 65): shares the engine draw's selection
    // policy. Null (default FIFO/FIFO) ⇒ byte-identical to the prior FIFO.
    const selection = withRebalanceCoupling(resolveDrawdownSelection({
      sleeveOrderMode: state.drawdownSleeveOrder,
      lotStrategy:     state.drawdownLotStrategy,
      sleeveWeights:   state.drawdownSleeveWeights,
      rebalanceWeight: state.drawdownRebalanceWeight,
      securityOrder:   state.drawdownSecurityOrder,
    }), sa);
    // Design 90 §9 step 2 — the signed, §1222-charactered split. Requested for BOTH
    // countries even though this is an AU account: a US person is taxed on worldwide
    // gains, so the US character of an AU disposal is not optional.
    // Design 149 — the US basis at each lot's purchase-date rate (§1.988-2(a)(2)(iv)), only
    // when the lots ARE the basis; a bare-event `costBasis` names no lots and so no rate.
    const usFx = action.costBasis == null ? usFxContext(state, sa) : {};
    const r = consumeHoldings(sa.holdings ?? [], salePrice, { indexation: { level: auLevel, asOfMs, country: 'AU', cpiRate: auCpiRate(state), auSpells: auSpellsForDisposal(state) }, selection, terms: { asOfMs, countries: ['US', 'AU'] }, securities: state.securities ?? null, ...usFx });
    const realizedBasis = action.costBasis != null ? action.costBasis : r.realizedBasis;
    const us = usDisposalBases(r);
    const newHoldings   = r.newHoldings;
    // AU cost-base reset (design 36 §12.2): realized AU basis from each lot's
    // stepped-up cost base; no step-up ⇒ falls back to realizedBasis (auGain === gain).
    const realizedAuBasis        = r.realizedBasisByCountry?.AU ?? realizedBasis;
    const realizedIndexedAuBasis = r.realizedIndexedBasisByCountry?.AU ?? realizedAuBasis;

    // Collectible split (design 56 §7.2), mirroring the US sibling reducer. An AU
    // brokerage CAN hold a GOLD sleeve — the AU-residency gold location policy names
    // `au-stock` — and the US taxes its gain at the 28% collectibles rate
    // (§1(h)(4)-(5) with §408(m)), so the gold slice goes out as COLLECTIBLE_SALE_TAX in
    // AUD. For Australia bullion is an ordinary CGT asset (s108-10(2) does not list it),
    // which the `isGold` flag tells the AU modules. A bare-event `costBasis` has no
    // per-lot allocation to split, so it is treated as all-equity, as in the US reducer.
    const collectibleProceeds = action.costBasis != null ? 0 : (r.collectibleProceeds ?? 0);
    const collectibleBasis    = action.costBasis != null ? 0 : (r.collectibleBasis    ?? 0);
    const collectibleUsBasis  = action.costBasis != null ? 0 : (us?.collectible ?? collectibleBasis);
    const collectibleGain     = Math.max(0, collectibleProceeds - collectibleUsBasis);
    const collectibleAuBasis        = r.collectibleBasisByCountry?.AU        ?? collectibleBasis;
    const collectibleIndexedAuBasis = r.collectibleIndexedBasisByCountry?.AU ?? collectibleAuBasis;

    // The equity (non-collectible) portion is the total less the collectible slice.
    const equityProceeds = +(salePrice - collectibleProceeds).toFixed(2);
    const equityBasis    = +(realizedBasis - collectibleBasis).toFixed(2);
    const equityUsBasis  = us ? +(us.realized - collectibleUsBasis).toFixed(2) : equityBasis;
    const gain        = Math.max(0, equityProceeds - equityUsBasis);
    const auGain      = Math.max(0, equityProceeds - (realizedAuBasis - collectibleAuBasis));
    const auIndexedGain = Math.max(0, equityProceeds - (realizedIndexedAuBasis - collectibleIndexedAuBasis));
    // CGT 50%-discount-eligible slice (design 62 §4): gain from lots held ≥12 months
    // from the AU deemed-acquisition date, capped at auGain. Read by the pre-2027
    // rates module so the discount applies only to the eligible portion. The FIFO
    // tally already excludes the gold sleeve (the collectible split carries its own).
    const auDiscountableGain = Math.min(auGain, r.realizedDiscountableGainByCountry?.AU ?? auGain);
    // Design 90 §9 step 2 — signed and charactered, alongside the floored figures above.
    const { usShortTermGain, usLongTermGain, auShortTermGain, auLongTermGain } =
      disposalTermFields(r.realizedGainByCountryAndTerm);
    const collTerms  = disposalTermFields(r.collectibleGainByCountryAndTerm);
    const collSigned = collTerms.usShortTermGain + collTerms.usLongTermGain;
    // #806 — a nominal bond's AU slice is ordinary income (s26BB / s70B), not CGT. A
    // bare-event `costBasis` has no lots, so there is no slice to take out.
    const tsec = withoutTraditionalSecurity(action.costBasis != null ? null : r,
      { proceeds: equityProceeds, auBasis: realizedAuBasis - collectibleAuBasis, auIndexedBasis: realizedIndexedAuBasis - collectibleIndexedAuBasis },
      { auGain, auIndexedGain, auDiscountableGain, auShortTermGain, auLongTermGain });
    const goldTax = (collectibleGain > 0 || collSigned !== 0 || r.collectibleUsPficOrdinary)
      ? [{ type: 'COLLECTIBLE_SALE_TAX', currency: 'AUD', isGold: true, residency,
           gain: collectibleGain,
           auGain:        Math.max(0, collectibleProceeds - collectibleAuBasis),
           auIndexedGain: Math.max(0, collectibleProceeds - collectibleIndexedAuBasis),
           usShortTermGain: collTerms.usShortTermGain, usLongTermGain: collTerms.usLongTermGain,
           auShortTermGain: collTerms.auShortTermGain, auLongTermGain: collTerms.auLongTermGain,
           proceeds: collectibleProceeds, costBasis: collectibleBasis,
           ...(us ? { usCostBasis: collectibleUsBasis } : {}),
           // Design 132 — the gold slice's s112-160 deferred gain, if any.
           ...(action.costBasis != null ? {} : deferredGainFields(r, { collectible: true })),
           ...pficOrdinaryFields(action.costBasis != null ? null : r, { collectible: true }),   // design 150 D6
           // Design 143 phase 5 — Case A's s115-115 discount.
           ...(action.costBasis != null ? {} : post2027DiscountFields(r, { collectible: true })),
           description: sa.name || key, stateKey: key }]
      : [];

    this.accountService.transaction(state[resolveCashKey(this.stateRegistry, 'AU', state)], salePrice, null);

    const newBalance = +newHoldings.reduce((s, h) => s + (h?.marketValue ?? 0), 0).toFixed(2);
    // Brokerage basis is no longer tracked (design 53 P1) — the FIFO realizedBasis
    // above is the authoritative CGT source.
    return this.newState(
      state,
      {
        [key]: {
          ...sa,
          balance:  newBalance,
          holdings: newHoldings,
        },
      },
      [{ type: 'AU_STOCK_WITHDRAWAL_TAX', gain, auGain: tsec.auGain, auIndexedGain: tsec.auIndexedGain, auDiscountableGain: tsec.auDiscountableGain, auTraditionalGain: tsec.auTraditionalGain, residency, usShortTermGain, usLongTermGain, auShortTermGain: tsec.auShortTermGain, auLongTermGain: tsec.auLongTermGain, proceeds: equityProceeds, costBasis: equityBasis, description: sa.name || key, stateKey: key,
         // Design 149 — Form 8949's basis, at each lot's purchase-date rate.
         ...(us ? { usCostBasis: equityUsBasis } : {}),
         // Design 132 — the s112-160 deferred gain of lots held across 1 July 2027.
         ...(action.costBasis != null ? {} : deferredGainFields(r)),
         ...pficOrdinaryFields(action.costBasis != null ? null : r),   // design 150 D6
         ...(action.costBasis != null ? {} : post2027DiscountFields(r)) },
       ...goldTax,
       // Design 87 G9 — the second Reg. §1.988-2(b)(5) trigger: "or the instrument is
       // disposed of". A foreign-currency bond sold before maturity realizes the same
       // accumulated exchange position a redemption would. Null unless this disposal
       // actually consumed such a lot, so a plain AU equity sale is unchanged.
       ...section988ForBondPrincipal(state, key, sa, r.section988 ?? {})]
    );
  }
}

// ─── Handlers ─────────────────────────────────────────────────────────────────

export class AuDividendFrankedResidentHandler extends HandlerEntry {
  static type        = 'AuDividendFrankedResidentHandler';
  static description = 'Dispatches AU_DIVIDEND_FRANKED_RESIDENT_APPLY.';
  static eventType   = 'AU_DIVIDEND_FRANKED_RESIDENT';

  constructor() {
    super(null, 'AU Franked Dividend Resident');
    this.generatedActionTypes = ['AU_DIVIDEND_FRANKED_RESIDENT_APPLY', 'RECORD_BALANCE'];
  }

  call({ data }) {
    // design 106 §4b / F6 — an authored one-off dividend event may name the account it
    // was paid by; without it this dispatcher can only mean the canonical one, which is
    // also what every pre-F6 saved event means.
    const stateKey = data?.stateKey ?? 'auStockAccount';
    return [
      { type: 'AU_DIVIDEND_FRANKED_RESIDENT_APPLY', amount: data.amount, stateKey },
      new RecordBalanceAction(`${stateKey}.balance`, stateKey),
    ];
  }
}

export class AuDividendFrankedNonResidentHandler extends HandlerEntry {
  static type        = 'AuDividendFrankedNonResidentHandler';
  static description = 'Dispatches AU_DIVIDEND_FRANKED_NONRESIDENT_APPLY.';
  static eventType   = 'AU_DIVIDEND_FRANKED_NONRESIDENT';

  constructor() {
    super(null, 'AU Franked Dividend Non-Resident');
    this.generatedActionTypes = ['AU_DIVIDEND_FRANKED_NONRESIDENT_APPLY', 'RECORD_BALANCE'];
  }

  call({ data }) {
    // design 106 §4b / F6 — an authored one-off dividend event may name the account it
    // was paid by; without it this dispatcher can only mean the canonical one, which is
    // also what every pre-F6 saved event means.
    const stateKey = data?.stateKey ?? 'auStockAccount';
    return [
      { type: 'AU_DIVIDEND_FRANKED_NONRESIDENT_APPLY', amount: data.amount, stateKey },
      new RecordBalanceAction(`${stateKey}.balance`, stateKey),
    ];
  }
}

export class AuDividendUnfrankedResidentHandler extends HandlerEntry {
  static type        = 'AuDividendUnfrankedResidentHandler';
  static description = 'Dispatches AU_DIVIDEND_UNFRANKED_RESIDENT_APPLY.';
  static eventType   = 'AU_DIVIDEND_UNFRANKED_RESIDENT';

  constructor() {
    super(null, 'AU Unfranked Dividend Resident');
    this.generatedActionTypes = ['AU_DIVIDEND_UNFRANKED_RESIDENT_APPLY', 'RECORD_BALANCE'];
  }

  call({ data }) {
    // design 106 §4b / F6 — an authored one-off dividend event may name the account it
    // was paid by; without it this dispatcher can only mean the canonical one, which is
    // also what every pre-F6 saved event means.
    const stateKey = data?.stateKey ?? 'auStockAccount';
    return [
      { type: 'AU_DIVIDEND_UNFRANKED_RESIDENT_APPLY', amount: data.amount, stateKey },
      new RecordBalanceAction(`${stateKey}.balance`, stateKey),
    ];
  }
}

export class AuDividendUnfrankedNonResidentHandler extends HandlerEntry {
  static type        = 'AuDividendUnfrankedNonResidentHandler';
  static description = 'Dispatches AU_DIVIDEND_UNFRANKED_NONRESIDENT_APPLY.';
  static eventType   = 'AU_DIVIDEND_UNFRANKED_NONRESIDENT';

  constructor() {
    super(null, 'AU Unfranked Dividend Non-Resident');
    this.generatedActionTypes = ['AU_DIVIDEND_UNFRANKED_NONRESIDENT_APPLY', 'RECORD_BALANCE'];
  }

  call({ data }) {
    // design 106 §4b / F6 — an authored one-off dividend event may name the account it
    // was paid by; without it this dispatcher can only mean the canonical one, which is
    // also what every pre-F6 saved event means.
    const stateKey = data?.stateKey ?? 'auStockAccount';
    return [
      { type: 'AU_DIVIDEND_UNFRANKED_NONRESIDENT_APPLY', amount: data.amount, stateKey },
      new RecordBalanceAction(`${stateKey}.balance`, stateKey),
    ];
  }
}

export class AuStockEarningsHandler extends HandlerEntry {
  static type        = 'AuStockEarningsHandler';
  static description = 'Dispatches AU_STOCK_EARNINGS_APPLY.';
  static eventType   = 'AU_STOCK_EARNINGS';

  constructor() {
    super(null, 'AU Stock Earnings');
    this.generatedActionTypes = ['AU_STOCK_EARNINGS_APPLY', 'RECORD_BALANCE'];
  }

  call({ data }) {
    return [
      { type: 'AU_STOCK_EARNINGS_APPLY', amount: data.amount },
      new RecordBalanceAction('auStockAccount.balance', 'auStockAccount'),
    ];
  }
}

export class AuStockWithdrawalHandler extends HandlerEntry {
  static type        = 'AuStockWithdrawalHandler';
  static description = 'Dispatches AU_STOCK_WITHDRAWAL_APPLY with sale price, cost basis, and AU residency flag.';
  static eventType   = 'AU_STOCK_WITHDRAWAL';

  constructor() {
    super(null, 'AU Stock Withdrawal');
    this.generatedActionTypes = ['AU_STOCK_WITHDRAWAL_APPLY', 'RECORD_BALANCE'];
  }

  call({ data, state }) {
    return [
      {
        type:         'AU_STOCK_WITHDRAWAL_APPLY',
        salePrice:    data.salePrice,
        costBasis:    data.costBasis,
        residency: state.people?.[Object.keys(state.people ?? {})[0]]?.residency ?? null,
      },
      new RecordBalanceAction('auStockAccount.balance', 'auStockAccount'),
    ];
  }
}

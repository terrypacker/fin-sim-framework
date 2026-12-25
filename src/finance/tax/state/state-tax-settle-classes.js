/*
 * Copyright (c) 2026 Terry Packer.
 *
 * Licensed under the Apache License, Version 2.0 (the "License");
 * you may not use this file except in compliance with the License.
 * You may obtain a copy of the License at
 *
 *     http://www.apache.org/licenses/LICENSE-2.0
 */

import { Reducer, PRIORITY }  from '../../../simulation-framework/reducers.js';
import { HandlerEntry }        from '../../../simulation-framework/handlers.js';
import { ACCOUNT_ROLES }       from '../../state/account-roles.js';
import { StateTaxSettleService } from './state-tax-settle-service.js';
import { STATE_YTD_FIELDS, STATE_CREDIT_YTD_FIELDS } from './state-income-classification.js';
import {
  STATE_YEAR_YTD_FIELDS, STATE_BUSINESS_NET, STATE_YEAR_BUSINESS_NET, tracksPartYear, tracksYear,
} from './state-part-year.js';
import { stateNolPatches } from './state-nol.js';
import { TaxRefundCreditReducerBase } from '../tax-instalment-classes.js';
import { taxFxRate }           from '../tax-fx.js';
import { DRAWDOWN_TAX_ACTION_TYPES } from '../tax-settle-classes.js';
import { escalateShortfall } from '../../account-rules/shortfall-escalation.js';

/**
 * US state tax settlement (design 34 §5) — the state analog of the federal
 * settle chain, scheduled on the US calendar year-end (Dec 31). Because the
 * state keeps its own `state*YTD` accumulators, this chain is fully decoupled
 * from the federal settle's reset ordering.
 *
 *   TAX_SETTLE_STATE (Dec 31)
 *     → StateTaxSettleHandler           computes liability for the active state, or one
 *                                       per state residency of a move year (design 145)
 *     → STATE_TAX_SETTLE_APPLY          resets state*YTD (and the design 145 part-year
 *                                       fields); chains the debit if tax > 0
 *     → STATE_TAX_PAYMENT_DEBIT         debits the US savings account
 */

export class StateTaxSettleHandler extends HandlerEntry {
  static type        = 'StateTaxSettleHandler';
  static category    = 'handler';
  static eventType   = 'TAX_SETTLE_STATE';
  static description  = 'Computes end-of-year US state tax for the active residency state and emits STATE_TAX_SETTLE_APPLY + RECORD_BALANCE.';

  constructor() {
    super(null, 'State Tax Settle');
    this._settleService = new StateTaxSettleService();
    this.generatedActionTypes = ['STATE_TAX_SETTLE_APPLY', 'RECORD_BALANCE'];
  }

  call({ state }) {
    // Design 145: one return per state residency of the year; a year without a move is the
    // one full-year return it always was.
    const returns = this._settleService.computeStateReturns(state);
    if (returns.length === 0) {
      // No active residency state (or abroad) ⇒ nothing accrued, nothing to settle.
      // Skip emitting so the default (no-state) scenario's journal stays clean — unless a
      // plan with a move has a whole-year column to close or open (design 145), which a
      // tax-free apply does.
      return tracksPartYear(state) || tracksYear(state, _settleYear(state) + 1)
        ? [{ type: 'STATE_TAX_SETTLE_APPLY', tax: 0 }]
        : [];
    }
    // The state return is USD throughout, but its ordinary-income base is fed
    // by the same FX-normalized federal accumulators, so it reports the same
    // rate as the federal return rather than leaving the column blank.
    const fxRate = taxFxRate(state);
    return [
      ...returns.map(taxDetail =>
        ({ type: 'STATE_TAX_SETTLE_APPLY', tax: taxDetail.netLiability, taxDetail, fxRate })),
      { type: 'RECORD_BALANCE' },
    ];
  }
}

export class StateTaxSettleApplyReducer extends Reducer {
  static type        = 'StateTaxSettleApplyReducer';
  static category    = 'reducer';
  static description = 'Resets state YTD tax fields after settlement; chains STATE_TAX_PAYMENT_DEBIT when tax > 0, or STATE_TAX_REFUND_CREDIT when a refundable credit exceeds it.';

  constructor() {
    super('State Tax Settle Apply', PRIORITY.TAX_APPLY);
    this.reducedActionTypes   = ['STATE_TAX_SETTLE_APPLY'];
    this.generatedActionTypes = ['STATE_TAX_PAYMENT_DEBIT', 'STATE_TAX_REFUND_CREDIT'];
  }

  static fromJSON(d) {
    const r = new this();
    r.id = d.id;
    return r;
  }

  reduce(state, action) {
    const { tax } = action;
    const resets = {};
    for (const field of [...STATE_YTD_FIELDS, ...STATE_CREDIT_YTD_FIELDS]) {
      if (field in state) resets[field] = 0;
    }
    const next = { ...state, ...resets };
    if (state.stateMoveYears) _rollPartYear(next);
    // #795 — the state NOL carried forward, the return history a carryback reads, and the
    // refund of past years' tax when the loss is carried back.
    const nol = action.taxDetail?.stateNol;
    const extra = [];
    if (nol) {
      Object.assign(next, stateNolPatches(state, nol));
      if (nol.carrybackRefund > 0.01) {
        extra.push({ type: 'STATE_TAX_REFUND_CREDIT', amount: +nol.carrybackRefund.toFixed(2), carryback: true });
      }
    }
    // Issue #891 — state tax paid before the run began, credited once against the first return.
    // A move year's later parts find nothing left, and an overpayment comes back as a refund.
    const prepaid = state.statePrepaidTaxYTD ?? 0;
    if (prepaid > 0) {
      next.statePrepaidTaxYTD = 0;
      const due = tax - prepaid;
      if (Math.abs(due) > 0.005) {
        extra.unshift({ type: due > 0 ? 'STATE_TAX_PAYMENT_DEBIT' : 'STATE_TAX_REFUND_CREDIT',
          amount: +Math.abs(due).toFixed(2) });
      }
      return this.newState(next, {}, extra);
    }
    if (tax > 0) {
      return this.newState(next, {}, [{ type: 'STATE_TAX_PAYMENT_DEBIT', amount: tax }, ...extra]);
    }
    // A refundable credit larger than the tax (design 134 step 4f) is paid out.
    if (tax < -0.005) {
      return this.newState(next, {}, [{ type: 'STATE_TAX_REFUND_CREDIT', amount: -tax }, ...extra]);
    }
    return extra.length ? this.newState(next, {}, extra) : this.newState(next);
  }
}

/** The calendar year a 31 December state settle closes. */
function _settleYear(state) {
  const period = state.currentPeriods?.US;
  return period ? new Date(period.startMs).getUTCFullYear() : NaN;
}

/**
 * Design 145: the year's parts are settled. A part-year year emits one apply per part; the
 * first clears them all and the rest find nothing left to clear. The whole-year column is
 * opened at 0 for a year with a move and dropped for any other, so the years between moves
 * run the untracked classification path.
 */
function _rollPartYear(next) {
  // `in` before each delete: a delete changes the object's shape, so it is paid only by the
  // settles that really close a move year.
  if ('stateClosedParts' in next) delete next.stateClosedParts;
  if ('statePartFromMs' in next) delete next.statePartFromMs;
  const open = tracksYear(next, _settleYear(next) + 1);
  for (const f of STATE_YEAR_YTD_FIELDS) {
    if (open) next[f] = 0;
    else if (f in next) delete next[f];
  }
  // #861 — the business net per part, only in a plan with business-income rows.
  const business = open && Array.isArray(next.usReturnHistory);
  for (const f of [STATE_BUSINESS_NET, STATE_YEAR_BUSINESS_NET]) {
    if (business) next[f] = 0;
    else if (f in next) delete next[f];
  }
}

export class StateTaxPaymentDebitReducer extends Reducer {
  static mutatesInPlace = true;  // writes account records in place (design 136 §6.6)
  static type        = 'StateTaxPaymentDebitReducer';
  static category    = 'reducer';
  static description = 'Debits the US savings account for the state tax amount; replenishes from investment accounts first when the balance is short.';

  constructor({ accountService, stateRegistry }) {
    super('State Tax Payment Debit', PRIORITY.TAX_APPLY + 1);
    this.accountService = accountService;
    this.stateRegistry  = stateRegistry;
    this.reducedActionTypes = ['STATE_TAX_PAYMENT_DEBIT'];
    this.generatedActionTypes = ['INTL_TRANSFER_RECORD', 'INTL_TRANSFER_APPLY', 'STATE_TAX_PAYMENT_DEBIT',
                                 'OUT_OF_FUNDS', ...DRAWDOWN_TAX_ACTION_TYPES];
  }

  static fromJSON(d, services) {
    const r = new this(services);
    r.id = d.id;
    return r;
  }

  reduce(state, action, date) {
    const accountKey  = this.stateRegistry.getStateKey(ACCOUNT_ROLES.US_SAVINGS);
    const cashAccount = state[accountKey];
    const currency    = cashAccount?.currency?.code ?? 'USD';

    // Absent-account: no US cash account wired at all — nowhere to draw from, so
    // the whole state-tax bill is unpaid (mirrors the federal debit reducer).
    if (!cashAccount) {
      return this.newState(state, {},
        action.amount > 0.01 ? [{ type: 'OUT_OF_FUNDS', deficit: action.amount, currency }] : []);
    }

    // `escalated` marks the residual debit re-issued after an INTL_TRANSFER_APPLY
    // top-up: the cross-border sweep already ran and already reported any
    // still-uncoverable gap, so this pass only debits what landed.
    const escalated   = action.escalated === true;
    let crossBorderTransfers = [];
    // Liquidating to raise the state-tax cash is itself taxable; forward the draw's
    // accruals so they reach next year's YTD buckets. Same reasoning (and the same
    // settle-then-debit ordering that makes the deferral non-circular) as the
    // federal debit reducer — see TaxPaymentDebitReducerBase. The top-up is sized so
    // the bill leaves the account at its cash floor (cash-floor.js rule 2); any
    // cross-currency leg of it is journaled (design 44 Gap A).
    let pendingTaxActions = [];
    if (!escalated) {
      ({ crossBorderTransfers, pendingTaxActions } =
        this.accountService.topUpForDebit(state, accountKey, action.amount, date));
    }

    const debit = Math.min(action.amount, Math.max(0, cashAccount.balance));
    if (debit > 0) {
      this.accountService.transaction(cashAccount, -debit, date);
    }

    // Anything same-country cash + the inline cash sweep could not cover escalates
    // to INTL_TRANSFER_APPLY (liquidating AU investments into this US tax account),
    // symmetric with the federal debit reducer and the spending path. The transfer
    // reports any residual it still cannot cover as OUT_OF_FUNDS.
    const unpaid = action.amount - debit;
    // A US-only plan has no AU side to draw from: the residual is OUT_OF_FUNDS here.
    let residualActions = [];
    if (unpaid > 0.01 && !escalated) {
      const { crossBorder, actions } = escalateShortfall({
        state, stateRegistry: this.stateRegistry,
        toCountry: 'US', deficit: unpaid, dstKey: accountKey, currency,
      });
      residualActions = crossBorder
        ? [...actions, { type: 'STATE_TAX_PAYMENT_DEBIT', amount: unpaid, escalated: true }]
        : actions;
    }

    return this.newState(state, {
      [accountKey]: { ...cashAccount },   // explicit new reference so the balance change shows in diffs
    }, [...crossBorderTransfers, ...pendingTaxActions, ...residualActions]);
  }
}

/**
 * Design 134 step 4f: a state refund (a refundable credit larger than the year's state tax,
 * such as Nebraska's community-college credit) credited to the US cash account.
 */
export class StateTaxRefundCreditReducer extends TaxRefundCreditReducerBase {
  static type        = 'StateTaxRefundCreditReducer';
  static category    = 'reducer';
  static cc          = 'US State';
  static actionType  = 'STATE_TAX_REFUND_CREDIT';
  static savingsRole = ACCOUNT_ROLES.US_SAVINGS;
  static description = 'Credits a US state refund (a refundable credit above the year\'s state tax) to the US cash account.';
}

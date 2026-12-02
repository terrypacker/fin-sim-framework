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
import { HandlerEntry }       from '../../simulation-framework/handlers.js';
import { RecordBalanceAction } from '../../simulation-framework/actions.js';
import { resolveCashKey } from './cash-routing.js';
import { propertyExpenseBusinessFraction } from './currency-basis.js';
import { cashFloorOf } from './cash-floor.js';

const usCash = (state) => state.usSavingsAccount ?? state.checkingAccount;
const auCash = (state) => state.auSavingsAccount ?? state.checkingAccount;

// ─── US Mortgage Payment ───────────────────────────────────────────────────────

/**
 * Handles US_MORTGAGE_PAYMENT events.
 *
 * For each US property that still has a positive mortgage balance, computes the
 * actual payment (capped at the remaining balance so the last payment never
 * overpays) and dispatches REPLENISH_SAVINGS if the payment would take the cash
 * account below its minimum balance, then dispatches US_MORTGAGE_PAYMENT_APPLY.
 *
 * Returns no actions when all properties have mortgageBalance <= 0 or the
 * property state is absent (house already sold and state cleared).
 *
 * @param {object} opts
 * @param {{ stateKey: string, monthlyMortgage: number }[]} opts.properties
 */
export class UsMortgagePaymentHandler extends HandlerEntry {
  static type        = 'UsMortgagePaymentHandler';
  static category    = 'handler';
  static description = 'Dispatches REPLENISH_SAVINGS (if needed) then US_MORTGAGE_PAYMENT_APPLY for each US property with a remaining mortgage balance; payment capped to remaining balance so the last payment never overpays.';
  static eventType   = 'US_MORTGAGE_PAYMENT';

  constructor({ properties = [], stateRegistry } = {}) {
    super(null, 'US Mortgage Payment');
    this.properties = properties;
    this.stateRegistry = stateRegistry;
    this.generatedActionTypes = ['REPLENISH_SAVINGS', 'US_MORTGAGE_PAYMENT_APPLY', 'RECORD_BALANCE'];
  }

  static fromJSON(d, services) {
    const h = new this({ properties: d.properties ?? [], stateRegistry: services?.stateRegistry });
    h.id = d.id;
    return h;
  }

  call({ data, state }) {
    const cashKey = resolveCashKey(this.stateRegistry, 'US', state);
    const account = state[cashKey];
    const actions = [];

    for (const { stateKey, monthlyMortgage } of this.properties) {
      const propState = state[stateKey];
      if (!propState || propState.mortgageBalance <= 0) continue;

      const payment      = Math.min(monthlyMortgage, propState.mortgageBalance);
      const postDebitBal = account.balance - payment;
      const deficit      = cashFloorOf(account) - postDebitBal;
      if (deficit > 0) {
        actions.push({ type: 'REPLENISH_SAVINGS', deficit, targetKey: cashKey });
      }
      actions.push({ type: 'US_MORTGAGE_PAYMENT_APPLY', stateKey, payment, cashKey });
    }

    if (actions.length > 0) {
      actions.push(new RecordBalanceAction(`${cashKey}.balance`, cashKey));
    }
    return actions;
  }
}

/**
 * Handles US_MORTGAGE_PAYMENT_APPLY actions.
 *
 * Debits the US cash pool by the lesser of (payment, available balance), then
 * decrements the property's mortgageBalance by the amount actually paid.
 * Capping to available balance ensures the account never goes negative even if
 * replenishment was insufficient.
 *
 * @param {object} opts
 * @param {import('../../finance/services/account-service.js').AccountService} opts.accountService
 */
export class UsMortgagePaymentApplyReducer extends Reducer {
  static mutatesInPlace = true;  // writes account records in place (design 136 §6.6)
  static type        = 'UsMortgagePaymentApplyReducer';
  static category    = 'reducer';
  static description = 'Debits the US cash pool (capped to available balance) and decrements mortgageBalance by the amount actually paid.';
  static actionType  = 'US_MORTGAGE_PAYMENT_APPLY';

  constructor({ accountService }) {
    super('US Mortgage Payment Apply', PRIORITY.CASH_FLOW);
    this.accountService = accountService;
    this.reducedActionTypes   = ['US_MORTGAGE_PAYMENT_APPLY'];
    this.generatedActionTypes = [];
  }

  static fromJSON(d, services) {
    const r = new this({ accountService: services?.accountService });
    r.id = d.id;
    return r;
  }

  reduce(state, action) {
    const { stateKey, payment, cashKey } = action;
    const propState   = state[stateKey];
    const cashAccount = state[cashKey] ?? usCash(state);

    const actualDebit = Math.min(payment, Math.max(0, cashAccount.balance));
    if (actualDebit > 0) {
      this.accountService.transaction(cashAccount, -actualDebit, null);
    }

    const newBalance = Math.max(0, (propState?.mortgageBalance ?? 0) - actualDebit);
    return this.newState(state, {
      [stateKey]: { ...propState, mortgageBalance: newBalance },
    }, []);
  }
}

// ─── AU Mortgage Payment ───────────────────────────────────────────────────────

/**
 * Handles AU_MORTGAGE_PAYMENT events.
 *
 * Mirrors UsMortgagePaymentHandler but targets the AU cash pool.
 *
 * @param {object} opts
 * @param {{ stateKey: string, monthlyMortgage: number }[]} opts.properties
 */
export class AuMortgagePaymentHandler extends HandlerEntry {
  static type        = 'AuMortgagePaymentHandler';
  static category    = 'handler';
  static description = 'Dispatches REPLENISH_SAVINGS (if needed) then AU_MORTGAGE_PAYMENT_APPLY for each AU property with a remaining mortgage balance; payment capped to remaining balance so the last payment never overpays.';
  static eventType   = 'AU_MORTGAGE_PAYMENT';

  constructor({ properties = [], stateRegistry } = {}) {
    super(null, 'AU Mortgage Payment');
    this.properties = properties;
    this.stateRegistry = stateRegistry;
    this.generatedActionTypes = ['REPLENISH_SAVINGS', 'AU_MORTGAGE_PAYMENT_APPLY', 'RECORD_BALANCE'];
  }

  static fromJSON(d, services) {
    const h = new this({ properties: d.properties ?? [], stateRegistry: services?.stateRegistry });
    h.id = d.id;
    return h;
  }

  call({ data, state }) {
    const cashKey = resolveCashKey(this.stateRegistry, 'AU', state);
    const account = state[cashKey];
    const actions = [];

    for (const { stateKey, monthlyMortgage } of this.properties) {
      const propState = state[stateKey];
      if (!propState || propState.mortgageBalance <= 0) continue;

      const payment      = Math.min(monthlyMortgage, propState.mortgageBalance);
      const postDebitBal = account.balance - payment;
      const deficit      = cashFloorOf(account) - postDebitBal;
      if (deficit > 0) {
        actions.push({ type: 'REPLENISH_SAVINGS', deficit, targetKey: cashKey });
      }
      // Design 87 §14.4 item 4 — the legacy scalar-`mortgageBalance` path, parallel to
      // the migrated `LOAN_PAYMENT_APPLY`. Easy to miss precisely because the loan-account
      // path already works: an AU mortgage serviced from an AUD pool is a disposition of
      // nonfunctional currency either way, and until this was declared this path silently
      // treated it as a `(a)(1)(iii)(C)` non-recognition withdrawal.
      //
      // TWO deliberate differences from the loan-account path, both worth knowing:
      //
      //  1. It names a fraction where `LoanPaymentHandler` names none. That handler lets
      //     the observer fall back to the POOL's `deductibleFraction` because its pool is
      //     typically an offset, whose §212 status is design 87 §8 Q1's genuinely open
      //     question. This path's pool is the generic AU cash account, whose scalar
      //     defaults to 0 and would understate — while the expense properly allocable to
      //     a mortgage payment (the interest) is unambiguously §212 on a rental. Same
      //     rule as this property's running costs, so one pool does not split its
      //     character on which handler happened to fire.
      //  2. It does NOT cancel. Design 87 §3's identity — the debt leg and the deposit
      //     leg netting to zero on a matched facility — needs a §988 debt leg, and this
      //     path has no `bookingFxRate` to supply one. So the currency leg here stands
      //     alone. That is a property of the legacy scalar mortgage, not of this
      //     declaration; the fix is to model the mortgage as a Loan account.
      actions.push({ type: 'AU_MORTGAGE_PAYMENT_APPLY', stateKey, payment, cashKey,
        section988: { kind: 'DISPOSE', accountKey: cashKey,
                      businessFraction: propertyExpenseBusinessFraction(propState) } });
    }

    if (actions.length > 0) {
      actions.push(new RecordBalanceAction(`${cashKey}.balance`, cashKey));
    }
    return actions;
  }
}

/**
 * Handles AU_MORTGAGE_PAYMENT_APPLY actions.
 *
 * Debits the AU cash pool by the lesser of (payment, available balance), then
 * decrements the property's mortgageBalance by the amount actually paid.
 * Capping to available balance ensures the account never goes negative even if
 * replenishment was insufficient.
 *
 * @param {object} opts
 * @param {import('../../finance/services/account-service.js').AccountService} opts.accountService
 */
export class AuMortgagePaymentApplyReducer extends Reducer {
  static mutatesInPlace = true;  // writes account records in place (design 136 §6.6)
  static type        = 'AuMortgagePaymentApplyReducer';
  static category    = 'reducer';
  static description = 'Debits the AU cash pool (capped to available balance) and decrements mortgageBalance by the amount actually paid.';
  static actionType  = 'AU_MORTGAGE_PAYMENT_APPLY';

  constructor({ accountService }) {
    super('AU Mortgage Payment Apply', PRIORITY.CASH_FLOW);
    this.accountService = accountService;
    this.reducedActionTypes   = ['AU_MORTGAGE_PAYMENT_APPLY'];
    this.generatedActionTypes = [];
  }

  static fromJSON(d, services) {
    const r = new this({ accountService: services?.accountService });
    r.id = d.id;
    return r;
  }

  reduce(state, action) {
    const { stateKey, payment, cashKey } = action;
    const propState   = state[stateKey];
    const cashAccount = state[cashKey] ?? auCash(state);

    const actualDebit = Math.min(payment, Math.max(0, cashAccount.balance));
    if (actualDebit > 0) {
      this.accountService.transaction(cashAccount, -actualDebit, null);
    }

    const newBalance = Math.max(0, (propState?.mortgageBalance ?? 0) - actualDebit);
    return this.newState(state, {
      [stateKey]: { ...propState, mortgageBalance: newBalance },
    }, []);
  }
}

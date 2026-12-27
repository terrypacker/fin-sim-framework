/*
 * Copyright (c) 2026 Terry Packer.
 *
 * Licensed under the Apache License, Version 2.0 (the "License");
 * you may not use this file except in compliance with the License.
 * You may obtain a copy of the License at
 *
 *     http://www.apache.org/licenses/LICENSE-2.0
 */

/**
 * earnings-handlers.js — per-account accrual handlers.
 *
 * ─── negative years (design 84 G12) ──────────────────────────────────────────
 *
 * Every handler here used to end `call()` with `if (amount <= 0) return
 * [RecordBalance]`. `computeHoldingsGrowth` computes a negative year correctly and
 * returns the matching holding actions; that guard then threw all of it away, so a
 * LOSING YEAR DID NOT REDUCE THE BALANCE OR THE HOLDINGS — it simply did not happen.
 *
 * It stayed invisible because the dated market shock travels a different path
 * (`REVALUE_ASSET_APPLY`, which applies correctly), so shock-driven scenarios looked
 * sane. Stochastic return paths (design 74) do not: `EquityReturnTickHandler` folds a
 * mean-0 deviation onto `effectiveGrowthRates[<sleeve>]`, so the *effective rate*
 * itself goes negative and lands on this guard. Under `--paths` every wrapper was
 * therefore booking its up years and skipping its down years, which removes
 * sequence-of-returns risk — the one thing a stochastic-path run exists to measure.
 *
 * The handlers now split into two families, and the split is deliberate:
 *
 *   · **Two-sided (appreciation).** Roth, IRA, 401(k), US stock, AU stock, super.
 *     A negative year is applied in full: balance down, holdings down, and for the
 *     ledger-bearing wrappers the loss charged to `earningsBasis` before
 *     `contributionBasis` (`debitLedgerForLoss`). Only an exactly-flat year
 *     short-circuits, so `amount === 0` rather than `<= 0`.
 *   · **One-directional (receipts).** Dividends and interest. These cannot be
 *     negative — a negative receipt would book negative taxable income — so they keep
 *     the `<= 0` guard. Bond PRICE moves are not on this path: BOND/CASH sleeves are
 *     skipped by the growth path and marked to market by `BondPriceAdjustReducer`.
 *
 * Super is taxed on its INCOME here and nowhere else (design 105). Its price moves, up
 * or down, carry no fund tax until a gain is realised. See the note at
 * `SuperEarningsHandler.call`.
 */

import { HandlerEntry } from '../../simulation-framework/handlers.js';
import { RecordBalanceAction } from '../../simulation-framework/actions.js';
import { RATE_KEYS } from '../economic-regimes/rate-keys.js';
import { computeHoldingsGrowth, computeHoldingsDividends, computeFundIncome } from '../holdings/holdings-earnings.js';
import { HoldingTransactAction, VALUE_KIND, batchHoldingActions, HOLDING_ACTION_TYPES } from '../holdings/holding-actions.js';
import { superEarningsTaxRate } from '../tax/au/super-tax-rate.js';
import { superDrawStartIn } from '../account-rules/au/super-release.js';
import { isQuarterEnd } from '../holdings/earnings-cadence.js';

/**
 * What a handler that passes `holdingActions` through `batchHoldingActions` can emit: one
 * HOLDING_TRANSACT under the annual cadence, or a HOLDING_TRANSACT_BATCH per account under
 * the monthly one (design 127 §4.8). Declared so the config graph draws the edge (#845).
 */
const HOLDING_GROWTH_ACTION_TYPES = [HOLDING_ACTION_TYPES.HOLDING_TRANSACT, HOLDING_ACTION_TYPES.HOLDING_TRANSACT_BATCH];

/**
 * Design 127 — how many times a year this event credits, from the event's own data (the
 * MONTHLY series carry `periodsPerYear: 12`); 1, the annual model, when it says nothing.
 */
const periodsOf = (data) => data?.periodsPerYear ?? 1;

/** Design 127 §3.3 — the floor's count, on the apply action only when it was hit. */
const flooredField = (n) => (n > 0 ? { flooredLots: n } : {});

/** Design 127 §4.7 — the calendar month a monthly credit is for, or null otherwise. */
const monthOf = (data, date) => (periodsOf(data) === 12 && date != null ? new Date(date).getUTCMonth() : null);

/**
 * Handles INTL_ROTH_EARNINGS events.
 * Computes annual growth as: balance × growthRate, dispatches ROTH_EARNINGS_APPLY.
 */
export class IntlRothEarningsHandler extends HandlerEntry {
  static description = 'Computes annual growth on the Roth IRA (balance × growthRate) and dispatches ROTH_EARNINGS_APPLY.';
  static type        = 'IntlRothEarningsHandler';
  static eventType   = 'INTL_ROTH_EARNINGS';
  static rateKey     = RATE_KEYS.EQUITY_US;

  constructor({ stateRegistry, role, ownerId = null, stateKey = null, growthRate = null, rateKey = null, dividendYield = null } = {}) {
    super(null, 'Roth IRA Earnings');
    this.stateRegistry   = stateRegistry;
    this.role            = role;
    this.ownerId         = ownerId;
    this._stateKeyFixed  = stateKey;
    this.growthRate      = growthRate;
    // Design 84 G2 — yield slice of this wrapper's equity return. Null ⇒ the whole
    // return is treated as appreciation, i.e. exactly the pre-G2 behaviour.
    this.dividendYield   = dividendYield;
    this.rateKey         = rateKey ?? new.target.rateKey;
    this.generatedActionTypes = ['ROTH_EARNINGS_APPLY', 'RECORD_BALANCE', ...HOLDING_GROWTH_ACTION_TYPES];
  }

  static fromJSON(d, { stateRegistry }) {
    const h = new this({ stateRegistry, role: d.role, ownerId: d.ownerId ?? null, growthRate: d.growthRate ?? null, dividendYield: d.dividendYield ?? null });
    h.id = d.id;
    return h;
  }

  toJSON() {
    return { ...super.toJSON(), role: this.role, ownerId: this.ownerId, growthRate: this.growthRate, dividendYield: this.dividendYield };
  }

  call({ data, state, date }) {
    const stateKey = this._stateKeyFixed ?? this.stateRegistry.getStateKey(this.role, this.ownerId);
    const { amount, derivedAmount, holdingActions, flooredLots } = computeHoldingsGrowth({
      state, stateKey,
      fallbackRate:    this.growthRate,
      fallbackRateKey: this.rateKey,
      dividendYield:   this.dividendYield,
      periodsPerYear:  periodsOf(data),
      monthIndex:      monthOf(data, date),
    });
    // A LOSS is applied, not discarded (design 84 G12). Only an exactly-flat year
    // short-circuits. See the file header.
    if (amount === 0) return [new RecordBalanceAction(`${stateKey}.balance`, stateKey)];
    return [
      { type: 'ROTH_EARNINGS_APPLY', amount, derivedAmount, stateKey, ...flooredField(flooredLots) },
      ...batchHoldingActions(holdingActions, periodsOf(data)),
      new RecordBalanceAction(`${stateKey}.balance`, stateKey),
    ];
  }
}

/**
 * Handles INTL_IRA_EARNINGS events.
 * Computes annual growth as: balance × growthRate, dispatches IRA_EARNINGS_APPLY.
 */
export class IntlIraEarningsHandler extends HandlerEntry {
  static description = 'Computes annual growth on the Traditional IRA (balance × growthRate) and dispatches IRA_EARNINGS_APPLY.';
  static type        = 'IntlIraEarningsHandler';
  static eventType   = 'INTL_IRA_EARNINGS';
  static rateKey     = RATE_KEYS.EQUITY_US;

  constructor({ stateRegistry, role, ownerId = null, stateKey = null, growthRate = null, rateKey = null, dividendYield = null } = {}) {
    super(null, 'IRA Earnings');
    this.stateRegistry   = stateRegistry;
    this.role            = role;
    this.ownerId         = ownerId;
    this._stateKeyFixed  = stateKey;
    this.growthRate      = growthRate;
    // Design 84 G2 — yield slice of this wrapper's equity return. Null ⇒ the whole
    // return is treated as appreciation, i.e. exactly the pre-G2 behaviour.
    this.dividendYield   = dividendYield;
    this.rateKey         = rateKey ?? new.target.rateKey;
    this.generatedActionTypes = ['IRA_EARNINGS_APPLY', 'RECORD_BALANCE', ...HOLDING_GROWTH_ACTION_TYPES];
  }

  static fromJSON(d, { stateRegistry }) {
    const h = new this({ stateRegistry, role: d.role, ownerId: d.ownerId ?? null, growthRate: d.growthRate ?? null, dividendYield: d.dividendYield ?? null });
    h.id = d.id;
    return h;
  }

  toJSON() {
    return { ...super.toJSON(), role: this.role, ownerId: this.ownerId, growthRate: this.growthRate, dividendYield: this.dividendYield };
  }

  call({ data, state, date }) {
    const stateKey = this._stateKeyFixed ?? this.stateRegistry.getStateKey(this.role, this.ownerId);
    const { amount, derivedAmount, holdingActions, flooredLots } = computeHoldingsGrowth({
      state, stateKey,
      fallbackRate:    this.growthRate,
      fallbackRateKey: this.rateKey,
      dividendYield:   this.dividendYield,
      periodsPerYear:  periodsOf(data),
      monthIndex:      monthOf(data, date),
    });
    // A LOSS is applied, not discarded (design 84 G12). Only an exactly-flat year
    // short-circuits. See the file header.
    if (amount === 0) return [new RecordBalanceAction(`${stateKey}.balance`, stateKey)];
    return [
      { type: 'IRA_EARNINGS_APPLY', amount, derivedAmount, stateKey, ...flooredField(flooredLots) },
      ...batchHoldingActions(holdingActions, periodsOf(data)),
      new RecordBalanceAction(`${stateKey}.balance`, stateKey),
    ];
  }
}

/**
 * Handles INTL_K401_EARNINGS events.
 * Computes annual growth as: balance × growthRate, dispatches K401_EARNINGS_APPLY.
 */
export class IntlK401EarningsHandler extends HandlerEntry {
  static description = 'Computes annual growth on the 401k (balance × growthRate) and dispatches K401_EARNINGS_APPLY.';
  static type        = 'IntlK401EarningsHandler';
  static eventType   = 'INTL_K401_EARNINGS';
  static rateKey     = RATE_KEYS.EQUITY_US;

  constructor({ stateRegistry, role, ownerId = null, stateKey = null, growthRate = null, rateKey = null, dividendYield = null } = {}) {
    super(null, '401k Earnings');
    this.stateRegistry   = stateRegistry;
    this.role            = role;
    this.ownerId         = ownerId;
    this._stateKeyFixed  = stateKey;
    this.growthRate      = growthRate;
    // Design 84 G2 — yield slice of this wrapper's equity return. Null ⇒ the whole
    // return is treated as appreciation, i.e. exactly the pre-G2 behaviour.
    this.dividendYield   = dividendYield;
    this.rateKey         = rateKey ?? new.target.rateKey;
    this.generatedActionTypes = ['K401_EARNINGS_APPLY', 'RECORD_BALANCE', ...HOLDING_GROWTH_ACTION_TYPES];
  }

  static fromJSON(d, { stateRegistry }) {
    const h = new this({ stateRegistry, role: d.role, ownerId: d.ownerId ?? null, growthRate: d.growthRate ?? null, dividendYield: d.dividendYield ?? null });
    h.id = d.id;
    return h;
  }

  toJSON() {
    return { ...super.toJSON(), role: this.role, ownerId: this.ownerId, growthRate: this.growthRate, dividendYield: this.dividendYield };
  }

  call({ data, state, date }) {
    const stateKey = this._stateKeyFixed ?? this.stateRegistry.getStateKey(this.role, this.ownerId);
    const { amount, derivedAmount, holdingActions, flooredLots } = computeHoldingsGrowth({
      state, stateKey,
      fallbackRate:    this.growthRate,
      fallbackRateKey: this.rateKey,
      dividendYield:   this.dividendYield,
      periodsPerYear:  periodsOf(data),
      monthIndex:      monthOf(data, date),
    });
    // A LOSS is applied, not discarded (design 84 G12). Only an exactly-flat year
    // short-circuits. See the file header.
    if (amount === 0) return [new RecordBalanceAction(`${stateKey}.balance`, stateKey)];
    return [
      { type: 'K401_EARNINGS_APPLY', amount, derivedAmount, stateKey, ...flooredField(flooredLots) },
      ...batchHoldingActions(holdingActions, periodsOf(data)),
      new RecordBalanceAction(`${stateKey}.balance`, stateKey),
    ];
  }
}

/**
 * Handles INTL_STOCK_EARNINGS events.
 * Computes annual unrealized capital appreciation as: balance × growthRate.
 * Dispatches STOCK_EARNINGS_APPLY (no tax — unrealized gain stays in account).
 */
export class IntlUsStockEarningsHandler extends HandlerEntry {
  static description = 'Computes annual unrealized appreciation on the US stock account (balance × growthRate) and dispatches STOCK_EARNINGS_APPLY.';
  static type        = 'IntlUsStockEarningsHandler';
  static eventType   = 'INTL_STOCK_EARNINGS';
  static rateKey     = RATE_KEYS.EQUITY_US;

  constructor({ stateRegistry, role, ownerId = null, stateKey = null, growthRate = null, rateKey = null, dividendYield = null } = {}) {
    super(null, 'US Stock Earnings');
    this.stateRegistry   = stateRegistry;
    this.role            = role;
    this.ownerId         = ownerId;
    this._stateKeyFixed  = stateKey;
    this.growthRate      = growthRate;
    // Design 99 §2 — the yield to take out of the total when no market yield is in state
    // (a config without ECONOMIC_REGIMES). Must match the dividend handler's own fallback.
    this.dividendYield   = dividendYield;
    this.rateKey         = rateKey ?? new.target.rateKey;
    this.generatedActionTypes = ['STOCK_EARNINGS_APPLY', 'RECORD_BALANCE', ...HOLDING_GROWTH_ACTION_TYPES];
  }

  static fromJSON(d, { stateRegistry }) {
    const h = new this({ stateRegistry, role: d.role, ownerId: d.ownerId ?? null, stateKey: d.stateKey ?? null, growthRate: d.growthRate ?? null });
    h.id = d.id;
    return h;
  }

  toJSON() {
    return { ...super.toJSON(), role: this.role, ownerId: this.ownerId, stateKey: this._stateKeyFixed, growthRate: this.growthRate };
  }

  call({ data, state, date }) {
    const stateKey = this._stateKeyFixed ?? this.stateRegistry.getStateKey(this.role, this.ownerId);
    const n = periodsOf(data);
    const { amount, holdingActions, flooredLots } = computeHoldingsGrowth({
      state, stateKey,
      fallbackRate:    this.growthRate,
      fallbackRateKey: this.rateKey,
      dividendYield:   this.dividendYield,
      // Design 99 §2 — the dividend handler beside this one pays the yield, so the
      // price moves by the market's total return minus it.
      yieldPaidSeparately: true,
      periodsPerYear:  n,
      // Design 127 §4.3 — the month-end that shares a date with the quarter's dividend.
      distributionDue: n !== 1 && isQuarterEnd(date),
      monthIndex:      monthOf(data, date),
    });
    // A LOSS is applied, not discarded (design 84 G12). Only an exactly-flat year
    // short-circuits. See the file header.
    if (amount === 0) return [new RecordBalanceAction(`${stateKey}.balance`, stateKey)];
    return [
      { type: 'STOCK_EARNINGS_APPLY', amount, stateKey, ...flooredField(flooredLots) },
      ...batchHoldingActions(holdingActions, periodsOf(data)),
      new RecordBalanceAction(`${stateKey}.balance`, stateKey),
    ];
  }
}

/**
 * Handles INTL_AU_STOCK_EARNINGS events.
 * Computes annual unrealized capital appreciation as: balance × growthRate.
 * Dispatches AU_STOCK_EARNINGS_APPLY (no tax — unrealized gain stays in account).
 */
/*
 * `stateKey` on the three handlers below: PIN the account rather than resolving it
 * from role + owner at call time.
 *
 * Role+owner resolution returns ONE account, so when a person holds two accounts in
 * the same role — which is ordinary the moment a bequest is hoisted into
 * `cfg.accounts`, since an inherited AU brokerage carries the same `au-stock` role —
 * the toolset wires one handler PER ACCOUNT and every one of them resolves to the
 * same first account. The first account then earns N times over and the others earn
 * nothing at all. Measured on the AU single-homeowner scenario: 21.5% annual growth
 * on a 6%-growth + 4%-dividend account (each applied twice: 1.1024² = 1.2153), while
 * the inherited brokerage sat at its opening balance for forty years.
 *
 * The US siblings (IntlUsStockEarningsHandler, DividendScheduledHandler) already
 * took a stateKey; the AU ones had not been given one. It is also serialized here —
 * without that, a saved scenario reloads with the pin gone and silently returns to
 * the role-resolved behaviour.
 */
export class IntlAuStockEarningsHandler extends HandlerEntry {
  static description = 'Computes annual unrealized appreciation on the AU stock account (balance × growthRate) and dispatches AU_STOCK_EARNINGS_APPLY.';
  static type        = 'IntlAuStockEarningsHandler';
  static eventType   = 'INTL_AU_STOCK_EARNINGS';
  static rateKey     = RATE_KEYS.EQUITY_AU;

  constructor({ stateRegistry, role, ownerId = null, stateKey = null, growthRate = null, rateKey = null, dividendYield = null } = {}) {
    super(null, 'AU Stock Earnings');
    this.stateRegistry = stateRegistry;
    this.role          = role;
    this.ownerId       = ownerId;
    this._stateKeyFixed = stateKey;
    this.growthRate    = growthRate;
    // Design 99 §2 — see IntlUsStockEarningsHandler.
    this.dividendYield = dividendYield;
    this.rateKey       = rateKey ?? new.target.rateKey;
    this.generatedActionTypes = ['AU_STOCK_EARNINGS_APPLY', 'RECORD_BALANCE', ...HOLDING_GROWTH_ACTION_TYPES];
  }

  static fromJSON(d, { stateRegistry }) {
    const h = new this({ stateRegistry, role: d.role, ownerId: d.ownerId ?? null, stateKey: d.stateKey ?? null, growthRate: d.growthRate ?? null });
    h.id = d.id;
    return h;
  }

  toJSON() {
    return { ...super.toJSON(), role: this.role, ownerId: this.ownerId, stateKey: this._stateKeyFixed, growthRate: this.growthRate };
  }

  call({ data, state, date }) {
    const stateKey = this._stateKeyFixed ?? this.stateRegistry.getStateKey(this.role, this.ownerId);
    const n = periodsOf(data);
    const { amount, holdingActions, flooredLots } = computeHoldingsGrowth({
      state, stateKey,
      fallbackRate:    this.growthRate,
      fallbackRateKey: this.rateKey,
      dividendYield:   this.dividendYield,
      // Design 99 §2 — the dividend handler beside this one pays the yield, so the
      // price moves by the market's total return minus it.
      yieldPaidSeparately: true,
      periodsPerYear:  n,
      // Design 127 §4.3 — the month-end that shares a date with the quarter's dividend.
      distributionDue: n !== 1 && isQuarterEnd(date),
      monthIndex:      monthOf(data, date),
    });
    // A LOSS is applied, not discarded (design 84 G12). Only an exactly-flat year
    // short-circuits. See the file header.
    if (amount === 0) return [new RecordBalanceAction(`${stateKey}.balance`, stateKey)];
    return [
      // `stateKey` names the account that EARNED it (design 106 §4b, F7a). Without it
      // the reducer credited `state.auStockAccount` outright, so on a household with two
      // AU brokerage accounts the second account's appreciation was added to the FIRST's
      // scalar balance while its own lots grew correctly — money in the balance with no
      // asset behind it, which is where F7's phantom starts. The US sibling
      // (`STOCK_EARNINGS_APPLY`) has stamped it since design 76; this one never did.
      { type: 'AU_STOCK_EARNINGS_APPLY', amount, stateKey, ...flooredField(flooredLots) },
      ...batchHoldingActions(holdingActions, periodsOf(data)),
      new RecordBalanceAction(`${stateKey}.balance`, stateKey),
    ];
  }
}

/**
 * Handles INTL_AU_STOCK_DIVIDEND events.
 * Computes annual AU stock dividends as: balance × dividendRate.
 * Routes on TWO axes (design 106 §4a):
 *
 *   residency → AU_DIVIDEND_FRANKED_RESIDENT_* (AU resident) or
 *               AU_DIVIDEND_FRANKED_NONRESIDENT_* (non-resident);
 *   the account's reinvestment election → the `_APPLY` (reinvest: credit the account
 *               and grow the paying lots) or `_CASH_APPLY` (pay out to the AU
 *               transaction account, lots untouched) variant.
 *
 * The election is `data.reinvest ?? state[stateKey].reinvestDividends ?? this.reinvest`,
 * the same three levels the US handler uses and read from state for the same reason —
 * a loaded scenario restores its handlers from JSON and never re-runs the toolset.
 * The default is TRUE here: before the cash branch existed every franked dividend was
 * reinvested, and an unelected account must keep doing that.
 *
 * Tax is identical on both branches. A dividend is derived when it is paid; where the
 * cash lands afterwards is not a tax fact, so the assessable amount, the s207-20
 * gross-up and the offset are unchanged — see the cash reducers in au-brokerage-classes.
 *
 * An EQUITY_AU dividend is franked by the fraction its security states (`frankingCredit`),
 * and fully when the security states none. The unfranked part goes to the matching
 * AU_DIVIDEND_UNFRANKED_* action, as do a resident's dividends from lots on any other
 * market (an ex-AU fund) — see the split in `call`.
 */
export class IntlAuStockDividendHandler extends HandlerEntry {
  static description = 'Computes annual AU stock dividends per holding (marketValue × dividendYield, scaled by any active regime dividend adjustment) and routes to the franked-resident or franked-non-resident apply action based on residency; the part a security\'s franking fraction leaves unfranked, and a resident\'s dividends from non-EQUITY_AU lots (ex-AU funds), route to the unfranked apply actions instead.';
  static type        = 'IntlAuStockDividendHandler';
  static eventType   = 'INTL_AU_STOCK_DIVIDEND';
  static rateKey     = RATE_KEYS.EQUITY_AU;

  constructor({ stateRegistry, role, ownerId = null, stateKey = null, dividendRate = null, rateKey = null, reinvest = true } = {}) {
    super(null, 'AU Stock Dividend');
    this.stateRegistry = stateRegistry;
    this.role          = role;
    this.ownerId       = ownerId;
    this._stateKeyFixed = stateKey;
    this.dividendRate  = dividendRate;
    // Design 106 §4a — the household default. TRUE, because that is what this handler
    // did before a cash branch existed; a save written without the field must reload
    // reinvesting, which is why `fromJSON` defaults it to true rather than to false.
    this.reinvest      = reinvest;
    this.rateKey       = rateKey ?? new.target.rateKey;
    this.generatedActionTypes = [
      'AU_DIVIDEND_FRANKED_RESIDENT_APPLY',
      'AU_DIVIDEND_FRANKED_NONRESIDENT_APPLY',
      'AU_DIVIDEND_FRANKED_RESIDENT_CASH_APPLY',
      'AU_DIVIDEND_FRANKED_NONRESIDENT_CASH_APPLY',
      'AU_DIVIDEND_UNFRANKED_RESIDENT_APPLY',
      'AU_DIVIDEND_UNFRANKED_RESIDENT_CASH_APPLY',
      'AU_DIVIDEND_UNFRANKED_NONRESIDENT_APPLY',
      'AU_DIVIDEND_UNFRANKED_NONRESIDENT_CASH_APPLY',
      'RECORD_BALANCE',
    ];
  }

  static fromJSON(d, { stateRegistry }) {
    const h = new this({ stateRegistry, role: d.role, ownerId: d.ownerId ?? null, stateKey: d.stateKey ?? null, dividendRate: d.dividendRate ?? null, rateKey: d.rateKey ?? null, reinvest: d.reinvest ?? true });
    h.id = d.id;
    return h;
  }

  toJSON() {
    return { ...super.toJSON(), role: this.role, ownerId: this.ownerId, stateKey: this._stateKeyFixed, dividendRate: this.dividendRate, rateKey: this.rateKey, reinvest: this.reinvest };
  }

  call({ data, state }) {
    const stateKey = this._stateKeyFixed ?? this.stateRegistry.getStateKey(this.role, this.ownerId);
    // Per-holding dividends: each sleeve pays holding.dividendYield (falling back
    // to the account-level dividendRate), scaled by the active regime's dividend
    // adjustment for its rate key (design 28 §7). On the reinvest branch these are
    // emitted and grow the PAYING lots, matching the franked-apply reducers'
    // account-level credit; on the cash branch they are dropped — the money leaves.
    // `holdingActions` is deliberately NOT taken: the reducer reinvests, opening a vintage
    // lot per security rather than growing the lot that paid (design 106 §5).
    const { amount, bySecurity, bySecurityMarket } = computeHoldingsDividends({
      state, stateKey,
      fallbackYield:   this.dividendRate,
      fallbackRateKey: this.rateKey,
      // Design 127 — a quarter's payment under MONTHLY earnings; 1 (the year's) otherwise.
      periodsPerYear:  periodsOf(data),
    });
    // One-directional by nature: a dividend/interest receipt cannot be negative, and
    // crediting one would book negative TAXABLE income. The G12 fix deliberately does
    // NOT extend here — see the file header. (Bond PRICE moves are not this path:
    // BOND/CASH sleeves are skipped by the growth path and marked to market by
    // BondPriceAdjustReducer.)
    if (amount <= 0) return [new RecordBalanceAction(`${stateKey}.balance`, stateKey)];

    const personKey  = this.ownerId ?? Object.keys(state.people ?? {})[0];
    const residency  = state.people?.[personKey]?.residency ?? null;
    // Design 106 §4a — see the class doc for the precedence and why it is read here, and
    // §5 (step 2b) for the per-SECURITY layer: the account's answer is the default and
    // `reinvestDividendsBySecurity` overrides it for the instruments it names. A one-off
    // event's `data.reinvest` still outranks both — it is an instruction about THIS
    // payment, not a standing election.
    const accountElection = data?.reinvest ?? state[stateKey]?.reinvestDividends ?? this.reinvest;
    const bySec = (data?.reinvest == null ? state[stateKey]?.reinvestDividendsBySecurity : null) ?? null;
    const elects = (securityId) => {
      const v = bySec?.[securityId];
      return typeof v === 'boolean' ? v : accountElection;
    };

    // Each payment splits into a franked and an unfranked part, and each part takes its own
    // branch, for a resident and a non-resident alike (#902).
    //
    //   · An EQUITY_AU dividend is franked to the extent its security says
    //     (`frankingCredit`, a fraction), and wholly when the security is silent. A
    //     resident's unfranked part is plain assessable cash with no gross-up. A
    //     non-resident's is outside ITAA 1936 s128B(3)(ga), which exempts only "the franked
    //     part of a dividend", so it bears withholding tax.
    //   · An ex-AU lot (a VGS-style world-ex-Australia fund) pays foreign income with no
    //     Australian credit, so a RESIDENT's is wholly unfranked, the rule
    //     `computeFundIncome` applies to super. A NON-RESIDENT's bears no AU tax: it is not
    //     a dividend paid by a resident company (s128B(1)(b)), and s97(1)(a)(ii) assesses a
    //     non-resident beneficiary only on Australian-source trust income. The franked
    //     non-resident branch books exactly that (US income, no AU tax), so it stays there.
    //
    // The no-lots fallback names no security and stays fully franked. When nothing is
    // unfranked the split is skipped, so such an account emits exactly what it always did.
    const frankedShare = (sl) => sl.rateKey === RATE_KEYS.EQUITY_AU
      ? (sl.frankedPercent ?? 1)
      : (residency === 'AU' ? 0 : 1);
    const parts = bySecurityMarket.map(sl => {
      const franked = +(sl.amount * frankedShare(sl)).toFixed(2);
      return { securityId: sl.securityId, franked, unfranked: +(sl.amount - franked).toFixed(2) };
    });
    const sumBySecurity = (key) => {
      const m = new Map();
      for (const part of parts) {
        if (part[key] !== 0) m.set(part.securityId, +((m.get(part.securityId) ?? 0) + part[key]).toFixed(2));
      }
      return [...m.entries()].map(([securityId, amt]) => ({ securityId, amount: amt }));
    };
    const unfrankedSlices = sumBySecurity('unfranked');
    const groups = unfrankedSlices.length === 0
      ? [{ franked: true, slices: bySecurity, total: amount }]
      : [
          { franked: true,  slices: sumBySecurity('franked') },
          { franked: false, slices: unfrankedSlices },
        ];

    const applyType = (reinvest, franked) =>
      `AU_DIVIDEND_${franked ? 'FRANKED' : 'UNFRANKED'}_${residency === 'AU' ? 'RESIDENT' : 'NONRESIDENT'}_${reinvest ? 'APPLY' : 'CASH_APPLY'}`;

    // `stateKey` names the account that PAID (design 106 §4b / F6). This handler is
    // constructed per account, so it has always KNOWN which one it was computing for — it
    // just did not say. Without the stamp both reducers fall back to
    // `action.stateKey ?? 'auStockAccount'`, so on a household with two AU brokerage
    // accounts the second account's dividends were credited to the FIRST, and
    // `resolveAttributionAsset` then assessed them — and the franking credit on them —
    // against the first account's owner.
    //
    // Up to TWO apply actions per franking group since 2b (reinvest and cash). Both chain
    // the same tax action, so the assessed total is unchanged by the split.
    const out = [];
    for (const { franked, slices, total } of groups) {
      // The AU side needs no `_bySecurity` plumbing for the split itself: only the
      // cash/reinvest amounts have to be re-totalled from the same breakdown.
      let reinvestAmount = 0, cashAmount = 0;
      const reinvestSlices = [];
      if (slices.length === 0) {
        // No lots — the whole-account fallback; there is no security to elect for.
        if (total != null) { if (accountElection) reinvestAmount = total; else cashAmount = total; }
      } else {
        for (const slice of slices) {
          if (elects(slice.securityId)) { reinvestSlices.push(slice); reinvestAmount += slice.amount; }
          else cashAmount += slice.amount;
        }
        reinvestAmount = +reinvestAmount.toFixed(2);
        cashAmount     = +cashAmount.toFixed(2);
      }
      if (reinvestAmount !== 0) {
        // `_bySecurity` carries the slices to the reducer, which opens a vintage lot per
        // security (design 106 §5). The handler no longer emits `holdingActions` for the
        // reinvested part: those ADDED the money to the paying lot, blending a purchase
        // into an older acquisition date (design 93 §5.0a) and adding no basis (design 94
        // F3). The reducer does both correctly, exactly as the US one has since design 93.
        out.push({ type: applyType(true, franked), amount: reinvestAmount, stateKey,
                   ...(reinvestSlices.length ? { _bySecurity: reinvestSlices } : {}) });
      }
      if (cashAmount !== 0) out.push({ type: applyType(false, franked), amount: cashAmount, stateKey });
    }
    out.push(new RecordBalanceAction(`${stateKey}.balance`, stateKey));
    return out;
  }
}

/**
 * Handles INTL_AU_SAVINGS_INTEREST events (fires monthly).
 *
 * Computes monthly interest as: balance × interestRate ÷ 12, rounded to 2 dp.
 * Emits AU_SAVINGS_EARNINGS_APPLY (registered by AuAccountModule).
 *
 * @param {object} [opts]
 * @param {import('../services/state-registry.js').StateRegistry} opts.stateRegistry
 * @param {string} opts.role       - ACCOUNT_ROLES value for the AU savings account
 * @param {string} [opts.ownerId]  - Person id (null = any owner)
 * @param {number} [opts.interestRate=0.045]
 */
export class AuSavingsInterestHandler extends HandlerEntry {
  static description = 'Computes monthly interest on the AU savings account (balance × rate ÷ 12) and emits AU_SAVINGS_EARNINGS_APPLY (credited by AuAccountModule).';
  static type        = 'AuSavingsInterestHandler';
  static eventType   = 'INTL_AU_SAVINGS_INTEREST';
  static rateKey     = RATE_KEYS.SAVINGS_AU;

  constructor({ stateRegistry, role, ownerId = null, stateKey = null, interestRate = 0.045, rateKey = null } = {}) {
    super(null, 'AU Savings Interest');
    this.stateRegistry = stateRegistry;
    this.role          = role;
    this.ownerId       = ownerId;
    // Per-account (design 55 §7): the specific account this handler accrues to.
    // Falls back to role+owner lookup for legacy handlers saved without it.
    this.stateKey      = stateKey;
    this.interestRate  = interestRate;
    this.rateKey       = rateKey ?? new.target.rateKey;
    this.generatedActionTypes = ['AU_SAVINGS_EARNINGS_APPLY', 'RECORD_BALANCE', HOLDING_ACTION_TYPES.HOLDING_TRANSACT];
  }

  static fromJSON(d, { stateRegistry }) {
    const h = new this({ stateRegistry, role: d.role, ownerId: d.ownerId ?? null, stateKey: d.stateKey ?? null, interestRate: d.interestRate ?? 0.045 });
    h.id = d.id;
    return h;
  }

  toJSON() {
    return { ...super.toJSON(), role: this.role, ownerId: this.ownerId, stateKey: this.stateKey, interestRate: this.interestRate };
  }

  call({ state }) {
    const stateKey = this.stateKey ?? this.stateRegistry.getStateKey(this.role, this.ownerId);
    const { amount, holdingActions } = computeHoldingsGrowth({
      state, stateKey,
      fallbackRate:    this.interestRate,
      fallbackRateKey: this.rateKey,
      rateSource:      'effectiveInterestRates',
      factor:          1 / 12,
    });
    // One-directional by nature: a dividend/interest receipt cannot be negative, and
    // crediting one would book negative TAXABLE income. The G12 fix deliberately does
    // NOT extend here — see the file header. (Bond PRICE moves are not this path:
    // BOND/CASH sleeves are skipped by the growth path and marked to market by
    // BondPriceAdjustReducer.)
    if (amount <= 0) return [new RecordBalanceAction(`${stateKey}.balance`, stateKey)];
    return [
      { type: 'AU_SAVINGS_EARNINGS_APPLY', amount, stateKey, residency: state.people?.[this.ownerId ?? Object.keys(state.people ?? {})[0]]?.residency ?? null },
      ...holdingActions,
      new RecordBalanceAction(`${stateKey}.balance`, stateKey),
    ];
  }
}

/**
 * Handles INTL_AU_FIXED_INCOME_INTEREST events (fires monthly).
 *
 * Computes monthly interest as: balance × interestRate ÷ 12, rounded to 2 dp.
 * Emits AU_FIXED_INCOME_EARNINGS_APPLY.
 *
 * @param {object} [opts]
 * @param {import('../services/state-registry.js').StateRegistry} opts.stateRegistry
 * @param {string} opts.role       - ACCOUNT_ROLES value for the AU fixed income account
 * @param {string} [opts.ownerId]  - Person id (null = any owner)
 * @param {number} [opts.interestRate=0.04]
 */
export class AuFixedIncomeInterestMonthlyHandler extends HandlerEntry {
  static description = 'Computes monthly interest on the AU fixed income account (balance × rate ÷ 12) and emits AU_FIXED_INCOME_EARNINGS_APPLY.';
  static type        = 'AuFixedIncomeInterestMonthlyHandler';
  static eventType   = 'INTL_AU_FIXED_INCOME_INTEREST';
  static rateKey     = RATE_KEYS.FIXED_INCOME_AU;

  constructor({ stateRegistry, role, ownerId = null, interestRate = 0.04, rateKey = null } = {}) {
    super(null, 'AU Fixed Income Interest');
    this.stateRegistry = stateRegistry;
    this.role          = role;
    this.ownerId       = ownerId;
    this.interestRate  = interestRate;
    this.rateKey       = rateKey ?? new.target.rateKey;
    this.generatedActionTypes = ['AU_FIXED_INCOME_EARNINGS_APPLY', 'RECORD_BALANCE', HOLDING_ACTION_TYPES.HOLDING_TRANSACT];
  }

  static fromJSON(d, { stateRegistry }) {
    const h = new this({ stateRegistry, role: d.role, ownerId: d.ownerId ?? null, interestRate: d.interestRate ?? 0.04 });
    h.id = d.id;
    return h;
  }

  toJSON() {
    return { ...super.toJSON(), role: this.role, ownerId: this.ownerId, interestRate: this.interestRate };
  }

  call({ state, date }) {
    const stateKey = this.stateRegistry.getStateKey(this.role, this.ownerId);
    const { amount, holdingActions } = computeHoldingsGrowth({
      state, stateKey,
      fallbackRate:    this.interestRate,
      fallbackRateKey: this.rateKey,
      rateSource:      'effectiveInterestRates',
      factor:          1 / 12,
      // Design 99 D-6 — a dated coupon-less bond prices off the curve at its remaining tenor.
      currentDate:     date ?? null,
    });
    // One-directional by nature: a dividend/interest receipt cannot be negative, and
    // crediting one would book negative TAXABLE income. The G12 fix deliberately does
    // NOT extend here — see the file header. (Bond PRICE moves are not this path:
    // BOND/CASH sleeves are skipped by the growth path and marked to market by
    // BondPriceAdjustReducer.)
    if (amount <= 0) return [new RecordBalanceAction(`${stateKey}.balance`, stateKey)];
    return [
      { type: 'AU_FIXED_INCOME_EARNINGS_APPLY', amount, stateKey, residency: state.people?.[this.ownerId ?? Object.keys(state.people ?? {})[0]]?.residency ?? null },
      ...holdingActions,
      new RecordBalanceAction(`${stateKey}.balance`, stateKey),
    ];
  }
}

/**
 * Handles INTL_FIXED_INCOME_INTEREST events (fires monthly).
 *
 * Computes monthly interest as: balance × interestRate ÷ 12, rounded to 2 dp.
 * Emits FIXED_INCOME_EARNINGS_APPLY (registered by UsAccountModule).
 *
 * @param {object} [opts]
 * @param {import('../services/state-registry.js').StateRegistry} opts.stateRegistry
 * @param {string} opts.role       - ACCOUNT_ROLES value for the fixed income account
 * @param {string} [opts.ownerId]  - Person id (null = any owner)
 * @param {number} [opts.interestRate=0.04]
 */
export class FixedIncomeInterestHandler extends HandlerEntry {
  static description = 'Computes monthly interest on the fixed income account (balance × rate ÷ 12) and emits FIXED_INCOME_EARNINGS_APPLY (credited by UsAccountModule).';
  static type        = 'FixedIncomeInterestHandler';
  static eventType   = 'INTL_FIXED_INCOME_INTEREST';
  static rateKey     = RATE_KEYS.FIXED_INCOME_US;

  constructor({ stateRegistry, role, ownerId = null, interestRate = 0.04, rateKey = null } = {}) {
    super(null, 'Fixed Income Interest');
    this.stateRegistry = stateRegistry;
    this.role          = role;
    this.ownerId       = ownerId;
    this.interestRate  = interestRate;
    this.rateKey       = rateKey ?? new.target.rateKey;
    this.generatedActionTypes = ['FIXED_INCOME_EARNINGS_APPLY', 'RECORD_BALANCE', HOLDING_ACTION_TYPES.HOLDING_TRANSACT];
  }

  static fromJSON(d, { stateRegistry }) {
    const h = new this({ stateRegistry, role: d.role, ownerId: d.ownerId ?? null, interestRate: d.interestRate ?? 0.04 });
    h.id = d.id;
    return h;
  }

  toJSON() {
    return { ...super.toJSON(), role: this.role, ownerId: this.ownerId, interestRate: this.interestRate };
  }

  call({ state, date }) {
    const stateKey = this.stateRegistry.getStateKey(this.role, this.ownerId);
    const { amount, holdingActions } = computeHoldingsGrowth({
      state, stateKey,
      fallbackRate:    this.interestRate,
      fallbackRateKey: this.rateKey,
      rateSource:      'effectiveInterestRates',
      factor:          1 / 12,
      // Design 99 D-6 — a dated coupon-less bond prices off the curve at its remaining tenor.
      currentDate:     date ?? null,
    });
    // One-directional by nature: a dividend/interest receipt cannot be negative, and
    // crediting one would book negative TAXABLE income. The G12 fix deliberately does
    // NOT extend here — see the file header. (Bond PRICE moves are not this path:
    // BOND/CASH sleeves are skipped by the growth path and marked to market by
    // BondPriceAdjustReducer.)
    if (amount <= 0) return [new RecordBalanceAction(`${stateKey}.balance`, stateKey)];
    return [
      { type: 'FIXED_INCOME_EARNINGS_APPLY', amount, stateKey, residency: state.people?.[this.ownerId ?? Object.keys(state.people ?? {})[0]]?.residency ?? null },
      ...holdingActions,
      new RecordBalanceAction(`${stateKey}.balance`, stateKey),
    ];
  }
}

/**
 * Handles INTL_SUPER_EARNINGS events.
 *
 * Computes annual earnings as: balance × rate, rounded to 2 dp.
 * data.rate overrides the configured defaultRate for one-off adjustments.
 * Emits SUPER_EARNINGS_APPLY (registered by AuAccountModule).
 *
 * @param {object} [opts]
 * @param {import('../services/state-registry.js').StateRegistry} opts.stateRegistry
 * @param {string} opts.role       - ACCOUNT_ROLES value for the super account
 * @param {string} [opts.ownerId]  - Person id (null = any owner)
 * @param {number} [opts.defaultRate=0.07]
 */
export class SuperEarningsHandler extends HandlerEntry {
  static description = 'Computes annual earnings on the superannuation account and emits SUPER_EARNINGS_APPLY (credited by AuAccountModule).';
  static type        = 'SuperEarningsHandler';
  static eventType   = 'INTL_SUPER_EARNINGS';
  static rateKey     = RATE_KEYS.EQUITY_AU;

  constructor({ stateRegistry, role, ownerId = null, stateKey = null, defaultRate = null, rateKey = null, frankedPercent = 1, defaultYield = null } = {}) {
    super(null, 'Super Earnings');
    this.stateRegistry = stateRegistry;
    this.role          = role;
    this.ownerId       = ownerId;
    this._stateKeyFixed = stateKey;
    this.defaultRate   = defaultRate;
    this.rateKey       = rateKey ?? new.target.rateKey;
    // Design 90 §8.4 — fraction of the fund's AU dividends that carry a franking credit
    // (the `superFrankedPercent` param). 1 = fully franked, 0 = the pre-§8.4 model.
    this.frankedPercent = frankedPercent;
    // The AU yield's last resort, beside `defaultRate`: a config without ECONOMIC_REGIMES
    // seeds no `marketDividendYields`, and without this the credit would silently be 0.
    this.defaultYield  = defaultYield;
    this.generatedActionTypes = ['SUPER_EARNINGS_APPLY', 'RECORD_BALANCE', ...HOLDING_GROWTH_ACTION_TYPES];
  }

  static fromJSON(d, { stateRegistry }) {
    const h = new this({ stateRegistry, role: d.role, ownerId: d.ownerId ?? null, stateKey: d.stateKey ?? null, defaultRate: d.defaultRate ?? null, frankedPercent: d.frankedPercent ?? 1, defaultYield: d.defaultYield ?? null });
    h.id = d.id;
    return h;
  }

  toJSON() {
    return { ...super.toJSON(), role: this.role, ownerId: this.ownerId, stateKey: this._stateKeyFixed, defaultRate: this.defaultRate, frankedPercent: this.frankedPercent, defaultYield: this.defaultYield };
  }

  call({ data, state, date }) {
    const stateKey = this._stateKeyFixed ?? this.stateRegistry.getStateKey(this.role, this.ownerId);
    const growthArgs = {
      state, stateKey,
      // data.rate is a one-off override that bypasses the effective-rate map.
      rateOverride:    data?.rate ?? null,
      fallbackRate:    this.defaultRate,
      fallbackRateKey: this.rateKey,
      periodsPerYear:  periodsOf(data),
      monthIndex:      monthOf(data, date),
    };
    const gross = computeHoldingsGrowth(growthArgs);
    // The yield slice of that total, per lot, and the franking credit on its AU part
    // (design 90 §8.4). The dividend is inside `gross`; the credit is on top of it.
    const income = computeFundIncome({
      state, stateKey, fallbackRateKey: this.rateKey, fallbackYield: this.defaultYield,
      frankedPercent: this.frankedPercent,
      // Design 127 — the month's income under MONTHLY, taxed at the month's rate below,
      // so a mid-year move into pension phase is honoured to the month.
      periodsPerYear: periodsOf(data),
    });
    if (gross.amount === 0 && income.dividend === 0 && income.credit === 0) {
      return [new RecordBalanceAction(`${stateKey}.balance`, stateKey)];
    }

    // Pension phase from the day the account starts paying (design 119 §6.1: its
    // release date, or the household's later draw date): fund earnings are tax-free
    // (0%). Accumulation phase before it: taxed at the flat 15% super rate.
    const account   = state?.[stateKey];
    const drawStart = date ? superDrawStartIn(state, account, account?.ownerId ?? this.ownerId) : null;
    const taxRate   = superEarningsTaxRate(drawStart, date);

    // Design 105 — a fund is taxed on INCOME as it is derived, and on capital growth
    // only when a gain is realised (ITAA 1997 s295-85). Realisation belongs to
    // SuperCapitalGainApplyReducer. So each lot's return splits in two:
    //
    //   - the dividend, plus its franking credit on an AU lot, is income. The fund pays
    //     `t` on (dividend + credit) and the credit offsets that tax, refundably
    //     (s207-20, s67-25; design 90 §8.4). What is left is reinvested as NEW UNITS
    //     carrying cost base: that money bought units, it did not appreciate.
    //   - the rest is a PRICE move, untaxed until sold, with no cost base.
    //
    // A loss year is no longer a special case. A price fall was never taxable, and the
    // dividends paid in a down year are income like any other (design 84 G12's loss
    // branch withheld nothing, which left that income untaxed).
    //
    // The fund pays from FUND assets (design 77 §5.1), so the member's cash is never
    // touched. `grossAmount` is the income base the classifier levies `t` on.
    const holdings    = state?.[stateKey]?.holdings ?? [];
    const growthByLot = new Map(gross.holdingActions.map(a => [a.holdingId, a.marketValueDelta]));
    const incomeByLot = new Map(income.lots.map(l => [l.holdingId, l]));
    const holdingActions = [];
    let amount = holdings.length ? 0
      : gross.amount - income.dividend + (income.dividend + income.credit) * (1 - taxRate);
    for (const h of holdings) {
      if (!h) continue;
      const lot        = incomeByLot.get(h.id);
      const dividend   = lot?.dividend ?? 0;
      const credit     = lot?.credit ?? 0;
      const price      = +((growthByLot.get(h.id) ?? 0) - dividend).toFixed(2);
      const reinvested = +((dividend + credit) * (1 - taxRate)).toFixed(2);
      if (price !== 0) {
        holdingActions.push(new HoldingTransactAction({
          stateKey, holdingId: h.id, marketValueDelta: price, costBasisDelta: 0, valueKind: VALUE_KIND.PRICE,
        }));
      }
      if (reinvested !== 0) {
        holdingActions.push(new HoldingTransactAction({
          stateKey, holdingId: h.id, marketValueDelta: reinvested, costBasisDelta: reinvested, valueKind: VALUE_KIND.UNITS,
        }));
      }
      amount += price + reinvested;
    }
    return [
      { type: 'SUPER_EARNINGS_APPLY', amount: +amount.toFixed(2), grossAmount: income.dividend,
        frankingCredit: income.credit, stateKey, taxRate, ...flooredField(gross.flooredLots) },
      ...batchHoldingActions(holdingActions, periodsOf(data)),
      new RecordBalanceAction(`${stateKey}.balance`, stateKey),
    ];
  }
}

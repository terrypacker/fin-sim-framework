/*
 * Copyright (c) 2026 Terry Packer.
 *
 * Licensed under the Apache License, Version 2.0 (the "License");
 * you may not use this file except in compliance with the License.
 * You may obtain a copy of the License at
 *
 *     http://www.apache.org/licenses/LICENSE-2.0
 */

import { AccountBuilder } from '../../finance/builders/account-builder.js';
import { USD, AUD }       from '../../finance/assets/account.js';
import { ACCOUNT_ROLES }  from '../../finance/state/account-roles.js';
import { deriveEarningsBasis } from '../../finance/assets/investment-account.js';

// Account types whose country/currency are variable (US or AU).
const VARIABLE_COUNTRY = new Set(['checking', 'savings', 'brokerage', 'offset', 'loan']);

// Loan (liability) fields the editor sends (design 54 §2 + design 86 terms). Split by
// coercion so create() and update() agree on what a blank field means: a nullable
// number stays null ("unset"), never 0 — 0 is a real maturity year and a real
// "nothing is deductible" fraction.
// `interestRate` is deliberately absent: the generic line above already coerces it,
// and it must stay nullable there (a cash account clearing its rate sends null, which
// a loan-style `Number(null) || 0` would silently turn into a 0% pinned rate).
const LOAN_NUM_FIELDS      = ['monthlyPayment'];
const LOAN_NULLABLE_FIELDS = ['deductibleFraction', 'bookingFxRate'];
/** Loan-term DATES (design 117): blank is null ("no term"), a date stays 'YYYY-MM-DD'. */
const LOAN_DATE_FIELDS = ['interestOnlyUntil', 'maturityDate', 'fixedRateUntil'];
const LOAN_KEY_FIELDS      = ['linkedPropertyKey', 'paymentSourceKey'];
// Design 113 rate terms. Numbers stay null when blank; the two flags are tri-state (null =
// not set, which a legacy loan relies on), so they are not coerced with `!!`.
const LOAN_RATE_NULLABLE_FIELDS = ['revertInterestRate', 'fixedExtraRepaymentCap', 'fixedAtPrimeRate'];
const LOAN_RATE_FLAG_FIELDS     = ['offsetWhileFixed', 'breakCostOnPayoff'];

/**
 * Derive the semantic {@link ACCOUNT_ROLES} role for a UI-created account from its
 * editor `type` (+ country for the variable-country types). Without a role an
 * account is invisible to the engine — every toolset selects accounts by role
 * (`accounts.filter(a => a.role === …)`), so a roleless account never gets a
 * state entry, growth, drawdown, or a net-worth contribution.
 *
 * Note: the editor's single "brokerage" type maps to the STOCK role (the common
 * case); a fixed-income brokerage cannot be distinguished from the form, so it
 * must be set on the record directly if needed. Checking is treated as a cash
 * account (savings role — the cash band / transaction pool).
 */
function _deriveRole(type, country) {
  const au = country === 'AU';
  switch (type) {
    case 'checking':
    case 'savings':   return au ? ACCOUNT_ROLES.AU_SAVINGS : ACCOUNT_ROLES.US_SAVINGS;
    case 'brokerage': return au ? ACCOUNT_ROLES.AU_STOCK   : ACCOUNT_ROLES.US_STOCK;
    case '401k':      return ACCOUNT_ROLES.K401;
    case 'roth':      return ACCOUNT_ROLES.ROTH;
    case 'ira':       return ACCOUNT_ROLES.IRA;
    case 'super':     return ACCOUNT_ROLES.SUPER;
    case 'offset':    return au ? ACCOUNT_ROLES.AU_OFFSET : ACCOUNT_ROLES.US_OFFSET;
    case 'loan':      return au ? ACCOUNT_ROLES.AU_LOAN   : ACCOUNT_ROLES.US_LOAN;
    default:          return null;
  }
}

// Retirement account types — the only ones carrying the contribution/earnings
// ledger (design 53 §2). Brokerage is holdings-only and its builder has no basis
// setters, so it must be excluded from the basis-write path below.
const RETIREMENT_TYPES = new Set(['401k', 'roth', 'ira', 'super']);

/** Coerce a form value to a number, treating blank/absent/garbage as 0. */
function _num(v) {
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
}

/**
 * Coerce a form value to a number OR null. Blank/absent stays null — "unset", which
 * for every design-86 loan field means the pre-86 behaviour. Collapsing it to 0 would
 * author a maturity year of 0 and a 0% deductible fraction instead.
 */
function _nullableNum(v) {
  if (v == null || v === '') return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

/** A tri-state flag: null/blank stays null ("not set"), anything else is a boolean. */
function _nullableFlag(v) {
  return v == null || v === '' ? null : !!v;
}

/** Map a currency code string to its descriptor ({code, symbol}); null when unknown. */
function _currencyDescriptor(code) {
  if (code === 'AUD') return AUD;
  if (code === 'USD') return USD;
  return null;
}

/**
 * AccountsController — pure domain layer for Account CRUD.
 * No DOM, no bus, no globals — all dependencies injected.
 */
export class AccountsController {
  /** @param {{ accountService: import('../../finance/services/account-service.js').AccountService }} */
  constructor({ accountService }) {
    this._service = accountService;
  }

  /**
   * Build and register a new account from raw form data.
   *
   * @param {{
   *   type: string, name: string, balance: number|string,
   *   country: string, ownershipType: string, ownerId: string|null,
   *   minimumBalance: number|string, drawdownPriority: number|string|null,
   *   contributionBasis?: number|string, earningsBasis?: number|string
   * }} data
   */
  create(data) {
    const builder = this._builderFor(data.type);

    builder
      .name(data.name)
      .balance(Number(data.balance) || 0)
      .ownershipType(data.ownershipType || 'sole')
      .ownerId(data.ownerId || null)
      .minimumBalance(Number(data.minimumBalance) || 0);

    const dp = data.drawdownPriority;
    if (dp !== '' && dp != null) builder.drawdownPriority(Number(dp));

    if (VARIABLE_COUNTRY.has(data.type)) {
      const ctry = data.country || 'US';
      // Explicit currency override from the editor, else default by country.
      const cur = _currencyDescriptor(data.currency) ?? (ctry === 'AU' ? AUD : USD);
      builder.country(ctry).currency(cur);
    } else {
      // Fixed-country accounts (401k/roth/ira/super) still honor an explicit
      // currency override when one was chosen; the builder otherwise pins it.
      const cur = _currencyDescriptor(data.currency);
      if (cur) builder.currency(cur);
    }

    // A preserved MSBS benefit (design 119 §6.4): a super account with its statement fields.
    if (data.type === 'super' && data.scheme === 'MSBS') {
      builder.msbs({
        unfundedEmployerBenefit: _num(data.unfundedEmployerBenefit),
        fundedEmployerBenefit:   _num(data.fundedEmployerBenefit),
        fundedAllocation:        data.fundedAllocation ?? null,
        serviceEndDate:          data.serviceEndDate || null,
        officerOnExit:           !!data.officerOnExit,
        pensionShare:            data.pensionShare ?? 1,
      });
    }
    if (RETIREMENT_TYPES.has(data.type)) {
      if (data.contributionBasis != null && data.contributionBasis !== '') {
        builder.contributionBasis(Number(data.contributionBasis));
      }
      // earningsBasis is DERIVED, never read from the form (design 53 §8) — see
      // deriveEarningsBasis after build(). The builder seeds it to 0; we overwrite.
    }

    // Offset account (design 53 §3 / 54 P3): links to the property whose loan it offsets.
    if (data.type === 'offset') {
      builder.offsetsPropertyKey(data.offsetsPropertyKey || null);
    }

    // Loan (liability) terms (design 54 §2 + design 86 G2/G3/G6/G7). Every setter is
    // called unconditionally so an omitted field lands on the builder's default
    // (0 / false / null) rather than on whatever a previous edit left — the builder
    // defaults ARE the pre-86 loan.
    if (data.type === 'loan') {
      builder
        .interestRate(_num(data.interestRate))
        .monthlyPayment(_num(data.monthlyPayment))
        .linkedPropertyKey(data.linkedPropertyKey || null)
        .paymentSourceKey(data.paymentSourceKey  || null)
        .interestOnly(!!data.interestOnly)
        .deductibleFraction(_nullableNum(data.deductibleFraction))
        .interestOnlyUntil(data.interestOnlyUntil || null)
        .maturityDate(data.maturityDate || null)
        .bookingFxRate(_nullableNum(data.bookingFxRate))
        .rateType(data.rateType || null)
        .fixedRateUntil(data.fixedRateUntil || null)
        .revertInterestRate(_nullableNum(data.revertInterestRate))
        .offsetWhileFixed(_nullableFlag(data.offsetWhileFixed))
        .breakCostOnPayoff(_nullableFlag(data.breakCostOnPayoff))
        .fixedExtraRepaymentCap(_nullableNum(data.fixedExtraRepaymentCap))
        .fixedAtPrimeRate(_nullableNum(data.fixedAtPrimeRate));
    }

    const account = builder.build();
    // earningsBasis = max(0, balance − contributionBasis) (design 53 §8). Derived
    // from the seed the user can actually know; the builder's default-0 is replaced.
    if (RETIREMENT_TYPES.has(data.type)) deriveEarningsBasis(account);
    // Wire the account into the engine: a role selects its behavior, a stateKey
    // is where its balance lives in sim.state. The builder sets neither, so a
    // created account is inert until we stamp them here (design 55 §3.1 —
    // stateKey-at-creation).
    account.role     = _deriveRole(data.type, data.country);
    account.stateKey = this._generateStateKey(account.role, account.ownerId);
    // Transaction-account flag (design 55 §7). Cash accounts only; the editor omits
    // the field for other types. A new account has no generated param yet, so the
    // flag rides the create payload rather than the param cascade.
    if ('isTransactionAccount' in data) account.isTransactionAccount = !!data.isTransactionAccount;
    // Hold only (never rebalanced). Stored only when true, so an unticked account carries
    // no field and serializes as before.
    if (data.rebalanceExcluded === true) account.rebalanceExcluded = true;
    // Personal spending, no AU forex (design 147 Q4). Stored only when true, like Hold only.
    if (data.auForexPrivate === true) account.auForexPrivate = true;
    // Forward ladder (design 135 §3.3). Brokerage only, and stored only when set.
    if (data.forwardLadder != null) account.forwardLadder = JSON.parse(JSON.stringify(data.forwardLadder));
    // Dividend-reinvestment election (design 106 §4). Tri-state, so `!!` would be the
    // wrong coercion: null means "follow the plan-wide default" and must not become
    // false. Brokerage only — the editor omits the field for every other type, and a
    // stray value on a non-brokerage account would be read by nothing.
    if ('reinvestDividends' in data) {
      account.reinvestDividends = data.reinvestDividends == null ? null : !!data.reinvestDividends;
    }
    // Per-security overrides (design 106 §5). An empty map is the same statement as no
    // map, so it is normalised to null and never persisted.
    if ('reinvestDividendsBySecurity' in data) {
      const m = data.reinvestDividendsBySecurity;
      account.reinvestDividendsBySecurity = (m && Object.keys(m).length) ? { ...m } : null;
    }
    // Super draw date (design 119 §6.1). Blank ⇒ null ⇒ from the release date.
    if ('drawStartDate' in data) account.drawStartDate = data.drawStartDate || null;
    // Super tax-free component (#690). Blank ⇒ no field, not a 0, so the account
    // round-trips unchanged.
    if ('taxFreeComponent' in data) {
      const tf = data.taxFreeComponent;
      if (tf == null || tf === '' || !Number.isFinite(Number(tf))) delete account.taxFreeComponent;
      else account.taxFreeComponent = Number(tf);
    }
    // Prime-relative cash rate (design 56). The editor sends the derived spread (or a
    // legacy absolute when no Prime is configured); the builder has no setter, so stamp
    // them directly. null → not Prime-linked / unset (global default).
    if ('primeSpread'  in data) account.primeSpread  = data.primeSpread  == null ? null : Number(data.primeSpread);
    if ('interestRate' in data) account.interestRate = data.interestRate == null ? null : Number(data.interestRate);
    // §988 currency basis (design 87). Stamped directly like the two above — the builder
    // has no setter, and `deductibleFraction` is shared with the loan branch, which sets
    // it via the builder. Guarded on presence so a non-cash type never acquires either.
    if ('fxBasisRate' in data) {
      account.fxBasisRate = data.fxBasisRate == null ? null : Number(data.fxBasisRate);
    }
    if (data.type !== 'loan' && 'deductibleFraction' in data) {
      account.deductibleFraction = data.deductibleFraction == null ? null : Number(data.deductibleFraction);
    }
    return this._service.createAccount(account);
  }

  /**
   * Generate a scenario-unique, camelCase stateKey for a new account. Based on the
   * role + owner so it reads like the built-in keys (e.g. `usStockAccount`,
   * `superSpouseAccount`), with a numeric suffix to avoid colliding with an
   * existing key (including the prebuilt defaults).
   * @private
   */
  _generateStateKey(role, ownerId) {
    const existing  = new Set((this._service?.getAll?.() ?? []).map(a => a.stateKey).filter(Boolean));
    const roleCamel = (role ?? 'account').replace(/-([a-z])/g, (_, c) => c.toUpperCase());
    const ownerPart = ownerId && ownerId !== 'primary'
      ? ownerId.charAt(0).toUpperCase() + ownerId.slice(1)
      : '';
    const base = `${roleCamel}${ownerPart}`;
    let key = `${base}Account`;
    for (let n = 2; existing.has(key); n++) key = `${base}${n}Account`;
    return key;
  }

  /**
   * Apply field-level updates to an existing account.
   * Type cannot change after creation.
   *
   * @param {string} id
   * @param {object} changes
   */
  update(id, changes) {
    const n = { ...changes };
    if ('balance'          in n) n.balance          = Number(n.balance)          || 0;
    if ('minimumBalance'   in n) n.minimumBalance   = Number(n.minimumBalance)   || 0;
    if ('contributionBasis'in n) n.contributionBasis= Number(n.contributionBasis)|| 0;
    // earningsBasis is NOT an input (design 53 §8): the editor omits it, and the
    // service re-derives it from balance − contributionBasis after mergeChanges. Drop
    // any stray value so a caller can't reassert a hand-set earnings on update.
    if ('earningsBasis' in n) delete n.earningsBasis;
    if ('drawdownPriority' in n) {
      const dp = n.drawdownPriority;
      n.drawdownPriority = (dp === '' || dp == null) ? null : Number(dp);
    }
    if ('isTransactionAccount' in n) n.isTransactionAccount = !!n.isTransactionAccount;
    // Hold only: false must reach the record so unticking clears it; the serializer and the
    // state projection both write the field only when it is true.
    if ('rebalanceExcluded' in n) n.rebalanceExcluded = n.rebalanceExcluded === true;
    if ('auForexPrivate' in n) n.auForexPrivate = n.auForexPrivate === true;
    // Forward ladder (design 135 §3.3): null clears it; the serializer writes it only when set.
    if ('forwardLadder' in n) n.forwardLadder = n.forwardLadder == null ? null : JSON.parse(JSON.stringify(n.forwardLadder));
    // Dividend-reinvestment election (design 106 §4) — null clears back to the
    // plan-wide default; true/false are elections. Same null-vs-false discipline as
    // the nullable numbers below.
    if ('reinvestDividends' in n) n.reinvestDividends = n.reinvestDividends == null ? null : !!n.reinvestDividends;
    if ('reinvestDividendsBySecurity' in n) {
      const m = n.reinvestDividendsBySecurity;
      n.reinvestDividendsBySecurity = (m && Object.keys(m).length) ? { ...m } : null;
    }
    if ('drawStartDate' in n) n.drawStartDate = n.drawStartDate || null;
    // Super tax-free component (#690): null clears it; the serializer and the state
    // projection write it only when set.
    if ('taxFreeComponent' in n) {
      const tf = n.taxFreeComponent;
      n.taxFreeComponent = (tf == null || tf === '' || !Number.isFinite(Number(tf))) ? null : Number(tf);
    }
    // MSBS statement fields (design 119 §6.4). `scheme` itself is fixed at creation.
    delete n.scheme;
    if ('unfundedEmployerBenefit' in n) n.unfundedEmployerBenefit = Number(n.unfundedEmployerBenefit) || 0;
    if ('fundedEmployerBenefit'   in n) n.fundedEmployerBenefit   = Number(n.fundedEmployerBenefit)   || 0;
    if ('serviceEndDate' in n) n.serviceEndDate = n.serviceEndDate || null;
    if ('officerOnExit'  in n) n.officerOnExit  = !!n.officerOnExit;
    if ('pensionShare'   in n) n.pensionShare   = n.pensionShare == null || n.pensionShare === '' ? 1 : Number(n.pensionShare);
    // Prime-relative cash rate (design 56) — spread (or legacy absolute), null clears.
    if ('primeSpread'  in n) n.primeSpread  = (n.primeSpread  == null) ? null : Number(n.primeSpread);
    if ('interestRate' in n) n.interestRate = (n.interestRate == null) ? null : Number(n.interestRate);
    // §988 currency basis (design 87). Same null-vs-0 discipline: a cleared rate is
    // `null` ("stamp at the first disposition"), and 0 would be an infinite basis.
    // `deductibleFraction` is already covered by LOAN_NULLABLE_FIELDS below — it is one
    // field shared by the loan and the currency pool, which is deliberate (§988(e)(3)
    // and s8-1 ask the same question).
    if ('fxBasisRate' in n) n.fxBasisRate = _nullableNum(n.fxBasisRate);
    // Loan (liability) terms (design 54 §2 + design 86). Same null-vs-0 discipline as
    // create(): a cleared year/fraction is `null` (unset), not 0.
    for (const f of LOAN_NUM_FIELDS)      if (f in n) n[f] = _num(n[f]);
    for (const f of LOAN_NULLABLE_FIELDS) if (f in n) n[f] = _nullableNum(n[f]);
    for (const f of LOAN_DATE_FIELDS)     if (f in n) n[f] = n[f] ? String(n[f]).slice(0, 10) : null;
    for (const f of LOAN_KEY_FIELDS)      if (f in n) n[f] = n[f] || null;
    if ('interestOnly' in n) n.interestOnly = !!n.interestOnly;
    if ('rateType' in n) n.rateType = n.rateType || null;
    for (const f of LOAN_RATE_NULLABLE_FIELDS) if (f in n) n[f] = _nullableNum(n[f]);
    for (const f of LOAN_RATE_FLAG_FIELDS)     if (f in n) n[f] = _nullableFlag(n[f]);
    // Currency arrives from the editor as a code string; the account stores a
    // {code, symbol} descriptor. Map it, dropping an unknown/empty value.
    if ('currency' in n) {
      const cur = _currencyDescriptor(n.currency);
      if (cur) n.currency = cur; else delete n.currency;
    }
    // Coerce holdings array: ensure numeric fields are numbers, drop empty arrays
    if (Array.isArray(n.holdings)) {
      if (n.holdings.length === 0) {
        delete n.holdings; // preserve existing holdings when form clears (shouldn't happen)
      } else {
        // par-reviewed: UI normalisation of user-entered numbers, same as the account editor.
        n.holdings = n.holdings.map(h => ({
          ...h,
          marketValue: Number(h.marketValue) || 0,
          costBasis:   Number(h.costBasis)   || 0,
          taxLossPartner: h.taxLossPartner || null,
        }));
      }
    }
    return this._service.updateAccount(id, n);
  }

  /** @param {string} id */
  delete(id) {
    return this._service.deleteAccount(id);
  }

  /** @returns {import('../../finance/account.js').Account[]} */
  list() {
    return this._service.getAll();
  }

  /**
   * Return the transaction history for an account from the simulation journal.
   * @param {string} accountId
   * @param {import('../../simulation-framework/journal.js').Journal} journal
   */
  getHistory(accountId, journal) {
    return this._service.getAccountHistory(accountId, journal);
  }

  // ─── Private ──────────────────────────────────────────────────────────────

  _builderFor(type) {
    switch (type) {
      case 'checking': return AccountBuilder.checking();
      case 'savings':  return AccountBuilder.savings();
      case 'brokerage':return AccountBuilder.brokerage();
      case '401k':     return AccountBuilder.fourOhOneK();
      case 'roth':     return AccountBuilder.roth();
      case 'ira':      return AccountBuilder.traditionalIRA();
      case 'super':    return AccountBuilder.super();
      case 'offset':   return AccountBuilder.offset();
      case 'loan':     return AccountBuilder.loan();
      default:         throw new Error(`AccountsController: unknown account type "${type}"`);
    }
  }
}

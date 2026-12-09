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
import { HandlerEntry }      from '../../simulation-framework/handlers.js';
import { RecordBalanceAction, FieldValueAction } from '../../simulation-framework/actions.js';
import { resolveCashKey } from './cash-routing.js';
import { fxRate }         from '../fx/fx-conversion.js';
import { PRIME_KEY_BY_COUNTRY } from '../economic-regimes/rate-keys.js';
// The ONE §988(e) splitter. `currency-lots.js` imports nothing, so this is cycle-free.
import { allocateGain, PERSONAL_CHARACTER, PERSONAL_DE_MINIMIS_USD } from './currency-lots.js';
import { cashFloorOf } from './cash-floor.js';
import { DEFAULT_USD_AUD_RATE } from '../fx/fx-long-run.js';
// Design 87 phase 3 removed this module's import of `realizeCurrencyDisposition`: the
// cash leg of a loan payment is now realized by the currency lot observer, off the
// `section988` declaration stamped on LOAN_PAYMENT_APPLY. The cycle is now one-way —
// `currency-basis` still delegates the shared §988 arithmetic to `computeSection988Gain`
// here so there is ONE implementation rather than two that drift, but nothing in this
// file reaches back. If you ever restore an import from `currency-basis`, note the old
// warning still applies: everything crossing that boundary must be a hoisted
// `export function`, never a top-level `const` evaluated during module initialization.

/** Deterministic state key for the loan synthesized from a property's mortgage (design 54 P2). */
export function loanKeyForProperty(propStateKey) {
  return `${propStateKey}Loan`;
}

/**
 * The loan financing a given property, or null. Prefers the deterministic
 * `${propKey}Loan` slot, then falls back to scanning for any loan whose
 * `linkedPropertyKey` matches (design 54 P2).
 */
export function findLoanForProperty(state, propStateKey) {
  const direct = state[loanKeyForProperty(propStateKey)];
  if (direct && direct.type === 'loan') return direct;
  for (const v of Object.values(state)) {
    if (v && typeof v === 'object' && v.type === 'loan' && v.linkedPropertyKey === propStateKey) return v;
  }
  return null;
}

/**
 * EVERY loan secured on a property (design 113 §8): the property's own synthesized loan
 * first, then any standalone loan linked to it, by state key. More than one is a split
 * loan — an AU mortgage held as a fixed part and a variable part — and every caller that
 * pays, offsets, deducts or discharges "the" loan has to see all of them, or a sale leaves
 * one on the books and an offset is counted against each.
 */
export function findLoansForProperty(state, propStateKey) {
  if (!state || !propStateKey) return [];
  const directKey = loanKeyForProperty(propStateKey);
  const direct = state[directKey];
  const out = direct && direct.type === 'loan' ? [direct] : [];
  const rest = [];
  for (const [k, v] of Object.entries(state)) {
    if (k === directKey) continue;
    if (v && typeof v === 'object' && v.type === 'loan' && v.linkedPropertyKey === propStateKey) rest.push([k, v]);
  }
  rest.sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
  return out.concat(rest.map(([, v]) => v));
}

// ─── Rate type (design 113) ──────────────────────────────────────────────────

/**
 * How a loan's rate is set (design 113 §4). Absent on every loan authored before it,
 * which then resolves exactly as it always did: a `primeSpread` makes it variable, none
 * makes it fixed at `interestRate`.
 */
export const LOAN_RATE_TYPE = Object.freeze({
  VARIABLE:     'VARIABLE',      // Prime + primeSpread
  FIXED:        'FIXED',         // interestRate for the life of the loan (US 15/30-year)
  FIXED_PERIOD: 'FIXED_PERIOD',  // interestRate until fixedRateUntil, then Prime + primeSpread
});

// ─── The loan clock (design 117 phase 5) ─────────────────────────────────────
//
// A loan's terms are DATES ('YYYY-MM-DD'): `fixedRateUntil`, `interestOnlyUntil`,
// `maturityDate`. Everything here compares and counts in MONTHS: a month index is
// `year × 12 + month0`. Payments fire at month-end, so a boundary anywhere in a month
// takes effect with that month's payment — the boundary's own month index.
//
// The clock is the payment's month when there is a date, else the start month of the
// loan country's tax period. A term that was a YEAR migrated to 1 Jan (US) or 1 Jul (AU)
// — the boundary the engine enforced, because it compared the tax period's year (design
// 113 Q6) — and on those dates both clocks give exactly the old period-year answer.

/** A loan-term date as its month index (`year × 12 + month0`), or null. */
export function boundaryMonth(v) {
  if (v == null || v === '') return null;
  const t = v instanceof Date ? v.getTime() : (typeof v === 'number' ? NaN : Date.parse(v));
  if (!Number.isFinite(t)) return null;
  const d = new Date(t);
  return d.getUTCFullYear() * 12 + d.getUTCMonth();
}

/**
 * The loan's clock: the month index of the payment on `date`, else of the loan country's
 * current tax-period start, else null (a synthetic state with no period).
 */
export function loanClock(state, loan, date = null) {
  const d = date != null ? new Date(date) : null;
  if (d && !Number.isNaN(d.getTime())) return d.getUTCFullYear() * 12 + d.getUTCMonth();
  const year = periodYear(state, loan?.country);
  return year == null ? null : year * 12 + periodStartMonth(state, loan);
}

/**
 * Is the loan inside a fixed-rate window at `clock`? Only an EXPLICIT rate type has one:
 * a legacy spread-less loan is fixed in rate but keeps its pre-113 offset behaviour, so
 * nothing gated on the window (offset, break cost, extra cap) reaches it. A null clock
 * (a synthetic state with no tax period) counts as inside, like the IO window does.
 */
export function inFixedWindow(loan, clock) {
  if (loan?.rateType === LOAN_RATE_TYPE.FIXED) return true;
  if (loan?.rateType !== LOAN_RATE_TYPE.FIXED_PERIOD) return false;
  const until = boundaryMonth(loan.fixedRateUntil);
  return until == null || clock == null || clock < until;
}

/**
 * The month a loan's fixed window ends, or null when it has none that can be priced:
 * `fixedRateUntil` for a fixed period, `maturityDate` for a loan fixed for its life.
 */
export function fixedWindowEndMonth(loan) {
  if (loan?.rateType === LOAN_RATE_TYPE.FIXED_PERIOD) return boundaryMonth(loan.fixedRateUntil);
  if (loan?.rateType === LOAN_RATE_TYPE.FIXED)        return boundaryMonth(loan.maturityDate);
  return null;
}

/**
 * Can a linked offset reduce this loan's interest at `clock`? Always, outside a fixed
 * window; inside one only when the loan says so (design 113 §5 — most AU lenders give no
 * offset on a fixed loan, a few give full offset).
 */
export function offsetApplies(loan, clock) {
  return !inFixedWindow(loan, clock) || !!loan?.offsetWhileFixed;
}

/**
 * The authored rate-term fields of design 113, and the property-mortgage field each is
 * mirrored as. One list, read by the loan synthesizer, both retirement toolsets' state
 * projection and the serializer, so a field added here cannot reach one path and not the
 * other — the design-54 lesson that a loan field left out of the projection is a field
 * the simulation never sees.
 */
export const LOAN_RATE_TERM_FIELDS = Object.freeze({
  rateType:               'mortgageRateType',
  fixedRateUntil:         'mortgageFixedRateUntil',
  revertInterestRate:     'mortgageRevertInterestRate',
  offsetWhileFixed:       'mortgageOffsetWhileFixed',
  breakCostOnPayoff:      'mortgageBreakCostOnPayoff',
  fixedExtraRepaymentCap: 'mortgageFixedExtraRepaymentCap',
  fixedAtPrimeRate:       'mortgageFixedAtPrimeRate',
});

/** The design-113 terms set on a LoanAccount (or its plain state entry), unset ones omitted. */
export function loanRateTerms(account) {
  const out = {};
  for (const f of Object.keys(LOAN_RATE_TERM_FIELDS)) {
    if (account?.[f] != null) out[f] = account[f];
  }
  return out;
}

/** The design-113 terms set on a property's mortgage, renamed to the loan's field names. */
export function mortgageRateTerms(prop) {
  const out = {};
  for (const [f, pf] of Object.entries(LOAN_RATE_TERM_FIELDS)) {
    if (prop?.[pf] != null) out[f] = prop[pf];
  }
  return out;
}

/**
 * Build the plain loan state entry that replaces a property's scalar mortgage
 * (design 54 P2). Returns null when the property has no mortgage.
 */
export function synthesizeLoanForProperty(prop) {
  const balance = prop.mortgageBalance ?? 0;
  if (balance <= 0) return null;
  return {
    type:              'loan',
    kind:              'account',
    stateKey:          loanKeyForProperty(prop.stateKey),
    balance,
    interestRate:      prop.mortgageInterestRate ?? 0,
    // Prime-relative loan rate (design 56 Phase 3): when the mortgage carries a
    // `mortgagePrimeSpread`, the loan tracks `Prime(country,t) + spread` (resolveLoanRate);
    // null keeps the fixed absolute `interestRate` (back-compat).
    primeSpread:       prop.mortgagePrimeSpread ?? null,
    // Design 113 — rate type, fixed period and the fixed-window rules. Spread only when
    // set, so a mortgage authored before them builds the byte-identical state entry.
    ...mortgageRateTerms(prop),
    monthlyPayment:    prop.monthlyMortgage      ?? 0,
    // Interest-only mortgage (design 86 G2). Absent ⇒ false ⇒ the P&I path, byte-for-byte.
    interestOnly:      prop.mortgageInterestOnly ?? false,
    deductibleFraction: prop.mortgageDeductibleFraction ?? null,
    // Loan term (design 86 G6; dates since design 117). A real offset loan has an IO
    // period of ~5 years and a 25–30 year term, and both are dates the borrower knows,
    // not durations.
    interestOnlyUntil:     prop.mortgageInterestOnlyUntil     ?? null,
    maturityDate:          prop.mortgageMaturityDate          ?? null,
    // The principal the post-IO P&I payment amortises from — see scheduledLoanPayment.
    // Defaulted to the authored balance because an IO loan does not amortise inside its
    // window, so its balance at IO expiry IS its balance now. Only meaningful for an IO
    // loan; null on a P&I mortgage keeps that path byte-for-byte.
    postIoPrincipal:       (prop.mortgageInterestOnly ?? false)
      ? (prop.mortgagePostIoPrincipal ?? balance) : null,
    // §988 booking rate (design 86 G7). Without this a mortgage synthesized from a
    // property could never state when it was incurred, so a loan already outstanding
    // at t0 — which is the normal case for a real plan — would be stamped at the t0
    // rate and silently recognize no exchange gain or loss on the years of currency
    // movement that actually preceded it.
    bookingFxRate:         prop.mortgageBookingFxRate         ?? null,
    // The cash pool the payment debits. Without this the field was unreachable for a
    // property mortgage: `resolveLoanCashKey` reads `loan.paymentSourceKey`, but the
    // loan entry is rebuilt from the property every load, so a scenario could author
    // it only on a standalone LoanAccount. An offset mortgage — the one case where it
    // decides whether the offset survives — could not express it at all.
    paymentSourceKey:      prop.mortgagePaymentSourceKey      ?? null,
    linkedPropertyKey: prop.stateKey,
    country:           prop.country ?? 'US',
    currency:          prop.currency ?? null,
    minimumBalance:    0,
    drawdownPriority:  null,
    holdings:          [],
  };
}

/**
 * Does this property's mortgage need a monthly `LOAN_PAYMENT` event scheduled?
 *
 * Lives here rather than in either real-property toolset because both of them gate on
 * it, and a term field honoured on one side only would change behaviour depending on
 * which country owned the property.
 *
 * The `monthlyMortgage > 0` half is the original design-54 gate. It is not sufficient
 * once design 86 exists: an interest-only loan DERIVES its payment, and a loan with a
 * maturity date is discharged from the term, so both leave `monthlyMortgage` inert —
 * and a UI that offers "interest only" while the event stays unscheduled would silently
 * model a loan that is never paid at all. (`scripts/lib/variant.mjs` worked around this
 * by seeding a placeholder `monthlyMortgage = 1`; that hack is no longer needed.)
 */
export function propertyNeedsLoanPayment(prop) {
  if (!((prop?.mortgageBalance ?? 0) > 0)) return false;
  return (prop.monthlyMortgage ?? 0) > 0
      || !!prop.mortgageInterestOnly
      || prop.mortgageMaturityDate != null;
}

/**
 * Does this authored account need a monthly `LOAN_PAYMENT` event in `country`?
 *
 * A standalone `LoanAccount` (design 54, no `linkedPropertyKey`) is paid by exactly the
 * same country-filtered handler as a mortgage — but nothing schedules the event for it,
 * because the real-property toolsets only ever looked at properties. Same gate as
 * {@link propertyNeedsLoanPayment}: a balance, plus SOMETHING that determines a payment.
 */
export function accountNeedsLoanPayment(account, country) {
  if (account?.type !== 'loan') return false;
  if ((account.country ?? 'US') !== country) return false;
  if (!((account.balance ?? 0) > 0)) return false;
  return (account.monthlyPayment ?? 0) > 0
      || !!account.interestOnly
      || account.maturityDate != null;
}

/**
 * The calendar year of the loan country's current tax period, or null when the state
 * carries no period (synthetic states in unit tests). `PERIOD_ADVANCE` actions have no
 * usable date at runtime, so the period's `startMs` is the reliable clock here.
 */
function periodYear(state, country) {
  const ms = state?.currentPeriods?.[country === 'AU' ? 'AU' : 'US']?.startMs;
  return ms != null ? new Date(ms).getUTCFullYear() : null;
}

/** Currency code of an account/loan state entry ('USD'/'AUD'), tolerant of shape. */
function currencyCode(entry) {
  return entry?.currency?.code ?? entry?.currency ?? null;
}

/**
 * The state key of a same-currency offset account linked to this loan's property
 * (design 54 P4), or null. An offset links to a *property* (`offsetsPropertyKey`)
 * and the loan links to the same property (`linkedPropertyKey`), so the join is
 * property-keyed — mirroring {@link offsetBalanceForLoan}. The same-currency guard
 * keeps a misconfigured cross-currency offset from being drained 1:1 (ignoring FX);
 * such an offset falls through to the normal cash pool. Returns the first match.
 */
function resolveLinkedOffsetKey(state, loan) {
  const propKey = loan?.linkedPropertyKey;
  if (!propKey || !state) return null;
  const loanCcy = currencyCode(loan);
  for (const [k, v] of Object.entries(state)) {
    if (v && typeof v === 'object' && v.type === 'offset'
        && v.offsetsPropertyKey === propKey
        && (loanCcy == null || currencyCode(v) === loanCcy)) {
      return k;
    }
  }
  return null;
}

/**
 * Resolve the cash pool a loan's payment is drawn from (design 54 P4). Precedence:
 *   1. an explicit `paymentSourceKey` (a user override) — wins over everything;
 *   2. a same-currency **offset** linked to the loan's property — an AU offset is the
 *      everyday account the mortgage direct-debits, so paying from it is the default
 *      when one exists (paying the P&I from the offset depletes it, which raises the
 *      effective principal next period — realistic, and the whole point of the link);
 *   3. otherwise the shared cash resolver so a flagged transaction account is honored
 *      (design 55 Phase 6b), falling back to the loan country's savings pool then checking.
 */
function resolveLoanCashKey(stateRegistry, state, loan) {
  if (loan.paymentSourceKey && state[loan.paymentSourceKey]) return loan.paymentSourceKey;
  const offsetKey = resolveLinkedOffsetKey(state, loan);
  if (offsetKey) return offsetKey;
  return resolveCashKey(stateRegistry, loan.country === 'AU' ? 'AU' : 'US', state);
}

/**
 * Σ balances of the offset accounts that reduce a given loan's interest-bearing
 * principal (design 53 §3 / 54 P3). An `OffsetAccount` links to a *property*
 * (`offsetsPropertyKey`); a loan links to the same property (`linkedPropertyKey`),
 * so the join is property-keyed. Only same-currency offsets count — an offset and
 * its linked loan share a currency by construction, and the guard stops a
 * misconfigured cross-currency offset from wrongly suppressing principal 1:1
 * (ignoring FX). Multiple offsets on one property sum; the caller clamps at the
 * loan balance.
 *
 * @param {object} state
 * @param {object} loan   The loan state entry (reads linkedPropertyKey + currency)
 * @returns {number} total offsetting cash (>= 0)
 */
export function offsetBalanceForLoan(state, loan, date = null) {
  const propKey = loan?.linkedPropertyKey;
  if (!propKey || !state) return 0;
  const loanCcy = currencyCode(loan);
  let total = 0;
  for (const v of Object.values(state)) {
    if (v && typeof v === 'object' && v.type === 'offset'
        && v.offsetsPropertyKey === propKey
        && (loanCcy == null || currencyCode(v) === loanCcy)) {
      total += Math.max(0, v.balance ?? 0);
    }
  }
  return allocateOffsetToLoan(state, loan, total, date);
}

/**
 * This loan's share of `total` offset cash (design 113 §5, §8). The cash is spread over the
 * property's loans it can currently reduce, in {@link findLoansForProperty} order, each
 * taking at most its balance and the LAST taking whatever remains — so a property with one
 * loan gets the whole total exactly as before, and a split can never suppress more
 * principal than the offset holds. A loan inside a fixed window that does not allow offset
 * gets nothing. A loan that is not in state (a bare entry in a unit test) keeps the whole
 * total, which is the pre-113 answer.
 */
function allocateOffsetToLoan(state, loan, total, date = null) {
  if (!offsetApplies(loan, loanClock(state, loan, date))) return 0;
  const loanCcy  = currencyCode(loan);
  const eligible = findLoansForProperty(state, loan.linkedPropertyKey)
    .filter(l => offsetApplies(l, loanClock(state, l, date))
              && (loanCcy == null || currencyCode(l) == null || currencyCode(l) === loanCcy));
  const idx = eligible.findIndex(l => l === loan || (l.stateKey != null && l.stateKey === loan.stateKey));
  if (idx < 0) return total;
  let remaining = total;
  for (let i = 0; i < idx; i++) remaining -= Math.min(remaining, Math.max(0, eligible[i].balance ?? 0));
  if (idx === eligible.length - 1) return remaining;
  return Math.min(remaining, Math.max(0, loan.balance ?? 0));
}

/**
 * The interest-bearing principal of a loan: outstanding balance less the linked
 * offset accounts' cash (design 53 §3 / 54 P3), clamped at 0. Read by BOTH the
 * rental deductible-interest line (`computeRentalMonth`) and the monthly
 * `LOAN_PAYMENT` interest accrual, so an offset lowers interest on rental *and*
 * owner-occupied loans and speeds owner-occupied payoff.
 */
export function effectivePrincipal(state, _loanKey, loan, date = null) {
  const offset = offsetBalanceForLoan(state, loan, date);
  return Math.max(0, (loan.balance ?? 0) - offset);
}

/**
 * The loan's effective annual interest rate (design 56 Phase 3). A Prime-linked loan
 * (non-null `primeSpread`) tracks `Prime(country,t) + primeSpread`, read live from
 * `state.effectiveInterestRates[PRIME_{country}]` — so a variable-rate mortgage moves
 * with the central bank period-by-period (time-varying Prime comes free from Phase 2b,
 * which keeps `PRIME_*` current in the effective map). Absent a spread (or a missing
 * Prime series) it falls back to the fixed absolute `interestRate`, so a spread-less
 * loan is byte-for-byte the pre-56 fixed loan.
 */
export function resolveLoanRate(state, loan, clock = loanClock(state, loan)) {
  const prime = primeFor(state, loan);
  // Design 113 §4. An explicit FIXED loan ignores Prime for its life — the US 30-year
  // mortgage. A FIXED_PERIOD loan pays `interestRate` inside its window and then reverts
  // to Prime + the revert spread (or the absolute revert rate when no Prime is set).
  if (loan?.rateType === LOAN_RATE_TYPE.FIXED) return loan.interestRate ?? 0;
  if (loan?.rateType === LOAN_RATE_TYPE.FIXED_PERIOD) {
    if (inFixedWindow(loan, clock)) return loan.interestRate ?? 0;
    if (loan.primeSpread != null && prime != null) return prime + loan.primeSpread;
    return loan.revertInterestRate ?? loan.interestRate ?? 0;
  }
  if (loan?.primeSpread != null && prime != null) return prime + loan.primeSpread;
  return loan?.interestRate ?? 0;
}

/** The loan country's live Prime, or undefined when the state carries none. */
function primeFor(state, loan) {
  const primeKey = PRIME_KEY_BY_COUNTRY[loan?.country] ?? PRIME_KEY_BY_COUNTRY.US;
  return state?.effectiveInterestRates?.[primeKey];
}

/** Level monthly payment amortising `principal` over `months` at annual `rate`. */
function amortisingPayment(principal, rate, months) {
  const n = Math.max(1, months);
  const i = rate / 12;
  return i > 0 ? principal * i / (1 - Math.pow(1 + i, -n)) : principal / n;
}

/**
 * The monthly payments left from `date` until the boundary month `endMonth`, at least 0 —
 * that is, until the boundary (a fixed window ending, maturity) actually fires. Counted
 * from the payment's calendar month, or the clock without a date. For a term migrated
 * from a year (1 Jul for AU, design 113 Q5) this is the count the period-year engine gave.
 */
function monthsUntil(state, loan, date, clock, endMonth) {
  return Math.max(0, endMonth - paymentMonth(state, loan, date, clock));
}

/** The tax year the loan's cap counts in: the current period's year (design 113 §7.2). */
function capYear(state, loan, clock) {
  return periodYear(state, loan?.country) ?? (clock == null ? null : Math.floor(clock / 12));
}

/**
 * Cap the extra repayment inside a fixed window (design 113 §7.2).
 *
 * An extra repayment, in this model, is the part of the authored `monthlyPayment` above
 * the amortising payment that would retire the balance by `maturityDate` at the fixed
 * rate. AU fixed loans limit that to a yearly amount. The excess over the cap stays in the
 * cash pool. Without a maturity date the authored payment IS the schedule and there is
 * nothing extra to cap; an IO or discharge payment is never capped. `state` supplies the
 * tax period, so the schedule runs to the boundary where maturity actually fires (Q5).
 *
 * @returns {{ payment: number, extra: number }} the payment to make, and the extra it
 *          still contains (counted toward the year's cap by the reducer)
 */
export function capFixedExtraRepayment(loan, payment, balance, rate, clock, date, state = null) {
  const cap = loan?.fixedExtraRepaymentCap;
  const maturity = boundaryMonth(loan?.maturityDate);
  if (cap == null || clock == null || maturity == null || clock >= maturity
      || !inFixedWindow(loan, clock) || loan.interestOnly) {
    return { payment, extra: 0 };
  }
  const scheduled = amortisingPayment(balance, rate,
                                      monthsUntil(state, loan, date, clock, maturity));
  const extra = payment - scheduled;
  if (!(extra > 0)) return { payment, extra: 0 };
  const usedYtd = loan.fixedExtraYear === capYear(state, loan, clock) ? (loan.fixedExtraYtd ?? 0) : 0;
  const allowed = Math.max(0, Math.min(extra, cap - usedYtd));
  return { payment: scheduled + allowed, extra: allowed };
}

/**
 * The break cost a lender charges when a sale discharges a loan inside its fixed window
 * (design 113 §7.1): what the lender loses re-lending the balance at today's rate for the
 * rest of the window. Zero when the loan does not charge one, is outside its window, has
 * no window end to price against, or rates have RISEN since the fix — a lender pays no
 * break benefit.
 *
 * Prime stands in for the wholesale swap rate and the balance is held flat over the
 * remaining window, so this runs somewhat above a lender's quote.
 *
 * @returns {{ amount: number, months: number, drop: number }}
 */
export function loanBreakCost(state, loan, date) {
  const none = { amount: 0, months: 0, drop: 0 };
  if (!loan?.breakCostOnPayoff) return none;
  const clock = loanClock(state, loan, date);
  const end   = fixedWindowEndMonth(loan);
  if (clock == null || end == null || !inFixedWindow(loan, clock)) return none;
  const months = monthsUntil(state, loan, date, clock, end);
  const primeNow = primeFor(state, loan);
  const primeAtFix = loan.fixedAtPrimeRate ?? primeNow;
  if (!(months > 0) || primeNow == null || primeAtFix == null) return none;
  const drop = Math.max(0, primeAtFix - primeNow);
  const balance = Math.max(0, loan.balance ?? 0);
  if (!(drop > 0) || !(balance > 0)) return { amount: 0, months, drop };
  // Discount at the rate the balance would re-lend at today: the fixed rate less the fall.
  const r = Math.max(0, (loan.interestRate ?? 0) - drop);
  const i = r / 12;
  const annuity = i > 0 ? (1 - Math.pow(1 + i, -months)) / i : months;
  return { amount: +(balance * drop / 12 * annuity).toFixed(2), months, drop };
}

/**
 * Every loan secured on a property that a sale discharges, with each one's break cost.
 * Shared by the US and AU sale handlers so the two cannot price a split differently.
 */
export function propertyLoanPayoffs(state, propStateKey, date) {
  return findLoansForProperty(state, propStateKey)
    .filter(l => (l.balance ?? 0) > 0)
    .map(l => {
      const bc = loanBreakCost(state, l, date);
      return { loanKey: l.stateKey, balance: l.balance, breakCost: bc.amount,
               breakMonths: bc.months, breakRateDrop: bc.drop };
    });
}

/**
 * The scheduled monthly payment for a loan, at this point in its life (design 86 G6).
 *
 * Real offset loans are not interest-only forever. A lender grants an IO period —
 * typically five years — after which the loan **reverts to P&I amortised over the
 * REMAINING term**, which is a payment step-up precisely when a "hold the leverage
 * into later life" plan is relying on the low payment. A plan that assumes indefinite
 * interest-only has assumed away the main risk of the strategy, so the reversion has
 * to be expressible.
 *
 * Precedence, given the loan's clock (its month index):
 *   1. **past maturity** — the whole balance plus this month's interest, so the loan
 *      is discharged. Funding it is the cash pool's problem, and a shortfall runs
 *      through the existing replenish/insufficient-funds path rather than a new one.
 *   2. **inside the IO period** (or `interestOnly` with no term) — exactly the
 *      accrued interest; the balance is flat by construction.
 *   3. **after IO expiry, with a maturity date** — the amortising payment, ANCHORED on
 *      `postIoPrincipal` (the balance at IO expiry) over the FULL post-IO term, and
 *      recomputed at the live rate. See below for why the anchor matters.
 *   4. **otherwise** — the authored fixed `monthlyPayment`, capped at payoff. This is
 *      the pre-86 path and every term-less loan takes it, byte-for-byte.
 *
 * ─── why branch 3 is anchored (design 86 G6, corrected) ──────────────────────
 *
 * This originally re-amortised the LIVE balance over the months remaining, on the
 * reasoning that a variable-rate P&I loan really is re-amortised when the rate moves.
 * That reasoning is sound and the implementation still honours it — the payment tracks
 * Prime — but re-amortising the *live* balance every month is only harmless while the
 * balance tracks its own schedule.
 *
 * It does not, the moment an OFFSET is involved. A fully offset loan accrues no
 * interest, so the entire payment is principal and the balance runs ahead of schedule;
 * re-amortising it then cuts next month's payment, which lets the balance run further
 * ahead, which cuts the payment again. The schedule self-damps and **the loan never
 * retires early — it drifts all the way to its stated maturity.** No lender behaves
 * this way: the payment is set once when the IO period ends and held, so overpaying
 * SHORTENS the loan.
 *
 * The difference is not cosmetic. On the plan this was found on, it decided the sign of
 * a whole refinance study: the same loan modelled to 2056 rather than retiring in 2042
 * was still forcing liquidations during the plan's largest tax years, and the answer
 * moved by ~7% of terminal wealth.
 *
 * (Design 113 §6.1 corrects the rate-tracking half: amortising the anchor over the full
 * term at TODAY's rate is only right while the rate never moves. A Prime-following loan
 * now pays a schedule re-amortised from its scheduled balance at each move — see
 * resolvePaymentSchedule. At a constant rate the two are the same payment.)
 *
 * Anchoring on the principal at IO expiry fixes it without giving up rate-tracking:
 * that principal is a constant (a loan in its IO window does not amortise by
 * construction), so the payment is constant at a constant rate, moves when Prime moves,
 * and is immune to extra principal. `postIoPrincipal` is defaulted at construction for
 * every interest-only loan; when it is absent — a legacy state entry authored before
 * this field existed — the pre-existing live-balance behaviour is kept exactly, so no
 * stored scenario changes underneath itself.
 *
 * Edge case, documented rather than guarded: a loan authored with `interestOnly` true
 * and an IO expiry ALREADY in the past anchors on its authored (part-amortised) balance
 * over the full original post-IO term, so its payment runs slightly low and the
 * maturity branch discharges the remainder. Author such a loan as `interestOnly: false`
 * with a `monthlyPayment` instead — that is what it is.
 *
 * @param {object} loan      loan state entry
 * @param {number} balance   outstanding principal (loan currency)
 * @param {number} interest  interest accrued this month on the EFFECTIVE principal
 * @param {number} rate      the loan's live annual rate
 * @param {?number} clock    the loan clock (`loanClock`: a month index), or null when unknown
 * @param {?object} [schedule] this month's payment schedule from
 *                  {@link resolvePaymentSchedule}; null keeps the branches below
 */
export function scheduledLoanPayment(loan, balance, interest, rate, clock, schedule = null) {
  const ioUntil  = boundaryMonth(loan?.interestOnlyUntil);
  const maturity = boundaryMonth(loan?.maturityDate);

  if (clock != null && maturity != null && clock >= maturity) {
    return balance + interest;
  }

  const inIoWindow = loan?.interestOnly
    && (ioUntil == null || clock == null || clock < ioUntil);
  if (inIoWindow) return interest;

  // Design 113 §6.1 — a loan whose rate follows Prime pays its payment schedule, which is
  // re-amortised when the rate moves. At a constant rate it is the payment the branches
  // below compute, so this changes nothing until Prime moves.
  if (schedule && schedule.phase === paymentSchedulePhase(loan, clock)) {
    return Math.min(schedule.payment, balance + interest);
  }

  // Reverted from IO to P&I.
  if (loan?.interestOnly && maturity != null && clock != null) {
    const anchor = loan.postIoPrincipal;
    // Anchored: fixed schedule from the IO-expiry principal over the full post-IO term.
    // Unanchored (legacy): the pre-correction live-balance / months-remaining path.
    const base   = anchor ?? balance;
    const months = anchor != null && ioUntil != null
      ? Math.max(1, maturity - ioUntil)
      : Math.max(1, maturity - clock);
    const i = rate / 12;
    const payment = i > 0
      ? base * i / (1 - Math.pow(1 + i, -months))
      : base / months;
    return Math.min(payment, balance + interest);
  }

  // Design 113 §6 — a fixed period has ended: re-amortise over the rest of the term at the
  // (revert) rate. Anchored on the balance at expiry for the reason branch 3 is, and that
  // balance is only knowable at expiry because a P&I loan amortises inside its window, so
  // the first payment after expiry stamps it (`postFixedPrincipal` / `postFixedFromMonth`).
  if (postFixedReamortises(loan, clock)) {
    const anchored = loan.postFixedPrincipal != null && loan.postFixedFromMonth != null;
    const base   = anchored ? loan.postFixedPrincipal : balance;
    const from   = anchored ? loan.postFixedFromMonth : clock;
    const payment = amortisingPayment(base, rate, maturity - from);
    return Math.min(payment, balance + interest);
  }

  return Math.min(loan?.monthlyPayment ?? 0, balance + interest);
}

/**
 * Does this P&I loan re-amortise because its fixed period has ended (design 113 §6)? Needs
 * a maturity to amortise against; without one the authored payment simply continues.
 */
export function postFixedReamortises(loan, clock) {
  const until = boundaryMonth(loan?.fixedRateUntil), maturity = boundaryMonth(loan?.maturityDate);
  return loan?.rateType === LOAN_RATE_TYPE.FIXED_PERIOD
    && until != null && maturity != null
    && clock != null && clock >= until && clock < maturity
    && !loan.interestOnly;
}

// ─── Payment reset when the rate moves (design 113 §6.1) ─────────────────────

/** The amortising phases a payment schedule can belong to. */
export const PAYMENT_SCHEDULE_PHASE = Object.freeze({
  POST_IO:    'POST_IO',     // P&I after the IO window, anchored on postIoPrincipal (design 86 G6)
  POST_FIXED: 'POST_FIXED',  // P&I after a fixed period (design 113 §6)
  PLAIN:      'PLAIN',       // a variable P&I loan with an authored payment and a maturity
});

/**
 * Which amortising phase the loan is in at `clock`, or null when its payment is not an
 * amortising schedule (in the IO window, inside a fixed window, at or past maturity, no
 * maturity, or a legacy IO loan with no `postIoPrincipal`, which keeps its live-balance
 * path). Mirrors the precedence of {@link scheduledLoanPayment}.
 */
export function paymentSchedulePhase(loan, clock) {
  const maturity = boundaryMonth(loan?.maturityDate);
  if (clock == null || maturity == null || clock >= maturity) return null;
  if (loan.interestOnly) {
    const ioUntil = boundaryMonth(loan.interestOnlyUntil);
    if (ioUntil == null || clock < ioUntil) return null;
    return loan.postIoPrincipal != null ? PAYMENT_SCHEDULE_PHASE.POST_IO : null;
  }
  if (postFixedReamortises(loan, clock)) return PAYMENT_SCHEDULE_PHASE.POST_FIXED;
  if (inFixedWindow(loan, clock)) return null;
  return (loan.monthlyPayment ?? 0) > 0 ? PAYMENT_SCHEDULE_PHASE.PLAIN : null;
}

/**
 * Does the loan's rate follow Prime at `clock`? The same cases as {@link resolveLoanRate}:
 * a spread over a Prime the state carries, outside any fixed window.
 */
function rateFollowsPrime(state, loan, clock) {
  if (loan?.rateType === LOAN_RATE_TYPE.FIXED) return false;
  if (loan?.rateType === LOAN_RATE_TYPE.FIXED_PERIOD && inFixedWindow(loan, clock)) return false;
  return loan?.primeSpread != null && primeFor(state, loan) != null;
}

/**
 * A month counter (year × 12 + month) for the payment on `date`. The event's calendar
 * month, not the tax period's: the AU period starts in July, so its year is six months
 * behind a January payment. Without a date, the clock (the period's start month).
 */
function paymentMonth(state, loan, date, clock) {
  const d = date != null ? new Date(date) : null;
  if (d && !Number.isNaN(d.getTime())) return d.getUTCFullYear() * 12 + d.getUTCMonth();
  return clock;
}

/** The calendar month (0–11) the loan country's tax period starts in; 0 when unknown. */
function periodStartMonth(state, loan) {
  const ms = state?.currentPeriods?.[loan?.country === 'AU' ? 'AU' : 'US']?.startMs;
  return ms != null ? new Date(ms).getUTCMonth() : 0;
}

/** The balance a level payment leaves after `k` months of amortising `principal` at `rate`. */
function scheduledBalanceAfter(principal, rate, payment, k) {
  if (k <= 0) return principal;
  const i = rate / 12;
  if (i === 0) return Math.max(0, principal - payment * k);
  const g = Math.pow(1 + i, k);
  return Math.max(0, principal * g - payment * (g - 1) / i);
}

/**
 * The payment schedule this month's payment follows (design 113 §6.1), or null when the
 * loan has none: its rate does not follow Prime, or it is not in an amortising phase.
 *
 * A schedule is `{ phase, principal, fromMonth, months, rate, payment, extra }`: a level
 * payment amortising `principal` over `months` from `fromMonth` at `rate`, plus `extra`,
 * the part of an authored payment above that schedule (PLAIN only; zero otherwise, and
 * negative when the authored payment is below it). The first payment of a phase stamps
 * it with the payment the phase has always paid, so a constant rate changes nothing.
 * When the rate differs from the schedule's, it is re-amortised: the principal becomes
 * the balance the OLD schedule reaches by now, and the remaining months are the old
 * term less the months elapsed.
 *
 * It follows the schedule rather than the actual balance for the reason design 86 G6
 * anchored the post-IO payment: re-amortising the live balance lets an offset or an extra
 * repayment cut the payment and stretch the loan to maturity. The schedule is immune to
 * both, so paying ahead still shortens the loan.
 *
 * @returns {?object} the schedule, the loan's own `paymentSchedule` object when unchanged
 */
export function resolvePaymentSchedule(state, loan, balance, rate, clock, date) {
  const phase = paymentSchedulePhase(loan, clock);
  if (!phase || !rateFollowsPrime(state, loan, clock)) return null;
  const now = paymentMonth(state, loan, date, clock);
  const prior = loan.paymentSchedule;

  if (prior?.phase === phase) {
    if (prior.rate === rate) return prior;
    const elapsed = Math.max(0, now - prior.fromMonth);
    const principal = scheduledBalanceAfter(prior.principal, prior.rate,
                                            prior.payment - prior.extra, elapsed);
    const months = Math.max(1, prior.months - elapsed);
    const payment = Math.max(0, amortisingPayment(principal, rate, months) + prior.extra);
    return { phase, principal, fromMonth: now, months, rate, payment, extra: prior.extra };
  }

  const maturity = boundaryMonth(loan.maturityDate);
  if (phase === PAYMENT_SCHEDULE_PHASE.POST_IO) {
    const months = Math.max(1, maturity - boundaryMonth(loan.interestOnlyUntil));
    const principal = loan.postIoPrincipal;
    return { phase, principal, fromMonth: now, months, rate,
             payment: amortisingPayment(principal, rate, months), extra: 0 };
  }
  if (phase === PAYMENT_SCHEDULE_PHASE.POST_FIXED) {
    const anchored = loan.postFixedPrincipal != null && loan.postFixedFromMonth != null;
    const principal = anchored ? loan.postFixedPrincipal : balance;
    const months = Math.max(1, maturity - (anchored ? loan.postFixedFromMonth : clock));
    return { phase, principal, fromMonth: now, months, rate,
             payment: amortisingPayment(principal, rate, months), extra: 0 };
  }
  // PLAIN — the authored payment is kept; what it pays above or below the schedule that
  // retires today's balance by maturity is carried as `extra` through every reset.
  const months = Math.max(1, monthsUntil(state, loan, date, clock, maturity));
  const payment = loan.monthlyPayment;
  return { phase, principal: balance, fromMonth: now, months, rate, payment,
           extra: payment - amortisingPayment(balance, rate, months) };
}

// ─── §988 exchange gain/loss on foreign-currency debt (design 86 G7 / P8) ──────

/**
 * §988(e)(2) de minimis: a personal-transaction exchange GAIN of $200 or less is not
 * recognized. Statutory, not inflation-indexed, and **per transaction**.
 *
 * Exported because design 87 moved its application to the leg the provision is actually
 * written for. §988(e)(2) is by its terms confined to cases where "nonfunctional
 * currency **is disposed of** by an individual" — spending foreign cash — which is the
 * currency-pool leg in currency-basis.js, not the retirement of a debt. Retiring a
 * mortgage disposes of no currency by the obligor, so the floor has no home here.
 * Design 87 G4.
 *
 * Re-exported from `currency-lots.js` rather than redeclared: the two used to be
 * independent literals, which is one edit away from a floor that applies at \$200 on one
 * leg and something else on another.
 */
export const SECTION_988_PERSONAL_DE_MINIMIS_USD = PERSONAL_DE_MINIMIS_USD;

/**
 * The income-producing share of a loan for §988(e) purposes.
 *
 * §988(e)(1) switches §988 off for an individual's **personal** transactions, and
 * §988(e)(3) defines a transaction as personal "except to the extent that expenses
 * properly allocable to such transaction meet the requirements of section 162 or
 * 212". That "to the extent" is a FRACTION, and it is the same fraction design 86 G3
 * already made authorable for s8-1 deductibility — the business/income-producing use
 * of the borrowed money. So this reuses `deductibleFraction` rather than inventing a
 * second, independently-wrong knob.
 *
 * `null` (every pre-86 loan) keeps the pre-86 rule: fully income-producing iff the
 * loan finances a property that is currently renting, otherwise fully personal.
 *
 * @returns {number} 0..1
 */
export function section988BusinessFraction(state, loan) {
  const stated = loan?.deductibleFraction;
  if (stated != null) return Math.min(1, Math.max(0, stated));
  const prop = loan?.linkedPropertyKey ? state?.[loan.linkedPropertyKey] : null;
  return prop?.rentalEnabled ? 1 : 0;
}

/**
 * Exchange gain or loss under §988 on a repayment of foreign-currency principal.
 *
 * A US individual's functional currency is the dollar (§985(b)(1)), so a debt
 * denominated in anything else is a §988 transaction (§988(c)(1)(B)(i) — "becoming
 * the obligor under a debt instrument") and the gain or loss is **ordinary**
 * (§988(a)(1)(A)). The OBLIGOR realizes it on each payment of principal
 * (Reg. §1.988-2(b)(6); (b)(5) is the holder's mirror), measured against the rate on
 * the booking date — the date the taxpayer became the obligor, §988(c)(2)(A):
 *
 *     gain(USD) = principalPaid × (1/bookingRate − 1/spotRate)
 *
 * with rates quoted as foreign units per USD. The sign follows the borrower's
 * economics: if the foreign currency has WEAKENED (more units per USD, spot >
 * booking) the borrower discharges the debt with fewer dollars than it was booked
 * at, which is a gain.
 *
 * §988(e) then splits the result, and the two halves are NOT symmetric — this is
 * the notorious foreign-mortgage trap and it is deliberately reproduced:
 *   · the income-producing share recognizes gain AND loss;
 *   · the personal share recognizes GAIN ONLY. A personal exchange loss is a
 *     nondeductible personal loss under §165(c) — Quijano v. United States, 93 F.3d
 *     26 (1st Cir. 1996), a sterling mortgage on a UK residence — so a US person can
 *     owe tax on a currency move that cost them money.
 *
 * ON THE PERSONAL SHARE'S CHARACTER — design 87 G10, §14.4 item 6. §988(e)(1) switches
 * the section off for a personal transaction, so §988(a)(1)(A)'s ordinary character never
 * attaches and character falls back to §1001/§1221/§1222. That does NOT give the same
 * answer on both legs of a currency position, so this function takes it as a parameter:
 * a taxpayer who disposed of PROPERTY (currency, or a bond in the holder's hands) has a
 * sale or exchange of a capital asset and gets capital gain, while an OBLIGOR retiring
 * its own liability disposed of nothing and so has no sale or exchange for §1222 to
 * reach. The default is CAPITAL; the mortgage leg passes ORDINARY.
 *
 * ON THE $200 FLOOR — design 87 G4. §988(e)(2) is by its terms confined to cases where
 * "nonfunctional currency **is disposed of** by an individual". Retiring a DEBT
 * disposes of no currency by the obligor, so the de minimis has no home on the debt
 * leg; it belongs to the currency-pool leg in currency-basis.js, which is the
 * transaction the provision was written for. Hence `applyDeMinimis`: the currency leg
 * passes it (default), the LOAN path passes false. It only ever reduced recognized
 * gain, so removing it from the debt leg is a small increase in taxable income.
 *
 * Pure and rate-agnostic so it can be tested without a sim, and shared with the
 * currency leg — {@link computeCurrencyDisposition} delegates here with the rates
 * transposed, since a deposit is the exact mirror of a debt.
 *
 * @param {number} principalPaid  principal repaid, in the LOAN's currency (> 0)
 * @param {number} bookingRate    foreign units per USD when the debt was incurred
 * @param {number} spotRate       foreign units per USD on the payment date
 * @param {number} businessFrac   0..1, from {@link section988BusinessFraction}
 * @param {boolean} [applyDeMinimis=true]  apply the §988(e)(2) per-transaction floor
 * @param {string} [personalCharacter='CAPITAL']  what the personal share becomes once
 *        §988 stops applying to it — see {@link PERSONAL_CHARACTER}. CAPITAL for a
 *        disposition of property (currency, a bond); ORDINARY for the obligor's leg.
 * @param {number|null} [heldDays=null]  days the disposed property was held, or null
 *        when the method cannot say (pro-rata). Only reaches the capital branch.
 * @returns {{ recognized: number, gross: number, disallowedLoss: number, deMinimis: number,
 *            capitalGain: number, longTerm: boolean|null }}
 *          all USD. `recognized` is the signed ORDINARY amount; a personal capital gain
 *          leaves separately as `capitalGain`, because the two land in different pools on
 *          the return and summing them would recharacterise one of them.
 */
export function computeSection988Gain(principalPaid, bookingRate, spotRate, businessFrac,
                                      applyDeMinimis = true,
                                      personalCharacter = PERSONAL_CHARACTER.CAPITAL,
                                      heldDays = null) {
  const zero = {
    recognized: 0, gross: 0, disallowedLoss: 0, deMinimis: 0,
    capitalGain: 0, longTerm: null,
  };
  if (!(principalPaid > 0) || !(bookingRate > 0) || !(spotRate > 0)) return zero;

  const gross = principalPaid * (1 / bookingRate - 1 / spotRate);
  // ONE splitter, shared with the lot observer and the historical ingest tool. This
  // function used to carry its own copy of the §988(e) split, and the copy was the reason
  // G10's capital branch was built on the observer path only — design 87 §14.4 item 6.
  const alloc = allocateGain(gross, businessFrac, heldDays,
                             { applyDeMinimis, personalCharacter });
  return {
    recognized: alloc.ordinary,
    gross,
    disallowedLoss: alloc.disallowedPersonalLoss,
    deMinimis: alloc.deMinimisExcluded,
    capitalGain: alloc.capitalGain,
    longTerm: alloc.longTerm,
  };
}

/**
 * Re-book a loan's §988 booking rate when principal is ADDED (negative
 * amortization, or a redraw): the debt becomes a blend of dollars borrowed at two
 * different rates.
 *
 * The blend must preserve the debt's total USD booking value, so it is a
 * balance-weighted HARMONIC mean, not an arithmetic one:
 *
 *     newBalance / r_new  =  oldBalance / r_old  +  added / r_spot
 *
 * Getting this wrong is not cosmetic. Leaving the original rate in place would
 * later measure the repayment of newly-borrowed dollars against a rate that never
 * applied to them, manufacturing §988 gain or loss out of an accounting choice.
 */
export function blendSection988BookingRate(oldBalance, bookingRate, added, spotRate) {
  if (!(added > 0) || !(spotRate > 0)) return bookingRate;
  if (!(bookingRate > 0)) return spotRate;
  const usdValue = oldBalance / bookingRate + added / spotRate;
  return usdValue > 0 ? (oldBalance + added) / usdValue : spotRate;
}

/** First-person residency, mirroring the rental and income handlers. */
const firstResidency = (state) =>
  state?.people?.[Object.keys(state?.people ?? {})[0]]?.residency ?? null;

/**
 * The investment-interest deduction action for one loan-month — design 86 G3, the
 * half that was deferred at P4.
 *
 * **Which loans.** A loan with a `linkedPropertyKey` is already handled: its interest
 * reaches the return through `computeRentalMonth`'s `deductibleInterest`, scaled by
 * the same `deductibleFraction`. Emitting here as well would deduct it twice. So this
 * fires only for a **standalone** loan — no linked property — which is precisely the
 * borrow-to-invest case §10.2 records as unmodellable.
 *
 * **Only when stated.** `deductibleFraction: null` is the pre-86 default and every
 * legacy loan, and it means "unstated". Deductibility follows the USE of the borrowed
 * funds (s8-1; *Munro*; TR 95/33), and nothing in the engine traces a loan's proceeds
 * into what they bought — so an unstated fraction deducts nothing, exactly as before.
 * `0` is a real, authored answer ("purely private borrowing") and also deducts
 * nothing; the two agree on the number and differ on what they claim.
 *
 * **How much.** `min(interest, payment)`: an individual is a cash-basis taxpayer and
 * deducts interest when PAID (§163(a); s8-1 incurred-and-paid). On a negatively
 * amortising loan the unpaid interest is capitalised into the balance and is not yet
 * deductible — deducting the full accrual there would relieve tax on money that never
 * left the borrower.
 *
 * Country-keyed action type, mirroring the rental pair, because the two classifiers
 * differ in currency and in which per-person AU pool they reach — and because a
 * US-only scenario never loads the AU tax module.
 *
 * @returns {?object} the action, or null when this loan deducts nothing
 */
export function investmentInterestAction(loan, loanKey, interest, payment, residency) {
  if (loan?.linkedPropertyKey) return null;
  const fraction = loan?.deductibleFraction;
  if (fraction == null) return null;
  const share = Math.min(1, Math.max(0, fraction));
  const paidInterest = Math.min(Math.max(0, interest), Math.max(0, payment));
  const amount = +(paidInterest * share).toFixed(2);
  if (!(amount > 0)) return null;
  return {
    type: loan.country === 'AU' ? 'AU_INVESTMENT_INTEREST_DEDUCTION' : 'US_INVESTMENT_INTEREST_DEDUCTION',
    loanKey, amount, residency,
    currency:      currencyCode(loan) ?? (loan.country === 'AU' ? 'AUD' : 'USD'),
    ownerId:       loan.ownerId       ?? null,
    ownershipType: loan.ownershipType ?? null,
    owners:        loan.owners        ?? null,
  };
}

/**
 * What a payment stamps on a loan with an explicit rate type (design 113), or null:
 *   · `fixedAtPrimeRate` — Prime when the rate was fixed, the break cost's reference. Taken
 *     at the first payment inside the window unless the author stated it.
 *   · `postFixedPrincipal` / `postFixedFromMonth` — the balance the post-fixed P&I payment
 *     amortises from, and the month index of the first payment after the window ends (§6).
 *   · `extra` / `year` — the extra repayment this payment carries toward the year's cap
 *     (§7.2); the reducer counts only the part actually funded.
 */
function fixedRateStamps(state, loan, balance, clock, extra) {
  if (!loan?.rateType) return null;
  const stamps = {};
  const prime = primeFor(state, loan);
  if (inFixedWindow(loan, clock) && loan.fixedAtPrimeRate == null && prime != null) {
    stamps.fixedAtPrimeRate = prime;
  }
  if (postFixedReamortises(loan, clock) && loan.postFixedPrincipal == null) {
    stamps.postFixedPrincipal = balance;
    stamps.postFixedFromMonth = clock;
  }
  if (extra > 0) { stamps.extra = extra; stamps.year = capYear(state, loan, clock); }
  return Object.keys(stamps).length ? stamps : null;
}

/**
 * The loan-entry patch for a payment's design-113 stamps. `delivered` is the value
 * delivered to the loan; only the part of it above the scheduled share counts as extra, so
 * a payment the cash pool could not fund does not use up the year's cap.
 */
function applyFixedStamps(loan, stamps, payment, delivered) {
  if (!stamps) return {};
  const patch = {};
  if (stamps.fixedAtPrimeRate != null) patch.fixedAtPrimeRate = stamps.fixedAtPrimeRate;
  if (stamps.postFixedPrincipal != null) {
    patch.postFixedPrincipal = stamps.postFixedPrincipal;
    patch.postFixedFromMonth = stamps.postFixedFromMonth;
  }
  if (stamps.extra > 0) {
    const paidExtra = Math.max(0, Math.min(stamps.extra, delivered - (payment - stamps.extra)));
    const prior = loan?.fixedExtraYear === stamps.year ? (loan.fixedExtraYtd ?? 0) : 0;
    patch.fixedExtraYear = stamps.year;
    patch.fixedExtraYtd  = +(prior + paidExtra).toFixed(2);
  }
  return patch;
}

/**
 * Handles LOAN_PAYMENT events (design 54 §4). For each liability account with a
 * positive balance, accrues one month of interest on the effective (offset-reduced)
 * principal, computes the fixed payment (capped so the last payment never overpays
 * past payoff), replenishes the cash pool if the payment would breach its minimum,
 * flags negative amortization (payment < interest), and dispatches LOAN_PAYMENT_APPLY.
 */
export class LoanPaymentHandler extends HandlerEntry {
  static type        = 'LoanPaymentHandler';
  static category    = 'handler';
  static description = 'For each loan with a positive balance: accrues monthly interest, dispatches REPLENISH_SAVINGS (if needed) then LOAN_PAYMENT_APPLY, and flags negative amortization when the payment is below the accrued interest.';
  static eventType   = 'LOAN_PAYMENT';

  /**
   * @param {object} [opts]
   * @param {string|null} [opts.country=null] - ISO country code; when set, only loans
   *   whose `country` matches are paid. Null pays every loan (P1 behavior). Per-country
   *   filtering lets the US and AU real-property toolsets each schedule their own
   *   `US_LOAN_PAYMENT` / `AU_LOAN_PAYMENT` event without double-paying (design 54 P2).
   */
  constructor({ country = null, stateRegistry = null } = {}) {
    super(null, 'Loan Payment');
    this.country = country;
    this.stateRegistry = stateRegistry;
    this.generatedActionTypes = ['REPLENISH_SAVINGS', 'LOAN_PAYMENT_APPLY', 'RECORD_FIELD_VALUE', 'RECORD_BALANCE',
                                 'US_INVESTMENT_INTEREST_DEDUCTION', 'AU_INVESTMENT_INTEREST_DEDUCTION'];
  }

  static fromJSON(d, services) {
    const h = new this({ country: d.country ?? null, stateRegistry: services?.stateRegistry });
    h.id = d.id;
    return h;
  }

  call({ state, date }) {
    const actions = [];
    for (const [loanKey, loan] of Object.entries(state)) {
      if (!loan || typeof loan !== 'object' || loan.type !== 'loan') continue;
      if (this.country && loan.country !== this.country) continue;
      const balance = loan.balance ?? 0;
      if (balance <= 0) continue;

      const cashKey   = resolveLoanCashKey(this.stateRegistry, state, loan);
      const cash      = state[cashKey];
      // The loan's clock: this payment's month (design 117 phase 5).
      const clock     = loanClock(state, loan, date);
      const rate      = resolveLoanRate(state, loan, clock);
      const interest  = Math.max(0, effectivePrincipal(state, loanKey, loan, date) * rate / 12);
      // The scheduled payment for this point in the loan's life (design 86 G2 + G6):
      // interest-only inside the IO window, re-amortised P&I after it expires, the
      // whole balance at maturity, and the authored fixed payment for a term-less
      // loan. A FULLY offset IO loan accrues nothing and therefore costs nothing —
      // payment 0 falls through the guard below, which is the correct cash flow, not
      // a skipped payment. All loan-side figures are in the LOAN's currency.
      // Design 113 §6.1 — a Prime-following loan's schedule, re-amortised when the rate
      // moved. Stamped by the reducer only when it changed, so a loan with no schedule (a
      // fixed rate, no maturity, the IO window) carries nothing new.
      const schedule  = resolvePaymentSchedule(state, loan, balance, rate, clock, date);
      const scheduled = scheduledLoanPayment(loan, balance, interest, rate, clock, schedule);
      // Design 113 §7.2 — an extra repayment inside a fixed window is capped per year.
      const { payment, extra: fixedExtra } =
        capFixedExtraRepayment(loan, scheduled, balance, rate, clock, date, state);
      if (payment <= 0) continue;
      // Design 113 stamps, all written by the reducer and all absent unless the loan has an
      // explicit rate type, so a legacy loan's action is byte-identical.
      const fixedStamps = fixedRateStamps(state, loan, balance, clock, fixedExtra);

      // FX (design 54 P4): the payment is denominated in the loan's currency, but the
      // debit lands in the cash account's currency. When they differ, convert — an
      // A$2,000 mortgage paid from a USD account draws payment ÷ (AUD-per-USD), not 1:1.
      // Both currencies must be known to convert; a missing code means legacy 1:1.
      const loanCcy = currencyCode(loan);
      const cashCcy = currencyCode(cash);
      const fx      = (loanCcy && cashCcy)
        ? fxRate(loanCcy, cashCcy, state.effectiveExchangeRates?.USD_AUD ?? DEFAULT_USD_AUD_RATE)
        : 1;
      const cashDue = payment * fx; // what leaves the cash pool, in cash currency

      const deficit   = cashFloorOf(cash) - ((cash?.balance ?? 0) - cashDue);
      if (deficit > 0) actions.push({ type: 'REPLENISH_SAVINGS', deficit, targetKey: cashKey });

      // Negative amortization: a payment below the accrued interest grows the balance.
      // Not clamped (a real interest-only / underwater loan); flagged so the UI can
      // surface it rather than reading as a silent bug (design 54 §4). Loan currency.
      const principalPart = payment - interest;
      if (principalPart < 0) {
        actions.push(new FieldValueAction('loan_negative_amortization', 'Loan Negative Amortization', -principalPart));
      }

      // Design 87 G3 — servicing a foreign-currency loan from a same-currency pool (an
      // offset, which resolveLoanCashKey makes the default) is simultaneously a repayment
      // of principal AND a disposition of nonfunctional currency, §988(c)(1)(C)(i). The
      // declaration is safe to stamp here even though design 87 §6 says to realize in the
      // REDUCER rather than the handler: what is declared is CHARACTER, which does not
      // depend on how much cash the pool could actually fund. The amount still comes from
      // the debit the reducer performs.
      //
      // No `businessFraction` — the observer falls back to the pool's `deductibleFraction`.
      // On a matched facility this leg is the near-exact mirror of the debt leg and the two
      // largely cancel, which is the finding rather than a bug (design 87 §3).
      actions.push({ type: 'LOAN_PAYMENT_APPLY', loanKey, cashKey, payment, interest, cashDue, fx,
        section988: { kind: 'DISPOSE', accountKey: cashKey },
        ...(fixedStamps ? { fixedStamps } : {}),
        ...(schedule && schedule !== loan.paymentSchedule ? { paymentSchedule: schedule } : {}) });
      const deduction = investmentInterestAction(loan, loanKey, interest, payment,
                                                 firstResidency(state));
      if (deduction) actions.push(deduction);
      actions.push(new RecordBalanceAction(`${loanKey}.balance`, loanKey));
      // The debited cash pool's RECORD_BALANCE (design 54 P4). It is now only a
      // pipeline-flush marker: the `metrics.<cashKey>` copy it fed is retired (design
      // 101 W-D10), and `state.<cashKey>.balance` is what to chart.
      actions.push(new RecordBalanceAction(`${cashKey}.balance`, cashKey));
    }
    return actions;
  }
}

/**
 * US-scoped LoanPaymentHandler (design 54 P2). Fires on `US_LOAN_PAYMENT` and pays
 * only US loans, so the US real-property toolset can schedule loan payments without
 * touching AU loans. Shares the base scan/amortization and `LoanPaymentApplyReducer`.
 */
export class UsLoanPaymentHandler extends LoanPaymentHandler {
  static type        = 'UsLoanPaymentHandler';
  static category    = 'handler';
  static description = 'Pays US loans (design 54 P2): the shared LoanPaymentHandler scan filtered to country === US, fired by US_LOAN_PAYMENT.';
  static eventType   = 'US_LOAN_PAYMENT';

  constructor({ stateRegistry = null } = {}) {
    super({ country: 'US', stateRegistry });
    this.name = 'US Loan Payment';
  }
}

/**
 * AU-scoped LoanPaymentHandler (design 54 P2). Mirrors {@link UsLoanPaymentHandler}
 * for AU loans; fires on `AU_LOAN_PAYMENT`.
 */
export class AuLoanPaymentHandler extends LoanPaymentHandler {
  static type        = 'AuLoanPaymentHandler';
  static category    = 'handler';
  static description = 'Pays AU loans (design 54 P2): the shared LoanPaymentHandler scan filtered to country === AU, fired by AU_LOAN_PAYMENT.';
  static eventType   = 'AU_LOAN_PAYMENT';

  constructor({ stateRegistry = null } = {}) {
    super({ country: 'AU', stateRegistry });
    this.name = 'AU Loan Payment';
  }
}

/**
 * Handles LOAN_PAYMENT_APPLY (design 54 §4). Debits the cash pool by the payment
 * (capped to available balance so cash never goes negative) and reduces the loan
 * balance by the principal portion (payment − interest). A payment below interest
 * yields a negative principal portion, so the balance grows (negative amortization).
 */
export class LoanPaymentApplyReducer extends Reducer {
  static mutatesInPlace = true;  // writes account records in place (design 136 §6.6)
  static type        = 'LoanPaymentApplyReducer';
  static category    = 'reducer';
  static description = 'Debits the cash pool (capped to available balance) and reduces the loan balance by the principal portion (payment − interest); a payment below interest grows the balance.';
  static actionType  = 'LOAN_PAYMENT_APPLY';

  constructor({ accountService }) {
    super('Loan Payment Apply', PRIORITY.CASH_FLOW);
    this.accountService = accountService;
    this.reducedActionTypes   = ['LOAN_PAYMENT_APPLY'];
    this.generatedActionTypes = ['SECTION_988_GAIN'];   // #845: §988 observer
  }

  static fromJSON(d, services) {
    const r = new this({ accountService: services?.accountService });
    r.id = d.id;
    return r;
  }

  reduce(state, action) {
    const { loanKey, cashKey, payment, interest } = action;
    const loan = state[loanKey];
    const cash = state[cashKey];

    // `cashDue`/`fx` are the cash-currency debit and the loan→cash rate (design 54 P4);
    // absent on legacy actions ⇒ same-currency 1:1 (byte-for-byte with the old path).
    const cashDue = action.cashDue ?? payment;
    const fx      = action.fx || 1;

    // The debit happens in the CASH account's currency, capped to its balance.
    const actualCash = Math.min(cashDue, Math.max(0, cash?.balance ?? 0));
    // Design 87 G3 — the OTHER leg. When a foreign-currency loan is serviced from a
    // same-currency pool (an offset, which resolveLoanCashKey makes the default), the
    // payment is simultaneously a repayment of principal AND a disposition of
    // nonfunctional currency (§988(c)(1)(C)(i)). Realized against the pool's basis
    // BEFORE the debit, for the same reason as the transfer leg.
    //
    // On a matched facility this is the near-exact mirror of the debt leg computed
    // below, so the two largely cancel — which is the finding, not a bug. See design
    // 87 §3 for the three cases where they do NOT cancel.
    // MIGRATED to phase 3: the handler declares `section988: { kind: 'DISPOSE' }` on this
    // action and the currency lot observer realizes it, measuring against LOTS rather than
    // one blended rate. No `businessFraction` is declared, so the observer falls back to
    // the pool's own `deductibleFraction` — which is the right answer here and NOT the
    // flat 0 the two conversion paths use: an offset backing an income-producing property
    // services a §212 expense, where converting savings to your home currency does not.
    // That difference is exactly why design 87 G12 made the fraction per-disposition.
    // The gross units disposed of — the handler's `cashDue` is only the SCHEDULED amount,
    // and when the pool is short the reducer funds less. Only cash that actually left
    // disposes of currency.
    if (action.section988) action.section988.units = actualCash;
    if (actualCash > 0 && cash) this.accountService.transaction(cash, -actualCash, null);

    // Value delivered to the loan, converted back into the LOAN's currency. When the
    // cash pool can't cover the full payment, only the funded portion pays down debt.
    const deliveredLoanCcy = actualCash / fx;

    // Principal reduction = delivered − accrued interest. Negative ⇒ balance grows
    // (negative amortization). Clamp only at payoff (0), never at growth.
    const principalPart = deliveredLoanCcy - interest;
    const oldBalance    = loan?.balance ?? 0;
    const newBalance    = Math.max(0, oldBalance - principalPart);

    // §988 (design 86 G7 / P8) is computed HERE rather than in the handler, because
    // the handler's `payment` is only the SCHEDULED one — when the cash pool is short
    // the reducer funds less, and only principal that is actually repaid realizes
    // exchange gain or loss. Computing it upstream would book §988 on money that was
    // never paid.
    const { patch: s988Patch, actions: s988Actions } =
      _section988ForPayment(state, loanKey, loan, oldBalance, principalPart);

    const fixedPatch = applyFixedStamps(loan, action.fixedStamps, payment, deliveredLoanCcy);
    // Design 113 §6.1 — the payment schedule, when this payment started or reset it.
    const schedulePatch = action.paymentSchedule ? { paymentSchedule: action.paymentSchedule } : {};

    return this.newState(state, {
      [loanKey]: { ...loan, ...s988Patch, ...fixedPatch, ...schedulePatch,
                   balance: +newBalance.toFixed(2) },
    }, s988Actions);
  }
}

/**
 * The §988 leg of a loan payment: what to stamp on the loan, and what to book.
 *
 * A non-USD loan held by a US person (functional currency USD, §985(b)(1)) is a §988
 * transaction (§988(c)(1)(B)(i)); exchange gain or loss is ordinary (§988(a)(1)(A))
 * and the obligor realizes it on each payment of PRINCIPAL (Reg. §1.988-2(b)(6)).
 * Interest carries its own §988 item between accrual and payment
 * (Reg. §1.988-2(b)(4) for the obligor), but here accrual and payment are
 * simultaneous, so that piece is identically zero and is deliberately not modelled.
 *
 * Consequences that are the whole reason this matters to the offset question rather
 * than being a rounding error:
 *   · an INTEREST-ONLY loan repays no principal, so it recognizes NOTHING until it
 *     amortises or matures — deferring decades of currency movement into whichever
 *     year the balloon lands in, as a single lump of ordinary income;
 *   · an offset suppresses INTEREST without repaying principal, so merely holding a
 *     fully-offset facility realizes nothing. §988 bites on repayment, not on
 *     holding the debt.
 *   · but "offset" and "silent" are NOT the same claim, and combining the two above
 *     inverts the result. On a fully-offset AMORTIZING loan the interest is zero, so
 *     100% of every payment is principal — the MAXIMUM §988 realization rate, not
 *     zero. That is the live scenario's AU house (P&I, offset ≥ balance): §988 fires
 *     on every payment until the loan closes.
 *
 * NOT modelled, and each is a full realization of the accumulated position with no
 * cash repayment: Reg. §1.988-2(b)(6) also fires when the obligation is "transferred
 * or extinguished" — a refinance that is a significant modification under
 * Reg. §1.1001-3, or a buyer assuming the mortgage on sale.
 *
 * @returns {{ patch: object, actions: object[] }} fields to merge onto the loan, and
 *          any SECTION_988_GAIN to emit.
 */
function _section988ForPayment(state, loanKey, loan, oldBalance, principalPart) {
  const none = { patch: {}, actions: [] };
  const ccy  = currencyCode(loan);
  if (!ccy || ccy === 'USD') return none;

  const spot = state?.effectiveExchangeRates?.USD_AUD ?? DEFAULT_USD_AUD_RATE;
  if (!(spot > 0)) return none;

  // An unstamped loan is booked at today's rate and recognizes nothing this period.
  // For a loan already outstanding at t0 the true booking rate is historical and
  // unknowable to the model, so treating it as incurred now is the honest default —
  // it UNDERSTATES §988 rather than inventing it. Author `bookingFxRate` to state
  // the real one.
  if (loan.bookingFxRate == null) return { patch: { bookingFxRate: spot }, actions: [] };

  // Principal ADDED (negative amortization / redraw) re-books the debt as a blend of
  // dollars borrowed at two rates; nothing is realized.
  if (principalPart < 0) {
    return {
      patch: { bookingFxRate: blendSection988BookingRate(oldBalance, loan.bookingFxRate, -principalPart, spot) },
      actions: [],
    };
  }
  if (!(principalPart > 0)) return none;

  // `false` — no §988(e)(2) de minimis on the debt leg. Design 87 G4: the provision
  // reaches dispositions of nonfunctional CURRENCY, and retiring a debt is not one.
  //
  // `ORDINARY` — and this is the one place in the design that does NOT take G10's capital
  // branch. §988(e)(1) does take the personal share outside §988, so §988(a)(1)(A) is not
  // what makes it ordinary; §1222 is what fails to make it capital. Every §1222 term
  // begins "gain from the sale or exchange of a capital asset", and an obligor paying
  // down its own mortgage has neither: it holds no asset in the transaction and parts
  // with none. The currency leg of the SAME payment does dispose of property, and it is
  // capital — so a fully-offset personal facility can produce an ordinary gain on one leg
  // and a disallowed capital loss on the other. That asymmetry is real, it is §4's
  // Quijano trap in its sharpest form, and collapsing both legs to one character would
  // hide it.
  const r = computeSection988Gain(
    principalPart, loan.bookingFxRate, spot, section988BusinessFraction(state, loan),
    false, PERSONAL_CHARACTER.ORDINARY);
  if (Math.abs(r.recognized) <= 1e-9 && r.disallowedLoss <= 1e-9) return none;

  return {
    patch: {},
    actions: [{
      type: 'SECTION_988_GAIN', loanKey, currency: ccy,
      amount: r.recognized, gross: r.gross,
      disallowedLoss: r.disallowedLoss, deMinimis: r.deMinimis,
      residency: section988Residence(state, loan),
    }],
  };
}

/**
 * The taxpayer's **residence** for §988(a)(3) sourcing — which is a tax-home test,
 * not a citizenship one.
 *
 * §988(a)(3)(A) sources exchange gain or loss "by reference to the residence of the
 * taxpayer … on whose books the … liability … is properly reflected", and
 * §988(a)(3)(B)(i)(I) defines an individual's residence as "the country in which such
 * individual's **tax home** (as defined in section 911(d)(3)) is located". A US
 * citizen whose tax home is Australia is therefore *foreign* for this purpose, and
 * the same gain that was US-source before the move becomes foreign-source after it.
 *
 * The model's per-person `residency` (flipped at `moveDate` by ChangeResidencyHandler)
 * is exactly that concept, so it is read directly rather than re-derived. A loan is
 * attributed to its own `ownerId`, else its linked property's, else the first person —
 * the fallback chain the earnings handlers already use. Both spouses move together in
 * this model, so the joint-return case is not sensitive to which one is picked.
 *
 * @returns {string|null} 'US' | 'AU' | null when no people are configured
 */
export function section988Residence(state, loan) {
  const people = state?.people;
  if (!people) return null;
  const prop    = loan?.linkedPropertyKey ? state?.[loan.linkedPropertyKey] : null;
  const ownerId = loan?.ownerId ?? prop?.ownerId ?? Object.keys(people)[0];
  return people[ownerId]?.residency ?? null;
}

/*
 * Copyright (c) 2026 Terry Packer.
 *
 * Licensed under the Apache License, Version 2.0 (the "License");
 * you may not use this file except in compliance with the License.
 * You may obtain a copy of the License at
 *
 *     http://www.apache.org/licenses/LICENSE-2.0
 */

import { toBaseCurrency, currencyOf } from '../fx/to-base-currency.js';
import { POOL_TARGET_MODE, POOL_CAPACITY_MODE, POOL_SPEND_BASIS, AMORTIZED_BASIS, isRemainderTarget } from './liquidity-graph.js';
import { ACCOUNT_TYPE }           from '../assets/account.js';
import { findLoansForProperty, offsetApplies, loanClock } from '../account-rules/loan-classes.js';
import { getResidency, primaryPersonKey, getBirthDate } from '../residency-utils.js';
import { hasAgeGate, isAgeEligible, penaltyFreeSliceOf, penaltyBearingSliceOf,
  decimalAgeAt, unlocksAt as gateOpensAt } from '../account-rules/penalty-free-availability.js';
import { cashFloorOf } from '../account-rules/cash-floor.js';
import { isHeldToMaturity } from '../holdings/holding-utils.js';
import { POOL_ACCESS_MODE } from './liquidity-graph.js';
import { annuityDueFactor, socialSecurityPv } from '../spending/strategies/amortized-spending-reducer.js';
import { computeGuardrailPortfolioValue, usdToExpenseUnits } from '../spending/guardrail-portfolio-value.js';

const YEAR_MS = 365.25 * 24 * 3600 * 1000;

/**
 * DESIGN 97 §12.1 — a pool is not a balance.
 *
 * `FINDINGS.md` §6.3: the offset is `min(cash parked, outstanding debt)`, and the cap falls
 * on a schedule nobody authored — which is why its decay was invisible until it was plotted.
 * Nothing in the model expressed a pool that shrinks without anyone spending from it.
 *
 * So every pool carries BOTH numbers:
 *   - `balance`  — what is in it now;
 *   - `capacity` — the most it could hold, derived every period from live state.
 *
 * Capacity is **derived, never stored as truth**. The offset's ceiling is loan arithmetic and
 * has to stay so: a stored capacity drifts the moment the loan re-amortises (which it does —
 * see `offset-loan-reamortises-never-retires`).
 *
 * Two consequences downstream, both load-bearing:
 *   - a refill never fills a pool past its capacity, so the model cannot author the exact
 *     mistake the study warned against (pushing cash into a facility that suppresses no
 *     interest and earns nothing);
 *   - cover reporting reads CAPACITY, not balance.
 *
 * FX: every figure returned here is in the valuation BASE currency. A pool spanning an AUD
 * offset and a USD brokerage sleeve is the ordinary case, and a years-of-cover figure
 * computed on a mixed-currency sum means nothing.
 */

/**
 * The pool's live, value-weighted market return — Σ(mv × rate) / Σ mv over the claimed lots,
 * reading `state.effectiveGrowthRates` (the authored rate AFTER the period's shock
 * adjustment). Null when the pool holds no rated lots, which makes any gate reading it inert
 * rather than shut.
 *
 * ─── why this exists, and why a trailing high does not replace it ────────────
 *
 * `gate.sourceDrawdownUnder` measures the pool against its own peak BALANCE, and in a
 * DECUMULATION plan that conflates two different things: the market falling, and the
 * household spending the pool down. Measured on the reference plan, the growth pool sat 9–16 %
 * below its high in 2033–2040 — years in which the market had fully recovered — purely because
 * the spending had permanently removed capital from it. A 5 % gate therefore **latched shut
 * forever after the first crash**, which is not "harvest in up markets"; it is "never harvest
 * again".
 *
 * A live return has no such confound: a withdrawal does not change it.
 *
 * **Superseded in part (design 97 §20.14).** The confound above belongs to the SERIES, not to
 * the gate: `gate.drawdownBasis: 'INDEX'` measures the same threshold against the pool's
 * compounded return — a unit-value series no flow can move — and measured across 300 paired
 * paths it beats this return gate on median, win rate, left tail and interest paid. Read the
 * paragraph above as an argument against the trailing BALANCE, not against a drawdown gate.
 */
export function poolMarketReturn(state, pool) {
  const rates = state?.effectiveGrowthRates;
  if (!rates) return null;
  let weighted = 0, total = 0;
  for (const { key, sleeves } of pool.claims ?? []) {
    const account = state?.[key];
    for (const h of (account?.holdings ?? [])) {
      if (sleeves && !sleeves.includes(h?.allocation)) continue;
      const rate = rates[h?.rateKey];
      const mv   = h?.marketValue ?? 0;
      if (!Number.isFinite(rate) || !(mv > 0)) continue;
      weighted += mv * rate;
      total    += mv;
    }
  }
  return total > 0 ? weighted / total : null;
}

/**
 * DESIGN 124 — the market an EMPTY sleeve pool was in: the value-weighted return of the same
 * sleeves over every lot in the book (`accountKeys`, the accounts the graph claims), weighted
 * in the BASE currency because the book spans currencies.
 *
 * Why an empty pool needs one at all. A pool with no rated lots has no return of its own, so
 * `_returnIndices` stopped compounding its index and the drawdown froze at whatever it read
 * when the pool emptied — a gate stuck OPEN or SHUT for the rest of the run. Its gate still
 * matters after the pool is empty, because a SOURCE gate's veto floors the pool's class across
 * the whole HOUSEHOLD (`RebalanceToTargetReducer._applySourceVeto`). So once the pool has none
 * of the class, it measures the household's holdings of it: the veto and the measurement then
 * mean the same thing. While the pool holds anything it measures its own lots, exactly as before.
 *
 * Null when the book holds none of `sleeves` either — then there is truly no signal.
 *
 * @param {object} state
 * @param {string[]} sleeves      the ALLOCATION classes the pool's claims narrow to
 * @param {Iterable<string>} accountKeys
 * @param {string} baseCurrency
 */
export function householdSleeveReturn(state, sleeves, accountKeys, baseCurrency = 'USD') {
  const rates = state?.effectiveGrowthRates;
  if (!rates || !sleeves?.length) return null;
  let weighted = 0, total = 0;
  for (const key of accountKeys ?? []) {
    const account = state?.[key];
    if (!account || !Array.isArray(account.holdings)) continue;
    const ccy = currencyOf(account, baseCurrency);
    for (const h of account.holdings) {
      if (!sleeves.includes(h?.allocation)) continue;
      const rate = rates[h?.rateKey];
      const mv   = h?.marketValue ?? 0;
      if (!Number.isFinite(rate) || !(mv > 0)) continue;
      const v = toBaseCurrency(mv, ccy, baseCurrency, state);
      weighted += v * rate;
      total    += v;
    }
  }
  return total > 0 ? weighted / total : null;
}

/** Every account key a graph claims — the book (`PoolFlowReducer._bookBase` sums the same). */
export function graphAccountKeys(graph) {
  const out = new Set();
  for (const pool of graph?.pools ?? []) for (const c of pool.claims ?? []) if (c?.key) out.add(c.key);
  return out;
}

/**
 * The pool's market return and where it was measured: its own lots (`marketBasis` absent), or —
 * when it has no rated lots and narrows to sleeves — the household's lots in those sleeves
 * (`marketBasis: 'HOUSEHOLD'`). A whole-account pool (an offset, a savings account) names no
 * class to fall back to, and keeps reading no signal (§6 Q2).
 */
function marketOf(state, pool, ctx) {
  const own = poolMarketReturn(state, pool);
  if (own != null || !ctx?.bookKeys) return { marketReturn: own };
  const sleeves = [...new Set((pool.claims ?? []).flatMap(c => c.sleeves ?? []))];
  const hh = householdSleeveReturn(state, sleeves, ctx.bookKeys, ctx.baseCurrency);
  return hh == null ? { marketReturn: null } : { marketReturn: hh, marketBasis: 'HOUSEHOLD' };
}

/** Σ market value of the lots of `account` inside `sleeves` (null ⇒ every lot). */
function holdingsValue(account, sleeves) {
  const holdings = account?.holdings;
  if (!Array.isArray(holdings) || holdings.length === 0) return null;
  let total = 0;
  for (const h of holdings) {
    if (sleeves && !sleeves.includes(h?.allocation)) continue;
    total += h?.marketValue ?? 0;
  }
  return total;
}

/**
 * The value one claim contributes, in the claimed account's OWN currency.
 *
 * Holdings are the authority when the account has any — that is what the disposal primitive
 * actually consumes, and a sleeve-narrowed claim has no other reading. `balance` is the
 * authority for cash-like accounts (savings, offset), which hold no lots. The two can
 * disagree on a brokerage (`holdings-balance-desync`); the pool follows what a draw would
 * really find.
 *
 * EXPORTED for design 110 §4.2 item 2 — the graph editor's "what this claim holds today"
 * readout. It is exported rather than reimplemented because a second reading of "what a claim
 * is worth" is exactly the two-derivations failure §17.2 forbids, and because the sleeve rule
 * on line 111 is the non-obvious half: a sleeve-narrowed claim on an account with no lots
 * holds NOTHING, and a reader who guessed would have written `balance`.
 *
 * It reads only `account.holdings[].{allocation,marketValue}` and `account.balance`, so a
 * caller may pass a narrowed projection of an account rather than the live record — which is
 * what `accountsProvider` does. It returns the account's OWN currency and never converts;
 * every caller owns that decision (the editor's answer is to report per claim and not sum).
 */
export function claimValueNative(account, sleeves) {
  const fromHoldings = holdingsValue(account, sleeves);
  if (fromHoldings != null) return fromHoldings;
  if (sleeves) return 0;      // a sleeve-narrowed claim on an account with no lots holds nothing
  return Math.max(0, account?.balance ?? 0);
}

/**
 * DESIGN 97 §24.3 — how much of one claim a PENALTY-FREE draw would really find, and when the
 * rest of it opens. Both in the claimed account's OWN currency; the caller converts.
 *
 * The gate and the amount come from `account-rules/penalty-free-availability.js`, which is the
 * same authority `AccountService`'s Phase 1 walk uses (§24.2). That is the whole point of the
 * section: §24.1 measured the alternative — `net-liquidity.js#isAccessible`, which reads
 * `allowsEarlyWithdrawal` ahead of the age — and it calls the entire under-age US wrapper book
 * reachable, so a cover figure built on it would have been today's `balance` under a new name.
 *
 * Three things this has to get right that the account-level form does not:
 *
 * 1. **The base is the CLAIM, not the balance.** `penaltyFreeSliceOf` takes the claim value so
 *    that `accessible <= balance` holds by construction and `locked` cannot go negative. A
 *    sleeve-narrowed claim is a brokerage by construction (§22.6 — `normalizeClaims` refuses
 *    the narrowing on anything else), and a brokerage has no gate, so the narrowed case falls
 *    out as "all of it" without a special branch.
 * 2. **The owner is the ACCOUNT's owner.** A pool claiming a spouse's wrapper is ordinary
 *    authoring, and resolving it against the primary's birth date is a silent decade of error
 *    in either direction. This mirrors `eligibleOf` (`account-service.js:1036`).
 * 3. **An unresolvable owner falls back to the PRIMARY, exactly as the walk does.** §24.2 Q1
 *    worried about the opposite — the extracted predicate inherits `isWithdrawalEligible`'s
 *    coercion, under which a *null* birth date reads as eligible on a gated account — and
 *    proposed locking any claim whose owner could not be resolved. That is the wrong fix, and
 *    `eligibleOf` (`account-service.js:1043`) says why: it resolves an absent `ownerId`, and an
 *    `ownerId` naming nobody, to the SAME fallback — the birth date of the person driving the
 *    draw. So locking here would not have been conservative, it would have been a second
 *    divergence from the walk, in the direction of under-reporting, on exactly the metric this
 *    section exists to make agree. Mirror the walk; lock only when there is no birth date on
 *    the plan at all, which is the case the coercion would otherwise open.
 */
function ownerBirthDate(state, account) {
  return getBirthDate(state, account?.ownerId) ?? getBirthDate(state, primaryPersonKey(state));
}

/** The owner's state record, resolved as `ownerBirthDate` resolves the date. */
function ownerRecord(state, account) {
  return state.people?.[account?.ownerId] ?? state.people?.[primaryPersonKey(state)] ?? null;
}

/**
 * Issue #896 — the part of a claim a flow's draw refuses to take, in the account's own currency:
 * a cash account's minimum balance (`cashFloorOf`), and any bond held to maturity (#886). The
 * draw (`AccountService._drawPenaltyFree`) keeps both back, so a flow planned against the
 * whole claim promised money that never arrived.
 */
function claimKeptBack(state, account, sleeves) {
  let kept = cashFloorOf(account);
  for (const h of account.holdings ?? []) {
    if (h?.holdToMaturity !== true || (sleeves && !sleeves.includes(h.allocation))) continue;
    if (isHeldToMaturity(h, state?.securities ?? null)) kept += h.marketValue ?? 0;
  }
  return kept;
}

function claimAccess(state, account, sleeves, value, asOf, accessMode) {
  if (!hasAgeGate(account)) return { accessible: value, opensAt: null };

  const birthDate = ownerBirthDate(state, account);
  // Nobody to ask about, or no date to ask on ⇒ unprovable ⇒ locked. See (3) above.
  if (birthDate == null || asOf == null) return { accessible: 0, opensAt: null };

  const eligible = isAgeEligible(account, birthDate, asOf, ownerRecord(state, account));
  let accessible = penaltyFreeSliceOf(account, eligible, value);

  // §24.5 — an ALLOW_PENALTY pool may be raided early, so its cover counts the penalised
  // slice too, NET of the penalty. The same switch decides whether Phase 2 may actually draw
  // these claims (`compileToDrawdownSequence` stamps `allowPenalty` on the entry), which is
  // what keeps the number and the draw the same statement rather than two.
  if (accessMode === POOL_ACCESS_MODE.ALLOW_PENALTY) {
    accessible += penaltyBearingSliceOf(account, eligible, value, decimalAgeAt(birthDate, asOf));
  }

  return {
    accessible,
    // Reported under BOTH modes, and it means the same thing in each: the instant this claim
    // stops being gated. Under ALLOW_PENALTY the gate no longer decides whether the money can
    // be reached, only what it COSTS — so the date is when the penalty slice stops being a
    // penalty, which is exactly the `locked` figure beside it becoming zero.
    opensAt: eligible ? null : gateOpensAt(account, birthDate, ownerRecord(state, account)),
  };
}

/**
 * The loan a given offset account reduces, or null.
 *
 * The join is property-keyed and mirrors `offsetBalanceForLoan` in the opposite direction:
 * an offset links to a PROPERTY (`offsetsPropertyKey`), a loan links to the same property
 * (`linkedPropertyKey`). Same-currency only, for the reason that function gives — a
 * misconfigured cross-currency link must not suppress principal 1:1 ignoring FX.
 */
export function loanForOffset(state, offset) {
  const propKey = offset?.offsetsPropertyKey;
  if (!propKey || !state) return null;
  const ccy = offset?.currency?.code ?? offset?.currency ?? null;
  for (const v of Object.values(state)) {
    if (v && typeof v === 'object' && v.type === 'loan'
        && v.linkedPropertyKey === propKey
        && (ccy == null || (v.currency?.code ?? v.currency) === ccy)) {
      return v;
    }
  }
  return null;
}

/**
 * Every loan a given offset account can reduce RIGHT NOW (design 113 §5, §8): the loans on
 * its property, same currency, less any inside a fixed window that allows no offset. A
 * split has two; a fixed part that does not take offset would otherwise count as headroom
 * that earns nothing.
 */
export function loansForOffset(state, offset) {
  const propKey = offset?.offsetsPropertyKey;
  if (!propKey || !state) return [];
  const ccy = offset?.currency?.code ?? offset?.currency ?? null;
  return findLoansForProperty(state, propKey).filter(l =>
    (ccy == null || (l.currency?.code ?? l.currency) === ccy)
    && offsetApplies(l, loanClock(state, l)));
}

/**
 * The household's annual spend in base currency — the same reading `RebalanceToTargetReducer`
 * takes, deliberately: a years-of-spend TARGET and a years-of-spend COVER figure that read
 * different spend lines would silently disagree about what "4 years" means.
 *
 * `state.monthlyExpenses` is inflated every year by `InflationAdjustReducer`, which is the
 * whole point of a target expressed in years — the reserve grows with the spend line rather
 * than with the book.
 */
export function annualSpendBase(state, { expensesCurrency = 'RESIDENCE', baseCurrency = 'USD' } = {}) {
  const monthly = Number(state?.monthlyExpenses);
  if (!Number.isFinite(monthly) || monthly <= 0) return 0;
  const ccy = (expensesCurrency === 'RESIDENCE') ? baseCurrency : expensesCurrency;
  return toBaseCurrency(monthly * 12, ccy, baseCurrency, state);
}

/**
 * Design 151 §4.3 — the annual ESSENTIAL slice in base currency, converted exactly as
 * `annualSpendBase` converts the whole line (the slice is a price in the same units). Zero
 * when the plan states no essential slice, which makes an ESSENTIAL cover unmeasurable.
 */
export function annualEssentialBase(state, { expensesCurrency = 'RESIDENCE', baseCurrency = 'USD' } = {}) {
  const monthly = Number(state?.expenses?.essential);
  if (!Number.isFinite(monthly) || monthly <= 0) return 0;
  const ccy = (expensesCurrency === 'RESIDENCE') ? baseCurrency : expensesCurrency;
  return toBaseCurrency(monthly * 12, ccy, baseCurrency, state);
}

/**
 * The spend line a YEARS_OF_SPEND spec reads (design 97 §12.2).
 *
 * `LIVE` is what §9 built and measured and stays the default. `TRAILING` is
 * `FINDINGS.md` §6.1's second-order concern made authorable: a guardrail strategy that cuts
 * spending in a bad year would otherwise shrink the reserve at the moment it is needed. The
 * trailing series is kept on pool state (`spendHistory`) rather than recomputed, because a
 * window that predates the run's start is not knowable from the journal.
 */
/**
 * Design 151 §15 (F3) — a years-of-spend size never holds more years than the plan has left.
 * A paycheck that funds a year on the last July of a plan ending in January leaves half of it
 * unspent at the horizon. Applies only where the context knows the horizon, which today is a
 * graph with an AMORTIZED_YEARS target (the die-with-zero plans); everywhere else `years`
 * passes through unchanged and no golden moves.
 */
function yearsToHorizon(years, ctx) {
  if (!Number.isFinite(ctx?.horizonMs) || !Number.isFinite(ctx?.asOf)) return years;
  return Math.min(years, Math.max(0, (ctx.horizonMs - ctx.asOf) / YEAR_MS));
}

function spendForSpec(spec, ctx, poolState) {
  if (spec?.spendBasis === POOL_SPEND_BASIS.ESSENTIAL) return ctx.annualEssential ?? 0;
  if (spec?.spendBasis !== POOL_SPEND_BASIS.TRAILING) return ctx.annualSpend;
  const hist = poolState?.spendHistory;
  if (!Array.isArray(hist) || hist.length === 0) return ctx.annualSpend;
  const n = Math.min(hist.length, Math.round(spec.trailingYears ?? 3));
  const window = hist.slice(-n);
  return window.reduce((s, v) => s + v, 0) / window.length;
}

/**
 * A target's `maxFraction` cap: at most that share of the book PERCENT reads (`ctx.bookBase`,
 * the pools' own book). Applied to the RESOLVED figure, so a years target, an amount and a
 * remainder are capped the same way, and a `POOL_TARGET` factor scales the ask, not the cap.
 */
function capToBook(v, spec, ctx) {
  if (spec?.maxFraction == null || !Number.isFinite(v)) return v;
  return Math.min(v, spec.maxFraction * (ctx.bookBase ?? 0));
}

/**
 * Design 135 §3.1 — the cumulative CPI level a `REAL_AMOUNT` size is scaled by: the spec's own
 * `priceIndex` country, else the valuation base currency's. Read from `ctx.priceLevels`, which
 * `poolContext` fills live each evaluation; a hand-built context without it reads 1 (sim-start
 * money), which is the right answer at the start of a run and a visible one after it.
 */
export function priceLevelFor(spec, ctx) {
  const cc = spec?.priceIndex ?? (ctx?.baseCurrency === 'AUD' ? 'AU' : 'US');
  const level = ctx?.priceLevels?.[cc];
  return Number.isFinite(level) && level > 0 ? level : 1;
}

/** Resolve a `{ mode, value }` size spec to a base-currency figure. */
function resolveSize(spec, ctx, poolState) {
  return capToBook(resolveSizeUncapped(spec, ctx, poolState), spec, ctx);
}

function resolveSizeUncapped(spec, ctx, poolState) {
  if (!spec) return null;
  // Design 107 §15.3 — a size that applies only while resident in one country resolves to
  // ZERO elsewhere, not to null. The distinction is load-bearing: null means "this pool sizes
  // nothing" and leaves the rebalancer and the remainder pass alone, whereas 0 is a real
  // target that says "hold nothing here" — which is what makes an edge OUT of the float
  // (the sweep, §5.3 leg 0) see a pool with no demand of its own, and an edge IN ask for
  // nothing.
  if (spec.whenResident != null && ctx.residency !== spec.whenResident) return 0;
  switch (spec.mode) {
    case POOL_TARGET_MODE.YEARS_OF_SPEND: return yearsToHorizon(spec.value, ctx) * spendForSpec(spec, ctx, poolState);
    case POOL_TARGET_MODE.PERCENT:        return spec.value * (ctx.bookBase ?? 0);
    case POOL_TARGET_MODE.AMOUNT:         return spec.value;
    // Design 135 §3.1. A residual (`after`) is resolved by the second pass, like §12.2b.
    case POOL_TARGET_MODE.REAL_AMOUNT:
      return Array.isArray(spec.after) ? null : spec.value * priceLevelFor(spec, ctx);
    // YEARS_OF_SPEND_REMAINDER needs the OTHER pools' figures, which do not exist yet on this
    // per-pool pass. Left null here and filled by `resolveRemainderTargets` below; null is the
    // honest intermediate, and the rebalancer already reads a null target as "this pool sizes
    // nothing" rather than "size it to zero" (rebalance-to-target-reducer.js:365).
    default:                              return null;
  }
}

/**
 * Second pass: resolve every `YEARS_OF_SPEND_REMAINDER` target against the first pass.
 *
 * Design 97 §12.2b. A remainder pool holds whatever of an AGGREGATE cover target the pools it
 * names do not already provide, so it cannot be resolved until they are — which is why this is
 * a pass over `allPoolMetrics`' output rather than another case in `resolveSize`.
 *
 * **An UNCAPPED pool contributes its `target` when it has one, its balance when it does not.
 * A CAPPED pool always contributes its `utilised` cover.**
 *
 * The first half is the claim/cover distinction: a target is what the refill flows keep true,
 * so a cash pool sitting under it between refills must not move this target — reacting would
 * start a rebalance to fix what an edge is already fixing.
 *
 * The second half is why a capped pool is different, and it took the reference plan to show it.
 * A pool with a real ceiling cannot promise its target: the ceiling is not something a flow can
 * lift. An offset that should "hold as much as possible" is nonetheless authored WITH a target
 * — a `toTarget` edge into a pool with none is rejected at config time, since it would move
 * nothing every period — so its target is a number far above what it can hold, and counting it
 * would peg this remainder at zero forever.
 *
 * Its CAPACITY is no better, which is the part that is not obvious. On the reference plan the
 * offset reached a year with balance 0 and capacity ~$149k: the loan was still outstanding, so
 * the room existed, but the `growth → offset` refill was gated shut because the growth pool sat
 * 34% below its high. Crediting that room as cover under-provisioned the bond pool by the full
 * amount PRECISELY IN A DOWN MARKET — inverted from what a reserve is for. An empty pool is not
 * cover, however much room it has. So a capped pool counts `utilised` = min(balance, capacity),
 * the same figure §12.1 already defines as the cover this feature reports.
 *
 * Chains were rejected at config time, so one pass is enough and the order cannot matter.
 *
 * @param {object} out   - `allPoolMetrics` output, keyed by pool id; MUTATED in place
 * @param {Array}  pools - the graph's normalized pools
 * @param {object} ctx   - the metrics context (for the spend line)
 */
function resolveRemainderTargets(out, pools, ctx) {
  for (const pool of pools) {
    const spec = pool.target;
    if (!isRemainderTarget(spec)) continue;
    const m = out[pool.id];
    if (!m) continue;
    if (spec.mode === POOL_TARGET_MODE.REAL_AMOUNT
        && spec.whenResident != null && ctx.residency !== spec.whenResident) {
      m.target = 0;
      m.shortfall = 0;
      continue;
    }
    const aggregate = spec.mode === POOL_TARGET_MODE.REAL_AMOUNT
      ? spec.value * priceLevelFor(spec, ctx)
      : spec.value * spendForSpec(spec, ctx, m);
    let covered = 0;
    for (const ref of spec.after) {
      const r = out[ref];
      if (!r) continue;                       // validated at config time; defensive here
      // `capped` distinguishes a REAL ceiling (OFFSET_CAP / AMOUNT / YEARS_OF_SPEND) from
      // `capacity` being the balance restated, and `poolMetrics` already records which.
      // Design 135 §5 — a REAL_AMOUNT residual counts what the referenced pool HOLDS. Its
      // referenced pool is a ladder whose refill can be gated shut for years (a real-yield
      // gate); its target is then a claim nothing is keeping true, and counting it would size
      // the "instead" pool at zero for exactly the years it exists for.
      covered += spec.mode === POOL_TARGET_MODE.REAL_AMOUNT
        ? (r.capped ? (r.utilised ?? 0) : (r.balance ?? 0))
        : r.capped
          ? (r.utilised ?? 0)
          : (Number.isFinite(r.target) ? r.target : (r.balance ?? 0));
    }
    m.target    = capToBook(Math.max(0, aggregate - covered), spec, ctx);
    // Everything downstream of `target` on this record was computed with it null, so the two
    // would disagree — and `shortfall` is what a `toTarget` refill moves. Recomputed, not
    // patched, so there is one expression of each.
    m.shortfall = Math.max(0, m.target - m.balance);
    m.yearsOfCoverTarget = ctx.annualSpend > 0 ? m.target / ctx.annualSpend : null;
  }
}

/**
 * Metrics for one pool, all in base currency.
 *
 * @returns {{id, balance, capacity, target, floor, headroom, shortfall, yearsOfCover}}
 */
export function poolMetrics(state, pool, ctx) {
  let balance    = 0;
  let accessible = 0;
  let drawable   = 0;             // #896 — `accessible`, less what a flow's draw keeps back
  let opensAt    = null;          // §24.3 — the EARLIEST gate still shut, over the claims
  let offsetCap  = 0;
  let hasOffsetCap = pool.capacity?.mode === POOL_CAPACITY_MODE.OFFSET_CAP;

  for (const { key, sleeves } of pool.claims) {
    const account = state?.[key];
    if (!account || typeof account !== 'object') continue;
    const fx     = (v) => toBaseCurrency(v, currencyOf(account, ctx.baseCurrency), ctx.baseCurrency, state);
    const native = claimValueNative(account, sleeves);
    balance += fx(native);

    // §24.3 — what a Phase 1 draw would find in this claim, and when the rest of it opens.
    const access = claimAccess(state, account, sleeves, native, ctx.asOf, pool.access?.mode);
    accessible += fx(access.accessible);
    drawable   += fx(Math.max(0, access.accessible - claimKeptBack(state, account, sleeves)));
    if (access.opensAt && (opensAt == null || access.opensAt < opensAt)) opensAt = access.opensAt;

    if (hasOffsetCap) {
      // The CEILING is what is OWED. Cash above the debt suppresses no interest and earns
      // nothing, so it is money sitting in the wrong place — but that is a statement about
      // the balance being too big, not about the ceiling being small.
      //
      // Design 97 §12.1 wrote this as `min(balance, loan)` and §20 found what that does: a
      // ceiling that is never above the balance makes `headroom` identically zero, in BOTH
      // regimes, so **no flow can ever refill an offset pool** — least of all a drained one,
      // which is the only time a refill is wanted. It is the exact failure the BALANCE branch
      // below carries a warning about, one branch down and shipped.
      //
      // `min(balance, loan)` is still the right number for "how much of this pool is doing
      // work"; it is reported as `utilised`, which is what the cover reporting wants.
      for (const loan of loansForOffset(state, account)) {
        offsetCap += fx(Math.max(0, loan.balance ?? 0));
      }
    }
  }

  const poolState = state?.liquidityPools?.[pool.id];
  const target    = resolveSize(pool.target, ctx, poolState);
  const floor     = resolveSize(pool.floor,  ctx, poolState) ?? 0;

  let capacity;
  switch (pool.capacity?.mode) {
    case POOL_CAPACITY_MODE.OFFSET_CAP:     capacity = offsetCap; break;
    case POOL_CAPACITY_MODE.AMOUNT:         capacity = pool.capacity.value; break;
    case POOL_CAPACITY_MODE.YEARS_OF_SPEND: capacity = pool.capacity.value * spendForSpec(pool.capacity, ctx, poolState); break;
    default:                                capacity = balance; break;   // BALANCE: no ceiling of its own
  }

  // BALANCE mode means "this pool has no ceiling of its own", NOT "its ceiling is what it
  // currently holds". Conflating the two makes `headroom` identically zero and no refill can
  // ever fire — the failure is silent, because a pool at its stated capacity looks correct.
  const capped = pool.capacity?.mode != null && pool.capacity.mode !== POOL_CAPACITY_MODE.BALANCE;

  return {
    id:        pool.id,
    balance,
    // §24.3 — what the pool HOLDS, and what a penalty-free draw could reach of it today.
    //
    // `balance` keeps its meaning exactly, so nothing already reading the cube changes
    // meaning and a pool with no gated claim reports `accessible === balance` and
    // `locked === 0`. The pair only says something where a claim is gated.
    //
    // `locked` is DERIVED, never summed separately: two accumulators over the same claims
    // can disagree by a rounding step, and a `locked` that is 1e-9 negative is a number a
    // panel will render as `-0.00`.
    accessible,
    locked:    Math.max(0, balance - accessible),
    // The earliest instant any still-shut claim opens, or null when nothing is gated. A DATE
    // rather than a duration: the panel says when, and a duration would have to be recomputed
    // against a "now" the cube does not carry.
    unlocksAt: opensAt ? opensAt.toISOString() : null,
    capacity,
    // What the pool is actually doing, as distinct from what it could hold. For an offset
    // this is `min(parked, owed)` — design 97 §12.1's figure, in the field that means it —
    // and for every other capacity mode it is the balance, clamped at the ceiling.
    utilised:  capped ? Math.min(balance, capacity) : balance,
    // Whether `capacity` is a REAL ceiling or just the balance restated. §12.2b's remainder
    // clamp needs the distinction, and re-deriving it from the pool spec at the read site is
    // how the two come to disagree.
    capped,
    target,
    floor,
    // What may still be ADDED (never past a real ceiling) and what is still WANTED.
    //
    // Both read BALANCE, deliberately, and §24.3 is where the line is drawn: **cover is about
    // what can be SPENT; sizing is about what is HELD.** A ceiling is a statement about room —
    // an offset's capacity is what is owed, and a locked wrapper does not make the debt
    // smaller — and a target is what the pool should hold, so sizing it against `accessible`
    // would make a wrapper pool demand refills every period until its gate opened. That is a
    // rebalance loop, not an honest reserve.
    headroom:  capped ? Math.max(0, capacity - balance) : Infinity,
    shortfall: target != null ? Math.max(0, target - balance) : 0,
    // What may be TAKEN OUT without breaching the pool's own floor — §24.3: ACCESSIBLE, not
    // balance. This is what sizes a flow's `givable`, and an edge sourced from a wrapper pool
    // was previously sized against money Phase 1 cannot reach, so the refill quietly did less
    // than it said (the scoped draw's shortfall is discarded by `PoolFlowApplyReducer`).
    //
    // #896 — and never more than the draw will take. The pool's floor and the accounts' minimum
    // balances are two limits on the same money, so the tighter one binds; they do not add.
    // `accessible` and the cover figure keep the minimum balance: a payment the drawdown chain
    // cannot fund does go out of it (`cash-floor.js` rule 2), so it is cover, but no flow moves
    // it. The cross-border fee is not planned for: it falls once per transfer, only when the
    // border is crossed, and a standby source makes it up (#892).
    available: Math.max(0, Math.min(drawable, accessible - floor)),
    // Design 124 — an empty sleeve pool measures the household's holdings of its sleeves, and
    // says so (`marketBasis`), rather than reading no signal and freezing its gate's index.
    ...marketOf(state, pool, ctx),
    // The reserve the pool HOLDS, and the reserve it was ASKED to hold, in the same unit.
    // Two numbers because they answer different questions and routinely disagree by years:
    // `yearsOfCover` is what a bad decade can actually be paid out of, and
    // `yearsOfCoverTarget` is what the author wrote. A panel showing only the first says a
    // plan is short without saying whether it is short of its own policy or short because
    // the policy asked for little; a panel showing only the second describes an intention.
    // Null spend gives null rather than zero — an unmeasurable cover is not an absent one.
    //
    // A remainder target is not resolved yet at this point (it reads the other pools), so
    // `resolveRemainderTargets` recomputes this the same way it recomputes `shortfall`.
    // §24.3 — ACCESSIBLE, not balance. This is the feature's headline number: cover is what a
    // bad decade can actually be paid out of, and a locked wrapper pays for none of it. §9.3(a)
    // measured the mirror image of this defect as a cover figure of 0.0 years in every year,
    // and it was invisible until it was plotted.
    yearsOfCover:       ctx.annualSpend > 0 ? accessible / ctx.annualSpend : null,
    yearsOfCoverTarget: (ctx.annualSpend > 0 && target != null) ? target / ctx.annualSpend : null,
  };
}

/** Metrics for every pool, keyed by id. */
export function allPoolMetrics(state, graph, ctx) {
  const out = {};
  const pools = graph?.pools ?? [];
  // The book an empty pool falls back to (design 124). The flow reducer passes the graph it is
  // running; a panel that builds its own context gets the same set from the graph here.
  const c = ctx?.bookKeys ? ctx : { ...ctx, bookKeys: graphAccountKeys(graph) };
  for (const pool of pools) out[pool.id] = poolMetrics(state, pool, c);
  // §12.2b — remainder targets read the pass above, so they resolve after all of it.
  resolveRemainderTargets(out, pools, ctx);
  resolveAmortizedTargets(out, pools, ctx, state);
  return out;
}

/**
 * Design 151 §4.2 — second pass for `AMORTIZED_YEARS` targets: M years of the annuity that
 * runs the `over` pools plus this pool to zero at the horizon.
 *
 * Reads BALANCE, not `accessible`: a target is what a pool should HOLD (§24.3's line), and the
 * equity it amortizes is the household's whether or not a wrapper gate is open yet. Past the
 * horizon the target is zero; with no horizon in the context (a hand-built one) it stays null,
 * which every consumer already reads as "this pool sizes nothing".
 *
 * @param {object} out   - `allPoolMetrics` output, keyed by pool id; MUTATED in place
 * @param {Array}  pools - the graph's normalized pools
 * @param {object} ctx   - the metrics context (`horizonMs`, `asOf`)
 */
function resolveAmortizedTargets(out, pools, ctx, state) {
  for (const pool of pools) {
    const spec = pool.target;
    if (spec?.mode !== POOL_TARGET_MODE.AMORTIZED_YEARS) continue;
    const m = out[pool.id];
    if (!m) continue;
    if (spec.whenResident != null && ctx.residency !== spec.whenResident) {
      m.target = 0;
    } else if (!Number.isFinite(ctx.horizonMs) || !Number.isFinite(ctx.asOf)) {
      continue;
    } else {
      const years = (ctx.horizonMs - ctx.asOf) / YEAR_MS;
      if (!(years > 0)) {
        m.target = 0;
      } else {
        const annual = spec.basis === AMORTIZED_BASIS.PLAN
          ? planDiscretionaryBase(state, pool, ctx, years, spec.realRate)
          : poolsAnnual(out, m, spec, years);
        m.target = capToBook(Math.min(spec.value, years) * annual, spec, ctx);
      }
    }
    m.shortfall = Math.max(0, m.target - m.balance);
    m.yearsOfCoverTarget = ctx.annualSpend > 0 ? m.target / ctx.annualSpend : null;
  }
}

/** The POOLS basis: this pool and the `over` pools, amortized. Base currency, per year. */
function poolsAnnual(out, m, spec, years) {
  let resources = m.balance;
  for (const ref of spec.over) resources += out[ref]?.balance ?? 0;
  return Math.max(0, resources) / annuityDueFactor(spec.realRate, years);
}

/**
 * Design 151 §14 — the PLAN basis: the AMORTIZED spending rule's annual level, less the
 * essential slice, in base currency per year.
 *
 * The resources are the AMORTIZED rule's own (every drawdown-priority account, plus the PV of
 * Social Security still to come), summed in USD and converted to expense units exactly as it
 * converts them, plus this pool's claims on any account that sum leaves out (a bucket account
 * with no drawdown priority). The essential slice is subtracted in expense units, where it is
 * stated, and the remainder converted back. The floor is therefore paid out of the same
 * resources once, not twice.
 */
function planDiscretionaryBase(state, pool, ctx, years, r) {
  const portfolioUsd = computeGuardrailPortfolioValue(state, 'USD');
  let ownUsd = 0;
  for (const c of pool.claims ?? []) {
    const acct = state[c.key];
    if (!acct || acct.drawdownPriority != null) continue;       // already in the portfolio
    ownUsd += toBaseCurrency(claimValueNative(acct, c.sleeves ?? null), currencyOf(acct, 'USD'), 'USD', state);
  }
  const ssPv = socialSecurityPv(state, ctx.asOf, years, r);
  const resourcesUsd = portfolioUsd + ownUsd + ssPv;
  const unitsPerUsd = usdToExpenseUnits(1, state, ctx.expensesCurrency);
  if (!(unitsPerUsd > 0)) return 0;
  const annualUnits = usdToExpenseUnits(Math.max(0, resourcesUsd), state, ctx.expensesCurrency) / annuityDueFactor(r, years);
  const essentialUnits = 12 * (Number(state?.expenses?.essential) || 0);
  const discUsd = Math.max(0, annualUnits - essentialUnits) / unitsPerUsd;
  return toBaseCurrency(discUsd, 'USD', ctx.baseCurrency, state);
}

/**
 * The context the metrics read. Built once per period by the flow reducer and reused, so a
 * period's gates, triggers and telemetry all see ONE spend line and ONE book.
 */
export function poolContext(state, { expensesCurrency = 'RESIDENCE', baseCurrency = 'USD', bookBase = 0,
  asOf = null, horizonMs = null } = {}) {
  return {
    // Design 151 §4.2 — the instant an AMORTIZED_YEARS target runs its pools to zero (the
    // plan end). Null leaves such a target unresolved.
    horizonMs,
    baseCurrency,
    expensesCurrency,
    bookBase,
    // §24.3 — the instant the age gates are asked about. Passed by the flow reducer, which
    // already resolves the period's instant (including the paycheck nuance) and must not
    // resolve it a second way here. Falling back to the live period start means a caller that
    // does not pass one — a panel, a test — still gets the run's own date rather than
    // `Date.now()`, which on a projection decades out is not a small error but a wrong answer.
    // Null only on a hand-built state with no period, where §24.3 reads a gated claim as
    // locked rather than guessing.
    asOf: asOf ?? (state?.currentPeriods?.US?.startMs ?? state?.currentPeriods?.AU?.startMs ?? null),
    annualSpend: annualSpendBase(state, { expensesCurrency, baseCurrency }),
    // Design 151 §4.3 — the essential slice alone, in the same units (`spendBasis: ESSENTIAL`).
    annualEssential: annualEssentialBase(state, { expensesCurrency, baseCurrency }),
    // Read LIVE, every evaluation, and off the same person the spending path resolves its
    // transaction account from (`MonthlyExpensesHandler`). A residency captured at build time
    // would be the starting residency for the whole run — the exact shape of defect this repo
    // has already paid for once (`config-field-in-state-is-not-read`).
    residency: getResidency(state, primaryPersonKey(state)),
    // Design 135 §3.1 — read live for `REAL_AMOUNT` sizes. The CPI accumulator (what an
    // inflation-linked bond indexes to), else the expense-inflation accumulator.
    priceLevels: {
      US: state?.cpiAccumulator?.US ?? state?.inflationAccumulator?.US ?? 1,
      AU: state?.cpiAccumulator?.AU ?? state?.inflationAccumulator?.AU ?? 1,
    },
  };
}

/**
 * The ALLOCATION classes a spending reserve is made of. GOLD and EQUITY are deliberately
 * out: the question this answers is "how long could I spend without selling equity", and a
 * volatile sleeve cannot answer it however liquid it is.
 */
export const RESERVE_CLASSES = Object.freeze(['CASH', 'BOND']);

/** Account types whose whole balance IS cash — the only ones counted without lots. */
const RESERVE_CASH_TYPES = new Set([ACCOUNT_TYPE.CHECKING, ACCOUNT_TYPE.SAVINGS, ACCOUNT_TYPE.OFFSET]);

/**
 * What one account contributes to the household reserve, in its OWN currency.
 *
 * Mirrors `claimValueNative`'s holdings-first rule and adds the class filter, with one
 * deliberate asymmetry: an account with no lots counts only when it is CASH-LIKE. A wrapper
 * carrying a balance and no holdings has no allocation to read, and counting it whole would
 * report a 401(k) as a bond reserve.
 */
function reserveValueNative(account) {
  const fromHoldings = holdingsValue(account, RESERVE_CLASSES);
  if (fromHoldings != null) return fromHoldings;
  return RESERVE_CASH_TYPES.has(account?.type) ? Math.max(0, account?.balance ?? 0) : 0;
}

/**
 * DESIGN 97 §22.3 (extended) — the household's spending reserve, across the WHOLE book.
 *
 * The pool cube answers "what is in the pools". On a plan whose taxable accounts drain, that
 * stops being the same question as "how long can I spend without selling equity": the graph's
 * bond target is a portfolio-wide MIX weight, so the located planner puts the reserve wherever
 * there is room — and once that is a wrapper, no pool claims it and every pool reports zero.
 * Measured on the reference plan: the cube fell 4.8 -> 0.0 years between 2040 and 2055 while
 * the real accessible reserve never left the 4.9-5.4 year band.
 *
 * That gap is not closable by authoring. `liquidity-graph.js` refuses a sleeve narrowing on
 * any non-BROKERAGE account (§22.6) and `isPortfolioPool` requires every claim to be a
 * brokerage, so a pool cannot be both "the bond sleeve of my super" and an endpoint of a
 * REBALANCE edge. Hence a household-level figure alongside the per-pool ones, rather than a
 * pool that cannot exist.
 *
 * ─── the age gate: an AMOUNT, off the same authority the draw uses (§24.4) ───────
 *
 * This line used to ask `isDrawdownAccessible` — a per-ACCOUNT boolean — and carried that
 * authority's coarseness as a documented caveat. §24.1 measured the caveat and it was larger
 * than it read: all three US wrapper classes default `allowsEarlyWithdrawal: true`, and
 * `isAccessible` believes the flag ahead of the age, so the whole under-age US wrapper book
 * counted as reserve while a Phase 1 draw would find only a Roth's `contributionBasis`.
 * Overstating the household's spendable reserve is the one direction this metric must not err
 * in — it is the number that answers "how long could I spend without selling equity".
 *
 * So it now takes the amount from `account-rules/penalty-free-availability.js`, the same
 * authority `AccountService`'s Phase 1 walk and the per-pool figures above use (§24.2). The
 * `drawdownPriority == null` exclusion is KEPT and is a separate, correct rule: money the
 * drawdown chain will not touch cannot fund a year of spending however open its gate.
 *
 * **`computeNetLiquidity` is deliberately NOT changed with it** (§24.4). It is the control
 * metric the MPC and the optimiser steer (design 88 §5); moving it is a design-88 decision
 * with a measured effect on every controller arm, not a side effect of a pools change. The two
 * therefore now differ on an under-age wrapper, which is a known and filed divergence rather
 * than the unnoticed one §24.1 found.
 *
 * @param {object}    state
 * @param {object}    ctx    `poolContext` output — supplies `annualSpend` and `baseCurrency`
 * @param {Date|null} date   the period instant, for the age gates
 * @returns {{accessible: number, locked: number, yearsOfCover: number|null}}
 */
export function householdReserve(state, ctx, date = null) {
  let accessible = 0;
  let locked     = 0;
  const asOf = date ?? ctx?.asOf ?? null;
  for (const account of Object.values(state ?? {})) {
    if (!account || typeof account !== 'object') continue;
    if (typeof account.balance !== 'number') continue;      // not an account-shaped entry
    const native = reserveValueNative(account);
    if (!(native > 0)) continue;
    const fx   = (v) => toBaseCurrency(v, currencyOf(account, ctx.baseCurrency), ctx.baseCurrency, state);
    const base = fx(native);
    // Opted OUT of the drawdown chain ⇒ none of it is reserve, whatever its gate says.
    if (account.drawdownPriority == null) { locked += base; continue; }
    // The RESERVE slice is the base, not the balance — `reserveValueNative` has already
    // narrowed to CASH+BOND — so `accessible` cannot exceed it and `locked` cannot go
    // negative. Same rule, two bases (§24.2 `penaltyFreeSliceOf`).
    // No pool, so no `access` policy: the household reserve is a PENALTY_FREE reading by
    // construction. A reserve that costs 10% to reach is not a reserve, and this line answers
    // "how long could I spend without selling equity" — not "or paying a penalty".
    const reachable = fx(claimAccess(state, account, null, native, asOf).accessible);
    accessible += reachable;
    locked     += base - reachable;
  }
  return {
    accessible,
    locked,
    yearsOfCover: ctx.annualSpend > 0 ? accessible / ctx.annualSpend : null,
  };
}

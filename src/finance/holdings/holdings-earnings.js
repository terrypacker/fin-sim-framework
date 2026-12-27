/*
 * Copyright (c) 2026 Terry Packer.
 *
 * Licensed under the Apache License, Version 2.0 (the "License");
 * you may not use this file except in compliance with the License.
 * You may obtain a copy of the License at
 *
 *     http://www.apache.org/licenses/LICENSE-2.0
 */

import { HoldingTransactAction, VALUE_KIND } from './holding-actions.js';
import { instrumentOf, securityOf, instrumentFieldOf } from './holding-utils.js';
import { resolveScheduledRate }     from './appreciation-schedule-utils.js';
import { primaryResidencyState }    from '../residency-utils.js';
import { resolveYield }             from '../economic-regimes/yield-curve.js';
import { couponlessYield }          from '../economic-regimes/couponless-yield.js';
import { addValue, isUnitised, vintageLotId } from './holding-utils.js';
import { auAccretionLeg, auResidentFxContext } from './au-fx-basis.js';
import { RATE_KEYS }                from '../economic-regimes/rate-keys.js';
import { frankingCreditOn }         from '../tax/au/franking.js';
import { currencyOverlay, incomeHedgeSplit, fxExposureOf } from './currency-overlay.js';
import { periodRate, shapedPeriodRate, sleeveOfRateKey, multiplicativePrice, DIVIDENDS_PER_YEAR } from './earnings-cadence.js';

/**
 * Whether a BOND holding's coupon is EXEMPT from US FEDERAL income tax
 * (design 66 §G2). Municipal-bond interest is federally exempt; a `taxExemption`
 * of 'federal' or 'both' marks a muni. Treasury ('state') and generic ('none')
 * coupons are federally taxable.
 *
 * Takes the INSTRUMENT view — see `couponStateExempt`.
 *
 * @param {object} inst - instrument view of a holding (`instrumentOf`)
 * @returns {boolean}
 */
export function couponFederalExempt(inst) {
  return inst?.taxExemption === 'federal' || inst?.taxExemption === 'both';
}

/**
 * Whether a BOND holding's coupon is EXEMPT from US STATE income tax
 * (design 66 §G2):
 *   - 'state' / 'both'  → always state-exempt (a direct U.S. Treasury obligation,
 *                          31 U.S.C. § 3124, is state-exempt in every state; 'both'
 *                          is an unconditionally state-exempt muni);
 *   - 'federal' (muni)  → state-exempt ONLY when the bond's `issuingState` matches
 *                          the resident's home state (an in-state muni); an
 *                          out-of-state muni (or one with no issuingState) is
 *                          state-taxable;
 *   - 'none'            → state-taxable.
 *
 * Takes the INSTRUMENT view (design 94 §5.1): tax exemption and issuing state are facts
 * about the bond, not about anyone's position in it. Under Option A that view IS the
 * holding, so passing a holding still works.
 *
 * @param {object} inst           - instrument view of a holding (`instrumentOf`)
 * @param {string|null} residentState - Resident's 2-letter state code (null = no state configured)
 * @returns {boolean}
 */
export function couponStateExempt(inst, residentState) {
  const te = inst?.taxExemption ?? 'none';
  if (te === 'state' || te === 'both') return true;
  if (te === 'federal') {
    return inst?.issuingState != null && residentState != null && inst.issuingState === residentState;
  }
  return false;
}

/**
 * The base (pre-regime) dividend yield carried by a holding's return (design 99 §2).
 *
 * ONE resolver for both halves of the price/dividend split, so they can never disagree:
 * `computeHoldingsGrowth` subtracts it from the market's total return where the yield
 * is paid out, and `computeHoldingsDividends` pays it. The chain is design 94 D11's with
 * the market inserted above the handler: instrument (a security that names a yield,
 * then a lot that names one) → the market's yield for the holding's rate key →
 * the handler's own fallback → 0. BOND, CASH and GOLD pay no dividend.
 *
 * @param {object} h                    - the holding
 * @param {object} inst                 - its instrument view (`instrumentOf`)
 * @param {object} state                - reads `state.marketDividendYields`
 * @param {string|null} fallbackRateKey - rate key for a holding without one
 * @param {number|null} [fallbackYield] - the handler's own yield (tests, legacy)
 * @returns {number}
 */
export function baseDividendYield(h, inst, state, fallbackRateKey, fallbackYield = null) {
  return dividendYieldFor(h, inst?.rateKey, inst?.dividendYield, state, fallbackRateKey, fallbackYield);
}

/**
 * `baseDividendYield` from the two instrument fields it reads, so a hot loop need not
 * build the instrument view to ask (design 137 §5).
 *
 * @param {object} h
 * @param {string|null|undefined} rateKey       - the instrument's `rateKey`
 * @param {number|null|undefined} dividendYield - the instrument's `dividendYield`
 * @param {object} state
 * @param {string|null} fallbackRateKey
 * @param {number|null} [fallbackYield]
 * @returns {number}
 */
export function dividendYieldFor(h, rateKey, dividendYield, state, fallbackRateKey, fallbackYield = null) {
  if (h?.allocation === 'BOND' || h?.allocation === 'CASH' || h?.allocation === 'GOLD') return 0;
  const rk = rateKey ?? fallbackRateKey;
  return dividendYield ?? state?.marketDividendYields?.[rk] ?? fallbackYield ?? 0;
}

/**
 * A taxable lot's price rate: the market's total return less the yield paid out beside it.
 *
 * Rounded to 12 decimal places because binary floating point makes the subtraction
 * inexact — `0.07 − 0.04` is `0.030000000000000006`, not `0.03` — and that residue is
 * enough to tip an occasional per-holding `toFixed(2)` the other way, which then
 * compounds (measured: +\$0.10 on a \$312k AU stock balance over two decades). Twelve
 * places is far below any rate anyone authors and far above the residue.
 *
 * Exported for the market index (design 101 §6), which must step by exactly this rate.
 */
export function priceOf(total, yld) {
  return +(total - yld).toFixed(12);
}

/**
 * Walk an account's holdings, compute per-holding growth using
 * state[rateSource][holding.rateKey] (falling back to the handler-supplied
 * rate), and return:
 *
 *   - `amount`           — the total Σ per-holding growth (rounded to 2 dp),
 *                          which the calling handler emits as the *_EARNINGS_APPLY
 *                          (or *_INTEREST_CREDIT) action's `amount` so existing
 *                          tax / RMD / UI math keeps working off account.balance.
 *   - `holdingActions`   — one HoldingTransactAction per non-zero-growth
 *                          holding, with marketValueDelta = growth and
 *                          costBasisDelta = 0 (appreciation does not raise basis).
 *
 * For single-holding accounts (the bootstrap default), the arithmetic
 * collapses to the same `balance × rate` as the pre-substrate code path —
 * existing tests remain green.
 *
 * For multi-holding accounts (toolset-declared splits), each sleeve grows at
 * its own regime-adjusted rate and the total still flows through the
 * downstream _APPLY reducer unchanged.
 *
 * Emission contract: the holding actions MUST be emitted AFTER the matching
 * *_EARNINGS_APPLY action so the existing reducer (CASH_FLOW) updates
 * balance first; HoldingTransactReducer (POSITION_UPDATE) then patches
 * holdings and re-syncs balance to the same value.
 *
 * @param {object} opts
 * @param {object} opts.state              - Current simulation state
 * @param {string} opts.stateKey           - state[stateKey] is the account
 * @param {number} opts.fallbackRate       - Rate to use when state has no effective rate for the holding
 * @param {string} opts.fallbackRateKey    - RATE_KEYS entry to look up when a holding has no rateKey
 * @param {string} [opts.rateSource='effectiveGrowthRates']
 *                                          - 'effectiveGrowthRates' (equity-style)
 *                                            or 'effectiveInterestRates' (interest-bearing)
 * @param {number} [opts.factor=1]         - Multiplier applied to (mv × rate): 1 = annual,
 *                                            1/12 = monthly
 * @param {number|null} [opts.rateOverride=null]
 *                                          - When provided, used for every holding,
 *                                            bypassing the effective-rates map and
 *                                            per-holding rateKey entirely. Used by
 *                                            handlers that accept a `data.rate` one-off.
 * @param {Date|null} [opts.currentDate=null]
 *                                          - Current simulation date; used to resolve
 *                                            per-holding appreciationSchedule entries.
 *                                            When null, schedule lookup is skipped and
 *                                            the effective rate is used directly.
 * @param {number|null} [opts.dividendYield=null]
 *                                          - The handler's own yield, below the market's
 *                                            (see `baseDividendYield`).
 * @param {boolean} [opts.yieldPaidSeparately=false]
 *                                          - Design 99 §2. True for a taxable account whose
 *                                            dividend handler pays the yield out: each lot's
 *                                            price then moves by total − yield. False (the
 *                                            wrappers) grows by the total and reports the
 *                                            yield as `derivedAmount`, a slice OF it.
 * @param {number} [opts.periodsPerYear=1]  - Design 127. How many times a year this event
 *                                            credits growth. 1 is the annual model, unchanged.
 *                                            Above 1, each lot earns the period rate of its
 *                                            composed annual rate, `(1 + r)^(1/n) − 1` floored
 *                                            at −1; a taxable lot's price rate is the
 *                                            multiplicative split `(1 + T)/(1 + y) − 1`; and
 *                                            the currency overlay reads the period's FX move.
 * @param {number|null} [opts.monthIndex=null] - Design 127 §4.7. Under the monthly cadence,
 *                                            the calendar month credited (0 = January): the
 *                                            lot's sleeve takes that month of the year's
 *                                            shape (`state.equityMonthShape`), so the months
 *                                            inside a stochastic year move like a market's.
 * @param {boolean} [opts.distributionDue=false] - Design 127 §4.3. Under a sub-annual cadence,
 *                                            true on the firing that coincides with a dividend
 *                                            payment: an `INCOME` hedged lot's price then
 *                                            keeps that period's D − D′.
 * @returns {{ amount: number, derivedAmount: number, holdingActions: HoldingTransactAction[],
 *             flooredLots: number }}
 */
export function computeHoldingsGrowth({
  state,
  stateKey,
  fallbackRate,
  fallbackRateKey,
  rateSource   = 'effectiveGrowthRates',
  factor       = 1,
  rateOverride = null,
  currentDate  = null,
  dividendYield = null,
  yieldPaidSeparately = false,
  periodsPerYear = 1,
  distributionDue = false,
  monthIndex = null,
}) {
  const sub        = periodsPerYear !== 1;
  // Design 127 §4.7 — the month's shape, by sleeve; absent (no draw yet, ANNUAL, or a
  // deterministic run) means the straight line.
  const shapes     = sub && periodsPerYear === 12 && monthIndex != null ? state?.equityMonthShape ?? null : null;
  const shapeOf    = rk => shapes?.[sleeveOfRateKey(rk)]?.[monthIndex] ?? 0;
  const account    = state?.[stateKey];
  const holdings   = account?.holdings ?? [];
  const ratesMap   = state?.[rateSource] ?? {};
  const securities = state?.securities ?? null;
  // The sparse per-security overlay (design 94 §6.3), `securityId → dev + driftComp`.
  // Read from the map EquityReturnReducer PUBLISHES at the period boundary, not from the
  // raw `securityReturnDev` the tick stores — §6.6: the raw map changes mid-year, so
  // reading it here put two accounts on two different years' draws depending on where
  // their earnings events fell relative to the tick. Absent on every scenario whose
  // registry is all identities.
  const secOverlayMap = state?.securityReturnOverlay ?? null;
  // Per-account rate key (design 55 §8): `<rateKey>::<stateKey>`. When the regime
  // toolset has seeded a per-account entry (from the account's own growth/interest
  // rate, regime-adjusted), it wins over the shared type-level key so two same-type
  // accounts can grow at different rates while still responding to regime shocks.
  // Absent (legacy / single-rate scenarios) → falls through to the shared key and
  // the arithmetic is byte-for-byte identical.
  const perAcctKey = (fallbackRateKey != null && stateKey != null)
    ? `${fallbackRateKey}::${stateKey}` : null;
  const fbRate   = rateOverride
    ?? (perAcctKey != null ? ratesMap[perAcctKey] : undefined)
    ?? ratesMap[fallbackRateKey]
    ?? fallbackRate;

  const isGrowthPath = rateSource === 'effectiveGrowthRates';
  const requireRate = (rate, rateKey) => {
    // Design 99 P2 retired the handler constants (0.07 / 0.05 / 0.06) that used to hide
    // a missing rate. Every equity market key is seeded, so reaching here is a wiring bug.
    if (rate == null && isGrowthPath) {
      throw new Error(`computeHoldingsGrowth: no growth rate for '${rateKey}' on '${stateKey}'`);
    }
    return rate;
  };

  // An account whose `holdings` array EXISTS but is EMPTY has been drawn down to nothing,
  // and it earns nothing: there is no asset to earn on (design 106 §4b, F7). That is a
  // different state from an account with NO holdings array at all — the pre-substrate
  // scalar shape, which unit tests and any caller predating design 25 §5.4 still use, and
  // for which "balance × rate" is the whole model.
  //
  // Conflating them is what let a phantom balance compound: a lot-less brokerage kept
  // earning a return on a number with nothing behind it, and the apply reducer credited
  // that return back to the same number. The phantom's SOURCE was two missing stateKey
  // stamps (F6, F7a), and this is what fed on it — so the guard is here rather than left
  // to the §4.4 gate alone, which can only see the damage after the fact.
  if (Array.isArray(account?.holdings) && account.holdings.length === 0) {
    return { amount: 0, derivedAmount: 0, holdingActions: [], flooredLots: 0 };
  }
  if (!holdings.length) {
    // No holdings ARRAY: the scalar-balance code path.
    const balance = account?.balance ?? 0;
    const y0      = isGrowthPath ? (state?.marketDividendYields?.[fallbackRateKey] ?? dividendYield ?? 0) : 0;
    const total0  = requireRate(fbRate, fallbackRateKey);
    if (sub) {
      const annual  = yieldPaidSeparately ? multiplicativePrice(total0, y0) : total0;
      const shaped  = isGrowthPath ? shapedPeriodRate(annual, periodsPerYear, shapeOf(fallbackRateKey)) : periodRate(annual, periodsPerYear);
      const amount  = +(balance * shaped * factor).toFixed(2);
      const derivedAmount = !yieldPaidSeparately && y0
        ? +(balance * periodRate(y0, periodsPerYear) * factor).toFixed(2) : 0;
      return { amount, derivedAmount, holdingActions: [], flooredLots: annual <= -1 ? 1 : 0 };
    }
    const amount  = +(balance * (yieldPaidSeparately ? priceOf(total0, y0) : total0) * factor).toFixed(2);
    const derivedAmount = !yieldPaidSeparately && y0
      ? +(balance * y0 * factor).toFixed(2) : 0;
    return { amount, derivedAmount, holdingActions: [], flooredLots: 0 };
  }

  // On the fixed-income path, a non-null per-holding `couponRate` is a FIXED
  // contractual coupon — it is NOT re-adjusted by state.effectiveInterestRates
  // regime moves (a fixed-coupon bond pays its stated coupon regardless of where
  // market rates go; its price still marks to market via `duration`). It slots in
  // just ahead of the rateKey lookup, below the handler's one-off rateOverride,
  // matching the existing precedence. On the equity growth path (effectiveGrowthRates)
  // couponRate is a bond concept and is ignored. (design 53 §4)
  const useCoupon = rateSource === 'effectiveInterestRates';

  let total = 0;
  let derived = 0;
  let flooredLots = 0;
  const holdingActions = [];
  for (const h of holdings) {
    if (!h) continue;
    // BOND and CASH holdings do NOT earn equity-style appreciation on the growth
    // path. A BOND's return is the coupon (computeHoldingsCoupons /
    // INTL_BOND_COUPON, design 59); its price only marks to market on rate moves
    // (BondPriceAdjustReducer via `duration`). CASH is nominal — it does not
    // appreciate in price; any yield it earns is interest on the useCoupon
    // (effectiveInterestRates) path, where its SAVINGS/CASH rateKey resolves.
    // Both rateKeys are absent from effectiveGrowthRates, so without this guard
    // they fall through to the account's *equity* growth rate (fbRate) and earn
    // a phantom equity return (mirrors the design-59 dividend skip below). GOLD
    // is deliberately NOT skipped: its `GOLD` rateKey resolves to a real
    // commodity-appreciation rate — that IS gold's return, not a fall-through.
    // On the interest path (useCoupon) these rateKeys resolve, so nothing is skipped.
    if (!useCoupon && (h.allocation === 'BOND' || h.allocation === 'CASH')) continue;
    // The instrument's fields are read one at a time (design 137 §5): building the
    // `{ ...holding, ...security }` view for every lot was ~9% of a run. `inst` — that
    // whole view — is built only on the rare paths that hand it to a helper: a couponless
    // bond, a hedged lot, an INCOME split.
    const sec         = securityOf(h, securities);
    const instRateKey = instrumentFieldOf(h, sec, 'rateKey');
    let   inst        = null;
    const mv      = h.marketValue ?? 0;
    // Per-account rate key for THIS holding's series (design 55 §8, extended by design
    // 90 §7.2). The account-level `perAcctKey` above already did this for `fbRate`; the
    // per-holding branch did not, so a holding carrying an explicit `rateKey` ignored
    // per-account seeding entirely and took the shared series.
    //
    // That was invisible while no equity series was seeded at the bare key — every
    // equity holding missed `ratesMap[h.rateKey]` and fell through to `fbRate`, which
    // IS the per-account rate. The market axis seeds `EQUITY_US` as a real shared rate,
    // at which point the bare-key hit starts winning and silently overrides every
    // account's own growth rate with the market's. Same precedence as the account
    // level: per-account first, shared series second.
    const hPerAcctKey = (instRateKey != null && stateKey != null) ? `${instRateKey}::${stateKey}` : null;
    const baseRate = requireRate(rateOverride
      ?? (useCoupon ? (instrumentFieldOf(h, sec, 'couponRate') ?? undefined) : undefined)
      // Design 99 D-6 — a BOND lot with no coupon of its own earns the curve at its
      // remaining tenor (a fund at the 5y anchor, where the default curve's spread is 0);
      // null — no curve, or a lot that must not float — falls through to the level below.
      ?? (useCoupon && h.allocation === 'BOND'
        ? (couponlessYield(state, { ...(inst ??= instrumentOf(h, securities)), rateKey: instRateKey ?? fallbackRateKey },
            { stateKey, asOf: currentDate }) ?? undefined)
        : undefined)
      ?? (hPerAcctKey != null ? ratesMap[hPerAcctKey] : undefined)
      ?? (instRateKey != null ? ratesMap[instRateKey] : undefined)
      ?? fbRate, instRateKey ?? fallbackRateKey);
    // Design 99 §2 — the market rate is a TOTAL return. Where the caller pays the yield
    // out as a dividend (the two taxable handlers), the price moves by total − yield; the
    // yield arrives through computeHoldingsDividends, resolved by the same
    // baseDividendYield, so the halves always sum to the total. Subtracted BEFORE the
    // security overlay and the appreciationSchedule: both stay price-rate overrides,
    // exactly as they were when the account carried a price rate of its own.
    const yld       = useCoupon ? 0 : dividendYieldFor(h, instRateKey,
      instrumentFieldOf(h, sec, 'dividendYield'), state, fallbackRateKey, dividendYield);
    // Design 127 §3.2 — spread across the year, an additive split no longer sums to the
    // total (reinvested dividends earn the price return after they land), so a sub-annual
    // cadence splits multiplicatively. ANNUAL keeps `priceOf`.
    const priceRate = yieldPaidSeparately
      ? (sub ? multiplicativePrice(baseRate, yld) : priceOf(baseRate, yld))
      : baseRate;
    // The per-security return overlay (design 94 §6.2/§6.3). An OVERLAY, not a rate:
    // added to the holding's resolved rate directly, exactly as `AssetAppreciationHandler`
    // adds `propertyReturnDev[<sleeve>]` (design 75 §4.2 A2), so `effectiveGrowthRates`
    // keeps its shape and its two-deep precedence and design 55 §8's per-account override
    // goes on working untouched — the overlay is additive and orthogonal to it.
    //
    // Applied BEFORE the `appreciationSchedule` lookup, so an authored schedule keeps
    // overriding the stochastic path exactly as it already overrides the sleeve's. And
    // skipped on the interest path: the overlay is an equity return, and a bond's coupon
    // is contractual.
    //
    // Zero for every security at β=1 / σ_idio=0 — which is every synthetic market
    // security, so a migrated lot's arithmetic is unchanged to the bit.
    const secOverlay = (!useCoupon && h.securityId != null && secOverlayMap != null)
      ? (secOverlayMap[h.securityId] ?? 0)
      : 0;
    const rate    = secOverlay !== 0 ? priceRate + secOverlay : priceRate;
    const schedRate = (currentDate && h.appreciationSchedule)
      ? resolveScheduledRate(h.appreciationSchedule, currentDate, rate)
      : rate;
    // Design 120 §5.6 — the currency overlay, on a lot whose instrument declares a hedge
    // ratio and whose market is foreign to the account. Silent instruments (every lot
    // today unless an author says otherwise) get null and an unchanged rate. Applied last,
    // to the rate the lot would otherwise earn, because FX moves the whole foreign price.
    // ALIGNED treatment (§5.7) keeps the hedge result in this price slice.
    //
    // Design 127 — under a sub-annual cadence the overlay composes on the PERIOD's rate,
    // with the period's FX move (the mark is stamped every period) and the period's carry.
    const gRate   = !sub ? schedRate
      : useCoupon ? periodRate(schedRate, periodsPerYear)
      : shapedPeriodRate(schedRate, periodsPerYear, shapeOf(instRateKey ?? fallbackRateKey));
    // `currencyOverlay` reads only the instrument's `hedgeRatio`, and treats a missing
    // instrument as a silent one, so the view is built only for a lot that declares one.
    const fx      = useCoupon ? null : currencyOverlay({
      state, account,
      inst: instrumentFieldOf(h, sec, 'hedgeRatio') != null ? (inst ??= instrumentOf(h, securities)) : null,
      rateKey: instRateKey ?? fallbackRateKey, g: gRate, periodsPerYear,
    });
    // §5.7 INCOME — where the yield is paid out beside this price, the hedge result moves
    // the distribution instead: the price keeps D − D′ of what the dividend no longer pays.
    // Sub-annual: once per distribution period, on the firing that shares its date (§4.3).
    const split   = fx && yieldPaidSeparately && (!sub || distributionDue)
      ? incomeHedgeSplit(state, (inst ??= instrumentOf(h, securities)), instRateKey ?? fallbackRateKey,
          sub ? { periodsPerYear: DIVIDENDS_PER_YEAR } : undefined)
      : null;
    const fxDelta = (fx?.delta ?? 0) + (split ? split.d - split.distributed : 0);
    let   hRate   = fxDelta !== 0 ? gRate + fxDelta : gRate;
    // §3.3 — a lot loses at most all of its value. ANNUAL is left as it was (§7 Q5).
    // `periodRate` has already floored a composed annual rate at −1; the overlay can still
    // push the period's rate below it.
    if (sub && (schedRate <= -1 || hRate < -1)) { hRate = Math.max(hRate, -1); flooredLots++; }
    const growth  = +(mv * hRate * factor).toFixed(2);
    total += growth;
    // Design 84 G2 — carve the DERIVED slice out of the same return, without
    // changing it. `growth` is still mv x rate: balance and holdings move exactly
    // as before. `derived` is the part of that return attributable to yield
    // (dividends/distributions), which the trust HAS derived, as opposed to price
    // appreciation, which nobody has. Callers carrying a ledger tag this into
    // `derivedIncomeBasis`; callers that do not simply ignore it.
    //
    // Deliberately NOT clamped to `growth`: a holding can pay its distribution in a
    // year its price fell, which is the real case where the two diverge — s99B
    // reaches the distribution regardless of the capital loss beside it.
    //
    // Not where the yield is paid separately: there it is a dividend of its own, not a
    // slice of this growth.
    if (!yieldPaidSeparately && yld) {
      derived += +(mv * (sub ? periodRate(yld, periodsPerYear) : yld) * factor).toFixed(2);
    }
    if (growth !== 0) {
      holdingActions.push(new HoldingTransactAction({
        stateKey,
        holdingId:        h.id,
        marketValueDelta: growth,
        costBasisDelta:   0,
        // Appreciation: the price moved, the count did not. Stated rather than defaulted
        // because this is the emitter the dividend one is most easily confused with —
        // both credit an equity lot with `costBasisDelta: 0` and they are opposite kinds.
        valueKind:        VALUE_KIND.PRICE,
      }));
    }
  }
  return { amount: +total.toFixed(2), derivedAmount: +derived.toFixed(2), holdingActions, flooredLots };
}

/**
 * Walk an account's holdings and compute per-holding dividends under any active
 * economic regime (design 28 §7 — dividend-yield cuts under regimes):
 *
 *   perHolding = marketValue × max(0, yield × (1 + adj))
 *
 * where `yield` is `holding.dividendYield ?? fallbackYield` and `adj` is the
 * active regime dividend adjustment for the holding's rate key
 * (`state.effectiveDividendAdjustments[holding.rateKey ?? fallbackRateKey] ?? 0`,
 * already scaled by each regime's recovery factor in RegimeApplyReducer). The
 * `max(0, …)` floors a full dividend suspension (adj ≤ -1) at zero.
 *
 * Returns `{ amount, holdingActions, bySecurity, bySecurityMarket }` — the first two the same shape as
 * computeHoldingsGrowth, and `bySecurity` the per-instrument breakdown of the same
 * payment (design 106 §5), so
 * `bySecurityMarket` is that breakdown split again by the lot's market rate key, for a
 * caller whose tax treatment depends on the market (an AU brokerage franks only
 * EQUITY_AU). A slice whose instrument states a franking fraction (`frankingCredit`)
 * carries it as `frankedPercent`; a silent one has no such key (#902). So
 * a handler can either emit the per-holding reinvestment actions (AU franked
 * dividends grow the sleeves) or use only the summed amount (US cash / account-
 * level apply). `costBasisDelta` is 0 — reinvested-dividend basis is raised at
 * the account level by the *_DIVIDEND_*_APPLY reducers, matching the
 * computeHoldingsGrowth precedent.
 *
 * Single-holding accounts (and the no-holdings fallback) collapse to
 * `balance × max(0, yield × (1 + adj))`, matching the pre-substrate code path
 * when no regime is active.
 *
 * @param {object} opts
 * @param {object} opts.state              - Current simulation state
 * @param {string} opts.stateKey           - state[stateKey] is the account
 * @param {number} opts.fallbackYield      - Account-level yield used when a holding has no dividendYield
 * @param {string|null} opts.fallbackRateKey - Rate key used when a holding has no rateKey
 * @param {number} [opts.periodsPerYear=1] - Design 127. Payments a year. 1 pays the annual
 *                                           yield, unchanged; above 1 each payment is the
 *                                           period rate `(1 + y)^(1/n) − 1` of the lot's
 *                                           annual yield, and an `INCOME` hedged lot's split
 *                                           is that period's (§4.3).
 * @returns {{ amount: number, holdingActions: HoldingTransactAction[] }}
 */
export function computeHoldingsDividends({ state, stateKey, fallbackYield, fallbackRateKey, periodsPerYear = 1 }) {
  const account    = state?.[stateKey];
  const holdings   = account?.holdings ?? [];
  const adjMap     = state?.effectiveDividendAdjustments ?? {};
  const securities = state?.securities ?? null;
  const sub        = periodsPerYear !== 1;

  const effYield = (yld, rk) => sub
    ? periodRate(Math.max(0, yld * (1 + (adjMap[rk] ?? 0))), periodsPerYear)
    : Math.max(0, yld * (1 + (adjMap[rk] ?? 0)));

  // Drawn down to nothing pays no dividend — see computeHoldingsGrowth for why an EMPTY
  // holdings array and an ABSENT one are not the same state (design 106 §4b, F7).
  if (Array.isArray(account?.holdings) && account.holdings.length === 0) {
    return { amount: 0, holdingActions: [], bySecurity: [], bySecurityMarket: [] };
  }
  if (!holdings.length) {
    const balance = account?.balance ?? 0;
    const y0      = state?.marketDividendYields?.[fallbackRateKey] ?? fallbackYield ?? 0;
    const amount  = +(balance * effYield(y0, fallbackRateKey)).toFixed(2);
    // No lots ⇒ no security paid it; the caller falls back to the whole-account path.
    return { amount, holdingActions: [], bySecurity: [], bySecurityMarket: [] };
  }

  let total = 0;
  const holdingActions = [];
  // Per-SECURITY slices (design 106 §5, step 2a). A reinvested dividend buys more of the
  // instrument that paid it, and — from step 2b — the election that decides whether it is
  // reinvested at all is per (account x security). Both need the payment broken down by
  // security rather than summed, so the breakdown is built here, beside the arithmetic
  // that knows which lot paid what, rather than re-derived by a reducer that does not.
  const bySecurityMap = new Map();
  // The same slices, split once more by the MARKET the lot tracks. An AU brokerage needs
  // it: only an EQUITY_AU dividend carries a franking credit, so a VGS-style ex-AU lot
  // must not be paid through the franked branch. Keyed `sid|rateKey` in insertion order.
  const byMarketMap = new Map();
  for (const h of holdings) {
    if (!h) continue;
    // Only EQUITY (and OTHER) sleeves pay an equity dividend. BOND, CASH and GOLD
    // holdings carry no dividendYield, so without this guard each falls back to the
    // account's equity dividend rate (fallbackYield) and earns a spurious dividend:
    //   - BOND income is the coupon (computeHoldingsCoupons / INTL_BOND_COUPON, design 59);
    //   - CASH income (if any) is interest on the effectiveInterestRates path, not a dividend;
    //   - GOLD is a non-income commodity — it appreciates (computeHoldingsGrowth) but yields nothing.
    if (h.allocation === 'BOND' || h.allocation === 'CASH' || h.allocation === 'GOLD') continue;
    const inst = instrumentOf(h, securities);
    const mv  = h.marketValue ?? 0;
    // design 94 D11, extended by design 99 §2 — instrument → market → handler fallback.
    // A security that names a yield wins, a lot that names one wins next, then the
    // market's yield. The SAME resolver feeds the price side (computeHoldingsGrowth), so a
    // taxable lot's price growth and its dividend always sum to the market's total.
    const yld = baseDividendYield(h, inst, state, fallbackRateKey, fallbackYield);
    const rk  = inst.rateKey ?? fallbackRateKey;
    // Design 120 §5.7 INCOME — a hedged fund without the TOFA election distributes
    // D′ = max(0, D + H − L) rather than its yield, on a lot held in the fund's currency.
    const split = fxExposureOf(rk, account)
      ? incomeHedgeSplit(state, inst, rk, sub ? { periodsPerYear } : undefined) : null;
    const div = +(mv * (split ? split.distributed : effYield(yld, rk))).toFixed(2);
    total += div;
    if (div !== 0) {
      // `securityId ?? null` — an un-securitised lot is its own instrument (design 94
      // §5.3a), and grouping those under one null key is right: they are the pre-security
      // world, where "the account's equity" is the only instrument there is.
      const sid = h.securityId ?? null;
      bySecurityMap.set(sid, +((bySecurityMap.get(sid) ?? 0) + div).toFixed(2));
      const pct = inst.frankingCredit ?? null;
      const mk = `${sid}|${rk}|${pct}`;
      const prev = byMarketMap.get(mk);
      byMarketMap.set(mk, { securityId: sid, rateKey: rk, amount: +((prev?.amount ?? 0) + div).toFixed(2),
                            ...(pct != null ? { frankedPercent: pct } : {}) });
    }
    if (div !== 0) {
      holdingActions.push(new HoldingTransactAction({
        stateKey,
        holdingId:        h.id,
        marketValueDelta: div,
        costBasisDelta:   0,
        // A reinvested dividend is NEW MONEY: it buys more of the instrument at the
        // prevailing price. It does not raise the price of the units already held, which
        // is what the reducer used to infer (design 94 §9.4). Inert while equity is
        // scalar — there is no unit count to move — and load-bearing the moment step 3
        // unitises it. `costBasisDelta` stays 0: the basis question is F3, not this.
        valueKind:        VALUE_KIND.UNITS,
      }));
    }
  }
  return {
    amount: +total.toFixed(2),
    holdingActions,
    bySecurity: [...bySecurityMap.entries()].map(([securityId, amount]) => ({ securityId, amount })),
    bySecurityMarket: [...byMarketMap.values()],
  };
}

/**
 * A superannuation fund's INCOME for the year, per lot (design 105, design 90 §8.4).
 *
 * A fund is taxed on income as it is derived, and on capital growth only when a gain is
 * realised (ITAA 1997 s295-85). So its earnings handler needs each lot's yield slice
 * separated from its price slice: the cash dividend the lot pays (the same yield resolver
 * and regime cut `computeHoldingsDividends` uses) and, on `EQUITY_AU` lots only, the
 * franking credit on it (s202-60(2)). An ex-AU dividend carries no Australian credit.
 *
 * The credit is refundable to a complying fund (s67-25(1); (1A) excludes only
 * non-complying funds) and survives the pension-phase exemption (s207-110(2)(b)).
 *
 * BOND, CASH and GOLD lots pay no dividend here. A bond's coupon has its own path.
 *
 * @param {object} opts
 * @param {object} opts.state
 * @param {string} opts.stateKey
 * @param {string} opts.fallbackRateKey  - rate key for a lot without one
 * @param {number|null} [opts.fallbackYield=null] - below the market's yield (see `baseDividendYield`)
 * @param {number} [opts.frankedPercent=1] - for a lot whose security states no franking
 *                                           fraction of its own (`frankingCredit`, #902)
 * @param {number} [opts.periodsPerYear=1] - Design 127: the period's income, at the period
 *                                           rate of the annual yield. 1 is unchanged.
 * @returns {{ dividend: number, credit: number,
 *             lots: { holdingId: string, dividend: number, credit: number }[] }}
 */
export function computeFundIncome({ state, stateKey, fallbackRateKey, fallbackYield = null, frankedPercent = 1, periodsPerYear = 1 }) {
  const account    = state?.[stateKey];
  const holdings   = account?.holdings ?? [];
  const adjMap     = state?.effectiveDividendAdjustments ?? {};
  const securities = state?.securities ?? null;

  // Rounded exactly as computeHoldingsDividends rounds the dividend it would pay.
  const cashDividend = periodsPerYear !== 1
    ? (mv, yld, rk) => +(mv * periodRate(Math.max(0, yld * (1 + (adjMap[rk] ?? 0))), periodsPerYear)).toFixed(2)
    : (mv, yld, rk) => +(mv * Math.max(0, yld * (1 + (adjMap[rk] ?? 0)))).toFixed(2);
  const creditOn     = (cash, rk, pct = null) => rk === RATE_KEYS.EQUITY_AU
    ? +frankingCreditOn(cash, { frankedPercent: pct ?? frankedPercent }).toFixed(2) : 0;

  if (!holdings.length) {
    const y0 = state?.marketDividendYields?.[fallbackRateKey] ?? fallbackYield ?? 0;
    const dividend = cashDividend(account?.balance ?? 0, y0, fallbackRateKey);
    return { dividend, credit: creditOn(dividend, fallbackRateKey), lots: [] };
  }

  let dividendTotal = 0;
  let creditTotal   = 0;
  const lots = [];
  for (const h of holdings) {
    if (!h) continue;
    if (h.allocation === 'BOND' || h.allocation === 'CASH' || h.allocation === 'GOLD') continue;
    const inst     = instrumentOf(h, securities);
    const rk       = inst.rateKey ?? fallbackRateKey;
    const yld      = baseDividendYield(h, inst, state, fallbackRateKey, fallbackYield);
    const dividend = cashDividend(h.marketValue ?? 0, yld, rk);
    const credit   = creditOn(dividend, rk, inst.frankingCredit);
    if (dividend === 0 && credit === 0) continue;
    dividendTotal += dividend;
    creditTotal   += credit;
    lots.push({ holdingId: h.id, dividend, credit });
  }
  return { dividend: +dividendTotal.toFixed(2), credit: +creditTotal.toFixed(2), lots };
}

/**
 * Walk an account's BOND holdings and compute per-holding coupon interest
 * (design 59):
 *
 *   perHolding = marketValue × (holding.couponRate ?? fallbackRate)
 *
 * A non-null `couponRate` is a FIXED contractual coupon and is NOT re-adjusted by
 * economic-regime rate moves (design 53 §4) — so, unlike dividends, coupons take
 * no `effectiveDividendAdjustments`/regime scaling here. Only BOND holdings pay a
 * coupon; EQUITY/CASH/GOLD/OTHER sleeves are skipped.
 *
 * Returns the dividend-shaped `{ amount, holdingActions }` plus two taxable
 * sub-totals that split the coupon by exemption (design 66 §G2, generalizing the
 * design-59 Treasury split):
 *   - `amount`               — the FULL coupon (always credited to the balance);
 *   - `federalTaxableAmount` — the coupon EXCLUDING federally-exempt (municipal)
 *                              holdings; the federal tax module taxes this slice;
 *   - `stateTaxableAmount`   — the coupon EXCLUDING state-exempt holdings, i.e.
 *                              Treasury ('state'/'both') AND in-state munis
 *                              (`issuingState` == the resident's state). The
 *                              resident's state is read from `state.people` via
 *                              primaryResidencyState, so an out-of-state muni is
 *                              state-taxable while an in-state one is exempt.
 * The caller stamps all three onto the BOND_COUPON_* action.
 *
 * `holdingActions` reinvest the coupon into each sleeve (costBasisDelta 0),
 * matching computeHoldingsDividends; a cash-payout caller can ignore them and
 * use only the summed amount.
 *
 * Semi-annual coupons (design 66 §G10a): when the caller drives the coupon on a
 * `firingsPerYear`-times-a-year stream (2 = semi-annual), each firing pays only the
 * per-holding fraction of the annual coupon that accrued in this sub-period, so the
 * firings across a year sum to the full `marketValue × couponRate`. A holding paying
 * fewer times than the stream fires (an annual `couponFrequency:1` bond on a
 * semi-annual stream) pays only on the year-end firing (see `couponFiringFraction`).
 * The default (`firingsPerYear:1`) pays the full annual coupon in one firing — the
 * pre-G10 behavior, byte-identical for all direct callers.
 *
 * @param {object} opts
 * @param {object} opts.state           - Current simulation state
 * @param {string} opts.stateKey        - state[stateKey] is the account
 * @param {number} opts.fallbackRate    - Coupon rate used when a BOND holding has no couponRate
 * @param {number} [opts.firingIndex=0] - 0-based index of this firing within the year
 *                                        (0 = first/mid-year half, firingsPerYear−1 = year-end)
 * @param {number} [opts.firingsPerYear=1] - How many times/year the coupon stream fires
 * @returns {{ amount: number, federalTaxableAmount: number, stateTaxableAmount: number, holdingActions: HoldingTransactAction[], reinvestBuckets: object[] }}
 *   `reinvestBuckets` groups the coupon by tax character (taxExemption + issuingState
 *   + rateKey + allocation) for the design 66 §G10b new-vintage reinvestment path.
 */
export function computeHoldingsCoupons({ state, stateKey, fallbackRate, firingIndex = 0, firingsPerYear = 1, currentDate = null }) {
  const account    = state?.[stateKey];
  const holdings   = account?.holdings ?? [];
  const securities = state?.securities ?? null;
  const residentState = primaryResidencyState(state);

  let total          = 0;
  let federalTaxable = 0;
  let stateTaxable   = 0;
  const holdingActions = [];
  // Group the coupon by tax character so §G10b can reinvest each slice into a
  // new-vintage lot that keeps the source's taxExemption/rateKey (a Treasury coupon
  // reinvests into a new Treasury) but takes the prevailing market yield.
  const bucketMap = new Map();
  for (const h of holdings) {
    if (!h || h.allocation !== 'BOND') continue;
    const inst = instrumentOf(h, securities);
    const fraction = couponFiringFraction(inst.couponFrequency, firingIndex, firingsPerYear);
    if (fraction === 0) continue;   // this holding pays nothing on this firing
    const mv     = h.marketValue ?? 0;
    // Design 99 D-6 — a lot with no contractual coupon floats: it earns the regime-adjusted
    // curve at its remaining tenor (a fund at the 5y anchor), not the flat param the
    // handler carries. That flat rate is only the last resort (no curve in state).
    const rate   = inst.couponRate
      ?? couponlessYield(state, inst, { stateKey, asOf: currentDate })
      ?? fallbackRate;
    const coupon = +(mv * rate * fraction).toFixed(2);
    if (coupon === 0) continue;
    total += coupon;
    if (!couponFederalExempt(inst))              federalTaxable += coupon;  // munis are federally exempt
    if (!couponStateExempt(inst, residentState)) stateTaxable   += coupon;  // Treasury / in-state muni are state-exempt
    // No `valueKind` here deliberately. BOTH callers of this function
    // (`bond-coupon-handler`, `bond-sleeve-coupon-handler`) destructure `{ amount, ... }`
    // and DISCARD `holdingActions` — a coupon is paid to cash, not retained in the lot —
    // so no reducer ever sees these and any kind declared on them would be untestable.
    // If a caller ever starts emitting them, a retained coupon is new money: UNITS.
    holdingActions.push(new HoldingTransactAction({
      stateKey,
      holdingId:        h.id,
      marketValueDelta: coupon,
      costBasisDelta:   0,
    }));
    const te = inst.taxExemption ?? 'none';
    const linked = inst.inflationLinked === true;
    const bucketKey = couponBucketKey({ taxExemption: te, issuingState: inst.issuingState, rateKey: inst.rateKey, inflationLinked: linked });
    const b = bucketMap.get(bucketKey);
    if (b) b.amount += coupon;
    else bucketMap.set(bucketKey, {
      taxExemption: te, issuingState: inst.issuingState ?? null, rateKey: inst.rateKey ?? null,
      ...(linked ? { inflationLinked: true } : {}), amount: coupon,
    });
  }
  const reinvestBuckets = [...bucketMap.values()].map(b => ({ ...b, amount: +b.amount.toFixed(2) }));
  return {
    reinvestBuckets,
    amount:               +total.toFixed(2),
    federalTaxableAmount: +federalTaxable.toFixed(2),
    stateTaxableAmount:   +stateTaxable.toFixed(2),
    holdingActions,
  };
}

/**
 * The fraction of a BOND holding's annual coupon paid on one firing of a
 * `firingsPerYear`-times-a-year coupon stream (design 66 §G10a).
 *
 * A holding pays its coupon `freq` (= `couponFrequency`, default 2) times a year. On
 * a stream that fires `firingsPerYear` times, the holding participates in the LAST
 * `min(freq, firingsPerYear)` firings of the year (back-loaded so an annual bond pays
 * at year-end, not mid-year) and splits its annual coupon evenly across them. The
 * fractions therefore sum to exactly 1 across a year, preserving the annual coupon.
 *
 * Examples (firingsPerYear = 2 → firings [0=mid-year, 1=year-end]):
 *   freq 2 → 0.5 at each firing;   freq 1 → 0 mid-year, 1.0 at year-end;
 *   freq 4 → 0.5 at each firing (capped at the 2 firing points).
 * With the default `firingsPerYear = 1`, every holding pays the full annual coupon
 * on the single firing regardless of `freq` (the pre-G10 behavior).
 *
 * @param {number} [couponFrequency=2] - Payments/year for the holding
 * @param {number} firingIndex         - 0-based index of this firing within the year
 * @param {number} firingsPerYear      - Firings/year of the stream
 * @returns {number} fraction of the annual coupon due on this firing (0 ≤ f ≤ 1)
 */
export function couponFiringFraction(couponFrequency, firingIndex, firingsPerYear) {
  const freq = Number.isFinite(couponFrequency) && couponFrequency > 0 ? couponFrequency : 2;
  const perYear = Number.isFinite(firingsPerYear) && firingsPerYear > 0 ? firingsPerYear : 1;
  const nPay = Math.min(freq, perYear);                 // firings this holding pays on
  const firstPayingIndex = perYear - nPay;              // back-loaded toward year-end
  if (firingIndex < firstPayingIndex) return 0;
  return 1 / nPay;
}

/**
 * Resolve which firing-of-the-year a coupon event represents from its date, for the
 * semi-annual (2×/yr) coupon stream (design 66 §G10a). Those firings land on the two
 * half-year ends — Jun 30 (mid-year, index 0) and Dec 31 (year-end, index
 * firingsPerYear−1). A single-firing (`firingsPerYear ≤ 1`) or dateless call is index 0.
 *
 * @param {Date|null} date
 * @param {number} [firingsPerYear=1]
 * @returns {number} 0-based firing index within the year
 */
export function couponFiringIndex(date, firingsPerYear = 1) {
  if (!date || firingsPerYear <= 1) return 0;
  return date.getUTCMonth() === 11 ? firingsPerYear - 1 : 0;   // December = the year-end firing
}

/**
 * Resolve the prevailing market yield to stamp on a coupon-reinvestment lot
 * (design 66 §G10b), from `state.effectiveInterestRates`: the per-account
 * `<rateKey>::<stateKey>` override wins over the shared `<rateKey>` (mirrors the G1
 * establish-time stamp). Returns null when neither is present so the caller can fall
 * back to its own per-account coupon rate.
 *
 * @param {object} state
 * @param {string} stateKey
 * @param {string|null} rateKey
 * @returns {number|null}
 */
export function resolvePrevailingCouponRate(state, stateKey, rateKey) {
  // design 67 — a coupon-reinvestment lot carries no maturityDate (a bond FUND), so
  // it prices at the fund tenor (the 5y anchor). resolveYield keeps the per-account
  // `<rateKey>::<stateKey>` → shared `<rateKey>` precedence and returns null when
  // neither is present, so the caller falls back to its own per-account coupon rate.
  return resolveYield(state, { rateKey, stateKey, tenorYears: null });
}

/**
 * The reinvest bucket a coupon belongs to: its tax character, its market, and whether it is
 * inflation-linked. A linker's coupon must buy linkers, so linked money is its own bucket. The
 * `|IL` suffix is appended only when true, so every nominal bucket keeps the key (and the
 * vintage lot id) it has always had.
 */
export function couponBucketKey({ taxExemption, issuingState, rateKey, inflationLinked } = {}) {
  const key = `${taxExemption ?? 'none'}|${issuingState ?? ''}|${rateKey ?? ''}`;
  return inflationLinked === true ? `${key}|IL` : key;
}

/**
 * Reinvest bond coupons into NEW-VINTAGE lots priced at the *then-prevailing* market
 * yield (design 66 §G10b — reinvestment risk). Rather than crediting the coupon back
 * into the source bond (which perpetuates its old coupon), each tax-character bucket
 * (from `computeHoldingsCoupons().reinvestBuckets`) buys a fresh BOND lot stamped with
 * `prevailingRate`, keeping the source's `taxExemption`/`issuingState`/`rateKey`. The
 * sleeve becomes a real blend of coupon vintages.
 *
 * Consolidation: one lot per `(bucket × year)`, id `reinvest-<stateKey>-<bucket>-<year>`.
 * Both semi-annual firings of a year merge into that year's lot, blending the coupon
 * rate by market value (within-year firings are ≈ the same yield). Holdings stay
 * bounded (≈ one reinvest lot per bucket per year).
 *
 * Preserves the §4.4 invariant only in concert with the caller: it raises Σ marketValue
 * by Σ bucket.amount, so the caller must credit the same total to `balance` (or re-sync
 * balance to Σ marketValue).
 *
 * **New money raises EVERY cost base, not just the universal one** (design 62 §9.7).
 * A residency move landing mid-year steps this vintage lot's `costBaseByCountry` up to its
 * market value at the move; the rest of that year's coupons then merge into the same lot.
 * Raising `costBasis` alone would leave the AU base behind, and the whole of the post-move
 * reinvestment would later read as AU capital gain — the same defect design 62 §9.1 found
 * on the rebalance buy path, where `_addProRata` added to a stepped-up lot without
 * touching its per-country base. Buying more of a thing adds its cost to the cost base in
 * every jurisdiction, so each country's base rises by the same amount. A country whose
 * entry is explicitly null keeps falling back to `costBasis` and so is left alone.
 *
 * @param {object[]} holdings - the account's current holdings
 * @param {object} opts
 * @param {string} opts.stateKey
 * @param {object[]} opts.buckets       - reinvestBuckets from computeHoldingsCoupons
 * @param {number|null} opts.prevailingRate - market yield for the new lots (null ⇒ keep bucket's source rate)
 * @param {number} opts.year            - calendar year of the firing (vintage key)
 * @param {number|null} [opts.purchaseMs=null] - firing timestamp for the new lot's purchaseDate
 * @param {number|null} [opts.priceLevel=null] - AU CPI level at the firing, stamped as the new
 *   lot's `acquisitionPriceLevel` (design 57 §6.3 / design 62 §9.5) so a lot created during the
 *   simulation is CPI-indexed from its own acquisition rather than never indexed. A later
 *   firing into the same vintage blends its money in at its own level (#880, `addValue`):
 *   the AU level steps once a year, so one calendar-year vintage can straddle a step.
 * @param {Object<string,object>|null} [opts.securities] - `state.securities`, for `instrumentOf`
 * @param {number|null} [opts.auFxRate=null] - design 142: the AUD rate of this reinvestment
 * @param {number|null} [opts.usFxRate=null] - design 149 phase 3: the USD rate of this purchase,
 *   G9's §988 rate on the new principal (`usFxStamp`)
 * @param {number|null} [opts.usFxOpening=null] - the rate an unstamped vintage stands at
 * @returns {object[]} new holdings array
 */
export function mergeCouponReinvestLots(holdings, { stateKey, buckets, prevailingRate, year, purchaseMs = null, priceLevel = null, securities = null, auFxRate = null, usFxRate = null, usFxOpening = null }) {
  if (!Array.isArray(holdings) || !Array.isArray(buckets) || buckets.length === 0) return holdings ?? [];
  const next = holdings.slice();
  for (const b of buckets) {
    const amount = +(b.amount ?? 0).toFixed(2);
    if (amount <= 0) continue;
    const te        = b.taxExemption ?? 'none';
    const linked    = b.inflationLinked === true;
    const bucketKey = couponBucketKey(b);
    const lotId     = vintageLotId(next, `reinvest-${stateKey}-${bucketKey}-${year}`);
    const idx       = next.findIndex(h => h?.id === lotId);
    if (idx >= 0 && linked) {
      // A linked vintage floats on the real curve (no coupon to blend); only the money moves.
      next[idx] = addValue(next[idx], amount, { auFxRate, usFxRate, usFxOpening, priceLevel, securities });
    } else if (idx >= 0) {
      const cur   = next[idx];
      const curMv = cur.marketValue ?? 0;
      const newMv = +(curMv + amount).toFixed(2);
      // mv-weighted blend of this vintage's coupon rate; null prevailing ⇒ keep current.
      const curRate = instrumentOf(cur, securities).couponRate ?? prevailingRate ?? 0;
      const blended = prevailingRate == null ? curRate
        : +(((curMv * curRate) + (amount * prevailingRate)) / newMv).toFixed(6);
      // `addValue` owns the money and the par rule; this call only overrides the
      // instrument fields the blend changes (design 93 §4).
      const merged = {
        ...addValue(cur, amount, { auFxRate, usFxRate, usFxOpening, priceLevel, securities }),
        couponRate:  blended,
      };
      // `addValue` also raises every per-country base by the same money (see the doc above).
      next[idx] = merged;
    } else {
      const lot = {
        id:              lotId,
        allocation:      'BOND',
        marketValue:     amount,
        costBasis:       amount,   // a bond's basis = its market value (design 53 P1)
        // A linker's coupon buys more linkers: no fixed coupon, so it floats at the REAL yield
        // (couponlessYield) while its principal accretes at CPI. `prevailingRate` is a NOMINAL
        // yield; stamping it here made every reinvested TIPS / linker coupon a static nominal bond.
        couponRate:      linked ? null : (prevailingRate ?? null),
        couponFrequency: 2,        // semi-annual (design 66 §G10a)
        taxExemption:    te,
        issuingState:    b.issuingState ?? null,
        rateKey:         b.rateKey ?? null,
        purchaseDate:    purchaseMs != null ? new Date(purchaseMs) : null,
        acquisitionPriceLevel: priceLevel,
        label:           `Reinvested coupons ${year}`,
      };
      if (auFxRate > 0) lot.auFxBasisRate = auFxRate;   // design 142
      if (usFxRate > 0) lot.fxBasisRate = usFxRate;     // design 149 phase 3: G9's §988 rate
      if (linked) lot.inflationLinked = true;
      next.push(lot);
    }
  }
  return next;
}

const ACCRETION_YEAR_MS = 365.25 * 24 * 60 * 60 * 1000;

/**
 * Walk an account's BOND holdings and compute per-holding *accretion* — the
 * imputed, non-cash principal growth of a zero-coupon/OID bond or a TIPS, which is
 * currently-taxable ordinary income even though no cash changes hands (design 66
 * §G5 / §G6). Two accreting instruments share this path:
 *
 *   - **Zero-coupon / OID (`zeroCoupon`).** Bought at a discount, the bond's price
 *     accretes to `faceValue` over its life. The annual Original Issue Discount is
 *     computed by the constant-yield method off the *adjusted basis*:
 *         y         = (faceValue / basis)^(1 / yearsToMaturity) − 1
 *         accretion = basis × y                       (capped at faceValue − basis)
 *     so the discount closes smoothly and exactly by maturity.
 *
 *   - **TIPS / inflation-linked (`inflationLinked`).** The principal indexes to CPI:
 *         accretion = basis × cpiRate                 (cpiRate = the period's CPI rate)
 *     The cash coupon (computeHoldingsCoupons) is paid on the grown marketValue, so
 *     indexing the principal here automatically pays the real coupon on the adjusted
 *     principal. Deflation (cpiRate < 0) reduces the principal/income symmetrically;
 *     the redemption deflation-floor lives in BondMaturityReducer.
 *
 * For BOTH, `basis` is the holding's current `costBasis` (which this accretion steps
 * up), and each holding action raises `marketValue` AND `costBasis` by the accretion
 * — the basis step-up is what prevents the accreted principal being taxed a second
 * time as a capital gain at maturity/sale. Plain coupon bonds and bond funds are
 * skipped (no accretion).
 *
 * Returns the coupon-shaped `{ amount, federalTaxableAmount, stateTaxableAmount,
 * holdingActions }`, splitting the accretion by exemption exactly like
 * computeHoldingsCoupons (a Treasury STRIPS `taxExemption:'state'` is federally
 * taxable but state-exempt; a muni zero `taxExemption:'federal'` is federally
 * exempt), so it can route through the shared BOND_COUPON_TAX classification.
 *
 * @param {object} opts
 * @param {object} opts.state           - Current simulation state
 * @param {string} opts.stateKey        - state[stateKey] is the account
 * @param {number} [opts.cpiRate=0]     - The advancing country's period CPI/inflation rate (TIPS indexation)
 * @param {Date|number|null} [opts.currentDate=null] - As-of date (epoch ms or Date) for zero-coupon time-to-maturity
 * @param {number} [opts.periodsPerYear=1] - Accrual periods per year (issue #783): 1 credits the year's
 *   CPI / OID yield; 12 credits one month's compounding share, so a lot accretes only while held
 * @returns {{ amount: number, federalTaxableAmount: number, stateTaxableAmount: number, holdingActions: HoldingTransactAction[] }}
 */
export function computeHoldingsAccretion({ state, stateKey, cpiRate = 0, currentDate = null, periodsPerYear = 1 }) {
  const account    = state?.[stateKey];
  const holdings   = account?.holdings ?? [];
  const securities = state?.securities ?? null;
  const residentState = primaryResidencyState(state);
  const asOfMs = currentDate == null ? null
    : (currentDate instanceof Date ? currentDate.getTime() : Number(currentDate));

  let total          = 0;
  let federalTaxable = 0;
  let stateTaxable   = 0;
  const holdingActions = [];
  // Design 142 phase 4 — Australia assesses an AU resident's accretion as it accrues (the
  // BOND_COUPON_TAX chain books it at spot), so the lot's AU base follows it.
  const auCtx = account == null ? null : auResidentFxContext(state, account);
  for (const h of holdings) {
    if (!h || h.allocation !== 'BOND') continue;
    const inst  = instrumentOf(h, securities);
    const basis = h.costBasis ?? 0;
    let accretion = 0;
    let indexRatioFactor = null;

    if (inst.zeroCoupon) {
      // Constant-yield OID off the adjusted basis; requires a maturity + a par above
      // the current basis (a discount bond) and a positive time remaining.
      const face = h.faceValue ?? 0;
      const matMs = inst.maturityDate == null ? null
        : (inst.maturityDate instanceof Date ? inst.maturityDate.getTime() : new Date(inst.maturityDate).getTime());
      const ttm = (matMs != null && asOfMs != null && Number.isFinite(matMs))
        ? Math.max(0, (matMs - asOfMs) / ACCRETION_YEAR_MS) : null;
      if (basis > 0 && face > basis && ttm != null && ttm > 0) {
        const y = Math.pow(face / basis, 1 / ttm) - 1;
        accretion = Math.min(+(basis * periodRate(y, periodsPerYear)).toFixed(2), +(face - basis).toFixed(2));
      }
    } else if (inst.inflationLinked) {
      // Principal indexes to CPI (may be negative under deflation).
      //
      // design 93 §5b — for a UNITISED TIPS the base is the INDEXED PRINCIPAL,
      // `units x parPerUnit x cpiIndexRatio`, not the cost basis. The two agree for a
      // bond bought at par and held clean, which is why the basis proxy survived: basis
      // is stepped by each year's accretion, so it compounds the same way. They diverge
      // wherever basis carries something that is not principal — a ladder rebuild's
      // carryover basis (design 62 §9.5), an absorbed lot's basis, a partial sale, a roll
      // that kept a below-par basis, a premium or discount. There the basis proxy indexed
      // the wrong quantity, and the phantom income of a TIPS is its principal indexation,
      // not the history of what was paid for it.
      //
      // A scalar TIPS keeps the basis proxy: it has no principal to read.
      // Issue #783 — `periodsPerYear` 12 indexes by the month's compounding share, so twelve
      // months held compound to the year's CPI and a part-year lot indexes for its months.
      const r = periodRate(cpiRate, periodsPerYear);
      indexRatioFactor = 1 + r;
      // `units` and `cpiIndexRatio` are the POSITION's; `parPerUnit` is the INSTRUMENT's
      // (design 94 §5.1) — the one line in this file where both sides of the partition
      // appear in a single expression, which is why it reads oddly and is correct.
      accretion = isUnitised(h) && inst.parPerUnit != null
        ? +(h.units * inst.parPerUnit * (h.cpiIndexRatio ?? 1) * r).toFixed(2)
        : +(basis * r).toFixed(2);
    } else {
      continue;  // plain coupon bond / fund — no accretion
    }

    accretion = +accretion.toFixed(2);
    if (accretion === 0) continue;
    total += accretion;
    if (!couponFederalExempt(inst))              federalTaxable += accretion;
    if (!couponStateExempt(inst, residentState)) stateTaxable   += accretion;
    holdingActions.push(new HoldingTransactAction({
      stateKey,
      holdingId:        h.id,
      marketValueDelta: accretion,
      costBasisDelta:   accretion,   // basis step-up: no double-tax at redemption
      // A PRICE move, and the only one of the five emitters where that is not obvious:
      // the principal indexes and the price follows it, but the holder's UNIT COUNT is
      // unchanged — an accreting bond does not hand you more bonds. Design 93 §5b's
      // reasoning, now stated on the action instead of inferred at the patch site.
      valueKind:        VALUE_KIND.PRICE,
      // The indexation itself. Carried on the same action as the value and basis moves
      // so a replay cannot apply two of the three (see HoldingTransactAction).
      cpiIndexRatioFactor: indexRatioFactor,
      ...(auAccretionLeg(h, accretion, auCtx) ?? {}),
    }));
  }
  return {
    amount:               +total.toFixed(2),
    federalTaxableAmount: +federalTaxable.toFixed(2),
    stateTaxableAmount:   +stateTaxable.toFixed(2),
    holdingActions,
  };
}

/**
 * Walk an account's CASH holdings and compute per-holding money-market interest
 * (design 60):
 *
 *   perHolding = marketValue × rate × factor
 *
 * `rate` is resolved from `state.effectiveInterestRates` using the account's
 * country SAVINGS key: `<rateKey>::<stateKey>` per-account override → shared
 * `<rateKey>` → `fallbackRate`, mirroring `UsSavingsInterestMonthlyHandler`. This
 * is the yield a CASH sleeve inside an *equity-served* account (brokerage /
 * retirement / super) earns: those accounts run off the equity-growth earnings
 * handler, which (post design-59 follow-up) applies NO return to CASH, so without
 * this stream their cash would sit idle. Savings/offset/fixed-income accounts have
 * their own interest handlers and are NOT wired to this stream (no double-count).
 *
 * Only CASH holdings earn here; EQUITY/BOND/GOLD/OTHER are skipped. `factor` scales
 * the annual rate to the accrual period (1/12 for the monthly stream), so monthly
 * crediting compounds the sleeve — the effective annual yield is therefore slightly
 * above the nominal rate, exactly as the monthly savings-interest handlers behave.
 *
 * Returns the dividend-shaped `{ amount, holdingActions }`; `holdingActions`
 * reinvest the interest into each CASH sleeve so it compounds. `costBasisDelta`
 * MATCHES `marketValueDelta`: unlike a reinvested dividend (basis raised at the
 * account level, so the holding delta is 0), a CASH sleeve's basis is its value by
 * definition (design 87 §11) — crediting 0 here drifted the lot's stored basis below
 * its market value forever, which `_unrealizedGainSplit` then priced as embedded CGT.
 * The interest is taxed as ordinary income when it accrues, so raising basis with it
 * cannot shelter anything; there is no capital gain on cash to shelter.
 *
 * @param {object} opts
 * @param {object} opts.state
 * @param {string} opts.stateKey
 * @param {string} opts.rateKey       - SAVINGS_US / SAVINGS_AU key into effectiveInterestRates
 * @param {number} opts.fallbackRate  - Annual rate used when the map has no entry
 * @param {number} [opts.factor=1/12] - Annual→period scale (1/12 = monthly)
 * @returns {{ amount: number, holdingActions: HoldingTransactAction[] }}
 */
export function computeHoldingsCashInterest({ state, stateKey, rateKey, fallbackRate, factor = 1 / 12 }) {
  const account  = state?.[stateKey];
  const holdings = account?.holdings ?? [];
  const rates    = state?.effectiveInterestRates ?? {};
  const rate = (stateKey != null ? rates[`${rateKey}::${stateKey}`] : undefined)
    ?? (rateKey != null ? rates[rateKey] : undefined)
    ?? fallbackRate;

  let total = 0;
  const holdingActions = [];
  for (const h of holdings) {
    if (!h || h.allocation !== 'CASH') continue;
    const mv       = h.marketValue ?? 0;
    const interest = +(mv * rate * factor).toFixed(2);
    if (interest === 0) continue;
    total += interest;
    holdingActions.push(new HoldingTransactAction({
      stateKey, holdingId: h.id, marketValueDelta: interest, costBasisDelta: interest,
      // New money credited to the sleeve, so UNITS by nature. Inert today because CASH is
      // never unitised (a currency unit has no price to buy at), and correct in advance if
      // that ever changes — which is cheaper than leaving the next author to re-derive it.
      valueKind: VALUE_KIND.UNITS,
    }));
  }
  return { amount: +total.toFixed(2), holdingActions };
}

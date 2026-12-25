/*
 * Copyright (c) 2026 Terry Packer.
 *
 * Licensed under the Apache License, Version 2.0 (the "License");
 * you may not use this file except in compliance with the License.
 * You may obtain a copy of the License at
 *
 *     http://www.apache.org/licenses/LICENSE-2.0
 */

import { OneOffEvent }                    from '../../simulation-framework/events/one-off-event.js';
import { EventSeries }                   from '../../simulation-framework/events/event-series.js';
import { MarketIndexReducer, MarketIndexStepHandler, buildMarketIndexStepSeries } from '../../finance/economic-regimes/market-index.js';
import { EquityYearOpenHandler, buildEquityYearOpenSeries } from '../../finance/economic-regimes/equity-year-open.js';
import { EQUITY_EARNINGS_CADENCES, DEFAULT_EQUITY_EARNINGS_CADENCE, isMonthlyEarnings } from '../../finance/holdings/earnings-cadence.js';
import { DateUtils }                      from '../../simulation-framework/date-utils.js';
import { ValueType }                      from '../../simulation-framework/type-registry.js';
import { RATE_KEYS, RATE_KEY_META, ROLE_TO_RATE_KEY, MEMBER_RATE_KEY_BY_ROLE, INTEREST_RATE_KEYS, CASH_PRIME_KEY_BY_RATE_KEY, SAVINGS_KEY_BY_COUNTRY, EQUITY_SLEEVES, RATE_KEY_CLASS_MEMBERS, PROPERTY_SLEEVES, DEFAULT_EQUITY_BETA, DEFAULT_EQUITY_IDIO, DEFAULT_EQUITY_IDIO_LOCAL, DEFAULT_RE_BETA, DEFAULT_RE_IDIO } from '../../finance/economic-regimes/rate-keys.js';
import { ACCOUNT_ROLES } from '../../finance/state/account-roles.js';
import { MARKET_GROWTH_PARAMS, marketReturnFor, CAPE_FIT } from '../../finance/economic-regimes/market-returns.js';
import { startingShockNote }              from '../starting-shock-note.js';
import { StartingRatesReducer, startingRatesPlan, openingInterestRates, anyStartingParam,
         applyStartingInflation, startingInflationAt, inflationAnchorsFor,
         STARTING_RATE_PARAMS, STARTING_INFLATION_PARAMS } from '../../finance/economic-regimes/starting-rates.js';
import { EquityAnchorReducer, equityAnchorPlan, EQUITY_NEAR_TERM_BASES, EQUITY_NEAR_TERM_BASIS_LABELS,
         DEFAULT_EQUITY_NEAR_TERM_YEARS, DEFAULT_EQUITY_ANCHOR_GLIDE_YEARS, DEFAULT_EQUITY_ANCHOR_NEAR_SHARE } from '../../finance/economic-regimes/equity-anchor.js';
import { RegimeApplyReducer }             from '../../finance/economic-regimes/regime-apply-reducer.js';
import { PrimeRelinkReducer }             from '../../finance/economic-regimes/prime-relink-reducer.js';
import { AddRegimeReducer }               from '../../finance/economic-regimes/add-regime-reducer.js';
import { RemoveRegimeReducer }            from '../../finance/economic-regimes/remove-regime-reducer.js';
import { RevalueAssetReducer }            from '../../finance/economic-regimes/revalue-asset-reducer.js';
import { BondPriceAdjustReducer }         from '../../finance/economic-regimes/bond-price-adjust-reducer.js';
import { BondMaturityReducer, BondMaturityHandler, buildBondMaturitySeed, bondRedeemedToCashRecordReducer } from '../../finance/economic-regimes/bond-maturity-reducer.js';
import { YieldCurveReducer }              from '../../finance/economic-regimes/yield-curve-reducer.js';
import { YieldCurveStepReducer }          from '../../finance/economic-regimes/yield-curve-step-reducer.js';
import { YieldCurveTickHandler }          from '../../finance/economic-regimes/yield-curve-tick-handler.js';
import { EquityReturnReducer }            from '../../finance/economic-regimes/equity-return-reducer.js';
import { EquityReturnStepReducer }        from '../../finance/economic-regimes/equity-return-step-reducer.js';
import { EquityReturnTickHandler, EQUITY_RETURN_MODEL_IDS, EQUITY_RETURN_MODEL_LABELS, DEFAULT_GOLD_RETURN_VOL } from '../../finance/economic-regimes/equity-return-tick-handler.js';
import { bootstrapWindowName, bootstrapWindowWarning, bootstrapPinnedRun, bootstrapStartWarning, LATEST_BOOTSTRAP_FROM, HISTORICAL_FIRST_YEAR, HISTORICAL_LAST_YEAR } from '../../finance/economic-regimes/bootstrap-window.js';
import { InflationTickHandler, INFLATION_MODEL_IDS, INFLATION_MODEL_LABELS, jointInflationActive, inflationProcessConfig } from '../../finance/economic-regimes/inflation-tick-handler.js';
import { stockBondCorrelationOf, stockBondCorrelationActive } from '../../finance/economic-regimes/stock-bond-correlation.js';
import { InflationStepReducer }           from '../../finance/economic-regimes/inflation-step-reducer.js';
import { InflationPathReducer }           from '../../finance/economic-regimes/inflation-path-reducer.js';
import { PropertyReturnStepReducer }      from '../../finance/economic-regimes/property-return-step-reducer.js';
import { PropertyReturnTickHandler }      from '../../finance/economic-regimes/property-return-tick-handler.js';
import { shapeDelta, tipsExpectationSpec } from '../../finance/economic-regimes/yield-curve.js';
import { EconomicShockHandler }           from '../../finance/economic-regimes/economic-shock-handler.js';
import { EconomicRecoveryTickHandler }    from '../../finance/economic-regimes/economic-recovery-tick-handler.js';
import { FX_PROCESS_MODEL_IDS }           from '../../finance/fx/fx-process-models.js';
import { FxService, regimesContributesFxProcess, DEFAULT_FX_EQUITY_CORRELATION } from '../../finance/fx/fx-service.js';
import { DEFAULT_FX_LONG_RUN_USD_AUD } from '../../finance/fx/fx-long-run.js';
import { FxTickHandler }                  from '../../finance/fx/fx-tick-handler.js';
import { FxRefreshReducer }               from '../../finance/fx/fx-refresh-reducer.js';
import { FxProcessReducer }               from '../../finance/fx/fx-process-reducer.js';
import { FxPppReducer }                   from '../../finance/fx/fx-ppp-reducer.js';
import { FxStepApplyReducer }             from '../../finance/fx/fx-step-apply-reducer.js';
import { HedgeYearEndHandler, HedgeYearEndReducer, buildHedgeYearEndSeries } from '../../finance/fx/hedge-year-end.js';
import { DEFAULT_HEDGE_FOREIGN_CASH_RATE, DEFAULT_HEDGE_COST } from '../../finance/holdings/currency-overlay.js';
import { SHOCK_LIBRARY, SHOCK_PRESET_OPTIONS } from '../../finance/economic-shocks/shock-library.js';
import { drawShockArrivals, applyShockArrivals } from '../../finance/economic-shocks/shock-arrival.js';
import { BEHAVIORAL_STRATEGY_REGISTRY }       from '../../finance/behavioral/behavioral-strategy-registry.js';

/**
 * Resolve the rate key for a RealProperty or Collectible (design 28 §4, Step 8).
 *
 * When a RealProperty has a `market` code, the rate key is `REAL_ESTATE_{market}`,
 * enabling regional shocks (e.g. `REAL_ESTATE_US-SF-BAY`). Falls back to the
 * country-level key (`REAL_ESTATE_US` / `REAL_ESTATE_AU`) when `market` is null.
 * Collectibles always use `RATE_KEYS.COLLECTIBLE`.
 */
export function resolvePropertyRateKey(asset) {
  if (asset.kind === 'collectible') return RATE_KEYS.COLLECTIBLE;
  const country = (asset.country ?? 'US').toUpperCase();
  if (asset.market) return `REAL_ESTATE_${asset.market}`;
  return RATE_KEYS[`REAL_ESTATE_${country}`] ?? `REAL_ESTATE_${country}`;
}

/**
 * Build the rateKey → [stateKey, ...] map for SCALAR assets — real properties and
 * collectibles. These carry a single `value` and no holdings, so a rate key is the
 * only signal available for deciding whether a shock touches them.
 *
 * Real properties: resolvePropertyRateKey() (market-aware; design 28 §4 Step 8).
 * Collectibles: RATE_KEYS.COLLECTIBLE.
 *
 * Accounts are deliberately ABSENT. They used to be mapped here by
 * `ROLE_TO_RATE_KEY[acct.role]`, which made a shock's level effect select whole
 * accounts: a −40 % EQUITY_US crash marked down every sleeve of every equity-role
 * account, including its cash and bonds. Accounts are now scanned holding-by-holding
 * (see `allAccountStateKeys` and RevalueAssetReducer), so the sleeve's own
 * allocation decides, and the account's role is irrelevant.
 */
function buildRateKeyToStateKeys(realProperties = [], collectibles = []) {
  const map = {};
  const addEntry = (rateKey, stateKey) => {
    if (!rateKey || !stateKey) return;
    if (!map[rateKey]) map[rateKey] = [];
    map[rateKey].push(stateKey);
  };

  for (const prop of realProperties) {
    addEntry(resolvePropertyRateKey(prop), prop.stateKey);
  }
  for (const col of collectibles) {
    addEntry(resolvePropertyRateKey(col), col.stateKey);
  }
  return map;
}

/**
 * The four per-MARKET equity growth params (design 90 §7.2; declared by design 98 W1 —
 * before that `collectBaseGrowthRates` read them but no schema declared them, so the
 * market axis ran at four constants nobody could set).
 *
 * One table feeds both `paramSchema()` and `collectBaseGrowthRates`, so the editable
 * default and the value the sim falls back to cannot drift apart. The ORDER is
 * load-bearing: it is the key order of `baseGrowthRates`, and whole-state fixtures
 * compare that JSON exactly.
 */
//
// Design 99 §2: each market authors its TOTAL return and the dividend YIELD inside it.
// They are the ONLY equity rates — accounts carry none and derive their growth from
// their holdings. Price growth is `total − yield` where a dividend handler pays the yield
// out (taxable accounts); a wrapper grows by the total and reports the yield as a slice
// of it. The keys keep their W1 names (`*GrowthRate`) so saved values carry over.
//
// The table itself lives in `finance/economic-regimes/market-returns.js` (design 99 P3)
// so the account editor can read it without importing this toolset; re-exported here for
// every existing importer.
export { MARKET_GROWTH_PARAMS, marketReturnFor, applySeverity };

/** Per-market dividend yields, `rateKey → yield` (design 99 §2). Read by `baseDividendYield`. */
function collectMarketDividendYields(p) {
  return Object.fromEntries(MARKET_GROWTH_PARAMS.map(m => [m.rateKey, p[m.yieldKey] ?? m.yieldDefault]));
}

/**
 * Collect base growth rates from scenario parameters.
 *
 * @param {object} p        - scenario parameters
 * @param {object} anchors  - each market's anchor in the plan's first year (equityAnchorPlan)
 */
function collectBaseGrowthRates(p, anchors) {
  return {
    // Per-MARKET total return (design 90 §7.2; design 99 §2). The ONLY equity rate: a
    // holding earns the market it tracks, in any account — no per-account or per-wrapper
    // override is seeded since design 99 P2. A regime shock on a market key therefore
    // reaches every holding on it directly.
    //
    // Design 98 M2's ONE systematic draw (`equityAnchorShift`) is inside the anchor,
    // upstream of regimes and the design 74 path, so it reaches every holding on a market
    // key and nothing else (gold, bonds and cash are their own keys). Design 141: the anchor
    // is the near-term value here, and EquityAnchorReducer moves it each year.
    ...Object.fromEntries(MARKET_GROWTH_PARAMS.map(m => [m.rateKey, anchors[m.rateKey]])),
    // Gold (design 56 §7) — a commodity return on its own key, decoupled from equity
    // and Prime. A GOLD holding (rateKey='GOLD') grows at this rate via
    // computeHoldingsGrowth; regime shocks may target GOLD directly (it is not a
    // member of any equity class, so an equity crash does not touch it).
    [RATE_KEYS.GOLD]:                p.goldGrowthRate      ?? 0.05,
  };
}

/*
 * The per-ROLE wrapper growth rates (`rothGrowthRate` … `superGrowthRate`) and the
 * `collectRoleGrowthRates` / `ROLE_GROWTH_PARAMS` that seeded them are RETIRED by design
 * 99 P2. Design 90 §7.5 kept them only until the §7.3 market sub-axis could express an
 * account's mix; it can, so an account now earns what its holdings' markets earn. A
 * saved value is dropped by `retireRateParams`, with a warning when it differs from what
 * the market now gives.
 */

/**
 * Collect base interest rates from scenario parameters.
 */
function collectBaseInterestRates(p) {
  const rates = {};
  if (p.usSavingsInterestRate    != null) rates[RATE_KEYS.SAVINGS_US]      = p.usSavingsInterestRate;
  if (p.fixedIncomeInterestRate  != null) rates[RATE_KEYS.FIXED_INCOME_US] = p.fixedIncomeInterestRate;
  if (p.auSavingsInterestRate    != null) rates[RATE_KEYS.SAVINGS_AU]      = p.auSavingsInterestRate;
  if (p.auFixedIncomeInterestRate != null) rates[RATE_KEYS.FIXED_INCOME_AU] = p.auFixedIncomeInterestRate;
  // Central-bank Prime rates (design 56 §3). Seeded here so the per-account
  // `Prime + primeSpread` derivation (seedPerAccountRates) and, in Phase 2,
  // RegimeApplyReducer can move them like any other interest series.
  if (p.usPrimeRate              != null) rates[RATE_KEYS.PRIME_US]        = p.usPrimeRate;
  if (p.auPrimeRate              != null) rates[RATE_KEYS.PRIME_AU]        = p.auPrimeRate;
  return rates;
}

/**
 * Collect the per-country yield-curve SHAPE overlays (design 67 §3, representation C).
 * Each is an array of `{ tenor, spread }` anchor points added on top of the
 * `FIXED_INCOME_{country}` level. An absent/empty shape ⇒ a flat curve (every spread
 * 0 ⇒ every tenor returns the level anchor), byte-identical to the pre-67 single rate.
 */
function collectYieldCurves(p) {
  return {
    US: Array.isArray(p.usYieldCurveShape) ? p.usYieldCurveShape : DEFAULT_YIELD_CURVE_SHAPE,
    AU: Array.isArray(p.auYieldCurveShape) ? p.auYieldCurveShape : DEFAULT_YIELD_CURVE_SHAPE,
  };
}

/**
 * Default upward-sloping curve shape (design 67 §5). Anchored at the 5y level point
 * (spread 0): shorter bonds yield less, longer bonds earn a term premium. Applied to
 * both countries unless a scenario overrides `usYieldCurveShape` / `auYieldCurveShape`.
 */

const DEFAULT_YIELD_CURVE_SHAPE = Object.freeze([
  { tenor: 1,  spread: -0.010 },
  { tenor: 5,  spread:  0.000 },
  { tenor: 10, spread:  0.006 },
  { tenor: 30, spread:  0.012 },
]);

/**
 * Seed per-account rate keys `<memberKey>::<stateKey>` (design 55 §8) into the
 * already-built base growth/interest maps. Each account's own `growthRate` /
 * `interestRate` (set via its generated per-account param) overrides the shared
 * type-level baseline; an unset rate inherits the baseline, so single-rate
 * scenarios stay byte-for-byte identical. `computeHoldingsGrowth` reads the
 * `<memberKey>::<stateKey>` key and RegimeApplyReducer fans class shocks onto it,
 * so per-account rates coexist with regimes.
 *
 * Prime-relative cash (design 56 §5): when a cash account's member key is
 * Prime-linkable (`CASH_PRIME_KEY_BY_RATE_KEY`) and it carries a `primeSpread`, the
 * per-account rate is `Prime(country) + primeSpread` instead of its absolute
 * `interestRate` — so a Prime move fans out to every linked cash account. The Prime
 * series must already be seeded into `baseInterestRates` (collectBaseInterestRates
 * runs first). An absent spread (or missing Prime) falls back to the legacy absolute
 * path, keeping pre-56 scenarios byte-for-byte identical.
 *
 * Returns the Prime **links** — `{ stateKey, savKey, primeKey, spread }` for every cash
 * key seeded as `Prime + spread` — so PrimeRelinkReducer can re-derive each account's
 * effective rate when Prime moves at runtime (design 56 §5, Phase 2b). Cash accounts
 * (step 1) and cash sleeves on non-cash accounts (step 2) both produce a link.
 *
 * Mutates `baseGrowthRates` / `baseInterestRates` in place.
 */
function seedPerAccountRates(accounts, baseInterestRates) {
  const primeLinks = [];
  for (const acct of accounts ?? []) {
    const stateKey  = acct?.stateKey;
    if (!stateKey) continue;
    const memberKey = MEMBER_RATE_KEY_BY_ROLE[acct?.role];

    // 1. Primary sleeve rate from the account's role member key (equity growth, or
    //    savings/fixed-income interest). Cash accounts take their `Prime + primeSpread`
    //    here (their member key is a cash key); everything else uses its absolute rate.
    //
    //    CASH accounts only since design 99 P3b. An equity account seeds nothing (P2): its
    //    holdings resolve to their bare market keys. A fixed-income account seeds nothing
    //    either: its bonds earn their own coupons, else the country's FIXED_INCOME_* level.
    //    A bank account's rate is a contract with one institution (D-5), so it alone
    //    keeps an account-level rate — Prime + spread, or a legacy absolute.
    if (memberKey && CASH_PRIME_KEY_BY_RATE_KEY[memberKey] != null) {
      const baseMap    = baseInterestRates;
      const primeKey = CASH_PRIME_KEY_BY_RATE_KEY[memberKey];
      const prime    = primeKey != null ? baseInterestRates[primeKey] : undefined;
      let perVal;
      if (primeKey != null && acct.primeSpread != null && prime != null) {
        perVal = prime + acct.primeSpread;
        primeLinks.push({ stateKey, savKey: memberKey, primeKey, spread: acct.primeSpread });
      } else {
        perVal = acct.interestRate ?? baseMap[memberKey];
      }
      if (perVal != null) baseMap[`${memberKey}::${stateKey}`] = perVal;
    }

    // 2. Cash-sleeve rate for a NON-cash account carrying a `primeSpread` (design 56 §6):
    //    a `CASH` holding resolves to `SAVINGS_{country}` and reads the per-account key,
    //    so seed `SAVINGS_{country}::<stateKey> = Prime + primeSpread`. Cash accounts
    //    already covered this in step 1 (their member key IS the cash key).
    // A loan's `primeSpread` is a *loan* rate resolved by LoanPaymentHandler
    // (design 56 Phase 3), NOT a cash-sleeve earnings rate — skip it here so it never
    // seeds a bogus `SAVINGS_*::<loanKey>`. Offsets carry no primeSpread (Decision 7).
    const isCashAccount = CASH_PRIME_KEY_BY_RATE_KEY[memberKey] != null;
    const isLiability   = acct.type === 'loan' || acct.type === 'offset';
    if (acct.primeSpread != null && !isCashAccount && !isLiability) {
      const savKey   = SAVINGS_KEY_BY_COUNTRY[acct.country];
      const primeKey = savKey ? CASH_PRIME_KEY_BY_RATE_KEY[savKey] : null;
      const prime    = primeKey != null ? baseInterestRates[primeKey] : undefined;
      if (savKey && prime != null) {
        baseInterestRates[`${savKey}::${stateKey}`] = prime + acct.primeSpread;
        primeLinks.push({ stateKey, savKey, primeKey, spread: acct.primeSpread });
      }
    }
  }
  return primeLinks;
}

/**
 * Is `rk` an equity rate key: one of the equity sleeves (`EQUITY_US` …), or a member key a
 * sleeve fans out to (`RATE_KEY_CLASS_MEMBERS`)?
 *
 * @param {string} rk
 * @returns {boolean}
 */
function isEquityRateKey(rk) {
  return EQUITY_SLEEVES.includes(rk)
    || EQUITY_SLEEVES.some(sleeve => RATE_KEY_CLASS_MEMBERS[sleeve]?.includes(rk));
}

/**
 * Apply a severity value to a resolved FinancialShock, re-deriving the
 * equityRevaluation multiplier so severity is the single canonical knob.
 */
function applySeverity(shock, severity) {
  const headline = Math.abs(shock.severity ?? 0);
  const target   = Math.abs(severity);
  if (!headline) return { ...shock, severity };

  // `severity` is the episode's TROUGH DEPTH, and since design 21 §21 the trough is
  // composed from a level break PLUS a forward-return drag rather than being the level
  // break alone. So severity can no longer just overwrite the multiplier: it scales the
  // whole shock — every level entry and every leg's EQUITY returnAdjustment — by the ratio to
  // the preset's own headline depth. Scaling only the level would sweep a preset toward
  // its old instant-break shape at one end of an MC range and away from it at the other,
  // which is a change of SHAPE disguised as a change of magnitude.
  const k = target / headline;

  const scaleLevel = (lv) => {
    if (!lv) return lv;
    const one = (e) => ({ ...e, multiplier: -Math.abs((e?.multiplier ?? 0) * k) });
    return Array.isArray(lv) ? lv.map(one) : one(lv);
  };
  // Only EQUITY keys scale (design 121 §7). `severity` measures the equity trough, so it has no
  // standing over a bond or gold leg. Scaling those drifted apart pairs a rates leg sets equal —
  // a fixed-income `returnAdjustment` moved while its `interestRateAdjustment` did not, so a
  // swept bond's coupon and its return disagreed — and would make a deeper equity draw a bigger
  // gold gain, which no measurement supports.
  const scaleReturns = (regime) => {
    if (!regime?.returnAdjustment) return regime;
    const scaled = {};
    for (const [rk, v] of Object.entries(regime.returnAdjustment)) {
      scaled[rk] = isEquityRateKey(rk) ? v * k : v;
    }
    return { ...regime, returnAdjustment: scaled };
  };

  const out = { ...shock, severity };
  if (shock.levelEffects?.equityRevaluation) {
    out.levelEffects = { ...shock.levelEffects,
      equityRevaluation: scaleLevel(shock.levelEffects.equityRevaluation) };
  }
  if (Array.isArray(shock.legs)) {
    out.legs = shock.legs.map(leg => ({ ...leg, regime: scaleReturns(leg.regime) }));
  } else if (shock.regime) {
    out.regime = scaleReturns(shock.regime);
  }
  return out;
}

/**
 * Resolve a single shock array entry into a full FinancialShock object.
 *
 * Two forms are accepted:
 *   { preset: 'MARKET_CRASH_2008_LITE', startDate: '2030-01-01' }
 *     → looks up the template from SHOCK_LIBRARY and merges in startDate
 *   { shockId: '...', startDate: ..., levelEffects: ..., ... }
 *     → used as-is (custom / legacy full-object form)
 *
 * When item.severity is set (e.g. written by an MC sweep via set()), it is
 * applied to the resolved shock and the equityRevaluation multiplier is
 * re-derived.  This makes severity the single canonical knob for any shock index.
 *
 * Returns null if the entry is empty or cannot be resolved.
 */
function resolveShockEntry(item) {
  if (!item) return null;

  // Library-reference form: { preset, startDate[, severity] }
  if (item.preset && item.preset !== 'none') {
    const template = SHOCK_LIBRARY[item.preset];
    if (!template) return null;
    const startDate = item.startDate instanceof Date
      ? item.startDate
      : (item.startDate ? new Date(item.startDate) : null);
    if (!startDate || Number.isNaN(startDate.getTime())) return null;
    let resolved = { ...template, startDate };
    if (item.severity != null) resolved = applySeverity(resolved, item.severity);
    return resolved;
  }

  // Full custom-object form: must have shockId; apply severity if present
  if (item.shockId) {
    if (item.severity != null) return applySeverity(item, item.severity);
    return item;
  }

  return null;
}

/**
 * A leg's start offset in months from its shock's `startDate` (design 121 §3.1). Absent means 0.
 * Anything else that is not a non-negative integer is an authoring error, and a silent 0 would
 * put a leg meant for the 1980s in force on day one, so it throws naming the shock and leg.
 */
function legStartMonths(shock, leg) {
  const m = leg?.startMonths;
  if (m == null) return 0;
  if (!Number.isInteger(m) || m < 0) {
    throw new Error(`Shock "${shock.shockId}" leg "${leg.id ?? '?'}": startMonths must be a `
      + `non-negative integer, got ${JSON.stringify(m)}`);
  }
  return m;
}

const _warnedBootstrapWindow = new Set();
/**
 * The bootstrap window for the equity handler (design 133), printing the joint-mode clamp
 * once per process: every Monte Carlo path compiles, and the warning is about the plan.
 */
function _bootstrapWindowWithWarning(p) {
  const w = bootstrapWindowName(p);
  _warnOnce(bootstrapWindowWarning(p));
  return w;
}

/** The pinned first block (design 133 §4), with its joint-mode warning printed once. */
function _bootstrapPinnedWithWarning(p) {
  const pinned = bootstrapPinnedRun(p);
  _warnOnce(bootstrapStartWarning(p));
  return pinned;
}

function _warnOnce(msg) {
  if (msg && !_warnedBootstrapWindow.has(msg)) { _warnedBootstrapWindow.add(msg); console.warn(msg); }
}

/**
 * Schedule ECONOMIC_SHOCK + ECONOMIC_RECOVERY_TICK events for one resolved shock.
 *
 * A leg with `startMonths` > 0 (design 121 §3) is split off at schedule time: legs are grouped by
 * offset and each group becomes an ordinary ECONOMIC_SHOCK on `startDate + startMonths`, carrying
 * only its own legs and its own `startDate`. Nothing downstream learns about delay — the handler,
 * the reducers, the recovery curves and every `activeRegimes` tag reader see a shock arriving on
 * its date. The alternative, a post-dated regime, would be live on arrival: every recovery curve
 * returns 1 for t < 0, and a dozen reducers read the regime stack as "in force now".
 *
 * - The shockId is shared by every group, so regime ids (`regime-<shockId>-<legId>`) are
 *   unchanged and the behavioral strategies' fire-once-per-shock bookkeeping still sees one
 *   episode.
 * - `levelEffects` fire once, with the offset-0 group. With no leg at 0 they still fire on the
 *   shock's own `startDate`, as a group with no legs, so the level break stays dated to the
 *   episode rather than to its first delayed leg.
 * - Severity was applied before this point (`resolveShockEntry`), so every group carries the
 *   swept values, and a `startDate` sweep moves every group together.
 * - A group starting on or after `endDate` is dropped. For a custom shock that is likely an
 *   authoring slip, so it warns naming the shock and legs. A preset's later phases running past
 *   a plan's end is ordinary (a 2045 stagflation in a run to 2060), and a warning there would
 *   print on every Monte Carlo and optimizer compile, so `warnDropped` is off for presets.
 *
 * Absent any offset the shock is scheduled exactly as before, object for object.
 *
 * @param {object} shock    — a resolved FinancialShock
 * @param {Array}  events   — receives the scheduled events
 * @param {Date}  [endDate] — the run's end; groups at or after it are dropped
 * @param {boolean} [warnDropped] — warn when a group is dropped
 */
function scheduleShock(shock, events, endDate = null, warnDropped = true) {
  const startDate = shock.startDate instanceof Date ? shock.startDate : new Date(shock.startDate);
  const legs = Array.isArray(shock.legs) && shock.legs.length ? shock.legs : null;
  if (!legs || legs.every(l => legStartMonths(shock, l) === 0)) {
    scheduleShockGroup(shock, startDate, 0, events);
    return;
  }

  const byOffset = new Map();
  for (const leg of legs) {
    const off = legStartMonths(shock, leg);
    if (!byOffset.has(off)) byOffset.set(off, []);
    byOffset.get(off).push(leg);
  }
  if (!byOffset.has(0)) byOffset.set(0, []);   // the level effects' own date

  const { levelEffects, ...withoutLevel } = shock;
  for (const off of [...byOffset.keys()].sort((a, b) => a - b)) {
    const groupLegs = byOffset.get(off);
    const date      = DateUtils.addMonths(startDate, off);
    if (endDate && date >= endDate) {
      if (warnDropped) console.warn(`Shock "${shock.shockId}": leg(s) ${groupLegs.map(l => `"${l.id}"`).join(', ')} `
        + `start ${off} months after ${startDate.toISOString().slice(0, 10)}, on or after the `
        + 'end of the run, and are dropped');
      continue;
    }
    // A level-only group carries `regime: null` too: with no legs the handler would otherwise
    // fall back to a shock-level regime, which a legged shock never meant to apply.
    const group = off === 0
      ? { ...shock, startDate: date, legs: groupLegs, ...(groupLegs.length ? {} : { regime: null }) }
      : { ...withoutLevel, startDate: date, legs: groupLegs };
    scheduleShockGroup(group, startDate, off, events);
  }
}

/**
 * One ECONOMIC_SHOCK on `shockStart + offsetMonths`, and the monthly recovery ticks spanning its
 * longest leg. Tick dates count from the shock's own start so a delayed group's ticks land on the
 * same calendar days as an undelayed shock's would.
 */
function scheduleShockGroup(shock, shockStart, offsetMonths, events) {
  const startDate = offsetMonths ? DateUtils.addMonths(shockStart, offsetMonths) : shockStart;
  // Ticks have to span the LONGEST leg (design 21 §18.6). A multi-leg shock whose ticks stopped
  // at the equity leg's horizon would leave the slower leg's recovery factor un-recomputed
  // between period boundaries — it would still decay, but in yearly steps, which is exactly
  // the resolution the tick series exists to provide.
  // A level-only group (design 121 §3.2: no leg at offset 0, `regime: null`) has no curve to tick.
  const legDurations = (Array.isArray(shock.legs) && shock.legs.length)
    ? shock.legs.map(l => l.recovery?.durationMonths ?? 12)
    : (shock.regime === null ? [] : [shock.recovery?.durationMonths ?? 12]);
  const durationMonths = legDurations.length ? Math.max(...legDurations) : 0;

  events.push(new OneOffEvent({
    name:    shock.name ?? `Economic Shock (${shock.shockId})`,
    type:    'ECONOMIC_SHOCK',
    date:    startDate,
    data:    { shock },
    enabled: true,
    color:   '#B71C1C',
  }));

  for (let m = 1; m <= durationMonths; m++) {
    events.push(new OneOffEvent({
      name:    `Recovery Tick ${m}/${durationMonths} (${shock.shockId})`,
      type:    'ECONOMIC_RECOVERY_TICK',
      date:    DateUtils.addMonths(shockStart, offsetMonths + m),
      data:    { shockId: shock.shockId },
      enabled: true,
      color:   '#E57373',
    }));
  }
}

/**
 * Compile an optional Prime **schedule** (design 56 §3/§5, Phase 2b item 3) into scheduled
 * regime adjustments on `PRIME_US`/`PRIME_AU`. The schedule is an array of
 * `[{ year, PRIME_US, PRIME_AU }]` **absolute** policy rates, each taking effect at the
 * start of its `year` and holding until the next entry (a step / boxcar path).
 *
 * Each entry becomes a permanent (L-profile) regime spanning `[year_i, year_{i+1})` whose
 * `interestRateAdjustment` is the entry's absolute rate **minus the Prime seed**
 * (`usPrimeRate`/`auPrimeRate`). Because the windows don't overlap, exactly one is active
 * at a time, so `effective[PRIME] = seed + (absolute − seed) = absolute` during its window
 * — and PrimeRelinkReducer then fans that move onto every linked cash account. An entry
 * names only the countries it moves; the last entry runs through sim end. Reuses the shock
 * scheduling path (EconomicShockHandler → ADD_REGIME_APPLY), so no new event type.
 */
function schedulePrimeRateSteps(schedule, p, startDate, endDate, events) {
  if (!Array.isArray(schedule) || schedule.length === 0) return;
  const seed = { PRIME_US: p.usPrimeRate ?? 0.045, PRIME_AU: p.auPrimeRate ?? 0.0435 };
  const entries = schedule
    .filter(e => e && Number.isFinite(e.year))
    .sort((a, b) => a.year - b.year);
  const endBoundYear = endDate.getUTCFullYear() + 1;   // cover through the final period

  for (let i = 0; i < entries.length; i++) {
    const entry    = entries[i];
    const nextYear = (i + 1 < entries.length) ? entries[i + 1].year : endBoundYear;
    const durationMonths = (nextYear - entry.year) * 12;
    if (durationMonths <= 0) continue;                 // duplicate / out-of-order year

    const interestRateAdjustment = {};
    for (const key of ['PRIME_US', 'PRIME_AU']) {
      if (entry[key] != null) interestRateAdjustment[key] = entry[key] - seed[key];
    }
    if (Object.keys(interestRateAdjustment).length === 0) continue;

    scheduleShock({
      shockId:   `PRIME_SCHED_${entry.year}`,
      name:      `Prime Schedule ${entry.year}`,
      startDate: new Date(Date.UTC(entry.year, 0, 1)),
      regime:    { interestRateAdjustment },
      recovery:  { profile: 'L', durationMonths },
    }, events);
  }
}

/**
 * Compile an optional yield-curve **schedule** (design 67 §6, Phase 3) into scheduled
 * curve-shape twists. The schedule is an array of `[{ year, US:[{tenor,spread}], AU:[…] }]`
 * **absolute** target shapes, each taking effect at the start of its `year` and holding
 * until the next entry (a step / boxcar path, mirroring `schedulePrimeRateSteps`).
 *
 * Each entry becomes a permanent (L-profile) regime spanning `[year_i, year_{i+1})` whose
 * `yieldCurveTwist[cc]` is the **delta** `absShape − baseShape` (`shapeDelta`). Because the
 * windows don't overlap, exactly one is active at a time and composes at factor 1, so
 * `yieldCurve[cc] = base + (abs − base) = abs` during its window — the scheduled shape.
 * An entry names only the countries it moves; the last entry runs through sim end.
 */
function scheduleYieldCurveSteps(schedule, p, endDate, events) {
  if (!Array.isArray(schedule) || schedule.length === 0) return;
  const base = collectYieldCurves(p);
  const entries = schedule
    .filter(e => e && Number.isFinite(e.year))
    .sort((a, b) => a.year - b.year);
  const endBoundYear = endDate.getUTCFullYear() + 1;

  for (let i = 0; i < entries.length; i++) {
    const entry    = entries[i];
    const nextYear = (i + 1 < entries.length) ? entries[i + 1].year : endBoundYear;
    const durationMonths = (nextYear - entry.year) * 12;
    if (durationMonths <= 0) continue;                 // duplicate / out-of-order year

    const yieldCurveTwist = {};
    for (const cc of ['US', 'AU']) {
      if (Array.isArray(entry[cc])) yieldCurveTwist[cc] = shapeDelta(entry[cc], base[cc]);
    }
    if (Object.keys(yieldCurveTwist).length === 0) continue;

    scheduleShock({
      shockId:   `YCURVE_SCHED_${entry.year}`,
      name:      `Yield Curve Schedule ${entry.year}`,
      startDate: new Date(Date.UTC(entry.year, 0, 1)),
      regime:    { yieldCurveTwist },
      recovery:  { profile: 'L', durationMonths },
    }, events);
  }
}

/**
 * ECONOMIC_REGIMES toolset — adds a shock-and-regime layer on top of the
 * existing pipeline.
 *
 * The `shocks` parameter accepts an array of shock entries. Each entry can be:
 *   - A library reference: `{ preset: 'MARKET_CRASH_2008_LITE', startDate: '2030-01-01' }`
 *   - A full FinancialShock object with `shockId`, `startDate`, etc.
 *
 * The param schema includes `options: SHOCK_PRESET_OPTIONS` so the UI can
 * render a ShockList editor with a preset dropdown per row.
 *
 * Capabilities: economic-regimes
 * Dependencies: (none; regime layer sits beneath everything)
 */
/**
 * The FX process layer (design 120 §5.3): the USD_AUD rate, its stochastic walk, the FX tick
 * and the reducers that compose the rate. Owned here, not by US_AU_CROSS_BORDER, so a plan
 * with no cross-border toolset can switch it on. Null when nothing reads it, which keeps an
 * AU-only plan with the model at NONE free of FX state. Shares the compile's FxService with
 * the cross-border toolset (`context._fxService`), which keeps the transfer layer.
 *
 * @param {object} context — compile context
 * @returns {{ statePatches: object, events: [], handlers: [], reducers: [] } | null}
 */
/**
 * True when the run starts on 1 January (issue #890), so its start year is a whole tax year.
 * No start date reads as false: the gain harvest then keeps its first-full-year start.
 *
 * @param {Date|string|number|null|undefined} startDate
 */
function _startsOnJan1(startDate) {
  if (startDate == null) return false;
  const d = new Date(startDate);
  return d.getUTCMonth() === 0 && d.getUTCDate() === 1;
}

function _fxProcess(context) {
  if (!regimesContributesFxProcess(context)) return null;
  if (!context._fxService) context._fxService = new FxService();
  return context._fxService.getContributions(
    ['USD', 'AUD'], context.accountService, context.stateRegistry, context.parameters,
    { process: true, transfers: false, simStart: context.startDate, longRun: true });
}

/**
 * The plan's random shock arrivals (design 126 §3), drawn once per compile and shared by
 * `state()` and `schedules()` so the stamped dates are the scheduled ones. Null when no entry
 * draws.
 *
 * @param {object} context — compile context
 * @returns {?Object<string, ?string>}
 */
function _shockArrivals(context) {
  if (context._shockArrivals === undefined) {
    context._shockArrivals = drawShockArrivals(context.parameters?.shocks, {
      seed: context.rngSeed, startDate: context.startDate, endDate: context.endDate,
      spanMonthsOf: shockSpanMonths,
    });
  }
  return context._shockArrivals;
}

/**
 * How long one episode of a shock entry stays in force, in months (design 126 §3.8): the latest
 * `startMonths + recovery.durationMonths` over its legs, or the shock's own recovery when it has
 * none. RATE's default gap, so a shock cannot recur on top of itself.
 *
 * @param {object} entry — a `shocks[]` entry (preset or custom form)
 * @returns {number}
 */
export function shockSpanMonths(entry) {
  const shock = entry?.preset ? (SHOCK_LIBRARY[entry.preset] ?? {}) : (entry ?? {});
  const legs  = Array.isArray(shock.legs) && shock.legs.length ? shock.legs : null;
  const span  = legs
    ? Math.max(...legs.map(l => (l.startMonths ?? 0) + (l.recovery?.durationMonths ?? 12)))
    : (shock.recovery?.durationMonths ?? 12);
  return Math.max(1, span);
}

/**
 * Whether any lot can carry a currency overlay (design 120 §5.1): an authored security
 * declares a hedge ratio. Until one does, the plan gets no `hedgeOverlay` state and no mark
 * event, and every lot grows exactly as before.
 *
 * @param {object} context
 * @returns {boolean}
 */
function _hedgeOverlayActive(context) {
  return (context.securities ?? []).some(s => s?.hedgeRatio != null);
}

/**
 * Whether AU-held gold needs the overlay (design 121 §6.1): the FX layer runs and the plan may
 * hold gold. Gold is a USD price, so a gold lot in an AUD account moves with the AUD — but only
 * the overlay can say so, and it needs `state.hedgeOverlay`'s year-end mark to measure from.
 *
 * @param {object} context
 * @returns {boolean}
 */
function _goldFxActive(context) {
  if (context._goldFxActive === undefined) {
    context._goldFxActive = _fxProcess(context) != null && _planMayHoldGold(context);
  }
  return context._goldFxActive;
}

/**
 * Whether anything in the plan can put GOLD in an account: a positive `GOLD` weight anywhere
 * (a target allocation, a glide path, a pool, an opening mix) or a `GOLD` rate key (a lot or a
 * security). Read off the authored config, never the run's state, so the answer cannot change
 * between an MC path, a rollout and a replay. A miss leaves that plan as it was before design
 * 121 (no currency term on AU gold), never the reverse, so the scan errs on the side of
 * matching: an unrelated GOLD mention only switches on a year-end mark.
 *
 * @param {object} context
 * @returns {boolean}
 */
function _planMayHoldGold(context) {
  const seen = new Set();
  const walk = (v) => {
    if (v === RATE_KEYS.GOLD) return true;
    if (v == null || typeof v !== 'object' || seen.has(v)) return false;
    seen.add(v);
    if (Array.isArray(v)) return v.some(walk);
    for (const [k, x] of Object.entries(v)) {
      if (k === RATE_KEYS.GOLD && typeof x === 'number' && x > 0) return true;
      if (walk(x)) return true;
    }
    return false;
  };
  return walk(context.parameters) || walk(context.accounts) || walk(context.securities);
}

/**
 * `state.hedgeOverlay` (design 120 §5.6): the cash rate standing in for a foreign Prime the
 * plan does not load, the forward-roll cost, and the year-end FX mark the overlay measures f
 * from — seeded at the opening rate when the FX layer runs, empty otherwise (f is then 0).
 */
function _hedgeOverlayState(context) {
  const p = context.parameters;
  return {
    foreignCashRate: p.hedgeForeignCashRate ?? DEFAULT_HEDGE_FOREIGN_CASH_RATE,
    cost:            p.hedgeCost ?? DEFAULT_HEDGE_COST,
    fxMark:          { ...(_fxProcess(context)?.statePatches.effectiveExchangeRates ?? {}) },
    // Design 127 §4.3 — the distribution periods' mark, beside the growth periods' one.
    ...(isMonthlyEarnings(p)
      ? { fxMarkDist: { ...(_fxProcess(context)?.statePatches.effectiveExchangeRates ?? {}) } } : {}),
    // §5.5 — once the sleeve is local-currency, a silent ex-AU lot runs unhedged.
    ...(_sleeveRebased(context) ? { rebased: true } : {}),
  };
}

/**
 * Whether the ex-AU sleeve runs on the local-currency basis (design 120 §5.5): an overlay
 * can run AND a stochastic FX process supplies the currency part of the return. Then every
 * ex-AU lot in an AUD account takes the overlay — a silent one unhedged — so none loses
 * the currency risk the AUD calibration used to carry. With FX at NONE the AUD calibration
 * stays, because a flat rate supplies no currency risk to replace it.
 */
function _sleeveRebased(context) {
  return _hedgeOverlayActive(context) && (context.parameters.fxProcessModel ?? 'NONE') !== 'NONE';
}

/**
 * Whether the equity tick stamps its market shock (design 120 §5.4): the FX process runs here
 * and correlates with equity, or the yield tick does (design 129 §3.3).
 */
function _stampMarketShock(context) {
  const p = context.parameters;
  return ((p.fxProcessModel ?? 'NONE') !== 'NONE' && _fxProcess(context) != null
    && (p.fxEquityCorrelation ?? DEFAULT_FX_EQUITY_CORRELATION) !== 0)
    || stockBondCorrelationActive(p);
}

/**
 * The hedge year-end event runs when it has something to stamp: a moving rate for an
 * overlay to read, or an `INCOME` fund whose carried loss moves even on a flat rate (a
 * negative carry is a hedge loss every year).
 */
function _hedgeYearEndActive(context) {
  return (_hedgeOverlayActive(context) && (_fxProcess(context) != null
    || (context.securities ?? []).some(s => s?.hedgeTaxTreatment === 'INCOME' && s?.hedgeRatio > 0)))
    || _goldFxActive(context);
}

export const ECONOMIC_REGIMES = {
  id: 'ECONOMIC_REGIMES',
  capabilities: ['economic-regimes'],
  dependencies: [],

  types: {
    handlers: [EconomicShockHandler, EconomicRecoveryTickHandler, YieldCurveTickHandler, EquityReturnTickHandler, PropertyReturnTickHandler, InflationTickHandler, FxTickHandler, HedgeYearEndHandler, MarketIndexStepHandler, EquityYearOpenHandler, BondMaturityHandler],
    reducers: [HedgeYearEndReducer, FxRefreshReducer, FxProcessReducer, FxStepApplyReducer, FxPppReducer, RegimeApplyReducer, PrimeRelinkReducer, AddRegimeReducer, RemoveRegimeReducer, RevalueAssetReducer, YieldCurveReducer, YieldCurveStepReducer, EquityReturnReducer, EquityReturnStepReducer, PropertyReturnStepReducer, InflationStepReducer, InflationPathReducer, BondPriceAdjustReducer, BondMaturityReducer],
    actions: [
      { type: 'ADD_REGIME_APPLY',    fields: { regime: ValueType.any() } },
      { type: 'REMOVE_REGIME_APPLY', fields: { regimeId: ValueType.text() } },
      { type: 'YIELD_CURVE_STEP_APPLY', fields: { country: ValueType.text(), deviation: ValueType.number() } },
      // `bootstrap` is the HISTORICAL_BOOTSTRAP block cursor (design 102 §4.3); other models omit it.
      // `marketShock` is the next year's standardized market shock (design 120 §5.4), only
      // when an FX path correlates with it.
      { type: 'EQUITY_RETURN_STEP_APPLY', fields: { marketDev: ValueType.number(), deviation: ValueType.any(), driftComp: ValueType.any(), bootstrap: ValueType.any(), marketShock: ValueType.any(), monthShape: ValueType.any() } },
      { type: 'PROPERTY_RETURN_STEP_APPLY', fields: { marketDev: ValueType.number(), deviation: ValueType.any(), driftComp: ValueType.any() } },
      // Design 103 §4.2. `historicalYear` only in joint mode; `passThrough` only when set.
      // Design 104 adds `primeDeviation` / `primeFloor`, only in "follows inflation" prime mode.
      // Design 103 §10 adds `latent`, the standardized global and per-country factors.
      { type: 'INFLATION_STEP_APPLY', fields: { deviation: ValueType.any(), latent: ValueType.any(), floor: ValueType.number(), historicalYear: ValueType.number(), passThrough: ValueType.any(), primeDeviation: ValueType.any(), primeFloor: ValueType.any() } },
      {
        type: 'REVALUE_ASSET_APPLY',
        fields: {
          rateKey:           ValueType.text(),
          multiplier:        ValueType.number(),
          targetStateKeys:   ValueType.any(),
          holdingsStateKeys: ValueType.any(),
        },
      },
      { type: 'RECOMPUTE_REGIMES', fields: {} },
      // Time-varying FX walk step (design 47), owned here since design 120 §5.3. Declared in
      // US_AU_CROSS_BORDER too, with the same fields, for a cross-border plan without this
      // toolset.
      { type: 'FX_STEP_APPLY', fields: { pair: ValueType.text(), deviation: ValueType.number() } },
      // Design 120 §5.6, §5.7 — the year-end FX mark and INCOME funds' carried losses.
      // Design 127 §4.3 — `distRates`, the distribution periods' mark under MONTHLY earnings.
      { type: 'HEDGE_YEAR_END_APPLY', fields: { rates: ValueType.any(), distRates: ValueType.any(), carriedLoss: ValueType.any() } },
      // Design 127 §4.2 — one sub-annual step of the market index.
      { type: 'MARKET_INDEX_STEP_APPLY', fields: { periodsPerYear: ValueType.number() } },
      // Issue #799 — the dated maturity wake; the reducer reads the date, the action carries nothing.
      { type: 'BOND_MATURITY_APPLY', fields: {} },
      // Issue #889 — a maturity paid cash into these accounts; the rebalancer reinvests it that day.
      { type: 'BOND_REDEEMED_TO_CASH', fields: { stateKeys: ValueType.any() } },
      // ── Behavioral strategy action types (design/29) ──────────────────────
      {
        type: 'STOCK_HARVEST_APPLY',
        fields: {
          stateKey:            ValueType.text(),
          sellAmount:          ValueType.number(),
          sourceHoldingId:     ValueType.text(),
          substituteHoldingId: ValueType.text(),
          // design 94 §8.1h — a substitute the account does not hold yet. Declared because
          // `pickPayload` keeps only declared fields, so an undeclared one never reaches the
          // reducer that has to open the lot.
          substituteSecurityId: ValueType.text(),
          purpose:             ValueType.text(),
          residency:           ValueType.text(),
        },
      },
      // Journal-only: the losing lots the harvester skipped for want of a substitute
      // (design 101 §7.1, replacing `metrics.tlh_skipped_no_substitute`). Declared so
      // `pickPayload` keeps the fields; reduced by a no-op.
      {
        type: 'TLH_NO_SUBSTITUTE',
        fields: {
          count:      ValueType.number(),
          holdingIds: ValueType.any(),
          stateKeys:  ValueType.any(),
        },
      },
      {
        type: 'BEHAVIORAL_PANIC_SELL_APPLY',
        fields: {
          stateKey:        ValueType.text(),
          sourceHoldingId: ValueType.text(),
          sellAmount:      ValueType.number(),
        },
      },
      {
        type: 'OPPORTUNISTIC_REBALANCE_APPLY',
        fields: {
          stateKey: ValueType.text(),
          legs:     ValueType.any(),
        },
      },
      {
        // Design 61 Lever C — taxable-aware target-allocation rebalance.
        type: 'REBALANCE_TO_TARGET_APPLY',
        fields: {
          stateKey: ValueType.text(),
          role:     ValueType.text(),
          taxable:  ValueType.any(),
          country:  ValueType.text(),
          legs:     ValueType.any(),
          intlShare: ValueType.number(),   // the authored market target, when there is one
        },
      },
      {
        // Design 107 §5 — the paycheck trigger. It carries no amount: the destination pool's
        // own `target` plus `amount.toTarget` resolve the demand from the LIVE spend line, so
        // an amount here would be a second answer to a question the pool already answers.
        // `date` is declared because a quarterly paycheck fires three times inside one tax
        // period, and without it the reducer would date all three to the period's start.
        type: 'SPENDING_REFILL',
        fields: { date: ValueType.any() },
      },
      {
        // Design 97 §12.4 — executor 2, the cross-account pool flow. Declared because
        // `pickPayload` keeps only declared fields, and in strict mode an UNDECLARED type
        // throws: the design-97 panel reads this action out of the journal as the record of
        // a refill that actually fired, against `gatedFlows` for the ones that did not.
        type: 'POOL_FLOW_APPLY',
        fields: {
          flowId:     ValueType.text(),
          from:       ValueType.text(),
          to:         ValueType.text(),
          amountBase: ValueType.number(),
          year:       ValueType.number(),
          shapeId:    ValueType.text(),     // the scheduled shape live at the flow
          makesUpFor: ValueType.text(),     // the earlier flow whose gap this one fills (#892)
        },
      },
    ],
  },

  paramSchema(_context) {
    const behavioralStrategyKeys = Object.keys(BEHAVIORAL_STRATEGY_REGISTRY);
    return [
      {
        key:          'shocks',
        label:        'Economic Shocks',
        type:         'ShockList',
        group:        'Economic Shocks',
        mc:           false,
        opt:          false,
        options:      SHOCK_PRESET_OPTIONS,
        defaultValue: [],
        description:  'List of financial shocks to apply. Each entry can reference a library preset or define a custom shock, and either lands on its start date or arrives at random, on the first of a month drawn from the run\'s seed. "Random, in a window" arrives at most once: give the years after the run starts that it may arrive in and the chance it happens at all; a month past the end of the run means it did not arrive. "Random, at a rate" can recur: give how many times a year it arrives on average (0.1 = about once a decade), optionally a cap on the count, and the years it must wait after each arrival (blank = until the previous episode has run its course, which lowers the realised rate). The same seed always draws the same months, and a Monte Carlo path keeps its months in every arm of a comparison.',
      },
      {
        // Design 104: EITHER the schedule OR the inflation link, never both. The default is
        // the schedule mode so a saved plan with a schedule keeps it; with no rows, it's
        // the flat prime setting, as before.
        key:          'primeRateModel',
        label:        'Prime Rate Mode',
        type:         'Enum',
        group:        'Economic Shocks',
        mc:           false,
        opt:          false,
        options:      ['SCHEDULE', 'INFLATION_LINKED'],
        optionLabels: {
          SCHEDULE:         'Fixed, or stepped by the Prime Rate Schedule (default)',
          INFLATION_LINKED: 'Follows inflation — the Prime Rate Schedule is ignored',
        },
        defaultValue: 'SCHEDULE',
        description:  'How the US and AU prime (central-bank policy) rates move during the run. Choose ONE. "Fixed, or stepped by the Prime Rate Schedule": the rates stay at US / AU Prime Rate, except where a Prime Rate Schedule row sets them for a year. "Follows inflation": each year the rates move toward the inflation path the way central banks have since 1955 (design 104), and the schedule is ignored. That mode needs Stochastic Inflation on; Monte Carlo turns inflation on by default. Either way, prime-linked cash accounts and variable-rate loans follow prime plus their spread.',
      },
      {
        key:          'primeSchedule',
        label:        'Prime Rate Schedule',
        type:         'PrimeScheduleList',
        group:        'Economic Shocks',
        mc:           false,
        opt:          false,
        defaultValue: [],
        visibleWhen:  { param: 'primeRateModel', equals: 'SCHEDULE' },
        description:  'Used only when Prime Rate Mode is "Fixed, or stepped by the Prime Rate Schedule" (not with "Follows inflation"). Optional per-year central-bank policy path: each row sets the absolute PRIME_US / PRIME_AU rate taking effect that year and holding until the next row. A step compiles into a scheduled Prime move that fans out to every Prime-linked cash account and variable loan (design 56 §5).',
      },
      {
        key:          'primeInflationResponseUs',
        label:        'Prime Follows Inflation — US Response (β)',
        type:         'Number',
        group:        'Economic Shocks',
        mc:           false,
        opt:          false,
        defaultValue: 1.3,
        visibleWhen:  { param: 'primeRateModel', equals: 'INFLATION_LINKED' },
        description:  'How far the US policy rate eventually moves per point of inflation above or below its anchor: 1.3 means a sustained +1 point of inflation ends up raising prime 1.3 points. Measured at 1.27–1.31 on US rates 1955–2025 (1.98 since 1983). Above 1 is the "Taylor principle": real rates rise when inflation does. Only used when Prime Rate Mode is "Follows inflation".',
      },
      {
        key:          'primeInflationResponseAu',
        label:        'Prime Follows Inflation — AU Response (β)',
        type:         'Number',
        group:        'Economic Shocks',
        mc:           false,
        opt:          false,
        defaultValue: 1.3,
        visibleWhen:  { param: 'primeRateModel', equals: 'INFLATION_LINKED' },
        description:  'How far the AU cash rate eventually moves per point of AU inflation above or below its anchor. Defaults to the US post-war value; the RBA measured 1.76 over 1991–2024, a short and calm sample. Only used when Prime Rate Mode is "Follows inflation".',
      },
      {
        key:          'primeInflationSmoothingUs',
        label:        'Prime Follows Inflation — US Smoothing (ρ)',
        type:         'Number',
        group:        'Economic Shocks',
        mc:           false,
        opt:          false,
        defaultValue: 0.6,
        visibleWhen:  { param: 'primeRateModel', equals: 'INFLATION_LINKED' },
        description:  'How gradually the US rate moves: the share of last year\'s gap it keeps. 0.6 closes 40% of the gap to its target each year; 0 moves all the way at once; closer to 1 is slower. Measured at 0.61–0.63 on US rates 1955–2025. Only used when Prime Rate Mode is "Follows inflation".',
      },
      {
        key:          'primeInflationSmoothingAu',
        label:        'Prime Follows Inflation — AU Smoothing (ρ)',
        type:         'Number',
        group:        'Economic Shocks',
        mc:           false,
        opt:          false,
        defaultValue: 0.75,
        visibleWhen:  { param: 'primeRateModel', equals: 'INFLATION_LINKED' },
        description:  'How gradually the AU cash rate moves: the share of last year\'s gap it keeps. 0.75 is the RBA\'s measured value for 1991–2024 (25% of the gap a year). Only used when Prime Rate Mode is "Follows inflation".',
      },
      {
        key:          'primeFloorUs',
        label:        'Prime Follows Inflation — US Floor',
        type:         'Number',
        group:        'Economic Shocks',
        mc:           false,
        opt:          false,
        defaultValue: 0.0025,
        visibleWhen:  { param: 'primeRateModel', equals: 'INFLATION_LINKED' },
        description:  'The lowest the US policy rate can go when following inflation (0.0025 = 0.25%, where the Fed held it in 2009–15 and 2020–21). Only used when Prime Rate Mode is "Follows inflation".',
      },
      {
        key:          'primeFloorAu',
        label:        'Prime Follows Inflation — AU Floor',
        type:         'Number',
        group:        'Economic Shocks',
        mc:           false,
        opt:          false,
        defaultValue: 0.001,
        visibleWhen:  { param: 'primeRateModel', equals: 'INFLATION_LINKED' },
        description:  'The lowest the AU cash rate can go when following inflation (0.001 = 0.10%, the RBA\'s 2020–22 low). Only used when Prime Rate Mode is "Follows inflation".',
      },
      {
        key:          'primePolicyNoiseUs',
        label:        'Prime Follows Inflation — US Policy Noise',
        type:         'Number',
        group:        'Economic Shocks',
        mc:           false,
        opt:          false,
        defaultValue: 0,
        visibleWhen:  { param: 'primeRateModel', equals: 'INFLATION_LINKED' },
        description:  'Optional yearly random policy moves that inflation doesn\'t explain, as a standard deviation (0.013 = 1.3 points, the size history shows around the inflation rule). 0 (default) = off: the rate answers inflation only. Only used when Prime Rate Mode is "Follows inflation".',
      },
      {
        key:          'primePolicyNoiseAu',
        label:        'Prime Follows Inflation — AU Policy Noise',
        type:         'Number',
        group:        'Economic Shocks',
        mc:           false,
        opt:          false,
        defaultValue: 0,
        visibleWhen:  { param: 'primeRateModel', equals: 'INFLATION_LINKED' },
        description:  'Optional yearly random AU policy moves that inflation doesn\'t explain, as a standard deviation (history: about 0.9 points since 1991). 0 (default) = off. Only used when Prime Rate Mode is "Follows inflation".',
      },
      {
        key:          'mcPrimeRateModel',
        label:        'Monte Carlo: Prime Rate Mode',
        type:         'Enum',
        group:        'Economic Shocks',
        mc:           false,
        opt:          false,
        options:      ['AUTO', 'SCENARIO', 'SCHEDULE', 'INFLATION_LINKED'],
        optionLabels: {
          AUTO:             'Automatic — follows inflation unless the plan uses a Prime Rate Schedule (default)',
          SCENARIO:         'Same as single runs (Prime Rate Mode)',
          SCHEDULE:         'Fixed, or stepped by the Prime Rate Schedule',
          INFLATION_LINKED: 'Follows inflation — the Prime Rate Schedule is ignored',
        },
        defaultValue: 'AUTO',
        description:  'The prime rate mode every Monte Carlo path runs. Automatic (default): a plan that set Prime Rate Mode to "Follows inflation", or has no Prime Rate Schedule, follows each path\'s inflation. A plan with a schedule keeps it, since the two modes are either/or. Following inflation needs Monte Carlo: Stochastic Inflation Path on.',
      },
      {
        key:          'usYieldCurveShape',
        label:        'US Yield Curve Shape',
        type:         'YieldCurveShape',
        group:        'Economic Shocks',
        mc:           false,
        opt:          false,
        defaultValue: null,
        description:  'Optional US term-structure overlay (design 67): an array of { tenor, spread } anchor points added to the FIXED_INCOME_US level, linearly interpolated and clamped to the endpoints. The 5-year point is the level anchor (spread 0). Absent/empty ⇒ a flat curve (every tenor = the level), identical to a single fixed-income rate.',
      },
      {
        key:          'auYieldCurveShape',
        label:        'AU Yield Curve Shape',
        type:         'YieldCurveShape',
        group:        'Economic Shocks',
        mc:           false,
        opt:          false,
        defaultValue: null,
        description:  'Optional AU term-structure overlay (design 67): an array of { tenor, spread } anchor points added to the FIXED_INCOME_AU level, linearly interpolated and clamped to the endpoints. Independent of the US shape. Absent/empty ⇒ a flat curve.',
      },
      {
        key:          'yieldCurveSchedule',
        label:        'Yield Curve Schedule',
        type:         'YieldCurveSchedule',
        group:        'Economic Shocks',
        mc:           false,
        opt:          false,
        defaultValue: null,
        description:  'Optional per-year yield-curve path (design 67 §6): an array of { year, US:[{tenor,spread}], AU:[…] } ABSOLUTE target shapes, each taking effect that year and holding until the next row (a step path). Each compiles to a scheduled curve twist that composes with the level move. Empty ⇒ the static default shape.',
      },
      {
        key:          'yieldCurveStochastic',
        label:        'Stochastic Yield Curve',
        type:         'Boolean',
        group:        'Economic Shocks',
        mc:           false,
        opt:          false,
        defaultValue: false,
        description:  'When on (design 67 §6), the fixed-income LEVEL evolves as a seeded mean-reverting (Ornstein-Uhlenbeck) walk each year via the in-loop sim.rng, giving bonds realistic year-to-year rate risk. Off by default ⇒ no randomness drawn, runs stay byte-identical. Reproducible: the rng cursor is snapshot-safe.',
      },
      {
        key:          'yieldCurveVol',
        label:        'Yield Curve Volatility',
        type:         'Number',
        group:        'Economic Shocks',
        mc:           false,
        opt:          false,
        defaultValue: 0.01,
        description:  'Annualized standard deviation (in rate units, e.g. 0.01 = 100 bps) of the stochastic level walk. Only used when Stochastic Yield Curve is on.',
      },
      {
        key:          'yieldCurveReversionSpeed',
        label:        'Yield Curve Mean-Reversion Speed',
        type:         'Number',
        group:        'Economic Shocks',
        mc:           false,
        opt:          false,
        defaultValue: 0.3,
        description:  'Ornstein-Uhlenbeck pull-back speed per year toward the anchor level. Higher ⇒ the level snaps back faster. Used by Stochastic Yield Curve, and by every fixed-income and prime rate that starts away from its long-run level (the "(today)" rates), stochastic or not: after t years e^(−speed·t) of the starting gap remains (design 141 §5).',
      },
      {
        key:          'stockBondCorrelation',
        label:        'Stock–Bond Correlation',
        type:         'Number',
        group:        'Economic Shocks',
        mc:           true,
        opt:          false,
        defaultValue: 0,
        visibleWhen:  { param: 'yieldCurveStochastic', truthy: true },
        description:  'Correlation (−1 to 1) between the random parts of the yearly stock and bond returns (design 129): positive means bonds fall in the years stocks fall, negative means bonds hedge them. US equity against the 10-year measured +0.42 over 1973–82 and −0.53 over 2000–20; 0, the default, keeps the two draws independent. Needs both Stochastic Yield Curve and Stochastic Equity Returns, and is ignored in HISTORICAL_JOINT inflation mode, whose yields carry their own era\'s correlation. Monte Carlo runs that mode by default whenever equity uses the historical bootstrap (Monte Carlo: Inflation Process = AUTO), so to sweep this in such a Monte Carlo set the inflation process to GAUSSIAN. The realised value comes out near 0.93× this one, because the mean-reverting pull adds noise of its own.',
      },
      {
        key:          'equityReturnStochastic',
        label:        'Stochastic Equity Returns',
        type:         'Boolean',
        group:        'Economic Shocks',
        mc:           false,
        opt:          false,
        defaultValue: false,
        description:  'When on (design 74), each year draws its own equity return from a seeded process instead of holding one constant rate for the whole run — so Monte Carlo measures sequence-of-returns risk, not just uncertainty about the long-run average. One shared market factor drives every equity sleeve (via per-sleeve beta), so systematic risk survives portfolio aggregation. Off by default ⇒ no randomness drawn, runs stay byte-identical. Reproducible: the rng cursor is snapshot-safe. NOTE (Phase 1): the anchor is treated as an ARITHMETIC mean, so turning this on lowers the realized geometric return by ≈σ²/2 (volatility drag). Geometric drift compensation is design 74 Phase 3. Monte Carlo turns this on for every iteration regardless (see "Monte Carlo: Stochastic Return Path"); this switch governs single runs.',
      },
      {
        // Design 98 M3. A separate switch, not a reading of `equityReturnStochastic: false`:
        // the loader materializes every schema default into the typed params list, so a plan
        // that never touched the path and one that switched it off look the same to MC.
        key:          'mcSequenceRisk',
        label:        'Monte Carlo: Stochastic Return Path',
        type:         'Boolean',
        group:        'Economic Shocks',
        mc:           false,
        opt:          false,
        defaultValue: true,
        description:  'When on (default), every Monte Carlo iteration runs the stochastic equity return path — its own year-by-year returns, with the markets able to diverge — on top of the sampled long-run mean (Equity Return Shift). Single runs are unaffected. Turn off to make Monte Carlo sample the long-run mean only.',
      },
      {
        // Design 102 §7 Q3: Monte Carlo gets its OWN process choice rather than reading
        // `equityReturnModel`. The same reason `mcSequenceRisk` exists: the loader
        // materializes the schema default into every saved plan, so a plan that never chose
        // WHITE_NOISE and one that did look the same, and changing that default would not
        // reach plans already saved.
        key:          'mcEquityReturnModel',
        label:        'Monte Carlo: Equity Return Process',
        type:         'Enum',
        group:        'Economic Shocks',
        mc:           false,
        opt:          false,
        options:      ['SCENARIO', ...EQUITY_RETURN_MODEL_IDS],
        // WHITE_NOISE is the single-run default, not this one's, so its "(default)" is dropped here.
        optionLabels: { SCENARIO: 'Same as single runs (Equity Return Process Model)', ...EQUITY_RETURN_MODEL_LABELS,
                        WHITE_NOISE: 'White noise — independent years',
                        HISTORICAL_BOOTSTRAP: `${EQUITY_RETURN_MODEL_LABELS.HISTORICAL_BOOTSTRAP} (default)` },
        defaultValue: 'HISTORICAL_BOOTSTRAP',
        visibleWhen:  { param: 'mcSequenceRisk', truthy: true },
        description:  'The equity return process every Monte Carlo path runs. The default, Historical bootstrap, replays blocks of real historical years (US, and AU\'s own history from 1958) re-centred on your anchor, and matches history better than white noise on autocorrelation, multi-year pull-back and crash skew (design 102 §2). "Same as single runs" uses Equity Return Process Model instead. Under the Monte Carlo default inflation (Automatic, which runs inflation joint with equity) the bootstrap draws only the post-war years 1951–2025, the years the inflation and yield history covers; with Gaussian inflation it draws from 1871–2025 (design 133). The Monte Carlo panel shows which years a run samples. Only used when Monte Carlo: Stochastic Return Path is on.',
      },
      // ── Stochastic inflation path (design 103) ──────────────────────────────────
      {
        key:          'inflationStochastic',
        label:        'Stochastic Inflation',
        type:         'Boolean',
        group:        'Economic Shocks',
        mc:           false,
        opt:          false,
        defaultValue: false,
        description:  'When on (design 103), each country\'s inflation wanders around its anchor (Inflation Rate / AU Inflation Rate) year by year, with post-war persistence: a high-inflation year tends to be followed by another. Everything priced in today\'s money follows it: expenses, wages, Social Security, tax brackets, TIPS and house running costs. Off by default, so runs stay byte-identical. Monte Carlo turns it on for every path (Monte Carlo: Stochastic Inflation Path); this switch governs single runs.',
      },
      {
        key:          'inflationModel',
        label:        'Inflation Process Model',
        type:         'Enum',
        group:        'Economic Shocks',
        mc:           false,
        opt:          false,
        options:      INFLATION_MODEL_IDS,
        optionLabels: INFLATION_MODEL_LABELS,
        defaultValue: 'GAUSSIAN',
        visibleWhen:  { param: 'inflationStochastic', truthy: true },
        description:  'Gaussian (default): a mean-reverting walk calibrated to post-war inflation, with US and AU correlated. Historical, joint with equity: each year\'s inflation surprise is the one from the SAME post-war historical year (1951–2025) the equity bootstrap is replaying, so a 1970s stretch brings its high inflation and its poor real returns together. Nominal equity returns also carry the inflation surprise, and bond yields follow that year\'s 10-year yield change when Stochastic Yield Curve is on. Joint mode needs the equity path on with Historical bootstrap; otherwise it runs as Gaussian.',
      },
      {
        key:          'inflationPathVolUs',
        label:        'Inflation Path Volatility — US',
        type:         'Number',
        group:        'Economic Shocks',
        mc:           false,
        opt:          false,
        defaultValue: 0.028,
        visibleWhen:  { param: 'inflationStochastic', truthy: true },
        description:  'How far US inflation wanders from its anchor: the long-run standard deviation of the yearly rate (0.028 = 2.8 points, measured on US CPI 1951–2023, design 103 §2). The swings are skewed, bigger upward than downward, and shrink when the anchor sits close to Inflation Lower Bound (design 103 §10.1).',
      },
      {
        key:          'inflationPathVolAu',
        label:        'Inflation Path Volatility — AU',
        type:         'Number',
        group:        'Economic Shocks',
        mc:           false,
        opt:          false,
        defaultValue: 0.03,
        visibleWhen:  { param: 'inflationStochastic', truthy: true },
        description:  'How far AU inflation wanders from its anchor. AU\'s post-war measurement (4.4 points) is dominated by the 1970s–80s wage spiral and the 1951 wool boom, so 3.0 is the default (design 103 §4.1). The swings are skewed, bigger upward than downward, and shrink when the anchor sits close to Inflation Lower Bound (design 103 §10.1).',
      },
      {
        key:          'inflationReversionSpeedUs',
        label:        'Inflation Reversion Speed — US (k)',
        type:         'Number',
        group:        'Economic Shocks',
        mc:           false,
        opt:          false,
        defaultValue: 0.33,
        visibleWhen:  { param: 'inflationStochastic', truthy: true },
        description:  'How quickly a US inflation surprise fades, per year. This year\'s deviation keeps e^(−k) of last year\'s: 0.33 keeps 0.72, a half-life of about 2 years, matching US CPI 1951–2023. Lower is more persistent. Unlike the equity persistence knob, this runs on a LEVEL, so it genuinely mean-reverts. A TIPS ladder\'s expected inflation (design 125) fades at this speed too, even with the path off.',
      },
      {
        key:          'inflationReversionSpeedAu',
        label:        'Inflation Reversion Speed — AU (k)',
        type:         'Number',
        group:        'Economic Shocks',
        mc:           false,
        opt:          false,
        defaultValue: 0.33,
        visibleWhen:  { param: 'inflationStochastic', truthy: true },
        description:  'How quickly an AU inflation surprise fades, per year. Defaults to the US value; AU\'s own post-war measurement is 0.46 (half-life about 1.5 years). A TIPS ladder\'s expected inflation (design 125) fades at this speed too, even with the path off.',
      },
      {
        key:          'inflationPathCorrelation',
        label:        'Inflation Path US–AU Correlation',
        type:         'Number',
        group:        'Economic Shocks',
        mc:           false,
        opt:          false,
        defaultValue: 0.35,
        visibleWhen:  [{ param: 'inflationStochastic', truthy: true }, { param: 'inflationModel', equals: 'GAUSSIAN' }],
        description:  'Correlation between each year\'s US and AU inflation surprises (0.35 = the measured correlation of their year-on-year changes, 1951–2024). Gaussian only; joint mode uses the historical years\' own correlation.',
      },
      {
        key:          'inflationPathFloor',
        label:        'Inflation Path Floor',
        type:         'Number',
        group:        'Economic Shocks',
        mc:           false,
        opt:          false,
        defaultValue: -0.05,
        visibleWhen:  { param: 'inflationStochastic', truthy: true },
        description:  'A hard lower clamp on the yearly inflation rate, applied after everything else, including shocks and regimes (−0.05 = 5% deflation). The path itself approaches Inflation Lower Bound instead and practically never reaches this.',
      },
      {
        key:          'inflationLowerBoundUs',
        label:        'Inflation Lower Bound — US',
        type:         'Number',
        group:        'Economic Shocks',
        mc:           false,
        opt:          false,
        defaultValue: -0.01,
        visibleWhen:  { param: 'inflationStochastic', truthy: true },
        description:  'The rate US inflation approaches in its lowest years but never crosses (design 103 §10.1). Inflation is modelled as this bound plus a skewed distance above it, so it can spike up but only drifts gently down, and its swings grow when it runs high, as it has since 1951 (2.7% of US years below 0, none below −0.7%). −0.01 puts about 1% of years below zero.',
      },
      {
        key:          'inflationLowerBoundAu',
        label:        'Inflation Lower Bound — AU',
        type:         'Number',
        group:        'Economic Shocks',
        mc:           false,
        opt:          false,
        defaultValue: -0.01,
        visibleWhen:  { param: 'inflationStochastic', truthy: true },
        description:  'The rate AU inflation approaches in its lowest years but never crosses (1.4% of AU years since 1951 were below 0, none below −0.3%). −0.01 puts about 1% of years below zero.',
      },
      {
        key:          'inflationGlobalShare',
        label:        'Inflation Path Global Share',
        type:         'Number',
        group:        'Economic Shocks',
        mc:           false,
        opt:          false,
        defaultValue: 0.4,
        visibleWhen:  { param: 'inflationStochastic', truthy: true },
        description:  'How much of each country\'s inflation swings comes from a slow global cycle shared by the US and AU, from 0 (none) to 1 (all). History has both high together in the 1970s and low together since the 1990s: their inflation LEVELS correlated at 0.59 over 1951–2023, even though their yearly surprises correlated at only 0.26–0.35. 0.4 reproduces that (design 103 §10.2). 0 lets the two countries drift apart for years. A TIPS ladder\'s expected inflation (design 125) weighs the two speeds by this share too, even with the path off.',
      },
      {
        key:          'inflationGlobalReversionSpeed',
        label:        'Inflation Path Global Reversion Speed (k)',
        type:         'Number',
        group:        'Economic Shocks',
        mc:           false,
        opt:          false,
        defaultValue: 0.1,
        visibleWhen:  [{ param: 'inflationStochastic', truthy: true }, { param: 'inflationGlobalShare', gt: 0 }],
        description:  'How quickly the shared global inflation cycle fades, per year: 0.1 keeps 0.90 of it each year, a half-life of about 7 years, so it moves on the scale of decades. Only used when Inflation Path Global Share is above 0. A TIPS ladder\'s expected inflation (design 125) fades at this speed too, even with the path off.',
      },
      {
        key:          'inflationGlobalShareJoint',
        label:        'Inflation Path Global Share (joint mode)',
        type:         'Number',
        group:        'Economic Shocks',
        mc:           false,
        opt:          false,
        defaultValue: 0.2,
        visibleWhen:  [{ param: 'inflationStochastic', truthy: true }, { param: 'inflationModel', equals: 'HISTORICAL_JOINT' }],
        description:  'The global cycle\'s share when inflation is historical and joint with equity (Monte Carlo\'s default). It is smaller than Inflation Path Global Share because in this mode the global cycle is built from the same historical years as each country\'s own surprises, so it already moves with them. 0.2 reproduces history\'s 0.59 US–AU level correlation; 0.4 would give about 0.73 (design 103 §10.4).',
      },
      {
        // Design 103 §6 — a separate switch for the same loader reason as mcSequenceRisk.
        key:          'mcInflationPath',
        label:        'Monte Carlo: Stochastic Inflation Path',
        type:         'Boolean',
        group:        'Economic Shocks',
        mc:           false,
        opt:          false,
        defaultValue: true,
        description:  'When on (default), every Monte Carlo path runs the stochastic inflation path on top of its sampled inflation anchor, so each path lives through its own inflation history, including high-inflation decades. Single runs are unaffected. Turn off to hold each path\'s inflation at its sampled rate.',
      },
      {
        key:          'mcInflationModel',
        label:        'Monte Carlo: Inflation Process',
        type:         'Enum',
        group:        'Economic Shocks',
        mc:           false,
        opt:          false,
        options:      ['AUTO', 'SCENARIO', ...INFLATION_MODEL_IDS],
        optionLabels: { AUTO: 'Automatic — joint with equity under the historical bootstrap, Gaussian otherwise (default)',
                        SCENARIO: 'Same as single runs (Inflation Process Model)',
                        ...INFLATION_MODEL_LABELS,
                        GAUSSIAN: 'Gaussian — persistent, US and AU correlated' },
        defaultValue: 'AUTO',
        visibleWhen:  { param: 'mcInflationPath', truthy: true },
        description:  'The inflation process every Monte Carlo path runs. Automatic (default) samples inflation jointly with equity whenever the Monte Carlo equity process is the historical bootstrap, so each path\'s inflation surprises, equity returns and yield changes come from the same historical years. That also limits the equity bootstrap to the post-war years 1951–2025, the years the inflation and yield history covers (design 133).',
      },
      {
        key:          'equityReturnVol',
        label:        'Equity Return Volatility',
        type:         'Number',
        group:        'Economic Shocks',
        mc:           true,
        opt:          false,
        defaultValue: 0.18,
        description:  'Annualized standard deviation (in rate units, e.g. 0.18 = 18%) of the shared equity MARKET factor — the US market\'s own volatility (0.18 is the mean of J.P. Morgan\'s and BlackRock\'s, design 90 §7.4). Each market loads on it by its beta (US 1.0; intl ex-US 0.85; intl ex-AU 0.81; AU 0.43) and adds its own idiosyncratic volatility. Only used when Stochastic Equity Returns is on.',
      },
      {
        key:          'goldReturnVol',
        label:        'Gold Return Volatility',
        type:         'Number',
        group:        'Economic Shocks',
        mc:           true,
        opt:          false,
        defaultValue: DEFAULT_GOLD_RETURN_VOL,
        description:  'Annualized standard deviation of gold\'s yearly return, around Gold Growth Rate. The default, 0.30, is gold\'s measured real volatility since 1969, so a historical year the bootstrap replays (with Replay Gold History on) comes through at history\'s own size: 1979 is +161% after inflation. 0.15 is the calmer since-1985 figure. Every other year draws at the same volatility, loosely tied to the equity market (designs 121 §6, 131). At 0.30 a one-in-ten bad year loses about a quarter of gold\'s value, and the average yearly return sits 3–4 points above the growth rate so that the long-run growth still matches it. Only used when Stochastic Equity Returns is on, so a single deterministic run still grows gold at exactly its growth rate. Set 0 for no gold draw.',
      },
      {
        key:          'goldEquityCorrelation',
        label:        'Gold–Equity Correlation',
        type:         'Number',
        group:        'Economic Shocks',
        mc:           true,
        opt:          false,
        defaultValue: 0,
        description:  'Correlation of gold\'s yearly draw with that year\'s equity market shock (−1 to 1). 0 is the centre of the measured windows: −0.23 over 1972–2024, −0.04 since 1985, +0.17 since 2000 (design 121 §6). Only used when Stochastic Equity Returns is on.',
      },
      {
        key:          'rngStreams',
        label:        'Paired RNG Streams',
        type:         'Boolean',
        group:        'Economic Shocks',
        mc:           false,
        opt:          false,
        defaultValue: false,
        description:  'Draw each stochastic process from its OWN year-keyed stream instead of one shared '
          + 'cursor, so that two scenarios differing in policy experience the SAME realised path. Off (the '
          + 'default) every process draws from `sim.rng` in whatever order the event queue runs them, which '
          + 'is fine for one run and misleading for a comparison: measured on a paycheck-vs-no-paycheck pair, '
          + 'both arms drew the identical 1,862 values in the identical order and still diverged, because the '
          + 'same value landed on a different DATE in each — a z that is 2035\'s equity shock in one arm is '
          + '2036\'s in the other. On, a draw is a pure function of (seed, process, year), so nothing another '
          + 'process does can shift it and the difference between two arms is causal. Turning it on CHANGES '
          + 'the path a given seed produces, so it is a property of a STUDY, not a better setting: switch it '
          + 'on for every arm of a comparison, or none.',
      },
      {
        key:          'randomSeed',
        label:        'Random Seed',
        type:         'Number',
        group:        'Economic Shocks',
        mc:           false,
        opt:          false,
        defaultValue: null,
        description:  'Seed for the simulation\'s in-loop RNG — the single sequence every stochastic process draws from: FX (design 47), the yield curve (design 67) and equity return paths (design 74). null = 1, so a default run is unchanged. Changing it draws a DIFFERENT path from the same distribution, which is how a single deterministic run is varied without a Monte Carlo. Monte Carlo ignores this: it supplies its own per-iteration seed, and must, or every path would collapse onto one ordering.',
      },
      {
        key:          'equityReturnModel',
        label:        'Equity Return Process Model',
        type:         'Enum',
        group:        'Economic Shocks',
        mc:           false,
        opt:          false,
        // Design 102 §3: the ids are what saved scenarios store, so they stay; the labels
        // say what each process does to a RETURN.
        options:      EQUITY_RETURN_MODEL_IDS,
        optionLabels: EQUITY_RETURN_MODEL_LABELS,
        defaultValue: 'WHITE_NOISE',
        description:  'Process for the market factor. White noise (WHITE_NOISE, default) draws an independent shock each year. Annual US returns since 1871 have a lag-1 autocorrelation of +0.01, so this matches history year to year. Historical bootstrap (HISTORICAL_BOOTSTRAP, design 102) replays blocks of consecutive real historical years (US 1871–2025, or 1951–2025 when Inflation Process is Historical, joint with equity), re-centred on your anchor and rescaled to Equity Return Volatility; the AU market replays its own history for the same year from 1958 (Historical Bootstrap — Replay AU Market History). That keeps history\'s fat left tail and its mild multi-year pull-back without fitting a parameter to either. Persistent returns (MEAN_REVERTING) applies an Ornstein-Uhlenbeck step to the RETURN, so consecutive years are POSITIVELY correlated at e^(-k): +0.74 at the default k=0.3, against history\'s +0.01. Long-run outcomes spread about 3.5× wider than white noise, so treat it as a stress test, not a realistic world (design 97 §20.9, design 102 §2). No process makes a crash predict a rebound. Only used when Stochastic Equity Returns is on. Monte Carlo turns that on for every path, and uses its own process setting (Monte Carlo: Equity Return Process, default Historical bootstrap) unless that is set to "Same as single runs".',
      },
      {
        key:          'equityReturnBootstrapBlock',
        label:        'Historical Bootstrap Block Length (years)',
        type:         'Number',
        group:        'Economic Shocks',
        mc:           false,
        opt:          false,
        defaultValue: 5,
        visibleWhen:  { param: 'equityReturnModel', equals: 'HISTORICAL_BOOTSTRAP' },
        description:  'How many consecutive historical years are replayed before jumping to a new random start year (design 102 §4.3). Longer blocks keep more of history\'s multi-year runs and pull-backs, but draw from fewer distinct sequences. 1 replays single years in random order, which throws away any link between neighbouring years. The default of 5 is the usual n^(1/3) rule for a 153-year series. Only used with the Historical bootstrap model.',
      },
      {
        key:          'equityReturnBootstrapFromYear',
        label:        'Historical Bootstrap — Sample From Year',
        type:         'Number',
        group:        'Economic Shocks',
        // A grid axis over windows (design 133 §3.2): every value runs the same path seeds.
        // Grid only: never a per-path draw in a batch, and never an optimizer lever (picking
        // the best era is cherry-picking history). A historical year, so its own range.
        mc:           true,
        opt:          false,
        gridOnly:     true,
        sweepUnset:   true,
        sweepRange:   { min: HISTORICAL_FIRST_YEAR, max: LATEST_BOOTSTRAP_FROM },
        defaultValue: null,
        // Shown when either a single run or Monte Carlo replays history: Monte Carlo's
        // default equity process is the bootstrap whatever the single-run model is.
        visibleWhen:  { anyOf: [
          { param: 'equityReturnModel',   equals: 'HISTORICAL_BOOTSTRAP' },
          { param: 'mcEquityReturnModel', equals: 'HISTORICAL_BOOTSTRAP' },
        ] },
        description:  `The first historical year the bootstrap may draw from; it always draws up to 2025 (design 133). Blank (default) chooses for you: 1951 when inflation replays history jointly with equity, which is the Monte Carlo default, and 1871 otherwise. A year from 1871 to ${LATEST_BOOTSTRAP_FROM} limits the draw to that year onwards, so every window keeps at least 50 years of history. A year before 1951 runs from 1951 under joint inflation, with a warning, because the inflation and yield records start there. The window changes only history's shape: each is re-centred on your anchor and rescaled to Equity Return Volatility, so a later year does not mean lower returns, but it does change how deep the crashes go. The AU market replays its own years from 1958 and gold from 1969; earlier years in the window draw at random for those. Sweep it as a Monte Carlo grid axis to see whether a result depends on the era.`,
      },
      {
        key:          'equityReturnBootstrapStartYear',
        label:        'Historical Bootstrap — Start Year',
        type:         'Number',
        group:        'Economic Shocks',
        // A named stress test, not an uncertain input: phase 4's rolling sweep is how start
        // years get swept, so it is neither a Monte Carlo draw nor an optimizer lever.
        mc:           false,
        opt:          false,
        defaultValue: null,
        visibleWhen:  { anyOf: [
          { param: 'equityReturnModel',   equals: 'HISTORICAL_BOOTSTRAP' },
          { param: 'mcEquityReturnModel', equals: 'HISTORICAL_BOOTSTRAP' },
        ] },
        description:  `Replay history in order from this year, as if your plan's first year were that year (design 133). Blank (default) starts every path at a random historical year. A year from ${HISTORICAL_FIRST_YEAR} to ${HISTORICAL_LAST_YEAR} makes the first years of the run that year and the ones after it, for Historical Bootstrap — Start Run years or until the history ends in ${HISTORICAL_LAST_YEAR}; after that the replay goes back to random blocks. It never wraps round to the start of the history. Use it to ask "what if I retire into 1929, 1966 or 2000?". It is that era's pattern around your anchor, not its actual returns: the years are re-centred on your anchor and rescaled to Equity Return Volatility, like every replayed year. Under joint inflation the same years' inflation and interest-rate moves come with it; years before 1951 have no inflation history, so inflation is drawn at random for those, with a warning. In Monte Carlo every path shares this opening run and differs only after it, so the result answers "given this start, how does the rest go?".`,
      },
      {
        key:          'equityReturnBootstrapStartRun',
        label:        'Historical Bootstrap — Start Run (years)',
        type:         'Number',
        group:        'Economic Shocks',
        mc:           false,
        opt:          false,
        defaultValue: null,
        visibleWhen:  { param: 'equityReturnBootstrapStartYear', exists: true },
        description:  'How many years replay in order from Historical Bootstrap — Start Year before the replay goes back to random blocks. Blank (default) replays through to the end of the history. A run longer than the history has left is cut at its end. Fifteen years covers most of what decides whether a retirement plan survives its start (design 133 §11 Q4).',
      },
      {
        // Design 133 §4.3 — the rolling-start study as a Monte Carlo sampling mode: path i
        // pins its own start year (bootstrap-window.js applyRollingStart).
        key:          'mcEquityBootstrapStarts',
        label:        'Monte Carlo: Historical Start Years',
        type:         'Enum',
        group:        'Economic Shocks',
        mc:           false,
        opt:          false,
        options:      ['RANDOM', 'ROLLING'],
        optionLabels: { RANDOM: 'Random — each path starts at a random historical year (default)',
                        ROLLING: 'Rolling — each path starts at the next historical year in turn' },
        defaultValue: 'RANDOM',
        visibleWhen:  { param: 'mcEquityReturnModel', equals: 'HISTORICAL_BOOTSTRAP' },
        description:  `How Monte Carlo picks the historical year each path's bootstrap opens with (design 133). Random (default) starts every path at a random year. Rolling runs the classic rolling-start study: path 1 opens with the first year the bootstrap samples, path 2 with the next, and so on, cycling back after ${HISTORICAL_LAST_YEAR}; each path then replays history in order for the plan's whole horizon, or until the history ends in ${HISTORICAL_LAST_YEAR}, and draws random blocks after that. Set the number of runs to the number of start years (73 for 1951–${HISTORICAL_LAST_YEAR}, the Monte Carlo default) to run each start once. The results add a "by start year" strip, which shades starts that replay fewer than 15 years of history. Rolling replaces Historical Bootstrap — Start Year and Start Run on every path.`,
      },
      {
        key:          'equityReturnBootstrapAuReplay',
        label:        'Historical Bootstrap — Replay AU Market History',
        type:         'Boolean',
        group:        'Economic Shocks',
        mc:           false,
        opt:          false,
        defaultValue: true,
        visibleWhen:  { param: 'equityReturnModel', equals: 'HISTORICAL_BOOTSTRAP' },
        description:  'When on (default), the AU market replays its OWN history in the same historical year the US market is replaying (OECD Australian share prices, 1958–2025, after inflation), instead of following the US market through its beta plus random noise. So AU-specific episodes, such as the 11-year recovery after 2008, come through. Rescaled so the AU market\'s volatility matches your beta and idiosyncratic settings. Historical years before 1958 use the random noise. Price-only data, so year-to-year dividend variation is not included (design 102 §6).',
      },
      {
        key:          'goldReplay',
        label:        'Historical Bootstrap — Replay Gold History',
        type:         'Boolean',
        group:        'Economic Shocks',
        mc:           false,
        opt:          false,
        defaultValue: true,
        visibleWhen:  { param: 'equityReturnModel', equals: 'HISTORICAL_BOOTSTRAP' },
        description:  'When on (default), gold replays its OWN return from the historical year the share market is replaying (London gold price, 1969–2025, after US inflation), instead of a random draw. With inflation also replaying history, the Monte Carlo default, that year\'s gold, shares, inflation and interest rates all come from the same year, so gold\'s real-rate and inflation behaviour is history\'s. Rescaled to Gold Return Volatility. Years before 1969, when gold was fixed at $35, use the random draw. Outside joint inflation the replayed gold year runs on the model\'s own inflation instead of its own (design 131).',
      },
      {
        key:          'equityReturnReversionSpeed',
        // Named for what it DOES, not for the enum it belongs to. The value it controls is the
        // autocorrelation of returns, which is positive — calling it "mean-reversion speed"
        // (as the FX and yield-curve knobs correctly are, because those run on levels) sends
        // exactly the person testing a bucket strategy in the wrong direction. design 97 §20.9.
        label:        'Equity Return Persistence (OU pull-back speed k)',
        type:         'Number',
        group:        'Economic Shocks',
        mc:           false,
        opt:          false,
        defaultValue: 0.3,
        // Design 102 §3: read only by the persistent-returns process.
        visibleWhen:  { param: 'equityReturnModel', equals: 'MEAN_REVERTING' },
        description:  'Ornstein-Uhlenbeck pull-back speed k, per year. Consecutive annual returns end up correlated at e^(-k), which is POSITIVE — so a LOWER k is MORE persistent (k=0.15 measures +0.83; k=0.9 measures +0.41), and this is a momentum knob, not a rebound one. Unlike the FX and yield-curve reversion speeds, which run on levels and do mean-revert, this runs on a return. Ignored under WHITE_NOISE. No setting of it makes a down year predict an up year: see design 97 §20.9 for what that rules out. Only used when Stochastic Equity Returns is on with MEAN_REVERTING.',
      },
      {
        key:          'equityReturnBeta',
        label:        'Equity Return Betas',
        type:         'RateKeyMap',
        options:      EQUITY_SLEEVES,
        optionDefaults: DEFAULT_EQUITY_BETA,
        group:        'Economic Shocks',
        mc:           false,
        opt:          false,
        defaultValue: null,
        description:  'Optional per-market override of each equity market\'s loading on the shared market factor (the US market), keyed by MARKET rate key (EQUITY_US, EQUITY_AU, EQUITY_INTL_EX_US, EQUITY_INTL_EX_AU). Absent keys use the sourced defaults (design 90 §7.4): US 1.0 / intl ex-US 0.85 / intl ex-AU 0.81 / AU 0.43. The CO-MOVEMENT half — the idiosyncratic volatility is the dispersion half. Only used when Stochastic Equity Returns is on.',
      },
      {
        key:          'equityReturnIdioVol',
        label:        'Equity Return Idiosyncratic Volatility',
        type:         'RateKeyMap',
        options:      EQUITY_SLEEVES,
        optionDefaults: DEFAULT_EQUITY_IDIO,
        group:        'Economic Shocks',
        mc:           false,
        opt:          false,
        defaultValue: null,
        description:  'Optional per-market override of each equity market\'s own (idiosyncratic) return sd, keyed by MARKET rate key. It is what lets one market fall while another rises. Absent keys use the sourced defaults (design 90 §7.4): US 0 (it is the market factor) / intl ex-US 8.5% / intl ex-AU 2.0% / AU 13.0%. Set a market to 0 to make it a pure multiple of the US market. Only used when Stochastic Equity Returns is on.',
      },
      {
        key:          'equityReturnDriftComp',
        label:        'Equity Return Drift Compensation',
        type:         'Enum',
        group:        'Economic Shocks',
        mc:           false,
        opt:          false,
        options:      ['GEOMETRIC', 'NONE'],
        defaultValue: 'GEOMETRIC',
        description:  'How the growth-rate anchor is interpreted once returns are stochastic (design 74 §5.3). Adding a mean-0 shock to a multiplicatively-applied rate lowers the realized geometric (compounded) return by ≈σ²/2. GEOMETRIC (default) adds σ²/2 back per sleeve so the anchor reads as the CAGR you expect to earn and turning volatility on changes only the SPREAD, not the centre. NONE interprets the anchor as an ARITHMETIC mean and leaves the ≈σ²/2 volatility drag in (at σ=0.18 that is ≈−1.6pp/yr). Also governs the stochastic PROPERTY return path (design 75). Only used when Stochastic Equity Returns or Stochastic Property Returns is on.',
      },
      {
        key:          'propertyReturnStochastic',
        label:        'Stochastic Property Returns',
        type:         'Boolean',
        group:        'Economic Shocks',
        mc:           false,
        opt:          false,
        defaultValue: false,
        description:  'When on (design 75), each real property draws its own appreciation each year from a seeded process instead of ramping at a constant appreciationRate — so a house has real sale-price variance at its sale date (the sequence/timing risk on the binding asset). When Stochastic Equity Returns is ALSO on, property REUSES the same market factor so housing co-moves with equities (design 74 §7); when equity is off, property draws its own market shock. Default betas are near zero (US 0.03 / AU 0.05) because the historical house↔equity correlation is ~0.04 — the joint crash is authored via shocks[], not the beta — so housing is ~99% idiosyncratic. Off by default ⇒ no randomness drawn, runs stay byte-identical. Reproducible: the rng cursor is snapshot-safe.',
      },
      {
        key:          'propertyReturnBeta',
        label:        'Property Return Betas',
        type:         'RateKeyMap',
        options:      PROPERTY_SLEEVES,
        optionDefaults: DEFAULT_RE_BETA,
        group:        'Economic Shocks',
        mc:           false,
        opt:          false,
        defaultValue: null,
        description:  'Optional per-sleeve override of each real-estate sleeve\'s loading on the shared market factor, keyed by rate key (REAL_ESTATE_US, REAL_ESTATE_AU). Absent keys fall back to the near-zero defaults (US 0.03 / AU 0.05). Raise a beta to model a standing correlation with equities; the default assumes almost none (design 75 §4.1). Only used when Stochastic Property Returns is on.',
      },
      {
        key:          'propertyReturnIdioVol',
        label:        'Property Return Idiosyncratic Volatility',
        type:         'RateKeyMap',
        options:      PROPERTY_SLEEVES,
        optionDefaults: DEFAULT_RE_IDIO,
        group:        'Economic Shocks',
        mc:           false,
        opt:          false,
        defaultValue: null,
        description:  'Optional per-sleeve idiosyncratic (property-specific) appreciation sd, keyed by rate key. This is where most of a single home\'s price variance comes from under the near-zero betas. Absent ⇒ the defaults (US 0.09 / AU 0.10, giving a total single-home σ ≈ 9–10%). Only used when Stochastic Property Returns is on.',
      },
      {
        // Design 75 §6.4 B. A scalar multiplier on EVERY property sleeve's idiosyncratic vol,
        // exposed so Monte Carlo can sweep the WIDTH of house-price variance. Housing is ~99%
        // idiosyncratic under the near-zero betas, so equityReturnVol (which only reaches the
        // house through β≈0.03) barely moves it — this is the honest housing-vol MC axis. A
        // scalar in cfg.parameters (unlike the per-property idioVol object) is MC-sweepable.
        key:          'propertyReturnIdioScale',
        label:        'Property Idiosyncratic Vol Scale',
        type:         'Number',
        group:        'Economic Shocks',
        mc:           true,
        opt:          false,
        defaultValue: 1.0,
        description:  'Monte Carlo multiplier on every property sleeve\'s idiosyncratic appreciation vol (design 75 §6.4). 1.0 = the calibrated defaults (US 0.09 / AU 0.10); sweeping it widens/narrows single-home price variance — the sequence/timing risk on the house at its sale date. Only bites when Stochastic Property Returns is on; inert (1.0) otherwise.',
      },
      {
        // Design 75 §6.4 B. Global multiplier on the repair-event median size. Per-property
        // repairMedian/repairValuePct live in cfg.realProperties and can't be swept directly,
        // so this cfg.parameters scalar is the MC seam for repair severity.
        key:          'repairSeverityScale',
        label:        'House Repair Severity Scale',
        type:         'Number',
        group:        'Economic Shocks',
        mc:           true,
        opt:          false,
        defaultValue: 1.0,
        description:  'Monte Carlo multiplier on the median size of every stochastic house-repair event (design 75 §5.2/§6.4). 1.0 = each property\'s configured repairMedian/repairValuePct; sweeping it stress-tests how the lumpy repair cost bites liquidity. Only bites when a property has a repair model; inert (1.0) otherwise.',
      },
      {
        // Design 75 §6.4 B. Global multiplier on the repair-event probability/rate.
        key:          'repairFreqScale',
        label:        'House Repair Frequency Scale',
        type:         'Number',
        group:        'Economic Shocks',
        mc:           true,
        opt:          false,
        defaultValue: 1.0,
        description:  'Monte Carlo multiplier on the annual probability (Bernoulli) or rate (Poisson) of a stochastic house repair (design 75 §5.2/§6.4). 1.0 = each property\'s configured repairProb/repairLambda; sweeping it varies how OFTEN the lump lands. Only bites when a property has a repair model; inert (1.0) otherwise.',
      },
      // FX rate process (design 47, calibrated design 92 §8.1). Moved here from
      // US_AU_CROSS_BORDER by design 120 §5.3 so an AU-only plan can switch it on: a hedged
      // or unhedged foreign-equity lot needs the AUD's moves whether or not money ever
      // crosses the border. The anchor level (`exchangeRateUsdToAud`) stays with the transfers.
      {
        key: 'fxProcessModel', label: 'FX Rate Process',
        type: 'Enum', group: 'FX', mc: false, opt: false,
        options: FX_PROCESS_MODEL_IDS,
        defaultValue: 'NONE',
        description: 'Time-varying FX model (design 47). NONE = flat (today). '
          + 'MEAN_REVERTING/RANDOM_WALK/WHITE_NOISE vary the rate over time via the seeded RNG.',
      },
      {
        key: 'fxEquityCorrelation', label: 'FX–Equity Correlation (annual)',
        type: 'Number', group: 'FX', mc: true, opt: false,
        defaultValue: DEFAULT_FX_EQUITY_CORRELATION,
        visibleWhen: { param: 'fxProcessModel', in: FX_PROCESS_MODEL_IDS.filter(id => id !== 'NONE') },
        description: 'Annual correlation between the year\'s move in the AUD price of a US dollar and '
          + 'the year\'s equity market shock, used when the FX process and stochastic equity returns '
          + 'are both on. Negative means the Australian dollar falls when world shares fall, which '
          + 'cushions an unhedged holder. The default is the 2004–2023 annual measurement on the '
          + 'model\'s own pair (design 120 §3.6, `npm run fx:equity-correlation`); 1984–2003 measured '
          + '+0.16, so sweep it rather than trust one era. 0 leaves the FX path independent.',
      },
      {
        key: 'fxVolatility', label: 'FX Volatility (annualized)',
        type: 'Number', group: 'FX', mc: true, opt: false,
        defaultValue: 0.1142,
        // Read only when a process model runs (FxService seeds no vol under NONE), so
        // it is hidden — in the editor and as an MC row — until one is chosen (design
        // 98 W3 follow-up). An explicit `in` list, not `notEquals: 'NONE'`: an unset
        // fxProcessModel means NONE, and `notEquals` would count unset as visible.
        visibleWhen: { param: 'fxProcessModel', in: FX_PROCESS_MODEL_IDS.filter(id => id !== 'NONE') },
        description: 'Annualized log-volatility of the FX rate when a process model is active. '
          + 'Default is calibrated from the published USD/AUD series over the post-float window '
          + '1984-01 onward (design 92 §8.1), not assumed — reproduce it with '
          + 'scripts/lab/calibrate-fx.mjs. The whole series and the post-2000 era give 0.111 and '
          + '0.120, so this is not sensitive to the window; the original 0.06 default was.',
      },
      {
        key: 'fxReversionSpeed', label: 'FX Reversion Speed (per year)',
        type: 'Number', group: 'FX', mc: true, opt: false,
        defaultValue: 0.114,
        // The MEAN_REVERTING step reads k (fx-process-models.js), and so does the move from
        // today's rate to the long run (design 141 §7), under every process model.
        visibleWhen: { anyOf: [
          { param: 'fxProcessModel', equals: 'MEAN_REVERTING' },
          { param: 'fxLongRunRateUsdAud', exists: true },
        ] },
        description: 'Mean-reversion speed toward the anchor for the MEAN_REVERTING model, and the speed '
          + 'the rate moves from today\'s toward the Long-Run Exchange Rate under any model — '
          + 'a half-life of about 6.1 years. Fitted to the observed TERM STRUCTURE of FX '
          + 'dispersion over the post-float window, not to the lag-1 autocorrelation: the lag-1 '
          + 'AR(1) estimate on the same data is 0.296, which reproduces 1-year moves and then '
          + 'flattens, understating 10-year dispersion by a third. Still the more '
          + 'window-sensitive of the two knobs (whole series 0.072, post-2000 0.104), so it is '
          + 'worth running as a sensitivity axis rather than trusted as a constant.',
      },
      {
        key: 'fxPurchasingPowerParity', label: 'FX Follows the Inflation Gap (PPP)',
        type: 'Boolean', group: 'FX', mc: false, opt: false,
        defaultValue: true,
        description: 'Moves the AUD price of a US dollar with the gap between AU and US prices since '
          + 'the plan started (relative purchasing-power parity, design 122): if AU prices rise 10% '
          + 'more than US prices, a dollar costs 10% more AUD. Any FX process then wanders around '
          + 'that level instead of a fixed one. History: 1972–1990 AU prices rose 1.67x relative to '
          + 'the US and the AUD fell 1.65x. Off pins the level, so an inflation gap becomes a real '
          + 'change in the cost of living abroad. Sampled each 1 July; equal inflation in both '
          + 'countries leaves the rate exactly where it was.',
      },
      // Design 141 §7 — where USD/AUD settles. `exchangeRateUsdToAud` stays today's rate.
      {
        key: 'fxLongRunRateUsdAud', label: 'Long-Run Exchange Rate USD→AUD',
        type: 'Number', group: 'FX', mc: true, opt: false,
        defaultValue: DEFAULT_FX_LONG_RUN_USD_AUD,
        description: 'The AUD price of a US dollar the rate settles at, in the plan\'s first-year prices. '
          + 'The rate starts at the Exchange Rate USD→AUD (today\'s rate) and moves toward this one at the '
          + 'FX Reversion Speed, half the gap in about six years at the default, under every FX process '
          + 'including NONE; any stochastic walk adds on top, and the purchasing-power-parity drift '
          + 'still scales the whole path. The default, 1.38, is the mean of J.P. Morgan (1.33, from its '
          + '0.70 US cents terminal forecast 10–15 years out) and BlackRock (1.43, implied by its 30-year '
          + 'US equity returns in AUD and USD), each backed out under this same path, so the parity drift '
          + 'is not counted twice. Blank keeps the rate at today\'s. Budgets and every base-year '
          + 'conversion stay at today\'s rate; Monte Carlo draws this value, not today\'s (design 141 §7).',
      },
      // Currency hedge (design 120 §5.6). Read only by a lot whose security declares a
      // hedge ratio, so neither is a Monte Carlo axis by default: on every other plan they
      // would be dead levers.
      {
        key: 'hedgeForeignCashRate', label: 'Hedge: Foreign Cash Rate',
        type: 'Number', group: 'FX', mc: false, opt: false,
        defaultValue: DEFAULT_HEDGE_FOREIGN_CASH_RATE,
        description: 'The foreign central-bank rate a currency-hedged fund pays away when the plan does '
          + 'not model that country\'s Prime (an AU-only plan has no US prime). A hedge earns the home '
          + 'policy rate less this one each year. Defaults to the US Prime default. Ignored where the '
          + 'foreign Prime is loaded.',
      },
      {
        key: 'hedgeCost', label: 'Hedge: Annual Cost',
        type: 'Number', group: 'FX', mc: false, opt: false,
        defaultValue: DEFAULT_HEDGE_COST,
        description: 'Annual cost of rolling a currency hedge, as a fraction of the hedged value: '
          + '0.025%, the midpoint of the 0.02–0.03% quoted for major developed-market currencies. '
          + 'The fee gap between a hedged fund and its unhedged twin is not included, because no '
          + 'security in the model carries a fee.',
      },
      {
        key:          'behavioralStrategies',
        label:        'Behavioral Strategies',
        type:         'EnumMulti',
        group:        'Behavioral',
        mc:           false,
        opt:          true,
        options:      behavioralStrategyKeys,
        defaultValue: [],
        description:  'Active behavioral strategies: portfolio reactions to regimes and tax opportunities (design/29). PANIC_SELL rotates equity to cash on crash entry; TAX_LOSS_HARVEST realizes losses at year-end; CONTRIBUTION_SUSPENSION halts contributions under stress; and more.',
      },
      ...behavioralStrategyKeys.flatMap(k => BEHAVIORAL_STRATEGY_REGISTRY[k].paramSchema()),
      // Per-MARKET equity return (design 98 W1, made the ONLY equity rate by design 99 P2).
      // A total and the yield inside it, per market. MC-sweepable; not Opt levers — a
      // market's return is an uncertainty, not a decision.
      ...MARKET_GROWTH_PARAMS.flatMap(m => [{
        key:          m.key,
        label:        m.label,
        type:         'Number',
        group:        'Market Rates',
        mc:           true,
        opt:          false,
        defaultValue: m.defaultValue,
        description:  `Expected annual TOTAL return of the ${m.name} market over the near term (the first `
          + 'Near-Term Horizon years) — price growth plus dividends. The default is the forecasters\' 10-year figure. '
          + 'Every equity holding tracking this market earns it, in any account: a taxable account grows by this '
          + 'minus the dividend yield and pays the yield out as a dividend; a retirement account or super grows by '
          + `the whole of it. After the horizon the market moves to ${m.name} Total Return (long run), if one is set.`,
      }, {
        key:          m.longRunKey,
        label:        m.longRunLabel,
        type:         'Number',
        group:        'Market Rates',
        mc:           true,
        opt:          false,
        defaultValue: null,
        description:  `Expected annual TOTAL return of the ${m.name} market after the near term (design 141). The `
          + 'market glides from the near-term value to this one across Anchor Glide Years, centred on the Near-Term '
          + 'Horizon. Blank (default) is the near-term return '
          + (m.longRunChange === 0 ? 'unchanged: the forecasters see no change for this market after the first decade. '
            : `${m.longRunChange > 0 ? 'plus' : 'minus'} ${Math.round(Math.abs(m.longRunChange) * 1000) / 10} points: the `
              + 'change the forecasters see after the first decade. ')
          + 'Setting it replaces that. Source it from the forecasters\' long horizons: the rate years 11–30 '
          + 'imply, given a 10-year and a 30-year figure, is ((1 + r30)^30 / (1 + r10)^10)^(1/20) − 1.',
      }, {
        key:          m.yieldKey,
        label:        m.yieldLabel,
        type:         'Number',
        group:        'Market Rates',
        mc:           true,
        opt:          false,
        defaultValue: m.yieldDefault,
        description:  `The part of the ${m.name} total return paid as dividends. `
          + 'Changes how the return is TAXED, not its size: a taxable account pays it out as a dividend and grows '
          + 'by the rest. A security or lot that names its own yield overrides this.',
      }]),
      // Design 98 M2 — the equity return UNCERTAINTY, as one draw. A plan input it is not:
      // at its default of 0 nothing moves; Monte Carlo samples it.
      {
        key:          'equityAnchorShift',
        label:        'Equity Return Shift (all markets)',
        type:         'Number',
        group:        'Market Rates',
        mc:           true,
        opt:          false,
        defaultValue: 0,
        description:  'Added to every equity market\'s total return at once — one systematic draw, so the markets '
          + 'rise and fall together rather than cancelling out. Monte Carlo samples it; leave it at 0 for a '
          + 'single run. Reaches every holding that tracks a market; not an authored appreciation schedule, '
          + 'and not gold, bonds or cash. When a market has a long-run return, the shift applies in full to the '
          + 'long-run value and in part to the near-term one (Equity Return Shift — Near-Term Share).',
      },
      // Design 141 §4 — the near-term / long-run split of each market's anchor.
      {
        key:          'equityAnchorNearShare',
        label:        'Equity Return Shift — Near-Term Share',
        type:         'Number',
        group:        'Market Rates',
        mc:           false,
        opt:          false,
        defaultValue: DEFAULT_EQUITY_ANCHOR_NEAR_SHARE,
        description:  'How much of the Equity Return Shift applies to the near-term return, from 0 to 1; the '
          + 'long-run return always takes all of it (design 141 §4.4). The shift stands for not knowing the true '
          + 'expected return. The near term is pinned down by today\'s yields and valuations, and the long run '
          + 'is not, so the near term takes less of it: 2/3 by default (design 141 Q1). 1 shifts the whole run '
          + 'by the same amount, as before design 141.',
      },
      {
        key:          'equityNearTermYears',
        label:        'Equity Near-Term Horizon (years)',
        type:         'Number',
        group:        'Market Rates',
        mc:           false,
        opt:          false,
        defaultValue: DEFAULT_EQUITY_NEAR_TERM_YEARS,
        description:  'How many years the near-term equity returns cover before the long-run returns take over: '
          + 'the forecasts\' own horizon, 10 years (design 141 §4.1). Year 1 is the calendar year the plan '
          + 'starts in. Only matters when a market has a long-run return or the Valuation basis is chosen.',
      },
      {
        key:          'equityAnchorGlideYears',
        label:        'Equity Anchor Glide Years',
        type:         'Number',
        group:        'Market Rates',
        mc:           false,
        opt:          false,
        defaultValue: DEFAULT_EQUITY_ANCHOR_GLIDE_YEARS,
        description:  'Over how many years each market moves from its near-term return to its long-run return, '
          + 'centred on the Near-Term Horizon so there is no jump. With 10 and 4, the move runs from 8 to 12 '
          + 'years into the plan, and the near-term return still carries 10 years of weight in total. 0 switches '
          + 'in a single year.',
      },
      {
        key:          'equityNearTermBasis',
        label:        'Equity Near-Term Basis',
        type:         'Enum',
        group:        'Market Rates',
        // A grid axis (design 141 §4.3): one Monte Carlo run shows both bases, seed for seed.
        // Never a per-path draw, and not an optimizer lever (it is a view, not a decision).
        mc:           true,
        opt:          false,
        gridOnly:     true,
        options:      [...EQUITY_NEAR_TERM_BASES],
        optionLabels: EQUITY_NEAR_TERM_BASIS_LABELS,
        defaultValue: 'FORECAST',
        description:  'Where the near-term equity returns come from (design 141 §4.3). Forecast (default) uses the '
          + 'market totals as entered: the forecasters\' 10-year figures. Valuation replaces the US near-term '
          + 'return with what the historical record gives at the starting CAPE: the S&P 500\'s real return over '
          + `the next 10 years, fitted on ln CAPE over the starts ${CAPE_FIT.firstStart.slice(0, 4)}–`
          + `${CAPE_FIT.lastStart.slice(0, 4)} (R² ${CAPE_FIT.r2}), made nominal at the plan\'s US `
          + 'inflation. The other markets move by the same gap scaled by their beta to the US market (Equity '
          + 'Return Betas), because the evidence is a US series. The forecasters, notably Vanguard, hold that '
          + 'valuations predict poorly over ten years, and the fit leaves most of the variation unexplained, so '
          + 'it is a second view to compare with, not a better forecast. Long-run returns are the '
          + 'same under both. Sweep it as a Monte Carlo grid axis to see both side by side.',
      },
      {
        key:          'equityStartingCape',
        label:        'Equity Starting CAPE',
        type:         'Number',
        group:        'Market Rates',
        mc:           false,
        opt:          false,
        defaultValue: null,
        visibleWhen:  { param: 'equityNearTermBasis', equals: 'VALUATION' },
        description:  `The S&P 500's cyclically adjusted P/E (Shiller's CAPE) when the plan starts, for the `
          + `Valuation basis. Blank (default) uses Shiller's latest published figure, ${CAPE_FIT.startingCape} `
          + `(${CAPE_FIT.startingCapeMonth}). Set it for a plan that starts at a different time.`,
      },
      // Design 141 §5 — where each bond yield and cash rate starts. Its level param is the long run.
      ...STARTING_RATE_PARAMS.map(r => ({
        key:          r.key,
        label:        r.label,
        type:         'Number',
        group:        'Market Rates',
        mc:           false,
        opt:          false,
        defaultValue: r.defaultValue,
        description:  (r.kind === 'FIXED_INCOME'
          ? `The ${r.country} fixed-income level (the 5-year point of the yield curve) when the plan starts. `
          : `The ${r.country} policy rate when the plan starts; Prime-linked cash accounts and variable loans follow it. `)
          + `It moves toward the long-run level, ${r.levelKey}, closing about a quarter of the remaining gap each `
          + 'year at the default Yield Curve Reversion Speed (e^(−0.3) ≈ 0.74 of the gap remains after a year). '
          + `The default is today's rate, ${r.asOf}; blank starts at the long-run level. Monte Carlo never draws it: a draw on the `
          + 'long-run level moves where the rate settles, and the start stays where today is (design 141 §5).',
      })),
      // Design 141 §6 — where each country's inflation starts. Its inflation-rate param is the long run.
      ...STARTING_INFLATION_PARAMS.map(r => ({
        key:          r.key,
        label:        r.label,
        type:         'Number',
        group:        'Market Rates',
        mc:           false,
        opt:          false,
        defaultValue: r.defaultValue,
        description:  `${r.country} inflation when the plan starts. It moves toward the plan's long-run ${r.country} `
          + 'inflation rate at the inflation process\'s own speeds: a fast part for the country and a slow part shared '
          + 'by both countries, so about half the gap is left after three years and a sixth after ten at the defaults. '
          + 'Expenses, wages, tax brackets and TIPS follow it. The stochastic inflation path adds on top; the prime '
          + `rate's inflation response and the equity pass-through do not see it. The default is today's rate, ${r.asOf}; `
          + 'blank starts at the long-run rate. Monte Carlo never draws it (design 141 §6).',
      })),
      // Design 127 — not a lever: it decides which earnings events are compiled.
      {
        key:          'equityEarningsCadence',
        label:        'Equity Earnings Cadence',
        type:         'Enum',
        group:        'Market Rates',
        mc:           false,
        opt:          false,
        options:      [...EQUITY_EARNINGS_CADENCES],
        optionLabels: {
          ANNUAL:  'Annual — one credit on 31 December',
          MONTHLY: 'Monthly — growth each month-end, dividends each quarter-end',
        },
        defaultValue: DEFAULT_EQUITY_EARNINGS_CADENCE,
        description:  'How often equity, gold and super holdings are credited with their return. Annual credits '
          + 'the whole year on the balance held on 31 December, so money that arrived in November earns a '
          + 'full year and money spent in June earns nothing for the months it was invested. Monthly credits '
          + 'each month-end at the rate that compounds to the same annual return, pays dividends each '
          + 'quarter-end, and lets prices move during the year. Bond accretion (TIPS indexation and OID) follows '
          + 'the same cadence, so a bond bought in July accretes six months of the year, not twelve. The year\'s '
          + 'return is still decided once a year. Annual reproduces runs made before design 127.',
      },
    ];
  },

  state(context) {
    const p = context.parameters;
    const anchorPlan         = equityAnchorPlan(p, context.startDate);
    _warnOnce(startingShockNote(p, context.startDate));
    const baseGrowthRates    = collectBaseGrowthRates(p, anchorPlan.near);
    const baseInterestRates  = collectBaseInterestRates(p);
    // Per-account rate overrides (design 55 §8) — extend the base maps with
    // `<memberKey>::<stateKey>` entries derived from each account's own rate. The
    // returned Prime links let PrimeRelinkReducer re-derive linked cash keys when
    // Prime moves at runtime (design 56 §5, Phase 2b).
    const primeLinks = seedPerAccountRates(context.accounts, baseInterestRates);
    // Design 141 §5 — yields and cash that start away from their long-run level. Absent unless
    // a start is set, so such a plan is byte-identical.
    const baseInflationRates = inflationAnchorsFor(p, context.toolsetIds);
    const startingRates = startingRatesPlan(p, baseInterestRates, context.startDate, baseInflationRates);
    // Yield-curve shape overlay (design 67). `baseYieldCurve` is the base→effective
    // seed (symmetric with baseInterestRates), ready for the Phase-3 twist reducer;
    // in Phases 1–2 the shape is static so effective == base.
    const yieldCurve = collectYieldCurves(p);
    return {
      activeRegimes:               [],
      primeLinks,
      baseGrowthRates,
      // Design 99 §2 — the dividend yield inside each market's total return.
      marketDividendYields:        collectMarketDividendYields(p),
      baseInterestRates,
      baseInflationRates,
      baseAppreciationRates:       {},
      baseYieldCurve:              { US: [...yieldCurve.US], AU: [...yieldCurve.AU] },
      effectiveGrowthRates:        { ...baseGrowthRates },
      effectiveInterestRates:      startingRates
        ? openingInterestRates(baseInterestRates, startingRates, primeLinks)
        : { ...baseInterestRates },
      effectiveInflationRates:     startingRates?.inflation
        ? applyStartingInflation(baseInflationRates, startingInflationAt(startingRates, startingRates.startMs))
        : { ...baseInflationRates },
      effectiveAppreciationRates:  {},
      effectiveDividendAdjustments:{},
      yieldCurve,
      // Stochastic level deviation per country (design 67 §6, Phase 3). Mean-0 OU walk
      // seeded at 0; stays 0 (and thus a no-op) unless `yieldCurveStochastic` is on.
      yieldCurveLevelDev:          { US: 0, AU: 0 },
      // Stochastic equity return path (design 74 §5.1/§5.3). Per-sleeve mean-0 deviation,
      // the deterministic σ²/2 drift compensation, and the shared market factor — all
      // seeded empty/0 so EquityReturnReducer no-ops and runs stay byte-identical unless
      // `equityReturnStochastic` is on.
      equityReturnDev:             {},
      equityReturnDriftComp:       {},
      equityReturnMarketDev:       0,
      // Stochastic property return path (design 75 §4). Per-sleeve mean-0 deviation, the
      // deterministic σ²/2 drift compensation, and the market factor — seeded empty/0 so
      // AssetAppreciationHandler adds a zero deviation and runs stay byte-identical unless
      // `propertyReturnStochastic` is on.
      propertyReturnDev:           {},
      propertyReturnDriftComp:     {},
      propertyReturnMarketDev:     0,
      priorMarkRates:              {},
      priorMarkCurve:              {},
      ...(_fxProcess(context)?.statePatches ?? {}),
      ...(_hedgeOverlayActive(context) || _goldFxActive(context)
        ? { hedgeOverlay: _hedgeOverlayState(context) } : {}),
      // Design 126 §3.5 — the drawn arrival dates, for the run's readers (MC rows, the run
      // summary). Absent unless some entry draws, so a plan without one is byte-identical.
      ...(_shockArrivals(context) ? { shockArrivals: _shockArrivals(context) } : {}),
      // Design 141 §4.2 — each market's near-term and long-run anchor, for EquityAnchorReducer.
      // Absent while every market's two values agree, so such a plan is byte-identical.
      ...(anchorPlan.schedule ? { equityAnchor: anchorPlan.schedule } : {}),
      ...(startingRates ? { startingRates } : {}),
    };
  },

  schedules(context) {
    const events    = [];
    const p         = context.parameters;
    const shocks    = p.shocks ?? [];
    const strats    = p.behavioralStrategies ?? [];

    // Design 126 §3 — a random-arrival entry is scheduled on each drawn date, or not at all.
    // Each EPISODE gets its own shockId (§3.8): the behavioural strategies fire once per id, so a
    // second crash sharing the first's would trigger none of them. The first keeps the plain id,
    // so a plan whose shocks already have distinct ids schedules exactly as before.
    const usedIds = new Map();
    for (const entry of applyShockArrivals(shocks, _shockArrivals(context))) {
      const resolved = resolveShockEntry(entry);
      if (!resolved) continue;
      const n = (usedIds.get(resolved.shockId) ?? 0) + 1;
      usedIds.set(resolved.shockId, n);
      const shock = n === 1 ? resolved : { ...resolved, shockId: `${resolved.shockId}#${n}` };
      scheduleShock(shock, events, context.endDate, !entry.preset);
    }

    // Optional Prime rate path (design 56 §5, Phase 2b) → scheduled PRIME_* moves.
    // Design 104: the schedule and the inflation link are either/or. In "follows inflation"
    // mode the schedule is ignored, not composed.
    if (p.primeRateModel !== 'INFLATION_LINKED') {
      schedulePrimeRateSteps(p.primeSchedule, p, context.startDate, context.endDate, events);
    }

    // Optional yield-curve path (design 67 §6) → scheduled curve twists.
    scheduleYieldCurveSteps(p.yieldCurveSchedule, p, context.endDate, events);

    // Issue #888 — every market tick below also fires on the run's start day. A 31 Dec tick
    // draws the year AHEAD, so without that the start year ran at the anchor on every path
    // (the first draw landed a year after the start). The start-day draw is the start year's
    // own, unscaled: under MONTHLY earnings the stub credits that year's last months, whose
    // shape already gives it a random walk's spread (`draw-year.js`).
    //
    // Optional stochastic curve evolution (design 67 §6) — an annual tick series that
    // drives the seeded-RNG level walk. Scheduled only when on, so default runs draw
    // no randomness and stay byte-identical.
    // Design 103 §5.1: in joint mode the yield tick reads the equity bootstrap's year, so
    // it must fire AFTER the equity tick (order 0). Design 129 §3.3: so must a yield tick that
    // correlates with the equity shock. Only then, so every other run keeps its exact event order.
    const joint = jointInflationActive(p);
    if (p.yieldCurveStochastic) {
      events.push(new EventSeries({
        name:     'Yield Curve Tick',
        type:     'YIELD_CURVE_TICK',
        interval: 'year-end',
        fireAtStart: true,   // issue #888 — the start year's draw, then each 31 Dec's
        ...(joint || stockBondCorrelationActive(p) ? { order: 3 } : {}),
        enabled:  true,
        color:    '#7E57C2',
      }));
    }

    // Optional stochastic inflation path (design 103 §4.2). Annual, `order: 2` so it fires
    // after the equity tick (0) and the property tick (1) on the same year-end; joint mode
    // reads the equity cursor that tick just advanced. Scheduled only when on.
    if (p.inflationStochastic) {
      events.push(new EventSeries({
        name:     'Inflation Tick',
        type:     'INFLATION_TICK',
        interval: 'year-end',
        fireAtStart: true,   // issue #888 — the start year's draw, then each 31 Dec's
        order:    2,
        enabled:  true,
        color:    '#FFA726',
      }));
    }

    // Optional stochastic equity return path (design 74 §5.1) — an annual tick series
    // that drives the seeded-RNG market-factor draw. Scheduled only when on, so default
    // runs draw no randomness and stay byte-identical.
    if (p.equityReturnStochastic) {
      events.push(new EventSeries({
        name:     'Equity Return Tick',
        type:     'EQUITY_RETURN_TICK',
        interval: 'year-end',
        fireAtStart: true,   // issue #888 — the start year's draw, then each 31 Dec's
        enabled:  true,
        color:    '#EF5350',
      }));
    }

    // Optional stochastic property return path (design 75 §4). Annual tick, `order: 1` so it
    // fires AFTER the equity tick (default order 0) on the same year-end — each event fully
    // reduces before the next runs, so when sharing the market factor the equity tick has
    // already stored state.equityReturnMarketDev for this year. Scheduled only when on, so
    // default runs draw no randomness and stay byte-identical.
    if (p.propertyReturnStochastic) {
      events.push(new EventSeries({
        name:     'Property Return Tick',
        type:     'PROPERTY_RETURN_TICK',
        interval: 'year-end',
        fireAtStart: true,   // issue #888 — the start year's draw, then each 31 Dec's
        order:    1,
        enabled:  true,
        color:    '#8D6E63',
      }));
    }

    // Issue #890 — the harvests used `startOffset: 1`, which skipped the start year's 31 Dec
    // (and for a 1 Jan start the whole first tax year). The loss harvest reads only the lots
    // it holds on the day, so it runs from the start year's 31 Dec.
    if (strats.includes('TAX_LOSS_HARVEST')) {
      events.push(new EventSeries({
        name:     'Tax-Loss Harvest',
        type:     'TAX_LOSS_HARVEST',
        interval: 'year-end',
        startOffset: 0,
        enabled:  true,
        color:    '#26A69A',
      }));
    }

    if (strats.includes('TAX_GAIN_HARVEST')) {
      events.push(new EventSeries({
        name:     'Tax-Gain Harvest',
        type:     'TAX_GAIN_HARVEST',
        interval: 'year-end',
        // After 31 Dec's income (order 0), before the tax settle (100): the handler's
        // band room reads the year-to-date totals, which are only the year's from here.
        order:    50,
        // Issue #890 — the gain harvest sizes its sale from year-to-date income, and a run
        // knows none earned before its start. So it runs in the start year only when the run
        // starts on 1 Jan; otherwise from the first full year, rather than selling into 0%
        // band room the household may already have used. #891 — unless the plan says what was
        // earned before it began: the band room is then the real one.
        startOffset: _startsOnJan1(context.startDate) || context.usIncomeToDate?.length > 0 ? 0 : 1,
        enabled:  true,
        color:    '#66BB6A',
      }));
    }

    // ── design 107 §5 / §15.3 — THE PAYCHECK, following residency ────────────────────
    //
    // Scheduled only when `paycheckEnabled`, so a plan that has not opted in draws no extra
    // event and stays byte-identical. That matters more here than usual: the event queue
    // orders by `date || order` with no final tie-break, so an unconditional series would
    // re-resolve same-date ties in every scenario that has one (design 100 §9 measured the
    // cost of exactly that).
    //
    // BOTH calendars are scheduled — 1 January and 1 July — and the handler emits on whichever
    // one is the current residency's income-year start (§15.3). Two series rather than one
    // rescheduled series because the schedule is built once, before the run, and the residency
    // it must follow is a fact about year 5.
    //
    // `month`/`day` anchor each to the START of an income year. Neither is reachable through
    // an interval snap, all of which land on period ENDS, which is why `EventBuilder` grew the
    // two accessors.
    //
    // `order: 1` puts the paycheck AFTER every event it shares a date with that matters:
    // `PERIOD_ADVANCE_*` (order −1, `PERIOD_ADVANCE_ORDER`) and, on the move date itself,
    // `CHANGE_RESIDENCY` (order 0). Two things follow, and both are the reason for the number:
    //
    //   · **the move year works at all.** The household moves on 1 July. Running first, the
    //     paycheck would read the OLD residency, decline to fire on the AU calendar, and leave
    //     the AU float unfunded for a year. Running last, the residency change has landed and
    //     the same firing IS §15.3's move-year top-up — no separate event needed.
    //   · **it reads the right spend line.** The advance inflates `state.monthlyExpenses`
    //     first, so a `YEARS_OF_SPEND` target now sizes the year AHEAD rather than the year
    //     just ended, which is what a paycheck is for.
    //
    // Sitting after an order-0 event is a strict `order` comparison, not a tie-break, so this
    // does not depend on the queue's ordering of equal keys.
    if (p.paycheckEnabled) {
      const interval = p.paycheckCadence === 'QUARTERLY' ? 'quarterly' : 'annually';
      for (const [cc, month] of [['US', 1], ['AU', 7]]) {
        events.push(new EventSeries({
          name:     `Spending Refill (paycheck, ${cc})`,
          type:     `PAYCHECK_${cc}`,
          interval,
          month,
          day:      1,
          order:    1,
          enabled:  true,
          color:    '#7E57C2',
        }));
      }
    }

    // FX tick series (design 47) — only with a stochastic FX model (design 120 §5.3).
    events.push(...(_fxProcess(context)?.events ?? []));
    // The hedge year end: the FX mark and INCOME carried losses (design 120 §5.6, §5.7).
    if (_hedgeYearEndActive(context)) events.push(buildHedgeYearEndSeries({ monthly: isMonthlyEarnings(p) }));

    // Design 127 §4.2 — under MONTHLY the market index steps with the lots, every month-end.
    if (isMonthlyEarnings(p)) events.push(buildMarketIndexStepSeries());
    // Design 127 §4.1 — and the year's equity draw is folded on 1 January in every plan.
    if (isMonthlyEarnings(p) && p.equityReturnStochastic) events.push(buildEquityYearOpenSeries());
    // Issue #799 — bonds redeem on their maturity date. The seed fires at the start and each
    // wake schedules the next from state, so the chain needs no compile-time bond list.
    if (context.startDate) events.push(buildBondMaturitySeed(context.startDate));

    return events;
  },

  handlers(context) {
    const rateKeyToStateKeys = buildRateKeyToStateKeys(
      context.realProperties ?? [],
      context.collectibles   ?? [],
    );
    // Every account is in scope for every level effect; the reducer filters by each
    // holding's own allocation. Passing them all is what makes the account's role
    // irrelevant — including for sleeves the rebalancer creates mid-run, which a
    // role-derived map built at construction time could never have anticipated.
    const allAccountStateKeys = (context.accounts ?? []).map(a => a.stateKey).filter(Boolean);
    const behavioralHandlers = (context.parameters.behavioralStrategies ?? [])
      .flatMap(k => BEHAVIORAL_STRATEGY_REGISTRY[k]?.handlers(context) ?? []);
    const p = context.parameters;
    // Design 103 §5.1: joint mode ties equity (POSTWAR window), inflation and yields to the
    // same historical year. The same rule the schedule used.
    const joint = jointInflationActive(p);
    return [
      new EconomicShockHandler({ rateKeyToStateKeys, allAccountStateKeys }),
      new EconomicRecoveryTickHandler(),
      // Stochastic curve evolution (design 67 §6) — only when on, so the sim.rng is
      // untouched otherwise and runs stay byte-identical.
      ...(p.yieldCurveStochastic
        ? [new YieldCurveTickHandler({
            vol: p.yieldCurveVol ?? 0.01, reversionSpeed: p.yieldCurveReversionSpeed ?? 0.3, historical: joint,
            // Design 129 — only when in play: off in joint mode and without stochastic equity.
            equityCorrelation: stockBondCorrelationActive(p) ? stockBondCorrelationOf(p) : 0,
          })]
        : []),
      // Stochastic inflation path (design 103 §4) — only when on.
      ...(p.inflationStochastic
        ? [new InflationTickHandler({
            ...inflationProcessConfig(p),
            // Design 104: the prime rate follows inflation — only in that mode.
            prime: p.primeRateModel === 'INFLATION_LINKED'
              ? {
                  beta:  { US: p.primeInflationResponseUs  ?? 1.3,    AU: p.primeInflationResponseAu  ?? 1.3 },
                  rho:   { US: p.primeInflationSmoothingUs ?? 0.6,    AU: p.primeInflationSmoothingAu ?? 0.75 },
                  noise: { US: p.primePolicyNoiseUs        ?? 0,      AU: p.primePolicyNoiseAu        ?? 0 },
                  floor: { US: p.primeFloorUs              ?? 0.0025, AU: p.primeFloorAu              ?? 0.001 },
                }
              : null,
          })]
        : []),
      // Stochastic equity return path (design 74 §5.1) — only when on, so the sim.rng is
      // untouched otherwise and runs stay byte-identical.
      ...(p.equityReturnStochastic
        ? [new EquityReturnTickHandler({
            vol:            p.equityReturnVol   ?? 0.18,
            model:          p.equityReturnModel ?? 'WHITE_NOISE',
            // Unwired until design 97 §20: the handler has always accepted it and nothing
            // passed it, so MEAN_REVERTING ran at the constructor's 0.3 whatever the scenario
            // said. A process switch whose one tuning knob cannot be reached is a switch with
            // a hidden constant behind it.
            reversionSpeed: p.equityReturnReversionSpeed ?? 0.3,
            beta:           p.equityReturnBeta      ?? {},
            // Design 120 §5.5 — the ex-AU sleeve's local-currency idio vol while the currency
            // overlay supplies the FX part; an authored per-market value still wins.
            idioVol:        _sleeveRebased(context)
              ? { ...DEFAULT_EQUITY_IDIO_LOCAL, ...(p.equityReturnIdioVol ?? {}) }
              : (p.equityReturnIdioVol ?? {}),
            stampMarketShock: _stampMarketShock(context),
            // Design 121 §6 — gold's own draw. Without it gold is riskless in every MC path.
            // Design 131 — the default vol is history's (0.30 since design 141 phase 0b), and `replay` hands gold its own
            // historical year whenever the bootstrap replays one that has a gold row.
            gold:           (p.goldReturnVol ?? DEFAULT_GOLD_RETURN_VOL) > 0
              ? { vol: p.goldReturnVol ?? DEFAULT_GOLD_RETURN_VOL, correlation: p.goldEquityCorrelation ?? 0, replay: p.goldReplay ?? true }
              : null,
            driftComp:      p.equityReturnDriftComp ?? 'GEOMETRIC',
            blockLength:    p.equityReturnBootstrapBlock ?? 5,
            // Design 103 §5.1: joint mode draws only post-war years, the era the inflation
            // and yield series share. Design 133: the rule lives in bootstrap-window.js, so the
            // Monte Carlo panel can say which window a run samples; an authored first year
            // is validated there (throws outside 1871–1976) and clamped to 1951 under joint.
            window:         _bootstrapWindowWithWarning(p),
            // Design 133 §4 — the first block replays a named run of years in order.
            pinned:         _bootstrapPinnedWithWarning(p),
            // Design 102 §6: the AU market replays its own history where the year has data.
            auReplay:       p.equityReturnBootstrapAuReplay ?? true,
            // Design 127 §4.7 — the months inside each drawn year, under MONTHLY earnings.
            monthShape:     isMonthlyEarnings(p),
          })]
        : []),
      // Stochastic property return path (design 75 §4) — only when on. `marketVol` matches
      // equityReturnVol so the property betas mean the same thing whether or not the equity
      // path is active; `shareMarketFactor` reuses the equity market shock when equity is on.
      ...(p.propertyReturnStochastic
        ? [new PropertyReturnTickHandler({
            marketVol:         p.equityReturnVol   ?? 0.18,
            model:             p.equityReturnModel ?? 'WHITE_NOISE',
            // Same knob, same reason: property already borrows the equity model and vol, and
            // leaving the speed behind would make the two walks disagree about what
            // MEAN_REVERTING means whenever `shareMarketFactor` is off.
            reversionSpeed:    p.equityReturnReversionSpeed ?? 0.3,
            beta:              p.propertyReturnBeta    ?? {},
            idioVol:           p.propertyReturnIdioVol ?? {},
            idioScale:         p.propertyReturnIdioScale ?? 1,
            driftComp:         p.equityReturnDriftComp ?? 'GEOMETRIC',
            shareMarketFactor: !!p.equityReturnStochastic,
          })]
        : []),
      // FX tick (design 47) — only with a stochastic FX model (design 120 §5.3).
      ...(_fxProcess(context)?.handlers ?? []),
      ...(_hedgeYearEndActive(context) ? [new HedgeYearEndHandler()] : []),
      // Design 127 §4.1, §4.2 — MONTHLY earnings only.
      ...(isMonthlyEarnings(p) ? [new MarketIndexStepHandler()] : []),
      ...(isMonthlyEarnings(p) && p.equityReturnStochastic ? [new EquityYearOpenHandler()] : []),
      new BondMaturityHandler(),
      ...behavioralHandlers,
    ];
  },

  reducers(context) {
    const behavioralReducers = (context.parameters.behavioralStrategies ?? [])
      .flatMap(k => BEHAVIORAL_STRATEGY_REGISTRY[k]?.reducers(context) ?? []);
    return [
      // Design 141 §4.2 — moves each market's base anchor along its glide (10.25). Only with a
      // schedule, so a plan whose markets keep one anchor compiles the graph it always did.
      ...(equityAnchorPlan(context.parameters ?? {}, context.startDate).schedule ? [new EquityAnchorReducer()] : []),
      // Design 141 §5–6 — the decaying start of each bond yield, cash rate and inflation rate
      // (11.25). Only when a start is set: whether one is cannot depend on the levels, so this
      // checks the params.
      ...(anyStartingParam(context.parameters ?? {}) ? [new StartingRatesReducer()] : []),
      new RegimeApplyReducer(),
      new PrimeRelinkReducer(),
      new AddRegimeReducer(),
      new RemoveRegimeReducer(),
      new RevalueAssetReducer(),
      new YieldCurveReducer(),      // design 67 §6 — composes twists + folds stochastic level (11.5, before the mark)
      new YieldCurveStepReducer(),  // design 67 §6 — stores the stochastic level deviation
      new EquityReturnReducer(),    // design 74 §5.1 — folds the stochastic equity path onto effective growth (11.5)
      new EquityReturnStepReducer(),// design 74 §5.1 — stores the per-sleeve equity deviation
      new MarketIndexReducer(),     // design 101 §6 — steps marketIndex/securityIndex at each period advance (10.5)
      new PropertyReturnStepReducer(),// design 75 §4 — stores the per-sleeve property deviation (AssetAppreciationHandler reads it; no fold reducer)
      new InflationPathReducer(),   // design 103 §4.2 — folds the inflation deviation onto effectiveInflationRates (11.5)
      new InflationStepReducer(),   // design 103 §4.2 — stores the inflation deviation, floor and equity pass-through
      new BondPriceAdjustReducer(),
      // Design 125 — the same expectation spec the BOND_LADDER build carries.
      new BondMaturityReducer({ inflationExpectation: tipsExpectationSpec(context.parameters ?? {}) }),
      // Issue #889 — the redemption record; the rebalancer, when selected, also reduces it.
      bondRedeemedToCashRecordReducer(),
      // FX rate composition (design 47): refresh, process, step — when the FX layer is here.
      ...(_fxProcess(context)?.reducers ?? []),
      ...(_hedgeYearEndActive(context) ? [new HedgeYearEndReducer()] : []),
      ...behavioralReducers,
    ];
  },
};

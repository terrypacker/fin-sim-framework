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
 * us-fx-basis.js — design 149: the dollar basis of a US person's foreign-currency lot.
 *
 * §1.988-2(a)(2)(iv)(B): stock bought for nonfunctional currency takes as its basis the
 * currency paid, translated "at the spot rate on the settlement date of the purchase";
 * (iv)(A) translates the amount realised at the sale's. (a)(2)(ii)(B) does the same for any
 * other property. So a lot's US basis belongs at its purchase-date rate, and the model's old
 * measure (the foreign-currency gain converted at the sale-date rate) re-marked it to the
 * sale date.
 *
 * The rate is the lot's `fxBasisRate`: units of the account's currency per USD when the US
 * person acquired it, the field design 87 G9 already gives a foreign BOND. Read by allocation:
 *
 *   - an EQUITY, gold or other non-debt lot takes the basis multiplier here (§1001 capital);
 *   - a BOND lot keeps G9's §988 principal leg and takes no multiplier. Phase 3 stamps the
 *     bonds a run buys, which turns that leg on for them (`takesUsFxStamp`); its blends
 *     and merges weight by PRINCIPAL, the quantity G9's rate is per (`blendedBondFxRate`);
 *   - a CASH lot takes neither: the #869 ledger is its currency measure.
 *
 * Unlike design 142's AUD rate this is not gated on residency (the US measures a citizen's
 * gain wherever they live). It is gated on the plan: `state.usFxOpeningRate` is projected by
 * the cross-border toolset only for a plan with a non-USD brokerage, so every other plan
 * carries no new field and stays byte-identical.
 *
 * The rate is in currency per USD, so a lot's USD cost is base ÷ rate. Blends and merges are
 * therefore HARMONIC means weighted by basis, where design 142's (AUD per unit, cost =
 * base × rate) are arithmetic.
 */

import { assetCurrency } from './au-fx-basis.js';
import { US_TAX_VEHICLE } from './security.js';

/** Lot field: units of the account's currency per USD at the lot's US acquisition. */
export const US_FX_BASIS_RATE = 'fxBasisRate';

const NONE = Object.freeze({});

/**
 * Is this lot a PFIC under the §1296 election (design 150)? Read from the lot's security, which
 * wins over the lot as `instrumentFieldOf` does. CASH never is. Lives here, not in
 * `pfic-mtm.js`, because the blend and merge helpers below need it and that module imports
 * `holding-utils.js`, which imports this one.
 * @param {object} h
 * @param {Object<string,object>|null} [securities]
 */
export function isUsPficLot(h, securities = null) {
  if (h == null || h.allocation === 'CASH') return false;
  const sec = h.securityId != null && securities ? (securities[h.securityId] ?? null) : null;
  const v = sec !== null && Object.hasOwn(sec, 'usTaxVehicle') ? sec.usTaxVehicle : h.usTaxVehicle;
  return v === US_TAX_VEHICLE.PFIC_MTM;
}

/**
 * Is this lot a §988 debt instrument for the US, whose `fxBasisRate` is G9's principal rate?
 * A BOND lot, unless it is a PFIC (#883): a PFIC is a foreign corporation (§1297(a)), so a
 * bond fund's share is stock, and §988(c)(4) and Reg. §1.988-1(a)(2)(i) reach only "a bond,
 * debenture, note, certificate or other evidence of indebtedness". Its currency movement
 * stays inside the §1001 (and §1296) gain, as an equity fund's does.
 * @param {object} h
 * @param {Object<string,object>|null} [securities]
 */
export function isUsDebtLot(h, securities = null) {
  return h?.allocation === 'BOND' && !isUsPficLot(h, securities);
}

/**
 * Does a lot of this allocation take the §1001 basis rate? Not CASH (#869), not a BOND that is
 * a debt instrument (G9). A PFIC bond fund does (#883), which only `securities` can show.
 * @param {object} h
 * @param {Object<string,object>|null} [securities]
 */
export function takesUsFxRate(h, securities = null) {
  if (h == null || h.allocation === 'CASH') return false;
  return h.allocation !== 'BOND' || isUsPficLot(h, securities);
}

/**
 * Is a lot of this allocation stamped with `fxBasisRate` when the run acquires it? Every
 * lot but CASH: a §1001 lot for the multiplier, and (phase 3) a BOND for G9's §988 leg,
 * which `Reg. §1.988-2(b)(5)` measures from "the holder's purchase price".
 */
export function takesUsFxStamp(h) {
  return h != null && h.allocation !== 'CASH';
}

/**
 * Today's units of `ccy` per USD, or null. Only USD and AUD exist in the model.
 * @param {object} state
 * @param {string} ccy
 * @returns {number|null}
 */
export function usSpotRate(state, ccy) {
  if (ccy === 'USD') return 1;
  if (ccy !== 'AUD') return null;
  const r = state?.effectiveExchangeRates?.USD_AUD;
  return Number.isFinite(r) && r > 0 ? r : null;
}

/** The plan's opening rate, present only when the US measure is on (see the module doc). */
function _opening(state) {
  const o = state?.usFxOpeningRate;
  return o > 0 ? o : null;
}

/**
 * The rate to stamp on a lot opened now in `account`, or null: the account is not a
 * brokerage, is USD (or names no currency), the plan has the measure off, or there is no
 * rate in state.
 * @param {object} state
 * @param {object} account
 * @returns {number|null}
 */
export function usFxStampRate(state, account) {
  if (account?.type !== 'brokerage') return null;
  if (_opening(state) == null) return null;
  const ccy = assetCurrency(account);
  if (ccy == null || ccy === 'USD') return null;
  return usSpotRate(state, ccy);
}

/**
 * The stamp options a lot-opening helper takes (`addValue`, `distributeHoldingsCredit`,
 * `establish` via `lotVintage`): today's rate, and the opening rate that an unstamped lot
 * being topped up stands at. Empty when no stamp is due.
 * @param {object} state
 * @param {object} account
 * @returns {{ usFxRate?: number, usFxOpening?: number, securities?: object }}
 */
export function usFxStamp(state, account) {
  const r = usFxStampRate(state, account);
  if (r == null) return NONE;
  // #883 — the registry rides along so a blend can tell a PFIC bond fund (blended by basis)
  // from a debt instrument (by principal). Only a plan that has one carries it.
  const securities = state.securities ?? null;
  return securities != null
    ? { usFxRate: r, usFxOpening: _opening(state), securities }
    : { usFxRate: r, usFxOpening: _opening(state) };
}

/**
 * The translation context a disposal from `account` needs, as `consumeHoldings` options:
 * today's rate and the opening rate. Empty for a USD account or a plan with the measure off.
 * @param {object} state
 * @param {object} account
 * @returns {{ usSpot?: number, usOpeningRate?: number }}
 */
export function usFxContext(state, account) {
  const s = usFxStampRate(state, account);
  return s == null ? NONE : { usSpot: s, usOpeningRate: _opening(state) };
}

/**
 * The factor that re-expresses a lot's basis at today's rate for the US: spot ÷ lot rate, so
 * toUSD(proceeds − base × factor) = proceeds ÷ spot − base ÷ lot rate, which is
 * §1.988-2(a)(2)(iv)(A) less (iv)(B).
 *
 * The lot's rate is its own `fxBasisRate`, else the plan's opening rate (design 149 Q1).
 * Exactly 1 for a lot that takes no rate, with no rate, with no spot, or at spot. `securities`
 * lets a PFIC bond fund take its rate (#883).
 * @param {object} h
 * @param {{ usSpot?: number|null, usOpeningRate?: number|null, securities?: object|null }} [ctx]
 * @returns {number}
 */
export function usBaseMul(h, { usSpot = null, usOpeningRate = null, securities = null } = {}) {
  if (!(usSpot > 0) || !takesUsFxRate(h, securities)) return 1;
  const r = h[US_FX_BASIS_RATE] > 0 ? h[US_FX_BASIS_RATE] : usOpeningRate;
  return (r > 0 && r !== usSpot) ? usSpot / r : 1;
}

/**
 * The rate of a lot after `basisDelta` of basis is added to it at `rate`: the harmonic,
 * basis-weighted blend, so the lot's USD cost is old base ÷ old rate + delta ÷ rate.
 *
 * - No rate offered, a non-positive delta, or a lot that takes no rate ⇒ unchanged.
 * - An unstamped lot stands at `opening` (it was held at the start); with no opening rate
 *   either it stays unstamped.
 *
 * @param {object} lot        - the lot BEFORE the addition
 * @param {number} basisDelta - basis being added (account currency)
 * @param {number|null} rate  - the rate the addition is acquired at
 * @param {number|null} [opening=null]
 * @param {Object<string,object>|null} [securities=null] - so a PFIC bond fund blends (#883)
 * @returns {number|undefined} the blended rate, or the lot's current one
 */
export function blendedUsFxRate(lot, basisDelta, rate, opening = null, securities = null) {
  const own = lot?.[US_FX_BASIS_RATE];
  if (!takesUsFxRate(lot, securities) || !(rate > 0) || !(basisDelta > 0)) return own;
  const base = lot.costBasis ?? 0;
  if (!(base > 0)) return rate;
  const cur = own > 0 ? own : opening;
  if (!(cur > 0)) return own;
  if (cur === rate) return cur;
  return +((base + basisDelta) / (base / cur + basisDelta / rate)).toFixed(10);
}

/**
 * The rate of a lot formed by merging `lots`: harmonic and basis-weighted over the lots that
 * carry one. Undefined when none does. (Compaction never merges a stamped lot with an
 * unstamped one, so the mix does not arise there.)
 * @param {object[]} lots
 * @returns {number|undefined}
 */
export function mergedUsFxRate(lots) {
  let base = 0, usd = 0, any;
  for (const h of lots) {
    const r = h?.[US_FX_BASIS_RATE];
    if (!(r > 0)) continue;
    any ??= r;
    const b = h.costBasis ?? 0;
    base += b;
    usd  += b / r;
  }
  if (base > 0 && usd > 0) return +(base / usd).toFixed(10);
  return any;
}

/**
 * A BOND lot's §988 principal, the quantity G9's rate is per: `bondPrincipalUnits` read off
 * the lot alone (a TIPS at its accreted value floored at face, else face, else value). The
 * lot's own `inflationLinked` stands in for the instrument's, because the helpers that grow
 * a lot have no `state.securities`.
 */
function _bondPrincipal(h) {
  const mv = h?.marketValue ?? 0;
  const p  = h?.inflationLinked === true ? Math.max(mv, h.faceValue ?? 0) : (h?.faceValue ?? mv);
  return p > 0 ? p : 0;
}

/**
 * Design 149 phase 3 — the G9 rate of a BOND lot that grew from `before` to `after` by money
 * acquired at `rate`: harmonic and PRINCIPAL-weighted, so the lot's USD cost of principal
 * (principal ÷ rate, what `section988ForBondPrincipal` measures against) is the old lot's
 * plus the new principal's at today's rate.
 *
 * An unstamped lot stands at `opening` (design 149 Q1 (b)), and with no opening rate either
 * it stays unstamped. A lot that is not a BOND, no rate, or no new principal ⇒ unchanged.
 * @param {object} before
 * @param {object} after
 * @param {number|null} rate
 * @param {number|null} [opening=null]
 * @returns {number|null|undefined} the blended rate, or the lot's current one
 */
export function blendedBondFxRate(before, after, rate, opening = null) {
  const own = before?.[US_FX_BASIS_RATE];
  if (before?.allocation !== 'BOND' || !(rate > 0)) return own;
  const p0 = _bondPrincipal(before);
  const dp = _bondPrincipal(after) - p0;
  if (!(dp > 0)) return own;
  if (!(p0 > 0)) return rate;
  const cur = own > 0 ? own : opening;
  if (!(cur > 0)) return own;
  if (cur === rate) return cur;
  return +((p0 + dp) / (p0 / cur + dp / rate)).toFixed(10);
}

/**
 * Design 149 phase 3 — the G9 rate of BOND money pooled from `lots` (a merge, or a ladder's
 * carried sleeve): harmonic and principal-weighted. A lot with no rate stands at `opening`
 * when one is given and is left out otherwise. Undefined when no lot carries a rate, so an
 * unstamped sleeve stays unstamped; exactly the shared rate when every lot has the same one.
 * @param {object[]} lots
 * @param {number|null} [opening=null]
 * @returns {number|undefined}
 */
export function mergedBondFxRate(lots, opening = null) {
  let p = 0, usd = 0, first, same = true;
  for (const h of lots ?? []) {
    const own = h?.[US_FX_BASIS_RATE];
    if (own > 0) { if (first === undefined) first = own; else if (own !== first) same = false; }
  }
  if (first === undefined) return undefined;
  for (const h of lots) {
    const own = h?.[US_FX_BASIS_RATE];
    const r = own > 0 ? own : opening;
    if (!(r > 0)) continue;
    if (r !== first) same = false;
    const pi = _bondPrincipal(h);
    p   += pi;
    usd += pi / r;
  }
  if (same) return first;
  return p > 0 && usd > 0 ? +(p / usd).toFixed(10) : first;
}

// ── Phase 4: assets outside a brokerage ──────────────────────────────────────────────────
//
// §1.988-2(a)(2)(ii)(B): property bought for nonfunctional currency is bought for the dollars
// that currency fetched "at the spot rate on the date of the exchange"; its example is a
// machine whose basis is the pounds paid at that day's spot. An AU dwelling or collectible
// has one cost base rather than lots, so it carries one asset-level `fxBasisRate`, as design
// 142 Q3 gave the mirror case an asset-level `auFxBasisRate`. `usBaseMul` reads it unchanged
// (an asset has no `allocation`, so `takesUsFxRate` is true).

/**
 * The rate to stamp on an asset acquired now (a purchase, an inheritance), or null: the
 * asset is priced in USD (or names no currency) or the plan has the measure off. Not gated
 * on residency (D4), and not on account type: the asset is not in an account.
 * @param {object} state
 * @param {object} asset
 * @returns {number|null}
 */
export function usFxAssetStampRate(state, asset) {
  if (_opening(state) == null) return null;
  const ccy = assetCurrency(asset);
  if (ccy == null || ccy === 'USD') return null;
  return usSpotRate(state, ccy);
}

/**
 * The context a sale of `asset` is measured with (`usBaseMul`'s): today's rate and the
 * opening rate an asset held at the start stands at. Empty for a USD asset or a plan with the
 * measure off, so `usBaseMul` is exactly 1 there.
 * @param {object} state
 * @param {object} asset
 * @returns {{ usSpot?: number, usOpeningRate?: number }}
 */
export function usFxAssetContext(state, asset) {
  const s = usFxAssetStampRate(state, asset);
  return s == null ? NONE : { usSpot: s, usOpeningRate: _opening(state) };
}

/**
 * The asset's rate after `delta` of cost is added to its basis today (a capitalised
 * improvement): the harmonic, cost-weighted blend `blendedUsFxRate` gives a lot, weighted by
 * the cost the asset already carries (`costBasis` plus capitalised improvements, which a
 * dwelling keeps apart). Undefined when no stamp is due, so the caller writes nothing.
 * @param {object} state
 * @param {object} asset
 * @param {number} delta
 * @returns {number|undefined}
 */
export function blendedAssetUsFxRate(state, asset, delta) {
  const rate = usFxAssetStampRate(state, asset);
  if (rate == null || !(delta > 0)) return undefined;
  const base = (asset.costBasis ?? 0) + (asset.capitalizedImprovements ?? 0);
  return blendedUsFxRate({ costBasis: base, [US_FX_BASIS_RATE]: asset[US_FX_BASIS_RATE] },
    delta, rate, _opening(state));
}

/**
 * The US bases of a `consumeHoldings` result measured with a US context, or null when it was
 * not (a USD account, the measure off, or no lot that takes a rate). `realized` replaces the
 * generic `realizedBasis` in the US gain, and `collectible` the gold slice's basis.
 * @param {object} r - the `consumeHoldings` result
 * @returns {{ realized: number, collectible: number }|null}
 */
export function usDisposalBases(r) {
  const realized = r?.realizedBasisByCountry?.US;
  if (realized == null) return null;
  return { realized, collectible: r.collectibleUsBasis ?? r.collectibleBasis ?? 0 };
}

/**
 * Design 149 phase 2 — how a harvest picker sees a lot in `account` through US eyes.
 *
 * An AUD lot can be a loss in dollars while a gain in AUD, so the harvesters pick by the US
 * measure: `basisOf(h)` is the lot's US basis in the account's currency at today's rate
 * (base × `usBaseMul`), and `toUsd` / `fromUsd` move an amount between that currency and the
 * USD the harvest caps are stated in. With no US context (a USD account, the measure off)
 * `basisOf` is `costBasis` and both conversions are the identity, so a USD plan picks
 * exactly as before.
 * @param {object} state
 * @param {object} account
 * @returns {{ basisOf: (h: object) => number, toUsd: (x: number) => number, fromUsd: (x: number) => number }}
 */
export function usHarvestView(state, account) {
  const ctx = usFxContext(state, account);
  if (!(ctx.usSpot > 0)) return IDENTITY_VIEW;
  const spot = ctx.usSpot;
  return {
    basisOf: (h) => (h?.costBasis ?? 0) * usBaseMul(h, ctx),
    toUsd:   (x) => x / spot,
    fromUsd: (x) => x * spot,
  };
}

const IDENTITY_VIEW = Object.freeze({
  basisOf: (h) => h?.costBasis ?? 0,
  toUsd:   (x) => x,
  fromUsd: (x) => x,
});

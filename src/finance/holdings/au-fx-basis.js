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
 * au-fx-basis.js — design 142: the AUD rate a foreign-currency lot was acquired at, in
 * Australia's eyes.
 *
 * s960-50(4) ITAA 1997 translates each element of a gain before computing it. Item 5 of
 * the s960-50(6) table puts a CGT amount in at the rate "at the time of the transaction or
 * event", so a lot's AU cost base belongs at its acquisition-date rate and the proceeds at
 * the disposal-date rate. s855-45(3) makes the residency date the acquisition of a lot
 * stepped up on becoming resident, so that lot's rate is the move-date rate.
 *
 * The rate (`auFxBasisRate`) is AUD per unit of the account's currency, the
 * `effectiveExchangeRates.USD_AUD` convention, and it is a RATE rather than an amount for
 * the reason design 87 gives `fxBasisRate`: it survives a partial sale unchanged.
 *
 * It exists only on a lot in a non-AUD account acquired while the household is
 * AU-resident (or stepped up on becoming so). Every helper here returns or writes nothing
 * otherwise, so a plan that never holds a foreign-currency lot as an AU resident carries
 * no new field and stays byte-identical.
 */


/** Lot field: AUD per unit of the account's currency at the lot's AU acquisition. */
export const AU_FX_BASIS_RATE = 'auFxBasisRate';

/**
 * The rate to stamp on a lot opened now in `account`, or null when none is due: the
 * account is not a brokerage, is AUD (or names no currency), the household is not
 * AU-resident, or no USD/AUD rate is in state.
 *
 * BROKERAGE only — the same scope as the s855-45 step-up (`recordResidencyChange`). A
 * retirement wrapper's lots are never AU CGT lots (its withdrawals are assessed under
 * s99B / Art. 18, designs 83–84), so a rate there would be state with no reader.
 *
 * Residency is the PRIMARY person's, the convention every AU tax emitter in the model uses
 * (`residency: state.people[first].residency`).
 *
 * @param {object} state
 * @param {object} account - the account record in state
 * @returns {number|null}
 */
export function auFxStampRate(state, account) {
  // `account.currency` is a {code} descriptor or a bare code (accountCurrencyCode's shape);
  // read inline so the holdings layer does not import the loan rules.
  if (account?.type !== 'brokerage') return null;   // ACCOUNT_TYPE.BROKERAGE
  const ccy = account?.currency?.code ?? account?.currency ?? null;
  if (ccy == null || ccy === 'AUD') return null;
  const people = state?.people;
  if (people == null) return null;
  const first = Object.keys(people)[0];
  if (first == null || people[first]?.residency !== 'AU') return null;
  return auSpotRate(state, ccy);
}

/**
 * Today's AUD per unit of `ccy`, or null. Only USD and AUD exist in the model.
 * @param {object} state
 * @param {string} [ccy='USD']
 * @returns {number|null}
 */
export function auSpotRate(state, ccy = 'USD') {
  if (ccy === 'AUD') return 1;
  if (ccy !== 'USD') return null;
  const r = state?.effectiveExchangeRates?.USD_AUD;
  return Number.isFinite(r) && r > 0 ? r : null;
}

/**
 * Today's AUD per unit of `account`'s currency: the rate a disposal's proceeds are
 * translated at (s960-50(6) item 5). Null for an account with no currency.
 * @param {object} state
 * @param {object} account
 * @returns {number|null}
 */
export function auSpotFor(state, account) {
  const ccy = assetCurrency(account);
  return ccy == null ? null : auSpotRate(state, ccy);
}

/**
 * An account's or asset's currency code: its `currency` descriptor or bare code, else the
 * currency of its `country` (a property, collectible or company stake authored without a
 * descriptor is priced in its country's currency). Null when neither says.
 * @param {object} a
 * @returns {string|null}
 */
export function assetCurrency(a) {
  const c = a?.currency?.code ?? a?.currency ?? null;
  if (c != null) return c;
  return a?.country === 'US' ? 'USD' : a?.country === 'AU' ? 'AUD' : null;
}

/**
 * The rate to stamp on a NON-HOLDING asset (US dwelling, collectible, company stake)
 * acquired or stepped up now: today's rate when the asset is priced in a foreign currency
 * and the household is AU-resident, else null. Design 142 Q3: the same rule as a lot,
 * on the asset's single AU cost base.
 * @param {object} state
 * @param {object} asset
 * @returns {number|null}
 */
export function auFxAssetStampRate(state, asset) {
  const ccy = assetCurrency(asset);
  if (ccy == null || ccy === 'AUD') return null;
  const people = state?.people;
  const first = people == null ? null : Object.keys(people)[0];
  if (first == null || people[first]?.residency !== 'AU') return null;
  return auSpotRate(state, ccy);
}

/**
 * The translation context a disposal from `account` needs, as `consumeHoldings` options:
 * today's rate, and — for a plan that STARTS AU-resident — the plan's opening rate, which
 * stands in for the unknown acquisition rate of the lots it opened with (design 142 Q1).
 * @param {object} state
 * @param {object} account
 * @returns {{ auSpot: number|null, auOpeningRate?: number }}
 */
export function auFxContext(state, account) {
  const auSpot = auSpotFor(state, account);
  const open = state?.auFxOpeningRate;
  return open > 0 ? { auSpot, auOpeningRate: open } : { auSpot };
}

/**
 * The factor that re-expresses a lot's stored AU base at today's rate: (lot rate ÷ spot),
 * so toAUD(proceeds − base × factor) = proceeds × spot − base × lot rate (s960-50(4)).
 *
 * The lot's rate is its own `auFxBasisRate`, else the opening rate of a plan that started
 * AU-resident. Exactly 1 for a CASH lot, with no rate, with no spot, or at a rate equal
 * to spot — each of which is the arithmetic before design 142.
 *
 * @param {object} h
 * @param {{ auSpot?: number|null, auOpeningRate?: number|null }} [ctx]
 * @returns {number}
 */
export function auBaseMul(h, { auSpot = null, auOpeningRate = null } = {}) {
  if (!(auSpot > 0) || h == null || h.allocation === 'CASH') return 1;
  const r = h[AU_FX_BASIS_RATE] > 0 ? h[AU_FX_BASIS_RATE] : auOpeningRate;
  return (r > 0 && r !== auSpot) ? r / auSpot : 1;
}

/**
 * `lot` with `rate` stamped, or `lot` itself when `rate` is null. Writing the field only
 * when there is a rate keeps an unstamped lot free of an explicit null.
 * @param {object} lot
 * @param {number|null} rate
 * @returns {object}
 */
export function withAuFxRate(lot, rate) {
  if (lot == null || !(rate > 0)) return lot;
  return { ...lot, [AU_FX_BASIS_RATE]: rate };
}

/** The base a lot's AU rate is weighted by: its AU cost base, else its cost basis. */
function _auBase(h) {
  return h?.costBaseByCountry?.AU ?? h?.costBasis ?? 0;
}

/**
 * The rate of a lot after `basisDelta` of AU cost base is added to it at `rate`: the
 * AU-base-weighted blend, so (old base × old rate + delta × rate) is the lot's AUD cost.
 *
 * - No rate offered, or a non-positive delta (a sale never moves the rate) ⇒ unchanged.
 * - A lot with no rate yet: it was opened before the household became AU-resident and has
 *   not been stepped up, so its AU base is not an AU acquisition either; it stays unstamped
 *   (the step-up stamps it).
 *
 * @param {object} lot        - the lot BEFORE the addition
 * @param {number} basisDelta - AU cost base being added (account currency)
 * @param {number|null} rate  - the rate the addition is acquired at
 * @returns {number|undefined} the blended rate, or the lot's current one
 */
export function blendedAuFxRate(lot, basisDelta, rate) {
  const cur = lot?.[AU_FX_BASIS_RATE];
  if (!(cur > 0) || !(rate > 0) || !(basisDelta > 0) || cur === rate) return cur;
  const base = _auBase(lot);
  if (!(base > 0)) return rate;
  return +(((base * cur) + (basisDelta * rate)) / (base + basisDelta)).toFixed(10);
}

/**
 * The rate of a lot formed by merging `lots`: AU-base-weighted over the lots that carry
 * one. Undefined when none does.
 * @param {object[]} lots
 * @returns {number|undefined}
 */
export function mergedAuFxRate(lots) {
  let base = 0, aud = 0;
  for (const h of lots) {
    const r = h?.[AU_FX_BASIS_RATE];
    if (!(r > 0)) continue;
    const b = _auBase(h);
    base += b;
    aud  += b * r;
  }
  if (base > 0) return +(aud / base).toFixed(10);
  const any = lots.find(h => h?.[AU_FX_BASIS_RATE] > 0);
  return any ? any[AU_FX_BASIS_RATE] : undefined;
}

// ─── Design 142 phase 4 — Div 230 bonds ─────────────────────────────────────────────

const DIV230_TERM_MS = 365.25 * 24 * 3600 * 1000;

function _ms(d) {
  if (d == null) return null;
  const t = d instanceof Date ? d.getTime() : new Date(d).getTime();
  return Number.isFinite(t) ? t : null;
}

/**
 * The translation context for an AU resident's foreign-currency brokerage, or null when
 * Australia has nothing to measure there (the lot-stamp scope, `auFxStampRate`, plus a rate
 * in state). Used by the maturity leg (phase 3) and the accretion leg (phase 4).
 * @param {object} state
 * @param {object} account
 * @returns {{ auSpot: number, auOpeningRate?: number }|null}
 */
export function auResidentFxContext(state, account) {
  if (auFxStampRate(state, account) == null) return null;
  const ctx = auFxContext(state, account);
  return ctx.auSpot > 0 ? ctx : null;
}

/**
 * Whether a bond lot is a Div 230 financial arrangement for an individual (design 142 §6A).
 * s230-455(1)(e): an individual is outside Div 230 only if the arrangement ends within 12
 * months of when they start to have it, or is not a qualifying security. s159GP ITAA 1936
 * makes an accreting security (capital indexed, or issued at a discount) with a term over a
 * year a qualifying security. So: a TIPS or zero-coupon lot with more than 12 months from its
 * purchase to maturity. A lot with no purchase date is a seed lot of unknown age and counts
 * as bought long ago; one with no maturity (a scalar sleeve) is not tested and stays out.
 * @param {object} h    - the lot (position)
 * @param {object} inst - its instrument (`instrumentOf`)
 * @returns {boolean}
 */
export function isDiv230Bond(h, inst) {
  if (h?.allocation !== 'BOND' || inst == null) return false;
  if (!(inst.inflationLinked || inst.zeroCoupon)) return false;
  const mat = _ms(inst.maturityDate);
  if (mat == null) return false;
  const buy = _ms(h.purchaseDate);
  return buy == null || mat - buy > DIV230_TERM_MS;
}

/**
 * Whether Australia taxes a bond lot's disposal as ORDINARY income: a nominal bond (s26BB /
 * s70B, #806) or a Div 230 bond (s230-15). Everything else (a TIPS outside Div 230, Q6) is
 * a CGT asset.
 * @param {object} h
 * @param {object} inst
 * @returns {boolean}
 */
export function isAuOrdinaryBond(h, inst) {
  return h?.allocation === 'BOND' && (!inst?.inflationLinked || isDiv230Bond(h, inst));
}

/**
 * The AU half of an accretion step (design 142 phase 4): Australia assesses the accretion as
 * it accrues, at today's rate, so the lot's AU base takes the same step and its rate blends
 * toward today's, weighted by AU base. The AUD base is then what was paid plus what has
 * been assessed. A deflation step (negative) unwinds at today's rate the same way.
 *
 * A lot with no rate of its own uses the plan's opening rate (Q1) as its current one.
 * Null when there is no context or no step.
 *
 * @param {object} h         - the lot BEFORE the step
 * @param {number} accretion - the step, account currency (signed)
 * @param {{ auSpot: number, auOpeningRate?: number }|null} ctx - `auResidentFxContext`
 * @returns {{ auBaseDelta: number, auFxBasisRate: number }|null}
 */
export function auAccretionLeg(h, accretion, ctx) {
  if (ctx == null || !(ctx.auSpot > 0) || !accretion) return null;
  const cur  = h?.[AU_FX_BASIS_RATE] > 0 ? h[AU_FX_BASIS_RATE] : (ctx.auOpeningRate > 0 ? ctx.auOpeningRate : ctx.auSpot);
  const base = _auBase(h);
  const next = base + accretion;
  const rate = next > 0 ? +(((base * cur) + (accretion * ctx.auSpot)) / next).toFixed(10) : ctx.auSpot;
  return { auBaseDelta: accretion, auFxBasisRate: rate };
}

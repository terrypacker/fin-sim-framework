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
 * Design 143 §10 (#840) — a US IRA, 401(k) or Roth IRA as an Australian CGT asset.
 *
 * On the reading the model already takes for its income (design 84: a foreign trust under
 * ITAA 1936 s99B, after *Baker and Commissioner of Taxation* [2015] AATA 469), such an
 * account is not a *superannuation fund*, so s118-305 does not shelter it. The member's
 * interest in the trust is a CGT asset (s108-5(2)(a)) that is not taxable Australian
 * property, so CGT event I1 reaches it (s104-160(3)). The asset is the INTEREST, not the
 * lots inside the account: a trade inside the wrapper is the trustee's, not the member's.
 *
 * The interest's AU record lives on the account as `auInterest`, shaped like a scalar CGT
 * asset (collectible, company stake) so the scalar I1 measure and the 2027 deemed-sale
 * stamp read it unchanged:
 *
 *   { kind, currency, costBaseByCountry: { AU }, acquisitionDateByCountry: { AU },
 *     acquisitionPriceLevel, auFxBasisRate }
 *
 * - **Stamped on arrival** (s855-45): the cost base is the market value at the move.
 * - **Seeded** for a plan that starts AU-resident, at the first AU year turn (or earlier, by
 *   the first reducer flow or the I1 itself): a field never written starts a record at the
 *   amounts paid in (the s99B corpus layers), with no date, an asset of unknown age as a
 *   seed lot is.
 * - **Settled by I1**: the record becomes `null`, not absent, so nothing re-seeds it while
 *   the owner is away (a 1 July departure's year turn runs before the residency flips); the
 *   next arrival stamps a new one.
 * - **Money in** (a contribution, a rollover or a conversion in) is a further acquisition of
 *   the same interest: its amount is added to the base, and the AUD rate and price level are
 *   blended by cost.
 * - **Money out** is a part disposal of the interest: the base falls in proportion to the
 *   balance, exactly as a debit resizes every lot (`scaleHoldings`). Its gain is not
 *   measured here: a withdrawal while resident is assessed under s99B.
 * - **Growth and trades inside the account** leave the base alone.
 *
 * Flagged, not modelled (design 143 §10.4): the market value of an interest that cannot be
 * assigned is taken as the balance, with no discount for the US tax inside it; a return
 * after I1 re-steps the CGT base, but nothing resets the s99B earnings layers, so growth
 * taxed at I1 can be assessed again on a later resident withdrawal; a contribution's
 * acquisition date is not tracked apart from the interest's (one date per record).
 */

import { ACCOUNT_TYPE }     from '../../assets/account.js';
import { AU_FX_BASIS_RATE, auSpotRate } from '../../holdings/au-fx-basis.js';
import { AU_PRE2027_KEY }   from './au-cgt-2027-constants.js';
import { resolveAttributionFractions } from '../../ownership-utils.js';
import { primaryPersonKey } from '../../residency-utils.js';

/** The account field holding the interest's AU CGT record. */
export const AU_INTEREST = 'auInterest';

/** The scalar `kind` the I1 measure and the AU CGT worksheet see. */
export const RETIREMENT_INTEREST_KIND = 'retirement-interest';

/** The scenario lever (state field) that takes these accounts out of I1. Default on. */
export const AU_I1_RETIREMENT_ACCOUNTS = 'auI1RetirementAccounts';

const US_RETIREMENT_TYPES = new Set([
  ACCOUNT_TYPE.TRADITIONAL_IRA, ACCOUNT_TYPE.ROTH, ACCOUNT_TYPE.FOUR_OH_ONE_K,
]);

/** Whether the account is a US retirement wrapper (IRA, Roth IRA, 401(k)). */
export function isUsRetirementAccount(account) {
  return account != null && US_RETIREMENT_TYPES.has(account.type);
}

/** Whether I1 reaches these accounts in this run (`auI1RetirementAccounts`, default true). */
export function i1ReachesRetirementAccounts(state) {
  return state?.[AU_I1_RETIREMENT_ACCOUNTS] !== false;
}

const _ccy = (account) => account?.currency?.code ?? account?.currency ?? 'USD';

/** The amounts paid in, by the s99B ledger: contributions plus converted money. */
export function paidIn(account) {
  return (account?.contributionBasis ?? 0)
    + (account?.rolloverContribBasis ?? 0) + (account?.rolloverEarningsBasis ?? 0);
}

/**
 * A new interest record at `cost` (account currency).
 * @param {object} account
 * @param {{ cost: number, asOfMs?: number|null, priceLevel?: number|null, auFxRate?: number|null }} o
 */
export function newAuInterest(account, { cost, asOfMs = null, priceLevel = null, auFxRate = null }) {
  const ccy = _ccy(account);
  const out = {
    kind: RETIREMENT_INTEREST_KIND,
    currency: ccy,
    costBaseByCountry: { AU: +Math.max(0, cost).toFixed(2) },
  };
  if (asOfMs != null) out.acquisitionDateByCountry = { AU: asOfMs };
  if (priceLevel != null) out.acquisitionPriceLevel = priceLevel;
  if (ccy !== 'AUD' && auFxRate > 0) out[AU_FX_BASIS_RATE] = auFxRate;
  return out;
}

/**
 * s855-45 — the step-up on becoming an Australian resident, written onto `account` in
 * place (the same contract as `AccountService.recordResidencyChange`). A record that is
 * still there is kept: an elected interest is taxable Australian property until the
 * return, so its pinned base is not stepped up (s855-45(1)(a)). The caller ends the
 * election first (`endAuElection`), as it does for a lot.
 */
export function stepUpAuInterest(account, { asOfMs, priceLevel, auFxRate }) {
  if (!isUsRetirementAccount(account) || account[AU_INTEREST] != null) return;
  account[AU_INTEREST] = newAuInterest(account, {
    cost: account.balance ?? 0, asOfMs, priceLevel, auFxRate,
  });
}

/** Whether any owner of the account at `key` is AU-resident (the primary when unowned). */
export function ownedByAuResident(state, key) {
  const f = resolveAttributionFractions(state, { stateKey: key }, key);
  const owners = f != null && f.length > 0 ? f.filter(o => o.fraction > 0).map(o => o.personKey)
    : [primaryPersonKey(state)].filter(k => k != null);
  return owners.some(pk => state?.people?.[pk]?.residency === 'AU');
}

/**
 * The interest record as it stands, seeding one for an AU-resident owner who never
 * arrived during the run. Null when there is none to measure.
 */
export function currentAuInterest(state, key, account) {
  if (!isUsRetirementAccount(account)) return null;
  // null is a record CGT event I1 settled: nothing to measure until an arrival stamps one.
  // Only a field never written (undefined) is seeded.
  if (account[AU_INTEREST] !== undefined) return account[AU_INTEREST];
  if (!ownedByAuResident(state, key)) return null;
  return newAuInterest(account, { cost: paidIn(account) });
}

/**
 * The account patch for money moving across the account boundary: `{ auInterest }`, or
 * `{}` when the account carries no interest record and none is due. Spread it beside the
 * balance in the reducer that moves the money, as `drawDerivedProRata` is.
 *
 * @param {object} state
 * @param {string} key          the account's state key
 * @param {object} account      the account BEFORE the move
 * @param {number} newBalance   the balance after it
 */
export function auInterestFlow(state, key, account, newBalance) {
  const before = currentAuInterest(state, key, account);
  if (before == null) return {};
  const oldBalance = account.balance ?? 0;
  const next = applyFlow(before, oldBalance, newBalance, {
    auFxRate: auSpotRate(state, before.currency),
    priceLevel: state?.cpiAccumulator?.AU ?? state?.inflationAccumulator?.AU ?? null,
  });
  return { [AU_INTEREST]: next };
}

/**
 * The record after the balance moves from `oldBalance` to `newBalance` by money crossing
 * the account boundary: a debit scales the base by the balance ratio, a credit adds its
 * amount at cost and blends the AUD rate and the price level by cost.
 */
export function applyFlow(rec, oldBalance, newBalance, { auFxRate = null, priceLevel = null } = {}) {
  const delta = +(newBalance - oldBalance).toFixed(2);
  if (delta === 0 || rec == null) return rec;
  const base = rec.costBaseByCountry?.AU ?? 0;
  if (delta < 0) {
    // Every base scales, the pre-2027 one with the rest, as `resize` scales a lot's.
    const f = oldBalance > 0 ? Math.max(0, newBalance) / oldBalance : 0;
    const scaled = {};
    for (const [c, v] of Object.entries(rec.costBaseByCountry ?? {})) scaled[c] = +((v ?? 0) * f).toFixed(2);
    return { ...rec, costBaseByCountry: scaled };
  }
  // A credit is new money at cost: it adds to the pre-2027 base too, so the s112-160
  // deferred gain (AU − AU_PRE2027) the deemed sale fixed is unchanged by it.
  const nextBase = base + delta;
  const pre = rec.costBaseByCountry?.[AU_PRE2027_KEY];
  const out = { ...rec, costBaseByCountry: { ...rec.costBaseByCountry, AU: +nextBase.toFixed(2),
    ...(pre != null ? { [AU_PRE2027_KEY]: +(pre + delta).toFixed(2) } : {}) } };
  const blend = (old, now) => (old > 0 && now > 0 && nextBase > 0 ? (old * base + now * delta) / nextBase : old);
  if (rec[AU_FX_BASIS_RATE] > 0) out[AU_FX_BASIS_RATE] = blend(rec[AU_FX_BASIS_RATE], auFxRate);
  if (rec.acquisitionPriceLevel > 0) out.acquisitionPriceLevel = blend(rec.acquisitionPriceLevel, priceLevel);
  return out;
}

/**
 * A 401(k) → IRA rollover: the moved share of the source's base goes with the money, so
 * the destination's base rises by that share, not by the amount. The model assesses no
 * Australian event on the rollover (no s99B distribution reaches the member), so it does
 * not step the moved value up. A Roth conversion is different: it is assessed as a
 * distribution (design 84), so it is an ordinary debit and credit (`auInterestFlow`).
 *
 * @returns {{ src: object, dst: object }} the two account patches (`{}` when nothing is due)
 */
export function auInterestCarry(state, srcKey, src, dstKey, dst, amount) {
  const from = currentAuInterest(state, srcKey, src);
  if (from == null) return { src: {}, dst: auInterestFlow(state, dstKey, dst, (dst.balance ?? 0) + amount) };
  const oldBal = src.balance ?? 0;
  const moved = oldBal > 0 ? (from.costBaseByCountry?.AU ?? 0) * Math.min(1, amount / oldBal) : 0;
  const srcPatch = { [AU_INTEREST]: applyFlow(from, oldBal, oldBal - amount) };
  const to = currentAuInterest(state, dstKey, dst)
    ?? newAuInterest(dst, { cost: 0, asOfMs: from.acquisitionDateByCountry?.AU ?? null });
  const base = to.costBaseByCountry?.AU ?? 0;
  const nextBase = base + moved;
  const out = { ...to, costBaseByCountry: { ...to.costBaseByCountry, AU: +nextBase.toFixed(2) } };
  // The deferred gain moves with its share of the base: each side's pre-2027 base, else
  // its AU base (no deferral), summed.
  const fromPre = from.costBaseByCountry?.[AU_PRE2027_KEY];
  const toPre   = to.costBaseByCountry?.[AU_PRE2027_KEY];
  if (fromPre != null || toPre != null) {
    const share = oldBal > 0 ? Math.min(1, amount / oldBal) : 0;
    out.costBaseByCountry[AU_PRE2027_KEY] = +((toPre ?? base) + (fromPre != null ? fromPre * share : moved)).toFixed(2);
  }
  const blend = (a, b) => {
    if (!(b > 0)) return a;
    if (!(a > 0) || base <= 0) return b;
    return nextBase > 0 ? (a * base + b * moved) / nextBase : a;
  };
  const rate = blend(to[AU_FX_BASIS_RATE], from[AU_FX_BASIS_RATE]);
  if (rate > 0) out[AU_FX_BASIS_RATE] = rate;
  const level = blend(to.acquisitionPriceLevel, from.acquisitionPriceLevel);
  if (level > 0) out.acquisitionPriceLevel = level;
  return { src: srcPatch, dst: { [AU_INTEREST]: out } };
}

/** The interest as the scalar I1 measure reads it: the record valued at the balance. */
export function interestAsAsset(rec, account) {
  return { ...rec, value: account.balance ?? 0, name: account.name };
}

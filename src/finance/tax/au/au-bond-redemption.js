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
 * au-bond-redemption.js — design 142 phase 3 (#805): Australia's result when an AU
 * resident's foreign-currency nominal bond matures.
 *
 * Redemption at par is a disposal for s26BB ITAA 1936 just as a sale is: the gain is the
 * AUD proceeds less the AUD cost (s960-50(4), which reaches the 1936 Act through s995-1),
 * and it is ordinary income, or an s70B deduction when negative. The sale path books the
 * same amount through `traditionalSecurityByCountry` (#806); this module measures it for a
 * redemption the same way, so a sale and a redemption of one bond cannot be taxed
 * differently.
 *
 * In the account's currency, translated by the tax module at spot:
 *     gain = par − AU base × (lot rate ÷ spot)
 * i.e. AUD gain = par × spot − base × lot rate. A lot that carries a 2027 deemed-sale base
 * also yields its deferred gain, exactly as `consumeHoldings` yields it on a sale.
 *
 * Out of scope: a TIPS (phase 4, Div 230), super (design 105 §8.6 books its revenue gain),
 * a retirement wrapper (never an AU s26BB holder; s99B assesses withdrawals) and an AUD
 * account.
 */

import { ALLOCATION } from '../../holdings/allocation.js';
import { instrumentFieldOf, securityOf } from '../../holdings/holding-utils.js';
import { auCpiLevel, YEAR_MS } from '../../holdings/holding-period.js';
import { AU_FX_BASIS_RATE, auBaseMul, auFxContext, auFxStampRate } from '../../holdings/au-fx-basis.js';
import { AU_PRE2027_KEY } from './au-cgt-2027-constants.js';

export const AU_TRADITIONAL_SECURITY_REDEMPTION = 'AU_TRADITIONAL_SECURITY_REDEMPTION';

/**
 * The translation context for redemptions in `account`, or null when Australia has no
 * result to book: not a brokerage, an AUD account, the household not AU-resident, or no
 * rate in state. Same scope as the lot stamp (`auFxStampRate`).
 * @param {object} state
 * @param {object} account
 * @returns {{ auSpot: number, auOpeningRate?: number }|null}
 */
export function auRedemptionContext(state, account) {
  if (auFxStampRate(state, account) == null) return null;
  const ctx = auFxContext(state, account);
  return ctx.auSpot > 0 ? ctx : null;
}

/** Whether `h` is a NOMINAL bond lot (s26BB): a bond whose instrument is not inflation-linked. */
export function isNominalBondLot(h, securities = null) {
  return h?.allocation === ALLOCATION.BOND
    && !instrumentFieldOf(h, securityOf(h, securities), 'inflationLinked');
}

/**
 * The AU result of redeeming `h` at `par`, in the account's currency.
 * @param {object} h      - the lot BEFORE redemption
 * @param {number} par    - what it redeems for
 * @param {object} ctx    - `auRedemptionContext`
 * @param {number} asOfMs - the redemption date (the deferred gain's 12-month test)
 * @returns {{ trad: number, deferred: number, deferredDiscountable: number, hasDeferred: boolean }}
 */
export function auRedemptionResult(h, par, ctx, asOfMs) {
  const mul    = auBaseMul(h, ctx);
  const auBase = h.costBaseByCountry?.AU ?? (h.costBasis ?? par);
  const trad   = par - auBase * mul;
  const pre    = h.costBaseByCountry?.[AU_PRE2027_KEY];
  if (pre == null) return { trad, deferred: 0, deferredDiscountable: 0, hasDeferred: false };
  // s112-160(3)(c): the 12-month test runs from the original acquisition, as in the FIFO.
  const d      = (auBase - pre) * mul;
  const acqMs  = _ms(h.acquisitionDateByCountry?.AU ?? h.purchaseDate);
  const held12 = acqMs == null || asOfMs == null || asOfMs - acqMs >= YEAR_MS;
  return { trad, deferred: d, deferredDiscountable: held12 && d > 0 ? d : 0, hasDeferred: true };
}

/**
 * The rolled lot as Australia sees it: the roll redeemed the old bond, so the new one is
 * acquired today at par. Its AU base resets to par, its rate to today's, its indexation
 * level and AU acquisition date to today's, and the realised 2027 deemed-sale base goes.
 * The US basis is untouched (design 87 §G9 carries it).
 * @param {object} rolled - the lot `redeem` returned
 * @param {number} par
 * @param {object} ctx
 * @param {object} state
 * @param {number} asOfMs
 * @returns {object}
 */
export function auRebaseRolledLot(rolled, par, ctx, state, asOfMs) {
  const { [AU_PRE2027_KEY]: _pre, ...bases } = rolled.costBaseByCountry ?? {};
  return {
    ...rolled,
    costBaseByCountry: { ...bases, AU: +(+par).toFixed(2) },
    ...(rolled.acquisitionDateByCountry?.AU != null
      ? { acquisitionDateByCountry: { ...rolled.acquisitionDateByCountry, AU: asOfMs } } : {}),
    acquisitionPriceLevel: auCpiLevel(state),
    [AU_FX_BASIS_RATE]: ctx.auSpot,
  };
}

function _ms(d) {
  if (d == null) return null;
  const ms = d instanceof Date ? d.getTime() : new Date(d).getTime();
  return Number.isFinite(ms) ? ms : null;
}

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
 * The 1 July 2027 deemed sale and reacquisition (design 132; ITAA 1997 Subdiv 112-E).
 *
 * An individual who acquired a CGT asset before 1 July 2027 and still holds it then is
 * taken to have sold it just before 1 July 2027 at market value and reacquired it for the
 * same amount (s112-155(2)–(3)). The gain on that deemed sale is deferred to the real
 * disposal (s112-160), where it is a discount capital gain at 50% (s115-100(aa)) if the
 * asset was held 12 months from its ORIGINAL acquisition (s112-160(3)(c)), and it is
 * neither indexed (s110-36(1A) Note 4) nor subject to the 30% minimum tax (s119-5(2),
 * s102-6(3)–(5)). Only the gain after 1 July 2027 takes the new regime.
 *
 * The stamp keeps the pre-2027 AU cost base under `costBaseByCountry[AU_PRE2027_KEY]` and
 * makes the market value the lot's AU base, indexed from the July 2027 CPI level. Every
 * lot-splitting, merging and scaling path already carries every key of
 * `costBaseByCountry`, so the deferred gain travels with the units without new code.
 */

import { Reducer, PRIORITY } from '../../../simulation-framework/reducers.js';
import { ACCOUNT_TYPE }      from '../../assets/account.js';
import { ALLOCATION }        from '../../holdings/allocation.js';
import { resolveAttributionFractions } from '../../ownership-utils.js';
import { primaryPersonKey }  from '../../residency-utils.js';

import { AU_DEEMED_SALE_MS, AU_PRE2027_KEY, auAcquisitionMs as _auAcquisitionMs, scalarDeferredGainFields }
  from './au-cgt-2027-constants.js';

import { isDeemedSaleProperty, stampDeemedSaleProperty } from './au-cgt-2027-property.js';
import { assetCurrency, auBaseMul, auFxContext, isDiv230Bond } from '../../holdings/au-fx-basis.js';
import { instrumentOf } from '../../holdings/holding-utils.js';

export { AU_DEEMED_SALE_MS, AU_PRE2027_KEY, scalarDeferredGainFields };

/**
 * Whether s112-155 reaches this lot: a non-cash lot, not already stamped, acquired (for AU
 * purposes) before 1 July 2027. A lot with no date at all is a seed lot of unknown age and
 * is treated as held before the date — the scenario authored it as already owned.
 */
export function isDeemedSaleLot(h, securities = null) {
  if (!h || h.allocation === ALLOCATION.CASH) return false;
  // Design 142 phase 4 — a Div 230 bond's gain is not a capital gain (s230-20), so the
  // CGT deemed sale does not reach it; its accrued gain is assessed as it accrues.
  if (h.allocation === ALLOCATION.BOND && isDiv230Bond(h, instrumentOf(h, securities))) return false;
  if (!((h.marketValue ?? 0) > 0)) return false;
  if (h.costBaseByCountry?.[AU_PRE2027_KEY] != null) return false;
  const acq = _auAcquisitionMs(h);
  return acq == null || acq < AU_DEEMED_SALE_MS;
}

/**
 * The stamped lot. `costBaseByCountry.AU` falls back to `costBasis` exactly as the FIFO
 * does for an un-stepped-up lot, so the pre-2027 base is the one the old regime would
 * have measured the gain from.
 *
 * Design 142 (#790) — in a foreign-currency account the deemed reacquisition is also a
 * translation event: the new AU base is the market value at 30 June 2027's rate, so the
 * lot's AUD rate becomes that day's. The pre-2027 base is re-expressed at the same rate
 * (base × old rate ÷ 2027 rate), which fixes the s112-160 deferred gain in AUD on the day
 * of the deemed sale: (value − pre-2027 base) × 2027 rate = value × 2027 rate − base ×
 * old rate. The FIFO then translates that difference like every other AU figure, so the
 * sale books exactly the AUD fixed here. `fx` absent (an AUD account) ⇒ as before.
 *
 * @param {object} h
 * @param {number} auLevel
 * @param {{ auSpot?: number|null, auOpeningRate?: number|null }|null} [fx]
 */
export function stampDeemedSale(h, auLevel, fx = null) {
  const mul = fx ? auBaseMul(h, fx) : 1;
  const preBase = (h.costBaseByCountry?.AU ?? h.costBasis ?? 0) * mul;
  const out = {
    ...h,
    costBaseByCountry: {
      ...(h.costBaseByCountry ?? {}),
      [AU_PRE2027_KEY]: +(+preBase).toFixed(2),
      AU: +(h.marketValue ?? 0).toFixed(2),
    },
    acquisitionPriceLevel: auLevel,
  };
  if (fx?.auSpot > 0 && (h.auFxBasisRate > 0 || fx.auOpeningRate > 0)) out.auFxBasisRate = fx.auSpot;
  return out;
}

/**
 * The scalar CGT assets (design 132 phase 2a): a standalone collectible (bullion or a
 * true collectable — s112-155 reaches every non-pre-CGT asset) and a company stake.
 * Real property is phase 2b (`au-cgt-2027-property.js`): a record rather than a rebase,
 * because its main-residence days split at 30 June 2027 and s112-155(1)(d) is re-tested
 * at the sale.
 */
const SCALAR_KINDS = new Set(['collectible', 'company']);

/** Whether s112-155 reaches this scalar asset (same tests as a lot, on `value`). */
export function isDeemedSaleScalar(a) {
  if (!a || !SCALAR_KINDS.has(a.kind)) return false;
  if (!((a.value ?? 0) > 0)) return false;
  if (a.costBaseByCountry?.[AU_PRE2027_KEY] != null) return false;
  const acq = _auAcquisitionMs(a);
  return acq == null || acq < AU_DEEMED_SALE_MS;
}

/**
 * The stamped scalar asset: the same three changes as a lot, measured on `value` —
 * including design 142's translation (#790) when `fx` is given (a foreign-currency asset).
 */
export function stampDeemedSaleScalar(a, auLevel, fx = null) {
  const mul = fx ? auBaseMul(a, fx) : 1;
  const preBase = (a.costBaseByCountry?.AU ?? a.costBasis ?? 0) * mul;
  const out = {
    ...a,
    costBaseByCountry: {
      ...(a.costBaseByCountry ?? {}),
      [AU_PRE2027_KEY]: +(+preBase).toFixed(2),
      AU: +(a.value ?? 0).toFixed(2),
    },
    acquisitionPriceLevel: auLevel,
  };
  if (fx?.auSpot > 0 && (a.auFxBasisRate > 0 || fx.auOpeningRate > 0)) out.auFxBasisRate = fx.auSpot;
  return out;
}

/** Whether an AU-resident individual owns the account (any owner, by attribution). */
function _ownedByAuResident(state, key) {
  const fractions = resolveAttributionFractions(state, { stateKey: key }, key);
  if (fractions != null && fractions.length > 0) {
    return fractions.some(({ personKey, fraction }) =>
      fraction > 0 && state.people?.[personKey]?.residency === 'AU');
  }
  const primary = primaryPersonKey(state);
  return primary != null && state.people?.[primary]?.residency === 'AU';
}

export class AuCgtDeemedSale2027Reducer extends Reducer {
  static type        = 'AuCgtDeemedSale2027Reducer';
  static description = 'On the AU period advance that opens FY2027 (1 July 2027), stamps every brokerage lot, standalone collectible and company stake an AU resident acquired before that date with the s112-155 deemed sale and reacquisition: the pre-2027 AU cost base is kept for the deferred gain, the market value becomes the AU cost base, and indexation starts at the July 2027 CPI level. Real property gets a record of the deemed sale (market value, CPI level, depreciation and improvements at the date) and whether s112-155(1)(d) let it apply (design 132).';
  static actionType  = null;

  constructor() {
    // After InflationAdjustReducer (PRE_PROCESS + 2), which advances `cpiAccumulator`.
    super('AU CGT Deemed Sale 2027', PRIORITY.PRE_PROCESS + 3);
    this.reducedActionTypes = ['AU_PERIOD_ADVANCE'];
  }

  reduce(state, action) {
    if (action?.period?.startMs !== AU_DEEMED_SALE_MS) return this.newState(state);
    const auLevel = state.cpiAccumulator?.AU ?? state.inflationAccumulator?.AU ?? 1;
    const patch = {};
    for (const [key, a] of Object.entries(state)) {
      if (isDeemedSaleProperty(a)) {
        patch[key] = stampDeemedSaleProperty(state, a, auLevel);
        continue;
      }
      if (isDeemedSaleScalar(a)) {
        if (_ownedByAuResident(state, key)) {
          const ccy = assetCurrency(a);
          patch[key] = stampDeemedSaleScalar(a, auLevel, ccy != null && ccy !== 'AUD' ? auFxContext(state, a) : null);
        }
        continue;
      }
      if (a?.type !== ACCOUNT_TYPE.BROKERAGE || !Array.isArray(a.holdings)) continue;
      const sec = state.securities ?? null;
      if (!a.holdings.some(h => isDeemedSaleLot(h, sec))) continue;
      if (!_ownedByAuResident(state, key)) continue;
      // Design 142 — a foreign-currency account's lots are translated at the deemed sale.
      const ccy = a.currency?.code ?? a.currency ?? null;
      const fx  = ccy != null && ccy !== 'AUD' ? auFxContext(state, a) : null;
      patch[key] = { ...a, holdings: a.holdings.map(h => isDeemedSaleLot(h, sec) ? stampDeemedSale(h, auLevel, fx) : h) };
    }
    return this.newState(state, patch);
  }
}

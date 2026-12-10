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
import { HandlerEntry }      from '../../../simulation-framework/handlers.js';
import { ACCOUNT_TYPE }      from '../../assets/account.js';
import { ALLOCATION }        from '../../holdings/allocation.js';
import { resolveAttributionFractions } from '../../ownership-utils.js';
import { primaryPersonKey }  from '../../residency-utils.js';

import { AU_DEEMED_SALE_MS, AU_PRE2027_KEY, auAcquisitionMs as _auAcquisitionMs, scalarDeferredGainFields }
  from './au-cgt-2027-constants.js';

import { isDeemedSaleProperty, stampDeemedSaleProperty, propertyAuAcquisitionMs } from './au-cgt-2027-property.js';
import { assetCurrency, auBaseMul, auFxContext, isDiv230Bond } from '../../holdings/au-fx-basis.js';
import { instrumentOf, securityOf } from '../../holdings/holding-utils.js';
import { auCpiLevel, auCpiRate, YEAR_MS } from '../../holdings/holding-period.js';
import { AU_INTEREST, isUsRetirementAccount, currentAuInterest, interestAsAsset } from './au-retirement-interest.js';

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
 * @param {number} [value] the 30 June 2027 market value; a late start passes its estimate (#788)
 */
export function stampDeemedSale(h, auLevel, fx = null, value = h.marketValue) {
  const mul = fx ? auBaseMul(h, fx) : 1;
  const preBase = (h.costBaseByCountry?.AU ?? h.costBasis ?? 0) * mul;
  const out = {
    ...h,
    costBaseByCountry: {
      ...(h.costBaseByCountry ?? {}),
      [AU_PRE2027_KEY]: +(+preBase).toFixed(2),
      AU: +(value ?? 0).toFixed(2),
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
export function stampDeemedSaleScalar(a, auLevel, fx = null, value = a.value) {
  const mul = fx ? auBaseMul(a, fx) : 1;
  const preBase = (a.costBaseByCountry?.AU ?? a.costBasis ?? 0) * mul;
  const out = {
    ...a,
    costBaseByCountry: {
      ...(a.costBaseByCountry ?? {}),
      [AU_PRE2027_KEY]: +(+preBase).toFixed(2),
      AU: +(value ?? 0).toFixed(2),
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

// ─── #788 — a run that starts after 1 July 2027 ──────────────────────────────

/** The one-time event (and action) that stamps a run starting after 1 July 2027. */
export const AU_DEEMED_SALE_LATE = 'AU_CGT_DEEMED_SALE_LATE';

/**
 * The 30 June 2027 market value of an asset held at a run that starts after the date
 * (design 143 Q7, #788). The deemed sale happened in law, but the run never saw that day.
 *
 * - `authored` — the author's value for the date (a security's `auPriceJune2027` times the
 *   lot's units, or an asset's `auValueJune2027`). Exact when it is right.
 * - Otherwise interpolated: the value grows from the cost at the acquisition to the value
 *   at the start at one constant rate, read at 30 June 2027. Geometric when both ends are
 *   positive, else linear. Same answer as the law when the asset grew steadily.
 * - Undated (a seed lot of unknown age): the start value. Nothing places the growth
 *   before or after the date, and the run is assumed to start soon after it.
 *
 * @returns {{ value: number, source: 'authored'|'interpolated'|'start-value' }}
 */
export function lateJune2027Value({ authored = null, cost = 0, value = 0, acqMs = null, startMs }) {
  if (authored != null && authored !== '' && Number.isFinite(+authored) && +authored >= 0) {
    return { value: +(+authored).toFixed(2), source: 'authored' };
  }
  if (acqMs == null || !(startMs > acqMs)) return { value: +(+value).toFixed(2), source: 'start-value' };
  const t = Math.min(1, Math.max(0, (AU_DEEMED_SALE_MS - acqMs) / (startMs - acqMs)));
  const v = cost > 0 && value > 0 ? cost * (value / cost) ** t : cost + (value - cost) * t;
  return { value: +v.toFixed(2), source: 'interpolated' };
}

/**
 * The AU CPI level at 1 July 2027 from a later start: the level now, deflated at the run's
 * CPI rate. The pre-run series is not observed, the same footing as the back-cast it replaces.
 */
export function lateJune2027PriceLevel(state, startMs) {
  const years = Math.max(0, startMs - AU_DEEMED_SALE_MS) / YEAR_MS;
  return auCpiLevel(state) / (1 + auCpiRate(state)) ** years;
}

const _toMs = (v) => {
  if (v == null) return null;
  const t = v instanceof Date ? v.getTime() : (typeof v === 'number' ? v : Date.parse(v));
  return Number.isFinite(t) ? t : null;
};

/** The 30 June 2027 value of one lot at a late start. */
function _lotJune2027(h, securities, startMs) {
  const price = securityOf(h, securities)?.auPriceJune2027;
  return lateJune2027Value({
    authored: price != null && h.units != null ? price * h.units : null,
    cost:  h.costBaseByCountry?.AU ?? h.costBasis ?? 0,
    value: h.marketValue ?? 0,
    acqMs: _auAcquisitionMs(h),
    startMs,
  });
}

/** The 30 June 2027 value of a scalar asset or dwelling at a late start. */
function _assetJune2027(a, acqMs, startMs) {
  return lateJune2027Value({
    authored: a.auValueJune2027 ?? null,
    cost:  a.costBaseByCountry?.AU ?? a.costBasis ?? 0,
    value: a.value ?? 0,
    acqMs, startMs,
  });
}

/**
 * Schedules the late stamp: a one-time event on the start date. A handler is needed only
 * because the engine reaches reducers through actions.
 */
export class AuCgtDeemedSaleLateHandler extends HandlerEntry {
  static type        = 'AuCgtDeemedSaleLateHandler';
  static category    = 'handler';
  static eventType   = AU_DEEMED_SALE_LATE;
  static description = 'On the first day of a run that starts after 1 July 2027, dispatches the action that applies the 1 July 2027 deemed sale to the assets the run starts with (#788).';

  constructor() {
    super(null, 'AU CGT Deemed Sale (late start)');
    this.generatedActionTypes = [AU_DEEMED_SALE_LATE];
  }

  call({ date }) {
    return [{ type: AU_DEEMED_SALE_LATE, startMs: date.getTime() }];
  }
}

/**
 * #840 — the AU CGT record of each US retirement interest an AU resident holds without one:
 * a plan that starts AU-resident has no arrival to stamp it, so it is seeded at the 1 July
 * year turn, at the amounts paid in (`currentAuInterest`). From then on every flow moves it,
 * including the generic draws that pass through `AccountService.transaction`, which cannot
 * see residency to seed one itself. Empty when there is nothing to seed.
 */
export function seedAuInterests(state) {
  let patch;
  for (const key in state) {
    const a = state[key];
    if (!isUsRetirementAccount(a) || a[AU_INTEREST] !== undefined) continue;
    const rec = currentAuInterest(state, key, a);
    if (rec != null) (patch ??= {})[key] = { ...a, [AU_INTEREST]: rec };
  }
  return patch ?? {};
}

/**
 * The account with its interest record stamped by the deemed sale, or null when s112-155
 * does not reach it: no AU-resident owner, no record to seed, already stamped, or acquired
 * on or after 1 July 2027.
 */
function _stampInterest(state, key, account, auLevel, lateStartMs) {
  if (!_ownedByAuResident(state, key)) return null;
  const rec = currentAuInterest(state, key, account);
  if (rec == null || rec.costBaseByCountry?.[AU_PRE2027_KEY] != null) return null;
  const acq = _auAcquisitionMs(rec);
  if (acq != null && acq >= AU_DEEMED_SALE_MS) return null;
  const asset = interestAsAsset(rec, account);
  if (!(asset.value > 0)) return null;
  const ccy = assetCurrency(asset);
  const fx  = ccy != null && ccy !== 'AUD' ? auFxContext(state, asset) : null;
  let out;
  if (lateStartMs == null) out = stampDeemedSaleScalar(asset, auLevel, fx);
  else {
    const v = _assetJune2027(asset, acq, lateStartMs);
    out = { ...stampDeemedSaleScalar(asset, auLevel, fx, v.value), auDeemedSale2027Source: v.source };
  }
  const { value: _v, name: _n, ...stamped } = out;
  return { ...account, [AU_INTEREST]: stamped };
}

export class AuCgtDeemedSale2027Reducer extends Reducer {
  static type        = 'AuCgtDeemedSale2027Reducer';
  static description = 'On the AU period advance that opens FY2027 (1 July 2027), stamps every brokerage lot, US IRA / 401(k) / Roth interest, standalone collectible and company stake an AU resident acquired before that date with the s112-155 deemed sale and reacquisition: the pre-2027 AU cost base is kept for the deferred gain, the market value becomes the AU cost base, and indexation starts at the July 2027 CPI level. Real property gets a record of the deemed sale (market value, CPI level, depreciation and improvements at the date) and whether s112-155(1)(d) let it apply (design 132). At every other 1 July it seeds the AU CGT record of a US IRA / 401(k) / Roth interest an AU resident holds without one (#840). A run that starts after the date applies the same stamp on its first day, at the 30 June 2027 value the author gave or one interpolated from cost to the starting value (#788).';
  static actionType  = null;

  constructor() {
    // After InflationAdjustReducer (PRE_PROCESS + 2), which advances `cpiAccumulator`.
    super('AU CGT Deemed Sale 2027', PRIORITY.PRE_PROCESS + 3);
    this.reducedActionTypes = ['AU_PERIOD_ADVANCE', AU_DEEMED_SALE_LATE];
  }

  reduce(state, action) {
    if (action?.type === AU_DEEMED_SALE_LATE) return this._lateStamp(state, action.startMs);
    if (action?.period?.startMs !== AU_DEEMED_SALE_MS) {
      // #840 — once a year, at the 1 July turn: the scan is per state key, and an AU period
      // advance comes more often than that.
      const start = action?.period?.startMs;
      const fyTurn = start != null && new Date(start).getUTCMonth() === 6 && new Date(start).getUTCDate() === 1;
      return this.newState(state, fyTurn ? seedAuInterests(state) : undefined);
    }
    return this.newState(state, this._stamp(state, auCpiLevel(state), null));
  }

  /**
   * #788 — the deemed sale for a run that starts after 1 July 2027 (design 143 Q7). The
   * same stamp, measured at the 30 June 2027 value (`lateJune2027Value`) and the July 2027
   * CPI level, and marked with how the value was found. Residency is read at the start.
   */
  _lateStamp(state, startMs) {
    if (!(startMs > AU_DEEMED_SALE_MS)) return this.newState(state);
    return this.newState(state, this._stamp(state, lateJune2027PriceLevel(state, startMs), startMs));
  }

  /** The stamps, as a state patch. `lateStartMs` null ⇒ the date itself: market value. */
  _stamp(state, auLevel, lateStartMs) {
    const late = lateStartMs != null;
    const patch = {};
    for (const [key, a] of Object.entries(state)) {
      if (isDeemedSaleProperty(a, state)) {
        if (!late) { patch[key] = stampDeemedSaleProperty(state, a, auLevel); continue; }
        const v = _assetJune2027(a, propertyAuAcquisitionMs(a), lateStartMs);
        const out = stampDeemedSaleProperty(state, { ...a, value: v.value }, auLevel);
        patch[key] = { ...out, value: a.value, auDeemedSale2027: { ...out.auDeemedSale2027, valueSource: v.source } };
        continue;
      }
      if (isDeemedSaleScalar(a)) {
        if (_ownedByAuResident(state, key)) {
          const ccy = assetCurrency(a);
          const fx  = ccy != null && ccy !== 'AUD' ? auFxContext(state, a) : null;
          if (!late) { patch[key] = stampDeemedSaleScalar(a, auLevel, fx); continue; }
          const v = _assetJune2027(a, _auAcquisitionMs(a) ?? _toMs(a.acquisitionDate), lateStartMs);
          patch[key] = { ...stampDeemedSaleScalar(a, auLevel, fx, v.value), auDeemedSale2027Source: v.source };
        }
        continue;
      }
      // #840 (design 143 §10) — a US IRA, 401(k) or Roth interest is a CGT asset s112-155
      // reaches like any other: stamped as a scalar on its `auInterest` record.
      if (isUsRetirementAccount(a)) {
        const stamped = _stampInterest(state, key, a, auLevel, lateStartMs);
        if (stamped != null) patch[key] = stamped;
        continue;
      }
      if (a?.type !== ACCOUNT_TYPE.BROKERAGE || !Array.isArray(a.holdings)) continue;
      const sec = state.securities ?? null;
      if (!a.holdings.some(h => isDeemedSaleLot(h, sec))) continue;
      if (!_ownedByAuResident(state, key)) continue;
      // Design 142 — a foreign-currency account's lots are translated at the deemed sale.
      const ccy = a.currency?.code ?? a.currency ?? null;
      const fx  = ccy != null && ccy !== 'AUD' ? auFxContext(state, a) : null;
      patch[key] = { ...a, holdings: a.holdings.map(h => {
        if (!isDeemedSaleLot(h, sec)) return h;
        if (!late) return stampDeemedSale(h, auLevel, fx);
        const v = _lotJune2027(h, sec, lateStartMs);
        return { ...stampDeemedSale(h, auLevel, fx, v.value), auDeemedSale2027Source: v.source };
      }) };
    }
    return patch;
  }
}

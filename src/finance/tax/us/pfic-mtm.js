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
 * Design 150 — the §1296 mark-to-market of a US person's PFIC lots, once a year.
 *
 * `docs/us-tax/USCODE-2024-…-sec1296.txt` and `CFR-26-1.1296-1-…txt`:
 *   - (a)(1): FMV at the close of the year over adjusted basis is included in gross income;
 *   - (a)(2): basis over FMV is deductible, but only to "the unreversed inclusions";
 *   - (b)(1): the adjusted basis rises by the inclusion and falls by the deduction;
 *   - (c)(1): both are ORDINARY; (d): unreversed = prior inclusions less prior deductions;
 *   - Reg. §1.1296-1(c)(5): measured lot by lot.
 * §985(a) puts every determination in the dollar, so FMV is the lot's value at the 31 Dec
 * spot rate and basis is its design 149 USD basis.
 *
 * **Where the adjusted basis lives (D3, Q2 (a)).** In a foreign-currency brokerage a lot's
 * US basis is `costBasis ÷ fxBasisRate` dollars (design 149). After a mark the rate is
 * re-set so that quotient is the adjusted basis, which every existing reader of the US basis
 * (`consumeHoldings`, the rebalancer, the harvester, corporate actions) then sees unchanged.
 * `costBasis`, `costBaseByCountry` and `auFxBasisRate` are never touched there: the AU base
 * does not move.
 *
 * In a USD brokerage (#884) the US basis is `costBaseByCountry.US ?? costBasis` itself, and
 * the mark moves whichever it is. Moving `costBasis` would move the AU base too, so the AU
 * base is pinned first for an AU-resident owner, as a §1091 adjustment pins it
 * (`pinAuBeforeUsAdjustment`). `usPficUnreversed` (USD) keeps the §1296(d) sum, which only
 * limits a deduction.
 *
 * **What is marked.** A lot whose security declares `usTaxVehicle: 'PFIC_MTM'`, in a
 * brokerage, with at least one owner who is a US person that year (a citizen, or anyone
 * US-resident). A bond fund is marked like an equity fund (#883): a PFIC is a foreign
 * corporation, so its share is stock and not a §988 debt instrument, and its `fxBasisRate`
 * is the §1001 rate (`isUsDebtLot`). Not marked, with a warning: a CASH lot, a
 * foreign-currency lot with no positive cost basis (no rate can carry it), and any
 * foreign-currency lot in a plan with the design 149 measure off.
 *
 * **When.** 31 December at order 70: after the year-end growth (0), the hedge stamp (0.5)
 * and the harvests (50); before CGT event I1 (80), instalments (90) and the settle (100).
 * The series is scheduled only when a security declares `PFIC_MTM`, so every other plan
 * keeps its exact event queue.
 */

import { HandlerEntry }      from '../../../simulation-framework/handlers.js';
import { Reducer, PRIORITY } from '../../../simulation-framework/reducers.js';
import { EventSeries }       from '../../../simulation-framework/events/event-series.js';
import { ACCOUNT_TYPE }      from '../../assets/account.js';
import { ALLOCATION }        from '../../holdings/allocation.js';
import { instrumentOf }      from '../../holdings/holding-utils.js';
import { US_TAX_VEHICLE }    from '../../holdings/security.js';
import { usFxContext, US_FX_BASIS_RATE } from '../../holdings/us-fx-basis.js';
import { pinAuBeforeUsAdjustment } from './wash-sale.js';
import { assetCurrency }     from '../../holdings/au-fx-basis.js';
import { resolveAttributionFractions } from '../../ownership-utils.js';
import { primaryPersonKey }  from '../../residency-utils.js';
import { reduceOnUsReturn }  from './us-return-share.js';

/** The year-end event. */
export const PFIC_MTM_YEAR_END = 'PFIC_MTM_YEAR_END';
/** One account's year: the inclusion and the deduction, in USD, booked by the US module. */
export const PFIC_MTM_INCLUSION = 'PFIC_MTM_INCLUSION';
/** The lot restamp that follows (new `fxBasisRate`, new `usPficUnreversed`). */
export const PFIC_MTM_APPLY = 'PFIC_MTM_APPLY';
/** After the year's income and harvests (≤ 50), before I1 (80) and the settle (100). */
export const PFIC_MTM_ORDER = 70;
/** Lot field: §1296(d) unreversed inclusions, USD. */
export const US_PFIC_UNREVERSED = 'usPficUnreversed';
/**
 * Lot field (#882, design 150 §14 D11): the §1296(l) step-up, USD, ≥ 0. The lot's §1296 basis
 * is its §1001 basis (`costBasis ÷ fxBasisRate`, or the USD basis) plus this. Read only by the
 * mark and by the sale's ordinary split.
 */
export const US_PFIC_STEP_UP = 'usPficStepUp';
/** #882 — the year-end restamp of the lots a non-citizen brings into the US next year. */
export const PFIC_ARRIVAL_BASIS_APPLY = 'PFIC_ARRIVAL_BASIS_APPLY';

/**
 * Does any security in this list declare `PFIC_MTM`? Decides whether the series exists.
 * @param {Array<object>|Object<string,object>|null} securities
 */
export function declaresPficMtm(securities) {
  const list = Array.isArray(securities) ? securities : Object.values(securities ?? {});
  return list.some(s => s?.usTaxVehicle === US_TAX_VEHICLE.PFIC_MTM);
}

/** Is this lot's instrument a PFIC under the §1296 election? */
export function isPficMtmLot(h, securities = null) {
  return h != null && instrumentOf(h, securities).usTaxVehicle === US_TAX_VEHICLE.PFIC_MTM;
}

/**
 * Is this person a US person this year: a citizen (the person record's default when no list
 * is given), or anyone resident in the US?
 * @param {object|null} p  a `state.people` entry
 */
export function isUsPerson(p) {
  if (p == null) return false;
  const citizen = Array.isArray(p.citizen) ? p.citizen : ['US'];
  return citizen.includes('US') || (p.residency ?? 'US') === 'US';
}

/** Does any owner of `state[key]` count as a US person? The primary person when unowned. */
export function hasUsPersonOwner(state, key) {
  return _ownersOf(state, key).some(k => isUsPerson(state.people?.[k]));
}

/** The person keys owning `state[key]`: the primary person when unowned. */
function _ownersOf(state, key) {
  const f = resolveAttributionFractions(state, { stateKey: key }, key);
  return f != null && f.length > 0
    ? f.filter(o => o.fraction > 0).map(o => o.personKey)
    : [primaryPersonKey(state)].filter(k => k != null);
}

const _warned = new Set();
function _warnOnce(msg) {
  if (_warned.has(msg)) return;
  _warned.add(msg);
  console.warn(msg);
}

const money = (v) => +(+v).toFixed(2);

/**
 * One lot's mark, or null when the lot is not marked. Pure.
 *
 * @param {object} h
 * @param {{ usSpot: number, usOpeningRate?: number|null }} ctx  units of the lot's currency per USD
 * @returns {{ inclusion: number, deduction: number, lot: object }|null}
 */
export function markPficLot(h, { usSpot, usOpeningRate = null, usd = false }) {
  if (usd) return _markUsdLot(h);
  const mv = h?.marketValue ?? 0;
  const cb = h?.costBasis ?? 0;
  if (!(mv > 0) || !(usSpot > 0)) return null;
  const rate = h[US_FX_BASIS_RATE] > 0 ? h[US_FX_BASIS_RATE] : usOpeningRate;
  if (!(rate > 0)) return null;
  if (!(cb > 0)) {
    _warnOnce(`PFIC lot '${h.id ?? h.label ?? '?'}' has no positive cost basis, so its §1296 `
      + 'basis cannot be carried; it is not marked (design 150 D3).');
    return null;
  }
  const basisUsd   = cb / rate;
  const fmvUsd     = mv / usSpot;
  const unreversed = Math.max(0, h[US_PFIC_UNREVERSED] ?? 0);
  // #882 — measured from the §1296 basis: the §1001 basis plus the §1296(l) step-up.
  const basis1296  = basisUsd + pficStepUp(h);
  // §1296(a)(1) / (a)(2), rounded to the cent as the return is.
  const inclusion  = fmvUsd > basis1296 ? money(fmvUsd - basis1296) : 0;
  const deduction  = fmvUsd < basis1296 ? money(Math.min(basis1296 - fmvUsd, unreversed)) : 0;
  if (inclusion === 0 && deduction === 0) return null;
  // (d)(1) moves both bases alike, so the §1001 basis moves and the step-up stays.
  const newBasisUsd = basisUsd + inclusion - deduction;
  const lot = {
    ...h,
    // §1296(b)(1), carried as costBasis per US-basis dollar (D3).
    [US_FX_BASIS_RATE]: +(cb / newBasisUsd).toFixed(10),
    [US_PFIC_UNREVERSED]: money(unreversed + inclusion - deduction),
  };
  // The Form 8621 Part IV figures (lines 10a, 10b and 11), beside what was booked.
  return { inclusion, deduction, lot, fmvUsd: money(fmvUsd), basisUsd: money(basis1296), unreversed };
}

/** A lot's §1296(l) step-up in USD (#882): 0 when none. */
export function pficStepUp(h) {
  return Math.max(0, h?.[US_PFIC_STEP_UP] ?? 0);
}

/**
 * #884 — one lot of a USD brokerage. The US basis is `costBaseByCountry.US ?? costBasis`, in
 * dollars, and §1296(b) moves that figure. The caller pins the AU base first.
 * @param {object} h
 */
function _markUsdLot(h) {
  const mv = h?.marketValue ?? 0;
  if (!(mv > 0)) return null;
  const own = h.costBaseByCountry?.US;
  const basisUsd = own ?? h.costBasis ?? 0;
  if (!(basisUsd >= 0)) return null;
  const unreversed = Math.max(0, h[US_PFIC_UNREVERSED] ?? 0);
  const basis1296  = basisUsd + pficStepUp(h);
  const inclusion  = mv > basis1296 ? money(mv - basis1296) : 0;
  const deduction  = mv < basis1296 ? money(Math.min(basis1296 - mv, unreversed)) : 0;
  if (inclusion === 0 && deduction === 0) return null;
  const newBasisUsd = money(basisUsd + inclusion - deduction);
  const lot = {
    ...h,
    ...(own != null
      ? { costBaseByCountry: { ...h.costBaseByCountry, US: newBasisUsd } }
      : { costBasis: newBasisUsd }),
    [US_PFIC_UNREVERSED]: money(unreversed + inclusion - deduction),
  };
  return { inclusion, deduction, lot, fmvUsd: money(mv), basisUsd: money(basis1296), unreversed };
}

/**
 * The year's mark on one account: the totals and the restamped holdings, or null when the
 * account is not reached or nothing moved. Pure; the handler and the apply reducer both
 * call it on the same state, so they cannot disagree.
 *
 * @param {object} state
 * @param {string} key
 * @returns {{ inclusion: number, deduction: number, holdings: Array<object> }|null}
 */
export function measurePficAccount(state, key) {
  const a = state?.[key];
  if (a?.type !== ACCOUNT_TYPE.BROKERAGE || !Array.isArray(a.holdings)) return null;
  const securities = state.securities ?? null;
  if (!a.holdings.some(h => isPficMtmLot(h, securities))) return null;
  if (!hasUsPersonOwner(state, key)) return null;
  const ccy = assetCurrency(a);
  // #884 — a USD account needs no rate: the lot's basis is already in dollars.
  const usd = ccy === 'USD' || ccy == null;
  const ctx = usd ? { usSpot: 1, usd: true } : usFxContext(state, a);
  if (!(ctx.usSpot > 0)) {
    _warnOnce(`Account '${a.name ?? key}' holds a PFIC_MTM security, but the plan has no US basis `
      + 'measure (design 149), so the §1296 mark is skipped.');
    return null;
  }
  let inclusion = 0, deduction = 0, changed = false;
  // Design 150 phase 3 — one Form 8621 Part IV line set per security (8621 is per PFIC).
  const bySec = new Map();
  const holdings = a.holdings.map(h => {
    if (!isPficMtmLot(h, securities)) return h;
    if (h.allocation === ALLOCATION.CASH) {
      _warnOnce(`PFIC lot '${h.id ?? h.label ?? '?'}' in '${a.name ?? key}' is CASH, which has no `
        + 'value to mark; it is not marked (design 150 §10).');
      return h;
    }
    // #884 — in a USD account the mark may move `costBasis`, so the AU base is pinned first.
    const pin = usd && h.costBaseByCountry?.US == null;
    const m = markPficLot(pin ? { ...h, ...pinAuBeforeUsAdjustment(state, key, h, false) } : h, ctx);
    if (m == null) return h;
    inclusion += m.inclusion;
    deduction += m.deduction;
    changed = true;
    const id = h.securityId ?? '?';
    const l = bySec.get(id) ?? { securityId: id, fmv: 0, basis: 0, unreversed: 0, inclusion: 0, deduction: 0 };
    l.fmv += m.fmvUsd; l.basis += m.basisUsd; l.unreversed += m.unreversed;
    l.inclusion += m.inclusion; l.deduction += m.deduction;
    bySec.set(id, l);
    return m.lot;
  });
  if (!changed) return null;
  const lines = [...bySec.values()].map(l => ({ securityId: l.securityId,
    fmv: money(l.fmv), basis: money(l.basis), unreversed: money(l.unreversed),
    inclusion: money(l.inclusion), deduction: money(l.deduction) }));
  return { inclusion: money(inclusion), deduction: money(deduction), holdings, lines };
}

/**
 * #882 (design 150 §14 D14) — the compile-time record of when the household lives in the US,
 * for the §1296(l) step-up. Design 146's pattern: the resolved moves as a plain timeline.
 * Only when a security declares PFIC_MTM, someone is not a US citizen, and a move goes to the
 * US, so every other plan gains no state key. A non-citizen is a US person exactly while the
 * household lives in the US (§7701(b), as design 146 takes it).
 *
 * @param {Array<object>} people  the plan's person records
 * @param {object} o
 * @param {Array<object>|Object<string,object>|null} o.securities
 * @param {string} [o.startingResidency='US']
 * @param {Array<{date: string, country: string}>} [o.moves]  `resolveResidencyMoves` output
 * @returns {{ startingResidency: string, timeline: Array<[number, string]> }|null}
 */
export function usPficArrivalsRecord(people, { securities = null, startingResidency = 'US', moves = [] } = {}) {
  if (!declaresPficMtm(securities)) return null;
  const nonCitizen = (people ?? []).some(p => !(Array.isArray(p?.citizen) ? p.citizen : ['US']).includes('US'));
  if (!nonCitizen) return null;
  const timeline = [];
  for (const m of moves ?? []) {
    const ms = Date.parse(m.date);
    if (Number.isFinite(ms)) timeline.push([ms, m.country]);
  }
  if (!timeline.some(([, c]) => c === 'US')) return null;
  timeline.sort((a, b) => a[0] - b[0]);
  return { startingResidency: startingResidency ?? 'US', timeline };
}

/** Does the household live in the US at any time in calendar `year`? */
export function householdInUsDuring(record, year) {
  if (!record || year == null) return false;
  const from = Date.UTC(year, 0, 1);
  const to   = Date.UTC(year + 1, 0, 1);
  const tl = record.timeline ?? [];
  let start = -Infinity;
  let country = record.startingResidency ?? 'US';
  for (let i = 0; i <= tl.length; i++) {
    const end = i < tl.length ? tl[i][0] : Infinity;
    if (end > from && start < to && country === 'US') return true;
    if (i < tl.length) { start = tl[i][0]; country = tl[i][1]; }
  }
  return false;
}

/**
 * #882 — one lot's §1296(l) step-up for an owner who becomes a US person next year, or null
 * when the lot's value is not above its §1296 basis. Reg. §1.1296-1(d)(5)(i): the §1296 basis
 * on the first day of that year is the greater of FMV and the adjusted basis; the 31 December
 * value stands for 1 January's. A step-up already there is added to (a second arrival), never
 * replaced. Pure.
 *
 * @param {object} h
 * @param {{ usSpot?: number, usOpeningRate?: number|null, usd?: boolean }} ctx
 * @returns {{ stepUp: number, fmvUsd: number, basisUsd: number, lot: object }|null}
 */
export function pficArrivalStepUp(h, { usSpot = 1, usOpeningRate = null, usd = false }) {
  const mv = h?.marketValue ?? 0;
  if (!(mv > 0)) return null;
  let basisUsd, fmvUsd;
  if (usd) {
    basisUsd = h.costBaseByCountry?.US ?? h.costBasis ?? 0;
    fmvUsd   = mv;
  } else {
    const cb   = h.costBasis ?? 0;
    const rate = h[US_FX_BASIS_RATE] > 0 ? h[US_FX_BASIS_RATE] : usOpeningRate;
    if (!(rate > 0) || !(cb > 0) || !(usSpot > 0)) return null;
    basisUsd = cb / rate;
    fmvUsd   = mv / usSpot;
  }
  const prior = pficStepUp(h);
  const step  = money(fmvUsd - (basisUsd + prior));
  if (!(step > 0)) return null;
  return { stepUp: step, fmvUsd: money(fmvUsd), basisUsd: money(basisUsd + prior),
    lot: { ...h, [US_PFIC_STEP_UP]: money(prior + step) } };
}

/**
 * #882 — the step-ups on one account at the 31 December before `arrivalYear`, or null. The
 * account is reached when it holds PFIC_MTM lots, no owner is a US person today, and the
 * household lives in the US during `arrivalYear` (so a non-citizen owner becomes one). D16:
 * the mark is whole-lot, so an account a US person already owns is never stepped up. Pure;
 * the handler and the apply reducer both call it.
 *
 * @param {object} state
 * @param {string} key
 * @param {number} arrivalYear
 * @returns {{ holdings: Array<object>, lines: Array<object> }|null}
 */
export function measurePficArrival(state, key, arrivalYear) {
  const record = state?.usPficArrivals;
  if (record == null || !householdInUsDuring(record, arrivalYear)) return null;
  const a = state[key];
  if (a?.type !== ACCOUNT_TYPE.BROKERAGE || !Array.isArray(a.holdings)) return null;
  const securities = state.securities ?? null;
  if (!a.holdings.some(h => isPficMtmLot(h, securities))) return null;
  if (_ownersOf(state, key).length === 0 || hasUsPersonOwner(state, key)) return null;
  const ccy = assetCurrency(a);
  const usd = ccy === 'USD' || ccy == null;
  const ctx = usd ? { usd: true } : usFxContext(state, a);
  if (!usd && !(ctx.usSpot > 0)) return null;
  const bySec = new Map();
  let changed = false;
  const holdings = a.holdings.map(h => {
    if (!isPficMtmLot(h, securities) || h.allocation === ALLOCATION.CASH) return h;
    const m = pficArrivalStepUp(h, ctx);
    if (m == null) return h;
    changed = true;
    const id = h.securityId ?? '?';
    const l = bySec.get(id) ?? { securityId: id, fmv: 0, basis: 0, stepUp: 0 };
    l.fmv += m.fmvUsd; l.basis += m.basisUsd; l.stepUp += m.stepUp;
    bySec.set(id, l);
    return m.lot;
  });
  if (!changed) return null;
  const lines = [...bySec.values()].map(l => ({ securityId: l.securityId,
    fmv: money(l.fmv), basis: money(l.basis), stepUp: money(l.stepUp) }));
  return { holdings, lines };
}

/**
 * The 31 December series (annual even under design 127's monthly cadence: the election
 * marks at the close of the taxable year).
 * @returns {EventSeries}
 */
export function buildPficMtmSeries() {
  return new EventSeries({
    name:     'PFIC Mark to Market',
    type:     PFIC_MTM_YEAR_END,
    interval: 'year-end',
    order:    PFIC_MTM_ORDER,
    enabled:  true,
    color:    '#6D4C41',
  });
}

/** Measures every reached account; emits one inclusion per account and one restamp. */
export class PficMtmYearEndHandler extends HandlerEntry {
  static description = 'On 31 December, marks each US person\'s PFIC_MTM lots to market under §1296: the rise in dollar value is ordinary income, a fall is deductible up to the inclusions not yet reversed, and the lot\'s US basis moves by the same amount (design 150).';
  static type        = 'PficMtmYearEndHandler';
  static eventType   = PFIC_MTM_YEAR_END;

  constructor() {
    super(null, 'PFIC Mark to Market');
    this.generatedActionTypes = [PFIC_MTM_INCLUSION, PFIC_MTM_APPLY, PFIC_ARRIVAL_BASIS_APPLY];
  }

  static fromJSON(d) {
    const h = new this();
    h.id = d.id;
    return h;
  }

  call({ state, date } = {}) {
    const actions = [];
    // #882 — a non-citizen owner who becomes a US person next year: the §1296(l) step-up,
    // stamped from today's value before the year turns. No tax effect.
    if (state?.usPficArrivals != null && date != null) {
      const year = new Date(date).getUTCFullYear() + 1;
      const arriving = [];
      const lines = [];
      for (const key of Object.keys(state)) {
        const m = measurePficArrival(state, key, year);
        if (m == null) continue;
        arriving.push(key);
        lines.push(...m.lines.map(l => ({ stateKey: key, ...l })));
      }
      if (arriving.length > 0) actions.push({ type: PFIC_ARRIVAL_BASIS_APPLY, accounts: arriving, year, lines });
    }
    const accounts = [];
    for (const key of Object.keys(state ?? {})) {
      const m = measurePficAccount(state, key);
      if (m == null) continue;
      accounts.push(key);
      actions.push({
        type: PFIC_MTM_INCLUSION, stateKey: key, currency: 'USD',
        description: state[key].name || key,
        inclusion: m.inclusion, deduction: m.deduction,
        // The net change to federal AGI: what a conforming state's routing reads.
        net: money(m.inclusion - m.deduction),
        // Form 8621 Part IV lines 10a–12, per security, in USD.
        lines: m.lines,
      });
    }
    if (accounts.length > 0) actions.push({ type: PFIC_MTM_APPLY, accounts });
    return actions;
  }
}

/** Restamps each listed account's PFIC lots with their marked basis and unreversed sum. */
export class PficMtmApplyReducer extends Reducer {
  static description = 'After the §1296 mark: re-sets each marked PFIC lot\'s fxBasisRate so its US basis is the adjusted basis, and its usPficUnreversed to the running sum of inclusions less deductions. The AU cost base is untouched (design 150 D3).';
  static type        = 'PficMtmApplyReducer';
  static actionType  = PFIC_MTM_APPLY;

  constructor() {
    super('PFIC Mark to Market Apply', PRIORITY.PRE_PROCESS);
    this.reducedActionTypes = [PFIC_MTM_APPLY];
  }

  static fromJSON(d) { const r = new PficMtmApplyReducer(); r.id = d.id; return r; }

  reduce(state, action) {
    const patch = {};
    for (const key of action?.accounts ?? []) {
      const m = measurePficAccount(state, key);
      if (m != null) patch[key] = { ...state[key], holdings: m.holdings };
    }
    return this.newState(state, patch);
  }
}

/** #882 — writes the §1296(l) step-ups the year-end measured onto the arriving accounts' lots. */
export class PficArrivalApplyReducer extends Reducer {
  static description = 'Before a non-citizen owner becomes a US person: adds to each PFIC_MTM lot\'s usPficStepUp the amount by which its value exceeds its §1296 basis, so the next mark is measured from the greater of the two (§1296(l), design 150 §14). No tax effect.';
  static type        = 'PficArrivalApplyReducer';
  static actionType  = PFIC_ARRIVAL_BASIS_APPLY;

  constructor() {
    super('PFIC Arrival Basis Apply', PRIORITY.PRE_PROCESS);
    this.reducedActionTypes = [PFIC_ARRIVAL_BASIS_APPLY];
  }

  static fromJSON(d) { const r = new PficArrivalApplyReducer(); r.id = d.id; return r; }

  reduce(state, action) {
    const patch = {};
    for (const key of action?.accounts ?? []) {
      const m = measurePficArrival(state, key, action.year);
      if (m != null) patch[key] = { ...state[key], holdings: m.holdings };
    }
    return this.newState(state, patch);
  }
}

/**
 * The US module's booking of one `PFIC_MTM_INCLUSION` (D5).
 *
 * - The inclusion is ordinary income (§1296(c)(1)(A)) and net gain for the NIIT
 *   (Reg. §1.1411-10(c)(2)(ii)). `usPficInclusionYTD` tags it for Form 8621 Part IV.
 * - The deduction is ordinary and "allowable in computing adjusted gross income"
 *   (§1296(c)(1)(B)). It goes to its own accumulator and enters AGI and the unrelated
 *   deductions, as the §988 loss does: lowering `usOrdinaryIncomeYTD` would break the §904
 *   partition (design 86 G5b).
 * - US source, always (Q3 (a)). §1296(c)(2) sources it as a sale, and for a citizen with a
 *   foreign tax home §865(g)(2) allows foreign source only when foreign tax of 10% of the
 *   gain "is actually paid". Australia taxes no unrealised rise. So there is no §904 basket
 *   entry and no FITO removal-set entry.
 *
 * @param {object} state
 * @param {object} action
 * @returns {object}
 */
export function bookPficMtm(state, action) {
  const inc = Math.max(0, action?.inclusion ?? 0);
  const ded = Math.max(0, action?.deduction ?? 0);
  if (inc === 0 && ded === 0) return state;
  const net = inc - ded;
  return {
    ...state,
    ...(inc > 0 ? {
      usOrdinaryIncomeYTD: state.usOrdinaryIncomeYTD + inc,
      usPficInclusionYTD: (state.usPficInclusionYTD ?? 0) + inc,
    } : {}),
    ...(ded > 0 ? { usPficDeductionYTD: (state.usPficDeductionYTD ?? 0) + ded } : {}),
    usNetInvestmentIncomeYTD: (state.usNetInvestmentIncomeYTD ?? 0) + net,
  };
}

/**
 * Design 150 D9 — §1296(i): a PFIC lot inherited from a decedent whose election was in force
 * takes the decedent's adjusted basis immediately before death, or the §1014 basis if that is
 * lower. `decedentUsd` is that adjusted basis in dollars; the lot arrives at its §1014 basis.
 * Written through D3's rate in a foreign-currency account, or `costBasis` itself in a USD one.
 * The lot carries no unreversed inclusions: those were the decedent's.
 *
 * @param {object} lot
 * @param {number} decedentUsd
 * @param {{ securities?: object|null, currency?: string|null, openingRate?: number|null }} ctx
 * @returns {object} the lot, capped, or unchanged when it is not a PFIC_MTM lot
 */
export function inheritPficLot(lot, decedentUsd, { securities = null, currency = null, openingRate = null } = {}) {
  if (!isPficMtmLot(lot, securities) || !(decedentUsd >= 0)) return lot;
  const cb = lot.costBasis ?? 0;
  if (currency === 'USD' || currency == null) {
    return decedentUsd < cb ? { ...lot, costBasis: money(decedentUsd) } : lot;
  }
  const rate = lot[US_FX_BASIS_RATE] > 0 ? lot[US_FX_BASIS_RATE] : openingRate;
  if (!(rate > 0) || !(cb > 0)) {
    _warnOnce(`Inherited PFIC lot '${lot.id ?? '?'}' has no US basis rate, so §1296(i) is not `
      + 'applied to it (design 150 D9).');
    return lot;
  }
  const basisUsd = cb / rate;
  if (!(decedentUsd < basisUsd)) return lot;
  return { ...lot, [US_FX_BASIS_RATE]: +(cb / Math.max(decedentUsd, 0.01)).toFixed(10) };
}

/**
 * Design 150 D6 — a PFIC_MTM disposal's ordinary part, in USD, onto the US return: a gain
 * as ordinary income (§1296(c)(1)(A)), a loss as the same above-the-line deduction the
 * mark's is (§1296(c)(1)(B), capped by `consumeHoldings` at the unreversed inclusions).
 * Both are NIIT net gain (Reg. §1.1411-10(c)(2)(ii)). The sale's source and basket stay
 * with the booking that calls this, which knows the disposal's source.
 *
 * @param {object} next    the booking's state so far
 * @param {number} ordUsd  signed
 * @returns {object}
 */
export function bookPficSaleOrdinary(next, ordUsd) {
  if (!ordUsd) return next;
  return ordUsd > 0
    ? bookPficMtm(next, { inclusion: ordUsd })
    : bookPficMtm(next, { deduction: -ordUsd });
}

/**
 * Books `PFIC_MTM_INCLUSION` on the US return. Registered by the US_TAX toolset only in a
 * plan that declares a PFIC_MTM security, rather than as a US-module reducer function, which
 * would add a dispatching reducer to every US plan's graph. Design 146's return share
 * applies as it does to every tax handler: an NRA spouse's share stays off the return.
 */
export class PficMtmBookReducer extends Reducer {
  static description = 'Books the year\'s §1296 inclusion (ordinary income, US source) or deduction (above the line, up to unreversed inclusions) on the US return (design 150 D5).';
  static type        = 'PficMtmBookReducer';
  static actionType  = PFIC_MTM_INCLUSION;

  constructor() {
    super('PFIC Mark to Market Tax', PRIORITY.TAX_CALC);
    this.reducedActionTypes = [PFIC_MTM_INCLUSION];
  }

  static fromJSON(d) { const r = new PficMtmBookReducer(); r.id = d.id; return r; }

  reduce(state, action, date) {
    return this.newState(reduceOnUsReturn(bookPficMtm, state, action, date));
  }
}

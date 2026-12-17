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
 * au-forex-observer.js — design 147 (#835): Div 775 ITAA 1997 on an AU resident's
 * foreign-currency cash.
 *
 * A USD bank deposit is a right to receive foreign currency. Withdrawing from it ends
 * the right, which is forex realisation event 2 (s775-45). The gain or loss is the
 * withdrawn units × (AUD rate on withdrawal − AUD rate when deposited): assessable
 * (s775-15) or deductible (s775-30), and never capital. Units leave first in, first out
 * (s775-145(1)) unless the plan elects a weighted average (ITAR 775-145.01).
 *
 * This is the mirror of design 87's §988 ledger (`currency-lot-observer.js`), and it
 * watches balances the same way, so a path nobody annotated is still seen. It is a
 * separate observer rather than a parameter of that one, because the two disagree on
 * the point the hot path turns on: §988 realises NOTHING on a bare withdrawal
 * (§1.988-2(a)(1)(iii)(C)), and Div 775 realises on EVERY withdrawal.
 *
 * ─── what it does ───────────────────────────────────────────────────────────────────
 *
 * | observed                                  | ledger does                              |
 * |-------------------------------------------|------------------------------------------|
 * | a pool rises                              | a lot at today's AUD rate                |
 * | one pool falls, another rises (same move) | basis carries over, nothing realised (Q5)|
 * | a pool falls, nothing rises               | consume lots, emit AU_FOREX_REALISATION  |
 * | `section988.kind === 'IGNORE'`            | rescale, holding basis:units             |
 * | `auForex: { accountKey, units }`          | the GROSS withdrawal, when a top-up of   |
 * |                                           | the same pool inside one reducer would   |
 * |                                           | hide it in the net movement              |
 *
 * Design 148 (#865): a brokerage's CASH sleeve is the same right. A pool's units are the
 * cash it holds — its balance when it holds nothing else, else the sum of its CASH
 * sleeves — so an account that also holds equity or bonds keeps its ledger, and a price
 * move on those is not a withdrawal. A purchase out of the sleeve ends the right (s775-45
 * (1)(a), (6)) and realises like any withdrawal; the lot bought starts at spot (design
 * 142), so no movement is counted twice. A HOLDING_REVALUE or HOLDING_RETITLE moves no
 * currency and rescales the pool, as IGNORE does.
 *
 * It emits only while the first person is AU-resident (design 147 D5), and never for an
 * account flagged `auForexPrivate` (Q4). Lots are kept in every year of a plan that is
 * ever AU-resident (Q3): the forex cost base is the AUD value when the money was
 * deposited (s775-85, s960-50), and s855-45's arrival step-up reaches the CGT cost base
 * only.
 *
 * ─── state ──────────────────────────────────────────────────────────────────────────
 *
 * On the plan: `auForexMethod` ('fifo' | 'weighted-average') switches the ledger on, and
 * `auForexOpeningRate` (AUD per unit) prices a balance the ledger first sees with no
 * history. The cross-border toolset projects both, only for a plan that is ever
 * AU-resident, so every other plan skips this observer after one scan.
 *
 * On each pool: `auFxBasisAud`, the AUD forex cost base of the balance, and under FIFO
 * `auFxLots` [{ date, units, basis }]. The arrays are replaced, never edited in place:
 * the undo log copies an account shallowly (design 139 §4.2).
 */

import { isPeriodAdvance } from '../currency-lot-observer.js';

export const AU_FOREX_REALISATION = 'AU_FOREX_REALISATION';

/** s775-145(1), and the ITAR 775-145.01 election. */
export const AU_FOREX_METHOD = Object.freeze({ FIFO: 'fifo', WEIGHTED_AVERAGE: 'weighted-average' });

const EPS = 1e-6;
/** What a bracket with nothing to report returns; the registry only reads its length. */
const NONE = Object.freeze([]);
/** A realisation smaller than this (AUD) is rounding, not an event. */
const MIN_GAIN = 1e-6;

/** Account types whose balance is a deposit the person holds directly. */
const DEPOSIT_TYPES = new Set(['checking', 'savings', 'brokerage', 'offset']);

const currencyOf = (a) => a?.currency?.code ?? a?.currency ?? null;

/**
 * Is this account a Div 775 pool: a deposit or brokerage the person holds directly, in a
 * currency other than AUD? A retirement wrapper is out: the person holds an interest in
 * a trust, not the deposit (design 143). What the ledger measures in it is its cash
 * (`auForexUnits`); design 142 measures the currency movement of anything else it holds,
 * per lot (design 148 D1).
 * @param {object} account
 * @returns {boolean}
 */
export function isAuForexPool(account) {
  if (!account || typeof account !== 'object' || !DEPOSIT_TYPES.has(account.type)) return false;
  if (!('balance' in account)) return false;
  const ccy = currencyOf(account);
  return ccy != null && ccy !== 'AUD';
}

/**
 * Units of foreign currency in a sleeve list that holds something other than CASH: the sum
 * of its CASH sleeves' market value, or null when every sleeve is CASH (the balance is the
 * cash then). Keyed by the array itself: holdings are never edited in place (a reducer that
 * changes one writes a new array, which the undo log relies on, design 139 §4.2), so the
 * same array always has the same sleeves, and a bracket whose reducer did not write this
 * account's holdings costs one lookup.
 */
const sleeveCash = new WeakMap();
function cashOfMixed(holdings) {
  let v = sleeveCash.get(holdings);
  if (v !== undefined) return v;
  let cash = 0;
  let mixed = false;
  for (const h of holdings) {
    if (h?.allocation === 'CASH') cash += h.marketValue ?? 0;
    else if (h) mixed = true;
  }
  v = mixed ? cash : null;
  sleeveCash.set(holdings, v);
  return v;
}

/**
 * The units of foreign currency the pool holds (design 148 D1): its balance when it holds
 * only cash, else its CASH sleeves.
 * @param {object} account
 * @returns {number}
 */
export function auForexUnits(account) {
  const holdings = account?.holdings;
  if (Array.isArray(holdings) && holdings.length > 0) {
    const cash = cashOfMixed(holdings);
    if (cash !== null) return cash;
  }
  return account?.balance ?? 0;
}

/**
 * Is this pool one the observer brackets? A cash-only account, or one holding at least one
 * CASH sleeve. A brokerage that holds only equity or bonds has no units to move, so it is
 * left off the list until a re-list finds cash in it: watching it would read it before and
 * after every reducer of the run for nothing (design 148 §9, the cost the owner chose to
 * halve). Cash that arrives in such an account is picked up at the next re-list, at most a
 * month later, at that day's rate.
 * @param {object} account
 * @returns {boolean}
 */
export function isWatchedAuForexPool(account) {
  if (!isAuForexPool(account)) return false;
  const h = account.holdings;
  if (!Array.isArray(h) || h.length === 0) return true;
  for (const x of h) if (x?.allocation === 'CASH') return true;
  return false;
}

/** The first instant of the UTC month after `t`: when the pool list is next re-listed. */
const nextMonthMs = (t) => { const d = new Date(t); return Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1); };

/** Actions that move value between sleeves, or reprice one, with no currency moving (D4). */
const RESCALE_TYPES = new Set(['HOLDING_REVALUE', 'HOLDING_RETITLE']);

/** AUD per unit of `ccy` today. Only USD and AUD exist in the model. */
function audRate(state, ccy) {
  if (ccy !== 'USD') return null;
  const r = state?.effectiveExchangeRates?.USD_AUD;
  return r > 0 ? r : null;
}

const methodOf = (state) =>
  state?.auForexMethod === AU_FOREX_METHOD.WEIGHTED_AVERAGE ? AU_FOREX_METHOD.WEIGHTED_AVERAGE : AU_FOREX_METHOD.FIFO;

const dayOf = (date) => (date instanceof Date ? date.toISOString().slice(0, 10) : (date ?? null));

/**
 * The pool as state holds it, before a movement: units, AUD basis and (FIFO) lots. A pool
 * seen for the first time with a balance is seeded at the plan's opening rate if it was a
 * pool when the run began (`opening`), and at today's rate if not.
 */
function readPool(state, account, units, fifo, opening) {
  units = Math.max(0, units);
  // A ledger left empty (its cash spent, then the account dropped off the list) that now
  // holds cash again got that cash while nobody was watching: price it as first seen, never
  // at the zero basis it was left with, which would book the whole balance as a gain.
  const fresh = account.auFxBasisAud == null;
  if (fresh || (units > EPS && !(account.auFxBasisAud > EPS))) {
    if (!(units > EPS)) return { units: 0, basis: 0, lots: fifo ? [] : null };
    // Only a pool the plan OPENED with is priced at the opening rate (Q3). One that becomes
    // a pool later (a brokerage sold down to cash) got its cash that day.
    const rate  = fresh && opening && state.auForexOpeningRate > 0 ? state.auForexOpeningRate : audRate(state, currencyOf(account));
    const basis = rate > 0 ? units * rate : 0;
    return { units, basis, lots: fifo ? [{ date: null, units, basis }] : null };
  }
  if (!fifo) return { units, basis: account.auFxBasisAud, lots: null };
  const lots = Array.isArray(account.auFxLots) ? account.auFxLots : [];
  let held = 0;
  for (const l of lots) held += l.units;
  // A lot array built under the other method, or a balance changed out of band (a restored
  // snapshot): rebuild one lot at the pool's average, which neither invents nor destroys basis.
  if (Math.abs(held - units) > 0.005) {
    return units > EPS
      ? { units, basis: account.auFxBasisAud, lots: [{ date: null, units, basis: account.auFxBasisAud }] }
      : { units: 0, basis: 0, lots: [] };
  }
  return { units, basis: account.auFxBasisAud, lots };
}

function acquire(pool, units, basis, day) {
  pool.units += units;
  pool.basis += basis;
  if (pool.lots) pool.lots = [...pool.lots, { date: day, units, basis }];
}

/** Take `units` out; returns the units actually held and the AUD basis they carried. */
function consume(pool, units) {
  const take = Math.min(units, pool.units);
  if (!(take > EPS)) return { units: 0, basis: 0 };
  let basis;
  if (pool.lots) {
    basis = 0;
    let left = take;
    let i = 0;
    let rest = null;
    const lots = pool.lots;
    while (i < lots.length && left > EPS) {
      const l = lots[i];
      if (l.units <= left + EPS) { basis += l.basis; left -= l.units; i++; continue; }
      const part = l.basis * (left / l.units);
      basis += part;
      rest = { date: l.date, units: l.units - left, basis: l.basis - part };
      left = 0;
    }
    pool.lots = rest ? [rest, ...lots.slice(i + 1)] : lots.slice(i);
  } else {
    basis = pool.basis * (take / pool.units);
  }
  pool.units -= take;
  pool.basis -= basis;
  if (pool.units <= EPS) { pool.units = 0; pool.basis = 0; if (pool.lots) pool.lots = []; }
  return { units: take, basis };
}

function rescale(pool, target) {
  if (!(pool.units > EPS)) return;
  const f = Math.max(0, target) / pool.units;
  pool.units *= f;
  pool.basis *= f;
  if (pool.lots) pool.lots = pool.lots.map(l => ({ date: l.date, units: l.units * f, basis: l.basis * f }));
}

function write(account, pool) {
  account.auFxBasisAud = pool.basis;
  if (pool.lots) account.auFxLots = pool.lots;
}

const isAuResident = (state) => {
  const people = state?.people;
  if (!people) return false;
  for (const k in people) return people[k]?.residency === 'AU';
  return false;
};

// ─── the $250,000 balance election (Subdiv 775-D, design 147 phase 3) ─────────────────

const DAY_MS    = 86_400_000;
/** s775-245(1)(b): the limit, in AUD; s775-245(2): the buffer band runs to twice it. */
const LIMIT_AUD = 250_000;
/** s775-245(3): an increased balance period is relieved for its first 15 days. */
const BUFFER_MS = 15 * DAY_MS;
const LEVEL = Object.freeze({ UNDER: 0, BUFFER: 1, OVER: 2 });

/** The start year of the Australian income year (1 July – 30 June) containing `ms`. */
const fyOf = (ms) => { const d = new Date(ms); return d.getUTCMonth() >= 6 ? d.getUTCFullYear() : d.getUTCFullYear() - 1; };

/** s775-245(1)-(2): where the elected accounts' combined credit balance sits. */
function levelOf(totalUsd, rate) {
  const limit = LIMIT_AUD / rate;
  return totalUsd <= limit ? LEVEL.UNDER : totalUsd <= 2 * limit ? LEVEL.BUFFER : LEVEL.OVER;
}

/**
 * s775-245(3)'s table, as one rule. The first increased balance period of an income year
 * is relieved for its first 15 days (items 1, 3), counted from where it began if it ran
 * on from the year before (items 2, 4). The second is relieved for its first 15 days only
 * if the first lasted 15 days or less (items 5, 6). No later period is relieved.
 */
function passes(e, t) {
  if (e.level === LEVEL.UNDER) return true;
  if (e.level === LEVEL.OVER)  return false;
  if (e.n === 1) return t - e.from <= BUFFER_MS;
  if (e.n === 2) return e.firstShort === true && t - e.start <= BUFFER_MS;
  return false;
}

/** Move the record to `level` at `t`: an increased balance period starts or ends. */
function setLevel(e, level, t) {
  if (level === e.level) return;
  if (level === LEVEL.BUFFER) { e.n += 1; e.start = t; e.from = t; }
  else if (e.level === LEVEL.BUFFER) {
    if (e.n === 1) e.firstShort = t - e.from <= BUFFER_MS;
    e.start = null; e.from = null;
  }
  e.level = level;
}

/**
 * A new income year: the threshold's rate is the average for April, "the third month
 * that preceded the income year" (s775-245(4): June, May, April), or the last rate known
 * when the run did not see that April. An increased balance period still open at
 * 30 June ends there and a new one begins on 1 July (s775-245(2) keeps a period inside an
 * income year); items 2 and 4 count the two together, so `from` keeps the old start.
 */
function rollYear(e, fy, fallbackRate) {
  const rate = e.aprY === fy && e.aprN > 0 ? e.aprSum / e.aprN : (e.rate ?? fallbackRate);
  const carried = e.level === LEVEL.BUFFER;
  e.fy = fy; e.rate = rate; e.firstShort = null;
  e.n = carried ? 1 : 0;
  e.start = carried ? Date.UTC(fy, 6, 1) : null;
  if (!carried) e.from = null;
}

/**
 * Build the observer. It keeps no pool of its own: state is authoritative, so a restored
 * snapshot or a rewind cannot leave it describing a world the run has left.
 */
export function createAuForexObserver() {
  let keys = null;
  // The pools the plan opened with: the only ones seeded at the opening rate.
  let openingKeys = null;
  // The opening balances of one bracket. Reused rather than allocated per call: `before`
  // runs on every reducer of the run, and brackets never nest (a handler's bracket closes
  // before its actions' reducers run), so one buffer is enough.
  let opening = null;
  let present = null;
  // Design 148: per key, the holdings array last read and the cash it held (NaN when it held
  // only cash, so the balance is the measure). Holdings are copy-on-write, so the same array
  // has the same sleeves; comparing it costs less than any map lookup, which matters on a
  // bracket that runs before and after every reducer of the path.
  let lastHoldings = null;
  // When the list is next re-listed: the first bracket of each month, and every period
  // advance. A rescan is one pass over state's keys (a few hundred), so monthly is cheap.
  let nextScanMs = -Infinity;
  let lastCash = null;
  // Design 147 phase 3: which of `keys` the $250,000 election covers, and the last day the
  // election's clock was advanced (once a day is enough: the buffer counts days).
  let elected = null;
  let lastDay = null;
  let lastResident = null;

  const rescan = (state, t) => {
    if (t != null) nextScanMs = nextMonthMs(t);
    keys = [];
    if (state?.auForexMethod != null) for (const k in state) if (isWatchedAuForexPool(state[k])) keys.push(k);
    openingKeys ??= new Set(keys);
    opening = new Float64Array(keys.length);
    present = new Uint8Array(keys.length);
    lastHoldings = new Array(keys.length).fill(null);
    lastCash = new Float64Array(keys.length);
    const list = state?.auForexElectionAccounts;
    elected = new Uint8Array(keys.length);
    if (Array.isArray(list)) for (let i = 0; i < keys.length; i++) elected[i] = list.includes(keys[i]) ? 1 : 0;
  };

  /** `auForexUnits` for the pool at index `i`, through its per-key cache. */
  const unitsAt = (i, a) => {
    const h = a.holdings;
    if (h == null || h.length === 0) return a.balance ?? 0;
    if (h !== lastHoldings[i]) {
      const cash = cashOfMixed(h);
      lastHoldings[i] = h;
      lastCash[i] = cash === null ? NaN : cash;
    }
    const c = lastCash[i];
    return c === c ? c : (a.balance ?? 0);
  };

  /** The combined balance of the elected pools, before (`useOpening`) or after the move. */
  const electedTotal = (state, ks, op, pr, el, useOpening) => {
    let t = 0;
    for (let i = 0; i < ks.length; i++) {
      if (!el[i] || !pr[i]) continue;
      const a = state[ks[i]];
      const v = useOpening ? op[i] : (a ? auForexUnits(a) : 0);
      if (v > 0) t += v;
    }
    return t;
  };

  /**
   * The election's status changed: every elected pool's basis restarts at today's rate.
   * Starting to pass is a deemed cessation and reacquisition (s775-255) whose forex
   * realisation event 2 happens while the account passes, so s775-250 disregards it (design
   * 147 Q11, a reading the owner has still to confirm).
   * Ceasing to pass moves each right's tax recognition time to that moment (s775-260).
   * The account is replaced, not edited: it may be one this reducer never touched, which
   * the undo log has not copied (design 139 §4.2).
   */
  const rebase = (state, ks, op, pr, el, useOpening, fifo, day) => {
    for (let i = 0; i < ks.length; i++) {
      if (!el[i] || !pr[i]) continue;
      const a = state[ks[i]];
      if (!a || !isAuForexPool(a)) continue;
      const units = Math.max(0, useOpening ? op[i] : auForexUnits(a));
      const rate  = audRate(state, currencyOf(a));
      const basis = units > EPS && rate > 0 ? units * rate : 0;
      const next  = { ...a, auFxBasisAud: basis };
      if (fifo) next.auFxLots = units > EPS ? [{ date: day, units, basis }] : [];
      state[ks[i]] = next;
    }
  };

  /**
   * Advance the election to `t` with the elected pools at `total`, and rebase when the
   * status flips. Returns whether the elected accounts pass the limited balance test now.
   * While no one is AU-resident the election has nothing to do and its status lapses.
   */
  const advanceElection = (state, t, total, ks, op, pr, el, useOpening, day, daily) => {
    const prev = state.auForexElectionState;
    if (!isAuResident(state)) {
      if (prev?.passing != null) state.auForexElectionState = { ...prev, passing: null };
      return false;
    }
    const e = prev ? { ...prev } : { fy: null, rate: null, aprY: null, aprSum: 0, aprN: 0,
      n: 0, start: null, from: null, firstShort: null, level: LEVEL.UNDER, passing: null };
    const spot = audRate(state, 'USD');
    if (daily) {
      const d = new Date(t);
      if (d.getUTCMonth() === 3 && spot > 0) {
        if (e.aprY !== d.getUTCFullYear()) { e.aprY = d.getUTCFullYear(); e.aprSum = 0; e.aprN = 0; }
        e.aprSum += spot; e.aprN += 1;
      }
      const fy = fyOf(t);
      if (e.fy !== fy) rollYear(e, fy, state.auForexOpeningRate > 0 ? state.auForexOpeningRate : spot);
    }
    if (!(e.rate > 0)) return false;
    setLevel(e, levelOf(total, e.rate), t);
    const pass = passes(e, t);
    if (pass !== e.passing) {
      // Lapsed to null on leaving Australia: coming back is the election starting to apply.
      if (e.passing != null || pass) rebase(state, ks, op, pr, el, useOpening, methodOf(state) === AU_FOREX_METHOD.FIFO, day);
      e.passing = pass;
    }
    let changed = !prev;
    if (prev) for (const k in e) if (e[k] !== prev[k]) { changed = true; break; }
    if (changed) state.auForexElectionState = e;
    return pass;
  };

  return {
    before(state) {
      if (keys === null) rescan(state);
      if (keys.length === 0) return null;
      for (let i = 0; i < keys.length; i++) {
        const a = state[keys[i]];
        present[i] = a ? 1 : 0;
        opening[i] = a ? unitsAt(i, a) : 0;
      }
      return opening;
    },

    after(state, token, action, date) {
      const tNow = date instanceof Date ? date.getTime() : (date != null ? Date.parse(date) : NaN);
      const relist = isPeriodAdvance(action) || tNow >= nextScanMs;
      if (!token) {
        if (relist) rescan(state, tNow);
        return NONE;
      }
      // Read the bracket against the keys and buffers it was opened with: a period advance
      // rescan below replaces all three.
      const ks = keys;
      const op = opening;
      const pr = present;
      const el = elected;
      const electing = state.auForexElectionAccounts != null;
      // The election's clock: the April rate, the income year and the buffer's 15 days
      // move with time, not only with money, so it advances once a day, before this move.
      let passing = false;
      if (electing) {
        const t = date instanceof Date ? date.getTime() : Date.parse(date);
        const dayNum = Math.floor(t / DAY_MS);
        // A move mid-day also restarts the clock: the election starts (or lapses) at the move.
        const resident = isAuResident(state);
        const daily = dayNum !== lastDay || resident !== lastResident;
        lastDay = dayNum;
        lastResident = resident;
        passing = daily
          ? advanceElection(state, t, electedTotal(state, ks, op, pr, el, true), ks, op, pr, el, true, dayOf(date), true)
          : state.auForexElectionState?.passing === true;
      }
      let debits = null;
      let credits = null;
      for (let i = 0; i < ks.length; i++) {
        if (!pr[i]) continue;
        const k = ks[i];
        const account = state[k];
        if (!account) continue;
        const before = op[i];
        const delta = unitsAt(i, account) - before;
        if (delta <= EPS && delta >= -EPS) continue;
        // Still a pool? The list is refreshed only at a period advance. A brokerage that buys
        // into a non-cash sleeve stays one (design 148: its units are its cash), but an
        // account can still change type or currency in between, and then its ledger goes.
        if (!isAuForexPool(account)) {
          if (account.auFxBasisAud != null) { delete account.auFxBasisAud; delete account.auFxLots; }
          continue;
        }
        if (delta > EPS) (credits ??= []).push({ key: k, account, units: delta, opening: before });
        else if (delta < -EPS) (debits ??= []).push({ key: k, account, units: -delta, opening: before });
      }
      if (relist) rescan(state, tNow);
      const decl    = action?.auForex ?? null;
      const declIdx = decl?.accountKey != null && decl.units > EPS ? ks.indexOf(decl.accountKey) : -1;
      const declKey = declIdx >= 0 && pr[declIdx] && isAuForexPool(state[decl.accountKey]) ? decl.accountKey : null;
      if (!debits && !credits && declKey == null) return NONE;

      const fifo = methodOf(state) === AU_FOREX_METHOD.FIFO;
      const day  = dayOf(date);

      // ── no currency moved: a revaluation or correction ────────────────────────────
      if (action?.section988?.kind === 'IGNORE' || RESCALE_TYPES.has(action?.type)) {
        for (const m of [...(debits ?? []), ...(credits ?? [])]) {
          const pool = readPool(state, m.account, m.opening, fifo, openingKeys.has(m.key));
          rescale(pool, auForexUnits(m.account));
          write(m.account, pool);
        }
        return NONE;
      }

      // ── the declared gross withdrawal: its pool is a top-up credit, then a disposal ──
      let gross = null;
      if (declKey != null) {
        if (debits)  debits  = debits.filter(d => d.key !== declKey);
        if (credits) credits = credits.filter(c => c.key !== declKey);
        const account = state[declKey];
        const open    = op[declIdx];
        const implied = auForexUnits(account) - open + decl.units;
        gross = { key: declKey, account, pool: readPool(state, account, open, fifo, openingKeys.has(declKey)), units: decl.units };
        if (implied > EPS) (credits ??= []).push({ key: declKey, account, units: implied, opening: open, pool: gross.pool });
      }

      const resident = isAuResident(state);
      const emitted  = [];
      const electedKey = (key) => { const i = ks.indexOf(key); return i >= 0 && el[i] === 1; };
      const realise  = (key, account, units, basis) => {
        if (!resident || account.auForexPrivate === true || !(units > EPS)) return;
        // s775-250(1): disregarded while the elected accounts pass the limited balance test.
        if (passing && electedKey(key)) return;
        const rate = audRate(state, currencyOf(account));
        if (!(rate > 0)) return;
        const amount = units * rate - basis;
        if (Math.abs(amount) < MIN_GAIN) return;
        emitted.push({ type: AU_FOREX_REALISATION, stateKey: key, currency: currencyOf(account),
          units, amount, residency: 'AU' });
      };

      // ── 1. debits leave their pools; what a same-move credit takes is a transfer ──
      const creditUnits = (credits ?? []).reduce((s, c) => s + c.units, 0);
      const debitUnits  = (debits ?? []).reduce((s, d) => s + d.units, 0);
      const carryShare  = debitUnits > EPS ? Math.min(1, creditUnits / debitUnits) : 0;
      let carriedUnits = 0;
      let carriedBasis = 0;
      for (const d of debits ?? []) {
        const pool = readPool(state, d.account, d.opening, fifo, openingKeys.has(d.key));
        const out  = consume(pool, d.units);
        write(d.account, pool);
        carriedUnits += out.units * carryShare;
        carriedBasis += out.basis * carryShare;
        realise(d.key, d.account, out.units * (1 - carryShare), out.basis * (1 - carryShare));
      }

      // ── 2. credits: carried basis first, then today's rate ───────────────────────
      for (const c of credits ?? []) {
        const pool  = c.pool ?? readPool(state, c.account, c.opening, fifo, openingKeys.has(c.key));
        const share = creditUnits > EPS ? c.units / creditUnits : 0;
        const fromCarry = Math.min(c.units, carriedUnits * share);
        let basis = fromCarry > EPS && carriedUnits > EPS ? carriedBasis * (fromCarry / carriedUnits) : 0;
        if (c.units - fromCarry > EPS) {
          const rate = audRate(state, currencyOf(c.account));
          basis += rate > 0 ? (c.units - fromCarry) * rate : 0;
        }
        acquire(pool, c.units, basis, day);
        if (!c.pool) write(c.account, pool);
      }

      // ── 3. the declared disposal, last, so it measures a pool that holds its top-up ──
      if (gross) {
        const out = consume(gross.pool, gross.units);
        write(gross.account, gross.pool);
        realise(gross.key, gross.account, out.units, out.basis);
      }

      // ── 4. the election, on the balances this move left ───────────────────────────
      if (electing) {
        const t = date instanceof Date ? date.getTime() : Date.parse(date);
        advanceElection(state, t, electedTotal(state, ks, op, pr, el, false), ks, op, pr, el, false, day, false);
      }

      return emitted;
    },
  };
}

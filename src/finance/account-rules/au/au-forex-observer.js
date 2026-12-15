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
 * Is this account a Div 775 pool: a cash-only deposit the person holds directly, in a
 * currency other than AUD? A retirement wrapper is out: the person holds an interest in
 * a trust, not the deposit (design 143). An account with a non-cash sleeve is an
 * investment account, whose currency movement design 142 measures per holding.
 * @param {object} account
 * @returns {boolean}
 */
export function isAuForexPool(account) {
  if (!account || typeof account !== 'object' || !DEPOSIT_TYPES.has(account.type)) return false;
  if (!('balance' in account)) return false;
  const ccy = currencyOf(account);
  if (ccy == null || ccy === 'AUD') return false;
  const holdings = account.holdings;
  if (Array.isArray(holdings) && holdings.length > 0) return holdings.every(h => h?.allocation === 'CASH');
  return true;
}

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
  if (account.auFxBasisAud == null) {
    if (!(units > EPS)) return { units: 0, basis: 0, lots: fifo ? [] : null };
    // Only a pool the plan OPENED with is priced at the opening rate (Q3). One that becomes
    // a pool later (a brokerage sold down to cash) got its cash that day.
    const rate  = opening && state.auForexOpeningRate > 0 ? state.auForexOpeningRate : audRate(state, currencyOf(account));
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

  const rescan = (state) => {
    keys = [];
    if (state?.auForexMethod != null) for (const k in state) if (isAuForexPool(state[k])) keys.push(k);
    openingKeys ??= new Set(keys);
    opening = new Float64Array(keys.length);
    present = new Uint8Array(keys.length);
  };

  return {
    before(state) {
      if (keys === null) rescan(state);
      if (keys.length === 0) return null;
      for (let i = 0; i < keys.length; i++) {
        const a = state[keys[i]];
        present[i] = a ? 1 : 0;
        opening[i] = a ? (a.balance ?? 0) : 0;
      }
      return opening;
    },

    after(state, token, action, date) {
      if (!token) {
        if (action?.type === 'PERIOD_ADVANCE') rescan(state);
        return NONE;
      }
      // Read the bracket against the keys and buffers it was opened with: a PERIOD_ADVANCE
      // rescan below replaces all three.
      const ks = keys;
      const op = opening;
      const pr = present;
      let debits = null;
      let credits = null;
      for (let i = 0; i < ks.length; i++) {
        if (!pr[i]) continue;
        const k = ks[i];
        const account = state[k];
        if (!account) continue;
        const before = op[i];
        const delta = (account.balance ?? 0) - before;
        if (delta <= EPS && delta >= -EPS) continue;
        // Still a cash deposit? The list is refreshed only at a PERIOD_ADVANCE, and a
        // brokerage can buy into a non-cash sleeve in between: from then on its balance moves
        // with prices, which are not withdrawals. Its ledger goes; design 142 measures what it
        // holds now.
        if (!isAuForexPool(account)) {
          if (account.auFxBasisAud != null) { delete account.auFxBasisAud; delete account.auFxLots; }
          continue;
        }
        if (delta > EPS) (credits ??= []).push({ key: k, account, units: delta, opening: before });
        else if (delta < -EPS) (debits ??= []).push({ key: k, account, units: -delta, opening: before });
      }
      if (action?.type === 'PERIOD_ADVANCE') rescan(state);
      const decl    = action?.auForex ?? null;
      const declIdx = decl?.accountKey != null && decl.units > EPS ? ks.indexOf(decl.accountKey) : -1;
      const declKey = declIdx >= 0 && pr[declIdx] && isAuForexPool(state[decl.accountKey]) ? decl.accountKey : null;
      if (!debits && !credits && declKey == null) return NONE;

      const fifo = methodOf(state) === AU_FOREX_METHOD.FIFO;
      const day  = dayOf(date);

      // ── no currency moved: a revaluation or correction ────────────────────────────
      if (action?.section988?.kind === 'IGNORE') {
        for (const m of [...(debits ?? []), ...(credits ?? [])]) {
          const pool = readPool(state, m.account, m.opening, fifo, openingKeys.has(m.key));
          rescale(pool, m.account.balance ?? 0);
          write(m.account, pool);
        }
        return [];
      }

      // ── the declared gross withdrawal: its pool is a top-up credit, then a disposal ──
      let gross = null;
      if (declKey != null) {
        if (debits)  debits  = debits.filter(d => d.key !== declKey);
        if (credits) credits = credits.filter(c => c.key !== declKey);
        const account = state[declKey];
        const open    = op[declIdx];
        const implied = (account.balance ?? 0) - open + decl.units;
        gross = { key: declKey, account, pool: readPool(state, account, open, fifo, openingKeys.has(declKey)), units: decl.units };
        if (implied > EPS) (credits ??= []).push({ key: declKey, account, units: implied, opening: open, pool: gross.pool });
      }

      const resident = isAuResident(state);
      const emitted  = [];
      const realise  = (key, account, units, basis) => {
        if (!resident || account.auForexPrivate === true || !(units > EPS)) return;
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

      return emitted;
    },
  };
}

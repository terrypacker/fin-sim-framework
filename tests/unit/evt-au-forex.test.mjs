/*
 * Copyright (c) 2026 Terry Packer.
 *
 * Licensed under the Apache License, Version 2.0 (the "License");
 * you may not use this file except in compliance with the License.
 *
 *     http://www.apache.org/licenses/LICENSE-2.0
 */

/**
 * evt-au-forex.test.mjs — design 147 (#835): the Div 775 ledger on an AU resident's USD cash.
 *
 *   AUFX-1..7   the ledger's mechanics (phase 1): lots, opening seed, transfers, IGNORE,
 *               the gross declaration, weighted average, and the scope gate.
 *   AUFX-8..14  realisation and booking (phase 2): s775-45's gain and loss, the gates
 *               (residency, personal spending, transfers), and the AU ordinary income.
 *   AUFX-15..16 an account that stops, or starts, being a cash deposit mid-run.
 *   AUFX-17..23 the $250,000 balance election (phase 3, Subdiv 775-D).
 *
 * Run with: node --test tests/unit/evt-au-forex.test.mjs
 */

import { test } from 'node:test';
import assert   from 'node:assert/strict';

import { createAuForexObserver, isAuForexPool, AU_FOREX_REALISATION } from '../../src/finance/account-rules/au/au-forex-observer.js';
import { UsTaxModule2026 } from '../../src/finance/tax/us/us-tax-module-2026.js';
import { auForexElectionAccounts } from '../../src/scenarios/toolsets/us-au-cross-border-toolset.js';

const D1 = new Date('2032-01-31');
const D2 = new Date('2032-02-29');

function usd(stateKey, balance, extra = {}) {
  return { stateKey, type: 'checking', country: 'US', currency: { code: 'USD' }, balance,
           ownerId: 'primary', holdings: [{ allocation: 'CASH' }], ...extra };
}

function baseState({ rate = 1.5, method = 'fifo', residency = 'AU', extra = {} } = {}) {
  return {
    auForexMethod: method,
    auForexOpeningRate: 1.4,
    effectiveExchangeRates: { USD_AUD: rate },
    people: { primary: { id: 'primary', residency } },
    usChecking: usd('usChecking', 1000),
    ...extra,
  };
}

/** Move balances the way a reducer would, inside one observer bracket. */
function step(obs, state, moves, action = { type: 'X' }, date = D1) {
  const token = obs.before(state);
  for (const [k, d] of Object.entries(moves)) state[k].balance += d;
  return obs.after(state, token, action, date);
}

const close = (a, b, msg) => assert.ok(Math.abs(a - b) < 1e-6, `${msg}: ${a} vs ${b}`);

test('AUFX-1: a credit is a lot at today\'s AUD rate; the opening balance carries the plan\'s opening rate', () => {
  const obs = createAuForexObserver();
  const s = baseState();
  step(obs, s, { usChecking: 500 });
  close(s.usChecking.auFxBasisAud, 1000 * 1.4 + 500 * 1.5, 'basis');
  assert.deepEqual(s.usChecking.auFxLots.map(l => l.units), [1000, 500]);
  assert.equal(s.usChecking.auFxLots[1].date, '2032-01-31');
});

test('AUFX-2: FIFO takes the oldest units first', () => {
  const obs = createAuForexObserver();
  const s = baseState();
  step(obs, s, { usChecking: 500 });                  // lots: 1000 @1.4, 500 @1.5
  s.effectiveExchangeRates.USD_AUD = 1.6;
  step(obs, s, { usChecking: -1200 }, { type: 'X' }, D2);
  assert.deepEqual(s.usChecking.auFxLots.map(l => l.units), [300]);
  close(s.usChecking.auFxBasisAud, 300 * 1.5, 'what is left is the newer lot');
});

test('AUFX-3: weighted average consumes at the pool\'s average and keeps no lot array', () => {
  const obs = createAuForexObserver();
  const s = baseState({ method: 'weighted-average' });
  step(obs, s, { usChecking: 1000 });                 // 1000 @1.4 + 1000 @1.5
  step(obs, s, { usChecking: -500 });
  close(s.usChecking.auFxBasisAud, 1500 * 1.45, 'average basis');
  assert.equal(s.usChecking.auFxLots, undefined);
});

test('AUFX-4: one pool falling while another rises is a transfer, and the basis goes with it', () => {
  const obs = createAuForexObserver();
  const s = baseState({ extra: { usSavings: usd('usSavings', 0, { type: 'savings' }) } });
  s.effectiveExchangeRates.USD_AUD = 1.7;
  step(obs, s, { usChecking: -400, usSavings: 400 });
  close(s.usSavings.auFxBasisAud, 400 * 1.4, 'carried, not re-marked at 1.7');
  close(s.usChecking.auFxBasisAud, 600 * 1.4, 'left behind');
});

test('AUFX-5: a declared IGNORE rescales units and basis together', () => {
  const obs = createAuForexObserver();
  const s = baseState();
  step(obs, s, { usChecking: -100 }, { type: 'SHOCK', section988: { kind: 'IGNORE' } });
  close(s.usChecking.auFxBasisAud, 900 * 1.4, 'ratio held');
});

test('AUFX-6: a declared gross withdrawal books the top-up first, then takes the oldest units', () => {
  const obs = createAuForexObserver();
  const s = baseState();
  s.effectiveExchangeRates.USD_AUD = 1.6;
  // A top-up of 700 (stock sold into the pool) and a conversion of 900 inside one reducer:
  // the net is −200, which alone would leave the wrong lots behind.
  step(obs, s, { usChecking: -200 }, { type: 'INTL_TRANSFER_APPLY', auForex: { accountKey: 'usChecking', units: 900 } });
  assert.deepEqual(s.usChecking.auFxLots.map(l => Math.round(l.units)), [100, 700]);
  close(s.usChecking.auFxBasisAud, 100 * 1.4 + 700 * 1.6, 'old remainder plus the top-up');
});

test('AUFX-7: the ledger is off unless the plan is ever AU-resident, and covers only cash deposits not in AUD', () => {
  const obs = createAuForexObserver();
  const s = baseState();
  delete s.auForexMethod;
  step(obs, s, { usChecking: 500 });
  assert.equal(s.usChecking.auFxBasisAud, undefined);

  assert.equal(isAuForexPool(usd('a', 1)), true);
  assert.equal(isAuForexPool(usd('a', 1, { currency: { code: 'AUD' } })), false);
  assert.equal(isAuForexPool(usd('a', 1, { type: 'ira' })), false, 'a retirement wrapper is not a deposit');
  assert.equal(isAuForexPool(usd('a', 1, { type: 'brokerage', holdings: [{ allocation: 'CASH' }, { allocation: 'EQUITY' }] })), false);
});

// ─── phase 2: realisation ──────────────────────────────────────────────────────────

test('AUFX-8: a withdrawal realises units × (AUD rate now − AUD rate when deposited), oldest units first', () => {
  const obs = createAuForexObserver();
  const s = baseState();
  step(obs, s, { usChecking: 500 });                  // 1000 @1.4, 500 @1.5
  s.effectiveExchangeRates.USD_AUD = 1.6;
  const out = step(obs, s, { usChecking: -1200 }, { type: 'EXPENSE_DEBIT' }, D2);
  assert.equal(out.length, 1);
  assert.equal(out[0].type, AU_FOREX_REALISATION);
  assert.equal(out[0].stateKey, 'usChecking');
  close(out[0].units, 1200, 'units');
  close(out[0].amount, 1000 * (1.6 - 1.4) + 200 * (1.6 - 1.5), 's775-45(3) gain');
});

test('AUFX-9: a fall in the AUD value is a loss (s775-45(4)), booked signed', () => {
  const obs = createAuForexObserver();
  const s = baseState({ rate: 1.2 });
  const [a] = step(obs, s, { usChecking: -1000 });
  close(a.amount, 1000 * (1.2 - 1.4), 'loss');
});

test('AUFX-10: a US resident realises nothing, but the lots still leave', () => {
  const obs = createAuForexObserver();
  const s = baseState({ residency: 'US', rate: 1.6 });
  assert.deepEqual(step(obs, s, { usChecking: -400 }), []);
  close(s.usChecking.auFxBasisAud, 600 * 1.4, 'consumed');
});

test('AUFX-11: an account flagged for personal spending realises nothing (Q4, s775-15(2))', () => {
  const obs = createAuForexObserver();
  const s = baseState({ rate: 1.6 });
  s.usChecking.auForexPrivate = true;
  assert.deepEqual(step(obs, s, { usChecking: -400 }), []);
});

test('AUFX-12: a transfer between two USD deposits realises nothing (Q5); an unmatched remainder does', () => {
  const obs = createAuForexObserver();
  const s = baseState({ rate: 1.6, extra: { usSavings: usd('usSavings', 0, { type: 'savings' }) } });
  assert.deepEqual(step(obs, s, { usChecking: -400, usSavings: 400 }), []);
  const [a] = step(obs, s, { usChecking: -500, usSavings: 100 });
  close(a.units, 400, 'only what did not land in the other deposit');
  close(a.amount, 400 * (1.6 - 1.4), 'gain on the remainder');
});

test('AUFX-13: the declared gross conversion realises the whole withdrawal, not the net', () => {
  const obs = createAuForexObserver();
  const s = baseState({ rate: 1.6 });
  const [a] = step(obs, s, { usChecking: -200 },
    { type: 'INTL_TRANSFER_APPLY', auForex: { accountKey: 'usChecking', units: 900 } });
  close(a.units, 900, 'gross');
  close(a.amount, 900 * (1.6 - 1.4), 'from the oldest lot; the top-up at 1.6 stays');
});

test('AUFX-14: the US tax module books it as AU ordinary income of the owner, outside the Art. 22(2) set', () => {
  const fn = new Map(new UsTaxModule2026().getReducerFns()).get(AU_FOREX_REALISATION);
  const state = { people: { primary: { residency: 'AU' } }, usChecking: { type: 'checking', ownerId: 'primary' } };
  const next = fn(state, { type: AU_FOREX_REALISATION, stateKey: 'usChecking', currency: 'USD',
    residency: 'AU', units: 1000, amount: -250 });
  const ord = next.auPersonOrdinaryIncomeYTD?.primary ?? next.auOrdinaryIncomeYTD;
  assert.equal(ord, -250, 'a loss is a deduction against ordinary income (s775-30)');
  assert.equal(next.usSourceOrdinaryAudYTD, undefined);
  assert.equal(fn(state, { residency: 'US', amount: 100 }), state, 'a non-resident books nothing');
});

test('AUFX-15: a deposit that buys into a non-cash sleeve leaves the ledger; its price moves are not withdrawals', () => {
  const obs = createAuForexObserver();
  const s = baseState({ rate: 1.6, extra: { usBroker: usd('usBroker', 1000, { type: 'brokerage' }) } });
  step(obs, s, { usBroker: 0.0 });                    // first scan: both are pools
  s.usBroker.holdings = [{ allocation: 'EQUITY' }];
  assert.deepEqual(step(obs, s, { usBroker: -300 }, { type: 'STOCK_EARNINGS_APPLY' }), []);
  assert.equal(s.usBroker.auFxBasisAud, undefined, 'its ledger is dropped');
});

test('AUFX-16: a pool first seen mid-run is priced at that day\'s rate, not the plan\'s opening rate', () => {
  const obs = createAuForexObserver();
  const s = baseState({ rate: 1.6 });
  step(obs, s, { usChecking: 0 });                    // first scan: usChecking only
  s.usLater = usd('usLater', 500, { type: 'savings' });
  step(obs, s, {}, { type: 'AU_PERIOD_ADVANCE' });     // the rescan finds it (#870)
  step(obs, s, { usLater: 100 });
  close(s.usLater.auFxBasisAud, 600 * 1.6, 'seeded at spot');
});

// ─── phase 3: the $250,000 balance election ────────────────────────────────────────
// At 1.5 AUD per USD the limit is 166,666.67 USD and the buffer band runs to 333,333.33.

const day = (iso) => new Date(iso + 'T00:00:00Z');

function elected(extra = {}) {
  const s = baseState({ rate: 1.5, extra });
  s.auForexOpeningRate = 1.5;
  s.auForexElectionAccounts = ['usChecking'];
  return s;
}

test('AUFX-17: under the limit, a withdrawal from an elected account books nothing (s775-250)', () => {
  const obs = createAuForexObserver();
  const s = elected();
  step(obs, s, {}, { type: 'X' }, day('2032-01-10'));
  assert.equal(s.auForexElectionState.passing, true);
  s.effectiveExchangeRates.USD_AUD = 1.7;
  assert.deepEqual(step(obs, s, { usChecking: -400 }, { type: 'X' }, day('2032-01-11')), []);
});

test('AUFX-18: above twice the limit the account fails, and a withdrawal realises from where it stopped passing (s775-260)', () => {
  const obs = createAuForexObserver();
  const s = elected();
  step(obs, s, {}, { type: 'X' }, day('2032-01-10'));                   // passing, basis restarts at 1.5
  s.effectiveExchangeRates.USD_AUD = 1.6;
  step(obs, s, { usChecking: 400_000 }, { type: 'X' }, day('2032-01-12')); // over 333k: fails, rebased at 1.6
  assert.equal(s.auForexElectionState.passing, false);
  close(s.usChecking.auFxBasisAud, 401_000 * 1.6, 'every lot restarts at the rate it ceased to pass');
  s.effectiveExchangeRates.USD_AUD = 1.7;
  const [a] = step(obs, s, { usChecking: -1000 }, { type: 'X' }, day('2032-02-12'));
  close(a.amount, 1000 * (1.7 - 1.6), 'measured from the rate on the day it stopped passing');
});

test('AUFX-19: in the buffer band the first 15 days are relieved, then the account fails', () => {
  const obs = createAuForexObserver();
  const s = elected();
  step(obs, s, { usChecking: 199_000 }, { type: 'X' }, day('2032-01-10')); // 200k USD: buffer band
  s.effectiveExchangeRates.USD_AUD = 1.6;
  assert.deepEqual(step(obs, s, { usChecking: -100 }, { type: 'X' }, day('2032-01-20')), [], 'day 10: relieved');
  step(obs, s, {}, { type: 'X' }, day('2032-01-26'));                     // day 16: fails, rebased at 1.6
  assert.equal(s.auForexElectionState.passing, false);
  s.effectiveExchangeRates.USD_AUD = 1.65;
  const [a] = step(obs, s, { usChecking: -100 }, { type: 'X' }, day('2032-01-27'));
  close(a.amount, 100 * 0.05, 'from the day it ceased to pass');
});

test('AUFX-20: a second buffer period is relieved only if the first was short, and a third never is', () => {
  const obs = createAuForexObserver();
  const s = elected();
  const t = (iso, d) => step(obs, s, { usChecking: d }, { type: 'X' }, day(iso));
  t('2032-01-01', 199_000); t('2032-01-05', -199_000);                    // 1st: 4 days
  t('2032-02-01', 199_000);                                                // 2nd starts
  assert.equal(s.auForexElectionState.passing, true, 'second, after a short first: relieved');
  t('2032-02-03', -199_000); t('2032-03-01', 199_000);                     // 3rd
  assert.equal(s.auForexElectionState.n, 3);
  assert.equal(s.auForexElectionState.passing, false, 'a third is never relieved');
});

test('AUFX-21: the next income year\'s limit is at April\'s average rate', () => {
  const obs = createAuForexObserver();
  const s = elected();
  step(obs, s, {}, { type: 'X' }, day('2032-04-01'));
  s.effectiveExchangeRates.USD_AUD = 2.0;
  step(obs, s, {}, { type: 'X' }, day('2032-04-02'));                     // April: 1.5, 2.0
  s.effectiveExchangeRates.USD_AUD = 1.0;
  step(obs, s, {}, { type: 'X' }, day('2032-07-01'));
  assert.equal(s.auForexElectionState.fy, 2032);
  close(s.auForexElectionState.rate, 1.75, 'April average, not the 1 July rate');
});

test('AUFX-22: an account the election does not cover still realises', () => {
  const obs = createAuForexObserver();
  const s = elected({ usSavings: usd('usSavings', 5000, { type: 'savings' }) });
  step(obs, s, {}, { type: 'X' }, day('2032-01-10'));
  s.effectiveExchangeRates.USD_AUD = 1.7;
  const out = step(obs, s, { usSavings: -1000 }, { type: 'X' }, day('2032-01-11'));
  assert.equal(out.length, 1);
  assert.equal(out[0].stateKey, 'usSavings');
});

test('AUFX-23: the election covers checking accounts and each country\'s transaction account, in a foreign currency', () => {
  const acc = (stateKey, o) => ({ stateKey, country: 'US', currency: { code: 'USD' }, ...o });
  assert.deepEqual(auForexElectionAccounts([
    acc('chk', { type: 'checking' }),
    acc('sav', { type: 'savings', role: 'us-savings' }),          // fallback, nothing flagged
    acc('brk', { type: 'brokerage' }),
    { stateKey: 'au', country: 'AU', currency: { code: 'AUD' }, type: 'checking' },
  ]), ['chk', 'sav']);
  assert.deepEqual(auForexElectionAccounts([
    acc('sav', { type: 'savings', role: 'us-savings' }),
    acc('txn', { type: 'savings', isTransactionAccount: true }),
  ]), ['txn'], 'a flagged account replaces the fallback');
});

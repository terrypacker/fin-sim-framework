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
 *   AUFX-24..30 design 148 (#865): the cash sleeve of a brokerage that holds more than cash.
 *   AUFX-31..32 design 148: which pools are watched, the monthly re-list, and a ledger left empty.
 *   AUFX-33..34 #881 (design 147 Q11): passing again after a breach is taxed (s775-255), and
 *               residency does not start or stop the election.
 *
 * Run with: node --test tests/unit/evt-au-forex.test.mjs
 */

import { test } from 'node:test';
import assert   from 'node:assert/strict';

import { createAuForexObserver, isAuForexPool, isWatchedAuForexPool, auForexUnits, AU_FOREX_REALISATION } from '../../src/finance/account-rules/au/au-forex-observer.js';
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

test('AUFX-7: the ledger is off unless the plan is ever AU-resident, and covers deposits and brokerages not in AUD', () => {
  const obs = createAuForexObserver();
  const s = baseState();
  delete s.auForexMethod;
  step(obs, s, { usChecking: 500 });
  assert.equal(s.usChecking.auFxBasisAud, undefined);

  assert.equal(isAuForexPool(usd('a', 1)), true);
  assert.equal(isAuForexPool(usd('a', 1, { currency: { code: 'AUD' } })), false);
  assert.equal(isAuForexPool(usd('a', 1, { type: 'ira' })), false, 'a retirement wrapper is not a deposit');
  assert.equal(isAuForexPool(usd('a', 1, { type: 'brokerage', holdings: [{ allocation: 'CASH' }, { allocation: 'EQUITY' }] })), true,
    'design 148: a brokerage holding equity is a pool; its units are its cash');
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

test('AUFX-15: a cash brokerage that buys into a non-cash sleeve keeps its ledger; price moves are not withdrawals', () => {
  const obs = createAuForexObserver();
  const s = baseState({ rate: 1.6, extra: { usBroker: broker('usBroker', 1000, 0) } });
  step(obs, s, { usChecking: 0 });                    // first scan: both are pools
  const [buy] = stepBroker(obs, s, 'usBroker', 700, 300);   // the purchase: 300 of cash leaves
  close(buy.units, 300, 'the purchase realises');
  // Equity falls 200: a price move.
  assert.deepEqual(stepBroker(obs, s, 'usBroker', 700, 100, { type: 'STOCK_EARNINGS_APPLY' }), []);
  close(s.usBroker.auFxBasisAud, 700 * 1.4, 'the ledger stays, on the cash');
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

test('AUFX-33: passing again after a breach realises what accrued during it (s775-255, EM para 2.304)', () => {
  const obs = createAuForexObserver();
  const s = elected();
  step(obs, s, {}, { type: 'X' }, day('2032-01-10'));                      // passing
  s.effectiveExchangeRates.USD_AUD = 1.6;
  step(obs, s, { usChecking: 400_000 }, { type: 'X' }, day('2032-01-12'));  // fails, rebased at 1.6
  s.effectiveExchangeRates.USD_AUD = 1.7;
  const out = step(obs, s, { usChecking: -300_000 }, { type: 'X' }, day('2032-02-12'));
  assert.equal(s.auForexElectionState.passing, true, 'back under the limit');
  assert.equal(out.length, 2, 'the withdrawal, then the entry event');
  close(out[0].amount, 300_000 * 0.1, 'the withdrawal while failing');
  close(out[1].amount, 101_000 * 0.1, 'the rest of the balance, from where it stopped passing to re-entry');
  close(s.usChecking.auFxBasisAud, 101_000 * 1.7, 'reacquired at the re-entry rate');
  s.effectiveExchangeRates.USD_AUD = 1.9;
  assert.deepEqual(step(obs, s, { usChecking: -1000 }, { type: 'X' }, day('2032-02-13')), [], 'passing again: disregarded');
});

test('AUFX-34: residency neither starts nor stops the election; an entry while non-resident books nothing', () => {
  const obs = createAuForexObserver();
  const s = elected();
  s.people.primary.residency = 'US';
  step(obs, s, {}, { type: 'X' }, day('2030-01-10'));
  assert.equal(s.auForexElectionState.passing, true, 'the test runs while non-resident');
  s.effectiveExchangeRates.USD_AUD = 1.6;
  step(obs, s, { usChecking: 400_000 }, { type: 'X' }, day('2030-01-12'));  // fails
  s.effectiveExchangeRates.USD_AUD = 1.7;
  assert.deepEqual(step(obs, s, { usChecking: -400_000 }, { type: 'X' }, day('2030-02-12')), [], 'non-resident: nothing booked');
  assert.equal(s.auForexElectionState.passing, true);
  close(s.usChecking.auFxBasisAud, 1000 * 1.7, 'the entry still restarts the basis');
  s.effectiveExchangeRates.USD_AUD = 1.8;
  s.people.primary.residency = 'AU';
  assert.deepEqual(step(obs, s, {}, { type: 'X' }, day('2030-02-12')), [], 'arriving is not an entry');
  assert.equal(s.auForexElectionState.passing, true);
  close(s.usChecking.auFxBasisAud, 1000 * 1.7, 'and does not move the basis');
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

// ─── design 148 (#865): the cash sleeve of a brokerage that holds more than cash ──────

/**
 * A USD brokerage with `cash` in a CASH sleeve and `other` in an equity sleeve. A new
 * holdings array each time, as a reducer writes one; `prev` carries the ledger fields.
 */
function broker(stateKey, cash, other, prev = null) {
  const holdings = [{ id: 'c', allocation: 'CASH', marketValue: cash, costBasis: cash }];
  if (other > 0 || prev == null) holdings.push({ id: 'e', allocation: 'EQUITY', marketValue: other, costBasis: other });
  const a = { stateKey, type: 'brokerage', country: 'US', currency: { code: 'USD' }, ownerId: 'primary',
              balance: cash + other, holdings };
  if (prev?.auFxBasisAud != null) a.auFxBasisAud = prev.auFxBasisAud;
  if (prev?.auFxLots) a.auFxLots = prev.auFxLots;
  return a;
}

/** Replace the brokerage inside one bracket, as a reducer would. */
function stepBroker(obs, state, key, cash, other, action = { type: 'X' }, date = D1) {
  const token = obs.before(state);
  state[key] = broker(key, cash, other, state[key]);
  return obs.after(state, token, action, date);
}

function brokerState(cash, other, rate = 1.6) {
  const s = baseState({ rate, extra: { usBroker: broker('usBroker', cash, other) } });
  s.usBroker.holdings[1].marketValue = other;   // keep the equity sleeve even at 0
  return s;
}

test('AUFX-24: a mixed brokerage\'s units are its CASH sleeves, seeded at the opening rate', () => {
  const obs = createAuForexObserver();
  const s = brokerState(1000, 5000);
  assert.equal(auForexUnits(s.usBroker), 1000);
  stepBroker(obs, s, 'usBroker', 1000, 5200);         // equity rises: no currency moved
  close(s.usBroker.auFxBasisAud ?? 0, 0, 'nothing written until the cash moves');
  stepBroker(obs, s, 'usBroker', 1100, 5200);         // a dividend into the sleeve
  close(s.usBroker.auFxBasisAud, 1000 * 1.4 + 100 * 1.6, 'opening cash at 1.4, the dividend at spot');
});

test('AUFX-25: a purchase out of the sleeve is event 2 on the cash (D2, s775-45(1)(a), (6))', () => {
  const obs = createAuForexObserver();
  const s = brokerState(1000, 5000, 1.7);
  const out = step(obs, s, {});                       // open the ledger at 1.4
  assert.deepEqual(out, []);
  const [a] = stepBroker(obs, s, 'usBroker', 400, 5600);
  assert.equal(a.type, AU_FOREX_REALISATION);
  assert.equal(a.stateKey, 'usBroker');
  close(a.units, 600, 'the cash that bought the shares');
  close(a.amount, 600 * (1.7 - 1.4), 'gain to the day of purchase');
  close(s.usBroker.auFxBasisAud, 400 * 1.4, 'the rest of the cash');
});

test('AUFX-26: a sale into the sleeve opens a lot at spot and realises nothing', () => {
  const obs = createAuForexObserver();
  const s = brokerState(1000, 5000, 1.6);
  assert.deepEqual(stepBroker(obs, s, 'usBroker', 3000, 3000), []);
  assert.deepEqual(s.usBroker.auFxLots.map(l => l.units), [1000, 2000]);
  close(s.usBroker.auFxBasisAud, 1000 * 1.4 + 2000 * 1.6, 'proceeds at spot');
});

test('AUFX-27: the sleeve swept to a USD checking account carries its basis (design 147 Q5)', () => {
  const obs = createAuForexObserver();
  const s = brokerState(1000, 5000, 1.8);
  const token = obs.before(s);
  s.usBroker = broker('usBroker', 200, 5000, s.usBroker);
  s.usChecking.balance += 800;
  assert.deepEqual(obs.after(s, token, { type: 'X' }, D1), []);
  close(s.usChecking.auFxBasisAud, 1000 * 1.4 + 800 * 1.4, 'carried at the sleeve\'s 1.4, not re-marked at 1.8');
});

test('AUFX-28: a HOLDING_REVALUE or HOLDING_RETITLE of the cash rescales the pool and books nothing (D4)', () => {
  const obs = createAuForexObserver();
  const s = brokerState(1000, 5000, 1.8);
  step(obs, s, {});
  assert.deepEqual(stepBroker(obs, s, 'usBroker', 900, 5000, { type: 'HOLDING_REVALUE' }), []);
  close(s.usBroker.auFxBasisAud, 900 * 1.4, 'ratio held');
  assert.deepEqual(stepBroker(obs, s, 'usBroker', 500, 5400, { type: 'HOLDING_RETITLE' }), []);
  close(s.usBroker.auFxBasisAud, 500 * 1.4, 'ratio held');
});

test('AUFX-29: the cash is read from the holdings array, so a new array is re-read and the same array is not', () => {
  const a = broker('b', 100, 900);
  assert.equal(auForexUnits(a), 100);
  a.balance = 5;                                      // not the measure for a mixed account
  assert.equal(auForexUnits(a), 100);
  const b = { ...a, holdings: [{ allocation: 'CASH', marketValue: 300 }, { allocation: 'BOND', marketValue: 1 }] };
  assert.equal(auForexUnits(b), 300);
  assert.equal(auForexUnits({ balance: 70, holdings: [{ allocation: 'CASH', marketValue: 69 }] }), 70,
    'cash-only: the balance, as design 147 read it');
});

test('AUFX-30: the lots always hold exactly the cash, through buys, sales, sweeps and dividends', () => {
  const obs = createAuForexObserver();
  const s = brokerState(1000, 5000, 1.5);
  const path = [[1100, 5100], [400, 5700], [2400, 3700], [2450, 3700], [0, 6150], [300, 5850], [300, 6000]];
  for (const [i, [c, o]] of path.entries()) {
    s.effectiveExchangeRates.USD_AUD = 1.4 + 0.05 * i;
    stepBroker(obs, s, 'usBroker', c, o);
    const held = (s.usBroker.auFxLots ?? []).reduce((t, l) => t + l.units, 0);
    close(held, c, `step ${i}`);
  }
});

test('AUFX-31: a brokerage with no CASH sleeve is not watched; cash that arrives is listed next month at that day\'s rate', () => {
  const equityOnly = (cash) => ({ stateKey: 'usEq', type: 'brokerage', country: 'US', currency: { code: 'USD' },
    ownerId: 'primary', balance: 5000 + cash,
    holdings: [{ allocation: 'EQUITY', marketValue: 5000 }, ...(cash > 0 ? [{ allocation: 'CASH', marketValue: cash }] : [])] });
  assert.equal(isWatchedAuForexPool(equityOnly(0)), false);
  assert.equal(isWatchedAuForexPool(equityOnly(10)), true);
  assert.equal(isWatchedAuForexPool(usd('a', 1)), true, 'a cash-only deposit');

  const obs = createAuForexObserver();
  const s = baseState({ rate: 1.6, extra: { usEq: equityOnly(0) } });
  step(obs, s, {}, { type: 'X' }, new Date('2032-01-10'));
  const t1 = obs.before(s);
  s.usEq = equityOnly(800);                           // a bond matured into a new CASH sleeve
  assert.deepEqual(obs.after(s, t1, { type: 'X' }, new Date('2032-01-20')), []);
  assert.equal(s.usEq.auFxBasisAud, undefined, 'not listed yet');
  s.effectiveExchangeRates.USD_AUD = 1.7;
  step(obs, s, {}, { type: 'X' }, new Date('2032-02-01'));     // the month's re-list finds it
  const t2 = obs.before(s);
  s.usEq = equityOnly(300);
  assert.deepEqual(obs.after(s, t2, { type: 'X' }, new Date('2032-02-02')), [],
    'seeded at the re-list day\'s 1.7, so spending it the next day at 1.7 gains nothing');
  close(s.usEq.auFxBasisAud, 300 * 1.7, 'what is left, at 1.7');
});

test('AUFX-32: a ledger left at zero that holds cash again is priced as first seen, not at zero basis', () => {
  const obs = createAuForexObserver();
  const s = baseState({ rate: 1.6 });
  s.usChecking.auFxBasisAud = 0;
  s.usChecking.auFxLots = [];
  s.effectiveExchangeRates.USD_AUD = 1.8;
  assert.deepEqual(step(obs, s, { usChecking: -400 }), [], 'no phantom gain on cash nobody watched arrive');
  close(s.usChecking.auFxBasisAud, 600 * 1.8, 'the rest at today\'s rate');
});

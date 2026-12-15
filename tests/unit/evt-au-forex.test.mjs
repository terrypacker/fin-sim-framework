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
 *
 * Run with: node --test tests/unit/evt-au-forex.test.mjs
 */

import { test } from 'node:test';
import assert   from 'node:assert/strict';

import { createAuForexObserver, isAuForexPool } from '../../src/finance/account-rules/au/au-forex-observer.js';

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

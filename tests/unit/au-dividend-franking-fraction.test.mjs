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
 * au-dividend-franking-fraction.test.mjs — a security's `frankingCredit` is the franked
 * fraction of its Australian dividends (#902), and every payer path reads it.
 */

import { test } from 'node:test';
import assert   from 'node:assert/strict';

import { IntlAuStockDividendHandler } from '../../src/finance/handlers/earnings-handlers.js';
import { computeFundIncome }     from '../../src/finance/holdings/holdings-earnings.js';
import { buildSecurityRegistry, makeSecurity } from '../../src/finance/holdings/security.js';
import {
  AuDividendFrankedResidentApplyReducer, AuDividendUnfrankedNonResidentCashApplyReducer,
} from '../../src/finance/account-rules/au/au-brokerage-classes.js';
import { STATE_INCOME_ROUTING } from '../../src/finance/tax/state/state-income-classification.js';

const lot = (id, extra = {}) => ({ id: `h-${id}`, securityId: id, allocation: 'EQUITY',
  marketValue: 25_000, costBasis: 25_000, rateKey: 'EQUITY_AU', dividendYield: 0.04, ...extra });

const stateWith = ({ residency = 'AU', franking = 0.7, holdings = [lot('sec-a')], reinvest = true } = {}) => ({
  auStockAccount: { stateKey: 'auStockAccount', balance: 25_000 * holdings.length, holdings, reinvestDividends: reinvest },
  people: { primary: { residency } },
  securities: buildSecurityRegistry([
    { id: 'sec-a', rateKey: 'EQUITY_AU', ...(franking === 'silent' ? {} : { frankingCredit: franking }) },
    { id: 'sec-b', rateKey: 'EQUITY_AU' },
    { id: 'sec-vgs', rateKey: 'EQUITY_INTL_EX_AU' },
  ]),
});

const pays = (state) => new IntlAuStockDividendHandler({
  stateRegistry: null, role: 'AU_STOCK', ownerId: 'primary', stateKey: 'auStockAccount',
}).call({ data: {}, state }).filter(a => a.type.startsWith('AU_DIVIDEND_')).map(a => [a.type, a.amount]);

test('FRANK-1: a 70% franked dividend splits 700 / 300 for a resident', () => {
  assert.deepEqual(pays(stateWith()), [
    ['AU_DIVIDEND_FRANKED_RESIDENT_APPLY', 700], ['AU_DIVIDEND_UNFRANKED_RESIDENT_APPLY', 300]]);
});

test('FRANK-2: a non-resident\'s unfranked part reaches the withholding branch, both ways it can be paid', () => {
  assert.deepEqual(pays(stateWith({ residency: 'US' })), [
    ['AU_DIVIDEND_FRANKED_NONRESIDENT_APPLY', 700], ['AU_DIVIDEND_UNFRANKED_NONRESIDENT_APPLY', 300]]);
  assert.deepEqual(pays(stateWith({ residency: 'US', reinvest: false })), [
    ['AU_DIVIDEND_FRANKED_NONRESIDENT_CASH_APPLY', 700], ['AU_DIVIDEND_UNFRANKED_NONRESIDENT_CASH_APPLY', 300]]);
});

test('FRANK-3: a silent or null security is fully franked; 0 is wholly unfranked', () => {
  const full = [['AU_DIVIDEND_FRANKED_RESIDENT_APPLY', 1000]];
  assert.deepEqual(pays(stateWith({ franking: 'silent' })), full);
  assert.deepEqual(pays(stateWith({ franking: null })), full);
  assert.deepEqual(pays(stateWith({ franking: 0 })), [['AU_DIVIDEND_UNFRANKED_RESIDENT_APPLY', 1000]]);
});

test('FRANK-4: each security uses its own fraction, and a non-resident\'s ex-AU fund bears no AU tax', () => {
  const holdings = [lot('sec-a'), lot('sec-b'), lot('sec-vgs', { rateKey: 'EQUITY_INTL_EX_AU' })];
  assert.deepEqual(pays(stateWith({ holdings })), [
    ['AU_DIVIDEND_FRANKED_RESIDENT_APPLY', 1700], ['AU_DIVIDEND_UNFRANKED_RESIDENT_APPLY', 1300]]);
  assert.deepEqual(pays(stateWith({ holdings, residency: 'US' })), [
    ['AU_DIVIDEND_FRANKED_NONRESIDENT_APPLY', 2700], ['AU_DIVIDEND_UNFRANKED_NONRESIDENT_APPLY', 300]]);
});

test('FRANK-5: super uses the security\'s fraction, else superFrankedPercent', () => {
  const credit = (franking, frankedPercent) => computeFundIncome({
    state: stateWith({ franking }), stateKey: 'auStockAccount', fallbackRateKey: 'EQUITY_AU', frankedPercent }).credit;
  assert.equal(credit(0.7, 1), 300);
  assert.equal(credit(0, 1), 0);
  assert.equal(credit('silent', 0.5), 214.29);
  assert.equal(credit(0.7, 0), 300, 'the security wins over the plan-wide setting');
});

test('FRANK-6: the reinvest reducer forwards a fraction stated on the action', () => {
  const next = new AuDividendFrankedResidentApplyReducer({})
    .reduce(stateWith(), { type: 'AU_DIVIDEND_FRANKED_RESIDENT_APPLY', amount: 1000, frankedPercent: 0.7 }, new Date(0));
  assert.equal(next.next[0].frankedPercent, 0.7);
});

test('FRANK-7: the non-resident unfranked cash reducer pays the cash account and taxes the payer', () => {
  let credited = 0;
  const next = new AuDividendUnfrankedNonResidentCashApplyReducer({
    accountService: { transaction: (_a, amt) => { credited = amt; } },
    stateRegistry:  { getStateKey: () => 'auSavings' },
  }).reduce({ ...stateWith(), auSavings: { stateKey: 'auSavings', balance: 0, isTransactionAccount: true, country: 'AU' } },
    { type: 'AU_DIVIDEND_UNFRANKED_NONRESIDENT_CASH_APPLY', amount: 300, stateKey: 'auStockAccount' }, new Date(0));
  assert.equal(credited, 300);
  assert.deepEqual(next.next.map(a => [a.type, a.amount, a.stateKey]),
    [['AU_DIVIDEND_UNFRANKED_NONRESIDENT_TAX', 300, 'auStockAccount']]);
});

test('FRANK-8: a US-resident\'s unfranked dividend is state income like the franked one', () => {
  assert.deepEqual(STATE_INCOME_ROUTING.AU_DIVIDEND_UNFRANKED_NONRESIDENT_TAX,
    STATE_INCOME_ROUTING.AU_DIVIDEND_FRANKED_NONRESIDENT_TAX);
});

test('FRANK-9: a percentage typed as 70 is refused', () => {
  assert.throws(() => makeSecurity({ id: 's', frankingCredit: 70 }), /between 0 and 1/);
});

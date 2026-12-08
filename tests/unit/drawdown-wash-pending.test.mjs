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
 * drawdown-wash-pending.test.mjs — issue #800.
 *
 * A loss realized by a SPENDING sale (the pool draw that funds spending, a tax bill or a
 * transfer) never entered `state.washPendingLosses`; only the rebalancer and the harvester
 * wrote it. So a taxable sale at a loss followed within 30 days by a rebalance buy of the same
 * class inside an IRA kept the whole loss on the return. Rev. Rul. 2008-5 destroys it.
 *
 * The draw cannot patch state itself (it is a service shared by every funding reducer), so the
 * entries ride on its STOCK_WITHDRAWAL_TAX action and the US module appends them.
 */

import { test } from 'node:test';
import assert   from 'node:assert/strict';

import { AccountService }   from '../../src/finance/services/account-service.js';
import { CheckingAccount, USD, AUD } from '../../src/finance/assets/account.js';
import { BrokerageAccount } from '../../src/finance/assets/investment-account.js';
import { Graph }            from '../../src/graph/graph.js';
import { GraphQueryApi }    from '../../src/graph/graph-query-api.js';
import { EventBus }         from '../../src/simulation-framework/event-bus.js';
import { UsTaxModule2026 }  from '../../src/finance/tax/us/us-tax-module-2026.js';
import { resolveWashSales, washPendingEntriesForDisposal } from '../../src/finance/tax/us/wash-sale.js';
import { ACCOUNT_ROLES }    from '../../src/finance/state/account-roles.js';
import { ALLOCATION }       from '../../src/finance/holdings/allocation.js';
import { RATE_KEYS }        from '../../src/finance/economic-regimes/rate-keys.js';

const US_SEC = 'sec-auto-EQUITY_US';
const SALE   = new Date(Date.UTC(2033, 2, 1));
const YEAR   = 2033;

/** A unitised lot (`pricePerUnit` makes a partial sale rescale its units, design 93 §5b). */
const lot = (id, mv, basis, units, { allocation = ALLOCATION.EQUITY, securityId = US_SEC,
                                     purchase = '2029-01-01' } = {}) => ({
  id, allocation, marketValue: mv, costBasis: basis, units, securityId,
  pricePerUnit: +(mv / units).toFixed(8),
  rateKey: allocation === ALLOCATION.EQUITY ? RATE_KEYS.EQUITY_US : RATE_KEYS.FIXED_INCOME_US,
  costBaseByCountry: null, purchaseDate: new Date(purchase), acquisitionDateByCountry: null,
});

function book({ country = 'US', holdings, ira = true } = {}) {
  const svc = new AccountService(new Graph(), new GraphQueryApi(new Graph()), new EventBus());
  const ccy = country === 'AU' ? AUD : USD;
  const savings = new CheckingAccount(0, { country, currency: ccy });
  savings.stateKey = 'savingsAccount';
  const brokerage = new BrokerageAccount(0, { country, currency: ccy, drawdownPriority: 1 });
  brokerage.stateKey = 'brokerage';
  brokerage.role     = country === 'AU' ? ACCOUNT_ROLES.AU_STOCK : ACCOUNT_ROLES.US_STOCK;
  brokerage.holdings = holdings;
  brokerage.balance  = holdings.reduce((s, h) => s + h.marketValue, 0);
  const state = {
    savingsAccount: savings, brokerage, personBirthDate: new Date(1970, 0, 1),
    activeRegimes: [], regimeActions: {}, people: { p1: { residency: 'US' } },
    currentPeriods: { US: { startMs: Date.UTC(YEAR, 0, 1) }, AU: { startMs: Date.UTC(YEAR, 0, 1) } },
    securities: null, washPendingLosses: [], usCapitalGainsYTD: 0,
  };
  // The rebalance that restores the mix buys the same class inside the IRA, 10 days later.
  if (ira) state.ira = { stateKey: 'ira', role: ACCOUNT_ROLES.IRA, type: 'traditional-ira', country: 'US',
    holdings: [lot('ira-eq', 100_000, 100_000, 1_000, { purchase: '2033-03-11' })] };
  return { svc, state };
}

const draw = (svc, state, amount) => svc.replenishSavings(state, 'savingsAccount', amount, SALE);
const stockTax = (r) => r.pendingTaxActions.find(a => a.type === 'STOCK_WITHDRAWAL_TAX');
const classify = (state, actions) => {
  const fns = new UsTaxModule2026().getReducerFns();
  return actions.reduce((s, a) => (fns.get(a.type) ? fns.get(a.type)(s, a) : s), state);
};

test('a spending sale at a LOSS carries its §1091 entry on the tax action', () => {
  const { svc, state } = book({ holdings: [lot('eq', 120_000, 200_000, 1_200)] });
  const a = stockTax(draw(svc, state, 30_000));
  assert.equal(a.washPending?.length, 1);
  const [e] = a.washPending;
  assert.equal(e.group, US_SEC);
  assert.equal(e.stateKey, 'brokerage');
  assert.equal(e.ms, SALE.getTime());
  assert.equal(e.units, 300, 'a quarter of the position by value, so a quarter of the units');
  assert.equal(e.longLoss, 20_000, 'held since 2029, so long-term');
  assert.equal(e.shortLoss, 0);
});

test('END TO END — the US module books it and the IRA rebuy destroys the loss (Rev. Rul. 2008-5)', () => {
  const { svc, state } = book({ holdings: [lot('eq', 120_000, 200_000, 1_200)] });
  const r = draw(svc, state, 30_000);
  const next = classify(state, r.pendingTaxActions);
  assert.equal(next.usCapitalGainsYTD, -20_000, 'the loss reaches the return');
  assert.equal(next.washPendingLosses.length, 1);
  const res = resolveWashSales(next, Date.UTC(YEAR, 0, 1), Date.UTC(YEAR, 11, 31));
  assert.equal(res.disallowedLong, 20_000, 'and the filing takes all of it back');
});

test('a spending sale at a GAIN writes nothing', () => {
  const { svc, state } = book({ holdings: [lot('eq', 200_000, 120_000, 1_200)] });
  const a = stockTax(draw(svc, state, 30_000));
  assert.equal(a.washPending, undefined);
  assert.equal(classify(state, [a]).washPendingLosses.length, 0);
});

test('an AU-domiciled brokerage writes nothing — §1091 is resolved against the US return', () => {
  const { svc, state } = book({ country: 'AU', ira: false,
    holdings: [lot('eq', 120_000, 200_000, 1_200, { securityId: 'sec-auto-EQUITY_AU' })] });
  const a = stockTax(draw(svc, state, 30_000));
  assert.equal(a.washPending, undefined);
});

test('a draw across sleeves: only EQUITY lots, character per lot, units only what left', () => {
  // A draw consumes several allocations at once, so the leg-level signed split (which nets a
  // bond gain against an equity loss) cannot be the loss §1091 disallows. Per lot it is.
  const before = [
    lot('old', 50_000, 80_000, 500),                                   // long-term loss 30k
    lot('new', 50_000, 60_000, 500, { purchase: '2032-12-01' }),       // short-term loss 10k
    lot('gain', 50_000, 20_000, 500, { purchase: '2020-01-01' }),      // a gain: no entry
    lot('bond', 50_000, 90_000, 500, { allocation: ALLOCATION.BOND }), // a bond loss: no entry
  ];
  const after = [{ ...before[1], marketValue: 25_000, costBasis: 30_000, units: 250 }];
  const [e, ...rest] = washPendingEntriesForDisposal({ before, after, stateKey: 'b', ms: SALE.getTime() });
  assert.equal(rest.length, 0, 'one identity group, one entry');
  assert.equal(e.units, 750, 'the whole old lot and half the new one; the gain lot is no loss');
  assert.equal(e.longLoss, 30_000);
  assert.equal(e.shortLoss, 5_000);
  assert.equal(e.heldFromMs, Date.UTC(2029, 0, 1), 'the earliest loss lot sold, as the rebalancer takes it');
});

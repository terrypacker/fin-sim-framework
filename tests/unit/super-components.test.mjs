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
 * #690 (design 95 §15.1) — the tax-free / taxable split of a super interest, ITAA 1997
 * Subdiv 307-C. See src/finance/account-rules/au/super-components.js for the sections.
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  superTaxFreeOf, superTaxableOf, drawSuperTaxFree, taxFreeContributionFields, growSuperTaxFree,
} from '../../src/finance/account-rules/au/super-components.js';
import {
  SuperNonConcessionalApplyReducer, SuperContributionApplyReducer, SuperEarningsApplyReducer,
  SuperWithdrawalContribApplyReducer,
} from '../../src/finance/account-rules/au/au-super-classes.js';
import { SuperDownsizerContributionApplyReducer } from '../../src/finance/account-rules/au/downsizer-contribution.js';
import { MortalityHandler } from '../../src/finance/handlers/mortality-handler.js';
import { InheritApplyReducer } from '../../src/finance/account-rules/inheritance-classes.js';
import { AccountService } from '../../src/finance/services/account-service.js';
import { SuperannuationAccount } from '../../src/finance/assets/investment-account.js';
import { ServiceRegistry } from '../../src/services/service-registry.js';
import { ACCOUNT_ROLES } from '../../src/finance/state/account-roles.js';
import { EventBus } from '../../src/simulation-framework/event-bus.js';
import { Graph } from '../../src/graph/graph.js';
import { GraphQueryApi } from '../../src/graph/graph-query-api.js';
import { makeAccount, makeServices } from '../helpers/reducer-fixtures.js';

const superAcct = (balance, extra = {}) => ({
  ...makeAccount({ stateKey: 'superAccount', currency: 'AUD',
    holdings: [{ id: 'superAccount-h', marketValue: balance, costBasis: balance }] }),
  role: ACCOUNT_ROLES.SUPER, contributionBasis: balance, earningsBasis: 0, ...extra,
});
const cash = (balance) => makeAccount({ stateKey: 'auSavingsAccount', currency: 'AUD',
  holdings: [{ id: 'auSavingsAccount-h', marketValue: balance, costBasis: balance }] });

// ─── the rules, from the Act ────────────────────────────────────────────────────

test('s307-125(2) worked example: $100 from a $1,000 interest with $200 tax-free', () => {
  const account = { taxFreeComponent: 200 };
  const fromTaxFree = drawSuperTaxFree(account, 100, 1000);
  assert.equal(fromTaxFree, 20, 'the benefit carries 20 tax-free and 80 taxable');
  assert.equal(account.taxFreeComponent, 180, 's307-210(2): the segment falls by the benefit\'s tax-free part');
});

test('s307-210(1): the tax-free component is capped at the value; the segment is not cut by a loss', () => {
  const account = { taxFreeComponent: 300, balance: 250 };
  assert.equal(superTaxFreeOf(account), 250);
  assert.equal(superTaxableOf(account), 0, 's307-215: nothing left to be taxable');
  assert.equal(account.taxFreeComponent, 300, 'measuring it does not write it');
  // A benefit from a value below the segment is wholly tax-free.
  assert.equal(drawSuperTaxFree(account, 50, 250), 50);
  assert.equal(account.taxFreeComponent, 250);
});

test('no split ⇒ everything taxable, and nothing writes a field', () => {
  const account = { balance: 400 };
  assert.equal(superTaxableOf(account), 400);
  assert.equal(drawSuperTaxFree(account, 100, 400), 0);
  assert.ok(!('taxFreeComponent' in account));
  assert.deepEqual(taxFreeContributionFields(account, 0), {});
});

test('pension phase holds the proportion fixed at commencement (s307-125(3)(a))', () => {
  const account = { taxFreeComponent: 250 };
  assert.equal(growSuperTaxFree(account, 1000, 1100), 275, '25% of the grown value');
  assert.equal(growSuperTaxFree(account, 1000, 900), 225, 'and of a fallen one');
});

// ─── the reducers ───────────────────────────────────────────────────────────────

test('a non-concessional contribution joins the tax-free component; a concessional one does not', () => {
  const state = { auSavingsAccount: cash(20_000), superAccount: superAcct(50_000) };
  let next = new SuperNonConcessionalApplyReducer(makeServices()).reduce(state,
    { type: 'SUPER_NON_CONCESSIONAL_APPLY', amount: 6_000, personKey: 'primary' });
  assert.equal(next.superAccount.taxFreeComponent, 6_000);

  const plain = { auSavingsAccount: cash(20_000), superAccount: superAcct(50_000) };
  next = new SuperContributionApplyReducer(makeServices()).reduce(plain,
    { type: 'SUPER_CONTRIBUTION_APPLY', amount: 6_000, personKey: 'primary' });
  assert.ok(!('taxFreeComponent' in next.superAccount), 'concessional money is taxable component');
});

test('a downsizer contribution joins the tax-free component', () => {
  const state = { auSavingsAccount: cash(300_000), superAccount: superAcct(100_000, { taxFreeComponent: 10_000 }) };
  const next = new SuperDownsizerContributionApplyReducer(makeServices()).reduce(state,
    { type: 'SUPER_DOWNSIZER_CONTRIBUTION_APPLY', amount: 300_000, stateKey: 'superAccount' });
  assert.equal(next.superAccount.taxFreeComponent, 310_000);
});

test('earnings: fixed segment in accumulation, pro rata in pension phase', () => {
  const r = new SuperEarningsApplyReducer({});
  const accum = r.reduce({ superAccount: superAcct(100_000, { taxFreeComponent: 40_000 }) },
    { type: 'SUPER_EARNINGS_APPLY', amount: 10_000, taxRate: 0.15, stateKey: 'superAccount' });
  assert.equal(accum.superAccount.taxFreeComponent, 40_000, 'accumulation earnings are all taxable component');

  const pension = r.reduce({ superAccount: superAcct(100_000, { taxFreeComponent: 40_000 }) },
    { type: 'SUPER_EARNINGS_APPLY', amount: 10_000, taxRate: 0, stateKey: 'superAccount' });
  assert.equal(pension.superAccount.taxFreeComponent, 44_000, '40% of 110,000');

  const none = r.reduce({ superAccount: superAcct(100_000) },
    { type: 'SUPER_EARNINGS_APPLY', amount: 10_000, taxRate: 0, stateKey: 'superAccount' });
  assert.ok(!('taxFreeComponent' in none.superAccount), 'no split ⇒ no field');
});

test('the event withdrawal takes the tax-free component in proportion, not basis-first', () => {
  const state = { auSavingsAccount: cash(0),
    superAccount: superAcct(200_000, { contributionBasis: 150_000, earningsBasis: 50_000, taxFreeComponent: 50_000 }) };
  const next = new SuperWithdrawalContribApplyReducer(makeServices()).reduce(state,
    { type: 'SUPER_WITHDRAWAL_CONTRIB_APPLY', amount: 40_000 });
  assert.equal(next.superAccount.contributionBasis, 110_000);
  assert.equal(next.superAccount.taxFreeComponent, 40_000, '25% of the benefit was tax-free');
});

test('the generic drawdown path takes the tax-free component in proportion too', () => {
  const graph = new Graph();
  const svc = new AccountService(graph, new GraphQueryApi(graph), new EventBus());
  const sa = new SuperannuationAccount(200_000, { contributionBasis: 150_000, earningsBasis: 50_000, taxFreeComponent: 50_000 });
  svc.reduceLedgerForWithdrawal(sa, 40_000);
  assert.equal(sa.contributionBasis, 120_000, 'the basis ledger keeps its own rule');
  assert.equal(sa.taxFreeComponent, 40_000);
});

test('the account model sets the field only when authored', () => {
  assert.equal(new SuperannuationAccount(100, { taxFreeComponent: 30 }).taxFreeComponent, 30);
  assert.ok(!('taxFreeComponent' in new SuperannuationAccount(100)));
});

// ─── the death benefit ──────────────────────────────────────────────────────────

test('a last-survivor death taxes only the taxable component (s302-145)', () => {
  const actions = new MortalityHandler().call({
    state: {
      superAccount: { role: ACCOUNT_ROLES.SUPER, balance: 300_000, ownerId: 'primary', taxFreeComponent: 120_000 },
      expenses: {}, people: { primary: { id: 'primary', name: 'Alice', residency: 'AU' } },
    },
    data: { personId: 'primary' }, date: new Date('2068-04-15'),
  });
  const sdb = actions.find(a => a.type === 'SUPER_DEATH_BENEFIT_APPLY');
  assert.equal(sdb.taxable, 180_000);
});

test('inherited super: an authored tax-free component alone reduces the taxable part', () => {
  const accountService = ServiceRegistry.getInstance().accountService;
  const reducer = new InheritApplyReducer({ accountService, stateRegistry: { getStateKey: () => null } });
  const state = {
    inheritSuper: { balance: 0, holdings: [], type: 'super', currency: { code: 'AUD' } },
    auSavingsAccount: { balance: 0, holdings: [], currency: { code: 'AUD' }, country: 'AU' },
  };
  const next = reducer.reduce(state, { type: 'INHERIT_APPLY', stateKey: 'inheritSuper', isSuper: true,
    category: 'account', inheritedValue: 500_000, taxFreeComponent: 200_000, paidViaEstate: true });
  const tax = (next.next ?? []).find(a => a.type === 'SUPER_DEATH_BENEFIT_TAX');
  assert.equal(tax.amount, 45_000, '15% of the 300,000 taxable component');
});

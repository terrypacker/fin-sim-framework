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
 * expense-event-fund-from-sale.test.mjs — #872: an expense event funded from an
 * investment account SELLS it.
 *
 * `fundFrom` used to debit any named account like cash: the brokerage's lots were scaled
 * pro rata, nothing was sold, and no gain was realised in either country. Now an investment
 * account is sold into the residency savings pool through the scoped drawdown (design 97
 * §12.4), and the expense is paid from savings. A cash account keeps the direct debit
 * (EE-12..15 in spending-expense-events.test.mjs).
 *
 * FFS-1  the handler emits the scoped sale, the floor refill and the debit from savings.
 * FFS-2  a cash account (offset) still takes the direct debit.
 * FFS-3  end to end: the sale realises its gain or loss on the event date; the brokerage pays.
 * FFS-4  the floor refill is sized when it runs: nothing when the sale covered it.
 * FFS-5  #879: no residency savings pool, so the sale lands in the other country's.
 * FFS-6  #879: no savings pool at all, so the event goes unfunded with a warning, never a cash debit.
 */

import { test } from 'node:test';
import assert   from 'node:assert/strict';

import { ExpenseEventHandler } from '../../src/finance/spending/strategies/expense-event-handler.js';
import { ReplenishSavingsReducer } from '../../src/finance/reducers/replenish-savings-reducer.js';
import { buildGoldenCfg } from '../helpers/golden-harness.js';
import { ServiceRegistry } from '../../src/services/service-registry.js';
import { ScenarioLoader }  from '../../src/scenarios/scenario-loader.js';
import { BaseScenario }    from '../../src/index.js';

const registry = { getStateKey: (role) => (role === 'AU' ? 'auSavings' : 'usSavings') };
const handler  = new ExpenseEventHandler({ stateRegistry: registry, usRole: 'US', auRole: 'AU' });

const state = () => ({
  people: { primary: { residency: 'US' } },
  usSavings: { stateKey: 'usSavings', type: 'savings', balance: 40_000, minimumBalance: 10_000, currency: { code: 'USD' } },
  usStock:   { stateKey: 'usStock', type: 'brokerage', balance: 200_000, currency: { code: 'USD' }, holdings: [] },
  offset:    { stateKey: 'offset', type: 'offset', balance: 100_000, currency: { code: 'USD' }, drawdownPriority: null },
});

test('FFS-1: a brokerage is sold into savings, and savings pays', () => {
  const acts = handler.call({ state: state(), data: { amount: 50_000, currency: 'USD', fundFrom: 'usStock' } });
  const [sale, floor, debit] = acts.filter(a => a.type === 'REPLENISH_SAVINGS' || a.type === 'EXPENSE_DEBIT');
  assert.deepEqual(sale, { type: 'REPLENISH_SAVINGS', deficit: 50_000, targetKey: 'usSavings',
                           scopedSources: [{ key: 'usStock' }] });
  assert.deepEqual(floor, { type: 'REPLENISH_SAVINGS', deficit: 0, targetKey: 'usSavings', floorFor: 50_000 });
  assert.equal(debit.type, 'EXPENSE_DEBIT');
  assert.equal(debit.targetKey, 'usSavings');
  assert.equal(debit.amount, 50_000);
  assert.equal(acts.filter(a => a.type === 'EXPENSE_DEBIT').length, 1, 'the brokerage is never debited as cash');
});

test('FFS-2: a cash account is still debited directly', () => {
  const debits = handler.call({ state: state(), data: { amount: 50_000, currency: 'USD', fundFrom: 'offset' } })
    .filter(a => a.type === 'EXPENSE_DEBIT');
  assert.equal(debits.length, 1);
  assert.equal(debits[0].targetKey, 'offset');
});

/** The default plan to mid-March 2027, with one USD 50,000 event on 15 March. */
function runTo(fundFrom) {
  ServiceRegistry.resetAll();
  const services = ServiceRegistry.getInstance();
  const cfg = buildGoldenCfg({
    params: {
      spendingStrategy: ['FIXED', 'EXPENSE_EVENTS'],
      expenseEvents: [{ date: '2027-03-15', amount: 50_000, currency: 'USD', category: 'car', fundFrom }],
    },
    simStart: new Date(Date.UTC(2026, 0, 1)), simEnd: new Date(Date.UTC(2028, 0, 1)),
  });
  const sc = new BaseScenario({ context: services.simulationContext, initialState: cfg.initialState ?? {},
                                simStart: new Date(cfg.simStart), simEnd: new Date(cfg.simEnd) });
  sc.buildSim({ telemetry: 'journal' });
  new ScenarioLoader().load(cfg, services);
  const { log, warn } = console;
  console.log = () => {}; console.warn = () => {};
  try { sc.sim.stepTo(new Date(Date.UTC(2027, 2, 16))); } finally { console.log = log; console.warn = warn; }
  const seen = new Set();
  const onDay = sc.sim.journal.journal
    .filter(e => { const d = e.date ?? e.action?.date; return d != null && new Date(d).toISOString().startsWith('2027-03-15'); })
    .map(e => e.action).filter(a => a && !seen.has(a.instanceId) && seen.add(a.instanceId));
  return { state: sc.sim.state, onDay };
}

test('FFS-3: end to end, the sale realises its gain or loss and the brokerage pays', () => {
  const plain = runTo(null);
  const sold  = runTo('usStockAccount');
  const tax = (r) => r.onDay.filter(a => a.type === 'STOCK_WITHDRAWAL_TAX' && a.data?.stateKey === 'usStockAccount')
    .map(a => a.data);
  assert.equal(tax(plain).length, 0, 'from savings, nothing is sold');
  const [t] = tax(sold);
  assert.ok(t, 'a sale of the brokerage is taxed');
  assert.ok(Math.abs(t.proceeds - 50_000) < 0.01, `proceeds ${t.proceeds}`);
  // The seed lots stand at a loss by 2027 on this path; what matters is that it is realised.
  const realised = t.usShortTermGain + t.usLongTermGain;
  assert.ok(Math.abs(realised) > 1, 'a gain or loss is realised');
  assert.ok(Math.abs(realised - (t.proceeds - t.costBasis)) < 0.01, 'and it is proceeds less basis');
  assert.ok(Math.abs((plain.state.usStockAccount.balance - sold.state.usStockAccount.balance) - 50_000) < 0.01);
  assert.ok(Math.abs((sold.state.usSavingsAccount.balance - plain.state.usSavingsAccount.balance) - 50_000) < 0.01);
});

test('FFS-4: the floor refill sizes itself when it runs', () => {
  let asked = null;
  const r = new ReplenishSavingsReducer({ accountService: {
    replenishSavings: (_s, _k, deficit) => { asked = deficit; return { drawnKeys: [], pendingTaxActions: [] }; },
  } });
  const covered = { usSavings: { type: 'savings', balance: 90_000, minimumBalance: 10_000 } };
  r.reduce(covered, { type: 'REPLENISH_SAVINGS', deficit: 0, targetKey: 'usSavings', floorFor: 50_000 }, new Date());
  assert.equal(asked, null, 'the sale covered it: no draw at all');
  const short = { usSavings: { type: 'savings', balance: 40_000, minimumBalance: 10_000 } };
  r.reduce(short, { type: 'REPLENISH_SAVINGS', deficit: 0, targetKey: 'usSavings', floorFor: 50_000 }, new Date());
  assert.equal(asked, 20_000, 'the sale raised nothing: the queue tops it up to the floor');
});

test('FFS-5: with no residency savings pool, the sale lands in the other country\'s (#879)', () => {
  const st = state();
  st.auSavings = { stateKey: 'auSavings', type: 'savings', balance: 5_000, currency: { code: 'AUD' } };
  delete st.usSavings;
  const acts = handler.call({ state: st, data: { amount: 50_000, currency: 'USD', fundFrom: 'usStock' } });
  const sale = acts.find(a => a.scopedSources);
  assert.equal(sale?.targetKey, 'auSavings');
  const debits = acts.filter(a => a.type === 'EXPENSE_DEBIT');
  assert.deepEqual(debits.map(d => d.targetKey), ['auSavings'], 'never a cash debit of the brokerage');
});

test('FFS-6: with no savings pool at all, the brokerage is never debited as cash (#879)', () => {
  const st = state();
  delete st.usSavings;
  const { warn } = console; let warned = '';
  console.warn = (m) => { warned = m; };
  let acts;
  try { acts = handler.call({ state: st, data: { amount: 50_000, currency: 'USD', fundFrom: 'usStock' } }); }
  finally { console.warn = warn; }
  assert.equal(acts.filter(a => a.type === 'EXPENSE_DEBIT' || a.type === 'REPLENISH_SAVINGS').length, 0);
  assert.match(warned, /no savings account/);
});

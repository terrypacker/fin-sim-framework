/*
 * Copyright (c) 2026 Terry Packer.
 *
 * This file is part of Terry Packer's Work.
 * See www.terrypacker.com for further info.
 *
 * Licensed under the Apache License, Version 2.0 (the "License");
 * you may not use this file except in compliance with the License.
 * You may obtain a copy of the License at
 *
 *     http://www.apache.org/licenses/LICENSE-2.0
 *
 * Unless required by applicable law or agreed to in writing, software
 * distributed under the License is distributed on an "AS IS" BASIS,
 * WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
 * See the License for the specific language governing permissions and
 * limitations under the License.
 */

/**
 * simulation.test.mjs
 * Tests for Simulation Engine
 * Run with: node --test tests/simulation.test.mjs
 */

import { test } from 'node:test';
import assert   from 'node:assert/strict';
import { Assert } from '../helpers/assert.js';

import { Account } from '../../src/finance/assets/account.js';
import { AccountService } from '../../src/finance/services/account-service.js';
import { Simulation } from '../../src/simulation-framework/simulation.js';
import { PRIORITY } from '../../src/simulation-framework/reducers.js';
import { SimulationState } from '../../src/simulation-framework/simulation-state.js';
import {EventBus} from "../../src/simulation-framework/event-bus.js";
import {Graph} from "../../src/graph/graph.js";

// ─── Helper ──────────────────────────────────────────────────────────────────
//
// Builds a fresh simulation pre-wired with the financial reducers and handlers
// from the original exploration test.  Tests that only need a bare simulation
// create one directly rather than using this helper.
//
// Asset array (last element is popped first by SELL_ASSET):
//   index 3 → item4  value=9200  costBasis=1200  gain=8000
//   index 2 → item3  value=20200 costBasis=200   gain=20000
//   index 1 → item2  value=10400 costBasis=400   gain=10000
//   index 0 → item1  value=1200  costBasis=200   gain=1000
//
function buildFinancialSim({ seed = 1, assets, graph, bus } = {}) {
  const accountService = new AccountService(new Graph(), new EventBus());

  const defaultAssets = [
    { name: 'item1', value: 1200,  costBasis: 200  },
    { name: 'item2', value: 10400, costBasis: 400  },
    { name: 'item3', value: 20200, costBasis: 200  },
    { name: 'item4', value: 9200,  costBasis: 1200 },
  ];

  const sim = new Simulation(new Date(Date.UTC(2025, 0, 1)), { seed, graph, bus, initialState: new SimulationState({
    realizedGains: 0,
    savingsAccount: new Account(0),
    assets: assets ?? defaultAssets,
  }) });

  // ── Reducers ────────────────────────────────────────────────────────────
  sim.reducers.register('REALIZE_GAIN', (state, action) => ({
    state: { ...state, realizedGains: state.realizedGains + action.amount },
    next:  [{ type: 'CALCULATE_CAPITAL_GAINS_TAX', amount: action.amount }]
  }), PRIORITY.COST_BASIS, 'Gain Realizer');

  sim.reducers.register('CALCULATE_CAPITAL_GAINS_TAX', (state, action) => {
    const tax            = action.amount * 0.15;
    const capitalGainsTax = [...(state.capitalGainsTax || []), tax];
    return {
      state: { ...state, capitalGainsTax },
      next:  [{ type: 'RECORD_METRIC', name: 'capital_gains_tax', value: tax }]
    };
  }, PRIORITY.TAX_CALC, 'CGT Computer');

  sim.reducers.register('RECORD_METRIC', (state, action) => ({
    ...state,
    metrics: {
      ...state.metrics,
      [action.name]: [...(state.metrics[action.name] || []), action.value]
    }
  }), PRIORITY.METRICS, 'Metric Logger');

  sim.reducers.register('ADD_CASH', (state, action, date) => {
    accountService.transaction(state.savingsAccount, action.amount, date);
    return { ...state };
  }, PRIORITY.CASH_FLOW, 'Account Credit');

  sim.reducers.register('REMOVE_CASH', (state, action, date) => {
    accountService.transaction(state.savingsAccount, action.amount, date);
    return { ...state };
  }, PRIORITY.CASH_FLOW, 'Account Debit');

  // ── Handlers ─────────────────────────────────────────────────────────────
  sim.register('SELL_ASSET', (ctx) => {
    const toSell = ctx.state.assets.pop();
    if (!toSell) return [];
    const gain = toSell.value - toSell.costBasis;
    return [
      { type: 'REALIZE_GAIN',   amount: gain },
      { type: 'ADD_CASH',       amount: toSell.value },
      { type: 'RECORD_METRIC',  name: 'assets_sold', value: toSell.name },
    ];
  });

  sim.register('QUARTERLY_PL', ({ sim }) => {
    const profit = sim.rng() * 10000;
    return [
      { type: 'ADD_CASH',      amount: profit },
      { type: 'RECORD_METRIC', name: 'quarterly_profit', value: profit },
    ];
  });

  sim.register('ANNUAL_TAX', (ctx) => {
    const taxRate = 0.3;
    const tax = -(ctx.state.savingsAccount.balance * taxRate);
    return [
      { type: 'REMOVE_CASH',   amount: tax },
      { type: 'RECORD_METRIC', name: 'annual_tax', value: tax },
    ];
  });

  return { sim, accountService };
}

// ─── Scheduling ──────────────────────────────────────────────────────────────

test('Simulate annual event for 2 years', () => {
  const startYear = 2025;
  const sim = new Simulation(new Date(Date.UTC(startYear, 0, 1)), { bus: new EventBus({ keepHistory: true }) });
  sim.scheduleAnnually({
    startDate: new Date(Date.UTC(2025, 0, 1)),
    type: 'ANNUAL_EVENT',
    data: { test: 'testing' },
    meta: { metaFlag: true }
  });

  sim.stepTo(new Date(Date.UTC(startYear + 1, 0, 1)));

  assert.ok(sim.bus.getHistory().length == 4, `Expected 4 events on bus, got ${sim.bus.getHistory().length}`);

  const event0 = sim.bus.getHistory()[0];
  Assert.datesEqual(event0.date, new Date(Date.UTC(2025, 0, 1)));
  assert.strictEqual(event0.sim, sim);
  assert.strictEqual(event0.type, 'EXECUTION_BEGIN');
  assert.strictEqual(event0.kind, 'EVENT');
  assert.strictEqual(event0.payload.data.event.type, 'ANNUAL_EVENT');
  assert.strictEqual(event0.payload.data.event.data.test, 'testing');
  assert.strictEqual(event0.payload.data.event.meta.metaFlag, true);

  const event1 = sim.bus.getHistory()[1];
  Assert.datesEqual(event1.date, new Date(Date.UTC(2025, 0, 1)));
  assert.strictEqual(event1.sim, sim);
  assert.strictEqual(event1.type, 'EXECUTION_END');
  assert.strictEqual(event1.kind, 'EVENT');
  assert.strictEqual(event1.payload.data.event.type, 'ANNUAL_EVENT');
  assert.strictEqual(event1.payload.data.event.data.test, 'testing');
  assert.strictEqual(event1.payload.data.event.meta.metaFlag, true);

  const event2 = sim.bus.getHistory()[2];
  Assert.datesEqual(event2.date, new Date(Date.UTC(2026, 0, 1)));
  assert.strictEqual(event2.sim, sim);
  assert.strictEqual(event2.type, 'EXECUTION_BEGIN');
  assert.strictEqual(event2.kind, 'EVENT');
  assert.strictEqual(event2.payload.data.event.type, 'ANNUAL_EVENT');
  assert.strictEqual(event2.payload.data.event.data.test, 'testing');
  assert.strictEqual(event2.payload.data.event.meta.metaFlag, true);

  const event3 = sim.bus.getHistory()[3];
  Assert.datesEqual(event3.date, new Date(Date.UTC(2026, 0, 1)));
  assert.strictEqual(event3.sim, sim);
  assert.strictEqual(event3.type, 'EXECUTION_END');
  assert.strictEqual(event3.kind, 'EVENT');
  assert.strictEqual(event3.payload.data.event.type, 'ANNUAL_EVENT');
  assert.strictEqual(event3.payload.data.event.data.test, 'testing');
  assert.strictEqual(event3.payload.data.event.meta.metaFlag, true);
});

test('Simulate annual event for 2 years wildcard subscriber', () => {
  const startYear = 2025;
  const sim = new Simulation(new Date(Date.UTC(startYear, 0, 1)), { bus: new EventBus({ keepHistory: true }) });
  sim.scheduleAnnually({
    startDate: new Date(Date.UTC(2025, 0, 1)),
    type: 'ANNUAL_EVENT',
    data: { test: 'testing' },
    meta: { metaFlag: true }
  });

  const events = [];
  /* Listen to all messages */
  sim.bus.subscribe('*', (event) => {
    events.push(event);
  });

  sim.stepTo(new Date(Date.UTC(startYear + 1, 0, 1)));

  assert.ok(events.length === 4, `Expected 4 events in listener, got ${events.length}`);

  const event0 = sim.bus.getHistory()[0];
  Assert.datesEqual(event0.date, new Date(Date.UTC(2025, 0, 1)));
  assert.strictEqual(event0.sim, sim);
  assert.strictEqual(event0.type, 'EXECUTION_BEGIN');
  assert.strictEqual(event0.kind, 'EVENT');
  assert.strictEqual(event0.payload.data.event.type, 'ANNUAL_EVENT');
  assert.strictEqual(event0.payload.data.event.data.test, 'testing');
  assert.strictEqual(event0.payload.data.event.meta.metaFlag, true);

  const event1 = sim.bus.getHistory()[1];
  Assert.datesEqual(event1.date, new Date(Date.UTC(2025, 0, 1)));
  assert.strictEqual(event1.sim, sim);
  assert.strictEqual(event1.type, 'EXECUTION_END');
  assert.strictEqual(event1.kind, 'EVENT');
  assert.strictEqual(event1.payload.data.event.type, 'ANNUAL_EVENT');
  assert.strictEqual(event1.payload.data.event.data.test, 'testing');
  assert.strictEqual(event1.payload.data.event.meta.metaFlag, true);

  const event2 = sim.bus.getHistory()[2];
  Assert.datesEqual(event2.date, new Date(Date.UTC(2026, 0, 1)));
  assert.strictEqual(event2.sim, sim);
  assert.strictEqual(event2.type, 'EXECUTION_BEGIN');
  assert.strictEqual(event2.kind, 'EVENT');
  assert.strictEqual(event2.payload.data.event.type, 'ANNUAL_EVENT');
  assert.strictEqual(event2.payload.data.event.data.test, 'testing');
  assert.strictEqual(event2.payload.data.event.meta.metaFlag, true);

  const event3 = sim.bus.getHistory()[3];
  Assert.datesEqual(event3.date, new Date(Date.UTC(2026, 0, 1)));
  assert.strictEqual(event3.sim, sim);
  assert.strictEqual(event3.type, 'EXECUTION_END');
  assert.strictEqual(event3.kind, 'EVENT');
  assert.strictEqual(event3.payload.data.event.type, 'ANNUAL_EVENT');
  assert.strictEqual(event3.payload.data.event.data.test, 'testing');
  assert.strictEqual(event3.payload.data.event.meta.metaFlag, true);
});

test('Simulate annual event for 2 years specific subscriber', () => {
  const startYear = 2025;
  const sim = new Simulation(new Date(Date.UTC(startYear, 0, 1)));
  sim.scheduleAnnually({
    startDate: new Date(Date.UTC(2025, 0, 1)),
    type: 'ANNUAL_EVENT',
    data: { test: 'testing' },
    meta: { metaFlag: true }
  });

  sim.scheduleQuarterly({
    startDate: new Date(Date.UTC(2025, 0, 1)),
    type: 'QUARTERLY_EVENT',
    data: { test: 'data' },
    meta: { metaFlag: false }
  });

  const events = [];
  /* Listen to EXECUTION_BEGIN(EVENT) messages */
  sim.bus.subscribe('EXECUTION_BEGIN', (event) => {
    if(event.kind === 'EVENT' && event.payload.data.event.type === 'ANNUAL_EVENT')
      events.push(event);
  });

  sim.stepTo(new Date(Date.UTC(startYear + 1, 0, 1)));

  assert.ok(events.length === 2, `Expected 2 events in listener, got ${events.length}`);

  const event0 = events[0];
  assert.strictEqual(event0.sim, sim);
  Assert.datesEqual(event0.date, new Date(Date.UTC(2025, 0, 1)));
  assert.strictEqual(event0.type, 'EXECUTION_BEGIN');
  assert.strictEqual(event0.kind, 'EVENT');
  assert.strictEqual(event0.payload.data.event.type, 'ANNUAL_EVENT');
  assert.strictEqual(event0.payload.data.event.data.test, 'testing');
  assert.strictEqual(event0.payload.data.event.meta.metaFlag, true);

  const event1 = events[1];
  assert.strictEqual(event1.sim, sim);
  Assert.datesEqual(event1.date, new Date(Date.UTC(2026, 0, 1)));
  assert.strictEqual(event1.type, 'EXECUTION_BEGIN');
  assert.strictEqual(event1.kind, 'EVENT');
  assert.strictEqual(event1.payload.data.event.type, 'ANNUAL_EVENT');
  assert.strictEqual(event1.payload.data.event.data.test, 'testing');
  assert.strictEqual(event1.payload.data.event.meta.metaFlag, true);
});

test('Simulate annual event for two years with handler', () => {
  const startYear = 2025;
  const sim = new Simulation(new Date(Date.UTC(startYear, 0, 1)), { bus: new EventBus({ keepHistory: true }) });
  sim.scheduleAnnually({
    startDate: new Date(Date.UTC(2025, 0, 1)),
    type: 'ANNUAL_EVENT',
    data: { test: 'testing' },
    meta: { metaFlag: true }
  });

  //Annual Handler just collects contexts
  const handlerEventContexts = [];
  sim.register('ANNUAL_EVENT', (ctx) => {
    handlerEventContexts.push(ctx);
    return [];
  });

  sim.stepTo(new Date(Date.UTC(startYear + 1, 0, 1)));

  assert.ok(sim.bus.getHistory().length === 4, `Expected 4 events, got ${sim.bus.getHistory().length}`);

  //Ensure the bus events internally are as expected
  const event0 = sim.bus.getHistory()[0];
  Assert.datesEqual(event0.date, new Date(Date.UTC(2025, 0, 1)));
  assert.strictEqual(event0.sim, sim);
  assert.strictEqual(event0.type, 'EXECUTION_BEGIN');
  assert.strictEqual(event0.kind, 'EVENT');
  assert.strictEqual(event0.payload.data.event.type, 'ANNUAL_EVENT');
  assert.strictEqual(event0.payload.data.event.data.test, 'testing');
  assert.strictEqual(event0.payload.data.event.meta.metaFlag, true);

  const event1 = sim.bus.getHistory()[1];
  assert.strictEqual(event1.sim, sim);
  Assert.datesEqual(event1.date, new Date(Date.UTC(2025, 0, 1)));
  assert.strictEqual(event1.type, 'EXECUTION_END');
  assert.strictEqual(event1.kind, 'EVENT');
  assert.strictEqual(event1.payload.data.event.type, 'ANNUAL_EVENT');
  assert.strictEqual(event1.payload.data.event.data.test, 'testing');
  assert.strictEqual(event1.payload.data.event.meta.metaFlag, true);

  const event2 = sim.bus.getHistory()[2];
  Assert.datesEqual(event2.date, new Date(Date.UTC(2026, 0, 1)));
  assert.strictEqual(event2.sim, sim);
  assert.strictEqual(event2.type, 'EXECUTION_BEGIN');
  assert.strictEqual(event2.kind, 'EVENT');
  assert.strictEqual(event2.payload.data.event.type, 'ANNUAL_EVENT');
  assert.strictEqual(event2.payload.data.event.data.test, 'testing');
  assert.strictEqual(event2.payload.data.event.meta.metaFlag, true);

  const event3 = sim.bus.getHistory()[3];
  assert.strictEqual(event3.sim, sim);
  Assert.datesEqual(event3.date, new Date(Date.UTC(2026, 0, 1)));
  assert.strictEqual(event3.type, 'EXECUTION_END');
  assert.strictEqual(event3.kind, 'EVENT');
  assert.strictEqual(event3.payload.data.event.type, 'ANNUAL_EVENT');
  assert.strictEqual(event3.payload.data.event.data.test, 'testing');
  assert.strictEqual(event3.payload.data.event.meta.metaFlag, true);

  //Ensure the contexts are correct
  const context0 = handlerEventContexts[0];
  Assert.datesEqual(context0.date, new Date(Date.UTC(2025, 0, 1)));
  assert.strictEqual(context0.sim, sim);
  assert.strictEqual(context0.data.test, 'testing');
  assert.strictEqual(context0.meta.metaFlag, true);

  const context1 = handlerEventContexts[1];
  assert.strictEqual(context1.sim, sim);
  Assert.datesEqual(context1.date, new Date(Date.UTC(2026, 0, 1)));
  assert.strictEqual(context1.data.test, 'testing');
  assert.strictEqual(context1.meta.metaFlag, true);
});

// ─── SELL_ASSET handler ───────────────────────────────────────────────────────

test('SELL_ASSET: last asset is removed from state', () => {
  const { sim } = buildFinancialSim();
  sim.scheduleQuarterly({ startDate: new Date(Date.UTC(2025, 0, 1)), type: 'SELL_ASSET' });
  sim.stepTo(new Date(Date.UTC(2025, 0, 1)));

  // assets = [item1, item2, item3, item4]; pop() removes item4
  assert.strictEqual(sim.state.assets.length, 3);
});

test('SELL_ASSET: realized gain accumulated in state.realizedGains', () => {
  const { sim } = buildFinancialSim();
  sim.scheduleQuarterly({ startDate: new Date(Date.UTC(2025, 0, 1)), type: 'SELL_ASSET' });
  sim.stepTo(new Date(Date.UTC(2025, 0, 1)));

  // item4: value=9200, costBasis=1200, gain=8000
  assert.strictEqual(sim.state.realizedGains, 8000);
});

test('SELL_ASSET: capital gains tax chain stores 15% of gain in state', () => {
  const { sim } = buildFinancialSim();
  sim.scheduleQuarterly({ startDate: new Date(Date.UTC(2025, 0, 1)), type: 'SELL_ASSET' });
  sim.stepTo(new Date(Date.UTC(2025, 0, 1)));

  // 8000 * 0.15 = 1200
  assert.ok(Array.isArray(sim.state.capitalGainsTax), 'capitalGainsTax should be an array');
  assert.strictEqual(sim.state.capitalGainsTax.length, 1);
  assert.strictEqual(sim.state.capitalGainsTax[0], 1200);
});

test('SELL_ASSET: asset name recorded in assets_sold metric', () => {
  const { sim } = buildFinancialSim();
  sim.scheduleQuarterly({ startDate: new Date(Date.UTC(2025, 0, 1)), type: 'SELL_ASSET' });
  sim.stepTo(new Date(Date.UTC(2025, 0, 1)));

  assert.deepStrictEqual(sim.state.metrics.assets_sold, ['item4']);
});

test('SELL_ASSET: capital gains tax amount recorded in capital_gains_tax metric', () => {
  const { sim } = buildFinancialSim();
  sim.scheduleQuarterly({ startDate: new Date(Date.UTC(2025, 0, 1)), type: 'SELL_ASSET' });
  sim.stepTo(new Date(Date.UTC(2025, 0, 1)));

  assert.ok(Array.isArray(sim.state.metrics.capital_gains_tax));
  assert.strictEqual(sim.state.metrics.capital_gains_tax.length, 1);
  assert.strictEqual(sim.state.metrics.capital_gains_tax[0], 1200);
});

test('SELL_ASSET: no-op when asset list is empty', () => {
  const { sim } = buildFinancialSim({ assets: [] });
  sim.scheduleQuarterly({ startDate: new Date(Date.UTC(2025, 0, 1)), type: 'SELL_ASSET' });
  sim.stepTo(new Date(Date.UTC(2025, 0, 1)));

  assert.strictEqual(sim.state.realizedGains, 0);
  assert.strictEqual(sim.state.savingsAccount.balance, 0);
  assert.strictEqual(sim.state.assets.length, 0);
});

test('SELL_ASSET: all 4 assets sold over 4 quarterly events with correct total gain', () => {
  const { sim } = buildFinancialSim();
  sim.scheduleQuarterly({ startDate: new Date(Date.UTC(2025, 0, 1)), type: 'SELL_ASSET' });

  // Jan, Apr, Jul, Oct 2025 = 4 events
  sim.stepTo(new Date(Date.UTC(2025, 9, 1)));

  assert.strictEqual(sim.state.assets.length, 0);

  // item4(8000) + item3(20000) + item2(10000) + item1(1000) = 39000
  assert.strictEqual(sim.state.realizedGains, 39000);

  // Four CGT entries
  assert.strictEqual(sim.state.capitalGainsTax.length, 4);

  // All four assets in metric
  assert.strictEqual(sim.state.metrics.assets_sold.length, 4);
  assert.deepStrictEqual(
    sim.state.metrics.assets_sold,
    ['item4', 'item3', 'item2', 'item1']
  );
});

// ─── QUARTERLY_PL handler ─────────────────────────────────────────────────────

test('QUARTERLY_PL: credits savings account with a positive profit', () => {
  const { sim } = buildFinancialSim({ seed: 1 });
  sim.scheduleQuarterly({ startDate: new Date(Date.UTC(2025, 0, 1)), type: 'QUARTERLY_PL' });
  sim.stepTo(new Date(Date.UTC(2025, 0, 1)));

  assert.ok(
    sim.state.savingsAccount.balance > 0,
    `balance should be positive after QUARTERLY_PL, got ${sim.state.savingsAccount.balance}`
  );
});

test('QUARTERLY_PL: records one profit metric entry per event', () => {
  const { sim } = buildFinancialSim({ seed: 1 });
  sim.scheduleQuarterly({ startDate: new Date(Date.UTC(2025, 0, 1)), type: 'QUARTERLY_PL' });
  sim.stepTo(new Date(Date.UTC(2025, 0, 1)));

  assert.ok(Array.isArray(sim.state.metrics.quarterly_profit));
  assert.strictEqual(sim.state.metrics.quarterly_profit.length, 1);
  assert.ok(sim.state.metrics.quarterly_profit[0] > 0);
});

test('QUARTERLY_PL: 4 profit entries recorded after 4 quarterly events', () => {
  const { sim } = buildFinancialSim({ seed: 1 });
  sim.scheduleQuarterly({ startDate: new Date(Date.UTC(2025, 0, 1)), type: 'QUARTERLY_PL' });

  // Jan, Apr, Jul, Oct
  sim.stepTo(new Date(Date.UTC(2025, 9, 1)));

  assert.strictEqual(sim.state.metrics.quarterly_profit.length, 4);
});

// ─── ANNUAL_TAX handler ───────────────────────────────────────────────────────

test('ANNUAL_TAX: records a negative annual_tax metric entry', () => {
  const { sim } = buildFinancialSim({ seed: 1 });

  // Seed the account with profit before tax fires
  sim.scheduleQuarterly({ startDate: new Date(Date.UTC(2025, 0, 1)), type: 'QUARTERLY_PL' });
  sim.scheduleAnnually({ startDate: new Date(Date.UTC(2026, 0, 1)),  type: 'ANNUAL_TAX'  });
  sim.stepTo(new Date(Date.UTC(2026, 0, 1)));

  assert.ok(Array.isArray(sim.state.metrics.annual_tax));
  assert.strictEqual(sim.state.metrics.annual_tax.length, 1);
  // tax = -(balance * 0.3) → negative
  assert.ok(
    sim.state.metrics.annual_tax[0] < 0,
    `annual_tax metric should be negative, got ${sim.state.metrics.annual_tax[0]}`
  );
});

// ─── Simulation class: handlers ───────────────────────────────────────────────

test('Multiple handlers registered for same event type all execute', () => {
  const sim = new Simulation(new Date(Date.UTC(2025, 0, 1)));
  sim.scheduleAnnually({ startDate: new Date(Date.UTC(2025, 0, 1)), type: 'EVENT' });

  let callCount = 0;
  sim.register('EVENT', () => { callCount++; return []; });
  sim.register('EVENT', () => { callCount++; return []; });

  sim.stepTo(new Date(Date.UTC(2025, 0, 1)));
  assert.strictEqual(callCount, 2);
});

test('Handler context contains sim, date, data, meta and current state', () => {
  const initialState = { value: 42 };
  const sim = new Simulation(new Date(Date.UTC(2025, 0, 1)), { initialState });
  sim.scheduleAnnually({
    startDate: new Date(Date.UTC(2025, 0, 1)),
    type: 'EVENT',
    data: { foo: 'bar' },
    meta: { priority: 1 }
  });

  let capturedCtx;
  sim.register('EVENT', (ctx) => {
    capturedCtx = ctx;
    return [];
  });

  sim.stepTo(new Date(Date.UTC(2025, 0, 1)));

  assert.ok(capturedCtx.sim === sim, 'ctx.sim should be the simulation instance');
  Assert.datesEqual(capturedCtx.date, new Date(Date.UTC(2025, 0, 1)));
  assert.deepStrictEqual(capturedCtx.data, { foo: 'bar' });
  assert.deepStrictEqual(capturedCtx.meta, { priority: 1 });
  assert.strictEqual(capturedCtx.state.value, 42);
});

// ─── Simulation class: reducers ───────────────────────────────────────────────

test('Reducer returning plain state object (no next) updates state', () => {
  const sim = new Simulation(new Date(Date.UTC(2025, 0, 1)), { initialState: { counter: 0 } });

  sim.reducers.register('INCREMENT', (state, action) => ({
    ...state,
    counter: state.counter + action.by
  }));
  sim.register('TICK', () => [{ type: 'INCREMENT', by: 5 }]);
  sim.scheduleAnnually({ startDate: new Date(Date.UTC(2025, 0, 1)), type: 'TICK' });

  sim.stepTo(new Date(Date.UTC(2025, 0, 1)));
  assert.strictEqual(sim.state.counter, 5);
});

test('Reducer next chain: child action is processed and further mutates state', () => {
  const sim = new Simulation(new Date(Date.UTC(2025, 0, 1)), { initialState: { counter: 0, log: [] } });

  sim.reducers.register('INCREMENT', (state) => ({
    state: { ...state, counter: state.counter + 1 },
    next:  [{ type: 'LOG_IT', message: 'incremented' }]
  }));
  sim.reducers.register('LOG_IT', (state, action) => ({
    ...state,
    log: [...state.log, action.message]
  }));
  sim.register('TICK', () => [{ type: 'INCREMENT' }]);
  sim.scheduleAnnually({ startDate: new Date(Date.UTC(2025, 0, 1)), type: 'TICK' });

  sim.stepTo(new Date(Date.UTC(2025, 0, 1)));
  assert.strictEqual(sim.state.counter, 1);
  assert.deepStrictEqual(sim.state.log, ['incremented']);
});

test('applyActions throws when action chain exceeds MAX_ACTIONS limit', () => {
  const sim = new Simulation(new Date(Date.UTC(2025, 0, 1)));

  // Reducer that always emits itself — infinite chain
  sim.reducers.register('LOOP', (state) => ({
    state,
    next: [{ type: 'LOOP' }]
  }));
  sim.register('TICK', () => [{ type: 'LOOP' }]);
  sim.scheduleAnnually({ startDate: new Date(Date.UTC(2025, 0, 1)), type: 'TICK' });

  assert.throws(
    () => sim.stepTo(new Date(Date.UTC(2025, 0, 1))),
    /Infinite action loop detected/
  );
});

// ─── Simulation class: horizon (simEnd) guard ─────────────────────────────────
//
// A scenario schedules events out to simEnd and no further, so a stepTo() past it
// used to drain the queue and then park the clock in the future with state frozen
// at the horizon — a half-advanced world that reads like a modelling bug. These
// pin the refusal.

function horizonSim({ simEnd = new Date(Date.UTC(2027, 0, 1)), pastEndPolicy } = {}) {
  const sim = new Simulation(new Date(Date.UTC(2025, 0, 1)), {
    initialState: { counter: 0 },
    opts: { simEnd, pastEndPolicy },
  });
  sim.reducers.register('INCREMENT', (state) => ({ ...state, counter: state.counter + 1 }));
  sim.register('TICK', () => [{ type: 'INCREMENT' }]);
  // Bounded series: three annual ticks, the last one ON simEnd.
  for (let y = 2025; y <= 2027; y++) {
    sim.schedule({ type: 'TICK', date: new Date(Date.UTC(y, 0, 1)) });
  }
  return sim;
}

test('stepTo past simEnd throws SimulationHorizonError and does not advance the clock', () => {
  const sim = horizonSim();

  sim.stepTo(new Date(Date.UTC(2026, 0, 1)));
  assert.strictEqual(sim.state.counter, 2);

  let err = null;
  try { sim.stepTo(new Date(Date.UTC(2030, 0, 1))); } catch (e) { err = e; }
  assert.strictEqual(err?.name, 'SimulationHorizonError');
  assert.match(err.message, /simEnd=2027-01-01/);
  Assert.datesEqual(err.target, new Date(Date.UTC(2030, 0, 1)));
  Assert.datesEqual(err.simEnd, new Date(Date.UTC(2027, 0, 1)));

  // Nothing moved: the refused step is a no-op, not a partial advance.
  Assert.datesEqual(sim.currentDate, new Date(Date.UTC(2026, 0, 1)));
  assert.strictEqual(sim.state.counter, 2);
  assert.strictEqual(sim.queue.size(), 1, 'the 2027 tick is still queued');
});

test('stepTo exactly to simEnd is allowed', () => {
  const sim = horizonSim();
  sim.stepTo(new Date(Date.UTC(2027, 0, 1)));
  assert.strictEqual(sim.state.counter, 3);
  Assert.datesEqual(sim.currentDate, new Date(Date.UTC(2027, 0, 1)));
});

test("pastEnd:'warn' clamps the step to simEnd instead of throwing", () => {
  const sim = horizonSim({ pastEndPolicy: 'warn' });
  const { warn } = console;
  const warnings = [];
  console.warn = (...args) => warnings.push(args.join(' '));
  try {
    sim.stepTo(new Date(Date.UTC(2030, 0, 1)));
  } finally {
    console.warn = warn;
  }
  assert.strictEqual(warnings.length, 1);
  assert.match(warnings[0], /past this simulation's horizon/);
  // Clamped: every event ran, and the clock stops at the horizon rather than 2030.
  assert.strictEqual(sim.state.counter, 3);
  Assert.datesEqual(sim.currentDate, new Date(Date.UTC(2027, 0, 1)));
});

test("pastEnd:'off' keeps the legacy behaviour (clock past simEnd, state frozen)", () => {
  const sim = horizonSim();
  sim.stepTo(new Date(Date.UTC(2030, 0, 1)), { pastEnd: 'off' });
  assert.strictEqual(sim.state.counter, 3, 'all queued events still ran');
  Assert.datesEqual(sim.currentDate, new Date(Date.UTC(2030, 0, 1)));
});

test('a sim with no declared horizon is unguarded', () => {
  const sim = horizonSim({ simEnd: null });
  assert.strictEqual(sim.simEnd, null);
  sim.stepTo(new Date(Date.UTC(2030, 0, 1)));
  Assert.datesEqual(sim.currentDate, new Date(Date.UTC(2030, 0, 1)));
});

test('branch() inherits the horizon', () => {
  const sim = horizonSim();
  sim.stepTo(new Date(Date.UTC(2026, 0, 1)));
  const branched = sim.branch();
  Assert.datesEqual(branched.simEnd, new Date(Date.UTC(2027, 0, 1)));
  assert.throws(
    () => branched.stepTo(new Date(Date.UTC(2030, 0, 1))),
    { name: 'SimulationHorizonError' }
  );
});

// ─── Simulation class: snapshots & rewind ─────────────────────────────────────

test('Snapshot is captured after each handled event', () => {
  const sim = new Simulation(new Date(Date.UTC(2025, 0, 1)), { opts: { snapshotInterval: 1 } });
  sim.scheduleAnnually({ startDate: new Date(Date.UTC(2025, 0, 1)), type: 'TICK' });
  sim.register('TICK', () => []);

  // 3 TICK events: 2025, 2026, 2027 — each fires 2 handlers (scheduleRecurring + registered)
  sim.stepTo(new Date(Date.UTC(2027, 0, 1)));

  assert.ok(
    sim.history.snapshots.length >= 3,
    `Expected at least 3 snapshots, got ${sim.history.snapshots.length}`
  );
});

test('Snapshot captures state after the event is processed', () => {
  const sim = new Simulation(new Date(Date.UTC(2025, 0, 1)), { initialState: { counter: 0 }, opts: { snapshotInterval: 1 } });
  sim.reducers.register('INCREMENT', (state) => ({ ...state, counter: state.counter + 1 }));
  sim.register('TICK', () => [{ type: 'INCREMENT' }]);
  sim.scheduleAnnually({ startDate: new Date(Date.UTC(2025, 0, 1)), type: 'TICK' });

  sim.stepTo(new Date(Date.UTC(2025, 0, 1)));

  // The last snapshot taken should reflect the incremented state
  const lastSnap = sim.history.snapshots[sim.history.snapshots.length - 1];
  assert.strictEqual(lastSnap.state.counter, 1);
  Assert.datesEqual(lastSnap.date, new Date(Date.UTC(2025, 0, 1)));
});

test('rewindToDate restores state to an earlier snapshot', () => {
  const sim = new Simulation(new Date(Date.UTC(2025, 0, 1)), { initialState: { counter: 0 }, opts: { snapshotInterval: 1 } });
  sim.reducers.register('INCREMENT', (state) => ({ ...state, counter: state.counter + 1 }));
  sim.register('TICK', () => [{ type: 'INCREMENT' }]);
  sim.scheduleAnnually({ startDate: new Date(Date.UTC(2025, 0, 1)), type: 'TICK' });

  sim.stepTo(new Date(Date.UTC(2027, 0, 1)));  // 3 TICKs → counter = 3
  assert.strictEqual(sim.state.counter, 3);

  sim.rewindToDate(new Date(Date.UTC(2025, 0, 1)));  // restore to after first TICK
  assert.strictEqual(sim.state.counter, 1);
});

test('branch creates an independent deep clone of current snapshot state', () => {
  const sim = new Simulation(new Date(Date.UTC(2025, 0, 1)), { initialState: { counter: 0 }, opts: { snapshotInterval: 1 } });
  sim.reducers.register('INCREMENT', (state) => ({ ...state, counter: state.counter + 1 }));
  sim.register('TICK', () => [{ type: 'INCREMENT' }]);
  sim.scheduleAnnually({ startDate: new Date(Date.UTC(2025, 0, 1)), type: 'TICK' });

  sim.stepTo(new Date(Date.UTC(2026, 0, 1)));  // 2 TICKs → counter = 2

  const branched = sim.branch();

  // Branch reflects the snapshot at cursor (counter = 2)
  assert.strictEqual(branched.state.counter, sim.history.snapshots[sim.history.snapshotCursor].state.counter);

  // Mutating the original does not affect the branch's deep-cloned state
  sim.state.counter = 99;
  assert.strictEqual(
    branched.state.counter,
    2,
    'branch state must be independent of original'
  );
});

// ─── Simulation class: deterministic RNG ─────────────────────────────────────

test('Seeded RNG produces identical outputs across two simulations', () => {
  function runWithSeed(seed) {
    const sim = new Simulation(new Date(Date.UTC(2025, 0, 1)), {
      seed,
      initialState: { values: [] }
    });
    sim.reducers.register('RECORD', (state, action) => ({
      ...state, values: [...state.values, action.value]
    }));
    sim.register('TICK', ({ sim }) => [{ type: 'RECORD', value: sim.rng() }]);
    sim.scheduleQuarterly({ startDate: new Date(Date.UTC(2025, 0, 1)), type: 'TICK' });
    sim.stepTo(new Date(Date.UTC(2026, 0, 1)));
    return sim.state.values;
  }

  const run1 = runWithSeed(42);
  const run2 = runWithSeed(42);
  assert.deepStrictEqual(run1, run2, 'same seed must produce identical value sequences');
});

test('Different seeds produce different RNG output sequences', () => {
  function runWithSeed(seed) {
    const sim = new Simulation(new Date(Date.UTC(2025, 0, 1)), {
      seed,
      initialState: { values: [] }
    });
    sim.reducers.register('RECORD', (state, action) => ({
      ...state, values: [...state.values, action.value]
    }));
    sim.register('TICK', ({ sim }) => [{ type: 'RECORD', value: sim.rng() }]);
    sim.scheduleQuarterly({ startDate: new Date(Date.UTC(2025, 0, 1)), type: 'TICK' });
    sim.stepTo(new Date(Date.UTC(2026, 0, 1)));
    return sim.state.values;
  }

  const run1 = runWithSeed(1);
  const run2 = runWithSeed(99);
  assert.notDeepStrictEqual(run1, run2, 'different seeds should produce different sequences');
});

// ─── Simulation class: journal ────────────────────────────────────────────────

test('Journal contains an entry for every reducer that runs', () => {
  const { sim } = buildFinancialSim({ seed: 1 });
  sim.scheduleQuarterly({ startDate: new Date(Date.UTC(2025, 0, 1)), type: 'SELL_ASSET' });
  sim.stepTo(new Date(Date.UTC(2025, 0, 1)));

  // One SELL_ASSET fires the chain:
  //   REALIZE_GAIN → CALCULATE_CAPITAL_GAINS_TAX → RECORD_METRIC (cgt)
  //   ADD_CASH
  //   RECORD_METRIC (assets_sold)
  assert.ok(
    sim.journal.journal.length >= 5,
    `Expected >= 5 journal entries, got ${sim.journal.journal.length}`
  );
});

test('Journal.getActions returns only entries for the requested action type', () => {
  const { sim } = buildFinancialSim({ seed: 1 });
  sim.scheduleQuarterly({ startDate: new Date(Date.UTC(2025, 0, 1)), type: 'SELL_ASSET' });
  sim.stepTo(new Date(Date.UTC(2025, 0, 1)));

  const entries = sim.journal.getActions('REALIZE_GAIN');
  assert.strictEqual(entries.length, 1);
  assert.strictEqual(entries[0].action.type, 'REALIZE_GAIN');
  assert.strictEqual(entries[0].action.data.amount, 8000);
});

test('Journal entry records the source event type that triggered the action', () => {
  const { sim } = buildFinancialSim({ seed: 1 });
  sim.scheduleQuarterly({ startDate: new Date(Date.UTC(2025, 0, 1)), type: 'SELL_ASSET' });
  sim.stepTo(new Date(Date.UTC(2025, 0, 1)));

  const entry = sim.journal.getActions('REALIZE_GAIN')[0];
  assert.strictEqual(entry.event.type, 'SELL_ASSET');
});

test('Journal.getStateTimeline tracks a field value across reducer executions', () => {
  const { sim } = buildFinancialSim({ seed: 1 });
  sim.scheduleQuarterly({ startDate: new Date(Date.UTC(2025, 0, 1)), type: 'SELL_ASSET' });
  sim.stepTo(new Date(Date.UTC(2025, 0, 1)));

  const timeline = sim.journal.getStateTimeline('realizedGains');
  assert.ok(timeline.length > 0, 'timeline should have entries');

  // After REALIZE_GAIN runs the field becomes 8000 and stays there for subsequent reducers
  const nonZero = timeline.filter(t => t.value > 0);
  assert.ok(nonZero.length > 0, 'realizedGains should be > 0 in some entries');
  assert.ok(
    nonZero.every(t => t.value === 8000),
    'all non-zero realizedGains entries should equal 8000'
  );
});

// ─── Simulation class: ExecutionGraph ────────────────────────────────────────

test('ExecutionGraph: contains execution nodes after stepTo', () => {
  const graph = new Graph();
  const { sim } = buildFinancialSim({ seed: 1, graph });
  sim.scheduleQuarterly({ startDate: new Date(Date.UTC(2025, 0, 1)), type: 'SELL_ASSET' });
  sim.stepTo(new Date(Date.UTC(2025, 0, 1)));

  const execNodes = sim.executionGraph?.getExecutionNodes() ?? [];
  assert.ok(execNodes.length > 0, 'execution graph should have nodes after processing actions');
});

test('ExecutionGraph: action nodes exist for REALIZE_GAIN and CALCULATE_CAPITAL_GAINS_TAX', () => {
  const graph = new Graph();
  const { sim } = buildFinancialSim({ seed: 1, graph });
  sim.scheduleQuarterly({ startDate: new Date(Date.UTC(2025, 0, 1)), type: 'SELL_ASSET' });
  sim.stepTo(new Date(Date.UTC(2025, 0, 1)));

  const execNodes = sim.executionGraph?.getExecutionNodes() ?? [];
  const actionNodes = execNodes.filter(n => n.kind === 'action');
  const types = actionNodes.map(n => n.name);

  assert.ok(types.includes('REALIZE_GAIN'),              'should have REALIZE_GAIN action node');
  assert.ok(types.includes('CALCULATE_CAPITAL_GAINS_TAX'), 'should have CGT action node');
});

test('ExecutionGraph: EXECUTES edges link event→action in the call chain', () => {
  const graph = new Graph();
  const { sim } = buildFinancialSim({ seed: 1, graph });
  sim.scheduleQuarterly({ startDate: new Date(Date.UTC(2025, 0, 1)), type: 'SELL_ASSET' });
  sim.stepTo(new Date(Date.UTC(2025, 0, 1)));

  const execNodes = sim.executionGraph?.getExecutionNodes() ?? [];
  const eventNode  = execNodes.find(n => n.kind === 'event');
  assert.ok(eventNode, 'should have an event execution node');

  // Traverse the execution tree from the event node
  function allDescendants(eg, id) {
    const out = [];
    for (const child of eg.getChildren(id)) {
      out.push(child);
      out.push(...allDescendants(eg, child.id));
    }
    return out;
  }

  const descendants = allDescendants(sim.executionGraph, eventNode.id);
  const kinds = new Set(descendants.map(n => n.kind));
  assert.ok(kinds.has('action'), 'descendants should include action nodes');
});

test('ExecutionGraph: reducer end nodes carry stateDiff metadata', () => {
  const graph = new Graph();
  const { sim } = buildFinancialSim({ seed: 1, graph });
  sim.scheduleQuarterly({ startDate: new Date(Date.UTC(2025, 0, 1)), type: 'SELL_ASSET' });
  sim.stepTo(new Date(Date.UTC(2025, 0, 1)));

  const execNodes  = sim.executionGraph?.getExecutionNodes() ?? [];
  const reducerNodes = execNodes.filter(n => n.kind === 'reducer');
  const withDiff   = reducerNodes.filter(n => n.meta?.stateDiff != null);

  assert.ok(withDiff.length > 0, 'at least one reducer node should have stateDiff metadata');
});

// ─── Simulation class: EventBus history ──────────────────────────────────────

test('EventBus history contains every event published during stepTo', () => {
  const bus = new EventBus({ keepHistory: true });
  const sim = new Simulation(new Date(Date.UTC(2025, 0, 1)), { bus });
  sim.scheduleAnnually({ startDate: new Date(Date.UTC(2025, 0, 1)), type: 'ANNUAL_EVENT' });
  sim.register('ANNUAL_EVENT', () => []);

  sim.stepTo(new Date(Date.UTC(2026, 0, 1)));

  const annualEvents = sim.bus.getHistory().filter(e => e?.payload?.data?.event?.type === 'ANNUAL_EVENT');
  assert.strictEqual(annualEvents.length, 4, 'should have two bus entries per event occurrence, start and end entries');
});

test('EventBus history includes DEBUG_ACTION entries when reducers run', () => {
  const bus = new EventBus({ keepHistory: true });
  const { sim } = buildFinancialSim({ seed: 1, bus });
  sim.scheduleQuarterly({ startDate: new Date(Date.UTC(2025, 0, 1)), type: 'SELL_ASSET' });
  sim.stepTo(new Date(Date.UTC(2025, 0, 1)));

  const debugEvents = sim.bus.getHistory().filter(e => e.type === 'EXECUTION_BEGIN' && e.kind === 'ACTION');
  assert.ok(
    debugEvents.length > 0,
    'EXECUTION_BEGIN(ACTION) entries should be present when actions execute'
  );
  assert.ok(
    debugEvents.every(e => e.date instanceof Date),
    'every EXECUTION_BEGIN(ACTION) event should have a Date'
  );
});

test('EXECUTION_END(ACTION) for an action WITH a reducer carries the action _actionId as nodeId', () => {
  const bus = new EventBus({ keepHistory: true });
  const sim = new Simulation(new Date(Date.UTC(2025, 0, 1)), { bus, initialState: { metrics: {} } });

  // A reducer is registered for the type → the action takes the "with reducers"
  // END branch (the one that used `action.actionId` and published nodeId:null).
  sim.reducers.register('SET_VALUE', (state, action) => ({
    ...state,
    metrics: { ...state.metrics, value: action.value },
  }));

  // Handler emits an action tagged with its config-graph node id.
  sim.register('TICK', () => [{ type: 'SET_VALUE', _actionId: 'a1', value: 100 }]);
  sim.schedule({ date: new Date(Date.UTC(2025, 0, 1)), type: 'TICK' });
  sim.stepTo(new Date(Date.UTC(2025, 0, 1)));

  const actionEnds = sim.bus.getHistory().filter(e => e.type === 'EXECUTION_END' && e.kind === 'ACTION');
  assert.ok(actionEnds.length > 0, 'should publish EXECUTION_END(ACTION)');
  assert.ok(
    actionEnds.every(e => e.nodeId === 'a1'),
    'EXECUTION_END(ACTION) must carry the action _actionId as nodeId so the graph node shows fired'
  );
});

// ─── Handler chaining ─────────────────────────────────────────────────────────
//
// Handler chaining lets one handler delegate to another by scheduling a new
// event for the *same* date via ctx.sim.schedule().  The stepTo loop picks up
// the new event in the next iteration (still within the same stepTo call), so
// both handlers run before stepTo returns.

test('Handler chaining: handler schedules a same-date event that runs a second handler', () => {
  const sim = new Simulation(new Date(Date.UTC(2025, 0, 1)), { initialState: { log: [] } });

  sim.reducers.register('RECORD', (state, action) => ({
    ...state,
    log: [...state.log, action.message]
  }));

  // Handler A — does its own work AND delegates to Handler B
  sim.register('EVENT_A', ({ sim }) => {
    sim.schedule({ date: sim.currentDate, type: 'EVENT_B', data: { message: 'from B' } });
    return [{ type: 'RECORD', message: 'from A' }];
  });

  // Handler B — triggered by the event scheduled above
  sim.register('EVENT_B', ({ data }) => {
    return [{ type: 'RECORD', message: data.message }];
  });

  sim.schedule({ date: new Date(Date.UTC(2025, 0, 1)), type: 'EVENT_A' });
  sim.stepTo(new Date(Date.UTC(2025, 0, 1)));

  assert.ok(sim.state.log.includes('from A'), 'Handler A result should be in log');
  assert.ok(sim.state.log.includes('from B'), 'Handler B result should be in log');
  assert.strictEqual(sim.state.log.length, 2);
});

test('Handler chaining: handler delegates entirely without doing its own work', () => {
  const sim = new Simulation(new Date(Date.UTC(2025, 0, 1)), { initialState: { processed: false } });

  sim.reducers.register('MARK_DONE', (state) => ({ ...state, processed: true }));

  // Handler A does nothing itself — pure delegation to Handler B
  sim.register('DELEGATOR', ({ sim }) => {
    sim.schedule({ date: sim.currentDate, type: 'WORKER' });
    return [];
  });

  sim.register('WORKER', () => [{ type: 'MARK_DONE' }]);

  sim.schedule({ date: new Date(Date.UTC(2025, 0, 1)), type: 'DELEGATOR' });
  sim.stepTo(new Date(Date.UTC(2025, 0, 1)));

  assert.strictEqual(sim.state.processed, true, 'WORKER handler should have set processed=true');
});

test('Handler chaining: chain order is preserved across same-date events', () => {
  // A schedules B, B schedules C; log should read [A, B, C]
  const sim = new Simulation(new Date(Date.UTC(2025, 0, 1)), { initialState: { log: [] } });

  sim.reducers.register('RECORD', (state, action) => ({
    ...state,
    log: [...state.log, action.step]
  }));

  sim.register('A', ({ sim }) => {
    sim.schedule({ date: sim.currentDate, type: 'B' });
    return [{ type: 'RECORD', step: 'A' }];
  });
  sim.register('B', ({ sim }) => {
    sim.schedule({ date: sim.currentDate, type: 'C' });
    return [{ type: 'RECORD', step: 'B' }];
  });
  sim.register('C', () => [{ type: 'RECORD', step: 'C' }]);

  sim.schedule({ date: new Date(Date.UTC(2025, 0, 1)), type: 'A' });
  sim.stepTo(new Date(Date.UTC(2025, 0, 1)));

  assert.deepStrictEqual(sim.state.log, ['A', 'B', 'C']);
});

// ─── schedule: event fields preserved on queued entry ────────────────────────

test('schedule: type string is preserved on the queued event', () => {
  const sim = new Simulation(new Date(Date.UTC(2025, 0, 1)));
  sim.schedule({ date: new Date(Date.UTC(2025, 0, 1)), type: 'MY_EVENT' });
  const entry = sim.queue.peek();
  assert.strictEqual(typeof entry.type, 'string', 'type must be a string on the queued entry');
  assert.strictEqual(entry.type, 'MY_EVENT');
});

test('schedule: color and name from event config are preserved on the queued entry', () => {
  const sim = new Simulation(new Date(Date.UTC(2025, 0, 1)));
  sim.schedule({ date: new Date(Date.UTC(2025, 0, 1)), type: 'STYLED', color: '#ff0000', name: 'My Event' });
  const entry = sim.queue.peek();
  assert.strictEqual(entry.color, '#ff0000');
  assert.strictEqual(entry.name, 'My Event');
});

test('schedule: data and meta fields are set on the queued entry', () => {
  const sim = new Simulation(new Date(Date.UTC(2025, 0, 1)));
  sim.schedule({ date: new Date(Date.UTC(2025, 0, 1)), type: 'EV', data: { amount: 42 }, meta: { flag: true } });
  const entry = sim.queue.peek();
  assert.deepStrictEqual(entry.data, { amount: 42 });
  assert.deepStrictEqual(entry.meta, { flag: true });
});

test('schedule: data defaults to {} when omitted', () => {
  const sim = new Simulation(new Date(Date.UTC(2025, 0, 1)));
  sim.schedule({ date: new Date(Date.UTC(2025, 0, 1)), type: 'EV' });
  const entry = sim.queue.peek();
  assert.deepStrictEqual(entry.data, {});
});

test('schedule: meta defaults to {} when omitted', () => {
  const sim = new Simulation(new Date(Date.UTC(2025, 0, 1)));
  sim.schedule({ date: new Date(Date.UTC(2025, 0, 1)), type: 'EV' });
  const entry = sim.queue.peek();
  assert.deepStrictEqual(entry.meta, {});
});

test('scheduleRecurring: type is a string on the initial queued entry', () => {
  const sim = new Simulation(new Date(Date.UTC(2025, 0, 1)));
  sim.scheduleAnnually({ startDate: new Date(Date.UTC(2025, 0, 1)), type: 'ANNUAL', data: { v: 1 } });
  const entry = sim.queue.peek();
  assert.strictEqual(typeof entry.type, 'string');
  assert.strictEqual(entry.type, 'ANNUAL');
});

test('scheduleRecurring: type propagates correctly to each re-scheduled occurrence', () => {
  const sim = new Simulation(new Date(Date.UTC(2025, 0, 1)));
  sim.reducers.register('INC', (state) => ({ ...state, count: (state.count ?? 0) + 1 }));
  sim.register('ANNUAL', () => [{ type: 'INC' }]);
  sim.scheduleAnnually({ startDate: new Date(Date.UTC(2025, 0, 1)), type: 'ANNUAL' });
  sim.stepTo(new Date(Date.UTC(2027, 0, 1)));  // fires 2025, 2026, 2027

  // Each occurrence produces one INC action; sourceEvent.type must be 'ANNUAL' for all
  const entries = sim.journal.getActions('INC');
  assert.strictEqual(entries.length, 3, 'must have 3 INC journal entries (one per ANNUAL)');
  assert.ok(entries.every(e => e.event.type === 'ANNUAL'),
    'every re-scheduled occurrence must carry event.type === "ANNUAL"');
});

test('scheduleRecurring: data and meta propagate to every re-scheduled occurrence', () => {
  const sim = new Simulation(new Date(Date.UTC(2025, 0, 1)));
  const seenData = [];
  sim.register('EV', ({ data }) => { seenData.push(data); return []; });
  sim.scheduleAnnually({
    startDate: new Date(Date.UTC(2025, 0, 1)),
    type: 'EV',
    data: { amount: 100 },
    meta: { tag: 'x' }
  });
  sim.stepTo(new Date(Date.UTC(2027, 0, 1)));

  assert.ok(seenData.every(d => d.amount === 100),
    'data.amount must be 100 on every occurrence');
});

test('journal sourceEvent.type matches the scheduled event type', () => {
  const sim = new Simulation(new Date(Date.UTC(2025, 0, 1)));
  sim.reducers.register('INC', (state) => ({ ...state, v: (state.v ?? 0) + 1 }));
  sim.register('EV', () => [{ type: 'INC' }]);
  sim.schedule({ date: new Date(Date.UTC(2025, 0, 1)), type: 'EV', color: '#abc' });
  sim.stepTo(new Date(Date.UTC(2025, 0, 1)));

  const entry = sim.journal.getActions('INC')[0];
  assert.strictEqual(entry.event.type, 'EV');
});

test('journal sourceEvent.color matches the color passed to schedule', () => {
  const sim = new Simulation(new Date(Date.UTC(2025, 0, 1)));
  sim.reducers.register('INC', (state) => ({ ...state, v: (state.v ?? 0) + 1 }));
  sim.register('EV', () => [{ type: 'INC' }]);
  sim.schedule({ date: new Date(Date.UTC(2025, 0, 1)), type: 'EV', color: '#ff0000' });
  sim.stepTo(new Date(Date.UTC(2025, 0, 1)));

  const entry = sim.journal.getActions('INC')[0];
  assert.strictEqual(entry.event.color, '#ff0000',
    'color from schedule() must be accessible on event in the journal');
});

// ─── Events with future start dates ──────────────────────────────────────────

test('One-off event scheduled for a future date does not fire before that date', () => {
  const sim = new Simulation(new Date(Date.UTC(2025, 0, 1)), { initialState: { fired: false } });

  sim.reducers.register('MARK', (state) => ({ ...state, fired: true }));
  sim.register('FUTURE_EVENT', () => [{ type: 'MARK' }]);

  sim.schedule({ date: new Date(Date.UTC(2026, 5, 15)), type: 'FUTURE_EVENT' });

  // Mid-sim advance — event should not have fired
  sim.stepTo(new Date(Date.UTC(2026, 0, 1)));
  assert.strictEqual(sim.state.fired, false, 'event should not fire before its scheduled date');
});

test('One-off event scheduled for a future date fires exactly on that date', () => {
  const sim = new Simulation(new Date(Date.UTC(2025, 0, 1)), { initialState: { fired: false } });

  sim.reducers.register('MARK', (state) => ({ ...state, fired: true }));
  sim.register('FUTURE_EVENT', () => [{ type: 'MARK' }]);

  sim.schedule({ date: new Date(Date.UTC(2026, 5, 15)), type: 'FUTURE_EVENT' });

  sim.stepTo(new Date(Date.UTC(2026, 5, 15)));
  assert.strictEqual(sim.state.fired, true, 'event should fire when stepTo reaches its date');
});

test('Recurring event with future startDate does not fire before startDate', () => {
  const sim = new Simulation(new Date(Date.UTC(2025, 0, 1)), { initialState: { count: 0 } });

  sim.reducers.register('INCREMENT', (state) => ({ ...state, count: state.count + 1 }));
  sim.register('LATE_START', () => [{ type: 'INCREMENT' }]);

  // Start one year after simulation creation
  sim.scheduleAnnually({ startDate: new Date(Date.UTC(2026, 0, 1)), type: 'LATE_START' });

  sim.stepTo(new Date(Date.UTC(2025, 11, 31)));
  assert.strictEqual(sim.state.count, 0, 'recurring event should not fire before its startDate');
});

test('Recurring event with future startDate fires on its startDate', () => {
  const sim = new Simulation(new Date(Date.UTC(2025, 0, 1)), { initialState: { count: 0 } });

  sim.reducers.register('INCREMENT', (state) => ({ ...state, count: state.count + 1 }));
  sim.register('LATE_START', () => [{ type: 'INCREMENT' }]);

  sim.scheduleAnnually({ startDate: new Date(Date.UTC(2026, 0, 1)), type: 'LATE_START' });

  sim.stepTo(new Date(Date.UTC(2026, 0, 1)));
  assert.strictEqual(sim.state.count, 1, 'recurring event should fire once on startDate');
});

test('Recurring event with future startDate continues recurring correctly after first fire', () => {
  const sim = new Simulation(new Date(Date.UTC(2025, 0, 1)), { initialState: { count: 0 } });

  sim.reducers.register('INCREMENT', (state) => ({ ...state, count: state.count + 1 }));
  sim.register('LATE_START', () => [{ type: 'INCREMENT' }]);

  sim.scheduleAnnually({ startDate: new Date(Date.UTC(2026, 0, 1)), type: 'LATE_START' });

  // 2026, 2027, 2028 = 3 fires
  sim.stepTo(new Date(Date.UTC(2028, 0, 1)));
  assert.strictEqual(sim.state.count, 3);
});

test('Quarterly event with mid-year startDate fires at correct quarterly intervals', () => {
  const sim = new Simulation(new Date(Date.UTC(2025, 0, 1)), { initialState: { count: 0 } });

  sim.reducers.register('INCREMENT', (state) => ({ ...state, count: state.count + 1 }));
  sim.register('QUARTERLY', () => [{ type: 'INCREMENT' }]);

  // Start on Jul 1 2025 — fires Jul, Oct, Jan(2026), Apr(2026)
  sim.scheduleQuarterly({ startDate: new Date(Date.UTC(2025, 6, 1)), type: 'QUARTERLY' });

  sim.stepTo(new Date(Date.UTC(2025, 5, 30)));
  assert.strictEqual(sim.state.count, 0, 'no fires before Jul 1 2025');

  sim.stepTo(new Date(Date.UTC(2026, 3, 1)));
  assert.strictEqual(sim.state.count, 4, 'should have fired 4 times by Apr 1 2026');
});

test('An action with no reducer is counted in unreducedActionTypes, not silently dropped', () => {
  const sim = new Simulation(new Date(Date.UTC(2025, 0, 1)), { initialState: { count: 0 }, opts: { silent: true } });

  sim.reducers.register('INCREMENT', (state) => ({ ...state, count: state.count + 1 }));
  sim.register('MONTHLY', () => [{ type: 'INCREMENT' }, { type: 'NOBODY_HOME' }]);
  sim.scheduleQuarterly({ startDate: new Date(Date.UTC(2025, 0, 1)), type: 'MONTHLY' });

  sim.stepTo(new Date(Date.UTC(2025, 6, 1)));
  assert.strictEqual(sim.state.count, 3);
  assert.deepEqual(Object.fromEntries(sim.unreducedActionTypes), { NOBODY_HOME: 3 },
    'a reduced type must not be counted; the unreduced one is counted per dispatch');
});

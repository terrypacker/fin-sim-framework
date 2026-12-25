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
 * EVT-LIQUIDITY-POOLS (design 97 Part II) — the pool GRAPH.
 *
 * §3 built the spend order as a LIST. This is the generalisation: pools are nodes with
 * claims, flows are edges with (s, S) triggers and market-state gates.
 *
 * POOL-1  identity      : no graph ⇒ the state key is absent and the run is unchanged
 * POOL-2  compilation   : a single-claim graph compiles to exactly the hand-authored sequence
 * POOL-3  multi-account : one pool claiming two accounts becomes two ADJACENT entries
 * POOL-4  capacity      : OFFSET_CAP = min(balance, linked loan) and a refill stops at it
 * POOL-5  trigger band  : `below` fires at s and fills to S — and NOT in between
 * POOL-6  gate          : a closed gate suppresses the refill AND vetoes the same sale
 * POOL-7  reverse edge  : targetDrawdownOver fires only when the destination is down
 * POOL-8  transfer      : a cross-account flow raises the withdrawal-tax action, on the
 *                         action stream (count emitters, not fires)
 * POOL-9  one authority : a pool target overrides the schedule for its class only
 * POOL-10 validation    : every config error in §12.7 throws
 * POOL-11 determinism   : a legal cycle replays byte-identically
 * POOL-20 master switch : `liquidityGraphEnabled: false` darkens all THREE consumers
 */

import { test } from 'node:test';
import assert   from 'node:assert/strict';

import {
  normalizeLiquidityGraph, compileToDrawdownSequence, resolveLiquidityGraph,
  collectAuthoredGraphProblems, blockingProblems, FLOW_EXECUTOR, POOL_CAPACITY_MODE,
} from '../../src/finance/pools/liquidity-graph.js';
import { poolMetrics, allPoolMetrics, poolContext, loanForOffset } from '../../src/finance/pools/pool-metrics.js';
import { PoolFlowReducer }      from '../../src/finance/pools/pool-flow-reducer.js';
import { PoolFlowApplyReducer } from '../../src/finance/pools/pool-flow-apply-reducer.js';
import { AccountService }       from '../../src/finance/services/account-service.js';
import { CheckingAccount, OffsetAccount, LoanAccount, USD, AUD, ACCOUNT_TYPE } from '../../src/finance/assets/account.js';
import { BrokerageAccount }     from '../../src/finance/assets/investment-account.js';
import { Holding }              from '../../src/finance/holdings/holding.js';
import { ALLOCATION }           from '../../src/finance/holdings/allocation.js';
import { RebalanceToTargetReducer } from '../../src/finance/behavioral/rebalance-to-target-reducer.js';
import { EventBus }             from '../../src/simulation-framework/event-bus.js';
import { Graph }                from '../../src/graph/graph.js';
import { GraphQueryApi }        from '../../src/graph/graph-query-api.js';
import { loadScenarioSim }      from '../helpers/scenario-harness.js';

const D = (y) => new Date(Date.UTC(y, 0, 1));
const ACCOUNTS = [
  { stateKey: 'usSavingsAccount', type: ACCOUNT_TYPE.SAVINGS },
  { stateKey: 'auSavingsAccount', type: ACCOUNT_TYPE.SAVINGS },
  { stateKey: 'usStockAccount',   type: ACCOUNT_TYPE.BROKERAGE },
  { stateKey: 'offsetAccount',    type: ACCOUNT_TYPE.OFFSET, offsetsPropertyKey: 'house' },
];

/** The reference four-bucket graph: cash → reserve → offset → growth. */
const REFERENCE = {
  pools: [
    { id: 'cash',    spendOrder: 10, claims: [{ key: 'usSavingsAccount' }] },
    { id: 'reserve', spendOrder: 20, claims: [{ key: 'usStockAccount', sleeves: ['BOND'] }] },
    { id: 'offset',  spendOrder: 30, claims: [{ key: 'offsetAccount' }], capacity: { mode: 'OFFSET_CAP' } },
    { id: 'growth',  spendOrder: 40, claims: [{ key: 'usStockAccount', sleeves: ['EQUITY', 'GOLD'] }] },
  ],
};

// ─── POOL-2 / POOL-3: the graph COMPILES ───────────────────────────────────────────

test('POOL-2: a single-claim graph compiles to exactly the hand-authored sequence', () => {
  const g = normalizeLiquidityGraph(REFERENCE, ACCOUNTS);
  // `allowPenalty` is on every compiled entry (§24.5): present means a POOL decided this
  // entry's early-access policy, and absent is reserved for a hand-written sequence.
  assert.deepEqual(compileToDrawdownSequence(g), [
    { key: 'usSavingsAccount', sleeves: null,               allowPenalty: false },
    { key: 'usStockAccount',   sleeves: ['BOND'],           allowPenalty: false },
    { key: 'offsetAccount',    sleeves: null,               allowPenalty: false },
    { key: 'usStockAccount',   sleeves: ['EQUITY', 'GOLD'], allowPenalty: false },
  ]);
});

test('POOL-2b: spendOrder, not declaration order, decides the walk', () => {
  const g = normalizeLiquidityGraph({
    pools: [
      { id: 'growth', spendOrder: 40, claims: [{ key: 'usStockAccount', sleeves: ['EQUITY'] }] },
      { id: 'cash',   spendOrder: 10, claims: [{ key: 'usSavingsAccount' }] },
    ],
  }, ACCOUNTS);
  assert.deepEqual(compileToDrawdownSequence(g).map(e => e.key), ['usSavingsAccount', 'usStockAccount']);
});

test('POOL-3: one pool claiming two accounts compiles to two ADJACENT entries', () => {
  const g = normalizeLiquidityGraph({
    pools: [
      { id: 'cash',   spendOrder: 10, claims: [{ key: 'usSavingsAccount' }, { key: 'auSavingsAccount' }] },
      { id: 'growth', spendOrder: 20, claims: [{ key: 'usStockAccount', sleeves: ['EQUITY'] }] },
    ],
  }, ACCOUNTS);
  assert.deepEqual(compileToDrawdownSequence(g).map(e => e.key),
    ['usSavingsAccount', 'auSavingsAccount', 'usStockAccount']);
});

test('POOL-3b: a pool with no spendOrder is not a spend source', () => {
  const g = normalizeLiquidityGraph({
    pools: [{ id: 'vault', claims: [{ key: 'usSavingsAccount' }] }],
  }, ACCOUNTS);
  assert.equal(compileToDrawdownSequence(g), null);
});

// ─── POOL-4: capacity (FINDINGS §6.3) ──────────────────────────────────────────────

function offsetState({ offset = 300_000, loan = 200_000 } = {}) {
  return {
    offsetAccount: Object.assign(new OffsetAccount(offset, { offsetsPropertyKey: 'house', country: 'AU', currency: AUD }), {}),
    houseLoan:     Object.assign(new LoanAccount(loan, { linkedPropertyKey: 'house', country: 'AU', currency: AUD }), {}),
    monthlyExpenses: 10_000,
    effectiveExchangeRates: { USD_AUD: 1 },
  };
}

test('POOL-4: OFFSET_CAP — the ceiling is what is OWED; cash above the debt is not utilised', () => {
  const g    = normalizeLiquidityGraph(REFERENCE, ACCOUNTS);
  const pool = g.pools.find(p => p.id === 'offset');
  const state = offsetState({ offset: 300_000, loan: 200_000 });
  const m = poolMetrics(state, pool, poolContext(state));
  assert.equal(m.balance, 300_000);
  assert.equal(m.capacity, 200_000);       // the debt is the ceiling
  assert.equal(m.utilised, 200_000);       // 100k of the balance suppresses no interest
  assert.equal(m.headroom, 0);             // and so a refill has nowhere to put more
});

test('POOL-4b: the cap follows the loan down — a pool that shrinks with nobody spending from it', () => {
  const g    = normalizeLiquidityGraph(REFERENCE, ACCOUNTS);
  const pool = g.pools.find(p => p.id === 'offset');
  const before = offsetState({ offset: 100_000, loan: 200_000 });
  const after  = offsetState({ offset: 100_000, loan:  40_000 });   // amortised
  assert.equal(poolMetrics(before, pool, poolContext(before)).capacity, 200_000);
  assert.equal(poolMetrics(after,  pool, poolContext(after)).capacity,   40_000);
  // Utilisation is capped by whichever side is smaller, which is the figure §12.1 wanted.
  assert.equal(poolMetrics(before, pool, poolContext(before)).utilised, 100_000);
  assert.equal(poolMetrics(after,  pool, poolContext(after)).utilised,   40_000);
});

test('POOL-4d: a DRAINED offset can be refilled — the ceiling is not the balance', () => {
  // Design 97 §20. `min(balance, loan)` is never above the balance, so it made `headroom`
  // identically zero and NO flow could refill an offset pool — least of all a drained one,
  // which is the only time a refill is wanted. The failure was silent: a pool sitting at its
  // stated capacity looks correct, and the arm simply measured a policy that never ran.
  const g    = normalizeLiquidityGraph(REFERENCE, ACCOUNTS);
  const pool = g.pools.find(p => p.id === 'offset');
  const state = offsetState({ offset: 0, loan: 400_000 });
  const m = poolMetrics(state, pool, poolContext(state));
  assert.equal(m.capacity, 400_000);
  assert.equal(m.utilised, 0);
  assert.equal(m.headroom, 400_000);
});

test('POOL-4c: the offset→loan join resolves through the property key, same currency only', () => {
  const state = offsetState();
  assert.equal(loanForOffset(state, state.offsetAccount)?.balance, 200_000);
  state.houseLoan.currency = USD;                       // a misconfigured cross-currency link
  assert.equal(loanForOffset(state, state.offsetAccount), null);
});

test('POOL-4d: yearsOfCover reads the LIVE spend line, so it falls as spending inflates', () => {
  const g    = normalizeLiquidityGraph(REFERENCE, ACCOUNTS);
  const pool = g.pools.find(p => p.id === 'offset');
  const s1 = offsetState({ offset: 240_000 });                       // 10k/mo ⇒ 120k/yr
  const s2 = { ...offsetState({ offset: 240_000 }), monthlyExpenses: 20_000 };
  assert.equal(poolMetrics(s1, pool, poolContext(s1)).yearsOfCover, 2);
  assert.equal(poolMetrics(s2, pool, poolContext(s2)).yearsOfCover, 1);
});

// ─── POOL-5 / 6 / 7: triggers, gates, the reverse edge ─────────────────────────────

/**
 * A two-pool portfolio: a cash pool (savings) and a growth pool (brokerage EQUITY), with
 * one refill edge between them. Cross-account, so it runs through executor 2 and the flow
 * reducer emits POOL_FLOW_APPLY — which is what makes the decision observable.
 */
function flowFixture({ cash = 50_000, equity = 1_000_000, flow = {}, high = null, flowsEnabled = true } = {}) {
  const graph = normalizeLiquidityGraph({
    pools: [
      { id: 'cash',   spendOrder: 10, claims: [{ key: 'usSavingsAccount' }],
        target: { mode: 'YEARS_OF_SPEND', value: 2 } },
      { id: 'growth', spendOrder: 20, claims: [{ key: 'usStockAccount', sleeves: ['EQUITY'] }] },
    ],
    flows: [{ id: 'g2c', from: 'growth', to: 'cash', ...flow }],
  }, ACCOUNTS);

  const savings = new CheckingAccount(cash, { country: 'US', currency: USD });
  const broker  = new BrokerageAccount(equity, { country: 'US', currency: USD, drawdownPriority: 4 });
  broker.holdings = [new Holding({ id: 'eq', allocation: ALLOCATION.EQUITY, marketValue: equity, costBasis: equity / 2, purchaseDate: D(2010), rateKey: 'EQUITY_US' })];

  const state = {
    usSavingsAccount: savings, usStockAccount: broker,
    monthlyExpenses: 10_000,                 // 120k/yr ⇒ the cash target is 240k
    effectiveExchangeRates: { USD_AUD: 1 },
    people: { p1: { birthDate: new Date(Date.UTC(1975, 0, 1)) } },
    ...(high ? { liquidityPools: high } : {}),
  };
  const reducer = new PoolFlowReducer({ graph, flowsEnabled });
  return { graph, state, reducer, savings, broker };
}

const fire = (reducer, state, { date = new Date('2030-01-01') } = {}) => {
  const iso = new Date(date).toISOString();
  // A top-level copy: the reducer writes the state it is given (design 137), and tests
  // fire the same world more than once.
  const out = reducer.reduce({ ...state }, { type: 'US_PERIOD_ADVANCE', date: iso }, new Date(iso));
  return { next: out.next.filter(a => a.type === 'POOL_FLOW_APPLY'), state: out };
};

test('POOL-5: the (s, S) band — no trigger trip, no flow', () => {
  // cash 200k against a 240k target, trigger at "below 1 year" (120k): inside the band.
  const { reducer, state } = flowFixture({ cash: 200_000, flow: { trigger: { below: { mode: 'YEARS_OF_SPEND', value: 1 } } } });
  assert.equal(fire(reducer, state).next.length, 0);
});

test('POOL-5b: below s it fires, and fills to S — not back to s', () => {
  const { reducer, state } = flowFixture({ cash: 100_000, flow: { trigger: { below: { mode: 'YEARS_OF_SPEND', value: 1 } } } });
  const { next } = fire(reducer, state);
  assert.equal(next.length, 1);
  // The whole point of two numbers: filled to the 240k target, not to the 120k trigger.
  assert.equal(next[0].amountBase, 140_000);
});

test('POOL-6: a closed gate suppresses the refill and records the non-event', () => {
  // growth is 20% below its trailing high; the gate allows 5%.
  const { reducer, state } = flowFixture({
    cash: 100_000, equity: 800_000,
    high: { growth: { high: 1_000_000 }, cash: { high: 100_000 } },
    flow: { gate: { sourceDrawdownUnder: 0.05 } },
  });
  const out = fire(reducer, state);
  assert.equal(out.next.length, 0);
  assert.equal(out.state.poolRefillPlan.gated.length, 1);
  assert.match(out.state.poolRefillPlan.gated[0].reason, /source growth is 20\.0% below its high/);
  // …and it VETOES the source's sale, so the drift band cannot launder the same trade.
  assert.deepEqual(out.state.poolRefillPlan.vetoed, ['growth']);
  // The non-event is on the cube, which is the only place it is recorded at all.
  assert.equal(out.state.liquidityPools.growth.gatedFlows.length, 1);
});

test('POOL-6b: the same graph with the gate open fires — a working-detector control', () => {
  const { reducer, state } = flowFixture({
    cash: 100_000, equity: 1_000_000,
    high: { growth: { high: 1_000_000 }, cash: { high: 100_000 } },
    flow: { gate: { sourceDrawdownUnder: 0.05 } },
  });
  const out = fire(reducer, state);
  assert.equal(out.next.length, 1);
  assert.deepEqual(out.state.poolRefillPlan.vetoed, []);
});

// Flag 29 of the macro-regimes study: after a deep bust a drawdown gate stayed shut 14–18 years
// while the reserve was spent to zero. A cover floor on its own OR branch is the escape.
const coverGate = (years) => ({ anyOf: [{ sourceDrawdownUnder: 0.05 }, { targetCoverUnder: years }] });

test('POOL-6c: a cover floor opens a shut market gate once the destination is nearly empty', () => {
  // growth 20% down (the market clause is shut); cash 100k = 0.83 years of a 120k/yr spend.
  const { reducer, state } = flowFixture({
    cash: 100_000, equity: 800_000,
    high: { growth: { high: 1_000_000 }, cash: { high: 100_000 } },
    flow: { gate: coverGate(1) },
  });
  const out = fire(reducer, state);
  assert.equal(out.next.length, 1, 'under one year of cover, the floor branch opens the gate');
  assert.equal(out.next[0].amountBase, 20_000, 'and the refill goes to the 1-year floor (120k), not the 240k target');
  assert.deepEqual(out.state.poolRefillPlan.vetoed, []);
});

test('POOL-6f: an in-portfolio edge opened only by its floor keeps the veto and releases the gap', () => {
  // Reserve (BOND) refilled from growth (EQUITY) in ONE account: the rebalancer executes it.
  const graph = normalizeLiquidityGraph({
    pools: [
      { id: 'reserve', spendOrder: 10, target: { mode: 'YEARS_OF_SPEND', value: 4 },
        claims: [{ key: 'usStockAccount', sleeves: ['BOND'] }] },
      { id: 'growth',  spendOrder: 20, claims: [{ key: 'usStockAccount', sleeves: ['EQUITY'] }] },
    ],
    flows: [{ id: 'g2r', from: 'growth', to: 'reserve', gate: coverGate(2) }],
  }, ACCOUNTS);
  const broker = new BrokerageAccount(1_000_000, { country: 'US', currency: USD });
  broker.holdings = [
    new Holding({ id: 'bond', allocation: ALLOCATION.BOND,   marketValue: 100_000, costBasis: 100_000, purchaseDate: D(2010), rateKey: 'FIXED_INCOME_US' }),
    new Holding({ id: 'eq',   allocation: ALLOCATION.EQUITY, marketValue: 900_000, costBasis: 900_000, purchaseDate: D(2010), rateKey: 'EQUITY_US' }),
  ];
  const state = { usStockAccount: broker, monthlyExpenses: 10_000, effectiveExchangeRates: { USD_AUD: 1 },
    people: { p1: { birthDate: new Date(Date.UTC(1975, 0, 1)) } },
    liquidityPools: { growth: { high: 2_000_000, returnIndex: 0.5, returnIndexHigh: 1 } } };
  const out = new PoolFlowReducer({ graph, flowsEnabled: true })
    .reduce(state, { type: 'US_PERIOD_ADVANCE', date: '2030-01-01T00:00:00.000Z' }, new Date('2030-01-01'));
  // 0.83 years of cover against a 2-year floor: release 240k − 100k = 140k, veto kept.
  assert.deepEqual(out.poolRefillPlan.vetoed, ['growth']);
  assert.deepEqual(out.poolRefillPlan.release, [{ from: 'growth', to: 'reserve', amountBase: 140_000 }]);
  // …and the rebalancer sells exactly that much equity into bonds, nothing more.
  const rb = new RebalanceToTargetReducer({ accounts: [{ stateKey: 'usStockAccount', role: 'us-stock' }],
    targetAllocation: { EQUITY: 0.6, BOND: 0.4 }, poolGraph: graph });
  const mix = rb._applySourceVeto({ EQUITY: 0.52, BOND: 0.48 }, out, { EQUITY: 0.9, BOND: 0.1 }, 1_000_000);
  assert.ok(Math.abs(mix.EQUITY - 0.76) < 1e-9 && Math.abs(mix.BOND - 0.24) < 1e-9, JSON.stringify(mix));
});

test('POOL-6d: above the cover floor the market clause still decides', () => {
  const { reducer, state } = flowFixture({
    cash: 100_000, equity: 800_000,
    high: { growth: { high: 1_000_000 }, cash: { high: 100_000 } },
    flow: { gate: coverGate(0.5) },
  });
  const out = fire(reducer, state);
  assert.equal(out.next.length, 0);
  assert.deepEqual(out.state.poolRefillPlan.vetoed, ['growth']);
});

test('POOL-6e: targetCoverUnder normalizes and rejects a negative floor', () => {
  const g = normalizeLiquidityGraph({ ...REFERENCE, flows: [
    { id: 'r2c', from: 'reserve', to: 'cash', amount: { fractionOfSource: 0.5 }, gate: { targetCoverUnder: 2 } }] }, ACCOUNTS);
  assert.equal(g.flows[0].gate.targetCoverUnder, 2);
  assert.throws(() => normalizeLiquidityGraph({ ...REFERENCE, flows: [
    { id: 'r2c', from: 'reserve', to: 'cash', amount: { fractionOfSource: 0.5 }, gate: { targetCoverUnder: -1 } }] }, ACCOUNTS));
});

test('POOL-7: the reverse edge (buy the dip) shifts the target mix only when the destination is down', () => {
  // Buy-the-dip is an IN-PORTFOLIO edge — BOND sleeve into EQUITY sleeve of the same book.
  // It cannot be a cash-into-a-sleeve transfer: depositing cash into a brokerage does not
  // land in the EQUITY sleeve the pool claims, so the pool would never fill and the edge
  // would fire forever. Validation rejects that shape; this is the shape that works.
  const make = (equity) => {
    const graph = normalizeLiquidityGraph({
      pools: [
        { id: 'reserve', spendOrder: 10, claims: [{ key: 'usStockAccount', sleeves: ['BOND'] }] },
        { id: 'growth',  spendOrder: 20, claims: [{ key: 'usStockAccount', sleeves: ['EQUITY'] }] },
      ],
      flows: [{ id: 'dip', from: 'reserve', to: 'growth',
                gate: { targetDrawdownOver: 0.20 }, amount: { fractionOfSource: 0.25 } }],
    }, ACCOUNTS);
    const broker = new BrokerageAccount(equity + 400_000, { country: 'US', currency: USD });
    broker.holdings = [
      new Holding({ id: 'bond', allocation: ALLOCATION.BOND,   marketValue: 400_000, costBasis: 400_000, purchaseDate: D(2010), rateKey: 'FIXED_INCOME_US' }),
      new Holding({ id: 'eq',   allocation: ALLOCATION.EQUITY, marketValue: equity,  costBasis: equity,  purchaseDate: D(2010), rateKey: 'EQUITY_US' }),
    ];
    const state = {
      usStockAccount: broker, monthlyExpenses: 10_000,
      effectiveExchangeRates: { USD_AUD: 1 },
      liquidityPools: { growth: { high: 1_000_000 }, reserve: { high: 400_000 } },
    };
    return { graph, reducer: new PoolFlowReducer({ graph }), state };
  };
  const calm  = make(950_000);          // 5% off the high — the gate stays shut
  const crash = make(700_000);          // 30% off — the gate opens

  assert.deepEqual(fire(calm.reducer, calm.state).state.poolRefillPlan.adjust, {});
  const out = fire(crash.reducer, crash.state).state;
  // No POOL_FLOW_APPLY: an in-portfolio move is executed by the rebalancer, not a transfer.
  assert.equal(out.next.filter(a => a.type === 'POOL_FLOW_APPLY').length, 0);
  assert.deepEqual(out.poolRefillPlan.adjust, { growth: 100_000, reserve: -100_000 });
});

test('POOL-7b: the dip adjustment reaches the rebalancer as an EQUITY overweight', async () => {
  const { RebalanceToTargetReducer } = await import('../../src/finance/behavioral/rebalance-to-target-reducer.js');
  const graph = normalizeLiquidityGraph({
    pools: [
      { id: 'reserve', spendOrder: 10, claims: [{ key: 'usStockAccount', sleeves: ['BOND'] }] },
      { id: 'growth',  spendOrder: 20, claims: [{ key: 'usStockAccount', sleeves: ['EQUITY'] }] },
    ],
    flows: [{ id: 'dip', from: 'reserve', to: 'growth',
              gate: { targetDrawdownOver: 0.20 }, amount: { fractionOfSource: 0.25 } }],
  }, ACCOUNTS);
  const r = new RebalanceToTargetReducer({
    accounts: [{ stateKey: 'usStockAccount', role: 'us-stock' }],
    targetAllocation: { EQUITY: 0.60, BOND: 0.40 },
    poolGraph: graph,
  });
  const base = { monthlyExpenses: 10_000, effectiveExchangeRates: { USD_AUD: 1 }, liquidityPools: {} };
  const quiet = r.resolveScheduledTarget({ ...base }, { type: 'US_PERIOD_ADVANCE' }, 1_000_000, {});
  const dipped = r.resolveScheduledTarget(
    { ...base, poolRefillPlan: { adjust: { growth: 100_000, reserve: -100_000 } } },
    { type: 'US_PERIOD_ADVANCE' }, 1_000_000, {});
  assert.equal(+quiet.EQUITY.toFixed(4), 0.60);
  assert.equal(+dipped.EQUITY.toFixed(4), 0.70);     // +100k of a 1m book
  assert.equal(+dipped.BOND.toFixed(4),   0.30);
  assert.equal(+(dipped.EQUITY + dipped.BOND).toFixed(6), 1);
});

test('POOL-5c: poolFlowsEnabled=false keeps the topology and the cube, and fires nothing', () => {
  const { reducer, state } = flowFixture({ cash: 100_000, flowsEnabled: false });
  const out = fire(reducer, state);
  assert.equal(out.next.length, 0);
  // The arm-vs-control switch has to leave the MEASUREMENT intact, or the two arms differ
  // in more than one way.
  assert.equal(out.state.liquidityPools.cash.target, 240_000);
  assert.equal(out.state.liquidityPools.cash.balance, 100_000);
});

test('POOL-5e: every firing is on the cube, in-portfolio ones included', () => {
  // `gatedFlows` made the non-event visible; without its counterpart the visible half of the
  // ledger is the cross-account edges alone, because those are the only ones that emit an
  // action. On a real plan an in-portfolio edge with 4 firings and 81 gated evaluations was
  // reported as 0 and 81 — the firings were real and only the record was missing.
  const graph = normalizeLiquidityGraph({
    pools: [
      { id: 'cash',   spendOrder: 10, claims: [{ key: 'usSavingsAccount' }], target: { mode: 'AMOUNT', value: 200_000 } },
      { id: 'buffer', spendOrder: 20, claims: [{ key: 'usStockAccount', sleeves: ['BOND'] }],
        target: { mode: 'AMOUNT', value: 300_000 } },
      { id: 'growth', spendOrder: 30, claims: [{ key: 'usStockAccount', sleeves: ['EQUITY'] }] },
    ],
    flows: [
      { id: 'b2c', from: 'buffer', to: 'cash',   priority: 10 },   // cross-account ⇒ TRANSFER
      { id: 'g2b', from: 'growth', to: 'buffer', priority: 10 },   // one book       ⇒ REBALANCE
    ],
  }, ACCOUNTS);
  const savings = new CheckingAccount(0, { country: 'US', currency: USD });
  const broker  = new BrokerageAccount(1_100_000, { country: 'US', currency: USD });
  broker.holdings = [
    new Holding({ id: 'bd', allocation: ALLOCATION.BOND,   marketValue: 100_000,   costBasis: 100_000,   purchaseDate: D(2010), rateKey: 'FIXED_INCOME_US' }),
    new Holding({ id: 'eq', allocation: ALLOCATION.EQUITY, marketValue: 1_000_000, costBasis: 1_000_000, purchaseDate: D(2010), rateKey: 'EQUITY_US' }),
  ];
  const state = {
    usSavingsAccount: savings, usStockAccount: broker,
    monthlyExpenses: 10_000, effectiveExchangeRates: { USD_AUD: 1 },
  };
  const out = new PoolFlowReducer({ graph }).reduce(
    state, { type: 'US_PERIOD_ADVANCE', date: '2030-01-01' }, new Date('2030-01-01'));

  const byId = Object.fromEntries(
    out.liquidityPools.buffer.firedFlows.map(f => [f.id, f]));
  assert.deepEqual(Object.keys(byId).sort(), ['b2c', 'g2b']);
  assert.equal(byId.b2c.executor, FLOW_EXECUTOR.TRANSFER);
  assert.equal(byId.g2b.executor, FLOW_EXECUTOR.REBALANCE);
  assert.ok(byId.g2b.amount > 0);
  // Recorded on both endpoints, like gatedFlows, so a reader looking at one pool sees
  // everything that touched it.
  assert.deepEqual(out.liquidityPools.growth.firedFlows.map(f => f.id), ['g2b']);
  assert.deepEqual(out.liquidityPools.cash.firedFlows.map(f => f.id), ['b2c']);
  // Only the cross-account edge emits an action — which is exactly why the cube has to carry
  // the other one.
  assert.deepEqual(out.next.filter(a => a.type === 'POOL_FLOW_APPLY').map(a => a.flowId), ['b2c']);
});

test('POOL-5f: an ANNUAL in-portfolio edge fires ONCE a year, not once per advance', () => {
  // `cadence: ANNUAL` reads `lastFired`, which was stamped only from the TRANSFER half — so
  // an in-portfolio edge was free to re-decide on the July advance against an equity reading
  // that only changes annually.
  const graph = normalizeLiquidityGraph({
    pools: [
      { id: 'buffer', spendOrder: 20, claims: [{ key: 'usStockAccount', sleeves: ['BOND'] }],
        target: { mode: 'AMOUNT', value: 300_000 } },
      { id: 'growth', spendOrder: 30, claims: [{ key: 'usStockAccount', sleeves: ['EQUITY'] }] },
    ],
    flows: [{ id: 'g2b', from: 'growth', to: 'buffer', cadence: 'ANNUAL' }],
  }, ACCOUNTS);
  const broker = new BrokerageAccount(1_100_000, { country: 'US', currency: USD });
  broker.holdings = [
    new Holding({ id: 'bd', allocation: ALLOCATION.BOND,   marketValue: 100_000,   costBasis: 100_000,   purchaseDate: D(2010), rateKey: 'FIXED_INCOME_US' }),
    new Holding({ id: 'eq', allocation: ALLOCATION.EQUITY, marketValue: 1_000_000, costBasis: 1_000_000, purchaseDate: D(2010), rateKey: 'EQUITY_US' }),
  ];
  const base = { usStockAccount: broker, monthlyExpenses: 10_000, effectiveExchangeRates: { USD_AUD: 1 } };
  const r = new PoolFlowReducer({ graph });

  const jan = r.reduce(base, { type: 'US_PERIOD_ADVANCE', date: '2030-01-01' }, new Date('2030-01-01'));
  assert.equal(jan.liquidityPools.buffer.firedFlows.length, 1);
  assert.equal(jan.liquidityPools.buffer.lastFired.g2b, 2030);

  // The AU advance, six months later, on the state January left behind.
  const jul = r.reduce(jan, { type: 'AU_PERIOD_ADVANCE', date: '2030-07-01' }, new Date('2030-07-01'));
  assert.equal(jul.liquidityPools.buffer.firedFlows.length, 0);

  // A new year re-opens it.
  const next = r.reduce(jul, { type: 'US_PERIOD_ADVANCE', date: '2031-01-01' }, new Date('2031-01-01'));
  assert.equal(next.liquidityPools.buffer.firedFlows.length, 1);
});

test('POOL-5d: two sources into one pool SHARE the shortfall — the second tops up the rest', () => {
  const graph = normalizeLiquidityGraph({
    pools: [
      { id: 'cash',    spendOrder: 10, claims: [{ key: 'usSavingsAccount' }], target: { mode: 'AMOUNT', value: 200_000 } },
      { id: 'offset',  spendOrder: 20, claims: [{ key: 'offsetAccount' }] },
      { id: 'growth',  spendOrder: 30, claims: [{ key: 'usStockAccount', sleeves: ['EQUITY'] }] },
    ],
    flows: [
      { id: 'o2c', from: 'offset', to: 'cash', priority: 10 },   // tried FIRST, and is small
      { id: 'g2c', from: 'growth', to: 'cash', priority: 20 },   // covers the remainder
    ],
  }, ACCOUNTS);
  const savings = new CheckingAccount(0, { country: 'US', currency: USD });
  const offset  = new OffsetAccount(50_000, { offsetsPropertyKey: 'house', country: 'US', currency: USD });
  const broker  = new BrokerageAccount(900_000, { country: 'US', currency: USD });
  broker.holdings = [new Holding({ id: 'eq', allocation: ALLOCATION.EQUITY, marketValue: 900_000, costBasis: 900_000, purchaseDate: D(2010), rateKey: 'EQUITY_US' })];
  const state = { usSavingsAccount: savings, offsetAccount: offset, usStockAccount: broker,
                  monthlyExpenses: 10_000, effectiveExchangeRates: { USD_AUD: 1 } };
  const { next } = fire(new PoolFlowReducer({ graph }), state);
  assert.deepEqual(next.map(a => [a.flowId, a.amountBase]), [['o2c', 50_000], ['g2c', 150_000]]);
});

// ─── POOL-5g: a chain is filled in full when an early edge under-delivers (#892) ─────

/** offset → cash (first), growth → cash (second); the offset loses `lost` before the apply. */
function chainFixture({ lost = 0, offset = 50_000, target = 200_000, second = {} } = {}) {
  const graph = normalizeLiquidityGraph({
    pools: [
      { id: 'cash',    spendOrder: 10, claims: [{ key: 'usSavingsAccount' }], target: { mode: 'AMOUNT', value: target } },
      { id: 'offset',  spendOrder: 20, claims: [{ key: 'offsetAccount' }] },
      { id: 'growth',  spendOrder: 30, claims: [{ key: 'usStockAccount', sleeves: ['EQUITY'] }] },
    ],
    flows: [
      { id: 'o2c', from: 'offset', to: 'cash', priority: 10 },
      { id: 'g2c', from: 'growth', to: 'cash', priority: 20, ...second },
    ],
  }, ACCOUNTS);
  const savings = new CheckingAccount(0, { country: 'US', currency: USD });
  const off     = new OffsetAccount(offset, { offsetsPropertyKey: 'house', country: 'US', currency: USD });
  const broker  = new BrokerageAccount(900_000, { country: 'US', currency: USD });
  broker.holdings = [new Holding({ id: 'eq', allocation: ALLOCATION.EQUITY, marketValue: 900_000, costBasis: 900_000, purchaseDate: D(2010), rateKey: 'EQUITY_US' })];
  const state = { usSavingsAccount: savings, offsetAccount: off, usStockAccount: broker, personBirthDate: new Date(1970, 0, 1),
                  monthlyExpenses: 10_000, effectiveExchangeRates: { USD_AUD: 1 } };
  const plan  = new PoolFlowReducer({ graph });
  const apply = new PoolFlowApplyReducer({ graph, accounts: ACCOUNTS,
    accountService: new AccountService(new Graph(), new GraphQueryApi(new Graph()), new EventBus()) });
  let out = plan.reduce(state, { type: 'US_PERIOD_ADVANCE', date: '2030-01-01' }, D(2030));
  const first = out.poolRefillPlan;
  off.balance -= lost;
  // As the framework does: what an action emits runs before what was already queued.
  const queue = out.next.filter(a => a.type === 'POOL_FLOW_APPLY');
  const ran = [];
  while (queue.length) {
    const a = queue.shift();
    ran.push([a.flowId, a.amountBase, a.makesUpFor ?? null]);
    out = apply.reduce(out, a, D(2030));
    queue.unshift(...out.next.filter(x => x.type === 'POOL_FLOW_APPLY'));
  }
  return { out, plan, first, ran, savings, off };
}

test('POOL-5g (#892): the later edge makes up what the earlier one did not deliver', () => {
  const { ran, savings } = chainFixture({ lost: 20_000 });
  assert.equal(Math.round(savings.balance), 200_000, 'the destination is filled in full');
  assert.deepEqual(ran, [['o2c', 50_000, null], ['g2c', 20_000, 'o2c'], ['g2c', 150_000, null]]);
});

test('POOL-5g2 (#892): it steps in even when the plan had no need of it', () => {
  const { ran, savings } = chainFixture({ offset: 250_000, lost: 120_000 });
  assert.equal(Math.round(savings.balance), 200_000);
  assert.deepEqual(ran, [['o2c', 200_000, null], ['g2c', 70_000, 'o2c']]);
});

test('POOL-5g3 (#892): a chain that delivers what it promised moves nothing extra', () => {
  const { ran, savings, first } = chainFixture();
  assert.equal(Math.round(savings.balance), 200_000);
  assert.deepEqual(ran, [['o2c', 50_000, null], ['g2c', 150_000, null]]);
  assert.deepEqual(first.standby, [{ id: 'g2c', from: 'growth', to: 'cash', spare: 750_000 }]);
});

test('POOL-5g4 (#892): the later edge keeps its own limits and its gate', () => {
  const capped = chainFixture({ lost: 20_000, second: { amount: { toTarget: true, max: 160_000 } } });
  assert.equal(Math.round(capped.savings.balance), 190_000, '30k delivered, and 160k is the most the second may give');
  const shut = chainFixture({ lost: 20_000, second: { gate: { notBefore: '2040-01-01' } } });
  assert.deepEqual(shut.ran.map(r => r[0]), ['o2c'], 'a shut gate is not a standby');
});

test('POOL-5g5 (#892): an ANNUAL edge that made up a gap has fired for the year', () => {
  const { out, plan, savings } = chainFixture({ offset: 250_000, lost: 120_000, second: { cadence: 'ANNUAL' } });
  savings.balance = 0;                     // spent since
  out.offsetAccount.balance = 0;
  const jul = plan.reduce({ ...out }, { type: 'AU_PERIOD_ADVANCE', date: '2030-07-01' }, new Date('2030-07-01'));
  assert.equal(jul.next.length, 0, 'not again in July');
  assert.equal(jul.liquidityPools.cash.lastFired.g2c, 2030);
  const jan = plan.reduce({ ...jul }, { type: 'US_PERIOD_ADVANCE', date: '2031-01-01' }, D(2031));
  assert.deepEqual(jan.next.map(a => a.flowId), ['g2c'], 'and again next year');
});

test('POOL-896 (#896): a flow is planned for what the draw will take: no minimum balance, no held bond', () => {
  const metricsOf = ({ min = 0, floor = null, held = false }) => {
    const savings = new CheckingAccount(20_000, { country: 'US', currency: USD, minimumBalance: min });
    const broker  = new BrokerageAccount(100_000, { country: 'US', currency: USD, minimumBalance: 7_000 });
    const bond = (id, marketValue, extra = {}) => ({ ...new Holding({ id, allocation: ALLOCATION.BOND, marketValue,
      costBasis: marketValue, purchaseDate: D(2026), rateKey: 'FIXED_INCOME_US', maturityDate: D(2031), faceValue: marketValue }), ...extra });
    broker.holdings = [bond('free', 40_000), bond('kept', 60_000, held ? { holdToMaturity: true } : {})];
    const g = normalizeLiquidityGraph({ pools: [
      { id: 'cash', claims: [{ key: 'usSavingsAccount' }], ...(floor ? { floor: { mode: 'AMOUNT', value: floor } } : {}) },
      { id: 'bonds', claims: [{ key: 'usStockAccount', sleeves: ['BOND'] }] },
    ], flows: [] }, ACCOUNTS);
    const st = { usSavingsAccount: savings, usStockAccount: broker, monthlyExpenses: 1_000, effectiveExchangeRates: { USD_AUD: 1 } };
    return allPoolMetrics(st, g, poolContext(st));
  };
  assert.equal(metricsOf({}).cash.available, 20_000);
  const m = metricsOf({ min: 3_000 }).cash;
  assert.equal(m.available, 17_000);
  assert.deepEqual([m.balance, m.accessible], [20_000, 20_000], 'still held, and still cover');
  // Two limits on the same money: the tighter one binds.
  assert.equal(metricsOf({ min: 3_000, floor: 5_000 }).cash.available, 15_000);
  assert.equal(metricsOf({ min: 3_000, floor: 1_000 }).cash.available, 17_000);
  assert.equal(metricsOf({ min: 30_000 }).cash.available, 0);
  // A brokerage has no minimum balance; a bond held to maturity is not for sale.
  assert.equal(metricsOf({}).bonds.available, 100_000);
  assert.equal(metricsOf({ held: true }).bonds.available, 40_000);
});

// ─── POOL-8: the transfer executor goes through the taxing seam ─────────────────────

test('POOL-8: a cross-account flow raises the disposal tax action, not just a balance', () => {
  const svc     = new AccountService(new Graph(), new GraphQueryApi(new Graph()), new EventBus());
  const graph   = normalizeLiquidityGraph({
    pools: [
      { id: 'cash',   spendOrder: 10, claims: [{ key: 'usSavingsAccount' }], target: { mode: 'AMOUNT', value: 100_000 } },
      { id: 'growth', spendOrder: 20, claims: [{ key: 'usStockAccount', sleeves: ['EQUITY'] }] },
    ],
    flows: [{ id: 'g2c', from: 'growth', to: 'cash' }],
  }, ACCOUNTS);
  const savings = new CheckingAccount(0, { country: 'US', currency: USD });
  const broker  = new BrokerageAccount(500_000, { country: 'US', currency: USD, drawdownPriority: 4 });
  broker.holdings = [new Holding({ id: 'eq', allocation: ALLOCATION.EQUITY, marketValue: 500_000, costBasis: 100_000, purchaseDate: D(2010), rateKey: 'EQUITY_US' })];
  const state = { usSavingsAccount: savings, usStockAccount: broker, personBirthDate: new Date(1970, 0, 1),
                  monthlyExpenses: 10_000, effectiveExchangeRates: { USD_AUD: 1 } };

  const apply = new PoolFlowApplyReducer({ accountService: svc, graph, accounts: ACCOUNTS });
  const out = apply.reduce(state, { type: 'POOL_FLOW_APPLY', flowId: 'g2c', from: 'growth', to: 'cash', amountBase: 100_000 }, new Date('2030-06-30'));

  assert.equal(Math.round(savings.balance), 100_000);
  assert.equal(Math.round(broker.holdings[0].marketValue), 400_000);
  // A refill that sold an appreciated lot and raised NO tax action is the bug this repo has
  // now found three times. Assert on the action stream, not the balance.
  const tax = out.next.filter(a => a.type === 'STOCK_WITHDRAWAL_TAX');
  assert.equal(tax.length, 1, 'the sale must raise exactly one disposal-tax action');
  assert.ok(tax[0].gain > 0, 'and it must carry the realized gain');
});

// ─── POOL-8c: §12.4a — the offset BUYS into the book ────────────────────────────────

test('POOL-8c: a flow out of an offset buys the destination sleeve as a fresh, dated lot', () => {
  const svc   = new AccountService(new Graph(), new GraphQueryApi(new Graph()), new EventBus());
  const graph = normalizeLiquidityGraph({
    pools: [
      { id: 'offset', spendOrder: 10, claims: [{ key: 'offsetAccount' }] },
      { id: 'growth', spendOrder: 20, claims: [{ key: 'usStockAccount', sleeves: ['EQUITY'] }] },
    ],
    // The dip-buy: no cash-like destination anywhere, so this edge is a PURCHASE.
    flows: [{ id: 'o2g', from: 'offset', to: 'growth', amount: { fractionOfSource: 0.25 },
              gate: { targetReturnUnder: -0.1 } }],
  }, ACCOUNTS);
  const offset = new OffsetAccount(400_000, { offsetsPropertyKey: 'house', country: 'US', currency: USD });
  const broker = new BrokerageAccount(600_000, { country: 'US', currency: USD, drawdownPriority: 4 });
  broker.holdings = [
    new Holding({ id: 'eq',   allocation: ALLOCATION.EQUITY, marketValue: 500_000, costBasis: 200_000, purchaseDate: D(2010), rateKey: 'EQUITY_US' }),
    new Holding({ id: 'bond', allocation: ALLOCATION.BOND,   marketValue: 100_000, costBasis: 100_000, purchaseDate: D(2010), rateKey: 'FIXED_INCOME_US' }),
  ];
  const state = { offsetAccount: offset, usStockAccount: broker, personBirthDate: new Date(1970, 0, 1),
                  monthlyExpenses: 10_000, effectiveExchangeRates: { USD_AUD: 1 } };

  new PoolFlowApplyReducer({ accountService: svc, graph, accounts: ACCOUNTS })
    .reduce(state, { type: 'POOL_FLOW_APPLY', flowId: 'o2g', from: 'offset', to: 'growth', amountBase: 100_000 }, new Date('2030-06-30'));

  assert.equal(Math.round(offset.balance), 300_000);
  assert.equal(Math.round(broker.balance), 700_000);
  // The money became EQUITY, and ONLY equity — a pro-rata credit would have put a sixth of
  // it in the bond sleeve, which is a purchase the author never asked for.
  const eq   = broker.holdings.filter(h => h.allocation === ALLOCATION.EQUITY);
  const bond = broker.holdings.find(h => h.allocation === ALLOCATION.BOND);
  assert.equal(Math.round(eq.reduce((sum, h) => sum + h.marketValue, 0)), 600_000);
  assert.equal(Math.round(bond.marketValue), 100_000);
  // A PURCHASE opens a lot dated at the purchase, with basis equal to the cash spent.
  // Blending it into the 2010 lot would have aged it: the §1222 short/long split, the AU
  // 12-month discount and the AU CPI indexation all read that date.
  const fresh = eq.find(h => h.id !== 'eq');
  assert.ok(fresh, 'the buy must open its own vintage lot');
  assert.equal(Math.round(fresh.marketValue), 100_000);
  assert.equal(Math.round(fresh.costBasis),   100_000);
  assert.equal(new Date(fresh.purchaseDate).getUTCFullYear(), 2030);
  // …and the un-appreciated 2010 lot is untouched: an offset draw is not a disposal.
  assert.equal(broker.holdings.find(h => h.id === 'eq').costBasis, 200_000);
});

test('POOL-8d: buying a sleeve the destination account does not yet hold OPENS it', () => {
  const svc   = new AccountService(new Graph(), new GraphQueryApi(new Graph()), new EventBus());
  const graph = normalizeLiquidityGraph({
    pools: [
      { id: 'offset',  spendOrder: 10, claims: [{ key: 'offsetAccount' }] },
      { id: 'reserve', spendOrder: 20, claims: [{ key: 'usStockAccount', sleeves: ['BOND'] }] },
    ],
    flows: [{ id: 'o2r', from: 'offset', to: 'reserve', amount: { fractionOfSource: 1 } }],
  }, ACCOUNTS);
  const offset = new OffsetAccount(50_000, { offsetsPropertyKey: 'house', country: 'US', currency: USD });
  const broker = new BrokerageAccount(100_000, { country: 'US', currency: USD, role: 'us-stock', drawdownPriority: 4 });
  broker.holdings = [new Holding({ id: 'eq', allocation: ALLOCATION.EQUITY, marketValue: 100_000, costBasis: 100_000, purchaseDate: D(2010), rateKey: 'EQUITY_US' })];
  const state = { offsetAccount: offset, usStockAccount: broker, personBirthDate: new Date(1970, 0, 1),
                  monthlyExpenses: 10_000, effectiveExchangeRates: { USD_AUD: 1 } };

  new PoolFlowApplyReducer({ accountService: svc, graph, accounts: ACCOUNTS })
    .reduce(state, { type: 'POOL_FLOW_APPLY', flowId: 'o2r', from: 'offset', to: 'reserve', amountBase: 20_000 }, new Date('2030-06-30'));

  const bond = broker.holdings.find(h => h.allocation === ALLOCATION.BOND);
  assert.ok(bond, 'the purchase must open the sleeve it names');
  assert.equal(Math.round(bond.marketValue), 20_000);
  // A lot whose rateKey does not match its allocation is invisible to the series that is
  // supposed to move it — it would sit flat for the rest of the run.
  assert.equal(bond.rateKey, 'FIXED_INCOME_US');
  assert.equal(Math.round(broker.balance), 120_000);
  assert.equal(Math.round(broker.holdings.reduce((sum, h) => sum + h.marketValue, 0)), 120_000);
});

test('POOL-8b: a scoped draw does not reach past its source pool', () => {
  const svc   = new AccountService(new Graph(), new GraphQueryApi(new Graph()), new EventBus());
  const graph = normalizeLiquidityGraph({
    pools: [
      { id: 'cash',   spendOrder: 10, claims: [{ key: 'usSavingsAccount' }], target: { mode: 'AMOUNT', value: 500_000 } },
      { id: 'growth', spendOrder: 20, claims: [{ key: 'usStockAccount', sleeves: ['EQUITY'] }] },
    ],
    flows: [{ id: 'g2c', from: 'growth', to: 'cash' }],
  }, ACCOUNTS);
  const savings = new CheckingAccount(0, { country: 'US', currency: USD });
  const broker  = new BrokerageAccount(150_000, { country: 'US', currency: USD, drawdownPriority: 4 });
  broker.holdings = [
    new Holding({ id: 'eq',   allocation: ALLOCATION.EQUITY, marketValue: 100_000, costBasis: 100_000, purchaseDate: D(2010), rateKey: 'EQUITY_US' }),
    new Holding({ id: 'bond', allocation: ALLOCATION.BOND,   marketValue:  50_000, costBasis:  50_000, purchaseDate: D(2010), rateKey: 'FIXED_INCOME_US' }),
  ];
  // A whole extra account the sequence walk WOULD have fallen through to (§3.1 rule 3).
  const other = new BrokerageAccount(400_000, { country: 'US', currency: USD, drawdownPriority: 5 });
  other.holdings = [new Holding({ id: 'x', allocation: ALLOCATION.EQUITY, marketValue: 400_000, costBasis: 400_000, purchaseDate: D(2010), rateKey: 'EQUITY_US' })];
  const state = { usSavingsAccount: savings, usStockAccount: broker, auStockAccount: other,
                  personBirthDate: new Date(1970, 0, 1), monthlyExpenses: 10_000,
                  effectiveExchangeRates: { USD_AUD: 1 } };

  new PoolFlowApplyReducer({ accountService: svc, graph, accounts: ACCOUNTS })
    .reduce(state, { type: 'POOL_FLOW_APPLY', flowId: 'g2c', from: 'growth', to: 'cash', amountBase: 500_000 }, new Date('2030-06-30'));

  // Exactly the pool's own EQUITY sleeve, and nothing else: not the same account's bonds,
  // not the next account down the priority order. A refill that quietly reached past its
  // source would be indistinguishable from the refill working.
  assert.equal(Math.round(savings.balance), 100_000);
  assert.equal(broker.holdings.find(h => h.id === 'bond')?.marketValue, 50_000);
  assert.equal(other.holdings[0].marketValue, 400_000);
});

// ─── POOL-9: one authority ─────────────────────────────────────────────────────────

test('POOL-9: a graph target sizes its own class and leaves the others to the schedule', async () => {
  const { RebalanceToTargetReducer } = await import('../../src/finance/behavioral/rebalance-to-target-reducer.js');
  const graph = normalizeLiquidityGraph({
    pools: [
      { id: 'reserve', spendOrder: 10, claims: [{ key: 'usStockAccount', sleeves: ['BOND'] }],
        target: { mode: 'YEARS_OF_SPEND', value: 4 } },
      { id: 'growth',  spendOrder: 20, claims: [{ key: 'usStockAccount', sleeves: ['EQUITY', 'GOLD'] }] },
    ],
  }, ACCOUNTS);
  const r = new RebalanceToTargetReducer({
    accounts: [{ stateKey: 'usStockAccount', role: 'us-stock' }],
    targetAllocation: { EQUITY: 0.90, GOLD: 0.10 },
    poolGraph: graph,
  });
  // 4 years × 120k = 480k of a 1.2m book ⇒ BOND 40%; the residual 60% splits 90:10.
  const state = { monthlyExpenses: 10_000, effectiveExchangeRates: { USD_AUD: 1 },
                  liquidityPools: { reserve: { target: 480_000 }, growth: {} } };
  const mix = r.resolveScheduledTarget(state, { type: 'US_PERIOD_ADVANCE' }, 1_200_000);
  assert.equal(+mix.BOND.toFixed(4), 0.4);
  assert.equal(+mix.EQUITY.toFixed(4), 0.54);
  assert.equal(+mix.GOLD.toFixed(4), 0.06);
});

test('POOL-9a: a target of ZERO holds none of the class — it does not fall back to the schedule', async () => {
  // "Hold no reserve" is an authorable policy and the natural bottom row of any pool-size
  // sweep. The guard here used to read `target > 0`, which conflated "no target resolved"
  // with "the target is nothing", so a 0-year arm silently held the AUTHORED bond weight —
  // and the bottom row of a size sweep was not a member of its own series. It was found in
  // the field, by a 0-year arm holding MORE bonds than the 2-year arm beside it.
  const { RebalanceToTargetReducer } = await import('../../src/finance/behavioral/rebalance-to-target-reducer.js');
  const graph = normalizeLiquidityGraph({
    pools: [
      { id: 'reserve', spendOrder: 10, claims: [{ key: 'usStockAccount', sleeves: ['BOND'] }],
        target: { mode: 'YEARS_OF_SPEND', value: 0 } },
      { id: 'growth',  spendOrder: 20, claims: [{ key: 'usStockAccount', sleeves: ['EQUITY', 'GOLD'] }] },
    ],
  }, ACCOUNTS);
  const r = new RebalanceToTargetReducer({
    accounts: [{ stateKey: 'usStockAccount', role: 'us-stock' }],
    // A schedule that WANTS bonds, so a fall-through is visible rather than coincidental.
    targetAllocation: { EQUITY: 0.60, BOND: 0.30, GOLD: 0.10 },
    poolGraph: graph,
  });
  const state = { monthlyExpenses: 10_000, effectiveExchangeRates: { USD_AUD: 1 },
                  liquidityPools: { reserve: { target: 0 }, growth: {} } };
  const mix = r.resolveScheduledTarget(state, { type: 'US_PERIOD_ADVANCE' }, 1_200_000);

  assert.equal(+((mix.BOND ?? 0).toFixed(6)), 0, 'a 0 target must hold no bonds');
  // …and the whole book goes to the classes no pool sized, in their scheduled proportions.
  assert.equal(+((mix.EQUITY + mix.GOLD).toFixed(4)), 1);
  assert.equal(+(mix.EQUITY / mix.GOLD).toFixed(4), 6);

  // A pool that resolved NO target still falls through, which is the case the old guard
  // was actually written for.
  const noTarget = new RebalanceToTargetReducer({
    accounts: [{ stateKey: 'usStockAccount', role: 'us-stock' }],
    targetAllocation: { EQUITY: 0.60, BOND: 0.30, GOLD: 0.10 },
    poolGraph: normalizeLiquidityGraph({
      pools: [
        { id: 'reserve', spendOrder: 10, claims: [{ key: 'usStockAccount', sleeves: ['BOND'] }] },
        { id: 'cash',    spendOrder: 15, claims: [{ key: 'usStockAccount', sleeves: ['CASH'] }],
          target: { mode: 'YEARS_OF_SPEND', value: 1 } },
        { id: 'growth',  spendOrder: 20, claims: [{ key: 'usStockAccount', sleeves: ['EQUITY', 'GOLD'] }] },
      ],
    }, ACCOUNTS),
  }).resolveScheduledTarget(
    { monthlyExpenses: 10_000, effectiveExchangeRates: { USD_AUD: 1 },
      liquidityPools: { reserve: {}, cash: { target: 120_000 }, growth: {} } },
    { type: 'US_PERIOD_ADVANCE' }, 1_200_000);
  assert.ok(noTarget.BOND > 0, 'an unsized pool leaves its class to the schedule');
});

test('POOL-9b: a veto pins the vetoed class at what is held, so the band cannot sell it', async () => {
  const { RebalanceToTargetReducer } = await import('../../src/finance/behavioral/rebalance-to-target-reducer.js');
  const graph = normalizeLiquidityGraph({
    pools: [
      { id: 'reserve', spendOrder: 10, claims: [{ key: 'usStockAccount', sleeves: ['BOND'] }] },
      { id: 'growth',  spendOrder: 20, claims: [{ key: 'usStockAccount', sleeves: ['EQUITY'] }] },
    ],
  }, ACCOUNTS);
  const r = new RebalanceToTargetReducer({
    accounts: [{ stateKey: 'usStockAccount', role: 'us-stock' }],
    targetAllocation: { EQUITY: 0.60, BOND: 0.40 },
    poolGraph: graph,
  });
  const state = { monthlyExpenses: 10_000, effectiveExchangeRates: { USD_AUD: 1 },
                  liquidityPools: {}, poolRefillPlan: { vetoed: ['growth'] } };
  // The book holds 50% equity against a 60% target — the band would BUY equity, which
  // means selling bonds, which is fine. What it must never do is SELL the vetoed class.
  const mix = r.resolveScheduledTarget(state, { type: 'US_PERIOD_ADVANCE' }, 1_000_000, { EQUITY: 0.80, BOND: 0.20 });
  assert.ok(mix.EQUITY >= 0.80 - 1e-9, `vetoed class must not be sold down (got ${mix.EQUITY})`);
  assert.equal(+(mix.EQUITY + mix.BOND).toFixed(6), 1);
});

// ─── POOL-10: validation ───────────────────────────────────────────────────────────

const throws = (graph, re, accounts = ACCOUNTS, opts = {}) =>
  assert.throws(() => normalizeLiquidityGraph(graph, accounts, opts), re);

test('POOL-10: every config error in §12.7 throws at config time', () => {
  const P = (over) => ({ pools: [{ id: 'a', spendOrder: 1, claims: [{ key: 'usSavingsAccount' }], ...over }] });

  throws({ pools: [P().pools[0], P().pools[0]] }, /duplicate pool id/);
  throws(P({ claims: [{ key: 'nope' }] }), /not an account stateKey/);
  throws(P({ claims: [{ key: 'usSavingsAccount', sleeves: ['BOND'] }] }), /only a BROKERAGE account/);
  throws(P({ claims: [{ key: 'usStockAccount', sleeves: ['NOPE'] }] }), /unknown sleeve/);
  throws(P({ capacity: { mode: 'OFFSET_CAP' } }), /is not an offset account/);
  // overlap ACROSS pools — the error §3 could not have, because a list has one walk
  throws({ pools: [
    { id: 'a', spendOrder: 1, claims: [{ key: 'usStockAccount', sleeves: ['BOND'] }] },
    { id: 'b', spendOrder: 2, claims: [{ key: 'usStockAccount', sleeves: ['BOND', 'EQUITY'] }] },
  ] }, /another pool already claims/);
  // a size target across two classes has no unique split
  throws(P({ claims: [{ key: 'usStockAccount', sleeves: ['BOND', 'CASH'] }], target: 4 }),
         /has no unique split across classes/);
  // flows
  throws({ ...P(), flows: [{ id: 'f', from: 'a', to: 'zzz' }] }, /unknown destination pool/);
  throws({ ...P(), flows: [{ id: 'f', from: 'a', to: 'a' }] }, /self-edge/);
  throws({ pools: [
    { id: 'a', spendOrder: 1, claims: [{ key: 'usSavingsAccount' }] },
    { id: 'b', spendOrder: 2, claims: [{ key: 'auSavingsAccount' }], target: 1 },
  ], flows: [
    { id: 'ab', from: 'a', to: 'b' },
    { id: 'ba', from: 'b', to: 'a' },
  ] }, /unconditional laundering loop/);
  // a toTarget flow into a pool with no size can only ever move zero
  throws({ pools: [
    { id: 'a', spendOrder: 1, claims: [{ key: 'usSavingsAccount' }] },
    { id: 'b', spendOrder: 2, claims: [{ key: 'auSavingsAccount' }] },
  ], flows: [{ id: 'ab', from: 'a', to: 'b' }] }, /has no `target`/);
  // a transfer into a pool with nowhere to deposit AND no single sleeve to buy (§12.4a):
  // across two sleeves there is no unique split for the money.
  throws({ pools: [
    { id: 'a', spendOrder: 1, claims: [{ key: 'usSavingsAccount' }] },
    { id: 'b', spendOrder: 2, claims: [{ key: 'usStockAccount', sleeves: ['BOND', 'EQUITY'] }] },
  ], flows: [{ id: 'ab', from: 'a', to: 'b', amount: { fractionOfSource: 0.5 } }] },
    /neither of the two things a transfer can land in/);
  // …nor into an UNNARROWED brokerage claim: "buy the account's current mix" is a second,
  // silently different policy wearing the same edge, so it has to be said explicitly.
  throws({ pools: [
    { id: 'a', spendOrder: 1, claims: [{ key: 'usSavingsAccount' }] },
    { id: 'b', spendOrder: 2, claims: [{ key: 'usStockAccount' }] },
  ], flows: [{ id: 'ab', from: 'a', to: 'b', amount: { fractionOfSource: 0.5 } }] },
    /neither of the two things a transfer can land in/);
  // a drawdown BASIS with no drawdown clause to govern (§20.14): it would round-trip a
  // setting that decides nothing, so every saved graph would differ from itself.
  throws({ pools: [
    { id: 'a', spendOrder: 1, claims: [{ key: 'usSavingsAccount' }] },
    { id: 'b', spendOrder: 2, claims: [{ key: 'auSavingsAccount' }], target: 1 },
  ], flows: [{ id: 'ab', from: 'a', to: 'b', gate: { drawdownBasis: 'INDEX' } }] },
    /no drawdown clause/);
  throws({ pools: [
    { id: 'a', spendOrder: 1, claims: [{ key: 'usSavingsAccount' }] },
    { id: 'b', spendOrder: 2, claims: [{ key: 'auSavingsAccount' }], target: 1 },
  ], flows: [{ id: 'ab', from: 'a', to: 'b', gate: { sourceDrawdownUnder: 0.05, drawdownBasis: 'PRICE' } }] },
    /drawdownBasis 'PRICE' is unknown/);
  // the three "two authorities" errors
  throws(P(), /PROPORTIONAL/, ACCOUNTS, { drawdownMode: 'PROPORTIONAL' });
  throws(P(), /COMPILES to that field/, ACCOUNTS, { hasDrawdownSequence: true });
  throws(P({ claims: [{ key: 'usStockAccount', sleeves: ['BOND'] }], target: 4 }),
         /poolCashYears/, ACCOUNTS, { hasLegacyPoolYears: true });
});

// ─── §12.2b — the REMAINDER target ────────────────────────────────────────────────
//
// The shape: a fixed aggregate of cover held across several pools, with ONE absorbing what
// the others do not provide. It exists because an offset's OFFSET_CAP falls as its loan
// amortises and nothing refills it — the ceiling dropped, not the balance — so a per-node
// target cannot see the reserve decaying underneath it.

/** cash 1yr target + an offset capped by its loan + a bond pool taking the remainder of 5yr. */
const REM_GRAPH = (over = {}) => ({ pools: [
  { id: 'cash',   spendOrder: 10, claims: [{ key: 'usSavingsAccount' }],
    target: { mode: 'YEARS_OF_SPEND', value: 1 } },
  { id: 'offset', spendOrder: 20, claims: [{ key: 'offsetAccount' }],
    capacity: { mode: 'OFFSET_CAP' } },
  { id: 'bond',   spendOrder: 30, claims: [{ key: 'usStockAccount', sleeves: ['BOND'] }],
    target: { mode: 'YEARS_OF_SPEND_REMAINDER', value: 5, after: ['cash', 'offset'], ...over } },
] });

/** monthlyExpenses 10k ⇒ 120k/yr. cash/bond are balances; offset is capped by `loan`. */
function remState({ cash = 120_000, offset = 300_000, loan = 240_000, bond = 0 } = {}) {
  const brokerage = new BrokerageAccount(bond, { country: 'US', currency: USD });
  brokerage.holdings = bond > 0
    ? [new Holding({ allocation: ALLOCATION.BOND, marketValue: bond, costBasis: bond })] : [];
  return {
    usSavingsAccount: new CheckingAccount(cash, { country: 'US', currency: USD }),
    offsetAccount:    new OffsetAccount(offset, { offsetsPropertyKey: 'house', country: 'AU', currency: AUD }),
    houseLoan:        new LoanAccount(loan, { linkedPropertyKey: 'house', country: 'AU', currency: AUD }),
    usStockAccount:   brokerage,
    monthlyExpenses: 10_000,
    effectiveExchangeRates: { USD_AUD: 1 },
  };
}

const remTarget = (state, over) => {
  const g = normalizeLiquidityGraph(REM_GRAPH(over), ACCOUNTS);
  return allPoolMetrics(state, g, poolContext(state)).bond.target;
};

test('POOL-18: a remainder target is the aggregate less what the named pools cover', () => {
  // 5yr = 600k. cash claims 1yr = 120k. offset is capped at the loan = 240k (2yr).
  // ⇒ bond holds the remaining 240k, i.e. 2 years.
  assert.equal(remTarget(remState()), 240_000);
});

test('POOL-18b: as the offset cap amortises away, the remainder pool grows to hold the gap', () => {
  // This is the whole point: nothing refills the offset, because it is the CEILING that fell.
  // Without the mode the aggregate reserve decays and no per-node target can see it happen.
  assert.equal(remTarget(remState({ loan: 240_000 })), 240_000);   // offset covers 2yr ⇒ bond 2yr
  assert.equal(remTarget(remState({ loan: 120_000 })), 360_000);   // offset covers 1yr ⇒ bond 3yr
  assert.equal(remTarget(remState({ loan:       0 })), 480_000);   // offset gone     ⇒ bond 4yr
  // The aggregate is conserved throughout: cash 1yr + offset + bond == 5yr, every time.
  for (const loan of [240_000, 120_000, 0]) {
    const st = remState({ loan });
    const m  = allPoolMetrics(st, normalizeLiquidityGraph(REM_GRAPH(), ACCOUNTS), poolContext(st));
    assert.equal(m.cash.target + m.offset.utilised + m.bond.target, 600_000);
  }
});

test('POOL-18c: a referenced pool counts its TARGET, so a drained cash pool moves nothing', () => {
  // The decision behind the mode. A target is the pool\'s claim about what it holds and the
  // refill flows are what keep that claim true; reacting to a cash pool that is briefly under
  // it would start a rebalance to fix something a flow is already fixing.
  assert.equal(remTarget(remState({ cash: 120_000 })), 240_000);
  assert.equal(remTarget(remState({ cash:  36_000 })), 240_000);   // 0.3yr of cash — unchanged
  assert.equal(remTarget(remState({ cash:       0 })), 240_000);
});

test('POOL-18d: a referenced pool with NO target counts its utilised cover, not its balance', () => {
  // The offset has no target, so only what it actually covers counts — and `utilised` is
  // min(balance, cap): cash parked above the debt suppresses no interest and is cover for
  // nobody, which is the same reading POOL-4 pinned for the metric itself.
  assert.equal(remTarget(remState({ offset: 300_000, loan: 240_000 })), 240_000);
  // Balance far above the cap changes nothing — the ceiling is what counts.
  assert.equal(remTarget(remState({ offset: 900_000, loan: 240_000 })), 240_000);
  // Balance BELOW the cap does count, because then the balance is the binding side.
  assert.equal(remTarget(remState({ offset:  60_000, loan: 240_000 })), 420_000);
});

test('POOL-18d2: a CAPPED pool counts real cover, so a huge authored target is inert', () => {
  // The case that makes the mode usable at all. A `toTarget` refill edge into a pool with no
  // target is rejected at config time, so an offset that should "hold as much as possible" must
  // still carry one — authored far above its ceiling, with the refill filling to whichever
  // binds. Counting that authored figure as cover would peg the remainder at zero forever and
  // invert the feature: the reserve would decay exactly as it does without it.
  const withTarget = { target: { mode: 'AMOUNT', value: 9_000_000 } };
  const g = normalizeLiquidityGraph({ pools: [
    { id: 'cash',   spendOrder: 10, claims: [{ key: 'usSavingsAccount' }],
      target: { mode: 'YEARS_OF_SPEND', value: 1 } },
    { id: 'offset', spendOrder: 20, claims: [{ key: 'offsetAccount' }],
      capacity: { mode: 'OFFSET_CAP' }, ...withTarget },
    { id: 'bond',   spendOrder: 30, claims: [{ key: 'usStockAccount', sleeves: ['BOND'] }],
      target: { mode: 'YEARS_OF_SPEND_REMAINDER', value: 5, after: ['cash', 'offset'] } },
  ] }, ACCOUNTS);
  const at = (loan) => {
    const st = remState({ loan });
    return allPoolMetrics(st, g, poolContext(st)).bond.target;
  };
  // The 9M target is ignored in favour of real cover, so the remainder tracks the amortisation.
  assert.equal(at(240_000), 240_000);
  assert.equal(at(120_000), 360_000);
  assert.equal(at(0),       480_000);
  // And an UNCAPPED pool still counts its claim, not its balance — that distinction is what
  // keeps the drained-cash thrash POOL-18c rules out from coming back.
  const st = remState({ cash: 0 });
  assert.equal(allPoolMetrics(st, g, poolContext(st)).bond.target, 240_000);
});

test('POOL-18d3: an EMPTY capped pool contributes nothing, however much room it has', () => {
  // Found on the reference plan, not by reading the code. The offset reached a year with
  // balance 0 and ~$149k of capacity — the loan was outstanding so the room was real, but the
  // `growth → offset` refill was gated shut with the growth pool 34% below its high. Counting
  // the room as cover under-provisioned the bond pool by that amount PRECISELY IN A DOWN
  // MARKET, which is inverted from what a reserve is for.
  const g = normalizeLiquidityGraph({ pools: [
    { id: 'cash',   spendOrder: 10, claims: [{ key: 'usSavingsAccount' }],
      target: { mode: 'YEARS_OF_SPEND', value: 1 } },
    { id: 'offset', spendOrder: 20, claims: [{ key: 'offsetAccount' }],
      capacity: { mode: 'OFFSET_CAP' }, target: { mode: 'AMOUNT', value: 9_000_000 } },
    { id: 'bond',   spendOrder: 30, claims: [{ key: 'usStockAccount', sleeves: ['BOND'] }],
      target: { mode: 'YEARS_OF_SPEND_REMAINDER', value: 5, after: ['cash', 'offset'] } },
  ] }, ACCOUNTS);
  // Offset DRAINED but its loan — and so its room — still substantial.
  const st = remState({ offset: 0, loan: 240_000 });
  const m  = allPoolMetrics(st, g, poolContext(st));
  assert.equal(m.offset.capacity, 240_000);   // the room is real
  assert.equal(m.offset.utilised, 0);         // the cover is not
  assert.equal(m.bond.target, 480_000);       // ⇒ bonds carry the full remaining 4 years
});

test('POOL-18e: the remainder clamps at zero — an over-covered aggregate never goes negative', () => {
  // A negative target would read as "sell the bond sleeve to nothing", which is a policy
  // nobody authored; the reserve simply being ahead of plan is not a reason to act.
  assert.equal(remTarget(remState({ loan: 900_000, offset: 900_000 })), 0);
});

test('POOL-18f: shortfall is recomputed with the resolved target, not left from the null pass', () => {
  // `shortfall` is what a `toTarget` refill moves, and it is computed on the first pass when
  // this target is still null. Stale there ⇒ every refill into a remainder pool moves zero.
  const st = remState({ bond: 100_000 });
  const m  = allPoolMetrics(st, normalizeLiquidityGraph(REM_GRAPH(), ACCOUNTS), poolContext(st));
  assert.equal(m.bond.target, 240_000);
  assert.equal(m.bond.shortfall, 140_000);
});

test('POOL-18g: the remainder target\'s config errors', () => {
  const bad = (over, re) => assert.throws(
    () => normalizeLiquidityGraph(REM_GRAPH(over), ACCOUNTS), re);
  bad({ after: undefined }, /needs a non-empty `after`/);
  bad({ after: [] },        /needs a non-empty `after`/);
  bad({ after: ['cash', 'cash'] }, /names the same pool twice/);
  bad({ after: ['cash', 'nope'] }, /not a pool in this graph/);
  bad({ after: ['cash', 'bond'] }, /names itself/);
  // Chained remainders: the resolution ORDER would decide the answer, and a graph is a set.
  assert.throws(() => normalizeLiquidityGraph({ pools: [
    { id: 'a', spendOrder: 1, claims: [{ key: 'usSavingsAccount' }],
      target: { mode: 'YEARS_OF_SPEND_REMAINDER', value: 5, after: ['b'] } },
    { id: 'b', spendOrder: 2, claims: [{ key: 'usStockAccount', sleeves: ['BOND'] }],
      target: { mode: 'YEARS_OF_SPEND_REMAINDER', value: 3, after: ['c'] } },
    { id: 'c', spendOrder: 3, claims: [{ key: 'auSavingsAccount' }], target: 1 },
  ] }, ACCOUNTS), /which is itself a remainder/);
});

test('POOL-10c2: the §12.2 conflict needs a rebalancer to be a conflict at all', () => {
  // `poolCashYears`/`poolBondYears` and a pool `target` are both read in exactly ONE place —
  // TARGET_ALLOCATION's reducers. This validator runs in the toolset's state projection,
  // which runs whichever strategies are selected, so without that strategy the throw refused
  // to compile a scenario over two numbers nothing reads. The user-visible shape: unchecking
  // LIQUIDITY_POOLS does not clear the graph, so someone who unchecks it and then reaches for
  // the legacy pair hits a wall with no live conflict behind it.
  const G = { pools: [{ id: 'a', spendOrder: 1,
    claims: [{ key: 'usStockAccount', sleeves: ['BOND'] }], target: 4 }] };

  // No rebalancer ⇒ nothing reads either authority ⇒ it compiles.
  assert.ok(normalizeLiquidityGraph(G, ACCOUNTS, { hasLegacyPoolYears: true, hasRebalancer: false }));
  // A rebalancer ⇒ both are live ⇒ still throws. This is the case that must NOT regress.
  throws(G, /poolCashYears/, ACCOUNTS, { hasLegacyPoolYears: true, hasRebalancer: true });
  // Absent is not "no strategies": a caller that cannot see the strategy list keeps the
  // strict reading, so the guard cannot be lost by forgetting to pass the flag.
  throws(G, /poolCashYears/, ACCOUNTS, { hasLegacyPoolYears: true });
});

test('POOL-10c3: resolveLiquidityGraph reads the rebalancer off behavioralStrategies', () => {
  const base = { liquidityGraph: { pools: [{ id: 'a', spendOrder: 1,
    claims: [{ key: 'usStockAccount', sleeves: ['BOND'] }], target: 4 }] },
    poolCashYears: 3 };

  assert.ok(resolveLiquidityGraph({ ...base, behavioralStrategies: ['BOND_LADDER'] }, ACCOUNTS),
    'no TARGET_ALLOCATION ⇒ no reader ⇒ compiles');
  assert.throws(
    () => resolveLiquidityGraph({ ...base, behavioralStrategies: ['TARGET_ALLOCATION'] }, ACCOUNTS),
    /poolCashYears/);
  // A params bag that never mentions the field must stay strict.
  assert.throws(() => resolveLiquidityGraph(base, ACCOUNTS), /poolCashYears/);
});

test('POOL-10c4: the §12.2 message names the pools and the strategy that does not clear them', () => {
  // The message used to say only "drop the legacy params", which assumes the reader wanted
  // the graph. Someone who just unchecked LIQUIDITY_POOLS has no way to connect that to the
  // stale `liquidityGraph` param still carrying the targets — so both facts are in the text.
  let msg = '';
  try {
    normalizeLiquidityGraph({ pools: [
      { id: 'cash',   spendOrder: 1, claims: [{ key: 'usStockAccount', sleeves: ['CASH'] }], target: 3 },
      { id: 'buffer', spendOrder: 2, claims: [{ key: 'usStockAccount', sleeves: ['BOND'] }], target: 2 },
      { id: 'growth', spendOrder: 3, claims: [{ key: 'usStockAccount', sleeves: ['EQUITY'] }] },
    ] }, ACCOUNTS, { hasLegacyPoolYears: true });
  } catch (e) { msg = e.message; }
  assert.match(msg, /'cash', 'buffer'/);          // named, in authored order
  assert.doesNotMatch(msg, /'growth'/);           // and only the ones that carry a target
  assert.match(msg, /LIQUIDITY_POOLS strategy does not clear the graph/);
  assert.match(msg, /clear the `liquidityGraph` param/);   // the other way out, stated
});

test('POOL-10d: the reported problems are the thrown ones, localized to their field', () => {
  // The authoring UI and the boot-time recovery overlay both need every problem at once,
  // keyed to the cell that carries it — and they must agree with the compiler to the
  // letter, or a value one accepts is a value the other refuses to load.
  const params = { liquidityGraph: { pools: [
    { id: 'offset', spendOrder: 1, target: { mode: 'PERCENT', value: 100 },
      capacity: { mode: 'YEARS_OF_SPEND', value: -3 }, claims: [{ key: 'offsetAccount' }] },
    { id: 'cash',   spendOrder: 2, target: { mode: 'YEARS_OF_SPEND', value: 1 },
      claims: [{ key: 'usSavingsAccount' }] },
  ] } };
  const problems = collectAuthoredGraphProblems(params, ACCOUNTS);

  assert.deepEqual(problems.map(p => [p.pool, p.field, p.index]),
    [['offset', 'target', 0], ['offset', 'capacity', 0]]);
  assert.match(problems[0].message, /is a FRACTION of the book/);
  // The SAME sentence the compiler throws — that identity is the point.
  assert.throws(() => normalizeLiquidityGraph(params.liquidityGraph, ACCOUNTS),
    (e) => e.message === problems[0].message);

  // A valid graph reports nothing, and a value-clean graph still reports a SHAPE error —
  // unlocalized, because there is no single cell to type into.
  assert.deepEqual(collectAuthoredGraphProblems({ liquidityGraph: REFERENCE }, ACCOUNTS), []);
  const shape = collectAuthoredGraphProblems(
    { liquidityGraph: { pools: [{ id: 'a', spendOrder: 1, claims: [{ key: 'nope' }] }] } }, ACCOUNTS);
  assert.equal(shape.length, 1);
  assert.equal(shape[0].field, null);
  assert.match(shape[0].message, /not an account stateKey/);

  // With no accounts to resolve claims against, the whole-graph leg is skipped rather than
  // reporting every claim in the scenario as an orphan.
  assert.deepEqual(collectAuthoredGraphProblems({ liquidityGraph: REFERENCE }, []), []);
});

test('POOL-10b: a CONDITIONAL cycle is legal — harvest and buy-the-dip are both wanted', () => {
  const g = normalizeLiquidityGraph({
    pools: [
      { id: 'reserve', spendOrder: 10, claims: [{ key: 'usStockAccount', sleeves: ['BOND'] }],
        target: { mode: 'YEARS_OF_SPEND', value: 4 } },
      { id: 'growth',  spendOrder: 20, claims: [{ key: 'usStockAccount', sleeves: ['EQUITY'] }] },
    ],
    flows: [
      { id: 'g2r', from: 'growth',  to: 'reserve', gate: { sourceDrawdownUnder: 0.05 } },
      { id: 'dip', from: 'reserve', to: 'growth',  gate: { targetDrawdownOver: 0.20 },
        amount: { fractionOfSource: 0.25 } },
    ],
  }, ACCOUNTS);
  assert.equal(g.flows.length, 2);
  assert.equal(g.flows.every(f => f.executor === FLOW_EXECUTOR.REBALANCE), true);
});

test('POOL-10c: executors are classified by where the two ends live', () => {
  const g = normalizeLiquidityGraph({
    pools: [
      { id: 'reserve', spendOrder: 10, claims: [{ key: 'usStockAccount', sleeves: ['BOND'] }], target: 4 },
      { id: 'growth',  spendOrder: 20, claims: [{ key: 'usStockAccount', sleeves: ['EQUITY'] }] },
      { id: 'cash',    spendOrder: 5,  claims: [{ key: 'usSavingsAccount' }], target: 1 },
    ],
    flows: [
      { id: 'g2r', from: 'growth', to: 'reserve' },   // both in the book ⇒ the rebalancer
      { id: 'g2c', from: 'growth', to: 'cash'    },   // a real debit/credit
    ],
  }, ACCOUNTS);
  assert.equal(g.flows.find(f => f.id === 'g2r').executor, FLOW_EXECUTOR.REBALANCE);
  assert.equal(g.flows.find(f => f.id === 'g2c').executor, FLOW_EXECUTOR.TRANSFER);
});

test('POOL-10d: a pool made only of hold-only accounts is outside the book ⇒ its edges TRANSFER', () => {
  // The rebalancer never trades a `rebalanceExcluded` account, so an edge out of such a pool
  // classified REBALANCE was a target-mix shift nothing executed: it fired and moved nothing.
  const accounts = [...ACCOUNTS,
    { stateKey: 'ladderAccount', type: ACCOUNT_TYPE.BROKERAGE, rebalanceExcluded: true },
    { stateKey: 'sweepAccount',  type: ACCOUNT_TYPE.BROKERAGE },
    { stateKey: 'tdAccount',     type: ACCOUNT_TYPE.BROKERAGE, rebalanceExcluded: true }];
  const g = normalizeLiquidityGraph({
    pools: [
      { id: 'ladder',  claims: [{ key: 'ladderAccount', sleeves: ['CASH'] }] },
      { id: 'sweep',   claims: [{ key: 'sweepAccount',  sleeves: ['EQUITY'] }] },
      // A buffer that ALSO claims a hold-only account is still traded through its other claim.
      { id: 'reserve', spendOrder: 10, claims: [{ key: 'usStockAccount', sleeves: ['BOND'] }, { key: 'tdAccount', sleeves: ['BOND'] }], target: 4 },
      { id: 'growth',  spendOrder: 20, claims: [{ key: 'usStockAccount', sleeves: ['EQUITY'] }] },
    ],
    flows: [
      { id: 'l2s', from: 'ladder', to: 'sweep', amount: { fractionOfSource: 1 } },
      { id: 'g2r', from: 'growth', to: 'reserve', gate: { sourceDrawdownUnder: 0.2 } },
    ],
  }, accounts);
  assert.equal(g.flows.find(f => f.id === 'l2s').executor, FLOW_EXECUTOR.TRANSFER);
  assert.equal(g.flows.find(f => f.id === 'g2r').executor, FLOW_EXECUTOR.REBALANCE);
});

// ─── POOL-1 / POOL-11: identity, and the round trip through a real load ────────────

test('POOL-1: no graph ⇒ the state key is absent (absent is absent)', () => {
  const { sim } = loadScenarioSim({ simStart: '2026-01-01', simEnd: '2026-06-01' });
  assert.equal('liquidityGraph' in sim.state, false);
  assert.equal('drawdownSequence' in sim.state, false);
  assert.equal('liquidityPools' in sim.state, false);
});

test('POOL-2c: the graph reaches state through a real scenario load, and compiles', () => {
  const { sim } = loadScenarioSim({
    params: {
      behavioralStrategies: ['LIQUIDITY_POOLS'],
      liquidityGraph: {
        pools: [
          { id: 'cash',    spendOrder: 10, claims: [{ key: 'usSavingsAccount' }] },
          { id: 'reserve', spendOrder: 20, claims: [{ key: 'usStockAccount', sleeves: ['BOND'] }] },
          { id: 'growth',  spendOrder: 30, claims: [{ key: 'usStockAccount', sleeves: ['EQUITY', 'GOLD'] }] },
        ],
      },
    },
    simStart: '2026-01-01', simEnd: '2026-06-01',
  });
  // The load-bearing property: the graph is on state AND it has compiled to the field
  // `replenishSavings` already reads, which never learned that pools exist.
  assert.equal(sim.state.liquidityGraph.pools.length, 3);
  assert.deepEqual(sim.state.drawdownSequence, [
    { key: 'usSavingsAccount', sleeves: null,               allowPenalty: false },
    { key: 'usStockAccount',   sleeves: ['BOND'],           allowPenalty: false },
    { key: 'usStockAccount',   sleeves: ['EQUITY', 'GOLD'], allowPenalty: false },
  ]);
});

test('POOL-11: a legal cycle replays byte-identically', () => {
  const params = {
    behavioralStrategies: ['LIQUIDITY_POOLS', 'TARGET_ALLOCATION'],
    liquidityGraph: {
      pools: [
        { id: 'cash',    spendOrder: 10, claims: [{ key: 'usSavingsAccount' }],
          target: { mode: 'YEARS_OF_SPEND', value: 1 } },
        { id: 'reserve', spendOrder: 20, claims: [{ key: 'usStockAccount', sleeves: ['BOND'] }],
          target: { mode: 'YEARS_OF_SPEND', value: 4 } },
        { id: 'growth',  spendOrder: 30, claims: [{ key: 'usStockAccount', sleeves: ['EQUITY'] }] },
      ],
      flows: [
        { id: 'r2c', from: 'reserve', to: 'cash',    trigger: { belowTargetFraction: 0.5 } },
        { id: 'g2r', from: 'growth',  to: 'reserve', gate: { sourceDrawdownUnder: 0.05 } },
        { id: 'dip', from: 'reserve', to: 'growth',  gate: { targetDrawdownOver: 0.25 },
          amount: { fractionOfSource: 0.1 } },
      ],
    },
  };
  const a = loadScenarioSim({ params, simStart: '2026-01-01', simEnd: '2029-01-01', stepTo: '2029-01-01' });
  const b = loadScenarioSim({ params, simStart: '2026-01-01', simEnd: '2029-01-01', stepTo: '2029-01-01' });
  assert.equal(JSON.stringify(a.sim.state), JSON.stringify(b.sim.state));
  assert.ok(a.sim.state.liquidityPools.cash.yearsOfCover != null);
  assert.ok(a.sim.state.liquidityPools.reserve.target > 0);
});

// ─── POOL-12: the market-state gate, and why the drawdown gate needed a partner ────

test('POOL-12: a trailing-high gate cannot tell a falling market from a pool being spent down', () => {
  // The defect this pair exists for. Same pool, same 20%-below-its-high reading, two
  // completely different worlds: one where the market fell, one where the household simply
  // spent the money. `sourceDrawdownUnder` cannot separate them; `sourceReturnOver` can.
  //
  // The reading the gate acts on is the PRIOR period's, stamped on the cube (design 97 §20),
  // so the world is declared there — `effectiveGrowthRates` is set to the same value only so
  // the cube this period stamps is consistent with it.
  const graph = normalizeLiquidityGraph({
    pools: [
      { id: 'cash',   spendOrder: 10, claims: [{ key: 'usSavingsAccount' }], target: { mode: 'AMOUNT', value: 200_000 } },
      { id: 'growth', spendOrder: 20, claims: [{ key: 'usStockAccount', sleeves: ['EQUITY'] }] },
    ],
    flows: [{ id: 'g2c', from: 'growth', to: 'cash', gate: { sourceReturnOver: 0 } }],
  }, ACCOUNTS);

  const make = (equityRate) => {
    const savings = new CheckingAccount(0, { country: 'US', currency: USD });
    const broker  = new BrokerageAccount(800_000, { country: 'US', currency: USD });
    broker.holdings = [new Holding({ id: 'eq', allocation: ALLOCATION.EQUITY, marketValue: 800_000, costBasis: 800_000, purchaseDate: D(2010), rateKey: 'EQUITY_US' })];
    return {
      usSavingsAccount: savings, usStockAccount: broker, monthlyExpenses: 10_000,
      effectiveExchangeRates: { USD_AUD: 1 },
      effectiveGrowthRates: { EQUITY_US: equityRate },
      // 20% below its high in BOTH worlds; the market gate reads `marketReturn`, which is
      // what LAST period ended at.
      liquidityPools: { growth: { high: 1_000_000, marketReturn: equityRate }, cash: { high: 0 } },
    };
  };
  const reducer = new PoolFlowReducer({ graph });

  // Market recovered, pool merely spent down ⇒ harvest is allowed.
  assert.equal(fire(reducer, make(0.08)).next.length, 1);
  // Market actually falling ⇒ the gate shuts and vetoes the source's sale.
  const crash = fire(reducer, make(-0.30));
  assert.equal(crash.next.length, 0);
  assert.deepEqual(crash.state.poolRefillPlan.vetoed, ['growth']);
  assert.match(crash.state.poolRefillPlan.gated[0].reason, /returning -30\.0%/);
});

test('POOL-12b: a pool with no rated lots leaves a market gate inert, not shut', () => {
  // A cash pool has no growth rate. A gate reading one must not silently stop every flow
  // out of it — "no signal" is not "bad signal".
  const graph = normalizeLiquidityGraph({
    pools: [
      { id: 'a', spendOrder: 10, claims: [{ key: 'usSavingsAccount' }] },
      { id: 'b', spendOrder: 20, claims: [{ key: 'auSavingsAccount' }], target: { mode: 'AMOUNT', value: 100_000 } },
    ],
    flows: [{ id: 'a2b', from: 'a', to: 'b', gate: { sourceReturnOver: 0 } }],
  }, ACCOUNTS);
  const state = {
    usSavingsAccount: new CheckingAccount(500_000, { country: 'US', currency: USD }),
    auSavingsAccount: new CheckingAccount(0, { country: 'US', currency: USD }),
    monthlyExpenses: 10_000, effectiveExchangeRates: { USD_AUD: 1 },
    effectiveGrowthRates: { EQUITY_US: -0.4 },
    liquidityPools: { a: { marketReturn: null }, b: { marketReturn: null } },
  };
  assert.equal(fire(new PoolFlowReducer({ graph }), state).next.length, 1);
});

test('POOL-12c: a market gate cannot see the period it is deciding in', () => {
  // Design 97 §20. `EquityReturnReducer` stamps the year's draw at PRE_PROCESS + 1.5 and this
  // reducer runs at PRE_PROCESS + 3, so a gate reading `effectiveGrowthRates` live knows the
  // return of the year it is about to act in — measured at corr(reading_t, realized_t) =
  // 1.0000 by `probe-pool-gate-foresight.mjs`. A household cannot do that, and the resulting
  // arm looks brilliant for a reason that has nothing to do with liquidity.
  //
  // So: a catastrophic CURRENT rate with a healthy PRIOR one must leave the gate OPEN, and
  // the reverse must shut it. The two assertions are the same statement from both sides —
  // one alone would pass against a gate that reads neither.
  const graph = normalizeLiquidityGraph({
    pools: [
      { id: 'cash',   spendOrder: 10, claims: [{ key: 'usSavingsAccount' }], target: { mode: 'AMOUNT', value: 200_000 } },
      { id: 'growth', spendOrder: 20, claims: [{ key: 'usStockAccount', sleeves: ['EQUITY'] }] },
    ],
    flows: [{ id: 'g2c', from: 'growth', to: 'cash', gate: { sourceReturnOver: 0 } }],
  }, ACCOUNTS);

  const make = (liveRate, priorRate) => {
    const savings = new CheckingAccount(0, { country: 'US', currency: USD });
    const broker  = new BrokerageAccount(800_000, { country: 'US', currency: USD });
    broker.holdings = [new Holding({ id: 'eq', allocation: ALLOCATION.EQUITY, marketValue: 800_000, costBasis: 800_000, purchaseDate: D(2010), rateKey: 'EQUITY_US' })];
    return {
      usSavingsAccount: savings, usStockAccount: broker, monthlyExpenses: 10_000,
      effectiveExchangeRates: { USD_AUD: 1 },
      effectiveGrowthRates: { EQUITY_US: liveRate },
      liquidityPools: { growth: { high: 800_000, marketReturn: priorRate }, cash: { high: 0 } },
    };
  };
  const reducer = new PoolFlowReducer({ graph });

  // The year ahead is a catastrophe and the year behind was fine ⇒ the gate must NOT know.
  assert.equal(fire(reducer, make(-0.35, 0.08)).next.length, 1);
  // The year behind was the catastrophe ⇒ this is the rule a household can actually follow.
  assert.equal(fire(reducer, make(0.08, -0.35)).next.length, 0);

  // And the period's own reading is stamped, with the year it was taken in, for a LATER
  // year's gates to act on.
  const stamped = fire(reducer, make(-0.35, 0.08)).state.liquidityPools.growth;
  assert.equal(stamped.marketReturn, -0.35);
  assert.equal(stamped.priorYearReturn, 0.08);
  assert.ok(stamped.marketReturnYear > 2000);
});

// ─── POOL-13: the composed gate — OR, AND, NOT and the dwell (design 97 §20.15) ────

/**
 * One growth pool, one cash pool, one gated edge. `atDrawdown` puts the growth pool a chosen
 * fraction below its trailing high with everything else held still, which is what a gate
 * grammar test needs: the interesting variable is the SHAPE of the gate, not the world.
 */
const gateWorld = ({ drawdown = 0, priorReturn = 0.08 } = {}) => {
  const savings = new CheckingAccount(0, { country: 'US', currency: USD });
  const broker  = new BrokerageAccount(800_000, { country: 'US', currency: USD });
  broker.holdings = [new Holding({ id: 'eq', allocation: ALLOCATION.EQUITY, marketValue: 800_000, costBasis: 800_000, purchaseDate: D(2010), rateKey: 'EQUITY_US' })];
  return {
    usSavingsAccount: savings, usStockAccount: broker, monthlyExpenses: 10_000,
    effectiveExchangeRates: { USD_AUD: 1 },
    effectiveGrowthRates: { EQUITY_US: 0.08 },
    liquidityPools: {
      growth: { high: 800_000 / (1 - drawdown), marketReturn: priorReturn, marketReturnYear: 2029 },
      cash:   { high: 0 },
    },
  };
};
const gatedFlow = (gate) => normalizeLiquidityGraph({
  pools: [
    { id: 'cash',   spendOrder: 10, claims: [{ key: 'usSavingsAccount' }], target: { mode: 'AMOUNT', value: 200_000 } },
    { id: 'growth', spendOrder: 20, claims: [{ key: 'usStockAccount', sleeves: ['EQUITY'] }] },
  ],
  flows: [{ id: 'g2c', from: 'growth', to: 'cash', gate }],
}, ACCOUNTS);
const opens = (gate, state, date = D(2030)) =>
  fire(new PoolFlowReducer({ graph: gatedFlow(gate) }), state, { date }).next.length === 1;

test('POOL-13: clauses on one node are an AND, and that is what a flat gate always meant', () => {
  // The compatibility statement, and the reason the goldens do not move: every gate authored
  // before §20.15 is a single node, and a single node is its clauses ANDed.
  const both = { sourceDrawdownUnder: 0.05, sourceReturnOver: 0 };
  assert.equal(opens(both, gateWorld({ drawdown: 0.02, priorReturn: 0.08 })), true);
  assert.equal(opens(both, gateWorld({ drawdown: 0.20, priorReturn: 0.08 })), false, 'drawdown clause alone shuts it');
  assert.equal(opens(both, gateWorld({ drawdown: 0.02, priorReturn: -0.3 })), false, 'return clause alone shuts it');
});

test('POOL-13b: anyOf is an OR, allOf and a bare array are an AND, not inverts', () => {
  const world = gateWorld({ drawdown: 0.20, priorReturn: 0.08 });

  // The first branch is false at a 20% drawdown, the second is true ⇒ open.
  assert.equal(opens({ anyOf: [{ sourceDrawdownUnder: 0.05 }, { sourceReturnOver: 0 }] }, world), true);
  // Both branches false ⇒ shut, and the reason names both.
  const shut = fire(new PoolFlowReducer({ graph: gatedFlow({
    anyOf: [{ sourceDrawdownUnder: 0.05 }, { sourceReturnOver: 0.5 }] }) }), world);
  assert.equal(shut.next.length, 0);
  assert.match(shut.state.poolRefillPlan.gated[0].reason, /no branch open/);

  // allOf and the array sugar are the same AND, and both are shut by the 20% drawdown.
  assert.equal(opens({ allOf: [{ sourceDrawdownUnder: 0.05 }, { sourceReturnOver: 0 }] }, world), false);
  assert.equal(opens([{ sourceDrawdownUnder: 0.05 }, { sourceReturnOver: 0 }], world), false);
  assert.equal(opens({ allOf: [{ sourceDrawdownUnder: 0.5 }, { sourceReturnOver: 0 }] }, world), true);

  // not inverts, and nests.
  assert.equal(opens({ not: { sourceDrawdownUnder: 0.05 } }, world), true);
  assert.equal(opens({ not: { sourceDrawdownUnder: 0.5 } }, world), false);
});

test('POOL-13c: sustainedYears holds the gate shut until the condition has held that long', () => {
  // The lever §20.13 measured as the one that matters: the threshold barely moved the arms,
  // the DURATION moved them by two orders of magnitude more.
  const gate    = { sourceDrawdownUnder: 0.05, sustainedYears: 2 };
  const reducer = new PoolFlowReducer({ graph: gatedFlow(gate) });
  const near    = gateWorld({ drawdown: 0.02 });

  // Year one: the condition is true for the first time — one year of two.
  const y1 = fire(reducer, near, { date: D(2030) });
  assert.equal(y1.next.length, 0, 'a 2-year dwell cannot be satisfied on its first year');
  assert.match(y1.state.poolRefillPlan.gated[0].reason, /held 1 of 2 years/);
  assert.equal(y1.state.liquidityPools.cash.gateStreaks.g2c.gate.n, 1);

  // Year two, carrying the cube forward: the dwell is met.
  const y2 = fire(reducer, { ...near, liquidityPools: y1.state.liquidityPools }, { date: D(2031) });
  assert.equal(y2.next.length, 1);
  assert.equal(y2.state.liquidityPools.cash.gateStreaks.g2c.gate.n, 2);

  // A year in which the condition fails resets the count to zero, not to one. The world has
  // to be broken ON THE CARRIED CUBE — `high` is monotone pool state, so handing the reducer
  // a fresh world with a bigger high would simply be ignored in favour of the one it kept.
  const fallen = { ...near, liquidityPools: {
    ...y2.state.liquidityPools,
    growth: { ...y2.state.liquidityPools.growth, high: 800_000 / (1 - 0.30) },
  } };
  const broken = fire(reducer, fallen, { date: D(2032) });
  assert.equal(broken.next.length, 0);
  assert.equal(broken.state.liquidityPools.cash.gateStreaks.g2c.gate.n, 0);
});

test('POOL-13d: a dwell counts YEARS, so a second advance in one year does not advance it', () => {
  // The same statement POOL-12d makes about the market reading. A dwell counted in
  // evaluations would mean one year in a US-only plan and half a year in a cross-border one,
  // from the same authored number — and the cross-border plan is the ordinary case here.
  const reducer = new PoolFlowReducer({ graph: gatedFlow({ sourceDrawdownUnder: 0.05, sustainedYears: 2 }) });
  const near    = gateWorld({ drawdown: 0.02 });

  const jan = fire(reducer, near, { date: D(2030) });
  assert.equal(jan.next.length, 0);
  const jul = fire(reducer, { ...near, liquidityPools: jan.state.liquidityPools },
    { date: new Date(Date.UTC(2030, 6, 1)) });
  assert.equal(jul.next.length, 0, 'the second advance of the same year must not satisfy a 2-year dwell');
  assert.equal(jul.state.liquidityPools.cash.gateStreaks.g2c.gate.n, 1);
});

test('POOL-13e: the author\'s composed rule — near the high for a year OR at it for two', () => {
  // The rule this grammar was built for, stated as it was asked for: refill when the source
  // is within 5% of its high for one year, OR within 1% of it for two. Each branch carries
  // its own dwell, which is the whole reason dwell attaches to a NODE rather than to a gate.
  const gate = { anyOf: [
    { sourceDrawdownUnder: 0.05, sustainedYears: 1 },
    { sourceDrawdownUnder: 0.01, sustainedYears: 2 },
  ] };
  const reducer = new PoolFlowReducer({ graph: gatedFlow(gate) });

  // Within 5% ⇒ the first branch alone opens it, on its first year.
  assert.equal(opens(gate, gateWorld({ drawdown: 0.03 })), true);

  // Below both thresholds ⇒ neither branch can open, however long it holds.
  const far = gateWorld({ drawdown: 0.30 });
  const f1  = fire(reducer, far, { date: D(2030) });
  const f2  = fire(reducer, { ...far, liquidityPools: f1.state.liquidityPools }, { date: D(2031) });
  assert.equal(f2.next.length, 0);

  // At the high but only for one year: the 5% branch would open it, so to see the 1%/2-year
  // branch on its own the world has to sit between the two thresholds first — 3% down for a
  // year (5% branch open) then 0.5% down (1% branch in year one). The composed gate stays
  // open throughout, which is the point: the branches cover each other.
  const near = gateWorld({ drawdown: 0.005 });
  const n1   = fire(reducer, near, { date: D(2030) });
  assert.equal(n1.next.length, 1, 'the 5% branch carries year one');
  const n2   = fire(reducer, { ...near, liquidityPools: n1.state.liquidityPools }, { date: D(2031) });
  assert.equal(n2.next.length, 1);
  // …and by year two BOTH branches are satisfied, which the streaks record separately.
  const streaks = n2.state.liquidityPools.cash.gateStreaks.g2c;
  assert.equal(streaks['gate.anyOf[0]'].n, 2);
  assert.equal(streaks['gate.anyOf[1]'].n, 2);
});

test('POOL-13f: a composed gate replays byte-identically', () => {
  // The dwell is the first piece of gate state that is neither a balance nor a rate, so it
  // has to survive serialization on its own terms (§12.3's rule for the trailing high).
  const params = {
    behavioralStrategies: ['LIQUIDITY_POOLS'],
    liquidityGraph: {
      pools: [
        { id: 'cash',   spendOrder: 10, claims: [{ key: 'usSavingsAccount' }], target: { mode: 'YEARS_OF_SPEND', value: 1 } },
        { id: 'growth', spendOrder: 20, claims: [{ key: 'usStockAccount', sleeves: ['EQUITY'] }] },
      ],
      flows: [{ id: 'g2c', from: 'growth', to: 'cash', gate: { anyOf: [
        { sourceDrawdownUnder: 0.05, sustainedYears: 2 },
        { sourceReturnOver: 0.02, sustainedYears: 1 },
      ] } }],
    },
  };
  const a = loadScenarioSim({ params, simStart: '2026-01-01', simEnd: '2029-01-01', stepTo: '2029-01-01' });
  const b = loadScenarioSim({ params, simStart: '2026-01-01', simEnd: '2029-01-01', stepTo: '2029-01-01' });
  assert.equal(JSON.stringify(a.sim.state), JSON.stringify(b.sim.state));
  assert.ok(a.sim.state.liquidityPools.cash.gateStreaks.g2c['gate.anyOf[0]']);
});

test('POOL-13g: a branch that decides nothing is a config error, not an open gate', () => {
  // The most expensive way this feature could fail: an empty `anyOf` branch normalizes to
  // "no conditions", an unconditioned branch is always open, and one always-open branch makes
  // the whole gate always open — silently, and the run still looks plausible.
  throws({ pools: [
    { id: 'a', spendOrder: 1, claims: [{ key: 'usSavingsAccount' }] },
    { id: 'b', spendOrder: 2, claims: [{ key: 'auSavingsAccount' }], target: 1 },
  ], flows: [{ id: 'ab', from: 'a', to: 'b', gate: { anyOf: [{ sourceReturnOver: 0 }, {}] } }] },
    /always-open branch/);
  throws({ pools: [
    { id: 'a', spendOrder: 1, claims: [{ key: 'usSavingsAccount' }] },
    { id: 'b', spendOrder: 2, claims: [{ key: 'auSavingsAccount' }], target: 1 },
  ], flows: [{ id: 'ab', from: 'a', to: 'b', gate: { sustainedYears: 3 } }] },
    /no condition to sustain/);
  throws({ pools: [
    { id: 'a', spendOrder: 1, claims: [{ key: 'usSavingsAccount' }] },
    { id: 'b', spendOrder: 2, claims: [{ key: 'auSavingsAccount' }], target: 1 },
  ], flows: [{ id: 'ab', from: 'a', to: 'b', gate: { sourceReturnOver: 0, sustainedYears: 1.5 } }] },
    /whole number of years/);
});

test('POOL-12e: a drawdownBasis INDEX gate is not moved by spending, where BALANCE is', () => {
  // Design 97 §20.14, and it is POOL-12's world seen from the other side. POOL-12 shows the
  // trailing-BALANCE gate cannot separate "the market fell" from "the household spent the
  // pool", and answers it with a return gate. The index answers it without giving up the
  // gate's own question: it is a unit-value series, so a withdrawal cannot move it.
  //
  // One state, two gates. The pool is 20% below its peak BALANCE with its return index at a
  // fresh high — the market recovered, the money was spent. BALANCE must shut, INDEX must not.
  const graphOf = (gate) => normalizeLiquidityGraph({
    pools: [
      { id: 'cash',   spendOrder: 10, claims: [{ key: 'usSavingsAccount' }], target: { mode: 'AMOUNT', value: 200_000 } },
      { id: 'growth', spendOrder: 20, claims: [{ key: 'usStockAccount', sleeves: ['EQUITY'] }] },
    ],
    flows: [{ id: 'g2c', from: 'growth', to: 'cash', gate }],
  }, ACCOUNTS);

  const savings = new CheckingAccount(0, { country: 'US', currency: USD });
  const broker  = new BrokerageAccount(800_000, { country: 'US', currency: USD });
  broker.holdings = [new Holding({ id: 'eq', allocation: ALLOCATION.EQUITY, marketValue: 800_000, costBasis: 800_000, purchaseDate: D(2010), rateKey: 'EQUITY_US' })];
  const state = {
    usSavingsAccount: savings, usStockAccount: broker, monthlyExpenses: 10_000,
    effectiveExchangeRates: { USD_AUD: 1 },
    effectiveGrowthRates: { EQUITY_US: 0.08 },
    liquidityPools: {
      // 1,000,000 peak against an 800,000 balance = 20% down on BALANCE …
      growth: { high: 1_000_000, returnIndex: 1.5, returnIndexHigh: 1.5, marketReturn: 0.08, marketReturnYear: 2029 },
      cash:   { high: 0 },
    },
  };

  const balanceGate = fire(new PoolFlowReducer({ graph: graphOf({ sourceDrawdownUnder: 0.05 }) }), state);
  assert.equal(balanceGate.next.length, 0, 'the BALANCE basis counts the spending as drawdown');
  assert.match(balanceGate.state.poolRefillPlan.gated[0].reason, /below its high/);

  // … and 0% down on the index, which is what the gate's name actually asks.
  const indexGate = fire(new PoolFlowReducer({
    graph: graphOf({ sourceDrawdownUnder: 0.05, drawdownBasis: 'INDEX' }) }), state);
  assert.equal(indexGate.next.length, 1, 'the INDEX basis is flow-neutral');

  // And the reverse world, or the test passes against a gate that reads nothing: the index
  // below its own peak must shut the INDEX gate even with the balance at a fresh high.
  const fallen = { ...state, liquidityPools: {
    growth: { high: 800_000, returnIndex: 1.2, returnIndexHigh: 1.5, marketReturn: 0.08, marketReturnYear: 2029 },
    cash:   { high: 0 } } };
  const shut = fire(new PoolFlowReducer({
    graph: graphOf({ sourceDrawdownUnder: 0.05, drawdownBasis: 'INDEX' }) }), fallen);
  assert.equal(shut.next.length, 0);
  assert.match(shut.state.poolRefillPlan.gated[0].reason, /below its return index's high/);
});

test('POOL-12f: the return index compounds COMPLETED years only, once per year', () => {
  // The index is the series a gate acts on, so it inherits §20.2 exactly: compounding the
  // year in progress would hand the gate that year's return, which is the foresight POOL-12c
  // exists to forbid. The two assertions are the same statement POOL-12d makes about the
  // return stamp, one derivative up.
  const graph = normalizeLiquidityGraph({
    pools: [
      { id: 'cash',   spendOrder: 10, claims: [{ key: 'usSavingsAccount' }], target: { mode: 'AMOUNT', value: 200_000 } },
      { id: 'growth', spendOrder: 20, claims: [{ key: 'usStockAccount', sleeves: ['EQUITY'] }] },
    ],
    flows: [{ id: 'g2c', from: 'growth', to: 'cash', gate: { sourceDrawdownUnder: 0.05, drawdownBasis: 'INDEX' } }],
  }, ACCOUNTS);

  const savings = new CheckingAccount(0, { country: 'US', currency: USD });
  const broker  = new BrokerageAccount(800_000, { country: 'US', currency: USD });
  broker.holdings = [new Holding({ id: 'eq', allocation: ALLOCATION.EQUITY, marketValue: 800_000, costBasis: 800_000, purchaseDate: D(2010), rateKey: 'EQUITY_US' })];
  const base = {
    usSavingsAccount: savings, usStockAccount: broker, monthlyExpenses: 10_000,
    effectiveExchangeRates: { USD_AUD: 1 },
    effectiveGrowthRates: { EQUITY_US: -0.35 },              // THIS year, in progress
    liquidityPools: {
      growth: { high: 800_000, returnIndex: 1, returnIndexHigh: 1, marketReturn: 0.10, marketReturnYear: 2029 },
      cash:   { high: 0 },
    },
  };
  const reducer = new PoolFlowReducer({ graph });

  // January 2030 compounds 2029's completed +10% and NOT the −35% now in progress.
  const jan = fire(reducer, base, { date: D(2030) });
  assert.equal(jan.state.liquidityPools.growth.returnIndex, 1.1);
  assert.equal(jan.state.liquidityPools.growth.returnIndexHigh, 1.1);
  assert.equal(jan.next.length, 1, 'a completed up year leaves the gate open');

  // July 2030 is the same year: nothing more compounds, and the two advances agree.
  const jul = fire(reducer, { ...base, liquidityPools: jan.state.liquidityPools },
    { date: new Date(Date.UTC(2030, 6, 1)) });
  assert.equal(jul.state.liquidityPools.growth.returnIndex, 1.1);
  assert.equal(jul.next.length, 1);

  // January 2031 compounds 2030's −35%: the index falls below its peak and the gate shuts.
  const y31 = fire(reducer, { ...base, liquidityPools: jul.state.liquidityPools }, { date: D(2031) });
  assert.ok(Math.abs(y31.state.liquidityPools.growth.returnIndex - 0.715) < 1e-9);
  assert.equal(y31.state.liquidityPools.growth.returnIndexHigh, 1.1);
  assert.equal(y31.next.length, 0);
});

test('POOL-12g: highHalfLifeYears measures against a high that halves per completed year', () => {
  // Macro-regimes flag 29: after a deep bust the all-time index high holds an INDEX gate shut
  // until a 3–4x recovery. A decaying high forgives the bust after a few half-lives. Index at
  // 0.5 of a 1.0 peak, flat years (marketReturn 0), gate "within 20% of the high", h = 2.
  const graphFor = (gate) => normalizeLiquidityGraph({
    pools: [
      { id: 'cash',   spendOrder: 10, claims: [{ key: 'usSavingsAccount' }], target: { mode: 'AMOUNT', value: 200_000 } },
      { id: 'growth', spendOrder: 20, claims: [{ key: 'usStockAccount', sleeves: ['EQUITY'] }] },
    ],
    flows: [{ id: 'g2c', from: 'growth', to: 'cash', gate }],
  }, ACCOUNTS);
  const savings = new CheckingAccount(0, { country: 'US', currency: USD });
  const broker  = new BrokerageAccount(800_000, { country: 'US', currency: USD });
  broker.holdings = [new Holding({ id: 'eq', allocation: ALLOCATION.EQUITY, marketValue: 800_000, costBasis: 800_000, purchaseDate: D(2010), rateKey: 'EQUITY_US' })];
  const base = {
    usSavingsAccount: savings, usStockAccount: broker, monthlyExpenses: 10_000,
    effectiveExchangeRates: { USD_AUD: 1 },
    effectiveGrowthRates: { EQUITY_US: 0 },
    liquidityPools: {
      growth: { high: 800_000, returnIndex: 0.5, returnIndexHigh: 1, marketReturn: 0, marketReturnYear: 2029 },
      cash:   { high: 0 },
    },
  };
  const decaying = new PoolFlowReducer({ graph: graphFor({ sourceDrawdownUnder: 0.2, drawdownBasis: 'INDEX', highHalfLifeYears: 2 }) });
  const allTime  = new PoolFlowReducer({ graph: graphFor({ sourceDrawdownUnder: 0.2, drawdownBasis: 'INDEX' }) });

  // 2030: one completed year since the peak → high 2^(−1/2) = 0.7071, index 29% under it: shut.
  const y30 = fire(decaying, base, { date: D(2030) });
  assert.ok(Math.abs(y30.state.liquidityPools.growth.returnIndexDecayHighs['2'] - Math.SQRT1_2) < 1e-8);
  assert.equal(y30.next.length, 0);
  assert.match(y30.state.poolRefillPlan.gated[0].reason, /2-year-half-life high/);

  // July 2030 is the same year: no second decay.
  const jul = fire(decaying, { ...base, liquidityPools: y30.state.liquidityPools }, { date: new Date(Date.UTC(2030, 6, 1)) });
  assert.ok(Math.abs(jul.state.liquidityPools.growth.returnIndexDecayHighs['2'] - Math.SQRT1_2) < 1e-8);

  // 2031: two half-lives → the high has decayed to 0.5, the index itself, and the gate opens;
  // the all-time high is still 1.0 and that gate stays shut.
  const y31 = fire(decaying, { ...base, liquidityPools: jul.state.liquidityPools }, { date: D(2031) });
  assert.equal(y31.state.liquidityPools.growth.returnIndexDecayHighs['2'], 0.5);
  assert.equal(y31.next.length, 1);
  assert.equal(fire(allTime, { ...base, liquidityPools: y31.state.liquidityPools }, { date: D(2032) }).next.length, 0);

  // A graph that names no half-life carries no new state.
  assert.equal(fire(allTime, base, { date: D(2030) }).state.liquidityPools.growth.returnIndexDecayHighs, undefined);

  // INDEX only: on a BALANCE clause the field would forgive the household's own spending.
  assert.throws(() => graphFor({ sourceDrawdownUnder: 0.2, highHalfLifeYears: 2 }), /needs drawdownBasis: INDEX/);
});

test('POOL-12d: a second advance in the same year does not pick up the first one\'s stamp', () => {
  // The half of §20.2 the first fix missed, and the reason the unit here is the YEAR and not
  // the period. This reducer fires on both US_ and AU_PERIOD_ADVANCE, six months apart. With
  // the gate reading "the previous period", the January advance correctly saw last December
  // — and the July one saw THIS JANUARY, i.e. this year's return. Half a year of foresight,
  // in exactly half the evaluations, and invisible to any probe that samples one reading per
  // year (which is how it survived the first fix).
  const graph = normalizeLiquidityGraph({
    pools: [
      { id: 'cash',   spendOrder: 10, claims: [{ key: 'usSavingsAccount' }], target: { mode: 'AMOUNT', value: 200_000 } },
      { id: 'growth', spendOrder: 20, claims: [{ key: 'usStockAccount', sleeves: ['EQUITY'] }] },
    ],
    flows: [{ id: 'g2c', from: 'growth', to: 'cash', gate: { sourceReturnOver: 0 } }],
  }, ACCOUNTS);

  const savings = new CheckingAccount(0, { country: 'US', currency: USD });
  const broker  = new BrokerageAccount(800_000, { country: 'US', currency: USD });
  broker.holdings = [new Holding({ id: 'eq', allocation: ALLOCATION.EQUITY, marketValue: 800_000, costBasis: 800_000, purchaseDate: D(2010), rateKey: 'EQUITY_US' })];
  const base = {
    usSavingsAccount: savings, usStockAccount: broker, monthlyExpenses: 10_000,
    effectiveExchangeRates: { USD_AUD: 1 },
    // Last year was fine; THIS year is the crash.
    effectiveGrowthRates: { EQUITY_US: -0.35 },
    liquidityPools: { growth: { high: 800_000, marketReturn: 0.08, marketReturnYear: 2029 }, cash: { high: 0 } },
  };
  const reducer = new PoolFlowReducer({ graph });

  // January 2030: last completed year was +8% ⇒ open, and −35% is stamped as 2030's.
  const jan = fire(reducer, base, { date: D(2030) });
  assert.equal(jan.next.length, 1, 'the first advance of the year reads LAST year');
  assert.equal(jan.state.liquidityPools.growth.marketReturnYear, 2030);

  // July 2030, carrying January's cube forward: the same year, so the same conclusion.
  const jul = fire(reducer, { ...base, liquidityPools: jan.state.liquidityPools }, { date: new Date(Date.UTC(2030, 6, 1)) });
  assert.equal(jul.next.length, 1, 'the second advance of the year must not see this year\'s crash');
  assert.equal(jul.state.liquidityPools.growth.priorYearReturn, 0.08);
});

// ═════════════════════════════════════════════════════════════════════════════
// §20.18 — a market clause on a pool that has no market
// ═════════════════════════════════════════════════════════════════════════════

/** Run `fn` capturing console.warn, so a config-time warning is a value a test can assert on. */
function capturingWarnings(fn) {
  const real = console.warn;
  const lines = [];
  console.warn = (...a) => lines.push(a.join(' '));
  try { fn(); } finally { console.warn = real; }
  return lines;
}

const CASH_MARKET_GRAPH = (gate) => ({
  pools: [
    { id: 'cash',   spendOrder: 10, claims: [{ key: 'usSavingsAccount' }], target: { mode: 'AMOUNT', value: 100_000 } },
    { id: 'offset', spendOrder: 20, claims: [{ key: 'offsetAccount' }], capacity: { mode: 'OFFSET_CAP' } },
    { id: 'growth', spendOrder: 30, claims: [{ key: 'usStockAccount', sleeves: ['EQUITY'] }] },
  ],
  flows: [{ id: 'o2c', from: 'offset', to: 'cash', gate }],
});

test('POOL-14: an INDEX drawdown clause on a cash pool warns — it can only ever be constant', () => {
  // The defect this exists for, from a real plan: `not { sourceDrawdownUnder, INDEX }` on an
  // OFFSET source. The offset holds no lots, so its return is null, its index never moves off
  // its high, the drawdown is 0 forever, and the clause is permanently satisfied — which under
  // the `not` makes the edge permanently SHUT. It fired 0 times in a 35-year run.
  const warnings = capturingWarnings(() =>
    normalizeLiquidityGraph(CASH_MARKET_GRAPH({ not: { sourceDrawdownUnder: 0.1, drawdownBasis: 'INDEX' } }), ACCOUNTS));
  assert.equal(warnings.length, 1);
  assert.match(warnings[0], /flow 'o2c' gate\.not\.sourceDrawdownUnder/);
  assert.match(warnings[0], /pool 'offset'/);
  assert.match(warnings[0], /ALWAYS FALSE/, 'a `not` above the clause flips its absent-reading default');
});

test('POOL-14b: the same clause WITHOUT the negation is always TRUE, and says so', () => {
  const warnings = capturingWarnings(() =>
    normalizeLiquidityGraph(CASH_MARKET_GRAPH({ sourceDrawdownUnder: 0.1, drawdownBasis: 'INDEX' }), ACCOUNTS));
  assert.equal(warnings.length, 1);
  assert.match(warnings[0], /ALWAYS TRUE/);
});

test('POOL-14c: the BALANCE basis on the same pool does NOT warn — a balance is a real series', () => {
  // The working-detector control, and the reason this is a warning and not an error: a cash
  // pool really does have a balance to measure against, so the same clause on the default
  // basis is a legitimate authoring.
  const warnings = capturingWarnings(() =>
    normalizeLiquidityGraph(CASH_MARKET_GRAPH({ sourceDrawdownUnder: 0.1 }), ACCOUNTS));
  assert.deepEqual(warnings, []);
});

test('POOL-14d: a market clause on a pool that HOLDS lots does not warn', () => {
  const graph = {
    pools: CASH_MARKET_GRAPH({}).pools,
    flows: [{ id: 'g2c', from: 'growth', to: 'cash',
              gate: { sourceDrawdownUnder: 0.1, drawdownBasis: 'INDEX' } }],
  };
  assert.deepEqual(capturingWarnings(() => normalizeLiquidityGraph(graph, ACCOUNTS)), []);
});

test('POOL-14e: the return pair has no basis to choose, so it warns on a cash pool either way', () => {
  const warnings = capturingWarnings(() =>
    normalizeLiquidityGraph(CASH_MARKET_GRAPH({ sourceReturnOver: 0 }), ACCOUNTS));
  assert.equal(warnings.length, 1);
  assert.match(warnings[0], /sourceReturnOver/);
});

test('POOL-15: a gated source the rebalancer cannot sell records no veto', () => {
  // `_applyVeto` pins the target of the vetoed pool's ALLOCATION classes. A cash/offset pool
  // narrows no sleeves, so it names no class and the veto is a no-op — logging one anyway put
  // a "rebalance veto" row in the panel for every period of a run, for a decision never taken.
  const graph = normalizeLiquidityGraph(CASH_MARKET_GRAPH({ notBefore: '2040-01-01' }), ACCOUNTS);
  const state = {
    usSavingsAccount: new CheckingAccount(0, { country: 'US', currency: USD }),
    offsetAccount: new OffsetAccount(300_000, { offsetsPropertyKey: 'house', country: 'US', currency: USD }),
    usStockAccount: new BrokerageAccount(0, { country: 'US', currency: USD }),
    houseLoan: new LoanAccount(200_000, { linkedPropertyKey: 'house', country: 'US', currency: USD }),
    monthlyExpenses: 10_000, effectiveExchangeRates: { USD_AUD: 1 },
  };
  const out = fire(new PoolFlowReducer({ graph }), state);
  // The gate really is shut and the non-event really is recorded…
  assert.equal(out.state.poolRefillPlan.gated.length, 1);
  assert.equal(out.state.poolRefillPlan.gated[0].from, 'offset');
  // …but there is no sale for a veto to stop.
  assert.deepEqual(out.state.poolRefillPlan.vetoed, []);
});

// ═════════════════════════════════════════════════════════════════════════════
// §20.19/§20.20 — the two settings a refill edge cannot see
// ═════════════════════════════════════════════════════════════════════════════

/** ACCOUNTS, plus the ROLE the rebalancer keys off — the fixture set carries only types. */
const ROLED = [
  { stateKey: 'usSavingsAccount', type: ACCOUNT_TYPE.SAVINGS,   role: 'us-savings' },
  { stateKey: 'usStockAccount',   type: ACCOUNT_TYPE.BROKERAGE, role: 'us-stock' },
  { stateKey: 'fixedIncomeAccount', type: ACCOUNT_TYPE.BROKERAGE, role: 'fixed-income' },
];

const REFILL_GRAPH = (bondKey) => ({
  pools: [
    { id: 'bonds',  spendOrder: 10, target: { mode: 'AMOUNT', value: 50_000 },
      claims: [{ key: bondKey, sleeves: ['BOND'] }] },
    { id: 'growth', spendOrder: 20, claims: [{ key: 'usStockAccount', sleeves: ['EQUITY'] }] },
  ],
  flows: [{ id: 'g2b', from: 'growth', to: 'bonds' }],
});

test('POOL-19: two SOURCE-scoped edges out of one source with different gates warns', () => {
  // §12.4b, narrowed by §12.4c. The gate reads as a property of its edge; the veto it produces
  // names the SOURCE POOL, and must, or the rebalancer launders the gated sale through another
  // route. So the tightest gate governs the VETO — but NOT the firing: each edge still fires on
  // its own gate, which is why the message no longer claims the looser one "never takes
  // effect". Measured: a looser gate on a cross-account TRANSFER edge moved $989k.
  const warnings = capturingWarnings(() => normalizeLiquidityGraph({ pools: [
    { id: 'growth', spendOrder: 30, claims: [{ key: 'usStockAccount', sleeves: ['EQUITY'] }] },
    { id: 'buffer', spendOrder: 20, claims: [{ key: 'usStockAccount', sleeves: ['BOND'] }],
      target: { mode: 'YEARS_OF_SPEND', value: 2 } },
    { id: 'offset', spendOrder: 10, claims: [{ key: 'offsetAccount' }],
      target: { mode: 'AMOUNT', value: 100_000 } },
  ], flows: [
    { id: 'g2b', from: 'growth', to: 'buffer', gate: { sourceDrawdownUnder: 0.10 } },
    { id: 'g2o', from: 'growth', to: 'offset', gate: { sourceDrawdownUnder: 0.05 } },
  ] }, ACCOUNTS));
  const hit = warnings.filter(w => /gates DIFFER/.test(w));
  assert.equal(hit.length, 1);
  assert.match(hit[0], /pool 'growth' is the source of 2 gated edges/);
  assert.match(hit[0], /TIGHTEST of these governs the VETO/);
  // The remedy list must name the scope, or the warning sends the author to the two remedies
  // that predate the one that actually fits.
  assert.match(hit[0], /gate\.scope: 'EDGE'/);
});

test('POOL-19b: identical gates out of one source are silent — the control', () => {
  // Without this the test above passes on a warning that fires for ANY two gated edges, which
  // would make it noise on every legal graph that gates more than one route out of a pool.
  const same = (over) => ({ pools: [
    { id: 'growth', spendOrder: 30, claims: [{ key: 'usStockAccount', sleeves: ['EQUITY'] }] },
    { id: 'buffer', spendOrder: 20, claims: [{ key: 'usStockAccount', sleeves: ['BOND'] }],
      target: { mode: 'YEARS_OF_SPEND', value: 2 } },
    { id: 'offset', spendOrder: 10, claims: [{ key: 'offsetAccount' }],
      target: { mode: 'AMOUNT', value: 100_000 } },
  ], flows: [
    { id: 'g2b', from: 'growth', to: 'buffer', gate: { sourceDrawdownUnder: 0.10 } },
    { id: 'g2o', from: 'growth', to: 'offset', gate: { sourceDrawdownUnder: 0.10, ...over } },
  ] });
  assert.equal(capturingWarnings(() => normalizeLiquidityGraph(same(), ACCOUNTS))
    .filter(w => /gates DIFFER/.test(w)).length, 0);
  // A gate is a composed tree, so a difference in DWELL is as unreachable as one in threshold.
  assert.equal(capturingWarnings(() => normalizeLiquidityGraph(same({ sustainedYears: 2 }), ACCOUNTS))
    .filter(w => /gates DIFFER/.test(w)).length, 1, 'a dwell difference is a difference');
  // And one gated edge out of a source can never be shadowed by a second.
  assert.equal(capturingWarnings(() => normalizeLiquidityGraph({ pools: [
    { id: 'growth', spendOrder: 30, claims: [{ key: 'usStockAccount', sleeves: ['EQUITY'] }] },
    { id: 'buffer', spendOrder: 20, claims: [{ key: 'usStockAccount', sleeves: ['BOND'] }],
      target: { mode: 'YEARS_OF_SPEND', value: 2 } },
  ], flows: [{ id: 'g2b', from: 'growth', to: 'buffer', gate: { sourceDrawdownUnder: 0.10 } }] },
    ACCOUNTS)).filter(w => /gates DIFFER/.test(w)).length, 0);
});

test('POOL-16: a REBALANCE edge into a role the rebalancer cannot trade warns', () => {
  // `fixed-income` is in neither TAX_ADVANTAGED_ROLES nor TAXABLE_ROLES, so the reducer never
  // sees the account: the edge validates, saves, and moves nothing, for ever, without even a
  // failed firing to look at — a REBALANCE edge emits no action of its own.
  const warnings = capturingWarnings(() =>
    normalizeLiquidityGraph(REFILL_GRAPH('fixedIncomeAccount'), ROLED));
  assert.equal(warnings.length, 1);
  assert.match(warnings[0], /flow 'g2b' is an in-portfolio \(REBALANCE\) edge/);
  assert.match(warnings[0], /destination pool 'bonds' claims 'fixedIncomeAccount'/);
});

test('POOL-16b: the same edge into a taxable brokerage sleeve is silent', () => {
  // The working-detector control, and the shape design 97 §20.19 recommends: two pools over
  // two sleeves of ONE brokerage.
  const g = REFILL_GRAPH('usStockAccount');
  g.pools[1].claims = [{ key: 'usStockAccount', sleeves: ['EQUITY'] }];
  assert.deepEqual(capturingWarnings(() => normalizeLiquidityGraph(g, ROLED)), []);
});

test('POOL-16c: no roles supplied ⇒ no warning (an absent role is not an untradeable one)', () => {
  // Several call sites pass `{stateKey, type}` projections. Warning on those would fire on
  // every graph in the test suite and mean nothing.
  assert.deepEqual(
    capturingWarnings(() => normalizeLiquidityGraph(REFILL_GRAPH('usStockAccount'), ACCOUNTS)), []);
});

test('POOL-17: an interest-bearing account may not hold EQUITY or GOLD', async () => {
  const { assertInterestBearingHoldings, INTEREST_BEARING_ALLOCATIONS } =
    await import('../../src/finance/holdings/default-allocations.js');
  assert.deepEqual([...INTEREST_BEARING_ALLOCATIONS], ['BOND', 'CASH']);

  const acct = (allocation) => ({
    stateKey: 'fixedIncomeAccount', role: 'fixed-income',
    holdings: [{ id: 'h1', allocation, label: 'X', marketValue: 1000 }],
  });
  // BOND and CASH resolve FIXED_INCOME_<cc> / SAVINGS_<cc>, both of which the interest
  // series carries.
  assert.doesNotThrow(() => assertInterestBearingHoldings(acct('BOND')));
  assert.doesNotThrow(() => assertInterestBearingHoldings(acct('CASH')));
  // EQUITY and GOLD have no entry in it, so they would silently take the ACCOUNT's interest
  // rate and be booked as ordinary interest income.
  assert.throws(() => assertInterestBearingHoldings(acct('EQUITY')),
    /holds a EQUITY holding .*effectiveInterestRates/s);
  assert.throws(() => assertInterestBearingHoldings(acct('GOLD')), /GOLD/);
  // An empty account is fine — that is every scenario that has one and does not use it.
  assert.doesNotThrow(() => assertInterestBearingHoldings({ stateKey: 'k', role: 'fixed-income', holdings: [] }));
});

// ─── POOL-20: the master switch (design 97 §12.5) ──────────────────────────────────
//
// The trap this closes: the graph has THREE consumers and `behavioralStrategies` gates
// exactly one of them. Deselecting LIQUIDITY_POOLS stops the refill flows while the graph
// keeps compiling to `state.drawdownSequence` and keeps sizing the rebalancer, so a run
// meant to be pools-off is still walking the buckets. `liquidityGraphEnabled: false` is the
// one switch in front of all three — it is checked in `resolveLiquidityGraph`, which is the
// only thing those three consumers share.

test('POOL-20a: the switch makes the graph identical to no graph at all', () => {
  const graph = {
    pools: [
      { id: 'cash',    spendOrder: 10, claims: [{ key: 'usSavingsAccount' }],
        target: { mode: 'YEARS_OF_SPEND', value: 1 } },
      { id: 'reserve', spendOrder: 20, claims: [{ key: 'usStockAccount', sleeves: ['BOND'] }],
        target: { mode: 'YEARS_OF_SPEND', value: 4 } },
      { id: 'growth',  spendOrder: 30, claims: [{ key: 'usStockAccount', sleeves: ['EQUITY'] }] },
    ],
    flows: [{ id: 'g2c', from: 'growth', to: 'cash', trigger: { belowTargetFraction: 0.5 } }],
  };
  const strategies = ['LIQUIDITY_POOLS', 'TARGET_ALLOCATION'];
  const span = { simStart: '2026-01-01', simEnd: '2029-01-01', stepTo: '2029-01-01' };

  const off = loadScenarioSim({
    params: { behavioralStrategies: strategies, liquidityGraph: graph, liquidityGraphEnabled: false },
    ...span,
  });
  const none = loadScenarioSim({ params: { behavioralStrategies: strategies }, ...span });

  // Consumer 1 — the state projection: no graph on state, and no compiled spend order, so
  // `replenishSavings` falls back to the `drawdownPriority` walk.
  assert.equal('liquidityGraph'   in off.sim.state, false);
  assert.equal('drawdownSequence' in off.sim.state, false);
  // Consumer 2 — the flow reducers stamped no cube because they were never constructed.
  assert.equal('liquidityPools'   in off.sim.state, false);
  // Consumer 3 — the rebalancer. Nothing here asserts on its internals: if the pool targets
  // had still sized the book, three years of rebalancing would have moved the balances and
  // the whole-state compare below would fail. That is the assertion.
  assert.equal(JSON.stringify(off.sim.state), JSON.stringify(none.sim.state));
});

test('POOL-20b: absent is ON — an existing scenario is byte-identical', () => {
  // The switch must be free to add. `undefined` and an explicit `true` both mean live, and
  // only the exact `false` turns it off (`!== false` would have made `null` an off switch).
  const params = { liquidityGraph: REFERENCE, behavioralStrategies: ['LIQUIDITY_POOLS'] };
  assert.ok(resolveLiquidityGraph(params, ACCOUNTS));
  assert.ok(resolveLiquidityGraph({ ...params, liquidityGraphEnabled: true },  ACCOUNTS));
  assert.ok(resolveLiquidityGraph({ ...params, liquidityGraphEnabled: null },  ACCOUNTS));
  assert.equal(resolveLiquidityGraph({ ...params, liquidityGraphEnabled: false }, ACCOUNTS), null);
});

test('POOL-20c: with the graph off, an authored drawdownSequence stops being a rival', () => {
  // §12.2's "two authorities on one field" throw exists because the graph COMPILES to
  // `drawdownSequence`. Switched off it compiles to nothing, so the hand-authored sequence
  // is the only authority and must be allowed — otherwise the switch would refuse to load
  // the very config someone reaches for when they turn the pools off.
  const params = {
    liquidityGraph: REFERENCE,
    drawdownSequence: [{ key: 'usSavingsAccount' }],
    behavioralStrategies: ['LIQUIDITY_POOLS'],
  };
  assert.throws(() => resolveLiquidityGraph(params, ACCOUNTS), /drawdownSequence/);
  assert.equal(resolveLiquidityGraph({ ...params, liquidityGraphEnabled: false }, ACCOUNTS), null);

  const { sim } = loadScenarioSim({
    params: { ...params, liquidityGraphEnabled: false },
    simStart: '2026-01-01', simEnd: '2026-06-01',
  });
  assert.deepEqual(sim.state.drawdownSequence, [{ key: 'usSavingsAccount', sleeves: null }]);
});

test('POOL-20d: a switched-off graph still reports its authoring problems', () => {
  // The switch is a run-time "ignore this", not an authoring-time "this is fine". If it
  // silenced the validator, flipping it back on would surface an error the editor never
  // showed — and the recovery overlay would have nothing to key the bad cell on.
  const bad = { pools: [{ id: 'cash', spendOrder: 1, claims: [{ key: 'usSavingsAccount' }],
    target: { mode: 'PERCENT', value: 100 } }] };
  const on  = collectAuthoredGraphProblems({ liquidityGraph: bad }, ACCOUNTS);
  const off = collectAuthoredGraphProblems({ liquidityGraph: bad, liquidityGraphEnabled: false }, ACCOUNTS);
  assert.ok(on.length > 0, 'the control: this graph really is bad');
  assert.deepEqual(off, on);
});

test('POOL-20e: the switch survives a SAVED scenario\'s stale initialState', () => {
  // The bug the switch had on every real (i.e. saved) scenario. `buildSim()` seeds sim.state
  // from cfg.initialState BEFORE the compiler runs, and the compiler merges with
  // Object.assign — which adds keys but never removes them. So a scenario saved while the
  // pools were ON came back with `drawdownSequence` already on state, the projection
  // correctly emitted nothing, and the stale copy just stayed: the flows and the rebalancer
  // went dark (they read params) while the DRAW ORDER was still pooled. Half-off is worse
  // than either end.
  const params = {
    behavioralStrategies: ['LIQUIDITY_POOLS', 'TARGET_ALLOCATION'],
    liquidityGraph: {
      pools: [
        { id: 'cash',   spendOrder: 10, claims: [{ key: 'usSavingsAccount' }] },
        { id: 'growth', spendOrder: 20, claims: [{ key: 'usStockAccount', sleeves: ['EQUITY'] }] },
      ],
    },
  };
  const span = { simStart: '2026-01-01', simEnd: '2026-06-01' };

  // What a save of the pools-ON run leaves behind.
  const saved = loadScenarioSim({ params, ...span });
  assert.equal(saved.sim.state.drawdownSequence.length, 2, 'the control: ON compiles a sequence');
  const stale = {
    liquidityGraph:   structuredClone(saved.sim.state.liquidityGraph),
    drawdownSequence: structuredClone(saved.sim.state.drawdownSequence),
  };

  // Re-open that save with the switch flipped. Both keys must be EVICTED, not inherited.
  const { sim } = loadScenarioSim({
    params: { ...params, liquidityGraphEnabled: false },
    mutateCfg: (cfg) => { cfg.initialState = { ...(cfg.initialState ?? {}), ...stale }; },
    ...span,
  });
  assert.equal('liquidityGraph'   in sim.state, false);
  assert.equal('drawdownSequence' in sim.state, false);
});

test('POOL-20f: eviction only removes what the projection DID NOT emit', () => {
  // The eviction list is narrow on purpose. A stale `drawdownSequence` must not be dropped
  // when the projection has one of its own to put there — otherwise re-opening a saved
  // pooled scenario would lose its draw order entirely, which is the opposite failure.
  const params = {
    behavioralStrategies: ['LIQUIDITY_POOLS'],
    liquidityGraph: { pools: [
      { id: 'cash',   spendOrder: 10, claims: [{ key: 'usSavingsAccount' }] },
      { id: 'growth', spendOrder: 20, claims: [{ key: 'usStockAccount', sleeves: ['EQUITY'] }] },
    ] },
  };
  const { sim } = loadScenarioSim({
    params,
    mutateCfg: (cfg) => {
      cfg.initialState = { ...(cfg.initialState ?? {}),
        drawdownSequence: [{ key: 'auSavingsAccount', sleeves: null }] };   // a stale, WRONG order
    },
    simStart: '2026-01-01', simEnd: '2026-06-01',
  });
  // Present, and the freshly compiled one — the stale single entry lost, as it should.
  assert.deepEqual(sim.state.drawdownSequence, [
    { key: 'usSavingsAccount', sleeves: null,       allowPenalty: false },
    { key: 'usStockAccount',   sleeves: ['EQUITY'], allowPenalty: false },
  ]);
});

// ─── §12.4c — gate.scope: what a closed gate VETOES ──────────────────────────────────
//
// The defect these pin: authoring two thresholds on two edges out of one source produces a
// plan that does not do what it says, and under SOURCE scoping the looser one is not merely
// weakened — for an in-portfolio edge it is unreachable. EDGE scoping makes it reachable and,
// separately, cannot collapse a class the author never gated.

const SCOPE_ACCOUNTS = () => ({
  brokerage: { balance: 1_000_000, currency: USD, type: ACCOUNT_TYPE.BROKERAGE, drawdownPriority: 4,
               holdings: [{ allocation: 'EQUITY', marketValue: 1_000_000 }] },
  offsetAcct: { balance: 50_000, currency: USD, type: ACCOUNT_TYPE.OFFSET, drawdownPriority: 0 },
  monthlyExpenses: 10_000,
  currentPeriods: { US: { startMs: Date.UTC(2030, 0, 1) } },
});

const scopeGraph = (scopes = {}) => normalizeLiquidityGraph({
  pools: [
    { id: 'buffer', claims: [{ key: 'brokerage', sleeves: ['BOND'] }], spendOrder: 10,
      target: { mode: 'AMOUNT', value: 300_000 } },
    { id: 'offset', claims: [{ key: 'offsetAcct' }], spendOrder: 20,
      target: { mode: 'AMOUNT', value: 200_000 } },
    { id: 'growth', claims: [{ key: 'brokerage', sleeves: ['EQUITY'] }], spendOrder: 30 },
  ],
  flows: [
    { id: 'g2b', from: 'growth', to: 'buffer', amount: { toTarget: true }, priority: 10,
      gate: { sourceDrawdownUnder: 0.40, drawdownBasis: 'INDEX', ...(scopes.g2b ? { scope: scopes.g2b } : {}) } },
    { id: 'g2o', from: 'growth', to: 'offset', amount: { toTarget: true }, priority: 10,
      gate: { sourceDrawdownUnder: 0.10, drawdownBasis: 'INDEX', ...(scopes.g2o ? { scope: scopes.g2o } : {}) } },
  ],
}, [
  { stateKey: 'brokerage',  type: ACCOUNT_TYPE.BROKERAGE },
  { stateKey: 'offsetAcct', type: ACCOUNT_TYPE.OFFSET },
]);

test('POOL-27a: SOURCE is the default and is DROPPED, so a pre-12.4c graph round-trips', () => {
  const g = scopeGraph({ g2b: 'SOURCE' });
  // An authored default must not make a saved graph differ from itself on the next save —
  // the same rule `sustainedYears: 1` and `drawdownBasis` follow.
  assert.equal(g.flows.find(f => f.id === 'g2b').gate.scope, undefined);
  assert.equal(scopeGraph({ g2b: 'EDGE' }).flows.find(f => f.id === 'g2b').gate.scope, 'EDGE');
});

test('POOL-27b: an unknown scope, and a NESTED one, both throw', () => {
  assert.throws(() => scopeGraph({ g2b: 'POOL' }), /scope 'POOL' is unknown/);
  // A gate takes ONE veto decision, so a per-branch scope is a behaviour the run cannot
  // deliver. Rejected loudly rather than hoisted, which would be a second way to write it.
  assert.throws(() => normalizeLiquidityGraph({
    pools: [{ id: 'a', claims: [{ key: 'brokerage', sleeves: ['BOND'] }], spendOrder: 10 },
            { id: 'b', claims: [{ key: 'brokerage', sleeves: ['EQUITY'] }], spendOrder: 20 }],
    flows: [{ id: 'f', from: 'b', to: 'a', amount: { fractionOfSource: 0.5 }, priority: 10,
              gate: { anyOf: [{ sourceDrawdownUnder: 0.2, scope: 'EDGE' }, { sourceReturnOver: 0.1 }] } }],
  }, [{ stateKey: 'brokerage', type: ACCOUNT_TYPE.BROKERAGE }]), /scope is nested/);
});

test('POOL-27c: `scope` alone is not a condition — it cannot make an empty gate', () => {
  assert.throws(() => normalizeLiquidityGraph({
    pools: [{ id: 'a', claims: [{ key: 'brokerage', sleeves: ['BOND'] }], spendOrder: 10 },
            { id: 'b', claims: [{ key: 'brokerage', sleeves: ['EQUITY'] }], spendOrder: 20 }],
    flows: [{ id: 'f', from: 'b', to: 'a', amount: { fractionOfSource: 0.5 }, priority: 10,
              gate: { scope: 'EDGE', sustainedYears: 3 } }],
  }, [{ stateKey: 'brokerage', type: ACCOUNT_TYPE.BROKERAGE }]), /no condition to sustain/);
});

/** Run one period with the growth pool 25% below its index high — between the two thresholds. */
function runScoped(graph) {
  const reducer = new PoolFlowReducer({ graph, expensesCurrency: 'USD' });
  const before = {
    ...SCOPE_ACCOUNTS(),
    // A prior index high 33% above the current index ⇒ ~25% drawdown: g2o (0.10) is SHUT,
    // g2b (0.40) is OPEN. That gap is the whole subject of §12.4c.
    // `marketReturn: 0` deliberately. `_returnIndices` COMPOUNDS the prior year's return onto
    // the seeded index, so seeding a -0.25 here would carry the index to 0.75 and the drawdown
    // to 43.7% — both gates shut, and the test would pass for the wrong reason. Held flat, the
    // drawdown is exactly the seeded 25%: between the two thresholds, which is the whole point.
    liquidityPools: {
      growth: { returnIndex: 1.0, returnIndexHigh: 1.3333, high: 2_000_000, balance: 1_000_000,
                marketReturnYear: 2029, marketReturn: 0 },
    },
  };
  const { next, ...after } = reducer.reduce(
    before, { type: 'US_PERIOD_ADVANCE', date: new Date(Date.UTC(2030, 0, 1)) },
    new Date(Date.UTC(2030, 0, 1)));
  return after;
}

test('POOL-27d: a SOURCE-scoped gate vetoes the pool; an EDGE-scoped one does NOT', () => {
  const src = runScoped(scopeGraph());                              // both default to SOURCE
  assert.deepEqual(src.poolRefillPlan.vetoed, ['growth']);
  assert.ok(src.poolRefillPlan.gated.some(g => g.id === 'g2o'), 'g2o should be shut at 25%');

  // With g2o EDGE-scoped, the shut edge no longer floors the source. It is still GATED — the
  // non-event is recorded either way, which is what `_applyEdgeVeto` reads.
  const edge = runScoped(scopeGraph({ g2o: 'EDGE' }));
  assert.deepEqual(edge.poolRefillPlan.vetoed, []);
  assert.ok(edge.poolRefillPlan.gated.some(g => g.id === 'g2o'));
  // `offset` claims no sleeve, so it is not cappable — the EDGE scope's honest limit, and it
  // must not log a decision that was never taken. `capped` is absent, not an empty array.
  assert.equal(edge.poolRefillPlan.capped, undefined);

  // A cappable destination DOES record it: g2b's destination narrows a BOND sleeve.
  const onBuffer = runScoped(scopeGraph({ g2b: 'EDGE', g2o: 'EDGE' }));
  assert.deepEqual(onBuffer.poolRefillPlan.vetoed, []);
  assert.deepEqual(onBuffer.poolRefillPlan.capped, undefined,
    'g2b is OPEN at 25% — a gate that did not shut caps nothing');
});

test('POOL-27e: mixing scopes out of one source keeps only the SOURCE-scoped veto', () => {
  const mixed = runScoped(scopeGraph({ g2b: 'EDGE' }));   // g2b EDGE, g2o still SOURCE
  // g2b is OPEN at 25% so it contributes nothing either way; g2o is SOURCE-scoped and shut.
  assert.deepEqual(mixed.poolRefillPlan.vetoed, ['growth']);
});

test('POOL-27f: the divergent-gate warning fires for SOURCE, and is SILENT for EDGE', () => {
  const seen = [];
  const ow = console.warn;
  console.warn = (m) => seen.push(String(m));
  try {
    scopeGraph();                                   // two SOURCE gates, different thresholds
    assert.equal(seen.filter(m => /gates DIFFER/.test(m)).length, 1);
    seen.length = 0;
    scopeGraph({ g2b: 'EDGE', g2o: 'EDGE' });       // independent by construction
    assert.equal(seen.filter(m => /gates DIFFER/.test(m)).length, 0,
      'two EDGE-scoped gates are independent; warning would train the author to ignore it');
  } finally { console.warn = ow; }
});

test('POOL-27h: a MIXED set still warns — one SOURCE-scoped gate governs the whole pool', () => {
  // The trap this exists for: the author sets ONE edge to EDGE, believes the two are now
  // independent, and the SOURCE-scoped sibling goes on flooring the source. Measured on the
  // reference plan, that authoring is byte-identical to both-at-SOURCE — buffer $0k for six
  // years — so silence here would be the panel reporting a policy that is not running.
  const seen = [];
  const ow = console.warn;
  console.warn = (m) => seen.push(String(m));
  try {
    scopeGraph({ g2b: 'EDGE' });                    // g2b EDGE, g2o still SOURCE
    assert.equal(seen.filter(m => /gates DIFFER/.test(m)).length, 1);
  } finally { console.warn = ow; }
});

test('POOL-27g: EDGE caps the destination; SOURCE floors the source and can zero an UNGATED class', () => {
  const graph = scopeGraph();
  const reducer = new RebalanceToTargetReducer({
    accounts: [{ stateKey: 'brokerage', role: 'us-stock' }],
    targetAllocation: { EQUITY: 0.7, BOND: 0.2, CASH: 0.1 },
    poolGraph: graph, baseCurrency: 'USD',
  });
  const wanted   = { EQUITY: 0.55, BOND: 0.35, CASH: 0.10 };
  // What the book actually holds: the reserve has been spent, so growth's class is ~all of it.
  const actual   = { EQUITY: 1.00, BOND: 0.00, CASH: 0.00 };
  const gated    = [{ id: 'g2b', from: 'growth', to: 'buffer', reason: 'x', wanted: 1 }];

  // SOURCE — floors EQUITY at 0.99 ⇒ floorSum >= 1 ⇒ every other class zeroed, CASH included,
  // and no gate in this graph ever mentioned cash. That is `pool-veto-floor-collapse`.
  const bySource = reducer._applyVeto(wanted, { poolRefillPlan: { vetoed: ['growth'], gated } }, actual);
  assert.equal(bySource.BOND, 0);
  assert.equal(bySource.CASH, 0);

  // EDGE — caps BOND (the gated edge's destination) at what is held, and CASH, which nothing
  // gated, can only GAIN weight. Capping has no analogue of the floor collapse.
  const edgeGraph = scopeGraph({ g2b: 'EDGE' });
  const edgeReducer = new RebalanceToTargetReducer({
    accounts: [{ stateKey: 'brokerage', role: 'us-stock' }],
    targetAllocation: { EQUITY: 0.7, BOND: 0.2, CASH: 0.1 },
    poolGraph: edgeGraph, baseCurrency: 'USD',
  });
  const byEdge = edgeReducer._applyVeto(wanted, { poolRefillPlan: { vetoed: [], gated, capped: ['buffer'] } }, actual);
  assert.equal(byEdge.BOND, 0, 'BOND is capped at what is held — its edge is the gated one');
  assert.ok(byEdge.CASH > 0.10, `CASH must gain, not collapse; got ${byEdge.CASH}`);
  assert.ok(Math.abs(Object.values(byEdge).reduce((a, b) => a + b, 0) - 1) < 1e-9);
});

// ═════════════════════════════════════════════════════════════════════════════
// §12.2 / §23.2 — the pool that SIZES a class is not the pool that HOLDS it
// ═════════════════════════════════════════════════════════════════════════════

/** Two brokerages and a Roth, with the roles the located planner ranks on. */
const PLACEMENT_ACCOUNTS = [
  { stateKey: 'usStockAccount', type: ACCOUNT_TYPE.BROKERAGE, role: 'us-stock' },
  { stateKey: 'brokerage2',     type: ACCOUNT_TYPE.BROKERAGE, role: 'us-stock' },
  { stateKey: 'rothAccount',    type: 'roth',                 role: 'roth-ira' },
  { stateKey: 'iraAccount',     type: 'ira',                  role: 'ira' },
];

const placementGraph = (sleeve) => ({
  pools: [{
    id: 'reserve', spendOrder: 10,
    claims: [{ key: 'usStockAccount', sleeves: [sleeve] }],
    target: { mode: 'YEARS_OF_SPEND', value: 4 },
  }],
  flows: [],
});

test('POOL-21: a pool target warns when the location policy fills an UNCLAIMED account first', () => {
  // EQUITY's default preference is ROTH first, then taxable. The pool claims only the
  // brokerage, so the Roth — which it does not claim — is filled ahead of it: the pool
  // sizes the class and another account holds it.
  const lines = capturingWarnings(() =>
    normalizeLiquidityGraph(placementGraph('EQUITY'), PLACEMENT_ACCOUNTS, {}));
  const hit = lines.find(l => l.includes("pool 'reserve'") && l.includes('EQUITY'));
  assert.ok(hit, `expected a placement warning, got:\n${lines.join('\n') || '(none)'}`);
  assert.ok(hit.includes('rothAccount'), 'the warning must NAME the account that wins the class');
});

test('POOL-21b: no warning when the policy already ranks the claimed roles first', () => {
  // BOND prefers IRA/401k/SUPER then the taxable roles. Claiming the brokerage alone would
  // warn (the IRA leads), so the author's fix — put the claimed role first — must silence it.
  const lines = capturingWarnings(() =>
    normalizeLiquidityGraph(placementGraph('BOND'), PLACEMENT_ACCOUNTS,
      { locationPolicy: { BOND: ['us-stock', 'ira', 'k401', 'super'] } }));
  assert.equal(lines.filter(l => l.includes("pool 'reserve'")).length, 0,
    `claimed-role-first policy still warned:\n${lines.join('\n')}`);
});

test('POOL-21c: the check is silent where it has no reader (PER_ACCOUNT, or no rebalancer)', () => {
  for (const opts of [{ locationMode: 'PER_ACCOUNT' }, { hasRebalancer: false }]) {
    const lines = capturingWarnings(() =>
      normalizeLiquidityGraph(placementGraph('EQUITY'), PLACEMENT_ACCOUNTS, opts));
    assert.equal(lines.filter(l => l.includes("pool 'reserve'")).length, 0,
      `warned under ${JSON.stringify(opts)}, where no cross-account placement happens`);
  }
});

test('POOL-21d: a whole-account claim counts as claiming the class (it holds everything)', () => {
  // The Roth is claimed unnarrowed, so the pool DOES hold whatever equity lands there —
  // there is no leak to report, and reporting one would train the author to ignore it.
  const graph = {
    pools: [{
      id: 'reserve', spendOrder: 10,
      claims: [{ key: 'usStockAccount', sleeves: ['EQUITY'] }, { key: 'rothAccount', sleeves: null }],
      target: { mode: 'YEARS_OF_SPEND', value: 4 },
    }],
    flows: [],
  };
  const lines = capturingWarnings(() => normalizeLiquidityGraph(graph, PLACEMENT_ACCOUNTS, {}));
  assert.equal(lines.filter(l => l.includes("pool 'reserve'")).length, 0,
    `warned about an account the pool actually claims:\n${lines.join('\n')}`);
});

test('POOL-22: a target the book cannot afford is CLAMPED, and the clamp is reported', async () => {
  // §23.2. A reserve sized in YEARS_OF_SPEND grows with the spend line while the book it is
  // a fraction OF is drawn down, so a target that fit at outset can come to exceed the whole
  // portfolio. When it does, its class saturates the mix, every other class is squeezed to
  // zero, and the plan holds a bond book no authored weight asked for — silently, with the
  // pool still reporting the target it wanted. `targetAfforded` is what makes it visible.
  const graph = normalizeLiquidityGraph({
    pools: [
      { id: 'reserve', spendOrder: 10, claims: [{ key: 'usStockAccount', sleeves: ['BOND'] }],
        target: { mode: 'YEARS_OF_SPEND', value: 30 } },
      { id: 'growth',  spendOrder: 20, claims: [{ key: 'usStockAccount', sleeves: ['EQUITY', 'GOLD'] }] },
    ],
  }, ACCOUNTS);
  const r = new RebalanceToTargetReducer({
    accounts: [{ stateKey: 'usStockAccount', role: 'us-stock' }],
    targetAllocation: { EQUITY: 0.90, GOLD: 0.10 },
    poolGraph: graph,
  });
  // 30 years × 120k = 3.6m asked against a 1.2m book.
  const state = { monthlyExpenses: 10_000, effectiveExchangeRates: { USD_AUD: 1 },
                  liquidityPools: { reserve: { target: 3_600_000 }, growth: {} } };
  const clamps = [];
  const mix = r.resolveScheduledTarget(state, { type: 'US_PERIOD_ADVANCE' }, 1_200_000, null, clamps);

  assert.equal(+mix.BOND.toFixed(6), 1, 'an unaffordable target should take the whole book');
  assert.equal(+((mix.EQUITY ?? 0) + (mix.GOLD ?? 0)).toFixed(6), 0, 'and squeeze every other class to zero');
  assert.equal(clamps.length, 1, 'the clamp must be reported, not just applied');
  assert.equal(clamps[0].id, 'reserve');
  assert.equal(+clamps[0].wantFraction.toFixed(4), 3);   // asked for 3x the book
  assert.equal(+clamps[0].gotFraction.toFixed(4), 1);    // got all of it, and no more
});

test('POOL-22b: a target that FITS reports no clamp (the field is not a warning about nothing)', () => {
  const graph = normalizeLiquidityGraph({
    pools: [
      { id: 'reserve', spendOrder: 10, claims: [{ key: 'usStockAccount', sleeves: ['BOND'] }],
        target: { mode: 'YEARS_OF_SPEND', value: 4 } },
      { id: 'growth',  spendOrder: 20, claims: [{ key: 'usStockAccount', sleeves: ['EQUITY', 'GOLD'] }] },
    ],
  }, ACCOUNTS);
  const r = new RebalanceToTargetReducer({
    accounts: [{ stateKey: 'usStockAccount', role: 'us-stock' }],
    targetAllocation: { EQUITY: 0.90, GOLD: 0.10 },
    poolGraph: graph,
  });
  const state = { monthlyExpenses: 10_000, effectiveExchangeRates: { USD_AUD: 1 },
                  liquidityPools: { reserve: { target: 480_000 }, growth: {} } };
  const clamps = [];
  r.resolveScheduledTarget(state, { type: 'US_PERIOD_ADVANCE' }, 1_200_000, null, clamps);
  assert.deepEqual(clamps, [], 'a target that fits is the feature working, not a clamp');
});

// ═════════════════════════════════════════════════════════════════════════════
// §23.4 — the reserve HELD vs the reserve ASKED FOR
// ═════════════════════════════════════════════════════════════════════════════

test('POOL-23: yearsOfCoverTarget states the ASK in the same unit as the holding', () => {
  // One number cannot distinguish a plan short of its own policy from a policy that asked
  // for little, and those call for opposite fixes. Both, or neither is actionable.
  const graph = normalizeLiquidityGraph({
    pools: [
      { id: 'cash',    spendOrder: 10, claims: [{ key: 'usSavingsAccount' }],
        target: { mode: 'YEARS_OF_SPEND', value: 2 } },
      { id: 'reserve', spendOrder: 20, claims: [{ key: 'usStockAccount', sleeves: ['BOND'] }] },
    ],
  }, ACCOUNTS);
  const savings = new CheckingAccount(60_000, { country: 'US', currency: USD });
  const broker  = new BrokerageAccount(300_000, { country: 'US', currency: USD });
  broker.holdings = [new Holding({ id: 'b', allocation: ALLOCATION.BOND, marketValue: 300_000,
                                   costBasis: 300_000, purchaseDate: D(2010), rateKey: 'FIXED_INCOME_US' })];
  const state = { usSavingsAccount: savings, usStockAccount: broker,
                  monthlyExpenses: 10_000, effectiveExchangeRates: { USD_AUD: 1 } };
  const ctx = poolContext(state);                       // 120k/yr
  const m   = allPoolMetrics(state, graph, ctx);

  assert.equal(m.cash.yearsOfCover, 0.5, 'held: 60k of a 120k spend');
  assert.equal(m.cash.yearsOfCoverTarget, 2, 'asked: the authored 2 years');
  // A pool with NO target takes the residual and was never asked for a number. Null, not
  // zero — zero would assert the author wanted none of it.
  assert.equal(m.reserve.yearsOfCoverTarget, null);
});

test('POOL-23b: a REMAINDER target recomputes the ask, like `shortfall` before it', () => {
  // The trap this pins: a remainder pool's `target` is resolved in a SECOND pass, after every
  // per-pool metric has been computed against a null target. Anything derived from `target` in
  // the first pass is therefore stale, and `shortfall` already had to be recomputed there for
  // exactly this reason. A stale `yearsOfCoverTarget` would read null — a pool that asked for
  // nothing — on the one pool whose ask is usually the largest in the graph.
  const graph = normalizeLiquidityGraph({
    pools: [
      { id: 'cash',    spendOrder: 10, claims: [{ key: 'usSavingsAccount' }],
        target: { mode: 'YEARS_OF_SPEND', value: 1 } },
      { id: 'reserve', spendOrder: 20, claims: [{ key: 'usStockAccount', sleeves: ['BOND'] }],
        target: { mode: 'YEARS_OF_SPEND_REMAINDER', value: 5, after: ['cash'] } },
    ],
  }, ACCOUNTS);
  const savings = new CheckingAccount(120_000, { country: 'US', currency: USD });
  const broker  = new BrokerageAccount(200_000, { country: 'US', currency: USD });
  broker.holdings = [new Holding({ id: 'b', allocation: ALLOCATION.BOND, marketValue: 200_000,
                                   costBasis: 200_000, purchaseDate: D(2010), rateKey: 'FIXED_INCOME_US' })];
  const state = { usSavingsAccount: savings, usStockAccount: broker,
                  monthlyExpenses: 10_000, effectiveExchangeRates: { USD_AUD: 1 } };
  const m = allPoolMetrics(state, graph, poolContext(state));

  // 5 years aggregate (600k) minus the 1 year cash already covers ⇒ 4 years of ask.
  assert.equal(m.reserve.yearsOfCoverTarget, 4, 'the remainder pass left a stale ask');
  assert.equal(m.reserve.yearsOfCover, 200_000 / 120_000);
});

test('POOL-23c: the cube CARRIES the ask — the entry is built field by field', () => {
  // Not a redundant test. `PoolFlowReducer` assembles its cube entry key by key rather than
  // spreading the metrics, so a new metric reaches `poolMetrics`, the CSV contract and the
  // panel while the actual runs stay null — which is exactly what happened here, and it looks
  // like a pool that was never given a target rather than like a missing field.
  const { reducer, state } = flowFixture({ cash: 200_000 });
  const out = fire(reducer, state).state;
  const cash = out.liquidityPools.cash;
  assert.ok('yearsOfCoverTarget' in cash, 'the cube entry dropped the ask');
  assert.equal(cash.yearsOfCoverTarget, 2, 'the 240k target against a 120k spend is 2 years');
});

// ═════════════════════════════════════════════════════════════════════════════
// Design 110 §13.2 (phase 3b) — the four in-normalizer advisories become rows
//
// §4.3 enumerated two `console.warn`s and gave them a severity. There are six: these four
// live INSIDE `normalizeLiquidityGraph`, which returns a graph rather than a problem list,
// so they are collected through an optional `opts.advisories` sink. The sink is supplied only
// by the reporting path — the compile path passes none and still warns to the console, which
// is what keeps every run and every golden fixture byte-identical.
// ═════════════════════════════════════════════════════════════════════════════

test('CTRL-4b: with no sink the four advisories still go to the console, unchanged', () => {
  // The identity that makes phase 3b safe to ship. If this stops holding, a compile has
  // started behaving differently and a golden is about to move.
  const lines = capturingWarnings(() =>
    normalizeLiquidityGraph(placementGraph('EQUITY'), PLACEMENT_ACCOUNTS, {}));
  assert.equal(lines.length, 1);
  assert.match(lines[0], /pool 'reserve' has a `target` sizing EQUITY/);
});

test('CTRL-4b: with a sink they are collected as rows and the console stays silent', () => {
  const advisories = [];
  const lines = capturingWarnings(() =>
    normalizeLiquidityGraph(placementGraph('EQUITY'), PLACEMENT_ACCOUNTS, { advisories }));
  assert.deepEqual(lines, [], 'a collected advisory must not ALSO be printed');
  assert.equal(advisories.length, 1);
  assert.equal(advisories[0].pool, 'reserve');
  assert.match(advisories[0].message, /pool 'reserve' has a `target` sizing EQUITY/);
});

test('CTRL-4b: the console sentence and the collected sentence are identical', () => {
  // The §4.3 property, extended to all six. One derivation, two renderers: if these diverge,
  // the developer reading the console and the author reading the editor are being told
  // different things about one defect.
  const graph = CASH_MARKET_GRAPH({ not: { sourceDrawdownUnder: 0.1, drawdownBasis: 'INDEX' } });
  const printed = capturingWarnings(() => normalizeLiquidityGraph(graph, ACCOUNTS));
  const advisories = [];
  normalizeLiquidityGraph(graph, ACCOUNTS, { advisories });
  assert.deepEqual(printed, advisories.map(a => a.message));
});

test('CTRL-4b: each row names the pool (and the flow, where it is about one)', () => {
  // `index`/`field` stay null on all four: these are statements about a POOL or a FLOW and
  // its relationship to the rest of the plan, not about one cell, so there is no cell to
  // highlight and claiming one would point the author at the wrong thing.
  const advisories = [];
  normalizeLiquidityGraph(CASH_MARKET_GRAPH({ sourceDrawdownUnder: 0.1, drawdownBasis: 'INDEX' }),
    ACCOUNTS, { advisories });
  assert.equal(advisories.length, 1);
  assert.equal(advisories[0].flow, 'o2c', 'a market-clause advisory is about an EDGE');
  assert.equal(advisories[0].pool, 'offset', 'and names the pool with no market');
});

test('CTRL-4b: collectAuthoredGraphProblems reports them as warn rows that do not block', () => {
  const problems = collectAuthoredGraphProblems(
    { liquidityGraph: placementGraph('EQUITY') }, PLACEMENT_ACCOUNTS);
  const warn = problems.filter(x => x.severity === 'warn');
  assert.equal(warn.length, 1, JSON.stringify(problems));
  assert.equal(warn[0].param, 'liquidityGraph');
  assert.equal(warn[0].pool, 'reserve');
  assert.equal(warn[0].field, null);
  assert.equal(blockingProblems(problems).length, 0, 'a compiling graph must still Rebuild');
});

test('CTRL-4b: a shape’s advisory is stamped with its shape and belongs to liquidityShapes', () => {
  // Otherwise an advisory about `bridge` renders under the BASE graph's tables and names a
  // pool the reader is not looking at — design 109 §12's "the author repairs the wrong table"
  // in a new place. The editor filters on exactly this field.
  const problems = collectAuthoredGraphProblems({
    liquidityGraph: REFERENCE,
    liquidityShapes: { bridge: placementGraph('EQUITY') },
    liquidityGraphSchedule: [{ year: 2035, shape: 'bridge' }],
  }, [...ACCOUNTS, ...PLACEMENT_ACCOUNTS]);

  const warn = problems.filter(x => x.severity === 'warn' && x.pool === 'reserve');
  assert.equal(warn.length, 1, JSON.stringify(problems, null, 1));
  assert.equal(warn[0].shape, 'bridge');
  assert.equal(warn[0].param, 'liquidityShapes');
});

test('CTRL-4b: a graph that does not compile reports NO advisories', () => {
  // An advisory about a graph that does not compile is a statement about a graph nobody has,
  // and it would sit next to the error that says so.
  const problems = collectAuthoredGraphProblems({ liquidityGraph: {
    pools: [{ id: 'reserve', spendOrder: 10, target: { mode: 'PERCENT', value: 100 },
              claims: [{ key: 'usStockAccount', sleeves: ['EQUITY'] }] }],
  } }, PLACEMENT_ACCOUNTS);
  assert.equal(problems.filter(x => x.severity === 'warn').length, 0);
  assert.equal(blockingProblems(problems).length, 1);
});

test('CTRL-4b: the reporting pass does not print the advisories four times', () => {
  // The symptom that found phase 3b: `collectAuthoredGraphProblems` normalizes the base graph
  // and every shape more than once, and each un-sinked call re-printed all four. On the
  // REPORTING path nothing should reach the console at all — the rows ARE the report.
  const lines = capturingWarnings(() => collectAuthoredGraphProblems({
    liquidityGraph: placementGraph('EQUITY'),
    liquidityShapes: { bridge: placementGraph('EQUITY') },
    liquidityGraphSchedule: [{ year: 2035, shape: 'bridge' }],
  }, PLACEMENT_ACCOUNTS));
  assert.deepEqual(lines, [], `the reporting path must be silent, got:\n${lines.join('\n')}`);
});

// ─── target maxFraction: "N years, at most X of the book" ──────────────────────────

/** A cash + growth plan whose cash target is `target`; book = 50k cash + 1m equity. */
function cappedFixture(target, { extra = [] } = {}) {
  const graph = normalizeLiquidityGraph({
    pools: [
      { id: 'cash',   spendOrder: 10, claims: [{ key: 'usSavingsAccount' }], target },
      { id: 'growth', spendOrder: 20, claims: [{ key: 'usStockAccount', sleeves: ['EQUITY'] }] },
      ...extra,
    ],
  }, ACCOUNTS);
  const broker = new BrokerageAccount(1_000_000, { country: 'US', currency: USD, drawdownPriority: 4 });
  broker.holdings = [new Holding({ id: 'eq', allocation: ALLOCATION.EQUITY, marketValue: 1_000_000,
    costBasis: 500_000, purchaseDate: D(2010), rateKey: 'EQUITY_US' })];
  const state = {
    usSavingsAccount: new CheckingAccount(50_000, { country: 'US', currency: USD }),
    usStockAccount: broker,
    monthlyExpenses: 10_000,                 // 120k/yr
    effectiveExchangeRates: { USD_AUD: 1 },
    people: { p1: { birthDate: new Date(Date.UTC(1975, 0, 1)) } },
  };
  return { graph, state };
}

test('POOL-CAP-1: maxFraction caps a years target at a share of the book PERCENT reads', () => {
  // 10 years × 120k = 1.2m asked of a 1.05m book: uncapped it is MORE than the portfolio,
  // which is the ratchet that saturates the mix. Capped at 0.25 it is 262.5k.
  const { graph, state } = cappedFixture({ mode: 'YEARS_OF_SPEND', value: 10, maxFraction: 0.25 });
  const out = fire(new PoolFlowReducer({ graph }), state);
  assert.equal(out.state.liquidityPools.cash.target, 262_500);
  assert.equal(out.state.liquidityPools.cash.yearsOfCoverTarget, 2.188);   // stamped to 3 dp

  // A cap that does not bind changes nothing: 2 years = 240k < 262.5k.
  const loose = cappedFixture({ mode: 'YEARS_OF_SPEND', value: 2, maxFraction: 0.25 });
  assert.equal(fire(new PoolFlowReducer({ graph: loose.graph }), loose.state)
    .state.liquidityPools.cash.target, 240_000);
});

test('POOL-CAP-2: a remainder target is capped after the remainder is taken', () => {
  // 10 years aggregate (1.2m) less the cash pool's 240k = 960k, capped at 0.5 × 1.05m.
  const { graph, state } = cappedFixture({ mode: 'YEARS_OF_SPEND', value: 2 }, { extra: [
    { id: 'reserve', spendOrder: 15, claims: [{ key: 'usStockAccount', sleeves: ['BOND'] }],
      target: { mode: 'YEARS_OF_SPEND_REMAINDER', value: 10, after: ['cash'], maxFraction: 0.5 } },
  ] });
  const out = fire(new PoolFlowReducer({ graph }), state);
  assert.equal(out.state.liquidityPools.reserve.target, 525_000);
});

test('POOL-CAP-3: maxFraction is a TARGET field, a fraction, and not on PERCENT', () => {
  const one = (pool) => () => normalizeLiquidityGraph({ pools: [
    { id: 'cash', spendOrder: 10, claims: [{ key: 'usSavingsAccount' }], ...pool }] }, ACCOUNTS);
  assert.throws(one({ floor: { mode: 'AMOUNT', value: 1, maxFraction: 0.5 } }), /applies only to a pool target/);
  assert.throws(one({ target: { mode: 'PERCENT', value: 0.2, maxFraction: 0.5 } }), /no meaning on a PERCENT/);
  assert.throws(one({ target: { mode: 'YEARS_OF_SPEND', value: 4, maxFraction: 50 } }), /maxFraction/);
  const g = one({ target: { mode: 'YEARS_OF_SPEND', value: 4, maxFraction: 0.5 } })();
  assert.equal(g.pools[0].target.maxFraction, 0.5);
  // The editor's problem list says the same sentence the compiler throws.
  const problems = collectAuthoredGraphProblems({ liquidityGraph: { pools: [
    { id: 'cash', spendOrder: 10, claims: [{ key: 'usSavingsAccount' }],
      target: { mode: 'PERCENT', value: 0.2, maxFraction: 0.5 } }] } }, ACCOUNTS);
  assert.deepEqual(problems.map(p => p.field), ['target']);
});

// ─── POOL-HELD: a pool's target is netted of what it holds outside the rebalanced book ──
//
// House-sale study, flag B (Nov 2026). The cash pool claimed a savings account (never
// rebalanced) and the brokerage's CASH sleeve. Savings already held the whole year of cash,
// yet the rebalancer asked for the whole target again inside its own book, and the planner
// put that phantom cash in super.

function heldOutsideFixture() {
  const graph = normalizeLiquidityGraph({
    pools: [
      { id: 'cash', spendOrder: 10, target: { mode: 'YEARS_OF_SPEND', value: 1 },
        claims: [{ key: 'usSavingsAccount' }, { key: 'usStockAccount', sleeves: ['CASH'] }] },
      { id: 'growth', spendOrder: 20, claims: [{ key: 'usStockAccount', sleeves: ['EQUITY'] }] },
    ],
  }, ACCOUNTS);
  const state = {
    monthlyExpenses: 10_000, effectiveExchangeRates: { USD_AUD: 1 },
    liquidityPools: { cash: { target: 120_000 }, growth: {} },
    usSavingsAccount: { balance: 90_000, currency: { code: 'USD' },
      holdings: [{ id: 's', allocation: 'CASH', marketValue: 90_000 }] },
    usStockAccount: { balance: 1_000_000, currency: { code: 'USD' },
      holdings: [{ id: 'e', allocation: 'EQUITY', marketValue: 1_000_000 }] },
  };
  return { graph, state };
}

test('POOL-HELD-1: a claim outside the rebalanced book counts toward its pool\'s target', async () => {
  const { RebalanceToTargetReducer } = await import('../../src/finance/behavioral/rebalance-to-target-reducer.js');
  const { graph, state } = heldOutsideFixture();
  const r = new RebalanceToTargetReducer({
    accounts: [{ stateKey: 'usStockAccount', role: 'us-stock' }],
    targetAllocation: { EQUITY: 1 }, poolGraph: graph,
  });
  const traded = new Set(['usStockAccount']);
  // 120k target − 90k already in savings = 30k of a 1m book.
  const mix = r.resolveScheduledTarget(state, { type: 'US_PERIOD_ADVANCE' }, 1_000_000, null, null, traded);
  assert.equal(+mix.CASH.toFixed(4), 0.03);
  // Without the traded set (a direct caller) the gross target is kept: 12%.
  const gross = r.resolveScheduledTarget(state, { type: 'US_PERIOD_ADVANCE' }, 1_000_000);
  assert.equal(+gross.CASH.toFixed(4), 0.12);
  // Savings holding more than the target asks for nothing, not a negative share.
  const full = { ...state, usSavingsAccount: { ...state.usSavingsAccount,
    holdings: [{ id: 's', allocation: 'CASH', marketValue: 200_000 }] } };
  const none = r.resolveScheduledTarget(full, { type: 'US_PERIOD_ADVANCE' }, 1_000_000, null, null, traded);
  assert.equal(+(none.CASH ?? 0).toFixed(6), 0);
});

test('POOL-HELD-2: reduce() nets the target, so a full savings account triggers no cash buy', async () => {
  const { RebalanceToTargetReducer } = await import('../../src/finance/behavioral/rebalance-to-target-reducer.js');
  const { graph, state } = heldOutsideFixture();
  const full = { ...state, activeRegimes: [], regimeActions: {}, people: { p1: { residency: 'US' } },
    usSavingsAccount: { ...state.usSavingsAccount,
      holdings: [{ id: 's', allocation: 'CASH', marketValue: 120_000 }] } };
  const r = new RebalanceToTargetReducer({
    accounts: [{ stateKey: 'usStockAccount', role: 'us-stock' }],
    targetAllocation: { EQUITY: 1 }, poolGraph: graph, driftBandTaxable: 0.02,
  });
  const res = r.reduce(full, { type: 'US_PERIOD_ADVANCE' });
  const legs = (res.next ?? []).flatMap(a => a.legs ?? []);
  assert.deepEqual(legs, [], 'the pool is full; nothing to sell');
});

test('POOL-HELD-3: a hold-only account is never traded, and its holdings still fill its pool', async () => {
  const { RebalanceToTargetReducer } = await import('../../src/finance/behavioral/rebalance-to-target-reducer.js');
  const graph = normalizeLiquidityGraph({
    pools: [
      { id: 'buffer', spendOrder: 10, target: { mode: 'AMOUNT', value: 100_000 },
        claims: [{ key: 'usStockAccount', sleeves: ['BOND'] }, { key: 'tdAccount', sleeves: ['BOND'] }], target: 4 },
      { id: 'growth', spendOrder: 20, claims: [{ key: 'usStockAccount', sleeves: ['EQUITY'] }] },
    ],
  }, [...ACCOUNTS, { stateKey: 'tdAccount', type: ACCOUNT_TYPE.BROKERAGE }]);
  // A TreasuryDirect-style account: in the rebalancer's account list, but hold-only.
  const state = {
    activeRegimes: [], regimeActions: {}, people: { p1: { residency: 'US' } },
    monthlyExpenses: 10_000, effectiveExchangeRates: { USD_AUD: 1 },
    liquidityPools: { buffer: { target: 100_000 }, growth: {} },
    tdAccount: { balance: 20_000, currency: { code: 'USD' }, rebalanceExcluded: true,
      holdings: [{ id: 'ib', allocation: 'BOND', marketValue: 20_000 }] },
    usStockAccount: { balance: 1_000_000, currency: { code: 'USD' },
      holdings: [{ id: 'e', allocation: 'EQUITY', marketValue: 1_000_000 }] },
  };
  const r = new RebalanceToTargetReducer({
    accounts: [{ stateKey: 'usStockAccount', role: 'us-stock' }, { stateKey: 'tdAccount', role: 'us-stock' }],
    targetAllocation: { EQUITY: 1 }, poolGraph: graph, driftBandTaxable: 0.02,
  });
  const res = r.reduce(state, { type: 'US_PERIOD_ADVANCE' });
  const actions = res.next ?? [];
  assert.ok(!actions.some(a => a.stateKey === 'tdAccount'), 'the hold-only account is not traded');
  const bond = actions.find(a => a.stateKey === 'usStockAccount')?.legs.find(l => l.allocation === 'BOND');
  // 100k target − the 20k it already holds = 80k bought in the traded account.
  assert.equal(Math.round(bond.delta), 80_000);
});

// ─── POOL-893: a cash pool's target is held where the pool claims it ─────────────────

/** Brokerage (claimed CASH + EQUITY) beside a Roth the cash pool does not claim. */
async function cashHomeFixture({ brokerage = 50_000, target = 100_000, reducerOpts = {}, pool = {}, flows = [] } = {}) {
  const { RebalanceToTargetReducer } = await import('../../src/finance/behavioral/rebalance-to-target-reducer.js');
  const graph = normalizeLiquidityGraph({
    pools: [
      { id: 'cash', spendOrder: 10, target: { mode: 'AMOUNT', value: target },
        claims: [{ key: 'usStockAccount', sleeves: ['CASH'] }], ...pool },
      { id: 'growth', spendOrder: 20, claims: [{ key: 'usStockAccount', sleeves: ['EQUITY'] }] },
      { id: 'roths', spendOrder: 30, claims: [{ key: 'rothAccount' }] },
    ], flows,
  }, [...ACCOUNTS, { stateKey: 'rothAccount', type: ACCOUNT_TYPE.ROTH_IRA }]);
  const acct = (role, mv) => ({ role, balance: mv, currency: { code: 'USD' },
    holdings: mv > 0 ? [{ id: `e-${role}`, allocation: 'EQUITY', marketValue: mv, costBasis: mv }] : [] });
  const state = {
    activeRegimes: [], regimeActions: {}, people: { p1: { residency: 'US' } },
    monthlyExpenses: 10_000, effectiveExchangeRates: { USD_AUD: 1 },
    usStockAccount: acct('us-stock', brokerage), rothAccount: acct('roth-ira', 900_000),
  };
  const flowReducer = new PoolFlowReducer({ graph });
  const rebalancer = new RebalanceToTargetReducer({
    accounts: [{ stateKey: 'usStockAccount', role: 'us-stock' }, { stateKey: 'rothAccount', role: 'roth-ira' }],
    targetAllocation: { EQUITY: 1 }, poolGraph: graph, driftBandTaxable: 0.02, driftBandSheltered: 0.02, ...reducerOpts,
  });
  const adv = { type: 'US_PERIOD_ADVANCE', date: '2030-01-01' };
  const planned = flowReducer.reduce(state, adv, D(2030));
  const res = rebalancer.reduce(planned, adv, D(2030));
  const cashInto = (key) => (res.next ?? []).filter(a => a.stateKey === key)
    .flatMap(a => a.legs).filter(l => l.allocation === 'CASH').reduce((s, l) => s + l.delta, 0);
  return { graph, planned, res, cube: res.liquidityPools, cashInto };
}

test('POOL-893a: cash the claimed account has no room for goes unmet, never into a Roth', async () => {
  const { cube, cashInto } = await cashHomeFixture();
  assert.equal(cashInto('rothAccount'), 0, 'no reserve in the Roth');
  assert.equal(cashInto('usStockAccount'), 50_000, 'the claimed account holds what it can');
  assert.equal(cube.cash.target, 100_000);
  assert.equal(cube.cash.targetAfforded, 50_000, 'and the pool reports the rest as unmet');
});

test('POOL-893b: an empty claimed account leaves the whole target unmet', async () => {
  const { cube, res } = await cashHomeFixture({ brokerage: 0 });
  assert.deepEqual(res.next ?? [], [], 'nothing is traded for a reserve no claim can hold');
  assert.equal(cube.cash.targetAfforded, 0);
});

test('POOL-893c: a target that fits is met in full, reported as fitting, and logged as the rebalancer\'s', async () => {
  const { cube, cashInto } = await cashHomeFixture({ brokerage: 400_000 });
  assert.equal(Math.round(cashInto('usStockAccount')), 100_000);
  assert.equal(cube.cash.targetAfforded, null);
  assert.equal(Math.round(cube.cash.rebalancedIn), 100_000);
});

test('POOL-893d: PER_ACCOUNT still drives every account to the same mix', async () => {
  const { cashInto } = await cashHomeFixture({ reducerOpts: { locationMode: 'PER_ACCOUNT' } });
  assert.ok(cashInto('rothAccount') > 0, 'the author asked for one mix everywhere');
});

test('POOL-893e: refill FLOWS — the rebalancer does not grow the pool, a declared edge does', async () => {
  const none = await cashHomeFixture({ brokerage: 400_000, pool: { refill: 'FLOWS' } });
  assert.deepEqual(none.planned.poolRefillPlan.capped, ['cash']);
  assert.equal(none.cashInto('usStockAccount'), 0, 'no undeclared refill');

  const edge = (gate) => [{ id: 'g2c', from: 'growth', to: 'cash', ...(gate ? { gate } : {}) }];
  const open = await cashHomeFixture({ brokerage: 400_000, pool: { refill: 'FLOWS' }, flows: edge() });
  assert.equal(open.graph.flows[0].executor, 'REBALANCE');
  assert.equal(Math.round(open.cashInto('usStockAccount')), 100_000, 'the open edge fills it');
  assert.equal(open.cube.cash.rebalancedIn, undefined, 'and it is on the record as that flow');

  const shut = await cashHomeFixture({ brokerage: 400_000, pool: { refill: 'FLOWS' }, flows: edge({ notBefore: '2040-01-01' }) });
  assert.equal(shut.cashInto('usStockAccount'), 0, 'a shut gate governs it');
});

test('POOL-893f: refill is validated, and written only when it is FLOWS', () => {
  const one = (refill) => normalizeLiquidityGraph({ pools: [
    { id: 'cash', spendOrder: 10, claims: [{ key: 'usSavingsAccount' }], refill }] }, ACCOUNTS).pools[0];
  assert.equal('refill' in one(undefined), false);
  assert.equal('refill' in one('REBALANCER'), false);
  assert.equal(one('FLOWS').refill, 'FLOWS');
  assert.throws(() => one('NEVER'), /refill 'NEVER' is not one of/);
});

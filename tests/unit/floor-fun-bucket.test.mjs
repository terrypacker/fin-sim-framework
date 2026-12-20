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
 * floor-fun-bucket.test.mjs — design 151 phase 1.
 *
 * FFB-1..3: the AMORTIZED_YEARS pool target (§4.2) — validation, resolution, and the flow that
 * fills it. FFB-4..6: the POOL wealth basis and the YEARS rate (§4.1). FFB-7: both through the
 * full load path, because a horizon or a pool id that never reaches the reducers is inert and
 * every unit test above would still pass.
 */

import { test } from 'node:test';
import assert   from 'node:assert/strict';

import { normalizeLiquidityGraph, graphUsesAmortizedTarget } from '../../src/finance/pools/liquidity-graph.js';
import { allPoolMetrics, poolContext } from '../../src/finance/pools/pool-metrics.js';
import { PoolFlowReducer }   from '../../src/finance/pools/pool-flow-reducer.js';
import { ACCOUNT_TYPE, USD, CheckingAccount } from '../../src/finance/assets/account.js';
import { BrokerageAccount }  from '../../src/finance/assets/investment-account.js';
import { Holding }           from '../../src/finance/holdings/holding.js';
import { ALLOCATION }        from '../../src/finance/holdings/allocation.js';
import { annuityDueFactor }  from '../../src/finance/spending/strategies/amortized-spending-reducer.js';
import { computeWealthBasis, poolWealth, WEALTH_BASIS } from '../../src/finance/spending/wealth-basis.js';
import { PercentOfWealthSpendingReducer, WEALTH_RATE_MODE, yearsRate, pendingInflowUsd }
  from '../../src/finance/spending/strategies/percent-of-wealth-spending-reducer.js';
import { SPENDING_STRATEGY_REGISTRY } from '../../src/finance/spending/spending-strategy-registry.js';
import { loadScenarioSim }   from '../helpers/scenario-harness.js';
import { normalizeForwardLadder, forwardLadderGaps, forwardLadderDates, socialSecurityRealAt } from '../../src/finance/behavioral/forward-ladder.js';

const D = (y, m = 0, d = 1) => new Date(Date.UTC(y, m, d));
const YEAR_MS = 365.25 * 24 * 3600 * 1000;
const ACCOUNTS = [
  { stateKey: 'funAccount',     type: ACCOUNT_TYPE.SAVINGS },
  { stateKey: 'usStockAccount', type: ACCOUNT_TYPE.BROKERAGE },
];

function graphWith(target, extraPools = []) {
  return normalizeLiquidityGraph({
    pools: [
      { id: 'growth', spendOrder: 20, claims: [{ key: 'usStockAccount', sleeves: ['EQUITY'] }] },
      { id: 'fun', spendOrder: 10, claims: [{ key: 'funAccount' }], target },
      ...extraPools,
    ],
    flows: [{ id: 'harvest', from: 'growth', to: 'fun', cadence: 'ANNUAL', gate: { sourceReturnOver: 0 } }],
  }, ACCOUNTS);
}

function state({ equity = 1_000_000, fun = 0, bond = 0 } = {}) {
  const broker = new BrokerageAccount(equity + bond, { country: 'US', currency: USD });
  broker.holdings = [
    new Holding({ id: 'eq', allocation: ALLOCATION.EQUITY, marketValue: equity, costBasis: equity / 2, purchaseDate: D(2010), rateKey: 'EQUITY_US' }),
    ...(bond > 0 ? [new Holding({ id: 'bd', allocation: ALLOCATION.BOND, marketValue: bond, costBasis: bond, purchaseDate: D(2010), rateKey: 'FIXED_INCOME_US' })] : []),
  ];
  const funAcct = new CheckingAccount(fun, { country: 'US', currency: USD });
  return {
    usStockAccount: broker, funAccount: funAcct,
    monthlyExpenses: 10_000, effectiveExchangeRates: { USD_AUD: 1 },
    people: { p1: { birthDate: D(1978), residency: 'US' } },
    currentPeriods: { US: { startMs: D(2030).getTime() } },
  };
}

const AY = { mode: 'AMORTIZED_YEARS', value: 3, over: ['growth'], realRate: 0.02 };

test('FFB-1: AMORTIZED_YEARS validation', () => {
  assert.equal(graphWith(AY).pools.find(p => p.id === 'fun').target.realRate, 0.02);
  assert.equal(graphWith({ mode: 'AMORTIZED_YEARS', value: 3, over: ['growth'] })
    .pools.find(p => p.id === 'fun').target.realRate, 0.03, 'realRate defaults to AMORTIZED\'s 3%');
  assert.throws(() => graphWith({ mode: 'AMORTIZED_YEARS', value: 3 }), /needs a non-empty `over`/);
  assert.throws(() => graphWith({ mode: 'AMORTIZED_YEARS', value: 0, over: ['growth'] }), /number of years/);
  assert.throws(() => graphWith({ ...AY, over: ['nope'] }), /'nope', which is not a pool/);
  assert.throws(() => graphWith({ ...AY, over: ['fun'] }), /names itself/);
  assert.throws(() => graphWith({ ...AY, over: ['growth', 'growth'] }), /same pool twice/);
  assert.throws(() => graphWith({ mode: 'AMOUNT', value: 1, over: ['growth'] }), /apply only to an AMORTIZED_YEARS/);
  assert.throws(() => normalizeLiquidityGraph({
    pools: [{ id: 'growth', claims: [{ key: 'usStockAccount', sleeves: ['EQUITY'] }] },
      { id: 'fun', claims: [{ key: 'funAccount' }], floor: AY }],
    flows: [],
  }, ACCOUNTS), /pool target mode only/);
  assert.equal(graphUsesAmortizedTarget(graphWith(AY)), true);
  assert.equal(graphUsesAmortizedTarget(graphWith({ mode: 'AMOUNT', value: 1 })), false);
});

test('FFB-2: the target is min(M, years left) × the annuity of the over pools plus itself', () => {
  const g = graphWith(AY);
  const s = state({ equity: 900_000, fun: 100_000, bond: 50_000 });
  const asOf = D(2030).getTime();
  const horizonMs = asOf + 20 * YEAR_MS;
  const m = allPoolMetrics(s, g, poolContext(s, { asOf, horizonMs }));
  // Only the EQUITY sleeve is in `growth`: the bond is not amortized.
  const want = 3 * (1_000_000 / annuityDueFactor(0.02, 20));
  assert.ok(Math.abs(m.fun.target - want) < 1e-6, `${m.fun.target} vs ${want}`);
  assert.ok(Math.abs(m.fun.shortfall - (want - 100_000)) < 1e-6);

  // Fewer than M years left: the bucket holds everything that is left to spend.
  const near = allPoolMetrics(s, g, poolContext(s, { asOf, horizonMs: asOf + 2 * YEAR_MS }));
  assert.ok(Math.abs(near.fun.target - 2 * 1_000_000 / annuityDueFactor(0.02, 2)) < 1e-6);
  // At or past the horizon, nothing; with no horizon, no target at all.
  assert.equal(allPoolMetrics(s, g, poolContext(s, { asOf, horizonMs: asOf })).fun.target, 0);
  assert.equal(allPoolMetrics(s, g, poolContext(s, { asOf })).fun.target, null);
});

test('FFB-3: the harvest fills the bucket after an up year, holds after a down one, and catches up', () => {
  const g = graphWith(AY);
  const horizonEnd = new Date(D(2030).getTime() + 20 * YEAR_MS);
  const reducer = new PoolFlowReducer({ graph: g, horizonEnd });
  assert.equal(reducer.toJSON().horizonEnd, horizonEnd.toISOString(), 'the horizon serializes');
  assert.ok(!('horizonEnd' in new PoolFlowReducer({ graph: g }).toJSON()), 'and is absent when unset');

  const fire = (s, iso) => reducer.reduce(s, { type: 'US_PERIOD_ADVANCE', date: iso }, new Date(iso))
    .next.filter(a => a.type === 'POOL_FLOW_APPLY');
  const s = state({ equity: 1_000_000, fun: 0 });
  const [first] = fire(s, '2030-01-01');
  const want = 3 * 1_000_000 / annuityDueFactor(0.02, 20);
  assert.ok(Math.abs(first.amountBase - want) < 0.01, 'no prior return: the gate is open and fills to target');

  // A down prior year shuts the harvest.
  const down = { ...state({ equity: 800_000, fun: want }),
    liquidityPools: { growth: { marketReturn: -0.2, marketReturnYear: 2030 } } };
  const prior = reducer.reduce(down, { type: 'US_PERIOD_ADVANCE', date: '2031-01-01' }, new Date('2031-01-01'));
  assert.equal(prior.next.filter(a => a.type === 'POOL_FLOW_APPLY').length, 0, 'after a down year: nothing');
  assert.match(prior.poolRefillPlan.gated[0].reason, /source growth is returning -20\.0%/);

  // Catch-up: the bucket drained through the slump, and the first up year refills the WHOLE
  // gap in one harvest, with no counter of skipped years.
  const up = { ...state({ equity: 900_000, fun: 10_000 }),
    liquidityPools: { growth: { marketReturn: 0.15, marketReturnYear: 2032 } } };
  const [refill] = reducer.reduce(up, { type: 'US_PERIOD_ADVANCE', date: '2033-01-01' }, new Date('2033-01-01'))
    .next.filter(a => a.type === 'POOL_FLOW_APPLY');
  const years = (horizonEnd.getTime() - Date.parse('2033-01-01')) / YEAR_MS;
  const target = 3 * 910_000 / annuityDueFactor(0.02, years);
  assert.ok(Math.abs(refill.amountBase - (target - 10_000)) < 0.01, `${refill.amountBase} vs ${target - 10_000}`);
});

test('FFB-4: yearsRate is 1 / min(M, years left); in the last partial year, over the months left', () => {
  const t0 = D(2030).getTime();
  assert.equal(yearsRate(3, t0, t0 + 20 * YEAR_MS), 1 / 3);
  assert.equal(yearsRate(3, t0, t0 + 2 * YEAR_MS), 1 / 2);
  // §15 (F3): 0.4 years left is an annual rate of 2.5, i.e. the whole basis over ~4.8 months.
  assert.ok(Math.abs(yearsRate(3, t0, t0 + 0.4 * YEAR_MS) - 2.5) < 1e-12, 'under a year left: spend it by the horizon');
  assert.equal(yearsRate(3, t0, t0 - YEAR_MS), 12, 'at or past the horizon: a month, never infinite');
  assert.equal(yearsRate(3, t0, null), 1 / 3, 'no horizon: 1/M');
});

test('FFB-5: the POOL basis is what the pool\'s claims hold; it takes no class filter', () => {
  const g = graphWith(AY);
  const s = { ...state({ equity: 900_000, fun: 120_000, bond: 50_000 }), liquidityGraph: g };
  assert.equal(poolWealth(s, 'fun'), 120_000);
  assert.equal(poolWealth(s, 'growth'), 900_000, 'a sleeve claim counts only its sleeve');
  assert.equal(poolWealth(s, 'missing'), 0, 'a shape without the pool holds nothing');
  assert.equal(computeWealthBasis(s, { basis: WEALTH_BASIS.POOL, poolId: 'fun' }), 120_000);
  assert.throws(() => computeWealthBasis(s, { basis: WEALTH_BASIS.POOL, poolId: 'fun', classes: ['CASH'] }), /no class filter/);
});

test('FFB-6: PERCENT_OF_WEALTH over a pool spends 1/M of it as the discretionary slice', () => {
  const g = graphWith(AY);
  const s = { ...state({ fun: 120_000 }), liquidityGraph: g,
    expenses: { essential: 6_000, discretionary: 4_000 } };
  const r = new PercentOfWealthSpendingReducer({
    basis: WEALTH_BASIS.POOL, poolId: 'fun', rateMode: WEALTH_RATE_MODE.YEARS, years: 3, slice: 'additional',
    horizonEnd: new Date(D(2030).getTime() + 20 * YEAR_MS),
  });
  const out = r.reduce(s, { type: 'US_PERIOD_ADVANCE' }, D(2030));
  assert.equal(out.expenses.essential, 6_000, 'the floor is untouched');
  assert.ok(Math.abs(out.expenses.discretionary - 120_000 / 3 / 12) < 1e-6);
  assert.equal(out.percentOfWealth.rate, 1 / 3);
  assert.equal(out.percentOfWealth.wealth, 120_000);
  // The 'discretionary' slice would net the floor out of the bucket's 3,333/mo: nothing at all.
  const netted = new PercentOfWealthSpendingReducer({ basis: WEALTH_BASIS.POOL, poolId: 'fun',
    rateMode: WEALTH_RATE_MODE.YEARS, years: 3 }).reduce(s, { type: 'US_PERIOD_ADVANCE' }, D(2030));
  assert.equal(netted.expenses.discretionary, 0, 'which is why the registry requires additional');

  // The registry refuses a POOL basis it cannot resolve, rather than spending an empty pool.
  const build = (params) => SPENDING_STRATEGY_REGISTRY.PERCENT_OF_WEALTH.reducers({
    parameters: { liquidityGraph: { pools: [{ id: 'fun', claims: [{ key: 'funAccount' }] }], flows: [] }, ...params },
    accounts: ACCOUNTS, endDate: D(2050),
  });
  const POOL = { wealthSpendBasis: 'POOL', wealthSpendSlice: 'additional' };
  assert.throws(() => build(POOL), /names no pool/);
  assert.throws(() => build({ ...POOL, wealthSpendPool: 'fun', wealthSpendSlice: 'discretionary' }), /needs Wealth Spend Slice 'additional'/);
  assert.throws(() => build({ ...POOL, wealthSpendPool: 'nope' }), /'nope' is not a pool.*\(pools: fun\)/);
  assert.throws(() => build({ ...POOL, wealthSpendPool: 'fun', wealthSpendClasses: ['CASH'] }), /no Wealth Spend Classes/);
  assert.throws(() => build({ wealthSpendRateMode: 'YEARS', wealthSpendYears: 0.5 }), /at least 1/);
  const [built] = build({ ...POOL, wealthSpendPool: 'fun', wealthSpendRateMode: 'YEARS', wealthSpendYears: 4 });
  assert.equal(built.poolId, 'fun');
  assert.equal(built.years, 4);
  assert.equal(built.horizonMs, D(2050).getTime(), 'the plan end reaches the rule');
});

test('FFB-7: through the full load path, the bucket fills to its amortized target and spending reads it', () => {
  const RUN = { simStart: '2026-01-01', simEnd: '2036-01-01' };
  const graph = {
    pools: [
      { id: 'fun', spendOrder: 5, claims: [{ key: 'fixedIncomeAccount' }],
        target: { mode: 'AMORTIZED_YEARS', value: 3, over: ['growth'], realRate: 0.02 } },
      { id: 'growth', spendOrder: 30, claims: [{ key: 'usStockAccount', sleeves: ['EQUITY'] }] },
    ],
    flows: [{ id: 'harvest', from: 'growth', to: 'fun', cadence: 'ANNUAL', gate: { sourceReturnOver: 0 } }],
  };
  const params = {
    behavioralStrategies: ['LIQUIDITY_POOLS'],
    liquidityGraph: graph,
    spendingStrategy: ['PERCENT_OF_WEALTH'],
    wealthSpendBasis: 'POOL', wealthSpendPool: 'fun', wealthSpendSlice: 'additional',
    wealthSpendRateMode: 'YEARS', wealthSpendYears: 3,
    wealthSpendStart: '2026-01-01',
    equityReturnStochastic: false, inflationStochastic: false, yieldCurveStochastic: false,
  };
  const { sim } = loadScenarioSim({ ...RUN, stepTo: '2027-01-05', params });
  const pool = sim.state.liquidityPools?.fun;
  assert.ok(Number.isFinite(pool?.target) && pool.target > 0,
    `the horizon reached the flow reducer: target ${pool?.target}`);
  const fun = sim.state.fixedIncomeAccount.balance;
  assert.ok(fun > 0, 'the harvest moved equity into the bucket');

  // The spending rule set this year's level from the bucket as it stood at the advance.
  const pow = sim.state.percentOfWealth;
  assert.ok(pow, 'PERCENT_OF_WEALTH ran');
  assert.ok(Math.abs(pow.rate - 1 / 3) < 1e-12, `rate ${pow.rate}`);
  // §14 (F1): the advance's own refill is counted, so the first year spends from a full bucket
  // rather than the empty one the refill had not yet reached.
  assert.ok(pow.wealth > 0, `the first year saw the planned refill: wealth ${pow.wealth}`);
});

// ── phase 2: cover in floor-years (§4.3) ────────────────────────────────────────────────────

function floorFixture({ gate, ladder = 100_000, essential = 6_000, discretionary = 10_000, prior = null,
                        target = { mode: 'AMOUNT', value: 500_000 } } = {}) {
  const graph = normalizeLiquidityGraph({
    pools: [
      { id: 'growth', spendOrder: 20, claims: [{ key: 'usStockAccount', sleeves: ['EQUITY'] }] },
      { id: 'floor', spendOrder: 10, claims: [{ key: 'funAccount' }], target },
    ],
    flows: [{ id: 'refill', from: 'growth', to: 'floor', cadence: 'ANNUAL', gate }],
  }, ACCOUNTS);
  const s = { ...state({ equity: 1_000_000, fun: ladder }),
    expenses: { essential, discretionary }, monthlyExpenses: essential + discretionary,
    ...(prior ? { liquidityPools: prior } : {}) };
  const out = new PoolFlowReducer({ graph }).reduce(s, { type: 'US_PERIOD_ADVANCE', date: '2030-01-01' }, new Date('2030-01-01'));
  return { graph, flows: out.next.filter(a => a.type === 'POOL_FLOW_APPLY'), plan: out.poolRefillPlan };
}

test('FFB-8: a cover clause\'s spendBasis — validation', () => {
  const g = (gate) => floorFixture({ gate }).graph.flows[0].gate;
  assert.equal(g({ targetCoverUnder: 1, spendBasis: 'ESSENTIAL' }).spendBasis, 'ESSENTIAL');
  assert.ok(!('spendBasis' in g({ targetCoverUnder: 1, spendBasis: 'LIVE' })), 'LIVE is the default and is not written');
  assert.throws(() => g({ sourceReturnOver: 0, spendBasis: 'ESSENTIAL' }), /only beside targetCoverUnder/);
  assert.throws(() => g({ targetCoverUnder: 1, spendBasis: 'TRAILING' }), /must be LIVE or ESSENTIAL/);
});

test('FFB-9: cover in floor-years ignores the optional part of spending', () => {
  // 100k held; floor 72k/yr = 1.39 floor-years; whole line 192k/yr = 0.52 years.
  const essential = floorFixture({ gate: { targetCoverUnder: 1, spendBasis: 'ESSENTIAL' } });
  assert.equal(essential.flows.length, 0, 'over a floor-year: shut');
  assert.match(essential.plan.gated[0].reason, /holds 1\.4 floor-years, not under 1/);
  assert.equal(floorFixture({ gate: { targetCoverUnder: 1 } }).flows.length, 1, 'the live line reads it as under a year');
  // The optional part moving does not move a floor-years cover.
  assert.equal(floorFixture({ gate: { targetCoverUnder: 1, spendBasis: 'ESSENTIAL' }, discretionary: 0 }).flows.length, 0);
  assert.equal(floorFixture({ gate: { targetCoverUnder: 1, spendBasis: 'ESSENTIAL' }, ladder: 50_000 }).flows.length, 1,
    'under a floor-year: open');
});

test('FFB-10: a cover-only refill after a down year stops at the floor, counted in the essential slice', () => {
  const prior = { growth: { marketReturn: -0.2, marketReturnYear: 2029 } };
  const gate = { anyOf: [{ sourceReturnOver: 0 }, { targetCoverUnder: 1, spendBasis: 'ESSENTIAL' }] };
  const { flows } = floorFixture({ gate, ladder: 50_000, prior });
  assert.equal(flows.length, 1);
  assert.ok(Math.abs(flows[0].amountBase - (72_000 - 50_000)) < 0.01, `one floor-year, not the target: ${flows[0].amountBase}`);
  // After an up year the market clause opens it, and it fills to the target.
  const up = floorFixture({ gate, ladder: 50_000, prior: { growth: { marketReturn: 0.1, marketReturnYear: 2029 } } });
  assert.ok(Math.abs(up.flows[0].amountBase - 450_000) < 0.01);
});

test('FFB-11: a YEARS_OF_SPEND target can be sized in floor-years', () => {
  const g = graphWith({ mode: 'YEARS_OF_SPEND', value: 5, spendBasis: 'ESSENTIAL' });
  const s = { ...state({ fun: 0 }), expenses: { essential: 6_000, discretionary: 10_000 }, monthlyExpenses: 16_000 };
  const m = allPoolMetrics(s, g, poolContext(s));
  assert.equal(m.fun.target, 5 * 72_000);
});

// ── §14: the PLAN basis (F2) and the planned inflow (F1) ───────────────────────────────────

const PLAN = { mode: 'AMORTIZED_YEARS', value: 3, basis: 'PLAN', realRate: 0.02 };

test('FFB-12: an AMORTIZED_YEARS target with basis PLAN — validation', () => {
  const t = graphWith(PLAN).pools.find(p => p.id === 'fun').target;
  assert.equal(t.basis, 'PLAN');
  assert.ok(!('over' in t));
  assert.throws(() => graphWith({ ...PLAN, over: ['growth'] }), /does not apply with basis PLAN/);
  assert.throws(() => graphWith({ ...PLAN, basis: 'ALL' }), /basis must be POOLS or PLAN/);
  assert.throws(() => graphWith({ mode: 'AMOUNT', value: 1, basis: 'PLAN' }), /apply only to an AMORTIZED_YEARS target/);
  assert.ok(!('basis' in graphWith(AY).pools.find(p => p.id === 'fun').target), 'POOLS is the default and is not written');
});

test('FFB-13: basis PLAN sizes M years of the AMORTIZED level less the floor, counting the floor once', () => {
  const g = graphWith(PLAN);
  // 1.1M over 20 years at 2% is ~65.9k a year; a 36k floor leaves ~29.9k to harvest.
  const s = { ...state({ equity: 1_000_000, fun: 100_000 }), expenses: { essential: 3_000, discretionary: 4_000 } };
  s.usStockAccount.drawdownPriority = 5;      // in the AMORTIZED portfolio
  s.funAccount.drawdownPriority = null;       // the bucket is not: its claim is added
  const asOf = D(2030).getTime();
  const ctx = poolContext(s, { asOf, horizonMs: asOf + 20 * YEAR_MS });
  const want = 3 * (1_100_000 / annuityDueFactor(0.02, 20) - 36_000);
  const m = allPoolMetrics(s, g, ctx);
  assert.ok(Math.abs(m.fun.target - want) < 1e-6, `${m.fun.target} vs ${want}`);

  // A bucket that IS in the portfolio is not counted twice.
  s.funAccount.drawdownPriority = 0;
  assert.ok(Math.abs(allPoolMetrics(s, g, ctx).fun.target - want) < 1e-6);
  // A floor the resources cannot cover leaves nothing to harvest, never a negative target.
  s.expenses.essential = 6_000;
  assert.equal(allPoolMetrics(s, g, ctx).fun.target, 0);
  // The POOLS basis on the same state counts growth whole, the floor included.
  s.expenses.essential = 3_000;
  const pools = allPoolMetrics(s, graphWith(AY), ctx).fun.target;
  assert.ok(pools > want, 'which is the double count PLAN removes');
});

test('FFB-14: the plan publishes the refill it will move, and spending counts it on that action only', () => {
  const asOf = D(2030);
  const fresh = () => ({ ...state({ equity: 1_000_000, fun: 0 }), expenses: { essential: 6_000, discretionary: 4_000 },
    liquidityPools: { growth: { marketReturn: 0.1, marketReturnYear: 2029 } } });
  const s = fresh();
  const horizonEnd = new Date(asOf.getTime() + 20 * YEAR_MS);
  const act = { type: 'US_PERIOD_ADVANCE', date: '2030-01-01' };
  const plain = new PoolFlowReducer({ graph: graphWith(AY), horizonEnd }).reduce(fresh(), act, asOf);
  assert.ok(!('pending' in plain.poolRefillPlan), 'no POOL-basis spending rule: no state key');

  const out = new PoolFlowReducer({ graph: graphWith(AY), horizonEnd, pendingPools: ['fun'] }).reduce(s, act, asOf);
  const moved = out.next.filter(a => a.type === 'POOL_FLOW_APPLY' && a.to === 'fun').reduce((t, a) => t + a.amountBase, 0);
  assert.ok(moved > 0);
  const pending = out.poolRefillPlan.pending;
  assert.equal(pending.action, 'US_PERIOD_ADVANCE');
  assert.equal(pending.ccy, 'USD');
  assert.ok(Math.abs(pending.byPool.fun - moved) < 0.01);

  const st = { ...s, poolRefillPlan: out.poolRefillPlan };
  assert.ok(Math.abs(pendingInflowUsd(st, 'fun', 'US_PERIOD_ADVANCE', asOf.getTime()) - moved) < 0.01);
  assert.equal(pendingInflowUsd(st, 'fun', 'SPENDING_REFILL', asOf.getTime()), 0, 'another action: already applied');
  assert.equal(pendingInflowUsd(st, 'fun', 'US_PERIOD_ADVANCE', D(2031).getTime()), 0, 'a stale plan');

  const pow = new PercentOfWealthSpendingReducer({ basis: WEALTH_BASIS.POOL, poolId: 'fun',
    rateMode: WEALTH_RATE_MODE.YEARS, years: 3, slice: 'additional', horizonEnd });
  const spent = pow.reduce({ ...st, liquidityGraph: graphWith(AY) }, act, asOf);
  assert.ok(Math.abs(spent.percentOfWealth.wealth - moved) < 0.01, 'the bucket as it will stand after the refill');
});

// ── §15: nothing funded past the horizon (F3) ──────────────────────────────────────────────

test('FFB-15: a years-of-spend target holds no more years than the plan has left, where the horizon is known', () => {
  const g = normalizeLiquidityGraph({
    pools: [
      { id: 'growth', spendOrder: 20, claims: [{ key: 'usStockAccount', sleeves: ['EQUITY'] }] },
      { id: 'float', spendOrder: 0, claims: [{ key: 'funAccount' }], target: { mode: 'YEARS_OF_SPEND', value: 1 } },
    ],
    flows: [],
  }, ACCOUNTS);
  const s = state();                                   // monthlyExpenses 10k: a year is 120k
  const asOf = D(2069, 6, 1).getTime();
  const half = allPoolMetrics(s, g, poolContext(s, { asOf, horizonMs: D(2070).getTime() }));
  const left = (D(2070).getTime() - asOf) / YEAR_MS;
  assert.ok(Math.abs(half.float.target - left * 120_000) < 1e-6, `${half.float.target}: ~half a year, not a year`);
  assert.equal(allPoolMetrics(s, g, poolContext(s, { asOf, horizonMs: D(2080).getTime() })).float.target, 120_000);
  assert.equal(allPoolMetrics(s, g, poolContext(s, { asOf })).float.target, 120_000, 'no horizon: unchanged');
});

// ── §16: a source's excess over its own target (surplus rung cash → the bucket) ─────────────

const EX_ACCOUNTS = [...ACCOUNTS, { stateKey: 'ladderCashAccount', type: ACCOUNT_TYPE.SAVINGS }];
function excessGraph({ amount = { excessOverTarget: true }, target = { mode: 'AMOUNT', value: 50_000 }, trigger, gate } = {}) {
  return normalizeLiquidityGraph({
    pools: [
      { id: 'ladder', spendOrder: 5, claims: [{ key: 'ladderCashAccount' }], ...(target ? { target } : {}) },
      { id: 'fun', spendOrder: 10, claims: [{ key: 'funAccount' }], target: { mode: 'AMOUNT', value: 10_000 } },
      { id: 'growth', spendOrder: 20, claims: [{ key: 'usStockAccount', sleeves: ['EQUITY'] }] },
    ],
    flows: [{ id: 'surplus', from: 'ladder', to: 'fun', cadence: 'ANNUAL', amount,
              ...(trigger ? { trigger } : {}), ...(gate ? { gate } : {}) }],
  }, EX_ACCOUNTS);
}

test('FFB-16: excessOverTarget — validation', () => {
  const f = excessGraph().flows[0];
  assert.equal(f.amount.excessOverTarget, true);
  assert.equal(f.amount.toTarget, false);
  assert.ok(!('excessOverTarget' in graphWith(AY).flows[0].amount), 'absent elsewhere: no flow changes shape');
  assert.throws(() => excessGraph({ target: null }), /'ladder' has no `target`/);
  assert.throws(() => excessGraph({ amount: { excessOverTarget: true, fractionOfSource: 0.5 } }), /both excessOverTarget and fractionOfSource/);
  assert.equal(excessGraph({ amount: { excessOverTarget: true, toTarget: true } }).flows[0].amount.toTarget, true,
    '§17: toTarget is the cap on an excess flow');
  assert.throws(() => excessGraph({ amount: { excessOverTarget: 'yes' } }), /must be true or false/);
  assert.throws(() => excessGraph({ trigger: { below: { mode: 'AMOUNT', value: 1 } } }), /remove the trigger/);
  // Inside the portfolio there is no excess to move: the rebalancer holds the target.
  assert.throws(() => normalizeLiquidityGraph({
    pools: [
      { id: 'bonds', spendOrder: 5, claims: [{ key: 'usStockAccount', sleeves: ['BOND'] }], target: { mode: 'AMOUNT', value: 1 } },
      { id: 'growth', spendOrder: 20, claims: [{ key: 'usStockAccount', sleeves: ['EQUITY'] }] },
    ],
    flows: [{ id: 'x', from: 'bonds', to: 'growth', amount: { excessOverTarget: true } }],
  }, ACCOUNTS), /inside the portfolio/);
});

test('FFB-17: an excess flow moves what the source holds above its target, whatever the destination wants', () => {
  const run = (ladderCash, gate) => {
    const s = { ...state(), ladderCashAccount: new CheckingAccount(ladderCash, { country: 'US', currency: USD }),
      ...(gate ? { liquidityPools: { ladder: { marketReturn: -0.2, marketReturnYear: 2029 } } } : {}) };
    return new PoolFlowReducer({ graph: excessGraph({ gate }) })
      .reduce(s, { type: 'US_PERIOD_ADVANCE', date: '2030-01-01' }, D(2030))
      .next.filter(a => a.type === 'POOL_FLOW_APPLY');
  };
  const capped = (ladderCash) => new PoolFlowReducer({ graph: excessGraph({ amount: { excessOverTarget: true, toTarget: true } }) })
    .reduce({ ...state(), ladderCashAccount: new CheckingAccount(ladderCash, { country: 'US', currency: USD }) },
      { type: 'US_PERIOD_ADVANCE', date: '2030-01-01' }, D(2030)).next.filter(a => a.type === 'POOL_FLOW_APPLY');
  assert.ok(Math.abs(capped(180_000)[0].amountBase - 10_000) < 0.01, 'capped: only fun\'s 10k shortfall');
  assert.ok(Math.abs(capped(55_000)[0].amountBase - 5_000) < 0.01, 'capped: never more than the excess');
  const [moved] = run(180_000);
  assert.ok(Math.abs(moved.amountBase - 130_000) < 0.01, `the excess, not fun's 10k shortfall: ${moved.amountBase}`);
  assert.equal(run(40_000).length, 0, 'under its target: nothing');
  assert.equal(run(180_000, { sourceReturnOver: 0 }).length, 0, 'a gate still applies');
});

// ── §17: a floor ladder bought net of Social Security ───────────────────────────────────────

test('FFB-18: netOfSocialSecurity — validation', () => {
  assert.equal(normalizeForwardLadder({ years: 5, annualReal: 72_000, netOfSocialSecurity: true }).netOfSocialSecurity, true);
  assert.ok(!('netOfSocialSecurity' in normalizeForwardLadder({ years: 5, annualReal: 72_000 })), 'off is not written');
  assert.ok(!('netOfSocialSecurity' in normalizeForwardLadder({ years: 5, annualReal: 72_000, netOfSocialSecurity: false })));
  assert.throws(() => normalizeForwardLadder({ years: 5, annualReal: 1, netOfSocialSecurity: 'yes' }), /true or false/);
  assert.throws(() => normalizeForwardLadder({ years: 5, annualReal: 1, priceIndex: 'AU', netOfSocialSecurity: true }), /needs priceIndex US/);
});

test('FFB-19: each rung wants the floor less the Social Security in payment on its date, in real money', () => {
  // Born 1978-04-15, claiming at 67 (= FRA, factor 1): $2,000 a month from mid-2045. The PIA in
  // state is indexed, so at a price level of 1.5 it reads 3,000 and is still 24,000 a year real.
  const people = { p1: { birthDate: D(1978, 3, 15), socialSecurityMonthly: 3_000, ssClaimAge: 67 } };
  const state = { people };
  assert.equal(socialSecurityRealAt(state, D(2044, 6, 15).getTime(), 1.5), 0, 'before the claim: nothing');
  assert.ok(Math.abs(socialSecurityRealAt(state, D(2046, 0, 15).getTime(), 1.5) - 24_000) < 1e-6);

  const spec = normalizeForwardLadder({ years: 3, annualReal: 72_000, netOfSocialSecurity: true });
  const gaps = forwardLadderGaps([], spec, { purchaseMs: D(2043, 0, 2).getTime(), priceLevel: 1.5, state });
  const byYear = (y) => gaps.filter(g => new Date(g.maturityMs).getUTCFullYear() === y).map(g => g.want);
  assert.deepEqual(byYear(2044), [54_000, 54_000], 'before SS: half the floor per date, at 1.5');
  assert.deepEqual(byYear(2046), [36_000, 36_000], '(72k − 24k) / 2 × 1.5');
  // Off, or without state, it buys the whole floor as before.
  const plain = forwardLadderGaps([], normalizeForwardLadder({ years: 3, annualReal: 72_000 }),
    { purchaseMs: D(2043, 0, 2).getTime(), priceLevel: 1.5, state });
  assert.ok(plain.every(g => g.want === 54_000));
  // SS above the floor buys nothing, never a negative rung.
  const rich = { people: { p1: { ...people.p1, socialSecurityMonthly: 9_000 } } };
  assert.ok(forwardLadderGaps([], spec, { purchaseMs: D(2045, 6, 2).getTime(), priceLevel: 1.5, state: rich })
    .filter(g => new Date(g.maturityMs).getUTCFullYear() >= 2046).every(g => g.want === 0 && g.gap === 0));
});

test('FFB-20: endDate — no rung matures after it', () => {
  const spec = normalizeForwardLadder({ years: 5, annualReal: 72_000, endDate: '2070-01-01' });
  assert.equal(spec.endDate, '2070-01-01');
  const dates = forwardLadderDates(spec, D(2065, 0, 2).getTime()).map(ms => new Date(ms).toISOString().slice(0, 10));
  assert.equal(dates.at(-1), '2069-07-15', 'the 2070 rungs are not bought');
  assert.equal(dates.length, 8);
  assert.throws(() => normalizeForwardLadder({ years: 5, annualReal: 1, endDate: 'soon' }), /endDate is not a date/);
  assert.throws(() => normalizeForwardLadder({ years: 5, annualReal: 1, startDate: '2040-01-01', endDate: '2039-01-01' }), /not after startDate/);
  assert.ok(!('endDate' in normalizeForwardLadder({ years: 5, annualReal: 1 })));
});


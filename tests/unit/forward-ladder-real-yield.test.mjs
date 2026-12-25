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
 * forward-ladder-real-yield.test.mjs
 *
 * DESIGN 135 — a rolling real-amount ladder, bought only while real yields pay.
 *
 * TGT-RA-1  REAL_AMOUNT = value × the CPI level of its price index; it never moves with spending
 * TGT-RA-2  a REAL_AMOUNT residual (`after`) counts what the referenced pool HOLDS, not its target
 * TGT-RA-3  validation: priceIndex only on REAL_AMOUNT; bad country rejected; `after` names a pool
 * TGT-RA-4  a REAL_AMOUNT trigger `below` is scaled by the price level too
 * POOL-RY-1 open at or above the threshold, shut below it, with the reading in the reason
 * POOL-RY-2 the band latch: shuts at T, stays shut until T + b, then reopens
 * POOL-RY-3 no yield model ⇒ open (absent-reading default)
 * POOL-RY-4 validation: the clause's options need realYieldOver; bad rate key rejected
 * POOL-RY-5 `gate.<id>.threshold` moves the threshold, and the relative band moves with it
 * POOL-RY-6 `not { realYieldOver }` is the "while stopped" branch, sharing the latch's reading
 * FWD-1     the window is calendar years y+1 … y+N; the current year is never bought
 * FWD-1b    startDate drops the dates before it (a ladder that takes over from another)
 * FWD-3c    coveredBy: another ladder's rung dates are not gaps
 * FWD-3d    capacity: a refill is capped at what the window's gaps hold
 * FWD-2     steady state: a refill buys exactly the far year's dates
 * FWD-3     after a pause the refill fills the NEAREST gaps first, and stops in date order
 * FWD-3b    a held date is topped up only past the minTopUp floor; an empty date always
 * FWD-4     rungs: par lots at their own tenor's market real yield, no roll, real share × CPI level
 * FWD-5     what no gap can take is returned as leftover, never piled onto the far date
 * FWD-6     normalizeForwardLadder validates and fills country defaults
 * FWD-7     a pool purchase into a forward-ladder account becomes rungs, leftover → CASH
 * REB-HOLD  a pool of hold-only accounts does not set the rebalancer's class mix
 */

import { test } from 'node:test';
import assert   from 'node:assert/strict';

import { normalizeLiquidityGraph, graphUsesRealYield } from '../../src/finance/pools/liquidity-graph.js';
import { allPoolMetrics, poolContext } from '../../src/finance/pools/pool-metrics.js';
import { PoolFlowReducer }   from '../../src/finance/pools/pool-flow-reducer.js';
import { applyGateOverridesToGraph, gateOverridesFrom } from '../../src/finance/pools/pool-gate-axis.js';
import { CheckingAccount, USD, ACCOUNT_TYPE } from '../../src/finance/assets/account.js';
import { BrokerageAccount }  from '../../src/finance/assets/investment-account.js';
import { Holding }           from '../../src/finance/holdings/holding.js';
import { unitiseBond, promoteToUnitised, indexedRedemptionValue } from '../../src/finance/holdings/holding-utils.js';
import { ALLOCATION }        from '../../src/finance/holdings/allocation.js';
import { normalizeForwardLadder, forwardLadderDates, forwardLadderGaps, buyForward, forwardLadderCapacity }
  from '../../src/finance/behavioral/forward-ladder.js';
import { AccountService }    from '../../src/finance/services/account-service.js';
import { RebalanceToTargetReducer } from '../../src/finance/behavioral/rebalance-to-target-reducer.js';

const D = (y, m = 0, d = 1) => new Date(Date.UTC(y, m, d));
const ACCOUNTS = [
  { stateKey: 'usSavingsAccount', type: ACCOUNT_TYPE.SAVINGS },
  { stateKey: 'usStockAccount',   type: ACCOUNT_TYPE.BROKERAGE },
  { stateKey: 'ladderAccount',    type: ACCOUNT_TYPE.BROKERAGE, rebalanceExcluded: true },
  { stateKey: 'altAccount',       type: ACCOUNT_TYPE.BROKERAGE, rebalanceExcluded: true },
];
const CURRENT = { mode: 'CURRENT' };        // expected inflation = today's rate: an exact reading

const bond = (id, marketValue, maturity, { inflationLinked = true } = {}) => new Holding({
  id, allocation: ALLOCATION.BOND, marketValue, costBasis: marketValue, purchaseDate: D(2026),
  rateKey: 'FIXED_INCOME_US', maturityDate: maturity, faceValue: marketValue, inflationLinked,
});

// ── TGT-RA ─────────────────────────────────────────────────────────────────────────────────

function ladderGraph({ target = { mode: 'REAL_AMOUNT', value: 400_000 }, alt = null } = {}) {
  return normalizeLiquidityGraph({
    pools: [
      { id: 'growth', spendOrder: 20, claims: [{ key: 'usStockAccount', sleeves: ['EQUITY'] }] },
      { id: 'ladder', claims: [{ key: 'ladderAccount', sleeves: ['BOND'] }], target },
      ...(alt ? [alt] : []),
    ],
    flows: [],
  }, ACCOUNTS);
}

function ladderState({ ladderBonds = [], cpi = 1.1, spend = 10_000, altGold = 0 } = {}) {
  const ladder = new BrokerageAccount(0, { country: 'US', currency: USD, rebalanceExcluded: true });
  ladder.holdings = ladderBonds;
  ladder.balance = ladderBonds.reduce((s, h) => s + h.marketValue, 0);
  const alt = new BrokerageAccount(altGold, { country: 'US', currency: USD, rebalanceExcluded: true });
  alt.holdings = altGold > 0 ? [new Holding({ id: 'g', allocation: ALLOCATION.GOLD, marketValue: altGold, costBasis: altGold, purchaseDate: D(2026), rateKey: 'GOLD' })] : [];
  const broker = new BrokerageAccount(1_000_000, { country: 'US', currency: USD });
  broker.holdings = [new Holding({ id: 'eq', allocation: ALLOCATION.EQUITY, marketValue: 1_000_000, costBasis: 500_000, purchaseDate: D(2010), rateKey: 'EQUITY_US' })];
  return {
    usStockAccount: broker, ladderAccount: ladder, altAccount: alt,
    monthlyExpenses: spend, effectiveExchangeRates: { USD_AUD: 1 },
    cpiAccumulator: { US: cpi, AU: 1.3 },
    people: { p1: { birthDate: D(1978) } },
  };
}

test('TGT-RA-1: a REAL_AMOUNT target is value × the CPI level, and ignores the spend line', () => {
  const graph = ladderGraph();
  for (const spend of [5_000, 20_000]) {
    const state = ladderState({ cpi: 1.1, spend });
    const m = allPoolMetrics(state, graph, poolContext(state));
    assert.ok(Math.abs(m.ladder.target - 440_000) < 1e-6, `target at spend ${spend}`);
  }
  // priceIndex picks the AU level instead.
  const au = ladderGraph({ target: { mode: 'REAL_AMOUNT', value: 400_000, priceIndex: 'AU' } });
  const state = ladderState();
  assert.ok(Math.abs(allPoolMetrics(state, au, poolContext(state)).ladder.target - 520_000) < 1e-6);
  // A hand-built context with no levels reads sim-start money.
  assert.equal(allPoolMetrics(state, graph, { annualSpend: 120_000, bookBase: 0 }).ladder.target, 400_000);
});

test('TGT-RA-2: a REAL_AMOUNT residual counts what the referenced pool holds', () => {
  const graph = ladderGraph({ alt: { id: 'alt', claims: [{ key: 'altAccount', sleeves: ['GOLD'] }],
    target: { mode: 'REAL_AMOUNT', value: 400_000, after: ['ladder'] } } });
  // The ladder holds 300k (its own target is 440k): the residual is 440k − 300k, not 0.
  const state = ladderState({ cpi: 1.1, ladderBonds: [bond('b1', 300_000, D(2029, 0, 15))] });
  const m = allPoolMetrics(state, graph, poolContext(state));
  assert.ok(Math.abs(m.alt.target - 140_000) < 1e-6);
  assert.ok(Math.abs(m.alt.shortfall - 140_000) < 1e-6);
});

test('TGT-RA-3: REAL_AMOUNT validation', () => {
  assert.throws(() => ladderGraph({ target: { mode: 'AMOUNT', value: 1, priceIndex: 'US' } }), /priceIndex applies only/);
  assert.throws(() => ladderGraph({ target: { mode: 'REAL_AMOUNT', value: 1, priceIndex: 'UK' } }), /priceIndex must be/);
  assert.throws(() => ladderGraph({ alt: { id: 'alt', claims: [{ key: 'altAccount', sleeves: ['GOLD'] }],
    target: { mode: 'REAL_AMOUNT', value: 1, after: ['nope'] } } }), /not a pool/);
  assert.throws(() => ladderGraph({ target: { mode: 'REAL_AMOUNT', value: 1, after: ['ladder'] } }), /names itself/);
});

// ── POOL-RY ────────────────────────────────────────────────────────────────────────────────

function yieldFixture({ gate, nominal = 0.045, inflation = 0.02, prior = null, trigger = null } = {}) {
  const graph = normalizeLiquidityGraph({
    pools: [
      { id: 'cash',   spendOrder: 10, claims: [{ key: 'usSavingsAccount' }], target: { mode: 'AMOUNT', value: 200_000 } },
      { id: 'growth', spendOrder: 20, claims: [{ key: 'usStockAccount', sleeves: ['EQUITY'] }] },
    ],
    flows: [{ id: 'g2c', from: 'growth', to: 'cash', gate, ...(trigger ? { trigger } : {}) }],
  }, ACCOUNTS);
  const savings = new CheckingAccount(50_000, { country: 'US', currency: USD });
  const broker  = new BrokerageAccount(1_000_000, { country: 'US', currency: USD, drawdownPriority: 4 });
  broker.holdings = [new Holding({ id: 'eq', allocation: ALLOCATION.EQUITY, marketValue: 1_000_000, costBasis: 500_000, purchaseDate: D(2010), rateKey: 'EQUITY_US' })];
  const state = {
    usSavingsAccount: savings, usStockAccount: broker, monthlyExpenses: 10_000,
    effectiveExchangeRates: { USD_AUD: 1 },
    people: { p1: { birthDate: D(1975) } },
    ...(nominal != null ? { effectiveInterestRates: { FIXED_INCOME_US: nominal } } : {}),
    effectiveInflationRates: { US: inflation },
    ...(prior ? { liquidityPools: prior } : {}),
  };
  return { graph, state, reducer: new PoolFlowReducer({ graph, inflationExpectation: CURRENT }) };
}

const fire = (reducer, state, iso = '2030-01-01') => {
  const out = reducer.reduce(state, { type: 'US_PERIOD_ADVANCE', date: iso }, new Date(iso));
  return { flows: out.next.filter(a => a.type === 'POOL_FLOW_APPLY'), state: out };
};

test('POOL-RY-1: open at or above the threshold, shut below it', () => {
  // real = 4.5% − 2% = 2.5%
  assert.equal(fire(yieldFixture({ gate: { realYieldOver: 0.025 } }).reducer, yieldFixture({ gate: { realYieldOver: 0.025 } }).state).flows.length, 1, 'at the threshold: open');
  const shut = yieldFixture({ gate: { realYieldOver: 0.03 } });
  const out = fire(shut.reducer, shut.state);
  assert.equal(out.flows.length, 0);
  assert.match(out.state.poolRefillPlan.gated[0].reason, /real yield 2\.50% is under 3\.00%/);
});

test('POOL-RY-2: the band latches — shut at T, reopens only at T + b', () => {
  const gate = { realYieldOver: 0.02, reopenBand: 0.005 };
  // Year 1: 1.5% real — shut, latch set.
  let f = yieldFixture({ gate, nominal: 0.035 });
  let out = fire(f.reducer, f.state, '2030-01-01');
  assert.equal(out.flows.length, 0);
  const latch = Object.values(out.state.liquidityPools).flatMap(p => Object.values(p.gateStreaks ?? {}));
  assert.ok(latch.some(paths => paths.gate?.yieldShut === true), 'the latch is persisted with the streak');
  // Year 2: 2.2% real — above T but under T + b: still shut.
  f = yieldFixture({ gate, nominal: 0.042, prior: out.state.liquidityPools });
  out = fire(f.reducer, f.state, '2031-01-01');
  assert.equal(out.flows.length, 0, 'inside the band a latched gate stays shut');
  assert.match(out.state.poolRefillPlan.gated[0].reason, /under 2\.50%/);
  // Year 3: 2.5% real — reopens.
  f = yieldFixture({ gate, nominal: 0.045, prior: out.state.liquidityPools });
  out = fire(f.reducer, f.state, '2032-01-01');
  assert.equal(out.flows.length, 1, 'at T + b it reopens');
  // Year 4: back to 2.2% — no longer latched, so above T is open.
  f = yieldFixture({ gate, nominal: 0.042, prior: out.state.liquidityPools });
  out = fire(f.reducer, f.state, '2033-01-01');
  assert.equal(out.flows.length, 1, 'an open gate with no latch reads plain T');
});

test('POOL-RY-3: no yield model reads as open', () => {
  const f = yieldFixture({ gate: { realYieldOver: 0.03 }, nominal: null });
  assert.equal(fire(f.reducer, f.state).flows.length, 1);
});

test('POOL-RY-4: realYieldOver validation', () => {
  const g = (gate) => normalizeLiquidityGraph({
    pools: [{ id: 'cash', spendOrder: 10, claims: [{ key: 'usSavingsAccount' }], target: { mode: 'AMOUNT', value: 1 } },
            { id: 'growth', spendOrder: 20, claims: [{ key: 'usStockAccount', sleeves: ['EQUITY'] }] }],
    flows: [{ id: 'g2c', from: 'growth', to: 'cash', gate }],
  }, ACCOUNTS);
  const ok = g({ realYieldOver: -0.005, realYieldRateKey: 'FIXED_INCOME_AU', realYieldTenorYears: 5, reopenBand: 0.005 });
  assert.deepEqual(ok.flows[0].gate, { realYieldOver: -0.005, realYieldRateKey: 'FIXED_INCOME_AU', realYieldTenorYears: 5, reopenBand: 0.005 });
  assert.throws(() => g({ reopenBand: 0.005, sourceReturnOver: 0 }), /no realYieldOver/);
  assert.throws(() => g({ realYieldOver: 0.02, realYieldRateKey: 'NOPE' }), /not a rate key/);
  assert.throws(() => g({ realYieldOver: 0.2 }), /within/);
  assert.equal(graphUsesRealYield(ok), true);
  assert.equal(graphUsesRealYield(g({ sourceReturnOver: 0 })), false);
});

test('POOL-RY-5: gate.<id>.threshold moves the threshold; the band stays relative', () => {
  const raw = { pools: [], flows: [{ id: 'f', from: 'a', to: 'b', gate: { id: 'tips', realYieldOver: 0.02, reopenBand: 0.005 } }] };
  const out = applyGateOverridesToGraph(raw, gateOverridesFrom({ 'gate.tips.threshold': 0.015 }));
  assert.deepEqual(out.flows[0].gate, { id: 'tips', realYieldOver: 0.015, reopenBand: 0.005 });
  // A negated branch with the same id moves too.
  const neg = { pools: [], flows: [{ id: 'f', from: 'a', to: 'b', gate: { not: { id: 'tips', realYieldOver: 0.02 } } }] };
  assert.equal(applyGateOverridesToGraph(neg, gateOverridesFrom({ 'gate.tips.threshold': 0.01 })).flows[0].gate.not.realYieldOver, 0.01);
});

test('POOL-RY-6: `not { realYieldOver }` opens exactly when the clause is shut', () => {
  const gate = { not: { realYieldOver: 0.03 } };
  let f = yieldFixture({ gate });                    // 2.5% real: clause shut ⇒ branch open
  assert.equal(fire(f.reducer, f.state).flows.length, 1);
  f = yieldFixture({ gate, nominal: 0.06 });         // 4% real: clause open ⇒ branch shut
  assert.equal(fire(f.reducer, f.state).flows.length, 0);
});

// ── FWD ────────────────────────────────────────────────────────────────────────────────────

const SPEC = normalizeForwardLadder({ years: 5, annualReal: 100_000 });
const JAN_2027 = Date.UTC(2027, 0, 1);

test('FWD-1: the window is the N calendar years after the purchase year', () => {
  const dates = forwardLadderDates(SPEC, JAN_2027).map(ms => new Date(ms).toISOString().slice(0, 10));
  assert.equal(dates.length, 10);
  assert.equal(dates[0], '2028-01-15');
  assert.equal(dates.at(-1), '2032-07-15');
  assert.ok(!dates.some(d => d.startsWith('2027')), 'the current year is never bought');
});

/** The proposal's shape: 2028–31 held (two 50k rungs a year, indexed to level 1.1). */
function heldLadder(level = 1.1, years = [2028, 2029, 2030, 2031]) {
  return years.flatMap(y => [bond(`j${y}`, 50_000 * level, D(y, 0, 15)), bond(`l${y}`, 50_000 * level, D(y, 6, 15))]);
}
const rungDates = (hs) => hs.filter(h => h.id.startsWith('fwd-')).map(h => new Date(h.maturityDate).toISOString().slice(0, 10));
const stateFor = (level = 1.1, extra = {}) => ({
  cpiAccumulator: { US: level }, effectiveInterestRates: { FIXED_INCOME_US: 0.045 },
  effectiveInflationRates: { US: 0.02 }, ...extra,
});

test('FWD-1b: startDate drops the window dates before it', () => {
  const spec = normalizeForwardLadder({ years: 5, annualReal: 100_000, startDate: '2031-01-01' });
  assert.equal(spec.startDate, '2031-01-01');
  const dates = forwardLadderDates(spec, JAN_2027).map(ms => new Date(ms).toISOString().slice(0, 10));
  assert.deepEqual(dates, ['2031-01-15', '2031-07-15', '2032-01-15', '2032-07-15']);
  assert.throws(() => normalizeForwardLadder({ years: 5, annualReal: 1, startDate: 'soon' }), /startDate/);
});

test('FWD-2: steady state buys exactly the far year', () => {
  const { holdings, leftover } = buyForward(heldLadder(), 110_000, SPEC,
    { state: stateFor(), purchaseMs: JAN_2027, inflationExpectation: CURRENT });
  assert.deepEqual(rungDates(holdings), ['2032-01-15', '2032-07-15']);
  assert.equal(leftover, 0);
  const gaps = forwardLadderGaps(holdings, SPEC, { purchaseMs: JAN_2027, priceLevel: 1.1 });
  assert.ok(gaps.every(g => g.gap < 0.01), 'every window date is covered');
});

test('FWD-3: after a pause, nearest gaps first, stopping in date order', () => {
  // Only 2031 is still held: 2028–2030 and 2032 are gaps. 160k buys 2028 Jan/Jul and part of 2029 Jan.
  const { holdings } = buyForward(heldLadder(1.1, [2031]), 160_000, SPEC,
    { state: stateFor(), purchaseMs: JAN_2027, inflationExpectation: CURRENT });
  const bought = holdings.filter(h => h.id.startsWith('fwd-'));
  assert.deepEqual(rungDates(holdings), ['2028-01-15', '2028-07-15', '2029-01-15']);
  assert.equal(bought[0].marketValue, 55_000);
  assert.equal(bought[2].marketValue, 50_000);
});

test('FWD-3c: coveredBy — a date another ladder holds a rung on is not a gap', () => {
  // The other ladder (another account, maybe another currency) holds 2028 Jan and 2029 Jul.
  const other = [bond('o1', 9, new Date(Date.UTC(2028, 0, 15))), bond('o2', 9, new Date(Date.UTC(2029, 6, 15)))];
  const spec = normalizeForwardLadder({ years: 5, annualReal: 100_000, coveredBy: ['otherLadder'] });
  assert.deepEqual(spec.coveredBy, ['otherLadder']);
  const { holdings } = buyForward([], 165_000, spec,
    { state: stateFor(1.1, { otherLadder: { holdings: other } }), purchaseMs: JAN_2027, inflationExpectation: CURRENT });
  assert.deepEqual(rungDates(holdings), ['2028-07-15', '2029-01-15', '2030-01-15']);
  // An emptied rung no longer covers its date.
  const spent = [{ ...other[0], marketValue: 0 }];
  const again = buyForward([], 55_000, spec,
    { state: stateFor(1.1, { otherLadder: { holdings: spent } }), purchaseMs: JAN_2027, inflationExpectation: CURRENT });
  assert.deepEqual(rungDates(again.holdings), ['2028-01-15']);
  assert.throws(() => normalizeForwardLadder({ years: 5, annualReal: 1, coveredBy: 'x' }), /coveredBy/);
});

test('FWD-3d: capacity — what the gaps can hold, net of another ladder\'s dates', () => {
  // Held 2028–2031 (8 dates × 55k at level 1.1): only 2032 is open, 2 × 55k.
  const spec = normalizeForwardLadder({ years: 5, annualReal: 100_000, coveredBy: ['otherLadder'] });
  const st = stateFor(1.1, { lad: { forwardLadder: spec, holdings: heldLadder(1.1) }, otherLadder: { holdings: [] } });
  assert.equal(forwardLadderCapacity(st, 'lad', JAN_2027), 110_000);
  st.otherLadder.holdings = [bond('o', 9, new Date(Date.UTC(2032, 6, 15)))];
  assert.equal(forwardLadderCapacity(st, 'lad', JAN_2027), 55_000, 'the other ladder holds 2032 Jul');
  assert.equal(forwardLadderCapacity(st, 'plain', JAN_2027), Infinity, 'not a forward ladder: uncapped');
});

test('FWD-4: rungs are par lots at their own tenor real yield, no roll', () => {
  const { holdings } = buyForward(heldLadder(), 110_000, SPEC,
    { state: stateFor(), purchaseMs: JAN_2027, inflationExpectation: CURRENT, acquisitionPriceLevel: 1.3 });
  const r = holdings.find(h => h.id.startsWith('fwd-'));
  assert.equal(r.marketValue, 55_000, 'real share 50k × CPI level 1.1');
  assert.equal(r.costBasis, 55_000);
  assert.equal(r.faceValue, 55_000);
  assert.equal(r.inflationLinked, true);
  assert.equal(r.rollAtMaturity, false);
  assert.equal(r.tipsCouponMode, 'MARKET');
  assert.ok(Math.abs(r.couponRate - 0.025) < 1e-12, 'nominal 4.5% less expected 2%');
  assert.equal(r.acquisitionPriceLevel, 1.3);
  const nominal = buyForward(heldLadder(), 110_000, normalizeForwardLadder({ years: 5, annualReal: 100_000, inflationLinked: false }),
    { state: stateFor(), purchaseMs: JAN_2027 }).holdings.find(h => h.id.startsWith('fwd-'));
  assert.equal(nominal.inflationLinked, false);
  assert.ok(Math.abs(nominal.couponRate - 0.045) < 1e-12, 'a nominal rung takes the nominal curve');
});

test('FWD-3b: a held date is topped up only past the floor; an empty one always', () => {
  // 2029 Jan held 3% short (inside the 5% floor), 2029 Jul held 10% short, 2030 Jan empty.
  const held = [...heldLadder(1.1, [2028]), bond('a', 55_000 * 0.97, D(2029, 0, 15)), bond('b', 55_000 * 0.9, D(2029, 6, 15)),
    ...heldLadder(1.1, [2031, 2032]), bond('c', 55_000, D(2030, 6, 15))];
  const { holdings } = buyForward(held, 100_000, SPEC, { state: stateFor(), purchaseMs: JAN_2027, inflationExpectation: CURRENT });
  assert.deepEqual(rungDates(holdings), ['2029-07-15', '2030-01-15']);
  assert.ok(Math.abs(holdings.find(h => h.id.startsWith('fwd-')).marketValue - 5_500) < 0.01);
});

test('FWD-3e (#895): a held rung counts what it pays at maturity, not its price', () => {
  // The date wants 55k at level 1.1. Each lot is $50k face on a 1.1 index ratio: 55k indexed principal.
  const held = (marketValue, extra = {}) => ({ ...bond('h', 50_000, D(2029, 0, 15)),
    ...unitiseBond({ faceValue: 50_000, marketValue, inflationLinked: true }), marketValue, cpiIndexRatio: 1.1, ...extra });
  const at = (lot) => forwardLadderGaps([lot], SPEC, { purchaseMs: JAN_2027, priceLevel: 1.1 })
    .find(g => g.maturityMs === Date.UTC(2029, 0, 15));
  assert.deepEqual([at(held(48_000)).held, at(held(48_000)).gap], [55_000, 0], 'a discount bond is not short');
  assert.deepEqual([at(held(62_000)).held, at(held(62_000)).gap], [55_000, 0], 'nor a premium one full beyond its principal');
  // The mirror image: a premium price hid a real gap.
  const small = { ...held(55_000), ...unitiseBond({ faceValue: 40_000, marketValue: 55_000, inflationLinked: true }), cpiIndexRatio: 1.1 };
  assert.deepEqual([at(small).held, Math.round(at(small).gap)], [44_000, 11_000]);
  // A nominal rung pays its face; a drained one nothing.
  assert.equal(at(bond('n', 30_000, D(2029, 0, 15), { inflationLinked: false })).held, 30_000);
  assert.equal(at(held(0)).held, 0);
});

test('FWD-3f (#895): an authored index ratio survives promotion; without one it is read off the price', () => {
  const tips = { ...bond('t', 91_000, D(2033, 0, 15)), faceValue: 90_000, inflationLinked: true };
  assert.equal(indexedRedemptionValue(promoteToUnitised({ ...tips, cpiIndexRatio: 1.1 })), 99_000);
  assert.equal(indexedRedemptionValue(promoteToUnitised(tips)), 91_000);
});

test('FWD-5: an over-funded purchase returns the leftover', () => {
  const { holdings, leftover } = buyForward(heldLadder(), 150_000, SPEC,
    { state: stateFor(), purchaseMs: JAN_2027, inflationExpectation: CURRENT });
  assert.deepEqual(rungDates(holdings), ['2032-01-15', '2032-07-15']);
  assert.equal(leftover, 40_000);
});

test('FWD-6: normalizeForwardLadder', () => {
  assert.deepEqual(SPEC, { years: 5, annualReal: 100_000, paymentDates: ['01-15', '07-15'], priceIndex: 'US', minTopUp: 0.05,
    inflationLinked: true, rateKey: 'FIXED_INCOME_US', taxExemption: 'state' });
  const au = normalizeForwardLadder({ years: 3, annualReal: 1, paymentDates: ['11-21'] }, { country: 'AU' });
  assert.equal(au.priceIndex, 'AU');
  assert.equal(au.rateKey, 'FIXED_INCOME_AU');
  assert.equal(au.taxExemption, 'none');
  for (const bad of [{ years: 0, annualReal: 1 }, { years: 2.5, annualReal: 1 }, { years: 3, annualReal: 0 },
    { years: 3, annualReal: 1, paymentDates: ['13-01'] }, { years: 3, annualReal: 1, paymentDates: ['01-15', '01-15'] },
    { years: 3, annualReal: 1, priceIndex: 'UK' }, { years: 3, annualReal: 1, rateKey: 'NOPE' },
    { years: 3, annualReal: 1, minTopUp: 1 }]) {
    assert.throws(() => normalizeForwardLadder(bad), /forwardLadder/, JSON.stringify(bad));
  }
});

test('FWD-7: a pool purchase into a forward-ladder account buys rungs; leftover lands as cash', () => {
  const svc = new AccountService();
  const ladder = new BrokerageAccount(0, { country: 'US', currency: USD, rebalanceExcluded: true });
  ladder.stateKey = 'ladderAccount';
  ladder.holdings = heldLadder();
  ladder.balance = 440_000;
  ladder.forwardLadder = SPEC;
  svc._creditTarget(ladder, 150_000, new Date(JAN_2027), { allocation: ALLOCATION.BOND, inflationExpectation: CURRENT }, 1, stateFor());
  assert.deepEqual(rungDates(ladder.holdings), ['2032-01-15', '2032-07-15']);
  const cash = ladder.holdings.filter(h => h.allocation === ALLOCATION.CASH).reduce((s, h) => s + h.marketValue, 0);
  assert.equal(cash, 40_000);
  assert.equal(ladder.balance, 590_000);
  // A plain BOND purchase into an account WITHOUT a forward ladder is unchanged (a fund lot).
  const plain = new BrokerageAccount(0, { country: 'US', currency: USD });
  plain.holdings = [];
  svc._creditTarget(plain, 10_000, new Date(JAN_2027), ALLOCATION.BOND, 1, stateFor());
  assert.equal(plain.holdings.length, 1);
  assert.equal(plain.holdings[0].maturityDate ?? null, null);
});

// ── REB-HOLD ───────────────────────────────────────────────────────────────────────────────

test('REB-HOLD: a pool of hold-only accounts does not set the rebalancer mix', () => {
  const graph = ladderGraph();
  const state = ladderState({ cpi: 1.1 });
  state.liquidityPools = allPoolMetrics(state, graph, poolContext(state));
  const reb = new RebalanceToTargetReducer({ accounts: [{ stateKey: 'usStockAccount', role: 'US_STOCK' }] });
  reb._poolGraphOf = () => graph;
  const mix = reb._resolvePoolTarget(state, 1_000_000, { EQUITY: 1 }, null, new Set(['usStockAccount']));
  assert.ok(mix == null || !(mix.BOND > 0), `no BOND weight from the ladder pool, got ${JSON.stringify(mix)}`);
});

// ── FWD-E2E ────────────────────────────────────────────────────────────────────────────────

import { loadScenarioSim } from '../helpers/scenario-harness.js';

/** A full sim: a hold-only forward-ladder account refilled once a year from equity, gated on T. */
function ladderSim(T) {
  const A = 10_000, N = 3;
  const graph = { pools: [
    { id: 'ladderCash', spendOrder: 1, claims: [{ key: 'ladderAccount', sleeves: ['CASH'] }] },
    { id: 'ladder', claims: [{ key: 'ladderAccount', sleeves: ['BOND'] }], target: { mode: 'REAL_AMOUNT', value: (N + 1) * A } },
    { id: 'growth', spendOrder: 20, claims: [{ key: 'usStockAccount', sleeves: ['EQUITY'] }] },
  ], flows: [{ id: 'g2l', from: 'growth', to: 'ladder', cadence: 'ANNUAL', amount: { toTarget: true },
    gate: { id: 'tips', realYieldOver: T } }] };
  const { sim } = loadScenarioSim({
    params: { behavioralStrategies: ['LIQUIDITY_POOLS'], liquidityGraph: graph },
    mutateCfg: (cfg) => {
      const src = cfg.accounts.find(a => a.stateKey === 'usStockAccount');
      const cash = { ...structuredClone(src.holdings[0]), id: 'lc', allocation: 'CASH', marketValue: 0, costBasis: 0, rateKey: null, label: 'cash' };
      cfg.accounts.push({ ...structuredClone(src), stateKey: 'ladderAccount', name: 'Ladder', balance: 0, contributionBasis: 0,
        drawdownPriority: 1, rebalanceExcluded: true, reinvestDividends: false,
        forwardLadder: { years: N, annualReal: A }, holdings: [cash] });
    },
    simStart: '2027-01-01', simEnd: '2032-01-01', telemetry: 'off',
  });
  return sim;
}
const ladderBonds = (sim) => (sim.state.ladderAccount.holdings ?? []).filter(h => h.allocation === 'BOND');
const iso = (h) => new Date(h.maturityDate).toISOString().slice(0, 10);

test('FWD-E2E-1: an open gate rolls the window forward a year at a time, and rungs mature to cash', () => {
  const sim = ladderSim(-0.05);
  sim.stepTo(new Date('2028-01-02'));
  assert.ok(ladderBonds(sim).some(h => iso(h) === '2028-01-15'), 'the first refill bought the nearest year');
  sim.stepTo(new Date('2028-01-16'));
  assert.ok(!ladderBonds(sim).some(h => iso(h) === '2028-01-15'), 'the 15 Jan rung matured on its date');
  sim.stepTo(new Date('2031-01-02'));
  const dates = [...new Set(ladderBonds(sim).filter(h => h.marketValue > 1).map(iso))].sort();
  assert.deepEqual(dates, ['2031-01-15', '2031-07-15', '2032-01-15', '2032-07-15',
    '2033-01-15', '2033-07-15', '2034-01-15', '2034-07-15']);
  for (const h of ladderBonds(sim)) {
    assert.equal(h.rollAtMaturity, false);
    assert.equal(h.inflationLinked, true);
  }
  // Every live date holds about its real share (5k) grown by US CPI since the start — and no
  // date holds a pile of slivers (the minTopUp floor).
  const level = sim.state.cpiAccumulator?.US ?? 1;
  for (const d of dates) {
    const lots = ladderBonds(sim).filter(h => iso(h) === d);
    assert.ok(lots.length <= 2, `${d} has ${lots.length} lots`);
    const held = lots.reduce((s, h) => s + h.marketValue, 0);
    assert.ok(Math.abs(held / (5_000 * level) - 1) < 0.06, `${d} holds ${held.toFixed(0)} vs ${(5_000 * level).toFixed(0)}`);
  }
});

test('FWD-E2E-2: a shut real-yield gate buys no rungs at all', () => {
  const sim = ladderSim(0.09);
  sim.stepTo(new Date('2031-01-02'));
  assert.equal(ladderBonds(sim).length, 0);
  assert.ok((sim.state.poolRefillPlan?.gated ?? []).some(g => /real yield/.test(g.reason ?? '')), 'the non-event is recorded');
});

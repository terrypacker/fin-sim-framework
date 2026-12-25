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
 * hold-to-maturity.test.mjs — the holding-level `holdToMaturity` flag (#886).
 *
 * A dated bond flagged hold-to-maturity is outside the rebalancer's book, the bond ladder's
 * rebuild and every sale until it matures; the redeemed cash is ordinary cash. HTM-1..4 are
 * the pieces; HTM-5 is the effect through the full load path, because a record field nobody
 * projects into state is silently inert.
 */

import { test } from 'node:test';
import assert   from 'node:assert/strict';

import { Holding }            from '../../src/finance/holdings/holding.js';
import { ALLOCATION }         from '../../src/finance/holdings/allocation.js';
import { isHeldToMaturity, bookHoldings } from '../../src/finance/holdings/holding-utils.js';
import { consumeHoldings }    from '../../src/finance/holdings/holdings-fifo.js';
import { BondLadderReducer }  from '../../src/finance/behavioral/bond-ladder-reducer.js';
import { RebalanceToTargetReducer, ALLOCATION_LOCATION } from '../../src/finance/behavioral/rebalance-to-target-reducer.js';
import { PoolFlowReducer }    from '../../src/finance/pools/pool-flow-reducer.js';
import { RATE_KEYS }          from '../../src/finance/economic-regimes/rate-keys.js';
import { ACCOUNT_ROLES }      from '../../src/finance/state/account-roles.js';
import { loadScenarioSim }    from '../helpers/scenario-harness.js';

const MAT = '2027-07-15T00:00:00.000Z';
const held   = (mv, extra = {}) => ({ id: 'htm', allocation: ALLOCATION.BOND, marketValue: mv, costBasis: mv,
  maturityDate: MAT, faceValue: mv, holdToMaturity: true, ...extra });
const equity = (mv, id = 'eq') => ({ id, allocation: ALLOCATION.EQUITY, marketValue: mv, costBasis: mv / 2 });
const fund   = (mv, id = 'bf') => ({ id, allocation: ALLOCATION.BOND, marketValue: mv, costBasis: mv });

test('HTM-1: the predicate needs the flag, a BOND and a maturity date; unset writes no key', () => {
  assert.equal(isHeldToMaturity(held(100)), true);
  assert.equal(isHeldToMaturity(held(100, { maturityDate: null })), false, 'an undated fund is not held');
  assert.equal(isHeldToMaturity(held(100, { allocation: ALLOCATION.CASH })), false, 'redeemed cash is not held');
  assert.equal(isHeldToMaturity(fund(100)), false);

  const plain = new Holding({ allocation: ALLOCATION.BOND, marketValue: 100 }).toJSON();
  assert.ok(!('holdToMaturity' in plain), 'unset ⇒ absent, so saved scenarios and fixtures are unchanged');
  const back = Holding.fromJSON(new Holding({ allocation: ALLOCATION.BOND, marketValue: 100, maturityDate: MAT,
    holdToMaturity: true }).toJSON());
  assert.equal(back.holdToMaturity, true, 'survives the round trip');

  const hs = [equity(50), fund(10)];
  assert.equal(bookHoldings(hs), hs, 'nothing held ⇒ the same array, no allocation');
  assert.deepEqual(bookHoldings([...hs, held(40)]).map(h => h.id), ['eq', 'bf']);
});

test('HTM-2: consumeHoldings never sells a held bond, and hands it back unchanged', () => {
  const lot = held(40);
  const r = consumeHoldings([fund(10), lot, equity(50)], 100);
  assert.equal(r.consumed, 60, 'only the other 60 can be sold');
  assert.equal(r.newHoldings.length, 1);
  assert.equal(r.newHoldings[0], lot, 'the held lot is returned as it was');
});

test('HTM-3: the bond ladder neither rebuilds nor absorbs a held bond', () => {
  const reducer = new BondLadderReducer({ stateKey: 'acct', country: 'US', targetRungs: 5 });
  const lot = held(40_000);
  const account = { role: 'us-stock', country: 'US', balance: 150_000, holdings: [equity(60_000), fund(50_000), lot] };
  const state = { effectiveInterestRates: { [RATE_KEYS.FIXED_INCOME_US]: 0.05 },
    currentPeriods: { US: { startMs: Date.UTC(2027, 0, 1) } }, acct: account };
  const next = reducer.reduce(state, { type: 'US_PERIOD_ADVANCE' }).acct;
  assert.ok(next.holdings.includes(lot), 'the held bond is untouched');
  const rungs = next.holdings.filter(h => h.allocation === ALLOCATION.BOND && h !== lot);
  assert.equal(rungs.length, 5, 'the ladder is built from the fund alone');
  assert.equal(+rungs.reduce((s, h) => s + h.faceValue, 0).toFixed(2), 50_000);
});

const RUN = { simStart: '2026-01-01', simEnd: '2028-06-01' };
const PARAMS = {
  behavioralStrategies: ['TARGET_ALLOCATION'],
  rebalanceTargetAllocation: { EQUITY: 0.9, BOND: 0.1, CASH: 0, GOLD: 0 },
  rebalanceDriftBandTaxable: 0.02, rebalanceDriftBandSheltered: 0.02,
};
const BOND = { id: 'short-tips', allocation: 'BOND', marketValue: 50_000, costBasis: 50_000, faceValue: 50_000,
  maturityDate: MAT, rateKey: 'FIXED_INCOME_US', couponRate: 0.03, taxExemption: 'state', purchaseDate: '2025-12-01T00:00:00.000Z' };

function run(flag, stepTo, params = PARAMS) {
  let key = null;
  const { sim } = loadScenarioSim({ ...RUN, stepTo, params, mutateCfg: (cfg) => {
    const a = (cfg.accounts ?? []).find(x => x.role === ACCOUNT_ROLES.US_STOCK);
    key = a.stateKey;
    a.holdings = [...a.holdings, { ...BOND, ...(flag ? { holdToMaturity: true } : {}) }];
    a.balance += BOND.marketValue;
  } });
  return { sim, key, lot: sim.state[key].holdings.find(h => h.id === BOND.id) };
}

test('HTM-4: through the full load path, a held bond survives the rebalance and redeems to plain cash', () => {
  const control = run(false, '2027-07-01');
  assert.ok(!control.lot || control.lot.marketValue < BOND.marketValue - 1,
    'control: a 90/10 target sells the unflagged bond at the 1 Jan rebalance');

  const before = run(true, '2027-07-01');
  assert.equal(before.lot?.allocation, ALLOCATION.BOND, 'the flag reaches state and the bond is still held');
  assert.equal(before.lot.holdToMaturity, true);
  assert.ok(before.lot.marketValue >= BOND.marketValue - 1, 'nothing was sold from it');

  // Without a rebalancer the redeemed cash stays put, so the redemption itself is visible.
  const after = run(true, '2027-07-20', {});
  assert.equal(after.lot?.allocation, ALLOCATION.CASH, 'it redeems on its maturity date');
  assert.ok(!('holdToMaturity' in after.lot), 'and the cash carries no flag');
  assert.ok(!after.sim.unreducedActionTypes.has('BOND_REDEEMED_TO_CASH'),
    'with no rebalancer the redemption record is still reduced, not dropped');
});

test('HTM-5 (#889): the redeemed cash is reinvested on its maturity date, not at the next period start', () => {
  const before = run(true, '2027-07-14');
  assert.equal(before.lot?.allocation, ALLOCATION.BOND, 'still held the day before');

  const { sim, key, lot } = run(true, '2027-07-16');
  assert.ok(!lot || lot.marketValue < 1, 'the proceeds were invested on 15 Jul, not left for 1 Jan 2028');
  const acct = sim.state[key];
  const cash = acct.holdings.filter(h => h.allocation === ALLOCATION.CASH).reduce((s, h) => s + h.marketValue, 0);
  assert.ok(cash / acct.balance < 0.02, `the account is back inside its band (cash ${cash.toFixed(0)})`);
});

test('HTM-6 (#889): a maturity rebalances only the accounts its cash landed in, and never a hold-only one', () => {
  const reducer = new RebalanceToTargetReducer({
    accounts: [{ stateKey: 'a', role: ACCOUNT_ROLES.US_STOCK }, { stateKey: 'b', role: ACCOUNT_ROLES.US_STOCK },
      { stateKey: 'h', role: ACCOUNT_ROLES.US_STOCK }],
    targetAllocation: { EQUITY: 0.9, BOND: 0.1, CASH: 0, GOLD: 0 },
    driftBandTaxable: 0.02, locationMode: ALLOCATION_LOCATION.PER_ACCOUNT,
  });
  const drifted = () => ({ role: ACCOUNT_ROLES.US_STOCK, balance: 100,
    holdings: [equity(50), { id: 'c', allocation: ALLOCATION.CASH, marketValue: 50, costBasis: 50 }] });
  const state = { currentPeriods: { US: { startMs: Date.UTC(2027, 0, 1) } },
    a: drifted(), b: drifted(), h: { ...drifted(), rebalanceExcluded: true } };

  const period = reducer.reduce(state, { type: 'US_PERIOD_ADVANCE' });
  assert.deepEqual(period.next.map(x => x.stateKey).sort(), ['a', 'b'], 'the period advance trades every drifted account');

  const day = reducer.reduce(state, { type: 'BOND_REDEEMED_TO_CASH', stateKeys: ['b'] }, new Date(MAT));
  assert.deepEqual(day.next.map(x => x.stateKey), ['b'], 'the maturity trades only the account it paid into');
  assert.equal(day.a, state.a, 'the other account is not even re-stamped');

  const held = reducer.reduce(state, { type: 'BOND_REDEEMED_TO_CASH', stateKeys: ['h'] }, new Date(MAT));
  assert.ok(!(held.next ?? []).length, 'a hold-only account keeps its maturity cash');
});

test('HTM-7 (#894): a maturity before the first period advance trades to the pool targets, not the allocWeight mix', () => {
  // The allocWeight mix says 50/50; the graph's pools (CASH and BOND, each targeted at 0) say
  // all equity. A class no pool claims would still take the mix's split (the residual rule).
  const pool = (id, cls, order, extra = {}) => ({ id, spendOrder: order, claims: [{ key: 'a', sleeves: [cls] }], ...extra });
  const zero = { target: { mode: 'AMOUNT', value: 0 } };
  const graph = { pools: [pool('cash', ALLOCATION.CASH, 10, zero), pool('buffer', ALLOCATION.BOND, 20, zero),
    pool('growth', ALLOCATION.EQUITY, 30)], flows: [] };
  const flows = new PoolFlowReducer({ graph });
  const rebalancer = new RebalanceToTargetReducer({
    accounts: [{ stateKey: 'a', role: ACCOUNT_ROLES.US_STOCK }],
    targetAllocation: { EQUITY: 0.5, BOND: 0.5, CASH: 0, GOLD: 0 },
    driftBandTaxable: 0.02, locationMode: ALLOCATION_LOCATION.PER_ACCOUNT, poolGraph: graph,
  });
  assert.ok(flows.priority < rebalancer.priority, 'the targets are resolved before the rebalancer reads them');
  const before = () => ({ currentPeriods: { US: { startMs: Date.UTC(2026, 0, 1) } }, monthlyExpenses: 1,
    a: { role: ACCOUNT_ROLES.US_STOCK, balance: 100,
      holdings: [equity(70), { id: 'c', allocation: ALLOCATION.CASH, marketValue: 30, costBasis: 30 }] } });
  const matured = { type: 'BOND_REDEEMED_TO_CASH', stateKeys: ['a'] };

  const opened = flows.reduce(before(), matured, new Date(MAT));
  assert.equal(opened.liquidityPools.cash.target, 0);
  assert.equal(opened.liquidityPools.cash.balance, 30, 'the matured cash is counted');
  assert.equal(opened.next.length, 0, 'no flow runs');

  const legs = rebalancer.reduce(opened, matured, new Date(MAT)).next
    .find(x => x.type === 'REBALANCE_TO_TARGET_APPLY')?.legs ?? [];
  const leg = (c) => legs.find(l => l.allocation === c)?.delta ?? 0;
  assert.equal(leg(ALLOCATION.EQUITY), 30, `the cash goes to equity (legs ${JSON.stringify(legs)})`);
  assert.equal(leg(ALLOCATION.BOND), 0, 'never toward the 50% BOND slider');

  // A maturity that finds a cube leaves it alone.
  const held = opened.liquidityPools;
  assert.equal(flows.reduce({ ...opened }, matured, new Date(MAT)).liquidityPools, held);
});

test('HTM-8 (#894): the opening targets are not an observed period, and a shut gate still vetoes', () => {
  const graph = {
    pools: [
      { id: 'buffer', spendOrder: 10, claims: [{ key: 'a', sleeves: [ALLOCATION.BOND] }], target: { mode: 'AMOUNT', value: 50 } },
      { id: 'growth', spendOrder: 20, claims: [{ key: 'a', sleeves: [ALLOCATION.EQUITY] }] },
    ],
    flows: [{ id: 'g2b', from: 'growth', to: 'buffer', priority: 10, executor: 'REBALANCE', cadence: 'PERIOD',
      trigger: null, amount: { toTarget: true }, gate: { sourceReturnOver: 0, notBefore: '2028-06-01' } }],
  };
  const flows = new PoolFlowReducer({ graph });
  const world = (mv) => ({ monthlyExpenses: 1, effectiveGrowthRates: { [RATE_KEYS.EQUITY_US]: -0.2 },
    a: { role: ACCOUNT_ROLES.US_STOCK, balance: mv, holdings: [{ ...equity(mv), rateKey: RATE_KEYS.EQUITY_US }] } });
  const opened = flows.reduce(world(100), { type: 'BOND_REDEEMED_TO_CASH', stateKeys: ['a'] }, new Date(MAT));
  assert.deepEqual(opened.poolRefillPlan.vetoed, ['growth'], 'the shut gate still protects its source');
  assert.equal(opened.liquidityPools.growth.marketReturn, null, 'no market reading is taken');

  // The first advance decides, and stamps, exactly what it would have with no opening cube:
  // not a 20% fall "last year", and not a drawdown from the opening balance.
  const advance = (extra) => flows.reduce({ ...world(80), ...extra },
    { type: 'US_PERIOD_ADVANCE', date: '2028-01-01T00:00:00.000Z' }, new Date('2028-01-01'));
  const pick = ({ liquidityPools, poolRefillPlan }) => ({ liquidityPools, poolRefillPlan });
  assert.deepEqual(pick(advance({ liquidityPools: opened.liquidityPools })), pick(advance({})));
});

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
import { RebalanceToTargetReducer, ALLOCATION_LOCATION, REBALANCE_TO_TARGET_DEFERRED, REBALANCE_DEFERRED_REASON } from '../../src/finance/behavioral/rebalance-to-target-reducer.js';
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

test('HTM-7 (#894): before the first period advance a graph has no pool targets, so a maturity defers', () => {
  // The allocWeight mix says 50/50; the graph's pools (CASH and BOND, each targeted at 0) say
  // all equity. A class no pool claims would still take the mix's split (the residual rule).
  const pool = (id, cls, order) => ({ id, spendOrder: order, target: { mode: 'AMOUNT', value: 0 },
    claims: [{ key: 'a', sleeves: [cls] }] });
  const graph = { pools: [pool('cash', ALLOCATION.CASH, 10), pool('buffer', ALLOCATION.BOND, 20)], flows: [] };
  const reducer = new RebalanceToTargetReducer({
    accounts: [{ stateKey: 'a', role: ACCOUNT_ROLES.US_STOCK }],
    targetAllocation: { EQUITY: 0.5, BOND: 0.5, CASH: 0, GOLD: 0 },
    driftBandTaxable: 0.02, locationMode: ALLOCATION_LOCATION.PER_ACCOUNT, poolGraph: graph,
  });
  const a = { role: ACCOUNT_ROLES.US_STOCK, balance: 100,
    holdings: [equity(70), { id: 'c', allocation: ALLOCATION.CASH, marketValue: 30, costBasis: 30 }] };
  const before = { currentPeriods: { US: { startMs: Date.UTC(2027, 0, 1) } }, a };

  const day = reducer.reduce(before, { type: 'BOND_REDEEMED_TO_CASH', stateKeys: ['a'] }, new Date(MAT));
  assert.deepEqual(day.next, [{ type: REBALANCE_TO_TARGET_DEFERRED, stateKeys: ['a'],
    reason: REBALANCE_DEFERRED_REASON.NO_POOL_TARGETS }], 'no trade toward the allocWeight mix; the deferral is recorded');
  assert.equal(day.a, a, 'the account is untouched');

  // Once a period advance has stamped the cube, the same maturity trades to the pool target.
  const after = { ...before, liquidityPools: { cash: { target: 0 }, buffer: { target: 0 } } };
  const traded = reducer.reduce(after, { type: 'BOND_REDEEMED_TO_CASH', stateKeys: ['a'] }, new Date(MAT));
  const legs = traded.next.find(x => x.type === 'REBALANCE_TO_TARGET_APPLY')?.legs ?? [];
  const leg = (c) => legs.find(l => l.allocation === c)?.delta ?? 0;
  assert.ok(leg(ALLOCATION.EQUITY) > 29 && Math.abs(leg(ALLOCATION.BOND)) < 1e-9,
    `with targets it invests the cash in equity, never toward BOND (legs ${JSON.stringify(legs)})`);
});

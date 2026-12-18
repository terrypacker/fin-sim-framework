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
 * spending-percent-of-wealth.test.mjs — design 96, the PERCENT_OF_WEALTH spending strategy.
 *
 * POW-1  wealth basis presets equal the metrics they name.
 * POW-2  class filter: the full list equals the unfiltered basis; dropping a class drops its value;
 *        drift spreads over the account's classes; an unclassifiable value throws (Q1).
 * POW-3  level, not delta: the same wealth twice gives the same level; only discretionary moves.
 * POW-4  slice 'both' splits the level by the discretionary share.
 * POW-5  the start gate: nothing changes before the start date.
 * POW-6  the residence gate: the other country's advance does nothing.
 * POW-7  VPW: rate = 1 / annuityDue(r, endAge − age); 100% in the final year.
 * POW-8  each limiter alone: smoothing, ceiling, floor %, real floor.
 * POW-9  composition: PERCENT_OF_WEALTH with another level setter is rejected at load.
 * POW-10 registry wiring and the snapshot's state-schema types.
 * POW-11 end to end, slice 'both', no floor, zero returns: it never runs out (§9).
 * POW-12 an AUD base: wealth is reported in AUD; the spend is unchanged (#877).
 */

import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';

import { PercentOfWealthSpendingReducer, vpwRate } from '../../src/finance/spending/strategies/percent-of-wealth-spending-reducer.js';
import { annuityDueFactor } from '../../src/finance/spending/strategies/amortized-spending-reducer.js';
import { computeWealthBasis, WEALTH_BASIS } from '../../src/finance/spending/wealth-basis.js';
import { computeNetLiquidity } from '../../src/finance/derived-metrics/net-liquidity.js';
import { computeNetWorth } from '../../src/finance/derived-metrics/net-worth.js';
import { computeGuardrailPortfolioValue } from '../../src/finance/spending/guardrail-portfolio-value.js';
import { SPENDING_STRATEGY_REGISTRY, spendingStrategyConflicts } from '../../src/finance/spending/spending-strategy-registry.js';
import { StateSchemaRegistry } from '../../src/finance/services/state-schema-registry.js';
import { ServiceRegistry } from '../../src/services/service-registry.js';
import { ScenarioLoader }  from '../../src/scenarios/scenario-loader.js';
import { BaseScenario }    from '../../src/index.js';

const NOW = new Date(Date.UTC(2030, 0, 1));
const close = (a, b, tol = 1e-6) => assert.ok(Math.abs(a - b) <= tol * Math.max(1, Math.abs(b)), `${a} vs ${b}`);

const USD = { code: 'USD', symbol: '$' };
function makeState({ stock = 900_000, bond = 300_000, ira = 0, essential = 3000, discretionary = 3000, people = null } = {}) {
  return {
    expenses: { essential, discretionary },
    monthlyExpenses: essential + discretionary,
    people: people ?? { primary: { birthDate: '1965-01-01T00:00:00.000Z', residency: 'US' } },
    usBrokerage: { stateKey: 'usBrokerage', balance: stock + bond, currency: USD, drawdownPriority: 1,
      holdings: [{ id: 'h1', allocation: 'EQUITY', marketValue: stock, costBasis: stock },
                 { id: 'h2', allocation: 'BOND',   marketValue: bond,  costBasis: bond }] },
    ira: { stateKey: 'ira', balance: ira, currency: USD, drawdownPriority: 2, minimumAge: 59.5, ownerId: 'primary' },
    house: { stateKey: 'house', kind: 'real-property', value: 500_000, mortgageBalance: 0, currency: USD },
  };
}
const reducer = (o = {}) => new PercentOfWealthSpendingReducer({ rate: 0.04, ...o });
const run = (r, s, date = NOW, type = 'US_PERIOD_ADVANCE') => r.reduce(s, { type }, date);

test('POW-1: the presets are the metrics they name', () => {
  const s = makeState({ ira: 200_000 });
  assert.equal(computeWealthBasis(s, { basis: 'NET_LIQUIDITY', date: NOW }), computeNetLiquidity(s, NOW));
  assert.equal(computeWealthBasis(s, { basis: 'DRAWDOWN_POOL' }), computeGuardrailPortfolioValue(s));
  assert.equal(computeWealthBasis(s, { basis: 'NET_WORTH' }), computeNetWorth(s));
  // The IRA owner is 65 in 2030: reachable. At 50 it is not, but still in the drawdown pool.
  const young = makeState({ ira: 200_000, people: { primary: { birthDate: '1980-01-01T00:00:00.000Z' } } });
  close(computeWealthBasis(young, { basis: 'DRAWDOWN_POOL' }) - computeWealthBasis(young, { basis: 'NET_LIQUIDITY', date: NOW }), 200_000);
});

test('POW-2: class filter', () => {
  const s = makeState();
  const all = ['EQUITY', 'BOND', 'CASH', 'GOLD'];
  close(computeWealthBasis(s, { classes: all, date: NOW }), computeWealthBasis(s, { date: NOW }));
  close(computeWealthBasis(s, { classes: ['EQUITY'], date: NOW }), 900_000);
  // Drift: the balance is 120k above the holdings; it spreads 3:1 like the holdings.
  const drift = makeState(); drift.usBrokerage.balance = 1_320_000;
  close(computeWealthBasis(drift, { classes: ['EQUITY'], date: NOW }), 990_000);
  // NET_WORTH filtered to REAL_ESTATE counts only the house.
  close(computeWealthBasis(s, { basis: 'NET_WORTH', classes: ['REAL_ESTATE'] }), 500_000);
  // An account with no holdings and no allocation cannot be classified: Q1 says throw.
  const bad = makeState(); bad.mystery = { stateKey: 'mystery', balance: 10, currency: USD, drawdownPriority: 3 };
  assert.throws(() => computeWealthBasis(bad, { classes: ['EQUITY'], date: NOW }), /"mystery" holds value the model cannot classify/);
  assert.doesNotThrow(() => computeWealthBasis(bad, { date: NOW }));
});

test('POW-3: a level, not a delta; only discretionary moves', () => {
  const out = run(reducer(), makeState());
  close(out.percentOfWealth.targetMonthly, 0.04 * 1_200_000 / 12);   // 4000
  assert.equal(out.expenses.essential, 3000);
  close(out.expenses.discretionary, 1000);
  close(out.monthlyExpenses, 4000);
  out.expenses = { essential: 3000, discretionary: 9999 };
  const again = run(reducer(), out, new Date(Date.UTC(2031, 0, 1)));
  close(again.monthlyExpenses, 4000);
  // Below the essential slice, discretionary floors at zero.
  const poor = run(reducer(), makeState({ stock: 300_000, bond: 0 }));
  assert.equal(poor.expenses.discretionary, 0);
  assert.equal(poor.monthlyExpenses, 3000);
});

test('POW-4: slice both splits the level by the discretionary share', () => {
  const out = run(reducer({ slice: 'both', discretionaryShare: 0.25 }), makeState({ stock: 300_000, bond: 0 }));
  close(out.monthlyExpenses, 1000);
  close(out.expenses.essential, 750);
  close(out.expenses.discretionary, 250);
});

test('POW-5/6: the start gate and the residence gate', () => {
  // State is mutated in place (design 137), so each run gets its own.
  assert.equal(run(reducer({ startDate: '2031-01-01' }), makeState()).monthlyExpenses, 6000);
  close(run(reducer({ startDate: '2030-01-01' }), makeState()).monthlyExpenses, 4000);
  assert.equal(run(reducer(), makeState(), NOW, 'AU_PERIOD_ADVANCE').monthlyExpenses, 6000);
});

test('POW-7: VPW', () => {
  close(vpwRate(70, { realReturn: 0.04, endAge: 100 }), 1 / annuityDueFactor(0.04, 30));
  close(vpwRate(99, { endAge: 100 }), 1);
  close(vpwRate(105, { endAge: 100 }), 1);
  assert.ok(vpwRate(80) > vpwRate(70));
  const out = run(reducer({ rateMode: 'VPW', vpwRealReturn: 0.04, vpwEndAge: 100 }), makeState());
  assert.equal(out.percentOfWealth.age, 65);
  close(out.percentOfWealth.targetMonthly, 1_200_000 / annuityDueFactor(0.04, 35) / 12);
});

test('POW-8: each limiter alone', () => {
  // Last year 5000 at price level 1; this year the price level is 1.02, so re-priced = 5100.
  const base = () => ({ ...makeState(), inflationAccumulator: { US: 1.02, RESIDENCE: 1.02 },
    percentOfWealth: { targetMonthly: 5000, priceLevel: 1 } });
  const raw = 4000;
  close(run(reducer({ smoothing: 0.7 }), base()).percentOfWealth.targetMonthly, 0.7 * 5100 + 0.3 * raw);
  close(run(reducer({ floorPct: 0.1 }), base()).percentOfWealth.targetMonthly, 5100 * 0.9);
  close(run(reducer({ ceilingPct: 0.05 }), base()).percentOfWealth.targetMonthly, raw);
  const rich = { ...base(), percentOfWealth: { targetMonthly: 3000, priceLevel: 1 } };
  close(run(reducer({ ceilingPct: 0.05 }), rich).percentOfWealth.targetMonthly, 3060 * 1.05);
  close(run(reducer({ realFloor: 4500 }), base()).percentOfWealth.targetMonthly, 4500 * 1.02);
  close(run(reducer(), base()).percentOfWealth.targetMonthly, raw);
});

test('POW-9: composition rules', () => {
  assert.deepEqual(spendingStrategyConflicts(['FIXED', 'PERCENT_OF_WEALTH', 'AGE_BANDED', 'REGIME_AWARE']), []);
  assert.deepEqual(spendingStrategyConflicts(['GUARDRAIL', 'AMORTIZED']), []);
  for (const other of ['GUARDRAIL', 'EXPLICIT_BANDS', 'AMORTIZED']) {
    const msgs = spendingStrategyConflicts(['PERCENT_OF_WEALTH', other]);
    assert.equal(msgs.length, 1);
    assert.match(msgs[0], new RegExp(`PERCENT_OF_WEALTH and ${other}`));
  }
});

test('POW-10: registry wiring and schema types', () => {
  const [r] = SPENDING_STRATEGY_REGISTRY.PERCENT_OF_WEALTH.reducers({ people: [], parameters: {
    wealthSpendRate: 0.035, wealthSpendBasis: 'NET_WORTH', wealthSpendClasses: [], wealthSpendStart: '2035-01-01',
    wealthSpendSlice: 'both', discretionarySharePct: 0.4, monthlyExpensesCurrency: 'USD' } });
  assert.ok(r instanceof PercentOfWealthSpendingReducer);
  assert.equal(r.rate, 0.035);
  assert.equal(r.basis, 'NET_WORTH');
  assert.equal(r.classes, null, 'an empty list is no filter');
  assert.equal(r.startMs, Date.UTC(2035, 0, 1));
  assert.equal(r.discretionaryShare, 0.4);
  const snap = run(reducer({ rateMode: 'VPW' }), makeState()).percentOfWealth;
  const reg = new StateSchemaRegistry();
  for (const [k, v] of Object.entries(snap)) {
    if (typeof v !== 'number') continue;
    assert.notEqual(reg.resolve(`percentOfWealth.${k}`).kind, 'unknown', `percentOfWealth.${k} is untyped`);
  }
  for (const k of ['rawMonthly', 'targetMonthly', 'monthly']) {
    assert.equal(reg.resolve(`percentOfWealth.${k}`).currencyCode, reg.resolve('monthlyExpenses').currencyCode, k);
  }
});

// ── end to end ──────────────────────────────────────────────────────────────────────────────
beforeEach(() => ServiceRegistry.resetAll());

function config(parameters) {
  return {
    toolsets: ['US_RETIREMENT', 'AU_RETIREMENT', 'US_AU_CROSS_BORDER'],
    simStart: '2020-01-01', simEnd: '2040-01-01',
    parameters: {
      monthlyExpenses: 6000, discretionarySharePct: 0.5, inflationRate: 0, auInflationRate: 0,
      usSavingsInterestRate: 0, auSavingsInterestRate: 0, exchangeRateUsdToAud: 1.55, intlTransferFeeUsd: 15,
      ...parameters,
    },
    persons: [{ __type: 'Person', id: 'primary', name: 'Primary', birthDate: '1960-01-01',
      citizen: ['US'], lifeExpectancy: 95, monthlyWage: 0, retirementDate: '2019-01-01', socialSecurityMonthly: 0 }],
    accounts: [
      { __type: 'SavingsAccount', id: 'us-savings', name: 'US Savings', role: 'us-savings', stateKey: 'usSavingsAccount',
        initialValue: 600_000, ownershipType: 'sole', ownerId: 'primary', minimumBalance: 0, country: 'US',
        currency: { code: 'USD', symbol: '$' }, drawdownPriority: 1 },
      { __type: 'SavingsAccount', id: 'au-savings', name: 'AU Savings', role: 'au-savings', stateKey: 'auSavingsAccount',
        initialValue: 0, ownershipType: 'sole', ownerId: 'primary', minimumBalance: 0, country: 'AU',
        currency: { code: 'AUD', symbol: '$' } },
    ],
  };
}
function loadScenario(cfg) {
  const services = ServiceRegistry.getInstance();
  const scenario = new BaseScenario({
    context: services.simulationContext, simStart: new Date(cfg.simStart), simEnd: new Date(cfg.simEnd),
  });
  scenario.buildSim();
  new ScenarioLoader().load(structuredClone(cfg), services);
  return scenario.sim;
}

test('POW-11: slice both, no floor, zero returns: spends 10% a year and never runs out', () => {
  const sim = loadScenario(config({ spendingStrategy: ['PERCENT_OF_WEALTH'], wealthSpendRate: 0.10, wealthSpendSlice: 'both' }));
  sim.stepTo(new Date('2021-02-01'));
  const p = sim.state.percentOfWealth;
  assert.ok(p, 'the rule ran');
  close(p.targetMonthly, 0.10 * p.wealth / 12, 1e-9);
  sim.stepTo(new Date('2039-12-31'));
  assert.ok(sim.state.usSavingsAccount.balance > 50_000, `left: ${sim.state.usSavingsAccount.balance}`);
  assert.ok(!sim.state.scenarioFailed, 'never ran out');
});

test('POW-9b: the loader rejects PERCENT_OF_WEALTH with GUARDRAIL', () => {
  assert.throws(() => loadScenario(config({ spendingStrategy: ['PERCENT_OF_WEALTH', 'GUARDRAIL'] })),
    /PERCENT_OF_WEALTH and GUARDRAIL/);
});

test('POW-12: an AUD base reports wealth in AUD and spends the same (#877)', () => {
  const fx = { effectiveExchangeRates: { USD_AUD: 1.5 } };
  for (const basis of Object.values(WEALTH_BASIS)) {
    const usd = run(reducer({ basis }), { ...makeState(), ...fx });
    const aud = run(reducer({ basis, baseCurrency: 'AUD' }), { ...makeState(), ...fx });
    assert.equal(aud.monthlyExpenses, usd.monthlyExpenses, basis);
    assert.ok(Math.abs(aud.percentOfWealth.wealth - usd.percentOfWealth.wealth * 1.5) < 1e-6, basis);
  }
});

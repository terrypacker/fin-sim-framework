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
 * starting-rates.test.mjs — design 141 §5: bond yields and cash that start away from their
 * long-run level and revert to it.
 *
 *   - no start, or a start equal to the level ⇒ no plan, and the run is byte-identical;
 *   - the deviation decays as e^(−k·t) at the yield curve's reversion speed;
 *   - e2e: the fixed-income level starts at today's rate and decays home, per-account bond
 *     keys follow, prime moves the linked cash accounts, and the stochastic curve and the
 *     inflation link stack on top;
 *   - the reducer resets with the effective map, so it never accumulates.
 */

import { test, describe } from 'node:test';
import assert             from 'node:assert/strict';

import {
  startingRatesPlan, startingDeviationsAt, applyStartingDeviations, StartingRatesReducer,
} from '../../src/finance/economic-regimes/starting-rates.js';
import { RATE_KEYS }       from '../../src/finance/economic-regimes/rate-keys.js';
import { loadScenarioSim, NO_STARTING_RATES } from '../helpers/scenario-harness.js';

const FI = RATE_KEYS.FIXED_INCOME_US, PRIME = RATE_KEYS.PRIME_US;
const START = new Date(Date.UTC(2027, 0, 1));
const close = (a, b, msg, eps = 1e-12) => assert.ok(Math.abs(a - b) < eps, `${msg}: ${a} vs ${b}`);

describe('startingRatesPlan', () => {
  const base = { [FI]: 0.04, [PRIME]: 0.045 };

  const NONE = { usFixedIncomeStartRate: null, auFixedIncomeStartRate: null, usPrimeStartRate: null, auPrimeStartRate: null };

  test('every start null, or equal to its level, makes no plan', () => {
    assert.equal(startingRatesPlan(NONE, base, START), null);
    assert.equal(startingRatesPlan({ ...NONE, usFixedIncomeStartRate: 0.04 }, base, START), null);
  });

  test('an unset start defaults to today\'s rate', () => {
    const plan = startingRatesPlan({}, base, START);
    close(plan.dev[FI], 0.0492 - 0.04, 'US 5-year');
    close(plan.dev[PRIME], 0.03875 - 0.045, 'Fed funds midpoint');
  });

  test('a start makes a deviation of start − level, decaying at the reversion speed', () => {
    const plan = startingRatesPlan({ ...NONE, usFixedIncomeStartRate: 0.05, usPrimeStartRate: 0.035 }, base, START);
    close(plan.dev[FI], 0.01, 'FI');
    close(plan.dev[PRIME], -0.01, 'prime');
    assert.equal(plan.speed, 0.3);
    close(startingDeviationsAt(plan, START.getTime())[FI], 0.01, 't = 0');
    close(startingDeviationsAt(plan, Date.UTC(2031, 0, 1))[FI], 0.01 * Math.exp(-0.3 * 4), 't = 4 years');
    const fast = startingRatesPlan({ ...NONE, usFixedIncomeStartRate: 0.05, yieldCurveReversionSpeed: 1 }, base, START);
    close(startingDeviationsAt(fast, Date.UTC(2031, 0, 1))[FI], 0.01 * Math.exp(-4), 'speed 1, four years (1461 days)');
  });

  test('a level the plan does not seed has nothing to start from', () => {
    assert.equal(startingRatesPlan({ ...NONE, auFixedIncomeStartRate: 0.05 }, base, START), null);
  });

  test('per-account fixed-income keys follow the level; other keys do not', () => {
    const eff = { [FI]: 0.04, [`${FI}::bonds`]: 0.042, [PRIME]: 0.045 };
    const out = applyStartingDeviations(eff, { [FI]: 0.01 });
    close(out[FI], 0.05, 'level');
    close(out[`${FI}::bonds`], 0.052, 'per-account');
    assert.equal(out[PRIME], 0.045);
  });

  test('the reducer adds to the effective map it is given, so a reset map never accumulates', () => {
    const plan = startingRatesPlan({ ...NONE, usFixedIncomeStartRate: 0.05 }, base, START);
    const r = new StartingRatesReducer();
    const s = { startingRates: plan, effectiveInterestRates: { ...base } };
    const once = r.reduce(s, { type: 'US_PERIOD_ADVANCE' }, START).effectiveInterestRates;
    close(once[FI], 0.05, 'once');
    assert.equal(r.reduce({ effectiveInterestRates: base }, { type: 'US_PERIOD_ADVANCE' }, START).effectiveInterestRates, base,
      'no plan ⇒ untouched');
  });
});

describe('e2e', () => {
  const END = '2040-01-01';
  // Every start off unless a test sets it, so each test isolates one rate.
  const NONE = { usFixedIncomeStartRate: null, auFixedIncomeStartRate: null, usPrimeStartRate: null, auPrimeStartRate: null };
  const run = (params, stepTo = END) => loadScenarioSim({
    telemetry: 'off', simStart: START, simEnd: new Date(END), stepTo, params: { ...NONE, ...params },
  }).sim.state;

  test('a start equal to its level leaves the whole state as with no start', () => {
    const lv = { fixedIncomeInterestRate: 0.04, usPrimeRate: 0.045 };
    assert.equal(JSON.stringify(run({ ...lv, usFixedIncomeStartRate: 0.04, usPrimeStartRate: 0.045 })), JSON.stringify(run(lv)));
    assert.ok(!('startingRates' in run({}, '2027-06-01')));
  });

  test('by default a plan starts at today\'s rates', () => {
    // The harness pins every start off; drop the pins so the defaults apply.
    const s = loadScenarioSim({
      telemetry: 'off', simStart: START, simEnd: new Date(END), stepTo: '2027-02-01',
      mutateCfg: c => { for (const k of Object.keys(NO_STARTING_RATES)) delete c.parameters[k]; },
    }).sim.state;
    assert.ok(s.startingRates, 'the default plan has a starting-rates plan');
    close(s.effectiveInterestRates[FI], 0.0492, 'US 5-year today', 1e-12);
    close(s.effectiveInterestRates[PRIME], 0.03875, 'Fed funds today', 1e-12);
  });

  test('the fixed-income level starts at today\'s rate and decays home at the reversion speed', () => {
    const p = { fixedIncomeInterestRate: 0.04, usFixedIncomeStartRate: 0.05 };
    close(run(p, '2027-02-01').effectiveInterestRates[FI], 0.05, 'year 1');
    // The last advance before mid-2031 is 1 Jan 2031: four years in.
    close(run(p, '2031-06-01').effectiveInterestRates[FI], 0.04 + 0.01 * Math.exp(-1.2), '2031', 1e-9);
    assert.equal(run(p, '2031-06-01').baseInterestRates[FI], 0.04, 'base stays the long-run level');
  });

  test('prime starts at today\'s rate, and every prime-linked cash account moves with it', () => {
    const p = { usPrimeRate: 0.045, usPrimeStartRate: 0.055 };
    const flat = run({ usPrimeRate: 0.045 }, '2027-02-01').effectiveInterestRates;
    const moved = run(p, '2027-02-01').effectiveInterestRates;
    close(moved[PRIME], 0.055, 'prime');
    const linked = Object.keys(flat).filter(k => k.startsWith(`${RATE_KEYS.SAVINGS_US}::`));
    assert.ok(linked.length > 0, 'the default plan has prime-linked US cash');
    for (const k of linked) close(moved[k] - flat[k], 0.01, k, 1e-9);
  });

  test('the stochastic curve stacks on top: effective = level + decayed start + the walk', () => {
    const p = { fixedIncomeInterestRate: 0.04, usFixedIncomeStartRate: 0.05, yieldCurveStochastic: true, randomSeed: 3 };
    const s = run(p, '2031-06-01');
    close(s.effectiveInterestRates[FI] - s.yieldCurveLevelDev.US, 0.04 + 0.01 * Math.exp(-1.2), 'level + start', 1e-9);
    assert.notEqual(s.yieldCurveLevelDev.US, 0, 'the walk is drawing');
  });
});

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
 * evt-fx-long-run.test.mjs — USD/AUD starts at today's rate and moves to a long run
 * (design 141 §7, phase 4).
 *
 * FXL-1  fxLongRunPlan: the log gap ln(L/S) at fxReversionSpeed; none for a null long run,
 *        one equal to the start, or no start date; a non-positive long run throws
 * FXL-2  the shift is 0 at the start and ln(L/S)·(1 − e^(−k·t)) after, tending to the gap
 * FXL-3  NONE process, PPP off: the rate opens at S and, after each period advance, is
 *        exactly S·exp(shift) at that advance's date
 * FXL-4  a null long run, or one equal to the start, leaves no fxLongRun state and a state
 *        byte-identical to each other's: the rate never leaves S
 * FXL-5  PPP on with an inflation gap: the shift multiplies the PPP-scaled anchor
 * FXL-6  MEAN_REVERTING: the walk (fxDeviation) is identical with and without the long run,
 *        and the rate is anchor × exp(deviation + shift)
 * FXL-7  the long run is ECONOMIC_REGIMES': a cross-border plan without it has none
 * FXL-8  Monte Carlo draws the long run, not today's rate; the defaults are the sourced ones
 * FXL-9  the overlay's expected move e: the basket-scaled change in the shift since the mark,
 *        for ex-AU equity only (gold is a USD price)
 * FXL-10 a move equal to the expected one leaves an unhedged ex-AU lot on its AUD total; a
 *        hedged lot earns the local total plus carry; a surprise still reaches the unhedged lot
 * FXL-11 without a long run the overlay is design 120's formula, to the bit
 * FXL-12 the default long run is the mean of the J.P. Morgan and BlackRock back-outs
 *        (scripts/lab/fx-long-run.mjs), each meeting its forecaster at its horizon
 */

import { test, beforeEach } from 'node:test';
import assert   from 'node:assert/strict';

import { ServiceRegistry } from '../../src/services/service-registry.js';
import { ScenarioLoader }  from '../../src/scenarios/scenario-loader.js';
import { BaseScenario }    from '../../src/index.js';
import { fxLongRunPlan, fxLongRunShiftAt, fxLongRunOf,
         DEFAULT_USD_AUD_RATE, DEFAULT_FX_LONG_RUN_USD_AUD } from '../../src/finance/fx/fx-long-run.js';
import { INTL_RETIREMENT_DEFAULTS } from '../../src/scenarios/intl-retirement-scenario.js';
import { DEFAULT_MC_VARIABLE_CONFIGS } from '../../src/finance/monte-carlo/intl-retirement-mc-config.js';
import { NO_STARTING_RATES } from '../helpers/scenario-harness.js';
import { currencyOverlay, fxMoveFor, expectedFxMoveFor, FX_EXPOSURE_BY_MARKET } from '../../src/finance/holdings/currency-overlay.js';
import { RATE_KEYS } from '../../src/finance/economic-regimes/rate-keys.js';
import { fxLongRunFit } from '../../scripts/lib/fx-long-run-fit.mjs';

beforeEach(() => ServiceRegistry.resetAll());

const YEAR_MS = 365.25 * 24 * 3600 * 1000;
const START   = Date.UTC(2026, 0, 1);

function loadScenario(config) {
  const services = ServiceRegistry.getInstance();
  const scenario = new BaseScenario({
    context:  services.simulationContext,
    simStart: new Date(config.simStart),
    simEnd:   new Date(config.simEnd),
  });
  scenario.buildSim();
  new ScenarioLoader().load(structuredClone(config), services);
  return scenario.sim;
}

function makeConfig({ longRun, us = 0.03, au = 0.03, ppp = false, model = 'NONE', regimes = true, extra = {} } = {}) {
  return {
    toolsets: ['US_RETIREMENT', 'AU_RETIREMENT', 'US_AU_CROSS_BORDER', ...(regimes ? ['ECONOMIC_REGIMES'] : [])],
    simStart: '2026-01-01',
    simEnd:   '2034-01-01',
    parameters: {
      ...NO_STARTING_RATES,
      monthlyExpenses: 0, inflationRate: us, auInflationRate: au,
      usSavingsInterestRate: 0, auSavingsInterestRate: 0,
      exchangeRateUsdToAud: 1.52, intlTransferFeeUsd: 15,
      fxProcessModel: model, fxPurchasingPowerParity: ppp,
      ...(longRun === undefined ? {} : { fxLongRunRateUsdAud: longRun }),
      ...extra,
    },
    persons: [{
      __type: 'Person', id: 'primary', name: 'Primary', birthDate: '1966-01-01',
      citizen: ['US', 'AU'], lifeExpectancy: 90, monthlyWage: 0,
      retirementDate: '2025-01-01', socialSecurityMonthly: 0,
    }],
    accounts: [
      {
        __type: 'SavingsAccount', id: 'us-savings', name: 'US Savings',
        role: 'us-savings', stateKey: 'usSavingsAccount',
        initialValue: 10000, ownershipType: 'sole', ownerId: 'primary',
        minimumBalance: 0, country: 'US', currency: { code: 'USD', symbol: '$' },
      },
      {
        __type: 'SavingsAccount', id: 'au-savings', name: 'AU Savings',
        role: 'au-savings', stateKey: 'auSavingsAccount',
        initialValue: 0, ownershipType: 'sole', ownerId: 'primary',
        minimumBalance: 0, country: 'AU', currency: { code: 'AUD', symbol: '$' },
      },
    ],
  };
}

/** Step month by month to the end; record each month's rate and the FX state. */
function walk(sim, months = 90) {
  const out = [];
  for (let m = 1; m <= months; m++) {
    const at = Date.UTC(2026, m, 1);
    sim.stepTo(new Date(at));
    const s = sim.state;
    out.push({ m, at, rate: s.effectiveExchangeRates?.USD_AUD, anchor: s.fxAnchorRates?.USD_AUD,
      dev: s.fxDeviation?.USD_AUD, idx: s.fxPppIndex?.USD_AUD });
  }
  return out;
}

test('FXL-1: the plan is the log gap at the FX reversion speed, or nothing', () => {
  const base = { USD_AUD: 1.52 };
  const plan = fxLongRunPlan({ fxLongRunRateUsdAud: 1.38 }, base, START);
  assert.deepEqual(plan, { startMs: START, speed: 0.114, gap: { USD_AUD: Math.log(1.38 / 1.52) } });
  assert.equal(fxLongRunPlan({ fxLongRunRateUsdAud: 1.38, fxReversionSpeed: 0.2 }, base, START).speed, 0.2);
  // An absent key takes the sourced default; an explicit null means none.
  assert.equal(fxLongRunOf({}), DEFAULT_FX_LONG_RUN_USD_AUD);
  assert.equal(fxLongRunPlan({}, base, START).gap.USD_AUD, Math.log(DEFAULT_FX_LONG_RUN_USD_AUD / 1.52));
  assert.equal(fxLongRunPlan({ fxLongRunRateUsdAud: null }, base, START), null);
  assert.equal(fxLongRunPlan({ fxLongRunRateUsdAud: 1.52 }, base, START), null);
  assert.equal(fxLongRunPlan({ fxLongRunRateUsdAud: 1.38 }, base, null), null);
  assert.equal(fxLongRunPlan({ fxLongRunRateUsdAud: 1.38 }, {}, START), null);
  assert.throws(() => fxLongRunPlan({ fxLongRunRateUsdAud: 0 }, base, START), /positive/);
});

test('FXL-2: the shift is 0 at the start and closes the gap at e^(−k·t)', () => {
  const plan = fxLongRunPlan({ fxLongRunRateUsdAud: 1.38 }, { USD_AUD: 1.52 }, START);
  const g = Math.log(1.38 / 1.52);
  assert.ok(fxLongRunShiftAt(plan, START).USD_AUD === 0);   // −0 for a falling rate: exp(−0) is 1
  assert.ok(fxLongRunShiftAt(plan, START - YEAR_MS).USD_AUD === 0, 'before the start: no shift');
  for (const t of [1, 6.08, 10, 30]) {
    const s = fxLongRunShiftAt(plan, START + t * YEAR_MS).USD_AUD;
    assert.ok(Math.abs(s - g * (1 - Math.exp(-0.114 * t))) < 1e-15, `t=${t}`);
  }
  // The half-life the description quotes: ln 2 / 0.114 ≈ 6.08 years.
  const half = fxLongRunShiftAt(plan, START + (Math.LN2 / 0.114) * YEAR_MS).USD_AUD;
  assert.ok(Math.abs(half / g - 0.5) < 1e-12);
});

test('FXL-3: under NONE the rate opens at today\'s and moves by exactly the shift', () => {
  const sim = loadScenario(makeConfig({ longRun: 1.38 }));
  assert.equal(sim.state.effectiveExchangeRates.USD_AUD, 1.52, 'opens at today\'s rate');
  assert.equal(sim.state.baseExchangeRates.USD_AUD, 1.52, 'the base-year unit stays today\'s rate');
  const plan = sim.state.fxLongRun;
  assert.ok(plan, 'fxLongRun state seeded');
  const path = walk(sim);
  let checked = 0;
  for (const p of path) {
    // Compositions happen on the period advances (1 Jan, 1 Jul); the month after reads it.
    const d = new Date(p.at);
    if (d.getUTCMonth() !== 1 && d.getUTCMonth() !== 7) continue;
    const advance = Date.UTC(d.getUTCFullYear(), d.getUTCMonth() - 1, 1);
    const want = 1.52 * Math.exp(fxLongRunShiftAt(plan, advance).USD_AUD);
    assert.ok(Math.abs(p.rate - want) < 1e-12, `month ${p.m}: ${p.rate} vs ${want}`);
    checked++;
  }
  assert.ok(checked >= 14);
  assert.ok(path.at(-1).rate < 1.45 && path.at(-1).rate > 1.38, `after ~7.5 years: ${path.at(-1).rate}`);
});

test('FXL-4: a null long run, or one equal to the start, is the plan without one', () => {
  const runs = [null, 1.52].map((longRun) => {
    ServiceRegistry.resetAll();
    const sim = loadScenario(makeConfig({ longRun }));
    assert.equal('fxLongRun' in sim.state, false, `long run ${longRun}: no state`);
    const path = walk(sim);
    for (const p of path) assert.equal(p.rate, 1.52, `long run ${longRun}, month ${p.m}`);
    return JSON.stringify(sim.state);
  });
  assert.equal(runs[0], runs[1]);
});

test('FXL-5: with PPP the shift multiplies the parity-scaled anchor', () => {
  const sim  = loadScenario(makeConfig({ longRun: 1.38, us: 0.03, au: 0.05, ppp: true }));
  const plan = sim.state.fxLongRun;
  const path = walk(sim);
  let checked = 0;
  for (const p of path) {
    if (new Date(p.at).getUTCMonth() !== 7 || p.idx == null) continue;   // the month after 1 Jul
    const advance = p.at - (new Date(p.at).getUTCDate() - 1) * 864e5 - 31 * 864e5;
    const want = p.anchor * Math.exp(fxLongRunShiftAt(plan, advance).USD_AUD);
    assert.ok(Math.abs(p.anchor - 1.52 * p.idx) < 1e-12, 'the anchor carries PPP, not the shift');
    assert.ok(Math.abs(p.rate - want) < 1e-12, `month ${p.m}`);
    checked++;
  }
  assert.ok(checked >= 5);
});

test('FXL-6: the stochastic walk is untouched; the shift adds in the exponent', () => {
  const runs = [null, 1.38].map((longRun) => {
    ServiceRegistry.resetAll();
    return walk(loadScenario(makeConfig({ longRun, model: 'MEAN_REVERTING', extra: { randomSeed: 7 } })));
  });
  const [off, on] = runs;
  assert.ok(off.some(p => p.dev !== 0), 'the walk moved');
  for (let i = 0; i < off.length; i++) {
    assert.equal(on[i].dev, off[i].dev, `month ${on[i].m}: same deviation`);
    assert.equal(on[i].anchor, off[i].anchor, `month ${on[i].m}: same anchor`);
  }
  assert.ok(on.at(-1).rate < off.at(-1).rate, 'the long run pulls the rate down');
});

test('FXL-7: without ECONOMIC_REGIMES there is no long run', () => {
  const sim = loadScenario(makeConfig({ longRun: 1.38, regimes: false }));
  assert.equal('fxLongRun' in sim.state, false);
  for (const p of walk(sim, 30)) assert.equal(p.rate, 1.52);
});

test('FXL-8: Monte Carlo draws the long run; the defaults are the sourced ones', () => {
  assert.equal(DEFAULT_USD_AUD_RATE, 1.52);
  assert.equal(DEFAULT_FX_LONG_RUN_USD_AUD, 1.38);
  assert.equal(INTL_RETIREMENT_DEFAULTS.exchangeRateUsdToAud, DEFAULT_USD_AUD_RATE);
  assert.equal(INTL_RETIREMENT_DEFAULTS.fxLongRunRateUsdAud, DEFAULT_FX_LONG_RUN_USD_AUD);
  const keys = DEFAULT_MC_VARIABLE_CONFIGS.map(v => v.paramKey);
  assert.ok(!keys.includes('exchangeRateUsdToAud'), 'today\'s rate is not drawn');
  const row = DEFAULT_MC_VARIABLE_CONFIGS.find(v => v.paramKey === 'fxLongRunRateUsdAud');
  assert.ok(row?.enabled, 'the long run is drawn');
  assert.equal(row.mean, DEFAULT_FX_LONG_RUN_USD_AUD);
  assert.equal(row.stdDev, 0.15);
});

// ── The currency overlay nets the expected move out of the ex-AU total (design 141 §7) ──

const EX_AU = FX_EXPOSURE_BY_MARKET[RATE_KEYS.EQUITY_INTL_EX_AU];
const GOLD  = FX_EXPOSURE_BY_MARKET[RATE_KEYS.GOLD];
const AUD_ACCOUNT = { currency: { code: 'AUD' }, role: 'au-brokerage' };

/** A year in which the rate moved by its long-run shift alone: from s0 to s1 in log terms. */
function overlayState(s0, s1, { walk = 0 } = {}) {
  const r0 = 1.52 * Math.exp(s0), r1 = 1.52 * Math.exp(s1 + walk);
  return {
    effectiveExchangeRates: { USD_AUD: r1 },
    fxLongRunShift:         { USD_AUD: s1 },
    effectiveInterestRates: { [RATE_KEYS.PRIME_AU]: 0.0485, [RATE_KEYS.PRIME_US]: 0.03875 },
    hedgeOverlay: { cost: 0.00025, fxMark: { USD_AUD: r0 }, fxShiftMark: { USD_AUD: s0 } },
  };
}

test('FXL-9: e is the basket-scaled change in the shift, for ex-AU equity only', () => {
  const s = overlayState(-0.01, -0.02);
  const e = expectedFxMoveFor(s, EX_AU);
  assert.ok(Math.abs(e - (Math.exp(0.86 * -0.01) - 1)) < 1e-15);
  assert.equal(expectedFxMoveFor(s, GOLD), 0, 'gold is a USD price: its whole move is real');
  assert.equal(expectedFxMoveFor({ ...s, fxLongRunShift: undefined, hedgeOverlay: { fxMark: {} } }, EX_AU), 0);
  assert.equal(expectedFxMoveFor(overlayState(-0.02, -0.02), EX_AU), 0);
});

test('FXL-10: an unhedged lot expects the AUD total; a hedged one the local total plus carry', () => {
  const g = 0.072;
  const s = overlayState(-0.01, -0.02);           // the rate moved by exactly its expected move
  const e = expectedFxMoveFor(s, EX_AU);
  const unhedged = currencyOverlay({ state: s, account: AUD_ACCOUNT, inst: { hedgeRatio: 0 }, rateKey: RATE_KEYS.EQUITY_INTL_EX_AU, g });
  assert.ok(Math.abs(unhedged.delta) < 1e-15, `no double count: Δ ${unhedged.delta}`);
  assert.equal(unhedged.e, e);
  const hedged = currencyOverlay({ state: s, account: AUD_ACCOUNT, inst: { hedgeRatio: 1 }, rateKey: RATE_KEYS.EQUITY_INTL_EX_AU, g });
  const net = (0.0485 - 0.03875) - 0.00025;
  assert.ok(Math.abs((g + hedged.delta) - ((1 + g) / (1 + e) - 1 + net)) < 1e-15, 'local + carry');
  // A surprise on top still reaches the unhedged lot in full.
  const shocked = overlayState(-0.01, -0.02, { walk: 0.05 });
  const u2 = currencyOverlay({ state: shocked, account: AUD_ACCOUNT, inst: { hedgeRatio: 0 }, rateKey: RATE_KEYS.EQUITY_INTL_EX_AU, g });
  const f2 = fxMoveFor(shocked, EX_AU);
  assert.ok(Math.abs((1 + g + u2.delta) - (1 + g) * (1 + f2) / (1 + e)) < 1e-15);
  // Gold keeps the whole move.
  const gold = currencyOverlay({ state: s, account: AUD_ACCOUNT, inst: { hedgeRatio: 0 }, rateKey: RATE_KEYS.GOLD, g });
  assert.equal(gold.delta, fxMoveFor(s, GOLD) * (1 + g));
  assert.equal('e' in gold, false);
});

test('FXL-11: without a long run the overlay is the design 120 formula to the bit', () => {
  const g = 0.072;
  const s = { ...overlayState(0, 0, { walk: 0.03 }) };
  delete s.fxLongRunShift;
  delete s.hedgeOverlay.fxShiftMark;
  for (const h of [0, 0.255, 1]) {
    const o = currencyOverlay({ state: s, account: AUD_ACCOUNT, inst: { hedgeRatio: h }, rateKey: RATE_KEYS.EQUITY_INTL_EX_AU, g });
    const f = fxMoveFor(s, EX_AU);
    const net = (0.0485 - 0.03875) - 0.00025;
    assert.equal(o.delta, (1 - h) * f * (1 + g) + h * (h > 0 ? net : 0));
    assert.equal('e' in o, false);
  }
});

test('FXL-12: the default long run is the mean of the two sourced back-outs', () => {
  const { rows, mean } = fxLongRunFit();
  assert.deepEqual(rows.map(r => Math.round(r.longRun * 100) / 100), [1.33, 1.43]);
  assert.equal(Math.round(mean * 100) / 100, DEFAULT_FX_LONG_RUN_USD_AUD);
  // The back-out inverts the path: the expected rate at each horizon is the forecaster's.
  for (const r of rows) {
    const w = Math.exp(-0.114 * r.years);
    const atHorizon = r.longRun * r.ppp * Math.pow(DEFAULT_USD_AUD_RATE / r.longRun, w);
    assert.ok(Math.abs(atHorizon - r.target) < 1e-12, r.source);
  }
});

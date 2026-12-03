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
 * essential-floor.test.mjs — design 140 phase 2: the essential floor the MC sampler records
 * sits on the SAME axis as the consumption it is compared with.
 *
 * ESS-1 is the pin. For every expense denomination (RESIDENCE / USD / AUD) and either
 * residency, with spot, the anchor and the post-move rebase rate all different, it checks:
 *   essentialRealMonthly(state) === the real consumption that MonthlyExpensesHandler's debit
 *                                   of `expenses.essential` books through AccumulateConsumptionReducer
 * If the handler or the reducer changes how it converts and the floor does not, this fails.
 * ESS-2..4 then check that sampling the floor leaves a run unchanged, and that the floor
 * reaches the yearly series.
 */

import { test } from 'node:test';
import assert   from 'node:assert/strict';

import { MonthlyExpensesHandler } from '../../src/finance/handlers/monthly-expenses-handler.js';
import { AccumulateConsumptionReducer } from '../../src/finance/reducers/accumulate-consumption-reducer.js';
import { essentialRealMonthly } from '../../src/finance/spending/essential-floor.js';
import { loadScenarioSim } from '../helpers/scenario-harness.js';
import { computeNetWorth }  from '../../src/finance/derived-metrics/net-worth.js';
import { createMcSampler, extractYearlyTimeSeries } from '../../src/finance/monte-carlo/mc-sampling.js';

const registry = {
  resolveTransactionAccountKey: (country) => (country === 'AU' ? 'auSav' : 'usSav'),
  getStateKey: () => 'usSav',
};

function stateFor(residency, { rebase = null } = {}) {
  return {
    people: { primary: { residency } },
    usSav: { balance: 1e9, currency: { code: 'USD' }, cashFloor: 0 },
    auSav: { balance: 1e9, currency: { code: 'AUD' }, cashFloor: 0 },
    baseExchangeRates:      { USD_AUD: 1.55 },
    effectiveExchangeRates: { USD_AUD: 1.31 },
    ...(rebase ? { expenseRebaseRates: { USD_AUD: rebase } } : {}),
    inflationAccumulator:   { US: 1.37, AU: 1.62 },
    expenses: { essential: 4_200, discretionary: 1_800 },
    cumulativeConsumption: 0,
  };
}

/** Real consumption booked by one month's debit of `amount` through the real handler and reducer. */
function bookedByHandler(state, expensesCurrency) {
  const h = new MonthlyExpensesHandler({ stateRegistry: registry, expensesCurrency, baseCurrency: 'USD' });
  const debit = h.call({ data: { amount: state.expenses.essential }, state })
    .find(a => a.type === 'EXPENSE_DEBIT');
  const next = new AccumulateConsumptionReducer().reduce(state, { ...debit, realizedAmount: debit.amount });
  return (next.state ?? next).cumulativeConsumption;
}

test('ESS-1: the floor converts exactly as the living debit books, in every mode', () => {
  for (const residency of ['US', 'AU']) {
    for (const mode of ['RESIDENCE', 'USD', 'AUD']) {
      for (const rebase of [null, 1.71]) {
        const state = stateFor(residency, { rebase });
        const want = bookedByHandler(state, mode);
        const got  = essentialRealMonthly(state, { expensesCurrency: mode });
        assert.ok(want > 0);
        assert.ok(Math.abs(got - want) < 1e-9, `${residency}/${mode}/rebase ${rebase}: ${got} vs ${want}`);
      }
    }
  }
});

test('ESS-2: no expense split, no floor', () => {
  assert.equal(essentialRealMonthly({ people: {} }), null);
});

const SIM_START = new Date(Date.UTC(2026, 0, 1));
const SIM_END   = new Date(Date.UTC(2032, 0, 1));
const run = (opts) => loadScenarioSim({ simStart: SIM_START, simEnd: SIM_END, stepTo: SIM_END, telemetry: 'off', ...opts }).sim;

test('ESS-3: sampling the floor does not perturb the run', () => {
  const bare  = run({});
  const with_ = run({ sampler: createMcSampler(), samplerCadence: 'year-boundary' });
  assert.equal(computeNetWorth(with_.state, 'USD'), computeNetWorth(bare.state, 'USD'));
  assert.equal(with_.state.cumulativeConsumption, bare.state.cumulativeConsumption);
});

test('ESS-4: every yearly point carries the floor, below the year\'s spend on a solvent plan', () => {
  const ts = extractYearlyTimeSeries(run({ sampler: createMcSampler(), samplerCadence: 'year-boundary' }));
  let prev = 0;
  for (const p of ts.slice(0, -1)) {
    assert.ok(p.essentialReal > 0, `${p.date.toISOString()}: ${p.essentialReal}`);
    assert.ok(p.consumption - prev >= p.essentialReal * 12 * 0.99, 'a solvent year spends at least its essentials');
    prev = p.consumption;
  }
});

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
 * terminal-shortfall.test.mjs — #819.
 *
 * Under AMORTIZED a shortfall on or after 1 January of the plan's last full year is the rule
 * reaching its target, not a failure. Only AMORTIZED; the cut is design 140's badge cut.
 *
 * TS-1  the cut: 1 Jan of the year before simEnd's, and only for AMORTIZED
 * TS-2  a first shortfall in the final year stamps the date but not scenarioFailed
 * TS-3  a first shortfall before it is still a failure
 * TS-4  the excused deficit is kept apart, and the solvency test leaves it out
 * TS-5  the toolsets seed it for AMORTIZED only; a real AMORTIZED run splits its deficit at the cut
 * TS-6  the MC badge's window ends on the same year
 */

import { test }   from 'node:test';
import assert     from 'node:assert/strict';

import { failureExcusedFrom, finalYearStartMs, isExcusedShortfall }
  from '../../src/finance/spending/terminal-shortfall.js';
import { SetOutOfFundsDateReducer } from '../../src/finance/reducers/set-out-of-funds-date-reducer.js';
import { AccumulateDeficitReducer } from '../../src/finance/reducers/accumulate-deficit-reducer.js';
import { windowedDeficit, infeasibilityOf } from '../../src/finance/optimization/optimization-objectives.js';
import { fullYearWindow } from '../../src/finance/spending-reporting/spending-over-time.js';
import { loadScenarioSim } from '../helpers/scenario-harness.js';

const END = '2041-01-01T00:00:00.000Z';
const CUT = '2040-01-01T00:00:00.000Z';

test('TS-1: the cut is 1 Jan of the last full year, for AMORTIZED only', () => {
  assert.equal(failureExcusedFrom({ spendingStrategy: ['FIXED', 'AMORTIZED'] }, END), CUT);
  assert.equal(failureExcusedFrom({ spendingStrategy: 'AMORTIZED' }, '2041-07-01T00:00:00.000Z'), CUT);
  for (const s of [['GUARDRAIL'], ['REGIME_AWARE'], ['FIXED'], undefined]) {
    assert.equal(failureExcusedFrom({ spendingStrategy: s }, END), null, String(s));
  }
  assert.equal(failureExcusedFrom({ spendingStrategy: ['AMORTIZED'] }, null), null);
});

const set = (state, date) => new SetOutOfFundsDateReducer().reduce(state, { type: 'SET_OUT_OF_FUNDS_DATE', date });
const acc = (state, amount, date) => new AccumulateDeficitReducer().reduce(state, { type: 'ACCUMULATE_DEFICIT', amount }, date);

test('TS-2: a first shortfall in the final year is recorded, not failed', () => {
  const at = new Date('2040-12-31T00:00:00.000Z');
  const s = set({ failureExcusedFrom: CUT, scenarioFailed: false }, at);
  assert.equal(s.outOfFundsDate, at);
  assert.equal(s.scenarioFailed, false);
});

test('TS-3: before the cut, or without AMORTIZED, it is a failure', () => {
  assert.equal(set({ failureExcusedFrom: CUT }, new Date('2039-12-31T00:00:00.000Z')).scenarioFailed, true);
  assert.equal(set({}, new Date('2040-12-31T00:00:00.000Z')).scenarioFailed, true);
});

test('TS-4: the excused deficit is kept apart; solvency leaves it out', () => {
  let s = { failureExcusedFrom: CUT, cumulativeDeficit: 0, deficitMonths: 0 };
  s = acc(s, 100, new Date('2039-06-30T00:00:00.000Z'));
  assert.equal(s.excusedDeficit, undefined, 'nothing excused yet, so no field');
  s = acc(s, 250, new Date('2040-12-31T00:00:00.000Z'));
  assert.equal(s.cumulativeDeficit, 350, 'the fact is unchanged');
  assert.equal(s.deficitMonths, 2);
  assert.equal(s.excusedDeficit, 250);

  // A plan short ONLY in its final year is solvent to the optimizer and MPC…
  const onlyFinal = { cumulativeDeficit: 250, excusedDeficit: 250, scenarioFailed: false };
  assert.equal(windowedDeficit(onlyFinal, null), 0);
  assert.equal(infeasibilityOf(onlyFinal, null), 0);
  // …one short earlier is not, by the unexcused part; and an MPC window subtracts both.
  assert.equal(infeasibilityOf({ ...s, scenarioFailed: true }, null), 100);
  assert.equal(windowedDeficit(s, { state: { cumulativeDeficit: 100, excusedDeficit: 0 } }), 0);
  // No excusedDeficit at all: exactly the old test.
  assert.equal(windowedDeficit({ cumulativeDeficit: 40 }, { state: { cumulativeDeficit: 10 } }), 30);
});

test('TS-5: seeded for AMORTIZED only; a real run splits its deficit at the cut', () => {
  const run = (spendingStrategy) => {
    const w = console.warn; console.warn = () => {};
    try {
      const { sim, cfg } = loadScenarioSim({ telemetry: 'off', params: { spendingStrategy } });
      sim.stepTo(new Date(cfg.simEnd));
      return { s: sim.state, end: cfg.simEnd };
    } finally { console.warn = w; }
  };
  const fixed = run(['FIXED']).s;
  assert.equal('failureExcusedFrom' in fixed, false, 'a plan without AMORTIZED carries no new field');

  const { s, end } = run(['AMORTIZED']);
  const cut = finalYearStartMs(end);
  assert.equal(new Date(s.failureExcusedFrom).getTime(), cut);
  // The default plan first runs short before the cut, so it is still a failure — and the
  // part of its deficit dated in the final year is excused, never more than the whole.
  assert.ok(s.outOfFundsDate && new Date(s.outOfFundsDate).getTime() < cut);
  assert.equal(s.scenarioFailed, true);
  assert.ok(s.excusedDeficit > 0 && s.excusedDeficit < s.cumulativeDeficit);
  assert.equal(isExcusedShortfall(s, new Date(cut)), true);
});

test('TS-6: the MC badge window ends on the same last full year', () => {
  const w = fullYearWindow([2026, 2030, 2040, 2041], '2026-01-01T00:00:00.000Z', END);
  assert.equal(Date.UTC(w.to, 0, 1), finalYearStartMs(END));
});

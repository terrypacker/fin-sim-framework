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
 * Issue #888 — the stochastic market draws start in the run's first year.
 *
 * The equity, property, inflation and yield-curve ticks fire on 31 Dec and each draws the
 * year AHEAD. They used to be scheduled with `startOffset: 1`, so a run starting 30 Oct 2026
 * took its first draw on 31 Dec 2027 (for 2028), and a 1 Jan 2027 start on 31 Dec 2028:
 * one to two years at the anchor on every path. Now each series also fires on the start
 * day, drawing the start year, and every year-keyed stream is keyed by the year a draw
 * covers (`drawYear`).
 */

import { test, describe } from 'node:test';
import assert             from 'node:assert/strict';

import { loadScenarioSim }               from '../helpers/scenario-harness.js';
import { drawYear, drawsCurrentYear }    from '../../src/finance/economic-regimes/draw-year.js';
import { intervalFns }                   from '../../src/simulation-framework/simulation/simulation-adapter.js';

const TICKS = ['EQUITY_RETURN_TICK', 'PROPERTY_RETURN_TICK', 'INFLATION_TICK', 'YIELD_CURVE_TICK'];
const ALL_ON = {
  equityReturnStochastic: true, propertyReturnStochastic: true,
  inflationStochastic: true,    yieldCurveStochastic: true,
};
const day = (y, m, d) => new Date(Date.UTC(y, m - 1, d));
const iso = (d) => new Date(d).toISOString().slice(0, 10);
const DAY_MS = 86_400_000;

const load = (params, simStart, stepTo) => loadScenarioSim({
  telemetry: 'off', params: { ...ALL_ON, ...params },
  simStart: simStart.getTime(), simEnd: Date.UTC(2034, 0, 1),
  ...(stepTo ? { stepTo } : {}),
}).sim;

/** Every queued market tick's date, by type. */
const queuedTicks = (sim) => Object.fromEntries((sim.queue.data ?? [])
  .filter(e => TICKS.includes(e.type)).map(e => [e.type, iso(e.date)]));

describe('drawYear — the year a market draw drives', () => {
  test('a 31 Dec tick draws the next year; any other day draws its own', () => {
    assert.equal(drawYear(day(2026, 12, 31)), 2027);
    assert.equal(drawYear(day(2026, 10, 30)), 2026);
    assert.equal(drawYear(day(2027, 1, 1)),   2027);
    assert.equal(drawsCurrentYear(day(2026, 10, 30)), true);
    assert.equal(drawsCurrentYear(day(2026, 12, 31)), false);
  });

  test('no date is the ordinary year-end tick, so it never goes live early', () => {
    assert.equal(drawsCurrentYear(null), false);
    assert.equal(drawYear(undefined), new Date().getUTCFullYear() + 1);
  });

  test('the year-end recurrence steps to the same year\'s 31 Dec from any earlier day', () => {
    assert.equal(iso(intervalFns['year-end'](day(2026, 10, 30))), '2026-12-31');
    assert.equal(iso(intervalFns['year-end'](day(2027, 1, 1))),   '2027-12-31');
    assert.equal(iso(intervalFns['year-end'](day(2026, 12, 31))), '2027-12-31');
  });
});

describe('the market ticks fire on the start day, then every 31 Dec', () => {
  for (const [label, start, next] of [
    ['an Oct start',  day(2026, 10, 30), '2026-12-31'],
    ['a 1 Jan start', day(2027, 1, 1),   '2027-12-31'],
    ['a 31 Dec start, whose start-day tick IS the year-end one', day(2026, 12, 31), '2027-12-31'],
  ]) {
    test(label, () => {
      const sim = load({ randomSeed: 1 }, start);
      const expectStart = Object.fromEntries(TICKS.map(t => [t, iso(start)]));
      assert.deepEqual(queuedTicks(sim), expectStart, 'all four queued on the start day');
      sim.stepTo(new Date(start.getTime() + 2 * DAY_MS));
      const expectNext = Object.fromEntries(TICKS.map(t => [t, next]));
      assert.deepEqual(queuedTicks(sim), expectNext, 'then the next 31 Dec');
    });
  }

  test('stochastic off ⇒ no market tick is queued at all', () => {
    const sim = loadScenarioSim({ telemetry: 'off', simStart: Date.UTC(2026, 9, 30), simEnd: Date.UTC(2034, 0, 1) }).sim;
    assert.deepEqual(queuedTicks(sim), {});
  });
});

describe('year 1 is random', () => {
  // One process at a time: each tick that folds must send its own RECOMPUTE_REGIMES, and with
  // all four on, a later tick's recompute on the same day would cover for a missing one.
  const OFF = { equityReturnStochastic: false, propertyReturnStochastic: false,
    inflationStochastic: false, yieldCurveStochastic: false };
  for (const [flag, read] of [
    ['equityReturnStochastic', s => s.effectiveGrowthRates.EQUITY_US],
    ['inflationStochastic',    s => s.effectiveInflationRates.US],
    ['yieldCurveStochastic',   s => JSON.stringify(s.effectiveInterestRates)],
  ]) {
    test(`${flag}: the start-day draw is live in the stub, not held for the next period advance`, () => {
      const start = day(2026, 10, 30);
      const anchor = load(OFF, start, start.getTime() + DAY_MS);
      const drawn  = load({ ...OFF, [flag]: true, randomSeed: 3 }, start, start.getTime() + DAY_MS);
      assert.notEqual(read(drawn.state), read(anchor.state));
    });
  }

  test('net worth at the end of the first full year differs by seed (it was equal on every seed)', () => {
    const start = day(2026, 10, 30);
    const at = Date.UTC(2027, 11, 30);
    const nw = (randomSeed) => Math.round(load({ randomSeed }, start, at).state.metrics.netWorth);
    const values = new Set([1, 2, 3, 4].map(nw));
    assert.equal(values.size, 4, `four seeds, four values: ${[...values].join(', ')}`);
  });

  test('with keyed streams, a draw is keyed by the year it covers, whatever day it fires', () => {
    // An Oct-2026 start draws 2026 on its start day; a Jun-2025 start draws 2026 on 31 Dec
    // 2025. Both are the ('equity', 2026) stream, so under WHITE_NOISE (no memory of the
    // prior year) they are the same number. Keyed by the firing day's calendar year instead,
    // the start-day draw would share 2026's stream with the 31 Dec 2026 draw for 2027.
    const p = { equityReturnStochastic: true, propertyReturnStochastic: false, inflationStochastic: false,
      yieldCurveStochastic: false, equityReturnModel: 'WHITE_NOISE', rngStreams: true, randomSeed: 5 };
    const oct2026 = load(p, day(2026, 10, 30), Date.UTC(2026, 9, 31)).state.equityReturnMarketDev;
    const jun2025 = load(p, day(2025, 6, 1),   Date.UTC(2026, 0, 1)).state.equityReturnMarketDev;
    assert.ok(oct2026 !== 0 && Number.isFinite(oct2026));
    assert.equal(oct2026, jun2025);
    const dec2026 = load(p, day(2026, 10, 30), Date.UTC(2027, 0, 1)).state.equityReturnMarketDev;
    assert.notEqual(dec2026, oct2026, 'the 31 Dec draw for 2027 is a different stream');
  });
});

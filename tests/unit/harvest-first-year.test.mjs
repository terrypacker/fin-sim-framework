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
 * Issue #890 — the year-end harvests used `startOffset: 1`, so a 30 Oct 2026 start first
 * harvested on 31 Dec 2027 and a 1 Jan 2027 start on 31 Dec 2028 (its whole first tax year
 * skipped). The loss harvest now runs from the start year's 31 Dec. The gain harvest sizes
 * its sale from year-to-date income, which a run only knows in full when it starts on
 * 1 Jan, so it runs in the start year only then; otherwise from the first full year.
 */

import { test, describe } from 'node:test';
import assert             from 'node:assert/strict';

import { loadScenarioSim } from '../helpers/scenario-harness.js';

const iso = (d) => new Date(d).toISOString().slice(0, 10);

/** The first queued date of each harvest series, for a run starting on `start`. */
function firstHarvests(start) {
  const { sim } = loadScenarioSim({
    telemetry: 'off',
    params: { behavioralStrategies: ['TAX_LOSS_HARVEST', 'TAX_GAIN_HARVEST'] },
    simStart: start, simEnd: Date.UTC(2034, 0, 1),
  });
  const at = (type) => (sim.queue.data ?? []).filter(e => e.type === type).map(e => iso(e.date));
  return { loss: at('TAX_LOSS_HARVEST'), gain: at('TAX_GAIN_HARVEST') };
}

describe('the harvests\' first year', () => {
  test('an Oct start: loss on the start year\'s 31 Dec, gain from the first full year', () => {
    assert.deepEqual(firstHarvests(Date.UTC(2026, 9, 30)),
      { loss: ['2026-12-31'], gain: ['2027-12-31'] });
  });

  test('a 1 Jan start: both on the start year\'s 31 Dec', () => {
    assert.deepEqual(firstHarvests(Date.UTC(2027, 0, 1)),
      { loss: ['2027-12-31'], gain: ['2027-12-31'] });
  });

  test('a mid-year start: loss on the start year\'s 31 Dec, gain from the first full year', () => {
    assert.deepEqual(firstHarvests(Date.UTC(2026, 2, 15)),
      { loss: ['2026-12-31'], gain: ['2027-12-31'] });
  });
});

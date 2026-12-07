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
 * rewind-samples.test.mjs — #816.
 *
 * rewindToStart() goes back to the checkpoint taken before the first event, which
 * has filed no sample at either cadence. A replay from there must leave
 * `sim.samples` exactly as one run does: the interval cadence appends, so stale
 * samples doubled the series.
 */

import { test }            from 'node:test';
import assert              from 'node:assert/strict';
import { loadScenarioSim } from '../helpers/scenario-harness.js';

const SIM_START = '2026-01-01';
const SIM_END   = '2027-07-01';

const probe = (state, date) => ({
  at:       new Date(date).toISOString(),
  netWorth: state.metrics?.netWorth ?? null,
});

for (const samplerCadence of ['interval', 'year-boundary']) {
  test(`${samplerCadence}: rewindToStart + replay gives the samples of one run`, () => {
    const { sim } = loadScenarioSim({
      simStart: SIM_START, simEnd: SIM_END, stepTo: SIM_END,
      telemetry: 'metrics', sampler: probe, samplerCadence,   // 'metrics' keeps the start checkpoint
    });
    const once = structuredClone(sim.samples);
    assert.ok(once.length > 1, 'the run must file samples for the test to mean anything');

    sim.rewindToStart();
    assert.deepEqual(sim.samples, [], 'the start has no samples');

    sim.stepTo(new Date(SIM_END));
    assert.deepEqual(sim.samples, once);
  });
}

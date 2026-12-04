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
 * mc-param-stream.test.mjs — #824.
 *
 * Path i's parameter sampler and its sim's in-run cursor were both Mulberry32 seeded
 * `i + 1`, so in-run draw k WAS sampler draw k. Each normal parameter's z came back
 * exactly as one of the path's first FX innovations (measured corr 0.27–0.74 between
 * assumptions meant to be independent). These pin the separation, and the pairing record
 * that keeps a pre-fix baseline from being compared with a post-fix batch as if paired.
 */

import { test } from 'node:test';
import assert   from 'node:assert/strict';

import { perturbParams, MC_PARAM_STREAM } from '../../src/finance/monte-carlo/parallel/mc-worker-core.js';
import { pairingMismatches }  from '../../src/finance/monte-carlo/mc-analysis.js';
import { Simulation }         from '../../src/simulation-framework/simulation.js';
import { DISTRIBUTION_TYPES, createDistribution } from '../../src/simulation-framework/distributions.js';

const START = new Date(Date.UTC(2026, 0, 1));
const Z = { paramKey: 'z', enabled: true, type: DISTRIBUTION_TYPES.NORMAL, mean: 0, stdDev: 1 };

/** The z path i's sim draws first from its in-run cursor (what the FX handler does). */
function firstInRunZ(i) {
  const sim = new Simulation(START, { seed: i + 1, initialState: {} });
  return createDistribution(Z).sample(sim.rng);
}

function corr(x, y) {
  const mx = x.reduce((a, b) => a + b, 0) / x.length, my = y.reduce((a, b) => a + b, 0) / y.length;
  let n = 0, dx = 0, dy = 0;
  for (let k = 0; k < x.length; k++) {
    n += (x[k] - mx) * (y[k] - my); dx += (x[k] - mx) ** 2; dy += (y[k] - my) ** 2;
  }
  return n / Math.sqrt(dx * dy);
}

test('MPS-1 a sampled parameter is not the in-run cursor\'s first draw (the #824 defect)', () => {
  for (let i = 0; i < 200; i++) {
    assert.notEqual(perturbParams({}, i, [Z]).z, firstInRunZ(i), `path ${i} reuses the cursor's numbers`);
  }
});

test('MPS-2 across paths, sampled params and the in-run draws are uncorrelated', () => {
  // Before the fix this correlation was exactly 1. 2000 paths: the noise sd is ~0.022.
  const n = 2000, p = [], r = [];
  for (let i = 0; i < n; i++) { p.push(perturbParams({}, i, [Z]).z); r.push(firstInRunZ(i)); }
  assert.ok(Math.abs(corr(p, r)) < 0.1, `corr ${corr(p, r).toFixed(3)}`);
});

test('MPS-3 the sampler is still a pure function of the path index (pairing across arms)', () => {
  const vars = [Z, { ...Z, paramKey: 'u', type: DISTRIBUTION_TYPES.UNIFORM, min: 0, max: 1 }];
  for (const i of [0, 1, 7, 999]) assert.deepEqual(perturbParams({}, i, vars), perturbParams({}, i, vars));
  assert.notEqual(perturbParams({}, 0, [Z]).z, perturbParams({}, 1, [Z]).z, 'paths differ');
});

test('MPS-4 pairing: a record from before the stream existed does not pair with one after', () => {
  const sampled = [{ key: 'z', draws: 2 }];
  const after   = { sampled, paramStream: MC_PARAM_STREAM };
  const before  = { sampled };
  assert.deepEqual(pairingMismatches(after, { ...after }), [], 'same stream pairs');
  assert.equal(pairingMismatches(before, after).length, 1);
  assert.match(pairingMismatches(before, after)[0], /different random stream/);
  assert.deepEqual(pairingMismatches({ sampled: [] }, { sampled: [], paramStream: MC_PARAM_STREAM }), [],
    'nothing sampled ⇒ the stream draws nothing, so it cannot break pairing');
});

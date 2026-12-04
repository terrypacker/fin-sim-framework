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
 * #825: the shared generator (src/simulation-framework/prng.js) IS canonical Mulberry32, at
 * every site that uses it and at every draw count.
 *
 *  PRNG-1  reference vectors: the first outputs for five seeds equal canonical Mulberry32
 *  PRNG-2  the canonical oracle below agrees with the literal vectors (guards the oracle)
 *  PRNG-3  every call site (createRNG, keyedRng, makeSeededRng) draws the same sequence
 *  PRNG-4  no cliff: 5M draws match canonical, past the old 4,917,759-draw limit
 *  PRNG-5  a state saved by the old code (a large double) continues the same sequence
 *  PRNG-6  the cursor stays a signed int32 (inside 32 bits, and unboxed in V8)
 *  PRNG-7  1M-draw sanity: mean, variance, lag-1 correlation
 */

import { test } from 'node:test';
import assert   from 'node:assert/strict';

import { mulberry32, mulberry32Cursor } from '../../src/simulation-framework/prng.js';
import { Simulation, keyedRng } from '../../src/simulation-framework/simulation.js';
import { makeSeededRng }        from '../../src/finance/optimization/solvers/solver-support.js';

const TWO_32 = 4294967296;

/**
 * Canonical Mulberry32 in the widely circulated `| 0` form (Tommy Ettinger's generator, as
 * popularised by bryc's JS PRNG collection). Kept in that spelling on purpose: an oracle that
 * shares no code, and no spelling, with prng.js.
 */
function canonical(a) {
  return () => {
    a |= 0; a = a + 0x6D2B79F5 | 0;
    let t = Math.imul(a ^ a >>> 15, 1 | a);
    t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t;
    return ((t ^ t >>> 14) >>> 0) / TWO_32;
  };
}

/** The first six outputs × 2^32 (so exact integers) for each seed, from `canonical`. */
const VECTORS = {
  0:      [1144304738, 1416247, 958946056, 627933444, 2007157716, 2340967985],
  1:      [2693262067, 11749833, 2265367787, 4213581821, 4159151403, 1207330352],
  7:      [50271532, 266108690, 4195786334, 3002305430, 2239590375, 1741702388],
  123456: [1642107918, 3424218114, 4280064779, 687244953, 895809828, 1000027720],
  [-1]:   [3850105811, 813802916, 3073704848, 4054706436, 3630262831, 2315588663],
};

const take = (rng, n) => Array.from({ length: n }, () => rng() * TWO_32);

/** A bare Simulation is heavy to construct; the RNG surface is self-contained. */
function simRng(seed) {
  const host = Object.create(Simulation.prototype);
  return { host, rng: host.createRNG(seed) };
}

test('PRNG-1: the first outputs equal the canonical Mulberry32 reference vectors', () => {
  for (const [seed, expected] of Object.entries(VECTORS)) {
    assert.deepEqual(take(mulberry32(Number(seed)), 6), expected, `seed ${seed}`);
  }
});

test('PRNG-2: the independent canonical oracle reproduces the literal vectors', () => {
  for (const [seed, expected] of Object.entries(VECTORS)) {
    assert.deepEqual(take(canonical(Number(seed)), 6), expected, `seed ${seed}`);
  }
});

test('PRNG-3: createRNG, makeSeededRng and keyedRng all draw the shared sequence', () => {
  for (const seed of [1, 7, 123456]) {
    assert.deepEqual(take(simRng(seed).rng, 50), take(mulberry32(seed), 50), `createRNG ${seed}`);
    assert.deepEqual(take(makeSeededRng(seed), 50), take(mulberry32(seed), 50), `solver ${seed}`);
  }
  // keyedRng seeds the generator from an FNV-1a hash of (seed, label, year), a signed int32;
  // from there it must BE the canonical generator.
  let h = 0x811c9dc5;
  for (const ch of '1|gold|2030') { h ^= ch.charCodeAt(0); h = Math.imul(h, 0x01000193); }
  assert.deepEqual(take(keyedRng(1, 'gold', 2030), 50), take(canonical(h), 50));
});

test('PRNG-4: no cliff: 5M draws stay canonical, past the old 2^53 / 0x6D2B79F5 limit', () => {
  // The old `Math.trunc(s + 0x6D2B79F5)` state reached 2^53 at draw 4,917,759; from there the
  // addition rounded and the sequence left canonical Mulberry32.
  const ours = mulberry32(7);
  const ref  = canonical(7);
  for (let i = 1; i <= 5_000_000; i++) {
    const a = ours(), b = ref();
    if (a !== b) assert.fail(`draw ${i}: ${a} !== ${b}`);
  }
});

test('PRNG-5: a state persisted by the old code continues the same sequence', () => {
  // The old cursor after n draws was seed + n × 0x6D2B79F5 as a double. Restoring one
  // (a snapshot, an undo record) must continue exactly where the new 32-bit state would.
  const seed = 123456;
  const n    = 1_000_000;
  const oldState = seed + n * 0x6D2B79F5;            // exact: below 2^53
  assert.ok(oldState > TWO_32);
  const { host, rng } = simRng(seed);
  for (let i = 0; i < n; i++) rng();
  const fresh = take(rng, 20);

  host.rngState = oldState;
  assert.deepEqual(take(rng, 20), fresh);
  // the same holds for a bare host: 2^32 - 1 and -1 are the same state mod 2^32
  assert.deepEqual(take(mulberry32Cursor({ rngState: TWO_32 - 1 }), 20), take(mulberry32(-1), 20));
});

test('PRNG-6: the Simulation cursor stays a signed 32-bit integer', () => {
  const { host, rng } = simRng(-5);
  for (let i = 0; i < 10_000; i++) {
    rng();
    const s = host.rngState;
    if (s !== (s | 0)) assert.fail(`draw ${i + 1}: state ${s}`);
  }
  assert.equal(host.rngSeed, -5, 'the ORIGINAL seed is kept for keyed substreams');
});

test('PRNG-7: 1M draws: mean, variance and lag-1 correlation of a uniform', () => {
  // Measured on 10M draws (#825): mean 0.49986, variance 0.08329, lag-1 0.0003. Tolerances
  // are ~5 standard errors at 1M, so a correct generator does not flake.
  const N = 1_000_000;
  const rng = mulberry32(1);
  let sum = 0, sumSq = 0, sumLag = 0, prev = 0;
  for (let i = 0; i < N; i++) {
    const u = rng();
    assert.ok(u >= 0 && u < 1);
    sum += u; sumSq += u * u;
    if (i > 0) sumLag += (u - 0.5) * (prev - 0.5);
    prev = u;
  }
  const mean = sum / N;
  const variance = sumSq / N - mean * mean;
  const lag1 = (sumLag / (N - 1)) / (1 / 12);
  assert.ok(Math.abs(mean - 0.5) < 0.0015, `mean ${mean}`);
  assert.ok(Math.abs(variance - 1 / 12) < 0.0005, `variance ${variance}`);
  assert.ok(Math.abs(lag1) < 0.005, `lag-1 ${lag1}`);
});

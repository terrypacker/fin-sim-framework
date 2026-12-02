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
 * confidence-sequence.test.mjs — design 138 §4 (STREAM-2).
 *
 * The confidence sequence is transcribed from a paper, so its coverage is checked by
 * simulation rather than trusted: thousands of synthetic paired sequences with a known
 * mean, and the fraction whose sequence EVER excludes that mean must stay under α. With
 * the running intersection, "ever excluded" is "excluded at the end", so checking the
 * final interval checks every t.
 */

import { test }   from 'node:test';
import assert     from 'node:assert/strict';
import { BoundedMeanSequence, signedMeanSequence, pairedSequences, DEFAULT_ALPHA }
  from '../../src/finance/monte-carlo/confidence-sequence.js';

/** mulberry32: a small seeded generator, so the simulation is the same every run. */
function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a |= 0; a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** n draws of d ∈ {−1, 0, 1} with P(−1) = pMinus, P(+1) = pPlus. */
function draws(r, n, pMinus, pPlus) {
  const ds = [];
  for (let i = 0; i < n; i++) { const u = r(); ds.push(u < pMinus ? -1 : u < pMinus + pPlus ? 1 : 0); }
  return ds;
}

const CASES = [
  { name: 'sparse, a real effect',  pMinus: 0.02, pPlus: 0.05 },
  { name: 'sparse, no effect',      pMinus: 0.03, pPlus: 0.03 },
  { name: 'dense',                  pMinus: 0.30, pPlus: 0.40 },
  { name: 'nothing changes',        pMinus: 0,    pPlus: 0 },
];

for (const c of CASES) {
  test(`STREAM-2 (${c.name}): the sequence excludes the true mean at some n in under α of runs`, () => {
    const mu = c.pPlus - c.pMinus;
    const r = rng(7);
    const R = 1000, N = 1000;
    let miss = 0;
    for (let k = 0; k < R; k++) {
      const s = signedMeanSequence(draws(r, N, c.pMinus, c.pPlus));
      if (mu < s.lo || mu > s.hi) miss++;
    }
    assert.ok(miss / R <= DEFAULT_ALPHA, `miscoverage ${miss / R} > α`);
  });
}

test('CS-1: with no effect the sequence (almost) never settles; with one it often does', () => {
  const r = rng(11);
  let nullSettled = 0, effectSettled = 0;
  for (let k = 0; k < 500; k++) {
    if (signedMeanSequence(draws(r, 1000, 0.03, 0.03)).settled !== 0) nullSettled++;
    if (signedMeanSequence(draws(r, 1000, 0.01, 0.06)).settled === 1) effectSettled++;
  }
  assert.ok(nullSettled / 500 <= DEFAULT_ALPHA, `null settled ${nullSettled}/500`);
  assert.ok(effectSettled / 500 >= 0.5, `effect settled only ${effectSettled}/500`);
});

test('CS-2: the interval never widens as observations arrive, and narrows overall', () => {
  const r = rng(5);
  const cs = new BoundedMeanSequence();
  let prev = { lo: 0, hi: 1 };
  for (const d of draws(r, 500, 0.1, 0.2)) {
    cs.push((d + 1) / 2);
    const now = cs.interval;
    assert.ok(now.lo >= prev.lo && now.hi <= prev.hi, 'running intersection');
    prev = now;
  }
  assert.ok(prev.hi - prev.lo < 0.3);
});

test('CS-3: it adapts to the variance — mostly-zero differences give a much narrower interval', () => {
  const r = rng(9);
  const sparse = signedMeanSequence(draws(r, 1000, 0.02, 0.02));
  const dense  = signedMeanSequence(draws(r, 1000, 0.40, 0.40));
  assert.ok((sparse.hi - sparse.lo) * 3 < dense.hi - dense.lo,
    `sparse ${sparse.hi - sparse.lo} vs dense ${dense.hi - dense.lo}`);
});

test('CS-4: out-of-range input and α are refused; empty input is not settled', () => {
  assert.throws(() => new BoundedMeanSequence().push(1.5), /\[0, 1\]/);
  assert.throws(() => new BoundedMeanSequence({ alpha: 0 }), /alpha/);
  assert.deepEqual(signedMeanSequence([]), { n: 0, mean: null, lo: -1, hi: 1, settled: 0 });
});

test('CS-5: pairedSequences pairs on shared seeds in seed order; failure is b − a, ahead is a sign', () => {
  const a = [
    { seed: 1, failed: true,  afterTaxNW: 10 },
    { seed: 2, failed: false, afterTaxNW: 10 },
    { seed: 3, failed: false, afterTaxNW: 10 },
    { seed: 4, failed: true,  afterTaxNW: 10 },     // not in b
  ];
  const b = [
    { seed: 3, failed: true,  afterTaxNW: 5 },      // out of order on purpose
    { seed: 1, failed: false, afterTaxNW: 20 },
    { seed: 2, failed: false, afterTaxNW: 10 },
    { seed: 9, failed: false, afterTaxNW: 99 },     // not in a
  ];
  const p = pairedSequences(a, b);
  assert.equal(p.failure.n, 3);
  assert.equal(p.failure.mean, 0, 'one rescue (seed 1), one reverse (seed 3)');
  assert.equal(p.ahead.n, 3);
  assert.equal(p.ahead.mean, 0, 'ahead on seed 1, tied on 2, behind on 3');
  // Seed order is the sequence's order: shuffling b must not change the interval.
  const q = pairedSequences(a, [...b].reverse());
  assert.deepEqual(q, p);
});

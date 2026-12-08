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
 * work-count-gates.test.mjs — design 136 §9.2 (#815): telemetry cost gated by COUNTING
 * the work a path does, never by timing it. The sim is bit-deterministic, so every count
 * here is exact and a gate cannot flake.
 *
 *   WORK-1  `diffs` and `stream`: no whole-state copy and no full diff, ever (phases 1a, 1b)
 *   WORK-2  every level that diffs walks only the keys a reducer changed, plus the
 *           in-place records (phase 1b): a few percent of the state, not all of it
 *   WORK-3  `full` and `metrics`: the only whole-state copies are the history snapshots, and
 *           `full` takes no event-level diff (#823),
 *           and `full` diffs each event exactly once from a capture (design 136 §5.3)
 *   WORK-4  the silent levels diff nothing and copy nothing
 *   WORK-5  the counters count only while on, and SIM_VERIFY_DIFFS's own work is not counted
 *
 * Counts start after the scenario is loaded (the constructor's one `cloneState` of the
 * initial state is setup, not the path). `scripts/lab/perf-path.mjs` prints the same
 * counts for any plan.
 */

import { test } from 'node:test';
import assert   from 'node:assert/strict';

import { loadScenarioSim } from '../helpers/scenario-harness.js';
import { work, resetWork, workSnapshot, uncounted } from '../../src/simulation-framework/work-counters.js';
import { cloneState } from '../../src/simulation-framework/state-utils.js';

const SIM_START = '2026-01-01';
const SIM_END   = '2036-01-01';

/** Run the standard scenario at `telemetry`, counting the work of the path only. */
function countPath(telemetry) {
  const { sim } = loadScenarioSim({ simStart: SIM_START, simEnd: SIM_END, telemetry });
  const { log, warn } = console;
  console.log = () => {}; console.warn = () => {};
  resetWork();
  try { sim.stepTo(new Date(SIM_END)); }
  finally { console.log = log; console.warn = warn; }
  const counts = workSnapshot();
  resetWork({ on: false });
  return { sim, counts };
}

const cache = new Map();
const pathAt = (telemetry) => {
  if (!cache.has(telemetry)) cache.set(telemetry, countPath(telemetry));
  return cache.get(telemetry);
};

/** The share of top-level keys a per-reducer diff may walk. Measured ~2.3%; a full walk is 100%. */
const MAX_WALKED_SHARE = 0.05;

test('WORK-1: diffs and stream make no whole-state copy and no full diff', () => {
  for (const level of ['diffs', 'stream']) {
    const { counts } = pathAt(level);
    assert.equal(counts.cloneState, 0, `${level}: no cloneState in a path`);
    assert.equal(counts.snapshotForDiff, 0, `${level}: no two-level whole-state snapshot`);
    assert.equal(counts.diffStates, 0, `${level}: no diff that walks every key`);
    assert.equal(counts.eventDiffs, 0, `${level}: no event-level diff (design 136 §5.2)`);
    assert.ok(counts.reducerDiffs > 0, `${level}: the reducer diffs are still taken`);
  }
});

test('WORK-2: per-reducer diffs walk only the keys that changed', () => {
  for (const level of ['diffs', 'stream', 'full']) {
    const { counts } = pathAt(level);
    const share = counts.keysWalked / counts.keysCaptured;
    assert.ok(share > 0, `${level}: something was walked`);
    assert.ok(share <= MAX_WALKED_SHARE,
      `${level}: walked ${(share * 100).toFixed(1)}% of top-level keys (gate ${MAX_WALKED_SHARE * 100}%)`);
  }
  // stream is diffs without the retained journal: the same diffs, exactly.
  assert.deepEqual(pathAt('stream').counts, pathAt('diffs').counts);
});

test('WORK-3: full and metrics copy whole state only for history snapshots', () => {
  for (const level of ['full', 'metrics']) {
    const { sim, counts } = pathAt(level);
    assert.ok(sim.history.snapshots.length > 0);
    assert.equal(counts.cloneState, sim.history.snapshots.length,
      `${level}: one cloneState per history snapshot, none per event`);
    assert.equal(counts.snapshotForDiff, 0);
    assert.equal(counts.diffStates, 0);
  }
  const { sim, counts } = pathAt('full');
  assert.equal(counts.eventDiffs, 0, 'full: no event-level diff (#823); the panel merges reducer diffs');
});

test('WORK-4: the silent levels diff nothing and copy nothing', () => {
  for (const level of ['off', 'journal']) {
    const { counts } = pathAt(level);
    for (const [k, v] of Object.entries(counts)) assert.equal(v, 0, `${level}: ${k}`);
  }
});

test('WORK-5: counters count only while on; verification work is not counted', () => {
  resetWork({ on: false });
  cloneState({ a: 1 });
  assert.equal(work.cloneState, 0, 'off by default: nothing counted');

  resetWork();
  cloneState({ a: 1 });
  uncounted(() => cloneState({ a: 1 }));
  assert.equal(work.cloneState, 1, 'uncounted() work is not counted');
  assert.equal(work.on, true, 'uncounted() restores counting');
  resetWork({ on: false });
});

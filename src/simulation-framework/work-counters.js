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
 * Work counters — design 136 §9.2 (#815).
 *
 * CI gates on telemetry cost count the WORK a path does, not its wall time: a timing
 * threshold is flaky, a count is deterministic (the sim is bit-deterministic). These
 * are the counts the gates read. `state-utils.js` bumps them only while `work.on` is
 * true, so a normal run pays one property read per call and nothing else.
 *
 * What is counted:
 *   cloneState       whole-state deep copies (`cloneState`)
 *   snapshotForDiff  whole-state one-level copies (`snapshotForDiff`), the pre-136 diff input
 *   diffStates       full diffs that walk every top-level key (`diffStates`)
 *   reducerDiffs     dirty-key diffs of one reducer (`diffCaptured`, leaves frozen)
 *   eventDiffs       dirty-key diffs of one event (`diffCaptured`, leaves copied)
 *   keysCaptured     top-level keys the reducer diffs could have walked (state size, summed)
 *   keysWalked       top-level keys they did walk (reference changed, or an in-place record)
 *
 * The engine's own verification (`SIM_VERIFY_DIFFS`) still runs the old clone-and-diff
 * path beside the new one; it calls through `uncounted`, so a gate measures the engine
 * and not its checker.
 */
export const work = {
  on: false,
  cloneState: 0,
  snapshotForDiff: 0,
  diffStates: 0,
  reducerDiffs: 0,
  eventDiffs: 0,
  keysCaptured: 0,
  keysWalked: 0,
};

const COUNTS = Object.keys(work).filter(k => k !== 'on');

/** Zero every count; `on` turns counting on (default) or off. */
export function resetWork({ on = true } = {}) {
  for (const k of COUNTS) work[k] = 0;
  work.on = on;
}

/** The counts as a plain object. */
export function workSnapshot() {
  return Object.fromEntries(COUNTS.map(k => [k, work[k]]));
}

/** Run `fn` with counting suspended — for verification work that is not the engine's. */
export function uncounted(fn) {
  if (!work.on) return fn();
  work.on = false;
  try { return fn(); } finally { work.on = true; }
}

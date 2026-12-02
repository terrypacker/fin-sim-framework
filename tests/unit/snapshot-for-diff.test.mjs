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
 * snapshot-for-diff.test.mjs — design 78 §5.5.
 *
 * `_processReducers` diffs each untracked reducer against a `snapshotForDiff`
 * (a TWO-LEVEL copy) rather than a `deepClone`. That is sound only while no
 * reducer mutates state more than one level deep in place — an EMPIRICAL
 * property of the current reducers, not something the type system enforces.
 *
 * If it is ever violated the failure is silent and nasty: the diff simply omits
 * the deeper change, the journal still looks well-formed, and the design 16 drill
 * reports quietly under-foot. Nothing else in the suite would notice.
 *
 * So this runs a real scenario with both snapshot strategies live and asserts the
 * resulting diffs are identical, field for field. `scripts/dev/diff-mutation-tracker.mjs`
 * is the same check over a full 44-year run; this is the CI-sized version.
 */

import { test }   from 'node:test';
import assert     from 'node:assert/strict';

import { loadScenarioSim } from '../helpers/scenario-harness.js';
import { Simulation }      from '../../src/simulation-framework/simulation.js';
import { deepClone, diffStates, snapshotForDiff, captureForDiff, diffCaptured }
  from '../../src/simulation-framework/state-utils.js';
import { FieldReducer, AccountTransactionReducer, inPlacePredicateFor }
  from '../../src/simulation-framework/reducers.js';

/** Strip the emitted-actions key exactly as _processReducers does before assigning. */
function stripNext(v) {
  if (v && typeof v === 'object' && 'next' in v) {
    const { next: _drop, ...clean } = v;
    return clean;
  }
  return v;
}

const fieldsOf = diff => (diff ?? []).map(d => `${d.field}=${JSON.stringify(d.after ?? null)}`).sort();

test('SNAP-1: a two-level snapshot yields the same diff as a deep clone, for every untracked reducer', () => {
  const divergences = [];
  let untrackedRuns = 0;

  const orig = Simulation.prototype._processReducers;
  Simulation.prototype._processReducers = function (action, startIdx, reducers, ...rest) {
    const wrapped = reducers.map((rw) => {
      const r = rw.reducer;
      // Only the clone path matters — tracked reducers never take a snapshot.
      if (r instanceof FieldReducer || r instanceof AccountTransactionReducer) return rw;
      return { ...rw, fn: (state, act, date) => {
        const deep    = deepClone(state);
        const shallow = snapshotForDiff(state);
        const res     = rw.fn(state, act, date);
        const after   = stripNext((res && res.state) ? res.state : (res || state));
        untrackedRuns++;
        const a = fieldsOf(diffStates(deep, after));
        const b = fieldsOf(diffStates(shallow, after));
        if (a.join('|') !== b.join('|')) {
          divergences.push({
            reducer: r?.constructor?.name ?? 'plain-fn',
            onlyInDeep:    a.filter(x => !b.includes(x)),
            onlyInShallow: b.filter(x => !a.includes(x)),
          });
        }
        return res;
      } };
    });
    return orig.call(this, action, startIdx, wrapped, ...rest);
  };

  try {
    loadScenarioSim({
      simStart: '2026-01-01', simEnd: '2032-01-01', stepTo: '2032-01-01', telemetry: 'full',
    });
  } finally {
    Simulation.prototype._processReducers = orig;
  }

  assert.ok(untrackedRuns > 500,
    `expected the scenario to exercise the clone path heavily; saw ${untrackedRuns} runs`);

  if (divergences.length) {
    const sample = divergences.slice(0, 3).map(d =>
      `${d.reducer}: missed ${JSON.stringify(d.onlyInDeep)} extra ${JSON.stringify(d.onlyInShallow)}`).join('\n  ');
    assert.fail(
      `snapshotForDiff lost ${divergences.length} of ${untrackedRuns} diffs — a reducer now mutates ` +
      `state more than one level deep in place, so the journal is silently incomplete.\n  ${sample}\n` +
      `Either make that reducer copy-on-write, or deepen snapshotForDiff. See design 78 §5.5.`);
  }
});

test('SNAP-2: snapshotForDiff preserves one-level in-place writes but is not a deep clone', () => {
  const state = {
    acct:   { balance: 100, holdings: [{ marketValue: 5 }] },
    scalar: 7,
    arr:    [1, 2],
  };
  const snap = state.acct;
  const copy = snapshotForDiff(state);

  // Level 1 is copied: an in-place field write does not reach the snapshot.
  state.acct.balance = 200;
  assert.equal(copy.acct.balance, 100, 'a one-level in-place write must not be visible in the snapshot');
  assert.notEqual(copy.acct, snap, 'top-level objects must be fresh copies');

  // Level 2+ is shared by reference — this is the documented limit, not a bug.
  assert.equal(copy.acct.holdings, snap.holdings,
    'deeper values are shared by reference; reducers must be copy-on-write below level 1');

  // Arrays and primitives round-trip.
  assert.deepEqual(copy.arr, [1, 2]);
  assert.notEqual(copy.arr, state.arr, 'top-level arrays are copied too');
  assert.equal(copy.scalar, 7);
});

// ── Design 136 §6: the dirty-key capture ──────────────────────────────────────

const recordsOf = diff => (diff ?? []).map(d =>
  `${d.field}|${JSON.stringify(d.before ?? null)}|${JSON.stringify(d.after ?? null)}|${d.delta}`);

test('SNAP-3: the dirty-key diff equals the two-level diff, record for record and in order', () => {
  // `_processReducers` now captures every top-level value by reference and copies only
  // the values the scenario's `inPlaceMutable` predicate names (the domain records).
  // Sound only while no reducer mutates any OTHER value in place — empirical, like
  // SNAP-1's bound — so run a real scenario with both captures live and compare the
  // whole diff: fields, before/after values, deltas and order (the journal's order).
  const divergences = [];
  let untrackedRuns = 0;
  let predicateSeen = false;

  const orig = Simulation.prototype._processReducers;
  Simulation.prototype._processReducers = function (action, startIdx, reducers, ...rest) {
    const inPlace = this._inPlaceMutable;
    predicateSeen ||= typeof inPlace === 'function';
    const wrapped = reducers.map((rw) => {
      const r = rw.reducer;
      if (r instanceof FieldReducer || r instanceof AccountTransactionReducer) return rw;
      return { ...rw, fn: (state, act, date) => {
        const twoLevel = snapshotForDiff(state);
        // The rule the engine applies: records are copied only for a reducer that
        // declares `mutatesInPlace` (design 136 §6.6).
        const capture  = captureForDiff(state, inPlacePredicateFor(r, inPlace));
        const res      = rw.fn(state, act, date);
        const after    = stripNext((res && res.state) ? res.state : (res || state));
        untrackedRuns++;
        const want = recordsOf(diffStates(twoLevel, after));
        const got  = recordsOf(diffCaptured(capture, after));
        if (want.join('\n') !== got.join('\n')) {
          divergences.push({
            reducer: r?.constructor?.name ?? 'plain-fn',
            missed:  want.filter(x => !got.includes(x)).map(x => x.split('|')[0]),
            extra:   got.filter(x => !want.includes(x)).map(x => x.split('|')[0]),
          });
        }
        return res;
      } };
    });
    return orig.call(this, action, startIdx, wrapped, ...rest);
  };

  try {
    loadScenarioSim({
      simStart: '2026-01-01', simEnd: '2032-01-01', stepTo: '2032-01-01', telemetry: 'diffs',
    });
  } finally {
    Simulation.prototype._processReducers = orig;
  }

  assert.ok(predicateSeen, 'the scenario must hand the sim an inPlaceMutable predicate');
  assert.ok(untrackedRuns > 500, `expected heavy use of the capture path; saw ${untrackedRuns} runs`);
  if (divergences.length) {
    const sample = divergences.slice(0, 3).map(d =>
      `${d.reducer}: missed ${JSON.stringify(d.missed)} extra ${JSON.stringify(d.extra)}`).join('\n  ');
    assert.fail(
      `the dirty-key diff lost ${divergences.length} of ${untrackedRuns} diffs — a reducer now ` +
      `mutates a value in place that it does not declare, or that the predicate does not name.\n  ${sample}\n` +
      'Declare `static mutatesInPlace = true` on that reducer, make it copy-on-write, or widen ' +
      'BaseScenario\'s inPlaceMutable. See design 136 §6.5–§6.6.');
  }
});

test('SNAP-4: captureForDiff / diffCaptured — what is copied, what is walked, and the order', () => {
  const isRecord = v => 'stateKey' in v;
  const acct   = { stateKey: 'acct', balance: 100, holdings: [{ v: 1 }] };
  const ytd    = { a: 1 };
  const state  = { first: 1, acct, ytd, list: [1, 2], gone: 'x', last: true };
  const cap    = captureForDiff(state, isRecord);

  // Only the record is copied, one level deep; everything else is held by reference.
  const copiedKeys = c => c.keys.filter((_, i) => c.copies[i] !== undefined);
  assert.deepEqual(copiedKeys(cap), ['acct']);
  assert.notEqual(cap.copies[cap.keys.indexOf('acct')], acct);

  // A reducer that does all four kinds of change at once.
  acct.balance = 150;                                  // in place, on a record
  const next = { ...state, ytd: { a: 2 }, first: 2 };  // copy-on-write, object and primitive
  delete next.gone;                                    // a key removed
  next.added = 7;                                      // a key added

  const got  = diffCaptured(cap, next);
  const want = diffStates(snapshotForDiff({ ...state, acct: { ...acct, balance: 100 } }), next);
  assert.deepEqual(recordsOf(got), recordsOf(want), 'same records, same order as the two-level diff');
  assert.deepEqual(got.map(d => d.field), ['first', 'acct.balance', 'ytd.a', 'gone', 'added']);

  // Without a predicate every object and array is copied: the two-level snapshot exactly.
  const all = captureForDiff(state, null);
  assert.deepEqual(copiedKeys(all).sort(), ['acct', 'list', 'ytd']);
});

test('SNAP-5: an in-place write the predicate does not name is MISSED — the bound SNAP-3 guards', () => {
  // Documents the failure mode rather than hiding it: this is why SNAP-3 and
  // SIM_VERIFY_DIFFS exist. A non-record object mutated in place keeps its reference,
  // so the capture never walks it.
  const ytd   = { a: 1 };
  const state = { ytd, acct: { stateKey: 'acct', balance: 1 } };
  const cap   = captureForDiff(state, v => 'stateKey' in v);
  ytd.a = 2;
  assert.deepEqual(diffCaptured(cap, state), [], 'the dirty-key diff cannot see it');
  assert.equal(diffStates(snapshotForDiff({ ytd: { a: 1 }, acct: state.acct }), state).length, 1,
    'the two-level diff does');
});

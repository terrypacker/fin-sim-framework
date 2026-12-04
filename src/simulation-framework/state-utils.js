/*
 * Copyright (c) 2026 Terry Packer.
 *
 * Licensed under the Apache License, Version 2.0 (the "License");
 * you may not use this file except in compliance with the License.
 * You may obtain a copy of the License at
 *
 *     http://www.apache.org/licenses/LICENSE-2.0
 */

import { work } from './work-counters.js';

// ── MutationTracker ───────────────────────────────────────────────────────
//
// Lightweight recorder used by FieldReducer.setValueByPath and
// AccountTransactionReducer to capture exactly which fields changed,
// replacing the per-reducer structuredClone + diffStates round-trip.
//
// Usage (simulation.js):
//   MutationTracker.begin();
//   reducerFn(state, action, date);
//   const sd = MutationTracker.flush(); // [{field, before, after, delta}] or null

let _mutations = null;

// ── Deep clone ────────────────────────────────────────────────────────────

/**
 * Deep-clone a simulation state tree.
 *
 * A hand-rolled replacement for `structuredClone`, which is the single largest
 * cost in a long run (the journal/diff machinery clones state per event and per
 * untracked reducer). `structuredClone` pays for the full HTML structured-clone
 * algorithm — cycle detection, transferables, every exotic built-in — none of
 * which sim state uses. Measured on a real 44-year scenario state it is ~3.3x
 * slower than this walk (199us vs 61us per clone).
 *
 * Equivalence notes vs. structuredClone, for this state shape (plain objects,
 * arrays, Dates, and plain-data class instances):
 *   - Class prototypes: structuredClone ALSO returns plain objects for class
 *     instances, so dropping the prototype here matches existing behaviour.
 *   - Cycles: structuredClone preserves them; this recurses until the stack
 *     blows. Sim state is JSON-serialisable by construction (it is persisted and
 *     journalled), so cycles cannot occur — both outcomes are a hard crash.
 *   - Functions: structuredClone throws; this copies the reference. A function
 *     in state is a bug either way, but it will no longer be caught here.
 *
 * @param {*} v
 * @returns {*} a deep copy
 */
export function deepClone(v) {
  if (v === null || typeof v !== 'object') return v;
  if (Array.isArray(v)) {
    const n = v.length;
    const out = new Array(n);
    for (let i = 0; i < n; i++) out[i] = deepClone(v[i]);
    return out;
  }
  if (v instanceof Date) return new Date(v.getTime());
  if (v instanceof Map) {
    const m = new Map();
    for (const [k, x] of v) m.set(k, deepClone(x));
    return m;
  }
  if (v instanceof Set) {
    const s = new Set();
    for (const x of v) s.add(deepClone(x));
    return s;
  }
  const out = {};
  for (const k in v) out[k] = deepClone(v[k]);
  return out;
}

/**
 * Keys of `state` that are RUN-IMMUTABLE and are therefore shared by reference rather than
 * copied when state is cloned (design 94 §6.4).
 *
 * There is exactly one, and adding a second needs the same argument this one had: a
 * MEASUREMENT that it costs enough to matter, and a guarantee that nothing writes to it in
 * place. Both are non-negotiable, because a shared reference that someone mutates does not
 * corrupt one state — it retroactively rewrites every snapshot in the run.
 */
const SHARED_STATE_KEYS = Object.freeze(['securities']);
const _SHARED_STATE_KEY_SET = new Set(SHARED_STATE_KEYS);

/**
 * Deep-clone a simulation STATE, sharing the run-immutable keys by reference.
 *
 * ─── why this exists ────────────────────────────────────────────────────────────────
 *
 * Reducers receive `(state, action, date)` and nothing else, so anything a reducer must
 * read has to live in state. Design 94's `securities` registry is read by the bond and
 * earnings reducers on every tick and never changes — but state is cloned per event, per
 * untracked reducer and per history snapshot, and design 78 §3.2 measured those clones as
 * the entire remaining batch overhead after every other optimization.
 *
 * Measured (design 94 §6.4, `probe-security-registry-clone-cost`): a 20-security registry
 * makes each `deepClone` ~38% dearer on a real plan, which costs a whole run about +7% at
 * `full` telemetry and +5% at `metrics`. This recovers it: what is left is one property
 * assignment per clone.
 *
 * ─── why it is safe ─────────────────────────────────────────────────────────────────
 *
 * Copy-on-write, which is what `newState` already does one level up. Reducers never mutate
 * in place, they build new objects, so a reducer that adds a security replaces the whole
 * map and snapshots taken earlier keep pointing at the old one — which is CORRECT: they
 * were taken before it existed. `buildSecurityRegistry` freezes the map and every record in
 * it, so a violation of that discipline is a strict-mode `TypeError` at the write rather
 * than a silent rewrite of history discovered months later.
 *
 * Deliberately NOT done as a general escape inside `deepClone` — an `Object.isFrozen` test
 * or a marker property there would put a check on the hot path of every object in state to
 * save one. Name the key.
 *
 * @param {object} state
 * @returns {object} a deep copy, except for `SHARED_STATE_KEYS`
 */
export function cloneState(state) {
  if (state === null || typeof state !== 'object') return state;
  if (work.on) work.cloneState++;
  const out = {};
  for (const k in state) {
    out[k] = SHARED_STATE_KEYS.includes(k) ? state[k] : deepClone(state[k]);
  }
  return out;
}

/**
 * Snapshot state for the sole purpose of diffing it against itself after a
 * reducer runs (design 78 §5.5).
 *
 * A full `deepClone` is overkill here. The snapshot is never published, never
 * retained, and never read as data — `_processReducers` uses it once, as the
 * left-hand side of `diffStates`, and drops it. All it has to do is preserve the
 * pre-reducer values of anything the reducer might change.
 *
 * Two levels is enough, because reducers change state in exactly two ways:
 *   - copy-on-write — `{ ...state, foo }`, or a new object at some key. The old
 *     object is untouched, so holding its reference is sufficient.
 *   - in-place — `account.balance = …`, the one pattern that defeats a purely
 *     shallow copy. Every such write in the codebase lands ONE level down, on an
 *     account field, via AccountService.transaction(). Copying each top-level
 *     value one level deep captures those.
 *
 * Verified empirically over a full 44-year all-toolset run: across all 12,976
 * reducer invocations that take this path, the diff produced from this snapshot
 * is identical to the diff produced from a `deepClone`, for every field. Re-check
 * with `node scripts/dev/diff-mutation-tracker.mjs <scenario>` after touching
 * reducer internals — a reducer that mutates THREE levels down in place
 * (`state.a.b.c = …`) would silently produce an incomplete diff, and the journal
 * would look well-formed while under-reporting. That script is the guard.
 *
 * @param {object} state
 * @returns {object} a two-level copy, ~3.5x cheaper than deepClone
 */
export function snapshotForDiff(state) {
  if (work.on) work.snapshotForDiff++;
  const out = {};
  for (const k in state) {
    const v = state[k];
    // Run-immutable keys are shared, exactly as in `cloneState` — and here it buys more
    // than the copy: `diffStates` short-circuits on reference identity, so a shallow copy
    // of the registry would ALSO cost a walk of every security on every untracked reducer,
    // each one comparing a pair of identical references. A reducer that genuinely changes
    // the registry replaces the whole map, which a shared reference still detects.
    if (SHARED_STATE_KEYS.includes(k)) out[k] = v;
    else if (v !== null && typeof v === 'object') out[k] = Array.isArray(v) ? [...v] : { ...v };
    else out[k] = v;
  }
  return out;
}

/**
 * Journal-immutability enforcement.
 *
 * The journal is a durable historical record: once a diff records an object/array
 * leaf of state, that leaf must never change again, or the past entry is silently
 * rewritten. We enforce that invariant instead of defending against its violation:
 *
 *   STRICT (dev + tests): _snapshot deep-FREEZES the recorded leaf. Because ES
 *     modules run in strict mode, any later in-place write to it
 *     (holding.marketValue = …, holdings.push(…), costBaseByCountry[c] = …) throws
 *     a TypeError AT THE MUTATION SITE — turning a would-be silent corruption into
 *     a loud, stack-traced failure the first time that reducer path runs. Running
 *     the suite (and the dev app) is therefore a proof, over every exercised path,
 *     that no reducer mutates recorded state in place. No clone, no allocation.
 *
 *   FAST (production build): _snapshot is the identity function — zero overhead.
 *     Safe because the STRICT run in CI has proven the copy-on-write invariant.
 *
 * Rationale over the old "structuredClone to tolerate mutation": the clone paid a
 * full deep copy on every changed object leaf, forever, to hide bugs rather than
 * surface them. Freeze-in-dev makes the invariant testable; identity-in-prod
 * removes the cost. Override with JOURNAL_STRICT=on|off.
 */
const _JOURNAL_STRICT = _detectStrict();

function _detectStrict() {
  try {
    if (typeof process !== 'undefined' && process.env) {
      if (process.env.JOURNAL_STRICT === 'off') return false;
      if (process.env.JOURNAL_STRICT === 'on')  return true;
      if (process.env.NODE_ENV === 'production') return false;
    }
  } catch { /* no process (browser) */ }
  try {
    // Bundlers (Vite) statically replace import.meta.env; bare Node ESM leaves it
    // undefined. A PROD build runs FAST; dev / test / SSR run STRICT.
    if (typeof import.meta !== 'undefined' && import.meta.env && import.meta.env.PROD) return false;
  } catch { /* import.meta.env absent */ }
  return true; // default: enforce (dev + Node/Jest test runners)
}

/** Recursively Object.freeze an object/array leaf; skips already-frozen subtrees. */
function _deepFreeze(v) {
  if (v === null || typeof v !== 'object' || Object.isFrozen(v)) return v;
  Object.freeze(v);
  if (Array.isArray(v)) {
    for (const el of v) _deepFreeze(el);
  } else {
    for (const k of Object.keys(v)) _deepFreeze(v[k]);
  }
  return v;
}

/**
 * Record-time guard for an object/array leaf. STRICT: freeze it so any later
 * in-place mutation throws at the culprit. FAST: return it untouched (identity).
 * Primitives are immutable — pass through either way.
 */
function _snapshot(v) {
  if (v === null || typeof v !== 'object') return v;
  return _JOURNAL_STRICT ? _deepFreeze(v) : v;
}

/**
 * Numeric delta for a field transition, or null when the change is not numeric.
 *
 * A field that *materializes* — absent (or explicitly null) before, a number
 * after — counts as a delta of its full value, not "unknown". YTD accumulators
 * are the case that matters: a scenario whose initial state omits, say,
 * `usNetInvestmentIncomeYTD` gets `undefined → 213.43` on the first accrual of
 * the run, and a null delta there silently drops that accrual from every report
 * that sums `stateDelta` (ordinary-income-by-source, niit-base-by-component),
 * so the drill under-foots the tax line by exactly the first month's accrual.
 * Only the first period of a run is affected — the annual settle writes a real
 * 0 afterwards.
 */
function _numericDelta(before, after) {
  if (typeof after !== 'number') return null;
  if (typeof before === 'number')      return after - before;
  if (before === undefined || before === null) return after;   // field materialized
  return null;                                                  // e.g. string → number
}

export const MutationTracker = {
  begin()                    { _mutations = []; },
  record(field, before, after) {
    const delta = _numericDelta(before, after);
    _mutations.push({ field, before: _snapshot(before ?? null), after: _snapshot(after ?? null), delta });
  },
  flush() {
    const m = _mutations;
    _mutations = null;
    return m && m.length > 0 ? m : null;
  },
  get isActive() { return _mutations !== null; },
};

// ── Diff ──────────────────────────────────────────────────────────────────

/**
 * Shallow equality for leaf values (primitives, null, arrays of primitives).
 * Avoids JSON.stringify for the common case.
 */
function _leafEqual(b, a) {
  if (b === a) return true;
  if (!Array.isArray(b) || !Array.isArray(a)) return false;
  if (b.length !== a.length) return false;
  for (let i = 0; i < b.length; i++) {
    if (b[i] === a[i]) continue;
    if (typeof b[i] === 'object' && typeof a[i] === 'object' && b[i] !== null && a[i] !== null) {
      // Object array elements: deep-equal so that structuredClone'd snapshots
      // (where refs differ but values match) don't produce spurious diffs.
      if (!_deepObjectEqual(b[i], a[i])) return false;
    } else {
      return false;
    }
  }
  return true;
}

function _deepObjectEqual(a, b) {
  if (a === b) return true;
  if (typeof a !== 'object' || typeof b !== 'object' || a === null || b === null) return false;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  const aKeys = Object.keys(a);
  const bKeys = Object.keys(b);
  if (aKeys.length !== bKeys.length) return false;
  for (const k of aKeys) {
    const av = a[k], bv = b[k];
    if (av === bv) continue;
    if (typeof av === 'object' && typeof bv === 'object' && av !== null && bv !== null) {
      if (!_deepObjectEqual(av, bv)) return false;
    } else {
      return false;
    }
  }
  return true;
}

// Ledger arrays grow on every transaction — skip them to keep diffs readable.
const _DIFF_SKIP_KEYS = new Set(['credits', 'debits']);

/**
 * The recursive step every diff in this module shares, so `diffStates` and
 * `diffCaptured` produce the same records in the same order by construction.
 */
function _walk(changes, b, a, prefix, key = prefix, snap = _snapshot) {
  if (b === a) return;  // structural sharing fast-path — skip identical references
  // The last dot-segment of `prefix`. `prefix` always ends with `key`, so the last
  // segment of `key` is the same string, without splitting the whole path each call.
  const dot     = key.lastIndexOf('.');
  const leafKey = dot < 0 ? key : key.slice(dot + 1);
  if (_DIFF_SKIP_KEYS.has(leafKey)) return;
  const bIsObj = typeof b === 'object' && b !== null && !Array.isArray(b);
  const aIsObj = typeof a === 'object' && a !== null && !Array.isArray(a);
  if (bIsObj && aIsObj) {
    // Unchanged-object fast path (design 136 §6): same key set and every value the
    // same reference ⇒ the general loop below would recurse only into `b === a`
    // pairs and record nothing. Most objects a reducer diff visits — the account
    // records copied one level deep before it ran — are exactly this.
    const bKeys = Object.keys(b);
    let same = true;
    for (let i = 0; i < bKeys.length; i++) {
      if (b[bKeys[i]] !== a[bKeys[i]]) { same = false; break; }
    }
    if (same) {
      const aKeys = Object.keys(a);
      if (aKeys.length === bKeys.length) {
        let sameKeys = true;
        for (let i = 0; i < aKeys.length; i++) {
          if (!Object.hasOwn(b, aKeys[i])) { sameKeys = false; break; }
        }
        if (sameKeys) return;
      }
    }
    for (const k of new Set([...bKeys, ...Object.keys(a)])) {
      _walk(changes, b[k], a[k], prefix ? `${prefix}.${k}` : k, k, snap);
    }
  } else if (!_leafEqual(b, a)) {
    const delta = _numericDelta(b, a);
    // `a` is a live reference into this.state; `b` may be too depending on the
    // caller. Snapshot object/array leaves so the recorded diff can't be
    // rewritten by later in-place mutation of the same object.
    changes.push({ field: prefix, before: snap(b ?? null), after: snap(a ?? null), delta });
  }
}

/**
 * Compute the difference between two state snapshots.
 * Returns an array of { field, before, after, delta } records.
 */
export function diffStates(prev, next) {
  const changes = [];
  if (!prev || !next) return changes;
  if (work.on) work.diffStates++;

  for (const key of new Set([...Object.keys(prev), ...Object.keys(next)])) {
    _walk(changes, prev[key], next[key], key);
  }

  return changes;
}

// ── Dirty-key diff (design 136 §6) ────────────────────────────────────────

/**
 * Capture what a reducer's diff needs, without copying what it cannot change.
 *
 * `snapshotForDiff` copies every top-level value one level deep, and `diffStates`
 * then walks every one of them: on the reference plan, 200 keys per reducer to
 * find the ~3 that changed (design 136 §2, design 78 §5.2). This keeps the same
 * guarantee for a fraction of the work, because reducers change state in exactly
 * two ways (design 78 §5.2, §5.5; re-measured design 136 §6.3):
 *
 *   - copy-on-write: a new value at a top-level key. Holding the OLD REFERENCE is
 *     enough — the old object is untouched — and a changed reference says the key
 *     is dirty. So every key is captured by reference only.
 *   - in place, one level down, on an ACCOUNT record (`account.balance = …`). The
 *     reference does not change, so these keys are copied one level deep exactly as
 *     `snapshotForDiff` copies them, and always diffed.
 *
 * `inPlace(value, key)` names the values of the second kind. It is a predicate
 * rather than a list because the domain owns what "an account" is and accounts
 * can appear mid-run. With no predicate every object and array is treated as
 * in-place, which is `snapshotForDiff` exactly — the safe default for a bare
 * framework sim.
 *
 * The bound is EMPIRICAL, as `snapshotForDiff`'s is: a reducer that mutates a
 * non-account value in place would be missed. `SIM_VERIFY_DIFFS=on` (set by the
 * test scripts) checks every diff against the `snapshotForDiff` one and throws at
 * the reducer that broke it; SNAP-3 and `scripts/dev/diff-mutation-tracker.mjs`
 * check it over whole runs.
 *
 * @param {object} state
 * @param {((value: object, key: string) => boolean)|null} [inPlace]
 * @returns {{keys: string[], refs: Array, copies: Array<object|undefined>}}
 */
export function captureForDiff(state, inPlace = null) {
  // Keys and values in one pass each, positionally aligned: a state object has ~200
  // keys, which puts it in dictionary mode, where a lookup per key is a hash probe.
  const keys   = Object.keys(state);
  const refs   = Object.values(state);
  const n      = keys.length;
  // copies[i] is the one-level copy of keys[i] when it is in-place-mutable, else
  // undefined. Indexed, not keyed: the diff reads it in the same loop as `refs`.
  const copies = new Array(n);
  for (let i = 0; i < n; i++) {
    const k = keys[i];
    const v = refs[i];
    if (v === null || typeof v !== 'object' || _SHARED_STATE_KEY_SET.has(k)) continue;
    if (Array.isArray(v)) { if (!inPlace) copies[i] = [...v]; }
    else if (!inPlace || inPlace(v, k)) copies[i] = { ...v };
  }
  return { keys, refs, copies };
}

/**
 * Capture state at an event's start, for the event-level diff on EXECUTION_END(EVENT)
 * (design 136 §5.3). It replaces a whole-state clone at each end of every event.
 *
 * The same bound as `captureForDiff`, held over a whole event instead of one reducer:
 * references for every key, a one-level copy of each record `inPlace` names (reducers
 * and handlers write those in place, one level down), and a DEEP copy of `metrics`,
 * which derived metrics write in place at any depth (design 139 §2.4 trap 1). Taken
 * once, at the event's start, so a record written in place and then replaced later in
 * the event still has its start values (trap 2). `diffCaptured(cap, end, true)` then
 * yields the records `diffStates(cloneState(start), cloneState(end))` did;
 * SIM_VERIFY_DIFFS checks that for every event.
 *
 * @param {object} state
 * @param {((value: object, key: string) => boolean)|null} [inPlace]
 * @returns {{keys: string[], refs: Array, copies: Array<object|undefined>}}
 */
export function captureForEventDiff(state, inPlace = null) {
  const cap = captureForDiff(state, inPlace);
  const i = cap.keys.indexOf('metrics');
  if (i >= 0 && cap.refs[i] !== null && typeof cap.refs[i] === 'object') cap.copies[i] = deepClone(cap.refs[i]);
  return cap;
}

/**
 * Diff live state against a `captureForDiff` capture. Produces the same records,
 * in the same order, as `diffStates(snapshotForDiff(before), next)` whenever the
 * capture's in-place bound holds: only keys whose reference changed, plus the
 * in-place keys, are walked; every other key is unchanged by construction.
 *
 * @param {{keys: string[], refs: Array, copies: Array<object|undefined>}} cap
 * @param {object} next - live state after the reducer
 * @param {boolean} [copyLeaves=false] - deep-copy recorded object leaves instead of
 *   freezing them (the event-level diff, `captureForEventDiff`)
 * @returns {Array<{field: string, before: *, after: *, delta: number|null}>}
 */
export function diffCaptured(cap, next, copyLeaves = false) {
  const changes = [];
  // A reducer diff freezes the leaves it records (the journal's immutability guard).
  // The event-level diff copies them instead: it may record a leaf no reducer diff
  // did — one derived metrics or a handler wrote — and freezing that live value would
  // break the next in-place write to it.
  const snap = copyLeaves ? deepClone : _snapshot;
  if (!cap || !next) return changes;
  const { keys, refs, copies } = cap;
  const n = keys.length;

  // Fast path: the reducer kept the key set and its order (copy-on-write spreads do),
  // so compare positionally with no per-key lookup. Visits keys in the same order as
  // the general path below and adds nothing, so the records are identical.
  const nextKeys = Object.keys(next);
  if (nextKeys.length === n) {
    let aligned = true;
    for (let i = 0; i < n; i++) if (nextKeys[i] !== keys[i]) { aligned = false; break; }
    if (aligned) {
      const vals = Object.values(next);
      for (let i = 0; i < n; i++) {
        const copy = copies[i];
        if (copy !== undefined) _walk(changes, copy, vals[i], keys[i], keys[i], snap);
        else if (vals[i] !== refs[i]) _walk(changes, refs[i], vals[i], keys[i], keys[i], snap);
      }
      if (work.on) _countDiff(cap, vals, copyLeaves);
      return changes;
    }
  }

  let removed = 0;
  for (let i = 0; i < n; i++) {
    const k    = keys[i];
    const a    = next[k];
    const copy = copies[i];
    if (a === undefined && !(k in next)) removed++;
    if (copy !== undefined) _walk(changes, copy, a, k, k, snap);
    else if (a !== refs[i]) _walk(changes, refs[i], a, k, k, snap);
  }
  // Keys the reducer ADDED, in the order `diffStates`' key union would visit them:
  // after every pre-existing key, in `next`'s own order.
  if (nextKeys.length > n - removed) {
    const had = new Set(keys);
    for (const k of nextKeys) if (!had.has(k)) _walk(changes, undefined, next[k], k, k, snap);
  }
  if (work.on) _countDiff(cap, keys.map(k => next[k]), copyLeaves, nextKeys.length - (n - removed));
  return changes;
}

/**
 * Count one `diffCaptured` call (design 136 §9.2). Recounted here rather than inside the
 * walk loops, so a run with counting off executes exactly the loops it did before. Keys
 * are counted for reducer diffs only: the gate is on the per-reducer walk (phase 1b).
 * `vals[i]` is the value at `keys[i]` after the change; `added` is keys the change created.
 */
function _countDiff({ keys, refs, copies }, vals, copyLeaves, added = 0) {
  if (copyLeaves) { work.eventDiffs++; return; }
  let walked = added;
  for (let i = 0; i < keys.length; i++) if (copies[i] !== undefined || vals[i] !== refs[i]) walked++;
  work.reducerDiffs++;
  work.keysCaptured += keys.length;
  work.keysWalked   += walked;
}

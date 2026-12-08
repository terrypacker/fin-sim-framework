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
 * telemetry-levels.test.mjs — design 78 §4 / §7.
 *
 * The contract under test: **telemetry suppresses observation, never
 * computation**. Which observation artefacts a run produces is a caller's
 * choice; what the run *computes* is not.
 *
 * The regression this guards is specific and was live before design 78:
 * `_derivedMetrics` sat inside `if (!this.silent)`, so every silent run left
 * `state.metrics.netWorth` at **0** — not absent, zero. A batch caller reading
 * that field got a plausible-looking number that was silently wrong, and the
 * only reason Monte Carlo and the optimizer escaped was that both happened to
 * recompute net worth from standalone helpers instead of reading the field.
 * A zero is not a crash, so nothing failed loudly. Hence this test.
 */

import { GraphQueryApi } from '../../src/graph/graph-query-api.js';
import { test }             from 'node:test';
import assert               from 'node:assert/strict';
import { loadScenarioSim }  from '../helpers/scenario-harness.js';
import { TELEMETRY_LEVELS, Simulation } from '../../src/simulation-framework/simulation.js';
import { cloneState, diffStates } from '../../src/simulation-framework/state-utils.js';
import { EXECUTION_KINDS, EXECUTION_PHASES } from '../../src/simulation-framework/bus-messages.js';

const SIM_START = '2026-01-01';
const SIM_END   = '2036-01-01';

/** Run the standard scenario at one telemetry level and reduce it to comparables. */
function runAt(telemetry, extra = {}) {
  const { sim } = loadScenarioSim({
    simStart: SIM_START, simEnd: SIM_END, stepTo: SIM_END, telemetry, ...extra,
  });
  const s = sim.state;
  return {
    sim,
    netWorth:       s.metrics?.netWorth,
    netLiquidity:   s.metrics?.netLiquidity,
    scenarioFailed: s.scenarioFailed ?? false,
    deficit:        s.cumulativeDeficit ?? 0,
    // Whole-state fingerprint: catches any divergence, not just the headline metrics.
    fingerprint:    JSON.stringify(s),
    journalEntries: sim.journal.journal.length,
    snapshots:      sim.history.snapshots.length,
  };
}

const LEVELS = Object.keys(TELEMETRY_LEVELS);

test('TELEMETRY-1: every level computes identical state and metrics', () => {
  const base = runAt('full');
  assert.ok(base.netWorth > 0, 'baseline netWorth should be a real number');

  for (const level of LEVELS.filter(l => l !== 'full')) {
    const got = runAt(level);
    assert.equal(got.netWorth, base.netWorth,
      `${level}: netWorth must match 'full' — a 0 here means derived metrics were skipped`);
    assert.equal(got.netLiquidity, base.netLiquidity, `${level}: netLiquidity must match 'full'`);
    assert.equal(got.scenarioFailed, base.scenarioFailed, `${level}: scenarioFailed must match`);
    assert.equal(got.deficit, base.deficit, `${level}: cumulativeDeficit must match`);
    assert.equal(got.fingerprint, base.fingerprint, `${level}: full state must be identical to 'full'`);
  }
});

test('TELEMETRY-2: derived metrics are computed even at the cheapest level', () => {
  // The specific regression: silent runs used to leave this at 0.
  const off = runAt('off');
  assert.ok(Number.isFinite(off.netWorth), 'netWorth must be a finite number at telemetry off');
  assert.notEqual(off.netWorth, 0, 'netWorth must not be 0 at telemetry off (the pre-78 trap)');
  assert.ok(Number.isFinite(off.netLiquidity), 'netLiquidity must be computed at telemetry off');
});

test('TELEMETRY-3: each level produces exactly the artefacts it promises', () => {
  for (const level of LEVELS) {
    const { journal, retain, snapshots } = TELEMETRY_LEVELS[level];
    const got = runAt(level);
    assert.equal(got.sim.journal.enabled, journal, `${level}: journal ${journal ? 'on' : 'off'}`);
    // `stream` writes entries but keeps none: they go to the journal's sinks (TELEMETRY-10).
    assert.equal(got.journalEntries > 0, journal && retain,
      `${level}: retained journal entries ${journal && retain ? 'expected' : 'must be absent'}`);
    assert.equal(got.snapshots > 0, snapshots,
      `${level}: history snapshots ${snapshots ? 'expected' : 'must be absent'}`);
  }
});

test('TELEMETRY-4: sampler collects a series without full-state snapshots', () => {
  // Design 78 §4.5 — what Monte Carlo now relies on instead of history snapshots.
  const sampler = (state, date) => ({ date: new Date(date), nw: state.metrics?.netWorth ?? 0 });

  const sampled = runAt('off', { sampler });
  assert.equal(sampled.snapshots, 0, 'sampler must not require history snapshots');
  assert.ok(sampled.sim.samples.length > 0, 'sampler should have collected records');

  // Samples are taken at the snapshot cadence, so a run WITH snapshots must
  // produce the same number of sample points at the same dates.
  const withSnaps = runAt('metrics', { sampler });
  assert.equal(sampled.sim.samples.length, withSnaps.sim.samples.length,
    'sample count must not depend on whether snapshots are also being taken');
  assert.deepEqual(
    sampled.sim.samples.map(s => s.date.toISOString()),
    withSnaps.sim.samples.map(s => s.date.toISOString()),
    'sample dates must align with the history-snapshot cadence');
  // `stepTo` takes one extra snapshot at simStart, before the first event fires,
  // so that rewindToStart() can replay everything. The sampler is driven off the
  // event counter and so has no equivalent — hence the slice(1). Everything after
  // that initial snapshot must line up exactly, which is what makes a
  // sampler-built series interchangeable with a snapshot-built one (§4.5).
  const snapDates = withSnaps.sim.history.snapshots.map(s => s.date.toISOString());
  assert.equal(withSnaps.sim.samples.length, snapDates.length - 1,
    'exactly one more snapshot than samples: the initial simStart snapshot');
  assert.deepEqual(
    withSnaps.sim.samples.map(s => s.date.toISOString()),
    snapDates.slice(1),
    'a sample must be taken at exactly the moments a snapshot would have been');
});

test("TELEMETRY-6: 'diffs' keeps every stateDiff and drops what nothing reads", () => {
  // The level exists for Monte Carlo's spending telemetry, which reads ONLY the journal's
  // per-reducer stateDiffs. 'full' also kept history snapshots, an execution graph and a
  // per-day journal state clone — ~470 MB an iteration, eight workers at once — and that
  // crashed the MC tab. The diffs must be exactly 'full's, or the spending cube moves.
  const full  = runAt('full');
  const diffs = runAt('diffs');
  const stateDiffs = (r) => r.sim.journal.journal.map(e => e.stateDiff);

  assert.ok(stateDiffs(diffs).some(d => d?.length > 0), "'diffs' must populate stateDiff (a null diff zeroes the spending cube)");
  assert.equal(diffs.journalEntries, full.journalEntries, 'same journal entries as full');
  assert.deepEqual(stateDiffs(diffs), stateDiffs(full), 'every stateDiff must match full exactly');

  assert.equal(diffs.sim.executionGraph, null, "'diffs' must not record an execution graph");
  assert.equal(diffs.sim.journal.snapshots, undefined, 'no level keeps per-day journal state snapshots (design 139 Q5)');
});

test("TELEMETRY-7: 'diffs' and 'full' publish EXECUTION_END(EVENT) without the event diff; no level clones state", () => {
  // Design 136 §5.2. The event-level diff was half of a 'diffs' run on the reference
  // plan, and its one reader is a workbench view. The levels still publish the message
  // (subscribers that count or date events keep working) but carry no diff: 'full' since
  // #823, where the graph panel merges the event's reducer diffs instead. Since §5.3 no
  // level carries a whole-state clone.
  const endEvents = (telemetry) => {
    const { sim } = loadScenarioSim({ simStart: SIM_START, simEnd: SIM_END, telemetry });
    const msgs = [];
    sim.bus.subscribe(`EXECUTION_${EXECUTION_PHASES.END}`, { kind: EXECUTION_KINDS.EVENT },
      msg => msgs.push(msg));
    sim.stepTo(new Date(SIM_END));
    return { sim, msgs };
  };

  const diffs = endEvents('diffs');
  assert.ok(diffs.msgs.length > 0, "'diffs' must still publish EXECUTION_END(EVENT)");
  assert.equal(diffs.msgs.length, diffs.sim.eventExecutions, 'one END message per event');
  for (const m of diffs.msgs) {
    assert.equal(m.stateDiff, null, "'diffs' must not diff state per event");
  }

  const full = endEvents('full');
  assert.equal(full.msgs.length, diffs.msgs.length, 'same events at both levels');
  for (const m of full.msgs) assert.equal(m.stateDiff, null, "'full' no longer diffs per event (#823)");
  for (const m of [...full.msgs, ...diffs.msgs]) {
    assert.ok(!('stateSnapshot' in m), 'no message carries a state clone (design 136 §5.3)');
    assert.equal(m.payload.data.stateBefore, undefined);
    assert.equal(m.payload.data.stateAfter, undefined);
  }
});

test('TELEMETRY-5: explicit opts still override the level', () => {
  // Back-compat: callers predating the levels set the switches directly.
  const { sim } = loadScenarioSim({
    simStart: SIM_START, simEnd: SIM_END, stepTo: SIM_END, telemetry: 'off',
  });
  assert.equal(sim.silent, true, "telemetry 'off' implies silent");
  assert.equal(sim.journal.enabled, false, "telemetry 'off' implies journal off");
  assert.equal(sim.history.enableSnapshots, false, "telemetry 'off' implies snapshots off");
});

// ─── Design 136 §5.3: the event diff from an event-start capture, not two clones ──

/** A bare sim at `full` whose END(EVENT) diffs, and the clone-based diff of each event. */
function eventDiffSim(register, { derivedMetrics = null } = {}) {
  const t0 = new Date(Date.UTC(2026, 0, 1));
  const sim = new Simulation(t0, {
    initialState: {
      metrics: { netWorth: 0, byPerson: { a: 0 }, hist: [] },
      acct:    { stateKey: 'acct', balance: 100, lots: [1, 2] },
      other:   { stateKey: 'other', balance: 5 },
      cash:    7,
    },
    opts: { telemetry: 'full', eventDiffs: true, inPlaceMutable: v => typeof v.balance === 'number', derivedMetrics },
  });
  register(sim);
  const got = [], want = [];
  let before = cloneState(sim.state);
  sim.bus.subscribe(`EXECUTION_${EXECUTION_PHASES.END}`, { kind: EXECUTION_KINDS.EVENT }, msg => {
    got.push(msg.stateDiff);
    const after = cloneState(msg.sim.state);
    want.push(diffStates(before, after));
    before = after;
  });
  for (let m = 0; m < 3; m++) sim.schedule({ type: 'TICK', date: new Date(Date.UTC(2026, m, 1)) });
  sim.stepTo(new Date(Date.UTC(2026, 5, 1)));
  return { got, want };
}

test('TELEMETRY-8: the event diff equals the clone-based diff for each way state changes', () => {
  const { got, want } = eventDiffSim((sim) => {
    sim.register('TICK', ({ state }) => {
      state.acct.balance += 10;                          // a handler writing a record in place
      return [{ type: 'MOVE' }];
    });
    sim.reducers.register('MOVE', (state) => {
      state.other.balance -= 1;                          // a reducer writing in place …
      const other = { ...state.other, balance: state.other.balance - 1 };
      return { ...state, other, cash: state.cash + 1,    // … then replacing that record (trap 2)
        acct: { ...state.acct, lots: [...state.acct.lots, 3] } };
    });
  }, {
    derivedMetrics: (state) => {                          // nested, in place (trap 1)
      state.metrics.netWorth = state.acct.balance + state.other.balance + state.cash;
      state.metrics.byPerson.a += 1;
      state.metrics.hist.push(state.cash);                // an array leaf, grown in place
    },
  });
  assert.equal(got.length, 3);
  assert.deepEqual(got, want);
  assert.ok(got.every(d => d.some(r => r.field === 'metrics.byPerson.a')), 'nested metrics write seen');
  assert.ok(got.every(d => d.some(r => r.field === 'acct.lots')), 'replaced array seen');
  // Recorded leaves are copies: a later write to live state does not rewrite them, and
  // they are not frozen, so the next in-place write to that live value still works.
  assert.deepEqual(got[0].find(r => r.field === 'acct.lots').after, [1, 2, 3]);
  assert.deepEqual(got.map(d => d.find(r => r.field === 'metrics.hist').after), [[8], [8, 9], [8, 9, 10]]);
});

test('TELEMETRY-9: SIM_VERIFY_DIFFS names an event write the capture does not cover', { skip: process.env.SIM_VERIFY_DIFFS !== 'on' }, () => {
  // Two levels down in a record: neither the reference nor the one-level copy sees it.
  assert.throws(() => eventDiffSim((sim) => {
    sim.register('TICK', ({ state }) => { state.acct.deep ??= { x: 0 }; state.acct.deep.x++; return []; });
  }), /event TICK: the dirty-key diff disagrees/);
});

// ─── Design 136 §7: the `stream` level ──────────────────────────────────────────

/** Run the standard scenario at `stream` with `sink` on the journal. */
function streamWith(sink) {
  const { sim } = loadScenarioSim({ simStart: SIM_START, simEnd: SIM_END, telemetry: 'stream' });
  sim.journal.addSink(sink);
  sim.stepTo(new Date(SIM_END));
  return { sim, journalEntries: sim.journal.journal.length };
}

/** A sink that keeps what it is handed, and asks for every payload or for none. */
const recordingSink = (wants) => {
  const seen = [];
  return { seen, add: (e) => seen.push(e), wantsPayload: () => wants };
};

test("TELEMETRY-10: 'stream' hands its sinks every entry 'diffs' keeps, and keeps none", () => {
  const diffs = runAt('diffs');
  const sink  = recordingSink(true);
  const stream = streamWith(sink);

  assert.equal(stream.journalEntries, 0, "'stream' keeps no entries");
  assert.equal(sink.seen.length, diffs.journalEntries, 'the sink sees every entry diffs keeps');
  assert.deepEqual(sink.seen.map(e => e.seq), diffs.sim.journal.journal.map(e => e.seq), 'in seq order');
  assert.deepEqual(sink.seen.map(e => e.stateDiff), diffs.sim.journal.journal.map(e => e.stateDiff),
    'every stateDiff matches diffs exactly');
  // A payload the sink asks for is the same pick a retained entry gets.
  assert.deepEqual(sink.seen.map(e => e.action.data), diffs.sim.journal.journal.map(e => e.action.data));
  assert.ok(sink.seen.every(e => e.id === null), "no entry UUID at 'stream'");
  assert.ok(diffs.sim.journal.journal.every(e => typeof e.id === 'string'), "'diffs' still gives every entry a UUID");
});

test("TELEMETRY-11: 'stream' picks no payload unless a sink asks for one", () => {
  const sink = recordingSink(false);
  streamWith(sink);
  assert.ok(sink.seen.length > 0);
  assert.ok(sink.seen.every(e => e.action.data === null), 'no sink asked, so no payload was picked');
});

test("TELEMETRY-10 (#823): at 'full' an event's reducer changes, from the execution graph, are its journal entries merged per field", () => {
  const { sim } = loadScenarioSim({ simStart: SIM_START, simEnd: SIM_END, telemetry: 'full' });
  sim.stepTo(new Date(SIM_END));
  const api = new GraphQueryApi(sim.executionGraph.graph);
  const events = [...api.getByKind('event')].filter(n => n.layer === 'execution');
  assert.ok(events.length > 100);
  // The journal, grouped by event execution: entries of one event share its date and event node.
  let checked = 0;
  for (const ev of events.slice(0, 400)) {
    const entries = sim.journal.journal.filter(e =>
      e.event.nodeId === ev.definitionId && e.date.getTime() === new Date(ev.timestamp).getTime());
    const want = new Map();
    for (const e of entries) for (const d of e.stateDiff ?? []) {
      const m = want.get(d.field);
      if (m) m.after = d.after; else want.set(d.field, { before: d.before, after: d.after });
    }
    const got = api.reducerChanges(ev.id);
    for (const g of got) {
      const w = want.get(g.field);
      assert.ok(w, `${ev.name}: ${g.field} is in the journal`);
      assert.deepEqual([g.before, g.after], [w.before, w.after], `${ev.name}: ${g.field}`);
    }
    if (got.length) checked++;
  }
  assert.ok(checked > 50, `events with reducer changes checked: ${checked}`);
});

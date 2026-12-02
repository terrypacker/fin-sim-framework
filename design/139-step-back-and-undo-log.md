# 139 — Step back without a replay: an event-level undo log

**Status:** COMPLETE 3 Dec 2026. Accepted (Q1–Q5 answered by the owner, §10); phases 0–3 built
(§8.1–8.4), and the reset leak phase 2 found is fixed (#811). Follow-ups are issues: interval-cadence
samples doubling on reset (#816) and a help topic for the time controls (#817). §2's
measurements were taken with throwaway probes on the reference plan, not with engine changes. The
two bugs §2.1 and §2.2 found are #809 and #810.

**Owner constraint (3 Dec 2026): no phase may make anything slower.** Every change keeps today's
performance or improves it. §8 orders the phases so that this holds at every commit.

**Related:** design 136 §8 (outlined phase 1d and the undo log; this design replaces §8.2 and
§8.3 and answers its Q5 and Q6), design 137 (reducers write the state they are given, which is
why a before-image must be a copy rather than a captured reference), design 78 (telemetry levels),
design 16 (the journal and its `stateDelta` contract), design 101 (watchlists), design 39 / 81
(rollouts from a snapshot).

## 1. The problem

The workbench's **step back** replays the run from the start. `TimeControls.stepBack()` and
`rewindTo()` both end in `_doRewindTo`. That clears the journal, the chart and the timeline,
restores snapshot 0 and replays at `full` telemetry up to the target. One step back near the end
of the reference plan replays all 10,824 events. That takes ~9.7 s headless today, and more in the
browser with the panels attached.

What a user wants from it:

- **Step back one position** and see the state, the journal and the panels as they were.
- **Rewind to a date** with the slider or timeline, quickly enough to scrub.
- **Reverse debugging.** When paused at a breakpoint inside an event, step back over the last
  reducer and inspect the state just before it ran.

Design 136 §8 proposed two mechanisms for this: restore the nearest checkpoint and replay a few
events (phase 1d), and later an undo log. The measurements below show that the undo log alone is
the simpler design, and that the checkpoints it would have relied on are broken.

## 2. Measured before writing this (3 Dec 2026, reference plan)

### 2.1 The history checkpoints are taken inside events

`SimulationHistory` takes a checkpoint every `snapshotInterval` (12) increments of
`eventCounter`. The increment and the checkpoint sit **inside the handler loop** of `execute()`,
so the counter counts handler runs, not events:

| | |
|---|---|
| events | 10,824 |
| events with more than one handler | 10,207 |
| `eventCounter` at the end | 43,529 |
| checkpoints taken | 3,628 (one every ~3 events, not "~1/year" as the comment says) |
| checkpoints taken **before the event's last handler** | **2,731** |

A mid-event checkpoint holds a state in which some of the event's handlers have run and others
have not. The event has already been popped from its saved queue, and derived metrics have not yet
run. **Restoring one and running to the end gives a different final state from a fresh run.**
The one end-of-event checkpoint tested gives the same state. Every caller of these
checkpoints is affected: `rewindToDate`, `branch()`, and the field-series backfill (whose points
are then mid-event states).

The workbench's step back does not restore them. It only scans them for the previous date, which
is why this has gone unnoticed.

### 2.2 What a checkpoint does not capture

- `nextEventInstanceId`. After a restore, events are scheduled with different ids than in the
  original run (10,868 at the end of a fresh run, 16,241 after a restore and re-run). Ids reach the
  journal.
- The execution counters. `rewindToStart` resets them, but a restore to any other checkpoint does
  not.
- The queue's event `data`. `takeSnapshot` copies each queued event one level deep and shares its
  `data` object. `Simulation.cloneQueue` copies `data` too (design 39 §14.9.4), because code that
  rewrites queued data in place would otherwise write into the snapshot.

Two more problems sit outside the checkpoint:

- **The journal's `seq` is never reset.** `_doRewindTo` empties `journal.journal` but leaves
  `journal._seq` and `journal.snapshots`. After a step back, the replayed entries carry higher
  `seq` numbers than a fresh run gives them. The per-day journal snapshots also keep `seq` values
  from the first pass, so `snapshotBefore(seq)` pairs a snapshot with the wrong entries.
- **Memory.** A `full` run grows the heap by **~1.6 GB**. The history checkpoints alone are
  ~790 MB (measured at the `metrics` level, which keeps only them). `diffs` grows by 182 MB, so
  most of the remainder is the per-day journal snapshots.

### 2.3 The journal's diffs cannot be run backwards

Each journal entry's `stateDiff` records `before` and `after` values. That is not an undo log:

- `_walk` skips the `credits` and `debits` keys;
- a missing key and a `null` value both record as `null`;
- re-adding a deleted key appends it at the end, so key order (and with it the state's JSON) is
  not restored;
- at `off` and in MC (`silent`), no diff is computed at all.

Undo needs its own before-images.

### 2.4 An event-level undo log, prototyped

A throwaway probe wrapped `execute()` and recorded, for each event, the old value of every
top-level state key the event changed:

- **Copy-on-write keys:** the old reference. Nothing writes into it afterwards, so it is still
  the value from before the event.
- **In-place records** (a numeric `balance` or a `stateKey`, the same rule as design 136 §6.5):
  a one-level copy taken at event start, kept only if the record changed.
- **`metrics`:** a copy taken at event start. Derived metrics write it in place after the
  reducers run (design 136 §8.3 predicted this).
- **Key order**, kept only when the event added or removed a top-level key (35 events in the run).

Then it undid the run backwards from the end, and at every 97th event compared the state with a
fresh run stopped at that event.

| | |
|---|---|
| run time, `off` | 0.68 s → 1.04 s (the probe copies every in-place record at every event; §4.2 copies only what is about to be written) |
| heap for the whole run's log | **~52 MB** (checkpoints: ~790 MB) |
| top-level keys changed per event | ~4.0 |
| points compared | 113, from the last event back to the first |
| **state byte-identical to a fresh run** | **113 of 113** |
| time to undo 97 events | ≤ 0.1 ms |

The probe covered state only, not the queue, RNG, clock, ids, counters or observers; §4 adds
those. Two traps came up on the way to 113 of 113, and the design has to handle both:

1. **`metrics` is written in place outside any reducer.** Before it was added, every comparison
   differed in `metrics` alone.
2. **A record mutated in place and then replaced in the same event.** The old reference then
   holds the event's partial writes, not the values from before the event. The before-image must
   be the copy taken when the record is first written. Using the old reference failed at one point
   (two savings accounts), and undoing further back made those accounts correct again. A trap on
   writes into replaced records found none, which rules out stale writers.

## 3. Principle

**Undo at the granularity of an event. Reach any finer position by undoing the event and
replaying part of it.**

An event is the engine's unit of consistency: derived metrics, the clock and the queue are
consistent at its end and nowhere inside it. Before-images per event are small (~4 keys) and
exact by construction. Replaying one event costs ~1 ms even at `full` (9.7 s / 10,824 events), so
positions inside an event, such as a reducer breakpoint, are reached by replay and need no
reducer-level log.

**Observers are cut back by sequence, not rebuilt.** Everything a panel accumulates is truncated
to the position undo returns to. Nothing is replayed in order to rebuild an observer.

## 4. The log

### 4.1 One record per event, opened before the event runs

The record is opened when the event is popped, not when it finishes. A pause at a breakpoint
leaves the event half-run, and undoing a half-run event works the same way as undoing a complete
one: put back what has been written so far.

| Field | Restored by |
|---|---|
| the popped event, with its `instanceId` | re-inserting it into the queue |
| queue operations made during the event: ids scheduled, and events removed (`unschedule`, `removeByKey`, the terminal tax flush) | removing the scheduled ids and re-inserting the removed events (`IndexedMinHeap` already removes by key) |
| `currentDate`, `rngState`, `nextEventInstanceId` | assignment |
| execution counters (`eventExecutions`, `handlerExecutions`, `actionExecutions`, `reducerExecutions`, `_executionCounts`) | assignment (the map is copied at event start; it is small) |
| `history.eventCounter`, the sampler's position (`_samples.length`, `_sampleYearIndex`, `_eventsSinceSample`) | truncation and assignment |
| journal `seq` at event start | the journal cut-back (§5) |
| state before-images (§4.2) | writing them back, in reverse order of capture |
| top-level key order, only when the event added or removed a key | rebuilding the state object in that order |

`useRngStreams` substreams need no entry. `keyedRng` derives each generator from
`(seed, label, year)` at the call site, and no handler was found holding one across events.

### 4.2 State before-images

- **Copy-on-write top-level keys.** At event start, keep the top-level references (one
  `Object.values` of ~200 keys, as `captureForDiff` already does per reducer). At event end, log
  the old reference for each key whose reference changed.
- **In-place records: copied at first write.** A record a `mutatesInPlace` reducer can write
  (`inPlacePredicateFor`, design 136 §6.6) is copied one level deep **before the first such
  reducer runs in the event**, and only the first time in that event. A later replacement of the
  same key logs that copy, never the old reference (trap 2 in §2.4).
- **`metrics`** is copied before derived metrics run, and only when it is about to be written.
- **Writes outside reducers.** Derived metrics is the only one measured. The verification mode
  (§7) is what finds any others.

The bound is the one design 136 §6.5 already relies on: below its first level, a record is
copy-on-write. Something that mutates a record's nested array in place breaks the diff today too,
and `SIM_VERIFY_DIFFS` catches it there. §7's `UNDO_VERIFY` catches it for undo.

### 4.3 When the log runs

The log is a switch of its own (`opts.undo`), independent of the telemetry level, because 1b's
capture does not run at `off`.

- **Workbench:** on, at `full`.
- **Monte Carlo, the optimizer and CLI runs:** off. Nothing in them steps back, and the switch
  must cost nothing when off. This is a counting gate (§7).
- **Rollouts:** off in this design. §9 records what a later design could do with it.

### 4.4 Forward after back

Stepping forward after an undo re-executes the next event. The sim is deterministic, so this is
the original event, and no redo log is kept. Each event re-executed pushes a fresh record on the
log, which therefore always runs from the start of the run to the current position.

**A workbench edit to live state or parameters while stepped back** produces a future that the
log never recorded. An edit is not an event, so undo cannot pass back over it. Q4 decides what
happens.

## 5. Observers

What accumulates during a run, and how each part is cut back to an event boundary:

| Piece | Cut back by |
|---|---|
| journal entries | `seq`: drop entries at or after the record's `seq`, and reset `_seq` to it |
| journal per-day snapshots | drop those with `seq` at or after it (or retire them, Q5) |
| execution graph, runtime layer | the runtime nodes and edges created after the record's execution position; `GraphRecorder` appends in order |
| `SimulationHistory` checkpoints | drop those after the position (Q3) |
| chart history, `FieldSeriesStore`, watchlist capture | date: drop points after the position's date. Points from the same date are dropped by count, which needs each store to keep its points in append order |
| timeline | date, like today's `reset()` but partial |
| bus history (`keepHistory`) | message count at event start |
| panels that only read `sim.state` on `EXECUTION_END` (holdings, allocation, bonds, pools, paycheque, securities, field P&L, MPC cockpit) | nothing to cut back; they re-render on the new message below |

The sim publishes one new bus message, **`SIM_REWOUND { date, seq, eventIndex }`**, after an
undo. An accumulating store implements `truncateTo({ seq, date, eventIndex })`. A re-rendering
panel treats `SIM_REWOUND` as it treats `EXECUTION_END`. The store list above is from a grep of
`sim.bus.subscribe` (3 Dec 2026). A store added later that forgets `truncateTo` shows its
post-rewind points twice, and the round-trip gate in §7 checks the store series.

## 6. Step back, rewind and reverse debugging

- **`sim.undoEvent()`** undoes the newest record and publishes `SIM_REWOUND`.
  **`sim.undoTo(date | { eventIndex })`** undoes while the newest record lies past the target.
  Undoing the whole reference plan from end to start takes ~110 ms (§8.2), so there is no
  "far rewind" case that needs a checkpoint.
- **`TimeControls.stepBack()` and `rewindTo()`** call `undoTo` instead of `_doRewindTo`. A
  rewind to the start keeps today's `reset()`, which needs no log.
- **Step back's granularity is unchanged.** Step forward runs to the next event's date, which
  runs every event on that date, and step back returns to the previous date.
- **Reverse debugging** (paused inside an event, at a handler, action or reducer breakpoint):
  undo the half-run event, then replay it with a one-shot pause one reducer earlier than the
  current one. The breakpoint machinery (`pendingExecution`, `resuming`) already supports
  stopping at a reducer. It needs a "stop at the n-th reducer run of this event" variant instead of
  a node id. Q1 decides how the UI exposes it.

## 7. Gates

Exactness gates. The sim is bit-deterministic, so the comparisons are byte-for-byte:

- **UNDO-1, undo lands where a fresh run lands.** For every event k of a short committed
  scenario, and at sampled k on the goldens: run to the end, undo to k, and compare with a fresh
  run stopped at k. The comparison covers the state's JSON, the queue (ids, dates, data), the RNG
  position, `nextEventInstanceId`, the counters and the journal (masking UUIDs, as the design 137
  gates do).
- **UNDO-2, forward, undo, forward equals forward.** Run to the end, undo to k, run to the end
  again. Final state, journal, execution graph and every store series are identical to a single
  run.
- **UNDO-3, half-run events.** For a sample of reducer breakpoints, undo the paused event and
  compare with a fresh run stopped before that event.
- **`UNDO_VERIFY=on` in the test scripts**, alongside `SIM_VERIFY_DIFFS`. At every event it
  clones the state at event start, undoes the event straight after it runs, compares, and
  re-executes the event. This names the event (and so the handler) that leaked a write outside the
  log, which is how §2.4's traps were found.

Cost gates, as design 136 §9.2 has them: counting work, not timing it.

- With `undo` off, zero log records and zero first-write copies a path.
- With `undo` on, zero whole-state clones per event from the log.

## 8. Phases

**Phase 0: fix the checkpoints and the journal `seq`** (#809, #810). Independent of the log and
small. It is faster than today: checkpoints are counted per event, not per handler run, so a
`full` or `metrics` run takes ~4× fewer whole-state clones.

- Count events, not handler runs, and take the checkpoint after derived metrics at the end of the
  event.
- Capture `nextEventInstanceId` and the counters, and copy queued `data` the way `cloneQueue`
  does.
- Reset `_seq` and the per-day journal snapshots wherever the journal is cleared for a replay.
- Sim output is unchanged (checkpoints observe, they do not compute), so the goldens stay
  byte-identical. The field-series backfill moves from mid-event to end-of-event states, which
  corrects it.
- Gate: restoring any checkpoint and running to the end equals a fresh run (today 2,731 of 3,628
  fail that).

### 8.1 Phase 0 as built (3 Dec 2026)

- **`Simulation.execute`:** the checkpoint and the `interval` sampler now run once per event, after
  derived metrics. `eventCounter` counts events. `_eventsSinceSample` still only needs to be
  non-zero, and is bumped once for an event with handlers, so the `year-boundary` sampler is
  unchanged. The `interval` sampler moves with the checkpoint, keeping design 78 §4.5's "same
  cadence, same point". No production caller uses it (MC and the workbench use `year-boundary`).
- **`SimulationHistory.takeSnapshot` / `restoreSnapshot`:** also carry `eventCounter`,
  `nextEventInstanceId` and the execution counters, and copy queued `data` via `cloneQueue`.
- **`Journal.reset()`:** clears the entries, `_seq` and the per-day snapshots together.
  `TimeControls` calls it instead of emptying the array.
- **Tests:** `tests/unit/checkpoint-consistency.test.mjs`.
  - CKPT-1: the counter counts events, and no checkpoint splits an event.
  - CKPT-2 and CKPT-3: every checkpoint, restored and run to the end, equals a fresh run in state,
    ids and counters. CKPT-3 runs on the default plan.
  - CKPT-4: a checkpoint's queued `data` is its own.
  - JRN-RESET: `Journal.reset()`, and a rewind numbers entries as the first run did.
  - The time-controls viz test now uses a real `Journal`.
  - Mutation-checked: the old `execute` fails 3 of these tests and the old history class fails 2.
- **Outputs byte-identical to HEAD** on the reference plan: the final state, ids and counters at
  `off` and `full`, the `full` journal (UUIDs masked, including those embedded in
  `executionId`), and an 8-path MC arm file with spending, mix and consumption. `npm test`
  passes.

Speed and memory, reference plan, one path, HEAD and this change run alternately:

| level | HEAD | phase 0 |
|---|---|---|
| `off` | 717–746 ms | 716–739 ms (noise) |
| `diffs` | 1.24–1.27 s, 182 MB | 1.24–1.26 s, 182 MB |
| `metrics` | 2.03–2.06 s, 788 MB | **1.09–1.13 s, 227 MB** |
| `full` | 10.3–10.7 s, 1.60 GB | **9.1–9.2 s, 1.04 GB** |

Checkpoints: 3,628 → 903.

### 8.2 Phase 1 as built (3 Dec 2026)

**Engine.**
- `src/simulation-framework/undo-log.js` holds the log (`UndoLog`). `Simulation` gains
  `opts.undo` (`true` or `'verify'`), `enableUndo()`, `undoLog`, `undoEvent()` and `undoTo(date |
  { eventIndex })`.
- Each hook in `simulation.js` is one `if (this._undo)` check:
  - the pop in `stepTo` and the terminal tax flush open a record;
  - `schedule`, `unschedule`, `_nextExecutionId`, `_makeExecutionId` and `_noteUnreducedAction`
    note what they change;
  - declared reducers, declared handlers and derived metrics take their first-write copies;
  - the end of `execute()` closes the record.
- A checkpoint restore clears the log.

**Restoring.** Undo writes an in-place record's copy back into the original object, so object
identity survives. The state object itself is kept. Key order is rebuilt only for the 35 events
that add or remove a top-level key.

**Handlers write in place too (§4.2).** The first full-suite run under `UNDO_VERIFY` found
`FxTransferToHandler`, which tops up its source through `replenishSavings` before emitting
anything. Handlers now declare `static mutatesInPlace`, as reducers do (design 136 decision 9).
- A plain function passed to `sim.register` cannot declare, so it is treated as declared.
- The engine's own recurring-event closures are marked queue-only (`markQueueOnly`). The
  reference plan's 10,207 plain-function calls are all of that kind.
- Copying before every handler instead was measured, and rejected: it cost another ~300 ms a
  lean path.
- `help/nodes/reducer.md` no longer calls reducers the only thing that changes a balance.

**`metrics` is deep-copied** at its first touch in the event, whoever touches it first.

**Gates.** `tests/unit/undo-log.test.mjs`:
- UNDO-0: off by default.
- UNDO-1, on the default plan:
  - undoing to 14 dates across the run equals a fresh run to each date, in state, queue, RNG,
    ids, counters, journal and its per-day snapshots;
  - undoing every event returns the loaded state.
- UNDO-2: forward, undo, forward equals forward.
- UNDO-3: undoing a half-run event paused at a reducer breakpoint.
- UNDO-4 to UNDO-9: the two §2.4 traps, declared and plain-function handlers, two leaks that
  `UNDO_VERIFY` must name, a queue `unschedule`, and checkpoint restore.
- Mutation-checked: each of these hooks, removed, fails at least one test: the first-write copy
  rule, `beforeMetrics`, the handler hook, the reducer hook, the `unschedule` note and the
  execution-count note.

**`UNDO_VERIFY=on` over the whole unit suite** (8,312 tests, every sim with the log on and every
record checked) passes. It takes ~8 minutes against ~1 for the plain run, so it is **not** in
`npm test`. It is the check to run after touching a handler or reducer that writes in place: `npm run test:undo`. This
departs from §7, which put it in the test scripts: its cost is the reason. On the reference plan
it passes all 10,824 events.

**Outputs, with the log off, are byte-identical to phase 0:** the final state, ids and counters
at `off` and `full`, the `full` journal (UUIDs masked), and an 8-path MC arm file with spending,
mix and consumption. The final state and journal are also identical **with the log on under
`UNDO_VERIFY`**, so the log changes nothing it observes. `npm test` passes.

**Cost.**

| reference plan, one path | log off (phase 0 → phase 1) | log on |
|---|---|---|
| `off` | 741–869 → 748–754 ms (noise) | ~0.90–0.93 s, +71 MB |
| `diffs` | 1.30–1.31 → 1.28–1.34 s (noise) | — |
| `metrics` | 1.13–1.14 → 1.13–1.14 s | — |
| `full` | 9.51–9.54 → 9.53–9.61 s, 1.04 GB both | ~+2.5%, +40 MB |
| undo the whole run (10,824 events) | | ~110 ms |

The log costs ~+170 ms a lean path when on, and nothing when off. Phase 2 turns it on only in the
same change that removes the checkpoints (~0.4 s and ~790 MB at `metrics` before phase 0, ~227 MB
now) and the per-day journal snapshots, so the workbench comes out ahead. Where the log's own
time goes: the per-event key pass at the end (~60 ms, already positional), the first-write copies
(68,592 taken, 4,736 kept), and GC.

### 8.3 Phase 2 as built (3 Dec 2026)

**The workbench runs with the log on** (`buildSim({ undo: true })`). Other callers keep it
off unless they ask; a `full` run without the log is unchanged.

**What the log replaced.**
- **History checkpoints:** with the log on, only the start checkpoint is taken, because
  `reset()` restores it. A sim without the log (the `metrics` level, scripts) keeps them.
  So does a sim whose log was turned on only by `UNDO_VERIFY`: verify observes, and
  must not change what else the run keeps. The first `test:undo` run caught this, in
  seven checkpoint tests.
- **Per-day journal snapshots:** retired at every level. `Journal.addSnapshot` and
  `snapshotBefore` are gone; nothing read them.
- **`rewindToDate`:** undoes when the log is on.
- **`branch()`:** now copies the live state. It used to copy the latest checkpoint, which
  could be up to `snapshotInterval` events old.

**The engine record now also covers:**
- **The sampler's position.** It is taken before stepTo files the year-boundary samples
  due before an event (`markSamples`), so those samples are undone with the event. A
  year-boundary rewrite only touches the last record, so the record keeps that one.
  `undoTo(date)` ends with the sample a fresh `stepTo(date)` files where the clock
  stops.
- **The execution graph.** The pending SCHEDULES edges are restored per record. The
  nodes the undone events created are the newest in the graph's insertion order, so
  they are removed once per rewind (`trimObservers`).
- **Bus history:** nothing to do. No bus is built with `keepHistory`.

**SIM_REWOUND** (`SimRewoundMessage { date, seq, eventIndex }`) is published once per
`undoEvent` or `undoTo`, and only when something moved. Its readers:

| Reader | On SIM_REWOUND |
|---|---|
| chart | draws what is still queued, then `truncateTo(date)`: points and rate samples after the date go, the date's own point stays |
| field-series store | `truncateTo(date)`; its backfill now reads the log (`UndoLog.seriesOf`), one point per event date, so it no longer shows the coarse badge |
| exec history, lineage | re-render from the trimmed graph |
| holdings, allocation, bonds, pools, paycheque, securities, field P&L, MPC cockpit, spending, watchlist | `onSimStateChange(bus, fn)`, which subscribes to EXECUTION_END(EVENT) and SIM_REWOUND together |
| timeline, state panel, dashboard cards | driven by TimeControls: the timeline re-reads the shortened journal (its filters and expansion survive), and `onReset` repaints the other two |

**TimeControls.**
- Step back and the slider undo back, or run forward with breakpoints off.
- They never go further back than the log reaches. An edit applied to the live sim
  (`SimulationSync`) clears the log (Q4), so step back stops at the edit.
- Step back without step history goes to the newest logged event before the clock.
- A sim without the log keeps the old replay.

**Gates.**
- `tests/unit/undo-log.test.mjs` adds, on the default plan with a year-boundary sampler:
  - samples and the execution graph in the UNDO-1/2 comparisons;
  - UNDO-10: one SIM_REWOUND per rewind;
  - UNDO-11: `seriesOf` equals a fresh run per date;
  - UNDO-12: `rewindToDate` and `branch()`.
- `tests/viz/step-back-undo.test.mjs` covers TimeControls with a real sim (no replay,
  the edit floor, forward, the old path), `ChartView.truncateTo`, the field-series
  store and `onSimStateChange`. The chart presenter test covers draw-then-truncate.
- Checked in the browser: on the default scenario, stepping forward and back, and the
  slider from 60% back to 25%. The result matched a reset and replay to 25% in net
  worth, journal, log and samples, and the chart and field series ended at the date.

**Outputs are byte-identical to phase 1:** the final state and ids at `off` and
`full`, and the `full` journal (UUIDs masked), both with the log off and with it on;
plus an 8-path MC arm file with spending, mix and consumption.

**Cost** (reference plan, one path, phase 1 vs phase 2, run alternately):

| | phase 1 | phase 2 |
|---|---|---|
| workbench `full` run (sampler, log on in phase 2) | 9.5–10.0 s, 1.04 GB | 8.3–8.8 s, 0.50 GB |
| step back to the midpoint | 5.1–5.5 s (replay) | ~150 ms (undo) |
| `off` (8 runs each) | mean 715.5 ms | mean 714.6 ms |
| `diffs` | 1.23–1.24 s, 182 MB | 1.23–1.24 s, 182 MB |
| `metrics` | 1.08–1.09 s, 227 MB | 1.08–1.09 s, 227 MB |

**Found, then fixed (#811):** `reset()` restored the start checkpoint but left the
previous run's execution-graph nodes in the graph, as it always had, so a reset and
replay held both runs' nodes (850 MB of heap where one run holds 500 MB). Now:
- `rewindToStart()` clears the runtime layer and the recorder's open state.
- `Graph.clearLayer` rebuilds its maps from what stays when the layer is most of the
  graph, and marks the query indexes for their lazy rebuild, instead of deleting
  entry by entry.
- On the reference plan, a reset now takes ~31 ms. It took ~1 ms when it leaked, and
  278 ms with one `removeNode` per node. Reset plus replay is unchanged within noise
  (8.0–8.4 s against 8.1–8.3 s), and the heap after the replay is 500 MB, not 850 MB.

**Found in the closing review, not fixed (#816):** `rewindToStart()` also leaves the sampler's
records, so an `interval`-cadence sampler files every sample twice after a reset and replay (28 →
56 on an 18-month run). The workbench's `year-boundary` sampler upserts by year and is unaffected.

### 8.4 Phase 3 as built (3 Dec 2026)

**Step back one reducer** (Q1): when the workbench is paused inside an event, the
existing step back button now goes back one reducer.

**Engine.**
- `_eventReducerRun` counts the reducer runs of the event in progress. It is reset as
  each event starts, both in stepTo and in the terminal tax flush.
- Every mid-event pause (handler, action, reducer) saves the count in
  `pendingExecution.reducerRun`.
- `control.pauseAtReducerRun` is a one-shot pause before the n-th reducer run of an
  event, whatever the breakpoints say.
- `sim.stepBackReducer()` undoes the half-run event, then runs it again with
  breakpoints off, to a pause before the reducer that ran last. Breakpoints are off so
  that one set earlier in the same event cannot stop the replay short.
  - The re-pause publishes BREAKPOINT_HIT, as any pause does.
  - Paused before the event's first reducer, it undoes the event whole and leaves the
    sim before it, unpaused.

**Workbench.** `TimeControls.stepBack()` calls `stepBackReducer` when the sim is paused
inside an event and the log is on; otherwise it takes a date step as before. The
button clears the pause banner when the step leaves the sim unpaused. Step forward is
unchanged: it resumes to the next breakpoint, or to the end of the date.

**Gates.**
- `tests/unit/undo-log.test.mjs`:
  - UNDO-13: back one reducer at a time to the event start, then forward to the same
    breakpoint.
  - UNDO-14, on the default plan: three reducer step backs, each equal to a fresh run
    paused at the same reducer run of the same event (state, queue, RNG, ids, counters,
    samples, execution graph, journal), then on to the end equal to a run that never
    paused.
  - UNDO-15: a breakpoint earlier in the event does not stop the step back.
- `tests/viz/step-back-undo.test.mjs`: TimeControls goes back by reducer while paused,
  then by date.
- Mutation-checked: removing the per-event reset of the counter, or leaving breakpoints
  on during the replay, fails at least one test. A restore of the counter on resume
  was dropped: nothing runs between a pause and its resume, so it could not matter.
- Checked in the browser on the default scenario: paused at a reducer breakpoint, step
  back paused at the reducer before (the status bar followed), the next undid the
  event (STOPPED), and the next was a date step. No console errors.

**Outputs are byte-identical to phase 2** (final state, ids, `full` journal).

**Cost.**
- A reducer step back on the reference plan takes 0.6–1.4 ms: undo one event, replay
  part of it.
- The counter is one increment per reducer run at every level. Against phase 2,
  `off` averaged 716.1 ms (phase 3) vs 715.4 ms (phase 2) over 8 runs each, and the
  workbench `full` run took 8.24–8.26 s (phase 3) vs 8.23–8.30 s (phase 2). Both are
  within noise.

**Phase 1: the log in the engine.** `opts.undo`, the per-event record, `undoEvent` and `undoTo`,
`UNDO_VERIFY`, and the UNDO-1 to UNDO-3 gates, all headless. **`opts.undo` defaults to off and
nothing turns it on in this phase**, so no run pays for it; the cost gate (§7) shows zero records
and zero copies with it off. It also measures the real cost with first-write copies, against the
probe's 0.68 → 1.04 s upper bound.

**Phase 2: the workbench, in one change.** Turning the log on costs time per event, so it ships
in the same change that removes what it replaces:

- `truncateTo` on each accumulating store, `SIM_REWOUND`, and `TimeControls` moved onto `undoTo`;
- the history checkpoints dropped (Q3; ~1.3 s of cloning and ~790 MB on the reference plan);
- the per-day journal snapshots retired (Q5; most of the remaining ~600 MB);
- the log turned on.

Gate: a `full` run of the reference plan is no slower and uses less memory than before the change.
Step back goes from ~10 s to the cost of re-rendering the panels.

**Phase 3: reverse debugging** with the existing step back button (Q1): the n-th-reducer pause.

## 9. Not in this design

Design 136 §8.3 listed further uses of an undo log. They are recorded here so that phase 1's
interface can be checked against them, but each needs its own design:

- **Rollouts that undo instead of clone.** The optimizer and MPC compile a fresh sim per candidate
  (`_seededSim`) because a candidate changes params, and much of what params decide is fixed at
  compile time (the derivation manifest). Undo only helps where a candidate can be applied to a
  running sim.
- **Shared prefixes for lever grids and paired runs** with dated levers (designs 81 and 112):
  run to the lever's date once, then apply, run and undo for each cell. The same restriction
  applies.
- **Steps 2 and 3 of design 136 §10**, the flat layout and WASM. There an undo record becomes
  (position, old value) pairs. The per-event record and its contract carry over unchanged.

## 10. Decisions

Accepted 3 Dec 2026:

1. **The undo log replaces design 136's phase 1d** (restore a checkpoint, then replay). It is
   exact by construction, needs no replay to rewind, and costs ~52 MB against the checkpoints'
   ~790 MB (§2.4).
2. **One record per event, opened when the event is popped.** Positions inside an event are
   reached by undoing the event and replaying part of it (§3, §6).
3. **An in-place record's before-image is copied at its first write in the event**, never taken
   as the old reference (§2.4 trap 2, §4.2).
4. **The log is its own switch (`opts.undo`)**, on in the workbench and off in MC, the optimizer
   and the CLI (§4.3).
5. **Observers are cut back through `truncateTo` and `SIM_REWOUND`**, never rebuilt by replay (§5).
6. **Phase 0 ships first, on its own**, because the checkpoint and `seq` bugs are wrong today
   whatever is decided about the log (§2.1, §2.2, §8).
7. **`UNDO_VERIFY` runs over the whole unit suite as `npm run test:undo`**, not inside `npm test`
   (as built, §8.2: ~8 minutes against ~1). The gate tests run with verify on in `npm test`.
8. **No phase makes anything slower** (owner). §8's ordering holds this: the log stays off until
   the change that removes the checkpoints and the per-day journal snapshots turns it on.

Owner answers:

- **Q1.** No extra control. When paused inside an event, the existing step back button steps
  back one reducer. Otherwise it steps back one date. Both routes cost the same: undo, then replay
  at most one event.
- **Q2.** Step back stays a date step. A one-event step costs nothing to compute (one undo record,
  or one `execute`), but it would need a control or a change to what the buttons mean, and Q1
  prefers neither. `undoEvent` exists in the API for phase 3 to use.
- **Q3.** The history checkpoints are dropped in the workbench (phase 2). Their other readers move
  to the log or lose the feature: the field-series backfill reads the log, and `rewindToDate`
  becomes `undoTo`. `branch()` and the `metrics` telemetry level are checked for callers in
  phase 2.
- **Q4.** A workbench edit made while stepped back clears the log, so step back stops at the edit.
- **Q5.** The per-day journal snapshots are retired (phase 2).

# 136 — Monte Carlo with full telemetry in seconds, step 1: telemetry that costs what changed

**Status:** ACCEPTED AS BUILT 3 Dec 2026 (owner; §11). Closed. What remains is tracked as issues:
phase 1a part 2 (§5.3) was #814 and is built (3 Dec 2026), phase 1c (§7) was #813 and is built (4 Dec 2026, §7.5), and the probe and work-count gates (§9.1–9.2)
were #815 and are built (4 Dec 2026, §9.5). Phase 1d and the undo-log outline (§8.2–8.3) were superseded by design 139, and step 2
(§10.1) by design 137; step 3 (§10.2) is not scheduled (design 137 §7.1).

Phase 1a part 1 (§5.2), phase 1b (§6, as built in §6.5) and Q7
(§6.6) BUILT 2 Dec 2026, then the `next` strip copy (§6.7): MC `spending` on the reference plan
96 s → 41 s → 23 s → 17 s → **15 s** for 8 paths (13 s → **11 s** with spending off), outputs
byte-identical; one `diffs` path 11.6 s → **2.1 s** against
1.6 s at `off` (1.31×). Step 1 (§4–§9) is specified here, in four phases: 1a–1c make
telemetry cheap, 1d (§8.2) uses them to make step back cost a few events instead of a replay from
the start. An undo log (§8.3) and steps 2 and 3 (§10) are outlined so that step 1's decisions can be
checked against them; each gets its own design before it is built.

**Related:** design 78 (telemetry cost: the levels, `snapshotForDiff`, the rejected MutationTracker
extension in §5.3, and the §8.2 candidates this design picks up), design 89 (the spending cube that
MC's `spending` telemetry feeds), design 16 (the journal and its `stateDelta` contract), design 101
(watchlists, which capture from the per-event snapshot), design 74 / 89 §21.7 (the MC runner and its
worker pool), design 100 (paired A/B runs).

## 1. The goal

Iterate on a scenario and see the result of an edit while still thinking about it:
**n = 1000 Monte Carlo paths, with full telemetry, in a few seconds**, in the browser, from GitHub
Pages, with the existing JS UI.

"Full telemetry" means what the MC `spending` option asks for today: the per-reducer journal with
`stateDiff`, from which the spending cube is built (design 89). The cheaper outputs (the yearly
sampler series, the asset mix, consumption) already cost almost nothing.

The budget, for 8 worker threads:

| | |
|---|---|
| Wall time for n = 1000 | ~3 s |
| Per path, per core | 3 s × 8 / 1000 ≈ **24 ms** |
| Per reducer run, at today's ~64k reducer runs a path | ≈ **370 ns** |

## 2. Where a path's time goes today

Measured 2 Dec 2026 on the reference plan, a private real plan that is not in the repository (it
plays the role `scenarios/fin-sim-scenarios.json` played in design 78). A 2026–2070 run, single
thread. `off` and `full` are one headless `stepTo` each; `diffs` is the MC runner's own figure
(`mc-run --spending`, 8 paths in 95 s), so it includes the per-path setup and the cube:

| | `off` | `diffs` (MC `spending`) | `full` (workbench) |
|---|---|---|---|
| Per path | **1.65 s** | **~11.9 s** | 14.8 s |
| Events / reducer runs | 10,824 / 64,230 | same | same |
| Per reducer run | ~26 µs | ~185 µs | ~230 µs |
| n = 1000 on 8 cores | ~3.5 min | ~25 min | — |
| Gap to the 24 ms budget | ~70× | **~500×** | — |

State is 200 top-level keys and ~122 KB as JSON.

**At `diffs`, 76% of the time is `state-utils.js`** (`walk`, `deepClone`, `diffStates`,
`snapshotForDiff`). Attributed to the engine call site that caused it:

| Call site | Share of the whole run | What it does |
|---|---|---|
| `Simulation.execute()` | **52%** | `cloneState` of the whole state at every event end, plus `diffStates` of that clone against the previous one, for the `EXECUTION_END(EVENT)` bus message |
| `Simulation._processReducers()` | **23%** | `snapshotForDiff` before each untracked reducer, `diffStates` after it |

Nothing at `diffs` reads the per-event snapshot or diff. The spending cube reads the journal, and
the journal records the *reducer* diffs only (§5.1). So half of the MC `spending` run is spent
producing a message with no reader.

**At `off`**, the rest of the gap is engine bookkeeping rather than financial math: ~36% is the two
whole-state copies every reducer makes (`Reducer.newState`'s `{ ...currentState, ...toAdd }` and
`_processReducers`' rest-destructure that strips `next`), ~9% is `instrumentOf` building a merged
holding-plus-security object on every call, ~10% is derived metrics recomputed after every event.
The two tax modules together are under 3%. That is step 2's subject (§10.1), not this design's.

## 3. Three steps, and why this order

1. **Telemetry that costs what changed** (this design). Bring `diffs` to within a small factor of
   `off`. Language-independent: copying 122 KB about 10,800 times a path is ~1.3 GB of memory
   traffic, which alone is several times the whole 24 ms budget in *any* language.
2. **An engine that mutates state in place, in a flat layout** (§10.1). Bring `off` down by removing
   per-reducer copies, per-call allocation and per-event metric recomputation.
3. **A Rust/WASM kernel, one instance per worker, ported incrementally** (§10.2). Only after 1 and 2,
   and only if the profile then shows the remaining time in per-reducer work that a compiled,
   allocation-free engine would remove.

Rust first would port the copies along with the code. Steps 1 and 2 are not throwaway work if Rust
follows: step 1 defines what a fast engine must *emit*, step 2 defines the state layout it would
*operate on*.

## 4. The principle

Design 78 §4.2 fixed what telemetry may suppress: **observation, never computation.** This design
adds what observation may cost:

> **Telemetry costs what changed, never what exists.** No observation walks or copies the whole
> state, per event or per reducer. It reads the keys that changed, or the paths a consumer asked
> for.

Every phase below removes a whole-state walk or copy and replaces it with work proportional to the
change or to the request.

## 5. Phase 1a — the per-event snapshot only when someone reads it

### 5.1 Who reads it

`execute()` builds `stateSnapshot = cloneState(this.state)` and `stateDiff = diffStates(stateBefore,
stateSnapshot)` for every `EXECUTION_END(EVENT)` message whenever `silent` is false. Its readers:

| Reader | Reads | Present at `diffs` (MC)? |
|---|---|---|
| `chart-presenter.js` | a few active paths plus the rate sample, drained a frame later | no |
| `state-panel-view.js` | the *last* snapshot only (`_pendingState = last.stateSnapshot`) | no |
| `watch-capture.js` | its capture paths, synchronously at publish | no |
| `echarts-graph-renderer.js` | the event-level `stateDiff`, for node `stateChanges` (design 78 §8.2 A) | no |
| journal | nothing: `addEntry` is per reducer and carries the reducer's own diff | — |

The UI readers all live in the workbench at `full`. On an MC worker's private per-run bus nothing
subscribes at all.

### 5.2 Change, part 1: a level switch (the MC win)

Add `eventSnapshots` to `TELEMETRY_LEVELS`: `true` at `full`, `false` at every other level. When
false, `execute()` takes no `stateBefore`, no end-of-event `cloneState`, no event-level
`diffStates`, and keeps no `_carryStateSnapshot`. The `EXECUTION_END(EVENT)` message is still
published (subscribers that count events keep working), with `stateSnapshot` and `stateDiff` null.

This changes nothing the journal records, by construction: the journal's entries come from
`_processReducers`. Expected effect at `diffs`: about −50% of the run, ~11.9 s → ~6 s a path.

**Built 2 Dec 2026.** Measured on the reference plan, `mc-run --spending`, 8 paths: **96 s → 41 s**
(~12.0 s → ~5.1 s a path, −57%); on the synthetic default plan 13 s → 8 s. Both arm files are
byte-identical before and after, and a `diffs` journal of the default plan (16,879 entries plus the
final state) is byte-identical apart from the action `instanceId`s, which are random UUIDs and differ
between any two runs. `TELEMETRY-7` holds the switch: at `diffs` every `EXECUTION_END(EVENT)` is
still published but carries no snapshot, diff or carried clone; at `full` all three are present.
Mutation-checked: turning `eventSnapshots` back on at `diffs` fails it.

### 5.3 Change, part 2: the workbench reads what it asked for

**Built 3 Dec 2026 (#814)**; as built is at the end of this section. Design 139 removed the
step-back reason below (the chart is cut back by date); the workbench run's own cost remained.

At `full`, the same principle without losing a feature:

- **Path projection.** Subscribers that read a few paths declare them (`WatchCapture` already holds
  `_paths`; the chart presenter has its active set and the rate sample paths). `execute()` publishes
  `pathValues`, a small object of those paths read from live state at event end, instead of a full
  clone. The chart presenter drains a frame later, which is why it needs values that do not change
  under it. Primitive values read at event end satisfy that without a clone.
- **The state panel clones once per frame**, from live state, when it renders. It only ever shows
  the last snapshot.
- **The event-level diff is composed from the reducer diffs** (design 78 §8.2 A): concatenate the
  event's reducer diffs, coalesce a field written twice to first-`before` / last-`after`, and add a
  diff of the subtree that derived metrics wrote after the reducers ran (`metrics.*`), which no
  reducer diff contains.

Part 2 matters for UI playback and for the debugging loop, but not for the MC number. It can ship
after phases 1b and 1c (§11, Q4).

**As built (3 Dec 2026, #814).** No message carries a copy of state any more (`stateSnapshot`,
`data.stateBefore` / `stateAfter` are gone); the level switch is renamed `eventDiffs`. Three
departures from the text above, both simpler:

- *Projection lives in the subscribers, not in `execute()`.* A subscriber reads `msg.sim.state`
  while the message is being published, when live state is the event's end state. Watch capture
  already ran then; the chart presenter's `busQueue` takes a `project` function that keeps the
  active paths' numbers and the rate sample, and its frame plots those. `activatePath` plots
  what is queued before activating, so the backfill covers it. The engine keeps no registry.
- *The state panel reads live state when it renders and does not clone it*: reset and step back
  already handed it live state. Paused inside an event it is dated by the sim, not the previous
  event.
- *The event diff is not composed from reducer diffs.* Those miss handler writes and do not
  coalesce to `diffStates`' order. Instead `captureForEventDiff` takes, at event start, the
  dirty-key capture of §6 over the whole event (references, one-level copies of the in-place
  records, a deep copy of `metrics`), and `diffCaptured(cap, state, true)` diffs it at the end,
  copying recorded leaves rather than freezing live ones. `SIM_VERIFY_DIFFS` checks every event
  against the clone-based diff (TELEMETRY-8/9).

Gates: every event-level diff of a `full` run of the reference plan (10,824 events) and 24
watch-capture series are byte-identical before and after, apart from random event UUIDs;
`npm test` green. A `full` workbench run (undo log on) of the reference plan is 8.8 s → 3.4 s;
`off` and `diffs` unchanged within noise.

**Superseded in part, 8 Dec 2026 (#823).** The event-level diff is off at `full` too: it cost
~600 ms of a ~2.5 s reference-plan path (full + undo), almost all of it copying `holdings`
arrays, for one reader that kept only the latest diff per event node. The graph panel now
merges an event's changes from the diffs its reducer execution nodes already keep (the same
diff each journal entry carries): first `before`, last `after` per field, in run order
(`GraphQueryApi.reducerChanges`). Accepted loss (owner, 4 Dec 2026): changes no reducer makes,
a handler's in-place write or a derived metric, are no longer shown for an event. The capture
code stays for a caller that passes `eventDiffs: true`, and TELEMETRY-8/9 still check it.

### 5.4 Verification

- Part 1: the MC `spending` arm files are byte-identical before and after (the method of design 78
  §4.5), and the journal of a `diffs` run is byte-identical (dump every entry with its
  `stateDelta`, `cmp`; design 78 §5.6).
- Part 2: every event-level diff is dumped and compared before and after; chart and watchlist
  series for a fixed run are identical point for point.

## 6. Phase 1b — the per-reducer diff over the keys that changed

### 6.1 What design 78 rejected, and why this is different

Design 78 §5.3 (decision 6) rejected extending `MutationTracker` to every reducer: making a
reducer's diff come from recorded writes means *every* field write it makes must pass a recording
seam, ~58 reducers and several dozen direct writes, each a chance to under-report the journal
silently. That rejection stands. This phase does **not** record writes.

It records **which top-level keys can have changed**, and keeps `diffStates` as the producer of
`stateDelta`, restricted to those keys. The fidelity argument is the one design 78 §5.5 already
made and SNAP-1 already guards: a diff is correct if its before-image preserves every value the
reducer might change.

### 6.2 The two ways a reducer changes state, and a detector for each

Design 78 §5.2 and §5.5 established, by measurement, that reducers change state in exactly two ways:

| Way | Example | Detector |
|---|---|---|
| copy-on-write | `{ ...state, foo }`, a new object at a key | **the top-level reference changed**: capture the 200 top-level values (references, not copies) before the reducer, compare after |
| in place, one level down | `account.balance = …` | **all of them go through `AccountService.transaction()`** (design 78 §5.5): `transaction()` adds the account's state key to a per-reducer dirty set and, on the first touch of that key within the reducer, takes the same two-level copy `snapshotForDiff` takes today, of that one key only |

After the reducer runs: dirty keys = changed references ∪ keys `transaction()` touched.
`diffStates` runs over those keys only, each against its before-image (the captured reference for a
copy-on-write key, the lazy two-level copy for an in-place key).

Per reducer this costs 200 pointer reads and compares instead of 200 shallow object copies plus a
walk into every top-level object. Design 78 §5.2 measured ~2.9 of 136 top-level keys changed per
reducer, so the diff does about 1/50th of today's walking.

### 6.3 The bound this rests on, and its guard

The residual risk is the one design 78 §5.7 already names: an in-place write one level down that
does *not* go through `transaction()`. Today that write is caught (two-level copy of everything);
after this phase it would be missed. Design 78's measurement predates the reducers of designs 94
(securities and unitised holdings), 97 (liquidity pools), 119 (super access) and later, so **the
first task of this phase is to re-establish the bound on today's reducers** (the harness below, over
the goldens and the reference plan) and to route any new in-place writer through `transaction()` or
a sibling seam that marks its key. Then:

- **SNAP-1 grows a third strategy.** `tests/unit/snapshot-for-diff.test.mjs` already runs a scenario
  with two snapshot strategies live and asserts the diffs match field for field. It adds the dirty-key
  strategy and asserts the same. Mutation-verify it: an in-place write that bypasses `transaction()`
  must fail the test.
- **`scripts/dev/diff-mutation-tracker.mjs`** runs the same three-way comparison over a full run of
  any scenario, including the reference plan, and names the reducer and key of any mismatch.
- **STRICT mode keeps a fallback.** Under `JOURNAL_STRICT` (dev and tests), each reducer also runs
  the old two-level path and throws on any difference, so a new reducer that writes in place without
  `transaction()` fails the first test that exercises it, at the reducer that did it.

### 6.4 Expected effect

The per-reducer share falls from ~23% of the `diffs` run to low single digits. Combined with
phase 1a: ~3 s a path at `diffs` (estimate; measured as part of the phase).

### 6.5 As built (2 Dec 2026)

**The bound, re-measured first.** A harness wrapped every untracked reducer and recorded which
top-level keys changed *with their reference unchanged* (in place), and whether the two-level copy
still matched a deep clone:

| | default plan (2026–2070) | reference plan |
|---|---|---|
| untracked reducer runs | 9,846 | 33,915 |
| runs with an in-place top-level change | 906 | 2,917 |
| two-level copy misses vs a deep clone | 0 | 0 |
| what was changed in place | account records; on the residency change also a collectible | account records only |

So design 78's two-level bound still holds, and every in-place write lands on a domain *record*.

**Departure from §6.2: a predicate, not a `transaction()` seam.** Design 87 already records that
about half of the sites that move a foreign cash balance patch `state[key].balance` directly rather
than through `AccountService`, so "mark the key in `transaction()`" would have needed seams at all of
them. Instead the engine takes `opts.inPlaceMutable(value, key)`, and `BaseScenario.buildSim` passes
"carries a `stateKey` or a `balance`": every account, property, collectible and company-equity record
carries its own `stateKey`. Those values get the same one-level copy `snapshotForDiff` gives them; every
other key is captured by reference only and walked only if its reference changed. With no predicate
(a bare framework sim) every object is copied: `snapshotForDiff` exactly. The first predicate tried,
"has a `balance`", missed the collectible (it has `value`, not `balance`); the verifier below caught
it on its first run, at `ChangeResidencyApplyReducer`.

**Code.** `captureForDiff(state, inPlace)` and `diffCaptured(capture, next)` in `state-utils.js`
share `diffStates`' recursive step (`_walk`), so records and their order are the same by
construction. Three costs that remained after the first version, each output-neutral:

- `_walk` returns early for an object whose keys and values are all reference-equal (most of the
  copied account records, on most reducers), instead of building a key `Set` and a path string per
  field; and takes the leaf key from the current key rather than splitting the whole path. This
  also speeds up `diffStates` at `full`.
- `copies` is an array indexed like the captured keys, not a `Map`.
- the state has ~200 keys, which puts it in dictionary mode, so `diffCaptured` first compares key
  order and, when it is unchanged (copy-on-write spreads keep it), compares values positionally
  from one `Object.values` call instead of a hash lookup per key.

**Guards, as built.**

- `SIM_VERIFY_DIFFS=on` instead of `JOURNAL_STRICT` (§6.3 said STRICT): `JOURNAL_STRICT` defaults
  on in every Node process, including `mc-run`, which would have kept the CLI on the old cost. The
  test scripts set it; with it, every reducer diff also runs the two-level path and a mismatch throws
  at the reducer. `npm run dev` does not set it, so the workbench gets the speed-up in development.
- SNAP-3 (dirty-key vs two-level over a scenario, record for record and in order; fails when the
  predicate is narrowed back to "has a `balance`"), SNAP-4 (what is copied, what is walked, order with
  added and removed keys), SNAP-5 (documents the bound: a non-record mutated in place is missed).
- `scripts/dev/diff-mutation-tracker.mjs` gains a dirty-key section and exits non-zero on any
  disagreement: 10,334 / 10,334 on the default plan, 33,915 / 33,915 on the reference plan.

**Equivalence, measured.** Against `main`: the reference plan's `diffs` journal (64,230 entries and
the final state, ~400 MB) and its `full` journal are byte-identical once the random action UUIDs are
masked; the default plan's `diffs` journal and its 3,410 event-level bus diffs at `full` are
identical; MC `spending` arm files are byte-identical on both plans. `npm test` passes (8,259 unit,
1,972 viz) with verification on.

**Speed, reference plan, one path.**

| | `off` | `diffs` | `full` |
|---|---|---|---|
| `main` | 1.59 s | 11.6 s | 14.2 s |
| after 1a | — | ~4.9 s | — |
| after 1b | 1.59 s | **~2.9 s** | 12.0 s |

`diffs` is now ~1.8 × `off`. **What is left of the gap, measured** (differential profile of `diffs`
against `off`, and runs with each piece switched off, reference plan):

| | |
|---|---|
| `captureForDiff` + `diffCaptured` + `_walk` | ~930 ms of the ~1.2 s gap |
| building the journal | ~0.2 s |
| `JOURNAL_STRICT` freezing of recorded leaves | ~20 ms (negligible, though on in every Node process) |
| sub-event bus messages | ~15 ms |

Most of the ~930 ms is copying and re-walking the ~25 records on **every** untracked reducer run,
while only ~9% of those runs (2,917 of 33,915) change a record in place.

**Proposed, not built: reducers declare that they write in place (Q7).** A `static
mutatesInPlace = true` on the ~13 reducer classes measured to do it (the cash and transaction
appliers, `PoolFlowApplyReducer`, `ChangeResidencyApplyReducer`, …); every other reducer would be
captured by reference only, with no record copies. Estimate: `diffs` ~2.9 s → ~2.3 s (~1.45 ×
`off`). This changes the safety argument from "every record is always copied" to "declared classes
are", so an undeclared in-place writer would be missed in production. The guards would catch it
loudly in tests, at the reducer: `SIM_VERIFY_DIFFS`, SNAP-3 and the harness script. Plain-function
reducers would default to declared. Unlike design 78's rejected plan it is one flag per class, not a
seam per write.

### 6.6 Q7 as built — reducers declare that they write in place (2 Dec 2026)

`Reducer.mutatesInPlace` (static, inherited, default `false`). Only a reducer that declares it gets
the record copies of §6.5; every other untracked reducer is captured by reference alone. A
plain-function reducer cannot declare, so it is treated as declared. `inPlacePredicateFor(reducer,
predicate)` in `reducers.js` is the one rule, used by the engine, SNAP-3 and the harness script, so
the guards test what the engine does. `FieldReducer`s (scripted and field-value reducers) are
untouched: they were already on `MutationTracker`.

**Which classes declare (69).** A scan of every reducer class body, comments and strings stripped,
for an actual in-place write: an `accountService.<method>(…)` call, `.transaction(`, an assignment to
`.balance`, `.holdings`, `.value`, `.costBasis` or `.units`, `scaleHoldings(`,
`distributeHoldingsCredit(`, `replenishSavings(`, or **a helper handed the account service** (the
pattern `WagesIncomeApplyReducer` uses: `creditPay(this.accountService, …)`, which a body scan alone
missed). The union covers every class measured writing in place on either plan; it deliberately
over-declares (classes that call the account service only on some branches stay declared), because
an extra declaration costs a few copies and a missing one costs a journal entry. Base classes declare
for their subclasses (`TaxPaymentDebitReducerBase` covers the AU, US and state payment debits).

The high-volume reducers are copy-on-write and do not declare. On the reference plan:
`HoldingTransactReducer` 9,731 runs, `DynamicTaxReducer` 4,696, `StateIncomeClassificationReducer`
2,557, `BondLadderReducer` 1,653, the earnings appliers ~4,000 together; none ever wrote in place.

**The currency-lot observer** (design 87) writes account fields in place between the reducer and the
diff, but only on an account whose balance just moved. A balance moves either copy-on-write (the
account's reference changed, so the key is walked anyway) or in place (the reducer declares, so the
account was copied). Either way the observer's writes are seen; the verifier confirms it.

**Guards.** `SIM_VERIFY_DIFFS` over the whole suite (8,259 unit, 1,972 viz) finds no undeclared
in-place writer. SNAP-3 now captures with the per-class rule, and is mutation-checked: removing
`ExpenseDebitReducer`'s declaration fails it. The harness script: 33,915 / 33,915 diffs agree on the
reference plan, 10,334 / 10,334 on the default plan.

**Equivalence against `main`:** the reference plan's `diffs` and `full` journals, the default plan's
`diffs` journal and its event-level diffs, and MC `spending` arm files on both plans: all
byte-identical.

**Speed, reference plan.**

| | `off` | `diffs` | `full` | `mc-run --spending`, 8 paths |
|---|---|---|---|---|
| `main` | 1.59 s | 11.6 s | 14.2 s | 96 s |
| after 1b | 1.59 s | ~2.9 s | 12.0 s | 23 s |
| after Q7 | 1.62 s | **~2.1 s** | 10.9 s | **17 s** (13 s with spending off) |

Full telemetry now costs ~1.3 × no telemetry, which was step 1's success criterion (§9.4) for
phases 1a–1c together. The cost labels that said "~7.5×" (the MC config panel, `mc-run`'s help and
its run line, and the runner's docs) now say ~1.3×.

### 6.7 The `next` strip copy — every level, not only telemetry (2 Dec 2026)

**Superseded by design 137 §4** (same day): emitted actions go through an engine-owned sink, so
the state never carries `next` and neither the in-place clear nor `_stripNextKey` exists any more.

Profiling the `off` level after Q7 showed `Reducer.newState` and the engine's handling of its result
at ~30% of the run. `newState` returns a copy of the state carrying the emitted actions as `next`;
the engine then made **a second whole-state copy** to drop that key, once per reducer. The state has
~200 top-level keys, so that copy was the single largest cost in a telemetry-off run.

**As built.** The engine reads `next`, queues the actions, and clears the key to `undefined` in place
(cheap). `Simulation._stripNextKey()` drops the key once per event (before derived metrics) and
before any breakpoint pause, so no `next` reaches derived metrics, a sampler, a snapshot, a golden
or a paused workbench. Clearing in place matters for correctness: a later reducer on the same action
that spreads the state would otherwise carry the same `next` and re-queue its actions.
`tests/unit/reducer-next-key.test.mjs` (NEXT-1 to NEXT-3) guards both halves, and is mutation-checked
against each one.

**Rejected alternatives, measured.**

| Variant | `off` | Why not |
|---|---|---|
| `delete nextState.next` | 2× slower | deleting a property puts the ~200-key state in dictionary mode |
| `newState` returns `{ state, next }` | −21% | changes the return shape 338 call sites read |
| non-enumerable `next` | −20% | any spread of a `newState` result (`setValueByPath`, the scripted reducer) silently drops emitted actions |
| `newState` writes into the input state | −41% | breaks copy-on-write: ~780 unit tests that check a reducer leaves its input alone |
| memoise `instrumentOf` views | a further −8% | parked: correct only while securities and holdings are never mutated in place, which is not yet guaranteed |

**Equivalence against `main`:** the reference plan's `diffs` and `full` journals, the default plan's
`diffs` journal and event-level diffs, and the MC `spending` arm file: all byte-identical. `npm test`
passes with `SIM_VERIFY_DIFFS` on.

**Speed, reference plan, one path** (medians of three; this machine was ~5% slower than for §6.6's
runs, so compare within a row of measurements):

| | `off` | `diffs` | `full` | `mc-run`, 8 paths, spending on / off |
|---|---|---|---|---|
| after Q7 | 1.50 s | 1.99 s | — | 17 s / 13 s |
| after §6.7 | 1.24 s | 1.78 s | 10.5 s | **15 s / 11 s** |

This is the first change in design 136 that speeds up the **lean** MC path as well, which the
optimizer and every grid also run.

### 6.8 Derived metrics — measured, then one walk instead of three (2 Dec 2026)

After §6.7 the derived metrics are **218 ms of a 1,379 ms `off` run (16%)**: 10,824 calls, one per
event. Skipping a call when nothing changed would save at most ~95 ms: 43% of calls repeat the
previous output. And a skip keyed on object references is not sound: 630 calls saw every top-level
reference unchanged yet produced a different output, because declared reducers (§6.6) write records
in place, and net liquidity also depends on the date (age gates). Not built.

Built instead: `deriveNetWorth` walked the state three times (net worth, net worth including
speculative assets, unfunded MSBS benefit). `_sumAll` walks it once and adds the same converted
contributions in the same order to each total, so all three are bit-identical. Net liquidity and
offset capacity are one walk each already (1–2% of the run apiece) and are left alone.

`off` 1.27 → 1.20 s, `diffs` 1.90 → 1.76 s (same session). Hashes, goldens and MC arm files
unchanged; `npm test` passes.

What remains of a lean run is spread across the reducers themselves; `newState`'s whole-state
spread alone is ~18% self time. That is step 2's subject (§10), not another phase-1 patch.

## 7. Phase 1c — the analysis folds during the run

**BUILT 4 Dec 2026 (#813); see §7.5.** Q1–Q3 are answered there.

**Re-sized after 1b (2 Dec 2026).** On the reference plan, building the journal is now ~0.2 s of a
~2.9 s `diffs` path (§6.5), so 1c's speed win for MC is smaller than §9.4 assumed. Its other reasons
stand: memory (the journal of one path is ~400 MB serialized), the per-path rows built only to be
reduced, and the interface a step 3 engine can support (§7.4). After 1b, the larger remaining item
is the record copying in §6.5 (Q7). After Q7 (§6.6) the whole `diffs`–`off` gap is ~0.5 s, of which
the journal is ~0.2 s.

### 7.1 What MC keeps

An MC `spending` path keeps the whole journal, 64k `JournalEntry` objects each with a
`crypto.randomUUID()`, a payload pick and a `Date`, until the end of the path. Then
`buildSpendingCube` walks it into rows and `summarizeSpendingForRun` reduces the rows to the per-run
summary that is the only thing the worker returns (`mc-worker-core.js`). The journal and the rows are
built to be thrown away.

### 7.2 Change

- **Journal sinks.** `Journal` takes an optional list of sinks; `addEntry` hands each new entry to
  them. A new telemetry level, `stream`, sets `retain: false`: entries go to the sinks and are not
  kept.
- **A streaming spending fold.** A sink that does, per entry, what `buildSpendingCube`'s inner loop
  does per entry, and accumulates straight into the structure `summarizeSpendingForRun` returns, with
  no intermediate rows.
- **Fewer per-entry allocations at `stream`.** No `crypto.randomUUID()` (an entry that is never
  stored needs no id), and no payload pick unless a sink asks for the payload.

### 7.3 The part that needs proof, not argument

`buildSpendingCube` converts each row at the run's recorded FX rate on the row's date
(`JournalFxRates`) and deflates it with the recorded price level (`JournalPriceLevels`). Both are
read back from the journal *after* the run. The streaming fold has to read them from live state at
the moment the entry is recorded. These agree only if "the rate the journal resolves for this
timestamp" is always "the rate in state when this entry was written", including when the rate and
the debit change on the same date in the same event. This is a verification item, not an
assumption:

- For a set of seeds on the reference plan and on the committed goldens, the streamed summary must
  equal `summarizeSpendingForRun(buildSpendingCube(...))` exactly, field for field.
- If same-date ordering makes them differ, the fold keeps a small per-path rate history instead
  (dates and rates only), which is still a tiny fraction of the journal.

### 7.4 Why this phase also matters for step 3

A Rust or WASM engine can cheaply emit "here are the changes this reducer made" to a fold that keeps
aggregates. It cannot cheaply build a JS journal of 64k objects for JS code to walk afterwards.
Phase 1c puts MC's analyses on the interface a fast engine can support.

### 7.5 As built (4 Dec 2026, #813)

- **Journal sinks.** `Journal` takes `sinks` (and `addSink`). `addEntry` numbers the entry,
  keeps it if `retain`, and hands it to every sink. A sink may declare
  `wantsPayload(entry)` (asked with `stateDiff` set and `data` still null) and `reset()`
  (called by `Journal.reset`). `Journal.truncate`, which the undo log now calls, refuses
  a journal with sinks: a fold cannot take back what it has folded.
- **The `stream` level** is `diffs` with `retain: false`. Its entries get no UUID, and
  the payload is picked only when a sink asks for it. Every other level is unchanged
  (`retain: true`).
- **The fold is the cube itself, not a second summarizer.** `buildSpendingCube` is now a
  walk of the journal through `SpendingCubeBuilder`, and an MC `spending` path attaches
  the same builder as a sink (`buildIteration`; the worker reads it through
  `spendingCubeOf`). Per entry, the builder keeps the FX and price-level histories
  (`FxRatePoints`, `PriceLevelPoints`, now also what `JournalFxRates` and
  `JournalPriceLevels` are built from) and one small record per debit. Conversion,
  deflation and classification wait for `finish()`, which runs the post-hoc arithmetic
  over the same records in the same order. This departs from §7.2's "no intermediate
  rows" on purpose. §7.3's question has a real answer, and the answer is no: the
  rate a debit is converted at is not always known when the debit is written. A debit
  on a date whose rate moves later that day converts at the later rate. A debit before
  the first recorded move reads that move's `before`. A static-FX run takes its rate
  from tax settlements, which are known only at the end. The cube also reads the
  *final* state (loan identity, the currency fallback, the anchor rate of
  `consumptionReal`). Folding straight into the summary would need a second
  implementation of all of this, held bit-identical to the first forever. Deferring to
  `finish()` makes the two equal by construction. The cost is a few thousand debit
  records per path, against ~64k entries and their diffs.
- **The gate (decision 5)** is `tests/unit/spending-stream.test.mjs` (two goldens, three
  MC seeds of the default scenario) and `scripts/lab/verify-spending-stream.mjs` (every
  golden, and any plan at any seeds). On 4 Dec it showed every golden and eight seeds
  of the reference plan equal, as JSON and field for field.
- **Measured on the reference plan** (one path, median of 7, `JOURNAL_STRICT=off`): an MC
  spending path ~1.15 s → ~0.98 s. The heap the finished path holds is ~55 MB at
  `diffs` and ~4 MB at `stream`. `off`, `diffs` and `full` are unchanged within noise.

**Q1–Q3, answered as built:**

- **Q1.** A new `stream` level. `diffs` keeps its retained journal, because `mc-trace`,
  `spending-report` and the tests read it.
- **Q2.** A firm rule (owner, 4 Dec 2026; decision 10): a new per-path MC analysis ships
  as a journal sink or reads live state. It never walks a retained journal, because that
  would force MC paths back to `diffs`. Single-path diagnostic tools (`mc-trace`,
  `spending-report`, the workbench panels) keep their journal on purpose and are not
  covered.
- **Q3.** No. `full` keeps the per-entry UUID: `JournalDataSource` exposes it as the
  row `id`, and `full`'s cost is its snapshots and graph, not the ids.

## 8. Stepping back without replaying from the start

Phases 1a–1c are about Monte Carlo, but they also remove what makes the workbench's step back
expensive. This section uses that (phase 1d), and outlines the undo log that phase 1b makes possible
(§8.3).

### 8.1 What step back does today

`TimeControls.stepBack()` and `rewindTo()` both end in `_doRewindTo` (`time-controls.js`). It clears
the journal, the chart history and the timeline, resets the execution counters, calls
`rewindToStart()` to restore snapshot 0, and replays at `full` telemetry from the start of the run to
the target. Stepping back one event near the end of the reference plan therefore replays the whole
run: ~14.8 s headless, more in the browser with the UI subscribers attached.

The sim already keeps what a cheaper step back needs. `SimulationHistory` takes a checkpoint every
`snapshotInterval` events (12 by default): the state, the RNG position and the queue. `rewindToDate`
restores the nearest one and steps forward from there. The workbench does not use it because the
**observers are not in the checkpoint and cannot be cut back**. The journal, the chart's series, the
timeline, the watchlist store and the execution graph only grow, so the only way to make them agree
with a restored state is to rebuild them by replaying everything.

The blocker is the observers, not the sim.

### 8.2 Phase 1d — restore the nearest checkpoint and replay a few events

**Superseded by design 139** (3 Dec 2026). Step back undoes events from an event-level undo log
instead; the history checkpoints are no longer taken in the workbench.

Make every observer truncatable to a checkpoint, then step back by restoring the nearest checkpoint
at or before the target and replaying at most `snapshotInterval` events.

**What each piece needs:**

| Piece | Cut back by | Depends on |
|---|---|---|
| journal entries | `seq`: drop entries at or after the checkpoint's `seq` (entries already carry one; journal snapshots already record the `seq` they were taken at) | — |
| journal sinks (phase 1c) | a `truncate(seq)` on the sink interface; a sink that cannot truncate is rebuilt from the retained journal | 1c |
| chart, watchlist store, state panel | date: drop points after the checkpoint's date. Possible once they are fed dated values per event rather than full snapshots | 1a part 2 |
| timeline | date, as today's `reset()` but partial | — |
| execution graph (runtime layer) | the runtime nodes and edges added after the checkpoint, by execution order | — |
| execution counters (`eventExecutions`, `reducerExecutions`, …) and `nextEventInstanceId` | stored in the checkpoint and restored with it | — |
| derived views read from the journal (`pool-history.js` and the journal reports) | nothing extra: they are rebuilt from the journal, which is already cut back | — |

`nextEventInstanceId` matters for exactness, not order. Events scheduled after a restore would still
sort in the right order with a higher counter (the tiebreak is relative), but their ids would differ
from the original run's, and ids reach the journal.

**Step back becomes:** restore the checkpoint, truncate every observer to it, replay up to 12 events
with breakpoints disabled (as `_doRewindTo` does today). On the reference plan that is one state
clone and at most 12 of its 10,824 events, roughly 15–20 ms at today's `full` cost per event instead
of up to 14.8 s. The checkpoint interval becomes a plain trade between memory and step-back latency.

**Verification:**

- *Step back then forward equals never stepping back.* For a short committed scenario and the
  goldens: run to the end; separately, run to event k, step back to k − j, run to the end. Final
  state, every journal entry and every chart and watchlist series are byte-identical.
- *Step back lands where a fresh run lands.* For every event k of a short run: step back to k from
  further on, and compare state, journal and view series against a fresh run stopped at k.

### 8.3 The undo log — outlined, its own design after phase 1b

**Built as design 139** (3 Dec 2026), phases 0–3.

Phase 1b already computes, for every reducer, the set of top-level keys it changed and a before-image
of each (the captured reference for a copy-on-write key, the two-level copy for an in-place one). Kept
instead of discarded, those before-images are an undo log: put them back in reverse order and the
state is exactly what it was before the reducer ran.

**What the log has to record, beyond 1b's before-images:**

- per event: the event taken off the queue, the instance ids it scheduled (`IndexedMinHeap` already
  removes by id), the RNG position, the clock, the execution counters, `nextEventInstanceId` and the
  journal `seq` at event start;
- the before-image of whatever derived metrics write after the reducers run (the `metrics` subtree),
  which no reducer's dirty set covers;
- the observer cut-back points of phase 1d.

**What it buys:**

- **Reverse debugging.** Step back over a single reducer, not only an event, and inspect the state
  just before a breakpoint, with no replay at all.
- **Cheaper rollouts.** The optimizer and MPC run a rollout from a decision point, then restore a
  cloned snapshot (`rollToSnapshot`) for the next one. With a log they undo back to the decision
  point instead of cloning.
- **Shared prefixes for lever grids and paired A/B runs.** Where a lever first takes effect at a
  date (design 81 dated decision schedules, design 112 dated pool targets), run to that date once,
  then for each cell apply the lever, run to the end and undo back. Only levers that can be applied
  to a running sim qualify; a lever that changes compile-time structure (the derivation manifest's
  compile-derived facts) still needs its own run from the start.
- **Less memory.** Sparse checkpoints (say one a year) plus the log between them, instead of a full
  clone every 12 events.

**The condition it rests on, and why that condition is useful by itself.** Undo is exact only if
every piece of mutable run state is either in `sim.state` or recorded in the log. Known places
outside `sim.state` today: the event queue, the RNG streams (including keyed ones), the instance-id
and execution counters, the runtime graph layer, module-level caches, and any handler closure that
holds a value. The gate is **forward, undo, forward is byte-identical** to forward alone, on the
goldens and the reference plan. The sim is bit-deterministic, so the bar is fair, and anything the
log misses fails it. That gate would have caught the class of bug where an injected snapshot carried
the state but not the queue, so a queue-based lever changed amounts but lost its events.

**How it lines up with steps 2 and 3.** Step 2's in-place mutation leaves no old object to point at,
so recording the old value becomes the only way to know what changed. Phase 1b's before-images become
copies rather than captured references, and the log costs nothing extra on top. In step 2's flat
typed-array layout an undo record is a list of (position, old value) pairs, the classic cheap undo
log, and the step 3 kernel can keep the same log.

**Not decided here:**

- whether the log runs at `off` for rollouts (1b's key detection only runs when telemetry is on, so
  rollouts would need an `undo` switch independent of the telemetry level);
- how far back the log reaches before it collapses into a checkpoint;
- whether reverse debugging gets a UI of its own or reuses the step controls.

## 9. Measurement and gates

### 9.1 A perf probe

**§9.1 and §9.2 BUILT 4 Dec 2026 (#815); see §9.5.**

`scripts/lab/perf-path.mjs --scenario <file> [--telemetry off|diffs|stream] [--profile]`: runs one
path headless, reports ms a path, events, reducer runs, ns per reducer run, and with `--profile` the
state-utils time attributed to its engine call site (the attribution in §2). It defaults to a
committed synthetic scenario, so it runs in CI and for anyone; the reference plan is passed by path
and never committed.

### 9.2 Deterministic gates, not timing gates

Wall-clock thresholds in CI are flaky. The gates count the work instead:

- At `diffs` and `stream`: **zero** whole-state `cloneState` calls a path, and zero event-level
  `diffStates` calls (phase 1a).
- At every level, per-reducer `diffStates` walks only dirty keys: the number of keys diffed equals
  the dirty-set size (phase 1b).

### 9.3 Equivalence gates

Held for every phase, as design 78 held them:

- the journal of a `diffs` run is byte-identical before and after (phases 1a, 1b);
- `npm run crossfoot` foots;
- the golden fixtures pass unchanged (the sim is bit-deterministic);
- MC `spending` arm files are byte-identical (1a, 1b) and the streamed summary equals the post-hoc
  one (1c, §7.3);
- SNAP-1 with the third strategy (1b);
- step back then forward equals never stepping back, and step back lands where a fresh run lands
  (1d, §8.2).

### 9.4 Targets

| | per path, reference plan | n = 1000 on 8 cores |
|---|---|---|
| `off` today | 1.65 s | ~3.5 min |
| `diffs` today | ~11.9 s | ~25 min |
| after 1a part 1 | **~5.1 s (measured)** | ~11 min |
| after 1b | **~2.9 s (measured)**; `mc-run` 23 s / 8 paths | ~6 min |
| after Q7 | **~2.1 s (measured)**, 1.31 × `off`; `mc-run` 17 s / 8 paths | ~4.5 min |
| after §6.7 | ~1.8 s (measured); `mc-run` 15 s / 8 paths, 11 s lean | ~4 min |
| after 1c, at `stream` | **≤ 1.3 × `off`**, ~2 s (target) | ~4 min |

Step back (phase 1d), reference plan, one event back from near the end: today up to ~14.8 s (a
replay from the start at `full`); after 1d, one checkpoint restore plus at most 12 events, ~15–20 ms
(est.).

Step 1 succeeds when full telemetry costs at most 30% more than none. After step 1, the time to n =
1000 is set by the engine, not by observing it, and that is step 2's work.

### 9.5 As built (4 Dec 2026, #815)

- **Counters.** `work-counters.js` holds the counts: `cloneState`, `snapshotForDiff`,
  `diffStates`, reducer and event diffs, and the top-level keys the reducer diffs could
  have walked and did walk. `state-utils.js` bumps them only while `work.on` is set, and
  recounts a diff after its walk rather than inside it, so the walk loops are unchanged.
  The `SIM_VERIFY_DIFFS` checks call through `uncounted`, so a gate measures the engine
  and not its checker. With counting off, `--ab` against the tree before the counters
  measured `off` +1.5%, `stream` −0.1% and `full` +0.1% on the reference plan (median of
  4, 4 and 3 alternating rounds). The fastest runs match, so that is noise.
- **Gates** (`tests/unit/work-count-gates.test.mjs`, the standard scenario over ten years):
  `diffs` and `stream` make no whole-state copy, no two-level snapshot, no full diff and no
  event diff. A reducer diff walks at most 5% of the top-level keys (2.3% measured; a full
  walk is 100%). `stream` does exactly the work of `diffs`. At `full` and `metrics` the only
  whole-state copies are the history snapshots, one each, and `full` takes one event diff
  per event (none since #823, 8 Dec 2026: see §5.3). The silent levels count zero everywhere.
- **Probe.** `scripts/lab/perf-path.mjs` as §9.1, plus `--undo`, `--reps`, and `--ab DIR`,
  which runs the same plan in this tree and another checkout in alternating child
  processes. Paths are timed with the counters off, and the counts come from one more,
  untimed path. `--profile` charges state-utils time to the engine *function* that called
  it; V8 does not give the line of the call.



Not specified here. Recorded so the step 1 interfaces can be checked against where they lead.

### 10.1 Step 2 — an engine that mutates in place, in a flat layout

**Superseded by design 137** (2 Dec 2026), which measures this outline. Under the current profile,
stopping the copying gives ~1.20 → ~0.75 s, not the 0.3–0.6 s estimated below. The flat layout is
deferred there to a decision after the copying is gone.

- Reducers mutate state in place; `newState` stops copying the whole state, and `_processReducers`
  stops rest-destructuring it. Phase 1b's dirty set is what makes that safe for telemetry, because
  the diff no longer needs an untouched old state object to compare against.
- `instrumentOf` stops allocating a merged object per call.
- Derived metrics recompute when an input they read changed, not after every event.
- State moves toward a flat layout: account and security ids interned to integer indexes, balances
  and lot fields in typed arrays. The layout is chosen so that step 3 can share it.

Estimate: `off` from 1.65 s to roughly 0.3–0.6 s a path (n = 1000 on 8 cores: 40–80 s). That is
not "a few seconds", which is why step 3 exists.

### 10.2 Step 3 — a Rust/WASM kernel, ported incrementally

- One WASM instance per Web Worker, inside the existing `mc-worker-pool`. No WASM threads and no
  `SharedArrayBuffer`, so GitHub Pages works without cross-origin isolation headers.
- Workers receive the compiled scenario once and return per-path summaries of a few KB. A thousand
  such messages cost milliseconds; the worker-to-UI boundary is not the constraint. A server or a
  message bus (Kafka was considered) is not needed at this scale and cannot be hosted on GitHub
  Pages.
- **Incremental, not a rewrite.** With step 2's flat state in WASM linear memory, JS reducers and
  ported Rust reducers read and write the same memory, so nothing is converted at the boundary.
  Port the hot reducer families first (holdings and growth, pool flows, derived metrics) and leave
  the long tail (tax rules, scripted reducers) in JS until the profile says otherwise.
- **A serializable compiled scenario** is a prerequisite: today `ScenarioCompiler` produces graph
  nodes that hold JS closures, which a Rust engine cannot run.
- **Results will differ from JS in the last bits.** V8 and JavaScriptCore already differ by ~1e-15
  on seeded stochastic runs. V8's math functions and Rust's `libm` crate both derive from fdlibm,
  so bit-identical results may be reachable; that needs measuring before the goldens are trusted
  across engines.
- The instrumented JS engine stays for the workbench's inspect mode (stepping, breakpoints,
  journal, state panel). The fast engine serves batch runs only.

### 10.3 Outside the engine

Independent of all three steps, and cheaper than any of them, for the "see the effect of an edit"
loop:

- **Paired runs judge an edit** (design 100): the old and new scenario on the same random paths.
  The shared noise cancels, so a couple of hundred paired paths answer "did this help?" better than
  a thousand unpaired ones.
- **Stream results as paths finish**: show bands after the first ~100 paths and refine.
- **Keep the worker pool warm** with the compiled scenario cached across edits.

## 11. Decisions and open questions

Decisions (accepted as built by the owner, 3 Dec 2026):

1. **Telemetry costs what changed, never what exists** (§4), alongside design 78 §4.2's
   "observation, never computation".
2. **The per-event snapshot is opt-in by level** (`eventSnapshots`, `full` only) (§5.2).
3. **Design 78 decision 6 stands.** Phase 1b detects changed *keys*, not field writes, and
   `diffStates` stays the producer of `stateDelta` (§6.1).
4. **Phase 1b's bound is held by SNAP-3, the harness script and `SIM_VERIFY_DIFFS` in the test
   scripts**, not by inspection (§6.3, §6.5). The in-place values are named by a predicate from the
   domain (records carrying a `stateKey` or a `balance`), not by a `transaction()` seam (§6.5).
5. **The streaming fold must equal the post-hoc cube exactly**; any difference is investigated, not
   tolerated (§7.3). Binding on #813.
6. **CI gates count work, not wall time** (§9.2). The gates themselves are #815.
7. ~~Step back restores the nearest checkpoint and replays at most one checkpoint interval
   (§8.2).~~ **Superseded by design 139:** step back undoes events from the undo log; every
   observer is cut back by date on SIM_REWOUND.
8. **The undo log gets its own design, after phase 1b**, built on 1b's before-images and gated on
   "forward, undo, forward is byte-identical" (§8.3). Done: design 139.
9. **Reducers declare `mutatesInPlace`** (Q7, §6.6). Default false; a class that writes a record in
   place, or hands the account service to a helper, declares it. Over-declaring is the safe error.
10. **A per-path MC analysis is a journal sink or reads live state, never a walk of a
    retained journal** (Q2, owner 4 Dec 2026, §7.5). MC paths stay at `stream` or `off`.
    Single-path diagnostic tools are not covered.

Questions (closed 3 Dec 2026):

- **Q1–Q3** (the `stream` level; analyses as sinks; dropping the per-entry UUID at `full`) go with
  phase 1c: carried to #813, answered as built in §7.5.
- **Q4.** Phase 1a part 2 is its own piece, after 1b and 1c: #814. Phase 1d no longer needs it
  (design 139 cuts the chart back by date).
- **Q5.** Answered by design 139 (Q3 there): the workbench takes no periodic checkpoints; the undo
  log replaces them. `metrics` and callers without the log keep the 12-event interval.
- **Q6.** Answered by design 139 §8.3: the runtime layer is cut back on a rewind (its newest nodes,
  once per rewind), and cleared on reset (#811).
- **Q7.** ANSWERED 2 Dec 2026 (owner): yes. Built as §6.6; `diffs` ~2.9 s → ~2.1 s.

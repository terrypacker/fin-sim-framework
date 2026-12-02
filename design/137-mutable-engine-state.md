# 137 — Monte Carlo in seconds, step 2: reducers write the state they are given

**Status:** ACCEPTED 2 Dec 2026 (Q1–Q3 answered, §8). **Phase 2a BUILT 2 Dec 2026** (§4.6): a lean
reference-plan path 1.20 → ~0.85–0.92 s, MC 8 paths 11 → 7 s lean and 15 → 13 s with spending,
outputs byte-identical. **Phase 2b BUILT 2 Dec 2026** (§5.1): ~0.92 → ~0.80 s; MC 8 paths 6 s lean,
10 s with spending. **Phase 2c BUILT 2 Dec 2026, as a different change than §6 proposed** (§6.1):
~0.80 → **~0.70 s**; MC 8 paths 5 s lean. **§7.1 re-evaluation written.**
**Closed 3 Dec 2026 (owner):** §7.1's recommendation is accepted. Engine work stops here; the
product-side step was taken as design 138 (paired, streaming MC). Phase 2d (the flat layout) and
step 3 are not scheduled, and the earnings-cadence study is left for its own design if the loop is
still too slow (§7.2).
Owner decision 2 Dec 2026: do step 2, then re-evaluate before step 3.

**Related:** design 136 (step 1, telemetry that costs what changed; §10.1 outlined this step, and
this design replaces that outline), design 78 (telemetry levels), design 2 (the reducer contract
this design changes), design 87 (the currency-lot observer, which already brackets reducers by
value), design 94 (securities, and the `instrumentOf` merged view).

## 1. Where a lean run's time goes now

Reference plan, one path, telemetry `off`, after design 136 §6.8: **~1.20 s**. Self-time profile:

| | share | what it is |
|---|---|---|
| `Reducer.newState` | 17% | a spread of the ~200-key state, once per reducer run that changes it |
| `instrumentOf` | 9.5% | a `{ ...holding, ...security }` object per call, ~840k calls a path |
| `_stripNextKey` | 2% | one whole-state copy per event (design 136 §6.7) |
| garbage collector | 2% | mostly the above |
| holdings arithmetic | ~20% | growth, reprice, sync, patch: the model's real work |
| derived metrics | ~9% | net worth, liquidity, offset capacity, after every event |
| engine bookkeeping | ~8% | queueing, decorating actions, execution ids, observer brackets |
| the rest | ~30% | spread thinly over ~100 reducer families and module load |

About 30% of the run is copying that exists only because reducers are pure functions of an
immutable state. Step 2 removes it. It does **not** touch the model's arithmetic, so it cannot by
itself reach the 24 ms a path that n = 1000 in a few seconds needs (design 136 §1). §7 says
what would.

## 2. Measured before writing this

Each experiment ran in a scratch worktree and was then thrown away.

**`newState` writes into its input** instead of copying it:

- `off` 1.20 → **0.90 s (−26%)**; `diffs` 1.76 → 1.49 s.
- End state and masked `diffs` journal **byte-identical** on the reference plan.
- **No golden fixture fails.** 115 of 8,266 unit tests fail, all on test method, not engine output:
  - 79 are the reducer-invariant harness (`tests/helpers/reducer-postconditions.js`) asserting
    I1, "input not mutated", or comparing an I7 no-op against the same object;
  - most of the rest call a reducer directly and compare its input with its output;
  - a few freeze their input state and get a `TypeError` on the write.

**`instrumentOf` memoised** per holding object (WeakMap, invalidated when the security changes),
with every cache hit checked against a fresh merge:

- 0 stale hits in 619k on the reference plan, and none across the whole unit suite.
- But only −3% on top of the above: the WeakMap lookup itself is still ~10% self time. The cost is
  the merged view, not only its allocation.

**Engine readiness.** The engine already allows for in-place writes:

- `_processReducers` brackets reducers with observers that capture by value (design 87);
- the per-reducer diff holds its own capture of the top-level references (design 136 §6.5), so an
  in-place top-level write is seen;
- history snapshots, journal snapshots, watchlists and MPC rollouts all clone.

No code outside the engine was found keeping a reference to a past `sim.state` and expecting it to
stay unchanged.

## 3. Principle

**The engine owns one working state; a reducer is a procedure on it, not a function to a new one.**
Copy-on-write stays the right choice *inside* a record (an account's holdings array, a ledger), where
a reducer already builds a new record and assigns it to its key. Two things stop: copying the
top-level state, and putting engine plumbing (`next`) on it.

## 4. Phase 2a — `newState` writes in place; emitted actions go through a sink

### 4.1 The contract

- `Reducer.newState(state, toAdd, next)` assigns `toAdd`'s keys onto `state` and returns `state`.
  The signature and the return value are unchanged, so the 329 call sites in reducer classes need no
  edit.
- Emitted actions go to an engine-owned **sink**, not to a `next` key on the state.
  `Reducer.newState` and `Reducer.emit(action)` push onto the sink. The engine drains it after each
  reducer and queues what it holds, decorated as today.
- A plain-function reducer that returns `{ ...state, next: [...] }`, or `{ state, next }`, keeps
  working: the engine still reads a `next` it finds on the result, then drops the key (§4.3).
- A reducer may still return a new top-level object; the engine adopts it, as today. Returning
  nothing still means "nothing new to adopt", and in-place writes made through `AccountService` are
  still seen by the diff and the observers.

### 4.2 The behaviour change, and why it is the right one

Today an action emitted through a `newState` result that the reducer then **discards** is lost:
`const s = this.newState(state, {}, [a]); return state;` drops `a`. With a sink, it is queued.
§2's experiment did not use a sink, so this case is not yet covered by a measurement. 2a must:

1. find such sites with a scan for `newState(` results that are not returned or threaded;
2. decide each: an action that was silently dropped is almost certainly a bug, but fixing it moves
   results. Each one is reported, with its golden diff, before regolding. A better model is not
   rejected to keep old results.

### 4.3 What goes away

- The `next` key on state. `_stripNextKey` and the in-place clear (design 136 §6.7) are deleted with
  it. Together they cost ~4% under in-place `newState`, because the key is then on the working
  state at every event.
- `assertStateUnchanged`'s special case for `next`.

### 4.4 Tests

- **The invariant harness changes, it is not weakened.** I1 ("input not mutated") is replaced by
  I1′: "the returned state equals the expected state". The harness clones the input before the call
  and compares the result with the clone plus the intended change. I7 (no-op) compares against the
  clone. This is a mechanical change in one helper plus the ~36 direct-call tests §2 found.
- Tests that freeze their input stop freezing the top level.
- `JOURNAL_STRICT` freezes only what the journal holds (diff records), so it is unaffected.
- New engine tests: an action emitted via `newState` and discarded is still queued (§4.2); a
  plain-function `next` still works; no `next` key ever reaches `sim.state`.

### 4.5 Gates

- Reference plan and default plan: end state, masked `diffs` and `full` journals, and MC arm files
  byte-identical against the branch base, **or** each difference is traced to a §4.2 site.
- `npm test` with `SIM_VERIFY_DIFFS=on` and `JOURNAL_STRICT=on`.
- Expected: `off` ~1.20 → ~0.85 s.

### 4.6 As built (2 Dec 2026)

**The Q1 audit found nothing to fix.** Before the change, `newState` was instrumented to log every
action it emitted, and the engine flagged any of those missing from the result it received. That ran
over the reference plan and the whole unit and viz suites, with a probe reducer confirming that it
fires. It found **no** emitted-then-dropped action and no reducer calling `newState` twice. A static
scan of every `newState` call that is not returned directly found the same. So the sink changes no
result, and no golden was regolded.

**Engine.**
- `swapEmitSink()` in `reducers.js` installs the sink. `_processReducers` sets a fresh one around
  each reducer call and restores the previous one in `finally`.
- A reducer that returns nothing has its sink queued too (§4.2).
- A result that carries its own `next` (plain-function reducers) is still read, then the key is
  dropped with a top-level copy (rare).
- `_stripNextKey` and the in-place clear of design 136 §6.7 are gone.

**`newState`:** `Object.assign` onto the state it is given, then emitted actions to the sink. With no
sink (a direct `reduce()` call in a test) they go on the returned state as `next`, as before.

**Tests.** 115 failed at first, and none was an engine output:
- **I1 retired** in `tests/helpers/reducer-postconditions.js` (`runReducer` no longer checks it, and
  `assertNoInputMutation` is gone). That cleared 79.
- **Inline "input not mutated" assertions** now check the record captured before the call: records
  stay copy-on-write, so that is still a real guard.
- **Helpers that diff `before` against `after`, or reuse one state across calls,** hand the reducer
  `{ ...state }`, which is exactly the copy the old `newState` made.
- **Frozen inputs** now freeze the records, not the top level.
- **One test bug surfaced.** `evt-interest-only-loan`'s `runMonths` called the reducer twice
  (`reduce(…).state ?? reduce(…)`). A pure reducer hid that; it now calls once.
- `tests/unit/reducer-next-key.test.mjs` NEXT-4 to NEXT-8 pin the sink contract: a discarded result
  still emits, a null return still emits, the plain-function `next` still works, and the direct-call
  convention is unchanged. NEXT-5 is mutation-checked.
- `help/nodes/reducer.md` no longer calls reducers pure; they are deterministic and update the
  working state in place.

**Gates.** All of these are byte-identical against `main`:
- the reference plan's `diffs` and `full` journals;
- the default plan's `diffs` journal and its event-level diffs;
- the MC `spending` arm files on both plans.

`npm test` passes (8,270 unit with `SIM_VERIFY_DIFFS` and `JOURNAL_STRICT` on, 1,972 viz).

**Speed, reference plan.** One path, `off` ~0.85–0.92 s and `diffs` ~1.40–1.46 s (from 1.20 / 1.76).
MC, 8 paths: 7 s lean (from 11) and 13 s with spending (from 15). `full` is unchanged within noise
(10.5–11.3 s; its cost is the per-event clone).

## 5. Phase 2b — security fields without a merged object

`instrumentOf(h, securities)` exists so code written for pre-design-94 holdings (instrument fields
on the holding itself) can read `{ ...holding, ...security }`. 43 call sites in 19 files.

- Replace the merged view with **reads that name the field**: `secField(h, 'couponRate', securities)`
  returns the security's value, or the holding's when no security carries it. Same precedence as the
  spread, no allocation. Call sites that pass the merged object onwards get the holding and the
  securities map instead.
- Done file by file, behind a check that runs both forms and compares them under
  `SIM_VERIFY_DIFFS`. The check is removed when the last call site has moved.
- Expected: most of the ~9.5%. This is the larger code change of the three phases, and the most
  mechanical.

The memo (§2) was the alternative. It is correct by measurement but not by construction (it relies on
holdings never being written in place), and it keeps most of the cost. Rejected.

### 5.1 As built (2 Dec 2026) — the hot sites, not every site

Counting calls per site on the reference plan changed the plan. Of ~309k `instrumentOf` calls a
path, **three sites make 87%**:

| site | calls a path | what it needs |
|---|---|---|
| `BondMaturityHandler.call` (the matured-lot scan) | 134k | `maturityDate`, on BOND lots only |
| `computeHoldingsGrowth`'s lot loop | 121k | `rateKey`, `couponRate`, `dividendYield`, `hedgeRatio` |
| `BondMaturityReducer`'s per-account scan | 33k | as the handler |

The other 40 sites together make ~4% of the calls, so converting them would be churn for nothing
measurable. They keep `instrumentOf`, and this departs from §5's "file by file" on purpose.

**What changed:**
- The two maturity scans test `h.allocation === BOND` on the holding **before** building any view
  (`isMaturedBond`). `isMatured` already tested that same field first, so the answer is unchanged.
  This alone was −12%: most lots are not bonds.
- The growth loop reads fields with `instrumentFieldOf(h, securityOf(h, securities), f)`, a named
  read with the spread's precedence (a field on the security wins, even when `null`). The merged view
  is built only where a helper takes the whole instrument: a couponless bond, a lot declaring a
  `hedgeRatio`, an INCOME split. `currencyOverlay` reads only `hedgeRatio`, and treats a missing
  instrument as silent, so a lot without one passes `null`.
- `dividendYieldFor` is the field-level twin of `baseDividendYield`, and the latter delegates to it.

`tests/unit/instrument-field-of.test.mjs` (IFO-1 to IFO-3) pins `instrumentFieldOf` against the
spread for every field and case: a security with explicit nulls, a sparse security, an unknown id, a
lot with no security, no registry at all. The design-94 read gate still passes:
`instrumentFieldOf` reads through the security, which is the seam it protects.

**Gates:** journals, event-level diffs and MC arm files are byte-identical against `main` on both
plans; `npm test` passes.

**Speed, reference plan, one path** (same harness as §4.6's measurement): `off` 0.92 → 0.80 s and
`diffs` 1.46 → 1.38 s. MC, 8 paths: 7 → 6 s lean, 13 → 10 s with spending.

The memo considered in §2 was not needed.

## 6. Phase 2c — derived metrics on change

Derived metrics run after every event (~9%). With 2a the engine can know which top-level keys an
event touched, at every telemetry level, at the price of one reference capture per event.
Design 136 §6.8 measured, at `off`, that 43% of the calls repeat the previous output.

- Recompute when the event changed any key the metric reads, **or** the date crossed an age gate
  (net liquidity reads the date).
- In-place writes by declared reducers (design 136 §6.6) mark their records dirty, which is why the
  reference capture alone is not enough (§6.8 found 630 such calls).
- Gated by a check mode that recomputes always and compares.

Expected: up to ~4%. Small. Built only if 2a–2b leave it worth having.

### 6.1 As built (2 Dec 2026) — one walk, not a skip

Measured on the reference plan before building:
- Derived metrics were 153 ms of an 809 ms path: net worth 78, net liquidity 42, offset capacity 33.
- Only 1,921 of 10,824 events (18%) changed no top-level reference **and** ran no declared in-place
  reducer.
- One of those still changed a metric: the date moved, and net liquidity reads the date. With "same
  date" added, 1,412 events would be skippable, about 20 ms (2.5%).
- A skip would also leave the metrics stale after anything that edits a record in place outside a
  reducer (a workbench edit, say), and nothing would catch it. Not built.

What was built instead is sound by construction:
- Only 26 of the ~200 top-level values are records any metric reads.
- `deriveHouseholdMetrics` (`src/finance/derived-metrics/household-metrics.js`) walks the state once.
  `metricRecords` collects the entries with a numeric `balance`, a numeric `value` or an MSBS scheme,
  which is the union of what the three metrics read, in state order.
- Each metric then iterates that list (a new optional `values` argument on `deriveNetWorth`,
  `deriveNetLiquidity`, `deriveOffsetCapacity` and their `compute*` functions). Every metric skips
  anything outside the set, so the sums are bit-identical.
- `BaseScenario` registers the one function instead of three. It writes the same `state.metrics` keys
  in the same order.

`tests/unit/household-metrics.test.mjs` (HHM-1 to HHM-4) runs a state that reaches every branch: an
account, a loan and offset, property with a mortgage, a speculative collectible, company equity, a
foreign account and an MSBS benefit. It runs before and after an age gate, and checks key order and
values against the three separate metrics. HHM-4 (an MSBS record with no balance) is mutation-checked
against dropping the MSBS clause.

Gates: byte-identical against `main` as before; `npm test` passes. One path `off` ~0.80 → ~0.70 s;
MC 8 paths 6 → 5 s lean (10 s with spending).

## 7. Phase 2d — the flat layout, and the re-evaluation

After 2a–2c, the projection is **~0.75 s a path**: n = 1000 on 8 cores in ~95 s. What remains is
the model's own work, mainly holdings arithmetic (~20% now, more as a share later) and the engine's
per-action bookkeeping.

Phase 2d would move holdings into a flat layout: account and security ids interned to integer
indexes, lot fields in typed arrays, the holdings reducers rewritten to loop over them. That is the
layout step 3 (Rust/WASM) needs. But it is a rewrite of the holdings family (`holding-utils`,
`holding-reducers`, `holdings-earnings`) and of every reader of `account.holdings`, including the
workbench views. It is specified only after 2a–2c are measured, with three questions answered:

1. **What does a path cost after 2c,** and how is the rest split between holdings, engine and the
   long tail?
2. **How many events and reducer runs does a path need?** ~10,800 events and ~64,000 reducer runs
   over 44 years is ~20 events a month. Some of it is monthly earnings (design 127). A model-level
   saving (batching months that nothing observes) would scale every later step.
3. **How far do paired runs and streaming (design 136 §10.3) close the gap without any of this?**
   The goal is to see an edit's effect fast, not n = 1000 for its own sake.

### 7.1 The re-evaluation (2 Dec 2026, after 2a–2c)

**Where a path stands** (reference plan, single thread, same harness throughout):

| | `main` | now | |
|---|---|---|---|
| one path, `off` | 1.59 s | **0.70 s** | 2.3× |
| one path, `diffs` (spending telemetry) | 11.6 s | **1.24 s** | 9.4× |
| one path, `full` | 14.2 s | 9.9 s | 1.4× |
| `mc-run`, 8 paths, spending on (serial) | 96 s | **10 s** | |
| `mc-run`, 8 paths, lean (serial) | 13 s | **5 s** | |

n = 1000 lean on 8 workers is ~1–1.5 minutes; with spending, ~2.5 minutes. The goal is a few
seconds: ~24 ms a path, still ~30× away.

**Question 1: what is left.** The profile is flat. No function is above 4% self time:
- holdings arithmetic (growth, patch, reprice, sync) ~22%;
- engine bookkeeping (queueing, decorating actions, observers) ~11%;
- derived metrics ~5%;
- the rest is a long tail across ~100 reducer families.

There is no further phase-1-style hotspot to remove.

**Question 2: how much work a path is.** 10,824 events and 64,230 reducer runs. Twelve monthly
streams make almost all of it: earnings per account type, expenses, rental, interest, SS, the loan,
bond accretion and cash-sleeve interest, ~519 events each over 44 years (design 127's MONTHLY default).
The costliest is Roth earnings, at 15% of a path, and it is not a bug: the two Roth accounts carry
50–60 lots each, and every month every lot is grown and patched (~46k lot updates a path, ~1.5 µs
each). The model's cost is **lots × months**.

**Question 3: what each next step can buy.**

- **2d, a flat lot layout.** It targets the ~22% of holdings arithmetic and part of the metrics. Even
  a 3× speed-up there is ~20% of a path, so ~0.55 s. It is a rewrite of the holdings family and every
  reader of `account.holdings`, including the workbench views. Worth it only as the foundation for
  step 3.
- **Step 3, Rust/WASM.** To reach ~24 ms, the whole reducer set has to run ~30× faster. That means
  porting nearly everything, tax rules included, not only the hot families, because the profile is
  flat. It needs 2d's layout first.
- **Fewer events (a model choice, not an engine one).** A coarser earnings cadence for MC, quarterly
  instead of monthly, would cut the dominant streams about 3×. It is a modelling decision (design 127
  chose monthly for accuracy), and it would need its own study of how much results move.
- **Fewer paths for the same answer** (design 136 §10.3). Paired runs: n = 200 paired paths is ~15 s
  lean on 8 workers today. Streaming bands as paths finish. A warm worker pool.

**Recommendation.** Stop engine work here. Take the remaining factor from the product side first:
paired runs and streaming, which are cheap and already designed. Commission a cadence study (MC at
quarterly earnings, against monthly on the same seeds) before 2d. Only if both leave the loop too
slow, take on 2d as step 3's foundation, with step 3 as its own design. The engine is ~2.3× (lean)
to ~9× (spending) faster than `main`, with every output byte-identical. The next 30× is not in the
engine's bookkeeping any more.

### 7.2 Outcome (3 Dec 2026)

- **Taken:** paired runs and streaming bands, built as design 138.
- **Not scheduled:** the earnings-cadence study (quarterly against monthly on the same seeds), phase
  2d and step 3. Each needs its own design; none is started. The cadence study comes first if the
  loop is judged too slow, because a coarser cadence would scale every later step.

## 8. Decisions and open questions

**Decisions**

1. Step 2 is built as 2a → 2b → re-measure → 2c if worth it → re-evaluate (§7). Not step 3 first.
2. The reducer contract changes from "pure function of an immutable state" to "procedure on the
   engine's working state". Records stay copy-on-write inside.
3. Emitted actions go through an engine-owned sink, not the state (§4.1).
4. `instrumentOf`'s merged view is replaced by named reads, not memoised (§5).
5. **Q1 (owner, 2 Dec 2026):** a dropped emitted action that 2a finds is fixed **in 2a**, and the
   goldens are regolded, each change reported with its diff (§4.2).
6. **Q2 (owner, 2 Dec 2026):** no "pure" mode; I1′ checks outcomes (§4.4).
7. **Q3 (owner, 2 Dec 2026):** scripted reducers are left alone; returning a new object still works.
8. **(owner, 3 Dec 2026):** stop after 2c, as §7.1 recommends (§7.2).

**Open questions**

None.

# 138 — Streaming Monte Carlo, and when a paired answer is settled

**Status:** ACCEPTED AS BUILT 3 Dec 2026 (owner). Built 2 Dec 2026 ahead of acceptance at the
owner's request (§10). Decisions 1–8 stand as built; Q1 is closed: α stays fixed (§9). Closed.

**Related:** design 136 §10.3 (this design builds its "outside the engine" items), design 137 §7.1
(the re-evaluation that chose this over more engine work), design 100 (the baseline slot and the
paired readout this extends), design 89 §21.7 (the MC worker pool).

## 1. The problem

Design 137 made a path ~2.3× cheaper (lean) and ~9× cheaper with spending. A 1,000-path batch on
eight workers still takes about a minute, and the app shows nothing until every path is done.

Most batches in the app answer one question: *did this edit help?* For that question, two things
help more than raw speed:

- **Pairing.** Path `i` is seeded by its index (`seed = i + 1`, `mc-worker-core.js`), so path `i` is
  the same world in the baseline and in this run. The shared noise cancels. Design 100 already
  pairs a run with a kept baseline. What it lacks is any statement of **how sure** the answer is,
  so the only safe habit is to run the full n every time.
- **Seeing results as they land.** If the paired answer is clear after 150 paths, the remaining
  850 add nothing to the decision.

Design 136 §10.3 also listed a warm worker pool. That is already built: the controller owns one
pool and reuses it across runs (`monte-carlo-controller.js`).

## 2. What the owner decided (2 Dec 2026)

1. Write this design and build it in one go. Decisions not listed here are proposals.
2. **The user stops a run, never the run itself.** The paired difference carries an interval
   that stays valid however often it is looked at. It is marked *settled* when the interval
   excludes zero, and a Stop button ends the run.
3. **A stopped run keeps its finished paths as a normal result**, labelled "stopped at k of n".
   It can be replayed, inspected, and kept as a baseline. A later run pairs with it on the seeds
   both have.

## 3. A stopped run is exactly a shorter run

Every path's sampled params and in-loop random streams come from its index alone
(`perturbParams(base, i, …)` seeds `makeMcSeededRng(i + 1)`; `buildIteration` seeds the sim with
`i + 1`). Nothing in a batch depends on n. So **the first k paths of an n-path batch are, byte for
byte, a k-path batch.**

That gives the stopped result its definition, and the test that holds it:

- A stopped (or partial) result is built from the **longest contiguous prefix** of finished
  indices, `0 … k−1`. It is not built from whichever paths happened to finish first. On the pool,
  paths finish out of order, and the order is not random: a path that fails early runs fewer
  events and lands sooner. A "first finished" sample would over-count early failures. The
  index prefix is an unbiased sample, because indices are exchangeable.
- The pool hands out indices in order, so the prefix lags the finished count by at most about one
  path per worker.
- **STREAM-1** pins it: a run stopped at k, and a partial result built at k, deep-equal an
  ordinary run with `n = k`, apart from the `stopped` record (§5.2).

A path that threw is excluded, as today (`erroredRuns`). It still counts as *finished* for the
prefix, so one error never stalls streaming.

## 4. The interval: an anytime-valid confidence sequence

### 4.1 Why an ordinary interval is wrong here

A 95% interval computed at a fixed n is wrong 5% of the time *at that n*. Look at it after every
batch of paths and stop the first time it excludes zero, and the chance of a false "settled" is
far above 5%. That is exactly how a streaming panel will be used.

A **confidence sequence** is a sequence of intervals `C_1, C_2, …` with
`P(∃t: μ ∉ C_t) ≤ α`: it holds at every t at once. Stopping whenever it looks settled is
therefore safe.

### 4.2 Which one

The predictable plug-in empirical-Bernstein confidence sequence (PrPl-EB) of Waudby-Smith and
Ramdas, *Estimating means of bounded random variables by betting* (arXiv:2010.09686v7, §3.2,
Theorem 2, Eqs. 13–15), for observations `X_i ∈ [0, 1]`:

```
μ̂_t  = (1/2 + Σ_{i≤t} X_i) / (t + 1)
σ̂²_t = (1/4 + Σ_{i≤t} (X_i − μ̂_i)²) / (t + 1)
λ_t  = min( sqrt( 2·log(2/α) / (σ̂²_{t−1} · t · log(1 + t)) ), c )        c = 1/2
v_i  = 4 · (X_i − μ̂_{i−1})²
ψ_E(λ) = (−log(1 − λ) − λ) / 4
C_t  = Σλ_i X_i / Σλ_i  ±  (log(2/α) + Σ v_i ψ_E(λ_i)) / Σλ_i
```

The paper also shows that the running intersection `∩_{i≤t} C_i` is a confidence sequence. That
is what the panel shows, so the interval never widens as paths land.

It is chosen for three reasons:
- It is closed form, O(1) per observation.
- It adapts to the variance. A paired failure difference is mostly zeros (most worlds do not
  change outcome), and a Hoeffding-style bound would ignore that and stay wide.
- Its width approaches `σ·sqrt(2·log(2/α)/t)` (the paper's Eq. 17), within a log factor of an
  ordinary interval.

α = 0.05 (a 95% sequence).

### 4.3 What it is applied to

The observations run in seed order over the seeds both batches have. The order must be fixed,
because `λ_t` depends on it, and seed order is the order the prefix grows in.

| readout | per-world observation `d_i ∈ [−1, 1]` | mean of `d` |
|---|---|---|
| failure-rate change | `failed_this − failed_baseline` | change in failure rate (this − baseline) |
| after-tax net worth | `sign(this − baseline)` (ties 0, design 100's tolerance) | (worlds ahead − worlds behind) / n |

Each `d_i` maps to `X_i = (d_i + 1)/2 ∈ [0, 1]`, and the interval maps back with `d = 2X − 1`.

**Settled** means the interval excludes 0. The panel words it by direction: "fewer failures,
settled" or "more failures, settled". Otherwise it says "not settled yet".

The money readout is on the *sign*, not the dollar difference. A mean of dollar differences has
no bound, so no anytime-valid interval exists for it without assuming one. Design 100 already
argues against quoting the mean of wealth, and the sign is the "ahead in how many worlds"
question its readout asks. The dollar percentiles of the paired difference stay as they are.

**STREAM-2** checks coverage by simulation rather than trusting a transcription. Thousands of
synthetic sparse sequences, with a known mean, are watched at every t. The fraction that ever
leave their confidence sequence must stay under α.

## 5. Changes

### 5.1 Pairing on shared seeds (`mc-analysis.js`)

`pairingMismatches` today reports a different path count, or a different seed list, as *not
paired*. Both are wrong under §3: seed s is the same world whatever n was.

- A different n no longer breaks pairing. The comparison runs on the seeds both have.
- Pairing still breaks on what defines the stream: sequence risk, the processes, the bootstrap
  window, a pinned start, the sampled variables and their draw counts. These rules are unchanged.
- **No shared seed** is a mismatch ("no path in common").

The baseline section says how many paths it paired on whenever the two counts differ.

### 5.2 Streaming and stopping in the runner

- **`WorkerPool.mapTasks`** takes an optional `signal` (an `AbortSignal`) and `onResult(index,
  result)`. On abort, this call's jobs still in the queue resolve with a `CANCELLED` marker and
  are never sent. Jobs already on a worker finish: interrupting one would mean terminating the
  warm worker. Because the queue is FIFO by index, everything dispatched is a prefix, so a stop
  costs at most one path's time and loses nothing it waited for.
- **`McRunner._runIterations`** passes these through. The serial path checks the signal before each
  path.
- **`IntlRetirementMcRunner.run(base, onProgress, { signal, onPartial })`**. Its aggregation moves
  into one function that both the final result and a partial result call, so the two cannot
  drift. `onPartial(k, build)` fires when the contiguous prefix grows. `build()` returns the
  result for that prefix, so a caller that throttles never pays for a summary it does not draw.
  A stopped run returns that prefix's result with `summary.stopped = { at: k, of: n }`.

### 5.3 The app

- **Run becomes Stop** while a batch runs (`mc-config-panel.js`).
- **The presenter redraws the results from the prefix**, throttled to about once a second, and at
  the first 50 paths. Each partial redraw carries a banner: "Partial: k of n paths. The bands
  refine as paths land."
- **The Keep-as-baseline button is hidden on partial redraws.** Only a finished or stopped result
  can become a baseline.
- **The Runs list updates at the end, not on each redraw.**
- **The baseline section gains the two intervals (§4.3)** above design 100's rescue and
  money blocks, with the settled wording. It says "paired on k paths" whenever the two counts
  differ.
- A stop before any path finishes leaves the previous result on screen and says so.

The lever grid does not stream in this design. Its cells run one after another, and the paired
reading needs every cell.

## 6. Gates

- **STREAM-1** (§3): stopped and partial results equal an `n = k` run.
- **STREAM-2** (§4.3): the confidence sequence's time-uniform coverage, by simulation.
- **STREAM-3**: a cancelled pool resolves every queued job as cancelled and stays usable for the
  next batch, and in-flight jobs still return.
- Design 100's paired tests still pass, apart from MCA-6's path-count line, which this design
  changes on purpose (§5.1).
- The engine is untouched, so the byte-identical gates of designs 136 and 137 are not affected.
  `mc-run` arm files are still checked against `main`.

## 7. What this buys

On the reference plan, with eight workers, a paired run of a few hundred paths takes ~15–30 s and
is labelled by how sure it is. Without that label, the only safe habit is a full 1,000-path run
(~1–1.5 min). Whether it settles sooner depends on the size of the change. A change that flips one
world in a thousand will never settle, and the interval saying so is the honest answer.

## 8. Not in this design

- Streaming the lever grid (§5.3).
- `mc-run` streaming. The CLI's arms already run to a fixed n, and a study wants a fixed n.
- The earnings-cadence study (design 137 §7.1 step 2). That is its own design; not scheduled
  (design 137 §7.2).

## 9. Decisions and open questions

Owner decisions (2 Dec 2026):

1. Build ahead of acceptance.
2. The user stops a run; there is no auto-stop. The interval is anytime-valid.
3. A stopped run is a normal result, and it pairs on shared seeds.

Accepted as built (owner, 3 Dec 2026):

4. Partial and stopped results are built on the contiguous index prefix, never on the first
   paths to finish (§3).
5. The confidence sequence is PrPl-EB, with α = 0.05, c = 1/2, its running intersection, and seed
   order (§4.2).
6. The money interval is on the sign of the paired difference, not its size (§4.3).
7. A different n or seed list no longer breaks pairing (§5.1).
8. The grid does not stream (§5.3).

Closed:

- **Q1.** Should α be a setting? **No (owner, 3 Dec 2026, as built):** α is fixed at 0.05. It is
  the convention, and a setting invites tuning it until something settles.

## 10. As built (2 Dec 2026)

- **`src/finance/monte-carlo/confidence-sequence.js`.** Holds `BoundedMeanSequence` (PrPl-EB,
  running intersection), `signedMeanSequence` for [−1, 1] data, and `pairedSequences`, which
  gives §4.3's two readouts over shared seeds in seed order. The formulas were checked against
  the paper's text (Theorem 2, Eqs. 13–15), not only recalled.
- **Pairing (`mc-analysis.js`).** `sharedSeedCount` was added. `pairingMismatches` drops the
  path-count and seed-list rules and reports "no path in common" instead. MCA-6 was changed on
  purpose.
- **Pool and runner.**
  - `WorkerPool.mapTasks` takes `signal` and `onResult`, and the `CANCELLED` marker is exported.
  - `McRunner._runAll` takes `{ signal, onPrefix }`, tracks the contiguous finished prefix and
    returns `stopped`.
  - `IntlRetirementMcRunner.run` takes `{ signal, onPartial }`. Its aggregation is `_result`,
    shared by the final and partial results.
  - `FarmMcRunner` calls `_runAll` with the old signature and is unaffected.
- **App.**
  - Run reads Stop while a batch runs (`mc-config-panel.js`).
  - The presenter redraws partials from 50 paths and at most once a second (`PARTIAL_MIN_PATHS`,
    `PARTIAL_REDRAW_MS`). Redraws keep the scroll position, and a teardown aborts the run.
  - The results panel shows the partial and stopped banners and hides the baseline button on a
    partial.
  - The baseline section reports "paired on k paths" and a settled block of six badges: the
    change, the interval and the verdict, for failure and for ahead-minus-behind.
  - The `mc-results` and `mc-config` help topics describe all of it.
- **Tests.**
  - `confidence-sequence.test.mjs`: STREAM-2 coverage in four regimes, plus CS-1 to CS-5.
  - `mc-streaming.test.mjs`: STREAM-1a/b/c (serial stop, pool stop, every partial equals an
    n = k run) and STREAM-3a/b (the pool is reusable after a cancel; cancel semantics on a
    fake worker).
  - `tests/viz/mc-streaming-ui.test.mjs`: seven UI tests.
- **Gates.** `npm test` passes. `mc-run` arm files are byte-identical to `main` on both plans.
- **Found in the browser check.** A 300-path run paired against a 276-path stopped baseline
  showed every paired world identical, yet the side-by-side table showed P10 +\$56k and P90
  −\$194k. The table read each batch's own summary, so the 24 paths only one batch had appeared
  as a change. Paired on a subset, the table now computes its levels over the shared seeds, by
  the summary's own rules (`sideBySideFigures`), and says so in its header. A viz test pins it.
- **Verified in the app** (dev server, default plan, real workers):
  - Run reads Stop.
  - The Partial banner appeared at 51 paths and redrew at 92.
  - Stop at 268 finished paths gave "Stopped at 276 of 300", the paths already on workers.
  - That result was kept as the baseline, and the next run showed "paired on 51 paths"
    mid-run, then 276.
  - An unchanged plan reads +0.0 pp, "not settled yet". That is correct: nothing changed.

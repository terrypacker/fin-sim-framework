# 140 — Spending over time in MC Results: judging a plan by what it lets you spend

**Status:** ACCEPTED 3 Dec 2026. **All four phases BUILT 3 Dec 2026** (§7). All six of
the owner's answers are in (§9): spending is shown in **real** dollars; **living spend** is the
default measure; there is **one headline number**, certainty-equivalent (CE) spending; and
Q1–Q3 were taken as recommended. The owner's scope rule: build everything that works without
*Record spending* at the default telemetry, and do **not** drop a feature because it needs the
spending cube. Anyone digging into spending will tick the box.

**Related:**
- design 89 (spending definitions, taxonomy and the cube; §21.3 names the missing per-year vector)
- design 100 (the MC analysis surface)
- design 82 §8 (the asset-mix bands and the marginal-band rule)
- design 138 (paired baseline intervals)
- design 38 §5.2 (`cumulativeConsumption`) and design 39 (CRRA utility)
- issue #608 (closed after the CLI got `mc-run --consumption`; the panel never got a readout)

## 1. The problem

MC Results leads with failure rate, which counts paths that ran **out of funds** (OOF). OOF
measures one thing: whether the liquid book hit zero. Under a fixed spending rule that is the
right question. Under an adaptive rule it stops measuring plan quality, and can point the wrong
way:

- **GUARDRAIL** rarely runs out, because it cuts. A plan "passes" by cutting real spending by a
  quarter (#608).
- **AMORTIZED** aims the portfolio at zero at the horizon by construction. Nearly all of its
  failures are a shortfall in the **final month or two of the plan**, on paths that still hold
  large illiquid wealth (the house). A failure rate near 50% can sit beside a real-ruin rate near
  zero.

The question for such a plan is **what it lets the household spend, year by year, across
worlds**. That covers how much, how evenly, how far it falls in bad worlds, and how often it
falls to the floor. The panel cannot show any of this. With *Record spending* on, it shows a
**lifetime** per-category table only (design 89 §21.8.1).

## 2. What already exists

| piece | where | cost |
|---|---|---|
| Lifetime real consumption at each year boundary, on every MC path | `createMcSampler` → `timeSeries[].consumption` (`mc-sampling.js`) | free at `telemetry: 'off'` |
| Differencing that into real spend per year | `consumptionByYear` / `consumptionYears` in `scripts/lib/mc.mjs`; tested in `mc-consumption-series.test.mjs` | — |
| A CE spending score with a subsistence clamp and a below-floor count | a private study script, not in `src/` | — |
| `crraGamma` scenario param (default 1.5) and `AccumulateConsumptionUtilityReducer` | toolsets | — |
| Lifetime per-category spending, tax share, went-short | `summarizeSpendingForRun` on the cube | *Record spending* (`telemetry: 'diffs'`) |
| One-class-at-a-time P10–P90 bands with chips, plus a failed-path median | `McResultsPanel._buildMixSection` | pattern to copy |
| Paired baseline with anytime-valid intervals | design 138 | — |

Phase 1 is therefore mostly a **panel**, plus moving two functions into `src/`.

## 3. Two tiers of data, and two meanings of "real"

**Always available (default telemetry):**
- **Living spend per year**: realized `EXPENSE_DEBIT`s, real base-year USD, as the household
  experienced them. Every spending rule moves this, so it is the default measure.
- **The essential floor per year** (phase 2). This is `state.expenses.essential` sampled at each
  year boundary, in the same units as living spend. Without it, nothing can say "at the floor".

**With *Record spending*:**
- **The whole cost per year by category**: living, housing running/repair, discretionary
  events, US and AU tax, interest. Per-year tax, total cost and composition need this.
- **Shortfall per year**: intent minus realized, which shows *where* a path went short.

**Two "real" conventions exist, deliberately (design 89 §9.b.1 vs
`AccumulateConsumptionReducer`):**
- Consumption converts AUD at the **base-year anchor rate** and deflates by the **residence**
  index. That gives the household's basket.
- The cube converts at **spot** and deflates by the **US** index. That gives the USD cost.

They agree only under exact purchasing-power parity. **Rule: never draw the two on one axis.**
- The living-spend chart, the badges and the scatter use the consumption convention.
- Every cube view (category chips, composition, tax share) uses the cube convention, and its
  axis label says "USD cost".

A test pins the two to agree on a USD-only plan, where the two conventions coincide.

**Partial years are dropped.** A plan that starts mid-year has a stub first year, and the year
after the horizon reads zero. Both would distort the bands and the CE. The window is the full
calendar years: the first year that starts on or after the plan start, through the last year
that ends on or before the plan end. That is the window the CE scoring used.

## 4. The views

### 4.1 Annual spend fan chart (always)

This is a new section shaped like Asset Mix. Real annual spend over the plan:
- a P10–P90 band and a P50 line
- a dashed **failed-path median**, as on the mix chart
- the **floor** as a thin reference line (median real essential across paths; phase 2)

**Measure chips** sit above the chart:
- **Living** is the only chip without *Record spending*.
- With the cube on, the chips add **Total cost**, **Tax**, and one chip per category that fired.
- One measure at a time, because per-category percentiles are **marginal** (design 82 §8). The
  P90 of tax and the P90 of living come from different paths, so stacked bands would be wrong.

### 4.2 Composition (*Record spending*)

A stacked area of the **mean** per category per year. Means add up and percentiles do not, so a
stacked mean is the one stacked chart that is honest about composition. The tooltip gives each
category's share of that year. A failed / survived toggle splits the stacked means by outcome.
The question it answers: is the failure mechanism tax, housing, or living?

### 4.3 Spending-quality badges (always)

A badge row in the spending section. **CE spend is the headline.**

| badge | definition | needs |
|---|---|---|
| **CE spend** (headline) | CRRA certainty-equivalent real monthly spend over the window, at γ (§9 Q1). Per path: mean utility over the years. Across paths: the mean of those. Then invert u. Spending is clamped at a subsistence level so one broke year cannot send u to −∞. The clamp is stated on the badge. | — |
| Floor spend | P10 across paths of each path's **worst** full year | — |
| Typical spend | P50 across paths of each path's mean annual spend | — |
| Deepest cut | P50 / P90 across paths of the largest fall from an earlier high (peak to trough; phase 3). Read on living spend alone with the cube | — |
| Short before final year | Share of paths with an OOF date before the plan's last full year: the failure rate with the horizon artefact removed (§6) | — |
| Path-years below floor | Share of path-years below the survivor-adjusted floor | phase 2 |
| Tax > 50% of spending, Went short | Unchanged (design 89 §21.4) | cube |

The existing lifetime category table stays, under the cube views.

### 4.4 Spend vs estate scatter (always)

One dot per path:
- x = lifetime real spend, or the path's own CE (a toggle)
- y = terminal real net worth
- failed paths in red

It answers the trade-off directly: did a change buy more spending, or a bigger estate? A
die-with-zero plan should sit low and right. Clicking a dot selects that path in MC Runs, so it
can be replayed. The Spending panel then shows it over time, as design 89 §21.5 intended.

### 4.5 Representative runs (always)

Add **Leanest spending**, the path with the lowest CE, beside Best / Worst / Median / Most
volatile, which are all net-worth picks today. Under an adaptive rule, that path is the one
worth replaying.

### 4.6 Against baseline (always)

When a baseline is kept, pair path *n* with path *n* (design 138). Report:
- the CE difference
- the floor-spend difference
- the share of paths whose worst year improved

All three use 138's anytime-valid intervals. "2% gold raised floor spend by X on the same
worlds" becomes a statement with an interval, instead of two noisy readings.

## 5. Where the code goes

- **`src/finance/spending-reporting/spending-over-time.js`** (new, pure):
  - `consumptionByYear` and `consumptionYears`, moved from `scripts/lib/mc.mjs`, which
    re-exports them so `mc-run --consumption` is unchanged.
  - `fullYearWindow(years, simStart, simEnd)`
  - `spendBands(runs, { ps })`
  - `pathSpendingQuality(series, { gamma, subsistence, floor })`, which returns worst year, mean,
    deepest cut and below-floor years
  - `ceSpending(paths, { gamma, subsistence })`

  These are the shared definitions. The CE formula moves here from the study script, with
  tests: the CE of a constant path is that constant; CE falls with γ on an uneven path; the
  clamp binds.
- **`mc-sampling.js`** (phase 2): add `essentialReal` to each point, converted exactly as
  `AccumulateConsumptionReducer` converts a debit, so it is on the same axis as living spend.
  This is sampler-only, so it cannot change a run. Check which MC fixtures pin the `timeSeries`
  keys before landing.
- **`summarizeSpendingForRun`** (phase 3): add a `byYearReal` field shaped
  `{ years, categories: { CAT: [...] }, tax: [...], shortfall: [...] }`.
  - About 45 years × about 12 series per path: small beside `timeSeries`, and two orders of
    magnitude under the cube that design 89 §20 rejected keeping.
  - The lifetime fields stay. A test asserts that each category's years sum to its lifetime total.
- **`McResultsPanel`**: replace `_buildSpendingSection` with an always-present spending section
  holding the badges, the fan chart, the scatter and (cube on) the composition and the lifetime
  table.
  - The section uses only per-path series and never touches state, so it redraws from partial
    results under design 138's streaming the same way the fan chart does.
- **`McRunsPanel`**: the Leanest spending representative.
- **Help:** `help/panels/mc-results.md` gains the spending section and is restamped. A new concept
  topic, *Judging a plan by its spending*, explains CE, the floor and why OOF misleads under
  adaptive rules. Its claims cite this doc. Param descriptions are not restated.

## 6. The end-of-plan "failure" under AMORTIZED (#819)

This is out of scope here, but §4.3's "short before final year" badge works around it, so it is
recorded here.

AMORTIZED aims the liquid portfolio at zero at the horizon. A small shortfall in the final
debit(s) then sets `scenarioFailed`. Those paths are not ruined, and the panel calls them
failures. There are two candidate fixes, for a separate issue:
- **(a)** the rule leaves a small terminal margin, for example the final year's essential spend;
- **(b)** failure under a flexible rule means **below the essential floor before the last
  year**, not "liquid book reached zero".

(a) is a spending-model change and (b) is a definition change. Neither belongs in a reporting
design. Until one lands, the panel shows both numbers side by side, because the badge has a
different definition from the success rate.

## 7. Phases

| phase | contents | touches the sim? |
|---|---|---|
| **1** ✅ | `spending-over-time.js` + tests; fan chart (Living); badges except below-floor; short before final year; scatter | no |
| **2** ✅ | `essentialReal` sample; floor line; path-years below floor | sampler only; run unchanged |
| **3** ✅ | `byYearReal` in the cube summary; measure chips; composition; per-year tax | *Record spending* path only |
| **4** ✅ | paired baseline deltas; Leanest spending representative | no |

Each phase ships on its own. Phase 1 alone answers the owner's question for any spending rule.

**Phase 1 as built.** These choices go beyond the text above:
- All amounts are computed annually. CRRA is scale-invariant, so the CE is computed with a
  clamp of 12,000 a year and shown per month. A test pins it to the study's monthly formula.
- The panel learns the plan window, γ and the spending rule from a new
  `summary.spendingContext`. Without dates, the window drops the first and last samples.
- "Deepest cut" is a share of the year before, not a dollar fall, so it compares across
  plans of different size.
- The adaptive-rule pointer fires for GUARDRAIL, AMORTIZED and REGIME_AWARE.
- Measure chips wait for phase 3: with only *Living* there is nothing to pick.
- Clicking a scatter dot marks the path in MC Runs (`McRunsPanel.focusSeed`). Replay stays a
  click on that row.

**Phase 2 as built.**
- `essentialReal` is real base-year USD **per month**: `src/finance/spending/essential-floor.js`
  applied to `state.expenses.essential`.
- It reuses the living debit's own steps: the anchor re-base (now exported from `expense-fx.js`)
  and the reducer's to-real step (`realBaseYearUsd`, which the reducer itself now calls). A test
  drives the real handler and reducer across all three denominations and both residencies, and
  pins the floor to the booked consumption.
- The mortality handler already trims `expenses.essential` for a survivor. "Below floor"
  therefore compares each path with its own floor, with no extra 0.85 factor. The slack is
  0.5%, because a floor read at year end can sit a hair off a year that met it exactly.
- The floor line is the median across paths. The badge is hidden for runs that predate the
  field, rather than showing 0%.
- The worker passes `monthlyExpensesCurrency` from the base params to the sampler.

**Phase 3 as built,** with the owner's Deepest Cut changes (3 Dec):
- **Deepest Cut** shows "P50 x% · P90 y%". It is the fall from an earlier high, not a one-year
  drop: three 10% cuts in a row are one 27% cut.
- With the cube, Deepest Cut is read on the LIVING category alone, in the consumption
  convention. Every expense-debit row of the cube now carries `consumptionReal`, from the
  reducer's own `realBaseYearUsd` and the debit's stamped price level. A cut read on a
  spot-converted series would count exchange-rate moves as cuts.
- Tests pin the cube's `consumptionReal` total to `cumulativeConsumption`, on a USD-only
  plan and across a US→AU move.
- Without the cube, Deepest Cut reads all debits, and the card's hover text says what that
  includes.
- `byYearReal` = `{ years, categories, tax, total, shortfall, livingConsumption }`, on the
  `intentVsRealized` year axis.
- Fan chips: *Living spend* (consumption convention, with the floor), then *Total cost*,
  *Tax* and each non-tax category (USD cost, no floor). The cube's LIVING chip is labelled
  *Living cost* so the two livings are not confused.
- The composition stacks the non-tax categories plus TAX, which sum to the mean total, with
  All / Failed / Survived chips.
- Per-year tax is the *Tax* chip; there is no separate view.
- **Finding, not acted on.** The survivor trim (essential 0.85, discretionary 0.5) is a
  modelled fall in need, not deprivation, yet it reads as a cut. On an AMORTIZED plan with a
  two-person household, the deepest cut spans a death on a large minority of paths, and those
  cuts are visibly deeper. The rule's own cuts remain the larger part. Excluding the trim
  would need a per-person normalization; that is an owner decision.
- **Decided (owner, 3 Dec), built:** the trim is a statistic, not a cut. The sampler records
  `deaths` (a count of `state.deceased`, read only). The year of a death is part couple and
  part survivor, so it is set aside, and Deepest Cut is measured peak to trough on each side
  of it (`deepestCutAcrossDeaths`). A **Survivor Step** card shows P50 of each path's fall
  from the last full year before its first death to the first full year after, and the share
  of paths with such a death. That fall also holds what the rule did across those two years.
  A run recorded before this change has no death counts: its cut reads as before and the card
  is hidden.

**Between phases 3 and 4** (owner, 3 Dec): the section was always real and always USD, which
looked like a broken switch. Now:
- An "always real" tag on the header. Under Nominal, a note says spending stays real and why.
- The fan note names the basket (residence index, anchor FX), so it is not taken for net
  worth's "real".
- With AUD chosen, Living spend, the floor, the badges and the clamp show base-year AUD: each
  path's base-year USD × its own anchor (`anchorUsdAudOf`, the rate the reducer divided by).
  That is exact and stays in the consumption convention. The cube measures stay USD cost.
  The scatter's estate is net worth, so it is real by net worth's rule in the shown currency.

**Phase 4 as built:**
- `pairedSpendingDeltas(a, b)` pairs by seed over the shared seeds. It returns each arm's CE
  and floor spend on those paths, and the change.
- **Deviation from §4.6:** the CE and floor changes are point readings with no interval. A CE
  inverts a mean utility and a floor is a P10, so neither is a mean of bounded per-path
  values, and design 138's sequences do not apply.
- What does get the anytime-valid interval is the per-world sign: did this world's worst full
  year (and, separately, its own CE) rise or fall? (better − worse)/n settles once its
  interval excludes zero. A change within 0.1% of the larger side is a tie (`PAIRED_TIE`).
- The block sits under the spending badges, follows γ and the currency, and is absent when the
  baseline section says the batches are not paired. It warns when the windows differ.
- **Leanest Spending** in MC Runs is the lowest own-CE path at the scenario γ, with that CE
  on its card. When it is already a net-worth pick (often Worst), the labels merge rather than
  hide it.

## 8. Not doing

- **Stacked percentile bands.** They are wrong for the reason in §4.1.
- **Making the cube free.** Design 89 §21.6's in-state per-category accumulator remains the path
  to that. This design does not need it.
- **Changing the success rate.** §6 belongs to a separate issue.

## 9. Questions

Answered 3 Dec 2026: real dollars; living spend as the default measure; one headline number (CE).

Answered 3 Dec 2026, all as recommended:

- **Q1. Where γ comes from.** The panel offers a γ picker (1 / 2 / 3 / 5) that starts at the
  scenario's `crraGamma`, so the badge matches what the optimizer scores. The subsistence clamp
  is a fixed constant, stated on the badge.
- **Q2. Scatter y-axis.** Terminal real net worth, including the house, because the illiquid
  estate is exactly what AMORTIZED leaves.
- **Q3. Section placement.** The layout stays fixed. When the spending rule is adaptive, a
  one-line pointer under the success rate leads to the spending section.

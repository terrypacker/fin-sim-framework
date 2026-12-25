# 151 — Floor and fun bucket: a laddered floor, with gains harvested into a bucket that discretionary spending draws down

**Status:** ACCEPTED 20 Dec 2026. The owner took every recommendation in §11 (Q1–Q6, decisions recorded there).
Phase 1 (§4.1, §4.2) BUILT 20 Dec 2026, see §12. Phase 2 (§4.3) BUILT 20 Dec 2026, see §13. The PLAN basis and the planned inflow BUILT 20 Dec 2026, see §14. The end-of-plan fix BUILT 20 Dec 2026, see §15. The excess-over-target flow BUILT 20 Dec 2026, see §16. The ladder net of Social Security BUILT 20 Dec 2026, see §17. §4.4 is #892.
**Related:** design 96 (PERCENT_OF_WEALTH spending), design 97 (liquidity pools: §12.4a pool-flow purchases,
§20 gates), design 135 (forward ladder, `REAL_AMOUNT`, cover-floor gates), #889 (maturity cash reinvested on the
day). Raised by a study that found AMORTIZED spending and "floor and upside" are different strategies (the
floor-spending study's flag F3) and wants to test the second.

## 1. The strategy to model

Spending has two parts, paid from different places:

1. **The floor.** The essential slice of spending, a fixed real amount a year, is paid from a rolling **N**-year
   ladder of inflation-linked bonds (design 135's forward ladder). The ladder is refilled from equity only
   after a year in which equity went up. It must still hold **at least the coming year's floor** at the start
   of every year; when it is that short, it is refilled anyway, from the fun bucket first and equity last.
2. **The fun bucket.** After an up year, gains are moved from equity into a cash pool. Discretionary spending is
   paid out of that pool over about **M** years, so one bad year is spread over several years of spending
   instead of hitting one year's spending at once.

The household should **die with zero**: harvests are sized so that equity plus the bucket run out at the
horizon, and the ladder stops buying in time to run off by then.

## 2. How it differs from AMORTIZED

AMORTIZED sets spending to the annuity of *all* resources (every drawdown account plus the PV of the remaining
Social Security), never below the essential slice. If the bond pool held exactly the PV of the floor at the
amortization rate, then `annuity(all) = floor + annuity(rest)`, and the two strategies would set the same
spending *level* in every year. Their year-to-year movements are the same too, since only the equity side
moves. So the strategy is not a different level rule. It differs in three places:

| | AMORTIZED | Floor and fun bucket |
|---|---|---|
| The floor is funded by | nothing in particular (a minimum on the rule) | a bond ladder sized to it |
| After a down year, spending | falls with wealth at once | falls only as the bucket drains (1/M a year) |
| After a down year, equity is sold by | the spending draw when floor pools are empty, any ungated refill, the rebalancer | nothing (the ladder and bucket pay), unless the floor's cover falls below its minimum |

The question the study asks is whether a smoother spending path, plus not selling equity after down years, buys a
higher certainty-equivalent lifetime spend than AMORTIZED. Two earlier results bear on it:
- The bucket's cash earns less than equity.
- In the floor-spending study, a cash reserve was worth about the same as no reserve.

The expectation is a smoother path, not necessarily a higher one. The design has to make the arm runnable, not
predict it.

## 3. What the model has, and what it lacks

| Need | Today |
|---|---|
| A floor paid from a rolling real-amount ladder | **Have.** Design 135's `forwardLadder` account, `REAL_AMOUNT` target, ladder cash spent first by the paycheck. |
| Refill the ladder only after an up year | **Have.** `sourceReturnOver: 0` reads the source's prior-year return (`PoolFlowReducer#_gateOpen`). It means "after an up year", not "in one". |
| Refill anyway when the floor is nearly uncovered, and only up to that minimum | **Have, in the wrong unit.** `anyOf: [<market clause>, { targetCoverUnder }]`. A gate opened only by its cover floor refills only up to the floor (`coverCap` for a TRANSFER). But cover is measured in years of the *whole* spend line (`annualSpendBase`), and under this strategy the discretionary part swings. §4.3. |
| Refill from the bucket first, equity second | **Have, with a defect.** The probe (§5) confirmed a cash pool can fund a forward ladder, and that a second edge into the same pool tops up the rest in the same period. But a later edge is sized against what the earlier one *promised*, not what it delivered. §4.4. |
| Harvest gains into a cash pool, sized to die with zero | **Missing.** `fractionOfSource` moves a fixed share, which cannot hit zero at the horizon. Nothing sizes a target from an amortization. §4.2. |
| Set discretionary spending from what a pool holds | **Missing.** Every spending rule reads wealth (`computeWealthBasis`, `computeGuardrailPortfolioValue`), never one pool. The spending level and the flows are separate decisions. §4.1. |
| Stop buying ladder rungs before the horizon | **Have.** A `notAfter` gate clause on the refill edges. Without it, the forward ladder keeps N years of rungs past the horizon (it has no horizon of its own). |

## 4. Design

### 4.1 Spending from a pool: `wealthSpendBasis: POOL`

PERCENT_OF_WEALTH gains a fourth basis, `POOL`, and a param `wealthSpendPool` naming one liquidity-graph pool id.
The basis is the base-currency value of that pool's claims, read from the accounts directly rather than from the
cube, so it does not depend on when `PoolFlowReducer` stamped it. Everything else in design 96 applies unchanged:
- the slice: a new value `additional`, which makes the level the discretionary slice on top of the essential one
  (§12 explains why `discretionary` cannot serve);
- `wealthSpendSmoothing`, the ceiling and cut limits, and `wealthSpendRealFloor`.

The rate is a new mode, `YEARS`: spend `1 / min(M, years to horizon)` of the pool a year. The `min` is what makes
it die with zero. With a plain `1/M`, the last M years would leave a tail unspent.

`wealthSpendClasses` does not apply with `POOL` and is rejected at load (the pool's claims already say what it holds).

**Timing.** The spending rule runs at `PRE_PROCESS + 5` on the period advance. The pool flows are *planned* at `+3`
but *applied* by `POOL_FLOW_APPLY` actions emitted afterwards. So the rule reads the bucket **before** this year's
harvest lands, and the harvest is spent from the following year. That is a one-year lag. It is defensible ("spend
what is in the bucket on 1 January"), but it is a choice: Q2.

### 4.2 Sizing the harvest: target mode `AMORTIZED_YEARS`

A new pool target mode:

```
target: { mode: 'AMORTIZED_YEARS', value: M, over: ['growth', ...], realRate: r }
```

It means "M years of the annuity that runs the pools in `over`, plus this pool, to zero at the horizon":

```
D      = (Σ balance(over) + balance(this)) / annuityDue(r, years to horizon)     (a year)
target = min(M, years to horizon) × D
```

A refill edge `growth → fun` with `amount: toTarget` and gate `sourceReturnOver: 0` fills to it after an up year
and does nothing after a down one. Three properties follow from the target being recomputed from balances each year:

- **Catch-up is free.** After a run of down years the bucket has drained and equity may have recovered, so the
  first up year refills the whole gap. No counter of skipped years is needed.
- **It dies with zero.** At the horizon, `D` is the whole of what is left, and the spending rate of §4.1 is
  `1 / years left`.
- **It matches AMORTIZED in steady state.** A full bucket pays `target / M = D` a year, which is the upside annuity.

`annuityDue` is the function AMORTIZED already uses (`amortized-spending-reducer.js`), and the horizon is the plan end, as there.

The rebalancer must not see the bucket as part of the book: the bucket is its own cash account (§4.5), not a CASH sleeve.

### 4.3 Cover in floor-years: `spendBasis: ESSENTIAL`

`POOL_SPEND_BASIS` (today `LIVE`, `TRAILING`) gains `ESSENTIAL`: the annual essential slice, `state.expenses.essential × 12`.
It applies to `YEARS_OF_SPEND` targets as now. New: it also applies to the gate clause `targetCoverUnder`, which
reads `yearsOfCover` against the live line today. The clause gains an optional `spendBasis`, and the pool's
`yearsOfCover` is computed against it.

"At least the coming year's floor at the start of each year" is then
`anyOf: [{ sourceReturnOver: 0 }, { targetCoverUnder: 1, spendBasis: 'ESSENTIAL' }]`. Since a forward ladder spends
its nearest rung first, the cover-only refill buys the nearest gap (design 135 §3.3, nearest first).

### 4.4 A chained refill is sized against the promise, not the delivery

`PoolFlowReducer` plans every edge in one pass. An edge's amount is capped by its source's `available`, and later
edges into the same destination see `shortfall − promised`. The money then moves at `POOL_FLOW_APPLY`.

If the source has lost money between the plan and the apply, the earlier edge delivers less than it promised. The
later edge was already sized against the promise, so the destination is underfilled by the gap. The probe saw this
on a real plan: the cash edge's claims included a brokerage CASH sleeve that something else used up in the same
period (it fell by the same amount in the control arm, which had no such edge).

Two fixes:
- **(a)** Size each TRANSFER edge again at apply time from the destination's remaining shortfall, so the chain runs
  in sequence. The plan's `promised` stays for the in-portfolio edges, which have no apply.
- **(b)** Make `available` net of what the same period will take from the source.

(a) is exact and local. (b) needs every consumer of cash to be known at `+3`, which it is not. Recommendation: (a),
filed as its own issue (Q4). This strategy avoids most of it anyway by giving the bucket its own account.

### 4.5 The graph (no new code beyond §4.1–§4.4)

- **Pools:**
  - `ladderCash` (the ladder account's CASH, spent first by the paycheck);
  - `ladder` (the ladder account's BOND, `REAL_AMOUNT` = N × floor);
  - `fun` (its own cash account, `AMORTIZED_YEARS`);
  - `growth` (the equity sleeves);
  - the spending floats as today.
- **Flows:**
  - `growth → fun`: toTarget, gate `sourceReturnOver: 0`, ANNUAL.
  - `growth → ladder`: gate `anyOf[sourceReturnOver 0, targetCoverUnder 1 ESSENTIAL]`, ANNUAL, `notAfter` = horizon − N.
  - `fun → ladder`: same gate, but cover-only, at a higher priority than `growth → ladder`, so the bucket pays the
    floor's escape before equity does.
  - `fun → spending floats`: PAYCHECK.
- **Spending:** PERCENT_OF_WEALTH, basis `POOL` = `fun`, rate `YEARS` = M, slice `discretionary`.

A ladder whose rungs pay *more* than the floor needs no extra flow: its cash is spent first by the paycheck, so the
bucket is drawn down less and the surplus ends up in the bucket's arithmetic.

## 5. The probe that settled E4 (20 Dec 2026)

Question: can a cash pool fund a forward ladder's purchases, or only an equity pool?

Answer: **yes, and source-exact.**
- `PoolFlowApplyReducer` draws from the source pool's claims through the scoped `replenishSavings`, whatever they hold.
- It caps the purchase at the ladder's open gaps (`forwardLadderCapacity`).
- On a real plan with the refill edge redirected to a cash pool, the ladder bought rungs, and equity moved exactly as
  in the no-refill control.
- With the cash edge first and the equity edge second, equity topped up the rest in the same period, short by the
  §4.4 gap.

Side findings:
- A source in another currency converts at the draw, which for a US person is a §988 event (design 87 G2) and for an
  AU resident a forex event (design 147). The bucket should be in the floor's currency.
- One date can end up with two lots, one from each edge. That is cosmetic.

The figures are with the study.

## 6. Decision timing

All gates read the prior year (design 97 §20). The spending level is set on the period advance from balances before
that period's transfers (§4.1). One harvest therefore takes about a year to reach spending. That delay is the
smoothing working, but it adds to M: the effective smoothing is roughly M + 1 years.

## 7. Tax

- A harvest is a sale, so it realizes gains in up years, as the drawdown would have later. The lot strategy is the
  account's as usual.
- The bucket's interest is ordinary income.
- An escape refill from the bucket sells nothing.

## 8. Engine cost

Per period: one more pass over one pool's claims for the spending basis, and an annuity factor per `AMORTIZED_YEARS`
target. Nothing per month. §4.4(a) moves the shortfall arithmetic of TRANSFER edges from plan to apply, at the same cost.

## 9. Tests (sketch)

- **§4.1:** a pool basis spends `1/M` of the pool's claims; `1/years left` near the horizon; ends at zero on a
  constant-return path; a class filter with `POOL` is rejected.
- **§4.2:**
  - the target equals `M × annuity` of `over` plus self;
  - a down-year gate leaves the bucket alone, and the next up year refills the whole gap;
  - a deterministic run ends with equity and bucket at about zero.
- **§4.3:** cover against `ESSENTIAL` ignores a change in the discretionary slice; a cover-only refill stops at one
  floor-year.
- **§4.4:** two edges into one ladder whose first source loses cash between plan and apply fill the full shortfall
  (the probe's shape, as a unit test).
- **Golden:** a floor-and-fun-bucket plan, deterministic, covering the new target mode and basis.

## 10. Phases

1. §4.1 and §4.2: the strategy becomes runnable.
2. §4.3: floor cover in its own unit.
3. §4.4: the chained-refill fix (or its own issue, Q4).
4. Editors and help: the pool editor for the new target mode, and the spending panel for the new basis and rate.

## 11. Questions for the owner

Decided 20 Dec 2026: Q1 `YEARS`; Q2 accept the lag; Q3 accept, no cap; Q4 its own issue (#892); Q5 the bucket absorbs
the surplus (a dated shape remains available); Q6 as listed.

- **Q1. Rate form.** `YEARS` = M (spend `1/min(M, years left)` of the bucket), as proposed? The alternative is reusing
  `FIXED_RATE` with `1/M`, which does not die with zero.
- **Q2. The one-year lag** (§4.1, §6). Accept "spend what was in the bucket on 1 January"? The alternative is a second
  spending pass after the transfers apply.
- **Q3. Catch-up.** The target in §4.2 recomputes from balances, so the first up year after a slump refills the
  whole gap in one sale. Accept, or cap a single harvest (an `amount.max` as a share of the source)?
- **Q4. §4.4** as part of this design, or as its own issue first?
- **Q5. Social Security.** The floor ladder buys the full floor for life. Once Social Security starts, it covers part
  of the floor, and the ladder over-buys. Leave that to the surplus path of §4.5 (the bucket absorbs it), or taper
  the ladder's real amount at a date (a dated pool shape, design 109, which already exists)?
- **Q6. The study's arms.** The baseline is the current AMORTIZED plan. Sweep M ∈ {2, 3, 4, 5} and the cover floor ∈
  {1, 1.5, 2} floor-years, plus a "harvest every year" arm (no `sourceReturnOver` gate) to separate the effect of
  the bucket from the effect of the gate. Score by CRRA certainty-equivalent real spending at γ 1–5, as the
  floor-spending study did.

## 12. Phase 1 as built (20 Dec 2026)

**§4.2, `AMORTIZED_YEARS`** (`liquidity-graph.js`, `pool-metrics.js`).
- `{ mode, value: M, over: [poolId…], realRate }`; `realRate` defaults to 0.03, AMORTIZED's default.
- Accepted only as a pool target: a floor, a capacity or a trigger refuses it.
- `over` must name other pools of the graph, each once. Naming another AMORTIZED_YEARS pool is allowed, since only its
  balance is read.
- `resolveAmortizedTargets` runs after the remainder pass. It reads the pools' BALANCE (what they hold, §24.3), uses
  the AMORTIZED reducer's own `annuityDueFactor`, and honours `whenResident` and `maxFraction`.
- With no horizon the target stays null; at or past the horizon it is zero.
- `PoolFlowReducer` takes `horizonEnd` (the plan end) only when a graph or shape uses the mode, so every other plan
  serializes as before. No golden changed.
- The pool editor lists the mode so an edit keeps it. `over` and `realRate` ride the editor's untouched
  `targetExtra` until phase 4 draws them.

**§4.1, the `POOL` basis and the `YEARS` rate** (`wealth-basis.js`, `percent-of-wealth-spending-reducer.js`).
- `poolWealth` values one pool of the live `state.liquidityGraph` with the same `claimValueNative` the metrics use.
- `yearsRate` is `1 / max(1, min(M, years left))`.
- New params `wealthSpendPool` and `wealthSpendYears` (default 3).
- At load, the registry refuses a `POOL` basis with no pool, a pool the graph does not have, a class filter, or a
  slice other than `additional`. It also refuses `YEARS` with M under 1.

**Departure: the `additional` slice.** Design 96's `discretionary` slice treats the level as TOTAL spending and puts
the difference above the essential slice into discretionary. A bucket paying 1/M of itself is not total spending: the
ladder pays the floor from other money. Under `discretionary`, a bucket paying less a year than the floor would add
nothing at all, and found so in the first unit test. `additional` makes the level the discretionary slice itself;
every limiter (smoothing, the ceiling and cut bands, the real floor) then bounds that slice. It is a general slice,
not tied to `POOL`: "the floor, plus a share of the equity on top" can use it too.

Tests: `tests/unit/floor-fun-bucket.test.mjs` FFB-1..7. FFB-7 runs the whole load path, because a horizon or pool id
that never reached the reducers would pass every unit test.

## 13. Phase 2 as built (20 Dec 2026)

**`POOL_SPEND_BASIS.ESSENTIAL`.**
- It is `state.expenses.essential × 12`, converted to base currency exactly as `annualSpendBase` converts the whole line
  (`annualEssentialBase`, carried on the pool context as `annualEssential`).
- `YEARS_OF_SPEND` targets and capacities accept it through `spendForSpec`, and so does a `trigger.below` sized in years.

**The cover clause.** `targetCoverUnder` takes an optional `spendBasis`, LIVE (the default, never written) or ESSENTIAL.
TRAILING is refused on a clause, because it is a target's smoothing kept on pool state. An ESSENTIAL clause reads
the destination's ACCESSIBLE value over the essential line, the same numerator `yearsOfCover` uses.

**The cover-only refill** is sized in money: `_maxCoverLevel` takes the largest of each clause's years times its own
spend line. With every clause on the live line, that equals `_maxCoverFloor × annualSpend`, so existing plans are
unchanged and no golden moved.

**Departure from §4.3.** The cube's `yearsOfCover` stays on the live line. Floor-years are computed in the gate, per
clause, because two flows into one pool may count cover differently, and a single pool figure would have to pick one.

**The editor.** It draws neither the clause's `spendBasis` nor a target's. A target's rides `targetExtra`. A gate
whose clause carries it is kept verbatim in `rawGate`, as every gate the table cannot draw already is. Drawing both
is phase 4.

Tests: FFB-8..11.

## 14. Two corrections from the first deterministic check (20 Dec 2026)

The first deterministic run of the arm found two defects in §4.1–§4.2 as built. Both are corrected here.

**F2 — the floor was counted twice.**
- Under §4.2 the target amortizes the `over` pools as if all of them were discretionary money.
- But in this plan those same pools also buy every future ladder rung, so they pay for the floor as well.
- Spending therefore front-loaded and then declined, where AMORTIZED's rose.

The correction is a second basis for the target:

```
basis: 'PLAN'
  D      = (portfolio + this pool + SS PV) / annuityDue(realRate, years) − essential × 12
  target = min(M, years) × D
```

- `portfolio` is exactly what the AMORTIZED rule amortizes (`computeGuardrailPortfolioValue`, every drawdown-priority
  account). SS PV is its `socialSecurityPv`.
- This pool's claims are added only for accounts that sum leaves out, so a bucket with no drawdown priority is
  counted once.
- The subtraction is done in expense units, where the essential slice is stated.

So the bucket's level is AMORTIZED's discretionary level, and the floor is paid out of the same resources once.
`basis` defaults to `POOLS` (§4.2, unchanged, not written), and PLAN takes no `over`.

**F1 — every harvest was spent a year late.**
- The spending rule (+5) read the bucket before the same advance's refill, planned at +3 and applied at
  POSITION_UPDATE, had moved.
- So year 1 paid only the floor, and every later year spent the previous year's bucket. This departs from Q2's
  "accept the lag", because the lag turned out not to be small.

The correction has two halves:
- **In the flow reducer.** When it is given `pendingPools` (the pool a POOL-basis PERCENT_OF_WEALTH rule names; the
  behavioral registry passes it), it publishes `poolRefillPlan.pending = { action, at, ccy, byPool }`. That is the
  net cross-account transfer planned into each named pool.
- **In the spending rule.** It adds that transfer only when the plan was made by the same action on the same day.
  By any later action the transfer is already in the balance.

Without a POOL-basis rule the key is absent, so no golden moved.

Tests: FFB-12..14, and FFB-7 now checks that the first year sees the refill.

## 15. Nothing funded past the horizon (20 Dec 2026)

**M = 1.** The owner's intent is that an up year funds the next year's fun and nothing more. With M > 1 the bucket
holds M years in cash to spend one. That came from my reading of "smooth the spending" at Q1, and the owner has
corrected it. With M = 1, a down year leaves the next year on the floor. The money not spent stays invested and comes
back through later, larger refills.

**F3, the last partial year.** The plan ends on a date that the annual resets do not line up with. On the last reset,
two things still funded a whole year, and whatever fell past the horizon was stranded:
- **The YEARS rate.** It now spends over the months actually left. The rate is 1 / min(M, years left), floored at one
  month rather than one year, so with half a year to go it is an annual rate of 2.
- **A YEARS_OF_SPEND size** (a target or a floor) now holds at most the years left, wherever the context knows the
  horizon.
  - Today the horizon is known only for a graph with an AMORTIZED_YEARS target, so no other plan, and no golden,
    moves.
  - Extending it to every plan is a separate decision.

Tests: FFB-4 (rewritten) and FFB-15.

**Still open, and not a timing defect.** Social Security lands on top of a ladder sized to the whole floor, and
nothing routes that surplus anywhere. Whichever cash source the paycheck reaches last keeps it.
- With the bucket last, the bucket keeps it. It holds about a year of fun once SS starts, and strands it at the
  horizon.
- With the bucket ahead of the ladder's cash, the ladder's cash and the US float keep it. This was tried, and left
  ~\$1M and \$2.2M idle.

The fix is a design question (§16, to come). One option is to size the ladder net of SS. The other is to move a
source's EXCESS over its own target, ladder cash beyond a floor-year, into the bucket. The owner's Q3 answer has the
surplus rung proceeds going to the bucket or equity.

## 16. A source's excess over its target (20 Dec 2026)

**`amount: { excessOverTarget: true }`** is a flow sized by its SOURCE: what the source holds above its own resolved
target, less what earlier edges already took from it this period. It is capped like any flow, by what the source can
give, the destination's headroom, `max` and a cover cap. The destination's demand is not consulted. The owner's Q3
answer is the case: surplus rung proceeds go to the bucket.

Refused:
- without a target on the source;
- together with `toTarget` or `fractionOfSource`;
- with a `trigger` (a trigger reads the destination's level, which this size ignores);
- between two in-portfolio pools. The rebalancer already holds those at target, so there is no excess for a flow to
  move.

A gate still applies. The key is written only when set, so no other flow changes shape. In the editor it is a third
amount kind, "source excess over its target".

In the study arm, the ladder's cash keeps one floor-year (`YEARS_OF_SPEND` 1, `ESSENTIAL`, capped at the time left
by §15), and an ANNUAL flow sends the excess to the bucket.

**What the deterministic run showed.** The surplus was not where §15 assumed.
- On 1 January the ladder's cash is rarely above a floor-year. The excess flow empties it at the horizon, but adds
  little before then.
- The Social Security surplus sits in the BUCKET. The paycheck spends the ladder's cash and the swept US float (SS)
  first, so the bucket is drawn by fun − SS, not by fun. About a year of SS stays idle in it.
- Moving the bucket ahead of the ladder's cash in the paycheck is worse. The ladder then keeps a floor-year of cash
  on top of its rungs.

The likely fix is §17's question: buy the ladder net of SS once SS starts. The rungs then pay floor − SS, SS pays the
rest, and the bucket pays all of the fun.

Tests: FFB-16 (validation) and FFB-17 (sizing, the gate), plus a viz round trip.

## 17. A floor ladder bought net of Social Security (20 Dec 2026)

**The difference from AMORTIZED that §16 found.**
- AMORTIZED counts Social Security once: its PV joins the portfolio, and the cash then pays part of each year.
- This design counts SS in the bucket's PLAN level the same way, but bought the floor in full beside it.
- Once SS started, SS and the rungs both paid the floor, and the surplus idled wherever the paycheck reached last.

**`forwardLadder.netOfSocialSecurity: true`.**
- Each payment date wants `max(0, annualReal − SS(date)) / dates × level`.
- SS(date) is the household's own benefits in payment that month (PIA × the own-claim factor, from the claim month),
  in sim-start money: the indexed PIA is divided by the ladder's US level. This is exactly what `socialSecurityPv`
  values.
- Spousal and survivor benefits are not counted, so it errs toward buying more floor.
- US price index only. The key is written only when set.

**`forwardLadder.endDate`** is the mirror of `startDate`: no rung matures after it. A die-with-zero ladder sets the
horizon. Before, the last purchases bought the 2070 rungs, which the plan never spends.

**An excess flow may take `toTarget: true` as its CAP** (amending §16): the source's excess, but no more than the
destination is short.
- Without the cap, the starting cash surplus overfilled an M = 1 bucket and was all spent in year 1.
- Bare `excessOverTarget` still moves the whole excess.

The account editor draws both new ladder fields ("Net of Social Security", "No Rung After"). The flow editor carries
the cap on an excess flow.

**The study arm** also routes, capped at the bucket's target:
- Shared Checking's excess into the bucket from the move on. Its target is zero while AU-resident, so the SS that
  collects there is all excess.
- The cash pool's excess over its quarter-year.

Without these, the bucket's PLAN target counted cash that no refill could reach, and the last years fell to the
floor.

Tests: FFB-18..20 and FFB-16/17 amended, plus editor round trips.

## 18. A chain is filled in full (issue #892, 25 Dec 2026) — BUILT

§4.4's fix, in a narrower form than option (a) as written. Re-sizing every edge at apply time from
the destination's live balance would also have changed plans with a single edge, because the
rebalancer and the day's spending move that balance between the plan and the apply. So the plan's
amounts stand, and only a **delivery gap** is re-planned:

- `PoolFlowReducer` lists, in `poolRefillPlan.standby`, each open TRANSFER edge that follows
  another into the same pool, with its `spare`: how much more it could give under its own limits
  (source, `max`, `fractionOfSource`, headroom, excess) after everything else planned out of that
  source.
- When `PoolFlowApplyReducer` delivers less than an edge promised, it emits the standby edges for
  the gap, in plan order. They are ordinary `POOL_FLOW_APPLY` actions marked `makesUpFor`, so tax,
  §988 and the journal treat them as any flow, and the panel's log shows why they ran.
- An edge the plan had no need of (the earlier promise covered everything) is on standby too. A shut
  gate is not. An `ANNUAL` edge that makes up a gap has fired for the year.

A graph with no chain gains no state key, and a chain that delivers emits nothing extra
(POOL-5g … 5g5).

On the study arm, most gaps are small and regular: the pool's `available` counts an account's minimum
balance, which the draw will not take, and a cross-border leg pays its transfer fee out of the amount.
The large ones are what §4.4 described: a source spent between the plan and the apply.

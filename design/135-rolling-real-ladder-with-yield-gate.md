# 135 — A rolling real-amount ladder, bought only while real yields pay

**Status:** COMPLETE. Phases 1–3 BUILT 1 Dec 2026; phase 4 (editors, help topic) BUILT 1 Dec 2026. §11 records where the build departs from the proposal. Raised by a study that wants to test a TIPS ladder that keeps a
fixed number of years of spending pre-funded at a fixed *real* amount a year, and stops buying when
real yields fall below a threshold.

**Related:** design 66 (bond fidelity: G5 TIPS, G8 ladders, §G9 no market discount), design 97
(liquidity pools: §12.2b residual targets, §12.4a pool-flow purchases, §20.13–§20.15 gates, dwell and
composition), design 109 (dated pool shapes), design 110 (pool control surface: `gate.<id>.*`
levers), design 112 (dated pool targets), design 121 §8 and design 125 (the TIPS market real yield),
design 128 (ladder-aware bond buys: `bondLadderIntent`, `buyIntoLadder`).

## 1. The strategy to model

A household holds a ladder of inflation-linked bonds in its own taxable account. The account is Hold
only, and the spending paycheck draws on it first. The ladder covers the next **N** years
of spending at a fixed **real** amount **A** a year. Each year:

1. The rung maturing this year is spent (this already works: a Hold-only account's cash in a
   target-less pool that the paycheck draws first).
2. If the market real yield at the ladder's far tenor is at least **T**, buy the rung that keeps
   N years covered: maturing N years out, costing A in today's dollars.
3. If it is below T, buy nothing, and the ladder starts to run off. Optionally put the money into
   another asset instead (§5). Buy rungs again once the yield is back above **T + b** (a band, so the
   decision does not flip every year).

The study sweeps T, and three choices for what happens while buying is stopped: nothing (the money
stays in equities), gold, or a nominal bond ladder.

## 2. What the model has, and what it lacks

| Need | Today |
|---|---|
| A Hold-only ladder account that the paycheck spends first | **Have.** Built by hand in a study builder: `rebalanceExcluded`, `reinvestDividends: false`, the account's CASH in a target-less pool ahead of the others. |
| A cross-account purchase that sells the right assets, books the tax and lands as a bond | **Have, in part.** A TRANSFER flow into a pool narrowed to one brokerage account and one sleeve is a PURCHASE (design 97 §12.4a, `purchaseTargetFor` → `replenishSavings(..., { depositAllocation })`). But `_creditTarget` lands the purchase as an undated nominal bond FUND lot. |
| A buy that becomes a dated TIPS rung at the right maturity | **Missing.** Design 128's `buyIntoLadder` exists, but only the rebalancer calls it, it splits a buy *equally over all N slots*, and `bondLadderIntent` is stamped by `BOND_LADDER`, which skips Hold-only accounts (63f52cb1). |
| A target that is a fixed real amount | **Missing.** `AMOUNT` is a fixed nominal figure; `YEARS_OF_SPEND` moves with the live spend line, so under a spend-the-gains rule (AMORTIZED) it would grow and shrink the ladder with the markets. |
| A gate that reads a real yield | **Missing.** The gate clauses read drawdown, return and years of cover (`pool-flow-reducer.js` `_rawNode`). |
| A band (stop below T, resume above T + b) | **Missing.** The gate's dwell (`sustainedYears`) is stateful but symmetric; nothing latches. |
| A sweepable threshold | **Have.** A clause with an `id` generates `gate.<id>.threshold` (design 110), which the MC grid and optimizer sweep. |
| A switch of destination at a date (e.g. to a domestic linker ladder after a move) | **Have.** Dated pool shapes (`liquidityGraphSchedule`, design 109). |

So the strategy can be said in the pool graph with four additions (§3). That beats a standalone
strategy: the graph already raises the money through the scoped draw, with CGT, wash-sale accounting and
cross-border transfers; it already has the panel, the ledger and the levers; and it already has dated shapes.

## 3. Design

### 3.1 Target mode `REAL_AMOUNT`

`{ mode: 'REAL_AMOUNT', value: V }` = V base-year units × the cumulative price level of the valuation
base currency's country since sim start (the same level the real-vs-nominal fold uses, design 79). For
a ladder, V = N × A. It obeys every rule an `AMOUNT` target obeys (validation, residual `after:` sums,
the panel's target column), and its trigger `below` accepts the same mode.

Why not `YEARS_OF_SPEND` with a pinned spend line: the ladder is sized to the *amount*, not to what the
spending rule wants this year. Under AMORTIZED the two differ by design.

### 3.2 Gate clause `realYieldOver` (with an optional band)

```
gate: { id: 'tips', realYieldOver: 0.02, realYieldRateKey: 'FIXED_INCOME_US', realYieldTenorYears: 5, reopenBand: 0.005 }
```

- **Reading.** `tipsRealYield(state, { rateKey, tenorYears, expectation })`
  (`yield-curve.js`): the nominal curve yield at that tenor, less the expected inflation over it.
  That is the same figure a TIPS rung locks in when it is bought (design 121 §8, design 125), so the
  gate and the purchase read one number. `expectation` is the plan's
  `bondLadderTipsExpectedInflation`. `realYieldRateKey` defaults to `FIXED_INCOME_US`;
  `realYieldTenorYears` defaults to the rate key's fund tenor.
- **Open/shut.** Open while the reading is at least the threshold. With `reopenBand: b`, a clause that
  shut stays shut until the reading is at least threshold + b (a latch, stored beside the dwell streak
  in the pool's `gateStreaks[flow.id][path]` as `yieldShut`). With no band, it is a plain comparison.
- **No reading** (no curve for that rate key): OPEN, matching `sourceReturnOver`'s absent-reading
  default. A plan without a yield model should not quietly stop buying.
- **Levers.** With an `id`, `gate.<id>.threshold` moves the threshold, and the band moves with it, so
  "resume at T + b" stays true across a sweep. Add `realYieldOver` to the clause → lever table in
  design 110's resolver.
- **Composes** with `not`, `anyOf` and `allOf` like any clause. `not { id: 'tips', … }` is the "while
  stopped" branch (§5), and because both branches name one `id`, one sweep moves both.

### 3.3 A forward-fill ladder intent: buys become rungs at the far end

New account field, beside design 128's `bondLadderIntent`:

```
forwardLadder: { years: N, annualReal: A, paymentDates: ['01-15','07-15'], inflationLinked: true,
                 priceIndex: 'US', rateKey: 'FIXED_INCOME_US', taxExemption: 'state', minTopUp: 0.05 }
```

- **A purchase into this account's BOND sleeve** (`_creditTarget` with `depositAllocation: BOND`)
  calls `buyForward` (`forward-ladder.js`). The window is the payment dates in the N calendar years
  *after* the purchase year; the current year is never bought, because its rungs were bought a year
  earlier, and a plan that funds its first year from cash must not have that year bought ahead of the far
  one. Each date wants its share of A × the `priceIndex` CPI level now. An empty date is a gap; a held
  date is topped up only when it is more than `minTopUp` (default 5%) short, because a rung's
  indexation is credited monthly in arrears while its want moves with the CPI level at once. Without
  the floor every refill bought a sliver of every date. Gaps are filled *in date order*, until the money
  runs out. Anything no gap can take is credited to the account's CASH sleeve, which the paycheck
  spends. It is never piled onto the far date. Each rung is a par lot at the market real yield for its own tenor
  (`_slotLot`, so lot ids, coupon locking and compaction follow design 128).
- **Why forward-fill and not equal split.** In steady state each year's refill replaces exactly the
  year that was just spent, which is the rung N years out. After a pause, the first refill rebuilds
  the *nearest* gap first, the one the household spends soonest.
- **No roll.** Forward-ladder rungs are `rollAtMaturity: false`. A matured rung becomes cash, and
  the paycheck spends it. The pool refill decides whether anything replaces it.
- **Not touched by `BOND_LADDER`.** The account is Hold only, which `BOND_LADDER` already skips, so
  the two intents can never meet in one account. Validation: an account may not carry both
  `bondLadderIntent` and `forwardLadder`.
- **Authoring.** An account editor field group ("Forward ladder": years, payments a year, real amount
  per year, inflation-linked). Per design 111, this needs help prose in `help/nodes/`.

### 3.4 Graph shape for the strategy (no new code; a template the study builds)

```
pools:
  ladderCash  claims ladderAcct[CASH]   no target   spendOrder first   (paycheck draws it)
  ladder      claims ladderAcct[BOND]   target REAL_AMOUNT (N+1)×A     (never drawn: no spendOrder)
  growth ...  (the plan's equity pools)
flows:
  growth → ladder   cadence ANNUAL, amount toTarget,
                    gate { id: 'tips', realYieldOver: T, reopenBand: b }
```

The ladder account is Hold only, so the edge is a TRANSFER (design 97 §12.4a, POOL-10d), and a
TRANSFER into one account's one sleeve is a PURCHASE. Its credit is routed by `forwardLadder` into the
right rungs. The target is (N+1)×A because the refill runs on 1 January, when this year's rungs are
still held. `cadence: ANNUAL` keeps the 1 July pass of a two-country plan from topping up a
half-spent year early.

**The rebalancer ignores this pool.** A pool made only of Hold-only accounts no longer sets the
rebalancer's class mix (`_resolvePoolTarget`). Before, the ladder pool's BOND target counted toward the
book, so whenever the ladder was short (its gate shut) the rebalancer bought bonds in the traded
accounts to make up for it, the opposite of what the gate decided. The goldens are byte-identical: no
golden had such a pool with a target.

## 4. Decision timing

The pool-flow reducer runs on each period advance (1 Jan, and 1 Jul in a two-country plan), and the
TRANSFER is applied on that advance. In a two-country plan the 1 Jul pass also sees the ladder a half
year short. The trigger at (N − 0.5) × A lets the July pass top up a half-year rung. An annual-only
purchase is the `cadence: ANNUAL` already on flows (design 97). The study states which it uses.

## 5. While buying is stopped: the "instead" branch

A second flow with the negated gate and the same `id`:

| Instead | Flow |
|---|---|
| **Nothing (stay in equities)** | No second flow. The ladder runs off, and the money stays where the plan's pools put it. |
| **Nominal bonds** | `growth → ladderNominal` with gate `not { id: 'tips', … }`. `ladderNominal` claims a second Hold-only account whose `forwardLadder` has `inflationLinked: false`, so the paycheck spends either ladder's cash. One target: `REAL_AMOUNT` N×A, residual `after: ['ladder']` (§12.2b generalised to `REAL_AMOUNT`). The two ladders together then hold N×A, whichever one bought. |
| **Gold** | The same shape with `ladderGold` claiming a GOLD sleeve of its own Hold-only account. There is no forward-fill, because gold has no maturity, so the paycheck draws it after the rung cash. |

When yields recover, the "instead" holdings are **not** sold to buy TIPS: they are spent down by the
paycheck, and new rungs refill behind them. Selling them is a separate choice that this design does not make.

The residual `after:` form (§12.2b) is written today for `YEARS_OF_SPEND`. This design extends it to
`REAL_AMOUNT` (`max(0, V × level − Σ contribution(after))`).

## 6. After a move: a domestic linker ladder

A dated shape (design 109) at the move date replaces the `growth → ladder` destination with a ladder
pool in a Hold-only **AU brokerage** account whose `forwardLadder` has `country: 'AU'`. Its rungs take
the AU rate key's real yield and index to AU CPI. AU brokerage accounts already accrete on AU CPI under
taxMode `au`. The gate's `realYieldRateKey` moves to `FIXED_INCOME_AU` in the same shape. The US rungs already
held run off. No new code beyond §3.

## 7. Tax

No new tax code. A rung is an ordinary inflation-linked bond lot, so its coupon and accretion follow
design 66 §G5, including AU-resident treatment (AU ordinary income, FITO capped at treaty Art 11(2)).
Two known gaps touch this strategy and are filed separately: #805 (no AU forex result when a USD bond
matures for an AU resident) and #806 (an individual's bond sale gets the CGT discount; the
forward ladder never sells, so #806 reaches it only through the "instead" gold sleeve, which is not a bond).

## 8. Tests (sketch)

- **POOL-RY-1..4: the gate.** Open at or above the threshold and shut below it. The band latch shuts
  at T and reopens only at T + b. No reading leaves it open. `gate.<id>.threshold` moves the threshold
  and the band together.
- **TGT-RA-1..2: the target.** `REAL_AMOUNT` equals V × the price level and never moves with spending.
  The residual `after:` works with `REAL_AMOUNT`.
- **FWD-1..5: the forward fill.** A steady-state refill buys exactly the date N years out. After a
  two-year pause, the refill fills the nearest gap first. A partial refill stops in date order. Rungs
  are par lots at their own tenor's real yield, with `rollAtMaturity: false`. `BOND_LADDER` leaves a
  forward-ladder account alone, and validation rejects both intents on one account.
- **FWD-E2E: the strategy end to end.** A deterministic plan with flat real yields above T keeps
  N×A real in rungs every year. Drop the yield below T at year k: no buys from k, and the ladder is
  empty by k + N. Raise it to T + b: it refills, nearest first.
- **Goldens.** All byte-identical: nothing changes a plan that uses none of the four additions.

## 9. Phases

1. `REAL_AMOUNT` target mode, and residual `after:` for it.
2. The `realYieldOver` clause with band, latch and lever.
3. The `forwardLadder` intent and `buyForward`, called from `_creditTarget` and the rebalancer's
   BOND buy. Validation.
4. The account-editor field group, help topic and `REFERENCE.md` regeneration.

Phases 1–3 are enough for a study that builds its graph in a script. Phase 4 is for the app.

## 10. Open questions

- **Q1. Purchase size when funding is short. ANSWERED (built): date order.** A scoped draw can raise less
  than it was asked for; the nearest gaps are filled first.
- **Q2. Coupons.** A rung bought at A real pays coupons as well, so the ladder delivers slightly
  more than A a year, and the extra cash is spent. Should the rung instead be sized net of the coupons
  it and the later rungs will pay, as a real ladder builder does? Proposed: no, not for v1. The
  difference is about the real yield × N / 2 of A, and the study measures the strategy, not exact
  cash matching.
- **Q3. Rebalancer interaction. ANSWERED (built), §3.4.** A Hold-only account is outside the rebalancer's
  book, but a targeted pool over one still set the class mix. Pools made only of Hold-only accounts are
  now skipped.

## 11. As built (1 Dec 2026)

- **Phase 1:** `REAL_AMOUNT` in `POOL_TARGET_MODE`, with `priceIndex` and optional `after`
  (`isRemainderTarget`). It is resolved in `pool-metrics.js` from `ctx.priceLevels` (CPI accumulator,
  else the expense-inflation accumulator), and a REAL_AMOUNT trigger `below` scales the same way. A
  REAL_AMOUNT residual counts what the referenced pools HOLD, not their targets: the ladder's target is
  a claim a shut gate is not keeping true, and counting it would size the "instead" pool at zero in
  exactly the years it exists for.
- **Phase 2:** `realYieldOver` with `realYieldRateKey`, `realYieldTenorYears` and `reopenBand`
  (`normalizeGate`). It is decided in `_evalNode` beside the dwell; the latch persists as `yieldShut` in
  the streak record. `gate.<id>.threshold` (range −1% to 4%) moves the threshold. `PoolFlowReducer`
  and `PoolFlowApplyReducer` carry the expectation spec only when the plan uses the feature, so every
  other plan serializes exactly as before.
- **Phase 3:** `forward-ladder.js` (`normalizeForwardLadder`, `forwardLadderDates`, `forwardLadderGaps`,
  `buyForward`); `forwardLadder` on `InvestmentAccount`, the serializer and the state projection
  (normalized there, so a bad spec fails at compile); the hook in `AccountService._creditTarget`; the
  rebalancer skip (§3.4).
- **Added while building the study (1 Dec):**
  - `coveredBy: [stateKey]`: a date on which another ladder holds a live rung is not a gap. It tests
    existence, not value, so it works across currencies and price indexes. Two ladders that take
    turns (TIPS and a nominal ladder while the gate is shut; US TIPS then AU linkers after a move) each
    extend the other's window instead of doubling its near years.
  - `startDate`: no rung matures before it. Tested, but the study uses `coveredBy` instead, because a
    fixed date leaves holes when the old ladder stopped early.
  - **Purchase cap:** a BOND purchase into a forward-ladder account draws at most
    `forwardLadderCapacity` (the window's gaps). The pool's target counts only this ladder's rungs, so
    without the cap a resume after a nominal stretch sold about \$520k of equity to sit as ladder cash.
    The leftover-to-cash path in `buyForward` still exists for a credit that arrives by another route.
  - **Coupon payout on the AU bond-sleeve path:** `BondSleeveCouponHandler` always reinvested, ignoring
    the account's `reinvestDividends` election (design 106). An explicit `false` now pays the coupon
    into the account's CASH sleeve (`addValue`, or a new sleeve when the old one was spent and pruned).
    The US path already honoured the election. Unset still reinvests, so the goldens are unchanged.
  - **Gate scope:** the study's yield gates use `scope: 'EDGE'`. At the default SOURCE scope a shut
    yield gate vetoes every sale out of the growth pool, the rebalancer's included.
- **Not built:** the rebalancer's BOND buy into a forward-ladder account (§3.3). A forward-ladder
  account is Hold only, so the rebalancer never trades it.
- **Tests:** `tests/unit/forward-ladder-real-yield.test.mjs`. It has 20 tests, including two full-sim
  runs: an open gate rolls the window a year at a time and rungs mature on their dates; a shut gate
  buys nothing and records why.
- **Phase 4 (1 Dec):**
  - **Round-trip, checked first.** Before phase 4 the pool editor lost data on the first edit anywhere
    in a ladder graph: a `REAL_AMOUNT` target's `after` was dropped, and a `REAL_AMOUNT` trigger was
    rewritten as a nominal `AMOUNT`. A `realYieldOver` gate survived only as an undrawn `rawGate`.
    `forwardLadder` survived an account save, because `updateAccount` merges. The phase-4 tests
    fail against the old editor.
  - **Pool editor** (`structured-param-editors.js`): the `REAL_AMOUNT` target mode with a Price index
    column and an optional "Remainder of" (`after` is written only when a pool is ticked; a REAL
    remainder is not offered to other remainders); a "below real amount" trigger; the "real yield at
    least X" clause with Yield curve, Tenor and Reopen band columns, and a sentence in the gate prose.
  - **F15:** a clause changed to `realYieldOver` puts its gate on EDGE scope; the author may set it back.
    The compiler also raises an advisory for any SOURCE-scoped yield gate
    (`collectSourceScopedYieldGates`), so a script-built graph is warned too.
  - **Account editor:** a Forward Ladder group on brokerages (years, real amount, payment dates,
    inflation-linked, price index, min top-up, start date, covered by). Undrawn keys (`rateKey`,
    `taxExemption`) are carried; defaults are not written; Save is refused with
    `normalizeForwardLadder`'s own message when the spec is bad; the hint asks for Hold Only.
  - **Help:** `help/concepts/forward-ladders.md`; nine field entries in `help/nodes/account.md`.

## As built, amended: a held rung counts its principal (issue #895, 25 Dec 2026)

`forwardLadderGaps` compared a date's want with the market VALUE of the lots maturing on it. For the
ladder's own rungs, which are par bonds, that is the indexed principal until rates move. For a bond the
household already held or imported it is not: a coupon below the market real yield means a price under
par, a date that looks short, and a second purchase on it.

- **The measure** is now `redemptionValue(lot)`, the same function the maturity uses: par × the lot's
  index ratio, floored at par; face for a nominal lot; nothing for a drained one. Par rungs read as
  before, and a rate move no longer makes a covered date look short.
- **The index ratio** was already on every unitised lot (`cpiIndexRatio`). What was wrong was its
  source for an authored lot: price ÷ face, which mixes the indexation with the discount. An
  authored ratio is now kept, and the holdings editor offers one on a dated TIPS. Blank keeps the old
  inference.
- **Coupons stay outside the measure.** They land on other dates as cash the paycheck spends. Counting
  them would make a date's cover depend on every other date's bonds.

The pool's own `REAL_AMOUNT` target still compares with its market balance, as every pool does. The
ladder's capacity caps the purchase, so a discount cannot cause an over-buy that way either. A ladder
full of premium bonds can read slightly full; sizing the target a year above the window, as the help
topic says, leaves room for it.

Tests: FWD-3e, FWD-3f.

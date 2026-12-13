# Design 145 — Part-year US state residency (#839)

**Status:** BUILT 14 Dec 2026, phases 1 and 2. The owner answered Q1–Q4 on 14 Dec (§7) and approved phase 2 on §8's sizing the same day. It supersedes design 117 D5's 1 January pin on `stateMoveDate`.
**Closes:** #839. **Builds on:** design 34 §9.1 (the reserved split), design 117 D5 (`stateMoveDate` pinned to 1 January), design 143 (move rows carry `usState`, so an AU→US return can pick a state).

## 1. The defect

State income tax is decided once, at the 31 December settle, from the primary person's residency that day (`state-tax-settle-service.js` `computeStateTax`). Income reaches the state accumulators only while the primary person is US-resident (`StateIncomeClassificationReducer.reduce`). Together:

- **US→AU year.** January–June income accrues, the 31 December settle sees an AU resident and returns zero. That state tax is never paid. Every plan with a `moveDate` and a residency state understates state tax in the move year.
- **AU→US year.** Only the post-return income accrues, and it is taxed with a full year's standard deduction and the full brackets. Neither state does that for a part-year resident (§2).
- **State→state.** Not reachable today, because `stateMoveDate` is pinned to 1 January for exactly this reason.

## 2. What the states say (on disk: `docs/us-tax/state/`)

Both states use a ratio, but they apply it at different points. The statutes are not on disk (capitol.hawaii.gov returns 403; nebraskalegislature.gov is unreachable from here, as for #795); the 2025 return instructions are, and they are what this design transcribes.

| | Hawaii, Form N-15 (2025 instructions) | Nebraska, Schedule III (2025 booklet) |
|---|---|---|
| State column | Column B: all income while resident, plus Hawaii-source income while not (line 864) | Line 1: Nebraska-source income while nonresident, "plus all income earned while a Nebraska resident that is not taxed by another state" (booklet line 1562). The model's other states are Hawaii and South Dakota, and AU income is not taxed by a US state, so in the model that is all income while resident |
| Whole-year column | Column A: total income from all sources "as if you were a full year Hawaii resident", Hawaii adjustments applied (line 856) | Form 1040N line 5 + 12 − 13: federal AGI with the Nebraska adjustments (Schedule III line 4) |
| Ratio | Line 37: Hawaii AGI ÷ total AGI, computed to 3 places and rounded to **2**; 0 if Hawaii AGI ≤ 0; 1 if total AGI ≤ 0 < Hawaii AGI, or Hawaii AGI > total (line 1743) | Line 4: Nebraska AGI ÷ total, computed to 6 places and rounded to **5**, never above 1 (line 1598) |
| Where the ratio applies | To the **deductions**: standard deduction × ratio (line 40b, line 2199), exemptions × ratio (line 42b, line 2276). Taxable income = Hawaii AGI − prorated deductions (line 43), taxed on the ordinary schedules and the capital-gains worksheet | To the **tax**: tax on full-year Nebraska taxable income (line 6), less the personal exemption credit (line 7), times the ratio (line 9, line 1618) |

So:

- **Hawaii** taxes only the Hawaii-period income, at rates that start from the bottom bracket, with deductions shrunk by the ratio.
- **Nebraska** taxes the Nebraska share of the tax on the whole year's income. Income earned while elsewhere pushes the Nebraska-period income into higher brackets.

## 3. Decisions proposed

### D1. Two accumulator sets, closed into parts at each residency change

- The existing `state*YTD` fields keep meaning "income while resident in the current state" (they are the state column).
- A second set, `stateYear*YTD` (same four routes: ordinary, pension, SS, capital gains), accrues **every** routed amount for the calendar year, whatever the residency. It is the whole-year column. The routed `*_TAX` actions already fire while the household lives in Australia (the federal return still taxes a citizen); today the reducer simply drops them at the residency gate. Recording them costs one addition per action and no new reducer.
- At any change that ends a state residency in the year (CHANGE_RESIDENCY to AU, CHANGE_STATE_RESIDENCY), the apply reducer pushes `{stateCode, fromMs, toMs, buckets}` onto `stateClosedParts` and zeroes the `state*YTD` set. This is design 34 §9.1's reserved `stateMovePeriodMs` marker, generalised to a list.
- The 31 December settle computes one return per closed part, plus one for the open part if the primary is still US-resident in a state, each against the same `stateYear*YTD` set. It then clears both sets and the list.

**As built (14 Dec).** Three refinements, each from a measurement or a test:

- The whole-year set exists only **during a calendar year with a move**. The compile writes `stateMoveYears` (the years of the plan's residency moves). The set is seeded at 0 when the run starts in one of them. Every 31 December settle opens it for a move year and deletes it otherwise. In every other year the classification reducer finds no year field and runs the untracked path, unchanged. Without this, a plan with a move paid for the set in every year abroad (§4).
- The set is seeded only when the plan has a residency move **and** names a US state somewhere: the `residencyState` param, a person's `residencyState`, `stateMoveDestination`, or a move row's `usState`. Without a state there is no part-year return to file. Seeding the set anyway journaled a tax-free settle every year for the default plan (TSE-7 caught it).
- A move on the year's first instant closes nothing (`closeStatePart` returns null). So today's 1 January state move (design 117 D5) is unchanged. `CHANGE_STATE_RESIDENCY_APPLY` already calls the same close, which is most of phase 2.

Code: `src/finance/tax/state/state-part-year.js` (fields, close, parts), `StateIncomeClassificationReducer._reduceTracked`, the close in both residency apply reducers, `StateTaxSettleService.computeStateReturns`.

### D2. Each state module gets a part-year method

`BaseStateTaxRatesModule.computePartYearTax(part, year, state)` with the two transcribed methods:

- `'prorate-deductions'` (Hawaii): ratio from part vs year (after the module's own adjustments, such as the pension exclusion, to both), rounded to 2; taxable = part income − standard deduction × ratio; ordinary brackets and the alternative capital-gains tax as today.
- `'tax-times-ratio'` (Nebraska): full-year tax on the year set as `computeTax` does now, times the ratio rounded to 5 and capped at 1. The refundable community-college credit is not prorated: it follows the property tax actually paid in the part.

As built, the base module's `computePartYearTax(part, year, state)` reads `_partYearMethod`, set in the HI and NE 2024 modules and inherited by later years and the inflation wrapper. The ratios are `hawaiiRatio` and `nebraskaRatio`, computed in integer steps so both roundings are exact. The Nebraska return lists the whole-year income lines and the tax on them, then a `Nonresident-Period Share of Tax` line that removes the rest, so the tax lines still foot to Gross Tax.

A full-year resident never reaches this method: with no closed part, the settle calls `computeTax` exactly as now. Every plan without a move keeps byte-identical output.

Exemptions are not modelled in either state module today, so there is nothing to prorate (Hawaii line 42b, Nebraska line 7). If design 144's dependents add them, they follow the same lines.

### D3. The settle uses the part's state, not the 31 December state

The zero-return when the primary is not US-resident on 31 December stays for a year with no closed parts. In a move year, the closed part names its own state, so the US→AU year pays its state tax.

As built, the settle emits **one `STATE_TAX_SETTLE_APPLY` per part**, each with its own `taxDetail.partYear` (`method`, `ratio`, `stateAgi`, `totalAgi`, `fromMs`, `toMs`) and its own debit. Each is a separate state return, so the document is titled `<ST> Part-Year Resident Income Tax (<from> to <to>)`. It carries a `Part-Year Ratio` worksheet section (`WORKSHEET`/`RATE` rows, outside the footing) and notes stating what it leaves out (Q1, Q3).

### D4. Phasing

- **Phase 0** (done with this design): sources on disk, `docs/us-tax/state/SOURCES.md`.
- **Phase 1** (BUILT 14 Dec): D1–D3 for a country move (US→AU and AU→US). Closes the lost tax. Goldens with a `moveDate` and a state change.
- **Phase 2** (BUILT 14 Dec, §8): take the 1 January pin off `stateMoveDate` (design 117 D5) so a mid-year state→state move produces two parts. Needs the date anchor relaxed and the optimizer's `stateMoveDate` range reviewed.

## 4. Engine cost

The owner's rule is that no change may be slower. A plan without a move pays one extra addition per routed action (the year set). If that measures above noise on `scripts/lab/perf-path.mjs --ab`, the year set can be written only when the plan has a `moveDate` or `stateMoveDate` (a flag read once at load), so plans with no move pay nothing.

**Measured (14 Dec)**, with `scripts/lab/perf-path.mjs --ab`, both trees in the scratchpad, run both ways (8 rounds; an identical-trees A/A read +0.3% and +1.1%):

| Variant | Owner's reference plan (a move and a state) |
|---|---|
| Whole-year set in every year, spread per action | about +2% |
| Same, written in place through `newState` | about +0.9% |
| As built: set only in move years | +0.4% / −1.1%, inside the A/A band |

The synthetic default plan has a move and no state, so it never tracks; it read inside the noise. A plan without a move never seeds the set; its only new work is one property test per routed action, and every golden without a state is byte-identical.

## 5. What this does not do

- **Credit for tax paid to another state.** It arises only when two states tax the same income. With sourcing as in §2, a part-year resident's income is taxed by one state at a time, except for Q2's nonresident-period source income.
- **Federal and AU effects of the extra state tax.** The move-year state tax becomes a real payment. Checked in phase 1: nothing outside the state chain reads it. The federal return has no itemised SALT line, and neither the US FTC nor the AU FITO reads `STATE_TAX_SETTLE_APPLY`. The payment reaches only cash, `cumulativeTaxesPaid` and the state-tax reports.
- **Nonresident-period income from the state** (Q1, a later phase). The documents say so in a note.
- **A joint return with one part-year spouse** (Q3, out of scope). The household moves together, and the documents say so in a note.
- **Per-person state residency.** The state stays a household attribute of the primary person (design 34 §4).

## 6. Tests

- Unit: each method against a hand-worked example from the instructions (Hawaii's line 37 example, 60,000 ÷ 90,000 → 0.67; Nebraska's 0.123467 → 0.12347), and the boundary rules of both ratios.
- E2E: a US→AU move on 1 July in each state pays move-year state tax; AU→US return prorates; no-move plans byte-identical (golden harness).

As built: `tests/unit/state-part-year.test.mjs` (SPY-1…10 unit, SPY-E1…E3 end to end, including the worksheet footing of both part-year returns). New golden `state-part-year` covers a NE household that leaves on 1 July 2027 and returns to HI on 15 March 2030. Every other fixture is byte-identical.

## 7. Questions for the owner

**Answered 14 Dec 2026:**

- **Q1 → a later phase.** Phase 1 leaves out nonresident-period state-source income and says so on the document.
- **Q2 → include it.** The whole-year column takes AU-period income (`_reduceTracked` adds every routed amount, at the event's FX rate).
- **Q3 → out of scope, noted.** Stated on the document and in §5.
- **Q4 → phase 1 now.** Phase 2 only if its work is small or comparable to phase 1; §8 sizes it.

The questions as asked:

- **Q1. Nonresident-period income from the state.** Both states also tax state-source income received while not resident (Hawaii Column B; Nebraska line 1): rent from property in the state, and business or farm income there. The model has Nebraska farm income (design 134) and real property that can sit in a state. Proposal: phase 1 leaves this out and says so on the worksheet; a later phase tags property and farm income with a situs state. Or do it now?
- **Q2. AU-period income in the whole-year column.** Both states' whole-year figure is "as if a full-year resident", so it includes AU-source income after the move, in USD at the event rate (the reducer already converts). Proposal: include it. It matters most for Nebraska, where it raises the bracket.
- **Q3. Spouse residency.** Hawaii and Nebraska both have rules for a joint return where only one spouse is part-year (Hawaii instructions line 571; Nebraska booklet line 571). The model moves the household together. Proposal: out of scope, noted.
- **Q4. Phase 2 now or later?** Phase 1 fixes every existing plan with a `moveDate`. Phase 2 only matters for a plan that moves between states mid-year. Proposal: build phase 1, then phase 2 if the owner wants mid-year state moves.

## 8. Phase 2: sized for Q4, then built

Sized at about a quarter of phase 1; the owner approved it. The sizing as written: Phase 1 already built the engine half:

- `ChangeStateResidencyApplyReducer` already closes the old state's part on a mid-year date.
- The settle already files one return per part, under each part's own state.
- The document title carries the part's dates, so two state returns in one year stay separate worksheet forms.

What remains:

1. Remove the `stateMoveDate: '01-01'` entry from `DATE_ANCHORS` (`year-date-migration.js`) and the `anchor` from the optimizer's `stateMoveDate` axis. Unanchored dates already step by month (`opt-date.js`), so the optimizer needs no new code. The retired `stateMoveYear` → `Y-01-01` migration stays.
2. Seed `stateMoveYears` from `stateMoveDate` as well as the residency moves (one line in `_partYearPatches`).
3. Rewrite the param description and `help/concepts/us-tax.md` (both say the date is pinned to 1 January), regenerate, restamp.
4. Tests: update the anchor-rejection tests that name `stateMoveDate` (`year-date-migration`, `mc-integer-year-rows`, `sweep-harvest`). Add an end-to-end NE→HI move on 1 July that files two returns, and extend the golden.

Part-year residents of two states raise no credit for tax paid to another state: each state taxes only its own period's income (§5), until Q1's nonresident-source income is modelled.

**As built (14 Dec):**

- `DATE_ANCHORS` holds only `moveDate`. A saved `stateMoveYear` still means 1 January of that year: the migration reads a separate table, `RETIRED_YEAR_DAYS`, the day each retired year meant. A migrated sweep row keeps `01-01` as its anchor, so it still draws whole years.
- The optimizer's `stateMoveDate` axis has no anchor, so it steps in months over 2026–2035. It ships disabled, as before.
- `stateMoveYears` now takes the `stateMoveDate` year too, with or without the cross-border toolset. A 1 January state move opens the column for its year but closes nothing, so that year keeps its one full-year return.
- Tests: SPY-E4 (a NE→HI move on 1 July files two returns against one whole-year column; both foot), SPY-E5 (into NE from no state), SPY-E6 (1 January is still one full-year return). The anchor tests in `year-date-migration`, `sweep-harvest` and `mc-integer-year-rows` now assert any day. New golden `state-move-mid-year`; every other fixture is byte-identical.

# Design 154: The price step credits the time that has passed

**Status:** accepted, 27 Dec 2026 (issues #898 and #901). The owner took every recommendation in §4. All three phases built the same day (§7).

## 1. The problem

The price level moves once a year: on 1 January for the US and on 1 July for Australia. That step should
credit the inflation of the time since the last step. It gets two things wrong.

| | Issue | What happens | Who is affected |
|---|---|---|---|
| **Length** | #898 | The first step is a full year's inflation, however little time has passed | Every run whose start is not the day of the step |
| **Rate** | #901 | With the random inflation path on, the step uses the coming year's draw | Every Monte Carlo run with the path on |

They are one rule broken twice, in one reducer (`InflationAdjustReducer`), so they are designed together.

**The length fault is wider than #898 says.** Australia steps on 1 July, so a run that starts on 1 January
credits Australia a full year after six months. At 2.7% inflation the Australian price level is about 1.3%
too high from then on. #898's check that "1 January starts are byte-identical" can hold only for the US.

**The rate fault also breaks TIPS.** Under monthly earnings, a TIPS lot accretes through year N at year N's
draw. The price level is credited with that draw a year earlier, so the lot does not keep its real value.

## 2. The rule

> A step credits the inflation that prevailed since the last step, for the time since the last step.

Start-of-run amounts are in **start-date money**.

## 3. Decisions

- **D1. The inflation ledger carries the random path.** It already averages a regime's rate over the time it
  was in force (`inflation-ledger.js`). It gains a second component, the path's deviation, averaged the same
  way. A US step then credits the finished year's draw. An Australian step credits half of each of the two
  draws its financial year spans, which answers #901's question about 1 July.
- **D2. The ledger's window has a length.** It opens at the later of the run's start and the last step. The
  credited factor is `(1 + rate)^(share of a year)`. A full window uses `1 + rate` exactly, so it does not
  change in the last bit.
- **D3. The starting-inflation gap is not averaged again.** `startingInflationAt` already gives its mean over
  the year just ended, clipped at the run's start.
- **D4. Prices are pro-rated; figures an authority resets once a year are not.** A tax bracket seen in October
  is already ten months old, and moves by a full year in January.

| Pro-rated in the first step | Full step, as today |
|---|---|
| `inflationAccumulator` (US, AU, residence) | Tax bracket series (`bracketIndex*`) |
| `cpiAccumulator` | Contribution limits (`limitIndexAccumulator`) |
| Expenses | Social Security benefits |
| Wages and `wageIndex` (Q1) | |

- **D5. The rate in force does not change.** During year N the live rate is year N's draw. TIPS accretion and
  the inflation part of equity returns already read it, and they then agree with the next price step.
- **D6. `trailingInflation` is unchanged.** It divides two levels of the bracket series. That series keeps the
  full step, so the ratio is still the yearly rate credited, now the finished year's.

## 4. Questions, decided 27 Dec 2026 as recommended

**Q1. Are wages pro-rated?** A real salary usually gets a full year's rise each January. But a wage in the
plan is stated in start-date money, and a future job's pay uses the same index.
*Recommended: pro-rate, so real pay is constant, as the model assumes everywhere else.*

**Q2. Is Australia corrected for 1 January starts too?** This is the rule applied evenly, but it moves every
saved plan and golden that has Australian amounts, not only mid-year starts.
*Recommended: yes. Otherwise the two countries' price levels, and the exchange rate drift that depends on
their ratio, stay inconsistent.*

**Q3. When does prime move?** It moves on 1 January by the new year's draw.

| Option | Interest earned over the year | Foresight on 1 January |
|---|---|---|
| **A. Leave it** | Right: the response was fitted to same-year averages (design 104) | A rule reading prime sees the year ahead |
| **B. One year late** | Too slow against the fit | None |
| **C. Leave it, and have rules read the finished year** | Right | None, for rules that follow the convention |

*Recommended: C. No built-in rule was found that reads prime directly, so today C costs nothing in the
engine. It is a convention for new rules and for study scripts.*

**Q4. Should TIPS yields stop seeing the year ahead?** The market real yield subtracts expected inflation,
and its first year is the actual coming draw (design 125). Pool gates and ladders act on that yield on
1 January. The fix is to forecast that first year from the finished year's state.
*Recommended: yes, as its own phase, so its effect can be measured separately.*

## 5. Phases

| Phase | Work | What moves |
|---|---|---|
| 1 | D2, D4, D6: the length of the first step (#898) | US: mid-year starts. AU: every start except 1 July |
| 2 | D1, D3, D5: the finished year's draw (#901) | Runs with the random path on |
| 3 | Q4: TIPS expectations | Runs with TIPS and the random path on |

## 6. Checks

- A US-only run starting on 1 January with the path off is byte-identical.
- After a mid-year start, the first step equals the stub's share of the year.
- A TIPS lot held from the start keeps its real principal, with the path off and on.
- In joint mode, the step after a replayed year equals that year's inflation.
- A regime that ends on a step date is still credited in full (the ledger's original fault).
- A step after a move between countries still credits expenses exactly once a year.
- #901's measured gap, read from the price step, matches the finished-years reading.

## 7. As built, 27 Dec 2026

- **The opening window.** The compiler writes `state.priceStepFrom` for each country whose window was already
  open when the run started. The first step uses it and clears it.
- **Part-years are counted in months** (`calendarYears`), so 1 January to 1 July is exactly half a year in leap
  years too, and two countries brought to one date have credited the same time.
- **The exchange rate needed a fix this design had missed.** Its inflation drift (design 122) divides the
  Australian price level by the US one, and relied on both having taken the same number of whole steps. With a
  half-year first step in Australia, equal inflation would have moved the rate. Both levels are now carried to
  the sampling date first (`priceLevelAt`), and moves below 1e-12 are ignored as rounding.
- **The random path has its own ledger**, `state.inflationPathLedger`, with the same shape and functions as the
  regime one. It exists only while the path is on.
- **TIPS forecasts start from `state.inflationLatentPrior`**, where the path stood when the last year ended.
  This applies to the default mode, over the tenor. The "Current" mode still reads the rate in force, as its
  name says.
- **Prime keeps its 1 January move** (Q3, option C). A rule or study that reacts to prime or inflation must read
  finished years only.
- **Goldens:** phase 1 lowers the Australian index in every plan that starts on 1 January and leaves the US one
  unchanged. Phases 2 and 3 moved none, because no golden had the random path on. A new one,
  `joint-history-mid-year-start`, covers all three.

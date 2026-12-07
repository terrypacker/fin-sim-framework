# 141 — Starting conditions: a near-term and a long-run value for every market

**Status:** ACCEPTED 7 Dec 2026; phases 0, 1, 1b, 2, 3 and 4 built (§12). Owner decisions so far (§13): all four markets, **equity first**;
long-run values are **sourced from the forecasters' horizon tables** (Vanguard's 30-year table,
downloaded by hand); and for the first decade of equity the **forecasters are the base case**,
with a built-in, selectable **valuation** basis from the historical CAPE record beside it
(option 3 of the discussion that led here).

**Related:**
- design 99 (one total return per market; P5b sourced the 10-year equity anchors)
- design 98 M2/M3 (`equityAnchorShift`, the one systematic draw on all four markets)
- designs 102 and 133 (the historical bootstrap, re-centred on the anchor)
- design 67 §6 (the stochastic yield curve) and design 125 (the TIPS breakeven over the tenor)
- design 103 (the stochastic inflation path, its anchor and joint mode)
- design 47 and design 122 (the FX process and its anchor)
- design 21 (shocks and regimes; the `L` recovery profile)
- `docs/market-returns/SOURCES.md` (every figure quoted here)

## 1. The problem

Every market in the model starts the run at its long-run state.

| market | what the engine does today | consequence |
|---|---|---|
| Equity | One anchor per market (`<market>GrowthRate`), constant for the whole run. The bootstrap re-centres every replayed year on it. The Monte Carlo draw (`equityAnchorShift`) is also constant for the run. | A 10-year forecast is applied for 40+ years. A plan cannot say "the forecasters' figure for the next decade, their implied figure after that". |
| Bond yields | The stochastic curve walks a mean-0 OU deviation around the level parameter (`yield-curve-tick-handler.js`). The deviation starts at 0. | Today's yields and the long-run level are the same number. |
| Inflation | The stochastic path is a standardized latent around the anchor (`inflation-tick-handler.js`). The latent starts at 0. | The path starts at its long-run rate, whatever inflation is today. |
| USD/AUD | `fxDeviation` is seeded at 0 around `fxAnchorRates`, which starts at the plan's own rate (`fx-service.js`). | A rate that is cheap or dear today has no pull back to anything. |

The only workaround an author has is a shock near the start, for example a crash preset in the
first years, to stand in for "the market has run above its long-run value". It works through
the wrong channel. It unwinds the overvaluation all at once, in a year the author picks, and the
crash presets rebound, so most of the markdown comes back. That is a sequence stress, not a
starting condition.

## 2. The principle

Each market carries **two sourced values**: where it starts and where it settles. The engine's
own process carries the path between them. The Monte Carlo uncertainty draw sits mainly on the
long-run value, about which nobody knows much.

**Two values, not more.** A part is added only when a separate, sourced piece of information
stands behind it. The forecasters publish a near-term figure (10 years) and, in two cases, a
long-run one (BlackRock to 30 years; Vanguard 10 and 30). Nothing published distinguishes years
11–20 from years 21–43, so a third value would be false precision. This is also why the model
does **not** gain a valuation state variable per path (§11).

**The starting value replaces a starting shock; it does not sit beside it.** Both express the
same overvaluation, and using both counts it twice (§9). Crashes stay possible: the bootstrap
keeps placing them at random dates on top of the lower expected path.

## 3. What the sources say

All figures are nominal, geometric, from `docs/market-returns/SOURCES.md`. "Years 11–30" is our
computation, the forward rate a 10- and 30-year pair implies:
((1 + r30)^30 / (1 + r10)^10)^(1/20) − 1.

| market | source | 10 y | 30 y | years 11–30 |
|---|---|--:|--:|--:|
| US equity (USD) | Vanguard, 30 Sep 2026 run | 5.80 % | 5.90 % | 5.95 % |
| US equity (USD) | BlackRock, Aug 2026 | 8.97 % | 8.44 % | 8.18 % |
| Developed ex-US equity (USD) | Vanguard | 6.30 % | 7.20 % | 7.65 % |
| Developed ex-US equity (USD) | BlackRock | 7.77 % | 8.66 % | 9.11 % |
| Australia equity (AUD) | BlackRock | 6.87 % | 6.86 % | 6.86 % |
| World ex-Australia equity (AUD) | BlackRock | 9.00 % | 8.83 % | 8.75 % |
| US Treasury bonds | Vanguard | 5.50 % | 4.70 % | 4.30 % |
| US TIPS (1–10 y) | Vanguard | 4.40 % | 3.80 % | 3.50 % |
| US inflation-linked govt | BlackRock | 5.18 % | 4.66 % | 4.40 % |
| US cash | Vanguard | 3.70 % | 3.30 % | 3.10 % |
| AU inflation-linked govt (AUD) | BlackRock | 5.64 % | 5.10 % | 4.83 % |
| AU cash (AUD) | BlackRock | 4.11 % | 3.88 % | 3.77 % |
| US inflation | Vanguard | 2.00 % | 2.00 % | 2.00 % |

J.P. Morgan publishes 10–15 years only, so it contributes near-term values and no long-run ones.

Three readings shape the design:

1. **Bonds, cash and ex-US equity have a real term structure.** Today's high yields fade; ex-US
   equity improves after the first decade in both sources.
2. **For US and Australian equity the forecasters are flat or falling.** Vanguard 5.8 % → 6.0 %,
   BlackRock 9.0 % → 8.2 %, Australia flat. A two-value anchor sourced from them changes US equity
   very little.
3. **The historical record disagrees about the next decade.** On Shiller's S&P data (refreshed
   to 2026 in phase 0), starts with a CAPE above 30 were followed by a median real return of
   −1.1 % a year over 10 years. An OLS fit of the 10-year real return on ln CAPE (R² 0.25) gives
   0.5 % at today's CAPE of 40.0 (SOURCES.md records the fit and its sample). Over 30–40 years the effect fades to roughly 3–6 % real, but there are only about
   four independent 30-year windows and none from a CAPE this high. Vanguard states the opposite
   view directly: "valuations tend to be poor predictors of performance over the short or even
   intermediate term."

Reading 3 is why the first-decade equity value has two **bases** (§4.3) rather than one.

## 4. Equity (phase 1)

### 4.1 Parameters

| param | meaning | default |
|---|---|---|
| `<market>GrowthRate` (existing, four) | **Near-term** total return: the 10-year forecast, as sourced by design 99 P5b. Label becomes "… Total Return (near term)". | unchanged |
| `<market>LongRunReturn` (new, four) | **Long-run** total return, after the near-term horizon. | `null` ⇒ the near-term value in phase 1 (byte-identical); from phase 1b, the near-term value + the sourced `longRunChange` (§4.5) |
| `equityNearTermYears` (new) | The near-term horizon: the forecasts' own. | 10 |
| `equityAnchorGlideYears` (new) | A linear glide centred on the horizon, so there is no cliff. 4 ⇒ years 8–12. | 4 |
| `equityNearTermBasis` (new) | `FORECAST` or `VALUATION` (§4.3). | `FORECAST` |
| `equityAnchorNearShare` (new) | The near-term share of the MC draw (§4.4). | 1 |
| `equityStartingCape` (new) | The starting CAPE for `VALUATION`, for a plan that starts at another time. | `null` ⇒ `CAPE_FIT.startingCape` |

The anchor in plan year k is `near + w(k) · (long − near)`, with w rising linearly from 0 to 1
across the glide. Still two values: the glide adds no information, it only removes a jump.

As built (phase 1): w(k) = clamp((k − ½ − (H − G/2)) / G, 0, 1), evaluated at the middle of
plan year k. Year 1 is the calendar year the plan starts in, even when that is a part year. G = 0 is a
step after year H. The glide is symmetric about H, so the near-term value carries exactly H
years of weight whatever G is. With H 10 and G 4 the weights for years 9–12 are 1/8, 3/8, 5/8
and 7/8.

### 4.2 Where it goes

`collectBaseGrowthRates` (economic-regimes toolset) sets each market's base once at load, with
`equityAnchorShift` added. A small reducer at the 1 January advance (where the bootstrap's year
is folded) rewrites `baseGrowthRates[<market>]` from (near, long, w(t)). Everything downstream
reads base as it does today.

As built: `src/finance/economic-regimes/equity-anchor.js`. `equityAnchorPlan` gives the year-1
anchors and, when some market's two values differ, a schedule stored as `state.equityAnchor`.
`EquityAnchorReducer` (priority 10.25, after the period advance and before RegimeApplyReducer
copies base to effective) applies it at each period advance. The US advance is on 1 January.
An AU-only plan moves at its 1 July advance. With no schedule, neither the state key nor the
reducer exists, so the run is byte-identical. `equityAnchor` is a derived key the loader
evicts, so a plan that stops having a schedule does not keep a stale one. The pieces that
read base:

- the bootstrap re-centring;
- regime adjustments, which stack on top;
- the price/dividend split (design 99: price = total − yield). The dividend yield stays fixed,
  and price growth absorbs the change.

Drift compensation (GEOMETRIC σ²/2) is unaffected. Gold, bonds and cash are their own keys and
are not touched.

### 4.3 The two bases for the first decade

- **`FORECAST` (default).** The near-term value is the sourced 10-year forecast. This is today's
  anchor.
- **`VALUATION`.** The near-term REAL return comes from the CAPE fit at the plan's starting CAPE,
  rather than from the forecasters. It is converted to nominal at the plan's inflation anchor,
  because the model deflates by that, so the real figure is what reaches spending. The gap
  (fit real − forecast real) is applied to the four markets **scaled by each market's β to the US
  factor** (design 90 §7.4: US 1, developed ex-US 0.85, AU 0.43, ex-AU 0.81). The valuation
  evidence is a US series, and other markets carry it through their measured co-movement, not
  one-for-one (Q2). The long-run values are the same under both bases.

The fit is not hand-copied into code. A committed lab tool computes it from the Shiller file on
disk; the coefficients, the sample and the starting CAPE are recorded in
`docs/market-returns/SOURCES.md`, and `market-returns.js` carries them as a sourced constant
(`CAPE_FIT`), the way it carries the MSCI dividend yields. `tests/unit/cape-fit.test.mjs` fails
when the file, SOURCES.md and `CAPE_FIT` disagree.

**Decided (7 Dec, owner): Shiller's own CAPE column**, for both the fit and the start. For his
latest months it divides the latest price by the latest earnings available, so the starting
CAPE includes the Oct–Nov 2026 fall: 38.3 at Dec 2026, against 40.0 on our re-derivation at the
last month with earnings. The 10-year fit at 38.3 is 0.8 % real (a 0.2458, b −0.0651, R² 0.25,
starts 1881–2016).

As built, the gap is taken in nominal terms: the fit's real return is made nominal at the plan's
US inflation anchor, and the gap is that less the US forecast. The US near-term value is then
exactly the fit made nominal. Each market's β is the plan's `equityReturnBeta` where it sets
one, else the design 90 default. The fit is a 10-year fit, and it is used as given whatever
`equityNearTermYears` is.

`equityNearTermBasis` is an MC grid axis, so one Monte Carlo run can show both bases side by
side, paired seed for seed.

### 4.4 The Monte Carlo draw

Today `equityAnchorShift` is one draw per path, normal, sd 0.015, applied for the whole run
(design 98 M3: estimation uncertainty about the long-run mean). Under two values it should sit
mainly on the long-run part: the near-term value is anchored on observable valuations and
yields; the long-run value is not.

Proposal: keep **one** draw z (one systematic factor, as design 98 M2 argued), and apply
`shift(t) = z · ((1 − w(t)) · s_near + w(t))`, with a new `equityAnchorNearShare` s_near in
[0, 1]. The default 1 reproduces today exactly. The recommended value, once a plan sets long-run
values, is about 2/3 (Q1).

### 4.5 Library defaults

**Superseded as built (phase 1b, owner's decision 7 Dec 2026).** The rule below mixes a change
of PROVIDERS into the term structure. The near-term defaults average three providers, but
only Vanguard and BlackRock publish a 30-year figure, and only BlackRock in AUD. Taking the
mean of the forwards, International ex-AU would RISE from 7.5 % to 8.7 %, though BlackRock, its
only long-run source, has it falling. The rule built instead: a blank long run is the
near-term value plus `longRunChange`, the mean over the long-horizon providers of (their
years-11–30 forward − their own 10-year figure). That gives US 7.2 → 6.8, developed ex-US
7.2 → 8.5, AU 6.7 → 6.7 and ex-AU 7.5 → 7.2 (SOURCES.md has the arithmetic). Because it is a
change, a plan that sets its own near-term total keeps its own level and gets the sourced
term structure. `equityAnchorNearShare` defaults to 2/3 with it (Q1).

The rule as first written:

Design 99 made the sourced values the library defaults, and a plan that sets nothing gets them.
The same rule here: `<market>LongRunReturn` defaults to the equal-weighted mean of the sourced
years-11–30 forwards (Vanguard and BlackRock where both publish; BlackRock alone for the two AUD
markets), rounded to 0.1 % as design 99 did. That moves every plan that uses the library
defaults, so the phase that sets them regolds, and the diff is read (Q3).

## 5. Bonds and cash (phase 2)

Sourcing the bond and cash levels is part of this phase: design 99 sourced equity only and
deferred bonds (its D-6).

- **Yield curve.** The level parameter per country becomes the **long-run** level. A new
  `<country>FixedIncomeStartRate` (`null` ⇒ the level) seeds the OU deviation at start − level, so
  the curve's existing reversion (`yieldCurveReversionSpeed`) carries today's yields home. With
  the stochastic curve off, the same deviation decays deterministically at the same speed. Start
  values: today's yields (a sourced fetch). Long-run values: the forecasters' cycle-neutral or
  years-11–30 figures (J.P. Morgan publishes cycle-neutral yields in USD and AUD; Vanguard and
  BlackRock give the horizon returns above).
- **TIPS and linkers** follow automatically: the real yield is the nominal curve less expected
  inflation (design 125). Phase 3 then makes that breakeven the forecasters' rather than the
  plan's own.
- **Cash.** Savings rates are prime-linked (design 56), and prime responds to inflation in MC
  (design 104). The prime anchor gets the same start/long-run pair. How it composes with the
  inflation-linked prime model is Q4.

**As built (phase 2, 7 Dec 2026).** Two changes from the plan above, and the figures.

- **No seeding of the OU state.** The start is a separate deterministic deviation,
  (start − level)·e^(−k·t) at k = `yieldCurveReversionSpeed`, folded onto the effective rates
  by `StartingRatesReducer` (11.25, between the regime reset and the +1.5 folds). An OU walk
  started at x₀ is x₀·e^(−kt) plus the same walk started at 0, so this is exactly the seeded
  walk's expected path. The stochastic curve, its joint-history mode and the stock–bond
  correlation are untouched and add on top. Per-account bond keys follow the level; prime
  moves cash accounts through PrimeRelinkReducer, and the opening map moves them at t = 0.
- **Cash (Q4) has its own pair on prime**, decaying at the same speed (`usPrimeStartRate`,
  `auPrimeStartRate`). In "follows inflation" mode the inflation response and its floor add on top.
- **Figures** (all in `docs/market-returns/SOURCES.md`, "Starting rates and long-run bond and
  cash levels"): starts at today's US 5-year 4.92 %, Fed funds midpoint 3.875 %, AU 5-year
  4.59 %, RBA cash 4.85 %; long-run US 5-year 4.2 %, US cash 3.0 %, AU 5-year 4.8 %, AU cash
  3.65 %. The bullet above is wrong that J.P. Morgan publishes AUD cycle-neutral yields: the
  2026 report covers USD, GBP, EUR and JPY only. AU cash is backed out of the providers'
  horizon cash returns under the model's own decay; AU 5-year is AU cash plus the US term
  premium. Horizon BOND returns cannot be backed out (roll-down and price gains).
- **Knock-ons.** The three built-in plans and `DEFAULT_HEDGE_FOREIGN_CASH_RATE` carried the
  old levels as copies and moved with them. STAGFLATION_1970S_LITE's legs are computed against
  the library default bases, so each level leg moved by minus its key's base change and the
  preset still lands on its measured rates (phase 3's inflation anchor will move them again).
  The mechanism-test harness pins every start off, as it pins FX.

## 6. Inflation (phase 3)

The path's anchor becomes the long-run value; a new `inflationStartUs` / `inflationStartAu`
(`null` ⇒ the anchor) seeds the latent so the path starts at today's rate and reverts at its own
speed. Sources: today's CPI from BLS and ABS (a fetch); long-run from the forecasters (Vanguard
2.0 % US at 30 years; J.P. Morgan 2.5 % US, 2.7 % AU).

This phase also settles a mismatch. The equity anchors are nominal forecasts built on the
forecasters' own inflation (2.0–2.7 %). A plan that deflates them by a higher anchor gets real
equity returns below what the forecasters forecast. With the inflation anchor sourced from the
same providers, the two agree. How a seeded start composes with joint (historical) mode, where
each year's surprise is replayed, is Q5.

**As built (phase 3, 7 Dec 2026; the owner's three decisions).**

- **A decaying deviation, not a seeded latent,** as phase 2 did for rates. The gap
  (start − anchor) decays at the process's own autocorrelation, ρ(t) = w·e^(−k_g·t) +
  (1 − w)·e^(−k·t): the expected path of the latent, and the rule the TIPS forecast (design 125)
  already applies to a gap the stochastic path does not carry. It works with the stochastic path
  off, which is how a deterministic run goes. `StartingRatesReducer` (11.25) folds it onto
  `effectiveInflationRates`, so the stochastic path and the floor (11.5) add on top, and in
  joint mode the replayed surprises add too (Q5). The prime link (design 104) and joint mode's
  equity pass-through read only the stochastic deviation, so neither sees the start: prime has
  its own start (Q4), and the equity anchors are already nominal forecasts.
- **The fold is the mean over the year just ended.** Inflation is credited backward: each
  period advance compounds the period that ended at the effective rate. Folding the value at
  the advance would credit year 1 at its end-of-year level, which is lower.
- **Params:** `usInflationStartRate`, `auInflationStartRate` (rather than `inflationStartUs` /
  `inflationStartAu`, to match phase 2's names), defaulting to today's CPI: US 3.74%
  (CPI-U, the 12 months to September 2026), AU 3.9% (the year to the September 2026 quarter).
  An explicit null means no start.
- **Anchors:** US 2.3% (the mean of Vanguard's 30-year 2.0% and J.P. Morgan's 2.5%) and AU
  2.7% (Vanguard Australia and J.P. Morgan), in place of 3%. One constant,
  `DEFAULT_INFLATION_ANCHOR`, replaces every `?? 0.03` fallback. `AU_RETIREMENT`'s copy of
  `inflationRate` lost its default value. The compiler's defaults are last-wins, so a 2.7% there
  would have replaced the US rate in a cross-border plan, where that key is the US rate.
- **`VALUATION`** converts the CAPE fit's real return to nominal at the US inflation the model
  expects over the near-term years (the anchor plus the gap's mean decay), not at the anchor:
  that is what the first decade is deflated by.
- **A finding, recorded in SOURCES.md.** At the process's own speed the model's expected
  inflation over the first 10 years is US 2.9% and AU 3.2%, above the forecasters' 10-year
  figures (2.0–2.7%), which already include today's starting point. Backing the anchor out of
  them would put the US anchor near 1.6%, so the owner kept the sourced anchors.
- **Knock-ons.** The three built-in plans carried 3% as copies and now read the constant.
  STAGFLATION_1970S_LITE's inflation legs moved by minus each country's anchor change, so each
  phase still lands on its measured inflation. The legs written as a real-rate target against
  base inflation (`realRatesUs`, `ratesUsTail`, `realRatesAu2`) moved so that every phase
  lands on the same nominal rates as before.
- **Real targets follow the price path.** Roth conversion income targets and early-withdrawal
  amounts are real base-year dollars. They were made nominal at `(1 + anchor)^n`; they now
  compound at the anchor plus each plan year's mean starting gap (`expectedPriceFactor`), which
  the start raises permanently by roughly 8% at the defaults. The cockpit's real ↔ nominal
  conversions read the same factor from the snapshot's state, so a rollout's compiled plan
  still matches the live one to the bit. A plan without ECONOMIC_REGIMES has no start, so it
  compounds at its own rate. Bracket-top targets are unchanged: they read the realised table
  when they fire (#769).
- **Refunds surfaced by the regold (designs 95 and 107 record the decision).** The settle now
  refunds every over-collection, not only instalments: cent-rounded FICA withholding in a
  FICA-only year, and a negative AU member liability (a refundable franking offset). Both had
  been forfeited. The second moved the AU single homeowner golden +2.7% net worth.

## 7. USD/AUD (phase 4)

`fxDeviation` is seeded at ln(start / long-run) instead of 0, and the existing MEAN_REVERTING
process carries it home. The long-run rate needs a source: J.P. Morgan's report carries currency
forecasts, and Vanguard's dollar index (−0.5 % a year over 30 years) is a basket, not the AUD
pair. Design 122 already moves the anchor with the AU/US price ratio, and that stays.

**As built (phase 4, 7 Dec 2026; the owner's four decisions, then a fifth on design 120).**

- **`exchangeRateUsdToAud` stays today's rate** and a new `fxLongRunRateUsdAud` is the long run,
  the reverse of phases 2 and 3's naming. The plan's rate is more than the FX level. It is the
  base-year unit for the expense figure re-based on a move, consumption and utility,
  guardrails and taxes paid, and a household budgets at today's rate. Making it the long run
  would have cut a US→AU plan's AUD spending by about 9 % for the same authored figure and
  changed what every saved plan means. With a blank long run the plan is byte-identical.
- **A deterministic shift, not a seeded deviation.** As in phases 2 and 3: `FxProcessReducer`
  composes anchor × exp(deviation + ln(L/S)·(1 − e^(−k·t))), at k = `fxReversionSpeed`, under
  every process model including NONE. An OU walk started at ln(S/L) is that decay plus the same
  walk started at 0, so the walk, its equity correlation and the regime FX legs are untouched.
  The shift is read fresh at each composition. It is owned by ECONOMIC_REGIMES like the other
  starts, so a cross-border plan without that toolset has none.
- **Figures** (SOURCES.md, "USD/AUD"; `scripts/lab/fx-long-run.mjs`): start **1.52** (RBA F11.1,
  A\$1 = US\$0.6578 on 7 Dec 2026, was 1.55); long run **1.38** in 2027 prices, the mean of
  J.P. Morgan 1.33 (terminal spot 0.70 at 10–15 years) and BlackRock 1.43 (30-year US equity in
  AUD against USD), each backed out under the model's own decay and PPP drift so the drift is
  not counted twice. Both put today's dollar above its long run.
- **Monte Carlo** draws the long run (Normal, σ 0.15, the old draw on the start), and today's
  rate is no longer an MC axis.
- **Design 120's overlay (owner's decision).** The ex-AU sleeve's AUD total is the forecasters'
  unhedged return, which already expects the currency's move, and design 120 §5.5 assumed
  E[f] ≈ 0. With a long run the rate now moves by that expectation too, so the overlay applies
  the move to the local return (1 + g)/(1 + e) − 1, e being the year's expected move from the
  shift (`fxLongRunShift`, marked beside `fxMark`). An unhedged lot expects the AUD total and a
  hedged one the local return plus carry. Gold, one USD price, keeps the whole move. PPP's own
  drift is left in the move, as phase 3 decided.
- **Knock-ons.** Every `?? 1.55` fallback reads `DEFAULT_USD_AUD_RATE`; the mechanism harness's
  `NO_STARTING_RATES` also sets the long run to null. Goldens: the cross-border plans end near
  USD/AUD 1.47 instead of 1.58, net worth +1.1 to +1.9 % in USD (AUD assets are worth more USD,
  and fewer AUD are bought), lifetime tax −1.4 to +0.3 %. The design 52 lock-in re-based:
  tax 696,955 → 687,125, net worth 11,942,421 → 12,093,421.
- **The PPP drift left open by phase 3** stays on. The long run is backed out with it, so
  together they reproduce the forecasters' nominal paths.

## 8. Gold — not in this design

The same idea applies, and "gold is high now" is exactly a starting condition. But no source on
disk supports a long-run real gold price to revert to. It waits for one.

## 9. Starting shocks

A plan that sets a long-run value or the `VALUATION` basis and also carries an equity shock in
its first years expresses the starting overvaluation twice. The validator gives an info note
(not a warning: stress studies place early shocks on purpose).

As built: `startingShockNote` (`src/scenarios/starting-shock-note.js`, outside `src/finance` because it reads the authored shock list) counts a dated shock (not a random arrival) inside the near-term
horizon whose shape touches an equity key. The note shows under the basis and long-run rows of
the Parameters list (`param-advisories.js`), and the compile prints it once.

## 10. Byte identity and tests

Every new parameter defaults to "same as today" (`null`, `FORECAST`, near share 1). Phases 1, 2
and 3 each move no golden until §4.5's library defaults land. Tests:

- the anchor in year t across the glide, including glide 0;
- long-run = near-term ⇒ identical state;
- the MC draw split, with s_near = 1 reproducing today's draw;
- `VALUATION` applies the β-scaled gap and leaves the long run unchanged;
- each seeded deviation (yields, inflation, FX) decays at its process's own speed.

Help: the `return-assumptions` and `stochastic-return-paths` concept topics gain the start /
long-run idea; every new parameter's description goes in the toolset, and the help gate is run.

## 11. Not doing

- **More than two values per market** (§2).
- **Valuation as a per-path state variable**, where each path's expected return depends on its own
  CAPE. It would produce the term structure smoothly, but it means calibrating a mean-reversion
  model on about four independent 30-year windows. It also fights the bootstrap's re-centring,
  and the engine's existing `MEAN_REVERTING` return model turned out to behave as momentum.
- **Drawing the opening decade only from historically expensive years.** Too few such years, and
  the bootstrap re-centres them anyway, so it adds crash shape but not a lower level.
- **Gold** (§8).

## 12. Phases

| phase | scope | moves goldens? |
|---|---|---|
| 0 | Refresh the Shiller data; commit the CAPE/fit lab tool; record the fit, the sample and the starting CAPE in SOURCES.md. **Built 7 Dec 2026.** | no |
| 0b | Extend the bundled historical series (bootstrap, macro, gold) with the refreshed data, 2024–2025; and refresh Vanguard Australia's report (on disk: the June 2026 quarter), the Vanguard part of the two AUD markets' near-term totals, which Q6 did not reach (#830). **Built 7 Dec 2026.** The bundled series now end at 2025: US bootstrap 1871–2025, joint window 1951–2025, AU replay 1958–2025, gold 1969–2025. AU CPI after the OECD series ends (2025 Q1) comes from the RBA's G1 index. Gold's measured vol rises to 0.30, the new `goldReturnVol` default. Vanguard Australia's September quarter report moves `intlExAuEquityGrowthRate` 0.075 → 0.079 near term and 0.072 → 0.076 long run; Australia stays 6.7 %. 16 goldens regolded and read: net worth +0.02 to +0.8 %, lifetime tax 0 to +0.14 %. The exception is the AU single homeowner: net worth +7.7 %, tax −2.8 %, because its super holds ex-AU equity and that index ends 16 % higher over 40 years. The two US-only plans don't move. No plan runs out of money. | yes, reviewed |
| 1 | Equity near/long/glide, the MC draw split, and the `VALUATION` basis (§4); help (`starting-conditions` topic). **Built 7 Dec 2026.** | no (defaults = today) |
| 1b | Library long-run defaults (§4.5, as built), `equityAnchorNearShare` 2/3 (Q1), and the Q6 near-term refresh. **Built 7 Dec 2026;** 16 goldens regolded: most +0.2 to +0.5 % net worth (higher near term), the three 40-year plans −0.3 to −4.1 % (lower US and ex-AU long run); no plan runs out of money. | yes, reviewed |
| 2 | Bonds and cash: sourced start and long-run levels; the decaying starting deviation (§5, as built); Q4. **Built 7 Dec 2026;** 16 goldens regolded: +0.05 to +1.7 % net worth, lifetime tax −1.4 to +1.2 % (more bond interest; the AU homeowner's variable mortgage settles lower); the design 52 lock-in re-based. | yes, reviewed |
| 3 | Inflation: sourced start and anchor; the decaying start deviation (§6, as built). **Built 7 Dec 2026;** 16 goldens regolded and read; no plan runs out of money. Cross-border plans: net worth −0.4 to −1.6 % in USD, mostly design 122's PPP drift now that the two anchors differ (USD/AUD 1.55 → 1.68 by 2050 on the reference plan); the two 40-year single-country plans +15.3 % (US) and +2.2 % (AU) nominal, from lower spending inflation and higher real returns; lifetime tax mostly +0.2 to +1.8 %. The design 52 lock-in re-based. | yes, reviewed |
| 4 | USD/AUD: today's start and a sourced long-run rate; the decaying shift; the design 120 overlay nets the expected move (§7, as built). **Built 7 Dec 2026;** 14 goldens regolded and read (12 cross-border: net worth +1.1 to +1.9 % in USD, lifetime tax −1.4 to +0.3 %; 2 AU-only: one inert booking rate). The design 52 lock-in re-based. | yes, reviewed |

## 13. Questions

- **Decided (7 Dec):** all four markets, equity first; long-run values from the forecasters'
  horizon tables; forecasters as the first-decade base with a selectable `VALUATION` basis.
- **Decided (7 Dec), Q1, Q2, Q3 and Q5 as recommended:** s_near about 2/3; `VALUATION`
  β-scaled; library long-run defaults set (phase 1b regolds); in joint mode the seeded latent
  and the replayed surprises add. Q4 and Q6 were left to their phases; both are now decided
  (below): Q4 in phase 2, Q6 in phase 1b.
- **Q1.** The MC draw's near-term share s_near: recommend about 2/3 once long-run values are set.
- **Q2.** `VALUATION` across markets: β-scaled (recommended) or the same gap for all four?
- **Q3.** Library long-run defaults (§4.5): set them, moving every plan that uses defaults
  (recommended, as design 99 did), or leave them `null` until a plan opts in?
- **Q4. Decided (7 Dec): prime gets its own start/long-run pair.** The providers' cash term
  structure is policy normalisation, not inflation (Vanguard: U.S. cash 3.7 % for 10 years,
  3.1 % for years 11–30, with inflation flat at 2.0 %), so deriving cash from inflation would
  give it none.
- **Q5.** Inflation start in joint mode: seed the latent and let the replayed surprises add to
  it (recommended), or ignore the start there? (As built, the start is a separate decaying
  deviation and the replayed surprises add to it, §6.)
- **Phase 3, decided (7 Dec):** a decaying deviation like phase 2's; anchors US 2.3%, AU 2.7%;
  starts at today's CPI with the process's own speed, recording that the model's first decade
  then runs above the forecasters' (§6).
- **Phase 4, decided (7 Dec):** `exchangeRateUsdToAud` stays today's rate with a new long-run
  param; long run 1.38, the mean of J.P. Morgan and BlackRock backed out under the model's path;
  start 1.52; the MC draw moves to the long run; design 120's overlay nets the expected move
  out of the ex-AU total (§7).
- **Q6. Decided (7 Dec): yes, in phase 1b.** The Vanguard part of the US and developed ex-US
  near-term totals now comes from the 30 Sep 2026 medians (5.8 %, 6.3 %) instead of the June
  ranges' midpoints (5.2 %, 5.5 %): US 7.0 → 7.2 %, developed ex-US 6.9 → 7.2 %. The AUD markets'
  Vanguard figures come from the Australian report and are unchanged.

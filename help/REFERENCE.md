# FinSim reference

**Generated — do not edit.** Every fact below is read out of the source by
`scripts/dev/build-help-index.mjs`; run `npm run help:build` to regenerate it. Editing
this file by hand creates exactly the second copy that design 108 §2.1 exists to kill.

This is tier 1 of the help system (design 108): the complete, exact surface, with no
prose about it. For *why* a mechanic exists and when to reach for it, follow the design
doc named in the relevant parameter description, or read the tier-2 topic under `help/`
that cites it — the last section of this file lists every one.

287 parameters · 44 farm record parameters · 37 panels · 16 node types (281 fields) · 200 action types · 108 tools · 503 state field types · 99 topics · 162 design docs

---

## Parameters (287)

Every configurable parameter, from `IntlRetirementScenario.buildFullParamSchema()`, then
the other scenario classes' own params (`via SCENARIO (<scenarioId>)`).
A **sweep** column entry means the param is exposed to that engine: `mc` to Monte Carlo,
`opt` to the optimizer. `via` names the toolset that contributed it (`SCENARIO` = the
scenario's own schema), which is where to go to change it.

### Allocation (25)

- **`allocationClassRestrictions`** — Allocation Class Restrictions · `ClassRestrictions` · default — · conditional · via ECONOMIC_REGIMES
  Account roles, or single accounts by state key, an allocation class may NEVER be placed in, as a map of class → roles/accounts, e.g. {"GOLD":["super"]} or {"EQUITY":["treasuryDirectAccount"]} (an account cannot hold what its role can). Classes: GOLD, BOND, CASH, EQUITY. Unlike the location policy this is hard: a class weight no permitted account can hold is spread over the other classes, and a barred holding is sold at the next rebalance even inside the drift band. Applies to TARGET_ALLOCATION in both location modes. An empty list ({"GOLD":[]}) restricts nothing but records that the placement was considered, which silences the US-citizen super warning. Null ⇒ no restrictions.
- **`allocationGlidepath`** — Allocation Glidepath · `AllocationGlidepath` · default — · conditional · via ECONOMIC_REGIMES
  GLIDEPATH anchors: an array of { age, weights } where weights is a mix map, e.g. [{"age":50,"weights":{"EQUITY":0.8,"BOND":0.2}},{"age":75,"weights":{"EQUITY":0.4,"BOND":0.6}}]. The target is linearly interpolated by the primary's age. Null ⇒ falls back to the static mix.
- **`allocationLocation`** — Allocation Location · `Enum` · default `LOCATED` · one of `LOCATED`, `PER_ACCOUNT` · conditional · via ECONOMIC_REGIMES
  How the whole-portfolio target mix is placed across accounts. LOCATED (default) concentrates each class in its tax-favored account — bonds in tax-deferred (IRA/401k), equity in Roth/taxable, gold by residency (a US resident: IRA/401k, then taxable; an AU resident: super first) — so the aggregate book hits the mix while accounts specialize. PER_ACCOUNT drives every account to the same uniform mix (simpler; a manual escape hatch). Either mode honours Allocation Class Restrictions.
- **`allocationLocationPolicy`** — Allocation Location Policy · `LocationPolicy` · default — · conditional · via ECONOMIC_REGIMES
  LOCATED placement policy: a map of allocation → preferred account roles (in order), e.g. {"BOND":["ira","k401"],"EQUITY":["roth-ira","us-stock"]}. Preference is soft (spills when full); for a hard "never here", use Allocation Class Restrictions. Null ⇒ the jurisdiction-aware default.
- **`allocationRegimeTargets`** — Allocation Regime Targets · `AllocationRegimeTargets` · default — · conditional · via ECONOMIC_REGIMES
  REGIME_CONDITIONED targets: a map of regime tag → mix, e.g. {"NORMAL":{"EQUITY":0.6,"BOND":0.4},"ECONOMIC_STRESS":{"EQUITY":0.3,"BOND":0.3,"CASH":0.2,"GOLD":0.2}}. The active regime's mix applies (NORMAL when no stress). Null ⇒ falls back to the static mix.
- **`allocationSchedule`** — Allocation Schedule · `Enum` · default `STATIC` · one of `STATIC`, `GLIDEPATH`, `REGIME_CONDITIONED`, `YEARS_OF_SPEND` · conditional · via ECONOMIC_REGIMES
  How the target mix changes over the plan. STATIC = one mix for the whole run (default). GLIDEPATH = interpolate between {age, weights} anchors by age (e.g. equity 80%→40% from 50→75). REGIME_CONDITIONED = a distinct mix per active economic-regime tag (the "shift to bonds/gold in a downturn" lever). YEARS_OF_SPEND = size the CASH and BOND pools as N years of CURRENT spending and let EQUITY take the residual (design 97 §9) — the only mode in which a plan authored as "2 years of cash, 4 years of bonds" still is that in twenty years; every other mode states a percentage, and a percentage drifts to roughly 4x its authored cover over a long horizon.
- **`allocationStrategy`** — Allocation Strategy · `Enum` · default `STATIC` · one of `STATIC`, `OPTIMIZED` · conditional · via ECONOMIC_REGIMES
  STATIC uses the fixed Rebalance Target Allocation object; OPTIMIZED synthesizes the target mix from the continuous Allocation Weight params the solver can search (design 61 §4-A).
- **`allocWeight::BOND`** — Allocation Weight — Bond · `Number` · default `1` · range 0…1 · sweep: opt · conditional · via ECONOMIC_REGIMES
  Stick-breaking weight for the Bond sleeve (0–1). Active only when Allocation Strategy is OPTIMIZED. The applied target mix is synthesized from all class weights and always sums to 1; Gold is the residual.
- **`allocWeight::CASH`** — Allocation Weight — Cash · `Number` · default `0` · range 0…1 · sweep: opt · conditional · via ECONOMIC_REGIMES
  Stick-breaking weight for the Cash sleeve (0–1). Active only when Allocation Strategy is OPTIMIZED. The applied target mix is synthesized from all class weights and always sums to 1; Gold is the residual.
- **`allocWeight::EQUITY`** — Allocation Weight — Equity · `Number` · default `0.6` · range 0…1 · sweep: opt · conditional · via ECONOMIC_REGIMES
  Stick-breaking weight for the Equity sleeve (0–1). Active only when Allocation Strategy is OPTIMIZED. The applied target mix is synthesized from all class weights and always sums to 1; Gold is the residual.
- **`bondLadderCouponRate`** — Bond Ladder — Coupon Rate (blank = market) · `Number` · default — · range 0…0.15 · conditional · via ECONOMIC_REGIMES
  Fixed coupon stamped on every rung at build. Blank (default) = the prevailing curve yield at each rung's own tenor. For a TIPS ladder this is the REAL yield.
- **`bondLadderInflationLinked`** — Bond Ladder — TIPS (inflation-linked) · `Boolean` · default `false` · conditional · via ECONOMIC_REGIMES
  ON = every rung is a TIPS / inflation-linked bond (design 66 §G5): principal indexes to CPI, the accretion is imputed ordinary income, the coupon pays on the adjusted principal and redemption carries the deflation floor. With no coupon set, each rung takes the market REAL yield (design 121 §8): the nominal curve yield at its tenor less the inflation expected over that tenor (see TIPS Expected Inflation), which can be negative.
- **`bondLadderMinSlotBuy`** — Bond Ladder — Minimum Buy per Rung · `Number` · default `1000` · range 0…100000 · conditional · via ECONOMIC_REGIMES
  New money joining the ladder (a rebalance bond buy, or reinvested coupons and deposits picked up at the next ladder pass) is spread equally across the ladder's next maturities, one new lot per rung (design 128). When the share per rung would be below this amount, in the account's currency, the whole amount buys the longest rung instead, so small sums do not open a lot on every rung. 0 always spreads.
- **`bondLadderRole`** — Bond Ladder — Account Role(s) · `EnumMulti` · default `us-stock` · one of `ALL`, `us-savings`, `fixed-income`, `us-stock`, `ira`, `k401`, `roth-ira`, `au-savings`, `au-fixed-income`, `au-stock`, `super`, `us-loan`, `au-loan`, `us-offset`, `au-offset`, `inherited-ira`, `inherited-k401`, `inherited-roth` · conditional · via ECONOMIC_REGIMES
  WHERE the ladder lives: tick the account roles to ladder, or ALL for every account that holds bonds. EVERY account matching a ticked role is laddered, not just the first — a household commonly holds several accounts in one role. Nothing ticked = the default (us-stock). Note there is no SIZE lever here: a ladder is the account's whole BOND sleeve, restruck as N individual bonds, so how much is in it is set by the allocation target (TARGET_ALLOCATION), not by this strategy — this strategy only decides the SHAPE (rungs × spacing) and the LOCATION.
- **`bondLadderRoll`** — Bond Ladder — Roll Maturing Rungs · `Boolean` · default `true` · conditional · via ECONOMIC_REGIMES
  ON (default) = each maturing rung rolls into a fresh rung at the ladder tail, so the ladder self-perpetuates (accumulation). OFF = maturing rungs fall to cash (spend-down).
- **`bondLadderRungs`** — Bond Ladder Length (rungs) · `Number` · default `5` · range 2…15 · sweep: opt · conditional · via ECONOMIC_REGIMES
  Number of rungs in the bond ladder the strategy maintains (design 66 §G8). Longer ladder = more duration/yield + rate risk; shorter = more liquidity + reinvestment drag. Searchable by the optimizer and tunable online in the MPC cockpit.
- **`bondLadderSpacingYears`** — Bond Ladder Spacing (years) · `Number` · default `1` · range 0.25…5 · conditional · via ECONOMIC_REGIMES
  Years between adjacent rung maturities. Ladder term = rungs × spacing. 0.25 is a quarterly ladder — four rungs of it cover a year of spending in three-month steps, which is the shape a liquidity pool wants; the reducer has always accepted it, the control just could not express it.
- **`bondLadderTaxTreatment`** — Bond Ladder — Tax Treatment · `Enum` · default `state` · one of `none`, `state`, `federal`, `both` · conditional · via ECONOMIC_REGIMES
  Holding tax treatment for every rung of a US ladder (design 66 §G2): none = fully taxable, state = US Treasury (state-exempt, default), federal = municipal, both = muni all-state. A ladder in an AU account buys AU bonds, so its rungs are always fully taxable whatever this says.
- **`bondLadderTipsCouponMode`** — Bond Ladder — TIPS Coupon at Roll · `Enum` · default `AUTO` · one of `AUTO`, `MARKET`, `PINNED` · conditional · via ECONOMIC_REGIMES
  TIPS ladders only: the real yield a rung takes when it rolls (design 121 §8). Market re-locks at the nominal curve yield for the roll term less the inflation expected over it, so the ladder reprices as real rates move. Pinned keeps the rung's coupon for good. Automatic is Market when Coupon Rate is blank and Pinned when it is set.
- **`bondLadderTipsExpectedInflation`** — Bond Ladder — TIPS Expected Inflation · `Enum` · default `TENOR` · one of `TENOR`, `TRAILING`, `CURRENT` · conditional · via ECONOMIC_REGIMES
  TIPS ladders at the market real yield only: the inflation subtracted from the nominal yield, at build and at each roll (design 125). Over the tenor is a breakeven: today's rate fading to the Inflation Rate anchor at the inflation path's own reversion speeds, so a short rung expects about today's rate and a long one about the anchor. With the stochastic path on it forecasts from the year just ended, not from the draw for the year under way. Trailing reproduces runs made before design 125; it lags a regime's onset and assumes one hot year lasts the whole tenor.
- **`rebalanceDriftBandSheltered`** — Rebalance Drift Band — Sheltered · `Number` · default `0.02` · range 0.01…0.2 · sweep: opt · conditional · via ECONOMIC_REGIMES
  Allocation drift (fraction) that triggers a rebalance in a tax-advantaged (401k/IRA/Roth/Super) account. Defaults TIGHT (0.02) — rebalancing there is ~free, so tight banding buys the best risk control at no tax cost (design 61 §OQ3).
- **`rebalanceDriftBandTaxable`** — Rebalance Drift Band — Taxable · `Number` · default `0.1` · range 0.02…0.2 · sweep: opt · conditional · via ECONOMIC_REGIMES
  Allocation drift (fraction) that triggers a rebalance in a TAXABLE brokerage account. Defaults WIDE (0.10) — a wide band beats annual/tight by realizing far less CGT for marginal tracking gain (design 61 §OQ3).
- **`rebalanceIntlShareAu`** — International Share — AU Accounts · `Number` · default — · range 0…1 · sweep: opt · conditional · via ECONOMIC_REGIMES
  The same target for Australian accounts: the share of ex-Australia equity inside each AU account's equity, super included. Super otherwise keeps the APRA default split it was opened with. Blank = no target.
- **`rebalanceIntlShareUs`** — International Share — US Accounts · `Number` · default — · range 0…1 · sweep: opt · conditional · via ECONOMIC_REGIMES
  Target share of international (ex-US) equity inside each US account's equity. Sheltered accounts (401k, IRA, Roth) rebalance to it whenever it drifts past the sheltered band. Taxable accounts never sell only to fix it: each rebalance sale comes out of the over-weight market first and each buy goes into the under-weight one. Spending sales and deposits do not steer it. Blank = no target, and the split is whatever the holdings are.
- **`rebalanceLotStrategy`** — Rebalance Lot Strategy · `Enum` · default `FIFO` · one of `FIFO`, `HIFO`, `LOSS_FIRST`, `SPECIFIC`, `LADDER`, `DRAWDOWN` · sweep: opt · conditional · via ECONOMIC_REGIMES
  Which lots a rebalance sells in a TAXABLE account, and so how much gain it realizes. FIFO (default) sells oldest first, which is usually the largest gain. HIFO sells the highest cost basis first. SPECIFIC sells the least taxed gain: a long-term gain counts half a short-term one, so recent lots are kept unless their gain is far smaller, and losses go first. LOSS_FIRST sells losing lots first; LADDER sells the nearest-maturity bond rung first. DRAWDOWN follows Drawdown Lot Strategy. Under any strategy but FIFO an equity sale is split across markets (US, international) by value and lots are picked within each, so the account keeps its market split. Sheltered accounts and cash legs sell pro rata, so this does not affect them.

### AU Banking (3)

- **`auFixedIncomeInterestRate`** — AU Fixed Income Interest Rate · `Number` · default `0.048` · sweep: mc · via AU_BANKING
  Annual interest rate for AU fixed income accounts: the AU fixed-income level (the 5-year point of the yield curve), and its long-run value when AU Fixed Income Rate (today) is set (design 141 §5).
- **`auPrimeRate`** — AU Prime Rate (RBA policy) · `Number` · default `0.0365` · sweep: mc · via AU_BANKING
  AU central-bank (RBA) policy rate. Prime-linked cash accounts and variable loans earn/pay Prime + their spread. When AU Prime Rate (today) is set, this is the long-run rate it moves toward (design 141 §5).
- **`auSavingsInterestRate`** — AU Savings Interest Rate · `Number` · default `0.045` · via AU_BANKING
  Annual interest rate for AU savings accounts (seed / fallback baseline; rate sweeps go through AU Prime — design 56).

### AU Retirement (2)

- **`auDividendReinvest`** — Reinvest AU Dividends (default) · `Boolean` · default `true` · sweep: opt · via AU_RETIREMENT
  Household DEFAULT for AU brokerage franked dividends: if true they are reinvested into the paying holdings, otherwise paid out as cash to the AU transaction account. The franking credit is assessable and the s207-20 offset applies either way — where the cash lands is not a tax fact. Any AU brokerage account can override this on its own record (design 106).
- **`superFrankedPercent`** — Super Franked Percent · `Number` · default `1` · via AU_RETIREMENT
  Fraction of the dividends on super's Australian shares that are franked (1 = fully franked, 0 = no franking credits). The fund receives a credit of 30/70 of the franked dividend (ITAA97 s202-60(2)) and it is refundable (s67-25): it offsets the fund's 15% tax in accumulation, and is paid in full in pension phase. Only the AU equity part of super earns it; international shares carry no Australian credit. A security that states its own franked share uses that instead.

### AU Tax (2)

- **`auBracketIndexSpread`** — AU Bracket Indexation Spread · `Number` · default `0` · sweep: mc · via AU_TAX
  Annual rate at which AU income tax brackets and the Medicare levy threshold are projected to rise past FY2027-28, expressed as a spread ADDED TO inflation (0 = track CPI, -0.03 against 3% inflation = frozen brackets, which is what AU law actually says). Published years are always used as legislated.
- **`auCpiRate`** — AU CGT Indexation (CPI) Rate · `Number` · default — · sweep: mc · via AU_TAX
  Annual ATO CPI rate used to index AU capital-gains cost bases (FY2027+). Leave unset to track the AU inflation rate.

### Behavioral (13)

- **`behavioralStrategies`** — Behavioral Strategies · `EnumMulti` · default `` · one of `PANIC_SELL`, `CONTRIBUTION_SUSPENSION`, `TAX_LOSS_HARVEST`, `OPPORTUNISTIC_REBALANCE`, `TARGET_ALLOCATION`, `BOND_LADDER`, `DOWNTURN_ROTH_CONVERSION`, `CASH_BUCKET_DRAWDOWN`, `TAX_GAIN_HARVEST`, `LIQUIDITY_POOLS` · sweep: opt · via ECONOMIC_REGIMES
  Active behavioral strategies: portfolio reactions to regimes and tax opportunities (design/29). PANIC_SELL rotates equity to cash on crash entry; TAX_LOSS_HARVEST realizes losses at year-end; CONTRIBUTION_SUSPENSION halts contributions under stress; and more.
- **`cashBucketDrawdownMinSeverity`** — Defend Bucket Above Severity · `Number` · default `0.25` · sweep: opt · conditional · via ECONOMIC_REGIMES
  The bucket earns its keep in a deep, long drawdown, not by re-sequencing every withdrawal over an ordinary dip. The shock preset's `severity` is its measured trough depth (0-1) and is the MC/optimizer knob, so a threshold stated here tracks a severity sweep instead of being frozen into the regime tag. At the 0.25 default a mild correction (0.115) and COVID (0.19) pass through untouched, while a GFC (0.51), a lost decade (0.51) or a dot-com bust (0.35) trips it. A shock carrying no severity (a custom or curve shock) always qualifies — an absent number is missing information, not evidence of mildness. Set 0 to react to every tagged shock.
- **`contributionSuspensionMinSeverity`** — Suspend Contributions Above Severity · `Number` · default `0.25` · sweep: opt · conditional · via ECONOMIC_REGIMES
  Halting contributions is not what a household does over every dip. The shock preset's `severity` is its measured trough depth (0-1) and is the MC/optimizer knob, so a threshold stated here tracks a severity sweep instead of being frozen into the regime tag. At the 0.25 default a mild correction (0.115) and COVID (0.19) pass through untouched, while a GFC (0.51), a lost decade (0.51) or a dot-com bust (0.35) trips it. A shock carrying no severity (a custom or curve shock) always qualifies — an absent number is missing information, not evidence of mildness. Set 0 to react to every tagged shock.
- **`downturnConversionAmount`** — Downturn Roth Conversion (\$) · `Number` · default `20000` · sweep: opt · conditional · via ECONOMIC_REGIMES
  Fixed dollar amount to convert from IRA → Roth on each qualifying regime entry (design/29 §3.6)
- **`panicFraction`** — Panic Sell Fraction · `Number` · default `0.3` · sweep: opt · conditional · via ECONOMIC_REGIMES
  Fraction of EQUITY holdings rotated to CASH on PANIC_SELL_TRIGGER regime entry (design/29 §3.1). Multiplied by regime severity.
- **`poolBondYears`** — Bond Pool (years of spend) · `Number` · default — · sweep: opt · conditional · via ECONOMIC_REGIMES
  YEARS_OF_SPEND only (design 97 §9). Size of the BOND pool in years of current annual spending. Filled after the cash pool and before gold, with EQUITY taking whatever is left — so a book too small for both pools ends up all cash and no equity rather than a shrunken copy of a mix it cannot afford. NOTE this sizes the MIX, not where it sits: with the default LOCATED policy bonds go to the tax-favoured wrappers, which for a pre-60 household are age-gated and are not cover for anyone. For accessible cover, also author allocationLocationPolicy with the taxable roles first for BOND and CASH.
- **`poolCashYears`** — Cash Pool (years of spend) · `Number` · default — · sweep: opt · conditional · via ECONOMIC_REGIMES
  YEARS_OF_SPEND only (design 97 §9). Size of the CASH pool as a number of years of CURRENT annual spending, resolved every period against the live, inflated spend line rather than authored as a percentage. A percentage cannot hold a number of years: measured on the reference plan a fixed BOND percentage ran 3.5 years of cover in 2027 to 13.6 by 2042 with no crash, and fell to 4.5 with one — it over-provisions as the book grows and under-provisions after a crash, which is inverted from what a reserve is for. Blank ⇒ the mode falls back to the authored mix.
- **`poolYearsMaxFraction`** — Pools: Max of Book · `Number` · default — · range 0…1 · sweep: opt · conditional · via ECONOMIC_REGIMES
  YEARS_OF_SPEND only. A cap on the cash and bond pools together, as a share of the book: "N years of spending, but at most this much of what we hold". Cash fills first under the cap, then bonds; gold and equity share what is left. Without it a years target is a fixed dollar figure, so as the book shrinks after a crash or late in life the pools take a rising share of it and the rebalancer sells equity into bonds until the book is almost all bonds (measured: 93 % on a reference plan). Blank = uncapped. The liquidity graph's pool targets have the same cap per pool (Max of book).
- **`rebalanceDriftBand`** — Rebalance Drift Band · `Number` · default `0.05` · sweep: opt · conditional · via ECONOMIC_REGIMES
  Allocation drift threshold that triggers a rebalance (default 0.05 = 5 percentage points)
- **`rebalanceTargetAllocation`** — Rebalance Target Allocation · `MixList` · default — · conditional · via ECONOMIC_REGIMES
  Target allocation fractions for opportunistic rebalance. E.g. {"EQUITY":0.60,"BOND":0.40}. Null = 60/40 default.
- **`taxGainHarvestBracketCeiling`** — Tax-Gain Harvest Ceiling · `Number` · default `0` · sweep: opt · conditional · via ECONOMIC_REGIMES
  0% LTCG bracket ceiling (USD). Gains realized up to this threshold in low-income years at zero tax cost (design/29 §3.8). Set to 0 to disable.
- **`taxLossHarvestCap`** — TLH Cap (\$/yr) · `Number` · default — · sweep: opt · conditional · via ECONOMIC_REGIMES
  Optional POLICY cap on how much loss to realize per year — blank (the default) = no cap. It is deliberately NOT the \$3,000 figure any more (design 94 §8.1h): that is §1211(b)'s limit on capital loss deductible against ORDINARY income, it is already applied on the return along with the §1212(b) carryforward, and capping the harvest at it limited the same loss twice — so the strategy could never accumulate the carryforward that is most of what it is for. Set it only if the household genuinely will not sell more than this in a year.
- **`taxLossHarvestOnRegimeEntry`** — TLH on Regime Entry · `Boolean` · default `true` · sweep: opt · conditional · via ECONOMIC_REGIMES
  Also trigger tax-loss harvesting on PANIC_SELL_TRIGGER regime entry, not just at year-end

### Business Income (4)

- **`businessIncomeFarmPaths`** — Business Income: Draw Farm Paths · `Boolean` · default `false` · via US_INCOME
  When on, each year of an imported farm's business income is one Monte Carlo path of the farm, drawn at random for that year, instead of the farm's deterministic run. Seasons are then independent of one another, and of the household's market draws. The draw follows the run's seed, so a run replays. Needs a farm export imported with its paths; a row without them always pays its deterministic figures.
- **`mcFarmPaths`** — Monte Carlo: Farm Paths · `Boolean` · default `true` · via US_INCOME
  When on (default), every household Monte Carlo path draws its business income from the imported farm paths, a different farm season each year. Turn off to pay the farm's deterministic figures in every path, which shows the household's risk without the farm's.
- **`usFarmIncomeAveraging`** — Farm Income Averaging (Schedule J) · `Boolean` · default `false` · via US_INCOME
  When on, each year's return elects farm income averaging: whatever part of the farm's taxable income gives the least tax is taxed one third at each of the three prior years' rates instead of this year's. It helps most in a good year after low ones. It needs three years of returns, from the run or from usPriorReturns, so a plan without prior years entered starts averaging in its fourth year.
- **`usFarmingLossCarryback`** — Farming Loss Carryback · `Boolean` · default `true` · via US_INCOME
  When on (default, as the law has it), a farm loss larger than the rest of the year's return is carried back to the two years before it, and the tax those years paid on it comes back as a refund at the loss year's settle. Whatever those years cannot absorb carries forward. Turn off to make the election to carry it forward only. Years before the plan count only if their taxable income is entered (usPriorReturns).

### Contributions (13)

- **`iraAnnualContribution`** — IRA Annual Contribution · `Money` · default `0` · USD · sweep: opt · via US_RETIREMENT
  HOUSEHOLD DEFAULT deductible Traditional IRA contribution per employed person per year, overridden by a Person's own election; paid in twelfths from the cash pool.
- **`k401AnnualCap`** — 401(k) Annual Cap · `Money` · default — · USD · via US_RETIREMENT
  HOUSEHOLD DEFAULT annual dollar cap, applied to the deferral and to the match separately; empty means uncapped. Overridden by a Person's own cap. A scenario-level assumption, NOT an indexed statutory limit — this model carries no §402(g) schedule.
- **`k401DeferralPct`** — 401(k) Employee Deferral · `Number` · default `0` · sweep: opt · via US_RETIREMENT
  HOUSEHOLD DEFAULT for the employee 401(k) deferral, as a fraction of annual pay (0.10 = 10%). A Person's own election overrides it, and an explicit 0 on a Person opts them out entirely (design 95 §7.1). Pre-tax: it leaves the cash pool and reduces taxable income. Applies to every employed person until their retirement date.
- **`k401EmployerMatchPct`** — 401(k) Employer Match · `Number` · default `0` · via US_RETIREMENT
  HOUSEHOLD DEFAULT for the employer 401(k) match, as a fraction of annual pay; a Person's own election overrides it. Employer-funded: it never debits the household cash pool and is not the employee's deduction.
- **`k401MatchTiers`** — 401(k) Match Formula · `Json` · default — · via US_RETIREMENT
  HOUSEHOLD DEFAULT match formula as tiers, e.g. [{"matchRate":1,"uptoPctOfComp":0.03},{"matchRate":0.5,"uptoPctOfComp":0.02}] for the safe-harbor basic match (100% of the first 3%, 50% of the next 2%). Tiers consume the deferral in order, so someone deferring less than the band is matched only what they deferred. Empty falls back to the 401(k) Employer Match rate read as a 100% match on that first N% of pay.
- **`k401NonElectivePct`** — 401(k) Non-Elective Contribution · `Number` · default `0` · via US_RETIREMENT
  HOUSEHOLD DEFAULT employer contribution as a fraction of annual pay that does NOT depend on the employee deferring anything — a profit-sharing or safe-harbor non-elective contribution. This is not a match and is deliberately a separate field. Employer-funded, and it counts toward the §415(c) annual-additions limit.
- **`rothAnnualContribution`** — Roth Annual Contribution · `Money` · default `0` · USD · sweep: opt · via US_RETIREMENT
  HOUSEHOLD DEFAULT after-tax Roth contribution per employed person per year, overridden by a Person's own election; paid in twelfths from the cash pool. No income phase-out is modelled.
- **`superGuaranteeAnnualCap`** — Super Guarantee Annual Cap · `Money` · default — · AUD · via AU_RETIREMENT
  HOUSEHOLD DEFAULT annual cap on the employer contribution, overridden by a Person's own cap; empty means uncapped. A scenario assumption, not the SGAA s10A(5) maximum contributions base — that arrives in design 95 phase 7.
- **`superGuaranteePct`** — Super Guarantee Rate · `Number` · default `0` · via AU_RETIREMENT
  HOUSEHOLD DEFAULT for the employer Superannuation Guarantee, as a fraction of annual pay (0.12 = 12%); a Person's own election overrides it. Employer-funded: it is on top of the quoted salary, never debits the member's cash and is outside their assessable income — only the fund's 15% Div 295 contributions tax applies. A scenario assumption, NOT a legislated schedule; this model carries no SG rate table.
- **`superNonConcessionalContribution`** — Non-Concessional Super Contribution · `Money` · default `0` · AUD · sweep: opt · via AU_RETIREMENT
  HOUSEHOLD DEFAULT annual non-concessional super contribution, spread evenly across the year; a Person's own election overrides it. Paid from AFTER-TAX AU cash and arriving in the fund IN FULL — no 15% Div 295 tax and no deduction. Money already taxed at the member's marginal rate is not taxed again on the way in. UNCAPPED until design 95 phase 7 adds Div 292 and the transfer-balance-cap stop.
- **`superPersonalDeductibleContribution`** — Personal Deductible Super Contribution · `Money` · default `0` · AUD · sweep: opt · via AU_RETIREMENT
  HOUSEHOLD DEFAULT annual personal super contribution claimed as a deduction under ITAA97 s290-150, spread evenly across the year; a Person's own election overrides it. Paid from AFTER-TAX AU cash, taxed 15% in the fund, and deducted on the member's return — so it reaches nearly the same place as salary sacrifice but up to a year later in cash-flow terms. The deduction is limited by s26-55 to assessable income before tax losses: it can reduce taxable income to zero but cannot create a loss, and any excess is lost rather than carried. UNCAPPED until design 95 phase 7 adds Div 291.
- **`superSalarySacrificePct`** — Salary Sacrifice Rate · `Number` · default `0` · sweep: opt · via AU_RETIREMENT
  HOUSEHOLD DEFAULT salary sacrifice into super, as a fraction of annual pay (0.05 = 5%); a Person's own election overrides it. PRE-TAX: the employer diverts it before paying, so it reduces both the cash received and assessable income, and the fund takes the 15% Div 295 tax on the way in. It does NOT reduce the Super Guarantee — SGAA s10A(1)(h) counts a sacrificed reduction as qualifying earnings. Employees only; a self-employed person uses the personal deductible contribution instead. UNCAPPED until design 95 phase 7 adds Div 291.
- **`withholdingMethod`** — Payroll Withholding · `Enum` · default `FICA_ONLY` · one of `FICA_ONLY`, `NONE` · via US_RETIREMENT
  How much of a US paycheque is withheld before it reaches the household. FICA_ONLY withholds Social Security and Medicare exactly — they are a rate times a base, so no estimate is involved — and leaves income tax to settle annually with the withholding credited against it. NONE credits the wage gross and settles everything annually (pre-design-95 behaviour). Income-tax withholding is not modelled: real withholding follows the Form W-4 / Pub 15-T tables, which this model does not carry.

### Cross Border (8)

- **`auI1RetirementAccounts`** — Departure Tax on US Retirement Accounts · `Boolean` · default `true` · via US_AU_CROSS_BORDER
  Whether CGT event I1, on leaving Australia, deems a US IRA, 401(k) or Roth IRA sold as an interest in a foreign trust, on its growth since the owner became resident. On (default) is the Act's reading: an IRA is not a superannuation fund (Baker [2015] AATA 469), nor on the same reasoning a 401(k) or Roth, so the s118-305 exemption does not reach them. No ruling decides I1 on these accounts; off leaves them out of I1 as the model did before (design 143 §10).
- **`auInflationRate`** — AU Inflation Rate (cross-border) · `Number` · default `0.027` · sweep: mc · via US_AU_CROSS_BORDER
  The long-run AU inflation rate in a combined US+AU plan: where AU inflation settles. Today's is a separate start value that decays toward it (design 141 §6). The default is the forecasters' 2.7%.
- **`auRmdTreatment`** — AU Treatment of US RMDs · `Enum` · default `ART18_FULL` · one of `ART18_FULL`, `ART18_EARNINGS_ONLY`, `ART21`, `NO_RELIEF` · via US_AU_CROSS_BORDER
  How an AU resident's US IRA or 401(k) required minimum distribution is taxed, a treaty question the model takes a position on rather than settles. ART18_FULL (default): an Art. 18(1) pension; the whole distribution is AU income and the US credits the Australian tax (design 83 §17). ART18_EARNINGS_ONLY: the same, but Australia assesses only the earnings share, split pro rata from the account's contribution and earnings ledger, which the draw then consumes pro rata. ART21: treated like a discretionary withdrawal, with the US taxing as source country and Australia crediting it (FITO). NO_RELIEF: a stress bound, taxed on both returns with no foreign-income room created on either; the treaty should not produce it.
- **`exchangeRateUsdToAud`** — Exchange Rate USD→AUD · `Number` · default `1.52` · via US_AU_CROSS_BORDER
  The AUD price of a US dollar when the plan starts: transfers convert at it, and it is the base-year rate every real conversion uses (an expense figure re-based on a move, consumption, guardrails). The default is today's rate, 1.52 (A\$1 = US\$0.6578, RBA, 7 Dec 2026). Where ECONOMIC_REGIMES is loaded the rate then moves toward the Long-Run Exchange Rate USD→AUD (design 141 §7).
- **`intlTransferFeeUsd`** — International Transfer Fee (USD) · `Number` · default `15` · sweep: mc · via US_AU_CROSS_BORDER
  Fixed fee per international wire transfer in USD
- **`moveDate`** — US→AU Move Date · `Date` · default — · sweep: mc+opt · via US_AU_CROSS_BORDER
  The day of a single US→AU migration. Only 1 July is accepted, the first day of the AU financial year, until a part-year resident's tax is modelled; the year is the choice. Leave unset for no move. For a move out of Australia, or more than one move, leave this unset and use the Residency Moves table instead.
  *Not read: the plan starts AU-resident, and this date models a move INTO Australia only. Use the Residency Moves table for a move out of Australia.*
- **`startingResidency`** — Starting Residency · `Enum` · default — · one of `US`, `AU` · sweep: opt · via US_AU_CROSS_BORDER
  Starting country of tax residency for all persons (e.g. "US", "AU"). Defaults to "US" when unset.
- **`usFeieElected`** — US FEIE Elected (Form 2555) · `Boolean` · default `false` · sweep: opt · via US_AU_CROSS_BORDER
  Elect the US Foreign Earned Income Exclusion on AU-source earned income (design 52 §4.2). Off by default; a future lever bound by the 5-year revocation lock.

### Early Withdrawal (8)

- **`earlyWithdrawalBeforeBrokerage`** — Early Withdrawal Before Brokerage · `Boolean` · default `false` · via US_EARLY_WITHDRAWAL
  When covering a spending shortfall, tap penalty early withdrawal BEFORE selling taxable brokerage (avoid realizing capital gains), rather than strictly last. Default off.
- **`earlyWithdrawalDay`** — Early Withdrawal Day · `Number` · default `31` · via US_EARLY_WITHDRAWAL
  Day of month the withdrawal fires (clamped to the month's last day). The default, 31 December, follows that day's Roth conversion, so the withdrawal draws on the post-conversion balance
- **`earlyWithdrawalEnabled`** — Early Withdrawal Enabled · `Boolean` · default `false` · via US_EARLY_WITHDRAWAL
  Enable the scheduled early-withdrawal decant lever (design 45)
- **`earlyWithdrawalEndYear`** — Early Withdrawal Optimization End Year · `Number` · default — · via US_EARLY_WITHDRAWAL
  Last year of the opt-in optimization window. null = no window.
- **`earlyWithdrawalMonth`** — Early Withdrawal Month · `Number` · default `12` · via US_EARLY_WITHDRAWAL
  Month (1–12) the withdrawal fires each scheduled year
- **`earlyWithdrawalOwner`** — Early Withdrawal Owner · `Enum` · default `primary` · one of `primary`, `spouse`, `both` · via US_EARLY_WITHDRAWAL
  Whose accounts to draw: 'primary', 'spouse', or 'both' (amounts apply per owner)
- **`earlyWithdrawalSchedule`** — Early Withdrawal Schedule (per-year per-class amounts) · `EarlyWithdrawalScheduleList` · default `` · via US_EARLY_WITHDRAWAL
  Per-year decant schedule [{ year, taxDeferredAmount, rothAmount, destinationKey? }]. Amounts are REAL base-year (2025) USD GROSS, compounded by inflation to the year's nominal draw; routed NET (gross − 10% penalty) to destinationKey. `destinationKey` is either a state key (all owners) or an object keyed by ownerId, e.g. { primary: 'usStockAccount', spouse: 'sharedBrokerageAccount' }; omitted or an absent owner falls back to that owner's first us-stock account. Years absent = no withdrawal.
- **`earlyWithdrawalStartYear`** — Early Withdrawal Optimization Start Year · `Number` · default — · via US_EARLY_WITHDRAWAL
  First year of the opt-in optimization window. Set with the end year to let the MPC cockpit tune/discover early withdrawals. null = no window (manual schedule only).

### Economic Shocks (60)

- **`auYieldCurveShape`** — AU Yield Curve Shape · `YieldCurveShape` · default — · via ECONOMIC_REGIMES
  Optional AU term-structure overlay (design 67): an array of { tenor, spread } anchor points added to the FIXED_INCOME_AU level, linearly interpolated and clamped to the endpoints. Independent of the US shape. Absent/empty ⇒ a flat curve.
- **`equityReturnBeta`** — Equity Return Betas · `RateKeyMap` · default — · one of `EQUITY_AU`, `EQUITY_INTL_EX_AU`, `EQUITY_INTL_EX_US`, `EQUITY_US` · via ECONOMIC_REGIMES
  Optional per-market override of each equity market's loading on the shared market factor (the US market), keyed by MARKET rate key (EQUITY_US, EQUITY_AU, EQUITY_INTL_EX_US, EQUITY_INTL_EX_AU). Absent keys use the sourced defaults (design 90 §7.4): US 1.0 / intl ex-US 0.85 / intl ex-AU 0.81 / AU 0.43. The CO-MOVEMENT half — the idiosyncratic volatility is the dispersion half. Only used when Stochastic Equity Returns is on.
- **`equityReturnBootstrapAuReplay`** — Historical Bootstrap — Replay AU Market History · `Boolean` · default `true` · conditional · via ECONOMIC_REGIMES
  When on (default), the AU market replays its OWN history in the same historical year the US market is replaying (OECD Australian share prices, 1958–2025, after inflation), instead of following the US market through its beta plus random noise. So AU-specific episodes, such as the 11-year recovery after 2008, come through. Rescaled so the AU market's volatility matches your beta and idiosyncratic settings. Historical years before 1958 use the random noise. Price-only data, so year-to-year dividend variation is not included (design 102 §6).
- **`equityReturnBootstrapBlock`** — Historical Bootstrap Block Length (years) · `Number` · default `5` · conditional · via ECONOMIC_REGIMES
  How many consecutive historical years are replayed before jumping to a new random start year (design 102 §4.3). Longer blocks keep more of history's multi-year runs and pull-backs, but draw from fewer distinct sequences. 1 replays single years in random order, which throws away any link between neighbouring years. The default of 5 is the usual n^(1/3) rule for a 153-year series. Only used with the Historical bootstrap model.
- **`equityReturnBootstrapFromYear`** — Historical Bootstrap — Sample From Year · `Number` · default — · sweep: mc · conditional · via ECONOMIC_REGIMES
  The first historical year the bootstrap may draw from; it always draws up to 2025 (design 133). Blank (default) chooses for you: 1951 when inflation replays history jointly with equity, which is the Monte Carlo default, and 1871 otherwise. A year from 1871 to 1976 limits the draw to that year onwards, so every window keeps at least 50 years of history. A year before 1951 runs from 1951 under joint inflation, with a warning, because the inflation and yield records start there. The window changes only history's shape: each is re-centred on your anchor and rescaled to Equity Return Volatility, so a later year does not mean lower returns, but it does change how deep the crashes go. The AU market replays its own years from 1958 and gold from 1969; earlier years in the window draw at random for those. Sweep it as a Monte Carlo grid axis to see whether a result depends on the era.
- **`equityReturnBootstrapStartRun`** — Historical Bootstrap — Start Run (years) · `Number` · default — · conditional · via ECONOMIC_REGIMES
  How many years replay in order from Historical Bootstrap — Start Year before the replay goes back to random blocks. Blank (default) replays through to the end of the history. A run longer than the history has left is cut at its end. Fifteen years covers most of what decides whether a retirement plan survives its start (design 133 §11 Q4).
- **`equityReturnBootstrapStartYear`** — Historical Bootstrap — Start Year · `Number` · default — · conditional · via ECONOMIC_REGIMES
  Replay history in order from this year, as if your plan's first year were that year (design 133). Blank (default) starts every path at a random historical year. A year from 1871 to 2025 makes the first years of the run that year and the ones after it, for Historical Bootstrap — Start Run years or until the history ends in 2025; after that the replay goes back to random blocks. It never wraps round to the start of the history. Use it to ask "what if I retire into 1929, 1966 or 2000?". It is that era's pattern around your anchor, not its actual returns: the years are re-centred on your anchor and rescaled to Equity Return Volatility, like every replayed year. Under joint inflation the same years' inflation and interest-rate moves come with it; years before 1951 have no inflation history, so inflation is drawn at random for those, with a warning. In Monte Carlo every path shares this opening run and differs only after it, so the result answers "given this start, how does the rest go?".
- **`equityReturnDriftComp`** — Equity Return Drift Compensation · `Enum` · default `GEOMETRIC` · one of `GEOMETRIC`, `NONE` · via ECONOMIC_REGIMES
  How the growth-rate anchor is interpreted once returns are stochastic (design 74 §5.3). Adding a mean-0 shock to a multiplicatively-applied rate lowers the realized geometric (compounded) return by ≈σ²/2. GEOMETRIC (default) adds σ²/2 back per sleeve so the anchor reads as the CAGR you expect to earn and turning volatility on changes only the SPREAD, not the centre. NONE interprets the anchor as an ARITHMETIC mean and leaves the ≈σ²/2 volatility drag in (at σ=0.18 that is ≈−1.6pp/yr). Also governs the stochastic PROPERTY return path (design 75). Only used when Stochastic Equity Returns or Stochastic Property Returns is on.
- **`equityReturnIdioVol`** — Equity Return Idiosyncratic Volatility · `RateKeyMap` · default — · one of `EQUITY_AU`, `EQUITY_INTL_EX_AU`, `EQUITY_INTL_EX_US`, `EQUITY_US` · via ECONOMIC_REGIMES
  Optional per-market override of each equity market's own (idiosyncratic) return sd, keyed by MARKET rate key. It is what lets one market fall while another rises. Absent keys use the sourced defaults (design 90 §7.4): US 0 (it is the market factor) / intl ex-US 8.5% / intl ex-AU 2.0% / AU 13.0%. Set a market to 0 to make it a pure multiple of the US market. Only used when Stochastic Equity Returns is on.
- **`equityReturnModel`** — Equity Return Process Model · `Enum` · default `WHITE_NOISE` · one of `NONE`, `WHITE_NOISE`, `RANDOM_WALK`, `MEAN_REVERTING`, `HISTORICAL_BOOTSTRAP` · via ECONOMIC_REGIMES
  Process for the market factor. White noise (WHITE_NOISE, default) draws an independent shock each year. Annual US returns since 1871 have a lag-1 autocorrelation of +0.01, so this matches history year to year. Historical bootstrap (HISTORICAL_BOOTSTRAP, design 102) replays blocks of consecutive real historical years (US 1871–2025, or 1951–2025 when Inflation Process is Historical, joint with equity), re-centred on your anchor and rescaled to Equity Return Volatility; the AU market replays its own history for the same year from 1958 (Historical Bootstrap — Replay AU Market History). That keeps history's fat left tail and its mild multi-year pull-back without fitting a parameter to either. Persistent returns (MEAN_REVERTING) applies an Ornstein-Uhlenbeck step to the RETURN, so consecutive years are POSITIVELY correlated at e^(-k): +0.74 at the default k=0.3, against history's +0.01. Long-run outcomes spread about 3.5× wider than white noise, so treat it as a stress test, not a realistic world (design 97 §20.9, design 102 §2). No process makes a crash predict a rebound. Only used when Stochastic Equity Returns is on. Monte Carlo turns that on for every path, and uses its own process setting (Monte Carlo: Equity Return Process, default Historical bootstrap) unless that is set to "Same as single runs".
- **`equityReturnReversionSpeed`** — Equity Return Persistence (OU pull-back speed k) · `Number` · default `0.3` · conditional · via ECONOMIC_REGIMES
  Ornstein-Uhlenbeck pull-back speed k, per year. Consecutive annual returns end up correlated at e^(-k), which is POSITIVE — so a LOWER k is MORE persistent (k=0.15 measures +0.83; k=0.9 measures +0.41), and this is a momentum knob, not a rebound one. Unlike the FX and yield-curve reversion speeds, which run on levels and do mean-revert, this runs on a return. Ignored under WHITE_NOISE. No setting of it makes a down year predict an up year: see design 97 §20.9 for what that rules out. Only used when Stochastic Equity Returns is on with MEAN_REVERTING.
- **`equityReturnStochastic`** — Stochastic Equity Returns · `Boolean` · default `false` · via ECONOMIC_REGIMES
  When on (design 74), each year draws its own equity return from a seeded process instead of holding one constant rate for the whole run — so Monte Carlo measures sequence-of-returns risk, not just uncertainty about the long-run average. One shared market factor drives every equity sleeve (via per-sleeve beta), so systematic risk survives portfolio aggregation. Off by default ⇒ no randomness drawn, runs stay byte-identical. Reproducible: the rng cursor is snapshot-safe. NOTE (Phase 1): the anchor is treated as an ARITHMETIC mean, so turning this on lowers the realized geometric return by ≈σ²/2 (volatility drag). Geometric drift compensation is design 74 Phase 3. Monte Carlo turns this on for every iteration regardless (see "Monte Carlo: Stochastic Return Path"); this switch governs single runs.
- **`equityReturnVol`** — Equity Return Volatility · `Number` · default `0.18` · sweep: mc · via ECONOMIC_REGIMES
  Annualized standard deviation (in rate units, e.g. 0.18 = 18%) of the shared equity MARKET factor — the US market's own volatility (0.18 is the mean of J.P. Morgan's and BlackRock's, design 90 §7.4). Each market loads on it by its beta (US 1.0; intl ex-US 0.85; intl ex-AU 0.81; AU 0.43) and adds its own idiosyncratic volatility. Only used when Stochastic Equity Returns is on.
- **`goldEquityCorrelation`** — Gold–Equity Correlation · `Number` · default `0` · sweep: mc · via ECONOMIC_REGIMES
  Correlation of gold's yearly draw with that year's equity market shock (−1 to 1). 0 is the centre of the measured windows: −0.23 over 1972–2024, −0.04 since 1985, +0.17 since 2000 (design 121 §6). Only used when Stochastic Equity Returns is on.
- **`goldReplay`** — Historical Bootstrap — Replay Gold History · `Boolean` · default `true` · conditional · via ECONOMIC_REGIMES
  When on (default), gold replays its OWN return from the historical year the share market is replaying (London gold price, 1969–2025, after US inflation), instead of a random draw. With inflation also replaying history, the Monte Carlo default, that year's gold, shares, inflation and interest rates all come from the same year, so gold's real-rate and inflation behaviour is history's. Rescaled to Gold Return Volatility. Years before 1969, when gold was fixed at \$35, use the random draw. Outside joint inflation the replayed gold year runs on the model's own inflation instead of its own (design 131).
- **`goldReturnVol`** — Gold Return Volatility · `Number` · default `0.3` · sweep: mc · via ECONOMIC_REGIMES
  Annualized standard deviation of gold's yearly return, around Gold Growth Rate. The default, 0.30, is gold's measured real volatility since 1969, so a historical year the bootstrap replays (with Replay Gold History on) comes through at history's own size: 1979 is +161% after inflation. 0.15 is the calmer since-1985 figure. Every other year draws at the same volatility, loosely tied to the equity market (designs 121 §6, 131). At 0.30 a one-in-ten bad year loses about a quarter of gold's value, and the average yearly return sits 3–4 points above the growth rate so that the long-run growth still matches it. Only used when Stochastic Equity Returns is on, so a single deterministic run still grows gold at exactly its growth rate. Set 0 for no gold draw.
- **`inflationGlobalReversionSpeed`** — Inflation Path Global Reversion Speed (k) · `Number` · default `0.1` · conditional · via ECONOMIC_REGIMES
  How quickly the shared global inflation cycle fades, per year: 0.1 keeps 0.90 of it each year, a half-life of about 7 years, so it moves on the scale of decades. Only used when Inflation Path Global Share is above 0. A TIPS ladder's expected inflation (design 125) fades at this speed too, even with the path off.
- **`inflationGlobalShare`** — Inflation Path Global Share · `Number` · default `0.4` · conditional · via ECONOMIC_REGIMES
  How much of each country's inflation swings comes from a slow global cycle shared by the US and AU, from 0 (none) to 1 (all). History has both high together in the 1970s and low together since the 1990s: their inflation LEVELS correlated at 0.59 over 1951–2023, even though their yearly surprises correlated at only 0.26–0.35. 0.4 reproduces that (design 103 §10.2). 0 lets the two countries drift apart for years. A TIPS ladder's expected inflation (design 125) weighs the two speeds by this share too, even with the path off.
- **`inflationGlobalShareJoint`** — Inflation Path Global Share (joint mode) · `Number` · default `0.2` · conditional · via ECONOMIC_REGIMES
  The global cycle's share when inflation is historical and joint with equity (Monte Carlo's default). It is smaller than Inflation Path Global Share because in this mode the global cycle is built from the same historical years as each country's own surprises, so it already moves with them. 0.2 reproduces history's 0.59 US–AU level correlation; 0.4 would give about 0.73 (design 103 §10.4).
- **`inflationLowerBoundAu`** — Inflation Lower Bound — AU · `Number` · default `-0.01` · conditional · via ECONOMIC_REGIMES
  The rate AU inflation approaches in its lowest years but never crosses (1.4% of AU years since 1951 were below 0, none below −0.3%). −0.01 puts about 1% of years below zero.
- **`inflationLowerBoundUs`** — Inflation Lower Bound — US · `Number` · default `-0.01` · conditional · via ECONOMIC_REGIMES
  The rate US inflation approaches in its lowest years but never crosses (design 103 §10.1). Inflation is modelled as this bound plus a skewed distance above it, so it can spike up but only drifts gently down, and its swings grow when it runs high, as it has since 1951 (2.7% of US years below 0, none below −0.7%). −0.01 puts about 1% of years below zero.
- **`inflationModel`** — Inflation Process Model · `Enum` · default `GAUSSIAN` · one of `GAUSSIAN`, `HISTORICAL_JOINT` · conditional · via ECONOMIC_REGIMES
  Gaussian (default): a mean-reverting walk calibrated to post-war inflation, with US and AU correlated. Historical, joint with equity: each year's inflation surprise is the one from the SAME post-war historical year (1951–2025) the equity bootstrap is replaying, so a 1970s stretch brings its high inflation and its poor real returns together. Nominal equity returns also carry the inflation surprise, and bond yields follow that year's 10-year yield change when Stochastic Yield Curve is on. Joint mode needs the equity path on with Historical bootstrap; otherwise it runs as Gaussian.
- **`inflationPathCorrelation`** — Inflation Path US–AU Correlation · `Number` · default `0.35` · conditional · via ECONOMIC_REGIMES
  Correlation between each year's US and AU inflation surprises (0.35 = the measured correlation of their year-on-year changes, 1951–2024). Gaussian only; joint mode uses the historical years' own correlation.
- **`inflationPathFloor`** — Inflation Path Floor · `Number` · default `-0.05` · conditional · via ECONOMIC_REGIMES
  A hard lower clamp on the yearly inflation rate, applied after everything else, including shocks and regimes (−0.05 = 5% deflation). The path itself approaches Inflation Lower Bound instead and practically never reaches this.
- **`inflationPathVolAu`** — Inflation Path Volatility — AU · `Number` · default `0.03` · conditional · via ECONOMIC_REGIMES
  How far AU inflation wanders from its anchor. AU's post-war measurement (4.4 points) is dominated by the 1970s–80s wage spiral and the 1951 wool boom, so 3.0 is the default (design 103 §4.1). The swings are skewed, bigger upward than downward, and shrink when the anchor sits close to Inflation Lower Bound (design 103 §10.1).
- **`inflationPathVolUs`** — Inflation Path Volatility — US · `Number` · default `0.028` · conditional · via ECONOMIC_REGIMES
  How far US inflation wanders from its anchor: the long-run standard deviation of the yearly rate (0.028 = 2.8 points, measured on US CPI 1951–2023, design 103 §2). The swings are skewed, bigger upward than downward, and shrink when the anchor sits close to Inflation Lower Bound (design 103 §10.1).
- **`inflationReversionSpeedAu`** — Inflation Reversion Speed — AU (k) · `Number` · default `0.33` · conditional · via ECONOMIC_REGIMES
  How quickly an AU inflation surprise fades, per year. Defaults to the US value; AU's own post-war measurement is 0.46 (half-life about 1.5 years). A TIPS ladder's expected inflation (design 125) fades at this speed too, even with the path off.
- **`inflationReversionSpeedUs`** — Inflation Reversion Speed — US (k) · `Number` · default `0.33` · conditional · via ECONOMIC_REGIMES
  How quickly a US inflation surprise fades, per year. This year's deviation keeps e^(−k) of last year's: 0.33 keeps 0.72, a half-life of about 2 years, matching US CPI 1951–2023. Lower is more persistent. Unlike the equity persistence knob, this runs on a LEVEL, so it genuinely mean-reverts. A TIPS ladder's expected inflation (design 125) fades at this speed too, even with the path off.
- **`inflationStochastic`** — Stochastic Inflation · `Boolean` · default `false` · via ECONOMIC_REGIMES
  When on (design 103), each country's inflation wanders around its anchor (Inflation Rate / AU Inflation Rate) year by year, with post-war persistence: a high-inflation year tends to be followed by another. Everything priced in today's money follows it: expenses, wages, Social Security, tax brackets, TIPS and house running costs. Off by default, so runs stay byte-identical. Monte Carlo turns it on for every path (Monte Carlo: Stochastic Inflation Path); this switch governs single runs.
- **`mcEquityBootstrapStarts`** — Monte Carlo: Historical Start Years · `Enum` · default `RANDOM` · one of `RANDOM`, `ROLLING` · conditional · via ECONOMIC_REGIMES
  How Monte Carlo picks the historical year each path's bootstrap opens with (design 133). Random (default) starts every path at a random year. Rolling runs the classic rolling-start study: path 1 opens with the first year the bootstrap samples, path 2 with the next, and so on, cycling back after 2025; each path then replays history in order for the plan's whole horizon, or until the history ends in 2025, and draws random blocks after that. Set the number of runs to the number of start years (73 for 1951–2025, the Monte Carlo default) to run each start once. The results add a "by start year" strip, which shades starts that replay fewer than 15 years of history. Rolling replaces Historical Bootstrap — Start Year and Start Run on every path.
- **`mcEquityReturnModel`** — Monte Carlo: Equity Return Process · `Enum` · default `HISTORICAL_BOOTSTRAP` · one of `SCENARIO`, `NONE`, `WHITE_NOISE`, `RANDOM_WALK`, `MEAN_REVERTING`, `HISTORICAL_BOOTSTRAP` · conditional · via ECONOMIC_REGIMES
  The equity return process every Monte Carlo path runs. The default, Historical bootstrap, replays blocks of real historical years (US, and AU's own history from 1958) re-centred on your anchor, and matches history better than white noise on autocorrelation, multi-year pull-back and crash skew (design 102 §2). "Same as single runs" uses Equity Return Process Model instead. Under the Monte Carlo default inflation (Automatic, which runs inflation joint with equity) the bootstrap draws only the post-war years 1951–2025, the years the inflation and yield history covers; with Gaussian inflation it draws from 1871–2025 (design 133). The Monte Carlo panel shows which years a run samples. Only used when Monte Carlo: Stochastic Return Path is on.
- **`mcInflationModel`** — Monte Carlo: Inflation Process · `Enum` · default `AUTO` · one of `AUTO`, `SCENARIO`, `GAUSSIAN`, `HISTORICAL_JOINT` · conditional · via ECONOMIC_REGIMES
  The inflation process every Monte Carlo path runs. Automatic (default) samples inflation jointly with equity whenever the Monte Carlo equity process is the historical bootstrap, so each path's inflation surprises, equity returns and yield changes come from the same historical years. That also limits the equity bootstrap to the post-war years 1951–2025, the years the inflation and yield history covers (design 133).
- **`mcInflationPath`** — Monte Carlo: Stochastic Inflation Path · `Boolean` · default `true` · via ECONOMIC_REGIMES
  When on (default), every Monte Carlo path runs the stochastic inflation path on top of its sampled inflation anchor, so each path lives through its own inflation history, including high-inflation decades. Single runs are unaffected. Turn off to hold each path's inflation at its sampled rate.
- **`mcPrimeRateModel`** — Monte Carlo: Prime Rate Mode · `Enum` · default `AUTO` · one of `AUTO`, `SCENARIO`, `SCHEDULE`, `INFLATION_LINKED` · via ECONOMIC_REGIMES
  The prime rate mode every Monte Carlo path runs. Automatic (default): a plan that set Prime Rate Mode to "Follows inflation", or has no Prime Rate Schedule, follows each path's inflation. A plan with a schedule keeps it, since the two modes are either/or. Following inflation needs Monte Carlo: Stochastic Inflation Path on.
- **`mcSequenceRisk`** — Monte Carlo: Stochastic Return Path · `Boolean` · default `true` · via ECONOMIC_REGIMES
  When on (default), every Monte Carlo iteration runs the stochastic equity return path — its own year-by-year returns, with the markets able to diverge — on top of the sampled long-run mean (Equity Return Shift). Single runs are unaffected. Turn off to make Monte Carlo sample the long-run mean only.
- **`primeFloorAu`** — Prime Follows Inflation — AU Floor · `Number` · default `0.001` · conditional · via ECONOMIC_REGIMES
  The lowest the AU cash rate can go when following inflation (0.001 = 0.10%, the RBA's 2020–22 low). Only used when Prime Rate Mode is "Follows inflation".
- **`primeFloorUs`** — Prime Follows Inflation — US Floor · `Number` · default `0.0025` · conditional · via ECONOMIC_REGIMES
  The lowest the US policy rate can go when following inflation (0.0025 = 0.25%, where the Fed held it in 2009–15 and 2020–21). Only used when Prime Rate Mode is "Follows inflation".
- **`primeInflationResponseAu`** — Prime Follows Inflation — AU Response (β) · `Number` · default `1.3` · conditional · via ECONOMIC_REGIMES
  How far the AU cash rate eventually moves per point of AU inflation above or below its anchor. Defaults to the US post-war value; the RBA measured 1.76 over 1991–2024, a short and calm sample. Only used when Prime Rate Mode is "Follows inflation".
- **`primeInflationResponseUs`** — Prime Follows Inflation — US Response (β) · `Number` · default `1.3` · conditional · via ECONOMIC_REGIMES
  How far the US policy rate eventually moves per point of inflation above or below its anchor: 1.3 means a sustained +1 point of inflation ends up raising prime 1.3 points. Measured at 1.27–1.31 on US rates 1955–2025 (1.98 since 1983). Above 1 is the "Taylor principle": real rates rise when inflation does. Only used when Prime Rate Mode is "Follows inflation".
- **`primeInflationSmoothingAu`** — Prime Follows Inflation — AU Smoothing (ρ) · `Number` · default `0.75` · conditional · via ECONOMIC_REGIMES
  How gradually the AU cash rate moves: the share of last year's gap it keeps. 0.75 is the RBA's measured value for 1991–2024 (25% of the gap a year). Only used when Prime Rate Mode is "Follows inflation".
- **`primeInflationSmoothingUs`** — Prime Follows Inflation — US Smoothing (ρ) · `Number` · default `0.6` · conditional · via ECONOMIC_REGIMES
  How gradually the US rate moves: the share of last year's gap it keeps. 0.6 closes 40% of the gap to its target each year; 0 moves all the way at once; closer to 1 is slower. Measured at 0.61–0.63 on US rates 1955–2025. Only used when Prime Rate Mode is "Follows inflation".
- **`primePolicyNoiseAu`** — Prime Follows Inflation — AU Policy Noise · `Number` · default `0` · conditional · via ECONOMIC_REGIMES
  Optional yearly random AU policy moves that inflation doesn't explain, as a standard deviation (history: about 0.9 points since 1991). 0 (default) = off. Only used when Prime Rate Mode is "Follows inflation".
- **`primePolicyNoiseUs`** — Prime Follows Inflation — US Policy Noise · `Number` · default `0` · conditional · via ECONOMIC_REGIMES
  Optional yearly random policy moves that inflation doesn't explain, as a standard deviation (0.013 = 1.3 points, the size history shows around the inflation rule). 0 (default) = off: the rate answers inflation only. Only used when Prime Rate Mode is "Follows inflation".
- **`primeRateModel`** — Prime Rate Mode · `Enum` · default `SCHEDULE` · one of `SCHEDULE`, `INFLATION_LINKED` · via ECONOMIC_REGIMES
  How the US and AU prime (central-bank policy) rates move during the run. Choose ONE. "Fixed, or stepped by the Prime Rate Schedule": the rates stay at US / AU Prime Rate, except where a Prime Rate Schedule row sets them for a year. "Follows inflation": each year the rates move toward the inflation path the way central banks have since 1955 (design 104), and the schedule is ignored. That mode needs Stochastic Inflation on; Monte Carlo turns inflation on by default. Either way, prime-linked cash accounts and variable-rate loans follow prime plus their spread.
- **`primeSchedule`** — Prime Rate Schedule · `PrimeScheduleList` · default `` · conditional · via ECONOMIC_REGIMES
  Used only when Prime Rate Mode is "Fixed, or stepped by the Prime Rate Schedule" (not with "Follows inflation"). Optional per-year central-bank policy path: each row sets the absolute PRIME_US / PRIME_AU rate taking effect that year and holding until the next row. A step compiles into a scheduled Prime move that fans out to every Prime-linked cash account and variable loan (design 56 §5).
- **`propertyReturnBeta`** — Property Return Betas · `RateKeyMap` · default — · one of `REAL_ESTATE_AU`, `REAL_ESTATE_US` · via ECONOMIC_REGIMES
  Optional per-sleeve override of each real-estate sleeve's loading on the shared market factor, keyed by rate key (REAL_ESTATE_US, REAL_ESTATE_AU). Absent keys fall back to the near-zero defaults (US 0.03 / AU 0.05). Raise a beta to model a standing correlation with equities; the default assumes almost none (design 75 §4.1). Only used when Stochastic Property Returns is on.
- **`propertyReturnIdioScale`** — Property Idiosyncratic Vol Scale · `Number` · default `1` · sweep: mc · via ECONOMIC_REGIMES
  Monte Carlo multiplier on every property sleeve's idiosyncratic appreciation vol (design 75 §6.4). 1.0 = the calibrated defaults (US 0.09 / AU 0.10); sweeping it widens/narrows single-home price variance — the sequence/timing risk on the house at its sale date. Only bites when Stochastic Property Returns is on; inert (1.0) otherwise.
- **`propertyReturnIdioVol`** — Property Return Idiosyncratic Volatility · `RateKeyMap` · default — · one of `REAL_ESTATE_AU`, `REAL_ESTATE_US` · via ECONOMIC_REGIMES
  Optional per-sleeve idiosyncratic (property-specific) appreciation sd, keyed by rate key. This is where most of a single home's price variance comes from under the near-zero betas. Absent ⇒ the defaults (US 0.09 / AU 0.10, giving a total single-home σ ≈ 9–10%). Only used when Stochastic Property Returns is on.
- **`propertyReturnStochastic`** — Stochastic Property Returns · `Boolean` · default `false` · via ECONOMIC_REGIMES
  When on (design 75), each real property draws its own appreciation each year from a seeded process instead of ramping at a constant appreciationRate — so a house has real sale-price variance at its sale date (the sequence/timing risk on the binding asset). When Stochastic Equity Returns is ALSO on, property REUSES the same market factor so housing co-moves with equities (design 74 §7); when equity is off, property draws its own market shock. Default betas are near zero (US 0.03 / AU 0.05) because the historical house↔equity correlation is ~0.04 — the joint crash is authored via shocks[], not the beta — so housing is ~99% idiosyncratic. Off by default ⇒ no randomness drawn, runs stay byte-identical. Reproducible: the rng cursor is snapshot-safe.
- **`randomSeed`** — Random Seed · `Number` · default — · via ECONOMIC_REGIMES
  Seed for the simulation's in-loop RNG — the single sequence every stochastic process draws from: FX (design 47), the yield curve (design 67) and equity return paths (design 74). null = 1, so a default run is unchanged. Changing it draws a DIFFERENT path from the same distribution, which is how a single deterministic run is varied without a Monte Carlo. Monte Carlo ignores this: it supplies its own per-iteration seed, and must, or every path would collapse onto one ordering.
- **`repairFreqScale`** — House Repair Frequency Scale · `Number` · default `1` · sweep: mc · via ECONOMIC_REGIMES
  Monte Carlo multiplier on the annual probability (Bernoulli) or rate (Poisson) of a stochastic house repair (design 75 §5.2/§6.4). 1.0 = each property's configured repairProb/repairLambda; sweeping it varies how OFTEN the lump lands. Only bites when a property has a repair model; inert (1.0) otherwise.
- **`repairSeverityScale`** — House Repair Severity Scale · `Number` · default `1` · sweep: mc · via ECONOMIC_REGIMES
  Monte Carlo multiplier on the median size of every stochastic house-repair event (design 75 §5.2/§6.4). 1.0 = each property's configured repairMedian/repairValuePct; sweeping it stress-tests how the lumpy repair cost bites liquidity. Only bites when a property has a repair model; inert (1.0) otherwise.
- **`rngStreams`** — Paired RNG Streams · `Boolean` · default `false` · via ECONOMIC_REGIMES
  Draw each stochastic process from its OWN year-keyed stream instead of one shared cursor, so that two scenarios differing in policy experience the SAME realised path. Off (the default) every process draws from `sim.rng` in whatever order the event queue runs them, which is fine for one run and misleading for a comparison: measured on a paycheck-vs-no-paycheck pair, both arms drew the identical 1,862 values in the identical order and still diverged, because the same value landed on a different DATE in each — a z that is 2035's equity shock in one arm is 2036's in the other. On, a draw is a pure function of (seed, process, year), so nothing another process does can shift it and the difference between two arms is causal. Turning it on CHANGES the path a given seed produces, so it is a property of a STUDY, not a better setting: switch it on for every arm of a comparison, or none.
- **`shocks`** — Economic Shocks · `ShockList` · default `` · one of `[object Object]`, `[object Object]`, `[object Object]`, `[object Object]`, `[object Object]`, `[object Object]`, `[object Object]`, `[object Object]`, `[object Object]`, `[object Object]`, `[object Object]`, `[object Object]`, `[object Object]`, `[object Object]` · via ECONOMIC_REGIMES
  List of financial shocks to apply. Each entry can reference a library preset or define a custom shock, and either lands on its start date or arrives at random, on the first of a month drawn from the run's seed. "Random, in a window" arrives at most once: give the years after the run starts that it may arrive in and the chance it happens at all; a month past the end of the run means it did not arrive. "Random, at a rate" can recur: give how many times a year it arrives on average (0.1 = about once a decade), optionally a cap on the count, and the years it must wait after each arrival (blank = until the previous episode has run its course, which lowers the realised rate). The same seed always draws the same months, and a Monte Carlo path keeps its months in every arm of a comparison.
- **`stockBondCorrelation`** — Stock–Bond Correlation · `Number` · default `0` · sweep: mc · conditional · via ECONOMIC_REGIMES
  Correlation (−1 to 1) between the random parts of the yearly stock and bond returns (design 129): positive means bonds fall in the years stocks fall, negative means bonds hedge them. US equity against the 10-year measured +0.42 over 1973–82 and −0.53 over 2000–20; 0, the default, keeps the two draws independent. Needs both Stochastic Yield Curve and Stochastic Equity Returns, and is ignored in HISTORICAL_JOINT inflation mode, whose yields carry their own era's correlation. Monte Carlo runs that mode by default whenever equity uses the historical bootstrap (Monte Carlo: Inflation Process = AUTO), so to sweep this in such a Monte Carlo set the inflation process to GAUSSIAN. The realised value comes out near 0.93× this one, because the mean-reverting pull adds noise of its own.
- **`usYieldCurveShape`** — US Yield Curve Shape · `YieldCurveShape` · default — · via ECONOMIC_REGIMES
  Optional US term-structure overlay (design 67): an array of { tenor, spread } anchor points added to the FIXED_INCOME_US level, linearly interpolated and clamped to the endpoints. The 5-year point is the level anchor (spread 0). Absent/empty ⇒ a flat curve (every tenor = the level), identical to a single fixed-income rate.
- **`yieldCurveReversionSpeed`** — Yield Curve Mean-Reversion Speed · `Number` · default `0.3` · via ECONOMIC_REGIMES
  Ornstein-Uhlenbeck pull-back speed per year toward the anchor level. Higher ⇒ the level snaps back faster. Used by Stochastic Yield Curve, and by every fixed-income and prime rate that starts away from its long-run level (the "(today)" rates), stochastic or not: after t years e^(−speed·t) of the starting gap remains (design 141 §5).
- **`yieldCurveSchedule`** — Yield Curve Schedule · `YieldCurveSchedule` · default — · via ECONOMIC_REGIMES
  Optional per-year yield-curve path (design 67 §6): an array of { year, US:[{tenor,spread}], AU:[…] } ABSOLUTE target shapes, each taking effect that year and holding until the next row (a step path). Each compiles to a scheduled curve twist that composes with the level move. Empty ⇒ the static default shape.
- **`yieldCurveStochastic`** — Stochastic Yield Curve · `Boolean` · default `false` · via ECONOMIC_REGIMES
  When on (design 67 §6), the fixed-income LEVEL evolves as a seeded mean-reverting (Ornstein-Uhlenbeck) walk each year via the in-loop sim.rng, giving bonds realistic year-to-year rate risk. Off by default ⇒ no randomness drawn, runs stay byte-identical. Reproducible: the rng cursor is snapshot-safe.
- **`yieldCurveVol`** — Yield Curve Volatility · `Number` · default `0.01` · via ECONOMIC_REGIMES
  Annualized standard deviation (in rate units, e.g. 0.01 = 100 bps) of the stochastic level walk. Only used when Stochastic Yield Curve is on.

### Farm (1)

- **`farmDemoCropYear`** — Demo crop year · `Number` · default `2027` · range 1976…2027 · via SCENARIO (us-farm)
  Crop year of the US Farm demo. The demo farm, its season window and its dated records move to this year, so the Field P&L charts read that year's published prices; the demo's illustrative costs do not change. Ignored by a farm loaded from a file.

### FX (11)

- **`auForexBalanceElection`** — AU \$250k Forex Balance Election · `Boolean` · default `false` · sweep: opt · via US_AU_CROSS_BORDER
  The election in Subdiv 775-D ITAA 1997 for an Australian resident's foreign-currency transaction accounts. While their combined balance is at most the USD equivalent of A\$250,000 (at April's average rate before each 1 July), money leaving them books no forex gain or loss. Up to A\$500,000 is allowed for 15 days, twice a year. Going over the limit restarts the accounts' AUD cost at that day's rate (s775-260). Coming back under books the gain or loss built up while over, then restarts the cost (s775-255). The test runs in non-resident years too, since it reads balances, not residency. Covers checking accounts and each country's transaction account (design 147 phase 3).
- **`auForexMethod`** — AU Forex Method (USD cash) · `Enum` · default `fifo` · one of `fifo`, `weighted-average` · via US_AU_CROSS_BORDER
  The order in which an Australian resident's USD cash leaves its bank deposits for Div 775 ITAA 1997. Each withdrawal, conversion or payment out of a USD deposit is forex realisation event 2 (s775-45): the units withdrawn times the change in the AUD rate since they were deposited is ordinary income, or a deduction when the rate fell. FIFO is the Act's rule (s775-145(1)); weighted average is the written election ITAR 775-145.01 allows. Deposits are tracked from the plan start in any plan that is ever AU-resident (design 147).
- **`fxBasisMethod`** — §988 Lot Consumption Method · `Enum` · default `pro-rata` · one of `pro-rata`, `fifo` · via US_AU_CROSS_BORDER
  Reg. §1.988-2(a)(2)(iii)(B)(1) lets a taxpayer use "any reasonable method consistently applied … to all accounts" and names FIFO, LIFO and pro rata. Pro-rata is the default because it is exactly what a single fxBasisRate scalar implements. FIFO additionally supplies a HOLDING PERIOD, which the personal capital branch needs and pro-rata cannot supply — at the cost of publishing a lot array on every pool. The choice is locked at adoption and binds all future years (design 87 G6).
- **`fxEquityCorrelation`** — FX–Equity Correlation (annual) · `Number` · default `-0.54` · sweep: mc · conditional · via ECONOMIC_REGIMES
  Annual correlation between the year's move in the AUD price of a US dollar and the year's equity market shock, used when the FX process and stochastic equity returns are both on. Negative means the Australian dollar falls when world shares fall, which cushions an unhedged holder. The default is the 2004–2023 annual measurement on the model's own pair (design 120 §3.6, `npm run fx:equity-correlation`); 1984–2003 measured +0.16, so sweep it rather than trust one era. 0 leaves the FX path independent.
- **`fxLongRunRateUsdAud`** — Long-Run Exchange Rate USD→AUD · `Number` · default `1.38` · sweep: mc · via ECONOMIC_REGIMES
  The AUD price of a US dollar the rate settles at, in the plan's first-year prices. The rate starts at the Exchange Rate USD→AUD (today's rate) and moves toward this one at the FX Reversion Speed, half the gap in about six years at the default, under every FX process including NONE; any stochastic walk adds on top, and the purchasing-power-parity drift still scales the whole path. The default, 1.38, is the mean of J.P. Morgan (1.33, from its 0.70 US cents terminal forecast 10–15 years out) and BlackRock (1.43, implied by its 30-year US equity returns in AUD and USD), each backed out under this same path, so the parity drift is not counted twice. Blank keeps the rate at today's. Budgets and every base-year conversion stay at today's rate; Monte Carlo draws this value, not today's (design 141 §7).
- **`fxProcessModel`** — FX Rate Process · `Enum` · default `NONE` · one of `NONE`, `WHITE_NOISE`, `RANDOM_WALK`, `MEAN_REVERTING` · via ECONOMIC_REGIMES
  Time-varying FX model (design 47). NONE = flat (today). MEAN_REVERTING/RANDOM_WALK/WHITE_NOISE vary the rate over time via the seeded RNG.
- **`fxPurchasingPowerParity`** — FX Follows the Inflation Gap (PPP) · `Boolean` · default `true` · via ECONOMIC_REGIMES
  Moves the AUD price of a US dollar with the gap between AU and US prices since the plan started (relative purchasing-power parity, design 122): if AU prices rise 10% more than US prices, a dollar costs 10% more AUD. Any FX process then wanders around that level instead of a fixed one. History: 1972–1990 AU prices rose 1.67x relative to the US and the AUD fell 1.65x. Off pins the level, so an inflation gap becomes a real change in the cost of living abroad. Sampled each 1 July; equal inflation in both countries leaves the rate exactly where it was.
- **`fxReversionSpeed`** — FX Reversion Speed (per year) · `Number` · default `0.114` · sweep: mc · conditional · via ECONOMIC_REGIMES
  Mean-reversion speed toward the anchor for the MEAN_REVERTING model, and the speed the rate moves from today's toward the Long-Run Exchange Rate under any model — a half-life of about 6.1 years. Fitted to the observed TERM STRUCTURE of FX dispersion over the post-float window, not to the lag-1 autocorrelation: the lag-1 AR(1) estimate on the same data is 0.296, which reproduces 1-year moves and then flattens, understating 10-year dispersion by a third. Still the more window-sensitive of the two knobs (whole series 0.072, post-2000 0.104), so it is worth running as a sensitivity axis rather than trusted as a constant.
- **`fxVolatility`** — FX Volatility (annualized) · `Number` · default `0.1142` · sweep: mc · conditional · via ECONOMIC_REGIMES
  Annualized log-volatility of the FX rate when a process model is active. Default is calibrated from the published USD/AUD series over the post-float window 1984-01 onward (design 92 §8.1), not assumed — reproduce it with scripts/lab/calibrate-fx.mjs. The whole series and the post-2000 era give 0.111 and 0.120, so this is not sensitive to the window; the original 0.06 default was.
- **`hedgeCost`** — Hedge: Annual Cost · `Number` · default `0.00025` · via ECONOMIC_REGIMES
  Annual cost of rolling a currency hedge, as a fraction of the hedged value: 0.025%, the midpoint of the 0.02–0.03% quoted for major developed-market currencies. The fee gap between a hedged fund and its unhedged twin is not included, because no security in the model carries a fee.
- **`hedgeForeignCashRate`** — Hedge: Foreign Cash Rate · `Number` · default `0.03` · via ECONOMIC_REGIMES
  The foreign central-bank rate a currency-hedged fund pays away when the plan does not model that country's Prime (an AU-only plan has no US prime). A hedge earns the home policy rate less this one each year. Defaults to the US Prime default. Ignored where the foreign Prime is loaded.

### Income (3)

- **`primaryMonthlyWage`** — Monthly Salary · `Number` · default `10000` · sweep: mc+opt · via SCENARIO (us-single-homeowner)
  Gross monthly salary, paid in USD for work performed in the US. Every payroll contribution below is a fraction of this.
- **`primaryRetirementDate`** — Retirement Date · `Date` · default `2046-07-01` · sweep: opt · via SCENARIO (us-single-homeowner)
  Wages and every payroll contribution stop on this date.
- **`socialSecurityMonthly`** — Social Security (monthly) · `Number` · default `2800` · sweep: opt · via SCENARIO (us-single-homeowner)
  Monthly Social Security benefit, paid from the retirement date.

### Liquidity Pools (6)

- **`liquidityGraph`** — Liquidity Pools (graph) · `LiquidityGraph` · default — · conditional · via ECONOMIC_REGIMES
  The pool GRAPH: { pools: [...], flows: [...] } (design 97 Part II). A pool is a named node with `claims` of (account, sleeves), an optional `spendOrder` (its position on the draw walk), a `target` ({mode: YEARS_OF_SPEND|PERCENT|AMOUNT|REAL_AMOUNT, value}; REAL_AMOUNT is value in start-of-run money grown with the CPI of `priceIndex`, and with `after: [pools]` it holds whatever those pools do not, design 135), an optional `floor`, and a `capacity` rule (BALANCE, or OFFSET_CAP for an offset, whose ceiling is min(cash parked, loan owed) and falls on a schedule nobody authored). A flow is a directed edge {from, to} with a `trigger` (when the destination wants money), an `amount` (how far to fill it) and a `gate` (whether the SOURCE may be sold at all). `sourceDrawdownUnder` with `drawdownBasis: INDEX` — "only harvest while the source is within x of its peak, measured on its compounded RETURN so the household's own spending does not count as drawdown" — is the gate that measured best in decumulation (design 97 §20.14). On the default `BALANCE` basis the same clause cannot tell a falling market from the pool being spent down and latches shut after the first crash, so use BALANCE only for a pool that is accumulating. `highHalfLifeYears: h` on an INDEX drawdown clause measures against a high that halves every h completed years and is lifted back to the index whenever the index passes it, so a deep bust stops holding the gate shut after a few half-lives; blank is the all-time high. `sourceReturnOver: 0` is "only harvest after an up year" and `targetReturnUnder` is the same machinery pointing the other way, i.e. buy the dip. `targetCoverUnder: n` opens while the destination holds under n years of spending; put it on its own `anyOf` branch beside a drawdown clause so a deep bust cannot hold the gate shut while the reserve runs dry. When only that branch is open, the refill stops at n years, not the full target, and the source stays otherwise unsold. Measure it before relying on it: opening while the source is still deep below its high sells growth into the recovery the drawdown clause was waiting for, which can cost more than the empty reserve. `realYieldOver: r` opens while the market real yield (the nominal curve at `realYieldTenorYears` on `realYieldRateKey`, less expected inflation) is at least r; with `reopenBand: b`, once shut it reopens only at r + b (design 135). Clauses can be composed — `anyOf` / `allOf` / `not`, an array is an AND — and any of them can carry `sustainedYears: n`, which holds the gate shut until its condition has held n consecutive years; §20.13 measured that DURATION, not the threshold, as the lever. A clause can also carry an `id` (letters, digits, `_`, `-`), which is its ADDRESS: it changes nothing about the run and makes that one clause SEARCHABLE, generating the `gate.<id>.threshold` and `gate.<id>.dwell` levers the optimizer and the MC grid can sweep. Without one a clause is positional — the OR # renumbers on every edit — so it cannot be addressed and no axis for it exists. Ids are unique within a graph; the same id in two shapes is the same clause, and one sweep moves both. A CASH pool's target is only placed in accounts the pool claims; what they cannot hold is reported as unmet, never moved into a wrapper. By default the rebalancer tops a pool up to its target whether or not a flow says so; `refill: FLOWS` on the pool makes the graph's flows the only way in (issue #893). Trigger and amount are deliberately two numbers — an (s, S) band — so a refill does not fire every period. The graph COMPILES to the drawdown sequence, so it replaces `drawdownSequence` rather than sitting beside it (authoring both throws). Blank (the default) = no pools, byte-identical to before. In-portfolio refills are executed by the TARGET_ALLOCATION rebalancer, so select that strategy too unless every flow is cross-account.
- **`liquidityGraphEnabled`** — Liquidity Pools Enabled · `Boolean` · default `true` · conditional · via ECONOMIC_REGIMES
  The whole-graph OFF switch. Deselecting the LIQUIDITY_POOLS strategy stops only the refill flows — the graph still compiles to the drawdown sequence and still sizes the rebalancer, because those two read the graph directly and never look at the strategy list. Setting this false makes all three go dark at once: `resolveLiquidityGraph` returns null, so the spend order falls back to `drawdownPriority` (or to an authored `drawdownSequence`, which stops being a second authority once the graph is off) and every pool target, gate and capacity rule is inert. The graph is KEPT — this is how you run a pools-off control without deleting the structure and losing it. It still has to compile: the authoring UI reports a bad pool while the switch is off, so flipping it back on cannot surface an error you were never shown. Contrast `poolFlowsEnabled`, which turns off only the refill edges and leaves the pools, their sizing and the spend order live.
- **`liquidityGraphSchedule`** — Liquidity Pool Schedule · `LiquidityGraphSchedule` · default — · conditional · via ECONOMIC_REGIMES
  When each pool shape takes over: [{ year, shape }], the shape naming a key of Liquidity Pool Shapes (design 109), or null for the base Liquidity Pools (graph) — how a plan returns to it, and how the MPC Pool Shape lever saves a decision to stay on it. A step function — the row with the greatest year not after the current one governs, and BEFORE the first row the base Liquidity Pools (graph) governs, so adding a schedule never requires copying the existing graph into a shape. One row per year (two rows for one year is refused; only one shape can be active at a time). A row takes effect at the first period advance on or after 1 January of its year, which on a semi-annual cadence can be up to six months later — shapes govern DECISIONS, and decisions are taken at advances. A change moves no money by itself: the new shape's targets are honoured by the rebalancer and the flows at their own cadence, through their own gates. Pool identity across a change is the pool `id` — the same id continues and keeps its trailing high, a new id starts cold, a dropped id is retired. Blank (the default) = one graph for the whole run.
- **`liquidityShapes`** — Liquidity Pool Shapes · `LiquidityShapes` · default — · conditional · via ECONOMIC_REGIMES
  Named alternative pool GRAPHS, as { <shapeId>: { pools, flows } } — each one exactly the value Liquidity Pools (graph) takes, so a shape is not a new vocabulary, it is the existing one given a name (design 109). A shape is the WHOLE graph, not one pool's settings: flows name pools, remainder targets name pools and cycle detection is a property of the whole edge set, so a per-pool timeline would let a composition that validates in 2030 and 2040 be invalid in 2035. Every shape is compiled and validated at LOAD, beside the base graph, so a shape that takes effect in twenty years fails now rather than mid-run. Selected by Liquidity Pool Schedule; a shape no row selects warns and governs nothing. A shape may instead INHERIT (design 114): { extends: 'base' | '<shapeId>', pools, flows, remove: { pools: [ids], flows: [ids] } } stores only what differs — a pool or flow whose id the parent has REPLACES that item whole, a new id is added, and remove drops the parent's. Parents may chain; a cycle is refused. Every inheriting shape is expanded into the whole graph it means before anything validates, scales or searches it, so the whole-graph rule still holds and an edit to the parent reaches every shape that did not override it. 'base' is reserved as a shape id. Blank (the default) = one graph for the whole run, byte-identical to before.
- **`liquidityTargetSchedule`** — Liquidity Pool Target Schedule · `LiquidityTargetSchedule` · default — · conditional · via ECONOMIC_REGIMES
  Dated changes to a pool's SIZE: [{ year, pool, scale }]. From 1 January of `year` the pool holds `scale` × the target its graph authors, until the next row for that pool. The factor is always relative to the authored target, never to an earlier row: 1.5 then 1.2 means 1.2 × authored. It is a factor rather than a figure so it works for every target mode and keeps the difference between shapes: a pool authored at 2 years in one shape and 4 in another holds 3 and 6 at 1.5. A row is about the POOL, not a shape, so it carries across a later shape switch; while the shape in force has no pool of that id the row does nothing, and it applies again if a later shape brings the id back. A factor that takes a PERCENT target past 1.0 is refused when the plan loads, naming the row. Rows the MPC cockpit writes carry `by` (the session), which changes nothing about the run. Multiplies with the searchable pool.<id>.targetScale axis. Blank (the default) = the authored targets for the whole run.
- **`poolFlowsEnabled`** — Pool Refill Flows Enabled · `Boolean` · default `true` · conditional · via ECONOMIC_REGIMES
  Authors the graph's TOPOLOGY without its BEHAVIOUR: pools, targets, capacity and the spend order stay live, refill flows do not fire. This is the arm-vs-control switch a study of the refill rule needs — the alternative is deleting the flows in one arm, which also changes the pool sizing and makes the two arms differ in two ways at once.

### Market Rates (25)

- **`auEquityDividendYield`** — AU Equity Dividend Yield · `Number` · default `0.0343` · sweep: mc · via ECONOMIC_REGIMES
  The part of the AU Equity total return paid as dividends. Changes how the return is TAXED, not its size: a taxable account pays it out as a dividend and grows by the rest. A security or lot that names its own yield overrides this.
- **`auEquityGrowthRate`** — AU Equity Total Return (near term) · `Number` · default `0.067` · sweep: mc · via ECONOMIC_REGIMES
  Expected annual TOTAL return of the AU Equity market over the near term (the first Near-Term Horizon years) — price growth plus dividends. The default is the forecasters' 10-year figure. Every equity holding tracking this market earns it, in any account: a taxable account grows by this minus the dividend yield and pays the yield out as a dividend; a retirement account or super grows by the whole of it. After the horizon the market moves to AU Equity Total Return (long run), if one is set.
- **`auEquityLongRunReturn`** — AU Equity Total Return (long run) · `Number` · default — · sweep: mc · via ECONOMIC_REGIMES
  Expected annual TOTAL return of the AU Equity market after the near term (design 141). The market glides from the near-term value to this one across Anchor Glide Years, centred on the Near-Term Horizon. Blank (default) is the near-term return unchanged: the forecasters see no change for this market after the first decade. Setting it replaces that. Source it from the forecasters' long horizons: the rate years 11–30 imply, given a 10-year and a 30-year figure, is ((1 + r30)^30 / (1 + r10)^10)^(1/20) − 1.
- **`auFixedIncomeStartRate`** — AU Fixed Income Rate (today) · `Number` · default `0.0459` · via ECONOMIC_REGIMES
  The AU fixed-income level (the 5-year point of the yield curve) when the plan starts. It moves toward the long-run level, auFixedIncomeInterestRate, closing about a quarter of the remaining gap each year at the default Yield Curve Reversion Speed (e^(−0.3) ≈ 0.74 of the gap remains after a year). The default is today's rate, the AU 5-year government bond, 2 Dec 2026; blank starts at the long-run level. Monte Carlo never draws it: a draw on the long-run level moves where the rate settles, and the start stays where today is (design 141 §5).
- **`auInflationStartRate`** — AU Inflation Rate (today) · `Number` · default `0.039` · via ECONOMIC_REGIMES
  AU inflation when the plan starts. It moves toward the plan's long-run AU inflation rate at the inflation process's own speeds: a fast part for the country and a slow part shared by both countries, so about half the gap is left after three years and a sixth after ten at the defaults. Expenses, wages, tax brackets and TIPS follow it. The stochastic inflation path adds on top; the prime rate's inflation response and the equity pass-through do not see it. The default is today's rate, AU CPI, the year to the September 2026 quarter; blank starts at the long-run rate. Monte Carlo never draws it (design 141 §6).
- **`auPrimeStartRate`** — AU Prime Rate (today) · `Number` · default `0.0485` · via ECONOMIC_REGIMES
  The AU policy rate when the plan starts; Prime-linked cash accounts and variable loans follow it. It moves toward the long-run level, auPrimeRate, closing about a quarter of the remaining gap each year at the default Yield Curve Reversion Speed (e^(−0.3) ≈ 0.74 of the gap remains after a year). The default is today's rate, the RBA cash rate target, set 4 Nov 2026; blank starts at the long-run level. Monte Carlo never draws it: a draw on the long-run level moves where the rate settles, and the start stays where today is (design 141 §5).
- **`equityAnchorGlideYears`** — Equity Anchor Glide Years · `Number` · default `4` · via ECONOMIC_REGIMES
  Over how many years each market moves from its near-term return to its long-run return, centred on the Near-Term Horizon so there is no jump. With 10 and 4, the move runs from 8 to 12 years into the plan, and the near-term return still carries 10 years of weight in total. 0 switches in a single year.
- **`equityAnchorNearShare`** — Equity Return Shift — Near-Term Share · `Number` · default `0.6666666666666666` · via ECONOMIC_REGIMES
  How much of the Equity Return Shift applies to the near-term return, from 0 to 1; the long-run return always takes all of it (design 141 §4.4). The shift stands for not knowing the true expected return. The near term is pinned down by today's yields and valuations, and the long run is not, so the near term takes less of it: 2/3 by default (design 141 Q1). 1 shifts the whole run by the same amount, as before design 141.
- **`equityAnchorShift`** — Equity Return Shift (all markets) · `Number` · default `0` · sweep: mc · via ECONOMIC_REGIMES
  Added to every equity market's total return at once — one systematic draw, so the markets rise and fall together rather than cancelling out. Monte Carlo samples it; leave it at 0 for a single run. Reaches every holding that tracks a market; not an authored appreciation schedule, and not gold, bonds or cash. When a market has a long-run return, the shift applies in full to the long-run value and in part to the near-term one (Equity Return Shift — Near-Term Share).
- **`equityEarningsCadence`** — Equity Earnings Cadence · `Enum` · default `MONTHLY` · one of `ANNUAL`, `MONTHLY` · via ECONOMIC_REGIMES
  How often equity, gold and super holdings are credited with their return. Annual credits the whole year on the balance held on 31 December, so money that arrived in November earns a full year and money spent in June earns nothing for the months it was invested. Monthly credits each month-end at the rate that compounds to the same annual return, pays dividends each quarter-end, and lets prices move during the year. Bond accretion (TIPS indexation and OID) follows the same cadence, so a bond bought in July accretes six months of the year, not twelve. The year's return is still decided once a year. Annual reproduces runs made before design 127.
- **`equityNearTermBasis`** — Equity Near-Term Basis · `Enum` · default `FORECAST` · one of `FORECAST`, `VALUATION` · sweep: mc · via ECONOMIC_REGIMES
  Where the near-term equity returns come from (design 141 §4.3). Forecast (default) uses the market totals as entered: the forecasters' 10-year figures. Valuation replaces the US near-term return with what the historical record gives at the starting CAPE: the S&P 500's real return over the next 10 years, fitted on ln CAPE over the starts 1881–2016 (R² 0.25), made nominal at the plan's US inflation. The other markets move by the same gap scaled by their beta to the US market (Equity Return Betas), because the evidence is a US series. The forecasters, notably Vanguard, hold that valuations predict poorly over ten years, and the fit leaves most of the variation unexplained, so it is a second view to compare with, not a better forecast. Long-run returns are the same under both. Sweep it as a Monte Carlo grid axis to see both side by side.
- **`equityNearTermYears`** — Equity Near-Term Horizon (years) · `Number` · default `10` · via ECONOMIC_REGIMES
  How many years the near-term equity returns cover before the long-run returns take over: the forecasts' own horizon, 10 years (design 141 §4.1). Year 1 is the calendar year the plan starts in. Only matters when a market has a long-run return or the Valuation basis is chosen.
- **`equityStartingCape`** — Equity Starting CAPE · `Number` · default — · conditional · via ECONOMIC_REGIMES
  The S&P 500's cyclically adjusted P/E (Shiller's CAPE) when the plan starts, for the Valuation basis. Blank (default) uses Shiller's latest published figure, 38.3 (2026-12). Set it for a plan that starts at a different time.
- **`intlExAuEquityDividendYield`** — International ex-AU Equity Dividend Yield · `Number` · default `0.0147` · sweep: mc · via ECONOMIC_REGIMES
  The part of the International ex-AU Equity total return paid as dividends. Changes how the return is TAXED, not its size: a taxable account pays it out as a dividend and grows by the rest. A security or lot that names its own yield overrides this.
- **`intlExAuEquityGrowthRate`** — International ex-AU Equity Total Return (near term) · `Number` · default `0.079` · sweep: mc · via ECONOMIC_REGIMES
  Expected annual TOTAL return of the International ex-AU Equity market over the near term (the first Near-Term Horizon years) — price growth plus dividends. The default is the forecasters' 10-year figure. Every equity holding tracking this market earns it, in any account: a taxable account grows by this minus the dividend yield and pays the yield out as a dividend; a retirement account or super grows by the whole of it. After the horizon the market moves to International ex-AU Equity Total Return (long run), if one is set.
- **`intlExAuEquityLongRunReturn`** — International ex-AU Equity Total Return (long run) · `Number` · default — · sweep: mc · via ECONOMIC_REGIMES
  Expected annual TOTAL return of the International ex-AU Equity market after the near term (design 141). The market glides from the near-term value to this one across Anchor Glide Years, centred on the Near-Term Horizon. Blank (default) is the near-term return minus 0.3 points: the change the forecasters see after the first decade. Setting it replaces that. Source it from the forecasters' long horizons: the rate years 11–30 imply, given a 10-year and a 30-year figure, is ((1 + r30)^30 / (1 + r10)^10)^(1/20) − 1.
- **`intlExUsEquityDividendYield`** — International ex-US Equity Dividend Yield · `Number` · default `0.0253` · sweep: mc · via ECONOMIC_REGIMES
  The part of the International ex-US Equity total return paid as dividends. Changes how the return is TAXED, not its size: a taxable account pays it out as a dividend and grows by the rest. A security or lot that names its own yield overrides this.
- **`intlExUsEquityGrowthRate`** — International ex-US Equity Total Return (near term) · `Number` · default `0.072` · sweep: mc · via ECONOMIC_REGIMES
  Expected annual TOTAL return of the International ex-US Equity market over the near term (the first Near-Term Horizon years) — price growth plus dividends. The default is the forecasters' 10-year figure. Every equity holding tracking this market earns it, in any account: a taxable account grows by this minus the dividend yield and pays the yield out as a dividend; a retirement account or super grows by the whole of it. After the horizon the market moves to International ex-US Equity Total Return (long run), if one is set.
- **`intlExUsEquityLongRunReturn`** — International ex-US Equity Total Return (long run) · `Number` · default — · sweep: mc · via ECONOMIC_REGIMES
  Expected annual TOTAL return of the International ex-US Equity market after the near term (design 141). The market glides from the near-term value to this one across Anchor Glide Years, centred on the Near-Term Horizon. Blank (default) is the near-term return plus 1.3 points: the change the forecasters see after the first decade. Setting it replaces that. Source it from the forecasters' long horizons: the rate years 11–30 imply, given a 10-year and a 30-year figure, is ((1 + r30)^30 / (1 + r10)^10)^(1/20) − 1.
- **`usEquityDividendYield`** — US Equity Dividend Yield · `Number` · default `0.011` · sweep: mc · via ECONOMIC_REGIMES
  The part of the US Equity total return paid as dividends. Changes how the return is TAXED, not its size: a taxable account pays it out as a dividend and grows by the rest. A security or lot that names its own yield overrides this.
- **`usEquityGrowthRate`** — US Equity Total Return (near term) · `Number` · default `0.072` · sweep: mc · via ECONOMIC_REGIMES
  Expected annual TOTAL return of the US Equity market over the near term (the first Near-Term Horizon years) — price growth plus dividends. The default is the forecasters' 10-year figure. Every equity holding tracking this market earns it, in any account: a taxable account grows by this minus the dividend yield and pays the yield out as a dividend; a retirement account or super grows by the whole of it. After the horizon the market moves to US Equity Total Return (long run), if one is set.
- **`usEquityLongRunReturn`** — US Equity Total Return (long run) · `Number` · default — · sweep: mc · via ECONOMIC_REGIMES
  Expected annual TOTAL return of the US Equity market after the near term (design 141). The market glides from the near-term value to this one across Anchor Glide Years, centred on the Near-Term Horizon. Blank (default) is the near-term return minus 0.4 points: the change the forecasters see after the first decade. Setting it replaces that. Source it from the forecasters' long horizons: the rate years 11–30 imply, given a 10-year and a 30-year figure, is ((1 + r30)^30 / (1 + r10)^10)^(1/20) − 1.
- **`usFixedIncomeStartRate`** — US Fixed Income Rate (today) · `Number` · default `0.0492` · via ECONOMIC_REGIMES
  The US fixed-income level (the 5-year point of the yield curve) when the plan starts. It moves toward the long-run level, fixedIncomeInterestRate, closing about a quarter of the remaining gap each year at the default Yield Curve Reversion Speed (e^(−0.3) ≈ 0.74 of the gap remains after a year). The default is today's rate, the US 5-year Treasury, 3 Dec 2026; blank starts at the long-run level. Monte Carlo never draws it: a draw on the long-run level moves where the rate settles, and the start stays where today is (design 141 §5).
- **`usInflationStartRate`** — US Inflation Rate (today) · `Number` · default `0.0374` · via ECONOMIC_REGIMES
  US inflation when the plan starts. It moves toward the plan's long-run US inflation rate at the inflation process's own speeds: a fast part for the country and a slow part shared by both countries, so about half the gap is left after three years and a sixth after ten at the defaults. Expenses, wages, tax brackets and TIPS follow it. The stochastic inflation path adds on top; the prime rate's inflation response and the equity pass-through do not see it. The default is today's rate, US CPI-U, the 12 months to September 2026; blank starts at the long-run rate. Monte Carlo never draws it (design 141 §6).
- **`usPrimeStartRate`** — US Prime Rate (today) · `Number` · default `0.03875` · via ECONOMIC_REGIMES
  The US policy rate when the plan starts; Prime-linked cash accounts and variable loans follow it. It moves toward the long-run level, usPrimeRate, closing about a quarter of the remaining gap each year at the default Yield Curve Reversion Speed (e^(−0.3) ≈ 0.74 of the gap remains after a year). The default is today's rate, the middle of the Fed funds target range, 3.75–4.00%, 6 Dec 2026; blank starts at the long-run level. Monte Carlo never draws it: a draw on the long-run level moves where the rate settles, and the start stays where today is (design 141 §5).

### Mortality (5)

- **`lateLifeCareFactor`** — Late-Life Care Factor · `Number` · default `2` · via US_RETIREMENT
  Multiplier applied to all monthly expenses during the late-life care window
- **`lateLifeCareMonths`** — Late-Life Care Window (months) · `Number` · default `0` · via US_RETIREMENT
  Number of months before death to apply the late-life care expense multiplier; 0 = disabled
- **`mortalityEnabled`** — Mortality Enabled · `Boolean` · default `true` · via US_RETIREMENT
  If true, PERSON_DIED events are scheduled and processed; disable to run to simEnd regardless of lifespan
- **`survivorDiscretionaryMultiplier`** — Survivor Discretionary Multiplier · `Number` · default `0.5` · via US_RETIREMENT
  Fraction of discretionary expenses retained after a spouse dies (default 0.50)
- **`survivorEssentialMultiplier`** — Survivor Essential Multiplier · `Number` · default `0.85` · via US_RETIREMENT
  Fraction of essential expenses retained after a spouse dies (default 0.85)

### MPC Runs (3)

- **`mpcActiveRun`** — Active MPC Run · `MpcRunSelect` · default — · via US_RETIREMENT
  Which recorded run governs this plan — a key of Recorded MPC Runs, or blank for none (design 81 §4). This is the "use optimized parameters" switch: select a run and the simulation plays the decisions the controller committed, as the clock reaches each one. Because it is a SCALAR it is also an axis — a decision graph point over this param ranks recorded plans against each other under Monte Carlo, and the optimizer can search over it as an ENUM. A selection naming an entry the bag does not have warns and runs the base plan rather than failing silently.
- **`mpcRunEnabled`** — MPC Run Enabled · `Boolean` · default `true` · conditional · via US_RETIREMENT
  The OFF switch that KEEPS the selection (design 81 §8), mirroring Liquidity Pools Enabled. False makes the active run inert without forgetting which run you were on — toggling a plan on and off against its own base is the most common thing anyone does with a recorded run, and clearing Active MPC Run to do it loses the selection every time.
- **`mpcRuns`** — Recorded MPC Runs · `MpcRuns` · default — · via US_RETIREMENT
  Recorded closed-loop controller runs, as { <runId>: { source, decisions } } (design 81). A run is the dated list of decisions the MPC cockpit actually committed: `decisions` is a flat table of { date, lever, key, value } — one row per decision variable per epoch — and `source` is its provenance (when it was recorded, the goal, the levers, the solver and budget, the epoch count, and `derivedFrom` when it was re-solved from another run). Storing the run instead of collapsing it into age bands is the whole point: design 80 measured that every faithful bake of a SOLVENT run produced an INSOLVENT scenario, because a die-with-zero plan has no margin for an epsilon. A run stores no param paths — each lever applies its own value through its own hook, keyed by age or year — so editing the band table or the conversion schedule cannot silently re-point a recorded decision. Rows take effect at the first period advance on or after their date. The bag is inert on its own: nothing plays until Active MPC Run selects one, so a scenario can carry ten runs and play none. Blank (the default) = no recorded runs, byte-identical to before.

### Optimization (7)

- **`afterTaxCapGainsRate`** — After-Tax Cap-Gains Rate · `Number` · default `0.15` · via SCENARIO
  Assumed effective long-term capital-gains rate on unrealized brokerage gains (after-tax net-worth metric, design 40).
- **`afterTaxOrdinaryRate`** — After-Tax Ordinary Rate (US) · `Number` · default `0.22` · via SCENARIO
  Assumed effective ordinary-income rate to liquidate a US pre-tax IRA/401(k) dollar (after-tax net-worth metric, design 40).
- **`afterTaxOrdinaryRateAu`** — After-Tax Ordinary Rate (AU/super) · `Number` · default `0.15` · via SCENARIO
  Assumed effective rate to liquidate an AU pre-tax / superannuation dollar (after-tax net-worth metric, design 40).
- **`afterTaxRateMethod`** — After-Tax Rate Method · `Enum` · default `configured` · one of `configured`, `liquidation` · via SCENARIO
  How the after-tax metrics price the embedded liquidation tax: "configured" uses fixed effective rates; "liquidation" stacks the balance through the real tax engine for an effective rate (design 40 Phase 3, US accounts).
- **`assumedGainFraction`** — Assumed Gain Fraction · `Number` · default `0.5` · via SCENARIO
  Fraction of a taxable balance treated as unrealized gain when per-lot cost basis is unavailable (after-tax net-worth metric, design 40).
- **`terminalWealthTarget`** — Terminal Wealth Target (today's USD) · `Number` · default `0` · via SCENARIO
  Net worth to land on at the end of plan ("die with zero, or with \$XX"), in REAL base-year (today's) dollars. The Die With Target objective deflates the nominal terminal wealth by accumulated inflation before comparing, so this matches the real consumption it trades against.
- **`terminalWealthTargetPenalty`** — Terminal Wealth Penalty (λ) · `Number` · default `10` · via SCENARIO
  Penalty weight on missing the terminal wealth target; larger makes the target binding (Die With Target objective).

### Roth Conversion (8)

- **`rothConversionEnabled`** — Roth Conversion Enabled · `Boolean` · default `false` · via US_ROTH_CONVERSION
  Enable bracket-fill Roth conversion policy
- **`rothConversionEndYear`** — Roth Conversion End Year · `Number` · default — · sweep: opt · via US_ROTH_CONVERSION
  Last year to convert; null = the year before the primary person's RMDs start (age 73, or 75 if born in 1960 or later)
  *Not read: the Roth Conversion Schedule is non-empty and in REPLACE mode, so it decides every year. Empty the schedule or switch its mode to OVERLAY to use this.*
- **`rothConversionLtcgAware`** — Roth Conversion Gain-Aware · `Boolean` · default `false` · via US_ROTH_CONVERSION
  Also cap each year's conversion so ordinary income plus the year's realised long-term gains stays inside the 0% capital-gains band. Ordinary income stacks under gains, so converting while gains sit in that band pushes them to 15% and a 10% conversion costs about 25%. A year with large gains then converts less or nothing
- **`rothConversionMaxBracket`** — Roth Conversion Max Bracket Rate · `Number` · default `0.22` · sweep: opt · via US_ROTH_CONVERSION
  Fill ordinary income up to top of this marginal bracket
  *Not read: the Roth Conversion Schedule is non-empty and in REPLACE mode, so it decides every year. Empty the schedule or switch its mode to OVERLAY to use this.*
- **`rothConversionOwner`** — Roth Conversion Owner · `Enum` · default `primary` · one of `primary`, `spouse`, `both` · via US_ROTH_CONVERSION
  Whose IRA to convert: 'primary', 'spouse', or 'both'
- **`rothConversionSchedule`** — Roth Conversion Schedule (per-year income targets) · `RothScheduleList` · default `` · via US_ROTH_CONVERSION
  Per-year income-fill schedule [{ year, incomeTarget }] for the closed-loop controller (design 39 §12). incomeTarget is real base-year (2025) USD, compounded by inflation to the year's nominal ordinary-income ceiling. Years absent = not converted (skip-years), unless Roth Conversion Schedule Mode is OVERLAY. Legacy { year, bracketCeiling } (statutory rate) entries are still accepted. Empty = use the start/end/maxBracket window.
- **`rothConversionScheduleMode`** — Roth Conversion Schedule Mode · `Enum` · default `REPLACE` · one of `REPLACE`, `OVERLAY` · via US_ROTH_CONVERSION
  How a non-empty Roth Conversion Schedule combines with the start/end/maxBracket window. REPLACE: the schedule is the whole plan, and a year it does not list is not converted. OVERLAY: the window converts every year in it, a schedule row overrides its own year, and a row with incomeTarget 0 skips that year. The MPC cockpit switches a window-form plan to OVERLAY when it first saves a Roth decision, so the years it never decided keep converting.
- **`rothConversionStartYear`** — Roth Conversion Start Year · `Number` · default — · sweep: opt · via US_ROTH_CONVERSION
  First year to convert; null = primary person's retirement year
  *Not read: the Roth Conversion Schedule is non-empty and in REPLACE mode, so it decides every year. Empty the schedule or switch its mode to OVERLAY to use this.*

### Spending (57)

- **`ageBandDeclineRate`** — Age-Band Decline Rate · `Number` · default — · sweep: mc+opt · conditional · via US_RETIREMENT
  Convenience: a single real %/yr decline anchored at the primary person's retirement age. When set, overrides Spending Age Bands with a synthesized one-band glide (e.g. -0.01 = Blanchett's ~1%/yr smile)
- **`ageBandSpendingSlice`** — Age-Band Spending Slice · `Enum` · default `discretionary` · one of `discretionary`, `both` · sweep: opt · conditional · via US_RETIREMENT
  Which expense slice the age factor bends: 'discretionary' (default) or 'both'
- **`amortizeRealRate`** — Amortized Real Return · `Number` · default `0.03` · sweep: opt · conditional · via US_RETIREMENT
  Real return the AMORTIZED rule assumes when it sizes each year's spend to run the portfolio plus remaining Social Security to zero at the plan end (0.03 = 3%). Higher spends more early.
- **`amortizeSmoothing`** — Amortized Smoothing · `Number` · default `0` · sweep: opt · conditional · via US_RETIREMENT
  Weight the AMORTIZED rule keeps on last period's spend, 0 to 0.99 (0 = follow the portfolio fully; 0.5 = move halfway to the new level each check). Never takes spending below the essential slice.
- **`crossBorderDrawdown`** — Cross-Border Drawdown · `Enum` · default `AUTO` · one of `AUTO`, `LOCAL_FIRST`, `GLOBAL` · sweep: opt · via SCENARIO
  How the non-residence country's accounts are ordered for drawdown. AUTO follows the strategy (TAX_EFFICIENT is global, others residence-first). LOCAL_FIRST drains the current residence country first. GLOBAL lets both countries' accounts compete in one drawdownPriority order — pair with CUSTOM to force a hand-authored cross-border order.
- **`crraGamma`** — CRRA Risk Aversion (γ) · `Number` · default `1.5` · via US_RETIREMENT
  Relative risk aversion for the CRRA consumption-utility accumulator (design 39 §4). γ=1 ⇒ log utility; higher γ ⇒ stronger preference for smooth real spending.
- **`customDrawdownStrategies`** — Custom Drawdown Strategies · `DrawdownStrategyList` · default `` · one of `us-savings`, `au-savings`, `fixed-income`, `us-stock`, `ira`, `k401`, `roth-ira`, `au-fixed-income`, `au-stock`, `super` · via SCENARIO
  Define named by-role drawdown orderings, then select one above or sweep them in Optimize
- **`discretionarySharePct`** — Discretionary Share · `Number` · default `0.3` · sweep: opt · via US_RETIREMENT
  Fraction of monthly expenses treated as discretionary (0.30 = 30%)
- **`drawdownLotStrategy`** — Drawdown Lot Strategy · `Enum` · default `FIFO` · one of `FIFO`, `HIFO`, `LOSS_FIRST`, `SPECIFIC`, `LADDER` · sweep: opt · via SCENARIO
  Which lots within a sleeve to sell for a spending debit. FIFO sells oldest first (maximizes AU 12-month CGT-discount eligibility). HIFO sells highest-cost-basis first (least realized gain per dollar). LOSS_FIRST realizes losing lots first (banks losses). SPECIFIC sells the least TAXED gain per dollar: like HIFO, but a long-term gain counts half a short-term one, so a lot bought months ago is kept unless its gain is far smaller; losses go first. LADDER draws a bond ladder the natural way — liquid cash first, then the nearest-maturity rung (≈ par, least mark-to-market deviation), sparing funds/equity (design 66 §G8).
- **`drawdownOwnerOrdering`** — Drawdown Owner Ordering · `Enum` · default `PRIMARY_FIRST` · one of `PRIMARY_FIRST`, `SPOUSE_FIRST`, `POOLED` · via SCENARIO
  How accounts owned by different people are ordered within a drawdown strategy. PRIMARY_FIRST: drain the primary's accounts entirely before the spouse's. SPOUSE_FIRST: the reverse. POOLED: same-role accounts across owners share one priority tier (e.g. both Roths drawn together in the strategy's role order).
- **`drawdownRebalanceWeight`** — Drawdown Rebalance Coupling · `Number` · default `0` · range 0…3 · sweep: opt · conditional · via SCENARIO
  How strongly a spending drawdown is biased toward selling the over-weight asset class (per the design-61 target) so the sale also rebalances. 0 disables the coupling; higher values let mix-correction override the tax-cost sleeve order. Only meaningful with a TARGET_ALLOCATION strategy active.
- **`drawdownSecurityOrder`** — Drawdown Security Order · `EnumMulti` · default `` · via SCENARIO
  Which SECURITIES to raise cash out of first, in order, before the ones not listed. Neither a class question nor a lot question: "sell the employer stock before the index fund" is a statement about which INSTRUMENT to sell, and it only became expressible once a position names one. An order, not a filter — once the listed securities are exhausted the draw carries on through the rest, exactly as the sleeve order does with an absent class. Empty = no security bias (the default).
- **`drawdownSequence`** — Drawdown Sequence (pools) · `DrawdownSequence` · default — · via SCENARIO
  ORDERED list of pools to draw spending from, e.g. [{"key":"auSavingsAccount"},{"key":"brokerageAccount","sleeves":["BOND"]},{"key":"auOffsetAccount"},{"key":"brokerageAccount","sleeves":["EQUITY","GOLD"]}]. Each entry is an account, optionally narrowed to allocation sleeves; an account may appear more than once with disjoint sleeves. This is the only way to say "after bonds, before equity": account priority and within-account sleeve order are two separate orderings and that policy lives between them. Accounts not listed follow the sequence in their ordinary drawdownPriority order. Blank (the default) = drawdownPriority alone, byte-identical to before. Sleeves apply only to a BROKERAGE account (the only draw that runs through the holdings primitive).
- **`drawdownSleeveOrder`** — Drawdown Sleeve Order · `Enum` · default `FIFO` · one of `FIFO`, `TAX_COST`, `PRESERVE_GROWTH`, `WEIGHTED` · sweep: opt · via SCENARIO
  Which asset class (sleeve) to sell first when raising cash for spending. FIFO ignores allocation (historic behavior). TAX_COST sells least-taxed first (CASH→BOND→EQUITY→GOLD). PRESERVE_GROWTH sells the safe sleeves first and lets equity compound (CASH→BOND→GOLD→EQUITY). WEIGHTED sorts sleeves by the per-class sleeveWeight params (optimizable).
- **`drawdownStrategy`** — Drawdown Strategy · `Enum` · default `TAXABLE_FIRST` · one of `TAXABLE_FIRST`, `TAX_DEFERRED_FIRST`, `ROTH_FIRST`, `PROPORTIONAL`, `TAX_EFFICIENT`, `WEIGHTED`, `CUSTOM` · sweep: opt · via SCENARIO
  Order accounts are liquidated to cover spending shortfalls
- **`drawdownWeight::au-fixed-income`** — Drawdown Weight — AU Fixed Income · `Number` · default `0.3333` · range 0…1 · sweep: opt · conditional · via SCENARIO
  Drawdown weight for AU Fixed Income accounts (0–1; lower = drawn earlier). Active only when Drawdown Strategy is WEIGHTED; the draw order is the ascending sort of all role weights. Same-role siblings share this weight (one tier).
- **`drawdownWeight::au-stock`** — Drawdown Weight — AU Stock · `Number` · default `0.4444` · range 0…1 · sweep: opt · conditional · via SCENARIO
  Drawdown weight for AU Stock accounts (0–1; lower = drawn earlier). Active only when Drawdown Strategy is WEIGHTED; the draw order is the ascending sort of all role weights. Same-role siblings share this weight (one tier).
- **`drawdownWeight::fixed-income`** — Drawdown Weight — US Fixed Income · `Number` · default `0.1111` · range 0…1 · sweep: opt · conditional · via SCENARIO
  Drawdown weight for US Fixed Income accounts (0–1; lower = drawn earlier). Active only when Drawdown Strategy is WEIGHTED; the draw order is the ascending sort of all role weights. Same-role siblings share this weight (one tier).
- **`drawdownWeight::ira`** — Drawdown Weight — Traditional IRA · `Number` · default `0.5556` · range 0…1 · sweep: opt · conditional · via SCENARIO
  Drawdown weight for Traditional IRA accounts (0–1; lower = drawn earlier). Active only when Drawdown Strategy is WEIGHTED; the draw order is the ascending sort of all role weights. Same-role siblings share this weight (one tier).
- **`drawdownWeight::k401`** — Drawdown Weight — 401(k) · `Number` · default `0.6667` · range 0…1 · sweep: opt · conditional · via SCENARIO
  Drawdown weight for 401(k) accounts (0–1; lower = drawn earlier). Active only when Drawdown Strategy is WEIGHTED; the draw order is the ascending sort of all role weights. Same-role siblings share this weight (one tier).
- **`drawdownWeight::roth-ira`** — Drawdown Weight — Roth IRA · `Number` · default `0.8889` · range 0…1 · sweep: opt · conditional · via SCENARIO
  Drawdown weight for Roth IRA accounts (0–1; lower = drawn earlier). Active only when Drawdown Strategy is WEIGHTED; the draw order is the ascending sort of all role weights. Same-role siblings share this weight (one tier).
- **`drawdownWeight::super`** — Drawdown Weight — Superannuation · `Number` · default `0.7778` · range 0…1 · sweep: opt · conditional · via SCENARIO
  Drawdown weight for Superannuation accounts (0–1; lower = drawn earlier). Active only when Drawdown Strategy is WEIGHTED; the draw order is the ascending sort of all role weights. Same-role siblings share this weight (one tier).
- **`drawdownWeight::us-stock`** — Drawdown Weight — US Stock · `Number` · default `0.2222` · range 0…1 · sweep: opt · conditional · via SCENARIO
  Drawdown weight for US Stock accounts (0–1; lower = drawn earlier). Active only when Drawdown Strategy is WEIGHTED; the draw order is the ascending sort of all role weights. Same-role siblings share this weight (one tier).
- **`expenseEvents`** — One-Off Expense Events · `ExpenseEventList` · default `` · conditional · via US_RETIREMENT
  List of dated one-off expenses: [{ date, amount, currency, category, fundFrom, personId, propertyKey, capitalize }]. `currency` defaults to the linked property's, else the household expense currency — set it explicitly for a cost that is genuinely denominated in one currency (design 86 §8). `fundFrom` is a state key debited DIRECTLY, taking only what is above that account's minimumBalance, with any remainder falling through to the residence-appropriate savings account; omit it for the residency default. It is the way to draw an out-of-queue account such as an offset WITHOUT giving that account a drawdownPriority, which would drain it against all spending. An investment account (brokerage, IRA, 401(k), Roth, super) is SOLD rather than debited: its lots are sold into the residence-appropriate savings account (else the other country's), realising and taxing any gain as a spending draw would, and the expense is paid from there. `propertyKey` + `capitalize` (0-1) add that fraction of the cost to the property's capitalizedImprovements, reducing the eventual capital gain the way capitalizeRepairs does.
- **`guardrailBaseCurrency`** — Guardrail Base Currency · `Text` · default `USD` · conditional · via US_RETIREMENT
  Currency the Guardrail reports its baseline portfolio value in. The withdrawal rate itself does not depend on it: the portfolio is converted into the units the monthly expense figure is paid in
- **`guardrailCutPct`** — Guardrail Cut % · `Number` · default `0.1` · sweep: opt · conditional · via US_RETIREMENT
  Fraction of discretionary spending to cut when the cut threshold is breached (0.10 = 10%)
- **`guardrailCutThreshold`** — Guardrail Cut Threshold · `Number` · default `0.2` · sweep: opt · conditional · via US_RETIREMENT
  Withdrawal rate fraction above initial that triggers a spending cut (0.20 = 20%)
- **`guardrailRaisePct`** — Guardrail Raise % · `Number` · default `0.1` · sweep: opt · conditional · via US_RETIREMENT
  Fraction to raise discretionary spending when the raise threshold is breached (0.10 = 10%)
- **`guardrailRaiseThreshold`** — Guardrail Raise Threshold · `Number` · default `0.2` · sweep: opt · conditional · via US_RETIREMENT
  Withdrawal rate fraction below initial that triggers a spending raise (0.20 = 20%)
- **`inflationAdjust`** — Inflation-Adjust Expenses · `Boolean` · default `true` · sweep: opt · via US_RETIREMENT
  If true, monthly expenses grow with inflation each year
- **`monthlyExpenses`** — Monthly Expenses · `Money` · default `6000` · USD · sweep: mc+opt · via US_RETIREMENT
  Monthly household expenses drawn from savings
- **`monthlyExpensesCurrency`** — Expense Denomination · `Enum` · default `RESIDENCE` · one of `RESIDENCE`, `USD`, `AUD` · via US_RETIREMENT
  What currency the Monthly Expenses figure is a price IN. RESIDENCE (default) treats it as the cost of living in the country you live in: the figure is re-based once into the residence currency at the scenario anchor rate on a move, then indexed to that country’s CPI, and the exchange rate moves the COST OF FUNDING it rather than the standard of living. USD/AUD pin the figure to one currency and convert at spot each month, which for a household that moves country is inconsistent with the CPI indexation and reports far too little FX risk (measured: 1.5% spending dispersion under USD vs 36% under RESIDENCE on a 44-year US→AU plan). Pin to a fixed currency only when the costs really are denominated there regardless of where you live.
- **`paycheckCadence`** — Paycheck Cadence · `Enum` · default `ANNUAL` · one of `ANNUAL`, `QUARTERLY` · conditional · via ECONOMIC_REGIMES
  How often the paycheck fires. ANNUAL is what advisers actually run and it maximises the value of a skip rule — a year's funding is one decision, so "take this year from the reserve instead of selling growth" is a decision there is somewhere to make. QUARTERLY holds a quarter of the cash idle instead of a year and spreads the liquidation over four dates, which is closer to what most households tolerate. The two are the natural A/B: expect the mean to move very little and the trough to move. The CALENDAR is not a setting: both income-year starts are scheduled (1 January and 1 July) and each firing is answered only while the household is resident in that country, so the paycheck follows a move by itself (design 107 §15.3).
- **`paycheckEnabled`** — Spending Paycheck Enabled · `Boolean` · default `false` · conditional · via ECONOMIC_REGIMES
  Fund living costs by a scheduled transfer into the spending float, instead of the just-in-time top-up that fires whenever a debit would breach the transaction account's minimum balance. Off (the default) is today's behaviour: a floor plus one liquidation per month, in the exact amount of that month's shortfall. On, a SPENDING_REFILL event fires the graph's `cadence: PAYCHECK` edges, which fill the destination pool to its own `target` — so the float is sized by the pool and is automatically net of any dividend cash that already landed in it. This changes WHEN assets are sold, not how much is spent: an annual paycheck raises a year of spending in one transaction instead of averaging across twelve, which is a real change in exposure and the reason the reserve-sourced edge usually wants a gate (design 107 §15.1). Requires at least one flow with `cadence: PAYCHECK` and a destination pool with a `target`, or the event fires and nothing moves.
- **`regimeAwareCutPct`** — Regime-Aware Spending Cut · `Number` · default `0.15` · sweep: opt · conditional · via US_RETIREMENT
  Fraction of discretionary spending cut while any ECONOMIC_STRESS-tagged regime is active (0.15 = 15% cut)
- **`sleeveWeight::BOND`** — Sleeve Weight — BOND · `Number` · default `0.4` · range 0…1 · sweep: opt · conditional · via SCENARIO
  Drawdown sleeve weight for the BOND allocation (0–1; lower = sold earlier for a spending debit). Active only when Drawdown Sleeve Order is WEIGHTED; the sell order is the ascending sort of all sleeve weights.
- **`sleeveWeight::CASH`** — Sleeve Weight — CASH · `Number` · default `0.2` · range 0…1 · sweep: opt · conditional · via SCENARIO
  Drawdown sleeve weight for the CASH allocation (0–1; lower = sold earlier for a spending debit). Active only when Drawdown Sleeve Order is WEIGHTED; the sell order is the ascending sort of all sleeve weights.
- **`sleeveWeight::EQUITY`** — Sleeve Weight — EQUITY · `Number` · default `0.6` · range 0…1 · sweep: opt · conditional · via SCENARIO
  Drawdown sleeve weight for the EQUITY allocation (0–1; lower = sold earlier for a spending debit). Active only when Drawdown Sleeve Order is WEIGHTED; the sell order is the ascending sort of all sleeve weights.
- **`sleeveWeight::GOLD`** — Sleeve Weight — GOLD · `Number` · default `0.8` · range 0…1 · sweep: opt · conditional · via SCENARIO
  Drawdown sleeve weight for the GOLD allocation (0–1; lower = sold earlier for a spending debit). Active only when Drawdown Sleeve Order is WEIGHTED; the sell order is the ascending sort of all sleeve weights.
- **`spendingAgeBands`** — Spending Age Bands · `AgeBandList` · default `[object Object],[object Object],[object Object],[object Object]` · conditional · via US_RETIREMENT
  Age-band table for the retirement spending smile: each band is { startAge, multiplier, annualRealDrift }; multiplier is the relative step entering the band, annualRealDrift the within-band real glide
- **`spendingExpenseBands`** — Spending Expense Bands · `ExpenseBandList` · default `[object Object],[object Object],[object Object]` · conditional · via US_RETIREMENT
  Absolute monthly spend per age band: each band is { startAge, monthlyAmount } in base-year currency; compounded to nominal by the residence price level at band transitions. The lever for "optimal monthly expense amount per age band" (design 38 §6.1).
- **`spendingStrategy`** — Spending Strategy · `EnumMulti` · default `FIXED` · one of `FIXED`, `REGIME_AWARE`, `GUARDRAIL`, `EXPENSE_EVENTS`, `AGE_BANDED`, `EXPLICIT_BANDS`, `AMORTIZED`, `PERCENT_OF_WEALTH` · sweep: opt · via US_RETIREMENT
  Active spending strategies; FIXED = inflation-adjusted scalar (default), REGIME_AWARE = cut discretionary under economic-stress regimes, GUARDRAIL = Guyton-Klinger withdrawal-rate bands, EXPENSE_EVENTS = dated one-off expenses in a chosen currency, optionally funded from a nominated account (design 86 G8/G9; supersedes HEALTHCARE, which is now the `healthcare` category), AGE_BANDED = age-driven real spending smile (go-go/slow-go/no-go), EXPLICIT_BANDS = absolute monthly amount per age band (design 38 §6.1), AMORTIZED = each year spend what runs the portfolio plus remaining Social Security to zero at the plan end, never below the essential slice, PERCENT_OF_WEALTH = each year spend a percentage (fixed, or VPW by age) of a chosen wealth measure (design 96)
- **`wealthSpendBasis`** — Wealth Spend Basis · `Enum` · default `NET_LIQUIDITY` · one of `NET_LIQUIDITY`, `DRAWDOWN_POOL`, `NET_WORTH`, `POOL` · sweep: opt · conditional · via US_RETIREMENT
  What the rate is a percentage of. NET_LIQUIDITY = drawdown accounts the owner can reach now; DRAWDOWN_POOL = every drawdown account, age-locked ones included; NET_WORTH = everything, loans subtracted and speculative assets at zero, so a house sale that is spent can cut spending; POOL = what one liquidity pool holds (Wealth Spend Pool), such as a bucket that gains are harvested into. Valued at spot, so under this strategy an exchange-rate move changes spending
- **`wealthSpendCeilingPct`** — Wealth Spend Ceiling % · `Number` · default — · sweep: opt · conditional · via US_RETIREMENT
  Largest real rise in a year (0.05 = 5%); empty = no cap
- **`wealthSpendClasses`** — Wealth Spend Classes · `EnumMulti` · default — · one of `EQUITY`, `BOND`, `CASH`, `GOLD`, `REAL_ESTATE`, `PRIVATE_EQUITY`, `COLLECTIBLE` · conditional · via US_RETIREMENT
  Asset classes the basis counts; empty counts all. With a filter set, a basis holding value the model cannot classify stops the run with an error rather than guess. Under NET_WORTH, loans are always subtracted
- **`wealthSpendFloorPct`** — Wealth Spend Floor % · `Number` · default — · sweep: opt · conditional · via US_RETIREMENT
  Largest real cut in a year (0.025 = 2.5%); empty = no limit
- **`wealthSpendPool`** — Wealth Spend Pool · `Text` · default — · conditional · via US_RETIREMENT
  Under the POOL basis, the id of the liquidity pool whose holdings spending is paid from. It must be a pool in the liquidity graph
- **`wealthSpendRate`** — Wealth Spend Rate · `Number` · default `0.04` · sweep: mc+opt · conditional · via US_RETIREMENT
  Fraction of the wealth basis spent each year under FIXED_RATE (0.04 = 4%), re-derived yearly from current wealth, so spending follows the portfolio and the plan does not run out unless an essential floor holds spending up
- **`wealthSpendRateMode`** — Wealth Spend Rate Mode · `Enum` · default `FIXED_RATE` · one of `FIXED_RATE`, `VPW`, `YEARS` · sweep: opt · conditional · via US_RETIREMENT
  How the PERCENT_OF_WEALTH rate is chosen each year: FIXED_RATE uses Wealth Spend Rate; VPW (variable percentage withdrawal) uses the payment that would run the wealth to zero at the VPW end age at the VPW real return, so the rate rises with the primary person's age; YEARS spends the basis over Wealth Spend Years, or over the years left to the plan end when fewer remain, so it runs to zero at the end
- **`wealthSpendRealFloor`** — Wealth Spend Real Floor · `Number` · default — · sweep: opt · conditional · via US_RETIREMENT
  Monthly spending never set below this, in today's money in the expense currency; empty = none
- **`wealthSpendSlice`** — Wealth Spend Slice · `Enum` · default `discretionary` · one of `discretionary`, `both`, `additional` · sweep: opt · conditional · via US_RETIREMENT
  Which expense slice the level sets: 'discretionary' keeps the essential slice where inflation left it, so spending never falls below it; 'both' splits the level by Discretionary Share; 'additional' makes the level the discretionary slice on top of the essential one, for when different money pays each (the POOL basis requires it)
- **`wealthSpendSmoothing`** — Wealth Spend Smoothing · `Number` · default `0` · sweep: opt · conditional · via US_RETIREMENT
  Weight kept on last year's level, re-priced for inflation, 0 to 0.99 (0 = follow wealth fully; about 0.7 is the endowment convention)
- **`wealthSpendStart`** — Wealth Spend Start · `Date` · default — · conditional · via US_RETIREMENT
  First date the rule sets spending; empty = the primary person's last day of work
- **`wealthSpendVpwEndAge`** — VPW End Age · `Number` · default `100` · sweep: opt · conditional · via US_RETIREMENT
  Age of the primary person at which the VPW rate would have spent the wealth to zero. The rate is never above 100%
- **`wealthSpendVpwRealReturn`** — VPW Real Return · `Number` · default `0.04` · sweep: opt · conditional · via US_RETIREMENT
  Real return the VPW rate assumes (0.04 = 4%). Higher gives a higher rate at every age
- **`wealthSpendYears`** — Wealth Spend Years · `Number` · default `3` · sweep: opt · conditional · via US_RETIREMENT
  Under the YEARS rate, how many years the basis is spread over (3 = a third of it each year). Longer is smoother and slower to follow the basis
- **`withinTierDraw`** — Within-Tier Draw · `Enum` · default `SEQUENTIAL` · one of `SEQUENTIAL`, `EQUAL`, `PROPORTIONAL` · sweep: opt · via SCENARIO
  How accounts sharing one drawdown tier (equal priority) split a withdrawal. SEQUENTIAL drains one member fully before the next (default). EQUAL splits the tier's draw evenly across members (residual redistributes when one is capped). PROPORTIONAL splits by each member's available balance — e.g. draw two Roths together pro-rata.

### Tax (4)

- **`auDeferredBasPayer`** — Deferred BAS Payer · `Boolean` · default `true` · conditional · via AU_TAX
  Whether the s 45-61(2) due dates apply — the 28th of the month after each instalment quarter rather than s 45-61(1)'s 21st, with the December quarter falling on the next 28 February. True (the default) is most individuals lodging through an agent, and gives the 28 Oct / 28 Feb / 28 Apr / 28 Jul calendar people actually experience.
- **`auGdpUplift`** — AU GDP Adjustment · `Number` · default `0.05` · range 0…0.2 · conditional · via AU_TAX
  The GDP adjustment applied to the base year's income when the Commissioner works out PAYG instalments (TAA 1953 Sch 1 s 45-405(2)–(3)); a negative figure reads as 0% under s 45-405(3)(b). The default 0.05 is the ATO's published factor for the 2026–27 income year (4% for 2025–26) — see docs/au-tax/ato-rates/. It moves only the TIMING of cash, never the total tax, because the assessment credits the instalments exactly (s 45-30), so it is not worth sweeping. It does NOT apply to an annual payer or to the instalment-RATE method: the ATO applies it to the notified AMOUNT only.
- **`auNotionalTaxRate`** — AU Notional Tax Rate · `Number` · default `0.25` · range 0…0.6 · conditional · via AU_TAX
  The flat rate the base year's adjusted taxable income is re-taxed at to get notional tax (s 45-325). A simplification, stated rather than hidden: the section wants the base year's ADJUSTED TAX on that income, i.e. the progressive scale applied again, and computing it would mean re-entering the AU tax engine on a counterfactual state from inside a handler. The error is absorbed completely by the balancing payment at assessment, so it shifts cash between quarters and nothing else.
- **`taxInstalmentsEnabled`** — Pay Tax in Instalments · `Boolean` · default `false` · via AU_TAX
  Pay income tax across the year on the statutory dates instead of as one lump at the settle. Off (the default) the whole year's liability is a single debit on 31 December / 30 June, funded by a draw on that same date — so one date's market price decides what must be sold to pay a bill computed on the previous twelve months, and a crash landing in December is met by selling at the bottom in every path. On, the US pays four instalments on 15 Apr / 15 Jun / 15 Sep / 15 Jan (IRC §6654(c)(2)) sized from the PRIOR year's return — 100% of it, or 110% where that return's AGI exceeded \$150,000 (§6654(d)(1)(B)(ii), (C)(i)) — and Australia pays four PAYG instalments after each quarter (TAA 1953 Sch 1 s 45-61) at 25/50/75/100% of GDP-adjusted notional tax (s 45-400(2)). The settle then moves only the true-up, and refunds an over-payment. Note the two regimes differ in a way that matters: the US basis is last year's whole tax including capital gains, so the prior-year safe harbour is complete, while s 45-330(1)(a) EXCLUDES net capital gain from the AU base — so an AU retiree funding spending by realising gains still meets a large balancing payment at assessment. That is the law, not a modelling gap.

### US Account Balances (3)

- **`stockBasisIntl`** — Stock Basis — International (USD) · `Number` · default `25000` · via SCENARIO
  Cost basis for the international equity holding. Default is below market value (gain position, TaxGainHarvest candidate).
- **`stockBasisUS`** — Stock Basis — Domestic (USD) · `Number` · default `65000` · via SCENARIO
  Cost basis for the domestic equity holding. Default exceeds market value so TLH fires immediately when enabled.
- **`stockSplitRatio`** — Stock Domestic Split (0–1) · `Number` · default `0.6` · via SCENARIO
  Fraction of US stock balance allocated to the domestic equity holding (remainder goes to international). Default 0.6 = 60/40.

### US Banking (2)

- **`usPrimeRate`** — US Prime Rate (Fed policy) · `Number` · default `0.03` · sweep: mc · via US_BANKING
  US central-bank (Fed) policy rate. Prime-linked cash accounts and variable loans earn/pay Prime + their spread. When US Prime Rate (today) is set, this is the long-run rate it moves toward (design 141 §5).
- **`usSavingsInterestRate`** — US Savings Interest Rate · `Number` · default `0.03` · via US_BANKING
  Annual interest rate for US savings accounts (seed / fallback baseline; rate sweeps go through US Prime — design 56).

### US Retirement (5)

- **`dividendReinvest`** — Reinvest Dividends (default) · `Boolean` · default `false` · sweep: opt · via US_RETIREMENT
  Household DEFAULT for US brokerage dividends and bond coupons: if true they are reinvested, otherwise paid out as cash. A real DRIP election is made per broker, so any brokerage account can override this on its own record (design 106); this value applies to every account that has not.
- **`fixedIncomeInterestRate`** — Fixed Income Interest Rate · `Number` · default `0.042` · sweep: mc · via US_RETIREMENT
  Annual interest rate for fixed income accounts: the US fixed-income level (the 5-year point of the yield curve), and its long-run value when US Fixed Income Rate (today) is set (design 141 §5).
- **`goldGrowthRate`** — Gold Growth Rate · `Number` · default `0.05` · sweep: mc · via US_RETIREMENT
  Annual commodity growth rate for GOLD holdings (design 56 §7); decoupled from equity returns and central-bank Prime, taxed at the 28% collectibles rate on disposal.
- **`inflationRate`** — Inflation Rate · `Number` · default `0.023` · sweep: mc · via US_RETIREMENT
  The long-run annual inflation rate: where inflation settles, applied to expenses, wages and tax brackets. It is the US rate in a US or cross-border plan (the AU one is then AU Inflation Rate) and the AU rate in an AU-only plan. Today's inflation is a separate start value that decays toward it (design 141 §6). Blank uses the sourced default: US 2.3%, AU 2.7% (the forecasters' long-run figures).
- **`k401ToIraConversionEnabled`** — 401(k)→IRA Conversion Enabled · `Boolean` · default `true` · via US_RETIREMENT
  If true, each 401(k) is rolled into the owner's first IRA, on the date set on that person (blank = the day they stop work)

### US Tax (9)

- **`residencyState`** — US Residency State · `Enum` · default — · one of —, `NE`, `HI`, `SD` · sweep: opt · via SCENARIO
  US state of residency for state income tax (NE, HI, SD). Blank = none.
- **`stateMoveDate`** — State Move Date · `Date` · default — · sweep: mc+opt · via US_STATE_TAX
  The day residency moves to the destination state. A move on 1 January leaves the destination taxing the whole year; on any other day each state files a part-year return for its own months (design 145). Leave unset for no state move.
- **`stateMoveDestination`** — State Move Destination · `Enum` · default — · one of `NE`, `HI`, `SD` · sweep: opt · via US_STATE_TAX
  Destination US state for the Jan-1 state move (design 34 §9).
- **`usFederalBracketIndexSpread`** — US Federal Bracket Indexation Spread · `Number` · default `-0.0025` · sweep: mc · via US_TAX
  Annual rate at which US FEDERAL tax brackets, the long-term capital gains breakpoints and the standard deduction are projected to rise past the newest published table, expressed as a spread ADDED TO inflation. The default -0.0025 tracks chained CPI, the index the law uses, which has run about 0.25% a year below CPI; 0 = track CPI; -0.03 against 3% inflation = frozen brackets. Published years are always used as legislated. Does NOT move the FICA wage base or the FEIE cap, which have their own spreads.
- **`usFeieCapIndexSpread`** — US FEIE Cap Indexation Spread · `Number` · default `-0.0025` · sweep: mc · via US_TAX
  Annual rate at which the §911 foreign earned income exclusion cap is projected to rise past the newest published table, as a spread ADDED TO inflation. The default -0.0025 tracks chained CPI, the index the brackets use, which has run about 0.25% a year below CPI; 0 = track CPI.
- **`usFicaWageBaseIndexSpread`** — US FICA Wage Base Indexation Spread · `Number` · default `0.01` · sweep: mc · via US_TAX
  Annual rate at which the Social Security contribution and benefit base (§3121(a)(1)) is projected to rise past the last SSA announcement, as a spread ADDED TO inflation. The real base tracks the SSA average wage index, which has run about 1% a year above CPI since 1992, hence the default 0.010; 0 = track CPI.
- **`usFilingSingle`** — Filing Single · `Boolean` · default — · via US_TAX
  Override filing status auto-detection (true = no spouse in the plan, false = married filing jointly). A single filer with a dependent files as head of household.
- **`usNraSpouseElection`** — Non-Citizen Spouse Election · `Enum` · default `NONE` · one of `NONE`, `ELECT` · via US_TAX
  For a US citizen married to someone who is not one: whether the couple make the §6013(g) election to treat the spouse as a US resident. ELECT files jointly every year, with both incomes on the US return. NONE, the law's default, files married filing separately (head of household with a qualifying person) in each year the spouse is a nonresident alien, which is any year the household lives outside the US for even a day, and keeps the spouse's income and Australian tax off the US return. Has no effect unless exactly one of two people is a US citizen.
- **`usStateBracketIndexSpread`** — US State Bracket Indexation Spread · `Number` · default `0` · sweep: mc · via US_STATE_TAX
  Annual rate at which US STATE tax brackets and standard deductions are projected to rise past each state's last published table, expressed as a spread ADDED TO inflation (0 = track CPI, -0.03 against 3% inflation = frozen brackets, which is what HI and NE law actually says). Published years are always used as legislated.

---

## Farm record parameters (44)

From `FARM_PARAM_TEMPLATES`. The Parameters panel lists one of these per row of the
named `cfg.farm` table, keyed `farm.<kind>.<rowId>.<field>`; **conditional** means only
the rows it applies to get one. Other records' params (`acct.`, `person.`, `job.`, …)
are documented as the field on their edit form, under **Node types** below.

### Farm · fields (2) · `cfg.farm.fields`

- **`farm.field.<id>.rentPerAcre`** — Cash Rent per Acre · `Number` · default — · sweep: mc · conditional
  Cash rent for this field in dollars per RENTED acre, paid in the spring and fall installments of the season calendar.
- **`farm.field.<id>.propertyTax`** — Property Tax · `Number` · default — · conditional
  This field's property tax for the year as billed, net of the credits on the statement, paid in two halves.

### Farm · products (2) · `cfg.farm.products`

- **`farm.product.<id>.unitPrice`** — Unit Price · `Number` · default — · sweep: mc
  List price of one unit of this product before its discount. Every crop plan that prescribes it moves with it.
- **`farm.product.<id>.discountPct`** — Discount · `Number` · default —
  The discount taken off the unit price, as a fraction (0.08 = 8%).

### Farm · operations (1) · `cfg.farm.operations`

- **`farm.operation.<id>.customRatePerAcre`** — Custom Rate per Acre · `Number` · default — · sweep: mc
  The custom-hire rate per acre per pass for this field operation. A costing rate for the operator's own machines: charged to each crop plan, never paid.

### Farm · seasons (21) · `cfg.farm.seasons`

- **`farm.season.<id>.yieldShock`** — Farm-wide Yield Shock · `Number` · default `0` · sweep: mc
  The season's farm-wide yield deviation, as a fraction of expected yield (−0.2 = every field 20% short). 0 harvests the plan.
- **`farm.season.<id>.irrigatedYieldShock`** — Irrigated Yield Shock · `Number` · default `0` · sweep: mc · conditional
  The yield deviation every irrigated field shares and dry fields do not, as a fraction of expected yield (heat, pumping limits). 0 harvests the plan.
- **`farm.season.<id>.irrigatedYieldBeta`** — Irrigated Yield Beta · `Number` · default `0.05` · conditional
  How much of the farm-wide yield shock an irrigated field takes: 1 the whole shock, 0 none of it. Dry fields always take all of it. Blank is the NASS calibration (design 134 §13.8).
- **`farm.season.<id>.laborPerHour`** — Machine Labor Wage · `Number` · default `0` · sweep: mc · conditional
  The hourly wage of whoever runs the operator's own machines, in dollars. Each operation's hours (acres ÷ acres per hour × crew) are paid at it. 0 computes no machine labor.
- **`farm.season.<id>.rentMultiplier`** — Rent Multiplier · `Number` · default `1` · sweep: mc
  Multiplies cash rent on every rented field this season (1 = as authored, 1.2 = 20% more).
- **`farm.season.<id>.customRateMultiplier`** — Custom Rate Multiplier · `Number` · default `1` · sweep: mc
  Multiplies every field operation's custom-hire rate this season (1 = as authored, 1.2 = 20% more).
- **`farm.season.<id>.machineryMultiplier`** — Machinery Multiplier · `Number` · default `1` · sweep: mc
  Multiplies every operator's real machinery figure this season (1 = as authored, 1.2 = 20% more).
- **`farm.season.<id>.irrigationMultiplier`** — Irrigation Multiplier · `Number` · default `1` · sweep: mc
  Multiplies every crop plan's irrigation electricity this season (1 = as authored, 1.2 = 20% more).
- **`farm.season.<id>.interestMultiplier`** — Interest Multiplier · `Number` · default `1` · sweep: mc · conditional
  Multiplies interest on overhead rows marked variableRate this season (1 = as authored, 1.2 = 20% more).
- **`farm.season.<id>.fuelMultiplier`** — Fuel Multiplier · `Number` · default `1` · sweep: mc · conditional
  Multiplies the computed fuel of every operation done with the operator's own machines this season (1 = as authored, 1.2 = 20% more).
- **`farm.season.<id>.seedMultiplier`** — Seed Price Multiplier · `Number` · default `1` · sweep: mc · conditional
  Multiplies the price of every seed product this season (1 = as authored, 1.3 = 30% dearer).
- **`farm.season.<id>.nitrogenMultiplier`** — Nitrogen Price Multiplier · `Number` · default `1` · sweep: mc · conditional
  Multiplies the price of every nitrogen product this season (1 = as authored, 1.3 = 30% dearer).
- **`farm.season.<id>.phosphatePotashMultiplier`** — Phosphate and potash Price Multiplier · `Number` · default `1` · sweep: mc · conditional
  Multiplies the price of every phosphate and potash product this season (1 = as authored, 1.3 = 30% dearer).
- **`farm.season.<id>.limeMultiplier`** — Lime Price Multiplier · `Number` · default `1` · sweep: mc · conditional
  Multiplies the price of every lime product this season (1 = as authored, 1.3 = 30% dearer).
- **`farm.season.<id>.otherFertilizerMultiplier`** — Other fertilizer Price Multiplier · `Number` · default `1` · sweep: mc · conditional
  Multiplies the price of every other fertilizer product this season (1 = as authored, 1.3 = 30% dearer).
- **`farm.season.<id>.herbicideMultiplier`** — Herbicide Price Multiplier · `Number` · default `1` · sweep: mc · conditional
  Multiplies the price of every herbicide product this season (1 = as authored, 1.3 = 30% dearer).
- **`farm.season.<id>.fungicideMultiplier`** — Fungicide Price Multiplier · `Number` · default `1` · sweep: mc · conditional
  Multiplies the price of every fungicide product this season (1 = as authored, 1.3 = 30% dearer).
- **`farm.season.<id>.insecticideMultiplier`** — Insecticide Price Multiplier · `Number` · default `1` · sweep: mc · conditional
  Multiplies the price of every insecticide product this season (1 = as authored, 1.3 = 30% dearer).
- **`farm.season.<id>.otherChemicalMultiplier`** — Other chemical Price Multiplier · `Number` · default `1` · sweep: mc · conditional
  Multiplies the price of every other chemical product this season (1 = as authored, 1.3 = 30% dearer).
- **`farm.season.<id>.suppliesMultiplier`** — Supplies Price Multiplier · `Number` · default `1` · sweep: mc · conditional
  Multiplies the price of every supplies product this season (1 = as authored, 1.3 = 30% dearer).
- **`farm.season.<id>.customApplicationMultiplier`** — Custom application Price Multiplier · `Number` · default `1` · sweep: mc · conditional
  Multiplies the price of every custom application product this season (1 = as authored, 1.3 = 30% dearer).

### Farm · cropPlans (5) · `cfg.farm.cropPlans`

- **`farm.plan.<id>.expectedYield`** — Expected Yield · `Number` · default —
  Expected yield of this crop plan in bushels (or tons) per planted acre.
- **`farm.plan.<id>.yieldShock`** — Yield Shock · `Number` · default `0` · sweep: mc
  This field's own yield deviation this season, as a fraction of expected yield, on top of the farm-wide shock. 0 harvests the plan.
- **`farm.plan.<id>.insurancePremiumPerAcre`** — Insurance Premium per Acre · `Number` · default — · conditional
  The farmer-paid crop insurance premium per planted acre.
- **`farm.plan.<id>.irrigationElectricity`** — Irrigation Electricity · `Number` · default — · sweep: mc · conditional
  This crop plan's metered irrigation electricity for the season, in dollars.
- **`farm.plan.<id>.aphYield`** — Approved (APH) Yield · `Number` · default — · conditional
  The approved yield on this field's crop insurance, in bushels per acre: the yield history the guarantee is built on. Blank uses the expected yield.

### Farm · arcBase (1) · `cfg.farm.arcBase`

- **`farm.arcBase.<id>.baseAcres`** — Base Acres · `Number` · default —
  The FSA farm's base acres of this crop, on which ARC-County pays (85% of them are payment acres), whatever is planted.

### Farm · arcCounties (1) · `cfg.farm.arcCounties`

- **`farm.arcCounty.<id>.expectedYield`** — Expected County Yield · `Number` · default —
  The county yield expected this season for this crop and practice, in bushels per planted acre. Blank uses the benchmark yield.

### Farm · insurance (1) · `cfg.farm.insurance`

- **`farm.insurance.<id>.coverageLevel`** — Coverage Level · `Number` · default — · sweep: opt
  The share of the approved yield this policy insures, from 0.5 to 0.85 in steps of 0.05. A higher level pays sooner and costs more premium.

### Farm · machinery (1) · `cfg.farm.machinery`

- **`farm.machinery.<id>.amount`** — Machinery Cost · `Number` · default — · sweep: mc
  The operator's real machinery cost for the year in dollars: ownership, repairs, fuel and any machine bought this year at its full price.

### Farm · overhead (1) · `cfg.farm.overhead`

- **`farm.overhead.<id>.amount`** — Amount · `Number` · default —
  This overhead pool's amount for the year, allocated to its operator's crop plans by its basis.

### Farm · contracts (1) · `cfg.farm.contracts`

- **`farm.contract.<id>.shareOfExpected`** — Share of Expected Crop · `Number` · default — · sweep: mc+opt · conditional
  This contract's bushels as a share of the operator's expected crop of it (0.4 = 40%). Fixed at plan time: a short crop leaves a shortfall to settle.

### Farm · prices (2) · `cfg.farm.prices`

- **`farm.price.<id>.price`** — Cash Price · `Number` · default —
  The local cash price per bushel from this date until the next price row for the same crop.
- **`farm.price.<id>.shock`** — Price Shock · `Number` · default `0` · sweep: mc
  The standard-normal draw that moves the crop's price path over the interval ending at this row, scaled by the season's price volatility. 0 keeps the table.

### Farm · storage (1) · `cfg.farm.storage`

- **`farm.storage.<id>.costPerBuMonth`** — Storage per Bushel-Month · `Number` · default — · sweep: mc
  The cost of holding one bushel of this crop for one month.

### Farm · sales (2) · `cfg.farm.sales`

- **`farm.sale.<id>.share`** — Share of Unpriced · `Number` · default — · sweep: opt
  The share of the crop not under contract that this planned sale sells.
- **`farm.sale.<id>.price`** — Sale Price · `Number` · default — · sweep: mc · conditional
  The price per bushel this sale gets. Blank uses the cash price on the sale date.

### Farm · otherIncome (1) · `cfg.farm.otherIncome`

- **`farm.otherIncome.<id>.amount`** — Amount · `Number` · default —
  The amount of this payment in dollars.

### Farm · carryOut (1) · `cfg.farm.carryOut`

- **`farm.carryOut.<id>.amount`** — Prepay Amount · `Number` · default — · sweep: opt
  Next season's inputs prepaid this December, in dollars. §464(d) defers any part above half the year's other farm expenses.

---

## Workbench panels (37)

From `FINANCE_PLUGINS`. **Pane** is where the default layout opens the tab, and where
the header's Panels menu re-opens it after a close. **Category** is the heading that
menu files it under.

| id | title | category | pane | source |
|---|---|---|---|---|
| `scenario` | Scenario | configuration | left | `src/visualization/workbench/plugins/finance/scenario-plugin.js` |
| `parameters` | Parameters | configuration | center | `src/visualization/workbench/plugins/finance/parameters-plugin.js` |
| `mc-config` | Monte Carlo | studies | left | `src/visualization/workbench/plugins/finance/mc-config-plugin.js` |
| `opt-config` | Optimize | studies | left | `src/visualization/workbench/plugins/finance/opt-config-plugin.js` |
| `config-list` | Nodes | configuration | left | `src/visualization/workbench/plugins/finance/config-list-plugin.js` |
| `inspector` | Edit | configuration | left | `src/visualization/workbench/plugins/finance/inspector-plugin.js` |
| `config-graph` | Graph | configuration | center | `src/visualization/workbench/plugins/finance/config-graph-plugin.js` |
| `timeline` | Timeline | simulation | center | `src/visualization/workbench/plugins/finance/timeline-plugin.js` |
| `chart` | Chart | simulation | center | `src/visualization/workbench/plugins/finance/chart-plugin.js` |
| `mc-results` | MC Results | studies | center | `src/visualization/workbench/plugins/finance/mc-results-plugin.js` |
| `opt-results` | OPT Results | studies | center | `src/visualization/workbench/plugins/finance/opt-results-plugin.js` |
| `state-panel` | State | simulation | right | `src/visualization/workbench/plugins/finance/state-panel-plugin.js` |
| `watchlist` | Watchlist | simulation | right | `src/visualization/workbench/plugins/finance/watchlist-plugin.js` |
| `holdings` | Holdings | portfolio | center | `src/visualization/workbench/plugins/finance/holdings-plugin.js` |
| `allocation` | Allocation | portfolio | center | `src/visualization/workbench/plugins/finance/allocation-plugin.js` |
| `securities` | Securities | portfolio | center | `src/visualization/workbench/plugins/finance/securities-plugin.js` |
| `bonds` | Bonds | portfolio | center | `src/visualization/workbench/plugins/finance/bonds-plugin.js` |
| `spending` | Spending | portfolio | center | `src/visualization/workbench/plugins/finance/spending-plugin.js` |
| `field-pnl` | Field P&L | analysis | center | `src/visualization/workbench/plugins/finance/field-pnl-plugin.js` |
| `farm-mc` | Farm MC | analysis | center | `src/visualization/workbench/plugins/finance/farm-mc-plugin.js` |
| `farm-mc-results` | Farm MC Results | analysis | center | `src/visualization/workbench/plugins/finance/farm-mc-results-plugin.js` |
| `pools` | Liquidity Pools | portfolio | center | `src/visualization/workbench/plugins/finance/liquidity-pools-plugin.js` |
| `paycheque` | Paycheque | portfolio | center | `src/visualization/workbench/plugins/finance/paycheque-plugin.js` |
| `mc-runs` | MC Runs | studies | right | `src/visualization/workbench/plugins/finance/mc-runs-plugin.js` |
| `opt-runs` | OPT Runs | studies | right | `src/visualization/workbench/plugins/finance/opt-runs-plugin.js` |
| `exec-history` | Node History | debug | right | `src/visualization/workbench/plugins/finance/exec-history-plugin.js` |
| `lineage` | Lineage | debug | right | `src/visualization/workbench/plugins/finance/lineage-plugin.js` |
| `action-detail` | Action Detail | debug | right | `src/visualization/workbench/plugins/finance/action-detail-plugin.js` |
| `journal-report` | Journal Report | debug | bottom | `src/visualization/workbench/plugins/finance/journal-report-plugin.js` |
| `cross-action-query` | Field × Action | debug | bottom | `src/visualization/workbench/plugins/finance/cross-action-query-plugin.js` |
| `scenario-compare` | Scenario Compare | studies | bottom | `src/visualization/workbench/plugins/finance/scenario-compare-plugin.js` |
| `dg-config` | Decision Graph | studies | left | `src/visualization/workbench/plugins/finance/dg-config-plugin.js` |
| `dg-results` | DG Results | studies | center | `src/visualization/workbench/plugins/finance/dg-results-plugin.js` |
| `mpc-cockpit` | MPC Cockpit | studies | center | `src/visualization/workbench/plugins/finance/mpc-cockpit-plugin.js` |
| `dashboard` | Dashboard | simulation | bottom | `src/visualization/workbench/plugins/finance/dashboard-plugin.js` |
| `perf` | Performance | debug | bottom | `src/visualization/workbench/plugins/finance/perf-plugin.js` |
| `help` | Help | system | right | `src/visualization/workbench/plugins/finance/help-plugin.js` |

---

## Node types (16 kinds · 281 fields)

Every kind of record the Nodes panel can open, and every control its edit form offers.
The inventory is read from the FORM — the `<template>` in `index.html` the editor
clones, or the editor's own exported field spec — so a control added to a form appears
here whether or not anyone remembered it (design 111 §3).

**Where** says which tier owns each description: `param` means the field is a generated
scenario parameter and tier 1 emits its description verbatim; `topic` means the kind's
tier-2 topic under `help/nodes/` says it. Exactly one of the two, never both — a field
described twice is the copy that drifts.

### People — `person` (27 fields)

Explained in [`help/nodes`](nodes/person.md). 12 field(s) described by a record parameter.

- **`name`** — Name · `text` · topic
  What this person is called throughout the app. Free text, but it is also how you will pick them out in every owner dropdown and every per-person chart.
- **`birthDate`** — Birth Date · `date` · topic
  Date of birth, and one of the most load-bearing numbers in a plan. Age gates almost every retirement rule modelled here — early-withdrawal penalties, required distributions, Social Security claiming, the Australian preservation age and the over-55 concessions — so an approximate birth date quietly moves several cliffs at once.
- **`citizen`** — Citizen · `select` · topic
  Citizenship, and more than one may be selected. It is not residency: a US citizen is taxed by the US on worldwide income wherever they live, which is the whole reason a cross-border plan is hard. Residency is a scenario parameter that changes over the run; this does not.
- **`residencyState`** — US State · `select` · topic
  US state of residency, for state income tax. Blank means no state of residency — a military base, or a person living outside the US — and so no state tax. The household's active state is the primary person's.
- **`lifeExpectancy`** — Life Exp. · `number` · topic
  The age this person is assumed to die at, in the deterministic run. Under stochastic mortality it is the anchor a draw is taken around rather than a fixed date. It ends wages and Social Security, triggers any bequest, and sets the horizon the plan is judged over.
- **`socialSecurityMonthly`** — SS /mo · `number` · topic
  The primary insurance amount: the monthly benefit at full retirement age, in today's money, as an SSA statement quotes it. What is actually paid is scaled from it by the claim age below. Authored rather than derived from an earnings record, so it is an input to check rather than an output to trust.
- **`ssClaimAge`** — SS Claim Age · `select` · param
  Age this person claims Social Security, in whole years from 62 to 70. Blank claims at full retirement age (67 for anyone born from 2 Jan 1960). An earlier claim is reduced for life, about 30% at 62 for a full retirement age of 67; each year of delay past it adds 8%, to 124% at 70.
- **`ssCurrency`** — SS Currency · `select` · topic
  The currency the Social Security benefit is paid in. It follows the paying country, not where the person lives, so an AU-resident US retiree collects USD and takes the exchange-rate risk that comes with it.
- **`monthlyWage`** — Wage /mo · `number` · param
  Gross monthly employment wage for this person, before tax, in their native currency.
- **`selfEmployed`** — Self-employed · `checkbox` · topic
  Treat this person's wage as self-employment income — a sole trader, or 1099 work. It incurs US self-employment tax, which is both halves of FICA rather than the employee half, and that is a materially different number from the same wage as an employee.
- **`wageCurrency`** — Wage Currency · `select` · topic
  The currency this person is paid in. It gates the payroll elections: a 401(k) deferral out of an AUD wage would debit dollars this person was never paid, so the elections that apply are chosen by this field rather than by residency.
- **`workCountry`** — Work Country · `select` · topic
  Where the work is physically performed, which decides whether the income is US- or AU-sourced for tax purposes — not the wage currency, and not residency. Leave it as "same as residency" unless modelling a cross-border commuter or someone remote-working for a foreign employer.
- **`retirementDate`** — Retire Date · `date` · param
  Date this person stops earning wages (their last working month).
- **`k401ToIraConversionDate`** — 401(k) Rollover · `date` · param
  The day this person's 401(k) rolls into their first IRA. Blank means on the day they stop work. A date before that is moved to it: a 401(k) cannot be rolled over while still employed by its sponsor.
- **`wageSplits`** — Direct Deposit · `SPLITS` · topic
  Where this person's net pay lands. Fixed amounts are taken first, in list order, then percentages of the original net pay; whatever remains goes to their transaction account. Cash routing only — it has no tax consequence, and it cannot be used to make a contribution.
- **`k401DeferralPct`** — 401(k) Deferral · `PERCENT` · param
  This person's 401(k) deferral as a fraction of annual pay (0.10 = 10%). Pre-tax: it reduces income tax but NOT FICA (§3121(a) has no §402(g) exclusion). Empty inherits the household rate; 0 means they defer nothing.
- **`k401EmployerMatchPct`** — 401(k) Match Rate · `PERCENT` · param
  Employer match on this person's plan, read as a 100% match on the first N% of pay. Employer-funded: never debits household cash and is not their deduction. Superseded for this person by a match formula (tiers), if one is set. Empty inherits the household rate.
- **`k401MatchTiers`** — 401(k) Match Formula · `TIERS` · topic
  The employer match as tiers consumed in order, e.g. 100% of the first 3% then 50% of the next 2% — the safe-harbor basic match. Someone deferring less than the full band is matched only on what they actually deferred. Set, this supersedes the flat match rate for this person.
- **`k401NonElectivePct`** — 401(k) Non-Elective · `PERCENT` · param
  Employer contribution for this person as a fraction of annual pay that does not depend on them deferring anything (profit-sharing / safe-harbor non-elective). Not a match. Empty inherits the household rate.
- **`k401AnnualCap`** — 401(k) Annual Cap · `MONEY` · param
  Annual dollar cap applied to this person's deferral and match separately. Empty inherits the household cap. A scenario assumption, not a statutory limit: §402(g), §414(v), §415(c) and §401(a)(17) apply on top of it and are never disabled by leaving it blank — see design 95 phase 3.
- **`iraAnnualContribution`** — IRA Contribution · `MONEY` · param
  Deductible Traditional IRA contribution per year for this person, paid in twelfths. Empty inherits the household amount.
- **`rothAnnualContribution`** — Roth Contribution · `MONEY` · param
  After-tax Roth contribution per year for this person, paid in twelfths. Empty inherits the household amount. No income phase-out is modelled.
- **`superGuaranteePct`** — Super Guarantee · `PERCENT` · param
  Employer Superannuation Guarantee for this person as a fraction of annual pay (0.12 = 12%). Employer-funded and on top of salary, computed on PRE-sacrifice pay (SGAA s10A(1)(h)) and truncated at the s10A(5) maximum contributions base. Empty inherits the household rate.
- **`superAnnualCap`** — Super Guarantee Cap · `MONEY` · param
  A scenario cap on this person's EMPLOYER SG alone, measured against their own SG for the financial year. The Div 291 concessional cap applies separately and is never disabled by leaving this blank. Empty inherits the household cap.
- **`superSalarySacrificePct`** — Salary Sacrifice · `PERCENT` · topic
  Pre-tax share of pay sacrificed into superannuation. It never reaches the member's cash, reduces PAYG withholding but not the Super Guarantee, and is taxed at 15% inside the fund. The concessional cap applies to it together with the SG.
- **`superPersonalDeductibleContribution`** — Personal Deductible · `MONEY` · topic
  An annual after-tax contribution claimed as a deduction on the return. Paid from cash, taxed 15% in the fund, and the deduction is capped at assessable income less other deductions — the excess is lost rather than carried forward, which makes an oversized election quietly wasteful.
- **`superNonConcessionalContribution`** — Non-Concessional · `MONEY` · topic
  An annual after-tax contribution with no deduction and no 15% fund tax. It buys a tax-sheltered location rather than a deduction, and is bound by the non-concessional cap and its bring-forward rule.

### Jobs — `job` (12 fields)

Explained in [`help/nodes`](nodes/job.md). 4 field(s) described by a record parameter.

- **`startDate`** — Start · `date` · param
  The first day of this job. Blank means it runs from the start of the plan. When the previous job ends on this day, moving it moves that end too.
- **`endDate`** — End · `date` · param
  The day this job stops, not worked. Blank means it never ends, which for the last job means working until death.
- **`monthlyWage`** — Wage /mo · `number` · param
  Gross monthly pay for this job in today's money, before tax, in the job's own currency. Each year it rises with that currency's inflation, plus this job's real growth.
- **`realGrowth`** — Real Growth · `number` · param
  Yearly raise above inflation for this job, compounding on each anniversary of its start (0.02 = 2% a year). 0 keeps the job level with inflation.
- **`wageCurrency`** — Currency · `select` · topic
  The currency this job pays in. It picks the payroll stream: USD pay reaches the 401(k), IRA and Roth elections; AUD pay reaches super. A split that names an account in the other currency falls back to the transaction account.
- **`workCountry`** — Work Country · `select` · topic
  Where this job's work is physically done, which decides which country taxes it as local income. "Residency" follows wherever the person lives at the time.
- **`selfEmployed`** — Self-employed · `checkbox` · topic
  This job's pay is self-employment income rather than wages: US self-employment tax applies, and in Australia there is no employer to pay the Super Guarantee or take a salary sacrifice.
- **`qbiEligible`** — §199A QBI · `select` · topic
  Whether a self-employed job's income counts toward the §199A qualified business income deduction. "Qualified" counts it in full. "Specified service" (law, health, consulting and the other trades §199A names) counts in full below the income threshold, partly inside the phase-in range and not at all above it. The job has no W-2 wages of its own, so above the threshold it earns little. Self-employed USD jobs only.
- **`k401EmployerMatchPct`** — 401(k) Match · `number` · topic
  This employer's 401(k) match, read as a full match on the first share of pay; 0.04 matches up to 4%. Blank uses the person's own setting, then the household's. A typed 0 means this employer matches nothing.
- **`k401NonElectivePct`** — Non-Elective · `number` · topic
  A contribution this employer makes whether or not the person defers anything, as a share of pay. Blank inherits; 0 means none.
- **`superGuaranteePct`** — Super Guarantee · `number` · topic
  The Super Guarantee rate this employer pays on AUD wages. Blank inherits the person's rate, then the household's. Each employer has its own maximum contributions base, so a new job in the same year starts its base again.
- **`superAccountKey`** — Super Fund · `select` · topic
  The super fund this job's Super Guarantee, salary sacrifice and personal contributions go into, picked from the person's own funds. "First fund" uses the first one they own. A preserved MSBS benefit is never offered. Only that person's funds are offered, and a scenario that names someone else's fund refuses to load. A person with an Australian job and no fund of their own gets no AU contributions, and loading warns about it.

### Bonuses — `bonus` (2 fields)

Explained in [`help/nodes`](nodes/bonus.md). 0 field(s) described by a record parameter.

- **`date`** — Date · `date` · topic
  The day the bonus is paid. It must fall inside a USD job that is not self-employment.
- **`amount`** — Amount · `number` · topic
  The bonus in today's money, the same basis as a job's wage. It is scaled by US inflation from the run's start to the date, so a 20,000 bonus five years out pays what 20,000 buys now.

### Dependents — `dependent` (10 fields)

Explained in [`help/nodes`](nodes/dependent.md). 0 field(s) described by a record parameter.

- **`name`** — Name · `text` · topic
  A label for the row; nothing reads it but the tax document.
- **`birthDate`** — Born · `date` · topic
  Age is counted at 31 December, so a child who turns 17 on any day of a year is 17 for that whole year.
- **`relationship`** — Relationship · `select` · topic
  Who they are to the household. Children, grandchildren, siblings and nieces or nephews can be qualifying children; a parent or other relative is only ever another dependent. Foster children never keep the joint rates after a death.
- **`usCitizen`** — US Citizen · `checkbox` · topic
  Unticked, the dependent counts only in years the household lives in the US, unless they are an adopted child at home all year.
- **`hasSsn`** — SSN · `checkbox` · topic
  Whether the dependent has a Social Security number issued in time for the return. A child under 17 without one is counted as another dependent instead. Ticked by default for a citizen.
- **`studentThroughYear`** — Student Through · `number` · topic
  The last calendar year in which they are a full-time student for at least five months. Blank means never a student after 18.
- **`disabled`** — Disabled · `checkbox` · topic
  Permanently and totally disabled: the age limits do not apply.
- **`fromDate`** — Joins · `date` · topic
  The day they join the household, if after birth. Blank means from birth.
- **`untilDate`** — Leaves · `date` · topic
  The day they leave it. Blank means never.
- **`careExpenseAnnual`** — Care / Year · `number` · topic
  What care for them costs a year, in today's money and in the currency of the monthly expenses. It is paid only while they are under 13 (or, if disabled, while they live with the household). Blank means none.

### Tax History — `tax-history` (36 fields)

Explained in [`help/nodes`](nodes/tax-history.md). 0 field(s) described by a record parameter.

- **`wages`** — Taxable Wages · `number` · topic
  Taxable pay, box 1 of a W-2: after 401(k) deferrals and other pre-tax deductions.
- **`socialSecurityWages`** — Social Security Wages · `number` · topic
  Pay before those deductions, which Social Security and Medicare are charged on. Blank uses the taxable wages.
- **`selfEmployment`** — Self-Employment Profit · `number` · topic
  Profit after expenses. A loss is negative.
- **`qualifiedBusinessIncome`** — of which Qualified Business Income · `number` · topic
  The part of that profit that earns the 20% deduction.
- **`investmentIncome`** — Interest and Dividends · `number` · topic
  All interest and dividends from US accounts.
- **`stateExemptInterest`** — of which Treasury Interest · `number` · topic
  The part of it from Treasury bills, notes and bonds, which no state taxes.
- **`retirementIncome`** — IRA, 401(k) and Pension · `number` · topic
  The taxable part of IRA, 401(k) and pension payments, conversions included.
- **`socialSecurity`** — Social Security Benefits · `number` · topic
  Benefits received, before any tax. The model taxes 85% of them.
- **`otherIncome`** — Other Income · `number` · topic
  Anything else taxed at ordinary rates.
- **`adjustments`** — Deductible Contributions · `number` · topic
  Deductions taken before the standard deduction, such as a deductible IRA contribution. Not 401(k) deferrals, which are already out of the wages.
- **`shortTermGain`** — Short-Term Gain · `number` · topic
  Net gain on assets held a year or less. A loss is negative.
- **`longTermGain`** — Long-Term Gain · `number` · topic
  Net gain on assets held longer. A loss is negative.
- **`foreignWages`** — Australian Wages (USD) · `number` · topic
  Pay for work done in Australia, converted to USD.
- **`foreignInvestmentIncome`** — Australian Interest and Dividends (USD) · `number` · topic
  Interest and dividends from Australian accounts, converted to USD.
- **`foreignTaxPaid`** — Australian Tax on Those (USD) · `number` · topic
  Australian tax on that income, for the foreign tax credit.
- **`k401Deferral`** — 401(k): Your Deferrals · `number` · topic
  What the person put into a 401(k) this year, which uses up their annual limit.
- **`k401Employer`** — 401(k): Employer · `number` · topic
  What the employer added.
- **`federalTaxPaid`** — Federal Tax Paid · `number` · topic
  Everything withheld or sent in: income tax, Social Security and Medicare. Needed beside any wages, even if it is 0.
- **`stateTaxPaid`** — State Tax Paid · `number` · topic
  State income tax withheld or sent in.
- **`income`** — Assessable Income · `number` · topic
  Pay, interest and unfranked dividends, less deductions.
- **`usSourceIncome`** — of which from the US · `number` · topic
  The part of it that comes from the US.
- **`frankedDividends`** — Franked Dividends · `number` · topic
  The cash received.
- **`frankingCredits`** — Franking Credits · `number` · topic
  The credits shown on the dividend statements.
- **`discountGain`** — Gains Held 12 Months or More · `number` · topic
  Gains on assets held a year or more, before the 50% discount.
- **`otherGain`** — Other Gains · `number` · topic
  Every other capital gain. Losses are negative.
- **`employerSuper`** — Super: Employer · `number` · topic
  The employer's guarantee contributions.
- **`otherConcessional`** — Super: Other Concessional · `number` · topic
  Salary sacrifice and other contributions taxed at 15%.
- **`nonConcessional`** — Super: Non-Concessional · `number` · topic
  After-tax contributions.
- **`taxPaid`** — Tax Paid · `number` · topic
  PAYG withheld and instalments. Needed beside any assessable income, even if it is 0.
- **`year`** — Year · `number` · topic
  The tax year of the return.
- **`taxableIncome`** — Taxable Income · `number` · topic
  Form 1040 line 15. It may be negative.
- **`stateCode`** — State · `select` · topic
  The state a return was filed in. Blank for none.
- **`stateTaxableIncome`** — State Taxable Income · `number` · topic
  The state's own taxable income, for the whole year.
- **`stateNolBase`** — State NOL Base · `number` · topic
  The income a state loss can be carried back against, if it differs.
- **`stateRatio`** — State Ratio · `number` · topic
  The part-year resident's share of the year's tax, from 0 to 1. Blank is a full year.
- **`stateCredits`** — State Credits · `number` · topic
  Nonrefundable credits that came off the state tax. Blank uses the personal exemption credits.

### Residency Moves — `residency-move` (4 fields)

Explained in [`help/nodes`](nodes/residency-move.md). 0 field(s) described by a record parameter.

- **`date`** — Date · `date` · topic
  The first day in the new country; residency in the old one ends the day before. Any day: one inside an Australian financial year makes that year part-resident for Australian tax. Each row's date is also a sweep axis in the Cross Border group.
- **`country`** — Move To · `select` · topic
  Where the household lives from the move's date. It must differ from where it lived the day before.
- **`usState`** — US State · `select` · topic
  For a move to the US, the state lived in on arrival, which decides state income tax from then on. Keep current leaves each person's state as it was, which for a plan that started in Australia is usually none.
- **`i1Electors`** — Defer I1 · `checkset` · topic
  For a move out of Australia, the people who defer the deemed sale (the s104-165 election). Each person's choice is also a sweep axis in Cross Border, so a study can compare deferring with not.

### Accounts — `account` (58 fields)

Explained in [`help/nodes`](nodes/account.md). 8 field(s) described by a record parameter.

- **`name`** — Name · `text` · topic
  What this account is called throughout the app, and the label on every chart that breaks the portfolio down. Free text.
- **`type`** — Type · `select` · topic
  What kind of account this is: checking, savings, brokerage, 401(k), Roth, traditional IRA, superannuation, loan or offset. It decides the tax treatment of every dollar going in and out, which of the fields below apply, and which age gates stand between you and the balance. Changing it on an existing account is not a relabelling — it re-points the money at a different rule set.
- **`balance`** — Balance · `number` · param
  Current total balance of this account.
- **`country`** — Country · `select` · topic
  Which country's rules tax this account and which cash pool it belongs to. It also sets the default currency. A US person's Australian account is still theirs for US tax purposes — this decides where it sits, not who is taxed on it.
- **`currency`** — Currency · `select` · topic
  The currency the balance is held in. Defaults from the country. A non-base-currency balance is revalued as the rate moves, and for a US person a foreign cash balance is also a §988 pool — see the basis field below.
- **`ownershipType`** — Ownership · `select` · topic
  Sole or joint, which decides how this account's income and gains are attributed between the two people. It matters wherever they have different marginal rates or different residencies.
- **`ownerId`** — Owner · `select` · topic
  The person who owns it when ownership is sole. Their age gates the retirement wrappers and their rate taxes the earnings, so this is an engine input rather than a label.
- **`minimumBalance`** — Min Bal. · `number` · param
  Cash floor for this account (checking, savings or offset only). Any payment out of it — spending, a tax bill, a contribution, a transfer — first sells from the drawdown chain so the account is left at this floor, and a draw to fund another account never takes it below. When nothing is left to sell, the payment still goes out of the floor rather than failing.
- **`cashRate`** — Interest Rate · `number` · topic
  The interest rate the bank quotes, as an absolute decimal (0.03 = 3%). It is stored as a spread over the central-bank Prime rate, so a Prime move fans out to every linked account at once instead of being re-authored here.
- **`isTransactionAccount`** — Transaction Account · `checkbox` · param
  When on, this is the cash account that expenses debit and cross-border transfers replenish for its country of residence. Flag exactly one account per country.
- **`rebalanceExcluded`** — Hold Only (never rebalance) · `checkbox` · topic
  Keeps the rebalancer away from this account: it is left out of the book being balanced, and nothing in it is bought or sold to fix the mix. Its holdings still count toward any pool that claims them, and spending can still draw on it. The bond ladder leaves it alone too: bonds entered here are held as entered. Use it for money that cannot be traded at will, such as TreasuryDirect I bonds.
- **`auForexPrivate`** — Personal Spending (no AU forex) · `checkbox` · topic
  For an Australian resident, money leaving a USD deposit is taxed or deducted on how far the Australian dollar has moved since it went in, unless the money was held for private purposes. Tick this for a foreign-currency account kept for day-to-day personal spending, and its movements book nothing in Australia. Leave it off for cash held as an investment.
- **`reinvestDividends`** — Reinvest Dividends · `select` · param
  When on, this account's dividends buy more of its holdings; when off, they are paid out as cash to the country's transaction account. Leave unset to follow the plan-wide Reinvest Dividends default.
- **`forwardLadderOn`** — Forward Ladder · `checkbox` · topic
  Makes this brokerage a forward ladder: money a pool flow buys into its BOND sleeve becomes dated bonds maturing on the payment dates of the years ahead, each sized to a fixed amount in today's money. Matured bonds become cash here and are spent; nothing rolls. Tick Hold Only too, so the rebalancer leaves the rungs alone. See [Forward Ladders](../concepts/forward-ladders.md) for the pools and flow that drive it.
- **`forwardLadderYears`** — · Years Covered · `number` · topic
  How many calendar years ahead the ladder keeps funded, counted from the year after each purchase. The current year is never bought, since its rungs were bought a year earlier.
- **`forwardLadderAnnualReal`** — · Real Amount / Year · `number` · topic
  The spending each year of the ladder should cover, in start-of-run money. Each payment date gets an equal share, grown by the price index's CPI to the day of purchase.
- **`forwardLadderPaymentDates`** — · Payment Dates · `text` · topic
  The month-day dates each year a rung matures on, as MM-DD separated by commas, for example 01-15, 07-15. Blank is those two dates. More dates make smaller rungs that line up with spending more closely.
- **`forwardLadderInflationLinked`** — · Inflation-Linked · `checkbox` · topic
  On buys TIPS-like rungs at the market real yield, whose principal grows with CPI. Off buys nominal rungs at the nominal yield, which is how a second ladder that fills while real yields are too low is built.
- **`forwardLadderNetOfSocialSecurity`** — · Net of Social Security · `checkbox` · topic
  Buys each rung short by the Social Security being paid on its date, so a ladder sized to a spending floor stops buying the part of the floor the benefit already pays. Only the household's own benefits count, not spousal or survivor ones, so it errs toward buying a little more. US price index only.
- **`forwardLadderPriceIndex`** — · Price Index · `select` · topic
  Which country's CPI grows the real amount, and the rungs' principal when they are inflation-linked. Blank follows the account's country.
- **`forwardLadderMinTopUp`** — · Min Top-Up · `number` · topic
  How far short a date that already holds a rung must be, as a fraction of what it wants, before a purchase tops it up. Blank is 0.05. Indexation is credited monthly while the want moves at once, so without a floor every refill would buy a sliver of every date.
- **`forwardLadderStartDate`** — · No Rung Before · `date` · topic
  No rung is bought maturing before this date. Use it for a ladder that takes over from another on a known day. When the old ladder may stop early, Covered By is usually the better tool, because a fixed date leaves holes.
- **`forwardLadderEndDate`** — · No Rung After · `date` · topic
  No rung is bought maturing after this date. Set it to the end of a plan that spends down to zero: a rung maturing after the end is money the plan never spends.
- **`forwardLadderCoveredBy`** — · Covered By · `select` · topic
  Other ladder accounts whose rungs count for this one: a date on which any of them already holds a rung is not bought here. It checks whether a rung exists, not its size, so it works across currencies. Set it on both ladders when two take turns, such as TIPS and a nominal ladder, or a US ladder followed by an Australian one after a move.
- **`fxBasisRate`** — §988 FX Basis · `number` · topic
  Foreign units per USD at which this pool's currency was acquired. Spending foreign cash is a disposition of non-functional currency and realises ordinary gain or loss against this rate. For a balance built up over years it is the balance-weighted average of the rates it came in at, so a long-accumulated pool is not at today's rate. Blank stamps the rate at the first disposition, which understates the exposure rather than inventing one.
- **`cashDeductibleFraction`** — Income-Producing · `number` · topic
  The share of this pool put to an income-producing use, 0 to 1. It drives two tests at once: whether §988 applies to the expense at all, and whether a currency loss is deductible as a transaction entered into for profit. Blank means fully personal, which is the safe default — a personal currency loss is disallowed while the matching gain is still taxed. An offset backing a rental should be set explicitly.
- **`drawdownPriority`** — Drawdown · `number` · topic
  Where this account sits in the liquidation order, 1 first. BLANK EXCLUDES IT from the drawdown chain entirely: the balance still earns and still counts in net worth, but no spending shortfall will ever reach it, and it is not counted as reserve. That is the right setting for money that is genuinely not available, and the wrong one for an account you expected to fund retirement.
- **`contributionBasis`** — Contribution Basis · `number` · param
  After-tax contribution basis for this retirement account — the portion already taxed. Withdrawals of basis come out tax-free; the balance above it is the taxable earnings.
- **`earningsBasis`** — Earnings Basis · `number` · topic
  The earnings half of a retirement account's balance, computed as the balance less the contribution basis. Read-only: it is derived, and the two halves matter because a withdrawal takes basis out tax-free and earnings out taxable.
- **`taxFreeComponent`** — Tax-Free Component · `number` · param
  The tax-free component of this super account, from the fund's statement: non-concessional and downsizer contributions, plus any amount crystallised before July 2007. Later non-concessional and downsizer contributions add to it. It matters when super is paid to a non-dependant at death, where only the taxable component is taxed. Blank means none.
- **`drawStartDate`** — Draw Start Date · `date` · param
  The day this super account starts paying, which also starts pension phase: its earnings are taxed at 0% from then, and at 15% before. Blank means as soon as the law releases it. A date before that is moved to it.
- **`superScheme`** — Scheme · `select` · topic
  An ordinary fund, or a preserved MSBS (MilitarySuper) benefit for a member who has left the ADF. Fixed once created. On MSBS, the balance and holdings are the member benefit, ancillary benefit included. Draw Start Date is the election, kept between 55 (or leaving the ADF, if later) and 65. On it, Pension Share of the employer benefit becomes a CPI-indexed pension and the rest a lump sum, rolled into your other fund unless you are already released.
- **`unfundedEmployerBenefit`** — Unfunded Employer Benefit · `number` · topic
  The unfunded part of the employer benefit, as the CSC statement shows it. It rises each 1 July with CPI and never falls, but it is not invested and is not in net worth. If the statement shows only an employer benefit total, enter the total less the funded part here. A former DFRDB member's unfunded productivity benefit is indexed the same way, so it goes here too.
- **`fundedEmployerBenefit`** — Funded Employer Benefit · `number` · topic
  The funded (productivity) part of the employer benefit, from the statement. CSC invests it in its Balanced option whatever you chose for the member benefit, so it earns the mix below. It counts in net worth, but no draw reaches it before the election.
- **`serviceEndDate`** — Left the ADF · `date` · topic
  The day the member left the ADF. The MSBS pension cannot start while serving, so a member who served past 55 cannot elect before this date.
- **`officerOnExit`** — Officer on Exit · `checkbox` · topic
  Whether the member was an officer when they left. It picks the valuation table column used for their total superannuation balance, which in turn sets their contribution caps.
- **`pensionShare`** — Pension Share · `number` · param
  How much of the MSBS employer benefit becomes a pension at the election, from 0.5 to 1, or 0 for all of it as a lump sum. Default 1, a full pension.
- **`msbsMixEquityAu`** — AU Equity · `number` · topic
  Share of the funded employer benefit in Australian shares. All four blank uses CSC's published Balanced mix. The PDS does not split shares by market, so the default is an even split; change it if CSC's investment booklet says otherwise.
- **`msbsMixEquityIntl`** — Intl Equity · `number` · topic
  Share of the funded employer benefit in international shares, the other half of the Balanced option's growth assets by default.
- **`msbsMixBonds`** — Bonds · `number` · topic
  Share of the funded employer benefit in fixed interest, 12.5% in the Balanced option.
- **`msbsMixCash`** — Cash · `number` · topic
  Share of the funded employer benefit in cash, 13% in the Balanced option.
- **`offsetsPropertyKey`** — Offsets Property · `select` · topic
  The property whose mortgage this offset account reduces. An offset does not earn interest; it lowers the interest-bearing principal of the linked loan instead, dollar for dollar, which is why draining one costs more than the cash it releases.
- **`rateType`** — Rate Type · `select` · topic
  How the loan's rate is set. Variable pays Prime plus a margin and moves with every Prime step. Fixed for the whole term holds one rate for the life of the loan, the usual US 15- or 30-year mortgage. Fixed period, then variable holds the rate until the Fixed Until date and then reverts, the usual Australian three-to-five-year fix or a US adjustable-rate mortgage. A new US loan starts on fixed and a new Australian loan on variable.
- **`loanRate`** — Interest Rate · `number` · topic
  The annual rate the lender quotes, as an absolute decimal (0.06 = 6%). On a variable loan it is stored as a margin over Prime where Prime is configured, so a Prime move re-rates it. On a fixed loan, or during a fixed period, it is the fixed rate itself and no Prime move reaches it.
- **`fixedRateUntil`** — Fixed Until · `date` · topic
  The day a fixed period ends: from that month's payment the loan pays the revert rate. On a principal-and-interest loan with a maturity date the payment is also recalculated then, from the balance at that point over the months left to maturity. Blank keeps the rate fixed for the life of the loan.
- **`revertRate`** — Revert Rate · `number` · topic
  The variable rate the loan moves to when its fixed period ends, typed as today's absolute rate. It is stored as a margin over Prime, so it keeps following Prime after the switch. Lenders' revert rates usually sit above what a new borrower is offered, and that step-up is part of the cost of fixing. Blank keeps the fixed rate after the period ends.
- **`monthlyPayment`** — Monthly Payment · `number` · topic
  The monthly principal-and-interest payment. Inert while interest-only is on, and inert again after the interest-only period expires when a maturity date is set, because the loan then re-amortises over the remaining term. On a variable loan with a maturity date it is recalculated when Prime moves, keeping whatever you pay above the schedule; without one it is held, so a rate rise lengthens the loan. A payment below the accrued interest simply grows the balance.
- **`interestOnly`** — Interest Only · `checkbox` · topic
  Pay exactly the interest accrued on the effective, offset-reduced principal each month. The balance is then flat by construction and a variable rate is tracked automatically. This is the safe way to express interest-only: a fixed payment set below the accrued interest negatively amortises instead, silently.
- **`interestOnlyUntil`** — IO Until · `date` · topic
  The day the interest-only period ends. From that month's payment the loan reverts to principal-and-interest over the remaining term, which needs a maturity date to amortise against. Blank means interest-only forever — and that payment step-up is exactly the exposure a "hold the leverage" plan is running.
- **`maturityDate`** — Maturity Date · `date` · topic
  The day the loan must be discharged: the whole remaining balance plus interest is paid with that month's payment, and a shortfall runs the ordinary replenish path. Blank means no term at all.
- **`offsetWhileFixed`** — Offset While Fixed · `checkbox` · topic
  Whether a linked offset still reduces this loan's interest while the rate is fixed. Most Australian lenders give no offset on a fixed loan and some give the full offset, so check the loan contract. Off, the offset cash stays spendable but earns nothing against this loan until the fixed period ends. A variable loan is always offset.
- **`breakCostOnPayoff`** — Break Cost on Sale · `checkbox` · topic
  Whether selling the linked property during the fixed period costs a break fee, paid from the sale proceeds. The fee is what the lender loses re-lending the balance at today's lower rate for the rest of the fixed term, so it is zero if rates have risen since the fix. On by default for Australian loans; off for US ones, which rarely carry a prepayment penalty. Design 113 §7.1 has the formula.
- **`fixedAtPrimeRate`** — Prime at Fix · `number` · topic
  The Prime rate on the day the loan's rate was fixed, the break fee's reference point: the fee grows as Prime falls below it. Blank takes Prime at the loan's first payment in the run, which is right for a loan fixed now and understates the fee for one fixed years ago when rates were higher.
- **`fixedExtraRepaymentCap`** — Extra Repay Cap /yr · `number` · topic
  The most extra principal the lender accepts per calendar year while the rate is fixed. Extra here means the part of the monthly payment above the payment that would retire the loan by its maturity date at the fixed rate, so the cap needs a maturity date. Anything over the cap stays in the paying account. Blank means no cap.
- **`deductibleFraction`** — Deductible Frac. · `number` · topic
  The income-producing share of the borrowed money's use, 0 to 1 — the use test, not the security. Blank keeps the default rule: fully deductible while a linked property is renting, nil otherwise. It also sets the §988 business share, so it moves the exchange gain or loss treatment too. On a standalone loan a stated fraction deducts the interest in full against Australian assessable income, and on the US return only up to net investment income.
- **`linkedPropertyKey`** — Linked Property · `select` · topic
  The property this loan finances. The link joins an offset account to this loan, and a sale of the property pays it off. Linking to a property with its own mortgage makes a split: the mortgage is one part and this loan the other, each with its own rate type, so reduce the property's mortgage balance to its part. An offset is spread across the parts it may reduce, never counted twice.
- **`paymentSourceKey`** — Payment Source · `select` · topic
  The account the monthly payment is debited from. Blank resolves in order: a same-currency offset linked to this loan's property, then the country's flagged transaction account, then its savings pool. Paying from the offset is what a real offset facility direct-debits, and it is not cosmetic — draining it raises the interest-bearing principal.
- **`bookingFxRate`** — §988 Booking FX · `number` · topic
  Foreign units per USD on the date the debt was incurred. A non-USD loan held by a US person realises ordinary gain or loss on each principal repayment, measured against this rate. Blank stamps it at the first payment, which treats the loan as incurred then and so understates the exposure on a loan already outstanding at the start of the run.

### Real Property — `real-property` (56 fields)

Explained in [`help/nodes`](nodes/real-property.md). 6 field(s) described by a record parameter.

- **`name`** — Name · `text` · topic
  What this property is called throughout the app. Free text.
- **`country`** — Country · `select` · topic
  Which country's rules tax this dwelling's sale, rent and holding costs, and the default currency that follows. It drives the whole capital-gains path — the Australian main-residence exemption and CGT discount, or the US §121 exclusion and depreciation recapture.
- **`currency`** — Currency · `select` · topic
  The currency the value, basis, rent and mortgage are stated in. Defaults from the country. A non-USD property held by a US person carries currency exposure on both the asset and its debt.
- **`value`** — Value · `number` · param
  Current market value of this property.
- **`costBasis`** — Cost Basis · `number` · topic
  What was paid, plus capitalised improvements — the number the taxable gain is measured from. A basis left at 0 taxes the entire sale proceeds as gain. Capitalised repairs lift it over the run; depreciation claimed against rent reduces it, and is recaptured on a US sale.
- **`appreciationRate`** — Apprec. Rate · `number` · param
  Annual appreciation rate for this property, as a fraction (0.04 = 4%).
- **`plannedSaleDate`** — Sale Date · `date` · param
  The day this property is sold. Leave blank for no planned sale.
- **`saleDestinationAccount`** — Sale Acct. · `select` · topic
  Which account receives the net proceeds when this property sells. Blank sends them to the country's cash pool, where the spending rule can consume them. Naming a brokerage account is how a downsize is reinvested rather than quietly spent.
- **`sellingCostRate`** — Selling Costs · `number` · topic
  The agent's commission, legal fees and other costs of selling, as a fraction of the sale price (0.05 = 5%). They are paid out of the proceeds, and they shrink the taxable gain as well: the US measures the gain from the price less selling expenses, and Australia adds them to the cost base as incidental costs. Blank means a sale that costs nothing, which overstates the cash it raises by about 5–6% of the price.
- **`ownershipType`** — Ownership · `select` · topic
  Sole or joint, which decides how the gain, the rent and the deductions are split between the two people. With different marginal rates or different residencies it is one of the larger levers on a property plan.
- **`ownerId`** — Owner · `select` · topic
  The person who owns it when ownership is sole. Their residency, age and rate at the sale date decide what the gain costs.
- **`purchaseDate`** — Purchase Date · `date` · topic
  The day this dwelling is bought. Blank means it is already owned at the start of the run. Set, the property is dormant — worth nothing, costing nothing — until that day, when the price is debited and it becomes an ordinary property. The purchase settles after any sale on the same day.
- **`purchasePrice`** — Purchase Price · `number` · topic
  What the dwelling costs, in today's money, in its own currency. It is grown over the whole years from the start of the run to the purchase year, at this property's own appreciation rate rather than at CPI, so a price set as a share of what you are selling keeps that share. A purchase date with no price buys nothing.
- **`purchasePriceIsNominal`** — Price Is Nominal · `checkbox` · topic
  Tick when the price is already stated as at the purchase date — a contracted price. Unticked, the default, treats it as today's money and grows it to that year.
- **`purchaseFundFrom`** — Fund From · `select` · topic
  The account the purchase price is debited from. Blank uses the property country's cash pool. If the balance would breach its minimum the shortfall is raised through the ordinary drawdown queue, which is what makes a purchase interact with the portfolio instead of looking free.
- **`acquisitionDate`** — Acquired · `date` · topic
  When the dwelling was actually bought. It is the denominator of the Australian ownership-period fraction and of the CGT discount testing period, and the start of the US nonqualified-use window. LEAVE IT BLANK AND THOSE CONCESSIONS ARE DENIED — it is deliberately not defaulted to the start of the run, because that would inflate every fraction in your favour. Set automatically when a dwelling is bought mid-run.
- **`mainResidenceMode`** — History · `select` · topic
  Which main-residence history this dwelling has: never, throughout, from the start then moved out, or became one later. Never is an investment property with no exemption in either country; throughout is fully exempt in Australia and takes the full US exclusion. The two mixed options each prorate, and the order matters — renting after you move out is forgiven by the US look-back rule, renting before you move in is not.
- **`mainResidenceFrom`** — Moved In · `date` · param
  When this dwelling first became the main residence. Australia exempts only the fraction of ownership days it actually was one, so moving into a long-rented house late buys a small fraction of the exemption and not the whole of it. Blank when it has none.
- **`mainResidenceUntil`** — Moved Out · `date` · topic
  When it stopped being the main residence. Everything after this date is a rental period — which the US rules forgive, unlike the years before you moved in.
- **`claimDownsizerContribution`** — Downsizer Contrib. · `checkbox` · topic
  Claim the Australian downsizer superannuation contribution on this dwelling's sale: up to A\\$300,000 per owner aged 55 or over, outside the contribution caps, for an Australian dwelling held ten years or more. It requires the main-residence exemption to be at least partly available, so a dwelling never lived in funds nothing.
- **`mortgageBalance`** — Mortgage Bal. · `number` · topic
  Outstanding principal, in the property's currency. Above zero this synthesizes a linked loan liability, and the property itself then contributes equity only. Set it to zero and author a separate loan account instead when the debt needs its own payment source or a second lender.
- **`monthlyMortgage`** — Monthly Mtg. · `number` · topic
  The monthly principal-and-interest payment. Inert while interest-only is on, because the payment is then derived from the accrued interest, and inert again after the interest-only expiry when a maturity date re-amortises the loan over its remaining term. On a variable mortgage with a maturity date it is recalculated whenever Prime moves, keeping whatever you pay above the schedule; without one it is held as entered.
- **`mortgageRateType`** — Rate Type · `select` · topic
  Variable, fixed for the whole term, or a fixed period that then reverts to variable. Only a variable mortgage, or one past its fixed period, follows Prime. The usual US mortgage is fixed for 15 or 30 years; the usual Australian one is variable or fixed for three to five years. A split mortgage, part fixed and part variable, is authored as this mortgage plus a loan account linked to this property.
- **`mortgageInterestRate`** — Mtg. Int. Rate · `number` · topic
  The annual rate the bank quotes, as an absolute decimal. A variable mortgage stores it as a margin over Prime where Prime is configured. A fixed mortgage, or one inside its fixed period, keeps it as the fixed rate, untouched by Prime.
- **`mortgageFixedRateUntil`** — Fixed Until · `date` · topic
  The day the fixed period ends; the revert rate applies from that month's payment. A principal-and-interest mortgage with a maturity date has its payment recalculated then over the remaining months. Blank means fixed for life.
- **`mortgageRevertRate`** — Revert Rate · `number` · topic
  The rate the mortgage moves to after its fixed period, typed as today's rate and stored as a margin over Prime so it follows Prime from then on. A lender's revert rate is usually higher than its new-customer rate. Blank carries the fixed rate on.
- **`mortgageInterestOnly`** — Interest Only · `checkbox` · topic
  Pay exactly the interest accrued on the effective, offset-reduced principal each month. The balance is flat by construction and a variable rate is tracked automatically. This is the safe way to express interest-only — a fixed payment below the accrued interest negatively amortises instead, silently.
- **`mortgageInterestOnlyUntil`** — IO Until · `date` · topic
  The day the interest-only period ends. From that month the loan reverts to principal-and-interest over the remaining term, which needs a maturity date. Blank means interest-only forever, and the step-up at that expiry is the exposure a leveraged plan is actually carrying.
- **`mortgageMaturityDate`** — Maturity Date · `date` · topic
  The day the loan must be discharged: the whole remaining balance plus interest is paid with that month's payment, and a shortfall runs the ordinary replenish path. Blank means no term.
- **`mortgageOffsetWhileFixed`** — Offset While Fixed · `checkbox` · topic
  Whether an offset account linked to this property reduces the mortgage's interest during the fixed period. Many Australian lenders offer no offset on a fixed loan. Off, the cash in the offset earns nothing against this mortgage until the fixed period ends; a variable mortgage is always offset.
- **`mortgageBreakCostOnPayoff`** — Break Cost on Sale · `checkbox` · topic
  Whether selling during the fixed period costs a break fee, paid from the proceeds. The fee is the lender's loss from re-lending at today's lower rate for the rest of the fixed term, and nothing if rates have gone up. Defaults on for Australia and off for the US. It is an estimate from Prime moves with a flat balance, so expect it a little above a bank's figure.
- **`mortgageFixedAtPrimeRate`** — Prime at Fix · `number` · topic
  Prime when the rate was fixed, which the break fee is measured from. Blank uses Prime at the first payment of the run, which understates the fee on a rate fixed while Prime was higher.
- **`mortgageFixedExtraRepaymentCap`** — Extra Repay Cap /yr · `number` · topic
  The yearly limit on extra principal during the fixed period: payment above what would clear the mortgage by its maturity date at the fixed rate. It needs a maturity date to measure against. Any excess stays in the paying account. Blank is uncapped.
- **`mortgageDeductibleFraction`** — Deductible Frac. · `number` · topic
  The income-producing share of the borrowed money's use, 0 to 1 — the use test, not what secures the loan. Blank keeps the default rule: fully deductible while the property is renting, nil otherwise. It also decides the §988 business share, so it moves the exchange gain or loss treatment with it.
- **`mortgagePaymentSourceKey`** — Payment From · `select` · topic
  The cash pool the monthly payment debits. Blank resolves to a same-currency offset linked to this property when one exists, then the flagged transaction account or country savings pool. Paying from the offset is what a real offset facility direct-debits, and it is not cosmetic — draining it raises the interest-bearing principal.
- **`mortgageBookingFxRate`** — §988 Booking FX · `number` · topic
  Foreign units per USD on the date the debt was incurred. A non-USD mortgage held by a US person realises ordinary gain or loss on each principal repayment against this rate. Blank stamps it at the first payment, understating the exposure for a loan already outstanding at the start of the run.
- **`rentalEnabled`** — Rental Income · `checkbox` · topic
  Turn this property into a rental. It starts earning rent, its deductible expenses and depreciation begin, and its capital-gains treatment changes in both countries. The fields below it are inert until this is on.
- **`monthlyRent`** — Monthly Rent · `number` · param
  Gross rent at full occupancy, in the property's currency, in today's money. It inflates over the run; what is actually received is this multiplied by the occupancy rate.
- **`occupancyRate`** — Occupancy · `number` · param
  The fraction of gross rent actually realised, covering vacancy, arrears and turnover. A long-term let is around 0.95; a short-term let is far lower, near 0.55, which is the honest cost of the higher headline rent.
- **`rentalExpenseRatio`** — Expense Ratio · `number` · topic
  Deductible cash operating expenses as a fraction of gross rent — management, letting fees, maintenance billed as expense. Separate from the fixed annual running cost below, which is charged whether or not the property is let.
- **`landValueRatio`** — Land Value % · `number` · topic
  The non-depreciable land share of the cost basis. Only the building depreciates, so this fraction sets how much of the purchase is written off against rent — and, on a US sale, how much is later recaptured.
- **`annualDepreciationOverride`** — Deprec. Override · `number` · topic
  An explicit annual depreciation amount, overriding the per-country derivation. For a property whose schedule is known rather than assumed. Blank derives it from the building's share of basis under the country's own rules.
- **`accumulatedDepreciation`** — Deprec. To Date · `number` · topic
  Depreciation already claimed before the run starts, in the property's currency: the total from past tax returns, not a yearly figure. Each month's deduction is added to it, and a sale takes the whole total off the cost basis, so a rental held for years before the run is taxed on its real gain. Deductions stop once it reaches the building's share of basis. Zero for a property bought during the run.
- **`annualRunningCost`** — Annual Running Cost · `number` · topic
  The base-year fixed cost of holding this property — rates, insurance, utilities, servicing — in its own currency. It inflates each year and is charged whether the property is let or lived in. Zero turns it off, which understates the cost of owning a house.
- **`runningCostValuePct`** — Running Cost % Val. · `number` · topic
  An optional value-proportional running cost, as a fraction of current value per year (0.005 is 0.5% a year). Added on top of the fixed cost, and it grows as the property does, which is the part a fixed bill misses over a long run.
- **`runningCostGrowth`** — Running Cost Growth · `number` · topic
  Optional real growth of the running cost, on top of inflation. Zero tracks inflation exactly; above zero models costs outrunning CPI, which rates and insurance have done.
- **`repairModel`** — Repair Model · `select` · topic
  Which stochastic repair process this property runs: none, Bernoulli (one large repair in some years), Poisson (a variable count each year), or continuous (a lognormal cost every year). Repairs are drawn from the run's random stream, so they differ across a Monte Carlo batch — which is the point of modelling them at all.
- **`repairProb`** — Repair Prob. · `number` · topic
  The annual probability of a repair under the Bernoulli model. 0.25 is roughly one large repair every four years.
- **`repairLambda`** — Repair Rate λ · `number` · topic
  The expected number of repairs per year under the Poisson model. Above 1 it models a property with several things going wrong each year rather than one large event.
- **`repairMedian`** — Repair Median · `number` · topic
  The median severity of one repair event, in the property's currency. Ignored when the value-proportional anchor below is set.
- **`repairValuePct`** — Repair % Val. · `number` · topic
  An alternative severity anchor: the median repair is this fraction of current value (0.02 is about 2% of the house). It overrides the fixed median when above zero, and keeps severity growing with the property instead of staying at a base-year figure.
- **`repairSigma`** — Repair σ · `number` · topic
  The lognormal shape of repair severity — how heavy the tail is. Higher means more of the cost arrives in rare, large repairs, which is what actually threatens a plan with a thin cash buffer.
- **`capitalizeRepairs`** — Capitalize Frac. · `number` · topic
  The fraction of each repair treated as a capital improvement rather than maintenance. It lifts the cost basis and so cuts the eventual capital-gains tax. Zero treats every repair as pure maintenance.
- **`speculative`** — Speculative · `checkbox` · topic
  Simulate this property but do not count it as yours. It still appreciates, still sells on its sale date and still pays the tax — but until it converts it is worth zero in net worth and in everything downstream of it. Disclosed separately as "incl. speculative", so nothing is hidden. Incompatible with a drawdown priority.
- **`auValueJune2027`** — AU Value 30 Jun 2027 · `number` · topic
  Only for a plan that starts after 1 July 2027 and an Australian owner. Australia treated the dwelling as sold and bought back at its 30 June 2027 market value; enter that value if you know it. Left blank, the model estimates it by assuming the dwelling grew at a steady rate from its cost base on the acquisition date to its value at the plan's start.
- **`auNewResidentialDwelling`** — AU New Dwelling (s115-102) · `checkbox` · topic
  Tick only for an Australian dwelling that meets the government's "new residential dwelling" requirements (ITAA97 s26-160(3)); the model cannot check them, so it takes your word. For an owner who stayed an Australian resident, a sale from 1 July 2027 then keeps the 50% discount instead of indexation, and is outside the 30% minimum tax; the 1 July 2027 deemed sale does not apply to it. An owner who lived abroad after 8 May 2012 gets no special treatment.

### Collectibles — `collectible` (13 fields)

Explained in [`help/nodes`](nodes/collectible.md). 1 field(s) described by a record parameter.

- **`name`** — Name · `text` · topic
  What this asset is called, in the Nodes list and every chart that breaks net worth down. Free text.
- **`country`** — Country · `select` · topic
  Which country's capital-gains rules tax the sale, and the default currency that follows from it. AU puts the asset in the collectables class; US applies the collectibles rate rather than the ordinary long-term one. Not a statement about where the object physically is.
- **`currency`** — Currency · `select` · topic
  The currency this asset's value and basis are stated in. Defaults from the country. A value in one currency and a destination account in another is legal — the proceeds are converted on the sale date.
- **`value`** — Value · `number` · topic
  Current market value, in this asset's currency. It grows from here at the appreciation rate; nothing marks it to an external series.
- **`costBasis`** — Cost Basis · `number` · topic
  What was paid for it, in this asset's currency, plus anything capitalised since. The gain taxed at sale is the sale value less this, so a basis left at 0 taxes the entire proceeds as gain.
- **`appreciationRate`** — Apprec. Rate · `number` · topic
  Annual growth as a decimal (0.035 = 3.5%), compounded. Deterministic: unlike a market holding, a collectible does not take a return draw, so this rate is exactly what it earns in every run of a Monte Carlo batch.
- **`plannedSaleDate`** — Sale Date · `date` · param
  The day this collectible is sold (proceeds → cash). Leave blank for no planned sale.
- **`saleDestinationAccount`** — Sale Acct. · `select` · topic
  Which account receives the net proceeds when this asset sells. Blank sends them to the country's cash pool. Worth setting when the proceeds are meant to be invested rather than spent, because cash landing in a transaction account is cash the spending rule can quietly consume.
- **`ownershipType`** — Ownership · `select` · topic
  Sole or joint. It decides how the gain is split across people, which matters whenever the two have different marginal rates or different residencies. Joint splits evenly; an explicit per-person breakdown in a scenario file overrides both.
- **`ownerId`** — Owner · `select` · topic
  The person who owns it when ownership is sole. Their residency and marginal rate are what the sale is taxed at, so this is a tax input rather than a label.
- **`speculative`** — Speculative · `checkbox` · topic
  Simulate this asset but do not count it as yours. It still appreciates, still sells on its sale date and still pays the tax — but until it converts it is worth zero in net worth and in everything downstream of net worth. For a stake that may never find a buyer. Disclosed separately as "incl. speculative", so nothing is hidden. Incompatible with a drawdown priority.
- **`auValueJune2027`** — AU Value 30 Jun 2027 · `number` · topic
  What the item was worth on 30 June 2027, used only when the plan begins after that date and an owner is an Australian resident: Australia's 2027 reform deems it sold and reacquired at that figure. Blank means unknown, and the model estimates it from steady growth between the purchase and the plan's first day.
- **`auCgtExemption`** — AU CGT Exemption · `select` · topic
  Car or motor cycle: Australia disregards the gain or loss on its sale (s118-5), so an Australian resident pays no Australian tax on it and it is left off the Australian CGT worksheet. The US still taxes the sale. No setting is needed for a collectable that cost \\$500 or less, which is exempt automatically (s118-10).

### Company Equity — `company` (12 fields)

Explained in [`help/nodes`](nodes/company.md). 1 field(s) described by a record parameter.

- **`name`** — Name · `text` · topic
  What the stake is called, in the Nodes list and in every net-worth breakdown. Free text.
- **`country`** — Country · `select` · topic
  Which country's capital-gains rules tax the exit, and the default currency that follows. Not where the company is incorporated in any legal sense — it is the tax regime the gain is assessed under.
- **`currency`** — Currency · `select` · topic
  The currency the value and basis are stated in. Defaults from the country. Proceeds are converted on the sale date when the destination account is in another currency.
- **`value`** — Value · `number` · topic
  Current market value of the stake, in its own currency: the number you would put on it today, not the exit you are hoping for. It grows from here at the appreciation rate.
- **`costBasis`** — Cost Basis · `number` · topic
  What the stake cost — the acquisition price, or the strike paid to exercise. The taxable gain at exit is the sale value less this, so a basis left at 0 taxes the whole exit as gain.
- **`appreciationRate`** — Apprec. Rate · `number` · topic
  Annual growth as a decimal, compounded (the default, 0.08, is an equity-like 8%). Deterministic: a private stake takes no return draw, so it grows identically in every run of a Monte Carlo batch, and a plan that depends on it is not being stress-tested by one.
- **`plannedSaleDate`** — Sale Date · `date` · param
  The day of the liquidity event. Leave blank for no planned sale: the stake then appreciates forever and counts only toward net worth.
- **`saleDestinationAccount`** — Sale Acct. · `select` · topic
  Which account receives the net proceeds. Blank sends them to the country's cash pool, where the spending rule can consume them; naming a brokerage account instead is how an exit is reinvested rather than spent.
- **`ownershipType`** — Ownership · `select` · topic
  Sole or joint, which decides how the gain is split between people. It matters most when the two have different marginal rates or different residencies at the exit.
- **`ownerId`** — Owner · `select` · topic
  The person holding the stake when ownership is sole. Their residency and rate at the sale date is what the gain is taxed at.
- **`speculative`** — Speculative · `checkbox` · topic
  Simulate this stake but do not count it as yours. It still appreciates, still sells on its sale date and still pays the tax — but until it converts it is worth zero in net worth and in everything downstream of net worth. This is the honest setting for an exit that may never come, and it is disclosed separately as "incl. speculative" rather than hidden. Incompatible with a drawdown priority.
- **`auValueJune2027`** — AU Value 30 Jun 2027 · `number` · topic
  The stake's market value on 30 June 2027. Read only by a plan starting later than that, for an Australian-resident owner, as the price of the 2027 reform's deemed sale and reacquisition. If you leave it empty, a value is interpolated assuming the stake compounded evenly from its cost to its starting value.

### Inheritance — `bequest` (7 fields)

Explained in [`help/nodes`](nodes/bequest.md). 1 field(s) described by a record parameter.

- **`name`** — Name · `text` · topic
  What this inheritance is called in the Nodes list. Free text — naming it after the decedent is the usual choice, since the assets carry their own names.
- **`decedentName`** — Decedent name · `text` · topic
  Who died. Display only, but it is what the promoted assets are tagged with, so it is how you tell inherited records apart from the household's own.
- **`relationship`** — Relationship (NE class) · `select` · topic
  The heir's relationship to the decedent, as the Nebraska inheritance-tax classes define it: immediate (child, parent, sibling), remote (aunt, uncle, niece, nephew) or unrelated. Each class has its own exemption and rate, and the difference between them is large.
- **`decedentState`** — Decedent state (situs) · `select` · topic
  The US state the decedent was domiciled in — the situs that decides whether a state inheritance tax applies at all. Only Nebraska currently levies one in this model; the other states are selectable and inert, so choosing one is a statement about the plan, not a no-op you can skip.
- **`heirId`** — Heir · `select` · topic
  Which person in the household receives it. Their residency and marginal rate govern how the inherited assets are taxed from the inheritance year onward, which is usually a bigger number than the inheritance tax itself.
- **`inheritanceDate`** — Inheritance date (blank = inert) · `date` · param
  The day this bequest is inherited. Leave blank to keep it inert — the inherited assets stay invisible (no net-worth, no drawdown) until a date is set.
- **`paidViaEstate`** — AU super paid via estate (no +2% Medicare) · `check` · topic
  Tick when an Australian super death benefit is paid to the estate rather than directly to the beneficiary. It avoids the additional 2% Medicare levy on the taxable component, which is the whole of the difference; the 15% (or 30%) tax on the taxable component paid to a non-dependant applies either way.

### Securities — `security` (22 fields)

Explained in [`help/nodes`](nodes/security.md). 0 field(s) described by a record parameter.

- **`id`** — Id · `text` · topic
  The stable identity every position names. Settable once, at creation, and read-only afterwards: renaming it in place would orphan every lot holding it, silently, because a lot whose id resolves to nothing falls back to its own inline fields with no error anywhere. Pick something durable rather than a ticker.
- **`symbol`** — Symbol · `text` · topic
  Ticker, and decoration only. A symbol change is a corporate action, not an edit — nothing in the engine keys on it.
- **`name`** — Name · `text` · topic
  Display name, shown wherever a symbol is absent.
- **`rateKey`** — Market · `rateKey` · topic
  The market-return series this instrument tracks. It must lie inside the allocation class of any lot that names it — a bond lot may not name an equity market — and that is checked rather than assumed.
- **`beta`** — Beta (vs sleeve) · `number` · topic
  Loading on the sleeve's own deviation, not on the market. 1.0 is the identity: the instrument does exactly what its sleeve does.
- **`idioVol`** — Idiosyncratic vol · `number` · topic
  Idiosyncratic volatility. A security declaring more than zero takes a random draw every tick whether or not any position holds it, because the draw set is the registry rather than the portfolio — so declaring one perturbs the whole run. Zero, or silent, draws nothing.
- **`dividendYield`** — Dividend yield · `number` · topic
  Overrides the lot's own yield; the account rate remains the floor beneath both.
- **`frankingCredit`** — Franked share of dividend · `number` · topic
  How much of each dividend is franked, as a fraction from 0 to 1. It counts only for an instrument on the Australian market. For an Australian resident, the unfranked part is plain income with no credit. For a non-resident, the franked part is free of Australian tax and the rest has withholding tax taken. Silent or empty means fully franked. In super, a value here replaces the plan-wide super setting for this instrument.
- **`identityGroup`** — Identity group · `text` · topic
  Marks two different securities as substantially identical for the wash-sale rule, which only relates them when an author says so. Give both the same group. Silent means identical to itself and nothing else.
- **`hedgeRatio`** — Hedge ratio · `number` · topic
  The fraction of a foreign-market fund's currency exposure it hedges, 0 to 1. Declaring one — even 0 — opts the security's lots into the currency overlay wherever their market is foreign to their account: the unhedged part takes the exchange rate's yearly move, the hedged part earns the policy-rate gap less a small cost. Silent keeps today's behaviour until the plan models the currency, when a silent lot is treated as unhedged (super: a quarter hedged).
- **`hedgeTaxTreatment`** — Hedge tax treatment · `select` · topic
  Whether the fund has made the TOFA hedging election. With it (the default), hedge gains and losses stay in the unit price and are taxed when you sell. Without it they move the distribution: a gain is paid out as ordinary income, and a loss shrinks the distribution, to nothing when it is larger, with the rest carried inside the fund against later years.
- **`taxExemption`** — Coupon tax treatment · `select` · topic
  How this instrument's bond coupons are taxed: fully taxable, Treasury (state-exempt), municipal (federal-exempt), or exempt everywhere. A declared value overrides the lot's.
- **`issuingState`** — Issuing state · `text` · topic
  The municipal issuer's state. The coupon is state-exempt only when it matches the resident's own state, which is the whole reason this is a field and not a flag.
- **`parPerUnit`** — Par per unit · `number` · topic
  Face value of one unit. The units substrate checks its par walk against it.
- **`couponRate`** — Coupon rate · `number` · topic
  Annual coupon as a decimal. Silent falls back to the lot's own, then to the prevailing rate.
- **`couponFrequency`** — Coupon frequency · `select` · topic
  Payments per year. Each firing pays the coupon rate divided by the frequency.
- **`maturityDate`** — Maturity · `date` · topic
  Set makes this an individual bond: the price pulls to par and it redeems on the date. Silent makes it a perpetual bond fund, which never redeems and never rolls.
- **`duration`** — Duration (yr) · `number` · topic
  Modified duration — how far a rate move marks the price. The larger it is, the more of the plan's risk is in rates rather than equities.
- **`zeroCoupon`** — Zero-coupon / OID · `check` · topic
  No cash coupon: the price accretes to par and the accretion is imputed as ordinary income anyway, by the month under monthly earnings, so a lot accretes only while it is held. The tax arrives without the cash, which is the point of modelling it.
- **`inflationLinked`** — Inflation-linked (TIPS) · `check` · topic
  Principal indexes to CPI, and the accretion is imputed ordinary income. Same shape as a zero: taxable before it is spendable.
- **`usTaxVehicle`** — US tax vehicle · `select` · topic
  How the US taxes a holder: as a share, or as a passive foreign investment company under the mark-to-market election, which is what most Australian ETFs and managed funds are for a US person. A PFIC is marked each 31 December: the year's rise in dollar value is ordinary income, a fall is deductible only up to income already included, and the Australian cost base never moves. Silent taxes it as a share and keeps the brokerage warning.
- **`auPriceJune2027`** — Price at 30 Jun 2027 · `number` · topic
  The security's price per unit on 30 June 2027, in its own currency. A plan that starts after that date uses it to value each holding (units × price) for Australia's 2027 deemed sale and reacquisition. Holdings without a unit count, or a security left blank, get an estimate from steady growth between the purchase and the start.

### Events — `event` (7 fields)

Explained in [`help/nodes`](nodes/event.md). 0 field(s) described by a record parameter.

- **`name`** — Label · `text` · topic
  The label shown on the node and in the graph. Free text, for reading — nothing in the engine keys on it.
- **`type`** — Event Type · `select` · topic
  The event type handlers subscribe to. This, not the name, is the wiring: a handler fires when an event of its declared type does, so two events sharing a type are one trigger with two dates. Series sharing a type are also collapsed to one.
- **`color`** — Color · `color` · topic
  Node colour in the graph. Presentation only — useful when a family of related events should read as a family.
- **`enabled`** — Enabled · `checkbox` · topic
  Off suppresses every firing of this event without deleting it, which is the safe way to A/B a mechanic: the node, its handlers and its history all stay where they are.
- **`interval`** — Interval · `select` · topic
  How often a series repeats: monthly, quarterly, semiannual, annually, month-end, quarter-end or year-end. Quarterly counts three months from the start; quarter-end lands on 31 March, 30 June, 30 September and 31 December. Only on a recurring series.
- **`startOffset`** — Start Offset · `number` · topic
  Whole years after the simulation start before the series begins firing. 0 starts immediately; 5 waits five years, which is how a rhythm that begins at retirement is expressed without naming a calendar date.
- **`date`** — Date · `date` · topic
  The single calendar date a one-off event fires on. Outside the run's span it simply never fires — that is not an error, and it is the usual cause of an event whose node never lights up during playback.

### Handlers — `handler` (2 fields)

Explained in [`help/nodes`](nodes/handler.md). 0 field(s) described by a record parameter.

- **`handlerClass`** — Handler Type · `select` · topic
  Which handler implementation this node is. The class decides what the handler does and what configuration it reads; the rest of this form only names and wires it. Changing it on an existing node re-points the same node at different behaviour.
- **`name`** — Label · `text` · topic
  The label shown on the node, in the graph and in Node History. Free text: nothing keys on it, but it is what you will be reading when tracing why an action was emitted, so name it after the decision rather than the mechanism.

### Actions — `action` (6 fields)

Explained in [`help/nodes`](nodes/action.md). 0 field(s) described by a record parameter.

- **`name`** — Label · `text` · topic
  The label on the node and in the graph. Free text — name it after what the action asks for ("sell to fund spending"), because that is what you will read when tracing a chain.
- **`actionClass`** — Action Class · `select` · topic
  Which action implementation this node is. It decides the payload shape and which of the sub-editors below appears; the fields under it belong to the class you pick.
- **`type`** — Type (Discriminator) · `text` · topic
  The discriminator reducers register against, e.g. RECORD_METRIC. This is the wiring, and it is a free-text string on purpose: a type nothing registers for is a legal, silent action rather than an error. Spelling it differently from the reducer's registration is the most common way to author a dead mechanic.
- **`fieldName`** — Field name · `text` · topic
  The state field this action targets. On a field-valued action it is required; on a scripted one it is optional, and leaving it blank lets the script return a partial state instead of a single value.
- **`value`** — Amount · `number` · topic
  The fixed amount this action carries. Left blank where the class allows it, the value is taken from the state or from the emitting handler's context instead — which is what makes one action node serve a whole run rather than one date.
- **`script`** — Script (state, {date, sourceEvent, handlerContext, me}) · `textarea` · topic
  Inline JavaScript run when the action fires, with state, date, sourceEvent, handlerContext and me in scope. For prototyping a mechanic no action class models. Test it with the button beside the box; a script that throws fails the run at that date rather than being skipped.

### Reducers — `reducer` (7 fields)

Explained in [`help/nodes`](nodes/reducer.md). 0 field(s) described by a record parameter.

- **`name`** — Label · `text` · topic
  The label on the node, in the graph and on every journal entry this reducer writes. Free text, and worth choosing well: it is the name you will filter journal entries by.
- **`type`** — Reducer Type · `select` · topic
  Which reducer implementation this node is. It decides what the reducer writes and which sub-editor appears below. Not to be confused with the action type it consumes — that is a registration, made where the action is wired.
- **`priority`** — Priority · `select` · topic
  Where this reducer runs within a single date, lowest first: pre-process (10), cash flow (20), position update (30), cost basis (40), tax calculation (60), tax apply (70), metrics (90), logging (100). Reading a value another reducer has not written yet is a priority mistake, not a logic one, and it shows up as a stale number rather than an error.
- **`accountKey`** — Account Key · `text` · topic
  The state key of the account this reducer credits or debits, e.g. usSavingsAccount. It must name an account the plan actually registered; a key that resolves to nothing leaves the transaction with nowhere to land.
- **`fieldName`** — State field · `text` · topic
  The state field this reducer writes. On a scripted reducer it is optional: blank lets the script return a partial state object and patch several fields at once.
- **`value`** — Fixed value (leave blank to use action/state value) · `number` · topic
  A fixed value to write on every firing. Blank takes the value from the action being applied, or from the state — which is the difference between a reducer that models a rule and one that hard-codes an answer.
- **`script`** — Script (state, action, date) => value | partialState · `textarea` · topic
  Inline JavaScript of the shape (state, action, date), returning a value when a target field is set, or a partial state to merge when it is not. For prototyping. Test it with the button beside the box before running, because a throw here stops the run at that date.

---

## Headless tools (108)

Command-line entry points under `scripts/`. **Purpose** is harvested from each script's
docblock, not re-authored here. Arguments come from each script's declarative
`parseFlags` spec: 93 of 93 entry points carry one (design 108 D6 — all of them).
5 scripts carry no docblock naming themselves and show `(undocumented)`.

### scripts/config-converters/

- **`scripts/config-converters/convert_to_bolden.py`**
  Convert FinSim JSON configuration to Bolden-compatible JSON format
- **`scripts/config-converters/convert_to_projectionlab.py`**
  Convert FinSim JSON configuration to ProjectionLab-compatible JSON format

### scripts/dev/

- **`scripts/dev/build-fx-series.mjs`** — `npm run build:fx-series`
  derive the engine-readable monthly FX series from the pinned
    - `--check` (flag) — report whether the series is in sync; write nothing
- **`scripts/dev/build-help-index.mjs`** — `npm run prebuild`
  regenerate the tier-1 help reference (design 108 phase 1)
    - `--check` (flag) — write nothing; exit 1 if help/REFERENCE.md is not what this run would produce
- **`scripts/dev/build-historical-equity-returns.mjs`**
  designs 102 §4.1 / §6 and 103 §5.3
- **`scripts/dev/build-index.js`** — `npm run build:index`
  regenerate src/index.js, the library entry point (`vite.lib.config.js`)
    - `--check` (flag) — write nothing; exit 1 if src/index.js is not what this run would produce
- **`scripts/dev/check-help.mjs`** — `npm run help:gate`
  the tier-2 gate (design 108 §6)
    - `--strict` (flag) — exit 1 on any structural error or stamp drift (design 108 D5)
    - `--enforce` (list) — report everything, but exit 1 only for these kinds — the phase-4 flip
    - `--kinds` (list) — restrict the REPORT to these topic kinds
    - `--backlog` (flag) — print only the params no topic cites — the phase-4 worklist
    - `--quiet` (flag) — the one-line summary only, no per-item detail (what `npm test` runs)
    - `--template` (string) — print a blank topic of this kind and exit
- **`scripts/dev/check-requirements.js`** — `npm run requirements`
  Scans test files for requirement IDs in test names and reports coverage against the full list defined in docs/requirements.md
    - `--missing` (flag) — list only the uncovered ids
    - `--category` (string) — restrict to one requirement category
- **`scripts/dev/diff-mutation-tracker.mjs`**
  design 78 §5.4 gate
    - `<file>` (string) — scenario export (default: the built-in reference)
    - `--to` (string) — stop at this YYYY-MM-DD
    - `--verbose` (flag) — list every differing path
- **`scripts/dev/help-lookup.mjs`** — `npm run help`
  search the help index from the command line (design 108 §7)
    - `--find` (string) — text to search for (case-insensitive)
    - `--kind` (string, default `all`) — restrict to one surface
    - `--limit` (number, default `25`) — max matches per surface
    - `--brief` (flag) — omit descriptions — just the keys
- **`scripts/dev/migrate-holding-rate-keys.mjs`**
  bring saved scenario exports up to the strict
    - `<files>` (list, repeatable, required) — scenario export(s) to migrate, in place
    - `--dry-run` (flag) — report what would change and write nothing
    - `--quiet` (flag) — print only the totals
- **`scripts/dev/restamp-help.mjs`** — `npm run help:restamp`
  the re-gold half of the tier-2 gate (design 108 §6)
    - `<topic>` (string) — the topic id to restamp
    - `--ref` (string) — restamp only this one reference
    - `--all` (flag) — restamp every topic (a bulk change that really did touch everything)
    - `--dry-run` (flag) — report what would change and write nothing

### scripts/farm/

- **`scripts/farm/farm-arc.mjs`** — `npm run farm:arc`
  a county's ARC-County figures from FSA's published file (design 134 §15.3)
    - `--county` (string) — county name as FSA writes it (e.g. Adams)
    - `--year` (number) — program year (default: the newest file on disk)
    - `--json` (flag) — emit cfg.farm.arcCounties rows as JSON
- **`scripts/farm/farm-calibrate.mjs`** — `npm run farm:calibrate`
  the farm Monte Carlo's spreads from USDA NASS history (design 134 §13.8)
    - `--county` (string) — one Nebraska county (NASS county_name, e.g. HALL); default: all, summarized
    - `--from` (number) — first year used
    - `--harvest` (number, default `10`) — harvest month for the price change (1–12)
    - `--data` (string) — the NASS extract (default: newest in docs/us-farm-markets/)
    - `--json` (flag) — emit the figures as JSON
- **`scripts/farm/farm-export.mjs`** — `npm run farm:export`
  write the farm result export a household plan imports (design 134 §8.2)
    - `--scenario` (string) — farm scenario export ({ scenarios: [...] } or one cfg); default: the demo farm
    - `--index` (number, default `0`) — which scenario in the file
    - `--n` (number, default `0`) — Monte Carlo paths to carry (0 = the deterministic run only)
    - `--enable` (string) — variables to sample: comma-separated keys or key prefixes, or "all" (see npm run farm:mc -- --list)
    - `--out` (string) — write the export here; without it, a dry run that prints the table
    - `--verbose` (flag) — show the simulation's own console output
- **`scripts/farm/farm-mc.mjs`** — `npm run farm:mc`
  Monte Carlo over one farm season (design 134 phase 2)
    - `--scenario` (string) — farm scenario export ({ scenarios: [...] } or one cfg); default: the demo farm
    - `--index` (number, default `0`) — which scenario in the file
    - `--n` (number, default `200`) — number of paths
    - `--enable` (string) — variables to sample: comma-separated keys or key prefixes (farm.price.), or "all"
    - `--machinery-basis` (string, default `CUSTOM`, one of CUSTOM|ACTUAL) — machinery in the nets shown: custom-hire rates, or the real machinery figure
    - `--list` (flag) — list the variables and exit
    - `--json` (flag) — emit the runs and summary as JSON
    - `--verbose` (flag) — show the simulation's own console output
- **`scripts/farm/farm-price-history.mjs`** — `npm run farm:price-history`
  write the farm charts' price history from USDA NASS (design 134
    - `--from` (number) — first year written
    - `--data` (string) — the NASS extract (default: newest in docs/us-farm-markets/)
    - `--check` (flag) — exit 1 if the data file is not what the extract gives; write nothing
- **`scripts/farm/farm-report.mjs`** — `npm run farm:report`
  run one farm season and print its job-cost and cash reports (design 134)
    - `--scenario` (string) — farm scenario export ({ scenarios: [...] } or one cfg); default: the demo farm
    - `--index` (number, default `0`) — which scenario in the file
    - `--machinery-basis` (string, default `CUSTOM`, one of CUSTOM|ACTUAL) — machinery in the job-cost net: custom-hire rates, or the real machinery figure
    - `--json` (flag) — emit the reports as JSON
    - `--verbose` (flag) — show the simulation's own console output
- **`scripts/farm/farm-workbook.mjs`** — `npm run farm:workbook`
  import the owners' yearly job-cost workbook into a farm scenario
    - `--dir` (string) — folder holding Fields, Admin, Direct Expenses and Income CSVs
    - `--crop-year` (number) — the crop year (default: the first 20xx in the folder or file names)
    - `--out` (string) — output scenario file (default: <dir>/farm-<year>.json)
    - `--contract-operator` (string) — operator id the forward contracts belong to, or PRO_RATA
    - `--loan-operator` (string) — operator id who pays the loans, or PRO_RATA
    - `--price` (list, default ``) — CROP=\$/bu for grain not under contract (default: latest NASS)
    - `--county` (string) — the farm's county, e.g. Wayne: Farm MC draws its NASS yield years
    - `--sale-date` (string) — YYYY-MM-DD the unpriced grain is sold (default: each crop's harvest)
    - `--check` (flag) — print advisories and the reconciliation; write nothing
    - `--json` (flag) — emit the result as JSON
- **`scripts/farm/farm-yield-history.mjs`** — `npm run farm:yield-history`
  write the farm Monte Carlo's historical yield years from USDA NASS
    - `--data` (string) — the NASS extract (default: newest in docs/us-farm-markets/)
    - `--check` (flag) — exit 1 if the data file is not what the extract gives; write nothing
- **`scripts/farm/xlsx-to-csv.py`**
  : write each sheet of an .xlsx workbook as a CSV, the input that

### scripts/lab/

- **`scripts/lab/allocation-report.mjs`**
  asset allocation over time, as one HTML page
    - `--scenario` (string) — workbench export to run (default: the built-in synthetic scenario)
    - `--index` (number, default `0`) — which scenario inside that file
    - `--out` (string, default `scenarios/allocation-report.html`) — output path
    - `--csv` (flag) — also write the raw cube beside the page as .csv
    - `--open` (flag) — open the result when done (macOS)
- **`scripts/lab/attribute-ruin.mjs`**
  WHICH harvested lever made the baked plan insolvent?
    - `<file>` (string, default `scenarios/fin-sim-die-with.json`) — scenario export to attribute
    - `--only` (list) — run only these arm keys
    - `--scenario` (string) — scenario NAME inside that file (default: the first)
- **`scripts/lab/calibrate-fx.mjs`** — `npm run calibrate:fx`
  estimate the FX process parameters from the packaged historical
    - `--from` (string) — window start YYYY-MM (default: the post-float month)
    - `--to` (string) — window end YYYY-MM (default: the last observation)
    - `--compare` (flag) — fit the standard window set instead of one window
    - `--json` (flag) — machine-readable output
- **`scripts/lab/cape-horizon.mjs`**
  the S&P 500's real return over the next 10–40 years against its
    - `--csv` (string) — the Shiller monthly CSV (relative to the repo root)
    - `--horizons` (list, default `10,20,30,40`) — horizons in years
    - `--cape` (list, default `25,35,40,45`) — CAPE values to evaluate each fit at
    - `--json` (flag) — machine-readable output
- **`scripts/lab/energy-share-measurement.mjs`**
  design 126 §4.4, G2 step 0
- **`scripts/lab/epoch-solvency.mjs`**
  did the CONTROLLER ever project ruin? (design/80 Q5)
    - `<file>` (string, default `scenarios/fin-sim-die-with.json`) — scenario export to re-decide
    - `--levers` (list, default `SPENDING`) — lever keys the solver may move
    - `--epochs` (number, default `10`) — decision epochs
    - `--budget` (number, default `24`) — solver budget per epoch
    - `--seed` (number, default `1`) — RNG seed
    - `--step-years` (number, default `1`) — years between epochs
    - `--goal` (string, default `DIE_WITH_TARGET`) — optimization objective key
    - `--solver` (string, default `CEM`) — solver key
    - `--spend-range` (string) — lo:hi[:step] bound on the spending lever
    - `--scenario` (string) — scenario NAME inside that file (default: the first)
    - `--no-feasibility-first` (flag) — reproduce PRE-design-80-U2 ranking
    - `--no-harvest` (flag) — skip the harvest step at the end
- **`scripts/lab/frontier.mjs`**
  find the edge of solvency along ONE lever
    - `<mode>` (string, required) — which frontier to trace
    - `--lo` (number) — range low (default: the mode's own)
    - `--hi` (number) — range high (default: the mode's own)
    - `--step` (number) — range step (default: the mode's own)
    - `--bisect` (flag) — bisect to the edge instead of stepping the whole range
    - `--person` (string, default `primary`) — person the mode applies to
    - `--levers` (string) — lever bag applied to every case: inline JSON or a file
    - `--scenario` (string) — base scenario export; omitted ⇒ the synthetic default
    - `--index` (number, default `0`) — scenario index in that file
    - `--json` (flag) — machine-readable output
- **`scripts/lab/fx-equity-correlation.mjs`** — `npm run fx:equity-correlation`
  how the AUD moves with the US share market, on the model's
    - `--json` (flag) — machine-readable output
- **`scripts/lab/fx-long-run.mjs`**
  the long-run USD/AUD each forecaster implies under the model's own path
    - `--start` (number) — today's USD/AUD (the plan's start)
    - `--speed` (number, default `0.114`) — FX reversion speed k, per year
- **`scripts/lab/glidepath-corners.mjs`**
  audit a baked glidepath for anchors that zero an asset
    - `--scenario` (string, default `scenarios/fin-sim-scenarios.json`) — workbench export
    - `--name` (string) — scenario inside that file (default: the first with a glidepath)
    - `--run` (flag) — price each corner against a smoothed counterfactual
    - `--seeds` (number, default `0`) — re-price over n stochastic seeds (implies --run)
    - `--material` (number, default `0.05`) — share at or above which a class counts as a position
- **`scripts/lab/gold-correlation.mjs`**
  what gold's annual return has moved with, by era (design 131 §2)
    - `--json` (string) — also write every statistic to this JSON file
- **`scripts/lab/gold-model-check.mjs`**
  design 131 gate G2: does the MODEL's gold behave like history's?
    - `--seeds` (number, default `40`) — paths (seeds 1..n), 42 years each
    - `--no-replay` (flag) — run with goldReplay off (the comparison arm)
    - `--vol` (number) — goldReturnVol (default: the param default)
- **`scripts/lab/hedge-horizon.mjs`**
  the model's minimum-variance currency hedge ratio by holding period
    - `--seeds` (int, default `200`) — seeds per ρ (1..N)
    - `--rho` (list, default `-0.54,0,0.16`) — fxEquityCorrelation values
    - `--workers` (int, default `8`) — worker processes
    - `--out` (string) — save the per-path rows (JSONL)
    - `--in` (string) — analyse saved rows instead of running
- **`scripts/lab/paired-delta.mjs`**
  re-report a `variant-grid` run as PAIRED DIFFERENCES
    - `--spec` (string) — the grid spec
    - `--results` (string) — what `variant-grid --out` wrote
    - `--pair` (string) — axis name to pair on
    - `--metric` (string, default `afterTaxNW`) — metric to difference
- **`scripts/lab/perf-path.mjs`**
  what one path costs, headless
    - `--scenario` (string) — plan to run (default: the built-in synthetic plan)
    - `--index` (number, default `0`) — which scenario inside that file
    - `--telemetry` (string, default `off`)
    - `--undo` (flag) — keep the undo log (design 139), as the workbench does
    - `--reps` (number, default `5`) — paths to time; the first warms the JIT and is dropped when reps > 1
    - `--profile` (flag) — profile one more path: top functions, and state-utils time by the engine function that called it
    - `--ab` (string) — another checkout to compare against, alternating child processes
    - `--rounds` (number, default `3`) — with --ab: how many times to alternate the two trees
    - `--tree` (string) — (internal) the tree whose src/ runs the path
    - `--json` (flag) — (internal) print one JSON result line
- **`scripts/lab/replay-vs-bake.mjs`**
  did the RUN go broke, or did the HARVEST of it? (design/80 F6)
    - `--decisions` (string, default `scenarios/fin-sim-decisions.json`) — decision record file
    - `--scenario` (string, default `scenarios/fin-sim-die-with.json`) — scenario export
    - `--scenario-name` (string) — scenario NAME inside that file (default: the first)
    - `--run` (string) — runId to replay (default: the last recorded)
- **`scripts/lab/roth-ledger.mjs`**
  what does the Roth actually COST, year by year? (design 84 P3 / G3)
    - `--scenario` (string) — base scenario export; omitted ⇒ the synthetic default
    - `--index` (number, default `0`) — scenario index in that file
    - `--levers` (string) — lever bag as inline JSON (see lib/variant.mjs)
    - `--csv` (string) — also write the rows here as CSV
- **`scripts/lab/run-attribute.mjs`** — `npm run run:attribute`
  which lever did the work? (design 81 §10)
    - `--scenario` (string, default `scenarios/fin-sim-die-with.json`) — scenario carrying the run
    - `--scenario-name` (string) — scenario NAME inside that file (default: the first)
    - `--run` (string) — runId (default: the scenario's selection)
    - `--only` (list, default ``) — restrict to these levers
- **`scripts/lab/run-branch.mjs`** — `npm run run:branch`
  one counterfactual against a recorded run (design 81 §10)
    - `--scenario` (string, default `scenarios/fin-sim-die-with.json`) — scenario carrying the run
    - `--scenario-name` (string) — scenario NAME inside that file (default: the first)
    - `--run` (string) — runId (default: the scenario's selection)
    - `--at` (string) — the date the change takes over (required)
    - `--set` (string, default ``) — LEVER:key=value, or key=value when only one lever decides it
- **`scripts/lab/run-inspect.mjs`** — `npm run run:inspect`
  what does this recorded run decide, and when? (design 81 §10)
    - `--scenario` (string, default `scenarios/fin-sim-die-with.json`) — scenario export
    - `--scenario-name` (string) — scenario NAME inside that file (default: the first)
    - `--run` (string) — runId (default: the scenario's selection, or the only one)
    - `--at` (string) — show the decisions IN FORCE at this date instead of the table
    - `--list` (flag) — list the scenario's recorded runs and stop
- **`scripts/lab/run-replay.mjs`** — `npm run run:replay`
  the A / A′ / B table (design 81 §10; generalises `replay-vs-bake.mjs`)
    - `--scenario` (string, default `scenarios/fin-sim-die-with.json`) — scenario carrying the run
    - `--scenario-name` (string) — scenario NAME inside that file (default: the first)
    - `--run` (string) — runId (default: the scenario's selection)
    - `--decisions` (string) — decision-record export, for the A and A′ terms
    - `--tolerance` (string, default `0.005`) — B≡A′ tolerance, as a fraction of A′
- **`scripts/lab/run-seeds.mjs`** — `npm run run:seeds`
  is the recorded plan robust, or was it lucky? (design 81 §10)
    - `--scenario` (string, default `scenarios/fin-sim-die-with.json`) — scenario carrying the run
    - `--scenario-name` (string) — scenario NAME inside that file (default: the first)
    - `--run` (string) — runId (default: the scenario's selection)
    - `--seeds` (list, default `1,2,3,4,5`) — randomSeed values
- **`scripts/lab/run-sweep.mjs`** — `npm run run:sweep`
  N branches of one decision, ranked (design 81 §10)
    - `--scenario` (string, default `scenarios/fin-sim-die-with.json`) — scenario carrying the run
    - `--scenario-name` (string) — scenario NAME inside that file (default: the first)
    - `--run` (string) — runId (default: the scenario's selection)
    - `--at` (string) — the date the change takes over (required)
    - `--key` (string) — LEVER:key, or key when only one lever decides it (required)
    - `--values` (list, default ``) — comma-separated values to try
    - `--markdown` (flag) — also print a markdown table
- **`scripts/lab/score-decomposition.mjs`**
  WHY did the controller commit an infeasible plan?
    - `<file>` (string, default `scenarios/fin-sim-die-with.json`) — scenario export to decompose
    - `--epochs` (number, default `24`) — decision epochs
    - `--budget` (number, default `20`) — solver budget per epoch
    - `--seed` (number, default `1`) — RNG seed
    - `--levers` (list, default `SPENDING,ROTH,ALLOCATION_MIX,DRAWDOWN_WEIGHTS,DRAWDOWN_SLEEVE,DRAWDOWN_XBORDER,DRAWDOWN_WITHINTIER,BOND_LADDER`) — lever keys the solver may move
    - `--spend-range` (string, default `7000:10000`) — lo:hi[:step] bound on the spending lever
    - `--goal` (string, default `DIE_WITH_TARGET_LIQUID`) — optimization objective key
    - `--solver` (string, default `CEM`) — solver key
    - `--scenario` (string) — scenario NAME inside that file (default: the first)
- **`scripts/lab/sequence-risk/arms.mjs`**
  design 97 §20.7, the four arms
- **`scripts/lab/sequence-risk/export-json.mjs`**
  write an arm's cfg as a workbench-importable scenario export
- **`scripts/lab/sequence-risk/mc-worker.mjs`**
  one shard of design 97 §20's paired run
    - `<files>` (list, repeatable, required) — the jobs file to read and the rows file to write
- **`scripts/lab/sequence-risk/run-deterministic.mjs`**
  design 97 §20.6/§20.7, the readable case
    - `--crash` (number, default `2032`) — crash year
    - `--shock` (string, default `MARKET_CRASH_2008_LITE`) — shock preset
    - `--no-shock` (flag) — run the arms with no shock at all
    - `--from` (number) — first reported year (default: crash − 2)
    - `--to` (number) — last reported year (default: crash + 6)
    - `--export-json` (flag) — export the arms as scenario JSON instead of reporting
    - `--export-to` (string) — path for --export-json (default: derived from the arms and shock)
    - `--export-arms` (list, default `A,B,C,D`) — arms to export
- **`scripts/lab/sequence-risk/run-mc.mjs`**
  design 97 §20.7/§20.8, the study
    - `--n` (number, default `300`) — paths per arm
    - `--vol` (number, default `0.18`) — equity return volatility
    - `--shock` (string) — shock preset to land on the crash year
    - `--crash` (number, default `2032`) — crash year
    - `--out` (string) — directory to write per-arm JSON into
    - `--spend` (number) — monthly spend override (§20.6's calibration, re-checkable)
    - `--workers` (number, default `8`) — worker processes
- **`scripts/lab/sequence-risk/scenario.mjs`**
  design 97 §20.6, the MINIMAL scenario
- **`scripts/lab/spend-ceiling.mjs`**
  how far over the open-loop affordable line did the harvest
    - `<file>` (string, default `scenarios/fin-sim-die-with.json`) — scenario export to search
    - `--iters` (number, default `7`) — bisection iterations
    - `--from-age` (number) — treat bands from this age as MPC-decided (default: by amount)
    - `--scenario` (string) — scenario NAME inside that file (default: the first)
- **`scripts/lab/spending-mc.mjs`**
  what the plan costs, as a DISTRIBUTION
    - `--scenario` (string) — workbench export to run (default: the built-in synthetic scenario)
    - `--index` (number, default `0`) — which scenario inside that file
    - `--n` (number, default `25`) — paths
    - `--shock` (flag) — enable the manufactured-crash variables
    - `--no-recentre` (flag) — skip re-centring the MC variables on the scenario (rarely wanted)
    - `--tax-threshold` (list, default `0.4,0.5,0.6`) — report P(tax share > f) at each of these
    - `--json` (string) — also write the raw per-path summaries + the aggregate here
- **`scripts/lab/spending-report.mjs`**
  what the plan actually costs, as one HTML page
    - `--scenario` (string) — workbench export to run (default: the built-in synthetic scenario)
    - `--index` (number, default `0`) — which scenario inside that file
    - `--out` (string, default `scenarios/spending-report.html`) — output path
    - `--csv` (flag) — also write the raw cube beside the page as .csv
    - `--open` (flag) — open the result when done (macOS)
- **`scripts/lab/spending-trace.mjs`**
  what an adaptive spending rule actually COSTS you
    - `--strategy` (string) — FIXED | GUARDRAIL | EXPLICIT_BANDS | … (default: leave as authored)
    - `--returns` (list, default `0.08,0.06,0.05,0.04`) — equity returns to trace
    - `--levers` (string) — lever bag applied to every case: inline JSON or a file (see lib/variant.mjs)
    - `--years` (list) — report years (default: evenly spaced across the horizon)
    - `--country` (string, default `US`) — inflation accumulator to deflate by
    - `--scenario` (string) — base scenario export; omitted ⇒ the synthetic default
    - `--index` (number, default `0`) — scenario index in that file
    - `--json` (flag) — machine-readable output
- **`scripts/lab/stock-bond-correlation.mjs`**
  the annual stock–bond correlation by era (design 129 §1)
- **`scripts/lab/study-report.mjs`**
  read a finished study directory and render it as one HTML page
    - `--dir` (string) — REQUIRED. directory of out-*.json grids and mc-out*/ arm dirs
    - `--out` (string) — output path (default <dir>/report.html)
    - `--scenario` (string) — scenario file to freshness-check against
    - `--pairs` (string) — "a:b,c:d" MC arm pairs (default: report-config.json, else vs the first arm)
    - `--open` (flag) — open the result when done (macOS)
- **`scripts/lab/variant-grid.mjs`**
  run an N-dimensional grid of scenario variants and table it
    - `--spec` (string) — the grid spec
    - `--out` (string) — write the results JSON here (what paired-delta reads)
    - `--workers` (number, default `8`) — worker processes
    - `--scenario` (string) — base scenario export; omitted ⇒ the synthetic default
    - `--index` (number, default `0`) — scenario index in that file
    - `--json` (flag) — machine-readable output
- **`scripts/lab/verify-harvest.mjs`** — `npm run verify:harvest`
  does the baked scenario reproduce the run? (design/39 §13.7)
    - `<levers>` (list, default `SPENDING`) — lever keys to harvest
    - `--goal` (string, default `MAX_NET_WORTH`) — optimization objective key
    - `--seeds` (list, default `1`) — RNG seeds
    - `--epochs` (number, default `5`) — decision epochs
    - `--budget` (number, default `24`) — solver budget per epoch
    - `--solver` (string, default `CEM`) — solver key
    - `--birth` (string, default `1978-04-15`) — birth date the ages are taken from
    - `--resolve` (flag) — re-solve at each epoch (the VoTV arm)
    - `--votv` (flag) — alias for --resolve
- **`scripts/lab/verify-mpc-lever.mjs`**
  Headless verification harness for the design-58 MPC / online-control levers
    - `<lever>` (string, default `all`) — which lever to verify
- **`scripts/lab/verify-spending-stream.mjs`**
  the gate of design 136 decision 5 (#813)
    - `--scenario` (string) — plan to run MC paths of (default: the built-in synthetic scenario)
    - `--index` (number, default `0`) — which scenario inside that file
    - `--seeds` (list, default `1,2,3,4,5`) — MC path seeds (1-based) to compare
    - `--no-goldens` (flag) — skip the goldens
- **`scripts/lab/votv.mjs`** — `npm run votv`
  is time-variation actually worth anything? (design/39 §13.13.3)
    - `<levers>` (list, default `SPENDING`) — lever keys to price
    - `--goal` (string, default `MAX_NET_WORTH`) — optimization objective key
    - `--seeds` (list, default `1`) — RNG seeds
    - `--epochs` (number, default `5`) — decision epochs
    - `--budget` (number, default `24`) — solver budget per epoch
    - `--solver` (string, default `CEM`) — solver key
    - `--birth` (string, default `1978-04-15`) — birth date the ages are taken from

### scripts/montecarlo/

- **`scripts/montecarlo/mc-report.mjs`**
  turn raw Monte Carlo arm output into a decision
    - `--dir` (string) — directory of per-arm JSON files
    - `--pairs` (string) — comma-separated a:b comparisons (default: every arm against the first)
    - `--metric` (string, default `afterTaxNW`) — money metric to table
    - `--thresholds` (string) — JSON file of mix thresholds
    - `--floor` (flag) — report against the spending floor
    - `--html` (string) — write the mix report HTML here
    - `--json` (flag) — structured output
- **`scripts/montecarlo/mc-run.mjs`**
  run Monte Carlo ARMS from a spec and write raw per-path results
    - `--arms` (string) — REQUIRED. { base, arms } spec file
    - `--out` (string) — REQUIRED. one <armKey>.json per arm is written here
    - `--n` (number, default `400`) — paths per arm
    - `--only` (list, default ``) — comma-separated subset of arms to run
    - `--scenario` (string) — base scenario export; omitted => synthetic
    - `--index` (number, default `0`) — scenario index in that file
    - `--paths` (flag) — stochastic year-by-year equity returns (real sequence risk)
    - `--vol` (number, default `0.18`) — equity return vol when --paths
    - `--drift` (string, default `GEOMETRIC`, one of GEOMETRIC|NONE) — return anchor reading
    - `--property-paths` (flag) — stochastic property appreciation path
    - `--shock` (flag) — manufactured single crash: shocks[0]'s severity sampled, date drawn over the run
    - `--shock-window` (string) — with --shock: arrival window in years from the start, e.g. 0-15
    - `--no-recentre` (flag) — skip the check that MC centers match the scenario
    - `--mix` (flag) — also record the per-year asset mix
    - `--spending` (flag) — also record classified spending — forces diffs telemetry, ~1.3x
    - `--consumption` (flag) — also record each path's real spending per calendar year (free)
    - `--equity-starts` (string, one of random|rolling) — historical bootstrap start years: rolling = path i opens with the window's i-th year (design 133 §4.3)
- **`scripts/montecarlo/mc-trace.mjs`**
  replay ONE Monte Carlo path of one arm with the journal on
    - `--arms` (string) — REQUIRED. the { base, arms } spec mc-run was given
    - `--arm` (string) — REQUIRED. which arm
    - `--seed` (number) — REQUIRED. the arm row's seed (1-based)
    - `--scenario` (string) — base scenario export; omitted => synthetic
    - `--index` (number, default `0`) — scenario index in that file
    - `--paths` (flag) — as mc-run: stochastic year-by-year equity returns
    - `--vol` (number, default `0.18`) — as mc-run: equity return vol when --paths
    - `--drift` (string, default `GEOMETRIC`, one of GEOMETRIC|NONE) — as mc-run
    - `--property-paths` (flag) — as mc-run: stochastic property appreciation path
    - `--shock` (flag) — as mc-run: manufactured single crash
    - `--no-recentre` (flag) — as mc-run: skip the MC-centre check
    - `--actions` (list, default `POOL_FLOW_APPLY,REBALANCE_TO_TARGET_APPLY`) — journal action types to list in full
    - `--check` (string) — the arm's mc-run output file, to verify this path against
    - `--out` (string) — output file (default stdout)

### scripts/probes/

- **`scripts/probes/fit-shock-presets.mjs`**
  refit each equity shock preset's drag and recovery curve so the
    - `--only` (string) — comma-separated preset keys (default: every preset with a target)
    - `--cadence` (string, default `MONTHLY`) — equityEarningsCadence to fit under
    - `--seed` (number, default `127`) — seed for the search's random starts
- **`scripts/probes/measure-shock-history.mjs`**
  derive the empirical numbers behind SHOCK_LIBRARY
    - `--write` (flag) — write the measured figures back into the source file
- **`scripts/probes/probe-904-limitation.mjs`**
  what the §904 limitation actually did, year by year
    - `--to` (string) — stop at this YYYY-MM-DD instead of the scenario's simEnd
    - `--json` (flag) — machine-readable output
    - `--scenario` (string) — base scenario export; omitted ⇒ the synthetic default
    - `--index` (number, default `0`) — scenario index in that file
- **`scripts/probes/probe-988-method-dispersion.mjs`** — `npm run probe:988-method`
  design 87 G6's DECIDING measurement
    - `--seeds` (number, default `40`) — seeds per method
    - `--vol` (number, default `0.1`) — FX volatility
    - `--reversion` (number, default `0.5`) — FX reversion speed
    - `--move-year` (number) — residency move year override
    - `--au-rental` (flag) — add an AU rental position
    - `--json` (string) — write the structured result here
    - `--scenario` (string) — base scenario export; omitted ⇒ the synthetic default
    - `--index` (number, default `0`) — scenario index in that file
- **`scripts/probes/probe-au-cgt-attribution.mjs`**
  _(undocumented — no docblock names this file)_
    - `--fy` (number, default `2031`) — Australian financial year
    - `--scenario` (string) — base scenario export; omitted ⇒ the synthetic default
    - `--index` (number, default `0`) — scenario index in that file
- **`scripts/probes/probe-bucket-cover.mjs`**
  the three-pool ("bucket") cover schedule, year by year
    - `--years` (number, default `5`) — target years of cover
    - `--from` (number, default `2027`) — first reported year
    - `--to` (number, default `2050`) — last reported year
    - `--pay-source` (string) — account the loan payment draws from
    - `--io-until` (number) — hold the loan interest-only until this year
    - `--loan` (string, default `auHousePropertyLoan`) — loan key to vary
    - `--no-pin-fx` (flag) — let FX float instead of pinning it
    - `--keep-shocks` (flag) — keep the scenario's own shocks
    - `--scenario` (string) — base scenario export; omitted ⇒ the synthetic default
    - `--index` (number, default `0`) — scenario index in that file
- **`scripts/probes/probe-bucket-sequencing.mjs`**
  is the plan actually DRAINING its buckets in order?
    - `--from` (number, default `2027`) — first reported year
    - `--to` (number, default `2045`) — last reported year
    - `--offset-priority` (string) — offset priority override
    - `--no-pin-fx` (flag) — let FX float instead of pinning it
    - `--no-shocks` (flag) — strip the scenario shocks
    - `--scenario` (string) — base scenario export; omitted ⇒ the synthetic default
    - `--index` (number, default `0`) — scenario index in that file
- **`scripts/probes/probe-claims-as-placement.mjs`**
  what does joining pool CLAIMS to PLACEMENT cost?
    - `--slack-years` (number, default `8`) — years of slack to allow
    - `--as-of` (string, default `2039-09-01`) — as-of date
    - `--scenario` (string) — base scenario export; omitted ⇒ the synthetic default
    - `--index` (number, default `0`) — scenario index in that file
- **`scripts/probes/probe-consumption-intent-gap.mjs`**
  design 89 §5.1 step A, and the step-D regression
    - `--stress` (number, default `1`) — stress multiplier on the intent
    - `--scenario` (string) — base scenario export; omitted ⇒ the synthetic default
    - `--index` (number, default `0`) — scenario index in that file
- **`scripts/probes/probe-equity-process-fit.mjs`**
  design 102 §2
    - `--paths` (number, default `2000`) — simulated paths per model
    - `--seed` (number, default `7`) — RNG seed
    - `--from` (number) — first historical year of the window to measure (default: the whole series)
- **`scripts/probes/probe-fito-handoff.mjs`**
  design 83 G5
    - `--to` (string) — stop at this YYYY-MM-DD instead of the scenario's simEnd
    - `--json` (flag) — machine-readable output
    - `--scenario` (string) — base scenario export; omitted ⇒ the synthetic default
    - `--index` (number, default `0`) — scenario index in that file
- **`scripts/probes/probe-foreign-property-cgt.mjs`** — `npm run probe:foreign-property-cgt`
  End-to-end runtime check for design 62 §5 (Gap 3): the foreign (US) house of an AU resident is stepped up at the move and AU-assessed on sale, net of the AU main-residence exemption
- **`scripts/probes/probe-inflation-joint.mjs`**
  design 103 §2
- **`scripts/probes/probe-market-index-cost.mjs`**
  what the market index costs a run (design 101 §6.2)
    - `--name` (string, default `cross-border-reference`) — built-in scenario to time
    - `--runs` (number, default `6`) — timed runs
- **`scripts/probes/probe-offset-payment-drain.mjs`**
  design 97 §20, integrity check 2
- **`scripts/probes/probe-payload-gate-diff.mjs`**
  what wiring the manifest gate would change
    - `<years>` (number, default `44`) — horizon in years
- **`scripts/probes/probe-pool-gate-foresight.mjs`**
  design 97 §20, integrity check 1
    - `--seed` (number, default `7`) — RNG seed
    - `--vol` (number, default `0.25`) — equity return volatility
- **`scripts/probes/probe-prime-inflation.mjs`**
  design 104 §2
- **`scripts/probes/probe-refill-laundering.mjs`**
  does the DRAW ORDER survive the REBALANCER?
    - `--from` (number, default `2027`) — first reported year
    - `--to` (number, default `2042`) — last reported year
    - `--shock` (string) — shock preset to inject
    - `--shock-year` (number) — year the shock lands
    - `--b-tail` (string, default `equity`, one of equity|bonds) — arm B's tail sleeve
    - `--no-pin-fx` (flag) — let FX float instead of pinning it
    - `--no-shocks` (flag) — strip the scenario shocks
    - `--scenario` (string) — base scenario export; omitted ⇒ the synthetic default
    - `--index` (number, default `0`) — scenario index in that file
- **`scripts/probes/probe-regold-additive.mjs`**
  is a regold ONLY added keys? (design 101 §6.3)
    - `--removals` (string) — removal spec to check against
- **`scripts/probes/probe-residency-cgt.mjs`** — `npm run probe:residency-cgt`
  Headless probe / regression check for the AU residency-change CGT holding-period gate (design 62 §4, Gap 1), driving the REAL production code paths: - AccountService.recordResidencyChange — s855-45 deemed-acquisition step-up + per-country deemed-acquisition date stamp - consumeHoldingsFifo — realized basis + the discountable-gain split (≥12 months from the deemed-acquisition date) - AuTaxRates2025.computeTax / _cgtRelief — the pre-2027 Division 115 50% discount, now applied only to the eligible slice
- **`scripts/probes/probe-return-autocorrelation.mjs`**
  design 97 §20.9
    - `--n` (number, default `40`) — years per world
    - `--vol` (number, default `0.18`) — equity return volatility
- **`scripts/probes/probe-security-registry-clone-cost.mjs`**
  design 94 §6.4's deciding measurement
    - `--step-to` (string, default `2035-01-01`) — end date for the end-to-end arm
    - `--iters` (number, default `2000`) — micro-benchmark iterations
    - `--counts` (list, default `5,20,50`) — security counts to benchmark
    - `--levels` (list, default `off,journal,metrics,full`) — telemetry levels
    - `--reps` (number, default `3`) — repetitions per cell
    - `--n` (number, default `20`) — end-to-end runs
    - `--no-end-to-end` (flag) — skip the end-to-end arm
    - `--scenario` (string) — base scenario export; omitted ⇒ the synthetic default
    - `--index` (number, default `0`) — scenario index in that file
- **`scripts/probes/probe-spending-composition.mjs`**
  design 89 §3, §4 and §10, reproducible
    - `--scenario` (string) — base scenario export; omitted ⇒ the synthetic default
    - `--index` (number, default `0`) — scenario index in that file
- **`scripts/probes/probe-step3-regold-delta.mjs`**
  _(undocumented — no docblock names this file)_
- **`scripts/probes/probe-tax-payment-tax-leak.mjs`** — `npm run probe:tax-payment-leak`
  Quantifies the SECOND-ORDER TAX generated when a tax bill is paid by liquidating assets — the tax on the sale that funds the tax
    - `--stress` (flag) — run the stressed arm
    - `--scenario` (string) — base scenario export; omitted ⇒ the synthetic default
    - `--index` (number, default `0`) — scenario index in that file
- **`scripts/probes/probe-unitised-equity-rounding.mjs`**
  design 94 §9.3's deciding measurement
    - `--positions` (number, default `20000`) — positions to simulate
    - `--years` (number, default `44`) — horizon in years
    - `--seed` (number, default `12345`) — RNG seed
    - `--par` (number, default `100`) — par value per unit (design 93 §5b's PAR_PER_UNIT)
- **`scripts/probes/probe-wash-sale-materiality.mjs`**
  _(undocumented — no docblock names this file)_
    - `<seeds>` (number, default `25`) — seeds to run
- **`scripts/probes/prototype-crossborder-allocation-scope.mjs`**
  _(undocumented — no docblock names this file)_
    - `--years` (number, default `30`) — horizon in years
    - `--gold-au` (number, default `0.15`) — gold share of the AU side (AU's 50% CGT discount)
- **`scripts/probes/prototype-rebalance-cadence.mjs`**
  _(undocumented — no docblock names this file)_
    - `--paths` (number, default `3000`) — simulated paths
    - `--years` (number, default `40`) — horizon in years
    - `--ltcg` (number, default `0.15`) — long-term capital gains rate (0.20, 0.28 collectible)
    - `--no-crash` (flag) — run without the mid-horizon crash
    - `--crash-year` (number, default `12`) — year the crash lands
    - `--seed` (number, default `12648430`) — RNG seed
    - `--target` (number, default `0.6`) — target equity share
- **`scripts/probes/shock-path-engine.mjs`**
  the EMERGENT equity path of every shock preset, measured by running
    - `--write` (flag) — write the generated table back into the source file
    - `--start-sensitivity` (flag) — also report sensitivity to the start date
    - `--cadence` (string, default `MONTHLY`) — equityEarningsCadence the probe runs (design 127): MONTHLY or ANNUAL

### scripts/scenario/

- **`scripts/scenario/audit-scenario.mjs`**
  Headless scenario *auditor* — a QA/sanity-check companion to run-scenario.mjs
    - `<file>` (string, required) — scenario export to audit
    - `--accounts` (list, default ``) — per-action balance-change ledgers for these state keys ("*" = all)
    - `--to` (string) — stop at this YYYY-MM-DD instead of the scenario's simEnd
    - `--first` (flag) — audit only the first scenario if the file holds several
    - `--json` (flag) — emit machine-readable JSON (e.g. to save a regression baseline)
- **`scripts/scenario/diff-scenarios.mjs`** — `npm run diff`
  Answers "where and when do these two scenarios diverge?" — the question run-scenario.mjs cannot, because it only compares *final* summary rows and account balances
    - `<files>` (list, repeatable) — exactly two scenario exports
    - `--at` (string) — point-diff date YYYY-MM-DD (default: simEnd)
    - `--track` (flag) — annual delta series instead of a point diff
    - `--from` (number) — track start year (default: simStart's year)
    - `--fields` (list) — track these dotted state paths (default: net worth, net liquidity, cumulative taxes, cumulative consumption)
    - `--top` (number, default `25`) — point mode: show N largest deltas
    - `--eps` (number, default `1`) — ignore deltas smaller than this
    - `--json` (flag) — machine-readable output
- **`scripts/scenario/import-farm.mjs`** — `npm run import:farm`
  one operator's farm results become a household plan's business income
    - `--farm` (string) — farm result export (npm run farm:export -- --out FILE) (required)
    - `--operator` (string) — the operator id in the export (required)
    - `--person` (string) — the person in the plan who files that Schedule F (required)
    - `--into` (string) — workbench export holding the household plan (required)
    - `--out` (string) — where to write; omitted ⇒ dry run, writes nothing
    - `--index` (number, default `0`) — which scenario in --into
    - `--start` (string) — first year the row pays from, YYYY-MM-DD (default: 1 January of the crop year)
    - `--end` (string) — last day the row pays, YYYY-MM-DD (default: to the end of the plan)
    - `--row-id` (string) — the business-income row id (default farm-<operator>)
    - `--name` (string) — the new scenario record's name
    - `--id` (string) — the new scenario record's id
    - `--replace` (flag) — patch --index in place instead of appending a copy (chained imports)
    - `--force` (flag) — write even though errors were reported
- **`scripts/scenario/import-quicken.mjs`** — `npm run import:quicken`
  a Quicken portfolio export becomes a scenario's accounts
    - `--csv` (string) — Quicken portfolio export, WITH lots (required)
    - `--map` (string) — JSON mapping file (required)
    - `--into` (string) — workbench export to splice into; omitted ⇒ a bare scenario
    - `--out` (string) — where to write; omitted ⇒ dry run, writes nothing
    - `--name` (string) — name for the new scenario record
    - `--id` (string) — id for the new scenario record
    - `--index` (number, default `0`) — which scenario in --into to splice
    - `--keep-sim-start` (flag) — do NOT move simStart to the export snapshot date
    - `--replace` (flag) — patch --index in place instead of appending a copy (chained imports)
    - `--force` (flag) — write even though errors were reported
- **`scripts/scenario/run-scenario.mjs`** — `npm run scenario`
  Headless scenario runner + comparator
    - `<files>` (list, repeatable) — scenario export(s) to run; two or more are compared side-by-side
    - `--to` (string) — stop at this YYYY-MM-DD instead of the scenario's simEnd
    - `--params` (flag) — also table the input params that differ across scenarios
    - `--first` (flag) — run only the first scenario in each file (default: all)
    - `--verbose` (flag) — show the simulation's own console output (e.g. OUT_OF_FUNDS)
    - `--json` (flag) — emit machine-readable JSON instead of tables
    - `--fast` (flag) — drop journal/snapshot/bus telemetry (~12x); disables sim.journal readers
    - `--real` (flag) — show money in real sim-start dollars: each value ÷ the end state's inflationAccumulator for its own currency's country (design 79)
- **`scripts/scenario/save-run.mjs`** — `npm run run:save`
  write a recorded MPC run into a scenario's `mpcRuns` bag (design 81 §10, 4c)
    - `--decisions` (string, default `scenarios/fin-sim-decisions.json`) — decision record export
    - `--scenario` (string, default `scenarios/fin-sim-die-with.json`) — scenario export
    - `--scenario-name` (string) — scenario NAME inside that file (default: the first)
    - `--run` (string) — runId to promote (default: the last recorded)
    - `--out` (string) — write the updated scenario here (default: print, write nothing)
    - `--as` (string) — bag key for the new entry (default: run:<recorded date>)
    - `--derived-from` (string) — the bag entry this run was re-solved from (design 81 §4.3)
    - `--solver` (string) — solver + budget for the picker label, e.g. CEM/128
    - `--no-select` (flag) — write the entry without selecting it
    - `--no-check` (flag) — skip the design 80 F1 feasibility gate (not recommended)
    - `--keep-repeats` (flag) — keep rows that re-decide a value already in force
- **`scripts/scenario/sweep-scenario.mjs`** — `npm run sweep`
  Vary ONE scenario param across a range, run the scenario once per value, and table the terminal metrics
    - `<file>` (string, required) — scenario export to sweep
    - `--param` (string) — param to vary (must exist in the scenario's params)
    - `--range` (string) — inclusive numeric range, a:b
    - `--step` (number, default `1`) — range step
    - `--values` (list) — explicit values instead of --range
    - `--to` (string) — stop at this YYYY-MM-DD instead of simEnd
    - `--json` (flag) — machine-readable output

### scripts/tax/

- **`scripts/tax/crossfoot-drill-reports.mjs`** — `npm run crossfoot`
  design 73 §0
    - `<dirs>` (list, repeatable, required) — drill-report directories to crossfoot
    - `--tolerance` (number, default `0.02`) — absolute match tolerance
    - `--verbose` (flag) — list every disagreeing year
- **`scripts/tax/export-tax-csv.mjs`** — `npm run export:tax`
  design 71 Phase 4
    - `<file>` (string) — scenario export; omit with --reference
    - `--reference` (flag) — run the built-in reference scenario instead of loading a file
    - `--cc` (list, default `US`, one of US|AU|STATE|us|au|state) — jurisdictions to export; STATE is the US state return, riding in the 'form' column with country US
    - `--state` (string) — residency state for --reference (NE, HI, SD); without it the reference scenario yields no STATE rows
    - `--year` (list) — restrict to these tax years (default: all settled years)
    - `--schedules` (flag) — also emit supplementary forms (Schedule D)
    - `--to` (string) — stop the run at this YYYY-MM-DD instead of the scenario's simEnd
    - `--out` (string) — write to a file instead of stdout
    - `--check` (flag) — verify the design 71 §6 footing invariants; non-zero exit on failure
    - `--first` (flag) — export only the first scenario if the file holds several
    - `--drill-reports` (list) — export these drill reports alongside the worksheet ("all" for every one)
    - `--drill-out` (string, default `drill-reports`) — drill report output directory
    - `--drill-detail` (string, default `groups`, one of groups|entries) — one row per group per year, or per entry
    - `--drill-cc` (list) — countries for cc-faceted reports (default: --cc, else US,AU)
    - `--list-drill-reports` (flag) — list every report id + title and exit
- **`scripts/tax/fetch-fx-rates.mjs`** — `npm run fetch:rates`
  refresh the pinned daily exchange-rate series in `rates/`
    - `--check` (flag) — report what would change without writing anything
- **`scripts/tax/section988-ingest.mjs`** — `npm run section988:ingest`
  validate real foreign-currency account history before any
    - `--csv` (string) — <name>=<file> account to ingest; `name` labels it in reports
    - `--rules` (string) — classification rules; --rules-schema prints the format
    - `--rules-schema` (flag) — print the rules file format and exit
    - `--rates` (string) — rate table override (default rates/DEXUSAL-daily.csv)
    - `--from` (string) — restrict REPORTING from this YYYY-MM-DD; ingest always reads everything
    - `--to` (string) — restrict reporting to this YYYY-MM-DD
    - `--top` (number, default `15`) — rows per report section
    - `--emit-classified` (string) — write the rows back out with Kind/BusinessFraction filled in and a Status column
    - `--card-statement` (string) — <name>=<file> credit-card statement; needs a "card" block in the rules file
    - `--card-schema` (flag) — print the card block format and exit
    - `--force` (flag) — allow --emit-classified to overwrite a file that is not one of the --csv inputs
    - `--json` (flag) — emit the structured result instead of the human report
- **`scripts/tax/section988-ledger.mjs`**
  design 87 G5
    - `--csv` (string) — <name>=<file> classified history
    - `--rules` (string) — the same rules file the ingest used
    - `--rates` (string) — rate table override
    - `--method` (string, default `pro-rata`, one of fifo|pro-rata) — basis method
    - `--pooling` (string, default `per-account`, one of per-account|commingled) — pooling rule
    - `--compare` (flag) — run all four method × pooling combinations and print the spread
    - `--seed-rate` (number) — re-price every assumed row at this rate (a what-if)
    - `--seed-sweep` (string) — from:to[:step] or a list — what the seeded assumption is worth
    - `--audit` (string) — write the per-row audit CSV and foot it against the report
    - `--audit-all` (flag) — include IGNORE / unclassified rows in that CSV too
    - `--year` (string) — list every disposition in one tax year
    - `--top` (number, default `15`) — rows per report section
    - `--json` (flag) — structured output

---

## Journal action types (200)

Every action a toolset declares, with its payload shape. A type declared by more than
one toolset is one row: the toolsets compose into a single run, so it is one action in
the journal. Reducers that CONSUME each type are deliberately not listed — see design
108 D7.

| type | payload | declared by |
|---|---|---|
| `ACCOUNT_RETITLE_APPLY` | deceasedId: text, survivorId: text | AU_RETIREMENT, US_RETIREMENT |
| `ACCUMULATE_DEFICIT` | amount: number | AU_RETIREMENT, US_RETIREMENT |
| `ADD_REGIME_APPLY` | regime: any | ECONOMIC_REGIMES |
| `ASSET_APPRECIATE_APPLY` | stateKey: text, delta: number | US_REAL_PROPERTY |
| `AU_CGT_DEEMED_SALE_LATE` | startMs: number | AU_TAX |
| `AU_CGT_I1` | personKey: text, stateKey: text, currency: text, residency: text, description: text, moveId: text, proceeds: number, costBasis: number, auGain: number, auIndexedGain: number, auShortTermGain: number, auLongTermGain: number, auDeferredGain: number, auDeferredDiscountableGain: number, auPost2027DiscountBase: number, auPost2027DiscountAllowance: number, assetKind: text, assetCountry: text, isGold: any | US_AU_CROSS_BORDER |
| `AU_CGT_I1_APPLY` | ms: number, accounts: any, div230Accounts: any | US_AU_CROSS_BORDER |
| `AU_DIV230_DEPARTURE` | stateKey: text, currency: text, residency: text, moveId: text, auTraditionalGain: number, auDeferredGain: number, auDeferredDiscountableGain: number | US_AU_CROSS_BORDER |
| `AU_DIVIDEND_FRANKED_NONRESIDENT_APPLY` | amount: currency(AUD), stateKey: text | AU_BROKERAGE |
| `AU_DIVIDEND_FRANKED_NONRESIDENT_CASH_APPLY` | amount: currency(AUD), stateKey: text | AU_BROKERAGE |
| `AU_DIVIDEND_FRANKED_NONRESIDENT_TAX` | amount: currency(AUD), stateKey: text | AU_BROKERAGE |
| `AU_DIVIDEND_FRANKED_RESIDENT_APPLY` | amount: currency(AUD), stateKey: text | AU_BROKERAGE |
| `AU_DIVIDEND_FRANKED_RESIDENT_CASH_APPLY` | amount: currency(AUD), stateKey: text | AU_BROKERAGE |
| `AU_DIVIDEND_FRANKED_RESIDENT_TAX` | amount: currency(AUD), stateKey: text | AU_BROKERAGE |
| `AU_DIVIDEND_UNFRANKED_NONRESIDENT_APPLY` | amount: currency(AUD), stateKey: text | AU_BROKERAGE |
| `AU_DIVIDEND_UNFRANKED_NONRESIDENT_CASH_APPLY` | amount: currency(AUD), stateKey: text | AU_BROKERAGE |
| `AU_DIVIDEND_UNFRANKED_NONRESIDENT_TAX` | amount: currency(AUD), stateKey: text | AU_BROKERAGE |
| `AU_DIVIDEND_UNFRANKED_RESIDENT_APPLY` | amount: currency(AUD), stateKey: text | AU_BROKERAGE |
| `AU_DIVIDEND_UNFRANKED_RESIDENT_CASH_APPLY` | amount: currency(AUD), stateKey: text | AU_BROKERAGE |
| `AU_DIVIDEND_UNFRANKED_RESIDENT_TAX` | amount: currency(AUD), stateKey: text | AU_BROKERAGE |
| `AU_FIXED_INCOME_EARNINGS_APPLY` | amount: currency(AUD), residency: text, stateKey: text | AU_BANKING |
| `AU_FIXED_INCOME_EARNINGS_TAX` | amount: currency(AUD), residency: text, stateKey: text | AU_BANKING |
| `AU_FOREX_REALISATION` | stateKey: text, currency: text, residency: text, units: number, amount: number | US_AU_CROSS_BORDER |
| `AU_HOUSE_SALE_APPLY` | salePrice: currency(AUD), costBasis: currency(AUD), stateKey: text, mortgageBalance: currency(AUD), residency: text, ownershipType: text, ownerId: text, owners: any, loanKeys: any, breakCost: currency(AUD), loanPayoffs: any, sellingCost: currency(AUD) | AU_REAL_PROPERTY |
| `AU_HOUSE_SALE_TAX` | usShortTermGain: currency(AUD), usLongTermGain: currency(AUD), auShortTermGain: currency(AUD), auLongTermGain: currency(AUD), gain: currency(AUD), auIndexedGain: currency(AUD), auDeferredGain: currency(AUD), auDeferredDiscountableGain: currency(AUD), auDeemedSaleReason: text, auNewResidentialDwelling: boolean, depreciationGain: currency(AUD), residency: text, proceeds: currency(AUD), sellingCost: currency(AUD), costBasis: currency(AUD), description: text, ownershipType: text, ownerId: text, owners: any, auTaxableFraction: number, auExemptionReason: text, acquisitionMs: number, saleMs: number, mainResidenceFrom: text, mainResidenceUntil: text, isPrimaryResidence: boolean, usGain: currency(AUD), usCostBasis: currency(AUD), usDepreciationGain: currency(AUD) | AU_REAL_PROPERTY |
| `AU_INVESTMENT_INTEREST_DEDUCTION` | loanKey: text, amount: number, residency: text, currency: text, ownerId: text, ownershipType: text, owners: any | AU_REAL_PROPERTY, US_REAL_PROPERTY |
| `AU_PERIOD_ADVANCE` | period: any | AU_TAX |
| `AU_QUALIFYING_EARNINGS_APPLY` | amount: currency(AUD), personKey: text, clamps: any, carriedForward: currency(AUD), employerKey: text | AU_RETIREMENT |
| `AU_RENTAL_INCOME_APPLY` | netCash: currency(AUD), taxableRental: number, monthlyDepreciation: number, stateKey: text, residency: text | AU_REAL_PROPERTY |
| `AU_RENTAL_INCOME_TAX` | amount: number, residency: text, ownershipType: text, ownerId: text, owners: any | AU_REAL_PROPERTY |
| `AU_SAVINGS_CONTRIBUTION_APPLY` | amount: currency(AUD) | AU_BANKING |
| `AU_SAVINGS_EARNINGS_APPLY` | amount: currency(AUD), stateKey: text, residency: text | AU_BANKING |
| `AU_SAVINGS_EARNINGS_TAX` | amount: currency(AUD), residency: text, stateKey: text | AU_BANKING |
| `AU_SAVINGS_WITHDRAWAL_APPLY` | amount: currency(AUD) | AU_BANKING |
| `AU_SE_INCOME_TAX` | amount: currency(AUD), residency: text, personKey: text, workCountry: text | AU_INCOME |
| `AU_STOCK_EARNINGS_APPLY` | amount: currency(AUD), stateKey: text, flooredLots: number | AU_BROKERAGE |
| `AU_STOCK_WITHDRAWAL_APPLY` | salePrice: currency(AUD), costBasis: currency(AUD), residency: text | AU_BROKERAGE |
| `AU_STOCK_WITHDRAWAL_TAX` | auDeferredGain: currency(AUD), auDeferredDiscountableGain: currency(AUD), auPost2027DiscountBase: currency(AUD), auPost2027DiscountAllowance: currency(AUD), gain: currency(AUD), auGain: currency(AUD), auIndexedGain: currency(AUD), auDiscountableGain: currency(AUD), auTraditionalGain: currency(AUD), usShortTermGain: currency(AUD), usLongTermGain: currency(AUD), auShortTermGain: currency(AUD), auLongTermGain: currency(AUD), residency: text, proceeds: currency(AUD), costBasis: currency(AUD), description: text, stateKey: text, usPficOrdinaryGain: currency(AUD), usPficCapitalLoss: currency(AUD), usCostBasis: currency(AUD) | AU_BROKERAGE |
| `AU_TAX_INSTALMENT_DEBIT` | amount: currency(AUD), quarter: number | AU_TAX |
| `AU_TAX_PAYMENT_DEBIT` | amount: currency(AUD), escalated: boolean, section988: any | AU_TAX |
| `AU_TAX_REFUND_CREDIT` | amount: currency(AUD) | AU_TAX |
| `AU_TAX_SETTLE_APPLY` | tax: number, taxDetail: any, personTaxDetails: any, fxRate: number, fundTax: currency(AUD), fyStartYear: number, limitIndexFactor: number, i1Tax: currency(AUD) | AU_TAX |
| `AU_TRADITIONAL_SECURITY_REDEMPTION` | stateKey: text, currency: text, residency: text, auTraditionalGain: number, auDeferredGain: number, auDeferredDiscountableGain: number | US_AU_CROSS_BORDER |
| `AU_WAGES_INCOME_APPLY` | amount: currency(AUD), residency: text, personKey: text, targetKey: text, workCountry: text, netAmount: currency(AUD), splits: any, sacrificed: currency(AUD) | AU_INCOME |
| `AU_WAGES_INCOME_TAX` | amount: currency(AUD), residency: text, personKey: text, workCountry: text | AU_INCOME |
| `BEHAVIORAL_PANIC_SELL_APPLY` | stateKey: text, sourceHoldingId: text, sellAmount: number | ECONOMIC_REGIMES |
| `BOND_ACCRETION_APPLY` | amount: currency(USD), federalTaxableAmount: currency(USD), stateTaxableAmount: currency(USD), stateKey: text, taxMode: text, residency: text | US_RETIREMENT |
| `BOND_COUPON_APPLY` | amount: currency(USD), federalTaxableAmount: currency(USD), stateTaxableAmount: currency(USD), stateKey: text, residency: text | US_BROKERAGE |
| `BOND_COUPON_CASH_APPLY` | amount: currency(USD), federalTaxableAmount: currency(USD), stateTaxableAmount: currency(USD), stateKey: text, residency: text | US_BROKERAGE |
| `BOND_COUPON_TAX` | amount: currency(USD), federalTaxableAmount: currency(USD), stateTaxableAmount: currency(USD), residency: text, stateKey: text | US_BROKERAGE |
| `BOND_MATURITY_APPLY` | — | ECONOMIC_REGIMES |
| `BOND_REDEEMED_TO_CASH` | stateKeys: any | ECONOMIC_REGIMES |
| `BOND_SLEEVE_COUPON_APPLY` | amount: currency(USD), federalTaxableAmount: currency(USD), stateTaxableAmount: currency(USD), stateKey: text, taxMode: text, residency: text | US_RETIREMENT |
| `BONUS_APPLY` | amount: currency(USD), residency: text, personKey: text | US_INCOME |
| `BONUS_TAX` | amount: currency(USD), residency: text, personKey: text | US_INCOME |
| `BUSINESS_INCOME_APPLY` | amount: currency(USD), residency: text, personKey: text, businessIncomeId: text, indexBase: number, farmPathSeed: number, qbiW2Wages: currency(USD), qbiUbia: currency(USD), communityCollegeTax: currency(USD) | US_INCOME |
| `CASH_SLEEVE_INTEREST_APPLY` | amount: currency(USD), stateKey: text, taxMode: text, residency: text | US_RETIREMENT |
| `CHANGE_RESIDENCY_APPLY` | to: text, usState: text | US_AU_CROSS_BORDER |
| `CHANGE_STATE_RESIDENCY_APPLY` | destination: text | US_STATE_TAX |
| `COLLECTIBLE_SALE_APPLY` | salePrice: currency(USD), costBasis: currency(USD), residency: text, stateKey: text | US_COLLECTIBLES |
| `COLLECTIBLE_SALE_TAX` | auDeferredGain: currency(USD), auDeferredDiscountableGain: currency(USD), auPost2027DiscountBase: currency(USD), auPost2027DiscountAllowance: currency(USD), gain: currency(USD), auGain: currency(USD), auIndexedGain: currency(USD), isGold: boolean, currency: text, usShortTermGain: currency(USD), usLongTermGain: currency(USD), auShortTermGain: currency(USD), auLongTermGain: currency(USD), residency: text, stateKey: text, ownershipType: text, auCgtExempt: text, ownerId: text, owners: any, proceeds: currency(USD), costBasis: currency(USD), description: text, usPficOrdinaryGain: currency(USD), usPficCapitalLoss: currency(USD), usPficLongTermCapital: currency(USD), usCostBasis: currency(USD) | US_COLLECTIBLES |
| `COLLECTIBLE_VALUE_CHANGE_APPLY` | change: currency(USD), stateKey: text | US_COLLECTIBLES |
| `COMPANY_SALE_APPLY` | salePrice: currency(USD), costBasis: currency(USD), residency: text, stateKey: text, destinationKey: text | US_INCOME |
| `COMPANY_SALE_TAX` | auDeferredGain: currency(USD), auDeferredDiscountableGain: currency(USD), auPost2027DiscountBase: currency(USD), auPost2027DiscountAllowance: currency(USD), gain: currency(USD), auGain: currency(USD), auIndexedGain: currency(USD), usShortTermGain: currency(USD), usLongTermGain: currency(USD), auShortTermGain: currency(USD), auLongTermGain: currency(USD), residency: text, ownershipType: text, ownerId: text, owners: any, proceeds: currency(USD), costBasis: currency(USD), description: text, currency: text, stateKey: text, usCostBasis: currency(USD) | US_INCOME |
| `CORPORATE_ACTION_APPLY` | kind: text, securityId: text, stateKeys: any, residency: text, spec: any | CORPORATE_ACTIONS |
| `DEPENDENT_CARE_PAID` | amount: currency(USD) | US_TAX |
| `EQUITY_RETURN_STEP_APPLY` | marketDev: number, deviation: any, driftComp: any, bootstrap: any, marketShock: any, monthShape: any | ECONOMIC_REGIMES |
| `EXPENSE_DEBIT` | amount: number, realizedAmount: number, priceLevel: number, spendCategory: text, capitalFraction: number, targetKey: text, section988: any | AU_RETIREMENT, US_RETIREMENT |
| `EXPENSE_EVENT_APPLY` | amount: number, category: text, currency: text, propertyKey: text, capitalizeAmount: number, personId: text | AU_RETIREMENT, US_RETIREMENT |
| `FARM_GRAIN_MOVE` | kind: enum, operatorId: text, crop: text, cropYear: number, pool: text, planId: text, bushels: number, shortBushels: number, sourceId: text | US_FARM_OPERATIONS |
| `FARM_LEDGER_POST` | operatorId: text, jobId: text, cropYear: number, category: text, line: text, kind: enum, cash: boolean, allocation: text, amount: currency(USD), sourceId: text, receivableId: text, bushels: number, memo: text | US_FARM_OPERATIONS |
| `FARM_RECEIVABLE_OPEN` | receivableId: text, sourceId: text, kind: enum, operatorId: text, crop: text, cropYear: number, pool: text, bushels: number, amount: currency(USD), paymentDate: text | US_FARM_OPERATIONS |
| `FIXED_INCOME_CONTRIBUTION_APPLY` | amount: currency(USD) | US_BROKERAGE |
| `FIXED_INCOME_EARNINGS_APPLY` | amount: currency(USD), stateKey: text, residency: text | US_BROKERAGE |
| `FIXED_INCOME_EARNINGS_TAX` | amount: currency(USD), residency: text, stateKey: text | US_BROKERAGE |
| `FIXED_INCOME_WITHDRAWAL_APPLY` | amount: currency(USD) | US_BROKERAGE |
| `FX_STEP_APPLY` | pair: text, deviation: number | ECONOMIC_REGIMES, US_AU_CROSS_BORDER |
| `FX_TRANSFER_APPLY` | from: text, to: text, fromAmount: number, toAmount: number, rate: number, fee: currency(USD), section988: any | US_AU_CROSS_BORDER |
| `GUARDRAIL_ADJUST_APPLY` | multiplier: number, cause: text, date: any | AU_RETIREMENT, US_RETIREMENT |
| `GUARDRAIL_BASELINE_APPLY` | initialWithdrawalRate: number, portfolioValue: number, annualSpending: number, date: any | AU_RETIREMENT, US_RETIREMENT |
| `HEDGE_YEAR_END_APPLY` | rates: any, distRates: any, carriedLoss: any | ECONOMIC_REGIMES |
| `HOUSE_REPAIR_APPLY` | stateKey: text, amount: number, capitalize: number | US_RETIREMENT |
| `INFLATION_STEP_APPLY` | deviation: any, latent: any, floor: number, historicalYear: number, passThrough: any, primeDeviation: any, primeFloor: any | ECONOMIC_REGIMES |
| `INHERIT_APPLY` | stateKey: text, name: text, category: text, country: text, inheritedValue: number, usCitizen: text, auResident: text, inheritanceDateMs: number, inheritedSecurityId: text, deceasedUsAdjustedBasis: currency(USD) | INHERITANCE |
| `INHERITED_RA_DISTRIBUTION_APPLY` | amount: currency(USD), stateKey: text, isRoth: text, residency: text | INHERITANCE |
| `INHERITED_RA_DISTRIBUTION_TAX` | amount: currency(USD), residency: text, stateKey: text | INHERITANCE |
| `INTL_TRANSFER_APPLY` | targetDeficit: number, direction: text, section988: any | US_AU_CROSS_BORDER |
| `INTL_TRANSFER_RECORD` | direction: text, srcKey: text, dstKey: text, from: text, to: text, fromAmount: number, toAmount: number, fee: number | US_AU_CROSS_BORDER |
| `IRA_CONTRIBUTION_APPLY` | amount: currency(USD), stateKey: text | US_RETIREMENT |
| `IRA_CONTRIBUTION_TAX` | amount: currency(USD) | US_RETIREMENT |
| `IRA_EARNINGS_APPLY` | amount: currency(USD), stateKey: text, derivedAmount: number, flooredLots: number | US_RETIREMENT |
| `IRA_RMD_APPLY` | amount: currency(USD), residency: text, stateKey: text | US_RETIREMENT |
| `IRA_RMD_TAX` | amount: currency(USD), residency: text, stateKey: text | US_RETIREMENT |
| `IRA_ROLLOVER_WITHDRAWAL_APPLY` | amount: currency(USD), residency: text | US_RETIREMENT |
| `IRA_ROLLOVER_WITHDRAWAL_TAX` | amount: currency(USD), residency: text, stateKey: text | US_RETIREMENT |
| `IRA_WITHDRAWAL_CONTRIB_APPLY` | amount: currency(USD), penaltyAmount: number | US_RETIREMENT |
| `IRA_WITHDRAWAL_CONTRIB_TAX` | amount: currency(USD), penaltyAmount: number | US_RETIREMENT |
| `IRA_WITHDRAWAL_EARNINGS_APPLY` | amount: currency(USD), penaltyAmount: number, residency: text | US_RETIREMENT |
| `IRA_WITHDRAWAL_EARNINGS_TAX` | amount: currency(USD), penaltyAmount: number, residency: text, stateKey: text | US_RETIREMENT |
| `K401_CONTRIBUTION_APPLY` | amount: currency(USD), stateKey: text, employerFunded: boolean, personKey: text, nonElective: boolean, clamps: any | US_RETIREMENT |
| `K401_CONTRIBUTION_TAX` | amount: currency(USD) | US_RETIREMENT |
| `K401_EARNINGS_APPLY` | amount: currency(USD), stateKey: text, derivedAmount: number, flooredLots: number | US_RETIREMENT |
| `K401_RMD_APPLY` | amount: currency(USD), residency: text, stateKey: text | US_RETIREMENT |
| `K401_RMD_TAX` | amount: currency(USD), residency: text, stateKey: text, auAssessableAmount: number | US_RETIREMENT |
| `K401_TO_IRA_CONVERSION_APPLY` | amount: currency(USD) | US_RETIREMENT |
| `K401_WITHDRAWAL_APPLY` | amount: currency(USD), penaltyAmount: number | US_RETIREMENT |
| `K401_WITHDRAWAL_TAX` | amount: currency(USD), penaltyAmount: number | US_RETIREMENT |
| `LATE_LIFE_CARE_APPLY` | active: boolean, factor: number, personId: text | AU_RETIREMENT, US_RETIREMENT |
| `LOAN_PAYMENT_APPLY` | loanKey: text, payment: number, interest: number, cashDue: number, section988: any, fixedStamps: any, paymentSchedule: any | AU_REAL_PROPERTY, US_REAL_PROPERTY |
| `MARKET_INDEX_STEP_APPLY` | periodsPerYear: number | ECONOMIC_REGIMES |
| `MSBS_ELECTION_APPLY` | stateKey: text, personKey: text, electionMs: any, annual: currency(AUD), taxedShare: number, converted: currency(AUD), lumpTaxed: currency(AUD), lumpUntaxed: currency(AUD), lumpTo: text, cpiLevel: number | AU_RETIREMENT |
| `MSBS_FUNDED_EARNINGS_APPLY` | stateKey: text, amount: currency(AUD), rate: number | AU_RETIREMENT |
| `MSBS_PENSION_APPLY` | stateKey: text, personKey: text, amount: currency(AUD), taxedShare: number, age: number, preservationAge: number, fullRate: boolean | AU_RETIREMENT |
| `MSBS_PENSION_REVERT` | stateKey: text, toPersonKey: text | AU_RETIREMENT |
| `NE_INHERITANCE_TAX` | amount: currency(USD) | INHERITANCE |
| `OPPORTUNISTIC_REBALANCE_APPLY` | stateKey: text, legs: any | ECONOMIC_REGIMES |
| `OUT_OF_FUNDS` | deficit: number, currency: text | AU_RETIREMENT, US_RETIREMENT |
| `PERSON_DIED_APPLY` | personId: text, personName: text, date: any, taxJurisdiction: text, deceasedSocialSecurityMonthly: number, incomeSupportRecipient: boolean, birthDate: any | AU_RETIREMENT, US_RETIREMENT |
| `PFIC_ARRIVAL_BASIS_APPLY` | accounts: any, year: number, lines: any | US_TAX |
| `PFIC_MTM_APPLY` | accounts: any | US_TAX |
| `PFIC_MTM_INCLUSION` | stateKey: text, currency: text, description: text, inclusion: currency(USD), deduction: currency(USD), net: currency(USD), lines: any | US_TAX |
| `POOL_FLOW_APPLY` | flowId: text, from: text, to: text, amountBase: number, year: number, shapeId: text, makesUpFor: text | ECONOMIC_REGIMES |
| `PROPERTY_PURCHASE_APPLY` | stateKey: text, price: number, cashDue: number, purchaseMs: number, section988: any | AU_REAL_PROPERTY, US_REAL_PROPERTY |
| `PROPERTY_RETURN_STEP_APPLY` | marketDev: number, deviation: any, driftComp: any | ECONOMIC_REGIMES |
| `QBI_US_TAX` | qbi: currency(USD), w2Wages: currency(USD), ubia: currency(USD), personKey: text, source: text | US_INCOME |
| `REBALANCE_TO_TARGET_APPLY` | stateKey: text, role: text, taxable: any, country: text, legs: any, intlShare: number | ECONOMIC_REGIMES |
| `RECOMPUTE_REGIMES` | — | ECONOMIC_REGIMES |
| `RECORD_BALANCE` | fieldPath: text, metricKey: text | AU_TAX, US_TAX |
| `REMOVE_REGIME_APPLY` | regimeId: text | ECONOMIC_REGIMES |
| `REPLENISH_SAVINGS` | deficit: number, targetKey: text, scopedSources: any, floorFor: number | AU_RETIREMENT, US_RETIREMENT |
| `REVALUE_ASSET_APPLY` | rateKey: text, multiplier: number, targetStateKeys: any, holdingsStateKeys: any | ECONOMIC_REGIMES |
| `RMD_BASIS_RECORD` | stateKey: text, year: number, balance: currency(USD) | US_RETIREMENT |
| `ROTH_CONTRIBUTION_APPLY` | amount: currency(USD), stateKey: text | US_RETIREMENT |
| `ROTH_CONVERSION_APPLY` | amount: currency(USD), residency: text | US_ROTH_CONVERSION |
| `ROTH_CONVERSION_TAX` | amount: currency(USD), residency: text | US_ROTH_CONVERSION |
| `ROTH_EARNINGS_APPLY` | amount: currency(USD), stateKey: text, derivedAmount: number, flooredLots: number | US_RETIREMENT |
| `ROTH_ROLLOVER_CONTRIBUTION_APPLY` | amount: currency(USD) | US_RETIREMENT |
| `ROTH_ROLLOVER_WITHDRAWAL_CONTRIB_APPLY` | amount: currency(USD), penaltyAmount: number, auAssessableAmount: number, residency: text, rolloverConversions: any | US_RETIREMENT |
| `ROTH_ROLLOVER_WITHDRAWAL_CONTRIB_TAX` | amount: currency(USD), penaltyAmount: number, auAssessableAmount: number, residency: text, stateKey: text | US_RETIREMENT |
| `ROTH_ROLLOVER_WITHDRAWAL_EARNINGS_APPLY` | amount: currency(USD), penaltyAmount: number, residency: text | US_RETIREMENT |
| `ROTH_ROLLOVER_WITHDRAWAL_EARNINGS_TAX` | amount: currency(USD), penaltyAmount: number, residency: text, stateKey: text | US_RETIREMENT |
| `ROTH_WITHDRAWAL_CONTRIB_APPLY` | amount: currency(USD) | US_RETIREMENT |
| `ROTH_WITHDRAWAL_EARNINGS_APPLY` | amount: currency(USD), penaltyAmount: number, residency: text | US_RETIREMENT |
| `ROTH_WITHDRAWAL_EARNINGS_TAX` | amount: currency(USD), penaltyAmount: number, auAssessableAmount: number, residency: text, stateKey: text | US_RETIREMENT |
| `SCENARIO_COMPLETE_CHECK` | — | AU_RETIREMENT, US_RETIREMENT |
| `SCHEDULED_EARLY_WITHDRAWAL_APPLY` | taxDeferredAmount: currency(USD), rothAmount: currency(USD), residency: text | US_EARLY_WITHDRAWAL |
| `SE_INCOME_AU_APPLY` | amount: currency(AUD), residency: text, personKey: text, targetKey: text, workCountry: text, netAmount: currency(AUD), splits: any | AU_INCOME |
| `SE_INCOME_US_APPLY` | amount: currency(USD), residency: text, personKey: text, targetKey: text, workCountry: text, netAmount: currency(USD), splits: any, qbiEligible: text | US_INCOME |
| `SE_INCOME_US_TAX` | amount: currency(USD), residency: text, personKey: text | US_INCOME |
| `SECTION_988_GAIN` | loanKey: text, accountKey: text, holdingId: text, currency: text, amount: number, gross: number, disallowedLoss: number, deMinimis: number, capitalGain: number, longTerm: any, residency: text | AU_REAL_PROPERTY, US_AU_CROSS_BORDER, US_REAL_PROPERTY |
| `SET_OUT_OF_FUNDS_DATE` | date: any | AU_RETIREMENT, US_RETIREMENT |
| `SOCIAL_SECURITY_SURVIVOR_APPLY` | survivorId: text, deceasedSocialSecurityMonthly: number, deceasedBirthDate: any, deceasedEntitledMs: number, deathMs: number | AU_RETIREMENT, US_RETIREMENT |
| `SPENDING_REFILL` | date: any | ECONOMIC_REGIMES |
| `SPENDING_STRATEGY_APPLY` | slice: text, delta: number, reason: text | AU_RETIREMENT, US_RETIREMENT |
| `SS_ENTITLEMENT_APPLY` | personKey: text, entitledMs: number | AU_RETIREMENT, US_RETIREMENT |
| `SS_INCOME_APPLY` | amount: currency(USD), residency: text, personKey: text, own: currency(USD), spousal: currency(USD), survivor: currency(USD) | US_INCOME |
| `SS_INCOME_TAX` | amount: currency(USD), residency: text, personKey: text | US_INCOME |
| `STATE_COMMUNITY_COLLEGE_TAX_PAID` | amount: currency(USD), residency: text, personKey: text | US_INCOME |
| `STATE_TAX_PAYMENT_DEBIT` | amount: currency(USD), escalated: boolean | US_STATE_TAX |
| `STATE_TAX_REFUND_CREDIT` | amount: currency(USD), carryback: boolean | US_STATE_TAX |
| `STATE_TAX_SETTLE_APPLY` | tax: number, taxDetail: any, fxRate: number | US_STATE_TAX |
| `STOCK_CONTRIBUTION_APPLY` | amount: currency(USD) | US_BROKERAGE |
| `STOCK_DIVIDEND_APPLY` | amount: currency(USD), residency: text, stateKey: text | US_BROKERAGE |
| `STOCK_DIVIDEND_CASH_APPLY` | amount: currency(USD), residency: text, stateKey: text | US_RETIREMENT |
| `STOCK_DIVIDEND_TAX` | amount: currency(USD), residency: text, stateKey: text | US_BROKERAGE |
| `STOCK_EARNINGS_APPLY` | amount: currency(USD), stateKey: text, flooredLots: number | US_BROKERAGE |
| `STOCK_HARVEST_APPLY` | stateKey: text, sellAmount: number, sourceHoldingId: text, substituteHoldingId: text, substituteSecurityId: text, purpose: text, residency: text | ECONOMIC_REGIMES |
| `STOCK_WITHDRAWAL_APPLY` | salePrice: currency(USD), costBasis: currency(USD), residency: text | US_BROKERAGE |
| `STOCK_WITHDRAWAL_TAX` | auDeferredGain: currency(USD), auDeferredDiscountableGain: currency(USD), auPost2027DiscountBase: currency(USD), auPost2027DiscountAllowance: currency(USD), currency: text, gain: currency(USD), auGain: currency(USD), auIndexedGain: currency(USD), auDiscountableGain: currency(USD), auTraditionalGain: currency(USD), usShortTermGain: currency(USD), usLongTermGain: currency(USD), auShortTermGain: currency(USD), auLongTermGain: currency(USD), residency: text, proceeds: currency(USD), costBasis: currency(USD), description: text, stateKey: text, washDisallowed: currency(USD), usPficOrdinaryGain: currency(USD), usPficCapitalLoss: currency(USD), usCostBasis: currency(USD), washPending: any | US_BROKERAGE |
| `SUPER_CAPITAL_GAIN` | stateKey: text, discountableGain: currency(AUD), otherGain: currency(AUD), capitalLoss: currency(AUD), revenueGain: currency(AUD) | AU_RETIREMENT |
| `SUPER_CONTRIBUTION_APPLY` | amount: currency(AUD), stateKey: text, employerFunded: boolean, deductible: boolean, personKey: text, clamps: any, carriedForward: currency(AUD), section988: any | AU_RETIREMENT |
| `SUPER_CONTRIBUTION_TAX` | amount: currency(AUD), stateKey: text | AU_RETIREMENT |
| `SUPER_DEATH_BENEFIT_APPLY` | stateKey: text, taxable: number, paidViaEstate: boolean | AU_RETIREMENT, US_RETIREMENT |
| `SUPER_DEATH_BENEFIT_TAX` | amount: currency(AUD) | INHERITANCE |
| `SUPER_DOWNSIZER_CONTRIBUTION_APPLY` | personKey: text, amount: number, reason: text, section988: any | AU_REAL_PROPERTY |
| `SUPER_EARNINGS_APPLY` | amount: currency(AUD), grossAmount: currency(AUD), frankingCredit: currency(AUD), stateKey: text, taxRate: number, flooredLots: number | AU_RETIREMENT |
| `SUPER_EARNINGS_TAX` | amount: currency(AUD), frankingCredit: currency(AUD), stateKey: text, taxRate: number | AU_RETIREMENT |
| `SUPER_NON_CONCESSIONAL_APPLY` | amount: currency(AUD), stateKey: text, personKey: text, clamps: any, carriedForward: currency(AUD), section988: any | AU_RETIREMENT |
| `SUPER_PERSONAL_DEDUCTION` | amount: currency(AUD), stateKey: text, personKey: text | AU_RETIREMENT |
| `SUPER_SACRIFICE_APPLY` | amount: currency(AUD), stateKey: text, personKey: text, clamps: any, carriedForward: currency(AUD) | AU_RETIREMENT |
| `SUPER_WITHDRAWAL_CONTRIB_APPLY` | amount: currency(AUD), blocked: boolean | AU_RETIREMENT |
| `SUPER_WITHDRAWAL_EARNINGS_APPLY` | amount: currency(AUD), blocked: boolean | AU_RETIREMENT |
| `SUPER_WITHDRAWAL_EARNINGS_TAX` | amount: currency(AUD) | AU_RETIREMENT |
| `TLH_NO_SUBSTITUTE` | count: number, holdingIds: any, stateKeys: any | ECONOMIC_REGIMES |
| `US_HOUSE_SALE_APPLY` | salePrice: currency(USD), costBasis: currency(USD), stateKey: text, mortgageBalance: currency(USD), residency: text, loanKeys: any, breakCost: currency(USD), loanPayoffs: any, sellingCost: currency(USD) | US_REAL_PROPERTY |
| `US_HOUSE_SALE_TAX` | gain: currency(USD), depreciationGain: currency(USD), auGain: currency(USD), auIndexedGain: currency(USD), auDeferredGain: currency(USD), auDeferredDiscountableGain: currency(USD), auDeemedSaleReason: text, auDiscountableGain: currency(USD), usShortTermGain: currency(USD), usLongTermGain: currency(USD), auShortTermGain: currency(USD), auLongTermGain: currency(USD), residency: text, proceeds: currency(USD), sellingCost: currency(USD), costBasis: currency(USD), description: text, ownershipType: text, ownerId: text, owners: any | US_REAL_PROPERTY |
| `US_INVESTMENT_INTEREST_DEDUCTION` | loanKey: text, amount: number, residency: text, currency: text, ownerId: text, ownershipType: text, owners: any | AU_REAL_PROPERTY, US_REAL_PROPERTY |
| `US_PERIOD_ADVANCE` | period: any | US_TAX |
| `US_RENTAL_INCOME_APPLY` | netCash: currency(USD), taxableRental: number, monthlyDepreciation: number, stateKey: text, residency: text | US_REAL_PROPERTY |
| `US_RENTAL_INCOME_TAX` | amount: number, residency: text, ownershipType: text, ownerId: text, owners: any | US_REAL_PROPERTY |
| `US_SAVINGS_INTEREST_CREDIT` | amount: currency(USD), stateKey: text | US_BANKING |
| `US_TAX_FILE_APPLY` | taxYear: number, delta: currency(USD), disallowed: currency(USD), ledger: any, remaining: any, capitalLoss: any, capitalLossAsFiled: any, basisAdjustments: any | US_TAX |
| `US_TAX_INSTALMENT_DEBIT` | amount: currency(USD), quarter: number | US_TAX |
| `US_TAX_PAYMENT_DEBIT` | amount: currency(USD), escalated: boolean, section988: any | US_TAX |
| `US_TAX_REFUND_CREDIT` | amount: currency(USD), carryback: boolean | US_TAX |
| `US_TAX_SETTLE_APPLY` | withheld: currency(USD), tax: number, taxDetail: any, fxRate: number, usTaxPaidOnUsSourceAud: currency(AUD) | US_TAX |
| `WAGES_INCOME_APPLY` | amount: currency(USD), residency: text, personKey: text, targetKey: text, workCountry: text, netAmount: currency(USD), splits: any | US_INCOME |
| `WAGES_INCOME_TAX` | amount: currency(USD), residency: text, personKey: text | US_INCOME |
| `WAGES_WITHHELD_APPLY` | amount: currency(USD), personKey: text, alreadyNetted: boolean | US_INCOME |
| `YIELD_CURVE_STEP_APPLY` | country: text, deviation: number | ECONOMIC_REGIMES |

---

## State field types (503)

The scenario-INDEPENDENT half of `StateSchemaRegistry`: the globs and exact paths it
installs in its own constructor, with the value type that decides how each formats.
Per-account paths are absent by design — they belong to a loaded plan, not to the
framework, so listing one plan's accounts would be wrong for every other plan.

| path | kind |
|---|---|
| `*._bondLadderRungs` | integer |
| `*.acquisitionDateByCountry.*` | date |
| `*.acquisitionPriceLevel` | decimal |
| `*.appreciationRate` | rate |
| `*.auElected.*` | date |
| `*.auFxBasisAud` | currency(AUD) |
| `*.auFxBasisRate` | fxRate |
| `*.auFxLots.*.basis` | currency(AUD) |
| `*.auFxLots.*.date` | text |
| `*.auFxLots.*.units` | currency |
| `*.auInterest.acquisitionDateByCountry.*` | date |
| `*.auInterest.acquisitionPriceLevel` | decimal |
| `*.auInterest.auElected.*` | date |
| `*.auInterest.auFxBasisRate` | fxRate |
| `*.balance` | currency |
| `*.bondLadderIntent.anchorMs` | date |
| `*.bondLadderIntent.couponRate` | rate |
| `*.bondLadderIntent.inflationExpectation.process.*` | decimal |
| `*.bondLadderIntent.inflationExpectation.process.*.*` | decimal |
| `*.bondLadderIntent.minSlotBuy` | currency |
| `*.bondLadderIntent.rungs` | integer |
| `*.bondLadderIntent.spacingYears` | decimal |
| `*.bookingFxRate` | fxRate |
| `*.capitalGainsYTD.capitalLoss` | currency |
| `*.capitalGainsYTD.carriedLoss` | currency |
| `*.capitalGainsYTD.discountableGain` | currency |
| `*.capitalGainsYTD.fy` | year |
| `*.capitalGainsYTD.netGain` | currency |
| `*.capitalGainsYTD.otherGain` | currency |
| `*.capitalGainsYTD.revenueGain` | currency |
| `*.capitalizeRepairs` | percentage |
| `*.contributionBasis` | currency |
| `*.costBaseStepUpByCountry.*` | currency |
| `*.derivedIncomeBasis` | currency |
| `*.drawdownPriority` | integer |
| `*.earningsBasis` | currency |
| `*.employerBenefit.cpiPeak` | decimal |
| `*.employerBenefit.electedMs` | date |
| `*.employerBenefit.funded` | currency |
| `*.employerBenefit.fundedAllocation.*` | rate |
| `*.employerBenefit.unfunded` | currency |
| `*.fixedAtPrimeRate` | rate |
| `*.fixedExtraYear` | year |
| `*.fixedRateUntil` | date |
| `*.fxBasisRate` | fxRate |
| `*.fxBasisUsd` | currency(USD) |
| `*.holdings.*.acquisitionDateByCountry.*` | date |
| `*.holdings.*.acquisitionPriceLevel` | decimal |
| `*.holdings.*.allocation` | text |
| `*.holdings.*.appreciationSchedule` | unknown |
| `*.holdings.*.auElected.*` | date |
| `*.holdings.*.auFxBasisRate` | fxRate |
| `*.holdings.*.costBaseByCountry.*` | currency |
| `*.holdings.*.costBasis` | currency |
| `*.holdings.*.couponFrequency` | integer |
| `*.holdings.*.couponRate` | rate |
| `*.holdings.*.cpiIndexRatio` | decimal |
| `*.holdings.*.dividendYield` | rate |
| `*.holdings.*.duration` | decimal |
| `*.holdings.*.faceValue` | currency |
| `*.holdings.*.fxBasisRate` | fxRate |
| `*.holdings.*.label` | text |
| `*.holdings.*.marketValue` | currency |
| `*.holdings.*.parPerUnit` | currency |
| `*.holdings.*.pricePerUnit` | currency |
| `*.holdings.*.purchaseDate` | date |
| `*.holdings.*.rateKey` | text |
| `*.holdings.*.rollTermYears` | integer |
| `*.holdings.*.taxLossPartner` | text |
| `*.holdings.*.tipsCouponMode` | text |
| `*.holdings.*.units` | decimal |
| `*.holdings.*.usPficStepUp` | currency(USD) |
| `*.holdings.*.usPficUnreversed` | currency(USD) |
| `*.interestOnlyUntil` | date |
| `*.interestRate` | rate |
| `*.maturityDate` | date |
| `*.minimumAge` | decimal |
| `*.minimumBalance` | currency |
| `*.paymentSchedule.fromMonth` | integer |
| `*.paymentSchedule.months` | integer |
| `*.paymentSchedule.rate` | rate |
| `*.pension.annual` | currency |
| `*.pension.cpiPeak` | decimal |
| `*.pension.fullRatePaymentsLeft` | integer |
| `*.pension.reversionAnnual` | currency |
| `*.pension.startMs` | date |
| `*.pension.taxedShare` | rate |
| `*.pensionShare` | rate |
| `*.plannedSaleDate` | date |
| `*.postFixedFromMonth` | integer |
| `*.primeSpread` | rate |
| `*.purchaseDate` | date |
| `*.repairLambda` | decimal |
| `*.repairProb` | percentage |
| `*.repairSigma` | decimal |
| `*.repairValuePct` | percentage |
| `*.rmdBasis.balance` | currency |
| `*.rmdBasis.year` | year |
| `*.rolloverConversions.*.conversionMs` | date |
| `*.runningCostGrowth` | rate |
| `*.runningCostValuePct` | percentage |
| `*.targetBand` | percentage |
| `*.targetComposition.*` | percentage |
| `activeRegimes.*.currentFactor` | decimal |
| `activeRegimes.*.durationMonths` | integer |
| `activeRegimes.*.interestRateAdjustment.*` | rate |
| `activeRegimes.*.reboundPeak` | decimal |
| `activeRegimes.*.reboundStart` | decimal |
| `activeRegimes.*.returnAdjustment.*` | rate |
| `activeRegimes.*.severity` | percentage |
| `activeRegimes.*.yieldCurveTwist.*.*.spread` | rate |
| `activeRegimes.*.yieldCurveTwist.*.*.tenor` | decimal |
| `ageBandSpending.appliedFactor` | decimal |
| `amortizedSpending.date` | date |
| `amortizedSpending.horizonYears` | decimal |
| `amortizedSpending.monthly` | currency(USD) |
| `amortizedSpending.portfolio` | currency(USD) |
| `amortizedSpending.resources` | currency(USD) |
| `amortizedSpending.socialSecurityPv` | currency(USD) |
| `amortizedSpending.targetMonthly` | currency(USD) |
| `auCapitalGainsYTD` | currency(AUD) |
| `auCgtEffectiveRate` | percentage |
| `auDeductibleSuperYTD` | currency(AUD) |
| `auDeferredCapitalGainsYTD` | currency(AUD) |
| `auDeferredDiscountableGainsYTD` | currency(AUD) |
| `auDiscountableGainsYTD` | currency(AUD) |
| `auDiscountAllowanceYTD` | currency(AUD) |
| `auDiscountApportionedBaseYTD` | currency(AUD) |
| `auForexElectionAccounts.*` | text |
| `auForexElectionState.aprN` | integer |
| `auForexElectionState.aprSum` | decimal |
| `auForexElectionState.aprY` | year |
| `auForexElectionState.from` | date |
| `auForexElectionState.fy` | year |
| `auForexElectionState.level` | integer |
| `auForexElectionState.n` | integer |
| `auForexElectionState.rate` | fxRate |
| `auForexElectionState.start` | date |
| `auForexMethod` | text |
| `auForexOpeningRate` | fxRate |
| `auFrankingCreditYTD` | currency(AUD) |
| `auFxOpeningRate` | fxRate |
| `auGdpUplift` | decimal |
| `auGrossCapitalLossesYTD` | currency(AUD) |
| `auNonResidentWithholdingYTD` | currency(AUD) |
| `auNotionalTaxRate` | decimal |
| `auNrWithholdingInterestYTD` | currency(AUD) |
| `auNrWithholdingUnfrankedDividendYTD` | currency(AUD) |
| `auOrdinaryIncomeYTD` | currency(AUD) |
| `auPersonCapitalGainsYTD.*` | currency(AUD) |
| `auPersonCapitalLossPool.*` | currency(AUD) |
| `auPersonDeductibleSuperYTD.*` | currency(AUD) |
| `auPersonDeferredCapitalGainsYTD.*` | currency(AUD) |
| `auPersonDeferredDiscountableGainsYTD.*` | currency(AUD) |
| `auPersonDiscountableGainsYTD.*` | currency(AUD) |
| `auPersonDiscountAllowanceYTD.*` | currency(AUD) |
| `auPersonDiscountApportionedBaseYTD.*` | currency(AUD) |
| `auPersonEarnedIncomeYTD.*` | currency(AUD) |
| `auPersonFrankingCreditYTD.*` | currency(AUD) |
| `auPersonGrossCapitalLossesYTD.*` | currency(AUD) |
| `auPersonI1YTD.*.*` | currency(AUD) |
| `auPersonNonResidentWithholdingYTD.*` | currency(AUD) |
| `auPersonNrWithholdingInterestYTD.*` | currency(AUD) |
| `auPersonNrWithholdingUnfrankedDividendYTD.*` | currency(AUD) |
| `auPersonOrdinaryIncomeYTD.*` | currency(AUD) |
| `auPersonPost2027DiscountAllowanceYTD.*` | currency(AUD) |
| `auPersonPost2027DiscountBaseYTD.*` | currency(AUD) |
| `auPersonPost2027NewDwellingYTD.*` | currency(AUD) |
| `auPersonRealCapitalGainsYTD.*` | currency(AUD) |
| `auPersonSuperStreamYTD.*.*` | currency(AUD) |
| `auPersonSuperTaxYTD.*` | currency(AUD) |
| `auPersonTaxLossPool.*` | currency(AUD) |
| `auPersonUsSourceCapGainsAudYTD.*` | currency(AUD) |
| `auPersonUsSourceGrossCapLossesAudYTD.*` | currency(AUD) |
| `auPersonUsSourceOrdinaryAudYTD.*` | currency(AUD) |
| `auPersonUsSourceRealCapGainsAudYTD.*` | currency(AUD) |
| `auRealCapitalGainsYTD` | currency(AUD) |
| `auSuperCapsByPerson.*.bringForward.firstFy` | year |
| `auSuperCapsByPerson.**` | currency(AUD) |
| `auSuperLumpSumTaxYTD` | currency(AUD) |
| `auSuperTaxYTD` | currency(AUD) |
| `baseAppreciationRates.*` | rate |
| `baseExchangeRates.*` | fxRate |
| `baseFxFees.*` | currency(USD) |
| `baseFxVol.*` | decimal |
| `baseGrowthRates.*` | rate |
| `baseInflationRates.*` | rate |
| `baseInterestRates.*` | rate |
| `baseYieldCurve.*.*.spread` | rate |
| `baseYieldCurve.*.*.tenor` | decimal |
| `bracketIndexAccumulator` | decimal |
| `bracketIndexAccumulator.*` | decimal |
| `bracketIndexAccumulatorByYear` | decimal |
| `bracketIndexAccumulatorByYear.**` | decimal |
| `bracketIndexSpreads.*` | rate |
| `businessIncomeIndexBase.*` | decimal |
| `contributionsSuspended` | boolean |
| `cpiAccumulator` | decimal |
| `cpiAccumulator.*` | decimal |
| `cpiRates.*` | rate |
| `cumulativeConsumption` | currency(USD) |
| `cumulativeConsumptionMarginalUtility` | decimal |
| `cumulativeConsumptionUtility` | decimal |
| `cumulativeConsumptionUtilityCount` | integer |
| `cumulativeDeficit` | currency(USD) |
| `cumulativeTaxesPaid` | currency(USD) |
| `currentPeriods.*.endMs` | date |
| `currentPeriods.*.name` | text |
| `currentPeriods.*.startMs` | date |
| `deceased.*.date` | date |
| `deceased.*.taxJurisdiction` | text |
| `deficitMonths` | integer |
| `dependents.*.careExpenseAnnual` | decimal |
| `dependents.*.studentThroughYear` | year |
| `discretionarySharePct` | percentage |
| `drawdownRebalanceWeight` | decimal |
| `drawdownSleeveWeights.*` | decimal |
| `effectiveAppreciationRates.*` | rate |
| `effectiveExchangeRates.*` | fxRate |
| `effectiveFxFees.*` | currency(USD) |
| `effectiveFxVol.*` | decimal |
| `effectiveGrowthRates.*` | rate |
| `effectiveInflationRates.*` | rate |
| `effectiveInterestRates.*` | rate |
| `equityAnchor.glideYears` | decimal |
| `equityAnchor.long.*` | rate |
| `equityAnchor.near.*` | rate |
| `equityAnchor.nearYears` | decimal |
| `equityAnchor.startYear` | integer |
| `equityInflationPassThrough.*` | rate |
| `equityMarketShock.year` | integer |
| `equityMarketShock.z` | decimal |
| `equityMonthShape.*.*` | decimal |
| `equityReturnBootstrap.index` | integer |
| `equityReturnBootstrap.pinned` | boolean |
| `equityReturnBootstrap.remaining` | integer |
| `equityReturnBootstrap.year` | integer |
| `equityReturnDev.*` | rate |
| `equityReturnDriftComp.*` | rate |
| `equityReturnMarketDev` | rate |
| `equityReturnMonthShapeNext.*.*` | decimal |
| `excusedDeficit` | currency(USD) |
| `expenseRebaseRates.*` | fxRate |
| `expenses.discretionary` | currency(USD) |
| `expenses.essential` | currency(USD) |
| `failureExcusedFrom` | date |
| `farm.cash.*` | currency |
| `farm.contracted.*` | decimal |
| `farm.cropYear` | year |
| `farm.pools.*.bushels` | decimal |
| `farm.pools.*.cropYear` | year |
| `farm.pools.*.enteredMs` | date |
| `farm.pools.*.harvested` | decimal |
| `farm.receivables.*.amount` | currency |
| `farm.receivables.*.bushels` | decimal |
| `farm.receivables.*.cropYear` | year |
| `foreignGeneralCapGainsYTD` | currency(USD) |
| `foreignGeneralIncomeYTD` | currency(USD) |
| `foreignPassiveCapGainsYTD` | currency(USD) |
| `foreignPassiveIncomeYTD` | currency(USD) |
| `ftcCurrentForeignTax` | currency(USD) |
| `ftcCurrentGeneral` | currency(USD) |
| `ftcCurrentPassive` | currency(USD) |
| `ftcCurrentResourced` | currency(USD) |
| `ftcPoolGeneral.*` | currency(USD) |
| `ftcPoolPassive.*` | currency(USD) |
| `ftcPoolResourced.*` | currency(USD) |
| `ftcYTD` | currency(USD) |
| `fxAnchorRates.*` | fxRate |
| `fxDeviation.*` | decimal |
| `fxLongRun.gap.*` | decimal |
| `fxLongRun.speed` | decimal |
| `fxLongRun.startMs` | date |
| `fxLongRunShift.*` | decimal |
| `fxPppIndex.*` | decimal |
| `hedgeOverlay.carriedLoss.*` | rate |
| `hedgeOverlay.cost` | rate |
| `hedgeOverlay.foreignCashRate` | rate |
| `hedgeOverlay.fxMark.*` | fxRate |
| `hedgeOverlay.fxMarkDist.*` | fxRate |
| `hedgeOverlay.fxShiftMark.*` | decimal |
| `hedgeOverlay.fxShiftMarkDist.*` | decimal |
| `inflationAccumulator` | decimal |
| `inflationAccumulator.*` | decimal |
| `inflationDev.*` | rate |
| `inflationFloor` | rate |
| `inflationLatent.*` | decimal |
| `inflationLatentPrior.*` | decimal |
| `inflationLedger.atMs` | date |
| `inflationLedger.rates.*` | rate |
| `inflationLedger.windows.*.rate0.*` | rate |
| `inflationLedger.windows.*.startMs` | date |
| `inflationLedger.windows.*.sum.*` | decimal |
| `inflationPathLedger.atMs` | date |
| `inflationPathLedger.rates.*` | rate |
| `inflationPathLedger.windows.*.rate0.*` | rate |
| `inflationPathLedger.windows.*.startMs` | date |
| `inflationPathLedger.windows.*.sum.*` | decimal |
| `inflationRates.*` | rate |
| `k401ContributionsYTD.*.*` | currency(USD) |
| `limitIndexAccumulator` | decimal |
| `limitIndexAccumulator.*` | decimal |
| `marketDividendYields.*` | rate |
| `marketIndex.*.price` | index |
| `marketIndex.*.total` | index |
| `marketIndexAsOfMs` | date |
| `metrics.*` | metric |
| `metrics.afterTaxNetLiquidity` | currency(USD) |
| `metrics.afterTaxNetWorth` | currency(USD) |
| `metrics.msbsUnfundedBenefit` | currency(USD) |
| `metrics.netLiquidity` | currency(USD) |
| `metrics.netWorth` | currency(USD) |
| `metrics.netWorthInclSpeculative` | currency(USD) |
| `monthlyExpenses` | currency(USD) |
| `mpcBondLadderRungs` | integer |
| `mpcDecisionApplied.date` | date |
| `mpcDecisionApplied.levers.*` | text |
| `mpcDecisionApplied.runId` | text |
| `mpcDecisionApplied.throughMs` | integer |
| `mpcSpendingBands.*.monthlyAmount` | currency(USD) |
| `mpcSpendingBands.*.startAge` | integer |
| `mpcTargetAllocation.*` | percentage |
| `outOfFundsDate` | date |
| `people.*.lifeExpectancy` | integer |
| `people.*.residency` | text |
| `people.*.residencyHistory.*.country` | text |
| `people.*.residencyHistory.*.fromMs` | date |
| `people.*.residencySinceMs` | date |
| `people.*.residencyState` | text |
| `people.*.spells.*.baseMonthlyWage` | currency |
| `people.*.spells.*.endMs` | date |
| `people.*.spells.*.realGrowth` | rate |
| `people.*.spells.*.startMs` | date |
| `people.*.ssClaimAge` | integer |
| `people.*.ssEntitledMs` | date |
| `people.*.ssSurvivorFromMs` | date |
| `people.*.ssSurvivorPia` | currency(USD) |
| `people.*.ssSurvivorRatio` | decimal |
| `people.*.ssSurvivorRibLimCap` | decimal |
| `percentOfWealth.age` | integer |
| `percentOfWealth.date` | date |
| `percentOfWealth.monthly` | currency(USD) |
| `percentOfWealth.priceLevel` | decimal |
| `percentOfWealth.rate` | decimal |
| `percentOfWealth.rawMonthly` | currency(USD) |
| `percentOfWealth.targetMonthly` | currency(USD) |
| `percentOfWealth.wealth` | currency(USD) |
| `priceStepFrom.*` | date |
| `primeDev.*` | rate |
| `primeFloor.*` | rate |
| `primeLinks.*.spread` | rate |
| `priorMarkCurve.*.*.spread` | rate |
| `priorMarkCurve.*.*.tenor` | decimal |
| `priorMarkMs` | date |
| `priorMarkRates.*` | rate |
| `propertyReturnDev.*` | rate |
| `propertyReturnDriftComp.*` | rate |
| `propertyReturnMarketDev` | rate |
| `scenarioComplete` | boolean |
| `scenarioFailed` | boolean |
| `securities.*.beta` | decimal |
| `securities.*.dividendYield` | rate |
| `securities.*.frankingCredit` | percentage |
| `securities.*.hedgeRatio` | percentage |
| `securities.*.idioVol` | decimal |
| `securityIndex.*.price` | index |
| `securityIndex.*.total` | index |
| `securityReturnDev.*` | rate |
| `securityReturnDriftComp.*` | rate |
| `securityReturnOverlay.*` | rate |
| `startingRates.dev.*` | rate |
| `startingRates.inflation.dev.*` | rate |
| `startingRates.inflation.k.*` | decimal |
| `startingRates.inflation.kg` | decimal |
| `startingRates.inflation.w` | decimal |
| `startingRates.speed` | decimal |
| `startingRates.startMs` | date |
| `stateBusinessNetYTD` | currency(USD) |
| `stateCapitalGainsYTD` | currency(USD) |
| `stateClosedParts.*.buckets.*` | currency(USD) |
| `stateClosedParts.*.fromMs` | date |
| `stateClosedParts.*.stateCode` | text |
| `stateClosedParts.*.toMs` | date |
| `stateCommunityCollegeTaxYTD` | currency(USD) |
| `stateMoveYears.*` | year |
| `stateNolCarryforward.*` | currency(USD) |
| `stateOrdinaryIncomeYTD` | currency(USD) |
| `statePartFromMs` | date |
| `statePensionIncomeYTD` | currency(USD) |
| `statePrepaidTaxYTD` | currency(USD) |
| `stateReturnHistory.*.*.brackets.*.*` | decimal |
| `stateReturnHistory.*.*.credits` | currency(USD) |
| `stateReturnHistory.*.*.nolBase` | currency(USD) |
| `stateReturnHistory.*.*.nolUsed` | currency(USD) |
| `stateReturnHistory.*.*.ratio` | decimal |
| `stateReturnHistory.*.*.taxable` | currency(USD) |
| `stateReturnHistory.*.*.year` | year |
| `stateSsIncomeYTD` | currency(USD) |
| `stateYearBusinessNetYTD` | currency(USD) |
| `stateYearCapitalGainsYTD` | currency(USD) |
| `stateYearOrdinaryIncomeYTD` | currency(USD) |
| `stateYearPensionIncomeYTD` | currency(USD) |
| `stateYearSsIncomeYTD` | currency(USD) |
| `superWithdrawalBlocked` | boolean |
| `taxBasis.AU.*.year` | year |
| `taxBasis.AU.**` | currency(AUD) |
| `taxBasis.US.**` | currency(USD) |
| `taxBasis.US.year` | year |
| `taxInstalmentsPaid.AU` | currency(AUD) |
| `taxInstalmentsPaid.US` | currency(USD) |
| `usBondInterestYTD` | currency(USD) |
| `usCapitalGainsYTD` | currency(USD) |
| `usCollectibleGainsYTD` | currency(USD) |
| `usDependentCareForState.agi` | currency(USD) |
| `usDependentCareForState.allowable` | currency(USD) |
| `usDependentCareForState.credit` | currency(USD) |
| `usDependentCareForState.year` | year |
| `usDependentCareYTD` | currency(USD) |
| `usFarmIncomeAveraging` | boolean |
| `usFarmingLossCarryback` | boolean |
| `usFeieElected` | boolean |
| `usFilingSingle` | boolean |
| `usFilingSingleBase` | boolean |
| `usFilingStatus` | text |
| `usForeignPassiveActivityIncomeYTD` | currency(USD) |
| `usFxOpeningRate` | fxRate |
| `usInvestmentInterestCarryforward` | currency(USD) |
| `usInvestmentInterestYTD` | currency(USD) |
| `usLongTermCapitalLossCarryforward` | currency(USD) |
| `usNegativeIncomeYTD` | currency(USD) |
| `usNetInvestmentIncomeYTD` | currency(USD) |
| `usNolCarryforward` | currency(USD) |
| `usNolForState.allowedLoss` | currency(USD) |
| `usNolForState.arising` | currency(USD) |
| `usNolForState.base` | currency(USD) |
| `usNolForState.excessBusinessLoss` | currency(USD) |
| `usNolForState.stateExemptInterest` | currency(USD) |
| `usNolForState.year` | year |
| `usNraSpouse.citizenKey` | text |
| `usNraSpouse.personKey` | text |
| `usNraSpouse.startingResidency` | text |
| `usNraSpouse.timeline.*.0` | date |
| `usNraSpouse.timeline.*.1` | text |
| `usOffReturnPersons.*` | text |
| `usOrdinaryIncomeYTD` | currency(USD) |
| `usPassiveActivityIncomeYTD` | currency(USD) |
| `usPassiveLossCarryforward` | currency(USD) |
| `usPenaltyYTD` | currency(USD) |
| `usPersonHousehold` | boolean |
| `usPficArrivals.startingResidency` | text |
| `usPficArrivals.timeline.*.0` | date |
| `usPficArrivals.timeline.*.1` | text |
| `usPficDeductionYTD` | currency(USD) |
| `usPficInclusionYTD` | currency(USD) |
| `usQbiJobYTD` | currency(USD) |
| `usQbiLossCarryforward` | currency(USD) |
| `usQbiSstbYTD` | currency(USD) |
| `usQbiUbiaYTD` | currency(USD) |
| `usQbiW2WagesYTD` | currency(USD) |
| `usQbiYTD` | currency(USD) |
| `usReturnHistory.*.brackets.*.*` | decimal |
| `usReturnHistory.*.gain` | currency(USD) |
| `usReturnHistory.*.jBase` | currency(USD) |
| `usReturnHistory.*.ltcgBrackets.*.*` | decimal |
| `usReturnHistory.*.nolBase` | currency(USD) |
| `usReturnHistory.*.nolUsed` | currency(USD) |
| `usReturnHistory.*.ordinary` | currency(USD) |
| `usReturnHistory.*.year` | year |
| `usSection988DisallowedLossYTD` | currency(USD) |
| `usSection988GainYTD` | currency(USD) |
| `usSeEarningsByPersonYTD.*` | currency(USD) |
| `usSeEarningsYTD` | currency(USD) |
| `usShortTermCapitalGainsYTD` | currency(USD) |
| `usShortTermCapitalLossCarryforward` | currency(USD) |
| `usSourceCapGainsAudYTD` | currency(AUD) |
| `usSourceCapGainsUsdYTD` | currency(USD) |
| `usSourceDividendsUsdYTD` | currency(USD) |
| `usSourceGeneralCapGainsUsdYTD` | currency(USD) |
| `usSourceGeneralUsdYTD` | currency(USD) |
| `usSourceGrossCapLossesAudYTD` | currency(AUD) |
| `usSourceInterestUsdYTD` | currency(USD) |
| `usSourceOrdinaryAudYTD` | currency(AUD) |
| `usSourceOrdinaryUsdYTD` | currency(USD) |
| `usSourcePassiveActivityUsdYTD` | currency(USD) |
| `usSourcePassiveCapGainsUsdYTD` | currency(USD) |
| `usSourcePassiveUsdYTD` | currency(USD) |
| `usSourceRealCapGainsAudYTD` | currency(AUD) |
| `usSsWagesByPersonYTD.*` | currency(USD) |
| `usSsWagesYTD` | currency(USD) |
| `usStateExemptInterestYTD` | currency(USD) |
| `usTaxPaidOnUsSourceAud` | currency(AUD) |
| `usUnrecaptured1250GainYTD` | currency(USD) |
| `usWithheldYTD` | currency(USD) |
| `wageIndex.*` | decimal |
| `washPendingLosses.*.heldFromMs` | date |
| `washPendingLosses.*.ms` | date |
| `washPendingLosses.*.units` | decimal |
| `washSaleLedger.*.filedYear` | year |
| `washSaleLedger.*.matchedFraction` | percentage |
| `washSaleLedger.*.ms` | date |
| `yieldCurve.*.*.spread` | rate |
| `yieldCurve.*.*.tenor` | decimal |
| `yieldCurveLevelDev.*` | rate |

---

## Topics (99)

Tier 2 — the hand-written prose under `help/`, listed by what it CITES rather than
summarised. A topic may not restate a param description (design 108 §3), so there is
nothing here to duplicate: the row points at the file, and the file says the thing
tier 1 cannot. **Cites** is the frontmatter, which is also what the gate checks and
what the in-app panel keys on.

| topic | kind | words | cites |
|---|---|---|---|
| [Account](nodes/account.md) | node | 245 | 4 panels · design 54, 56, 86, 87, 113, 119, 135 |
| [Action](nodes/action.md) | node | 200 | 3 panels · design 2, 91 |
| [Action Detail](panels/action-detail.md) | panel | 172 | 1 panel · design 91 |
| [Age 65](concepts/age-65.md) | concept | 280 | — |
| [Allocation](panels/allocation.md) | panel | 185 | 1 panel · design 82 |
| [Allocation and Rebalancing](concepts/allocation-and-rebalancing.md) | concept | 400 | 2 panels · 17 params · design 61, 82, 115 |
| [AU Tax and PAYG Instalments](concepts/au-tax.md) | concept | 236 | 2 panels · 6 params · design 107 |
| [Behavioral Strategies](concepts/behavioral-strategies.md) | concept | 232 | 2 panels · 5 params · design 29 |
| [Inheritance](nodes/bequest.md) | node | 233 | 2 panels · design 63 |
| [Bond Ladders](concepts/bond-ladders.md) | concept | 392 | 1 panel · 10 params · design 66, 121, 125, 128 |
| [Bonds](panels/bonds.md) | panel | 246 | 1 panel · design 130, 66 |
| [Bonus](nodes/bonus.md) | node | 169 | design 116 |
| [Chart](panels/chart.md) | panel | 227 | 1 panel |
| [Collectible](nodes/collectible.md) | node | 205 | 2 panels · design 57, 88 |
| [Company Equity](nodes/company.md) | node | 214 | 2 panels · design 49, 72, 88 |
| [Graph](panels/config-graph.md) | panel | 197 | 1 panel |
| [Nodes](panels/config-list.md) | panel | 173 | 1 panel |
| [Contributions and Payroll](concepts/contributions-and-payroll.md) | concept | 242 | 1 panel · 15 params · design 95 |
| [Cost Basis and Company Equity](concepts/cost-basis-and-equity.md) | concept | 333 | 2 panels · 3 params · design 94, 72 |
| [Field × Action](panels/cross-action-query.md) | panel | 196 | 1 panel |
| [Cross-Border Residency](concepts/cross-border-residency.md) | concept | 396 | 2 panels · 6 params · design 36, 52, 143 |
| [Currency Hedging](concepts/currency-hedging.md) | concept | 398 | 3 params · 1 action · design 120, 121 |
| [Dashboard](panels/dashboard.md) | panel | 183 | 1 panel |
| [Dependents](nodes/dependent.md) | node | 248 | design 144 |
| [Dependent Care](concepts/dependent-care.md) | concept | 393 | design 144 |
| [Decision Graph](panels/dg-config.md) | panel | 168 | 1 panel · design 30 |
| [DG Results](panels/dg-results.md) | panel | 162 | 1 panel · design 30 |
| [Drawdown Order](concepts/drawdown-order.md) | concept | 334 | 2 panels · 22 params · design 44, 65, 97 |
| [Early Withdrawal](concepts/early-withdrawal.md) | concept | 284 | 1 panel · 8 params |
| [Economic Shocks](concepts/economic-shocks.md) | concept | 390 | 2 panels · 3 params |
| [Editing Liquidity Pools](workflows/editing-liquidity-pools.md) | workflow | 573 | 1 panel · 3 params · design 114, 110, 109, 123 |
| [Event](nodes/event.md) | node | 220 | 2 panels · design 2 |
| [Event Sourcing](concepts/event-sourcing.md) | concept | 399 | 3 panels · design 2, 16, 91 |
| [Node History](panels/exec-history.md) | panel | 222 | 1 panel |
| [Farm MC](panels/farm-mc.md) | panel | 197 | 1 panel · design 134 |
| [Farm MC Results](panels/farm-mc-results.md) | panel | 227 | 1 panel · design 134 |
| [Farm Results into a Household Plan](workflows/farm-to-household.md) | workflow | 600 | 4 params · 2 tools · design 134 |
| [Field P&L](panels/field-pnl.md) | panel | 229 | 1 panel · 1 param · design 134 |
| [Forward Ladders](concepts/forward-ladders.md) | concept | 398 | 1 panel · 1 param · design 135, 97, 128 |
| [Funding and Instalments](concepts/funding-and-instalments.md) | concept | 248 | 2 panels · 3 params · design 107 |
| [FX](concepts/fx.md) | concept | 392 | 2 panels · 9 params · design 47, 87, 147, 122 |
| [Handler](nodes/handler.md) | node | 208 | 2 panels · design 2 |
| [Help](panels/help.md) | panel | 223 | 1 panel · design 108 |
| [Holdings](panels/holdings.md) | panel | 232 | 1 panel · design 82 |
| [Inflation](concepts/inflation.md) | concept | 390 | 2 panels · 18 params · design 103, 125, 141, 154 |
| [Edit](panels/inspector.md) | panel | 182 | 1 panel |
| [Interest Rates and the Yield Curve](concepts/interest-rates.md) | concept | 362 | 2 panels · 23 params · design 56, 67 |
| [Job](nodes/job.md) | node | 230 | 2 panels · design 116, 50, 73, 119 |
| [Journal Report](panels/journal-report.md) | panel | 193 | 1 panel · design 16 |
| [Judging a Plan by Its Spending](concepts/judging-by-spending.md) | concept | 399 | 1 panel · 1 param · design 140, 89, 39 |
| [Lineage](panels/lineage.md) | panel | 196 | 1 panel · design 30 |
| [Liquidity Pools](concepts/liquidity-pools.md) | concept | 392 | 1 panel · 7 params · design 97 |
| [Monte Carlo](panels/mc-config.md) | panel | 241 | 1 panel · design 100, 138 |
| [MC Results](panels/mc-results.md) | panel | 247 | 1 panel · design 100, 89, 138, 140 |
| [MC Runs](panels/mc-runs.md) | panel | 234 | 1 panel · design 100 |
| [Mortality and Survivorship](concepts/mortality.md) | concept | 263 | 2 panels · 5 params |
| [MPC Cockpit](panels/mpc-cockpit.md) | panel | 244 | 1 panel · design 39, 80 |
| [The Nebraska Return](concepts/nebraska-return.md) | concept | 370 | design 34, 144, 145 |
| [Non-Citizen Spouse](concepts/non-citizen-spouse.md) | concept | 298 | 1 param · design 146 |
| [Optimize](panels/opt-config.md) | panel | 247 | 1 panel |
| [OPT Results](panels/opt-results.md) | panel | 186 | 1 panel |
| [OPT Runs](panels/opt-runs.md) | panel | 139 | 1 panel |
| [Objectives and After-Tax Value](concepts/optimizer-objectives.md) | concept | 359 | 3 panels · 7 params · design 40 |
| [Parameters](panels/parameters.md) | panel | 188 | 1 panel · design 98 |
| [Paycheque](panels/paycheque.md) | panel | 197 | 1 panel · design 95, 107 |
| [Performance](panels/perf.md) | panel | 201 | 1 panel · design 78 |
| [Person](nodes/person.md) | node | 204 | 3 panels · design 116, 34, 95, 83 |
| [Australian Funds for a US Person (PFIC)](concepts/pfic.md) | concept | 400 | 1 action · design 150 |
| [Who Refills a Pool](concepts/pool-refills.md) | concept | 224 | 1 panel · 1 param · design 97 |
| [Pool Shapes Over Time](concepts/pool-shapes-over-time.md) | concept | 395 | 3 params · design 109, 114, 112, 97 |
| [Liquidity Pools](panels/pools.md) | panel | 240 | 1 panel · design 97, 124 |
| [Randomness and Seeds](concepts/randomness-and-seeds.md) | concept | 326 | 2 panels · 2 params · design 74 |
| [Real Property](nodes/real-property.md) | node | 221 | 2 panels · design 75, 83, 86, 48, 113 |
| [Real vs Nominal Dollars](concepts/real-vs-nominal.md) | concept | 398 | 12 panels · design 79, 89 |
| [Recorded MPC Runs](concepts/recorded-mpc-runs.md) | concept | 400 | 1 panel · 3 params · design 81, 80 |
| [Reducer](nodes/reducer.md) | node | 243 | 3 panels · design 2, 16 |
| [Residency Moves](nodes/residency-move.md) | node | 250 | design 143 |
| [Return Assumptions](concepts/return-assumptions.md) | concept | 361 | 2 panels · 14 params · design 99, 106, 127 |
| [Roth Conversions](concepts/roth-conversions.md) | concept | 374 | 2 panels · 9 params · design 29 |
| [Scenario](panels/scenario.md) | panel | 201 | 1 panel |
| [Scenario Compare](panels/scenario-compare.md) | panel | 205 | 1 panel |
| [Searching Pool Levers](concepts/searching-pool-levers.md) | concept | 399 | design 110, 97 |
| [Securities](panels/securities.md) | panel | 212 | 1 panel · design 94 |
| [Security](nodes/security.md) | node | 209 | 3 panels · design 94, 66, 93, 150 |
| [Social Security](concepts/social-security.md) | concept | 391 | 2 panels · 1 param · 3 actions · design 118, 30 |
| [Spending](panels/spending.md) | panel | 209 | 1 panel · design 89 |
| [The Spending Rule](concepts/spending-rule.md) | concept | 397 | 1 panel · 33 params · design 89, 96 |
| [Starting Conditions](concepts/starting-conditions.md) | concept | 387 | 16 params · 1 tool · design 141, 99 |
| [Starting a Plan Mid-Year](workflows/starting-mid-year.md) | workflow | 243 | design 152 |
| [State](panels/state-panel.md) | panel | 181 | 1 panel |
| [Stochastic Return Paths](concepts/stochastic-return-paths.md) | concept | 400 | 2 panels · 23 params · design 74, 90, 102, 121, 129, 131, 133 |
| [Super Tax-Free Component](concepts/super-components.md) | concept | 272 | 3 actions · design 95 |
| [Superannuation Access](concepts/superannuation.md) | concept | 399 | 1 panel · 4 actions · design 119, 77 |
| [Tax Harvesting and Asset Location](concepts/tax-harvesting.md) | concept | 235 | 2 panels · 3 params · design 29, 94 |
| [Tax History](nodes/tax-history.md) | node | 171 | design 152, 134 |
| [Time Controls and Step Back](workflows/time-controls-and-step-back.md) | workflow | 427 | 2 panels · design 139 |
| [Timeline](panels/timeline.md) | panel | 203 | 1 panel |
| [US Tax](concepts/us-tax.md) | concept | 398 | 1 panel · 8 params · design 71 |
| [Watchlist](panels/watchlist.md) | panel | 209 | 1 panel · design 101 |

---

## Design documents (162)

Tier 3 — the full argument behind each mechanic, in `design/`. The title is each
file's own H1, read out of it; there is no summary column, because a one-line precis
of an argument is a second copy of that argument and the argument is what changes.
Numbered order, not alphabetical: this is a series, and sorting it as text puts 100
between 10 and 11.

| doc | title |
|---|---|
| [`0-period-engine.md`](../design/0-period-engine.md) | Period Engine (UTC Epoch-Based) |
| [`1-adjustment-entry-system.md`](../design/1-adjustment-entry-system.md) | Adjustment Entry System — Technical Requirements Specification |
| [`2-unified-event-schema.md`](../design/2-unified-event-schema.md) | Unified Event Schema — Financial + Simulation Pipeline |
| [`3-branching-event-streams.md`](../design/3-branching-event-streams.md) | Branching Event Streams (Forkable Timelines) |
| [`4-branch-diff-insight-engine.md`](../design/4-branch-diff-insight-engine.md) | Branch Diff Engine & Automated Insight Generation |
| [`5-branch-merge-reconciliation.md`](../design/5-branch-merge-reconciliation.md) | Branch Merge & Reconciliation Engine |
| [`6-workbench-ui.md`](../design/6-workbench-ui.md) | Simulation Workbench UI Redesign Proposal |
| [`7-workbench-ui-plan.md`](../design/7-workbench-ui-plan.md) | Workbench UI Implementation Plan |
| [`8-serialization-test-plan.md`](../design/8-serialization-test-plan.md) | Scenario Serialization — Test Plan & Foundation |
| [`9-toolset-compiler.md`](../design/9-toolset-compiler.md) | 9 — Toolset Compiler MVP |
| [`10-display-settings-service.md`](../design/10-display-settings-service.md) | Design: AppDisplaySettings Service — Unified Timezone, Currency & Theme |
| [`11-taxservice-declarative-refactor.md`](../design/11-taxservice-declarative-refactor.md) | 11 — TaxService Declarative Refactor |
| [`12-toolset-ownership-refactor.md`](../design/12-toolset-ownership-refactor.md) | Design 12 — Toolset Ownership Refactor |
| [`13-prebuilt-scenario-parameters.md`](../design/13-prebuilt-scenario-parameters.md) | Design 13 — Prebuilt Scenario Parameter Editing |
| [`14-vite-migration.md`](../design/14-vite-migration.md) | Design: Vite Migration |
| [`15-config-as-source-of-truth.md`](../design/15-config-as-source-of-truth.md) | Design 15 — Config as Source of Truth (Defaults as Bootstrap Only) |
| [`16-journal-reporting-plugin.md`](../design/16-journal-reporting-plugin.md) | 16 — Journal Reporting Plugin |
| [`17-scenario-as-graph-node.md`](../design/17-scenario-as-graph-node.md) | 17 — Scenario as Graph Node |
| [`18-performance-enhancements.md`](../design/18-performance-enhancements.md) | Design: Simulation Performance Enhancements |
| [`19-type-registry.md`](../design/19-type-registry.md) | 19 — TypeRegistry, Action-Type Families, and the Per-Country Tax Split |
| [`20-decouple-residency-from-citizenship.md`](../design/20-decouple-residency-from-citizenship.md) | 20 — Decouple Residency from Citizenship; Per-Person, Country-Coded |
| [`21-financial-shock-and-regime-framework.md`](../design/21-financial-shock-and-regime-framework.md) | 21 — Financial Shock & Economic Regime Framework |
| [`22-css-design-system.md`](../design/22-css-design-system.md) | 22 — CSS Design System Rework |
| [`23-fx-exchange.md`](../design/23-fx-exchange.md) | 23 — FX Exchange Service |
| [`24-financial-modeling-roadmap.md`](../design/24-financial-modeling-roadmap.md) | 24 — Financial Modeling Roadmap |
| [`25-holding-level-state.md`](../design/25-holding-level-state.md) | 25 — Holding-Level State |
| [`25a-mc-nested-param-paths.md`](../design/25a-mc-nested-param-paths.md) | 25a — Monte Carlo Config: Nested Parameter Paths |
| [`26-dynamic-spending-strategies.md`](../design/26-dynamic-spending-strategies.md) | 26 — Dynamic Spending Strategies |
| [`27-mortality-and-survivor-mechanics.md`](../design/27-mortality-and-survivor-mechanics.md) | 27 — Mortality & Survivor Mechanics |
| [`28-time-varying-appreciation-and-bond-duration.md`](../design/28-time-varying-appreciation-and-bond-duration.md) | 28 — Time-Varying Appreciation & Bond Duration |
| [`29-behavioral-layer.md`](../design/29-behavioral-layer.md) | 29 — Behavioral Layer |
| [`30-decision-graph-analysis.md`](../design/30-decision-graph-analysis.md) | 30 — Decision-Graph Analysis & Scenario Comparison |
| [`31-state-field-exploration.md`](../design/31-state-field-exploration.md) | 31 — State-Field Exploration (Path-Addressable Time-Series) |
| [`32-param-field-linking.md`](../design/32-param-field-linking.md) | Design: Parameter ↔ Field Linking — one source of truth for editable values |
| [`33-age-banded-spending.md`](../design/33-age-banded-spending.md) | 33 — Age-Banded Spending |
| [`34-us-state-income-tax.md`](../design/34-us-state-income-tax.md) | 34 — US State Income Tax (Residency-Based, Pluggable by Year) |
| [`35-drawdown-owner-ordering.md`](../design/35-drawdown-owner-ordering.md) | 35 — Drawdown Owner Ordering |
| [`36-au-move-tax-effect-analysis.md`](../design/36-au-move-tax-effect-analysis.md) | 36 — US→AU Move: All-Else-Equal Tax-Effect Analysis |
| [`37-reducer-test-framework.md`](../design/37-reducer-test-framework.md) | 37 — Reducer Test Framework & Postcondition Coverage |
| [`38-optimization-solver-framework.md`](../design/38-optimization-solver-framework.md) | 38 — Optimization Solver Framework |
| [`39-mpc-financial-controller.md`](../design/39-mpc-financial-controller.md) | 39 — MPC Financial Controller (closed-loop advisor cockpit) |
| [`40-after-tax-net-worth.md`](../design/40-after-tax-net-worth.md) | 40 — After-Tax Re-pricing (pricing the embedded deferred-tax liability) |
| [`41-windowed-prediction-horizon.md`](../design/41-windowed-prediction-horizon.md) | 41 — Windowed Prediction Horizon (sliding fixed-length look-ahead) |
| [`42-roth-lever-snapshot-rollout-fidelity.md`](../design/42-roth-lever-snapshot-rollout-fidelity.md) | 42 — Roth Lever: snapshot-rollout fidelity (the income-target must move the rollout) |
| [`43-basis-accounting-integrity.md`](../design/43-basis-accounting-integrity.md) | 43 — Basis-Accounting Integrity (cost basis & the contribution/earnings ledger) |
| [`44-cross-border-drawdown-actions.md`](../design/44-cross-border-drawdown-actions.md) | 44 — Cross-Border Drawdown Actions (missing INTL_TRANSFER and withdrawal-tax actions in `replenishSavings`) |
| [`45-early-withdrawal-decant-lever.md`](../design/45-early-withdrawal-decant-lever.md) | 45 — Early-Withdrawal "Decant" Lever (proactive pre-move US retirement drawdown, + multi-lever MPC) |
| [`46-mpc-performance-implementation.md`](../design/46-mpc-performance-implementation.md) | 46 — Implementation Guide: Structured Online Surrogate |
| [`46-mpc-performance.md`](../design/46-mpc-performance.md) | 46 — MPC Performance (structured online surrogate over the black-box sim) |
| [`47-time-varying-fx-rates.md`](../design/47-time-varying-fx-rates.md) | 47 — Time-Varying FX Rates (regime-driven, seeded, snapshot-cheap) |
| [`48-rental-income.md`](../design/48-rental-income.md) | 48 — Rental Income on Real Property (dual-country, occupancy-driven, tax-aware) |
| [`49-company-sale-asset.md`](../design/49-company-sale-asset.md) | 49 — Company Sale as a First-Class Sellable Asset (`CompanyEquity`) |
| [`50-au-source-wages.md`](../design/50-au-source-wages.md) | 50 — AU-source Wages (currency-routed, residency-aware tax) |
| [`51-tax-bucket-fx-normalization.md`](../design/51-tax-bucket-fx-normalization.md) | 51 — Tax-bucket FX normalization (single canonical currency per accumulator) |
| [`52-true-foreign-tax-credit.md`](../design/52-true-foreign-tax-credit.md) | 52 — True Cross-Border Relief (FEIE + basketed FTC + AU FITO) |
| [`53-account-basis-refactor-and-offset.md`](../design/53-account-basis-refactor-and-offset.md) | 53 — Account basis refactor + AU offset account |
| [`54-loan-liability-accounts.md`](../design/54-loan-liability-accounts.md) | 54 — Loan (liability) accounts + offset re-targeting |
| [`55-configuration-driven-parameters.md`](../design/55-configuration-driven-parameters.md) | 55 — Configuration-driven (dynamic) parameters |
| [`56-prime-relative-rates.md`](../design/56-prime-relative-rates.md) | 56 — Prime-relative rates (central-bank anchored cash & loan rates) |
| [`57-au-cgt-reform-2027.md`](../design/57-au-cgt-reform-2027.md) | 57 — AU CGT reform: indexation + 30% minimum tax (from 1 July 2027) |
| [`58-drawdown-cross-border-lever.md`](../design/58-drawdown-cross-border-lever.md) | 58 — Drawdown control levers: cross-border mode, orderable priority, and pooled-tier draws |
| [`59-treasury-bond-state-tax.md`](../design/59-treasury-bond-state-tax.md) | 59 — Treasury-aware bond coupon taxation (US state exemption) |
| [`60-cash-sleeve-money-market-yield.md`](../design/60-cash-sleeve-money-market-yield.md) | 60 — Money-market yield on cash sleeves of equity-served accounts |
| [`61-holding-allocation-lever-implementation.md`](../design/61-holding-allocation-lever-implementation.md) | 61 — Implementation Guide: Holding-allocation lever |
| [`61-holding-allocation-lever.md`](../design/61-holding-allocation-lever.md) | 61 — Holding-allocation lever: optimize the Stock/Bond/Cash/Gold mix over time |
| [`62-residency-change-cgt-fidelity.md`](../design/62-residency-change-cgt-fidelity.md) | 62 — Residency-change CGT fidelity (deemed-acquisition holding period + foreign real property) |
| [`63-inheritance.md`](../design/63-inheritance.md) | 63 — Inheritance (scheduled bequest of external-decedent assets + per-country death tax) |
| [`64-mpc-attention-mechanisms.md`](../design/64-mpc-attention-mechanisms.md) | 64 — Attention Mechanisms for the MPC Solver |
| [`65-allocation-aware-drawdown.md`](../design/65-allocation-aware-drawdown.md) | 65 — Allocation-aware drawdown: choose *which holding type* to sell for a debit |
| [`66-bond-fidelity.md`](../design/66-bond-fidelity.md) | 66 — Bond fidelity: from a bond-fund proxy to first-class fixed income |
| [`67-bond-yield-curve.md`](../design/67-bond-yield-curve.md) | 67 — Bond yield curve: from a single fixed-income rate to a term structure |
| [`68-year-of-death-tax-settlement.md`](../design/68-year-of-death-tax-settlement.md) | 68 — Year-of-death tax settlement fidelity |
| [`69-self-employment-income.md`](../design/69-self-employment-income.md) | 69 — Self-Employment Income (US SECA + AU sole-trader), both countries |
| [`70-account-display-names.md`](../design/70-account-display-names.md) | 70 — Account display names (show the name, keep the key) |
| [`71-tax-worksheet-csv-export.md`](../design/71-tax-worksheet-csv-export.md) | 71 — Tax worksheet CSV export (validate the tax framework by hand) |
| [`72-company-equity-sale-fixes.md`](../design/72-company-equity-sale-fixes.md) | 72 — Company equity sale: cross-border fidelity fixes |
| [`73-tax-export-validation-fixes.md`](../design/73-tax-export-validation-fixes.md) | 73 — Cross-border source defects surfaced by tax-export validation |
| [`74-stochastic-return-paths.md`](../design/74-stochastic-return-paths.md) | 74 — Stochastic return paths: from one constant rate per run to sequence-of-returns risk |
| [`75-house-costs-and-property-return-path.md`](../design/75-house-costs-and-property-return-path.md) | 75 — House costs and the property return path: appreciation that co-moves with markets, plus the running cost of owning |
| [`76-au-per-person-income-attribution.md`](../design/76-au-per-person-income-attribution.md) | 76 — AU per-person income attribution |
| [`77-au-super-fund-tax-and-ftc-creditability.md`](../design/77-au-super-fund-tax-and-ftc-creditability.md) | 77 — AU super fund tax: incidence, the age-60 gate, and FTC creditability |
| [`78-simulation-telemetry-cost.md`](../design/78-simulation-telemetry-cost.md) | 78 — Simulation performance: telemetry cost and history-proportional work |
| [`79-real-vs-nominal-display.md`](../design/79-real-vs-nominal-display.md) | 79 — Real vs. Nominal value display (constant-dollar toggle) |
| [`80-feasibility-preserving-harvest.md`](../design/80-feasibility-preserving-harvest.md) | 80 — Feasibility-preserving harvest: why a baked plan goes broke and the controller doesn't |
| [`81-run-as-replayable-artifact.md`](../design/81-run-as-replayable-artifact.md) | 81 — The MPC run as a dated decision schedule the simulation plays |
| [`82-allocation-over-time-reporting.md`](../design/82-allocation-over-time-reporting.md) | 82 — Allocation over time: reporting the realized asset mix |
| [`83-us-au-tax-treaty-intricacies.md`](../design/83-us-au-tax-treaty-intricacies.md) | 83 — US–AU tax treaty intricacies: §904 baskets, resourcing, and the limitation |
| [`84-roth-s99b-decant-vs-hold.md`](../design/84-roth-s99b-decant-vs-hold.md) | 84 — Roth IRA under s99B: decant before the move, or hold and pay Australia? |
| [`85-cross-border-tax-coupling.md`](../design/85-cross-border-tax-coupling.md) | 85 — Cross-border tax coupling: where country-pair logic should live |
| [`86-leveraged-property-fidelity.md`](../design/86-leveraged-property-fidelity.md) | 86 — Leveraged property fidelity: loss carryforward, interest-only debt, and interest deductibility |
| [`87-foreign-currency-basis-pools.md`](../design/87-foreign-currency-basis-pools.md) | 87 — Foreign-currency basis pools: §988 on cash, not just on debt |
| [`88-speculative-assets.md`](../design/88-speculative-assets.md) | 88 — Speculative assets: model the what-if without banking it |
| [`89-spending-over-time-reporting.md`](../design/89-spending-over-time-reporting.md) | 89 — Spending over time: what the plan actually costs |
| [`90-equity-fidelity-and-capital-losses.md`](../design/90-equity-fidelity-and-capital-losses.md) | 90 — Equity fidelity and capital losses |
| [`91-journal-payload-manifest.md`](../design/91-journal-payload-manifest.md) | 91 — The journal payload manifest: what it gates, and what it doesn't |
| [`92-fx-observation-overlay.md`](../design/92-fx-observation-overlay.md) | 92 — The FX observation overlay: driving the simulation from a published rate feed |
| [`93-holding-units-substrate.md`](../design/93-holding-units-substrate.md) | 93 — Units as the holding substrate: making par, and eventually shares, unfalsifiable |
| [`94-equity-as-security-positions.md`](../design/94-equity-as-security-positions.md) | 94 — Equity as security positions (design 93's Option C) |
| [`95-wage-logic-and-payroll-contributions.md`](../design/95-wage-logic-and-payroll-contributions.md) | 95 — Wage logic: splits, payroll contributions, and the taxes on a paycheque |
| [`96-percent-of-wealth-spending.md`](../design/96-percent-of-wealth-spending.md) | 96 — Percent-of-wealth spending, and a configurable wealth basis |
| [`97-liquidity-pools-and-drawdown-sequence.md`](../design/97-liquidity-pools-and-drawdown-sequence.md) | 97 — Liquidity Pools: the unified drawdown sequence (scaffolding) |
| [`98-sweepable-parameter-surface.md`](../design/98-sweepable-parameter-surface.md) | 98 — The sweepable parameter surface (Monte Carlo + Optimizer) |
| [`99-market-total-return-model.md`](../design/99-market-total-return-model.md) | 99 — One return per market: accounts derive their growth from their holdings |
| [`100-mc-analysis-surface.md`](../design/100-mc-analysis-surface.md) | 100 — The Monte Carlo analysis surface (in-app) |
| [`101-watchlists.md`](../design/101-watchlists.md) | 101 — Watchlists: named field sets that any panel can read and feed |
| [`102-historical-bootstrap-equity-returns.md`](../design/102-historical-bootstrap-equity-returns.md) | 102 — Historical block bootstrap for equity returns |
| [`103-stochastic-inflation-and-joint-history.md`](../design/103-stochastic-inflation-and-joint-history.md) | 103 — A stochastic inflation path, and history's years sampled jointly |
| [`104-prime-rate-follows-inflation.md`](../design/104-prime-rate-follows-inflation.md) | 104 — The prime rate follows inflation |
| [`105-super-fund-cgt-realisation.md`](../design/105-super-fund-cgt-realisation.md) | 105 — Super fund CGT on realisation |
| [`106-dividend-reinvestment-election.md`](../design/106-dividend-reinvestment-election.md) | 106 — Dividend reinvestment as an account election (and, later, a per-security one) |
| [`107-retirement-paycheck-and-tax-instalments.md`](../design/107-retirement-paycheck-and-tax-instalments.md) | 107 — The retirement paycheck, and paying tax in instalments |
| [`108-help-system.md`](../design/108-help-system.md) | 108 — The help system: generated reference, stamped prose, two surfaces |
| [`109-time-varying-pool-shapes.md`](../design/109-time-varying-pool-shapes.md) | 109 — Time-varying pool shapes: named shapes, and a schedule that selects one |
| [`110-liquidity-pool-control-surface.md`](../design/110-liquidity-pool-control-surface.md) | 110 — The liquidity pool control surface (design 97 §14, effort 2) |
| [`111-node-type-help.md`](../design/111-node-type-help.md) | 111 — Node-type help: the forms you actually author a plan in |
| [`112-dated-pool-targets.md`](../design/112-dated-pool-targets.md) | 112 — Dated pool targets: a pool size the MPC can decide |
| [`113-fixed-rate-loans.md`](../design/113-fixed-rate-loans.md) | 113 — Fixed-rate loans, fixed periods and split loans |
| [`114-pool-shape-inheritance-and-editor.md`](../design/114-pool-shape-inheritance-and-editor.md) | 114 — Pool shapes that inherit, and a pool editor that fits its panel |
| [`115-asset-class-restrictions.md`](../design/115-asset-class-restrictions.md) | 115 — Asset-class restrictions: keeping gold out of a US citizen's super |
| [`116-employment-spells.md`](../design/116-employment-spells.md) | 116 — Employment spells: more than one job per person |
| [`117-year-fields-to-dates.md`](../design/117-year-fields-to-dates.md) | 117 — Year fields become Dates |
| [`118-social-security-claiming.md`](../design/118-social-security-claiming.md) | 118 — Social Security claiming: claim age, spousal and survivor benefits |
| [`119-super-access-and-msbs.md`](../design/119-super-access-and-msbs.md) | 119 — Super access dates, multiple funds and MSBS |
| [`120-currency-hedged-equity.md`](../design/120-currency-hedged-equity.md) | 120 — Currency-hedged and unhedged foreign equity |
| [`121-shock-leg-offset-and-stagflation-calibration.md`](../design/121-shock-leg-offset-and-stagflation-calibration.md) | 121 — Delayed shock legs, a recalibrated stagflation, gold risk, and TIPS real yields |
| [`122-fx-purchasing-power-parity.md`](../design/122-fx-purchasing-power-parity.md) | 122 — The exchange rate follows the inflation gap (relative PPP) |
| [`123-pool-rows-after-a-session.md`](../design/123-pool-rows-after-a-session.md) | 123 — What a cockpit session's pool rows mean after the session |
| [`124-gates-on-an-empty-pool.md`](../design/124-gates-on-an-empty-pool.md) | 124 — What a pool gate measures, and protects, once its pool is empty |
| [`125-tips-expected-inflation.md`](../design/125-tips-expected-inflation.md) | 125 — Expected inflation for the TIPS market real yield |
| [`126-regime-study-model-gaps.md`](../design/126-regime-study-model-gaps.md) | 126 — Model gaps that limit regime studies |
| [`127-time-weighted-investment-earnings.md`](../design/127-time-weighted-investment-earnings.md) | 127 — Time-weighted investment earnings |
| [`128-ladder-aware-bond-buys.md`](../design/128-ladder-aware-bond-buys.md) | 128 — Ladder-aware bond buys (design 66 §10.5, Phase B) |
| [`129-stock-bond-correlation.md`](../design/129-stock-bond-correlation.md) | 129 — Stock–bond correlation as a regime property (design 126 G3) |
| [`130-bonds-panel.md`](../design/130-bonds-panel.md) | 130 — Bonds panel: holdings by bond type, and the maturity ladder |
| [`131-gold-return-drivers.md`](../design/131-gold-return-drivers.md) | 131 — Gold's return drivers: inflation, real rates and replayed history |
| [`132-au-cgt-1-july-2027-deemed-sale.md`](../design/132-au-cgt-1-july-2027-deemed-sale.md) | 132 — The 1 July 2027 deemed sale: assets held across the CGT reform |
| [`133-bootstrap-history-window-and-start-year.md`](../design/133-bootstrap-history-window-and-start-year.md) | 133 — Historical bootstrap: the history window and a pinned start year |
| [`134-farm-job-costing.md`](../design/134-farm-job-costing.md) | 134 — Farm job costing: a row-crop farm as a FinSim scenario |
| [`135-rolling-real-ladder-with-yield-gate.md`](../design/135-rolling-real-ladder-with-yield-gate.md) | 135 — A rolling real-amount ladder, bought only while real yields pay |
| [`136-mc-telemetry-in-seconds.md`](../design/136-mc-telemetry-in-seconds.md) | 136 — Monte Carlo with full telemetry in seconds, step 1: telemetry that costs what changed |
| [`137-mutable-engine-state.md`](../design/137-mutable-engine-state.md) | 137 — Monte Carlo in seconds, step 2: reducers write the state they are given |
| [`138-streaming-paired-mc.md`](../design/138-streaming-paired-mc.md) | 138 — Streaming Monte Carlo, and when a paired answer is settled |
| [`139-step-back-and-undo-log.md`](../design/139-step-back-and-undo-log.md) | 139 — Step back without a replay: an event-level undo log |
| [`140-mc-spending-over-time.md`](../design/140-mc-spending-over-time.md) | 140 — Spending over time in MC Results: judging a plan by what it lets you spend |
| [`141-starting-conditions.md`](../design/141-starting-conditions.md) | 141 — Starting conditions: a near-term and a long-run value for every market |
| [`142-aud-cost-base-for-foreign-currency-assets.md`](../design/142-aud-cost-base-for-foreign-currency-assets.md) | 142 — An AUD cost base for an Australian resident's foreign-currency assets |
| [`143-au-exit-and-remaining-au-cgt.md`](../design/143-au-exit-and-remaining-au-cgt.md) | 143 — Leaving Australia: CGT event I1, the s104-165 election, the return, and the remaining AU CGT gaps |
| [`144-dependents.md`](../design/144-dependents.md) | 144 — Dependents: the child tax credit, head of household, and the surviving-spouse years |
| [`145-part-year-state-residency.md`](../design/145-part-year-state-residency.md) | Design 145 — Part-year US state residency (#839) |
| [`146-nonresident-alien-spouse.md`](../design/146-nonresident-alien-spouse.md) | Design 146 — A nonresident-alien spouse: the §6013(g) election, MFS and HOH (#847) |
| [`147-au-forex-gains-on-usd-cash.md`](../design/147-au-forex-gains-on-usd-cash.md) | Design 147 — Div 775 forex gains and losses on an AU resident's USD cash (#835) |
| [`148-au-forex-on-brokerage-cash-sleeves.md`](../design/148-au-forex-on-brokerage-cash-sleeves.md) | Design 148 — Div 775 on the USD cash sleeve of an AU resident's investment account (#865) |
| [`149-us-basis-of-foreign-currency-lots.md`](../design/149-us-basis-of-foreign-currency-lots.md) | Design 149 — The USD basis of a US person's foreign-currency lots (#871) |
| [`150-pfic-mark-to-market.md`](../design/150-pfic-mark-to-market.md) | Design 150 — §1296 mark-to-market for a US person's AU-domiciled funds (#844) |
| [`151-floor-and-fun-bucket.md`](../design/151-floor-and-fun-bucket.md) | 151 — Floor and fun bucket: a laddered floor, with gains harvested into a bucket that discretionary spending draws down |
| [`152-income-before-the-start.md`](../design/152-income-before-the-start.md) | Design 152: Income earned before the plan starts |
| [`153-next-steps-report.md`](../design/153-next-steps-report.md) | Design 153: The next steps report |
| [`154-price-step-credits-time-elapsed.md`](../design/154-price-step-credits-time-elapsed.md) | Design 154: The price step credits the time that has passed |
| [`bus-unification-plan.md`](../design/bus-unification-plan.md) | Bus Unification Plan |
| [`inconsistencies.md`](../design/inconsistencies.md) | Inconsistencies, Rework Candidates, and Open Questions |
| [`requirements.md`](../design/requirements.md) | Requirements Tracker |
| [`roth-conversion-design.md`](../design/roth-conversion-design.md) | Roth Conversion: Design & TODO |


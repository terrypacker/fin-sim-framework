---
id: account
kind: node
title: Account
node: account
panels: [config-list, config-graph, holdings, pools]
design: [54-loan-liability-accounts.md, 56-prime-relative-rates.md, 86-leveraged-property-fidelity.md, 87-foreign-currency-basis-pools.md, 113-fixed-rate-loans.md, 119-super-access-and-msbs.md, 135-rolling-real-ladder-with-yield-gate.md]
stamps:
  panel:config-list: c29391
  panel:config-graph: 82a0c7
  panel:holdings: 962055
  panel:pools: 78458e
  node:account: f503cc
---

Every pot of money in the plan, and every debt: cash, brokerage, the four retirement
wrappers, a loan, an offset. One form covers them all, and the **Type** decides which
half of it you see — a loan shows a rate, a term and a payment source; a wrapper shows
its basis; a cash account shows a floor and the transaction flag.

An account is not a *holding*. Its balance is the sum of its positions, and those —
[Holdings](../panels/holdings.md) — carry the units, the basis lots and the market they
track. What lives here is the wrapper: who owns it, which country taxes it, when the
drawdown chain may reach it.

Three fields decide more than they look like they do.
**Transaction account** flags the one cash account per country that household money
flows through. **Drawdown** decides whether this account can fund spending at all —
blank excludes it, a real choice and a common accident, and a note warns when a Roth is
ranked ahead of taxed accounts. On a
foreign-currency pool, the **§988 basis** is what a disposition of that cash is
measured against: currency is property to a US person, and spending it realises
ordinary gain or loss. See [Liquidity Pools](../concepts/liquidity-pools.md) and
[Drawdown Order](../concepts/drawdown-order.md).

**Super** opens at its owner's preservation age once they stop working, when any job
held at 60 or later ends, or at 65. **Draw Start Date** waits longer, at the cost of
fund tax; see [Superannuation Access](../concepts/superannuation.md) and
[Super Tax-Free Component](../concepts/super-components.md).

## Fields

- `name` — What this account is called throughout the app, and the label on every chart that breaks the portfolio down. Free text.
- `type` — What kind of account this is: checking, savings, brokerage, 401(k), Roth, traditional IRA, superannuation, loan or offset. It decides the tax treatment of every dollar going in and out, which of the fields below apply, and which age gates stand between you and the balance. Changing it on an existing account is not a relabelling — it re-points the money at a different rule set.
- `country` — Which country's rules tax this account and which cash pool it belongs to. It also sets the default currency. A US person's Australian account is still theirs for US tax purposes — this decides where it sits, not who is taxed on it.
- `currency` — The currency the balance is held in. Defaults from the country. A non-base-currency balance is revalued as the rate moves, and for a US person a foreign cash balance is also a §988 pool — see the basis field below.
- `ownershipType` — Sole or joint, which decides how this account's income and gains are attributed between the two people. It matters wherever they have different marginal rates or different residencies.
- `ownerId` — The person who owns it when ownership is sole. Their age gates the retirement wrappers and their rate taxes the earnings, so this is an engine input rather than a label.
- `cashRate` — The interest rate the bank quotes, as an absolute decimal (0.03 = 3%). It is stored as a spread over the central-bank Prime rate, so a Prime move fans out to every linked account at once instead of being re-authored here.
- `fxBasisRate` — Foreign units per USD at which this pool's currency was acquired. Spending foreign cash is a disposition of non-functional currency and realises ordinary gain or loss against this rate. For a balance built up over years it is the balance-weighted average of the rates it came in at, so a long-accumulated pool is not at today's rate. Blank stamps the rate at the first disposition, which understates the exposure rather than inventing one.
- `cashDeductibleFraction` — The share of this pool put to an income-producing use, 0 to 1. It drives two tests at once: whether §988 applies to the expense at all, and whether a currency loss is deductible as a transaction entered into for profit. Blank means fully personal, which is the safe default — a personal currency loss is disallowed while the matching gain is still taxed. An offset backing a rental should be set explicitly.
- `drawdownPriority` — Where this account sits in the liquidation order, 1 first. BLANK EXCLUDES IT from the drawdown chain entirely: the balance still earns and still counts in net worth, but no spending shortfall will ever reach it, and it is not counted as reserve. That is the right setting for money that is genuinely not available, and the wrong one for an account you expected to fund retirement.
- `rebalanceExcluded` — Keeps the rebalancer away from this account: it is left out of the book being balanced, and nothing in it is bought or sold to fix the mix. Its holdings still count toward any pool that claims them, and spending can still draw on it. The bond ladder leaves it alone too: bonds entered here are held as entered. Use it for money that cannot be traded at will, such as TreasuryDirect I bonds.
- `auForexPrivate` — For an Australian resident, money leaving a USD deposit is taxed or deducted on how far the Australian dollar has moved since it went in, unless the money was held for private purposes. Tick this for a foreign-currency account kept for day-to-day personal spending, and its movements book nothing in Australia. Leave it off for cash held as an investment.
- `forwardLadderOn` — Makes this brokerage a forward ladder: money a pool flow buys into its BOND sleeve becomes dated bonds maturing on the payment dates of the years ahead, each sized to a fixed amount in today's money. Matured bonds become cash here and are spent; nothing rolls. Tick Hold Only too, so the rebalancer leaves the rungs alone. See [Forward Ladders](../concepts/forward-ladders.md) for the pools and flow that drive it.
- `forwardLadderYears` — How many calendar years ahead the ladder keeps funded, counted from the year after each purchase. The current year is never bought, since its rungs were bought a year earlier.
- `forwardLadderAnnualReal` — The spending each year of the ladder should cover, in start-of-run money. Each payment date gets an equal share, grown by the price index's CPI to the day of purchase.
- `forwardLadderPaymentDates` — The month-day dates each year a rung matures on, as MM-DD separated by commas, for example 01-15, 07-15. Blank is those two dates. More dates make smaller rungs that line up with spending more closely.
- `forwardLadderInflationLinked` — On buys TIPS-like rungs at the market real yield, whose principal grows with CPI. Off buys nominal rungs at the nominal yield, which is how a second ladder that fills while real yields are too low is built.
- `forwardLadderNetOfSocialSecurity` — Buys each rung short by the Social Security being paid on its date, so a ladder sized to a spending floor stops buying the part of the floor the benefit already pays. Only the household's own benefits count, not spousal or survivor ones, so it errs toward buying a little more. US price index only.
- `forwardLadderPriceIndex` — Which country's CPI grows the real amount, and the rungs' principal when they are inflation-linked. Blank follows the account's country.
- `forwardLadderMinTopUp` — How far short a date that already holds a rung must be, as a fraction of what it wants, before a purchase tops it up. Blank is 0.05. Indexation is credited monthly while the want moves at once, so without a floor every refill would buy a sliver of every date.
- `forwardLadderStartDate` — No rung is bought maturing before this date. Use it for a ladder that takes over from another on a known day. When the old ladder may stop early, Covered By is usually the better tool, because a fixed date leaves holes.
- `forwardLadderEndDate` — No rung is bought maturing after this date. Set it to the end of a plan that spends down to zero: a rung maturing after the end is money the plan never spends.
- `forwardLadderCoveredBy` — Other ladder accounts whose rungs count for this one: a date on which any of them already holds a rung is not bought here. It checks whether a rung exists, not its size, so it works across currencies. Set it on both ladders when two take turns, such as TIPS and a nominal ladder, or a US ladder followed by an Australian one after a move.
- `earningsBasis` — The earnings half of a retirement account's balance, computed as the balance less the contribution basis. Read-only: it is derived, and the two halves matter because a withdrawal takes basis out tax-free and earnings out taxable.
- `superScheme` — An ordinary fund, or a preserved MSBS (MilitarySuper) benefit for a member who has left the ADF. Fixed once created. On MSBS, the balance and holdings are the member benefit, ancillary benefit included. Draw Start Date is the election, kept between 55 (or leaving the ADF, if later) and 65. On it, Pension Share of the employer benefit becomes a CPI-indexed pension and the rest a lump sum, rolled into your other fund unless you are already released.
- `unfundedEmployerBenefit` — The unfunded part of the employer benefit, as the CSC statement shows it. It rises each 1 July with CPI and never falls, but it is not invested and is not in net worth. If the statement shows only an employer benefit total, enter the total less the funded part here. A former DFRDB member's unfunded productivity benefit is indexed the same way, so it goes here too.
- `fundedEmployerBenefit` — The funded (productivity) part of the employer benefit, from the statement. CSC invests it in its Balanced option whatever you chose for the member benefit, so it earns the mix below. It counts in net worth, but no draw reaches it before the election.
- `serviceEndDate` — The day the member left the ADF. The MSBS pension cannot start while serving, so a member who served past 55 cannot elect before this date.
- `officerOnExit` — Whether the member was an officer when they left. It picks the valuation table column used for their total superannuation balance, which in turn sets their contribution caps.
- `msbsMixEquityAu` — Share of the funded employer benefit in Australian shares. All four blank uses CSC's published Balanced mix. The PDS does not split shares by market, so the default is an even split; change it if CSC's investment booklet says otherwise.
- `msbsMixEquityIntl` — Share of the funded employer benefit in international shares, the other half of the Balanced option's growth assets by default.
- `msbsMixBonds` — Share of the funded employer benefit in fixed interest, 12.5% in the Balanced option.
- `msbsMixCash` — Share of the funded employer benefit in cash, 13% in the Balanced option.
- `offsetsPropertyKey` — The property whose mortgage this offset account reduces. An offset does not earn interest; it lowers the interest-bearing principal of the linked loan instead, dollar for dollar, which is why draining one costs more than the cash it releases.
- `rateType` — How the loan's rate is set. Variable pays Prime plus a margin and moves with every Prime step. Fixed for the whole term holds one rate for the life of the loan, the usual US 15- or 30-year mortgage. Fixed period, then variable holds the rate until the Fixed Until date and then reverts, the usual Australian three-to-five-year fix or a US adjustable-rate mortgage. A new US loan starts on fixed and a new Australian loan on variable.
- `loanRate` — The annual rate the lender quotes, as an absolute decimal (0.06 = 6%). On a variable loan it is stored as a margin over Prime where Prime is configured, so a Prime move re-rates it. On a fixed loan, or during a fixed period, it is the fixed rate itself and no Prime move reaches it.
- `fixedRateUntil` — The day a fixed period ends: from that month's payment the loan pays the revert rate. On a principal-and-interest loan with a maturity date the payment is also recalculated then, from the balance at that point over the months left to maturity. Blank keeps the rate fixed for the life of the loan.
- `revertRate` — The variable rate the loan moves to when its fixed period ends, typed as today's absolute rate. It is stored as a margin over Prime, so it keeps following Prime after the switch. Lenders' revert rates usually sit above what a new borrower is offered, and that step-up is part of the cost of fixing. Blank keeps the fixed rate after the period ends.
- `monthlyPayment` — The monthly principal-and-interest payment. Inert while interest-only is on, and inert again after the interest-only period expires when a maturity date is set, because the loan then re-amortises over the remaining term. On a variable loan with a maturity date it is recalculated when Prime moves, keeping whatever you pay above the schedule; without one it is held, so a rate rise lengthens the loan. A payment below the accrued interest simply grows the balance.
- `interestOnly` — Pay exactly the interest accrued on the effective, offset-reduced principal each month. The balance is then flat by construction and a variable rate is tracked automatically. This is the safe way to express interest-only: a fixed payment set below the accrued interest negatively amortises instead, silently.
- `interestOnlyUntil` — The day the interest-only period ends. From that month's payment the loan reverts to principal-and-interest over the remaining term, which needs a maturity date to amortise against. Blank means interest-only forever — and that payment step-up is exactly the exposure a "hold the leverage" plan is running.
- `maturityDate` — The day the loan must be discharged: the whole remaining balance plus interest is paid with that month's payment, and a shortfall runs the ordinary replenish path. Blank means no term at all.
- `offsetWhileFixed` — Whether a linked offset still reduces this loan's interest while the rate is fixed. Most Australian lenders give no offset on a fixed loan and some give the full offset, so check the loan contract. Off, the offset cash stays spendable but earns nothing against this loan until the fixed period ends. A variable loan is always offset.
- `breakCostOnPayoff` — Whether selling the linked property during the fixed period costs a break fee, paid from the sale proceeds. The fee is what the lender loses re-lending the balance at today's lower rate for the rest of the fixed term, so it is zero if rates have risen since the fix. On by default for Australian loans; off for US ones, which rarely carry a prepayment penalty. Design 113 §7.1 has the formula.
- `fixedAtPrimeRate` — The Prime rate on the day the loan's rate was fixed, the break fee's reference point: the fee grows as Prime falls below it. Blank takes Prime at the loan's first payment in the run, which is right for a loan fixed now and understates the fee for one fixed years ago when rates were higher.
- `fixedExtraRepaymentCap` — The most extra principal the lender accepts per calendar year while the rate is fixed. Extra here means the part of the monthly payment above the payment that would retire the loan by its maturity date at the fixed rate, so the cap needs a maturity date. Anything over the cap stays in the paying account. Blank means no cap.
- `deductibleFraction` — The income-producing share of the borrowed money's use, 0 to 1 — the use test, not the security. Blank keeps the default rule: fully deductible while a linked property is renting, nil otherwise. It also sets the §988 business share, so it moves the exchange gain or loss treatment too. On a standalone loan a stated fraction deducts the interest in full against Australian assessable income, and on the US return only up to net investment income.
- `linkedPropertyKey` — The property this loan finances. The link joins an offset account to this loan, and a sale of the property pays it off. Linking to a property with its own mortgage makes a split: the mortgage is one part and this loan the other, each with its own rate type, so reduce the property's mortgage balance to its part. An offset is spread across the parts it may reduce, never counted twice.
- `paymentSourceKey` — The account the monthly payment is debited from. Blank resolves in order: a same-currency offset linked to this loan's property, then the country's flagged transaction account, then its savings pool. Paying from the offset is what a real offset facility direct-debits, and it is not cosmetic — draining it raises the interest-bearing principal.
- `bookingFxRate` — Foreign units per USD on the date the debt was incurred. A non-USD loan held by a US person realises ordinary gain or loss on each principal repayment, measured against this rate. Blank stamps it at the first payment, which treats the loan as incurred then and so understates the exposure on a loan already outstanding at the start of the run.

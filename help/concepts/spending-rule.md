---
id: spending-rule
kind: concept
title: The Spending Rule
panels: [spending]
params: [wealthSpendPool, wealthSpendYears, monthlyExpenses, monthlyExpensesCurrency, inflationAdjust, discretionarySharePct, spendingStrategy, regimeAwareCutPct, guardrailCutThreshold, guardrailRaiseThreshold, guardrailCutPct, guardrailRaisePct, guardrailBaseCurrency, expenseEvents, spendingAgeBands, ageBandSpendingSlice, ageBandDeclineRate, spendingExpenseBands, amortizeRealRate, amortizeSmoothing, wealthSpendRateMode, wealthSpendRate, wealthSpendVpwRealReturn, wealthSpendVpwEndAge, wealthSpendBasis, wealthSpendClasses, wealthSpendSlice, wealthSpendStart, wealthSpendSmoothing, wealthSpendCeilingPct, wealthSpendFloorPct, wealthSpendRealFloor, crraGamma]
design: [89-spending-over-time-reporting.md, 96-percent-of-wealth-spending.md]
stamps:
  param:wealthSpendPool: dbd92b
  param:wealthSpendYears: b549ae
  param:monthlyExpenses: 82af26
  param:monthlyExpensesCurrency: 04de33
  param:inflationAdjust: 652e8c
  param:discretionarySharePct: 157c12
  param:spendingStrategy: 0e34f2
  param:regimeAwareCutPct: 71385d
  param:guardrailCutThreshold: 38a17f
  param:guardrailRaiseThreshold: 8afeb1
  param:guardrailCutPct: 661c8b
  param:guardrailRaisePct: 206297
  param:guardrailBaseCurrency: 54a932
  param:expenseEvents: d6b2f2
  param:spendingAgeBands: c02dd1
  param:ageBandSpendingSlice: f610c6
  param:ageBandDeclineRate: 8017cb
  param:spendingExpenseBands: 52e666
  param:amortizeRealRate: 4f4c03
  param:amortizeSmoothing: 674879
  param:wealthSpendRateMode: a1565f
  param:wealthSpendRate: be584b
  param:wealthSpendVpwRealReturn: c38bd2
  param:wealthSpendVpwEndAge: c3fb7f
  param:wealthSpendBasis: 729700
  param:wealthSpendClasses: 71b7ba
  param:wealthSpendSlice: 52aac9
  param:wealthSpendStart: a4a3c9
  param:wealthSpendSmoothing: 542c5c
  param:wealthSpendCeilingPct: 117350
  param:wealthSpendFloorPct: cc7296
  param:wealthSpendRealFloor: a01e0e
  param:crraGamma: af8fb9
  panel:spending: 157a8d
---

How much the household means to spend each month, and how that changes.

The base is a monthly figure in a chosen currency, optionally growing with prices.
Everything else modifies it, and the modifiers **compose** — strategies are a set,
not a choice, so a plan can hold a fixed base, bend it by age, and still cut it
under stress.

The important split is **essential versus discretionary**. One fraction decides how
much of the monthly figure is treated as optional, and that fraction is what every
adaptive rule actually operates on. At zero the adaptive strategies have nothing
to flex.

Five kinds of adaptation, in rising order of how much they assume:

- **Age bands** — spending is not flat across retirement. A multiplier per band with
  a drift inside it models the go-go/slow-go shape, and you choose whether it bends
  only the optional part or all of it. The absolute variant states a monthly amount
  per band instead of a relative one, which is the form the optimizer searches.
- **Regime-aware** — a standing cut to the optional part while a stressed economic
  regime is running.
- **Guardrails** — the Guyton-Klinger rule: when the withdrawal rate drifts far
  enough above or below where it started, spending steps down or up.
- **Amortized** — spend it down: each check sets spending to what would run the
  portfolio, plus the Social Security still to come, to zero at the plan end if
  markets earn the assumed real return. It re-solves from the money actually there,
  so gains get spent rather than banked, and the essential part is never cut.
- **Percent of wealth** — each year spend a share of current wealth: fixed, rising
  with age (VPW), or spread over N years. It moves with markets and the exchange
  rate, and sets the level, so it excludes guardrails, age amounts and amortized
  spending. Measured on one liquidity pool, it can pay the optional part on top of
  the essential one from a bucket of harvested gains.

A caution the reports exist for. Under any adaptive rule a plan almost always
"survives", because the rule is allowed to shrink what it promised. Read what was
actually paid out, not whether it ran out of money — that gap is the question
[Spending](../panels/spending.md) answers.

`crraGamma` prices that gap: it is how strongly smooth real consumption is preferred,
and is what the optimizer scores against rather than a lever on the run.

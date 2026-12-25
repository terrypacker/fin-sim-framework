---
id: tax-history
kind: node
title: Tax History
node: tax-history
panels: []
params: []
actions: []
tools: []
design: [152-income-before-the-start.md, 134-farm-job-costing.md]
sources: [src/visualization/people/tax-history-editor.js, src/scenarios/scenario-tax-history.js]
stamps:
  node:tax-history: a15977
  src/visualization/people/tax-history-editor.js: 936686
  src/scenarios/scenario-tax-history.js: e964eb
---

What the household earned, and paid in tax, before the plan starts.

**Income to date** appears when the plan starts part-way through a tax year: from 1 January
for the US, from 1 July for Australia. The first return then covers the whole year and
credits the tax already paid. Without it that return is too low. Figures run down and people run
across; a blank column means the plan knows nothing of that person's income, and a 0 means
there was none. [Starting a Plan Mid-Year](../workflows/starting-mid-year.md) walks through it.

A figure named "of which" is part of the one above it. Every other figure is counted on
its own, so nothing should be entered twice.

**US returns of earlier years** matter only to a plan with business income: a farm loss is
carried back to them, and income averaging uses their rates
([Farm Results into a Household Plan](../workflows/farm-to-household.md)). Give the last three.

Save checks the tables the way a load does. The change reaches the run on the next Rebuild.

## Fields

- `wages` — Taxable pay, box 1 of a W-2: after 401(k) deferrals and other pre-tax deductions.
- `socialSecurityWages` — Pay before those deductions, which Social Security and Medicare
  are charged on. Blank uses the taxable wages.
- `selfEmployment` — Profit after expenses. A loss is negative.
- `qualifiedBusinessIncome` — The part of that profit that earns the 20% deduction.
- `investmentIncome` — All interest and dividends from US accounts.
- `stateExemptInterest` — The part of it from Treasury bills, notes and bonds, which no state taxes.
- `retirementIncome` — The taxable part of IRA, 401(k) and pension payments, conversions included.
- `socialSecurity` — Benefits received, before any tax. The model taxes 85% of them.
- `otherIncome` — Anything else taxed at ordinary rates.
- `adjustments` — Deductions taken before the standard deduction, such as a deductible IRA
  contribution. Not 401(k) deferrals, which are already out of the wages.
- `shortTermGain` — Net gain on assets held a year or less. A loss is negative.
- `longTermGain` — Net gain on assets held longer. A loss is negative.
- `foreignWages` — Pay for work done in Australia, converted to USD.
- `foreignInvestmentIncome` — Interest and dividends from Australian accounts, converted to USD.
- `foreignTaxPaid` — Australian tax on that income, for the foreign tax credit.
- `k401Deferral` — What the person put into a 401(k) this year, which uses up their annual limit.
- `k401Employer` — What the employer added.
- `federalTaxPaid` — Everything withheld or sent in: income tax, Social Security and
  Medicare. Needed beside any wages, even if it is 0.
- `stateTaxPaid` — State income tax withheld or sent in.
- `income` — Pay, interest and unfranked dividends, less deductions.
- `usSourceIncome` — The part of it that comes from the US.
- `frankedDividends` — The cash received.
- `frankingCredits` — The credits shown on the dividend statements.
- `discountGain` — Gains on assets held a year or more, before the 50% discount.
- `otherGain` — Every other capital gain. Losses are negative.
- `employerSuper` — The employer's guarantee contributions.
- `otherConcessional` — Salary sacrifice and other contributions taxed at 15%.
- `nonConcessional` — After-tax contributions.
- `taxPaid` — PAYG withheld and instalments. Needed beside any assessable income, even if it is 0.
- `year` — The tax year of the return.
- `taxableIncome` — Form 1040 line 15. It may be negative.
- `stateCode` — The state a return was filed in. Blank for none.
- `stateTaxableIncome` — The state's own taxable income, for the whole year.
- `stateNolBase` — The income a state loss can be carried back against, if it differs.
- `stateRatio` — The part-year resident's share of the year's tax, from 0 to 1. Blank is a full year.
- `stateCredits` — Nonrefundable credits that came off the state tax. Blank uses the personal
  exemption credits.

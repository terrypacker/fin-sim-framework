---
id: starting-mid-year
kind: workflow
title: Starting a Plan Mid-Year
panels: []
params: []
actions: []
tools: []
design: [152-income-before-the-start.md]
sources: [src/finance/tax/income-to-date.js]
stamps:
  src/finance/tax/income-to-date.js: b99e52
---

A plan that starts in October knows nothing of the salary you earned from January. Unless you
say so, its first tax return covers only the last few months, and is too low.

Say so on the [Tax History](../nodes/tax-history.md) form:

1. **Open it** from the Nodes panel: choose Tax History and press **+ Add Tax History**. A US table shows when the
   plan starts after 1 January, an Australian one when it starts on any day but 1 July. A
   household that files in both countries fills in both.
2. **Copy the figures** from the last payslip and the year's statements. For the US, taxable wages
   are pay after 401(k) deferrals, and Social Security wages are pay before them.
3. **Enter the tax already paid.** The federal figure is everything withheld or sent in: income
   tax, Social Security and Medicare. State tax is separate.
4. **Save, then Rebuild, and check** the first year's return. It should look like the real one for
   that year, with a balance due or a refund on top of what you had paid.

A script or a hand-edited plan file uses the same tables, `usIncomeToDate` and
`auIncomeToDate`, with one row per person. A name that is not a column stops the plan
loading, so a typing mistake cannot quietly drop income.

With the US table filled in, a [tax-gain harvest](../concepts/tax-harvesting.md) can also run in
that first part-year, since it can see how much of the 0% band is left.

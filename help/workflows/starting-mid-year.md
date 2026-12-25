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

Say so in the plan file, with one row per person:

1. **Add the table** next to `persons`: `usIncomeToDate` for the US calendar year, in USD, or
   `auIncomeToDate` for the Australian year from 1 July, in AUD. A household that files in both
   countries fills in both.
2. **Copy the figures** from the last payslip and the year's statements. For the US, `wages` is
   taxable pay after 401(k) deferrals, and `socialSecurityWages` is pay before them.
3. **Enter the tax already paid.** `federalTaxPaid` is everything withheld or sent in: income tax,
   Social Security and Medicare. `stateTaxPaid` is separate. In Australia it is `taxPaid`.
4. **Load the plan and check** the first year's return. It should look like the real one for that
   year, with a balance due or a refund on top of what you had paid.

```json
"usIncomeToDate": [
  { "personId": "p1", "wages": 90000, "socialSecurityWages": 100000,
    "investmentIncome": 1200, "federalTaxPaid": 21000, "stateTaxPaid": 4000 }
]
```

A name that is not a column stops the plan loading, so a typing mistake cannot quietly drop
income. Leave the tables out when a plan starts on the first day of the tax year.

With the US table filled in, a [tax-gain harvest](../concepts/tax-harvesting.md) can also run in
that first part-year, since it can see how much of the 0% band is left.

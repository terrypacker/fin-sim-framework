# Design 152: Income earned before the plan starts

**Status:** built, 25 Dec 2026 (issue #891).

## 1. The problem

A run that starts part-way through a tax year opened every year-to-date accumulator at 0. Its first
return was computed on the stub: a salary earned January to October was missing, so the year's gains sat
in the 0% band, conversions filled brackets already used, and the Social Security wage base looked empty.

## 2. What was built

Two flat tables in the plan file, one row per person, each amount in its own column:
`usIncomeToDate` (USD, from 1 January) and `auIncomeToDate` (AUD, from 1 July). The columns are declared
and commented in `src/finance/tax/income-to-date.js`.

They only set the opening accumulators, each amount where the run books its own income of that kind.
The settle is unchanged: it prices the whole year, credits what was paid, charges or refunds the rest,
and resets. A separate "prior income" term inside the settle was rejected, because every reader of the
year-to-date figures (payroll's wage base, conversions, the harvest) would have needed it too.

## 3. Decisions

- **Tax already paid is entered.** US tax paid opens `usWithheldYTD`; Australian tax opens
  `taxInstalmentsPaid.AU`; both were already credited at the settle. State returns had no credit, so
  `statePrepaidTaxYTD` is new, spent on the first state settle.
- **Tax paid is required beside pay.** Left blank it would charge Social Security, Medicare and income
  tax a second time. Zero is allowed but has to be written.
- **The US figure includes Social Security and Medicare**, because the liability it is credited against
  does.
- **An unknown column is an error**, as is a row in a plan that starts on the first day of the tax year.
- **The gain harvest's partial-year skip (#890) comes off when the US table has rows.** The band room it
  reads is then the real one. A row of zeros says "nothing was earned".
- **The year's reported tax is the whole return's**, including the part paid before the start, so
  lifetime tax includes it too.

- **One form, in the Nodes panel** (Tax History, issue #897), with the prior returns beside the two
  income tables. Figures run down and people across, since a payslip is read down and a US row has nineteen
  figures. A person left blank has no row; a 0 is a figure. An income table is offered when the plan starts
  part-way through that country's tax year, or already has rows that need removing.

## 4. Not modelled

- The state return assumes residence in the starting state since 1 January.
- Australia's credit for US tax on US-source income uses the last US settle; a plan that starts between
  1 January and 30 June has none, so that credit is missing from its first Australian return.
- The super guarantee's maximum contribution base is per employer, and starts unused.
- `foreignWages` reaches the foreign earned income cap at the plan's opening exchange rate.

## 5. Tests

`tests/unit/evt-income-to-date.test.mjs` (ITD-1 to ITD-9). ITD-4 pins that an empty table leaves the whole
state byte-identical; ITD-9 that clearing a table leaves nothing in a saved plan.

---
id: judging-by-spending
kind: concept
title: Judging a Plan by Its Spending
panels: [mc-results]
params: [crraGamma]
design: [140-mc-spending-over-time.md, 89-spending-over-time-reporting.md, 39-mpc-financial-controller.md]
sources: [src/finance/spending-reporting/spending-over-time.js]
stamps:
  param:crraGamma: af8fb9
  panel:mc-results: cc2f55
  src/finance/spending-reporting/spending-over-time.js: ec8226
---

The success rate counts paths whose liquid book never hit zero. Under a fixed spending
rule, that is the right question. Under a rule that moves spending with the portfolio, it
stops measuring how good the plan is:

- **GUARDRAIL** rarely runs out, because it cuts. A plan can pass by spending a quarter less
  for decades.
- **AMORTIZED** aims the portfolio at zero at the horizon. Most of its failures are a small
  shortfall in the last month or two, on paths that still own the house.

For such a plan, ask what it lets the household **spend**, year by year, across worlds:
MC Results' *Spending over Time* section, from every path.

**Living spend** is the expense debits the household actually paid each full calendar
year, in real base-year dollars of its own basket. A mid-year start and the empty year
after the horizon are left out, because a part year would read as a cut.

**CE spend** is the headline: the steady monthly spend for life that is as good as the
whole spread of spending paths. Bad worlds and lurching years lower it, more as γ rises;
the picker opens at the scenario's γ, as the optimizer scores. A year below \$1,000 a
month scores as \$1,000, so one broke year cannot outweigh forty good ones. Money left at
the end scores nothing; the scatter shows that trade, one dot per path.

**Floor spend** is how low a bad world takes you: the P10 of each path's worst year.
**Deepest cut** is how hard the rule brakes: the largest fall from an earlier high, so
three small cuts in a row count as one big one. Without *Record spending* it reads all
debits, so a one-off cost reads as a cut. The grey line is the essential floor, in
the same money as living spend. **Below floor** counts path-years short of the path's own
floor (a survivor's is trimmed): the badge that says the household went without.

**Short before final year** sets the final year's shortfalls aside. Far below the
failure rate, the "failures" are an end-of-plan artefact, not ruin.

*Record spending* adds the cost per year by category (Total cost, Tax, …), as chips on
the fan and as stacked means of what each year cost, by outcome. That is a different money
(spot FX, US index), so it never shares an axis with Living spend or the floor.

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
  src/finance/spending-reporting/spending-over-time.js: 32eb0c
---

The success rate counts paths whose liquid book never hit zero. Under a fixed spending
rule, that is the right question. Under a rule that moves spending with the portfolio, it
stops measuring how good the plan is:

- **GUARDRAIL** rarely runs out, because it cuts. A plan can pass by spending a quarter less
  for decades.
- **AMORTIZED** aims the portfolio at zero at the horizon. Most of its failures are a small
  shortfall in the last month or two, on paths that still own the house.

For such a plan, ask what it lets the household **spend**, year by year, across worlds. MC
Results' *Spending over Time* section answers that from every path, with no extra
telemetry.

**Living spend** is the expense debits the household actually paid each full calendar
year, in real base-year dollars of its own basket. A mid-year start and the empty year
after the horizon are left out, because a part year would read as a cut.

**CE spend** is the headline: the steady monthly spend for life that is as good as the
whole spread of spending paths. Two plans with the same average spend score differently
when one has bad worlds or lurching years, and the gap widens as γ rises. The picker
opens at the scenario's γ, so the badge agrees with what the optimizer scores. A year
below \$1,000 a month is scored at \$1,000 a month, so one broke year cannot outweigh
forty good ones. Money left at the end scores nothing. The scatter shows that trade
instead: each dot is one path, placed by what it spent and what it left.

**Floor spend** is how low a bad world takes you: the P10 of each path's worst year.
**Deepest cut** is how hard the rule brakes. The grey line is the essential floor, in
the same money as living spend. **Below floor** counts path-years short of the path's own
floor (a survivor's is trimmed): the badge that says the household went without.

**Short before final year** is the failure rate with the final year's shortfalls set
aside. When it sits far below the failure rate, the "failures" are the end-of-plan
artefact, not ruin.

*Record spending* adds a per-category breakdown in a different money (spot FX, US
index), so the two are never drawn on one axis.

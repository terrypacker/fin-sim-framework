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
  src/finance/spending-reporting/spending-over-time.js: 4dc033
---

The success rate counts paths whose liquid book never hit zero: the right question under
a fixed spending rule, the wrong one under a rule that moves spending with the portfolio:

- **GUARDRAIL** rarely runs out, because it cuts.
- **PERCENT_OF_WEALTH** spends a share of what's left.
- **AMORTIZED** aims the portfolio at zero, so a shortfall that starts in the plan's last
  full year is the rule landing on its target, not a failure (to MC, the optimizer and MPC).

Ask what it lets the household **spend**: MC Results' *Spending over Time*.

**Living spend** is the expense debits the household actually paid each full calendar
year, in real base-year dollars of its own basket. A mid-year start and the empty year
after the horizon are left out, as a part year would read as a cut. It is always real,
whatever the Real / Nominal switch says; in AUD it is the same basket at the anchor rate.

**CE spend** is the headline: the steady monthly spend for life that is as good as the
whole spread of spending paths. Bad worlds and lurching years lower it, more as γ rises. A year below \$1,000 a
month scores as \$1,000. Money left at
the end scores nothing.

**Floor spend** is the P10 of each path's worst year. **Deepest cut** is how hard the
rule brakes: the largest fall from an earlier high. Without *Record spending* a one-off cost reads as a cut. A death's year is set aside; **Survivor step**
shows that fall on its own. The grey line is the essential floor, in
the same money as living spend. **Below floor** counts path-years short of the path's own
floor (a survivor's is trimmed): the badge that says the household went without.

**Short before final year** counts paths that ran out before the last full year: under
AMORTIZED, the failure rate itself.

Against a kept baseline, each world is paired with itself: the CE and floor changes, and
whether more worlds' worst year (and own CE) rose than fell, settled by design 138's
intervals. MC Runs adds *Leanest spending*, the lowest-CE path, to replay.

*Record spending* adds the cost per year by category (Total cost, Tax, …), as chips on
the fan and as stacked means of what each year cost, by outcome. That is a different money
(spot FX, US index), so it never shares an axis with Living spend or the floor.

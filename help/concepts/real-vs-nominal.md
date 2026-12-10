---
id: real-vs-nominal
kind: concept
title: Real vs Nominal Dollars
panels: [state-panel, holdings, securities, watchlist, chart, journal-report, allocation, pools, paycheque, spending, mc-results, opt-results]
params: []
actions: []
tools: []
design: [79-real-vs-nominal-display.md, 89-spending-over-time-reporting.md]
sources: [src/visualization/app-display-settings.js, src/finance/services/state-schema-registry.js]
stamps:
  panel:state-panel: f560a0
  panel:holdings: 962055
  panel:securities: b9f2ef
  panel:watchlist: fb2d25
  panel:chart: db45f8
  panel:journal-report: b2eedb
  panel:allocation: 762dd9
  panel:pools: 78458e
  panel:paycheque: d4e25c
  panel:spending: 157a8d
  panel:mc-results: cc2f55
  panel:opt-results: 154951
  src/visualization/app-display-settings.js: 6430bb
  src/finance/services/state-schema-registry.js: b3b406
---

Every balance the simulation books is **nominal**: money in the year it happens.
Inflation raises prices but is never subtracted from balances. At 3% for 44 years,
prices rise about 3.7 times, so a nominal ending balance looks almost four times
richer than its purchasing power. The numbers are right; the unit shrinks.

The **Real** option in the top bar changes the unit. It shows money in the purchasing
power of the plan's first year, and that year is printed on the option (`Real (2026 $)`).
Nothing is recalculated; switching back restores the exact nominal figures.

**Which inflation.** The index belongs to the currency on screen: US inflation for
USD, AU for AUD, from the plan's start to the value's date. One index per screen keeps
totals adding up and puts no jump at a move. If the two countries' inflation differs while the exchange rate
ignores it (purchasing-power parity off), switching currency changes a real curve's *shape*, not just its scale. That
is correct: the two currencies' purchasing power really does drift apart.

**The expense figure is the exception.** Monthly Expenses and the amortized and
percent-of-wealth spending figures grow with prices where you *live*, so they are divided by that residence
index whatever the currency, and converted at a rate fixed on each move, not the
day's. A spending level the plan never changed reads flat.

**Each value at its own date.** A value is converted at *its* date's exchange rate
and divided by *its* date's price level. The panels showing the current state
(state tree, holdings, securities, watchlist) use the current date. The chart, the
allocation and pool histories, a payslip, and state-panel diffs and history each use
the date of the point, month or row. The journal report restates every row *before*
summing, and min, max and net change come from restated points. A series that cannot be restated at every point stays
nominal.

**Always nominal.** Tax documents, super contributions and cap tables are measured
against statutory amounts, so they stay nominal and are labelled that way. A CSV
export is always nominal. Monte Carlo restates each path by its own inflation and
exchange rate *before* ranking it, and the optimizer each candidate's end balances;
other Monte Carlo money stays nominal unless named Real, like Real Cost. The spending panel
follows this switch, while its own buttons can override it until you next flip the
switch.

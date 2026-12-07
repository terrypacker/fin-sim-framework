---
id: starting-conditions
kind: concept
title: Starting Conditions
panels: []
params: [usFixedIncomeStartRate, auFixedIncomeStartRate, usPrimeStartRate, auPrimeStartRate, usEquityLongRunReturn, auEquityLongRunReturn, intlExUsEquityLongRunReturn, intlExAuEquityLongRunReturn, equityNearTermYears, equityAnchorGlideYears, equityAnchorNearShare, equityNearTermBasis, equityStartingCape]
actions: []
tools: [scripts/lab/cape-horizon.mjs]
design: [141-starting-conditions.md, 99-market-total-return-model.md]
sources: [src/finance/economic-regimes/equity-anchor.js, src/finance/economic-regimes/starting-rates.js]
stamps:
  param:usFixedIncomeStartRate: 6a4e89
  param:auFixedIncomeStartRate: dfe9f0
  param:usPrimeStartRate: 82bf4e
  param:auPrimeStartRate: 63344e
  param:usEquityLongRunReturn: b9a358
  param:auEquityLongRunReturn: fdaee7
  param:intlExUsEquityLongRunReturn: 7649ae
  param:intlExAuEquityLongRunReturn: 53a517
  param:equityNearTermYears: 063f1b
  param:equityAnchorGlideYears: 07651c
  param:equityAnchorNearShare: 103528
  param:equityNearTermBasis: 8e1ac5
  param:equityStartingCape: 88fd5c
  src/finance/economic-regimes/equity-anchor.js: 7b8eba
  src/finance/economic-regimes/starting-rates.js: b295b3
---

Markets do not start a plan at their long-run average. Yields, valuations and inflation
today differ from where they settle, and the published forecasts say so: their next decade
and the decades after are different numbers.

Each equity market carries two figures: where it starts and where it settles. The first
is the forecasters' ten-year view, the default market total. The second comes from their
long-horizon tables: by default, the change they forecast after the first decade, added to
whatever near-term figure the plan uses. For the US they see a slightly lower long run; for
developed markets outside the US, a markedly higher one. There are two figures and never
more, because nothing published separates the second decade from the fourth. The move
between them is gradual, so no year jumps.

**Two views of the first decade.** Today's valuations are high. Forecasters such as
Vanguard hold that valuations say little about the next ten years. The historical record
says that expensive starts were followed by weak decades. The near-term basis lets you run
either view. The valuation view takes the US figure from history after similarly priced
starts, and moves each other market by how closely it follows the US. Run the basis as a
Monte Carlo grid axis to see both on the same paths. The cape-horizon tool prints the
evidence behind it, and how thin it is beyond ten years.

**A lower start is not a crash.** A plan that also schedules a market crash in its first
years counts the same overvaluation twice: once in the lower start, and again in the
crash, which then mostly rebounds. The Parameters list notes the overlap. Random crashes
still arrive on top of the lower path.

**Uncertainty sits mostly on the long run.** Monte Carlo's equity shift stands for not
knowing the true expected return. The next decade is pinned down by today's prices, and
the decades after are not, so the near term takes a smaller share of the shift.

**Bonds and cash** start where yields and policy rates are today and drift back to their
long-run levels, quickly at first. Bonds bought along the way lock in whatever the yield was
that year. Inflation and the exchange rate follow in later phases.

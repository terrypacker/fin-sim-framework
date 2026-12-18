---
id: fx
kind: concept
title: FX
panels: [chart, watchlist]
params: [exchangeRateUsdToAud, fxLongRunRateUsdAud, fxProcessModel, fxVolatility, fxReversionSpeed, fxBasisMethod, auForexMethod, auForexBalanceElection, fxPurchasingPowerParity]
design: [47-time-varying-fx-rates.md, 87-foreign-currency-basis-pools.md, 147-au-forex-gains-on-usd-cash.md, 122-fx-purchasing-power-parity.md]
stamps:
  param:exchangeRateUsdToAud: f845d5
  param:fxLongRunRateUsdAud: e050d0
  param:fxProcessModel: 7ba24c
  param:fxVolatility: ff6e43
  param:fxReversionSpeed: 392818
  param:fxBasisMethod: 116d2c
  param:auForexMethod: 562bae
  param:auForexBalanceElection: 146646
  param:fxPurchasingPowerParity: 615154
  panel:chart: db45f8
  panel:watchlist: fb2d25
---

The exchange rate between the plan's two currencies, and what the tax code makes of
holding foreign money.

By default the rate has no randomness: fine for a plan mostly in one currency, quietly
wrong for a household whose assets are in one currency and whose spending is in the
other. A flat rate reports none of that exposure.

Turning on a time-varying process gives the rate its own seeded path. The choice of
process is the usual trade: a mean-reverting rate wanders and returns, a random walk
does not come back, and independent draws are neither. Which is right is a currency
view, and holding one is unavoidable — a flat rate is a view too, and the strongest
one available.

**Where the rate returns to.** The level the rate settles around is not fixed: it moves
with how far Australian prices have risen against American ones since the plan began.
Currencies have done this: from 1972 to 1990 the Australian dollar fell about as far as
Australian prices outran American ones. So higher inflation shows up as a weaker
currency, not as a cheaper or dearer life abroad. If both countries' inflation is the same, the level never moves.
Moving countries carries the gap into the cost of living once, on the move date. Turn
it off and the level answers to the long run below alone.

**Today's rate, and where it heads.** The rate you enter is today's, and budgets stay on
it. The level then closes on a long-run rate, fast at first: forecasters judge the US
dollar dear today. Monte Carlo varies the long run, not today's rate, which is known.

**The tax part is the half people miss.** Holding foreign currency is holding an
asset, and disposing of it can realise a gain or loss of its own, apart from whatever
the money bought. The method must be applied consistently across *all* accounts in that
currency, so it is one setting, and a currency position is one pool across every
account: a transfer between your own accounts is not a disposal.

**Australia sees the mirror image.** For an Australian resident the US dollar is the
foreign money, taxed whenever it leaves a USD account, on the move since it went in. So
the plan records each deposit from the start. An election can excuse small everyday
accounts.

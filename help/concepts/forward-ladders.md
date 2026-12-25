---
id: forward-ladders
kind: concept
title: Forward Ladders
panels: [pools]
params: [liquidityGraph]
actions: []
tools: []
design: [135-rolling-real-ladder-with-yield-gate.md, 97-liquidity-pools-and-drawdown-sequence.md, 128-ladder-aware-bond-buys.md]
sources: [src/finance/behavioral/forward-ladder.js]
stamps:
  param:liquidityGraph: 6265fa
  panel:pools: 78458e
  src/finance/behavioral/forward-ladder.js: a1ef31
---

A forward ladder pre-funds the next few years of spending in bonds that mature when the
money is needed, at a fixed amount in *today's* money. Each year the rung that matured is
spent and a new one is bought at the far end.

It differs from [Bond Ladders](bond-ladders.md), which spread a bond allocation across
maturities and roll each rung. A forward ladder's rungs do not roll: a matured rung
becomes cash, and the paycheck spends it.

Three pieces make one:

- **The account.** A Hold Only brokerage with **Forward Ladder** ticked on its
  [Account](../nodes/account.md) form. That decides what a purchase becomes: rungs on the
  payment dates of the years ahead, the nearest empty date first. A bond you already hold
  counts for the principal it will pay, not its price; give an older TIPS its **Index ratio**.
- **The pools.** One claims the account's CASH sleeve with an early Spend #, so matured
  rungs are spent first. Another claims its BOND sleeve with a **real amount** target and
  no Spend #. A real amount grows with inflation and ignores the spending rule. Size it a
  year more than the ladder covers: the refill runs on 1 January, while this year's rungs
  are still held.
- **The flow.** An annual flow from the growth pool into the ladder pool. The sale books
  its tax like any other; the purchase lands as rungs.

**Buying only when yields pay.** Gate the flow with **real yield at least X**, the figure
a rung bought that day would lock in. Its gate should veto *filling the destination
pool*, which the table sets when you pick the clause: at the default scope a closed gate
also stops every sale out of the growth pool. A **reopen
band** stops the gate flipping every year around the threshold.

**Buying something else meanwhile.** A second flow with the clause negated can fill a
nominal ladder or gold. Give its pool a real amount target behind the TIPS pool, and set
**Covered By** on both ladder accounts so no date is bought twice.

**A floor ladder beside Social Security.** Tick **Net of Social Security** and each rung is
bought short by the benefit being paid on its date, so the rungs and the benefit together
cover the floor, not the floor twice. Set **No Rung After** to the end of a die-with-zero plan.

A ladder trades growth for certainty. A/B it first.

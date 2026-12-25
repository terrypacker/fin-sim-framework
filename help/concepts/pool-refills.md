---
id: pool-refills
kind: concept
title: Who Refills a Pool
panels: [pools]
params: [liquidityGraph]
design: [97-liquidity-pools-and-drawdown-sequence.md]
stamps:
  param:liquidityGraph: 6265fa
  panel:pools: 78458e
---

A pool can fill up without any of your flows running. The rebalancer sells whatever is above
its own target to top up whatever is below, so a cash pool can stay full from equity that no
flow mentions. The flows you drew then look as if they govern spending, and never get to.

The [Liquidity Pools](../panels/pools.md) log shows this as a fired row that names no flow. If
those rows carry most of the refilling, decide which you meant:

- **Leave it.** The target is the policy, and the rebalancer is the simplest way to keep it.
- **Set Refilled by to "only the flows below"** on the pool. Its order, conditions and source are
  then yours. The rebalancer can still sell the pool down, but not build it up. A pool with this
  setting and no working flow into it stays empty.

Cash is also held to a stricter rule than bonds: a cash pool's money only ever sits in accounts
that pool claims. Money in a Roth is not a reserve, because reaching it is a withdrawal. When the
claimed accounts are too small the reserve falls short, and the panel shows how much of the target
the plan could afford. That is common late in a plan, once the brokerage has been spent and the
wrappers are most of what is left.

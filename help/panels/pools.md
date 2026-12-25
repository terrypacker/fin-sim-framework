---
id: pools
kind: panel
title: Liquidity Pools
panels: [pools]
design: [97-liquidity-pools-and-drawdown-sequence.md, 124-gates-on-an-empty-pool.md]
stamps:
  panel:pools: 78458e
---

What the liquidity-pool graph actually did, period by period: each pool's balance
against its capacity and target, its years of cover, and the flows in and out.

It exists because the graph could be authored and could not be observed. Nothing in
the workbench read the pool state, so a gate that never opened and a knob that was never
wired each took a separate study to find.

**The interesting event is nearly always a flow that did *not* fire**, and nothing
else in the run records a non-event. So a gated flow is not a footnote here: it is a
marked point on the chart and a row in the log, with the reason it was gated, vetoed
or capped. A refill that was blocked looks exactly like a refill that was never
configured, unless something says so.

A row naming no flow is the rebalancer: see [Who Refills a Pool](../concepts/pool-refills.md).

Policy changes are marked too — dashed where the structure switched, dotted where a pool
was resized ("cash ×1→1.5") — so a jumping target line has its cause beside it. An
emptied pool's chip says when its gates began watching household holdings.

Open it whenever a drawdown came from somewhere you did not expect, or when a pool
you configured appears to be doing nothing.

Needs a scenario built and stepped, with pools configured.

Exports the whole cube as CSV, including the per-period reserve figures repeated on
each pool's row.

---
id: mc-results
kind: panel
title: MC Results
panels: [mc-results]
design: [100-mc-analysis-surface.md, 89-spending-over-time-reporting.md, 138-streaming-paired-mc.md]
stamps:
  panel:mc-results: cc2f55
---

The batch as a distribution: badges, a fan chart of the bands over time, a histogram of
terminal values, and the mix and spending sections when the run collected them. "Ran
with" names the return processes and years the batch sampled.

The fan chart is what most questions want: its width at retirement usually decides.
"Path shape" says *why* failures failed. "By start year" (rolling historical starts) is a
tile per start, darker where the plan ended poorer; faded tiles ran out of history.

"Against baseline" pairs this batch with a kept one: path *n* is the same world in both,
so it shows rescues and money deltas rather than two noisy rates. Different path counts
pair on the paths both have. Its intervals stay valid however often you look; "settled"
means one excludes zero, the moment to press Stop. A change that flips few worlds may
never settle, and that is the answer.

While a batch runs, results redraw from the finished paths under a "Partial" banner. A
stopped run is a complete result: the first *k* paths of any batch are a *k*-path batch.

Needs a completed [Monte Carlo](mc-config.md) run.

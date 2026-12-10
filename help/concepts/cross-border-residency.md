---
id: cross-border-residency
kind: concept
title: Cross-Border Residency
panels: [journal-report, scenario-compare]
params: [moveDate, startingResidency, usFeieElected, intlTransferFeeUsd, auRmdTreatment, auI1RetirementAccounts]
design: [36-au-move-tax-effect-analysis.md, 52-true-foreign-tax-credit.md, 143-au-exit-and-remaining-au-cgt.md]
stamps:
  param:moveDate: d668e2
  param:startingResidency: 598a5f
  param:usFeieElected: 00dd02
  param:intlTransferFeeUsd: e53b1e
  param:auRmdTreatment: 278379
  param:auI1RetirementAccounts: e3d3e6
  panel:journal-report: b2eedb
  panel:scenario-compare: 25eee7
---

Where the household is tax-resident, and when that changes.

This is the most consequential setting in a cross-border plan: residency decides which
country taxes what, and the two regimes disagree about capital gains, retirement
wrappers and what counts as income at all.

The Move Date covers one move into Australia. The Residency Moves table covers
the rest: leaving, coming back and leaving again, one row per move. A plan with both
will not load.

A row may fall on any day. An Australian year with a move inside it is a resident year
with a smaller tax-free threshold and a Medicare levy cut by the days abroad. Sweeps
keep moves a year apart. Assets held across a move may be deemed disposed or carry
over, a tax-free wrapper may stop being one, and a credit relieving double taxation
on one side may have no counterpart on the other. Leaving
Australia taxes holdings, company stakes, collectibles, US property and US retirement
accounts as if sold that day, unless deferred; a return resets
the Australian cost base of what was taxed. A US IRA, 401(k) or Roth is taxed on its
growth since you became resident, as one interest in a foreign trust. No ruling settles
that reading, so Departure Tax on US Retirement Accounts can switch it off.

The foreign earned income exclusion is a US election, off by default and not free to
toggle: electing it binds you for several years. With children it costs the refundable
child tax credit, often the only part a household in Australia receives.

Required distributions from a US IRA or 401(k) are where the treaty is least settled
once you live in Australia. The model takes one position by default and lets you swap in
the alternatives, to see whether a decision rests on it. Roth conversions are the case that matters: whether converting pays depends on how the
traditional account is taxed when it is *not* converted, so run the conversion question
under more than one position before trusting its answer.

Transfer costs are a fixed fee per international wire: small per event, but a plan
that moves money often pays it often.

Rates and currency are a separate concern — see [FX](fx.md). Residency decides the
rules; FX decides what a number in one currency is worth in the other.

Compare a moved and an unmoved plan in [Scenario Compare](../panels/scenario-compare.md).

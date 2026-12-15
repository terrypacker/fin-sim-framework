---
id: non-citizen-spouse
kind: concept
title: Non-Citizen Spouse
panels: []
params: [usNraSpouseElection]
actions: []
tools: []
design: [146-nonresident-alien-spouse.md]
sources: [src/finance/tax/us/us-filing-status.js, src/finance/tax/us/us-return-share.js]
stamps:
  param:usNraSpouseElection: 7bafd8
  src/finance/tax/us/us-filing-status.js: 75aeb0
  src/finance/tax/us/us-return-share.js: 84ff00
---

How the US return changes when one of two people is a US citizen and the other is not.

**Why it is a choice.** The US lets such a couple file jointly only if both agree to treat
the spouse as a US resident. Once that agreement is given up it can never be made again, so
the plan treats it as one decision for the whole run, not a year-by-year one.

**Joint.** Nothing changes from a couple of two citizens: both incomes are on the US return,
and both people's Australian tax counts toward the foreign tax credit.

**Not joint.** While the household lives in the US, the spouse counts as a resident and the
couple file jointly anyway. In any year the household lives outside the US, even for part
of the year, the citizen files alone: as head of household when a child or other
[dependent](../nodes/dependent.md) qualifies them, married-separately otherwise. Their
return then carries only their own share:

- their own wages and benefits;
- their part of each account or property, by its ownership, so half of anything held
  jointly;
- their own Australian tax as the foreign tax credit, and their own share of the US tax that
  Australia credits back.

Income with no owner recorded stays on the citizen's return in full.

**What it costs.** Married-separately has narrower brackets, a lower investment-income
surtax threshold and a smaller capital-loss allowance than a joint return. The dependent
care credit is lost in both separate forms. Against that, a working spouse's Australian
income stays clear of US tax. Which way is cheaper depends on the household, so run the
plan both ways.

**Not modelled:** the spouse's own US-source income, which they would report on a
nonresident return; changing the decision partway through a plan; and separate state
returns.

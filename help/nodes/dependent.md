---
id: dependent
kind: node
title: Dependents
node: dependent
panels: []
params: []
actions: []
tools: []
design: [144-dependents.md]
sources: [src/visualization/people/dependents-editor.js, src/finance/dependents.js]
stamps:
  node:dependent: 2925d5
  src/visualization/people/dependents-editor.js: c80ff8
  src/finance/dependents.js: 46b1b3
---

The children and other relatives the household claims on its US return. They belong to
the household, so a survivor keeps them. A dependent earns nothing and is never sampled.
Enter their costs as expenses, except paid care ([Dependent Care](../concepts/dependent-care.md)).

Each tax year a row is a qualifying child (at home over half the year, and under 19, a
student under 24, or disabled) or another dependent, who must be a US citizen or live in
the US. Assumed, not checked: the household supports them and pays for its home; none has
income, is married or is claimed elsewhere. An adult child stays a dependent while in the
table, so give them a leaving date.

Each qualifying child under 17 with an SSN earns the child tax credit, every other
dependent \$500. It comes after the foreign tax credit, so when that cancels the US tax
only the refundable part, which needs earned income, pays; electing the foreign earned
income exclusion gives that part up.

Dependents also set the filing status. An unmarried filer with one files as head of
household. A survivor with a son or daughter at home all year keeps the joint brackets for
the two years after the death, then files as head of household. Limits written for "a joint
return", such as the credit's phase-out, stay single. The state return stays on Single
or joint.

Save checks the table the way a load does. The change reaches the run on the next Rebuild.

## Fields

- `name` — A label for the row; nothing reads it but the tax document.
- `birthDate` — Age is counted at 31 December, so a child who turns 17 on any day of a
  year is 17 for that whole year.
- `relationship` — Who they are to the household. Children, grandchildren, siblings and
  nieces or nephews can be qualifying children; a parent or other relative is only ever
  another dependent. Foster children never keep the joint rates after a death.
- `usCitizen` — Unticked, the dependent counts only in years the household lives in the
  US, unless they are an adopted child at home all year.
- `hasSsn` — Whether the dependent has a Social Security number issued in time for the
  return. A child under 17 without one is counted as another dependent instead. Ticked by
  default for a citizen.
- `studentThroughYear` — The last calendar year in which they are a full-time student for
  at least five months. Blank means never a student after 18.
- `disabled` — Permanently and totally disabled: the age limits do not apply.
- `fromDate` — The day they join the household, if after birth. Blank means from birth.
- `untilDate` — The day they leave it. Blank means never.
- `careExpenseAnnual` — What care for them costs a year, in today's money and in the
  currency of the monthly expenses. It is paid only while they are under 13 (or, if
  disabled, while they live with the household). Blank means none.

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
  node:dependent: 9d8fb4
  src/visualization/people/dependents-editor.js: e1b3a1
  src/finance/dependents.js: 36b12d
---

The children and other relatives the household claims on its US return, as one table.
They belong to the household, not to one person, so a survivor keeps them after a death.
A dependent is not a person in the plan: they earn nothing, spend nothing and are never
sampled. Keep entering what they cost as expenses.

Each tax year the model decides, from the row alone, whether the dependent is a qualifying
child (a child, grandchild, sibling or their descendant, at home over half the year, under
19, a student under 24, or disabled) or another dependent. A child born, adopted or placed
during the year counts as at home all year if they stay. A dependent must be a US citizen,
or live in the US; a non-citizen adopted child living with the household all year also
counts.

What the model assumes, and does not check: the household supports every dependent and
pays for its home; no dependent has income of their own, is married, or is claimed by
anyone outside the plan. An adult child is a dependent every year they are in the table,
so give them a leaving date.

Save checks the table the way a load does. The change reaches the run on the next Rebuild.
Nothing in the run reads the table yet: the child tax credit and head-of-household status
follow in design 144's next phases.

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

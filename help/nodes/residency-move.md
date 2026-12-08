---
id: residency-move
kind: node
title: Residency Moves
node: residency-move
panels: []
params: []
actions: []
tools: []
design: [143-au-exit-and-remaining-au-cgt.md]
sources: [src/visualization/residency/residency-moves-editor.js, src/finance/residency-moves.js]
stamps:
  node:residency-move: 5a981b
  src/visualization/residency/residency-moves-editor.js: edb249
  src/finance/residency-moves.js: b2045e
---

Every time the household changes country, as one table: leaving Australia, coming back,
and leaving again. Each row is one move by everyone in the household on the same day. For
a single move into Australia the scenario's Move Date is enough; use this table for
anything else, and leave Move Date blank, since a plan with both will not load.

Save checks the whole table the way a load does, because a row is only valid against the
rows before it: each move has to change the country, starting from the plan's starting
residency, and no two moves can share a day. What it refuses is listed under the table,
and nothing is written until it passes. The change reaches the run on the next Rebuild.

Moving into Australia resets the Australian cost base of what the household owns to its
value that day. Moving out treats what the household owns outside Australia as sold at its
value on the last resident day (CGT event I1): brokerage holdings, company stakes,
standalone collectibles and US property, gains and losses alike. Each is a row on that
year's CGT worksheet. The Australian tax becomes a US credit for passive income, mostly
carried forward. A person can defer instead; their assets keep their Australian cost
base, so a later return does not reset them. Inflation-linked and zero-coupon bonds with
over a year to run are settled as ordinary income, deferred or not. Other bonds, cash and
retirement accounts are not yet included.

## Fields

- `date` — The first day in the new country; residency in the old one ends the day
  before. Any day: one inside an Australian financial year makes that year part-resident
  for Australian tax. Each row's date is also a sweep axis in the Cross Border group.
- `country` — Where the household lives from the move's date. It must differ from where
  it lived the day before.
- `usState` — For a move to the US, the state lived in on arrival, which decides state
  income tax from then on. Keep current leaves each person's state as it was, which for a
  plan that started in Australia is usually none.
- `i1Electors` — For a move out of Australia, the people who defer the deemed sale
  (the s104-165 election). Each person's choice is also a sweep axis in Cross Border, so a
  study can compare deferring with not.

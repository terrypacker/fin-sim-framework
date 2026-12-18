---
id: dependent-care
kind: concept
title: Dependent Care
panels: []
params: []
actions: []
tools: []
design: [144-dependents.md]
sources: [src/finance/tax/us/us-tax-rates-base.js, src/finance/handlers/monthly-expenses-handler.js]
stamps:
  src/finance/tax/us/us-tax-rates-base.js: 2a8633
  src/finance/handlers/monthly-expenses-handler.js: 623a43
---

What paying for a dependent's care costs the household, and what the US return gives back
for it (the §21 credit, on Form 2441).

**The spending.** A [dependent](../nodes/dependent.md) with a yearly care cost is paid for
each month they are in care: a child until their 13th birthday, a disabled dependent for
as long as they live with the household. The cost rides on top of monthly spending and is
grown by the same index, so it keeps its real value. No spending strategy cuts it: the
strategies bend the monthly figure, and this is not part of it. It is paid in an
Australia-only plan too; there is no US return there to credit it.

**The credit.** The return credits a share of the care paid in the year. Three limits
apply, and the smallest wins:

- \$3,000 for one person in care, \$6,000 for two or more;
- the earned income of the lower-earning spouse, or a single filer's own. A household with
  one earner gets nothing. Wages excluded as foreign earned income do not count;
- the tax left after the foreign tax credit. Nothing is refunded.

The share falls as income rises. Through 2025 it runs from 35% down to 20%. From 2026 it
starts at 50% and reaches 20% at \$105,000 of income, or \$210,000 on a joint return. It is
not indexed. A surviving spouse does not file jointly, so gets the single figures.
A married citizen who does not file jointly with a spouse who is not a US citizen gets no
credit at all, whether they file separately or as head of household.

**Order on the return.** The foreign tax credit comes first, then this credit, then the
child tax credit. So in a year Australian tax already cancels the US tax, this credit is
worth nothing, and it can shrink the part of the child tax credit taken against tax.
Like the child credit, it lowers the US tax Australia credits back in proportion.

A Nebraska return takes a quarter of it too: see [The Nebraska return](nebraska-return.md).

**Not modelled:** a spouse treated as earning while a full-time student or disabled; a
disabled spouse as the person in care; employer dependent care benefits, which would lower
the cap; and care paid for one dependent in a year when only another qualifies, since the
care is one household figure.

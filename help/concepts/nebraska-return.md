---
id: nebraska-return
kind: concept
title: The Nebraska Return
panels: []
params: []
actions: []
tools: []
design: [34-us-state-income-tax.md, 144-dependents.md, 145-part-year-state-residency.md]
sources: [src/finance/tax/state/base-state-tax-rates-module.js, src/finance/tax/state/ne/ne-state-tax-rates-2027.js]
stamps:
  src/finance/tax/state/base-state-tax-rates-module.js: 79d18b
  src/finance/tax/state/ne/ne-state-tax-rates-2027.js: 0e5688
---

How a Nebraska plan's state return is figured, and where it stops being the real form.

**The tables are the Department of Revenue's.** Each year from 2024 to 2027 has its own
brackets, standard deduction and exemption credit, transcribed from that year's published
schedule or estimated-tax voucher. The rate cuts the legislature passed in 2023 run through
them: the top rate falls from 5.84% in 2024 to 3.99% in 2027. Later years keep the 2027 table,
grown with inflation.

**Filing status follows the federal return.** A joint return and a surviving spouse use the
joint table; a head of household has a table of its own; anyone else, a married person filing
separately included, uses the single one.

**The standard deduction grows at 65**, as the federal one does: one more amount for each
person on the return who is 65 by the end of the year, or was when they died in it. It is
larger on a single or head-of-household return (\$2,050 in 2026) than on the others (\$1,700).

**Two credits come off the tax, and neither is ever refunded.**

- *Per exemption*: one for the filer, two on a joint return, and one for each dependent the
  federal return claims a child or other-dependent credit for. It is \$171 in 2025.
- *Child care*: a quarter of the federal [care credit](dependent-care.md) actually taken, once
  federal income is over \$29,000.

Two refundable credits are paid after them, and can take the return below zero: the
community-college credit, and the child care credit at federal income of \$29,000 or less.
That one starts from the federal care credit *before* the federal tax limits it: all of it up
to \$22,000, ten points less for each \$1,000 above. A part-year resident keeps its share.

**A part-year return** takes both credits off the whole year's tax, before Nebraska keeps
its share (Schedule III). So a resident of a few months keeps only that share of the credits.

**A loss carried back** refunds the fall in tax after the credits, so a past year the
credits had already wiped out refunds nothing.

**Not modelled:** the larger standard deduction for blindness; itemized deductions;
and Nebraska's other credits
(earned income, elderly or disabled, and the rest).

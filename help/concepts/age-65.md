---
id: age-65
kind: concept
title: Age 65
panels: []
params: []
actions: []
tools: []
design: []
sources: [src/finance/tax/us/us-age-65.js]
stamps:
  src/finance/tax/us/us-age-65.js: 31bd6c
---

What turning 65 changes on the US return, and on a Nebraska one.

**Who counts.** Each person on the return who is 65 by the end of the year. The IRS treats a
person as 65 on the day before their 65th birthday, so someone born on 1 January turns 65 in
the year before. A person who died in the year counts only if they had reached 65 when they
died. A non-citizen spouse whose income stays off the return
([Non-citizen spouse](non-citizen-spouse.md)) does not count, and nor do dependents.

**The extra standard deduction.** Each person who counts adds a fixed amount to the standard
deduction. It is higher on a single or head-of-household return (\$2,050 in 2026) than on a
joint, separate or surviving-spouse one (\$1,650). It rises with the brackets after the last
published year. Because it is part of the standard deduction, it also moves the bracket
ceilings the [Roth conversion](roth-conversions.md) and gain-harvesting levers aim at.

**The senior deduction, 2025 to 2028.** Each person who counts also takes \$6,000, whether or
not the return itemizes. It shrinks by 6% of income over \$75,000 (\$150,000 on a joint
return) and is gone by \$175,000 (\$250,000 joint). A married person filing separately gets
none. The levers above do not see it: it depends on the year's whole income, which is not
known until the year ends.

**Nebraska** adds its own amount for each person who counts, on the same test.

**Not modelled:** blindness, which raises the deduction by the same amount; the Social
Security number the senior deduction requires, which is assumed; and, on a separate return,
the extra amount for a spouse with no income of their own.

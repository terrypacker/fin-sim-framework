---
id: super-components
kind: concept
title: Super Tax-Free Component
panels: []
params: []
actions: [SUPER_NON_CONCESSIONAL_APPLY, SUPER_DOWNSIZER_CONTRIBUTION_APPLY, SUPER_DEATH_BENEFIT_APPLY]
tools: []
design: [95-wage-logic-and-payroll-contributions.md]
sources: [src/finance/account-rules/au/super-components.js]
stamps:
  src/finance/account-rules/au/super-components.js: 0b263f
---

Every super benefit is split into a tax-free and a taxable component. The split decides
one thing in this model: the tax when super passes at the last death to someone who is not
a dependant, such as adult children or the estate. Benefits paid to you after 60 are
tax-free whatever the split, so it never moves a number while you are alive.

**Where it comes from.** Money you put in from after-tax income (non-concessional and
downsizer contributions) is tax-free component, and so is anything crystallised before
July 2007. Employer and salary-sacrifice money, and all earnings while the fund is
accumulating, are taxable. An account with no figure entered is treated as all taxable,
which overstates the death tax rather than understating it.

**How payments draw it.** Every payment takes the two components in the proportion the
account holds them. You cannot choose to take the taxable part first, so drawing down does
not by itself raise the share that passes tax-free.

**Pension phase.** From the account's draw start it is a pension, and the proportion at
that moment is fixed: earnings after that are split the same way. A large non-concessional
contribution before the draw start therefore carries into everything the pension later
earns. Contributions after the draw start are blended in, as if the pension had been
restarted with them.

**At death.** A surviving spouse inherits it tax-free and keeps the split. At the last
death the taxable component is taxed at 15%, plus 2% Medicare when it is paid directly
rather than through the estate. Inherited super from outside the household uses the
components entered on the bequest.

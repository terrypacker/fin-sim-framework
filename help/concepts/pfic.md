---
id: pfic
kind: concept
title: Australian Funds for a US Person (PFIC)
panels: []
params: []
actions: [PFIC_MTM_INCLUSION]
tools: []
design: [150-pfic-mark-to-market.md]
sources: [src/finance/tax/us/pfic-mtm.js]
stamps:
  src/finance/tax/us/pfic-mtm.js: 6366e4
---

Why an Australian ETF or managed fund is taxed so differently on a US return.

**The problem.** To the US, most Australian-domiciled funds are passive foreign investment
companies. Left alone, a gain is taxed at the top rate with interest. The plan models only
the usual way out for a listed fund, the mark-to-market election.

**What the election does.** Each 31 December the year's rise in the fund's *dollar* value is
ordinary income. A fall is deductible only up to the income already taken on it. The US basis
moves with each mark. A sale's gain is ordinary too; only a loss beyond the income already
taken is capital. The Australian cost base never moves.

**What you see.**
- A US person who has never sold pays US tax every year on Australian funds.
- A currency move alone can produce income or a deduction.
- The harvesters leave these funds alone: the mark already makes the movement ordinary.
- The US return gains a Form 8621 Part IV for each fund.

**Australian tax and the credit.** For an Australian resident the yearly income is US-source
with no Australian tax to offset it. At sale Australia taxes the whole gain while the US taxes
only the last part-year, so most of that Australian tax carries forward uncredited. That is
the real cost of these funds, not a fault in the model.

**Declaring it.** Set the security's US tax vehicle. An Australian brokerage holding an
undeclared security keeps its warning until you say which kind it is. An inherited fund names
its security. If the person who died held the election, give their adjusted basis: the heir's
US basis cannot exceed it.

**Bond funds and US-dollar accounts.** A bond fund is marked like an equity fund: to the US
it is a company share, not a bond, so it has no currency gain on principal. In a US-dollar
account the mark moves the cost basis itself, and the Australian cost base is fixed first.

**Moving to the US as a non-citizen.** The election starts from the fund's 1 January value
if that is above its basis, but a sale's capital gain is still measured from cost. The model
records the step-up on the 31 December before the move; for a move in the plan's first year,
give it on the lot (the loader warns). A newcomer co-owning an account a citizen already
marks gets none.

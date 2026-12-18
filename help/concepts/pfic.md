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
  src/finance/tax/us/pfic-mtm.js: 6c78c1
---

Why an Australian ETF or managed fund is taxed so differently on a US return.

**The problem.** To the US, most Australian-domiciled funds are passive foreign investment
companies. Left alone, a gain on one is spread back over the years it was held, taxed at the
top rate and charged interest. The plan models the usual way out for a listed fund, the
mark-to-market election, and no other treatment.

**What the election does.** Each 31 December the fund is treated as if sold. The year's rise
in its *dollar* value is ordinary income. A fall is deductible only up to the income already
taken on that holding. The US basis moves with each mark, so a later sale is measured from it.
The whole gain on a sale is ordinary too. Only a loss beyond the income already taken is
capital. The Australian cost base never moves: Australia taxes the fund only when it is sold.

**What you see.**
- A US person who has never sold pays US tax every year on Australian funds.
- A currency move alone can produce income or a deduction.
- The harvesters leave these funds alone, because the year-end mark already turns the
  movement into ordinary income.
- The US return gains a Form 8621 Part IV for each fund.

**Australian tax and the credit.** For an Australian resident, the yearly income is US-source
and carries no Australian tax, so nothing offsets it. When the fund is finally sold, Australia
taxes the whole gain at once, while the US taxes only the last part-year. Most of that
Australian tax cannot be credited that year and carries forward. That is the real cost of
these funds, not a fault in the model.

**Declaring it.** Set the security's US tax vehicle. An Australian brokerage holding an
undeclared security keeps its warning until you say which kind it is. An inherited fund names
its security. If the person who died held the election, give their adjusted basis: the heir's
US basis cannot exceed it.

**Bond funds and US-dollar accounts.** A bond fund is marked like an equity fund: to the US
it is a company share, not a bond, so it has no currency gain on principal. In a US-dollar
account the mark moves the cost basis itself, and the Australian cost base is fixed first.

**Not modelled:** a non-citizen who becomes a US person while holding one (#882).

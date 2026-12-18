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
  src/finance/tax/us/pfic-mtm.js: 663712
---

Why an Australian ETF or managed fund is taxed so differently on a US return, and what the
plan does about it.

**The problem.** To the US, most Australian-domiciled funds are passive foreign investment
companies. Left alone, a gain on one is spread back over the years it was held, taxed at the
top rate and charged interest. The usual way out for a listed fund is the mark-to-market
election, and that election is what the plan models. The other
treatments are not modelled, and a security cannot declare them.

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
Australian tax cannot be credited that year, and carries forward. That is the real cost of
holding these funds as a US person, not a fault in the model.

**Declaring it.** Set the security's US tax vehicle. An Australian brokerage holding an
undeclared security keeps its warning until you say which kind it is. An inherited fund names
its security on the inheritance. When the person who died also held the election, give their
adjusted basis: the heir's US basis cannot be higher than it.

**Not modelled:**
- bond funds (#883);
- these funds held in a US-dollar account (#884);
- a non-citizen who becomes a US person while holding one (#882).

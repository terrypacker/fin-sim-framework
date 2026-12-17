# 87 — Foreign-currency basis pools: §988 on cash, not just on debt

**Status** (2026-08-15): **CLOSED except §13**, the observed-data / published-FX overlay,
which is deliberately a successor design. Phases 1, 2, 2b and 3 are all built, including
G9's second trigger (sale before maturity), G10 on every emitter, and G6's deciding
measurement — which has now actually been run, on stochastic FX paths rather than the real
feed. Suite green (5,025 unit + 1,023 viz). Grew out of design 86 G7/P8, which built §988
on foreign-currency **debt** and, in doing so, made it obvious that the debt is only one
leg of the position.

> **Picking this up cold? Read §14 first.** It is the phase-3 build record: what exists,
> the one concept the whole thing turns on (the observer owns *mechanics*, callers declare
> *character*), the bugs the build surfaced, the fraction each emitter declares and why,
> and — in §14.5 — the G6 measurement and its answer. §12 remains the entry point for the
> *regulations*.
>
> **§5 G6's answer changed twice.** It was "pro-rata, obviously" on a stale number, then
> reopened on 2026-08-14 when the number was re-run forty times larger (§14.2), and is now
> **closed on a measurement rather than an argument** (§14.5): pro-rata stays, because the
> dispersion test §14.2 specified was run across 40 FX paths and found no robustness reason
> to switch — not because the choice is free.

**Revised 2026-08-08.** Everything above §12 was written against the *statute* alone,
because the regulations were not on disk. They are now — `§1.988-1` and `§1.988-2`, see
**§12** — and they correct three things this doc previously got wrong: what counts as a
realization event (§1), what happens on the personal branch (§4), and whether the lot
consumption convention is an open question (§5 G6, §8 Q3). **§12 is the entry point for
anyone picking this up cold**; the corrections are also inlined where they bite.

**Closed 2026-08-08.** The research is done and the remaining gaps are specified rather
than open questions. What is left is scheduling, plus two decisions (§8 Q1, §5 G6) that
need facts from outside the codebase. §12.5 states what a real-world-shaped scenario
needs and which of it exists; **§13 proposes the replay overlay** that grew out of
building the ingest tool, and is the natural successor to this design.

> **Phases 1–2 are INERT on a scenario until `fxBasisRate` is authored, and that is the
> designed behaviour rather than a defect.** An unstamped pool is stamped at the rate in
> force on its first disposition, so every later disposition measures that rate against
> itself and yields zero. It understates §988 rather than inventing it — the same rule
> the debt leg's `bookingFxRate` follows. See §10 for the verification that this is
> inert *for the right reason*, and for what value to author.

**The one-line finding:** §988 does not attach to mortgages. It attaches to
*nonfunctional currency*, and a bank deposit **is** nonfunctional currency by statutory
definition. Every AUD-denominated cash account a US person holds is a currency basis
pool, and the model books none of them.

> **Correction (2026-08-08).** This sentence used to end "…and **every debit from one is
> a realization event**." That is **wrong**, and it is the single most load-bearing error
> the regulations fixed. `§1.988-2(a)(1)(iii)` puts a withdrawal from a deposit, and a
> transfer to another deposit in the same currency, on the **non-recognition** list with
> carryover basis. Realization waits for an actual *disposition* — a conversion, or an
> exchange of the currency for property or services. See §1a.

---

## 1. Why this is not a design-86 sub-gap

Design 86 §7 open question 5 filed the offset deposit as a curiosity: "P8 covers
foreign currency debt only … the amounts are usually small." Both halves of that are
wrong, and the second is wrong in a way that generalises.

**§988(c)(1)(C)(ii)** — the definition, verbatim:

> For purposes of this section, the term "nonfunctional currency" **includes** coin or
> currency, and nonfunctional currency denominated **demand or time deposits or similar
> instruments issued by a bank** or other financial institution.

**§988(c)(1)(C)(i)** — the operative rule:

> In the case of any disposition of any nonfunctional currency — (I) such disposition
> shall be treated as a section 988 transaction, and (II) any gain or loss from such
> transaction shall be treated as foreign currency gain or loss.

Note what is *absent*: any threshold, any purpose test, any carve-out for ordinary
household banking. An AU savings account, an AU transaction account, and an AU offset
account are the same thing under this provision. So is the AUD leg of every
cross-currency transfer. The offset is not legally distinctive — it is just the
largest, slowest-moving pool in the plan, which is a statement about magnitude.

For an individual the gain/loss is then computed per **§988(b)**, over the window from
the currency's acquisition to its disposition — the regulation substitutes
"acquisition date" for "booking date" and "disposition" for "payment date" in the
§988(b) definitions.

---

## 1a. What is a disposition — and what is not

Added 2026-08-08 from `§1.988-2(a)(1)(iii)`, which the statute alone gives no hint of.
**Money leaving the account is not the taxable event.** Five transactions are on the
non-recognition list; two are decisive for a cash pool:

> **(C)** The withdrawal of nonfunctional currency from a demand or time deposit or
> similar instrument issued by a bank or other financial institution if such instrument
> is denominated in such currency;
>
> **(E)** The transfer of nonfunctional currency from a demand or time deposit … to
> another demand or time deposit … denominated in the same nonfunctional currency …
>
> The taxpayer's basis in the units of nonfunctional currency … received in the
> transaction shall be **the adjusted basis of the units … transferred**.

The reg's own example runs £1,500 through a purchase, a deposit, a withdrawal and *then*
an inventory buy, across four different spot rates, and holds that **no loss is realized
until the pounds buy the inventory**. Sorting the four event kinds:

| CSV / model event | §988 effect |
|---|---|
| credit — wages, rent, a `US_TO_AU` conversion | **acquires** basis at that day's spot; realizes nothing |
| AUD → USD conversion | **disposition.** The big one: no offsetting leg exists (§5 P1) |
| AUD spent on property or services | **disposition**, priced by `§1.988-2(a)(2)(ii)(B)` — treated as a sale of the units for USD at spot, *then* a purchase for those dollars |
| AUD paid against an AUD payable (a mortgage payment) | **disposition**, and the mirror of the debt leg — §3 |
| offset → transaction account, or any same-currency move | **non-event**, basis carries over |
| plain withdrawal of cash | **non-event** |

**The shipped code is correct on this and only the prose was wrong.**
`realizeCurrencyDisposition` has exactly three callers — `loan-classes.js` (a loan
payment), `intl-transfer-apply-reducer.js` and `AccountService.replenishSavings` (both
conversions) — and all three are genuine dispositions. Nothing fires on a bare debit.
**The risk was forward-looking:** phase 3 G5, built literally from the old sentence,
would have realized on every debit and been wrong in a way that a lot ledger makes
expensive to unwind.

---

## 2. The organizing principle: exposure = balance × holding period

This is what keeps the problem finite, and it is the reason phase 3 is separable from
phases 1–2 rather than being the same work at larger scale.

For a lot of `D` units acquired at rate `r_acq` and disposed at `r_disp` (foreign units
per USD throughout, matching `effectiveExchangeRates.USD_AUD`):

> **gain(USD) = D × (1/r_disp − 1/r_acq)**

If a lot is acquired and disposed inside the same few weeks, `r_acq ≈ r_disp` and the
term is ~zero **by construction**, however many transactions there are. So:

| pool | turnover | balance | §988 exposure |
|---|---|---|---|
| transaction account (rent in, expenses out) | days–weeks | modest | ~0, and mostly de minimis |
| savings account accumulating to a future conversion | years | large | **material** |
| offset held against a mortgage | decade+ | large | **maximal** |
| the AUD leg of a cross-currency transfer | instantaneous at the point of conversion | whatever is converted | **material, and unavoidable** |

High transaction *volume* is not the same as high *exposure*, and conflating the two is
what makes this look like an unbounded problem. It is not: two structures carry almost
all of it, and they are the two that phases 1–2 build.

**§1a and §4 both make this argument stronger than it was when written.** A transaction
account's churn shrinks twice more before it reaches the return: the same-currency
transfers and withdrawals inside it are not dispositions at all, and what remains is
mostly personal, which `§1.988-1(a)(9)` puts outside §988 entirely. The row that says
"~0" is now ~0 for three independent reasons rather than one.

---

## 3. The offset is the mirror leg of the loan, and that changes the sign of P8's number

Design 86 P8 books §988 on principal repayment of a foreign-currency mortgage. When
that mortgage is serviced **from a same-currency offset** — which is the whole point of
an offset, and what `resolveLoanCashKey` already makes the model do — each payment is
simultaneously:

1. a repayment of AUD principal (the debt leg, **built** — design 86 P8), and
2. a disposition of AUD out of the deposit (the currency leg, **built** — Phase 2 G3).
   *Moved 2026-08-14:* `LoanPaymentApplyReducer` no longer calls
   `realizeCurrencyDisposition` itself. It stamps `section988: { kind: 'DISPOSE' }` on
   `LOAN_PAYMENT_APPLY` and the currency lot observer realizes it — §14. The cancellation
   below is unchanged and is pinned through the new path by CB-14..16.

*(This line said the currency leg was "not built" until 2026-08-12, long after Phase 2
landed. §9's phase table was right and this paragraph was stale — and it was the stale
half that got believed, because it is the one that reads like an argument rather than a
status table. When a doc states a build status in prose AND in a table, the prose is the
one that rots.)*

With `P` of principal repaid from `D = P` of deposit:

> gain(debt) = P × (1/r_book − 1/r_pay)  ·  gain(deposit) = P × (1/r_pay − 1/r_acq)

If the facility was opened and the offset funded at the same time and rate
(`r_book = r_acq`), these are **exactly equal and opposite at every payment date**, and
the intervening FX path is irrelevant — only endpoints matter and the endpoints cancel.
A fully-offset facility is economically FX-neutral, which design 86 §8.2 already said;
what is new is that it is *also* §988-neutral.

**MEASURED, 2026-08-12, and it is exact.** On a 44-year plan with a fully offset
AUD facility, a live `MEAN_REVERTING` FX path and both rates stamped at the same spot:
over three hundred payment events the debt leg and the deposit leg netted to **zero to
the dollar**. The prediction above is not approximately right, it is an identity.

**Consequence, as predicted: phase 2 deleted a number rather than adding one.** On an
income-producing property, where both legs are recognized (see §4), the P8 figure was
entirely an artifact of modelling one leg.

**⚠ The trap this leaves, and it bit a real study.** A pool with no authored
`fxBasisRate` is stamped at the spot of its **first disposition**, not at the date the
currency arrived (`currency-basis.js`: *"Author the real rate to fix that"*). For an
offset, the first disposition is the first loan payment — which an interest-only period
defers by years. So **stamping the debt leg alone is worse than stamping neither**: it
guarantees `r_book ≠ r_acq` and manufactures the very artifact phase 2 removed. Design 86
§8.9's facility lever did exactly this and recognized a five-figure USD §988 gain on a
position that should have recognized nothing, with the DEPOSIT leg the larger of the two.
Any tool positing a facility drawn at a given date must stamp **both** legs at that
date's rate; `scripts/lib/variant.mjs`'s `facility` lever now does, and
`tests/unit/variant-loan-offset.test.mjs` pins the equality.

The cancellation breaks in three cases, and they are the ones worth modelling:

- **Different endpoints.** The offset was funded at a different time or rate from the
  loan's origination. Then the legs share no window and do not cancel.
- **Deploy and refill.** Spending offset AUD realizes the deposit leg *then*, at that
  spot, while the debt leg keeps waiting; refilling establishes a new basis at a new
  rate. After one round trip the legs are de-synchronized in time.
- **Personal use.** See §4 — the tax system denies the offsetting leg outright.

---

## 4. §988(e): the individual carve-out, and where the \$200 actually lives

**§988(e)(1)** switches the whole section off for "any section 988 transaction entered
into by an individual which is a **personal transaction**". **§988(e)(3)** then defines
personal as any transaction "except **to the extent** that expenses properly allocable
to such transaction meet the requirements of section 162 … or 212". That "to the
extent" is a fraction, which is why design 86 reuses `deductibleFraction` for it rather
than inventing a second knob.

**`§1.988-1(a)(9)` restates this as a definitional exclusion, and that changes the
character of what survives.** The reg says a transaction by an individual "shall be
considered a section 988 transaction **only to the extent** expenses properly allocable
… meet the requirements of section 162 or 212", and its Example 2 — a taxpayer spending
£1,000 on hotels, food and sundries on holiday — holds those dispositions are **not
§988 transactions**. Not "§988 transactions relieved by a de minimis": *outside the
section*. So on the personal share:

- **§988(a)(1)(A)'s ordinary characterization never attaches**, because §988 does not
  apply. Character falls back to §1001/§1221, and currency is a capital asset — so
  personal-share gain is **capital**, with holding period taken from the acquisition
  date of the units disposed of.
- **§988(e)(2) is the downstream backstop**, and it is broader than §988: "no gain shall
  be recognized **for purposes of this subtitle**". So ≤ \$200 of gain per transaction is
  excluded outright, not merely de-characterized.
- **Losses are unchanged** — nondeductible under §165(c), per Quijano.

> **Gap G10 — BUILT ON EVERY EMITTER (2026-08-15).** `computeSection988Gain` no longer
> carries its own copy of the §988(e) split; it is a thin adapter over `allocateGain`, the
> same splitter the lot observer uses, so the debt leg, bond redemption/sale and the
> conversion paths cannot disagree about where a personal share lands. The personal gain
> leaves on `capitalGain` and the US classifier books it in the capital pools.
>
> **One emitter deliberately does NOT take the capital branch, and that is the finding
> rather than an omission: the DEBT leg.** §988(e)(1) does take the personal share outside
> §988 — but §988 is not what would have made it capital, §1222 is, and §1222 cannot. Every
> §1222 term begins "gain from the sale or exchange of a capital asset", and an obligor
> paying down its own mortgage holds no asset in the transaction and parts with none. So
> the mortgage leg's personal share stays **ordinary**, while the currency leg of the *same
> payment* is **capital** — a fully-offset personal facility can therefore produce an
> ordinary gain on one leg and a disallowed capital loss on the other. That is §4's Quijano
> trap in its sharpest form, and collapsing both legs to one character would hide it.
> `PERSONAL_CHARACTER` in `currency-lots.js` is where the two are named; CB-6/CB-6b and
> S988-3/S988-3b pin them as a pair.
>
> **A capital branch needs a holding period, which a single `fxBasisRate` scalar cannot
> supply** — so under the default pro-rata the term is unknowable and the gain is treated
> as SHORT-term, the conservative reading. `longTerm` is emitted as `null` and consumers
> must read null as *unknown*, never as "known short". Only FIFO can answer it for a cash
> pool. **A BOND can answer it either way**, because the lot itself carries an acquisition
> date — so the bond leg emits a real `longTerm` under both conventions, and it is the one
> place FIFO buys nothing.

**§988(e)(2)** is the de minimis, and its scope is narrower than design 86 assumed:

> If — (A) **nonfunctional currency is disposed of** by an individual in any
> transaction, and (B) such transaction is a personal transaction, no gain shall be
> recognized … The preceding sentence shall not apply if the gain which would otherwise
> be recognized on the transaction **exceeds \$200**.

Three things follow:

1. **It applies to currency dispositions, not to debt.** Retiring a mortgage is not a
   disposition of nonfunctional currency by the obligor. Design 86 applies the \$200
   floor to the debt leg, where it arguably has no home — recorded there as a caveat,
   and **carried forward here as phase-2 gap G4** because this is the leg it was
   written for.
2. **It is per transaction, and it is gain-only.** This is precisely the relief for
   high-volume personal spending out of a foreign account: buying groceries abroad is
   not meant to be three hundred §988 computations. It does nothing for a single large
   conversion, and nothing at all for losses.
3. **It does not reach business use.** Servicing an income-producing property's
   mortgage out of the offset is a §212 transaction; no de minimis applies and every
   unit computes.

**The asymmetry, and it is the whole reason this matters for a personal residence.**
On the personal share, gain above \$200 is recognized while the matching loss is a
nondeductible personal loss under **§165(c)** — *Quijano v. United States*, 93 F.3d 26
(1st Cir. 1996), where sterling borrowing against a UK residence produced a large real
currency loss and no deduction. Quijano also forecloses the obvious rescue:
**§988(d)(2)(B)** requires the taxpayer to have *identified* a hedging transaction as
such, and you cannot self-integrate after the fact. So a personal-use fully-offset
facility is a perfect economic hedge that is taxed on the full gain **in either FX
direction** — a genuine phantom, not a modelling artifact.

On an income-producing property none of that bites: both legs are §212, both are
recognized, and the position is symmetric.

> **A trap for whoever builds phase 3:** the business fraction is *live state*, read per
> transaction. A property that stops renting flips its loan and its offset from
> business to personal for subsequent payments only. The asymmetry is dormant in a
> rental scenario, not absent.

---

## 5. Scope

### Phase 1 — cross-currency transfers (G1, G2)

The highest value per unit of work, because a conversion has **no offsetting leg**: it
is the moment accumulated foreign basis is realized into dollars, and nothing else in
the model cancels it.

- **G1 — `INTL_TRANSFER_APPLY`, direction `AU_TO_US`.** `IntlTransferApplyReducer`
  debits the AU account and credits the US one. The AUD debited is disposed of;
  §988 gain/loss realizes against the basis of the lots consumed. The `US_TO_AU`
  direction is the mirror: it *acquires* AUD and establishes basis, realizing nothing.
- **G2 — the inline path.** `AccountService.replenishSavings` performs cross-currency
  sweeps *synchronously* inside the drawdown loop (design 44's stranding fix) and emits
  `INTL_TRANSFER_RECORD` as a journal marker rather than routing through
  `INTL_TRANSFER_APPLY`. **There are two conversion paths and both must realize**, or
  the §988 total silently depends on which drawdown branch ran. This is the same
  double-path shape as design 44 Gap A and it is the likeliest place for this work to
  be half-done.

### Phase 2 — the offset deposit (G3, G4)

- **G3 — an acquisition rate on the offset**, and realization on every debit. Mirrors
  `bookingFxRate` on `LoanAccount`, including the balance-weighted **harmonic** blend on
  credit: preserving total USD basis is the only blend that does not manufacture §988
  out of an accounting choice. Reuse `blendSection988BookingRate`; the algebra is
  identical, only the sign convention of the position differs.
- **G4 — move the \$200 de minimis to this leg** and off the debt leg, per §4.

### Phase 2b — foreign-currency BONDS (G9). **Built.**

The question "should the basis be per-holding rather than per-account?" has a precise
answer, and it is not uniform across sleeves. §988(c)(1)(B) is a **closed list** —
debt instruments, accrued items, and forwards/futures/options — plus §988(c)(1)(C) for
currency itself. Mapping that onto the four-value `ALLOCATION` enum:

| ALLOCATION | §988 property? | authority / reason |
|---|---|---|
| **CASH** | yes | §988(c)(1)(C) — it *is* nonfunctional currency. Account-level (G3). |
| **BOND** | yes | §988(c)(1)(B)(i) — a *debt instrument*. **Per-holding** (G9). |
| **EQUITY** | **no** | a share is on none of the (c)(1)(B) clauses. |
| **GOLD** | **no** | same. |

For equity and gold the currency movement is **embedded in the capital gain** via §1001
translation — cost at the purchase-date rate, proceeds at the disposal-date rate, and
the difference includes the FX move but is **capital**, not ordinary. Booking a separate
§988 item on an equity sleeve would double-count the movement *and* recharacterise
capital gain as ordinary income. This is why an account-level rate must not be applied
to a brokerage: it would silently claim the equity sleeves too.

**Built:** `Holding.fxBasisRate`, and realization in `BondMaturityReducer` when a
foreign-currency bond is redeemed. The holder's rule is **Reg. §1.988-2(b)(5)** — the
exact mirror of the (b)(6) obligor rule the mortgage leg uses — and it measures the
**principal** received (par), leaving the instrument's own price movement as capital.

> **The sign is transposed relative to the debt leg, and getting it wrong is silent.**
> `computeSection988Gain` is written in the obligor's convention, so a holder must pass
> `(units, spot, acqRate)`, not `(units, acqRate, spot)`. The first implementation here
> had it backwards and every negative test still passed — three "realizes nothing" cases
> return zero whether the code is right or inverted. Only CB-22/CB-27, which assert the
> *direction* of a non-zero result, caught it. Absence tests need a live control.

**Two defaults differ from the cash pool, deliberately:** a bond's §988(e)(3) share
defaults to **1** (a bond in a taxable account is held for the production of income,
§212) where a cash pool defaults to 0 (a household balance funds living expenses); and
no §988(e)(2) de minimis applies, for the same reason it does not on the mortgage.

**The second trigger — disposition BEFORE maturity — BUILT 2026-08-15.**
Reg. §1.988-2(b)(5) fires when principal is received "**or the instrument is disposed
of**", and a sale realizes the accumulated position just as fully. It runs through
`consumeHoldings`, a completely different seam from redemption, so both now call into one
shared module, `bond-currency-basis.js`:

- **The tally lives in `consumeHoldings` and is UNCONDITIONAL**, unlike its `indexation` /
  `terms` / `selection` contexts. It costs one predicate per lot and returns `null` unless
  a consumed lot is a BOND carrying an authored `fxBasisRate`, so there is no context for a
  caller to forget to pass — which is the failure mode §14.1 chose the observer seam to
  avoid. Turning the tally into a tax action is still per-caller, and all four callers are
  wired (both brokerage sale reducers, the rebalancer, the `AccountService` drawdown).
- **`section988ForBondPrincipal` takes `principal` + `usdBasis`, never a rate.** That is
  deliberate: the sign-transposition trap recorded below cost a build once, and a function
  with no direction cannot get the direction wrong. It also generalises for free to a
  disposal spanning lots bought at different rates, which a single-rate signature cannot
  express.
- **It measures PAR, not proceeds.** The instrument's own price movement stays capital
  under §1001; only the exchange component of principal is §988. A bond marked at 90 still
  books §988 on 100 of par.

**Two defects found while building it, both silent and both older than this design:**

1. **`redeem()` carried `fxBasisRate` through a ROLL.** The roll re-issues a fresh par bond
   at a new maturity — a *purchase*, whose principal amount under (b)(5) is "the holder's
   purchase price". Carrying the old rate would measure the next redemption against a rate
   that never applied to the new bond and recognize the same currency movement a second
   time. It now re-stamps at the roll rate — the exact defect `blendSection988BookingRate`
   exists to prevent on the debt leg, one instrument over. A redemption to CASH clears the
   field instead, because a cash pool's basis lives on the ACCOUNT.
2. **A partly-sold bond kept its whole `faceValue`.** `consumeHoldings` scaled
   `marketValue` and `costBasis` on a partial consume and let `faceValue` ride through the
   spread untouched, so a half-sold bond redeemed the FULL original par at maturity. That
   is wrong independently of §988 — it is a free return of principal — and it would have
   double-counted the same units' exchange gain. CB-37 pins `disposed + remaining = par`.

Coupons carry their own item between accrual and payment (Reg. §1.988-2(b)(3), holder
side), identically zero here because the two are simultaneous. **The buy side is still
authored, not stamped:** `Holding.fxBasisRate` is set by the account editor and the
serializer, never derived, so a bond bought mid-run carries none and G9 is inert on it.
That is the same "author it or it understates" rule §10 states for the cash pool, and
§13.6 step 1 is what eventually retires it.

### Phase 3 — the general currency pool (G5–G8, G11, G12). **BUILT 2026-08-15.**

Written down before it was built, so it could be picked up cold. It was. **§14 is the
build record and supersedes the statuses in this section where they disagree** — G5, G8,
G11 and G12 are in, and so are all four disposition emitters (§14.4 items 1–4). G7 is not
built and has now been **measured** not to be needed under pro-rata (§5 G7). What remains
is §14.4 items 5 and 6, both migrations of already-working code.

- **G5 — a lot ledger on every foreign-currency cash account. BUILT (§14.1).** Credits
  create lots stamped with the spot rate; **dispositions** consume them — *not* every
  debit, per §1a.
  The codebase already has this shape twice — `Holding.costBasis` for CGT and design 84
  G9's rollover ledger — so this is a pattern to copy, not to invent. Beware
  [[basis-ledger-revaluation-drift]]'s failure mode: anything that revalues a balance
  outside the ledger (shocks, marks, direct `transaction()` calls) silently
  desynchronizes basis from balance.

  **G5 and G6 are separable, and this doc previously bundled them.** A lot ledger is
  what lets the pool's basis be *derived from history* instead of hand-authored (§10's
  burden), and that is true under **either** convention — a pro-rata pool built from real
  transaction history still needs the history. So G5 can be built and justified without
  ever settling G6.

- **G6 — the consumption convention. CLOSED 2026-08-15 on the measurement, not the
  argument: PRO-RATA STAYS.** §14.5 is the run. Both conventions are built and the choice
  is a scenario-level election (`fxBasisMethod`, projected into state so a saved plan
  carries the method it was filed under). The rule and the previous two answers follow.

  This doc used to say the regulations "give individuals **no clear rule** for currency,
  and practice is split." **They give an explicit rule.**
  `§1.988-2(a)(2)(iii)(B)(1)`, verbatim:

  > The basis of nonfunctional currency withdrawn from an account with a bank or other
  > financial institution shall be determined under **any reasonable method that is
  > consistently applied from year to year by the taxpayer to all accounts** denominated
  > in a nonfunctional currency. For example, a taxpayer may use a **first in first out**
  > method, a **last in first out** method, a **pro rata** method … or any other
  > reasonable method that is consistently applied. However, a method that consistently
  > results in units of nonfunctional currency with the **highest basis being withdrawn
  > first shall not be considered reasonable**.

  One guardrail (never systematically highest-basis-first — FIFO and pro-rata both
  satisfy it by construction) and one lock (**all** nonfunctional-currency accounts,
  **every** year; changing later is a method change).

  > **UPDATED 2026-08-14 — the "FIFO must earn the switch" bar has been LOWERED, because
  > the measurement it rested on was stale.** The real-history `--compare` figure that made
  > method look immaterial (a fraction of a percent) was pasted from an earlier
  > classification of the source file; re-running the same command gave a spread roughly
  > **forty times larger**, around 8% of recognised gain, with the ordinary/capital split
  > moving more than the total did. Both conventions are therefore now BUILT and selectable
  > (§14.1); pro-rata remains the DEFAULT, but only so that golden movement has one cause,
  > not because the choice is known to be free. See §14.2 for why the historical study
  > structurally could not settle this, and what would.
  >
  > Figures live in the gitignored working directory, not here — §12's rule.
  >
  > **CLOSED 2026-08-15 — §14.5 ran the dispersion test and it does not support a switch.**
  > Across 40 stochastic FX paths the two methods separate on every path in the §988 lines
  > themselves, and FIFO is systematically the *larger* on both sides of the §988(e)
  > asymmetry. Neither difference survives into lifetime tax or after-tax net worth, and
  > per-arm dispersion of both money metrics is indistinguishable. Pro-rata therefore stays
  > on cost, with an election available for a taxpayer who files otherwise.

  **The original decision (pro-rata is the incumbent, FIFO must earn the switch).** The
  reason is that we have already built pro-rata without labelling it as such —
  `fxBasisRate` + `blendCurrencyBasisRate` *is* the reg's pro-rata method exactly, not an
  approximation of it:

  > basis consumed = `units / r` = units × (totalUsdBasis / balance)
  > = aggregate basis × (units withdrawn ÷ total units) ← the reg's own fraction

  and the harmonic blend on credit is precisely what holds that identity. So pro-rata is
  **stateless** — one scalar per account, O(1) per event, no G7 materiality gate needed
  because there is nothing to drown in. FIFO costs the whole of G5 plus G7.

  **What FIFO buys, and it is exactly one thing:** a holding period, which G10's capital
  personal branch needs and a scalar cannot supply. Note the authority here is thinner
  than it looks — `§1.988-2(a)(2)(iii)(B)` speaks to **basis** only, and neither reg uses
  the phrase "holding period" anywhere. That pro-rata forecloses long-term treatment is
  an inference from the method's logic (you cannot say which units left *and* say how
  long they were held), not a citable rule.

  **Which convention yields less tax is path-dependent and cannot be settled from
  first principles** — it turns on the AUD/USD path against the timing of credits and
  dispositions. It is also the wrong question: the choice is **locked at adoption and
  binds all future years**, so the criterion is robustness across paths, not the winner
  on the path that happened. Two cheap measurements decide it, both available from real
  transaction history *before* any rate data:

  1. **Pool structure.** An offset filled once and drained over a decade is nearly a
     single lot, and the two methods **converge** — the choice is then immaterial and
     pro-rata wins on cost alone. Only genuine churn separates them.
  2. **Personal-branch survivors.** Count dispositions whose personal-share gain clears
     the \$200 exclusion. If that count is ~0 — the expected result for a household pool
     paying bills — G10's holding period is never consulted and FIFO's sole advantage
     is worth nothing.

  If those two do not decide it, the tiebreak is dispersion across MC rate paths, not a
  point estimate. **Whatever is picked must match what is actually filed**, or the model
  stops predicting the return.
- **G7 — the de minimis at volume. MEASURED 2026-08-15, and the worry is dissolved
  empirically as well as by argument. Not built, and now positively should not be.** The
  worry was that a transaction account generates one §988 computation per debit, so the
  model must *compute* each to know whether \$200 relieves it, and the journal drowns
  ([[sim-perf-telemetry-dominates]]). Three of the four legs of that argument were already
  gone: most debits are **not dispositions** (§1a), most of the rest are **not §988
  transactions at all** (§4), and under pro-rata a disposition is an O(1) scalar
  operation with no lot walk.

  Wiring §14.4 item 2 made the fourth leg measurable. A/B on the 24-year cross-border
  reference plan with a live `MEAN_REVERTING` FX path, the *only* difference being the
  four handlers' `section988` declarations:

  | | actions | journal | median run |
  |---|---|---|---|
  | without | 20 | 16,776 | 282 ms |
  | with | 231 | 16,987 | 243 ms |

  **+211 actions, +1.26% of the journal, and no measurable time cost** — the arm carrying
  the extra work came out *faster*, so the difference is inside the run-to-run spread
  (234–387 ms over five runs). Nothing here needs a gate.

  **The more interesting half: all 211 changed the tax by exactly zero.** 115 were
  de-minimis-excluded and 116 were disallowed personal losses; **none** produced ordinary
  income and **none** produced a capital gain. That is §2's table confirmed rather than
  asserted — a transaction account's exposure really is ~0, for the three independent
  reasons §2 lists, and the \$200 floor really does absorb what survives on a household
  pool. It is also the argument for **not** suppressing them: they cost nothing, and the
  \$3.9k of excluded gain and \$12k of disallowed loss are figures a return reports.

  > **Two traps this measurement walked into first, both already named in this doc.**
  > (1) The first arm was run with FX **pinned**, and produced 0 expense dispositions —
  > §7 trap 5, because once the authored opening basis drains the pool sits at spot and
  > measures that rate against itself. A volume measurement needs a live FX path or it
  > measures nothing. (2) The reference config's properties carry **no running costs and
  > no rental**, so the two property handlers never fire in it at all and every debit
  > measured was the personal branch. The §212 branch has unit coverage only.

  G7 therefore survives only as a **FIFO cost**, which is one more reason for FIFO to have
  to earn the switch. If FIFO is ever adopted, the gate is a minimum balance or minimum
  holding period below which a pool is not tracked — and it should be re-measured then,
  because the lot walk is the part that was never on trial here.
- **G8 — the AUD leg of foreign-currency income. BUILT.** Rent received in AUD, AU wages,
  AU interest: each is an acquisition of currency at that day's rate. Delivered by the
  observer rather than by wiring each income reducer — about half of the ~20 credit paths
  patch `state[key].balance` directly and never reach `AccountService` at all, so per-site
  wiring would have missed them (§14.1).

- **G11 — pools are PER-ACCOUNT with basis carryover, not one commingled pool. BUILT.**
  The observer infers a transfer from the SHAPE of the movement — one pool of a currency
  falls while another rises — so a transfer path nobody remembered to annotate still
  carries basis instead of silently re-marking to market.
  Added 2026-08-08, correcting a claim made while designing the ingest tool. It is
  tempting to read `§1.988-2(a)(2)(iii)(B)(1)`'s "consistently applied … to **all
  accounts**" as merging them. It does not: it requires the *method* be consistent, and
  the sentence it sits in speaks of currency "withdrawn from **an account**".

  The controlling mechanic is `(a)(1)(iii)(E)` — a transfer carries "the adjusted basis
  of the units … transferred". **The two models give different answers**, under either
  convention:

  > A: 100 units, basis \$100. B: 100 units, basis \$50. Move 50 units A→B.
  > *Per-account:* the 50 carry \$50 of basis out of A, so B becomes 150 units / \$100.
  > A later 50-unit disposal from B takes \$100 × 50/150 = **\$33.33**.
  > *Commingled:* one pool of 200 units / \$150; the same disposal takes
  > \$150 × 50/200 = **\$37.50**.

  So commingling is a **simplification** — arguably defensible as "a reasonable method
  consistently applied", but a recorded choice rather than something the regulation
  hands you. **Consequence for G5:** under per-account, `INTERNAL` rows do real work
  (they move basis between ledgers); under commingled they are pure no-ops. Decide
  before the ledger is written, not after.

  Either way **every account in the currency must be ingested**, because basis flows
  between them and a carryover you cannot see cannot be computed.

- **G12 — the `§988(e)(3)(B)` tax carve-out. BUILT 2026-08-15**, mechanism and emitter
  both: `TaxPaymentDebitReducerBase` declares `businessFraction: 0` on every tax payment,
  so the carve-out is now expressed rather than merely expressible.
  Invisible until you look at real data. §988(e)(3) adopts §212 **"other than that part of section 212 dealing
  with expenses incurred in connection with taxes"** — the same words in
  `§1.988-1(a)(9)(i)`. So currency disposed of to *pay tax* is a **personal** transaction
  even where it is unambiguously connected to an income-producing property. It falls to
  the capital branch (G10) with the \$200 exclusion, while every other expense of the
  same property is ordinary §988.

  This is a trap of exactly the shape the codebase keeps hitting: a broad rule
  (`property expense ⇒ business`) with a narrow statutory hole in it, where the hole is
  invisible unless you go looking. `currencyPoolBusinessFraction` reads one fraction off
  the account and cannot express it; the fraction has to be **per disposition**, which
  G5's ledger makes possible and the current scalar does not.

**Explicitly out of scope in every phase:** superannuation. A super interest is a
pension/trust interest, not a bank deposit — its cross-border treatment is design 83's
Art. 18 work and design 84's s99B work, and pulling it in here would conflate two
unrelated regimes.

---

## 6. Decisions already made, inherited from design 86 G7

These do not need re-litigating; they were settled building the debt leg and the
currency leg should match them.

- **Realize in the reducer, not the handler.** A handler's intended amount is not the
  amount that moved; only what actually left the account is disposed of.
- **Source follows the tax home, not the passport.** §988(a)(3)(A) sources by residence
  and §988(a)(3)(B)(i)(I) defines that as the §911(d)(3) tax home, so the source flips
  at the move year. `section988Residence(state, account)` already exists and should be
  reused verbatim — it takes the owner from the account, then the linked property, then
  the first person.
- **Gains tag the basket; losses do not.** A foreign-source gain joins
  `usOrdinaryIncomeYTD` *and* `foreignGeneralIncomeYTD` (a basket accumulator is a
  subset-tag of gross income, so the `Σ basket gross ≤ grossIncomeAllSources` invariant
  holds). A loss stays on the `agi` + `unrelatedDeductions` route, which apportions it
  pro-rata — the correct §904 treatment for a deduction, and the one that does not
  re-open design 86 G5b's negative-basket collapse.
- **An unstamped account is stamped at today's rate and realizes nothing this period.**
  For a balance already present at t0 the true acquisition history is unknowable to the
  model; treating it as acquired now **understates** §988 rather than inventing it.
  Authoring the real rate is the fix, and the field must be serialized — see §7.

---

## 7. Known traps, from the P8 build

Every one of these cost time on the debt leg and will recur on the currency leg.

1. **Declare new action fields in the toolset's `fields` map.** `pickPayload` keeps only
   declared fields, so an undeclared one is silently dropped and the classifier sees
   `undefined`. This is how the residency fix could have shipped inert.
2. **`scenario-serializer.js` has per-field allowlists in BOTH directions.** A new
   account field that is not added to both is silently lost on save/load, and the
   failure mode is understatement rather than an error.
3. **`_accountToStatePlain` projects a field allowlist too**, per-toolset and
   duplicated across the US and AU retirement toolsets. A field honoured on one side
   only changes behaviour with whichever country owns the record.
4. **`src/index.js` is generated** — run `npm run build:index` after adding exports, and
   do not hand-add re-exports ([[build-index-reexport-duplicate]]).
5. **FX-pinned is not a zero control for this.** §988 measures acquisition → disposition,
   so a pinned rate freezes the *rate of* gain, not the gain. Any regression that
   asserts "zero under `fxProcessModel: NONE`" must also pin the acquisition rate equal
   to the spot, or it is asserting the wrong thing — this is exactly how the debt leg
   was mis-verified the first time.

---

## 8. Open questions

1. **Is an offset deposit business-use — and under WHICH test?** This is really two
   questions, and conflating them is a live imprecision in the model.

   | provision | test | decides |
   |---|---|---|
   | §988(e)(3) | expenses allocable meet **§162 or §212** | whether §988 applies (ordinary character) |
   | §165(c)(2) | transaction **"entered into for profit"** | whether the loss is deductible |

   "Entered into for profit" is the **broader** standard, so the two can diverge: a
   transaction that fails §212 may still clear §165(c)(2) and yield a deductible loss —
   just not an ordinary §988 one. The model drives both from a single
   `deductibleFraction`. That simplification errs in one direction only — it
   **over-disallows, never over-deducts** — and it is exact at both ends (a
   rental-linked pool clears both tests; a purely personal one clears neither).

   **A partial answer, taken 2026-08-14 for CONVERSIONS but not for the offset, and
   COMPLETED 2026-08-15.** All three conversion paths declare `businessFraction: 0` —
   personal. §988(e)(3) asks whether expenses properly allocable to the transaction meet
   §162 or §212, and converting your own savings into your home currency has none, so it
   falls to the capital branch with the \$200 exclusion rather than being ordinary §988.
   The third path, `AccountService.pushTransfer`, used to read the *account's*
   `deductibleFraction` instead — agreeing with the other two only by accident, on a pool
   that had never authored one. It now states 0 explicitly. All three must agree or the
   §988 character of a conversion depends on which drawdown branch happened to run, which
   is the defect G2 exists to prevent. That leaves the offset question below genuinely
   open.

   **Every other emitter's fraction was settled building §14.4 items 1–4, and the answers
   are not uniform.** Tax payments are personal by the express carve-out (G12); living
   expenses are personal by `§1.988-1(a)(9)(ii)` Example 2; property expenses, mortgage
   payments and property *purchases* follow the property's §212 status, the purchase by
   Example 1 rather than by the capitalization intuition; super contributions are personal
   as a **recorded choice**, on the ground that a fund interest's expenses are the fund's
   rather than the member's. §14.4 carries the reasoning for each. The offset remains the
   one genuinely unresolved fraction in the design.

   The offset deposit is precisely where the gap opens. §988(e)(3) is weak for it: the
   provision asks about "expenses properly allocable to such transaction" and a deposit
   has no expenses — and an offset earns no interest by design
   ([[offset-earns-no-yield]]), which undercuts the §212 story exactly where you would
   want it strong. But §165(c)(2) is a different and easier question, since the deposit
   exists to reduce the carrying cost of an income-producing asset. So the honest
   position is that the *loss* may well be deductible even where §988 does not reach the
   transaction. **Unresolved, and worth advice before anyone relies on §8's numbers.**

   *Quijano does not settle it:* those taxpayers **conceded** the borrowing was
   "neither carried out by a trade or business nor entered into for profit" — §165(c)(1)
   and (2) — so the court never had to decide whether a residence-linked facility could
   clear the profit test.
2. **Should the two legs be integrated when they genuinely match? DECIDED 2026-08-15: NO,
   and the "no" is the finding.** §988(d) does allow a matched position to be integrated
   and taxed on its net, which would make a fully-offset facility produce nothing at all —
   the economically correct answer, and exactly what §3's identity describes. But
   **§988(d)(2)(B) conditions it on the taxpayer having *identified* the hedging
   transaction as such**, and *Quijano* forecloses doing that after the fact. A household
   that funded an offset because it reduces interest, and never filed an integration
   election, does not get the net treatment however perfectly the legs match.

   So the model recognises both legs separately and lets them cancel *arithmetically*
   where they happen to (§3), while leaving the §988(e) asymmetry to break the cancellation
   on a personal-use property (§4). Modelling integration would require a scenario-level
   "this position was identified under §988(d)" flag, and the honest default for that flag
   is off. **Recorded as a decision rather than an omission because it is the first thing a
   reader asks on seeing §3's identity**, and because the answer is counter-intuitive: the
   legs cancel, and the taxpayer still cannot net them.
3. **What convention for lot consumption (G6) — RULE answered 2026-08-08, CHOICE reopened
   2026-08-14, CLOSED 2026-08-15.** `§1.988-2(a)(2)(iii)(B)(1)` names FIFO, LIFO and
   pro-rata as reasonable methods and bars only systematic highest-basis-first — that part
   was always settled. Which to adopt is now settled too, by running the dispersion test
   §14.2 specified rather than by argument: see **§14.5**. Pro-rata stays as the default;
   `fxBasisMethod` makes it an election, because the regulation locks the method at
   adoption and a plan must carry the one it was filed under.
4. **Does the AU side assess anything?** For an Australian resident an AUD balance is
   their own functional currency, so Div 775 ITAA 1997 has no forex realisation event
   and the answer is no. For a *US*-resident holding AUD there is no AU nexus either.
   So this is a one-sided item throughout — which is unusual enough in this codebase to
   be worth stating, since almost everything else here is a two-country question.

---

## 9. Phases

| phase | gaps | status |
|---|---|---|
| **1** | G1 `INTL_TRANSFER_APPLY` both directions · G2 the inline `replenishSavings` path | **built** |
| **2** | G3 offset acquisition rate + realization on disposition · G4 de minimis moved to this leg · UI authoring surface | **built** |
| **2b** | G9 foreign-currency bonds, per-holding, redemption **and sale** | **built** — both Reg. §1.988-2(b)(5) triggers (§5 phase 2b) |
| **—** | §11 `CASH ⇒ no capital gain` guard in `consumeHoldings` + `Holding` invariant | **built** |
| **—** | §11a invariant re-asserted at `_patchHolding`; `_unrealizedGainSplit` skips CASH; cash-interest reinvest raises basis | **built** |
| **—** | G10 personal share is **capital**, not ordinary §988 (§4) | **built on every emitter** — one shared splitter; the DEBT leg stays ordinary by §1222, deliberately (§4) |
| **3** | G5 lot ledger, both conventions, shared with the ingest tool | **built** — §14.1 |
| **3** | G8 income-side acquisition — every credit establishes basis | **built**, via the observer rather than per-site wiring |
| **3** | G11 per-account pools + basis carryover on transfer (§5) | **built** — inferred from the shape of the movement, no declaration needed |
| **3** | G12 §988(e)(3)(B) tax carve-out; needs a per-disposition fraction (§5) | **built** — fraction and emitter both (§14.4 item 1) |
| **3** | G7 materiality gate (FIFO-only) | **not built, and MEASURED not to be needed** under pro-rata — §5 G7 |
| **3** | disposition emitters: FX_TRANSFER (the third conversion path) | **built** — §14.3 |
| **3** | disposition emitters: AU tax payment · expenses · AU property purchase · super contributions · legacy AU mortgage | **built** 2026-08-15 — §14.4 items 1–4 |
| **3** | `AccountService.pushTransfer` (G2) | **closed as a recorded decision** — the seam STAYS, the arithmetic is shared; §14.4 item 5 |
| **3** | G10 on the `computeSection988Gain` emitters | **built** — §14.4 item 6 |
| **—** | G6 consumption convention | **CLOSED on the measurement** — pro-rata stays; `fxBasisMethod` is the election (§14.5) |
| **—** | ingest + validation of real history (`scripts/tax/section988-ingest.mjs`) | **built** — §12; computes no tax by design |
| **—** | §13 observed-data replay overlay + published FX feed | **the one thing left**, deliberately a successor design |

**Not a dependency, and not a dependent: design 90 §4.5** (§904 basket sourcing of capital
losses). It was considered as a candidate to fold into Phase 3, because both are about a
carried-forward quantity keeping a tag, and G11 states that rule for basis. They share no code
surface: Phase 3 is §988 **basis** on nonfunctional currency, §4.5 is §904 **source** on §1212
carryovers, and §988 gain is ordinary general-basket income that never reaches the capital-loss
pools. **Neither blocks the other; do not sequence them together.** Recorded here because the
question is a natural one to ask twice.

---

## 10. Verification — and the working-detector control

`fxProcessModel: NONE` plus an unauthored `fxBasisRate` makes phases 1–2 produce
**exactly zero**, which is indistinguishable from dead wiring. Design 86 G7 was
mis-verified in precisely that way once already (§7 trap 5), and
[[offset-earns-no-yield]] records the general rule: an absence test needs a control that
proves the detector works. So the build was verified by *authoring* the missing rate and
confirming the predicted behaviour appears.

Four arms on the base scenario, offset `fxBasisRate` and `deductibleFraction` varied,
everything else held (concrete figures in the gitignored run notes):

| arm | net §988 | reading |
|---|---|---|
| offset basis **unset** (as authored) | full debt-leg gain | the currency leg is stamped at spot and thereafter zero — **inert for the right reason** |
| basis = the loan's booking rate, **business** use | **exactly zero** | §3's cancellation, end-to-end. The loss equals the gain to the cent |
| same basis, **personal** use | full gain again | §165(c) kills the offsetting leg. Terminal net worth is *identical* to arm 1 — the loss buys nothing. Quijano, reproduced |
| basis = a **later, different** rate | partial | mismatched endpoints, the case §3 says is worth modelling |

Arms 2 and 3 are the load-bearing pair: identical currency movements, identical economic
hedge, and the only difference is whether the property produces income. That is the
whole §988(e) asymmetry in two rows.

**What value to author.** `fxBasisRate` is the pool's USD cost basis expressed as a
rate, so for a balance built up over years it is the balance-weighted **harmonic** mean
of the rates at which the currency was acquired — which is what
`blendCurrencyBasisRate` maintains going forward. *As of 2026-08-08 this has a name:*
it is the **pro rata method** of `§1.988-2(a)(2)(iii)(B)(1)`, expressed as a rate rather
than as a dollar aggregate. See §5 G6 — what looked like an implementation convenience
turns out to be one of the three conventions the regulation names. Two common cases:

- **Converted from USD.** The rate on the conversion date(s). Directly observable.
- **Earned in Australia and never converted.** AUD wages are included in income
  translated at the spot rate on the day earned, and that translated amount *is* the
  basis. So the pool's rate is roughly the average AUD/USD over the accumulation
  period, not today's rate. Authoring today's rate understates the position.

A pool whose history is genuinely unknown should be left null: the model will stamp it
and recognize nothing, which is the honest answer rather than a fabricated one.

**Phase 3's G5 lot ledger is what removes this authoring burden, and it is now BUILT** —
basis accumulates from every credit rather than being a single authored scalar. The
*opening* balance still has to be seeded, which is what §13.6 step 1 addresses and why that
step is now the highest-value item in this design. That is
the strongest argument for eventually building it, and note it is an argument for **G5
alone**: deriving a pro-rata rate from real history needs the history just as much as
FIFO does. G5 does not commit you to G6's answer.

---

## 11. `CASH ⇒ no capital gain` — one invariant, two paths, one of them missing it

Found while checking whether the offset's currency basis had a home in
`Holding.costBasis`. It doesn't — and looking established that a CASH sleeve's
`costBasis` was carrying an arbitrary value that no longer bore any relation to its
market value.

**The first diagnosis was "stale data", and that was wrong.** Proportional scaling in
`holding-utils` preserves whatever basis:value ratio a lot is created with, so a bad
ratio is fixed in place for the life of the plan — but that is a symptom. The defect is
that two disposal paths disagree about the same fact:

| path | CASH treatment |
|---|---|
| `rebalance-to-target-apply-reducer` (rebalance sell) | **excludes CASH** — `taxable && allocation !== ALLOCATION.CASH`, with the comment "CASH has no gain" |
| `consumeHoldings` via `AccountService` (brokerage drawdown) | **no allocation guard** — CASH was treated as gain-bearing |

Cash has no capital gain: a unit of currency is disposed of for exactly its face, so
basis equals proceeds by definition and there is no price to have moved. The rebalancer
has always known that; the drawdown path did not. Measured on the real sleeve shape:
consuming \$10,000 of a cash lot carrying a stale basis booked over \$9,700 of phantom
capital gain, where the rebalancer would have booked nothing.

**It was dormant, not active.** A glidepath that targets 0% cash zeroes the sleeve
through the *rebalance* path (guarded) long before any drawdown reaches it. So the live
scenario measured a \$0 difference — which is exactly the shape of a bug that surfaces
the day someone changes an allocation schedule.

**A related worry, chased and dismissed.** The trace showed the sleeve vanishing with no
gain booked, which raised the question of whether rebalancing was tax-free in general.
It is not: `rebalance-to-target-apply-reducer` realizes CGT on taxable non-CASH sells
with the jurisdiction-correct action, and even accumulates sheltered gains for s99B
(design 84 G2). The zero was the CASH guard doing its job.

**Fixed in two independent places, because either alone is insufficient:**

1. **`consumeHoldings` now excludes CASH from realized gain** — basis share = proceeds,
   no per-country tally, and **no indexation** (ratcheting a currency balance's basis up
   for inflation would manufacture a capital *loss* on money that cannot have one). A
   partial consume re-asserts the invariant on the remainder rather than subtracting,
   which would otherwise leave a negative basis behind. This is the correctness fix: it
   holds regardless of what the data says.
2. **The `Holding` constructor enforces `CASH ⇒ costBasis = marketValue`.** This is the
   hygiene fix: it stops a meaningless ratio propagating into anything else that reads
   basis (reports, the allocation cube, future code). Alone it would be insufficient —
   data can drift again — but it heals every saved scenario on load.

This does **not** discard currency basis. A foreign-currency pool's §988 basis is a
**rate**, not an amount, and lives in `fxBasisRate`; `costBasis` was never able to
express it. The two were only ever confusable because both are called "basis".

> **Regression note (CB-28..32).** CB-29 is a deliberate working-detector control: an
> EQUITY lot with byte-identical numbers must still realize its gain. Without it,
> CB-28 would pass equally well against a `consumeHoldings` that realized nothing at
> all — the same trap §7 trap 5 and §10 record.

### 11a. The drift came back — the constructor is not a choke point

Added 2026-08-10. Fix 2 above ends with *"alone it would be insufficient — data can
drift again"*. It did, immediately, and for a reason the original write-up did not name:
**a holding's life is spent inside reducers that patch plain records, and none of them
re-enter the `Holding` constructor.** The constructor establishes the invariant at birth
and never again. Two reducer paths reopened the gap:

| path | how it drifted |
|---|---|
| `HoldingTransactReducer` | the design-60 money-market stream reinvested a CASH sleeve's interest with `costBasisDelta: 0` — copied from the reinvested-dividend convention, where basis *is* raised, just at the account level |
| `HoldingRevalueReducer` | a shock marks CASH down with the rest of the account and leaves `costBasis` where it was |

Measured on the default scenario at `simEnd`: the brokerage CASH sleeve had grown to
\$28,727 against a frozen \$24,000 basis — a **\$4,727 phantom unrealized gain**, all of
it compounded interest that had already been taxed as ordinary income when it accrued.

**Where it surfaced.** Not in tax: all *five* disposal emitters are safe. `consumeHoldings`
and the rebalancer carry the explicit guard; `stock-harvest-apply-reducer` computes
`consume − basisShare`, which is exactly zero once the invariant holds. The damage was in
the derived metric — `_unrealizedGainSplit` (`after-tax.js`) summed `marketValue − costBasis`
over *all* holdings and priced the gap as embedded CGT. `computeAfterTaxNetWorth` feeds
the optimizer and MPC objectives, so **the error sat inside a control loop**. Secondarily,
`basisRatio` / `unrealizedGain` in `holdings-selection` read the same stale basis as HIFO
sort keys; inert today only because CASH already sorts first, and a trap for the next
drawdown-ordering change.

**Fixed on both sides, again independently:**

1. **`applyCashBasisInvariant` (holding.js), applied at `_patchHolding`** — the single
   write choke point for Transact / Revalue / SetBasis / Retitle, plus the split
   reducer's replacements (the one path that mints holdings without the constructor).
   Enforcing it there rather than per-reducer means a *new* reducer cannot reopen the
   gap, and reading the **patched** allocation means a Retitle into CASH heals the lot on
   the way in. `holding-utils`' proportional scaling needs no change: scaling `mv` and
   `cb` by the same factor preserves `cb === mv` once it is true.
2. **`_unrealizedGainSplit` skips CASH** — the metric-side mirror of the guard the
   disposal paths already carry, correct regardless of what the data says.
3. **`computeHoldingsCashInterest` credits `costBasisDelta: interest`**, so the action
   itself is honest rather than repaired downstream. This shelters nothing: the interest
   is ordinary income at accrual, and there is no capital gain on cash to shelter.

Three golden fixtures moved, each on exactly one field — a CASH lot's `costBasis`
snapping to its `marketValue`. Nothing else in the whole-state diff changed.

> **Regression note.** `EVT-CASH-INT-8` walks every CASH holding in every account after a
> full run and asserts `costBasis === marketValue`. The `after-tax` test pairs the CASH
> case with a **working-detector control**: an EQUITY lot with byte-identical numbers
> must still be discounted, or the test passes just as well against a metric that
> discounts nothing at all — §7 trap 5 again.

---

## 12. The regulations — what they changed, and how to get them

Added 2026-08-08. Phases 1–2b were designed and built against **the statute alone**,
because `§1.988-1` and `§1.988-2` were not on disk and
[[never-quote-tax-law-not-on-disk]] forbids citing what has not been read. That was the
right discipline and it still left three errors in this doc, all in the same direction:
**the statute reads far broader than the regime actually is.**

### On disk

| file | contents |
|---|---|
| `docs/us-tax/CFR-26-1.988-1-Definitions-Special-Rules.txt` | definitions; **(a)(9)** the individual exception; **(d)** spot rate |
| `docs/us-tax/CFR-26-1.988-2-Recognition-Computation.txt` | **(a)(1)(iii)** non-recognition list; **(a)(2)** computation, amount realized, **(a)(2)(iii)(B)** basis method |

**How to fetch them** — this cost time and is worth recording, cf.
[[tax-authority-sites-block-fetch]]. `WebFetch` on `ecfr.gov` 302s to
`unblock.federalregister.gov` and fails; the govinfo CFR volume URLs 404 because the
volume number for a given section is not guessable. What works is the eCFR **renderer
API** via `curl`, then strip the HTML:

```
https://www.ecfr.gov/api/renderer/v1/content/enhanced/current/title-26?chapter=I&part=1&section=1.988-2
```

### The three corrections

| # | this doc used to say | the regulation says | where |
|---|---|---|---|
| 1 | "every debit … is a realization event" | withdrawals and same-currency transfers are **non-recognition** with carryover basis; realization waits for a disposition | §1a — `§1.988-2(a)(1)(iii)` |
| 2 | personal share = §988 gain relieved by a \$200 de minimis | a personal transaction is **not a §988 transaction at all**; what survives is **capital**, and \$200 excludes it from the whole subtitle | §4, gap G10 — `§1.988-1(a)(9)` |
| 3 | "the regulations give individuals **no clear rule**… practice is split" | FIFO, LIFO and pro-rata are **named**; only systematic highest-basis-first is barred; consistency across all accounts and years | §5 G6, §8 Q3 — `§1.988-2(a)(2)(iii)(B)(1)` |

Only #2 is a code defect, and it is character-only and dormant on the live scenario.
#1 was a *prose* error the code happened not to share — the three callers of
`realizeCurrencyDisposition` are all genuine dispositions — but it would have propagated
into G5. #3 turned an open question into a decision, and reversed which way it leans.

### Spot rates — the source question, now settled

`§1.988-1(d)(1)` names acceptable sources explicitly: rates published by the **Federal
Reserve** under 31 U.S.C. 5151 (the H.10 release), the IMF's *International Financial
Statistics*, "newspapers, financial journals or other daily financial news sources", and
electronic financial news services. `(d)(2)` lets the Service pick the rate if
inconsistent sources distort income — so **one source, every date, no mixing**.

Two traps:

- **`(d)(3)`'s quarterly convention is not available here.** It is confined to *payables
  and receivables incurred in the ordinary course of business* for goods or services. A
  household currency pool gets no such relief, so a real-history calculation needs
  **daily** rates, not annual averages.
- **The model's `effectiveExchangeRates.USD_AUD` is a simulated path, not a published
  rate.** That is correct for projection and wrong for anything that has to reconcile to
  a filed return. A history-based calculation must source H.10 and say so.

### What this opens

The natural next step is a **history-based calculation from real transaction data**,
separate from the simulator: build lots from actual credits, classify each debit into the
four kinds of §1a, price dispositions at H.10 daily rates, and split the result into
ordinary / capital-LT / capital-ST / disallowed. That is G5's ledger applied to the past
rather than the future, and it is what would supply both §10's authoring value and the
two measurements G6 needs.

**The hard part is not the arithmetic.** A FIFO or pro-rata engine is small and will be
right the first time. A transaction export **cannot tell you what each debit bought**,
and that is what decides whether it is a disposition at all (§1a) and, if so, whether it
is ordinary or capital (§4). The work is a payee/description classification table
producing `(kind, businessFraction)` per row, with an unclassified bucket that fails
loudly rather than defaulting. Note `businessFraction` is **live state read per
transaction** — a property that stops renting flips its subsequent payments to personal,
per §4's trap.

> Anything built on real account data belongs outside `design/` —
> [[design-docs-are-public]]. This section describes the method; the numbers do not
> go here.

---

## 12.5. What a real-world-shaped scenario needs — and what exists

Running the ingest tool over a decade of real history was the first time this design met
a full-fidelity example rather than a constructed one. The shape it found is worth
recording, because it is the shape the model has to be able to represent:

> An AUD offset/transaction account attached to **one** income-producing property, with
> AU wages and short-let rental income flowing in continuously, mortgage interest and
> property expenses flowing out, mixed-use credit-card payments, periodic AUD→USD
> conversions through an FX broker, and same-currency sweeps to and from several other
> AUD deposit accounts.

Mapping that onto this design:

| the scenario needs | status |
|---|---|
| conversions realize §988 with no offsetting leg | **built** — phase 1 (G1, G2) |
| a mortgage serviced from a same-currency pool, both legs | **built** — phase 2 (G3) + design 86 P8 |
| source follows the tax home, flipping at the move year | **built** — §6 |
| income *acquiring* basis at the day's rate | **G8, BUILT** (§14) |
| a **per-disposition** use fraction, not a per-account scalar | **G5 + G12, BUILT and now EXERCISED.** One account here is simultaneously §212 (property expenses), personal (household), and carved-out (tax payments) — and as of §14.4 items 1–4 all three actually fire on it |
| personal share as **capital**, with a holding period | **G10, BUILT on every emitter** — except the debt leg, which stays ordinary by §1222 and deliberately (§4). A cash pool's holding period needs FIFO, an election; a BOND carries its own acquisition date and reports one either way |
| same-currency sweeps carrying basis between accounts | **G11, BUILT** |
| a **published** rate per transaction date | **built, outside the engine** — `rates/`, deliberately not `effectiveExchangeRates` |

**The honest summary WAS: the engine can model the *structure* today but not the
*heterogeneity*.** Everything unbuilt in that table was a variant of one thing — the model
carried a single scalar (`fxBasisRate`, `deductibleFraction`) per account where reality
carries a distribution per transaction. *Phase 3 closed that gap*: basis is now per-lot and
the use fraction is per-disposition. What remains is not a modelling limit but unwired
emitters (§14.4). That is a fair simplification for projecting a
future, because a projected account genuinely is homogeneous. It stops being fair the
moment the account is real.

**So the two uses want different machinery, and this is the finding that motivates §13.**
Projecting forward wants the scalar: cheap, and no worse than the assumptions around it.
Reconstructing a past wants the ledger. Building the ledger *into* the engine to serve
the second use would slow down the first for no gain — which is the argument for keeping
the reconstruction outside and letting its **output** flow in.

---

## 13. Observed-data replay — sketch, not a specification

Grew out of §12: once real transactions, real published FX and a real basis history are
sitting on disk, the question "could a run *use* these?" answers itself. This section is
ideas, deliberately at sketch altitude. Nothing here is decided.

> **Name collision, flagged early.** [[design-81-run-as-replayable-artifact]] already
> uses "replay" for re-running a simulation's **own recorded output** — playback and
> branch, to avoid recomputing a whole run. This is a different thing wearing the same
> word: substituting **externally observed data** for what the model would have
> generated. If both get built they need distinct names, and the codebase has been
> bitten by exactly this before ([[design-60-collision-renumbered-79]]). Suggest
> *playback* for 81 and *observation overlay* for this.

### 13.1 The non-negotiable: absence must change nothing

A run with no overlay must be a **valid run**, not a degraded one. That is the whole
design constraint and everything below bends to it. Concretely:

- Overlay data is **additive configuration**, never a required input. No golden fixture,
  no unit test and no MC arm may depend on a file of real transactions —
  [[golden-fixture-harness]] stays data-free.
- An overlay with **no coverage** for a date must not silently mean zero. This is §7
  trap 5 wearing new clothes, and it is how the debt leg was mis-verified once already.
  Every source declares a coverage window and an explicit out-of-window behaviour
  (*fall through to the model* or *fail*), chosen per source and recorded.
- Any overlay arm needs a **working-detector control**: an otherwise identical run with
  the overlay off, proving the overlay moved something.

### 13.2 Three kinds of substitution, and only two are safe

The single most useful distinction here. They are not variations on a theme:

| kind | example | what substitution means | risk |
|---|---|---|---|
| **exogenous series** | FX, published interest rates, CPI, market returns | pin a path the model would have sampled | **low** — the model already treats these as given |
| **opening state** | balances, cost basis, `fxBasisRate`, lot ledgers | seed, not a path | **low** — it is authoring, just sourced from data |
| **endogenous events** | wages, spending, transfers, conversions | override what the model *decides* | **high** — the run can go internally inconsistent |

Endogenous substitution is where this gets dangerous: replayed spending that the drawdown
logic did not choose can leave the model solvent on paper while the real account was
overdrawn, or vice versa. It is not forbidden, but it should be the last thing built and
the first thing suspected.

**The rule that falls out of the table, and the strongest reason to want this at all:
substitute exogenous, compare endogenous.** Pin the observed FX path and the opening
state, let the model generate wages/spending/tax as it normally does, and diff its output
against what actually happened. That is a **backtest**, and it is the first thing that
would make this model falsifiable. Substitute the endogenous events too and you have
merely built a reconciliation — useful for tax figures, worthless as validation, because
you have replaced the thing you wanted to test.

### 13.3 Where the seams already are

Encouragingly, most of this is a wiring exercise rather than new machinery:

- **FX** — `effectiveExchangeRates.USD_AUD` is already a single choke point every consumer
  reads, and `rates/DEXUSAL-daily.csv` is already a pinned published series with a
  documented carry-forward rule. This is the cheapest possible first overlay.
- **Opening state** — `fxBasisRate` is *exactly* what the ingest tool computes. §10's
  authoring burden ("author the real rate, and if you cannot, leave it null and
  understate") becomes "derive it from history". This is the highest value per unit of
  work in the whole section.
- **Dated events** — the event queue already orders by date then `order`
  ([[event-queue-date-only-ordering]]), so injecting dated observations is a matter of
  choosing an `order` band, not restructuring anything.
- **Provenance** — the journal already carries per-action payloads, so an `observed: true`
  flag on overlaid values costs almost nothing and buys the ability for a report to say
  *this figure is measured, that one is modelled*. Without it a mixed run's output is
  uninterpretable, and someone will quote a modelled number as though it were observed.

### 13.4 Traps this codebase has already paid for

- **The RNG is shared** ([[rng-shared-by-all-stochastic-consumers]]). If an overlay stops
  FX from being *sampled*, every downstream draw shifts and the overlay arm is no longer
  comparable to its control — the difference is contaminated by re-sequencing rather than
  by the data. The overlay must **consume and discard** the draw it replaces, or each
  consumer needs its own stream. This is subtle, silent, and would invalidate every
  comparison made before someone noticed.
- **Granularity is not free.** A transaction file is daily; the engine steps in periods.
  Aggregating dispositions to a period **changes the §988 answer** — each disposition
  carries its own rate, its own holding period and its own \$200 test, none of which
  survive being summed. That argues strongly for computing §988 in the ingest tool and
  overlaying the **result**, not the raw transactions. Overlay at the altitude the answer
  lives at.
- **The historical/projection boundary** is a discontinuity waiting to happen. A run that
  replays to date *T* and projects after it must hand over consistent state at *T*; a
  balance that jumps there is the classic failure. Worth an explicit invariant check.
- **Real data revises.** `rates/README.md` already records that FRED restates history.
  An overlay makes a run's output a function of a file that changes underneath it, so an
  overlaid run needs its sources' versions pinned in the output or it is not reproducible
  — which is the one property [[sim-is-bit-deterministic]] currently guarantees.

### 13.5 Anti-goals

- **Not an ETL framework.** Two or three high-leverage series, hand-fed. The moment it
  grows a plugin architecture it has eaten the project.
- **Not a bookkeeping system.** It reconstructs enough to compute a tax figure and to
  seed a projection. It is not trying to be the source of truth for the accounts.
- **Not a default.** If an overlay ever becomes the normal way to run the model, the
  model has quietly acquired a dependency on private data, and nobody can run the test
  suite. The synthetic path stays first-class.

### 13.6 If it gets built, the order that de-risks it

1. **Opening-state overlay only** — seed `fxBasisRate` from the ingest output. No path,
   no boundary, no RNG interaction. Immediately retires §10's authoring guess.
2. **Published FX overlay**, with the discard-the-draw fix and a working-detector control.
3. **The backtest** — pin FX and opening state, project the known window, diff against
   observed. The first falsifiable thing here, and the deliverable that justifies the rest.
4. **Endogenous event overlay** — only if 3 shows a gap that only real events can close,
   and with the internal-consistency risk stated up front.

---

## 14. Phase 3 as built — the pickup guide

Added 2026-08-14. Phases 1–2 tracked a currency pool as a single blended rate
(`fxBasisRate`). Phase 3 replaces that with a **lot ledger**, fed by observing what each
reducer did to the balances rather than by calling into it from each of the ~20 places
that move them. This section is the build record: read it before touching the code.

### 14.1 What exists, and the one idea it all turns on

> **The observer owns MECHANICS. Callers declare CHARACTER.**

That split is the whole design and everything else follows from it.

**Mechanics** — how many units a pool holds and what USD basis they carry — is a fact
about the balance, and a balance is observable. **Character** — whether a debit is a
*disposition* under `§1.988-2(a)(1)(iii)`, and what share of it is §162/§212 business use
under `§988(e)(3)` — is a fact about *what the money bought*, which a balance delta cannot
possibly reveal and only the caller knows.

Splitting them is what made the ledger safe to land before any emitter was wired.
Mechanics cannot be forgotten, because a new credit path cannot hide from a balance
comparison. Character is opt-in, one action at a time.

| file | role |
|---|---|
| `src/finance/account-rules/currency-lots.js` | `CurrencyLotPool` (both conventions) + `allocateGain`. **Shared with `scripts/lib/section988-ledger.mjs`**, so the engine's ledger inherits the ingest tool's test suite instead of starting at zero coverage. Convention-FREE: it stores units and USD basis, never a rate, because the two callers quote FX in opposite directions. |
| `src/simulation-framework/reducer-observer-registry.js` | generic, domain-free seam. Mirrors `DerivedMetricsRegistry`. |
| `src/simulation-framework/simulation.js` | brackets **reducers** (around the state assignment, before the journal diff) **and handlers**. |
| `src/finance/account-rules/currency-lot-observer.js` | all the §988 logic. |
| `src/scenarios/base-scenario.js` | registers it beside `derivedMetrics`. |

**The declaration**, carried on an action, using the same three axes the ingest tool uses
so a movement is described identically whether projected or reconstructed:

```js
action.section988 = {
  kind: 'DISPOSE' | 'INTERNAL' | 'IGNORE',
  businessFraction,   // §988(e)(3) "to the extent", PER DISPOSITION (G12).
                      //   Falls back to the account's deductibleFraction.
  accountKey,         // which pool disposes. Absent ⇒ every debit in the bracket.
  units,              // GROSS units disposed, when a net delta would hide them.
}
```

**The defaults, and they all lean the same way:**

| observed | declared | ledger does |
|---|---|---|
| balance UP | (none) | acquire a lot at spot — **this is G8** |
| balance UP *and* DOWN | (none) | same-currency transfer: basis CARRIES OVER — **this is G11**, inferred from the shape, no flag needed |
| balance DOWN | (none) | consume lots, carry basis out, **realize NOTHING** |
| balance DOWN | `DISPOSE` | consume lots and emit `SECTION_988_GAIN` |
| either | `IGNORE` | rescale the pool, holding basis:units |

Row three is load-bearing: `§1.988-2(a)(1)(iii)(C)` puts a bare withdrawal on the
**non-recognition** list, so an undeclared debit **understates** §988 rather than inventing
it. That is what makes an unwired emitter a safe state to be in, and it is why the emitters
in §14.4 can be added one at a time.

Two smaller decisions worth not re-litigating:

- **State is authoritative; the observer caches no pools.** `restoreSnapshot`/`rewind` (the
  workbench timeline, the optimizer's MPC seam) and `Simulation`'s self-clone replace state
  wholesale — a cached pool would describe an abandoned world with no symptom until a tax
  figure came out wrong. Rebuilding costs two numbers under pro-rata.
- **`fxLots` reaches state only under FIFO.** Pro-rata is fully described by `fxBasisUsd` +
  `fxBasisRate` and never consults a lot, so publishing hundreds of them per pool would cost
  every run and bury every golden fixture's real diff. First attempt moved 236 golden fields;
  gating it moved 2.

### 14.2 G6 reopened — and the rule that cost

The working directory's `--compare` table said method (FIFO vs pro-rata) was worth a
fraction of a percent, and design 87 leaned on that to make pro-rata the incumbent. That
number was **stale** — pasted from an earlier classification of the source file. Re-running
the identical command gave a spread roughly **forty times larger**, with the
ordinary/capital split moving more than the total.

> **A pasted number is a snapshot of an input that keeps moving.** Re-run before leaning on
> any measured figure in a working-directory README. Same failure mode as §3's stale prose
> build status — and note it is the *stale* half that gets believed, because it reads like a
> settled conclusion.

**Why the study could not settle it anyway, and this is the more useful half.** Over a
pool's whole life the two methods **agree** — both consume 100% of the basis — so method
never changes a lifetime total. It only decides *which disposition* each dollar of basis
attaches to, and therefore which **year**, which **business fraction**, and which
**residency**. It becomes a permanent difference rather than a timing one exactly when tax
treatment varies across dispositions:

1. **The `moveYear`.** §988 source follows the tax home (§6), so method decides how much
   basis is consumed while US-source versus foreign-source — different §904 baskets,
   different FTC. **The historical study is single-residency and structurally blind to this.**
2. **A business fraction that changes mid-plan** (§4's trap: a property stops renting).
   Business share is ordinary deductible; personal loss is disallowed outright.
3. **Bracket effects** across a 40-year plan.
4. **LT/ST on the capital branch**, which only FIFO can answer.

And the pool *shapes* differ: the real history is a few large lots — the **converging**
shape, where the methods agree. A projection with continuous AUD income in and continuous
mortgage/expenses out under a wandering rate is the **diverging** shape. The study measured
the case least likely to separate them.

**What would settle it:** run both conventions across MC rate paths on a plan with a
`moveYear` and compare *dispersion*, not a point estimate — the tiebreak §5 G6 already
names, which has never actually been run. Both conventions are built and selectable, so
this is now a measurement rather than an argument.

### 14.3 Three bugs the build surfaced

Recorded because each was silent, and two were in already-committed code.

1. **Handler-level balance moves escaped the observer.** `FxTransferToHandler` calls
   `replenishSavings` *before* emitting any action, so a top-up credit happened with no
   reducer running. The pool then rebuilt from the current balance and a **stale basis**,
   pricing the topped-up currency at a rate that never applied to it. Fixed by bracketing
   handlers too. **The units invariant cannot catch this class of error** — `readPool` seeds
   units from the balance, so units always reconcile and only *basis* moves. Any check here
   must assert a gain figure, not a drift of zero.
2. **`DISPOSE` was ambiguous when one reducer moves several pools.**
   `IntlTransferApplyReducer` can top its AU pool up *from another AUD pool* and then
   convert out of it; an unnamed `DISPOSE` realized the internal leg too, taxing a
   `(a)(1)(iii)(E)` non-recognition transfer. Hence `accountKey`.
3. **Observation is per bracket, so it sees NET deltas.** A pool credited *and* debited
   inside one reducer nets out, and under pro-rata a net movement is **not** arithmetically
   equivalent to a credit followed by a debit. Hence `units`, stamped by the reducer — which
   is §6's "realize in the reducer, not the handler" restated: the caller that moved the
   money is the only one that knows how much moved.

Also worth knowing: `AccountService.transaction()` is **not** a usable choke point for this.
Reducers must be pure (`README.md`), it mutates in place, it takes `Account` domain objects
rather than the state projection, and it pro-rates across sleeves — which several reducers
must not do. That is why the seam is at the pipeline level instead.

### 14.4 The disposition emitters — items 1–4 BUILT 2026-08-15

Each is a `section988` declaration on an existing action. The ledger already tracked basis
correctly for all of them; until each was declared, its debit was treated as a
non-recognition withdrawal and **understated** §988. Two migrations remain, and neither is
a gap.

1. **`TaxPaymentDebitReducerBase` — BUILT.** Done first because it is the only place
   `§988(e)(3)(B)`'s carve-out (**G12**) actually bites: currency disposed of to pay tax is
   *personal* even where the account is unambiguously income-producing. Declares
   `businessFraction: 0`, plus `units` (the reducer's own `replenishSavings` can credit the
   same pool inside the same bracket — a net movement of exactly zero, on which the
   disposition would otherwise vanish). Stamped in the shared **base**, so the US subclass
   carries it too; a USD pool is functional currency, `isCurrencyLotPool` never tracks it,
   and the declaration is inert there. `StateTaxPaymentDebitReducer` is a separate class on
   the same USD pool and is deliberately left alone.
2. **`ExpenseDebitReducer` — BUILT**, across all four emitting handlers. Character is
   declared by the **handler** (only it knows what the money bought); the **reducer** stamps
   `accountKey`, because `targetKey` is optional and only the reducer's residency fallback
   knows which pool a bare `EXPENSE_DEBIT` lands on.

   | handler | fraction |
   |---|---|
   | `MonthlyExpensesHandler` | 0 — `§1.988-1(a)(9)(ii)` Example 2 is this line verbatim |
   | `ExpenseEventHandler` | the linked property's, else 0. Both debit legs of a part-funded event share one declaration: it is ONE transaction under §988(e)(2)'s per-transaction floor |
   | `HouseRunningCostHandler` | the property's, **debit-weighted** across properties |
   | `RealPropertyRepairTickHandler` | same |

   Two new helpers in `currency-basis.js`: `propertyExpenseBusinessFraction` (which must
   stay identical to `section988BusinessFraction`'s property branch, or one pool splits its
   character on which handler fired) and `blendExpenseBusinessFraction`. The blend matters
   because both property handlers sum several properties into **one** `EXPENSE_DEBIT`, and
   §988(e)(3) is already a "to the extent" fraction — a tick that is 25% rental by cost is
   25% ordinary, not all-or-nothing on whichever property came first.

   This is the item that **measured G7 and dissolved it** — see §5 G7 for the A/B.
3. **AU property purchase and super contributions — BUILT**, and the two go opposite ways
   on the fraction, which is the interesting part.

   `§1.988-1(a)(9)(ii)` **Example 1 is the authority, and it overturns the obvious
   reading.** A purchase price is *capitalized*, not deducted, so there appears to be no
   §162/§212 expense to point at — yet the reg holds that X buying pounds and immediately
   acquiring a pound-denominated bond makes **both** §988 transactions, expressly "because
   expenses properly allocable to such transactions meet the requirements of section 212".
   Acquiring an income-producing asset is inside §988. So a **rental** purchase is ordinary
   and a **home** purchase is personal — `propertyExpenseBusinessFraction` again, which also
   keeps a property's purchase, mortgage and running costs agreeing with each other.

   **Super contributions are declared personal (0), and that is a recorded choice rather
   than an obvious one.** Example 1's facts are a bond held *directly*, where custody and
   advisory costs are the taxpayer's own §212 expenses. A fund interest's expenses are borne
   by the **fund**, and whatever deduction a contribution attracts comes from the retirement
   provisions rather than from §162 or §212 — the two the statute names by number. Note the
   super account is *not* the other half of a same-currency transfer: §5 puts super outside
   this design and `isCurrencyLotPool` excludes `type: 'super'`, so the credit is invisible
   to the ledger and the debit needs the explicit declaration or it reads as a bare
   withdrawal. Both `SuperContributionApplyReducer` and
   `SuperDownsizerContributionApplyReducer` stamp it, and they must agree.
4. **`AuMortgagePaymentApplyReducer` — BUILT.** The legacy scalar-`mortgageBalance` path,
   easy to miss because the loan-account path already works and because an undeclared debit
   is a *valid* non-recognition withdrawal rather than an error. **Two deliberate
   differences from `LoanPaymentHandler`:**
   - It names a fraction where the loan path names none. The loan path falls back to the
     POOL's `deductibleFraction` because its pool is typically an offset, whose §212 status
     is §8 Q1's genuinely open question. This path's pool is the generic AU cash account,
     whose scalar defaults to 0 and would understate — while the expense properly allocable
     to a mortgage payment (the interest) is unambiguously §212 on a rental.
   - **It does not cancel.** §3's identity needs a §988 debt leg, and this path has no
     `bookingFxRate` to supply one, so its currency leg stands alone. That is a property of
     the legacy scalar mortgage, not of the declaration; the fix is to model the mortgage as
     a Loan account.
5. **`AccountService.pushTransfer` (G2) — CLOSED 2026-08-15 as a recorded decision: the
   seam STAYS where it is.** The migration was specified as cleanup; on attempting it the
   reason it cannot move turned out to be structural rather than incidental, which makes it
   a finding worth keeping.

   A `section988` declaration is carried on **one action** and names **one** `accountKey`.
   `pushTransfer` is reached from inside `replenishSavings`, which can convert out of
   *several* source pools during a single draw — so no one declaration can describe the
   span. Worse, `replenishSavings` is called both from reducers and **straight from
   handlers** (`FxTransferToHandler`), and a handler has no action to carry a declaration at
   all: §14.1's own note says the handler bracket sees mechanics only. Moving the seam would
   mean giving the service its own declaration channel — more machinery than the
   coexistence costs.

   The coexistence is safe because the two halves do disjoint jobs: the observer sees an
   *undeclared* debit and treats it as an `(a)(1)(iii)(C)` non-recognition withdrawal
   (carrying basis out, realizing nothing), while `pushTransfer` books the character. **What
   did change is the part that mattered:** both now compute through `allocateGain`, so they
   cannot disagree about where a personal share lands; and `pushTransfer` now *states* its
   §988(e)(3) fraction instead of reading the account's scalar, which is the §8 Q1 defect
   above.
6. **G10's remaining half — BUILT 2026-08-15.** `computeSection988Gain` was carrying its own
   copy of the §988(e) split, and the copy was the whole reason the capital branch existed
   only on the observer path. It is now a thin adapter over `allocateGain`, with two
   parameters the second implementation had folded away as constants: `applyDeMinimis` (off
   on the debt and bond legs, G4) and `personalCharacter`.

   **The character parameter is the substance, and it is NOT uniform** — see §4. Currency
   and a bond in the holder's hands are property, so the personal share is capital;
   the obligor's leg of a mortgage disposes of nothing, so §1222 cannot reach it and the
   personal share stays ordinary. Had this been migrated as written ("each becomes correct
   when migrated"), the mortgage leg would have been quietly recharacterised in the
   taxpayer's favour on no authority.

**Regression coverage** (three new files, 24 tests): `evt-tax-payment-section-988` (item 1,
including an end-to-end AU fiscal-year settle that proves the declaration survives
`pickPayload` and reaches the journal), `evt-expense-section-988` (item 2),
`evt-acquisition-section-988` (items 3–4). Every file pairs its assertions with a
working-detector control, because §988's whole failure mode is a zero that looks like a
correct answer — most usefully the *same* disposition run at both fractions, where the
amount is identical and only the character moves.

**A coverage gap worth knowing:** the reference config's properties carry no running costs
and are not rentals, so the two property handlers **never fire in any golden**, and the
§212 branch of items 2–4 has unit coverage only. No golden fixture moved for any of items
1–4, which is consistent with §10's inertness rule but is not evidence of correctness.

**Before trusting any of it on a real plan:** the OPENING balance is still stamped at spot
without an authored `fxBasisRate` (§10). Everything acquired *during* a run now carries a
real basis (G8), so a live FX path does produce §988 on a plan that authors nothing — but
the opening pool contributes none. §13.6 step 1 — seeding it from the ingest tool's closing
pool — is the single highest-value item left in this design, because the ledger it feeds
finally exists.

### 14.5 G6 settled — the dispersion measurement, and the lever that was inert

Added 2026-08-15. §14.2 named the measurement that would decide the consumption convention
and noted it had never been run: *both conventions across MC rate paths on a plan with a
`moveYear`, comparing dispersion rather than a point estimate*. `scripts/probes/probe-988-
method-dispersion.mjs` is that run. Stochastic FX (`MEAN_REVERTING`) stands in for the
published feed §13 will eventually supply, which is the right substitution here: the
question is about robustness across paths, and a single observed path cannot answer it
however real it is.

**First it found the lever was dead, and that is the more transferable lesson.** Making
the convention a scenario election (`fxBasisMethod`) looked done: the parameter existed,
the toolset projected it into state, and `state.fxBasisMethod` read back correctly at the
end of a run. It was still inert, because `BaseScenario` constructs the observer inside
`buildSim()` while a toolset's `state()` patches are not applied until
`ScenarioLoader.load()` runs **afterwards** — so the observer read `undefined` every time
and silently ran pro-rata. The only visible symptom was that FIFO's `fxLots` never
appeared, and the two arms agreeing to the last decimal place is what gave it away.

> **A config field reaching state is not the same as the code reading it.** The fix is to
> read it lazily, per call, which is also what §14.1's "state is authoritative" already
> required for `restoreSnapshot`. CB-42 pins the unit behaviour and **CB-43 pins the build
> order end to end** — the unit test alone would have passed throughout.

**The result, 40 seeded FX paths, common random numbers, paired by seed.** Two arms were
run: the synthetic default (every disposition personal), and the same plan with the AU
house made an income-producing rental so the §212/ordinary branch fires at all.

| | pro-rata | FIFO | paired Δ |
|---|---|---|---|
| §988 personal **capital gain** | baseline | **+53%** | differs on 40/40 paths |
| §988 **disallowed** personal loss | baseline | **+27%** | differs on 40/40 paths |
| lifetime tax | baseline | −0.03% | sd ≫ mean; **sign flips** across paths |
| after-tax net worth | baseline | +0.003% | sign flips |
| per-arm dispersion (sd) of tax / after-tax NW | — | — | **ratio 0.98 / 1.00** |

Three readings, in order of how much they should change anyone's mind:

1. **Method is not free, and the §14.2 correction was right to reopen it.** The two
   conventions separate on *every* path in the §988 lines themselves. Anyone who reads
   "immaterial" off a lifetime total is reading past a real difference.
2. **FIFO amplifies BOTH sides of the §988(e) asymmetry, and that is structural rather than
   path luck.** Pro-rata blends a pool to one average rate, so each disposition's gain is
   small; FIFO measures against the oldest lot, which is furthest from spot. Since personal
   gains are taxed and personal losses are disallowed outright, amplifying the swings
   throws away more loss than it can ever recover — the sign-stable finding here (+27%
   disallowed on 40/40 paths).
3. **And none of it survives into the money.** Lifetime tax and after-tax net worth differ
   by hundredths of a percent with a sign that flips path to path, and — the actual test
   §14.2 asked for — the two arms' *dispersion* across paths is indistinguishable
   (ratio 0.98 and 1.00). There is no robustness argument for FIFO on a plan of this shape.
   Runtime is also indistinguishable, so FIFO's cost is not the deciding factor either.

**So: pro-rata stays, on the incumbency argument (§5 G6) rather than on a win.** It is
O(1), it is exactly what `fxBasisRate` already implements, and it keeps hundreds of lot
rows out of every golden fixture. FIFO remains a first-class election because the
regulation locks the choice at adoption — a taxpayer who files FIFO needs the model to
file FIFO — not because the model recommends it.

**Two caveats that bound the claim, both worth stating because §14.2's whole point was
that the last study measured the wrong thing:**

- **This is the synthetic default, not a real plan.** It answers a question about the
  engine. A plan with a large, slow-moving offset is closer to the *converging* shape where
  the methods agree anyway; a plan with heavy AUD income and expenses is closer to this one.
- **The §904 basket axis is barely exercised.** Ordinary §988 averaged tens of dollars even
  with the rental on, because every emitter that fires on a household plan *declares*
  `businessFraction: 0` and the account's `deductibleFraction` is only a fallback that
  never gets consulted. §14.2 named the `moveYear`/source split as the strongest separator,
  and this run does not put weight on it. Closing that would need a plan where a §212 pool
  carries real volume across the move.

### 14.6 The cash sleeve of an investment account (#869, 17 Dec 2026)

Until #869, `isCurrencyLotPool` refused any account holding a non-CASH sleeve, so the AUD cash in an AUD brokerage that also held equity or bonds had no ledger. Spending it on a holding realised nothing. This mirrors design 148, which closed the same gap on the Div 775 side, and the two ledgers now share `account-rules/cash-units.js`.

- **Units are cash.** A pool is any non-USD account outside super, loans and property. What its ledger measures is its cash (`cashUnitsOf`): the balance of a plain deposit, or the CASH sleeves of an investment account. Equity and bonds are never units. §5's table and G9 still decide their currency movement, so nothing is double-counted or recharacterised. A brokerage that buys equity keeps its ledger; #866's drop is gone (CL-32 rewritten).
- **A purchase is a disposition.** Cash that leaves while the same account's other sleeves rise in the same move bought them. §1.988-2(a)(2)(ii)(B) treats exchanging currency for property as an exchange at spot, and §1.988-2(a)(1)(i) recognises it. Its expenses meet §212, so it is not a personal transaction (§988(e)(3); §1.988-1(a)(9) Example 1, a pound bond bought with pounds), and the whole amount is ordinary (business fraction 1). The rest of a debit is a bare withdrawal under (a)(1)(iii)(C) and is consumed first (CL-34, CL-36). A sweep to an AUD bank is still (iii)(E) carryover (CL-35). A declared `section988` kind overrides the inference.
- **Revaluation.** `HOLDING_REVALUE` and `HOLDING_RETITLE` rescale, as `IGNORE` does (CL-37).
- **What is watched, and the cost.** Only accounts that hold cash are bracketed (`isWatchedCurrencyLotPool`). They are re-listed at the first reducer of each month and at each period advance, so cash that arrives in an equity-only brokerage is listed within a month, at that day's spot. Only a brokerage, or an account found holding a non-CASH sleeve at a re-list, reads its sleeves (`hasSleeves`, cached by `holdings` identity). A plain deposit reads its balance, as before. Each bracket's buffers are reused, and the date is read once per event. Measured against the tree before, both orders, telemetry off: the study plan +0.8% / −1.0%, the benchmark plan +1.6% / −1.8%, i.e. no change. The same reads were applied to design 148's observer.
- **Not covered: the AUD holding's own USD basis.** The US gain on an AUD share is its AUD gain converted at the sale-date rate (`STOCK_WITHDRAWAL_TAX`). So the currency movement while the money is a share never reaches the US return. It is the US mirror of design 142, and it is a separate gap (#871). The cash leg built here cannot double-count against it.

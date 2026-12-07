# 142 — An AUD cost base for an Australian resident's foreign-currency assets

**Status:** ACCEPTED 8 Dec 2026, Q1–Q4 as recommended (§11). Phases 1–3 are in scope. The owner
will decide phase 4 (TIPS under Div 230) once phases 1–3 are built and measured.
Phase 1 BUILT 8 Dec 2026: brokerage lots only (the s855-45 scope; a retirement wrapper's lots
are never AU CGT lots); compaction blends the rate and never merges a stamped lot with an
unstamped one; the roll is deferred to phase 3 (§4 item 3).
Phase 2 BUILT 8 Dec 2026 (§5): every AU gain on a USD lot or USD asset, the 2027 deferred gain,
Q1's opening rate (`auFxOpeningRate`), and the Q2 check, which found no routing change. T2 was
measured on the base plan (results in the study directory) and T3 shows no slowdown.
Phase 3 BUILT 8 Dec 2026 (§6): the AU result at maturity, the roll as a re-acquisition, and T1
(§7), which confirms one ordinary amount.
Phase 4 ACCEPTED and BUILT 8 Dec 2026 (§6A), Q5–Q8 as recommended; the departure case is #836.
All four phases are built; T4 was measured (study directory).

**Issues:** #805 (no AU forex result when a USD bond matures). The design also covers #790 (the
deferred 2027 gain converted at the sale-date rate) and the redemption half of #806 (a nominal
bond's gain is ordinary income; commit 32a36aeb fixed sales only).

**Related:**
- design 36 §12.2 (the s855-45 step-up, `costBaseByCountry`, `recordResidencyChange`)
- design 57 / design 132 (AU CGT reform: CPI indexation stamped per lot, the 1 July 2027 deemed sale)
- design 62 (the per-country acquisition date and the 12-month discount clock)
- design 87 (§988: the US-side currency basis rate on lots, `fxBasisRate`, and on maturity)
- design 93 §5.0a (a credit is a purchase; `lotVintage` opens the new lot)
- design 105 §8.6 (super's revenue gain on a matured bond)

**Law on disk:** ITAA 1997 compilation 266 (`docs/au-tax/ITAA-1997`): s960-50 (vol 10), s855-45
(vol 9), Div 775 incl. s775-15, s775-45, s775-168 (vol 9), Div 230 incl. s230-20, s230-455
(vol 5), and the Dictionary's "this Act" (vol 10). ITAA 1936 compilation 192
(`docs/au-tax/ITAA-1936`): s26BB (vol 1).

## 1. The problem

An Australian resident who holds a USD asset makes or loses money twice: on the asset's price
in USD, and on the AUD value of the USD it is priced in. The model sees only the first.

Every AU gain on a USD asset is worked out in USD (proceeds less the AU cost base, both in the
account's currency) and converted to AUD **at the sale-date rate**. `us-tax-module-2026.js`
(`STOCK_WITHDRAWAL_TAX`) calls `toAUD(auGain, …)`, and the other USD-asset emitters follow the
same pattern. The cost base is effectively translated at the sale date too, so the currency
movement since acquisition never appears.

What follows from that:

| holding | what Australia taxes | what the model books |
|---|---|---|
| USD equity, sold | capital gain in AUD, incl. the currency movement, discountable after 12 months | the USD gain × sale-date rate; no currency movement |
| USD nominal bond, sold | ordinary income in AUD, incl. the currency movement (#806) | the USD gain × sale-date rate, as ordinary income since #806 |
| USD nominal bond, matured | ordinary income in AUD, incl. the currency movement | **nothing at all** (`bond-maturity-reducer.js` books only §988 and super) |
| USD asset held across 1 July 2027 | deferred gain fixed in AUD at 30 June 2027 | deferred gain converted at the sale-date rate (#790) |

A plan that moves to Australia and holds US assets for decades, which is the case this model
exists for, misses an assessable gain whenever the AUD falls over a holding's life and a loss
whenever it rises. With the FX process on (the default is `MEAN_REVERTING`), that gap is
neither rare nor small.

## 2. What the law says

**Translate each amount first, then compute.** s960-50(1) requires every foreign-currency amount
to be translated into Australian currency "for the purposes of this Act". s960-50(4) sets the
order: "first, translate any amounts that are elements in the calculation of other amounts …
then, calculate the other amounts." For CGT, item 5 of the table in s960-50(6) translates an
amount relevant to Part 3-1 or 3-3 "at the exchange rate applicable at the time of the
transaction or event". So the cost base goes in at the acquisition-date rate and the capital
proceeds at the disposal-date rate, and the difference between them is the AUD gain.

**The step-up is an acquisition.** For an asset held when its owner becomes an Australian
resident, s855-45(2) makes the first element of the cost base its market value at that time,
and s855-45(3) treats the asset as acquired then. The translation date for those lots is
therefore the residency date, not the original purchase.

**The rule reaches s26BB.** The Dictionary's definition of "this Act" (s995-1) includes the
Income Tax Assessment Act 1936, so s960-50 also translates the elements of a s26BB gain. A
nominal bond's gain on disposal or redemption (s26BB(2)) is the AUD proceeds less the AUD cost,
and it is ordinary income.

**Div 775 and the bond.** Ceasing to hold a right to receive foreign currency is forex
realisation event 2 (s775-45). Div 775 disregards a forex result on a traditional security only
in the share-conversion cases of s26BB(4)/(5) (s775-168). Whichever provision carries the
currency leg, an individual's total is the same, one ordinary amount: the AUD proceeds less the
AUD cost. The model books that amount once. Phase 3 confirms in the Act that it is not counted
twice (§7, task T1).

**Which regime governs a TIPS** (phase 4, context only). An individual is outside Div 230 only if
the arrangement ends within 12 months or is not a qualifying security (s230-455(1)(e)). A TIPS
longer than 12 months fails both tests. Div 230 then applies and takes precedence over other
provisions (s230-20). TOFA's commencement rules only matter for arrangements started before 1
July 2010, so no simulated holding needs them.

## 3. The principle

**Each lot carries the AUD rate it was acquired at in Australia's eyes.** That is the
purchase-date rate for a lot bought while AU-resident, and the residency-date rate for a lot
stepped up under s855-45. The rate goes where the indexation base already goes:
`acquisitionPriceLevel` is stamped on the same two occasions (`lotVintage` for a new lot,
`recordResidencyChange` for a step-up), and the rate follows the same path.

**A rate, not an amount.** A rate survives a partial sale unchanged, as design 87's
`fxBasisRate` does: the AUD cost of the consumed slice is the slice's cost base × the lot's
rate. An AUD amount would have to be rescaled at every consumption.

**One change point.** Downstream code already takes the AU gain in the account's currency and
converts it at the sale-date rate. So the lot's rate is folded into the **AU cost base the FIFO
reports**, re-expressed at the sale-date rate:

```
AU basis (account ccy) = costBaseByCountry.AU × (lot AUD rate ÷ sale-date rate)
⇒ toAUD(proceeds − that basis) = proceeds × spot − cost × lot rate      (s960-50(4))
```

Everything downstream (`auGain`, the discount slice, `auTraditionalGain`, the indexed basis,
the 2027 split) then carries the currency movement with no change to its own arithmetic. The
currency leg takes the character of the gain it sits in: discountable capital for equity,
ordinary for a nominal bond. That is what s960-50 produces.

## 4. Phase 1 — stamp the rate

**Field.** `auFxBasisRate` on a lot: AUD per unit of the account's currency (the
`effectiveExchangeRates.USD_AUD` convention, AUD per USD), at the AU acquisition. It exists only
on a lot in a non-AUD BROKERAGE account (`auFxStampRate`, `src/finance/holdings/au-fx-basis.js`). Serializer, schema registry and `Holding` round-trip it like
`fxBasisRate`.

**When it is stamped.**
1. **New lot while an owner is AU-resident.** `lotVintage(state, account)` gains the rate, and
   every site that opens a lot from a vintage copies it next to `acquisitionPriceLevel`. That
   is about 25 sites (bond ladder, forward ladder, rebalance, harvest, corporate actions,
   reinvested earnings, `distributeHoldingsCredit`). Inventory them by grepping for the
   `acquisitionPriceLevel` writes, not by memory.
2. **Step-up on becoming resident.** `recordResidencyChange` stamps the residency-date rate on
   every lot it steps up, in the same `map` that sets `costBaseByCountry.AU`. It is not stamped
   when the lot was already stepped up.
3. **Roll at maturity: not in phase 1.** The roll carries `costBasis` (and so the AU base)
   across, so it must carry the rate with it; re-stamping the rate alone would drop the
   currency movement on the old rung. Phase 3 books the AU gain at maturity and resets the
   AU base to par and the rate to that day's spot, together. A redemption to cash drops the
   rate (a cash sleeve has no per-lot AU basis; #835).

**When it is not stamped:** an AUD account (the rate would be 1), a lot acquired while no owner
is AU-resident (it gets the step-up rate later), and an AU-resident plan's opening lots, whose
acquisition rate is unknown (Q1).

**No effect yet.** Phase 1 only stamps; it changes no tax. It ships with an invariant test:
after a run, every lot in a non-AUD account that has an AU cost base has a rate.

## 5. Phase 2 — every AU gain on a foreign-currency lot measured in AUD

**`consumeHoldings`.** For each consumed lot with an `auFxBasisRate`, the AU slice of
`realizedBasisByCountry`, `realizedIndexedBasisByCountry`, the discountable tally and the
traditional-security tally (#806) use `cb × (lotRate ÷ spot)` in place of `cb`. Spot is read
once per call from state, the same way the §988 path reads it. A lot with no rate keeps today's
figure exactly.

**Nothing else in the holdings path changes.** The emitters (`us-brokerage-classes`,
`au-brokerage-classes`, `account-service` drawdown, rebalance, harvest) and the tax modules
already take their AU fields from those tallies and convert at spot.

**Non-holding USD assets** (US real property, company equity, collectibles) keep a single
AU cost base rather than lots. Each takes an asset-level `auFxBasisRate`, stamped at purchase
or step-up and applied the same way in its own sale path (Q3).

**#790 in passing.** The design 132 deemed sale fixes the deferred gain in AUD at 30 June 2027.
As built, the deemed reacquisition is also a translation event in a foreign-currency account:
the lot's (or stake's or collectible's) rate becomes that day's, and its pre-2027 base is
re-expressed at that rate (base × old rate ÷ 2027 rate). The deferred gain (value − pre-2027
base) × 2027 rate is then exactly value × 2027 rate − base × old rate, and the sale translates
it like every other AU figure, so the AUD booked is the AUD fixed on the day. A dwelling keeps
a record rather than a rebase (design 132 §7.2), so its record stores that day's `fxRate` and
the sale re-expresses the deemed value from it. The post-2027 gain carries the currency
movement after 30 June 2027.

**As built, two edges.** A plan that starts AU-resident records `auFxOpeningRate` (Q1), which
stands in for any lot or asset with no rate of its own. A sale that supplies its own
`costBasis` in the action (the bare-event API) names no lots, so it has no acquisition rate
and is not translated.

**FTC and the Art. 22(2) removal set** (Q2). The currency leg is something the US does not tax,
because a USD asset has no USD currency movement. Phase 2 keeps today's routing: the leg rides
inside `auGain` / `auTraditionalGain` and goes wherever they go. Checked against the text on
disk (docs/us-tax):

- *US side.* Treaty Art. 22(1)(a) and (4) give the credit "in accordance with … the law of the
  United States". Reg. §1.904-6(a) allocates a foreign tax to categories under §1.861-20. The
  disposition is a US recognition event too, so AU tax on the larger AU gain follows the
  corresponding US item's category. The currency leg is not a base difference: §1.861-20(d)(2)
  (iii)(B) says an item is one "only if" it results from one of five listed receipts (§101,
  §102, §118, §1032, §721), and a currency movement on a disposal is none of them. So
  §904(d)(2)(H)(i) does not move it to general. The model apportions the whole staged AU
  liability across the baskets by the year's US gross income in each (design 52 §4.4), which
  puts this tax with the capital gains it came from. **No change.**
- *AU side.* Art. 22(2) credits US tax on US-source income against "Australian tax payable in
  respect of the income", and caps it at that tax. The currency leg raises the AU tax on the
  same disposal and leaves the US tax unchanged, so the credit can only gain room under the cap.
  **No change.**

## 6. Phase 3 — book the AU result when a USD bond matures

`bond-maturity-reducer.js` gets an AU leg beside the §988 leg, measured from the same
pre-redemption holding and the same `spot`:

- For each matured **nominal** BOND lot in a non-AUD account whose owner is AU-resident:
  `auTraditionalGain = par − costBaseByCountry.AU × (lotRate ÷ spot)`, signed. This is the
  s26BB(2) gain or s70B loss in the account's currency; the tax module converts it at spot.
- It is emitted as a new `AU_TRADITIONAL_SECURITY_REDEMPTION` action, booked by the AU tax
  module to AU ordinary income, per person when `state.people` exists. It is routed the same
  way the #806 sale path routes `auTraditionalGain`, so a sale and a redemption of the same bond
  cannot be taxed differently.
- A rung that ROLLS is redeemed for Australia too: the same entry, then the rolled lot's
  `costBaseByCountry.AU` resets to par and its rate to that day's spot. Phase 1 leaves both
  carried, so they move together here.
- A TIPS rung is left out until phase 4. Super is left out because design 105 §8.6 already
  books its revenue gain in AUD from an AUD account.
- The US side is unchanged (design 87 §G9: no US event at par redemption beyond §988).

**Tests:** a matured rung with the AUD up, down and flat; a lot with a non-par cost (s26BB
without any currency movement); a non-resident owner gets no AU entry; FX pinned gives only the
non-par gain.

**As built** (`src/finance/tax/au/au-bond-redemption.js`). Three points go beyond the plan
above:

- *The 2027 deferred gain.* A lot that carries the deemed-sale base also yields its deferred
  gain on the action, as `consumeHoldings` does on a sale, so a sale and a redemption still
  agree.
- *The rolled lot.* It also takes today's AU indexation level and AU acquisition date, and it
  drops the realised pre-2027 base, so that base is not booked a second time.
- *The Art. 22(2) removal set.* The amount is NOT put in it. The sale path adds its slice when
  the US taxes the gain as US-source; at a par redemption the model has the US tax nothing
  beyond §988 (design 87 §G9), and `SECTION_988_GAIN` books that separately. So there is no US
  tax on this amount for Australia to credit, and adding it would only distort the FITO
  apportionment.

The action is `AU_TRADITIONAL_SECURITY_REDEMPTION`, booked by the US tax module (the bond sits
in a USD account) through the same owner attribution as the sale slice.

## 6A. Phase 4 — a TIPS under Div 230

**The law, read on disk.**
- *Div 230 reaches an individual's TIPS.* s230-455(1) keeps an individual out of Div 230 only
  if (e)(i) the arrangement is to end within 12 months of when *you* start to have it, or
  (e)(ii) it is not a "qualifying security". s159GP(1) ITAA 1936 defines a qualifying security
  as one with (c) a term over 1 year at issue and (d) an "eligible return". s159GP(3) says
  there is an eligible return when, at issue, it is reasonably likely that the security, being
  "capital indexed or for any other reason", will pay more than its issue price, other than
  periodic interest. A TIPS principal is capital indexed. The 1.5 % test in (e) applies only
  "where the precise amount of the eligible return is able to be ascertained at the time of
  issue", which an indexed return is not. So a TIPS with more than 12 months to run when you
  buy it is in Div 230, and s230-20 puts Div 230 ahead of CGT.
- *Method.* For an individual holding a qualifying security, s230-100(4) switches off the
  "particular gain" accrual rules ((3), (3A)). What remains is the overall gain, which is
  sufficiently certain at the start (s230-105). s230-115(5) has a CPI-linked amount assume
  that the rate of change "current at that time" continues, and s230-115(8) has the certainty
  test run in the bond's own currency. s230-190 re-estimates when cash flows become known and
  differ. Taken together, each year accrues that year's actual inflation uplift (in USD) as
  ordinary income.
- *The end.* When the bond matures or is sold, s230-435 makes a balancing adjustment. Its
  s230-445 method statement nets everything received against everything provided, together
  with the amounts already assessed. Each amount is in AUD (s960-50), so the currency
  movement over the life lands in the balancing adjustment, as ordinary income or a deduction.
- *Residence.* s230-485 apportions the change year (accruals) or deems a fair-value disposal
  and reacquisition (realisation). s230-490 deems a fair-value disposal on leaving Australia.

**What the model does today** for an AU resident's TIPS in a USD brokerage:
1. Each year's inflation uplift (`BOND_ACCRETION_APPLY` → `BOND_COUPON_TAX`) is booked as AU
   ordinary income at spot. That is already the s230-115(5) accrual.
2. The uplift raises the lot's US `costBasis` but not `costBaseByCountry.AU`. For a lot stepped
   up on arrival, the uplift Australia has already taxed stays outside its AU base, so a sale
   taxes it a second time as a capital gain. For a lot with no AU key, the uplift enters the AU
   base at the lot's old rate rather than at the rate it was assessed at.
3. A sale is CGT, with the 50 % discount. Div 230 allows no discount.
4. Maturity books nothing (phase 3 left TIPS out).

**Proposal.** A lot is a *Div 230 lot* when it accretes (inflation-linked; see Q7 for zero
coupons), it sits in an AU resident's foreign-currency brokerage, and it has more than 12
months from its AU start to maturity (Q6).
1. *Accretion raises the AU base.* The uplift is added to the AU base, and the lot's rate is
   blended with spot, weighted by AU base (`blendedAuFxRate`, as for a top-up). The lot's AUD
   base is then what was paid in AUD plus what has already been assessed in AUD.
2. *Balancing adjustment at disposal.* A sale or a maturity books AUD proceeds less AUD base,
   signed, as AU ordinary income (s230-15 / s230-445), with no discount and no indexation. A sale
   routes it through the traditional-security slice (#806). A maturity routes it through
   `AU_TRADITIONAL_SECURITY_REDEMPTION`, whose measure becomes par (the indexed principal) less
   AUD base. The 2027 deemed sale (s112-155) does not reach the lot: a Div 230 gain is not a
   capital gain.
3. *A roll* is a balancing adjustment plus a fresh acquisition, as phase 3 does for a nominal
   bond.
4. *Arrival* (Q5): the s855-45 step-up (market value at the move-date rate) stands as the lot's
   Div 230 starting point.

**Out of scope.**
- Super: design 105 §8.6 books the fund's revenue gain. Whether a fund under 100 million AUD is
  itself in Div 230 is a separate question.
- Retirement wrappers.
- A TIPS in an AUD account (the model holds none).
- Departure (Q8).

**Tests.**
- Accretion moves the AU base and blends the rate.
- A maturity with the AUD up, down and flat books exactly the currency movement on the
  principal and the uplift, with nothing taxed twice.
- A sale books ordinary income with no discount.
- A roll.
- A TIPS bought with 12 months or less to run keeps today's treatment.
- A non-resident books nothing.

**T4.** Measure on plan (40), which holds only TIPS: one path, then n = 20, paired against
phase 3. Results go in the study directory.

**As built.**
- The AU base follows the accretion on *every* accreting lot Australia has assessed, whatever
  its term. Only the character at disposal turns on the 12-month test: ordinary under Div 230,
  or CGT for a short TIPS (Q6). An assessed uplift must never be taxed again.
- The predicates (`isDiv230Bond`, `isAuOrdinaryBond`) and the accretion leg (`auAccretionLeg`)
  live in `au-fx-basis.js`.
- The accretion leg rides on the same `HoldingTransactAction` as the value and index-ratio
  steps, so a replay cannot apply one without the other.
- The 2027 deemed sale skips a Div 230 lot.
- Perf: about +0.5 % on plan (40), the cost of the new AU events at each TIPS maturity. No
  phase 4 function appears in the profile's top list.

## 7. Tasks inside the phases

- **T1 (phase 3).** Read Div 775's interaction provisions on disk (s775-65 "only one forex
  realisation event", and the general rule against counting an amount twice) and record why one
  ordinary amount is right for a traditional security. If the Act splits it, the split does
  not change an individual's total, but the reasoning belongs here.
  **Done.** The Act does split it, and the total is unchanged:
  - s775-65 is narrower than its heading suggests. Its tables pair events on options and
    similar instruments, not a traditional security, so it does not decide this.
  - The rule that does is s775-15(4), "No double taxation": a forex realisation gain that would
    be assessable under s775-15 *and another provision of this Act* is included only under
    s775-15. s775-30(4) is the matching rule for losses. "This Act" takes in ITAA 1936
    (s995-1), so it reaches s26BB / s70B.
  - So at maturity the currency part of the AUD gain is assessed under Div 775 (forex
    realisation event 2, s775-45). The rest (a non-par cost) is assessed under s26BB.
    s775-168 would disregard the forex part only for the s26BB(4)/(5) and s70B(2B)/(2C)
    conversion cases, which the model does not hold.
  - Both parts are ordinary income, or deductions when negative. Nothing in the text discounts
    or quarantines either part for an individual (the s775-15(2) private or domestic exception
    does not reach an investment). So booking their sum once, as AU ordinary income, gives the
    individual the right total.
- **T2 (phase 2).** Measure on the base plan with FX on, one path and then a small MC (n = 20):
  the lifetime AU tax delta, split into equity, bond sales and the 2027 deferred gain. Results go
  in the study directory, not here.
- **T3 (phase 1).** Perf: one multiply per consumed lot. Confirm with
  `scripts/lab/perf-path.mjs --ab` that the run is not slower.

## 8. Byte identity

- **US-only and AU-only plans:** byte-identical. No lot is stamped: a US-only plan has no AU
  resident, and an AU-only plan has AUD accounts.
- **Cross-border plans with FX pinned:** gains unchanged, because lot rate = spot, so the factor
  is exactly 1 (applied only when the two differ). State gains the stamped field, so their
  golden fixtures move by that field alone.
- **Cross-border plans with FX on:** AU tax changes. This is the intended effect, measured by T2.
  Old study results move, and that is accepted.
- **Saved states** without the field read as "no rate", which is today's behaviour.

## 9. Not doing

- **Div 775 on USD cash** held by an AU resident (forex realisation event 1 when USD is converted
  to AUD) is the AU mirror of design 87's §988 pools. It is a separate, real gap, filed as #835
  and not built here.
- **The s26BB measure for a stepped-up bond.** s26BB measures from cost; the model measures from
  the s855-45 stepped-up base, a simplification already noted on #806. This design keeps it, and
  the rate follows the stepped-up base.
- **Authored historical rates for opening lots** (Q1, option b) can come later as an editor
  field, like design 87's seeded `BasisRate` column.

## 10. Phases

| phase | scope | changes tax? |
|---|---|---|
| 1 | stamp `auFxBasisRate` (vintage, step-up, roll); serializer; invariant test | no |
| 2 | `consumeHoldings` AU basis at the lot's rate; non-holding assets; #790; FTC routing check (Q2); T2 | yes |
| 3 | AU leg at maturity for nominal bonds; T1 | yes |
| 4 | TIPS under Div 230 (§6A): AU base follows accretion; balancing adjustment at sale and maturity; T4 | yes |

## 11. Questions

- **Q1. Opening lots of a plan that starts AU-resident.** Their acquisition rate is unknown.
  (a) Stamp the plan's start-date rate: no currency movement before the start, which is today's
  behaviour for that history. (b) Let the author enter a rate per lot. **Decided (a)**, with (b) as a later editor field.
- **Q2. FTC routing of the currency leg.** **Decided:** keep today's routing (the leg rides inside
  `auGain`), verify it against the treaty and §904 on disk during phase 2, and change it only if
  the text says to. **Verified, no change (§5).**
- **Q3. Non-holding USD assets** (US property, company stake, collectibles). **Decided:** in
  phase 2, so every AU gain on a USD asset follows one rule.
- **Q4. #790.** **Decided:** fold it into phase 2. It uses the same rate machinery, and fixing
  it separately would mean building that machinery twice.
- **Q5. A TIPS held when the owner arrives.** (a) The s855-45 step-up (market value at the
  move-date rate) is the Div 230 starting point. This mirrors s230-490 on departure and the
  fair-value rule s230-485(4) gives the realisation method, and it keeps currency movement from
  before residence out of Australian tax. (b) Original cost at the purchase rate, so the
  balancing adjustment at maturity also takes in currency movement from before arrival.
  s230-485(6) apportions only the change year and does not settle the point. **Decided (a).**
- **Q6. A TIPS bought with 12 months or less to run** is outside Div 230 (s230-455(1)(e)(i)).
  Which regime then applies (s26BB excludes a security with an eligible return; Div 16E) has
  not been read on disk. (a) Keep today's treatment (CGT) and note it. (b) Read Div 16E and
  model it. **Decided (a).** The model's ladders buy rungs of more than a year, so this case
  is rare.
- **Q7. Zero-coupon and deep-discount nominal bonds** are also qualifying securities whenever
  the discount exceeds 1.5 % a year, and the model accretes their OID through the same
  `BOND_ACCRETION` path. (a) Include them: the same mechanism, at no extra cost. (b) TIPS only.
  **Decided (a).**
- **Q8. Departure.** s230-490 deems a fair-value disposal when an owner leaves Australia. The
  model has no CGT event I1 on departure for any asset either. (a) Leave both out of this design
  and file one issue for departure events. (b) Build the Div 230 one here. **Decided (a):**
  #836 (Div 230), beside #777 (CGT event I1), under #831.

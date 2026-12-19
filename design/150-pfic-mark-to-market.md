# Design 150 — §1296 mark-to-market for a US person's AU-domiciled funds (#844)

**Status:** ACCEPTED 18 Dec 2026. The owner took every recommendation in §9: Q1 yes, Q2 (a), Q3 (a), Q4 as stated, Q5 file separately (#882), Q6 yes. All three phases BUILT (§10–§12).
The §1296(l) follow-up (#882) is in §14. The owner accepted Q7–Q10 as recommended on 19 Dec 2026.
**Closes:** #844. **Builds on:** #780 phase 1 (the load-time advisory, `src/scenarios/pfic-advisory.js`), design 115 §13 (the PFIC chain and the look-through assumption), design 149 (a lot's USD basis, `fxBasisRate`), design 142 (the AU cost base, which this must not touch), design 146 (the NRA-spouse return share).

## 1. The defect

An Australian-domiciled ETF or managed fund held by a US person is, in most cases, stock in a passive foreign investment company. Under the §1296 election the US taxes its rise in value **every year as ordinary income**. It also taxes the gain on sale as ordinary income, and allows a fall in value as an ordinary deduction, but only up to the income already included. The model taxes it like any other share: nothing until sale, then US capital-gain rates. That understates US tax in three ways:

- **Character.** Ordinary rates instead of 0/15/20%.
- **Timing.** Tax every year instead of deferred to sale.
- **Gold.** A PFIC gold fund's gain is ordinary, not the 28% collectible rate `isGold` gives it today.

#780 phase 1 only warns about this. This design models the §1296 path.

## 2. The law (on disk)

Every citation is in `docs/us-tax/`. Five files were fetched for this design and are listed in `SOURCES.md`: Regs §1.1296-1, §1.1296-2, §1.1291-1 and §1.1411-10, and Code §985.

**The annual mark.** §1296(a)(1): if the FMV at the close of the year exceeds the adjusted basis, the holder "shall include in gross income … an amount equal to the amount of such excess". (a)(2): if basis exceeds FMV, a deduction of "the lesser of (A) the amount of such excess, or (B) the unreversed inclusions with respect to such stock".

**Basis.** §1296(b)(1): the adjusted basis "(A) shall be increased by the amount included … and (B) shall be decreased by the amount allowed as a deduction".

**Unreversed inclusions.** §1296(d): prior years' inclusions less prior years' deductions.

**Character.** §1296(c)(1)(A): the inclusion "and any gain on the sale or other disposition … shall be treated as ordinary income". (c)(1)(B): the deduction, and a sale loss "to the extent that the amount of such loss does not exceed the unreversed inclusions", are ordinary losses, "allowable in computing adjusted gross income". Reg. §1.1296-1(c)(4)(ii): a sale loss beyond the unreversed inclusions follows "the rules generally applicable to losses". Its Example 5 makes that excess a long-term capital loss after more than a year.

**Per lot.** Reg. §1.1296-1(c)(5) applies the rules lot by lot under §1.1012-1. In Example 6, one lot includes \$300 while another, with no unreversed inclusions, may deduct nothing.

**Source.** §1296(c)(2): the inclusion and the deduction are sourced "in the same manner as if such amount were gain or loss … from the sale of stock in the passive foreign investment company". Reg. §1.1296-1(c)(6) repeats this.

**Marketable stock.** §1296(e)(1)(A)(ii) and Reg. §1.1296-2(c)(1)(ii) cover a foreign exchange "regulated or supervised by a governmental authority" with rules that ensure enforcement and promote active trading (for example, an ASX listing). §1.1296-2(d) covers an unlisted fund redeemable at NAV that meets eight conditions: more than 100 holders, a minimum investment of \$10,000 or less, weekly published prices, audited statements, regulation as an investment company, no senior securities, and 90% passive income and assets.

**The election.** §1296(k) and Reg. §1.1296-1(b)(2)–(3), (h): the election belongs to one person ("will not apply to a transferee"), covers one corporation and every lot of it the person holds then or later, and lasts until revoked or until the stock stops being marketable.

**§1291 stands aside.** §1291(d)(1): "Except as provided in section 1296(j), this section also shall not apply if an election under section 1296(k) is in effect". §1296(j) and Reg. §1.1296-1(i) apply §1291 to the first election year's mark when the fund was already a PFIC earlier in the holding period.

**Inheritance.** §1296(i) and Reg. §1.1296-1(d)(4): "notwithstanding section 1014", the heir's basis is "the adjusted basis of such stock in the hands of the decedent immediately before his death (or, if lesser, the basis … under section 1014)". The 2010 note to §1296 restores (i) as if the 2001 repeal had never been enacted.

**Arriving in the US.** §1296(l) and Reg. §1.1296-1(d)(5): a person who becomes a US person treats the basis, "solely for purposes of this section", as the greater of FMV and adjusted basis on the first day of that year. Its example keeps the §1001 basis separate.

**Currency.** §985(a): "all determinations under this subtitle shall be made in the taxpayer's functional currency", which §985(b)(1)(A) makes the dollar for an individual. Neither §1296 nor its regulations name a currency for FMV or basis, so both are measured in dollars. The basis is the lot's design 149 USD basis. The FMV is the AUD value at the 31 December spot rate.

**Distributions.** §1(h)(11)(C)(iii)(I): a qualified foreign corporation excludes "any foreign corporation which for the taxable year … or the preceding taxable year, is a passive foreign investment company". So a PFIC's dividends are never qualified.

**Net investment income.** Reg. §1.1411-10(c)(2)(ii): §1296(a)(1) inclusions and (a)(2) deductions "are taken into account in determining net gain attributable to the disposition of property" for §1411.

**Basket.** §904(d)(2)(B)(i): passive income is income "of a kind which would be foreign personal holding company income (as defined in section 954(c))", and §954(c)(1)(B) includes gain from the sale of stock. A foreign-source inclusion or gain is therefore passive.

## 3. What the model has

- **Securities record no vehicle.** `SECURITY_FIELDS` (`holdings/security.js`) has `country`, `currency` and `isGold`, but nothing that says whether the US sees a share in an operating company, a look-through trust or a PFIC (design 115 §13.2). `instrumentOf` merges a lot's inline fields under its security, so a security field can also be given inline on a lot.
- **A lot's US basis is `costBasis ÷ fxBasisRate` dollars** (design 149). `consumeHoldings` re-expresses it at today's rate, `usMul = usSpot ÷ fxBasisRate`, and tallies it into `realizedBasisByCountry.US` and the US term buckets. Every realising path reads that tally: the drawdown, both brokerage sale reducers, the rebalancer's `_sellTax`, the harvester's `usHarvestView`, and corporate actions. The AU base is separate: `costBaseByCountry.AU` and `auFxBasisRate`.
- **Year-end hooks.** `hedge-year-end.js` runs at 31 Dec, order 0.5. It is scheduled only when a security declares a hedge ratio, so other plans keep their exact event queue. Harvests run at order 50, CGT event I1 at 80, instalments at 90 and the tax settle at 100. I1 is measured by an event and booked by the tax module, and an `*_APPLY` action restamps the lots. That pattern fits here.
- **The §988 loss route.** `SECTION_988_GAIN` books an ordinary loss into its own accumulator, which enters `computeTax` as an unrelated deduction apportioned across the baskets. Lowering `usOrdinaryIncomeYTD` instead would break the §904 partition (design 86 G5b).
- **The return share.** Design 146's `usReturnShare` scales every US year-to-date field an action books by the share owned by people on the return. A new tax action gets it for free.
- **Sourcing a sale.** For an AU resident, `AU_STOCK_WITHDRAWAL_TAX` puts the US-measured gain in the passive basket (#873). It is never in the Art. 22(2) removal set (`isAuDomiciledDisposal`). Design 83 G10 carries the AU realised CGT rate forward for the §865(g)(2) test.

## 4. Decisions proposed

**D1 — a US tax vehicle per security.** A new security field `usTaxVehicle`:
- `DIRECT` means a share in an operating company, or a trust the US looks through. It is taxed as today: capital, or collectible when `isGold`.
- `PFIC_MTM` means a PFIC under a §1296 election.
- An absent field means undeclared. It is taxed as today, and the #780 advisory still fires (D10).
- `PFIC_QEF` and `PFIC_1291` are reserved. `makeSecurity` rejects them with a message that names this design.

It belongs on the security because the election is per corporation (Reg. §1.1296-1(b)(3)), and one fund can sit in more than one account. It is not inferred from `country`: an AU operating company is not a PFIC, and whether a fund is a corporation at all depends on the product (design 115 §13.1, link 1). A lot with no security can carry the field inline, under the `instrumentOf` rule.

Two assumptions come with `PFIC_MTM`, and the help topic states both:
- every US person who holds it has had the election in force for their whole holding period, so §1296(j) never applies;
- the security is marketable: ASX-listed (§1.1296-2(c)), or an unlisted fund meeting §1.1296-2(d).

**D2 — whose lots.** The mark applies to a PFIC_MTM lot in a taxable brokerage account with at least one owner who is a US person that year: a US citizen, or anyone US-resident. Super is out of scope (§8). An NRA spouse's share needs no new code. The whole lot is marked, and design 146's wrapper books only the share on the return, for the inclusion and for the later sale alike. Both use the same whole-lot basis, so the two stay consistent.

**D3 — the US adjusted basis is kept in `fxBasisRate`, and the unreversed inclusions in a new field.** Design 149 stores a lot's US basis as `costBasis ÷ fxBasisRate`. The rate is in practice "units of `costBasis` per US-basis dollar". Design 149 stamps it at a market rate, and §1296(b) moves it: after a mark, the US basis is the new `fxBasisRate = costBasis ÷ newUsBasisUsd`. Every reader of the US basis then sees the adjusted basis with no change: `consumeHoldings`, `_sellTax`, the harvester and corporate actions.

The new lot field `usPficUnreversed` (USD, ≥ 0) holds the §1296(d) running sum. It is read only to limit a deduction and to split a sale loss. It is split pro rata on a partial sale, like `costBasis`, and summed on a blend or merge. A new purchase brings none.

`costBasis`, `costBaseByCountry.AU` and `auFxBasisRate` are not touched, so the AU base does not move (the issue's test).

The alternative was a USD adjustment field added to the US basis wherever it is read. It was rejected because every reader would need the addition, which is design 149 phase 2's emitter sweep again. The cost of D3 is that a PFIC lot's `fxBasisRate` no longer shows a market rate. Its only non-PFIC meaning that differs is G9's §988 principal leg, which reads BOND lots only, and a PFIC lot is never a BOND.

A lot with `costBasis ≤ 0` cannot carry a rate. It is skipped with a warning rather than marked.

**D4 — the annual mark.** A `PFIC_MTM_YEAR_END` event runs on 31 December at **order 70**:
- after the year-end growth (order 0), the hedge stamp (0.5) and the harvests (50);
- before I1 (80), the instalments (90) and the settle (100).

It is scheduled only when a security declares `PFIC_MTM`, as hedge-year-end is. Under design 127's monthly cadence it is still annual, because the election marks at the close of the taxable year.

For each lot D2 reaches:
- `fmvUsd = marketValue ÷ spot` and `basisUsd = costBasis ÷ (fxBasisRate ?? openingRate)`. A USD account has spot 1;
- if `fmvUsd > basisUsd`, the **inclusion** is `fmvUsd − basisUsd`, and it is added to unreversed;
- otherwise the **deduction** is `min(basisUsd − fmvUsd, usPficUnreversed)`, and it is subtracted from unreversed;
- the new US basis is `basisUsd ± amount`, and the rate is re-set from it.

The event emits one `PFIC_MTM_INCLUSION` per account (signed USD, `currency: 'USD'`, the account's `stateKey`, so ownership resolves), then one `PFIC_MTM_APPLY` that restamps the lots. That is I1's split between measuring and applying.

**D5 — booking the mark (US module).**
- **Inclusion:** `usOrdinaryIncomeYTD` and `usNetInvestmentIncomeYTD` (§1.1411-10(c)(2)(ii)), plus a reporting tag `usPficInclusionYTD` for Form 8621 Part IV line 10c.
- **Deduction:** its own accumulator, `usPficDeductionYTD`, entered as an above-the-line unrelated deduction, as the §988 loss is. NII is reduced too.
- **Source (Q3): US source, always.** §1296(c)(2) sources the inclusion as a sale. For a citizen with an AU tax home, §865(g)(2) allows foreign source only if foreign tax of at least 10% "is actually paid … with respect to that gain". Australia taxes no unrealised rise, so that test always fails for an inclusion. A US-resident owner gets US source by §865(a) directly. So there is no §904 basket entry and no FITO removal-set entry: Australia levies nothing on it, and Art. 22(2) would exclude it anyway. Sourcing the deduction pro rata through the unrelated-deduction route is the same simplification the §988 loss already makes.
- **The AU module books nothing.**

**D6 — the sale.** `consumeHoldings` splits each PFIC_MTM lot's US result, reading its vehicle through the `securities` option it already takes:
- **a gain** is all ordinary (§1296(c)(1)(A));
- **a loss** is ordinary up to the lot's share of `usPficUnreversed`, and the rest is capital with the lot's usual term (§1.1296-1(c)(4), Example 5).

The ordinary part comes out of the US term tally and is returned as a signed `usPficOrdinary`. The emitters pass it as `usPficOrdinaryGain` on `STOCK_WITHDRAWAL_TAX`, `AU_STOCK_WITHDRAWAL_TAX` and `COLLECTIBLE_SALE_TAX`. Each booking subtracts it from the capital gain it characterises and books it as ordinary income, or as a deduction through the D5 route.

The sale keeps the source path it has today: for an AU resident, the US gain enters the passive basket (`foreignPassiveIncomeYTD`) without the capital-gain rate patch, under the existing G10 §865(g)(2) gate. A PFIC_MTM lot with `isGold` is not a collectible for the US, because it is stock. On the AU side it keeps `isGold`.

D149's lesson applies: declare `usPficOrdinaryGain` in each toolset manifest, or `pickPayload` drops it. Extend the action-payload static scan to check that every emitter that spreads a `consumeHoldings` result passes the field.

**D7 — distributions.** A PFIC_MTM security's dividends are never qualified (§1(h)(11)(C)(iii)(I)), whatever `qualifiedDividends` says. §1291 does not apply to them (§1291(d)(1)), so they are ordinary §301 dividends. The AU side is unchanged.

**D8 — the harvester skips PFIC_MTM lots.** Each 31 December the mark realises the year's movement as ordinary income anyway, so a gain harvest has no capital gain to harvest. A loss harvest would only bring forward a capital loss beyond the unreversed inclusions, and the mark comes 20 orders later. The rebalancer and drawdown sell PFIC lots normally under D6.

**D9 — inheritance.** For a PFIC_MTM lot inherited from a decedent who was a US person, the heir's US basis is the decedent's adjusted basis, or the §1014 FMV if that is lower (§1296(i)). It is written through D3's rate, and `usPficUnreversed` is reset to 0, because the election and its inclusions are the decedent's (§1.1296-1(b)(2)). The heir is assumed to elect from the start (D1), so the first year-end marks the lot from that basis. A decedent who was not a US person had no election, so §1014 applies as today.

**D10 — the advisory narrows.** `pficExposureWarnings` warns only for an account that holds a lot whose security has no declared `usTaxVehicle`. It names those securities. A plan that declares every AU fund gets no warning, and an undeclared one still does.

## 5. A worked example

A US citizen buys AU fund units for A\$10,000 at 1.50 AUD/USD. The US basis is \$6,667 (`fxBasisRate` 1.50). The AU base is A\$10,000.

| 31 Dec | value | spot | FMV \$ | basis \$ before | booked | basis \$ after | unreversed | `fxBasisRate` |
|---|---|---|---|---|---|---|---|---|
| Y1 | A\$11,000 | 1.40 | 7,857 | 6,667 | +1,190 ordinary | 7,857 | 1,190 | 1.273 |
| Y2 | A\$10,500 | 1.60 | 6,563 | 7,857 | −1,190 deduction (capped; excess 1,294) | 6,667 | 0 | 1.500 |

It is sold mid-Y3 for A\$12,000 at 1.45. The amount realised is \$8,276, the gain is \$1,609, and all of it is ordinary.

The three years book +1,190 − 1,190 + 1,609 = **\$1,609 ordinary**, which is the dollar gain over the whole holding. Today the model books A\$2,000 ÷ 1.45 = \$1,379 of long-term capital gain in Y3. Australia's gain is A\$2,000, before the discount, both before and after this design.

## 6. Engine cost

- **The mark** is one event per year, only in plans that declare a PFIC_MTM security. Every other plan has an unchanged queue and no new state key.
- **The sale split** in `consumeHoldings` reads one security per lot. It is gated on a state flag the loader sets when any security declares `PFIC_MTM`, so other plans pay one null check per disposal.

Design 139's rule applies: run `scripts/lab/perf-path.mjs --ab` in both orders before committing each phase.

**Goldens.** None holds a PFIC_MTM security, so all should stay byte-identical. Plan (40)'s `auStockAccount` is empty all run, so it cannot move. A new golden fixture holding one AU fund lot covers the mark, a sale and a death.

## 7. Phasing

1. **Vehicle, mark and booking.** D1, D3, D4, D5 and D7. The security editor gets a `usTaxVehicle` select, and the holding editor gets `usPficUnreversed` beside the existing `fxBasisRate`. The advisory narrows (D10). The issue's test: a PFIC_MTM lot books an annual ordinary inclusion equal to its USD rise, its US basis rises by the same amount, and its AU base does not. Sales still book capital at this point, but from the adjusted basis, so the totals are already right.
2. **The sale split** (D6) through every emitter, the manifests, the static scan, and the harvester skip (D8).
3. **Inheritance (D9) and the return.** Form 8621 Part IV lines in the tax worksheet export, help topics (`help/nodes/security.md` and a PFIC concept topic), and the new golden.

## 8. What this does not do

- **§1291 (no election) and QEF.** The values are reserved (D1). §1291 needs each gain spread over the holding period and an interest charge. Build it only if a plan needs it.
- **§1296(j), the first election year.** This design assumes the election has always been in force (D1).
- **§1296(l), a non-citizen arriving.** The "solely for this section" basis differs from the §1001 basis, and one rate cannot hold both. See Q5.
- **Indirect ownership.** A PFIC held inside super reaches the member through §1298(a)(3) and the grantor-trust rules (design 115 §3.2). Super is not a brokerage, and it stays out.
- **Per-product classification.** The model does not decide whether a product is a corporation. The author declares it (D1, Q6).
- **The FTC timing mismatch.** It is real, and the model will show it. An AU-resident citizen's inclusions are US-source with no foreign tax (D5). At sale, Australia taxes the whole AU gain while the US gain is only the last part-year's movement, so most of the AU tax banks as a §904(c) carryforward. This is the known cost of §1296 for an Australian resident, not a modelling error, and the help topic should say so.

## 9. Questions for the owner

- **Q1 (D1) — the field.** A security-level `usTaxVehicle` with `DIRECT` and `PFIC_MTM` now, `PFIC_QEF` and `PFIC_1291` reserved and rejected, and absent meaning undeclared? Recommended yes.
- **Q2 (D3) — where the adjusted basis lives.** (a) Re-set `fxBasisRate` after each mark, with a separate `usPficUnreversed` used only as the loss limit, or (b) a USD adjustment field that every US-basis reader adds. Recommended (a): no emitter sweep, at the cost of a PFIC lot's rate not being a market rate.
- **Q3 (D5) — source of the inclusion.** (a) Always US-source, because §865(g)(2) fails when no foreign tax is paid on an unrealised rise, or (b) the sale's source path, which puts an AU resident's inclusion in the passive basket. Recommended (a). It follows the text, and it produces the real carryforward build-up described in §8.
- **Q4 — opening lots.** An authored `fxBasisRate` means the lot's US adjusted basis at the plan start (the last 31 December FMV if it was already being marked), and an authored `usPficUnreversed` its running sum, defaulting to 0. With neither, design 149's opening rate applies, so the first mark measures from cost. Recommended as stated.
- **Q5 — §1296(l).** File it as its own issue for a non-citizen who becomes a US person while holding a PFIC, or fold it in here? Recommended: file it. No plan the owner uses has such a person.
- **Q6 — gold.** Leave the per-product question of whether an AU gold ETF is a corporation to the author's declaration (D1), and research a product only when a plan holds one? Recommended yes. That answers the issue's point 4 by making the choice declarable, not by deciding it.

## 10. Phase 1 as built (18 Dec 2026)

**The module: `src/finance/tax/us/pfic-mtm.js`.**
- `markPficLot` marks one lot: FMV at the 31 December spot rate, US basis `costBasis ÷ (fxBasisRate ?? opening)`, the inclusion or the capped deduction, then the rate re-set and `usPficUnreversed` updated.
- `measurePficAccount` marks an account. The handler and the apply reducer both call it on the same state, so they cannot disagree.
- `PficMtmYearEndHandler` emits one `PFIC_MTM_INCLUSION` per account (USD: `inclusion`, `deduction` and their `net`), then one `PFIC_MTM_APPLY`.
- `isUsPerson` means a US citizen (the person record's default) or anyone US-resident.

**Booking: a dedicated reducer, not a US-module function.** `PficMtmBookReducer` books the action through design 146's `reduceOnUsReturn`. A US-module reducer function would have added a `DynamicTaxReducer` to every US plan's graph. The bookings are as D5 says:
- the inclusion goes to `usOrdinaryIncomeYTD`, `usNetInvestmentIncomeYTD` and the tag `usPficInclusionYTD`;
- the deduction goes to `usPficDeductionYTD`, which `computeTax` takes off AGI and adds to the unrelated deductions beside the §988 loss;
- both fields reset with the year (`US_YTD_FIELDS`);
- the return shows a zero-effect inclusion line and a deduction line.

**States.** A conforming state reads the `net` through a new `OPTIONAL_STATE_INCOME_ROUTING` entry. The state toolset adds that reducer only in a plan that declares a PFIC.

**Wiring.** The US_TAX toolset adds the series (order 70) and both reducers only when `declaresPficMtm(context.securities)`. The classes are registered in the serializer, and `src/index.js` is regenerated.

**The lot field.**
- `usPficUnreversed` is written only when present, so no golden gains the key.
- It is scaled on a FIFO partial, `resize` and a spin-off parent, and summed on compaction, where it is a mergeable field and not part of the key.
- The spin-off child takes none of it, because it is stock in another corporation.

**The security field.** `usTaxVehicle` is in `SECURITY_FIELDS`. `makeSecurity` refuses `PFIC_1291` and `PFIC_QEF` by name. The value is read from the security only: lots pass through `Holding`, which would drop an inline field. Where D1 allowed it inline on a lot, phase 1 does not support that.

**Editors.**
- The security form has a "US tax" section with the vehicle select.
- A lot whose security is PFIC_MTM shows "US basis rate" (`fxBasisRate`) and "Unreversed (USD)" (Q4). No other lot shows either.

**The advisory (D10)** is silent for an AU brokerage whose every non-cash lot names a declared security. Otherwise it names the undeclared securities. An account with no lots still warns.

**D7 needed no code.** The model taxes every dividend at ordinary rates, because it has no qualified-dividend rate. A PFIC's dividends are therefore already non-qualified.

**Not marked, with a warning (filed):**
- **a PFIC BOND lot (#883)**: G9 reads a BOND's `fxBasisRate` as its §988 principal rate;
- **a PFIC lot in a USD account (#884)**: `usBaseMul` reads no rate there;
- **a lot with no positive cost basis**: no rate can carry its basis;
- **any lot in a plan with the design 149 measure off.**

**Tests.**
- `tests/unit/evt-pfic-mtm.test.mjs` has 12 tests: §5's worked example, the cap, the sale from the adjusted basis, the account gates, handler and apply, booking and AGI, the vehicle field, the per-share sum, toolset gating, and a full International Retirement run in which an AU fund lot is marked.
- `pfic-advisory.test.mjs` PFIC-4 covers the advisory.
- `tests/viz/editors/pfic-lot-fields.test.mjs` covers the lot fields.
- All 8,975 unit tests (goldens included, all byte-identical) and all 2,041 viz tests pass. The help gate is clean.

**Perf.** The benchmark plan was run with `perf-path --ab` from two scratchpad worktrees, 4 rounds each way. The new tree read +1.0% in one order and +0.5% in the other, and the fastest runs were within 3 ms of each other. That is within the location noise the probe is known for. The plan holds no PFIC, so its only new work is a null check per partial lot.

## 11. Phase 2 as built (18 Dec 2026)

**The split is in `consumeHoldings`.** For each PFIC_MTM lot it takes the lot's US term gain, in the account's currency:
- a gain is all ordinary;
- a loss is ordinary up to the lot's share of `usPficUnreversed`, converted at the sale's spot.

The ordinary part comes out of that term's US tally, leaving the capital remainder in the lot's own term. It is returned signed, as `usPficOrdinary`, or as `collectibleUsPficOrdinary` for a gold lot. Each key is written only when non-zero. The lot test is a named read of the security, as in the hot loops of design 137. Bond and cash lots are left out, as the mark leaves them out (#883).

**Emitters.** Each emitter spreads `...pficOrdinaryFields(r)` beside `deferredGainFields(r)`, on every STOCK_WITHDRAWAL_TAX, AU_STOCK_WITHDRAWAL_TAX and COLLECTIBLE_SALE_TAX literal that consumes lots. There are four: the US and AU sale reducers, the drawdown, and the rebalancer. A spread keeps the key off every plan with no PFIC, so every golden is byte-identical.
- `disposal-tax-payload-parity.test.mjs` now requires the spread, by callee name, on every lot-consuming emitter. A mutation check showed that it fails when one is removed.
- The gold-slice actions also fire when the only result is a covered PFIC loss, which before had no floored gain and no signed capital to trigger them.

**Bookings.**
- `characterizeCapitalGain` returns the signed terms as they are whenever `usPficOrdinaryGain` is present. `gain` still holds the ordinary part, so `taxableGain − short` would have booked it back as long-term gain.
- The US STOCK_WITHDRAWAL_TAX and COLLECTIBLE_SALE_TAX bookings, and the AU module's US side of AU_STOCK_WITHDRAWAL_TAX, pass the USD figure to `bookPficSaleOrdinary`. A gain becomes ordinary income with the `usPficInclusionYTD` tag; a loss becomes the D5 deduction. Both count for NIIT.
- For an AU resident, the part keeps the disposal's existing source path. It goes into the passive basket total without the capital-gain rate patch. On the US-source branch, a gain also joins `usSourceOrdinaryUsdYTD`, since the capital remainder is in the removal set as well.
- The two return lines now say "mark and sale".

**Unchanged:**
- `gain` still carries the whole floored US gain, so the state routing, which taxes both parts alike, and the Form 8949 proceeds and basis read what they did. The ordinary part is reported on Form 8621 Part IV (§12), not Form 4797: the instructions put lines 13c and 14b on the "other income" line.

**Not done:**
- **A gold PFIC lot's capital remainder** stays on the collectible action. That remainder is never more than zero, so the only effect is that a loss beyond the unreversed inclusions nets in the 28% group, not the long-term group. D6 says such a lot is not a collectible for the US. Fixing it means splitting the collectible proceeds and basis per lot. That is left until someone holds a gold fund as a PFIC.

**D8.** Both harvesters skip PFIC_MTM lots before measuring them.

**Tests.**
- `evt-pfic-mtm.test.mjs` PFIC-13 to PFIC-19 cover: §5's sale (all ordinary, with a direct share beside it staying capital); the capped loss and its half-lot share; the characterisation rule; the three bookings and the deduction; the AU resident's basket; the harvester skip, which a mutation check confirms fails without the skip; and a full run that sells a marked lot. In that run the journal keeps `usPficOrdinaryGain`, the US books it as ordinary, and Australia still measures its gain from the unmarked cost.
- All 8,983 unit tests (goldens byte-identical) and 2,043 viz tests pass. The help gate is clean.
- **Perf:** on the benchmark plan, two scratchpad worktrees with 4 rounds each way gave −0.5% and +0.4%. That is noise.

## 12. Phase 3 as built (18 Dec 2026)

**D9: inheritance.** An inherited brokerage's single lot named no security, so §1296(i) had nothing to act on. Two optional fields were added to an inherited asset, and also to a promoted inherited record's inheritance metadata:
- `inheritedSecurityId` is the security the lot is in. It is set before the lot is unitised, so promotion keeps it and does not name the market's synthetic security. Without it the lot is exactly as before.
- `deceasedUsAdjustedBasis` (USD) is the decedent's adjusted basis immediately before death. Giving it says the election was in force at death. `inheritPficLot` then caps the heir's US basis at it when it is below the §1014 basis (§1296(i); Reg. §1.1296-1(d)(4)). In a foreign-currency account the cap is written through D3's rate; in a USD account, through `costBasis`.
- The lot carries no unreversed inclusions.
- Both fields are written only when set, on the record, on the funding descriptor and on INHERIT_APPLY, where they are declared. So no plan without them changes.
- The bequest editor's asset rows gained the two inputs.

**Form 8621 Part IV.**
- Each mark now carries `lines`: lines 10a, 10b and 11 and the amounts booked, per security, in USD.
- Each PFIC disposal carries `usPficCapitalLoss` (line 14c) beside its ordinary part, through the same `pficOrdinaryFields` spread.
- The registry collects a US year's marks and PFIC sales. The US document adds a "Form 8621 Part IV" with one section per PFIC for lines 10a–12. Sales use the instructions' multiple-dispositions form: net ordinary gains on 13c, net ordinary losses on 14b, net other losses on 14c.
- **Limits:**
  - Sales are summed across PFICs, because a disposal does not record which fund each lot was in; a filing splits them.
  - The figures are the household's, before design 146's return share.
  - Form 8949 keeps the PFIC lots inside the account's row, and column (g) reconciles the ordinary part, uncoded.

**Help.** There is a new concept topic, `help/concepts/pfic.md`. It explains the election, the cost of the FTC timing (§8), how to declare a fund and an inheritance, and what is not modelled. The security node's field text has been there since phase 1.

**Golden.** `pfic-mark-to-market` (2026 to January 2028) holds:
- a fund declared PFIC_MTM beside a direct share;
- two marks, including the fund's reinvested-dividend lots;
- a March 2027 sale that takes half of each lot.

The fixture shows the fund lots' rates and unreversed sums, the share unmarked, and no AU base written. PFIC_MTM_INCLUSION and PFIC_MTM_APPLY moved into the coverage manifest's COVERED. The golden also surfaced an untyped `usPficInclusionYTD`, a phase 1 gap: it and `usPficDeductionYTD` are now in the state schema.

**Tests.**
- PFIC-20 to PFIC-22 cover: §1296(i) in both currencies; the INHERIT reducer with and without the new fields; and both years' Form 8621 from a real run's journal, where line 13c equals the sale's ordinary part at the sale's rate.
- All 8,990 unit tests pass (every earlier golden byte-identical), as do 2,043 viz tests. The help gate is clean.
- **Perf:** −0.2% and +1.0% across the two orders, the rounds overlapping. That is within the probe's known location noise.

## 13. Bond funds and USD accounts as built (19 Dec 2026, #883 and #884)

**#883: a PFIC bond fund is stock.** The issue offered two choices: a separate USD field beside G9's rate, or no G9 leg for a bond fund. The law settles it. A PFIC is a foreign corporation (§1297(a)), so a bond fund's share is stock. §988(c)(4) and Reg. §1.988-1(a)(2)(i) reach only "a bond, debenture, note, certificate or other evidence of indebtedness". A share has no §988 principal leg. The first choice would also count the currency move twice, once inside the §1296 dollar FMV and again as §988 on principal.
- `us-fx-basis.js` gains `isUsPficLot` and `isUsDebtLot`. They read the security the way `instrumentFieldOf` does, and live there because `pfic-mtm.js` imports `holding-utils.js`, which imports `us-fx-basis.js`.
- `takesUsFxRate`, `usBaseMul` and `blendedUsFxRate` take the registry. A BOND lot then takes the §1001 rate if it is a PFIC. With no registry they behave as before.
- `consumeHoldings` passes its `securities` to them, and tallies no G9 principal for a PFIC bond fund. `_isPficLot` no longer excludes BOND, so the D6 split reaches it. `section988ForRedemption` returns nothing for one.
- `addValue`, `distributeHoldingsCredit`, `compactLots`, `creditPurchase` and `_compactSeasonedLots` take `securities`, so a PFIC bond fund blends and merges by basis (harmonic), not by principal. `usFxStamp` carries `state.securities` beside the rate. Every `lotVintage` and stamp caller therefore passes it with no per-site change. Corporate actions pass `ctx.securities`.
- The mark no longer skips BOND lots. It still skips CASH.
- The lot editor shows a PFIC bond fund's cost basis and the two PFIC fields.

**#884: a PFIC lot in a USD account.** The US basis there is `costBaseByCountry.US ?? costBasis`, already in dollars. `_markUsdLot` moves that figure: `costBaseByCountry.US` where a corporate action wrote one, and otherwise `costBasis`. Before it moves `costBasis`, the measure applies `pinAuBeforeUsAdjustment`, the §1091 helper, so an AU-resident owner's AU base stays put. Every reader then sees the adjusted basis unchanged. A USD account needs no design 149 measure, so the "measure off" skip now applies to foreign-currency accounts only.

The issue's other options were a rate path for USD accounts, or pinning without the existing helper. Both were rejected. The first would add a rate where every reader already takes `costBasis` as the US basis. The second already exists as the helper.

**Tests.** PFIC-4 now expects both kinds of lot to be marked, and a CASH lot not to be. PFIC-23 to PFIC-27 cover:
- the predicates, and the mark on a bond fund;
- a bond fund's sale with no §988 leg, while a plain bond keeps its leg;
- the basis-weighted blend and merge;
- the USD mark: the pin, a US-resident owner, a deduction, and a corporate-action US base;
- a USD sale, ordinary from the adjusted basis, with the AU gain from cost.

## 14. §1296(l): a non-citizen who becomes a US person (#882), ACCEPTED 19 Dec 2026

### 14.1 The law

Reg. §1.1296-1(d)(5)(i), on disk: if an individual "becomes a United States person", then "solely for purposes of this section" the adjusted basis of section 1296 stock owned on the first day of that taxable year "shall be treated as being the greater of its fair market value or its adjusted basis on such first day". §1296(l) says the same.

The regulation's example sets out the two bases:
- bought for \$50, worth \$100 on 1 January of the arrival year, and \$110 on 31 December;
- the mark is measured from \$100, so \$10 is included. The §1296 basis becomes \$110, and the basis "for all other tax purposes" becomes \$60;
- the lot is sold for \$120. §1001 uses \$60, so the gain is \$60. The (c)(2) character test uses \$110, so \$10 is ordinary and the remaining \$50 is long-term capital.

So the two bases differ by a constant: the step-up on arrival. Every (d)(1) adjustment after that moves both bases by the same amount.

### 14.2 Decisions proposed

**D11 — the second basis is a step-up field, and `fxBasisRate` keeps the §1001 basis.** A new lot field, `usPficStepUp` (USD, ≥ 0), holds the §1296(l) excess. Then:
- the §1001 basis is `costBasis ÷ fxBasisRate` as today (in a USD account, `costBaseByCountry.US ?? costBasis`). It includes the (d)(1) adjustments;
- the §1296 basis is that figure plus `usPficStepUp`.

Only two places read the §1296 basis: the mark and the sale's ordinary split. Every §1001 reader stays as it is and is already right: the tally in `consumeHoldings`, `_sellTax`, corporate actions and Form 8949.

The alternative was to keep the §1296 basis in the rate and subtract the step-up. It was rejected because every §1001 reader would then need the subtraction, which is design 149 phase 2's emitter sweep again.

**D12 — the mark.**
- `basis1296 = basisUsd + usPficStepUp`.
- The inclusion or the capped deduction is measured against `basis1296`, exactly as D4 does.
- The §1001 basis moves by the same amount, through the rate (or `costBasis` in a USD account), so the step-up does not change.
- Form 8621 line 10b reports `basis1296`.

Check against the example: the §1001 basis is 50, the step-up 50, and the FMV 110. The inclusion is 10, and the §1001 basis becomes 60. ✓

**D13 — the sale.** The US tally already holds the §1001 gain `g`. For a PFIC lot, the split in `consumeHoldings` first takes off the lot's share of the step-up, at the sale's spot rate, exactly as it scales `usPficUnreversed`:
- `g1296 = g − stepUpShare`;
- the ordinary part is `g1296` if it is a gain, otherwise `−min(−g1296, unreversedShare)` (D6, unchanged);
- the rest of `g` stays capital, with the lot's term.

Check against the example: `g` is 60 and the step-up 50, so `g1296` is 10. That gives 10 ordinary and 50 capital. ✓

When `g1296` is a loss but `g` is a gain, the result is an ordinary loss capped at the unreversed inclusions, plus a larger capital gain (Q9).

**D14 — the trigger.** It follows design 146's pattern: the US_TAX toolset reads the resolved residency moves at compile time. It writes a state record, `usPficArrivals: { startingResidency, timeline, people }`, where `people` lists the non-citizens. The record is written only when a security declares PFIC_MTM, a person is not a US citizen, and some move goes to the US. Every other plan gains no key.

The existing 31 December PFIC event (order 70) gains a second step, run before the mark. For each PFIC lot in an account that has no US-person owner today but has an owner who becomes US-resident in the coming calendar year:
- `usPficStepUp += max(0, fmvUsd − (basisUsd + usPficStepUp))`, using the 31 December value and spot rate as the 1 January FMV.

This adds to any existing step-up rather than replacing it. A person who leaves and comes back "becomes a United States person" again, and the greater-of rule then applies to the §1296 basis they already have.

It is emitted as its own action, `PFIC_ARRIVAL_BASIS_APPLY`. The action has no tax effect. It lists the accounts and, per security, the FMV, the basis and the step-up, so the journal shows where the basis came from.

**Arrival in the plan's first calendar year.** There is no earlier 31 December, so no stamp can be made. The lot editor gets a "§1296(l) step-up (USD)" input beside the Q4 fields. The loader warns when a PFIC lot is held by a non-citizen who arrives in the first year and has no step-up given.

**D15 — carrying the field.** It is carried exactly as `usPficUnreversed` is (§10):
- scaled on a FIFO partial, `resize` and a spin-off parent;
- summed on compaction, as a mergeable field;
- written only when present.

None goes to a spin-off child, a new purchase, or an inherited lot. An inherited lot's basis is D9's §1296(i) cap, so the arrival step-up does not apply to it.

**D16 — joint accounts.** The mark is whole-lot (D2), so the stamp applies only when an account goes from no US-person owner to at least one. A non-citizen who arrives as co-owner of a lot that a citizen already marks gets no step-up on their share. That share's §1001 basis also already includes marks that were never on their return. This is a gap in D2 that existed before this design. It is not fixed here, and the help topic should say so.

### 14.3 Cost

- **The sale split:** one more field read on a PFIC lot only.
- **The year-end event:** one record check. The event already exists only in PFIC plans.
- **Goldens:** none holds a non-citizen who arrives with a PFIC, so all should stay byte-identical.
- **Perf:** an A/B in both orders before committing (design 139).

### 14.4 Test (from the issue)

A non-citizen holds a PFIC_MTM lot whose value is above its cost and moves to the US:
- the arrival year's inclusion is measured from the 1 January FMV;
- the arrival year's §1001 basis is the cost plus that inclusion;
- a later sale's capital part is measured from the original cost.

The regulation's example becomes a unit test, figure for figure. A full run with a move row covers the trigger.

### 14.5 Questions for the owner

- **Q7 (D11) — where the second basis lives.** A USD `usPficStepUp` field, with `fxBasisRate` kept as the §1001 basis? Recommended yes. Only the mark and the split read it.
- **Q8 (D14) — the trigger.** The compile-time arrival record, stamped at the year-end before the arrival year, plus an authored value and a warning for an arrival in the first year? Recommended yes.
- **Q9 (D13) — a §1296 loss beside a §1001 gain.** Book the ordinary loss, capped at the unreversed inclusions, and capital for the rest? The regulation's example shows only a gain. This reading applies (c)(2) and (c)(4) to the §1296 figure, as the example does, and treats everything else as §1001 character. Recommended yes.
- **Q10 (D16) — joint accounts.** Accept the co-owner gap and document it? Recommended yes. Fixing it means per-owner bases on a lot, which no plan needs today.

### 14.6 As built (19 Dec 2026)

**The field.** `usPficStepUp` is carried exactly as `usPficUnreversed` is: by `Holding`, on a FIFO partial, by `resize`, on a spin-off parent (never the child), and summed on compaction, where it is mergeable and not a key. It is typed USD in the state schema and written only when present, so no golden gains the key.

**The mark.** `markPficLot` and the USD path measure against `basisUsd + usPficStepUp`, and move only the §1001 basis. `basisUsd` in the Form 8621 lines is now the §1296 basis.

**The sale.** The split in `consumeHoldings` takes the lot's share of the step-up, at the sale's spot, off `g` before the D6 test. That is one more field read, on a PFIC lot only.

**The trigger.**
- `usPficArrivalsRecord` (in `pfic-mtm.js`) builds `usPficArrivals: { startingResidency, timeline }` in US_TAX's state. A non-citizen is a US person exactly while the household lives in the US, so the record does not need to name people. At run time the owners are tested with `hasUsPersonOwner`.
- `PficMtmYearEndHandler` now reads the event's `date`. With the record present, it first measures `measurePficArrival(state, key, year + 1)` on each account and emits `PFIC_ARRIVAL_BASIS_APPLY { accounts, year, lines }` (declared in the manifest), which `PficArrivalApplyReducer` writes.
- With no record, the handler is exactly as before.

**First-year arrivals.** `pficArrivalWarnings` in `pfic-advisory.js` warns, at load, for each PFIC lot in an account no citizen owns, when the household starts outside the US, moves there in the plan's first calendar year, and the lot has no `usPficStepUp` given. The lot editor shows "§1296(l) step-up (USD)" beside the Q4 fields.

**Help.** `concepts/pfic.md` replaces its "not modelled" line with the arrival rule and the D16 gap.

**Tests.**
- PFIC-28 to PFIC-34 cover:
  - the regulation's example figure for figure, in a USD account and in an AUD one;
  - Q9's mixed case;
  - the arrival gates: no arrival that year, a citizen owner, value below basis, a second arrival, and the record's conditions;
  - the handler and its reducer;
  - the field carriers;
  - the loader warning;
  - a full run in which a non-citizen household moves to the US in July 2027, and the 31 December 2026 restamp records the step-up on the fund's lots without moving either base. That test was later replaced by the golden in §16.
- The viz test covers the editor input.
- All 9,002 unit tests (every golden byte-identical) and 2,044 viz tests pass. The help gate is clean.
- The golden coverage manifest waives `PFIC_ARRIVAL_BASIS_APPLY` as a known gap: `pfic-mark-to-market` holds a citizen. A variant with a non-citizen household moving to the US would clear it.
- **Perf:** on the benchmark plan, two scratchpad worktrees with 4 rounds each way gave −0.5% and +0.7%, with the rounds overlapping. That is noise. Both trees ran 10,824 events and 66,843 reducer runs.

## 15. A gold PFIC lot's capital remainder, as built (19 Dec 2026)

This closes §11's "Not done". D6 says a PFIC_MTM lot with `isGold` is stock, not a collectible: §1(h)(5)(A) reaches a collectible as §408(m) defines it, and a share in a foreign corporation is not one. Before §14 the gap was small. A gold PFIC lot's capital remainder could only be a loss, and that loss netted in the 28% group. With a §1296(l) step-up the remainder can be a gain, and it was being taxed at 28%.

The lot stays on the gold action, because its proceeds, its basis and the AU side all belong there. Only the US character moves:
- `consumeHoldings` tallies a gold PFIC lot's **long-term** capital remainder as `collectibleUsPficLongTermCapital`. The short-term part needs nothing, because the booking already treats a gold action's short slice as ordinary short-term gain.
- `pficOrdinaryFields(r, { collectible: true })` carries it as `usPficLongTermCapital`. It is declared on COLLECTIBLE_SALE_TAX. Every gold emitter already spreads the helper, so no emitter changed.
- The US booking takes it out of `usCollectibleGainsYTD` and adds it to `usCapitalGainsYTD`.
- The Schedule D 28% worksheet now reads each collectible row's own `usCollectibleGainsYTD` delta (`collectibleGain` on the sale record), rather than `gain − shortTerm`. The two are equal for every row without a PFIC lot. Form 8949 still codes the whole gold row C.

**Form 8621 line 14c (a fix to §14).** The instructions on disk define line 14c as the line 13c loss, measured from the §1296 basis, beyond the unreversed inclusions. The tally was the lot's capital remainder, which equals that only without a step-up. With a step-up a positive remainder would have printed as a negative loss. Per lot it is now `g1296 − ord` when `g1296 < 0`, and otherwise 0. Without a step-up this is the same figure as before.

**Tests.**
- PFIC-35: a gold PFIC lot sold beside a bullion lot. The fund's step-up gain books as long-term, the bullion stays 28%, and a plain gold sale is unchanged.
- PFIC-36: line 14c with and without a step-up.
- TWE-44: Schedule D line 18 for such a row, with the 1040 tie checked.
- All 9,005 unit tests (every golden byte-identical) and 2,044 viz tests pass. The help gate is clean.
- **Perf:** −1.0% and +0.7% across the two orders, with identical work counts. That is noise.

## 16. The arrival golden, and the phase 3 golden's missing sale (19 Dec 2026)

**`pfic-arrival-step-up`** replaces PFIC-34 and takes `PFIC_ARRIVAL_BASIS_APPLY` out of the golden KNOWN_GAPS. In it, a household of non-citizens, AU-resident in 2026, moves to the US on 1 January 2027 and defers I1. The golden pins:
- the 31 December 2026 step-up on the lots held that day. The 2027 reinvested-dividend lots were bought after arrival, and they have none;
- the 2027 mark, measured from the step-up;
- a March 2028 sale. Its US result splits into the §1296 ordinary part and a long-term capital part from the original cost, and the AU gain is measured from the AU cost base.

It runs in about 90 ms, the same as the unit test it replaces.

It is also the first golden in which a household makes the s104-165 election on leaving Australia, and it exposed a gap in design 143's `pinElected`. That function wrote an elector's AU base (`costBaseByCountry.AU = costBasis`) but no `auFxBasisRate`. Design 142 requires the rate on every non-cash lot with an AU base in a foreign-currency account, and the golden invariant in `au-fx-basis.test.mjs` failed on six USD lots.
- The FIFO had been reading such a lot at the plan's `auFxOpeningRate` (`auBaseMul`'s fallback). `AuCgtI1ApplyReducer` now writes that same rate beside the pinned base, in a non-AUD account, on a non-cash lot that has none, so nothing is re-measured.
- EVT-I1-27 checks the stamp, the kept rate, cash, an AUD account, and that a sale realises the same AU basis either way.
- Without the election the golden would lose its purpose: the fund leaves the AU account before the 2028 sale.

**The phase 3 golden never sold.** `pfic-mark-to-market` added its March 2027 sale by pushing a OneOffEvent onto `cfg.events` in `mutateCfg`. The loader rebuilds `cfg.events` from the toolsets, so the event was dropped, and the fixture §12 describes never held the sale. A golden spec now takes a `schedule` list (`{ date, type, data }`), which `runGolden` queues after load, as the unit tests do with `sim.schedule`.

The sale price, A\$110,000, had been sized for the authored lots. The scenario scales the account down to about A\$68,000, so that price would have emptied it. It is now A\$35,000:
- FIFO sells the 2019 share in full and about half the fund lot;
- the fund lot's remainder keeps its share of the unreversed sum, scaled with its basis (52.5% of each).

That golden's fixture was regolded, and the diff was read before it was accepted.

**Coverage.**
- `AU_STOCK_WITHDRAWAL_APPLY` and `AU_STOCK_WITHDRAWAL_TAX` move from KNOWN_GAPS to COVERED, as does `PFIC_ARRIVAL_BASIS_APPLY`.
- All 9,009 unit tests and 2,044 viz tests pass. Every other golden is byte-identical.
- **Perf:** −0.9% and +0.5%, which is noise.

# Design 149 — The USD basis of a US person's foreign-currency lots (#871)

**Status:** ACCEPTED 17 Dec 2026. The owner took every recommendation in §8: Q1 (b), Q2 yes, Q3 yes, Q4 phase 4. Phase 1 BUILT (§9), phase 2 BUILT (§10), phase 3 BUILT (§11), phase 4 BUILT (§12). Company stakes BUILT with #875 (§12).
**Closes:** #871. **Builds on:** design 87 (the §988 currency ledger; G9's `fxBasisRate` on foreign bonds; §14.6, the #869 cash sleeve), design 142 (the same gap on the AU side: the per-lot AUD rate `auFxBasisRate` and its multiplier inside `consumeHoldings`), design 146 (the NRA spouse wrapper).

## 1. The defect

A US person who holds an AUD share in an AUD brokerage is taxed by the United States on a gain measured in AUD and then converted at the **sale-date** rate. `STOCK_WITHDRAWAL_TAX` (`us-tax-module-2026.js`) converts the AUD gain with `toUSD(nativeChar.short / long, disposalCcy, state)`, and every other path that sells a non-USD lot does the same. The effect is to re-mark the share's USD basis to the sale date. Any movement in AUD/USD while the money was invested in the share never reaches the US return.

The size of the error grows with the holding period. A share bought when the Australian dollar was strong and sold after it weakened shows the US a gain that the US person did not make in dollars, or hides a loss that they did make. For a long-held AU portfolio the currency leg can be as large as the price leg. In the Fed's H10 series the model replays (`usd-aud-h10-monthly.js`), the AUD price of a US dollar roughly halved from 2001 to 2008, and rose by more than a third from 2011 to 2015.

Two neighbours already measure the parts on either side of this one:

- **The cash leg (#869, design 87 §14.6).** AUD cash spent on a share is disposed of at that day's spot. AUD received from a sale is acquired at that day's spot. Both ends are in the §988 ledger.
- **The AU side (design 142).** For an AU resident's *USD* lots, Australia's gain already uses the purchase-date rate for the cost base and the sale-date rate for the proceeds.

What is missing is the US measure of the share itself.

## 2. The law (on disk)

`docs/us-tax/CFR-26-1.988-2-Recognition-Computation.txt` and `CFR-26-1.988-1-Definitions-Special-Rules.txt`.

**Basis at the purchase-date rate.** §1.988-2(a)(2)(iv)(B): "If stock or securities traded on an established securities market are purchased by a cash basis taxpayer for nonfunctional currency, the basis of the stock or securities shall be determined by translating the units of nonfunctional currency paid into functional currency at the spot rate on the settlement date of the purchase."

**Amount realised at the sale-date rate.** §1.988-2(a)(2)(iv)(A): the amount realised "shall be computed by translating the units of nonfunctional currency received into functional currency at the spot rate on the settlement date of the sale".

**The worked case is this one.** §1.988-2(a)(2)(iv)(C) is "a calendar year cash basis U.S. individual" who buys stock for £100 and sells it for £110. Their basis is the dollars the pounds cost at settlement (\$141), the amount realised is the £110 at the sale's settlement (\$166), and the gain is \$25. In pounds the gain was £10. Converting the £10 at the sale-date rate, which is what the model does today, gives about \$15.

**Property that is not a listed security follows the same rule.** §1.988-2(a)(2)(ii)(B) treats an exchange of nonfunctional currency for property as an exchange of the currency for dollars "at the spot rate on the date of the exchange" and "the purchase or sale of the property for such units of functional currency". Its example is a machine bought for £10,000,000: "G's basis in the machine is \$15,000,000", the pounds at that day's spot. That covers gold and anything else in a brokerage that is not traded stock.

**The gain is capital, not §988.** §1.988-1(a)(1) defines a section 988 transaction as a disposition of nonfunctional currency, or one of the transactions §1.988-1(a)(2) describes: debt instruments, accrued items of income or expense, and forward, futures and option contracts. A share is none of them. Its whole USD gain, including the currency movement, is the ordinary §1001 gain on the share, with the share's own holding period. A bond is different: G9 already splits its principal's currency movement out as §988 under §1.988-2(b)(5).

**It ties to the cash leg.** (ii)(B)'s first step is the same event #869 books. On a purchase the AUD is disposed of for dollars at spot (the §988 cash result), and those dollars are the share's basis (this design). On a sale the share is sold for dollars at spot (this design's amount realised), and those dollars buy the AUD (the cash leg's new basis). Every day of the money's life is measured once: as currency while it is cash, as part of the share while it is a share.

## 3. What the model has

- **Lots in an AUD brokerage carry `costBasis` in AUD** and no USD figure. `costBaseByCountry.AU` exists only on lots Australia stepped up. The US reads `costBasis` (`wash-sale.js` calls it "the origin/US basis").
- **`consumeHoldings`** tallies `realizedBasisByCountry` and the signed `realizedGainByCountryAndTerm` per country, and already scales the AU slice by a per-lot multiplier: `auBaseMul` = lot rate ÷ spot (design 142). A US multiplier slots in beside it.
- **The emitters compute the US gain from the generic basis.** For example, account-service's drawdown sets `gain = proceeds − realizedBasis`, and `characterizeCapitalGain` sets the long-term part to `gain − short`. A US basis therefore has to reach `gain` as well as the term tally.
- **`fxBasisRate` exists on BOND lots** (design 87 G9). It is foreign units per USD at acquisition, is authored, and turns on the §988 principal leg. It is documented as "Ignored for non-BOND allocations".
- **Design 142's stamp sites** are where a lot opens or grows in a brokerage: `lotVintage` (reinvestment), cash routing, the rebalancer, the harvester, the bond ladder, coupon reinvestment and account-service. Each calls `auFxStampRate`, and grows a lot through `blendedAuFxRate` or merges through `mergedAuFxRate`.
- **Inheritance** builds a fresh lot with `costBasis` = FMV at death for a US-citizen heir (§1014; `inheritance-classes.js`).

## 4. Decisions proposed

**D1 — the rate lives in `fxBasisRate`, extended to every allocation.** It is the same quantity G9 already stores (foreign units per USD on the date the US person acquired the lot), it survives a partial sale, it already has a Holding field, serialisation and projection, and an authored one already means "my USD cost". Its reader depends on the allocation:
- non-BOND, non-CASH lots take the new §1001 basis multiplier (D2);
- BOND lots keep G9's §988 principal leg and take no multiplier. G9's (b)(5) split already puts the principal's currency movement in §988, and adding it to the capital gain too would count it twice;
- CASH lots take neither, because the #869 ledger is their currency measure.

A separate `usFxBasisRate` was considered. It would only matter if one lot needed two different US rates, which none does. Merging with design 142's `auFxBasisRate` was also rejected: the two record different events. An AU-resident's USD lot is acquired by Australia at the residency date (s855-45), while the US acquired it on purchase.

**D2 — the measure: the US basis re-expressed at today's rate.** `consumeHoldings` takes a `usSpot` option: today's units of the account's currency per USD. It is given only for a non-USD brokerage, so a USD plan pays one null check. For each lot that D1 routes to the multiplier, `usMul = usSpot ÷ fxBasisRate`, and the lot's US basis share is `cb × fraction × usMul`. It is tallied into `realizedBasisByCountry.US` and the US term buckets. Then

  toUSD(proceeds − cb × usMul) = proceeds ÷ usSpot − cb ÷ fxBasisRate

That is (iv)(A) minus (iv)(B) exactly, in the action's own currency, so `toUSD` in the tax module needs no change. This is design 142's trick with the units turned round. A lot with no rate (D5(c)) has `usMul` = 1, today's arithmetic.

**D3 — the emitters read the US basis.** Every path that books a US gain on a non-USD lot computes it from `realizedBasisByCountry.US ?? realizedBasis` instead of `realizedBasis`:
- the drawdown;
- the US and AU brokerage sale reducers;
- the rebalancer;
- the harvester;
- corporate actions (cash in lieu, spin-off basis);
- the collectible slice of each of them.

The AU gain is untouched, because an AUD lot's AU cost is already AUD.

**D4 — scope: every non-USD brokerage, whatever the residency.** The US measures a citizen's gain wherever they live, so the stamp is not gated on residency (unlike design 142's). Not included:
- retirement wrappers, whose lots are not §1001 lots for the US;
- AU super;
- property, collectibles and company stakes held outside a brokerage (Q4).

An account owned by an NRA spouse still gets the stamp. Design 146's wrapper decides whether the US taxes the gain at all, and this changes only its amount.

**D5 — lots held at the plan start (Q1).** Their purchase rate is not in the plan. Options:
- (a) the plan's opening rate. The gain then measures only the currency movement within the plan;
- (b) an authored `fxBasisRate` on the holding, else (a);
- (c) unstamped, which keeps the sale-date re-mark for those lots.

Recommended: (b). It is the only option that can be right for a portfolio bought years ago, and (a) is the least-wrong default. It is design 142's Q1 answer, and it uses the field G9 already lets a user author.

**D6 — stamps follow design 142's sites.** Each site that calls `auFxStampRate` also stamps `fxBasisRate` when the account is a non-USD brokerage: today's `effectiveExchangeRates.USD_AUD` for AUD.
- A lot that grows takes the blend weighted by US basis (`costBasis`), the mirror of `blendedAuFxRate`.
- A merge takes the US-basis-weighted rate.
- An inherited lot takes the death-date rate, because §1014's FMV is a dollar figure on that date.
- A lot stamped by none of these keeps whatever D5 gave it.

## 5. Engine cost

The measure is one multiply per consumed lot, only on non-USD brokerages. The stamps are one read per lot opened. Neither runs on a USD-only plan. Design 139's rule applies: measure with `scripts/lab/perf-path.mjs --ab`, in both orders, on the study plan and the benchmark plan before committing.

## 6. Phasing

1. **The measure, stamps and opening lots.** The `consumeHoldings` option and US tally (D2), the stamps (D6), D5's default, and the drawdown and both brokerage sale reducers (D3). Goldens holding an AUD brokerage with equity lots move, and each move is read.
2. **The other realising paths.** The rebalancer, the harvester and corporate actions. The harvester should pick its losses by the US measure, because an AUD lot can be a loss in dollars while a gain in AUD.
3. **Bonds bought in the run (Q2).** Stamp in-sim BOND purchases, which turns on G9's §988 principal leg for them. Its own phase so that its §988 moves are read apart from the capital ones.
4. **Assets outside a brokerage (Q4)**, if accepted.

## 7. What this does not do

- **Settlement date.** The model uses one daily rate, so trade date and settlement date are the same day. (iv)(A)/(B)'s settlement-date rule and §453(k)'s trade date coincide.
- **§1091 on AUD accounts.** `wash-sale.js` writes basis back only to US-domiciled brokerages, and leaves an AU-situs replacement alone. That stays as it is. A loss now measured in dollars is still not matched there.
- **G9's own scope.** A BOND lot still needs a rate to reach §988. Phase 3 widens that only for bonds the run buys, and for an opening bond once it is topped up or rolls (§11).
- **The AU return.** Australia's gain on an AUD lot is AUD minus AUD and does not change. The FTC basket sees the larger or smaller USD gain through the usual path.

## 8. Questions for the owner

- **Q1 (D5) — opening lots:** (a) plan opening rate, (b) authored `fxBasisRate`, else (a), or (c) unstamped. Recommended (b).
- **Q2 — bonds the run buys:** stamp them in phase 3, which turns on G9's §988 principal leg for in-sim AUD bond purchases? Recommended yes. Without it, an AUD bond bought during the run has no currency measure on either the §988 or the capital side.
- **Q3 (D1) — one field:** reuse `fxBasisRate` for every allocation, read by allocation, instead of a new US-only field? Recommended yes.
- **Q4 — assets outside a brokerage:** an AU house, AU collectibles and AU company stakes have the same gap (`AU_HOUSE_SALE_TAX` converts the AUD gain at the sale-date rate). Bring them in as phase 4, mirroring design 142's Q3 asset stamp, or file them separately? Recommended phase 4. The §1.988-2(a)(2)(ii)(B) machine example is exactly the scalar-asset case.

## 9. Phase 1 as built (17 Dec 2026)

**Helpers: `holdings/us-fx-basis.js`.**
- `usFxStampRate` and `usFxStamp` give the rate to stamp: a non-USD brokerage, in a plan with the measure on, gets today's `USD_AUD`.
- `usFxContext` gives the disposal context.
- `usBaseMul` is the multiplier: spot ÷ lot rate, or ÷ the opening rate for a lot with none.
- `blendedUsFxRate` and `mergedUsFxRate` are harmonic and basis-weighted, because a lot's USD cost is base ÷ rate.
- `usDisposalBases` reads the US bases off a `consumeHoldings` result.
- `takesUsFxRate` excludes BOND and CASH everywhere.

**The switch: `state.usFxOpeningRate`.** The cross-border toolset projects it as the plan's opening rate, and only for a plan with a non-USD brokerage (`hasNonUsdBrokerage`). Its presence turns stamping and measuring on. Its value is the rate of an opening lot with no authored `fxBasisRate` (Q1 (b)). Every other plan's state is unchanged. A plan without the cross-border toolset has no exchange rate in state and never reaches the measure.

**The measure: `consumeHoldings`.** It takes `usSpot` and `usOpeningRate`, tallies `realizedBasisByCountry.US` and the US term buckets with `usMul`, and returns `collectibleUsBasis` for the gold slice.

**The emitters:**
- the drawdown (account-service);
- the AU brokerage sale reducer;
- the US brokerage sale reducer, whose context is empty for a USD account.

Each one:
- measures the US `gain` on the US basis;
- carries `usCostBasis` on the action, which the Form 8949 row now reads before `costBasis`;
- leaves `costBasis` as the AUD figure the AU worksheet reads.

The US gain on an AUD brokerage sale is booked by the AU module's `AU_STOCK_WITHDRAWAL_TAX`, which reads `gain` and the US term fields, so it needed no change.

**The stamps (D6):**
- `lotVintage`, which covers reinvestment and every wrapper deposit through `distributeHoldingsCredit`, `addValue`, `establish` and `scaleHoldings`;
- `creditPurchase` (sale proceeds) and `_creditTarget` (pool purchases);
- the rebalancer's `_newSleeve`;
- the harvester's three rebuy branches.

Compaction merges stamped non-bond lots at the harmonic rate. It never merges a stamped lot with an unstamped one, and keeps every other `fxBasisRate` (a BOND's, an explicit null) as an exact key, as before. An earlier version listed `fxBasisRate` as mergeable outright, and USD ladder rungs carrying `fxBasisRate: null` then merged with rungs carrying no such key. The goldens caught it.

**State schema.** `usFxOpeningRate` and `*.holdings.*.fxBasisRate` are registered as fxRate.

**Tests.** `tests/unit/evt-us-fx-basis.test.mjs`, USFX-1..11:
- the measure on the AU sale reducer, including a currency loss that turns an AUD gain into a US loss;
- the opening-rate fallback, and measure off ⇒ unchanged;
- the gold slice;
- bond and cash exclusion, and a partial sale keeping the rate;
- the stamp gate, the reinvest stamp, the harmonic blend and merge, and compaction;
- the drawdown path end to end through the US module.

**Goldens.** Additions only: stamped rates on in-run lots in the eighteen goldens with an AUD brokerage, and `usFxOpeningRate`. No golden sells AUD equity under the measure, so no tax figure moved. A golden was tried for it and dropped: the default plan's income covers its spending, so even with its AUD accounts emptied it draws across the border from US savings.

**Cost.** Unmeasurable: the study and benchmark plans ran the same in both orders.

**What phase 2 must do.** The study plan (a cross-border plan with an AUD brokerage) is unchanged on 20 seeds. This paragraph first said that the plan's AUD equity is sold only by the rebalancer. That was wrong: §10 found its AUD brokerage holds nothing for the whole run, so no phase of this design can move it.

**Found on the way, not fixed:**
- **An expense event's `fundFrom` naming a brokerage (#872)** debits it as cash (`EXPENSE_DEBIT`): no lot is sold and no gain is realised.
- **The §904 basket (#873).** On an AU-resident AUD sale, the AU module adds the AU-measured gain to the foreign passive basket, not the US-measured one (a note in that reducer already records the asymmetry for the s855-45 step-up). With this design, the two now also differ by the currency leg. Fixed before phase 2 (§10).

## 10. Phase 2 as built (17 Dec 2026)

**First, #873.** `AU_STOCK_WITHDRAWAL_TAX` now adds the US-measured split (`char`) to the §904 passive basket, as `STOCK_WITHDRAWAL_TAX` already did. §865(a)(2) sources all of a nonresident's gain abroad, and §904(a)'s numerator is that foreign-source income (`docs/us-tax/…sec865.txt`, `…sec904.txt`). Design 36 §12.2's "FTC on `auGain`" still holds for the credit: the AU tax falls on `auGain` alone. It does not hold for the basket. The fix went in first because the rebalancer's AUD sales chain this reducer. No golden moved.

**The rebalancer.** `consumeOptsFor` adds `usFxContext(state, account)`. `_sellTax` measures `gain` on `usDisposalBases(fifo).realized` and stamps `usCostBasis` on all three payloads:
- `AU_STOCK_WITHDRAWAL_TAX`;
- `STOCK_WITHDRAWAL_TAX`;
- the GOLD leg's `COLLECTIBLE_SALE_TAX`, whose US basis is the whole leg's.

`costBasis` stays the AUD figure.

**The harvester, both halves.**
- **The pickers.** `usHarvestView(state, account)` gives `basisOf` (the US basis at today's rate) and `toUsd`/`fromUsd`, which `TaxLossHarvestHandler` and `TaxGainHarvestHandler` use:
  - a lot is a loss or a gain by the US measure;
  - the policy cap and the 0% band are compared in USD;
  - a partial sale is sized in the account's currency.

  The view is the identity for a USD account. The old code compared an AUD loss with a USD cap directly, which this also fixes.
- **The sale (`StockHarvestApplyReducer`).** It measures the signed US gain and the §1222 split on `basisShare × usBaseMul`, and stamps `usCostBasis`. When §1091 moves a disallowed loss into the replacement's basis, that loss is measured at today's rate, so the replacement's `fxBasisRate` is re-blended at today's rate as well.

**Corporate actions.** `CorporateActionApplyReducer` gives `applyCorporateAction` a per-account context with the US spot.
- **Spin-off.** The new lot keeps its parent's `fxBasisRate`, because §358(b)(2) allocates the parent's basis and does not buy a new one. Without the rate it would fall back to the opening rate.
- **Merger.** §356's realised gain, the recognised boot and §358's carried basis are computed against the US basis at today's rate. The carried basis is stored back at the lot's own rate.
- **Return of capital.** §301(c)(2) applies the payment against the US basis at today's rate, and the remainder is stored back at the lot's rate. The per-country map is now stamped whenever the US multiplier is in play, because the US and AU remainders differ. Without the map, Australia would read the US remainder through `costBaseByCountry?.AU ?? costBasis`.

**Tests.** USFX-12 (#873) and USFX-13..19:
- the rebalance sale;
- a dollar loss that is an AUD gain picked for harvest, and the reverse left alone;
- the capped partial harvest;
- the harvest sale and its Form 8949 basis;
- the spin-off rate;
- return of capital above and below basis;
- all-cash and half-cash mergers.

Each fails with its change reverted. The older `evt-cgt-cost-base-reset` test that pinned the AU-measured basket now asserts the US gain.

**Goldens.** `wash-sale-harvest` and `wash-sale-two-books` hold the same AUD book. Their 2030 harvest sells an opening lot (A\$40,000 at the A\$1.52 opening rate) when the rate is about A\$1.72. The dollar loss is about \$5,450 (A\$9,363 at today's rate), against an AUD loss of A\$4,126. §1091 disallows the dollar loss into the replacement, so that lot's end basis and rate move, and later harvests realise slightly different residues. `auGain` is identical in both runs.

**The study plan: no effect, and none possible.** It is identical on 20 seeds through phase 1, #873 and phase 2. Its AUD brokerage holds one zero-value lot from start to finish: nothing is bought, rebalanced, harvested or sold there. §9's claim was wrong.

**Cost.** `perf-path --ab` was run with both trees in the scratchpad, in both orders:
- the study plan: −0.9% either way round;
- the benchmark plan: ±6%, with the sign following run order.

Both are noise.

**Found on the way, not fixed:**
- **The immediate wash leaks into the AU base.** `StockHarvestApplyReducer`'s §1091 branch adds the disallowed loss to the replacement's `costBasis`, and back-dates its `purchaseDate` for a lot born there. On a lot with no `costBaseByCountry.AU` or `acquisitionDateByCountry.AU`, Australia reads both through its fallbacks, though the code says AU is untouched. This predates design 149, which only changes the size of the leak on AUD lots. Filed separately.

## 11. Phase 3 as built (18 Dec 2026)

**What it does.** A bond the run buys in a non-USD brokerage, in a plan with the measure on, is stamped with `fxBasisRate` at that day's rate. That turns on G9's §988 principal leg for it, at redemption (`section988ForRedemption`) and on sale (the `consumeHoldings` tally). §1.988-2(b)(5) measures the holder's exchange gain from "the holder's purchase price in units of nonfunctional currency", which is that day's purchase. The capital side of a bond is unchanged: D1's rule that a BOND takes no §1001 multiplier stands.

**Helpers (`holdings/us-fx-basis.js`).**
- `takesUsFxStamp`: every lot but CASH is stamped when acquired. `takesUsFxRate`, the §1001 multiplier's test, still excludes BOND.
- `blendedBondFxRate`: a bond lot that grows blends harmonically by **principal** (face, else value; a linker's accreted value floored at face), because G9's USD cost is principal ÷ rate. Weighting by basis, as the §1001 blend does, would be wrong for a bond bought away from par.
- `mergedBondFxRate`: the same rule for a merge or a ladder's carried sleeve. Bonds that share one rate keep it exactly, so a merge of equal-rate lots is byte-identical to the old exact-key merge.

**The stamp sites:**
- `addValue`, `establish` and `distributeHoldingsCredit`'s new vintage lot (reinvestment, wrapper deposits, pool purchases into an existing sleeve);
- `mergeCouponReinvestLots`, through `BondSleeveCouponApplyReducer` (reinvested coupons);
- `_slotLot`, through `buyIntoLadder` (rebalance buys), `buyForward` (forward ladders) and `absorbIntoLadder`;
- `materializeLadder`'s fresh rungs;
- the rebalancer's `_newSleeve` and `AccountService._creditTarget`'s new sleeve, which excluded BOND until now;
- **the roll** (`BondMaturityReducer.redeem`). A roll is a purchase (G9 already re-stamped a stamped bond at the roll rate). In a plan with the measure on it now stamps an unstamped bond's roll as well.

**Carried money keeps its own rate.** A ladder rebuild or absorption moves money between lots without a purchase, so `ladderCarryover` carries the replaced lots' principal-weighted rate, as it carries their basis and design 142's AUD rate. An unstamped sleeve stays unstamped. Before this, a rebuild dropped an authored G9 rate altogether (the rungs were built without `fxBasisRate`), so a re-laddered foreign bond sleeve lost its §988 measure. That is fixed here as a side effect.

**Opening bonds (Q1 (b), applied to G9).** Per §7, a bond held at the start without an authored rate is still outside G9 while the run leaves it alone. Two events bring one in:
- **It is topped up.** New principal joins at today's rate and the existing principal stands at the opening rate, the same rule an equity lot follows. The alternative, leaving the lot unstamped, would drop the run's own purchase from §988.
- **It rolls.** The roll is a new bond.

**Compaction.** A positive `fxBasisRate` on a BOND is now keyed by presence and merged by `mergedBondFxRate`, as a §1001 rate already was. Keyed exactly, as before, each year's reinvested bond vintage (stamped at that year's rate) would never compact again, and design 93 §5.5's ceiling on lot count would be lost. An explicit null still keys exactly.

**Tests.** USFX-8 now asserts the BOND vintage is stamped. USFX-20..25 cover:
- the principal-weighted blend, including the opening-rate fallback and CASH;
- the coupon vintage and its same-year top-up;
- ladder buys, fresh and carried rebuilds, a mixed sleeve, and absorption;
- compaction of bond vintages;
- a roll stamped in a measured plan (and not in an unmeasured one), whose redemption then realises §988;
- the rebalancer's and the pool purchase's new bond sleeve, and a USD bond left alone.

Each fails with its change reverted.

**Goldens: none moved.** Eighteen goldens hold an AUD brokerage, and each has one AUD bond lot: an opening fund lot (`hld6`) that no purchase, roll or sale touches.

**The study plan: no effect, and none possible.** It is identical on 20 seeds (`d149-t1.mjs`), and its only non-USD bonds are in super, which D4 excludes.

**Cost.** `perf-path --ab` was run with both trees in the scratchpad, in both orders:
- the study plan: −0.2%, then +0.3% with the order reversed;
- the benchmark plan, over three runs of 3–6 rounds: +0.4%, +0.2% and 0.0%, with the per-round medians overlapping.

Both are noise.

## 12. Phase 4 as built (18 Dec 2026)

**The rule.** §1.988-2(a)(2)(ii)(B) treats buying property for nonfunctional currency as exchanging the currency for dollars at that day's spot. Its example is a machine whose basis is the pounds paid at that rate. An AU dwelling or collectible has one cost base rather than lots, so it carries one asset-level `fxBasisRate`, as design 142 Q3 gave the mirror case an asset-level `auFxBasisRate`. `usBaseMul` reads the asset as it reads a lot: an asset has no `allocation`, so `takesUsFxRate` holds.

**Helpers (`holdings/us-fx-basis.js`).**
- `usFxAssetStampRate`: today's rate for an asset priced outside USD, in a plan with the measure on. Unlike a lot's, it is not gated on account type.
- `usFxAssetContext`: the sale's context for `usBaseMul`.
- `blendedAssetUsFxRate`: an improvement's blend. It is harmonic and weighted by the cost the asset already carries (`costBasis` plus `capitalizedImprovements`, which a dwelling keeps apart).

**The switch.** `usFxOpeningRate` is now also projected for a plan that holds a dwelling or collectible priced outside USD (`hasNonUsdAsset`), not only a non-USD brokerage.

**The AU dwelling (`AuHouseSaleApplyReducer`).**
- The cost, improvements and depreciation are re-expressed at today's rate through the dwelling's rate. Selling costs are paid on the day, at the day's rate. The US gain is then proceeds less that basis, and the §1222 split is measured on it.
- `gain` stays the AUD figure, because the AU module's s118-185 `min()` (`auAssessableHouseGain`) reads it. The US figures travel as `usGain`, `usCostBasis` and `usDepreciationGain`, emitted only when the measure moves them, so every other sale's payload is unchanged.
- In `AU_HOUSE_SALE_TAX`, the US half reads `usGain` and `usDepreciationGain`, and §121 is tested against them. The AU half is untouched.
- **Depreciation is measured at the dwelling's own rate.** Each year's US deduction was taken at that year's rate, so this is an approximation. The model keeps one AUD `accumulatedDepreciation` and no yearly US figure, and depreciation recovers the same cost the rate measures.

**The collectible (`CollectibleSaleApplyReducer`).** Its `gain` and US term fields were already US-only (`auGain` is always set), so they are measured on the US basis directly, and the sale carries `usCostBasis` for Form 8949. The AU base is untouched.

**The stamps:**
- a dwelling bought in the run (`PropertyPurchaseApplyReducer`);
- an improvement capitalised by a repair or an expense event, which blends;
- an inheritance by a US-citizen heir, at the death-date rate, because §1014's FMV is a dollar figure on that day. This covers a dwelling, a collectible and the brokerage lot an inheritance opens. Phase 1 had left that lot unstamped, so it fell back to the opening rate. An heir who is not a US citizen takes the decedent's basis, whose rate the plan does not know, so it stays at the opening rate.

An asset held at the start stands at the opening rate (Q1). There is no authored per-asset rate yet. Adding one means an editor field on the property and collectible forms, and is left for later.

**Company stakes: built with #875.** `CompanySaleApplyReducer` used to credit every sale as USD, and `COMPANY_SALE_TAX` booked `gain` with no conversion, so an AUD stake was mis-measured before any question of its purchase rate arose. #875 makes the sale read the stake's currency, and both tax modules and the state classifier convert from it. The stake then takes the asset rate through `usBaseMul(eq, usFxAssetContext(state, eq))`. A stake is never bought or inherited during a run, so it has no stamp and stands at the opening rate. An AUD stake also turns the measure on (`hasNonUsdAsset`).

**Tests.** USFX-26..31 cover:
- a dwelling's US gain at the purchase rate, booked through the AU module, with the AUD `gain` unchanged, the opening-rate fallback, and the measure off;
- the depreciation slice;
- an AUD collectible, booked through the US module;
- a purchase stamp, and an improvement blend by repair and by expense event, with a USD dwelling left alone;
- inheritance for a citizen and a non-citizen heir, including the brokerage lot;
- the switch.

Each fails with its change reverted.

**Goldens: none moved.** `cross-border-disposals` sells its AU dwelling in 2035, and the measure fires: the US gain is A\$554,997 against A\$523,312 in AUD. But the dwelling is the main residence, and §121's US\$500,000 ceiling (about A\$733,000 that day) excludes either figure in full, so no tax figure changes. No golden sells an AUD collectible or capitalises an improvement into an AU dwelling.

**The study plan: no effect, and none possible.** It is identical on 20 seeds. Its AU dwelling is held to the end with nothing capitalised. Its collectible, and the dwelling it sells, are USD.

**Cost.** `perf-path --ab` was run with both trees in the scratchpad, in both orders:
- the study plan: −0.0%, then +0.9% against the old tree;
- the benchmark plan: +0.4%, then −0.1%.

Both are noise.


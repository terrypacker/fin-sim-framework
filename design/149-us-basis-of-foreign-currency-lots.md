# Design 149 — The USD basis of a US person's foreign-currency lots (#871)

**Status:** ACCEPTED 17 Dec 2026. The owner took every recommendation in §8: Q1 (b), Q2 yes, Q3 yes, Q4 phase 4. Phase 1 BUILT (§9); phases 2–4 open.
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
- **G9's own scope.** A BOND lot still needs a rate to reach §988. Phase 3 widens that only for bonds the run buys.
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

**What phase 2 must do.** The study plan (a cross-border plan with an AUD brokerage) is unchanged on 20 seeds: its AUD equity is sold only by the rebalancer. Phase 2 (the rebalancer, harvester and corporate-action disposals) is therefore where this design first reaches a real plan.

**Found on the way, not fixed:**
- **An expense event's `fundFrom` naming a brokerage (#872)** debits it as cash (`EXPENSE_DEBIT`): no lot is sold and no gain is realised.
- **The §904 basket (#873).** On an AU-resident AUD sale, the AU module adds the AU-measured gain to the foreign passive basket, not the US-measured one (a note in that reducer already records the asymmetry for the s855-45 step-up). With this design, the two now also differ by the currency leg.

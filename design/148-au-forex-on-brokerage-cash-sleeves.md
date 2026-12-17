# Design 148 — Div 775 on the USD cash sleeve of an AU resident's investment account (#865)

**Status:** COMPLETE 17 Dec 2026. The owner accepted Q1–Q6 as recommended (§8). Phase 1 BUILT (§9). Q3 was later revised to (b) on the ATO's guidance, and phase 2 dropped (§9, Q3 revisited). Q6 is filed as #869; #870 was found and fixed on the way.
**Closes:** #865. **Builds on:** design 147 (the Div 775 ledger on USD deposits, `au-forex-observer.js`; its Q6 sent this case here), design 142 (the per-lot AUD rate, `auFxBasisRate`), design 87 §11 (a CASH holding's basis is its value).

## 1. The defect

Design 147 keeps a Div 775 ledger on an AU resident's USD *deposits*: checking, savings, offset, and a brokerage that holds only cash. A USD brokerage that also holds equity or bonds is not a pool (`isAuForexPool`: "An account with a non-cash sleeve is an investment account"), so its CASH sleeve has no ledger. Money leaving that sleeve books no forex result.

The sleeve is a right to receive USD, the same as a deposit. It is credited by sale proceeds, dividends, coupons, maturities and the sleeve's own interest. It is debited by purchases, drawdowns to a bank account, fees and taxes. Each debit is forex realisation event 2 (s775-45).

The gap is not small for a cross-border plan. A plan that moves to Australia with a USD brokerage typically carries a cash sleeve in it, sometimes a large one, and the sleeve turns over every time the account rebalances or is drawn.

Design 147 §9 found a second effect of the same gap. A brokerage that is cash-only at the start and later buys equity *drops* its ledger (phase 2's fix, tests AUFX-15..16). Its cash then leaves Div 775 for the rest of the run.

## 2. The law (on disk)

ITAA 1997 compilation 266: vol 9 (`docs/au-tax/ITAA-1997/C2026C00324VOL09.txt`) for Div 775; vol 3 (`C2026C00324VOL03.txt`) for CGT events K10 and K11 and s115-25. Design 147 §2 covers events, amounts, FIFO and the exceptions; it is not repeated here. Three points are new.

**Buying a holding out of the sleeve ends the right.** s775-45(1)(a): event 2 happens when "you cease to have a right, or a part of a right, to receive foreign currency". Paying the broker for a share uses up the cash balance, so the right ceases. The amount received is the share. s775-45(6) says "the amount you receive … can include a non-cash benefit. Use the market value of the benefit". The gain is units × (spot at purchase − AUD rate when the cash arrived).

**The share then starts at spot.** Design 142 stamps the new lot's `auFxBasisRate` at the purchase-date spot (s960-50(6) item 5). The currency movement is therefore split in time, with no overlap. While the money is cash, its movement is Div 775. From the purchase on, it is part of the share's CGT gain. Neither design counts the same day's movement twice.

**Sale proceeds are a short-term forex right (s775-70, s775-75).** Design 147's table classifies sale proceeds credited to a USD account as a right of kind (iv), "created or acquired in return for the occurrence of a realisation event in relation to a CGT asset you own" (s775-45(1)(b)(iv)). Its tax recognition time is item 6 of s775-45(7). s775-70(1) item 1 then applies when three conditions hold:
- the event is event 2;
- the right was created in return for a CGT realisation event, under item 6;
- "the foreign currency became due for payment within 12 months after the occurrence of the realisation event".

A trade settles in days, so the third condition always holds. The result for a gain: it "is not included in your assessable income under section 775-15" and "CGT event K10 happens". s104-260(3): "You make a capital gain equal to the forex realisation gain". s115-25(3)(i): a capital gain from K10 "is not a discount capital gain". s775-75(1) item 1 is the mirror for a loss: it is not deductible under s775-30, and CGT event K11 makes it a capital loss (s104-265(3)). Neither applies if the taxpayer chose under s775-80 to switch them off. That choice was due within 90 days of the commencement date and cannot be revoked (s775-80(3), (5)), so a person arriving now has not made it.

This conflicts with design 147 §2, which says the 12-month rule "applies to the receivable between a trade date and its settlement. It does not apply to the deposit afterwards." That reading leaves the deposit of sale proceeds with no kind at all. It does not fit (i), (ii) or (iii), and without a kind, s775-45(1)(b) is not met and there is no event 2. The only kind that makes a proceeds deposit an event-2 right is (iv), and (iv) is the trigger for s775-70 item 1. See Q3.

*Corrected 17 Dec 2026, once the ATO's guidance was on disk (§9, Q3 revisited).* The argument in the paragraph above is wrong. A deposit is a right "acquired against the banker … at the time of deposit", acquired by paying the currency in, which is kind (iii). The ATO's guidance puts the 12-month rule's event at receipt of the sale proceeds, so design 147's reading is the one the ATO takes.

The difference is real for an individual. A K11 capital loss can only reduce capital gains (s102-5(1) step 1; an unused net capital loss carries forward under s102-10 and s102-15), where a s775-30 loss is deductible against any income. A K10 gain is taxed in full, as ordinary income would be, but it can absorb capital losses.

## 3. What the model has

- **A CASH holding is a sleeve, not a set of dated lots.** Design 87 §11 holds its `costBasis` equal to its `marketValue` (`applyCashBasisInvariant`), and `auBaseMul` returns 1 for CASH. An account can have more than one CASH record, for example a money-market sleeve and a settlement sleeve.
- **The holdings records are immutable.** Every reducer that changes a holding writes a new `holdings` array on a new account record (`HoldingRevalueReducer`, `_syncBalance`). The undo log depends on this (design 139 §4.2). So if an account's `holdings` array is the same object before and after a reducer, its sleeves did not move.
- **The observer reads one number per pool per bracket:** `account.balance`. For a cash-only account, balance and cash are the same.
- **`HoldingRevalueReducer` can mark a CASH sleeve down** in a shock together with the rest of the account (design 87 §11's note). No currency leaves in that case. The model is repricing the account.
- **AU capital gains are booked signed** into `auCapitalGainsYTD`, with the discountable part in `auDiscountableGainsYTD` (us-tax-module `STOCK_WITHDRAWAL_TAX`). A K10/K11 amount goes into the first and never the second.

## 4. Decisions proposed

### D1. Same ledger, with "units" defined as the cash the account holds

Do **not** put a rate on the CASH holding, as #865's body suggested. Generalise design 147's pool instead:

- **Which accounts.** A *pool* is a checking, savings, offset or brokerage account in a currency other than AUD. A brokerage counts whatever else it holds.
- **What is measured.** A pool's *units* are its cash: `balance` when it holds no sleeves or only CASH sleeves, and otherwise the sum of `marketValue` over its CASH holdings.
- **Where the ledger lives.** It stays on the account: `auFxBasisAud` and `auFxLots`, the same fields, now meaning "the cash in this account".

Why not per holding:
- FIFO (s775-145(1)) needs dated lots, and a CASH sleeve is one undated record. Its lots would have to live somewhere other than the holding anyway.
- Cash enters and leaves a sleeve at many sites: sales, `distributeHoldingsCredit`, reinvested earnings, maturities, corporate actions, rebalance, drawdown. Design 142 counted about 25 lot-opening sites alone. Every one would need an edit, and any site missed would mis-measure without any error.
- The observer sees every path by construction. That is design 87's whole argument for observing balances, and design 147 kept it.

**The #866-style drop goes.** A brokerage that buys a non-cash sleeve keeps its ledger. Its units become its CASH sleeves, so price moves on the equity are not read as withdrawals, which was the reason for the drop. A pool first seen mid-run is still seeded at that day's rate (design 147 §9).

**Cost control.** Summing CASH sleeves on every bracket would be a loop over every holding of every USD brokerage, about 114,000 times a path. So the units are cached per key against the `holdings` array's identity (§3: same array ⇒ same sleeves). A bracket costs the same as now unless a reducer wrote that account's holdings, and then it costs one pass over them. The undo log's `_restore` writes an older array back, and the cache misses on it correctly, because it compares by identity, not content.

### D2. A purchase out of the sleeve realises

A fall in the cash units with a matching rise in the same account's non-cash sleeves, inside one reducer, is a purchase. Event 2 happens on the units that left (s775-45(1)(a), (6)). It is booked like any other withdrawal. The holding bought gets design 142's spot stamp, with no change to that code.

Within one reducer the observer sees net movements, as design 147 phase 1 does. A rebalance that sells equity into cash and buys bonds out of it in one reducer realises only the net fall in cash. Strict FIFO would realise the oldest lots and add a new lot for the proceeds. On the same day at the same spot, the two agree on the total, but not on which lots remain. Design 147 accepted the same approximation (§9 phase 1, "nets before FIFO sees it"). See Q4.

### D3. Proceeds lots carry the short-term tag (s775-70 / s775-75), if Q3 says so

- **The tag.** A lot acquired from the proceeds of a CGT realisation event carries `k: 'K'`. An unmarked lot stays design 147's ordinary right.
- **How the observer tells.** A credit to a pool that is not a transfer carry-over is proceeds when some watched brokerage's non-cash value fell in the same bracket, up to the size of that fall. Examples: a sale into the sleeve, or a drawdown that sells equity straight into checking.
- **Booking.** On a debit, the consumed lots split into tagged and untagged parts. The untagged part books as now: `AU_FOREX_REALISATION`, ordinary or deductible. The tagged part emits the same action with `character: 'capital'`. The US module books it into `auCapitalGainsYTD`, signed, and never into the discountable bucket (s115-25(3)(i)). It is not in the Art. 22(2) removal set, for the reason design 147 D3 gives.
- **Weighted average.** Under the ITAR 775-145.01 election, the pool keeps two running bases, tagged and untagged, and a debit takes from each in proportion to its units. The election picks a costing method. It does not merge two kinds of right.
- **Scope.** This changes design 147's existing pools too: a USD checking account credited with brokerage sale proceeds holds tagged lots. That is the point of Q3.

### D4. A revaluation rescales, it does not realise

A `HOLDING_REVALUE` that moves a CASH sleeve is repricing, not a withdrawal. The observer treats it as design 147's `IGNORE`: it rescales the pool, keeping basis in proportion to units, and emits nothing. It goes in the observer, keyed on the action type, so the reducer and its emitted-type list stay unchanged.

A `HOLDING_RETITLE` into or out of CASH moves value between the cash and non-cash sides with no currency moving. It is treated the same way. Neither is reached on the owner's plans today, but both can be reached from the UI.

### D5. What does not change

- The \$250,000 election (design 147 phase 3) still covers only qualifying forex accounts. A brokerage cash sleeve is not one (design 147 Q7), so `auForexElectionAccounts` is unchanged.
- `auForexPrivate` (Q4 of design 147) is shown on brokerages already and applies to the sleeve as it does to the cash-only account.
- Residency is still the first person's.
- Retirement wrappers stay out (design 143).

## 5. Engine cost

Design 147 phase 1 measured its bracket at about 2.5 points on plan (40). D1 adds the USD mixed brokerages to the key list. Each is one more balance-style read per bracket, plus a pass over its holdings when a reducer wrote them. Brokerages are written mostly at period boundaries (growth, earnings, rebalance), not on the per-day cash churn that drives the bracket count. The expected cost is well under a point, but that is a guess until measured. Phase 1 measures it with `scripts/lab/perf-path.mjs --ab`, in both orders, before anything else lands (design 139: no change may be slower without the owner's say).

The realisations are new reducer runs, as in design 147 phase 2. The owner's plan has fewer sleeve debits than checking-account debits, so their count should be well below that phase's ~490 per path. Phase 1 measures it.

## 6. Phasing

1. **Phase 1. Sleeves in the ledger, booked as today (D1, D2, D4).** Generalise `isAuForexPool` and the units read, cache by `holdings` identity, remove the drop-on-non-cash, and rescale on revalue and retitle. Tests:
   - a purchase out of the sleeve realises against the cash's AUD rate, and the bought lot carries spot;
   - a sale into the sleeve opens a lot at spot;
   - a drawdown to checking carries basis over;
   - a shock to the account rescales the sleeve and books nothing;
   - a brokerage that buys equity mid-run keeps its ledger (AUFX-15..16 are rewritten, not deleted);
   - the invariant that lot units equal cash units.

   Run perf A/B, both orders. Regold and read every moved number. T1 on plan (40): sleeve realisations per path, net Div 775 by account, Δ AU income and tax, paired against the tree before.
2. **Phase 2 (if Q3 is (a)). The short-term tag (D3).** Tag proceeds lots, split debits, and book `character: 'capital'` into the AU capital buckets. Tests are hand-worked against s775-70 item 1 and s775-75 item 1, a gain and a loss, under FIFO and weighted average, plus a K11 loss quarantined against a year with no capital gain. Run T2 on plan (40), paired against phase 1.

## 7. What this does not do

- **The §988 mirror.** A US person's AUD brokerage with equity and an AUD cash sleeve has the same gap on the US side: design 87's `isCurrencyLotPool` also rejects any account with a non-CASH sleeve. Under §1.988-2(a)(1)(i), spending nonfunctional currency on property is a disposition, so a purchase out of an AUD sleeve realises §988 gain. It is not built here. It should be filed as its own issue. See Q6.
- **Event 4 on USD debts.** It is unchanged from design 147 §7.
- **Retranslation (Subdiv 775-E).** It is unchanged from design 147 §7.

## 8. Questions for the owner

- **Q1. Approach.** Should the observer watch the account's cash sleeves (D1), or should a rate go on each CASH holding, as #865's body suggested? *Recommend D1.* FIFO needs dated lots that a sleeve record does not have, and the observer cannot miss a path. The per-holding route needs an edit at every site that credits or debits a sleeve, and a missed one fails silently.
- **Q2. A purchase realises.** Is a share or bond bought out of the USD sleeve event 2 on the cash (D2)? *Recommend yes.* s775-45(1)(a) and (6) say so, and with design 142's spot stamp on the new lot, no movement is counted twice.
- **Q3. Sale proceeds and s775-70 / s775-75.** Is the cash from a sale (in the sleeve, or swept to checking) a short-term forex right, so that its gain is a non-discount capital gain (K10) and its loss a capital loss (K11)? This also re-characterises part of what design 147 already books on checking accounts.
  - (a) Yes. The deposit holding the proceeds is the kind (iv) right, which design 147's own table says it is. Item 6 and the 12-month test are then met by settlement. This is the literal reading, and the only reading under which a proceeds deposit is an event-2 right at all (§2).
  - (b) No, as design 147 §2 reads it. Only the receivable up to settlement is short-term, and the deposit afterwards is ordinary. But nothing on disk says which kind of right the deposit then is.
  - *Recommend (a), as phase 2,* after phase 1 shows how much sleeve activity there is. ATO guidance on whether a broker's crediting of proceeds creates a new right would settle it. None is on disk, because the ATO site refuses scripted fetches. If you have a ruling or TD reference, I'll fetch it into `docs/` first.
- **Q4. Netting inside one reducer.** Should a reducer that both credits and debits the sleeve (a rebalance) be measured on the net change (D2), as design 147 accepted? *Recommend net.* Gross measurement needs every such reducer to declare its legs, as `IntlTransferApplyReducer` does, and the totals agree on the day.
- **Q5. Revaluation and retitle.** Should these rescale the sleeve rather than realise (D4)? *Recommend rescale.* No currency moves. A shock that marks cash down is the model repricing the account, not a withdrawal.
- **Q6. The §988 mirror** (§7). Should it be filed as a separate issue? *Recommend yes,* in Backlog, as `area:cross-border`.

## 9. As built

### Phase 1 (17 Dec 2026)

- **D1 as proposed, with one narrowing.** `isAuForexPool` accepts any USD checking, savings, offset or brokerage account. `auForexUnits` reads its cash: the balance when it holds only cash, otherwise the sum of its CASH sleeves. The observer keeps a per-key cache keyed on the `holdings` array's identity. The drop-on-non-cash rule of design 147 §9 is gone (AUFX-15 rewritten).
- **Only accounts holding cash are watched** (`isWatchedAuForexPool`). Watching every USD brokerage cost +6.3% on the study plan. The bracket reads each watched account before and after every reducer, and the per-key cache did not change that. The owner chose to watch only accounts that are cash-only or hold a CASH sleeve. A brokerage that holds only equity or bonds is left off the list until a re-list finds cash in it.
- **The re-list is monthly**, plus at each period advance. A rescan is one pass over state's keys. So cash that arrives in an unwatched account (a bond maturing into a new CASH sleeve) is picked up within a month, priced at that day's rate. Anything spent before then is not seen. This depends on #870 (fixed first, commit 7d8f27c7): both currency observers had been waiting for a `PERIOD_ADVANCE` action that the engine never emits, so they never re-listed at all.
- **A ledger left empty is not trusted.** An account whose cash was spent to zero can drop off the list and later hold cash again. That cash is priced as first seen, at that day's rate, never at the zero basis it was left with (AUFX-32).
- **D2 and D4 as proposed.** A purchase out of the sleeve realises (AUFX-25). `HOLDING_REVALUE` and `HOLDING_RETITLE` rescale (AUFX-28). Shocks never touch CASH (`revalue-asset-reducer.js`), so nothing else needed the rescale.
- **Tests and goldens.** AUFX-24..32. Two goldens gained ledger fields on brokerage cash sleeves and no other value moved: none of them spends from a sleeve while AU-resident.
- **Cost.** +1.8% / +3.8% on the study plan and +2.9% / +3.2% on the benchmark plan, telemetry off, both orders. T1 is in the study's STUDY.md §14c.
- **Phase 2 (Q3)** waits for the ATO page *Capital assets and the 12 month rule* to be on disk. Its worked example (a sale on 1 July, paid on 1 August) measures the receivable to settlement. Read whole, it may favour design 147's reading over (a). It is to be read before phase 2 is built.

### Q3 revisited (17 Dec 2026): the ATO's guidance points to (b)

The ATO's *Foreign exchange gains and losses* topic is now on disk: `docs/au-tax/ato-hedging/ato-foreign-exchange-gains-and-losses.txt`, with *Capital assets and the 12 month rule*, QC 17062. It undoes the case for (a).

- **The rule covers the sale, not the deposit.** It integrates "forex realisation gains and losses realised in the course of acquiring or disposing of the relevant asset", where "the time between the acquisition or disposal and the due date for payment is not more than 12 months".
- **The event is at receipt.** In the worked example, Eleanor sells US shares on 1 July and is paid at settlement on 1 August. "Eleanor will make a forex realisation loss of A\$400 when she receives payment". The loss is the movement from the sale date to payment, and it is a K11 capital loss.
- **The deposit is a new right.** The *Common forex transactions* page (same file) says a gain or loss on a deposit account "represents the gain or loss in Australian dollar terms made in respect of the right that was acquired against the banker, measured between the time the right was acquired (which was at the time of deposit) and the time that right ceased (which was at the time of withdrawal)". It "is usually brought to account … as assessable income if it is a gain, or an allowable deduction if it is a loss".

So the kind-(iv) right is the receivable from the buyer, and it ends at settlement. Paying the USD received into an account acquires a new kind-(iii) right against the bank or broker. §2's argument that (b) leaves the deposit with no kind was wrong: it missed that depositing currency is paying it.

**For the model:** trades settle the same day (design 147 §2, the 12-month rule), so the s775-70/75 amount on the receivable is always nil. Phases 1 and 2 of design 147 and phase 1 here already book every deposit result as ordinary. **Decided 17 Dec 2026 by the owner: Q3 is (b), and phase 2 is dropped.** Design 148 is complete with phase 1.

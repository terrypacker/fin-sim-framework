# Design 147 — Div 775 forex gains and losses on an AU resident's USD cash (#835)

**Status:** ACCEPTED 15 Dec 2026. The owner answered Q1–Q6 as recommended (§8) and asked for phases 1 and 2. Phases 1 and 2 BUILT 15 Dec (§9). The owner accepted phase 2's cost and asked for phase 3, the \$250,000 election, which is BUILT 15 Dec (§9).
**Closes:** #835. **Builds on:** design 87 (the §988 currency-lot ledger, `currency-lot-observer.js` and `currency-lots.js`), design 142 (the AUD cost base of an AU resident's USD assets; §9 named this gap).

## 1. The defect

An AU resident's USD cash sits in USD bank pools: checking and savings accounts with `currency: USD`. When that cash is converted to AUD (`IntlTransferApplyReducer`, `US_TO_AU`), spent, or moved on, Australia taxes the change in its AUD value since it was deposited. The model books nothing.

Design 142 closed the same gap for USD *assets*: each lot has an AUD cost base, so a USD gain on a share includes its currency movement. Cash was left out on purpose. When a bond redeems to cash, its rate is dropped, because "a cash sleeve has no per-lot AU basis" (design 142 §5, phase 1).

The US side is the mirror image, and it is already built. For a US person, an AUD pool is nonfunctional currency under §988, and design 87 keeps a lot ledger on it in USD basis. This design adds the matching ledger for Australia: USD pools, with an AUD basis.

## 2. The law (on disk)

ITAA 1997 compilation 266, vol 9 (`docs/au-tax/ITAA-1997/C2026C00324VOL09.txt`); ITAR 2021 (`docs/au-tax/ITAR-2021/F2026C00602.txt`); the ATO's *Common forex transactions* page (`docs/au-tax/ato-hedging/ato-common-forex-transactions.txt`, last updated 6 Dec 2022).

**Which event.** A bank deposit is a *right to receive* foreign currency, not foreign currency itself. The ATO page says so ("if you have a deposit account, such as a bank savings account, you have a right (a 'chose in action')"). So a withdrawal is **forex realisation event 2**, ceasing to have the right (s775-45). It is not event 1, disposal of currency (s775-40), as #835's body says. Event 1 needs a change of ownership (s775-40(2)), and a withdrawal does not change who owns the deposit.

Event 2 needs the right to be one of four kinds (s775-45(1)(b)). Each way money reaches a USD pool in the model is one of them:

| Money in | Kind | Tax recognition time (s775-45(7)) |
|---|---|---|
| Interest credited | (i) represents ordinary income | when derived (item 1) |
| A deposit or transfer in | (iii) acquired for paying AUD or foreign currency | when paid (items 4, 5) |
| Sale proceeds from a USD brokerage | (iv) created by a realisation event of a CGT asset | when the realisation event occurs (item 6) |

**The amount.** The gain is the AUD amount received on withdrawal less the *forex cost base* (s775-45(3)), to the extent the difference is a currency exchange rate effect (s775-105). The forex cost base is the money paid to acquire the right (s775-85). s960-50 translates it at the tax recognition time. So: units × (spot at withdrawal − spot at deposit). A gain is assessable (s775-15(1)). A loss is deductible against any income (s775-30(1)). Neither is a capital gain or loss: there is no discount and no quarantine.

**Order.** Event 2 applies to fungible rights **first in, first out** (s775-145(1)). The ATO page repeats this: "a first-in first-out rule … usually applies". ITAR 775-145.01 allows a written election to use a **weighted average** basis instead. That is design 87's pro-rata. `CurrencyLotPool` already implements both methods.

**Exceptions that matter to an individual.**

- *Private or domestic* (s775-15(2), s775-30(2)). A gain or loss "of a private or domestic nature" is left out unless an item in the table brings it back. The Act does not say when cash held by an individual is private, and nothing on disk does either. See Q4.
- *The \$250,000 balance election* (Subdiv 775-D). You can elect to have events 2 and 4 disregarded on *qualifying forex accounts* (s775-250(1)) while the combined credit balance of the elected accounts is at most the foreign currency equivalent of A\$250,000 (s775-245(1)). Two 15-day periods a year are allowed up to A\$500,000 (s775-245(2)–(3)). The threshold is translated at the average rate for the third month before the income year (s775-245(4)), which is March for a July–June year. When an account starts to pass the test, the right is treated as ceased and reacquired (s775-255), so the gain accrued until then is realised.
- *Qualifying forex account* (s995-1, vol 10): (a) denominated in a foreign currency, and (c) its primary purpose is to facilitate transactions, or it is a credit card account. The definition has no paragraph (b) in the law as compiled. That is not a gap in the extract: the authorised PDF and Word renditions of C2026C00324 volume 10 show only (a) and (c), and the endnotes say nothing of a repeal (docs/au-tax/SOURCES.md). On (c), a USD checking account qualifies and a USD savings account probably does not.
- *Retranslation* (Subdiv 775-E) is a third choice for qualifying forex accounts: an annual mark-to-market (forex realisation event 8, s775-285) instead of per-withdrawal events. It is not proposed here (§7).
- *The 12-month rule* (s775-70, s775-75) applies to the receivable between a trade date and its settlement. It does not apply to the deposit afterwards. The model settles trades the same day, so it never arises.

**Arrival.** s855-45 resets the *CGT* cost base of an arriving resident's assets to market value. Div 775 measures event 2 against the *forex cost base* (s775-85), which is the money paid. No provision on disk resets the forex cost base on arrival. Read literally, the AUD value at the original deposit date counts, even for a deposit made while not resident. See Q3.

## 3. What the model has

- `CurrencyLotPool` (`currency-lots.js`) stores units and a basis, never a rate. The file says so: "The pool stores **units and USD basis**, never a rate". Nothing in it is specific to USD. An AUD basis works unchanged, with FIFO and pro-rata.
- `createCurrencyLotObserver` (`currency-lot-observer.js`) owns the mechanics. It watches every reducer's effect on the pooled balances: credit means acquire at spot; a debit in one pool matched by a credit in another means a transfer, and basis carries over. Its pool test, `isCurrencyLotPool`, rejects USD (`ccy === 'USD'`) because the US side's functional currency is USD.
- Its default for an undeclared debit is **realise nothing**. That is correct for §988, where §1.988-2(a)(1)(iii)(C) does not recognise a bare withdrawal. **Div 775 is the opposite: every withdrawal is event 2.** An AU ledger cannot inherit the US default.
- Residency for AU FX purposes is the first person's `residency` (`auFxStampRate`, `au-fx-basis.js`). Design 142 used the same test.
- Every reducer that can trigger the §988 observer declares `SECTION_988_GAIN` in its `generatedActionTypes` (#845, about 10 sites). A new emitted type has to be added at the same sites, or both lists have to come from one shared constant.

## 4. Decisions proposed

### D1. One observer, two ledgers

Parameterise the observer by *home currency*. The §988 ledger runs with home = USD, pools = non-USD cash, basis in USD. The Div 775 ledger runs with home = AUD, pools = non-AUD cash, basis in AUD. They share the balance-diff machinery, which is the part design 87 says "cannot be forgotten". Each ledger stores its own fields on the account (`fxLots`/`fxBasisUsd` today; `auFxLots`/`auFxBasisAud` new), so a US person resident in Australia carries both on the same USD pool without collision. Today, the US ledger never tracks a USD pool anyway.

### D2. The AU ledger realises on every debit

A debit from a tracked USD pool consumes lots and emits `AU_FOREX_REALISATION` (units, AUD proceeds at spot, AUD basis, gain), unless one of these applies:

- **Same-currency transfer** between two of the person's USD pools, inferred as the US ledger infers it: basis carries over and nothing is realised. *This is a modelling choice, not the law.* On the Act, ceasing the right against bank A is event 2 even if the money goes into bank B. See Q5.
- **`IGNORE`**, declared by the action, as on the US side: a rescale (revaluation, correction) that is not a withdrawal.

A credit acquires a lot at spot, as now.

### D3. The AU module books it as ordinary income or a deduction

`AU_FOREX_REALISATION` is booked in the AU year that contains it: a gain into assessable income, a loss as a deduction. It follows the pattern of `AU_TRADITIONAL_SECURITY_REDEMPTION` (design 142 phase 3). No FTC routing changes. For a US person, USD is the functional currency, so the US taxes nothing on the same movement. There is no foreign tax to credit, and the gain is not in the Art. 22(2) set.

### D4. Method is a parameter, FIFO by default

`auForexMethod`: `fifo` (s775-145(1), the default) or `weighted-average` (the ITAR 775-145.01 election). It is separate from `fxBasisMethod`, because the US and AU elections are separate, and it is read lazily from state for the reason recorded in the observer (`buildSim()` runs before `ScenarioLoader.load()`).

### D5. Scope gate

The AU ledger runs only on accounts that pass `isCurrencyLotPool`'s cash test with currency ≠ AUD. It emits only while the first person is AU-resident. When lots open depends on Q3.

## 5. Engine cost

The observer already runs on every reducer and diffs the cached pool keys. D1 adds the USD cash pools to the AU key list. A US-only or AU-only plan has no non-home cash pool on the AU side (US-only: no AU residency, so the AU ledger is never built; AU-only: no USD pool). Those plans should stay byte-identical and see no slowdown. A cross-border plan pays one more pool diff per reducer per USD pool. No change may make a run slower (design 139), so phase 1 measures it with `scripts/lab/perf-path.mjs --ab` in both orders before anything else lands.

## 6. Phasing

1. **Phase 1. The ledger, no tax.** Parameterise the observer (D1), add the AU ledger, and stamp `auFxBasisAud` and lots on USD pools. Add an invariant test that units match the balance, and a perf A/B. Goldens change only by the new fields, on cross-border fixtures.
2. **Phase 2. Realisation and booking.** D2 and D3, with tests against hand-worked s775-45 examples (deposit at one rate, withdraw at another, FIFO and weighted average). Regold, and read every moved number.
3. **Phase 3 (if Q2 says so). The \$250,000 election.** It needs a per-account "qualifying" flag (a checking account is not automatically a qualifying forex account), the March-average threshold, the buffer periods, and s775-255's notional realisation.

## 7. What this does not do

- **Retranslation** (Subdiv 775-E). It is an alternative to the \$250,000 election for the same accounts. It can be added later if an owner's plan would use it.
- **Brokerage cash sleeves.** A USD brokerage that holds equity is not a pool (`isCurrencyLotPool`: "Anything holding a non-CASH sleeve is an investment account"). Its cash sleeve is also a right to receive USD, so this is a real but smaller gap. It needs the per-holding approach of design 142, not the account pool. It will be filed separately.
- **Event 4 on USD debts** (a USD loan or mortgage held by an AU resident). It is the same Division, but the obligation side. It will be filed separately if a plan has one.
- **One-spouse residency.** Like design 142, this design reads the first person's residency.
- **Physical currency** (event 1). The model has none.

## 8. Questions for the owner

- **Q1. Default method.** FIFO, as the Act sets it (s775-145(1)), or weighted average, as the plan elects under ITAR 775-145.01? *Recommend FIFO as the default, with the parameter available.* It is the default for anyone who has made no election, and the parameter costs nothing.
- **Q2. The \$250,000 balance election.** Build it (phase 3) or not? It removes event 2 entirely on elected transaction accounts while the combined balance stays at or under about A\$250k. That makes it the most likely real-world treatment for a modest USD checking account, and it would zero most of what phases 1–2 book on such an account. *Recommend: phases 1–2 first, measure how much Div 775 income your plan books and on which accounts, then decide.*
- **Q3. Lots on arrival.** Read literally, the forex cost base is the AUD value at each deposit date, even for deposits made before becoming resident (§2, Arrival). Options:
  - (a) Track USD pools from plan start for any plan that is ever AU-resident. Lots opening at the start carry the plan-start rate, as `auFxOpeningRate` does for design 142's Q1. This follows the literal reading, and it costs the ledger during US-resident years.
  - (b) Open lots at the arrival-date spot, as an s855-45-like step-up. It is cheaper, but no provision on disk supports it.
  - *Recommend (a)*, unless phase 1's perf A/B shows a cost. If it does, I'll bring the number back to you before choosing (b).
- **Q4. Private or domestic.** Is USD cash that is later spent on living costs "private or domestic" (s775-15(2)(a)), so that its gain or loss is left out? Nothing on disk answers this, so the design does not guess. *Recommend: treat all USD pool withdrawals as assessable or deductible (the cash earns interest, and the model's USD pools are investment cash), add a per-account `auForexPrivate` flag for an account that is clearly for personal spending, and fetch an ATO ruling on the point before phase 2 if you know of one.*
- **Q5. Transfers between your own USD accounts.** On the Act, a move from one USD bank to another is event 2 on the first. D2 treats it as basis carry-over instead, matching the US ledger and keeping two lot ledgers in step. *Recommend carry-over.* In the model, these transfers are mostly internal sweeps (replenishing savings, offset pools) that a real person would not make as separate bank transfers.
- **Q6. Brokerage cash sleeves** (§7). File a separate issue, as proposed, or fold them into this design? *Recommend a separate issue*, because sleeves need design 142's per-holding machinery, not this account ledger.

## 9. As built

### Phase 1 (15 Dec 2026)

- **D1 departs from the text.** The ledger is a sibling observer, `account-rules/au/au-forex-observer.js`, not a parameter of the §988 one. The two share only the bracket protocol. The FIFO and weighted-average consumption is a few lines over plain lot arrays, replaced rather than edited so the undo log's shallow copy stays valid. Parameterising design 87's observer would have threaded its USD-basis fields, its rate direction, its DISPOSE default and §988(e) through every branch. Those are what make it the US ledger. Design 87's file is unchanged.
- **Scope.** A pool is a `checking`, `savings`, `brokerage` or `offset` account, in a currency other than AUD, holding only cash. Retirement wrappers are out (design 143: the person holds a trust interest, not the deposit).
- **The gate (Q3).** The cross-border toolset projects `auForexMethod` and `auForexOpeningRate` only for a plan that starts in, or ever moves to, Australia. Other plans' state is unchanged and the observer has no keys. A balance the ledger first sees is seeded at `auForexOpeningRate`, the plan's opening rate.
- **The gross declaration.** `IntlTransferApplyReducer` (US→AU) declares `auForex: { accountKey, units }`, because its `topUpForDebit` can credit the same pool in the same reducer. Every other path is observed net. A credit and a debit of one pool inside one reducer, other than this one, nets before FIFO sees it.
- **Goldens.** 16 fixtures moved, by the four new fields only: `auForexMethod`, `auForexOpeningRate`, `auFxBasisAud`, `auFxLots`. Tests AUFX-1..7.
- **Cost, measured as the owner asked under Q3.** `perf-path.mjs --ab`, both trees in the scratchpad, both orders, telemetry off:

  | plan | this tree slower by |
  |---|---|
  | plan (40), the latest study config | +2.1%, +2.4%, +3.0% (three runs) |
  | the benchmark plan | +1.8% one order, +4.2% the other |

  Instrumented on plan (40), the observer is bracketed 114,144 times. 2,243 of those brackets move a pool, and their ledger work takes 3.9 ms. The remainder, about 10 ms, is the bracket itself: two state lookups before each reducer and two after, the same shape the §988 observer already pays. The FIFO lot arrays stay short (20 lots and 1 lot at the end of plan (40)). A cached account reference would remove the lookups, but undo writes an older record back under its key (`undo-log.js` `_restore`), and a cached reference would read the wrong balance. Q3's option (b), arrival-gated, would not help this plan: it is AU-resident for 39 of its 44 years. Phase 2 went ahead on this cost. Whether it stands is the owner's call.

### Phase 2 (15 Dec 2026)

- **Realisation.** A debit from a pool emits `AU_FOREX_REALISATION` (`stateKey`, `units`, `amount` in AUD, signed) while the first person is AU-resident and the account is not flagged `auForexPrivate`. The part of a debit that a credit to another pool takes in the same move is a transfer (Q5); the rest realises. The US tax module books `amount` into `auOrdinaryIncomeYTD`, to the deposit's owners, outside the Art. 22(2) removal set (D3). A loss is booked negative, as a deduction (s775-30). Tests AUFX-8..14.
- **Q4.** `auForexPrivate` is an account field (Accounts form: "Personal Spending (no AU forex)"), shown for checking, savings, brokerage and offset accounts. It is saved and projected only when ticked.
- **A defect found while measuring, and fixed.** A brokerage that is cash-only at the start can buy into a non-cash sleeve during the run. Pools are re-listed only at a `PERIOD_ADVANCE`, so for up to a period the ledger read equity price moves as withdrawals: 192 spurious events per path on plan (40). The observer now re-checks that a moving account is still a pool, and drops the ledger of one that is not. A pool first seen after the run starts is seeded at that day's rate; only the pools the plan opened with take the opening rate. Tests AUFX-15..16. **Design 87's §988 observer has the same shape** (re-listed at `PERIOD_ADVANCE`, not re-checked on a move) for an AUD brokerage that starts cash-only. It is not reachable on plan (40). Filed as #866 and fixed the same way 17 Dec (test CL-32). One golden, `au-single-homeowner`, lost the empty ledger fields of an inherited brokerage that starts empty and later holds equity; no §988 figure moved.
- **Goldens.** 16 moved by the realisations: AU ordinary income, then tax, instalment bases, FTC, and net worth by a few hundred dollars. The coverage manifest lists `AU_FOREX_REALISATION` as covered.
- **Cost.** Against the tree before this design, telemetry off, both orders: plan (40) +3.7% and +4.4%; the benchmark plan +3.3% and +4.2%. About 2.5 points is phase 1's bracket. About 1 point is the ~490 realisations a path emits, each a reducer run of its own (68,593 against 68,106).
- **T1 on plan (40)** (20 seeds, FX as saved; the numbers are in the study's `runs/`, not here). It is summarised for the owner's Q2 decision in the study's STUDY.md.
- **Cost accepted** by the owner, 15 Dec.

### Phase 3 (15 Dec 2026) — the \$250,000 balance election (Subdiv 775-D)

The owner asked for it after T1. It is a plan parameter, `auForexBalanceElection`, off by default, because the law's default is no election (s775-230 requires one in writing). Its decisions:

- **Q7. Which accounts it covers.** A *qualifying forex account* is one in a foreign currency whose primary purpose is to facilitate transactions (s995-1 (a), (c)(i)). The model reads (c)(i) as a checking account, or the account each country's spending debits: the one flagged Transaction Account or, with none flagged, the savings fallback (design 55 §7). A brokerage's cash sleeve is not covered. The election covers all of them. s775-230 lets a taxpayer pick a subset, but the model offers no per-account choice. The list is projected into state as `auForexElectionAccounts`.
- **Q8. The threshold's rate.** s775-245(4) translates A\$250,000 "at the average exchange rate for the third month that preceded the income year". For a 1 July year that is April: June is the first month before it, May the second, April the third. The observer averages the AUD-per-USD rate it sees on each April day it runs, and sets the year's limit on 1 July. With no April seen, for example in the plan's first year, it uses the last limit rate, or else the plan's opening rate.
- **Q9. The buffer.** The total is the elected accounts' combined credit balance. Above twice the limit, they fail. Between the limit and twice it is an *increased balance period*, relieved per s775-245(3)'s table: the first period of an income year for its first 15 days (items 1, 3), measured from its start in the year before if it ran across 1 July (items 2, 4); the second only if the first was 15 days or less (items 5, 6); never a third. Debit balances are not modelled, because a pool never goes negative.
- **Q10. Passing.** While the accounts pass, a debit from an elected account realises nothing (s775-250). The test uses the balance before the move, then the move's own balance decides the status from that point on.
- **Q11. Entering and leaving.** When the accounts start to pass, s775-255 deems the rights ceased and reacquired, and its note says event 2 happens. When they cease to pass, s775-260 moves the tax recognition time of each right to that moment. Either way the lots restart at that day's rate, and the observer writes the account as a new record (undo, design 139 §4.2). **Decided 18 Dec 2026 (#881): the entry event is taxed.** The Act alone doesn't settle it, because s775-250 disregards an event-2 result when the account passes "at the time of the event". The explanatory memorandum does: s775-255 "ensures that any gain or loss which accrued during the period of breach is brought to account upon re-entry" (EM to the 2003 bill, para 2.304, `docs/au-tax/EM-2003-NBTS-TOFA-Bill-No1.txt`). So `rebase` books each elected pool's balance from its basis to that day's rate on a false→true flip. The status first becoming known at plan start is not an entry: the election is taken to be in force from before. **Residency:** the limited balance test reads balances, not residency (s775-245), so the election runs in every year of the plan. Arriving in Australia is not the accounts starting to pass, and the April rate is tracked before arrival. An entry while no one is resident restarts the basis and books nothing, as every other Div 775 result does then. Tests AUFX-33 and AUFX-34; golden `au-forex-election` regolded.
- **Q12. The clock.** Time moves the test as well as money does: 1 July sets a new limit, and the 15 days run out. The observer advances the election once per simulated day it brackets. Residency doesn't move it (Q11, as decided in #881). A buffer that runs out with no event in between is caught at the next bracketed event, which on a monthly-FX plan is at most days later.
- **Tests and golden.** Tests AUFX-17..23 cover the pass, the fail and its s775-260 restart, the 15-day relief, the second and third periods, the April rate, an uncovered account, and the account list. Golden `au-forex-election` runs the default plan across the 2031 move with the election on. No other golden moved.
- **Cost.** With the election off (every existing plan), against phase 2, telemetry off, plan (40): +0.1% and −0.7%, both orders, i.e. none. The election's own cost is paid only by a plan that turns it on.
- **T2 on plan (40), election on** (20 seeds; numbers in the study's `runs/`). The checking account passes every year on most paths, and the median path books nothing. A few paths hold more than the limit for years, and there Div 775 applies as before, measured from the day the account stopped passing.

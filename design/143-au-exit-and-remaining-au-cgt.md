# 143 — Leaving Australia: CGT event I1, the s104-165 election, the return, and the remaining AU CGT gaps

**Status:** PROPOSED 8 Dec 2026; phase 6's #787 BUILT the same day. #840 (§10, Q14) BUILT 10 Dec 2026. A plan for issue clusters #831 (AU exit) and #832 (AU CGT
2027 gaps), written to be picked up in a later session. The owner answered Q1–Q9 (§9) on
8 Dec 2026. Two answers changed the plan: part-year residency (#440) is now in scope (phase 1b),
and moves are a table that can go back and forth (phase 1a). Those answers raised Q10–Q13,
answered the same day (§9.2); the state-tax part went to #839. **Phases 1a, 1b, 2, 3, 4 and 5
are BUILT (§4), and so is phase 6 (#787, #788, #789).** Phase 0 is BUILT (#776, commit 925d3264). #781's research is
answered in §3 from the sources on disk.

Issues covered: #777, #778, #779, #836 (the exit), #781 (research), #440 (part-year
residency), #788, #789, #787 (the 2027 gaps). Adjacent and deliberately outside this design:
#835 (Div 775 on USD cash), #780 (PFIC), #662 (downsizer thresholds), #690 (super components).
§8 says why each stays out.

## 1. The problem

The model has one residency move: US→AU on a 1 July (`moveDate`). Everything an Australian
resident owes on **leaving** is missing:

- **CGT event I1** (s104-160): every CGT asset that is not taxable Australian property is
  treated as sold at market value when residency ends. Nothing books it.
- **The s104-165 election**: a person can choose to disregard I1 on all of them. The assets
  then stay inside Australia's CGT net until sold or until the person returns. There is no
  election and no per-asset trace of one.
- **Div 230 bonds** (s230-490, #836): a deemed disposal at fair value just before departure.
- **While away:** an elected asset sold while US-resident is taxed only by the US (treaty
  Art 13(6)).
- **On return:** s855-45 steps up only assets that were not elected or were bought while
  away. Today it would step up everything.
- **The 2027 reform's residency tests** per asset (#779): indexation (s114-25), the 1 July
  2027 deferral (s112-155(1)(d)) and the discount (s115-105/115-115) all change once an
  owner has been a foreign resident.

Two limits on how a move is authored also have to go:

- **One move, one direction.** `moveDate` is a single scalar. A household that leaves, comes
  back and leaves again cannot be written down at all.
- **1 July only** (design 117 D5). Real moves happen on any day. The pin exists because a
  part-year resident's tax was not modelled (#440), and the departure needs the same rules.

Until phase 0, a plan that started in AU with a move date silently re-ran the entry step-up
(#776). It now refuses the move and says so; that guard comes out when phase 1a lands.

## 2. The law, from disk

ITAA 1997 compilation 266 (`docs/au-tax/ITAA-1997/C2026C00324VOL*.txt`); treaty, protocol and
Technical Explanations in `docs/us-tax/`. For part-year residency, fetched 8 Dec 2026 by the
Federal Register route in `docs/au-tax/SOURCES.md`: the Income Tax Rates Act 1986, compilation
66 (`docs/au-tax/ITRA-1986/C2026C00300.txt`), and the Medicare Levy Act 1986, compilation 53
(`docs/au-tax/MLA-1986/C2026C00295.txt`).

| Rule | Where | What it decides |
|---|---|---|
| s104-160 I1 | VOL03:13001 | (1) happens when you stop being a resident; (2) **time = when you stop**; (3) every CGT asset owned just before, **except** TAP under items 1 or 3 of s855-15 (Australian real property, and the like); (4) gain = market value − cost base, **loss** = reduced cost base − market value; (5) pre-CGT assets disregarded. |
| s104-165 election | VOL03:13048 | (2) an individual may disregard I1 gains **and losses** from **all** assets (all-or-nothing, per person); (3) each is then TAP until it is disposed of or **you become a resident again**. The note points to s104-166 IT(TP)A 1997 for short-term residents. **Not on disk.** |
| s855-45 entry | VOL09:36569 | (1)(a) excludes TAP: an elected asset is TAP "until … again becoming an Australian resident", so it is excluded from the step-up and keeps its original cost base and acquisition date. (2) market value becomes the first element of the cost base; (3) deemed acquired at entry. |
| s112-155 2027 deemed sale | VOL03:20168 | (1)(c) the asset must be held until a "realisation event"; (1)(d) s115-105 must not apply to the gain. |
| s977-5 realisation event | VOL10:8399 | "a CGT event (except CGT event E4, CGT event E10 and CGT event G1)". **I1 is one.** |
| s114-25 indexation | VOL03:21275 | (2) no foreign-resident day in the testing period [later of 1 July 2027 and acquisition, CGT event]. |
| s115-105 / s115-115 discount | VOL03:22425 / 22620 | any foreign-resident day in the discount testing period after 8 May 2012: discount % = resident days ÷ (2 × days held). |
| s118-110(3) main residence | VOL03:26564 | a foreign resident at the CGT event loses the exemption (excluded foreign resident, or no life event). Already modelled: `main-residence.js`. |
| s855-10 foreign resident | VOL09:36074 | a foreign resident (just before the event) disregards a gain or loss on an asset that is not TAP. |
| s118-305 super | VOL03:28581 | gains on rights to a superannuation fund are disregarded. A US IRA is not one (*Baker* [2015] AATA 469, `docs/au-tax/AATA-2015-469-…txt`); 401(k)/Roth by the same reasoning (§10). |
| s118-5 / s118-10 | VOL03:25382 / 25389 | a car's gain/loss is disregarded; so is a collectable's whose first cost-base element is \$500 or less. |
| ITRA s3 "resident taxpayer" | ITRA:420 | anyone who is not a *prescribed non-resident*, i.e. not a non-resident "at all times during the year" (ITRA:378). **A part-year resident is a resident taxpayer for the whole year:** resident rates on the year's whole taxable income. |
| ITRA s18 part-year residency period | ITRA:1404 | (1)(a) resident from 1 July, ceasing during a month: the period runs to the **end of that month**; (b) starting during a month: from the **start of that month** to 30 June; (c) both in one year. (2)(b) a whole year is not a part-year period. |
| ITRA s20(1) pro-rated threshold | ITRA:1445 | with one or more part-year periods, the tax-free threshold becomes (threshold − \$4,736) + \$4,736 × months in a part-year period ÷ 12. |
| MLA s9(1) | MLA:827 | the Medicare levy is reduced by the share of the year's **days** on which the person was a *prescribed person*. |
| ITAA 1936 s251U(1)(d) | ITAA-1936 VOL04:834 | a person is a prescribed person for a period during the whole of which they were a non-resident. |
| s61-110(1)(a) LITO | VOL02:22348 | the offset is for an individual who is a resident "at any time" in the year. No pro-ration. |
| s230-490 | VOL05:23243 | Div 230 financial arrangement: disposal and reacquisition at fair value on a change of residence (#836). |
| Treaty Art 13(5)–(7) | Protocol-2001:640–660 | (5) the other State may treat a departure deemed sale as a sale and reacquisition; (6) an individual who elects to defer is taxable on the later sale **only** in the State they now live in. |
| Savings clause Art 1(3)–(4) | Convention-1982:217–231 | the US may tax a citizen as if the treaty did not exist, except Art 22, 23, 24, 27(1) and a few others. **Art 13(5) and 13(6) are not excepted.** |
| Art 22(1), 22(4), 27(1)(c) | Convention-1982:897, 1058 | 22(1) the US credit is "subject to the limitations of the law of the United States"; 22(4) for a citizen resident in Australia the US credits the AU tax left after 22(2); 27(1)(c) re-sources income "to the extent necessary" to give effect to 22(4). |
| Reg. §1.861-20(b)(9), (d)(2)(ii)(C) | CFR-26-1.861-20 lines 12, 41 | a **foreign law disposition** (a deemed disposal the US does not recognise) puts its tax in the category a US sale of the property would fall in, in the US year the tax is paid or accrued. |
| Form 1116 instructions | line 1704 | regular tax liability for the credit "does not include the section 1411 net investment income tax." |

## 3. #781's four questions, answered from disk

**Q4b — is I1 a realisation event for the 2027 rules?** Yes. s977-5 makes every CGT event
except E4, E10 and G1 a realisation event. For a person resident throughout, s115-105 does
not apply to an I1 gain, so s112-155(1)(d) holds. **I1 realises the deferred 2027 gain** in
the year of departure, like a sale. An *elected* asset is not realised by I1, because the gain
is disregarded. Its deferred gain waits for the real disposal, and s112-155(1)(d) is tested
then (phase 5).

**Q4a — which income year is a departure in?** s104-160(2): the time of I1 is when residency
stops. **Decided (owner, Q1, 8 Dec 2026): any day, with #440 built here.** A move's date is the
first day in the new country, so residency ends at the **end of the day before**. I1, the
Div 230 deemed disposal and any 2027 deferred gain are booked then, at that day's market
values, into the income year that contains it. That year is a part-year resident year: a
resident taxpayer for the whole year (ITRA s3), with the pro-rated threshold (ITRA s20) and a
reduced Medicare levy (MLA s9). A departure dated 1 July is the old convention exactly: the
deemed disposals land on 30 June in the last resident year, and the next year is wholly
non-resident.

**Q1 — can the I1 tax be credited in the US, and when?** The mechanism is settled. I1 is a
foreign law disposition (§1.861-20(b)(9)). Its AU tax goes to the category a US sale would
fall in: **passive**, foreign-source, in the US year it accrues. The US recognises no income
that year, so the tax mostly banks as a §904(c) carryforward. It can be used only against
foreign-source passive limitation in the next 10 years. What stays open is whether Art 27(1)(c)
re-sources income for a carried-forward credit after a return to AU. The text says "to the
extent necessary to give effect to" 22(4), and neither Technical Explanation addresses
carryforwards. **The question is bounded.** In an AU-resident year the current AU tax on the
same gains usually fills the limitation, because AU rates exceed US rates, so a re-sourced
carryforward finds little room either way. Model: stage I1 tax directly into the passive basket
(`ftcCurrentPassive`) rather than through the general/passive split at
`us-tax-rates-base.js:1155`. Re-source current-year income only, as today. Record the
carryforward reading as unverified.

**Q2 — Part IVA on "sell and rebuy while abroad".** Unresolved, and not a modelling question.
TR 2008/1 (`docs/au-tax/ATO-TR-2008-1-Wash-Sale-Part-IVA.txt` ¶10–13) treats a wash sale's tax
benefit and the s177D dominant-purpose test as questions of all the facts. A sell-and-rebuy
lever can be built, default off. Its result must be labelled "subject to Part IVA (TR 2008/1);
not modelled", never presented as a saving.

**Q3 — NIIT under the treaty.** Unresolved from disk. Form 1116 excludes NIIT from the
liability the credit offsets. Art 22(1) is "subject to the limitations of the law of the United
States", so **while US-resident there is no credit**. Art 22(4) (AU-resident citizen) does not
repeat that qualifier, and Art 2(1)(a) as amended covers "the Federal income taxes imposed by the
Internal Revenue Code", so an argument exists for the AU-resident years. Court decisions on other
treaties exist; none is on disk. Model as today (no credit). Before any switch is offered, fetch
those decisions into `docs/us-tax/` and decide from the text.

## 4. Phases

Every phase keeps a plan with no departure **byte-identical** (whole-state goldens). Each
phase is measured on a departure plan in the study directory, not here.

**Phase 0 — BUILT (#776).** A plan starting in AU does not schedule the US→AU move; Move Date
is inert with a reason; the reducer refuses to step up an all-AU household again.

**Phase 1a — BUILT 8 Dec 2026** (branch `design-143-phase-1a`: engine 25cea592, editor in the
next commit). Three departures from the plan below, each for a reason:
- *The legacy `moveDate` is not migrated into a row.* A cfg reaches the engine by several roads
  (the loader, a Monte Carlo or Opt param bag applied before the loader, the sweep harvest), and a
  migration any one of them skipped would leave the date silently inert. It stays as one move to
  AU, compiled to exactly the graph it had; the loader rejects a plan that sets it beside rows.
- *`i1Electors` and the departure handler move to phase 2,* where they first do something. A
  field or a handler that books nothing would be an inert lever.
- *The 12 goldens with a move changed,* by the 8 `residencyHistory` fields each and nothing
  else: the history is written on every move, including the legacy one.

Found and fixed while building: leaving Australia has to undo the design 122 expense freeze. A
RESIDENCE figure is re-based out of AUD at k = frozen rate ÷ (base × PPP today); with PPP off,
k = 1. Measured on a US→AU→US→AU run with unequal inflation: the real figure holds at its
authored level through every move.

**Phase 1a (as planned) — a residency-moves table (still 1 July; no tax yet).** Decided (owner, Q2): a
household can move back and forth any number of times, so moves are a table, not scalar dates.

*The record.* A new cfg record type `residencyMove` on `cfg.residencyMoves`, one row per move,
built with the row-list editor like `job` (design 116):

| Field | Type | Meaning |
|---|---|---|
| `id` | text | Stable id; the generated-param key uses it. |
| `date` | Date | The first day in the new country. Anchored to 1 July in 1a; the anchor is removed in 1b. |
| `country` | select `US` / `AU` | The destination. |
| `usState` | select | For a move to the US only: the state lived in on arrival. Empty keeps the person's current `residencyState`. The year of the move is #839. |
| `i1Electors` | checkset of people | For a move out of AU only: the people who make the s104-165 election on this departure (Q10). Swept as `move.<moveId>.elect.<personId>`. |

The rows are household-wide: every person moves on the row's date, as `moveDate` does today.
Moves for one person alone are not in this design (Q13).

*The namespace.* `move.<moveId>.date` is a generated per-record param (design 55): added to
`GENERATED_KEY_PREFIXES`, cascaded onto the row by the loader, and sweepable in MC and Opt
with the 1 July anchor. Dates are absolute, not gaps from the previous move: an absolute date
is what the author and the reports mean. Each row's sweep range is bounded by its neighbours'
dates, and the loader errors on any order the rows cannot have (below), as the backstop.

*Loader checks* (errors, not warnings: an inert move is a silent wrong answer). The rows are
sorted by date. Each row's `country` must differ from the residency in force before it,
starting from `startingResidency`. No two rows may share a date. `usState` is only allowed on a
move to the US, and `i1Electors` only on a move out of AU.

*Migration.* `moveDate` becomes a single `country: 'AU'` row, with a fixed id, in the loader's
year/date migration step (design 117's precedent). Every sweep axis, opt variable and study
config keyed `moveDate` is rewritten to `move.<id>.date`. The event, its date and the handler
are unchanged, so the run is byte-identical. If the params snapshot in state carries the old
key, the goldens move only there: re-gold and read the diff. `stateMoveDate` stays as it is
(#839 covers state tax in the year of a move).

*Mechanics.*
- one `CHANGE_RESIDENCY` event per row, carrying `to`. `ChangeResidencyApplyReducer` takes the
  destination from the action. Inbound is today's step-up, gated per phase 4. Outbound it flips
  residency, stamps `residencySinceMs` and does **no** step-up;
- a departure handler at the end of the day before each move out of AU, ordered **before**
  any AU settle that day. It books the deemed disposals (phases 2–3);
- an append-only `people[*].residencyHistory: [{ fromMs, country }]`, seeded at start and
  written by every move. Phase 5 reads it instead of per-lot day counters (§6), and phase 1b
  reads it for part-year months and days;
- phase 0's guard (refusing the move for a plan that starts in AU) is removed. An AU start with
  a move to the US is now a departure.

*Audit.* 73 source files read a person's `residency`. Most test it on the day they run, and
those follow the flips unchanged. The ones to find and fix assume the household moves once,
US→AU, and never back: for example `_movesOutOfAu`, the residence inflation index behind
`monthlyExpenses` (`inflationAccumulator.RESIDENCE`), the settlement currency, and the US source
rule at `us-tax-module-2026.js:783`, which "follows `moveDate`". Phase 1a starts with that list
and pins each item with a test.

Tests: AU→US→AU→US on one plan; the AU side treats the household as non-resident between the
moves (non-resident brackets, no FITO) and resident again after the return; a plan with only
`moveDate` is byte-identical after migration; each loader check fires.

**Phase 1b — BUILT 8 Dec 2026** (branch `design-143-phase-1a`). As planned, with these notes:
- `tax/au/au-part-year.js` reads the months (s18) and non-resident days (MLA s9) off
  `residencyHistory`; the settle hands them to the person's return as `auPartYear`, and the
  return carries them back as `partYear`. A year spent in one country gets nothing, so every
  golden is byte-identical.
- Only the rows lost the 1 July anchor. The legacy Move Date keeps it, so plans that use it
  are unchanged.
- The Monte Carlo date row honoured a reach only for anchored dates. Unanchored, a draw
  could reorder two moves and fail the load, so it now honours the reach in months.
- Each income stream's accrual was checked: every emitter stamps `residency` from the person
  on the day, and the AU bond-redemption stamp is resident-only.
- **Not modelled, flagged:** (1) the s18(2)(a) eligible-pensioner exclusion. Our
  `incomeSupportRecipient` flag cannot tell an eligible pension (Age Pension) from a payment
  outside the definition (JobSeeker, Part 2.12). (2) A resident stay inside one calendar
  month fits none of s18(1)(a)–(c) as written; the model counts that month. (3) The AU return
  document does not yet show the part-year months and days, though `partYear` is on the
  return's data.

**Phase 1b (as planned) — part-year residency, any day (#440).** Decided (owner, Q1): moves may fall on any
day. The `dateAnchor` on `move.<id>.date` comes off, and the AU settle learns the part-year
rules. All of the following read `residencyHistory` at the 30 June settle:
- **Rates.** The person is a resident taxpayer for the year (ITRA s3), so resident brackets
  apply to the year's whole taxable income. What is assessable is unchanged: worldwide income
  while resident, and AU-source income while not. AU income accrual is already gated by
  residency on the day (#440's own note); the phase checks each income stream for that.
- **Threshold.** ITRA s20(1): (threshold − \$4,736) + \$4,736 × part-year months ÷ 12. The
  months follow s18: a resident period counts from the start of the month it begins to the
  end of the month it ends, and a year can have more than one (leave and return in one year).
  The \$4,736 is projected with the threshold, at inflation plus `auBracketIndexSpread` (Q12).
- **Medicare levy.** MLA s9(1): reduced by the share of the year's days on which the person
  was a non-resident for the whole period (s251U(1)(d)).
- **LITO** is unchanged: s61-110(1)(a) needs residency "at any time" in the year.
- **The US side** needs nothing: a citizen is taxed on the calendar year either way.
- **Market values** for a deemed disposal on a day that is not a month end are the latest
  prices the model holds on that day.

A plan whose moves all fall on 1 July has no part-year residency period (s18(2)(b)), so it is
byte-identical.

Tests: a move on 15 March into AU taxes the year with 4 months of the \$4,736 and the levy cut
by the non-resident days; a departure on 10 October and a return on 2 May in one year give two
periods (s18(1)(a) and (b)); a 1 July move is byte-identical.

**Phase 2a — BUILT 8 Dec 2026** (branch `design-143-phase-1a`): I1 and the election for
brokerage lots. Phase 2 is built in four slices: 2a brokerage lots, the election and its
lever; 2b standalone collectibles, company equity and US real property; 2c the I1 tax into
the US passive basket; 2d the worksheet rows. What 2a does and where it departs from the plan:
- `tax/au/au-cgt-event-i1.js`. One `AU_CGT_EVENT_I1` per authored move to the US, dated the
  last resident day, in order band 80 (after the day's income, before instalments and
  settles). Each brokerage account is measured by the sale path's own FIFO over every lot at
  market value, and one `AU_CGT_I1` per non-electing owner carries their ownership share. The
  AU module books it signed, with the Div 115 slice, the FY2027 real bucket and the s112-160
  deferred gain. Nothing is booked on the US side, and nothing goes into the FITO removal set.
- **A phase 1a defect, found and fixed here.** The s855-45 step-up skips any lot that
  already has an AU cost base. So on a return every lot kept its first arrival's base, and
  phase 1a's test replaced the service with a mock and missed it. Phase 2 fixes it at the
  departure, where the law puts it. A lot I1 realised loses its AU acquisition (base, date,
  price level, AUD rate and pre-2027 base), so a return steps it up afresh and the realised
  deferred gain cannot book twice. An elected lot keeps its base, pinned, so the return skips
  it, as s855-45(1)(a) requires of taxable Australian property. Phase 4's "on return" rule
  therefore holds for lots already.
- **The stamp is a map,** `auElected: { [personKey]: ms }`, not `{ personId, ms }`: a joint
  lot can have one elector and one non-elector.
- `i1Electors` is a checkset column in the editor. Each person's choice is the lever
  `move.<id>.elect.<personId>`, which decodes to id `<id>.elect`.
- **Limits, flagged:**
  (1) Lots carry one AU base, not one per owner, so a joint lot with one elector is pinned
  for both. The non-elector's share is not stepped up on return.
  (2) Bonds are outside I1 until phase 3. Whether I1 reaches a nominal (s26BB) bond is
  unread. Bond lots therefore keep their AU base across a departure and are not stepped up
  on return. *Resolved 9 Dec 2026 (#842): I1 reaches it; see phase 3 limit (2).*
  (3) A departure dated exactly 1 July 2027 meets the 2027 deemed sale first. The period
  advance runs before the move that day, so the household is still resident and its lots
  are stamped.
  (4) IRA, 401(k) and Roth accounts are excluded pending #840 (Q6).
- New golden `au-departure-i1`; every other fixture is unchanged.

**Phase 2b — BUILT 8 Dec 2026:** standalone collectibles, company equity and US real property.
- Each is measured by its own sale path's arithmetic at market value. Collectibles and company
  stakes use the sale reducers' AU base, indexation and term split, with the s118-5 and s118-10
  collectable exemptions, so an exempt asset has no I1 result. US property goes through
  `usPropertyAuMeasure`, which was lifted out of `UsHouseSaleApplyReducer` unchanged, so I1 and
  a sale share one measurement: the main-residence exemption, the 2027 dwelling deferral and
  indexation. The s112-160 deferred gain of a scalar rides on the action, as on a sale.
- Australian real property is taxable Australian property, which s104-160(3) excludes (item 1
  of s855-15). It is not measured and keeps its base.
- The restamp clears or pins the asset record itself. Clearing also drops a property's
  `auDeemedSale2027` record, since I1 realised that deferral. This closes the phase 1a return
  defect for every asset I1 reaches. Bonds still have the defect (phase 3).
- **Flagged:**
  (1) A US property with no AU base books nothing, on a sale or at I1. That covers one bought
  while resident and one owned by a plan that starts in Australia. This is a pre-existing gap
  in the sale path: #841.
  (2) The I1 action carries the raw signed term split. For a property whose main-residence
  exemption covers the gain, that split shows a gain while `auGain` is 0. The booking takes
  `auGain` (`characterizeAuCapitalGain`), exactly as for a sale, so nothing is mis-taxed.
  Phase 2d's worksheet rows must read `auGain`, not the raw split.
  (3) The collectables loss quarantine (s108-10(1)) is applied on the worksheet only, for an
  I1 loss as for a sale's loss.

**Phase 2c — BUILT 8 Dec 2026:** the I1 tax into the US passive basket (§3 Q1).
- **The ledger.** Each `AU_CGT_I1` booking is wrapped (`withI1Ledger`) to record, per person,
  what it added to each AU capital bucket: nominal, discountable, deferred, real and gross
  losses. The ledger is `auPersonI1YTD`, which the AU settle resets. It diffs the buckets
  rather than restating the booking, so the 2027 module's real bucket is covered without a
  second copy of its arithmetic.
- **The slice.** In a year with a ledger, the AU settle handler runs `computeAuTaxPerPerson`
  a second time on `withoutI1(state)`. Each person's slice is their liability less that
  counterfactual, floored at 0. The settle action carries the total as `i1Tax`. A year
  without I1 runs the one computation it always did.
- **The staging.** The settle reducer stages that slice, capped at the creditable tax (Div 293
  still excluded), into `ftcCurrentPassive`. That pre-split field was in the US reset list but
  nothing wrote it; the US limitation already adds it to the passive basket. Only the rest of
  the tax goes into `ftcCurrentForeignTax` for the income-mix apportionment. The total staged
  is unchanged; only the basket moves.
- **Flagged:**
  (1) The household-total settle path, used when no per-person income exists, prices no
  slice. Its I1 tax is apportioned with the rest, as before 2c.
  (2) Per §3 Q1, a later Art 27(1)(c) re-sourcing of the carryforward is not modelled.
  Current-year income alone is re-sourced, as today. The carryforward reading stays
  unverified.

**Phase 2d — BUILT 8 Dec 2026:** the worksheet rows. Phase 2 is complete.
- `_extractAuDisposals` (`tax-document-registry.js`) takes `AU_CGT_I1` as a disposal of an
  AU-resident owner. It gets one row per asset per person, described "CGT event I1 —
  <asset>" and dated the last resident day.
- **Category.** The action carries `assetKind`, `assetCountry` and `isGold`, and
  `_i1Category` places the row by the rules the asset's sale uses: AU brokerage under
  "Listed shares (ASX)", US brokerage and company stakes under "Other shares", bullion under
  "Other CGT assets", a true collectable under "Collectables", and US property under "Other
  real estate".
- **The 2b concern is met by construction.** The rows are split by `characterizeAuCapitalGain`,
  as every sale row is, so a main residence I1 fully exempts shows proceeds equal to its cost
  base and no gain. An I1 row names its one taxpayer, so even a zero-gain row is placed by
  `personKey`, not by ownership inference.
- **The label survives the modal.** The tax-document modal swaps a row's description for the
  asset's display name (design 70), which would drop "CGT event I1". The keyed cell carries
  the label as a `prefix`, which the modal keeps in front of the name. Every other row is
  unchanged. Checked in the browser.
- The rows foot to the return's capital gains (EVT-I1-17).
- **Not in the CAPITAL_GAINS family, deliberately.** That family's report sums the US gain
  (`gain`), and I1 has none: the US recognises nothing.
- **As for a sale:** the s112-160 deferred gain is a line on the return summary, not on the
  row. The collectables loss quarantine (s108-10(1)) is the worksheet's existing rule.

**Phase 2 (as planned) — CGT event I1 and the election (#777).**
- Per-person election, as s104-165(2) is (owner, Q3). Each departure is its own I1 event with
  its own choice, so with more than one departure the choice belongs to the person **on that
  move**: `i1Electors` on the departure row (Q10).
- **Not elected:** for each owner, each non-TAP CGT asset they own (owner share per design 76):
  brokerage lots, standalone collectibles, company equity and foreign (US) real property. The
  gain or loss is market value at the end of the last resident day less the AUD cost base
  (design 142). The discount and
  indexation follow the existing per-lot character. The 2027 deferred gain is realised (§3 Q4b).
  AU real property is TAP and untouched. Retirement wrappers per Q6. Gains and **losses** both
  book: s104-160(4) and s102-5 netting.
- **Elected:** nothing is realised. Each such asset gets `auElected: { personId, ms }` (lots: on
  the lot; scalars: on the record). The stamp is what phases 4 and 5 read.
- **US side:** an I1 gain is a foreign law disposition. The AU tax attributable to it goes into
  the **passive** basket directly (§3 Q1), measured as AU tax with and without the I1 slice, the
  way the FITO counterfactual already works. The US books no income.
- The journal and AU CGT worksheet get an I1 row per asset (NAT 4151 tables read off the journal
  diff).

Tests: elect vs not on the same plan (gain realised once on the last resident day, vs zero with every lot
stamped); a TAP house untouched both ways; an I1 loss nets against a same-year gain; the I1 AU
tax lands in passive, not apportioned.

**Phase 3 — Div 230 on departure (#836).** For Div 230 lots (design 142 phase 4: TIPS and zeros
with more than 12 months to run), s230-490 books the s230-445 balancing adjustment on the last resident day
(AUD value − AUD base, ordinary income or deduction), in the same departure handler. A Div 230
lot is not an I1 asset: s230-20(4) (VOL05:15898) keeps a gain Div 230 takes into account out of every provision outside the Division. The election does not reach it: s104-165 covers CGT
assets only. The lot is reacquired at fair value.

**Phase 3 — BUILT 8 Dec 2026** (#836):
- **The event.** The same departure handler measures each brokerage account's Div 230 lots
  (`isDiv230Bond`: a TIPS or zero with more than 12 months to run) at fair value, by the
  redemption arithmetic: `auRedemptionResult` with market value in place of par, so AUD fair
  value less AUD base, plus any 2027 deferred gain. It emits one `AU_DIV230_DEPARTURE` per
  account. The US tax module books that with the redemption's own function
  (`bookAuTraditional`): ordinary income or a deduction, attributed by ownership, outside the
  Art 22(2) removal set.
- **The election does not reach it.** s104-165 covers CGT assets only, so an elector's Div 230
  bonds are settled like anyone's.
- **Reacquisition (s230-490(2)(b)).** `AU_CGT_I1_APPLY` carries `div230Accounts`, and the
  reducer clears each Div 230 lot's AU acquisition. Australia measures nothing on it while
  away, and a return re-stamps it at the return's fair value. The phase 1a return defect is
  now closed for these lots.
- **US credit.** The ledger (phase 2c) now includes `auPersonOrdinaryIncomeYTD`, and the
  booking is wrapped in it. The tax on the s230-490 amount, another foreign law disposition
  the US does not recognise, is staged to passive with I1's in the settle's `i1Tax`.
- **Scope, flagged.**
  (1) The same scope as a redemption: an AU resident's foreign-currency account
  (`auRedemptionContext`). That is where s230-490(1)(c) holds plainly, since a foreign bond's
  later gains are not assessable to a non-resident. An AUD-account Div 230 bond is not deemed
  disposed.
  (2) Nominal coupon bonds (s26BB) still get neither I1 nor s230-490. Whether I1 reaches a
  traditional security is unread, and until it is decided they keep their first arrival's AU
  base across a return: #842.
  *Resolved 9 Dec 2026 (#842), read from the Acts on disk.* I1 reaches a nominal bond. It is a
  CGT asset and not taxable Australian property, so s104-160(3) takes it in. s26BB(2)
  ITAA 1936 includes a gain only on a "disposal or redemption", which I1 is not, so no other
  provision includes an amount "because of the event" and s118-20(1) leaves the capital gain
  whole. The departure result is an ordinary capital gain or loss, discountable after
  12 months; the #806 carve-out to ordinary income is not applied. A later sale by the
  non-resident is a foreign-source s26BB gain, which is not assessable to them (s6-5(3)).
  The same reasoning reaches a TIPS outside Div 230 (12 months or less to run). I1 clears the
  lot's AU acquisition like any other realised lot, so a return steps it up.
  `isI1Lot` now admits every non-cash lot except a Div 230 bond.
- No golden moved; the default plan holds no Div 230 lot. Tests EVT-I1-18..21 (including one
  end to end, the plan's dated Treasury made a TIPS).

**Phase 4 — BUILT 8 Dec 2026** (#778). Most of the phase was already true. This slice
ends the election, keeps new money out of elected lots, and pins the rest with tests.
- **Sales while away needed no code.** Every AU CGT booking, on the US module's
  `STOCK_WITHDRAWAL_TAX`, `COLLECTIBLE_SALE_TAX`, `COMPANY_SALE_TAX` and `US_HOUSE_SALE_TAX`
  and on the AU module's own, is gated on `residency === 'AU'` on the day. That gate gives
  Art 13(6) for an elected asset and s855-10 for the rest. EVT-I1-24 pins all four. An
  Australian house sold while away is already pinned: MR-1 (the s118-110(3) denial) and
  EVT-33 (assessable at non-resident rates, no discountable slice).
- **The return ends the election** (s104-165(3)(b)). `endAuElection` drops the `auElected`
  stamp from every lot, collectible, company stake and property in the move into AU, and
  changes nothing else. The AU base was pinned at the departure, so the step-up passes the
  asset by. Its AU acquisition date, price level and AUD rate are the original
  acquisition's. A stamped collectible is now copy-on-write; an unstamped one is stepped up
  in place, as before.
- **New money while away.** A reinvestment vintage is one lot per bucket per year, and later
  payments in that year join it. After an elected departure, that year's vintage is elected,
  so the rest of the year's money would have taken its pinned base and missed the return's
  step-up. `vintageLotId` gives those payments a lot of their own (`<id>-2`), in both the
  equity and the coupon paths. Lot compaction already keeps them apart, because `auElected`
  is part of its fungibility key.
- **The US side** is untouched, as planned: no step-up at departure for a citizen.
- **Flagged, not fixed:**
  (1) Two other buy paths add money to an existing lot: the opportunistic rebalance's
  pro-rata buy, and a harvest's rebuy into the same lot. While away, that money joins an
  elected lot and keeps its pinned base. Both already blend holding periods for every
  purpose.
  (2) A sold collectible, stake or property keeps its record at value 0, stamp included.
  Nothing reads it, and a return clears it.
  (3) Indexation and the discount for an elected asset held through a foreign stint are
  phase 5 (s114-25, s115-115).
- Tests EVT-I1-22..26. No golden moved.

**Phase 4 (as planned) — while away, and the return (#778).**
- A sale of an **elected** asset while US-resident: AU tax 0 (Art 13(6), which the savings
  clause does not reach because it binds Australia, not the US). The US taxes it as a US-resident
  sale. The stamp is cleared when the asset is gone.
- A sale of a **non-elected, non-TAP** asset while a foreign resident: AU tax 0 (s855-10(1), VOL09:36074). This
  should fall out of the residency flip; a test pins it.
- AU real property sold while a foreign resident: the existing s118-110(3) denial, no discount
  (s115-115 at 0% for foreign days) and no indexation (s114-25). Pinned by a test.
- **Return:** `recordResidencyChange` skips lots and assets stamped `auElected` (s855-45(1)(a)):
  original AU base, acquisition date and AUD rate kept, stamp cleared. Everything else steps up
  as today, including lots bought while away.
- US basis: no step-up for a citizen at departure. Art 13(5) is not excepted from the savings
  clause, so the US base is untouched throughout.

Tests: a round trip keeps an elected lot's AU base and steps up a lot bought in the US; an
elected lot sold between the moves pays no AU tax.

**Phase 5 — BUILT 8 Dec 2026** (#779).
- **`tax/au/au-residency-tests.js`** reads an owner's residency spells: `residencyHistory`
  when they have moved, otherwise the two spells `residencySinceMs` implies, which is
  design 132's single interval. For one asset and one event it answers three questions:
  - **s115-105:** was there a foreign day after 8 May 2012 between the AU acquisition and
    the event?
  - **Case A:** was there one on or after the later of 1 July 2027 and the acquisition?
  - **s115-115:** resident days over twice the days held. Days before 9 May 2012 count as
    resident, by (3)'s formula.

  Moves are household-wide (Q13), so the primary person's spells answer for every owner.
  The tests run only for an AU resident with a foreign spell. Every other disposal takes
  the unchanged path, so no golden moved.
- **When s115-105 applies to a disposal on or after 1 July 2027,** s112-155(1)(d) undoes
  the deemed sale. The asset is measured from its kept `AU_PRE2027` base, with no deferred
  gain, and it is not indexed: s114-25 in Case A, s960-275(1B) in Case B. A Case A gain
  held 12 months from the original acquisition (s112-160(5)) is a discount gain at the
  s115-115 percentage. It books into the per-person Case A buckets a dwelling already uses
  (design 132 §7.5), as `auPost2027DiscountBase` and `auPost2027DiscountAllowance` on the
  action. Case B gets 0%, as decided on 14 Nov 2026. This also answers #779's last point:
  the 1 July 2027 stamp is a record the sale can ignore, as a dwelling's always was.
- **Where it runs.**
  - Lots: in the FIFO (`indexation.auSpells`), which is every path through it: the
    drawdown, both brokerage sale reducers, the rebalance and I1. The real lot carries
    the remainder of a partial sale, deemed sale and all.
  - Collectibles and company stakes: their sale reducers and the I1 measurement, through
    `auScalarReform`.
  - A harvest: its own lot arithmetic, with the same helper.
  - Dwellings: `ownerPassesS112_155d` and the Case A booking now read the spells. Without
    a history they give exactly the old answers.
- **Not modelled, flagged.**
  (1) A disposal before 1 July 2027 still takes the full 50%. Its discount follows the
  term split, and only a departure and a return both before that date reach it. The 2026
  dwelling path still reads `residencySinceMs`.
  (2) The s115-115(4) market-value choice, and temporary residents.
  (3) An asset with no acquisition date is taken as acquired on 9 May 2012, the most the
  owner could be denied.
  (4) Case A on a property at I1: `bookAuCgtI1` does not run the dwelling's Case A
  booking.
  (5) As before (design 132 §6), a foreign resident selling an AU dwelling gets no
  s115-115 discount.
- Tests RT-1..14, including one end to end. A stake elected on leaving and sold after the
  return takes Case A at about 44.5%. The same stake realised by I1 is stepped up on
  return and indexed as before.

**Phase 5 (as planned) — the reform's residency tests per asset (#779).** At an AU disposal, read the owner's
`residencyHistory` over the asset's holding period:
- s114-25: any foreign-resident day in [max(1 July 2027, AU acquisition), event] ⇒ no
  indexation. A lot stepped up on return has its AU acquisition at the return, so it indexes
  again.
- s115-115: discount % = resident days ÷ (2 × days held), for the discount slice (the deferred
  gain, and post-2027 Case A of design 132 §7.5).
- s112-155(1)(d) for lots and scalars, re-tested at the sale as design 132 §7.3 does for
  dwellings: if s115-105 would apply, the deemed sale did not happen. The gain is measured from
  the kept `AU_PRE2027` base under the post-2027 rules, with no deferral. This also removes the
  1 July 2027 stamp's assumption that its owner never leaves (#779's last point).

Tests: a lot held through a foreign stint loses indexation and gets the apportioned discount; a
lot whose owner never leaves is byte-identical.

**Phase 6 — the 2027 gaps (#832).**
- **#787** — BUILT 8 Dec 2026 (d63e81a2). s118-5 is a flag on the collectible (`auCgtExemption: 'CAR'`);
  s118-10 needs none, because the first element of the AU cost base is already on the record.
  Both disregard gain **and** loss. The au-single-homeowner golden's car stops paying AU CGT
  (re-gold and read the diff). US treatment unchanged.
- **#788** (decision Q7): the pre-2027 back-cast index for an asset the deemed sale never
  reached. BUILT 8 Dec 2026. Only a run that **starts** after 1 July 2027 reaches it: every
  earlier run is stamped by the period advance that opens the date. Such a run now gets a
  one-time event on its first day (`AU_CGT_DEEMED_SALE_LATE`) that applies the same stamp,
  with three changes:
  - **The value at 30 June 2027** is the author's when given: a security's
    `auPriceJune2027` × the lot's units, or an asset's `auValueJune2027` (property,
    collectible, company stake). Otherwise it is interpolated: constant growth from the AU
    cost base on the acquisition date to the value at the start, read at the date
    (geometric; linear from a zero cost). An undated lot takes its start value. The stamp
    records which (`auDeemedSale2027Source`, or `valueSource` on a dwelling's record).
  - **The July 2027 CPI level** is the start level deflated at the run's CPI rate.
  - **Depreciation and improvements** at the date are taken as those at the start.

  Why the fallback changed. A worked case: cost 100k (2020), 160k on 30 June 2027, 180k at
  a 2029 start, sold mid-2035 for 260k at 2.5% CPI. The law assesses about 95k. Indexing
  from July 2027 on the original cost (the first answer) assesses 138k, all of it inside
  the 30% minimum tax; the old back-cast 113k. Interpolation estimates 163k at the date and
  assesses about 93k. It is wrong only where the growth was uneven, and the author's value
  fixes that case.

  The back-cast remains for a pre-2027 asset nothing stamped (e.g. a foreign resident's at
  the start). FX: a foreign-currency asset is translated at the start's rate, since the
  30 June 2027 rate is not observed. Tests: `tests/unit/au-cgt-deemed-sale-late.test.mjs`.
- **#789**: s115-102 new residential dwellings. BUILT 8 Dec 2026. The definition is not on
  disk: s26-160(3) leaves "new residential dwelling" to a ministerial legislative instrument
  ((4) says what it may cover; (4A) says its purpose is adding to Australia's housing supply),
  and no instrument was found. So the property carries an author-stated flag,
  `auNewResidentialDwelling`, read only for an Australian dwelling, and the model applies the
  Act's consequences:
  - s112-155(1)(e): the 1 July 2027 stamp records `applied: false`,
    `reason: 'new-residential-dwelling'`, so there is no deferred gain.
  - s114-25(2)(a): a sale from 1 July 2027 is not indexed. The emitter sends the nominal gain
    as `auIndexedGain` and flags the action.
  - s115-100(a) and s115-102(1): the 2027 module books the gain into the Case A buckets at 50%,
    for an owner s115-105 does not reach (no foreign day after 8 May 2012 in the holding),
    held 12 months (s115-25). An owner s115-105 reaches takes Case A or B as before.
  - s119-5(2)(b): the gain is also booked in `auPersonPost2027NewDwellingYTD`. The rates net
    it for losses in proportion with the Case A base and take its post-discount half out of
    the minimum tax's base.
  - Not modelled: the s115-102(5) choice to index instead (indexation is rarely better than
    50%). A Tax Reform No. 3 Bill was reported to replace s26-160 with an in-Act definition
    (a new s960-590); if it passes, fetch it into `docs/` and revisit whether the flag can
    become a test.
  Tests: `tests/unit/au-cgt-new-dwelling.test.mjs`. Goldens unchanged, because no plan sets
  the flag.

## 5. What already exists (do not rebuild)

- Dual cost bases with per-country acquisition date, price level and the AUD rate (designs 36,
  62, 142).
- The 2027 deemed sale for lots, scalars and dwellings, with `AU_PRE2027` kept and
  `deemedSaleHolds` for dwellings (design 132).
- Non-resident AU brackets and withholding (`au-tax-rates-base.js`).
- The s118-110(3) foreign-resident main-residence denial (`main-residence.js`).
- §904 baskets with 10-year vintage pools, the §865(g)(2) test, Art 22(4)/27(1)(c) re-sourcing
  and the 22(4) floor (#772).
- The FITO with/without counterfactual pass that phase 2's I1 credit staging can reuse.

## 6. Decisions made in this plan

- **Residency history, not per-lot day counters.** Days resident within a holding period are a
  function of the owner's moves and the lot's dates. A per-lot counter would have to be advanced
  on every lot on every day. A short append-only list per person is exact and costs nothing
  while no one moves.
- **A move's date is the first day in the new country.** Residency ends at the end of the day
  before, and the deemed disposals book then. One convention for both directions. On 1 July
  it is the old 30 June / 1 July split, with no part-year year.
- **Moves are a table, not scalar dates** (owner, Q2). A fixed pair of departure and return
  dates cannot describe a second departure, and the table costs one generated namespace.
- **Part-year residency is built here** (owner, Q1). The history list is the state #440 said
  it lacked, so the extra cost is the settle rules alone, and the departure needs them anyway.
- **The I1 credit goes straight to passive.** §1.861-20(d)(2)(ii)(C) decides the category from
  the property, not from the year's income mix.
- **Stamps, not a parallel asset class.** An elected asset is the same lot with a flag, which
  is what s104-165(3) does: it changes the asset's TAP status, not the asset.

## 7. Order and size

0 → 1a → 1b → 2 → 3 → 4 → 5 is a chain: each phase needs the one before. 1b could follow 2
instead (I1 on 1 July needs no part-year rules), but it would then have to revisit 2's dates.
Phase 6 is independent and can go anywhere; #787 is a good warm-up. Rough size by analogy with
design 142's phases: phase 1a medium-large (the table, its editor, the namespace, the migration,
the reducer, the history and the residency audit), phase 1b small-medium, phase 2 large (every asset kind, the election,
the credit staging, the worksheet), phase 3 small, phase 4 medium, phase 5 medium, phase 6 small
each.

## 8. Adjacent issues kept out

- **#835 Div 775 on USD cash.** Needs its own design. Whether a departure triggers anything for
  foreign currency (I1, or a Div 775 event) was not read for this plan; #835's design must
  answer it before phase 2 treats USD cash as outside I1.
- **#780 PFIC.** A US-side rule for AU-domiciled funds, independent of where the owner lives.
  Its advisory (phase 1 of that issue) is worth doing before any study that holds AU funds.
- **#662 downsizer, #690 super components.** Unrelated to residency.

## 9. Questions for the owner

### 9.1 Answered 8 Dec 2026

| Q | Question | Answer |
|---|---|---|
| 1 | Departure income year: book I1 at 30 June into the last resident year, keeping #440 latent? | **No: build #440 here.** Moves may fall on any day, and the departure year is a part-year resident year (§3 Q4a, phase 1b). |
| 2 | Authoring: two scalar dates, or a residency-moves table? | **A table**, because a household may move back and forth (phase 1a). New namespace `move.<moveId>.date`. |
| 3 | The election's home: a per-person field? | **Per person.** With repeated departures this becomes per person per departure (Q10). |
| 4 | Part IVA lever: build it, or wait until a study asks? | **Either.** It is built with phase 4, because Q9's study has a sell-abroad arm that needs it. Default off, labelled as in §3 Q2. |
| 5 | NIIT: no credit, and fetch the case law before any switch? | **Agreed.** |
| 6 | IRA/Roth at I1: exclude for now and file the research? | **Agreed.** File the research issue when phase 2 starts. |
| 7 | #788: author-stated 30 June 2027 value, with indexing from max(acquisition, 1 July 2027) as the fallback? | **Agreed**, then revised 8 Dec 2026: the fallback is interpolation, not indexing (see phase 6). |
| 8 | s104-166 (short-term residents): fetch IT(TP)A 1997 or record as out of scope? | **Out of scope for now.** Back-and-forth moves make short stints more likely, so revisit it if a study has one. |
| 9 | The study: paired MC of elect vs not vs sell-abroad, departure and return dates as levers? | **Agreed.** With the table, the levers are the `move.<id>.date` keys. |

### 9.2 Raised by those answers, answered 8 Dec 2026

| Q | Question | Answer |
|---|---|---|
| 10 | The election with more than one departure: per person on the person record, or per person per departure? | **Per departure.** `i1Electors`, a checkset of people on the departure row. The sweep axis is a generated boolean `move.<moveId>.elect.<personId>`. |
| 11 | US state tax on a move | **Filed as #839, outside this design.** The move row carries `usState` so a return picks a state. |
| 12 | Indexing the ITRA s20 \$4,736 | **With the threshold**, at inflation plus `auBracketIndexSpread`. When brackets are frozen, both stay at the Act's figures. |
| 13 | Moves for one person | **Household-wide only.** A `personIds` column can be added later without migrating the rows. |

Q11's detail, corrected after the question was first written: state income accrues only while
the primary person is US-resident (`state-income-classification.js:136-138`), and the 31
December settle tests residency on that day only (`state-tax-settle-service.js:77`). So in a
US→AU move year, January–June state income accrues and is then never taxed. In a return year,
only the income after the return accrues, and it is taxed with full-year brackets and deductions.

## 10. #840: US retirement accounts at CGT event I1 (Q6 research)

Q6 left IRAs, 401(k)s and Roth IRAs out of I1 pending this research. The finding, as of 10 Dec 2026, follows.

### 10.1 The statute, from disk

| Step | Where | Text |
|---|---|---|
| I1 reaches every CGT asset except TAP items 1 and 3 | s104-160(3), VOL03:13001 | "each *CGT asset that you owned just before the time of the event, except one that is *taxable Australian property" (items 1 or 3 of s855-15, or an item-4 option over them) |
| An interest in a trust is a CGT asset | s108-5(1), (2)(a), VOL03:15435 | "any kind of property; or a legal or equitable right that is not property"; "part of, or an interest in, an asset referred to in subsection (1)" |
| Only a *superannuation fund* is sheltered | s118-305(1), VOL03:28581 | a gain is disregarded on "a right to an asset of such a fund", where *such a fund* is a *superannuation fund or *approved deposit fund |
| Which "superannuation fund" | s995-1, ITAA-1997 VOL10:17543 → ITAA 1936 s10, VOL01:1616 | "(a) a scheme for the payment of superannuation benefits upon retirement or death; or (b) a superannuation fund within the definition of superannuation fund in section 10 of the [SIS Act]" |
| The SIS Act limb | SISA s10(1), VOL01:2947 | "(a) a fund that: (i) is an indefinitely continuing fund; and (ii) is a provident, benefit, superannuation or retirement fund" |
| Look-through, if absolutely entitled | s106-50(1), VOL03:15313 | an asset to which a beneficiary is absolutely entitled "as against the trustee" is treated as the beneficiary's own |
| A temporary resident is outside it | s768-915(1), VOL09:10223 | a temporary resident disregards a gain that would be disregarded for a foreign resident, which covers every non-TAP asset at I1 |
| Distributions while resident | ITAA 1936 s99B, VOL02:3605 | assessable, less corpus (s99B(2)(a)). This is the model's existing treatment of all three accounts (design 84). |

### 10.2 Is a US account a "superannuation fund"?

*Baker and Commissioner of Taxation* [2015] AATA 469 is on disk (`docs/au-tax/AATA-2015-469-Baker-IRA-Not-A-Superannuation-Fund.txt`, saved by hand from AustLII 10 Dec 2026, because AustLII returns 403 to scripts). It is a single-member AAT decision about one Merrill Lynch IRA. It binds no court and sets no precedent. It held:

- The IRA "is not a superannuation fund as defined and therefore is not a foreign superannuation fund within the meaning of s 305-80(1)" (line 658). Money "can be withdrawn at any time prior to any retirement event at the complete discretion of the IRA holder" (line 605). Applying *Mahony* (1967) and *Cameron Brae*, "a trust is only a superannuation fund if its sole purpose is for the payment of superannuation benefits" (line 353 onward).
- The IRA is also not "a scheme for the payment of benefits in the nature of superannuation upon retirement or death within the meaning of s 305-55(2)" (line 667). That is close to the wording of the ITAA 1936 definition's limb (a), "a scheme for the payment of superannuation benefits upon retirement or death". The earlier draft of this section said *Baker* did not discuss that limb; it did, under s305-55(2), and reached the same answer.
- The Commissioner argued the IRA is "a custodian agreement" (line 483). The Tribunal said the label did not help him and looked at substance instead (line 491). That bears on §10.3 point 3 (absolute entitlement), but the Tribunal decided nothing on it.

Not settled by *Baker*:

- A 401(k) and a Roth IRA were not before the Tribunal. J. Sanderson, *Global Mo-BEE-lity of super* (SMSF Association National Conference 2023, §3.4), says IRAs and 401(k)s "will not satisfy the requirements", citing *Baker*. It quotes ATO private advice EVA 1051638272757 (not on disk) calling such schemes "foreign trusts estates for which section 99B would apply". A Roth allows the same early access, so the same reasoning applies on the text, but no decision says so.
- *Baker* decided s305-80 and s305-55(2), not s118-305. All three turn on the same \*superannuation fund definition (s995-1 → ITAA 1936 s10). The model already reads these accounts as foreign trusts for income (design 84), and it would be inconsistent to treat them as super funds for CGT only.

### 10.3 What follows from the text

1. **s118-305 does not shelter the account.** On the *Baker* reading, it is not a superannuation fund.
2. **I1 reaches the member's interest in the trust.** The interest is a CGT asset (s108-5(2)(a)), and it is not TAP: the account is neither land nor used in an Australian business. The gain is market value at departure minus cost base. The cost base is the market value on arrival (s855-45(2)), plus amounts paid in while resident. A person who elects under s104-165 has the account covered too; the election is all-or-nothing, as built.
3. **Not the look-through reading.** If the holder were absolutely entitled (s106-50), every trade inside the account would be the holder's own CGT event while resident. The ATO's s99B practice presupposes a trust interest, not a bare trust, so the model keeps the interest as the asset.
4. **Temporary residents are outside I1 entirely** (s768-915). The model has no temporary-resident status, so it treats every resident as a permanent one. That gap is flagged and lies outside this issue.

### 10.4 Open, and not resolved from disk

- **Market value of a right that cannot be assigned.** An IRA interest cannot be sold. The model would use the account balance, which ignores the embedded US tax. Whether a hypothetical buyer would discount for that is a valuation question with case law not on disk.
- **Double taxation on a return.** The I1 gain taxes growth in the interest. A later distribution while resident again is s99B-assessable on its earnings. s118-20 reduces a capital gain only for an amount assessable "because of the event", so it does not bridge two events in different years. The s855-45 step-up on return resets the CGT cost base, but nothing on disk resets the s99B earnings pool.
- **US credit.** I1 tax on the interest is a foreign law disposition (§3 Q1). §1.861-20(d)(2)(ii)(C) puts it in the category a US sale "of the property" would fall in, and no US sale of an IRA interest exists. Phase 2c's passive-basket staging is the closest fit. Flagged.

### 10.5 Question for the owner

| Q | Question | Proposal |
|---|---|---|
| 14 | Do IRAs, 401(k)s and Roths enter I1? | **Yes, by default**, as the interest in the trust (§10.3). Lever `auI1RetirementAccounts` (default on) to exclude them, labelled with §10.2's caveat. The §10.4 points are flagged in the I1 worksheet row. **Agreed 10 Dec 2026; built (§10.6).** |

### 10.6 Built 10 Dec 2026 (#840)

`src/finance/tax/au/au-retirement-interest.js`. Each US retirement account carries an `auInterest` record shaped like a scalar CGT asset: AU cost base, AU acquisition date, price level and AUD rate. That shape lets `measureI1Scalar`, `stampDeemedSaleScalar`, `pinElected` and `endAuElection` work on it unchanged.

- **The base is per account, not per lot.** A rebalance inside the account sells pro rata and buys new lots at fresh cost, so a per-lot base would step the interest up on every internal trade.
- **Stamped** on arrival in `AccountService.recordResidencyChange` (s855-45), at the balance.
- **Seeded** for a plan that starts AU-resident, at the amounts paid in (the s99B corpus layers) with no date. This happens at each AU year turn (`seedAuInterests`, in `AuCgtDeemedSale2027Reducer`), or earlier on the first reducer flow or the I1 itself.
- **Moved by money crossing the boundary.** A debit scales every base by the balance ratio. A credit adds at cost: it raises the pre-2027 base too, so the deferred gain is unchanged, and it blends the AUD rate and price level by cost. This is wired into every US retirement reducer that calls `scaleHoldings`, the IRA debit helper's callers, and `AccountService.transaction` (the generic draws).
- **Rollovers and conversions.** A 401(k)→IRA rollover carries the moved share of the base, because the model sees no AU event there. A Roth conversion is a debit and a fresh acquisition, because it is assessed as a distribution.
- **At I1** the record becomes `null` (settled), not absent, so the year-turn seed cannot recreate it before a 1 July departure flips residency. An elector's record is pinned and stamped. With the lever off, nothing is booked and the record is still settled, so a return steps it up anew.
- **2027.** s112-155 stamps the record like any scalar, and indexation applies under the reform.

Flagged, not modelled: a credit through the generic path (`transaction`) adds at cost without re-blending the AUD rate (no state there); contributions share the interest's acquisition date (one record); a generic draw before the first AU year turn of a start-AU plan reduces the paid-in seed by the ledger's ordering, not pro rata; and every §10.4 point. Tests: `tests/unit/evt-au-retirement-interest.test.mjs` (RI-1…12). Golden `au-departure-i1` now books the primary's three interests, and the spouse elects.

# 143 — Leaving Australia: CGT event I1, the s104-165 election, the return, and the remaining AU CGT gaps

**Status:** PROPOSED 8 Dec 2026; phase 6's #787 BUILT the same day. A plan for issue clusters #831 (AU exit) and #832 (AU CGT
2027 gaps), written to be picked up in a later session. The owner decides Q1–Q9 (§9) before
phase 1. Phase 0 is BUILT (#776, commit 925d3264). #781's research is answered in §3 from the
sources on disk.

Issues covered: #777, #778, #779, #836 (the exit), #781 (research), #788, #789, #787 (the
2027 gaps). Adjacent and deliberately outside this design: #835 (Div 775 on USD cash), #780
(PFIC), #440 (part-year tax-free threshold), #662 (downsizer thresholds), #690 (super
components). §8 says why each stays out.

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

Until phase 0, a plan that started in AU with a move date silently re-ran the entry step-up
(#776). It now refuses the move and says so; that guard comes out when phase 1 lands.

## 2. The law, from disk

ITAA 1997 compilation 266 (`docs/au-tax/ITAA-1997/C2026C00324VOL*.txt`); treaty, protocol and
Technical Explanations in `docs/us-tax/`.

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
| s118-305 super | VOL03:28581 | gains on rights to a superannuation fund are disregarded (relevant to Q6). |
| s118-5 / s118-10 | VOL03:25382 / 25389 | a car's gain/loss is disregarded; so is a collectable's whose first cost-base element is \$500 or less. |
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
stops. The model's moves are pinned to 1 July (design 117 D5). Proposed convention (Q1):
residency ends at the **end of 30 June**. I1, the Div 230 deemed disposal and any 2027
deferred gain are booked into the **last resident year**, at 30 June market values, before
the AU settle runs. The person is a foreign resident for the whole of the next year. That
keeps #440 latent, as the 1 July arrival already does.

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

**Phase 1 — a departure that can happen (no tax yet).** Authoring per Q2. Recommended: two
more scalar dates beside `moveDate`, `auDepartureDate` and `auReturnDate`, each pinned to 1 July,
each a sweepable lever, with a load-time check of their order against `startingResidency` and
`moveDate`. Mechanics:
- a departure handler on 30 June, ordered **before** the AU settle, that books the deemed
  disposals (phases 2–3), and `CHANGE_RESIDENCY` on 1 July carrying `to: 'US'`;
- `ChangeResidencyApplyReducer` takes the destination from the action; outbound it flips
  residency and stamps `residencySinceMs`, and does **no** step-up;
- an append-only `people[*].residencyHistory: [{ fromMs, country }]`, written by every move
  and seeded at start. Phase 5 reads it instead of per-lot day counters (§6);
- the return is the existing inbound path, gated per phase 4.

Tests: a departure plan's AU side stops treating the household as resident on 1 July
(non-resident brackets, no FITO); a plan without one is byte-identical.

**Phase 2 — CGT event I1 and the election (#777).**
- Per-person election (Q3: recommended as a field on the person record, `auExitElection`, so it
  is per individual as s104-165(2) is).
- **Not elected:** for each owner, each non-TAP CGT asset they own (owner share per design 76):
  brokerage lots, standalone collectibles, company equity and foreign (US) real property. The
  gain or loss is market value at 30 June less the AUD cost base (design 142). The discount and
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

Tests: elect vs not on the same plan (gain realised once at 30 June, vs zero with every lot
stamped); a TAP house untouched both ways; an I1 loss nets against a same-year gain; the I1 AU
tax lands in passive, not apportioned.

**Phase 3 — Div 230 on departure (#836).** For Div 230 lots (design 142 phase 4: TIPS and zeros
with more than 12 months to run), s230-490 books the s230-445 balancing adjustment at 30 June
(AUD value − AUD base, ordinary income or deduction), in the same departure handler. A Div 230
lot is not an I1 asset: s230-20(4) (VOL05:15898) keeps a gain Div 230 takes into account out of every provision outside the Division. The election does not reach it: s104-165 covers CGT
assets only. The lot is reacquired at fair value.

**Phase 4 — while away, and the return (#778).**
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

**Phase 5 — the reform's residency tests per asset (#779).** At an AU disposal, read the owner's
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
  reached.
- **#789**: s115-102 new residential dwellings. Read s115-102(2)'s definition first
  (VOL03:22362), then a dwelling flag gating the 50% discount, the minimum-tax exclusion
  (s119-5(2)(b)) and the deemed-sale exclusion (s112-155(1)(e)).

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
- **The departure books at 30 June, the residency flips on 1 July.** One convention for both
  directions, and no part-year resident year.
- **The I1 credit goes straight to passive.** §1.861-20(d)(2)(ii)(C) decides the category from
  the property, not from the year's income mix.
- **Stamps, not a parallel asset class.** An elected asset is the same lot with a flag, which
  is what s104-165(3) does: it changes the asset's TAP status, not the asset.

## 7. Order and size

0 → 1 → 2 → 3 → 4 → 5 is a chain: each phase needs the one before. Phase 6 is independent and
can go anywhere; #787 is a good warm-up. Rough size by analogy with design 142's phases:
phase 1 medium (authoring + reducer + history), phase 2 large (every asset kind, the election,
the credit staging, the worksheet), phase 3 small, phase 4 medium, phase 5 medium, phase 6 small
each.

## 8. Adjacent issues kept out

- **#835 Div 775 on USD cash.** Needs its own design. Whether a departure triggers anything for
  foreign currency (I1, or a Div 775 event) was not read for this plan; #835's design must
  answer it before phase 2 treats USD cash as outside I1.
- **#780 PFIC.** A US-side rule for AU-domiciled funds, independent of where the owner lives.
  Its advisory (phase 1 of that issue) is worth doing before any study that holds AU funds.
- **#440 part-year threshold.** Stays latent under the 30 June / 1 July convention.
- **#662 downsizer, #690 super components.** Unrelated to residency.

## 9. Questions for the owner

1. **Departure income year.** Book I1 at the end of 30 June into the last resident year (§3
   Q4a)? *Recommended.* The alternative is 1 July into the next year, which would need #440.
2. **Authoring.** Two scalar dates `auDepartureDate` / `auReturnDate` beside `moveDate`
   (sweepable, simple)? *Recommended.* The alternative is a residency-moves table, which is more
   general but needs a generated-param namespace to be sweepable.
3. **The election's home.** A per-person record field `auExitElection`? *Recommended.* The
   alternative is a household param, which cannot express two people electing differently.
4. **Part IVA lever.** Build the sell-and-rebuy-while-abroad lever (default off, labelled) or
   leave it out until a study asks?
5. **NIIT.** Keep no credit (today), and fetch the case law before any switch? *Recommended.*
6. **IRA/Roth at I1.** Exclude retirement wrappers from I1 for now, consistent with s118-305 if
   AU law treats them as superannuation funds? The model's s99B foreign-trust reading of the Roth
   points the other way, and a Roth interest would then be a CGT asset. Needs research before
   phase 2 closes; *recommended* to exclude them and file the research.
7. **#788.** (a) index from max(acquisition, 1 July 2027); (b) keep the back-cast as a proxy,
   labelled; (c) let the author state a 30 June 2027 value so the deemed sale can run.
   *Recommended:* (c) with (a) as the fallback when no value is given. It is the only option that
   follows the Act, and (a) is the Act's own indexation window.
8. **s104-166 transitional rule** (short-term residents) is not on disk. Fetch IT(TP)A 1997 and
   read it, or record it as out of scope for a long-term resident household? *Recommended:*
   record as out of scope.
9. **The study.** Once phases 1–4 are built, a paired MC study of elect vs not vs sell-abroad on
   the base plan, with departure and return years as levers. Its numbers go in the study
   directory, not here.

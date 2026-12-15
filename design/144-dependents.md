# 144 — Dependents: the child tax credit, head of household, and the surviving-spouse years

**Status:** ACCEPTED 10 Dec 2026. A plan for issue #797 (cluster #833, the US tax gaps from
design 134). The owner accepted all twelve answers in §9 as proposed; the plan below stands
as written. Phases 1–3 are the work of #797; phase 4 (§21) is later, phase 5 waits on #795. Phases 1,
2 and 3 BUILT 10 Dec 2026; phase 4 BUILT 14 Dec 2026; phase 5 BUILT 15 Dec 2026. All five phases are
built.

## 1. The problem

FinSim has no dependents. A household with children is taxed as if it had none:

- **No child tax credit** (§24): no nonrefundable credit, no refundable *additional* child tax
  credit (ACTC), and no credit for other dependents (ODC). Federal tax is overstated by up to
  the credit per child, and a household whose foreign tax credit already cancels its US tax
  misses the only part that pays it anything, the refundable one (§2.2).
- **No head-of-household status** (§2(b)). A single parent, or a widowed one after the
  surviving-spouse years, files on the Single tables.
- **No qualifying surviving spouse years** (§2(a)). After a death the model moves the survivor
  to Single from the next tax year (`UsPeriodAdvanceReducer`). With a dependent child the law
  keeps the joint-return rates for two more years.
- **No dependent care credit** (§21).
- **No Nebraska dependent credits.**

## 2. The law, from disk

All in `docs/us-tax/` unless marked. The 2024 edition of the Code predates P.L. 119-21, so
§24 and §21 are read with the Act's amending sections, which are on disk too.

### 2.1 Who is a dependent (§152)

- **Qualifying child** (§152(c)): a child, stepchild, foster child, sibling or a descendant of
  one (§152(c)(2)), living with the taxpayer for more than half the year, not self-supporting,
  and **under 19 at the end of the calendar year, or a student under 24**, or permanently and
  totally disabled at any age (§152(c)(3)).
- **Qualifying relative** (§152(d)): anyone else with the listed relationship (a parent among
  them) whom the taxpayer supports, with gross income under the exemption amount.
- **Citizenship or residence** (§152(b)(3)): a dependent must be a US citizen or national, or
  a resident of the US, Canada or Mexico. **A US-citizen child living in Australia qualifies;
  a non-citizen child living there does not.** This decides most cross-border cases.

### 2.2 The child tax credit (§24, P.L. 119-21 §70104, Schedule 8812 instructions)

- **Amount.** \$2,200 per qualifying child from 2025 (§24(h)(2) as amended by §70104(a), made
  permanent), indexed from 2026 with a 2024 base and rounded *down* to \$100 (§24(i)(2)–(3)).
  Rev. Proc. 2025-32 §.05: \$2,200 for 2026. Rev. Proc. 2026-35 §.05: \$2,300 for 2027.
- **Qualifying child for the credit** (§24(c)(1)): a §152(c) qualifying child **under 17**.
- **Credit for other dependents** (§24(h)(4)): \$500 for every other dependent, which takes in a
  qualifying child aged 17–18 (or a student under 24) and a qualifying relative.
- **SSN rule** (§24(h)(7) as rewritten by §70104(b)): no credit for a child unless the return
  shows the child's SSN **and** at least one spouse's SSN, each issued before the due date. A
  child without a valid SSN falls back to the \$500 credit (§24(h)(4)(C)).
- **Phase-out** (§24(b)(1), (h)(3)): \$50 for each \$1,000 *or fraction* of modified AGI over
  \$400,000 (joint) or \$200,000 (any other case). Modified AGI **adds back the §911 exclusion**.
  Not indexed.
- **Ordering against the foreign tax credit.** Credit Limit Worksheet A in the Schedule 8812
  instructions takes the tax and subtracts Schedule 3 line 1, the foreign tax credit, **before**
  the nonrefundable child credit. For a US citizen in Australia whose FTC cancels the US tax,
  the nonrefundable credit is worth nothing.
- **The refundable part (ACTC)** (§24(d)(1), (h)(5), (h)(6)): the lesser of the credit left
  unused and 15% of earned income over \$2,500, capped per child at the indexed refundable
  amount: \$1,700 for 2026 (Rev. Proc. 2025-32 §.05(2)), \$1,800 for 2027 (Rev. Proc. 2026-35).
  With three or more qualifying children, the alternative in (d)(1)(B)(ii) (social security
  taxes less the earned income credit) applies if it is larger.
- **No ACTC for a §911 filer** (§24(d)(3); Schedule 8812 instructions: "If you file Form 2555,
  you cannot claim the additional child tax credit"). **The FEIE and the ACTC are exclusive.**
  For a household in Australia that is a real choice the optimizer can now see: excluding
  wages may cost more in lost ACTC than it saves.

### 2.3 Filing status (§2)

- **Head of household** (§2(b)(1)): not married at year end, not a surviving spouse, and
  maintaining a home that is, for more than half the year, the main home of a qualifying child
  or a dependent (or, (b)(1)(B), of a dependent parent anywhere).
- **A nonresident-alien spouse** (§2(b)(2)(B)): the taxpayer counts as *not married* for this
  test. A US citizen married to a non-US-citizen who lives in Australia can file as head of
  household with a qualifying child, unless they elect to be treated as residents and file
  jointly. **The model files this couple jointly today, and never asks.** §9 Q2.
- **Qualifying surviving spouse** (§2(a)): for the **two** tax years after the year of a death,
  a survivor maintaining a home for a dependent son, daughter, stepson or stepdaughter keeps
  the joint-return rates (§1(a)), unless remarried.

### 2.4 The dependent care credit (§21, P.L. 119-21 §70405)

A credit for employment-related care expenses of a qualifying individual: a dependent **under
13**, or a spouse or dependent unable to care for themselves (§21(b)(1)). Expenses are capped
at \$3,000 for one and \$6,000 for two or more (§21(c)), and limited to the lower earner's
earned income (§21(d)). From 2026 the rate is 50%, reduced by 1 point per \$2,000 of AGI over
\$15,000 to 35%, then by 1 point per \$2,000 (\$4,000 joint) over \$75,000 (\$150,000 joint) to
20% (§70405(a)). Nonrefundable.

## 3. What the model has today (do not rebuild)

- **Filing status** is one boolean, `usFilingSingle`, set each 1 Jan by
  `UsPeriodAdvanceReducer` from `usFilingSingleBase` and `state.deceased`. Every threshold in
  the rate modules is a `*Single` / `*Mfj` pair.
- **Credits:** the foreign tax credit is the only one `computeTax` applies
  (`us-tax-rates-base.js`, `credits = ftc.credit`).
- **Refunds:** a negative US liability already pays out through `US_TAX_REFUND_CREDIT`
  (design 134 step 4g-3). The ACTC needs no new cash path.
- **The FEIE** (`_computeFeie`) is per person and per year, so "was §911 elected this year"
  is already known at the settle.
- **People** are edited from the Nodes panel; jobs and bonuses are flat tables joined to a
  person by id (design 116), each with a design-111 node topic. Dependents follow that
  pattern, joined to the household rather than to one person.

## 4. Phases

### Phase 0 — the law on disk (DONE 9 Dec 2026)

§24, §21, §2, §152 (govinfo) and the Schedule 8812 instructions, recorded in
`docs/us-tax/SOURCES.md`. P.L. 119-21 and the Rev. Procs for 2024–2027 were already there.

### Phase 1 — the dependents table (BUILT 10 Dec 2026)

`cfg.dependents`, a flat table, emitted only when non-empty so every existing plan and golden
round-trips unchanged:

| field | meaning |
|---|---|
| `id`, `name` | as for any record (`dep1`, `dep2`, … assigned on Save) |
| `birthDate` | age at each 31 Dec decides every test above |
| `relationship` | `CHILD`, `ADOPTED_CHILD`, `STEPCHILD`, `FOSTER_CHILD`, `GRANDCHILD`, `SIBLING`, `NIECE_NEPHEW` (§152(c)(2): a child, a sibling, or a descendant of either), `PARENT`, `OTHER_RELATIVE` |
| `usCitizen` | §152(b)(3) and §24(c)(2). Default true |
| `hasSsn` | §24(h)(7). Default: the citizenship (Q10) |
| `studentThroughYear` | optional: the last calendar year in which the dependent is a full-time student for five months (§152(f)(2)). A year, not a date, so the five-month test is the user's, not a guess about term dates |
| `disabled` | §152(c)(3)(B): no age limit |
| `fromDate`, `untilDate` | optional: joins the household after birth; the day they leave it |

Decided while building, from the law on disk:

- **Adopted is its own relationship**, because §152(b)(3)(B) keeps a non-citizen adopted child
  of a citizen a dependent when at home all year; a non-citizen birth child in Australia is
  not one.
- **Born, adopted or placed during the year** counts by the time since then, and as at home all
  year if the child stays (Form 1040 instructions 2025, now on disk). A stepchild moving in
  mid-year gets no such rule and needs over half the year.
- **A non-citizen dependent counts in a year the household lives in the US**, as a US resident
  (§152(b)(3)(A)). Who is a resident alien is §7701(b), not on disk: this is the model's
  reading, and the helper takes it as an option the caller supplies.
- **§2(b)(1)(A)(i)**: an unmarried qualifying child makes a single parent head of household
  even when §152(b)(3) makes the child no dependent. So a non-citizen child in Australia
  gives no credit but can give HOH.
- **QSS** wants a dependent son, daughter or step- (not foster), at home all year (§2(a),
  Form 1040 instructions).

Assumed, and said so in the help topic: every dependent is supported by the household, has no
income, is unmarried and is younger than the taxpayer; the household pays for its home. A
dependent who is not a qualifying child is a qualifying relative, so an adult child stays a
dependent until `untilDate` (Q3, Q9).

Editor: a **Dependents** table, listed beside People in the Nodes panel and opened as one
household table as the Residency Moves table is (design 143 phase 1a): `dependents-editor.js`,
node topic `help/nodes/dependent.md`. Save runs the loader's own checks
(`replaceScenarioDependents`); the loader rejects a bad table (dates, a known relationship,
`untilDate` after joining).

One pure helper, `dependentsInYear(rows, taxYear, { usResident })` in
`src/finance/dependents.js`, returns the year's §24 qualifying children (`ctcChildren`), other
dependents (`otherDependents`, a child without an SSN included), §21 children under 13
(`careUnder13`), and whether a qualifying person exists for §2(b) (`hohQualifyingPerson`) and
§2(a) (`qssQualifyingChild`). The compile context carries `dependents`. Tests:
`tests/unit/evt-dependents.test.mjs` (EVT-DEP-1…15).

### Phase 2 — §24 on the US return (BUILT 10 Dec 2026)

`UsTaxRatesBase._computeChildTaxCredit`, called from `computeTax` after the foreign tax
credit, figures Schedule 8812 (2025) line by line:

1. The credit: the per-child amount for each `ctcChildren` entry, \$500 for each other
   dependent (§24(h)(4)).
2. The phase-out: \$50 for each \$1,000 *or fraction* of modified AGI over \$400,000 (MFJ) or
   \$200,000 (§24(b)(1), (h)(3)). Modified AGI is the return's `modifiedAgi`: the model's `agi`
   already holds the §911 exclusion (it excludes by stacking), which is how #852 was found:
   NIIT had been adding the exclusion a second time.
3. The nonrefundable part, limited to regular tax less the FTC (Credit Limit Worksheet A).
4. The ACTC: the lesser of the unused credit, children × the refundable cap, and 15% of earned
   income over \$2,500, or with three or more children the larger of that and social security
   taxes (§24(d)(2): FICA and the Additional Medicare tax on wages, half the SE tax and the
   SE share of that surtax; no EIC, #850). **Zero in a year the FEIE excludes anything**
   (§24(d)(3)). Earned income follows the Earned Income Worksheet: W-2 wages less elective
   401(k) deferrals, AU-source earned income (`auPersonEarnedIncomeYTD`), SE profit, less the
   deductible half of SE tax. An AUD wage earned while living in the US is not in either wage
   figure and is missed (stated; no plan does this today).
5. The ACTC comes off the whole liability, so `netLiability` can go negative; the settle's
   existing over-payment path refunds it (`US_TAX_REFUND_CREDIT`), lifetime taxes net it, and
   a negative year gives the next year no instalment basis.

`credits` stays the FTC alone, because the FITO handoff reads it as Art. 22(4) relief; the
child credit is its own `taxDetail.childTaxCredit` block, shown in the return's Credits
section (Schedule 8812 lines) and counted in the document summary so it still foots.

Year figures, each from its Rev. Proc. (`docs/us-tax/`): 2024 \$2,000 / \$1,700; 2025 and
2026 \$2,200 / \$1,700; 2027 \$2,300 / \$1,800. Projected years scale the 2027 figures by
the bracket factor and round down to \$100 (§24(i)(3)).

The dependents reach `computeTax` as `state.dependents`, projected by US_TAX only when the
table is non-empty. A non-citizen dependent is a US resident in a year the household's living
members are US-resident at the settle.

**FITO interplay — decided from Div 770 (on disk, ITAA 1997 vol. 9).** s770-10 credits foreign
income tax *paid*; s770-140(a) treats a refunded amount as not paid. The nonrefundable credit
lowers US tax paid, so it reduces the Art. 22(2) portion handed to Australia — in proportion
to the regular tax it removes, since it is tied to no item of income (the model's reading;
Div 770 does not say how such a credit splits). The ACTC moves nothing: §24(d)(1) pays it
only once regular tax after credits is zero, so it refunds no tax the portion counts.

Building this also found #851: the FEIE read an earned-income map the AU settle reset on
30 June, so it excluded about half the wages. Fixed first, since the FEIE-versus-ACTC choice
depends on it.

Tests: `tests/unit/evt-child-tax-credit.test.mjs` (EVT-CTC-1…12).

### Phase 3 — filing status (BUILT 10 Dec 2026)

`usFilingSingle` becomes `usFilingStatus`: `MFJ`, `SINGLE`, `HOH`, `QSS`. Set each 1 Jan by
`UsPeriodAdvanceReducer`:

- `MFJ` while both spouses live, and in the year of a death (a joint return is still made).
- `QSS` for the two tax years after the year of a death, when phase 1 says a dependent son or
  daughter (or step-) lives with the survivor (§2(a)).
- `HOH` for an unmarried filer (configured single, or a survivor after the QSS years) with a
  qualifying person (§2(b)).
- `SINGLE` otherwise.

`usFilingSingle` stays as a derived read for code that has not moved. **Each threshold is
moved one at a time, from its own statute,** because "joint" does not mean the same set in
each: QSS takes the joint brackets (§1(a)) and the joint standard deduction (Rev. Proc. 2025-32,
standard deduction: "married individuals filing a joint return and surviving spouses"), but §199A, §461(l)
and §24 say "joint return" and give a surviving spouse the other figure. A threshold
whose statute is not on disk stays on its current pair until it is. HOH gets its own
brackets, standard deduction and capital-gain breakpoints, from the same Rev. Procs (§1(j)(2)(B)
tables).

The state settle reads the same status. Whether Nebraska treats a head of household or a
surviving spouse differently is unknown until its law is on disk (#795's block), so the state
module stays on its Single/MFJ pair for now (§9 Q8). (Phase 5 has since given Nebraska both: see the table below.)

As built:

- **One rule, `usFilingStatusForYear`** (`src/finance/tax/us/us-filing-status.js`), called by
  `UsPeriodAdvanceReducer` each 1 Jan and by US_TAX's `state()` for the first year, so a
  single parent is HOH from day one. QSS needs a death one or two years before the tax year in
  `state.deceased`; a configured single filer is never QSS.
- **No new key without dependents.** `usFilingStatus` is written only when `state.dependents`
  is, and `usFilingStatusOf(state)` falls back to `usFilingSingle`. Every golden stayed
  byte-identical. `usFilingSingle` is now "not MFJ". `computeTax` derives it from the status,
  so the two cannot disagree.
- **Which statute gives a surviving spouse what**, with the two sections fetched for it
  (§1411 and §121, now in `docs/us-tax/`):

  | threshold | QSS | HOH | source |
  |---|---|---|---|
  | brackets, standard deduction, §1(h) breakpoints | joint | own table | Rev. Procs: "joint returns and surviving spouses"; Table 2, §1(j)(2)(B) |
  | NIIT | joint (\$250,000) | \$200,000 | §1411(b)(1): "a joint return … or a surviving spouse" |
  | Additional Medicare | \$200,000 | \$200,000 | §3101(b)(2), §1401(b)(2): "a joint return" |
  | §24 phase-out | \$200,000 | \$200,000 | §24(h)(3) |
  | §199A, §461(l) | single | single | "200 percent … in the case of a joint return" |
  | §121 | \$250,000 | \$250,000 | §121(b)(2); (b)(4) is #854 |
  | Form 1116 adjustment exception | joint | HOH table's 32% floor | Form 1116 instructions (2025: \$197,300 for a head of household, which is that floor) |
  | state return (Nebraska; phase 5) | joint | own table | 2025 Tax Calculation Schedule headings |

  Only the first two rows needed code; the rest were already right, because each reads
  `usFilingSingle` and that now means "not a joint return".
- **HOH tables** for 2024–2027, each checked against its Rev. Proc.'s own tax at the 37% edge.
  The 2024 table misprints one "excess over" figure (\$191,150 for \$191,950); the edge
  arithmetic shows which is right. Projected years index the HOH table like the others.
- **The in-year estimates** (`usStandardDeduction`, the bracket and 0%-band ceilings) read the
  same status, through `UsTaxRatesBase.tablesFor(status)`.
- Prior-year returns entered for Schedule J (`usPriorReturns`) stay on the configured Single
  or MFJ table: no status is entered for them.

Found while building: the 2025 module's standard deduction predates P.L. 119-21 §70102
(#853), and the survivor's two-year §121 exclusion is missing (#854).

Tests: `tests/unit/evt-filing-status.test.mjs` (EVT-FS-1…10), including §8's survivor
sequence (MFJ, QSS, QSS, HOH) in a full run.

### Phase 4 — the dependent care credit (§21) (BUILT 14 Dec 2026)

Picked up from #849. The law: §21 and P.L. 119-21 §70405 (already on disk), plus the 2025
Form 2441 and its instructions, fetched for this phase (`docs/us-tax/`). The statute does
not define earned income; the instructions do.

**The care cost is spending (owner, 14 Dec 2026).** Q4 kept the table to tax facts, but a
care cost entered once must not disagree with the cost the credit reads. So
`careExpenseAnnual`, a new dependent-row field in today's money and in the monthly figure's
currency, is paid by `MonthlyExpensesHandler` on top of the living debit:

- each month the dependent lives there and is in care: under 13, or with no age limit when
  disabled. Paying month by month makes the 13th-birthday year count only the months before
  the birthday (Form 2441 instructions: "the part of the year they were under age 13");
- grown by `inflationAccumulator.RESIDENCE`, the index `state.monthlyExpenses` grows by, and
  rescaled with it on leaving Australia (the residency reducer scales both by one k);
- outside `state.monthlyExpenses`, so no spending strategy cuts it: it is essential;
- in an AU-only plan too. There it books nothing, since no US return reads it.

**What the return reads.** The handler books the USD paid as `DEPENDENT_CARE_PAID` →
`usDependentCareYTD`, only when `state.dependents` exists. US_TAX alone projects that key,
and US_TAX reduces the action, so the action is never left without a reducer.
`_computeDependentCareCredit` follows Form 2441:

1. Qualifying persons: dependents under 13 at the start of the year, and disabled dependents
   of any age (§21(b)(1)(A), (B)), from `dependentsInYear(...).careQualifying`.
2. Care paid, capped at \$3,000 for one and \$6,000 for two or more (§21(c)).
3. The lower spouse's earned income on a joint return, or the filer's own (§21(d)(1)). Per
   person: W-2 wages less elective deferrals, plus AU-source earned income, less the §911
   exclusion (instructions, lines 4 and 5); plus SE profit less the person's share of the
   deductible half of SE tax. SE profit per person is the new `usSeEarningsByPersonYTD`.
   Like every phase 4 key, it is written only in a plan with dependents.
4. The applicable percentage of AGI (`dependentCareRate`). Through 2025: 35% to 20%. From
   2026: 50% to 35%, then to 20% from \$75,000 (\$150,000 on a joint return). Not indexed.
   "Joint return" is MFJ alone, so a surviving spouse and a head of household take the
   other figures, as in phase 3. AGI is the model's modified AGI less the §911 exclusion.
5. Nonrefundable, limited to Form 1040 line 18 less the FTC (Credit Limit Worksheet). It
   comes off before §24: Schedule 8812 Worksheet A subtracts Schedule 3 line 2, which
   Form 2441 line 11 feeds.

The FITO handoff treats it as the child credit: nonrefundable, after the FTC, tied to no item
of income, so it shrinks the Art. 22(2) portion in proportion. The return shows Form 2441's
lines before Schedule 8812's.

**Not modelled** (stated in the `dependent-care` help topic): §21(d)(2)'s deemed earned income
for a student or disabled spouse; a disabled spouse as a qualifying person (§21(b)(1)(C));
employer benefits under §129, which lower the cap; and care paid for a dependent in a year
when only another qualifies. Care is one household figure.

Every existing golden stayed byte-identical. The new golden `single-parent-care` (the US
single homeowner with two children in care) is the first golden with dependents. It covers
HOH, §24 and §21 together and the 13th-birthday year.

Tests: `tests/unit/evt-dependent-care-credit.test.mjs` (EVT-DCC-1…11).

### Phase 5 — Nebraska dependent credits

Picked up with #795 once 77-2716.01 was on disk (12412ebb). BUILT 15 Dec 2026.

**The law, from disk.** 77-2716.01(1)(b) (`docs/ne-law/`) gives the personal exemption credit:
the credit amount "multiplied by the sum of the number of child credits and dependent credits
taken on the federal return, plus two for a married filing jointly return or plus one for any
other return". The DOR forms (`docs/us-tax/state/`, provenance in its `SOURCES.md`) give the
rest: the head-of-household table and standard deduction (each year's Tax Calculation
Schedule; the booklet's line 6 chart), the care credit (booklet line 23: 25% of Schedule 3
line 2 when federal AGI is over \$29,000; part-year residents on Schedule III line 6c), and the
order on a part-year return (Schedule III: line 6 = tax − care credit, line 8 = line 6 −
exemption credit, never below zero, line 9 = line 8 × the ratio).

**What reading the forms turned up.** The Nebraska modules were out of date: brackets a year
old, a standard deduction of \$7,500 / \$15,000 where 2024 had \$8,350 / \$16,700, no
head-of-household table, no exemption credit for anyone, and no table after 2025 (#858, which
taxed every year from 2026 at 5.20%). All four years from 2024 to 2027 are now transcribed from
the DOR documents, so phase 5 also fixes #858. That moves every Nebraska plan, not only the
ones with dependents.

**As built:**

- **Filing status.** `_returnOf(state)` on `BaseStateTaxRatesModule` reads `usFilingStatusOf`:
  MFJ and QSS use the joint table (the schedule's own heading: "Married Taxpayers, Filing
  Jointly and Qualifying Surviving Spouses"), HOH its own table when the state has one
  (`_brackets_hoh`, `_stdDeduction_hoh`; null falls back to Single, which Hawaii does), and
  Single and MFS the Single table. The state-return row of the phase 3 table now reads this way.
- **Exemption credit.** `_personalExemptionCredit` × (2 on MFJ, else 1, plus the dependents
  `dependentsInYear` puts in `ctcChildren` or `otherDependents`, the rule §24 counts by). A
  dependent counts whether or not the phase-out leaves any credit (line 4c: dependents "that
  qualify"). \$166, \$171, \$176, \$181 for 2024-2027.
- **Care credit.** The federal settle leaves `usDependentCareForState = { year, credit, agi }`,
  written from the first year with a §21 credit taken, because the state settle runs after the
  US year-to-date fields are reset (the `usNolForState` pattern). `_dependentCareCreditRate`
  0.25 above `_dependentCareCreditAgiFloor` \$29,000.
- **Nonrefundable.** The credits are taken in the form's order, exemption then care, up to the
  tax; `credits[].taken` is what the return shows. The community-college credit stays
  refundable after them.
- **Part-year.** Both come off the whole year's tax before the ratio. The return document puts
  them in the Tax Computation there, and in a Credits section on a full-year return, so both
  foot (Gross Tax − credits = net).
- **Carryback.** The return-history row keeps the year's credits, and the carryback refund is
  the fall in tax after them.
- **Indexing.** Past 2027 the inflation wrap scales the HOH table and the exemption credit too.
  The \$29,000 floor is not indexed: it is the same on every booklet on disk.

Tests: `tests/unit/evt-ne-dependent-credits.test.mjs` (EVT-NEX-1…12); the Nebraska figures in
`state-tax-rates.test.mjs` are now each derived from a schedule row. Help: the
`nebraska-return` concept topic. Five Nebraska goldens moved (the new tables and the credit);
`single-parent-care` also files HOH in Nebraska and takes a quarter of its §21 credit.

**Added later (#864):** the refundable care credit at \$29,000 or less (77-2715.07(2)(b) and
Form 2441N, now on disk). It is the federal §21 credit before its tax limit (the federal settle
hands it over as `usDependentCareForState.allowable` when the limit cut it) times line 9's
share: 1 to \$22,000, 0.1 less per \$1,000 or part above. It is refundable, and a part-year
resident takes it times the Schedule III ratio (line 12). The statute's condition, that the
federal credit would be allowed with an NOL carryforward added back, always holds here: §21
has no income cut-off.

**Not modelled:** the additional standard deduction at 65 or blind, itemized deductions, Nebraska's
earned income credit (§32 is not modelled federally either), and a dependent claimed on another
taxpayer's return (the household's own filers never are).

## 5. Out of scope, and why

- **The earned income credit** (§32). Not on disk, and aimed at low earners. A follow-up if
  wanted (§9 Q6).
- **A dependent's own income:** the kiddie tax (§1(g)), a child's filing requirement, the
  qualifying-relative gross-income test (§9 Q3).
- **Divorced or separated parents** (§152(e)) and a child claimed by someone outside the plan.
- **Australian rules that depend on dependants.** Candidates to research, none on disk and
  none claimed here: the Medicare levy and its surcharge, the private health insurance
  rebate, family payments. A separate AU design if wanted.

## 6. Decisions made in this plan

1. Dependents are household records, not persons. A child who later works and is modelled
   as an earner is a person; the two records are not linked.
2. Every phase reads one helper (`dependentsInYear`), so the age and status tests live in
   one place.
3. Plans without dependents are bit-identical: no new state key, no golden move. Each phase
   says how.
4. Filing status moves threshold by threshold from its statute, not by one mapping.
5. The ACTC is modelled for an Australian resident, including its exclusion with the FEIE.

## 7. Order and size

Phase 1 (table, editor, helper, topic) is the largest UI piece. Phase 2 is one computation
with year tables and a document section. Phase 3 touches every threshold pair and should be
its own session. Phases 4 and 5 wait on §9 and #795.

## 8. Tests that must exist

- Age edges: a child turning 17 on 31 Dec (no §24 credit that year), and turning 17 on 1 Jan
  of the next.
- The phase-out's "or fraction thereof".
- FTC first: a return whose FTC cancels the tax gets no nonrefundable credit and the ACTC
  only.
- FEIE elected: no ACTC, and modified AGI includes the exclusion.
- A survivor with a child: MFJ in the death year, QSS for two years, then HOH.
- A non-citizen child in Australia: no credit of either kind.
- A plan with no dependents: golden-identical.

## 9. Questions for the owner

**Decided 10 Dec 2026: every answer below as proposed.** Follow-ups the answers create are
filed as issues (§10).

### Scope

1. **The dependent care credit (§21): now or later?** It needs a care-cost input the model does
   not have, and that cost is real spending too (phase 4). *Proposed: later, as its own phase
   after 1–3.*
2. **A nonresident-alien spouse.** Today a US citizen married to a non-US-citizen living in
   Australia files jointly, so the spouse's income is on the US return. §2(b)(2)(B) treats that
   taxpayer as not married for head of household. Joint filing with such a spouse rests on an
   election whose statute (§6013(g)) is not on disk. Should the model offer the other choices:
   married filing separately, or head of household with a qualifying child? *Proposed: a
   separate issue (it changes returns for couples without children too); this design only
   makes HOH available when the household is already single.*
3. **A dependent's own income** (the kiddie tax, §1(g); a child's own return; the
   qualifying-relative gross-income test). *Proposed: out of scope; every dependent is assumed
   to have none.*
4. **Spending.** Should a dependent add to household spending automatically, or do plans keep
   entering children's costs as expenses? *Proposed: keep entering them; the table carries tax
   facts only.*
5. **Australian rules that depend on dependants** (§5). *Proposed: a separate AU design, with
   the Act fetched first; not part of #797.*
6. **The earned income credit (§32).** *Proposed: not now; a wishlist issue.*

### Modelling choices

7. **The FITO and the refundable ACTC.** Does Australia credit the US tax before or after a
   refundable credit is paid back? *Proposed: fetch ITAA 1997 Div 770 before phase 2 ships;
   until then use US tax before refundable credits and say so in the help topic.*
8. **Nebraska.** Keep the state return on its Single/MFJ pair, with no dependent credits, until
   #795's statutes are on disk? *Proposed: yes; phase 5 goes with #795.*
9. **"Maintains a household" and support.** §2(a), §2(b) and §152 each test who pays for the
   home and supports the dependent. *Proposed: assume the household always does, and say so;
   no cost-of-household test.*
10. **The SSN default.** *Proposed: `hasSsn` defaults to true for a US-citizen dependent and
    false otherwise, editable.*
11. **Where the table lives.** *Proposed: a household-level **Dependents** table in the People
    panel, not a section inside one person's editor, because the US return claims a dependent
    for the household and the survivor keeps them after a death.* (Built as a `dependent`
    node kind beside People in the Nodes panel, opened as one table like Residency Moves:
    the app has no separate People panel.)
12. **Dependents in Monte Carlo and the optimizer.** *Proposed: fixed facts, never sampled or
    optimized; the FEIE-versus-ACTC trade-off (§2.2) is visible to the optimizer only through
    levers that already exist.*

## 10. Follow-up issues the answers create

- **#847** — a nonresident-alien spouse: married filing separately or head of household
  instead of the assumed joint return (Q2).
- **#848** — Australian rules that depend on dependants (Q5).
- **#849** — the dependent care credit, §21: phase 4 (Q1). Built 14 Dec 2026.
- **#850** — the earned income credit, §32: wishlist (Q6).
- **#795** — Nebraska, which phase 5 waited on (Q8). Built 15 Dec 2026, and phase 5 with it.
- **#858** — Nebraska's tables stopped at 2025. Fixed by phase 5, which transcribed 2024-2027.
- **#853**, **#854** — found while building phase 3 (the 2025 standard deduction before
  P.L. 119-21; §121(b)(4) for a survivor's home sale).
- **#851**, **#852** — found while building phase 2 (the FEIE's half-year earned income; NIIT's
  modified AGI counting the exclusion twice). Both fixed.

# Design 146 — A nonresident-alien spouse: the §6013(g) election, MFS and HOH (#847)

**Status:** BUILT 15 Dec 2026, phases 1–3. The owner answered §8 Q1–Q6 as proposed the same day. One decision changed while building: D4 uses option (b), not (a). §9 explains why.
**Closes:** #847. **Builds on:** design 144 (filing status, `usFilingStatus`, HOH and QSS; §2.3, §9 Q2 split this out), design 76 (per-person attribution of AU income), design 52 §4.6 (the Art 22(2) FITO handoff).

## 1. The defect

A US citizen married to someone who is not a US citizen and lives in Australia is filed **jointly**. The spouse's worldwide income sits on the US return, and the spouse's Australian tax enters the FTC. The model never asks whether the couple made the election that a joint return needs.

Three things in the code make this so:

- `usFilingStatusForYear` returns `MFJ` for every couple (`us-filing-status.js`).
- Every classifier books its income into the household US accumulators without asking whose it is. The AU classifiers say so ("the model's earners are US citizens", `au-tax-module-2026.js`), and the `usPersonHousehold` gate in `UsTaxSettleHandler` (`tax-settle-classes.js`) is the household-level stand-in for a per-earner gate. Its comment calls the per-earner version "the thirteen-site change".
- The AU settle stages the whole household's AU tax as `ftcCurrentForeignTax` (`action.tax`).

No plan on disk reaches this today: every person in `scenarios/` and in the prebuilt scenarios is a US citizen, apart from the AU single homeowner, who has no spouse. The defect is latent, and it matters for the plans the tool is for: a US citizen who married in Australia.

## 2. The law (on disk: `docs/us-tax/`, SOURCES.md "Added 15 Dec 2026")

- **No joint return** "if either the husband or wife at any time during the taxable year is a nonresident alien" (§6013(a)(1)).
- **The (g) election.** A nonresident alien married at year end to a citizen or resident is treated as a US resident for chapter 1, for that year and every later year, if **both** spouses elect (§6013(g)(1)–(3)). It ends on revocation, death, legal separation, or by the Secretary (§6013(g)(4)). Once it has ended, **the couple can never make it again** (§6013(g)(6)). It is suspended in a year when neither spouse is a citizen or resident (§6013(g)(3)), which cannot happen while one of them is a citizen.
- **The (h) election** covers the year a spouse *becomes* resident. It is one year only and cannot be repeated (§6013(h)).
- **Married filing separately after electing.** Pub. 54 Example 1: an electing couple "must file a joint return for the year they make the choice", but "can file either joint or separate returns for later years". Both spouses are then US residents, so the spouse's separate return is a full resident return. This design does not model that path (§7).
- **Without the election**, the citizen files:
  - **head of household**, if there is a qualifying person. §2(b)(2)(B) treats the taxpayer as "not married at the close of his taxable year if at any time during the taxable year his spouse is a nonresident alien". It applies "for purposes of this subsection", that is, the HOH test only. The spouse is never the qualifying person (Pub. 501, *Nonresident alien spouse*).
  - **married filing separately** otherwise. "You generally report only your own income, credits, and deductions" (Pub. 501).
- **What MFS changes**, threshold by threshold, for the parts of the return the model computes:

| Rule | Joint | MFS | HOH (NRA spouse) | Today's `usFilingSingle` proxy gives MFS |
|---|---|---|---|---|
| §1 brackets, §1(h) breakpoints, standard deduction | §1(j)(2)(A) | **§1(j)(2)(D) tables** (Rev. Proc. Table 4; std deduction = single's) | §1(j)(2)(B) | single: **wrong** (brackets and breakpoints) |
| NIIT threshold §1411(b) | \$250,000 | **½ of joint** (§1411(b)(2)) | \$200,000 | single \$200,000: **wrong** |
| Additional Medicare §3101(b)(2), §1401(b)(2) | \$250,000 | **½ of joint** | \$200,000 | single: **wrong** |
| Capital-loss allowance §1211(b) | \$3,000 | **\$1,500** | \$3,000 | \$3,000: **wrong** |
| CTC phase-out §24(h)(3) | \$400,000 | \$200,000 ("any other case") | \$200,000 | right |
| §199A threshold, §461(l) | 200% "joint return" | single's | single's | right |
| §121 exclusion | \$500,000 | \$250,000 | \$250,000 | right |
| §21 dependent care credit | allowed | **denied** (§21(e)(2)) | **denied**: §2(b)(2)(B) makes the taxpayer unmarried only for HOH; §21(e)(2) still sees a married taxpayer, and the §21(e)(4) exception needs the spouse out of the home for the last 6 months | allowed: **wrong** |
| §86 social security base amount | \$32,000 | **zero** if they lived together (§86(c)(1)(C)) | \$25,000 | moot: the model already includes 85% of every benefit |

So **HOH needs almost nothing new**: its thresholds are already the "other" ones. MFS needs its own tables and three ½-of-joint thresholds. Both need the spouse's income off the return, and both lose §21.

## 3. Decisions proposed

### D1. Who is a nonresident-alien spouse, year by year

A living spouse is a **nonresident alien for tax year Y** when `citizen` does not include `US` and the person is not US-resident **at any time** in Y. Residency is per person and per date (the residency moves table). A non-citizen living in the US is taken to be a resident alien (a green card or substantial presence, §7701(b)), as the model already does for dependents (`householdUsResident`).

A move year is the hard case. §6013(a)(1) says "at any time", so a spouse who leaves the US in July is a nonresident alien for that year. Q3.

### D2. One scenario parameter: the election

`usNraSpouseElection` on US_TAX:

- `ELECT`: the §6013(g) (or (h)) election is in effect from the first year it can apply and is never revoked. That is today's behaviour: MFJ, worldwide income of both on the return.
- `NONE`: no election. In every year the spouse is a nonresident alien (D1), the citizen files HOH or MFS (D3), and the spouse's income is off the return (D4).

It is a whole-plan choice, which §6013(g)(6) makes the honest one: a couple can elect once and revoke once, and a plan that flipped yearly would be taking a choice the law does not offer. A revocation year is Q2. The default is Q1.

The parameter is inert unless the plan has two people and the spouse is not a US citizen, so it changes no existing result whatever its default.

### D3. A fifth status, `MFS`

`usFilingStatusForYear` gains the nonresident-alien input from D1 and the election from D2:

```
both alive, spouse NRA this year, election NONE:
    qualifying person (design 144's hohQualifyingPerson) → HOH
    else                                                  → MFS
```

`US_FILING_STATUS.MFS`, its Form 1040 label, `tablesFor('MFS')` → new `_brackets_mfs`, `_ltcg_mfs`, `_stdDeduction_mfs` in each year module (2024–2027, from the Rev. Procs. on disk; 2025's standard deduction is P.L. 119-21 §70102's, as for the other statuses). `usFilingSingle` stays "not MFJ", which §3 shows is right for every reader except the four marked wrong; those read the status:

- `_niitThresholdMfs`, `_addlMedicareThresholdMfs`: ½ of the joint figure, defined once on the base as a getter, not a fourth table entry.
- `_computeCapitalLoss`: \$1,500 for MFS.
- `_computeDependentCareCredit`: zero unless the status is MFJ, or the household is single (no spouse in the plan, or widowed). This also corrects HOH-with-NRA-spouse.

`usFilingStatus` is written to state for a plan with dependents (design 144 §6.3) **or** with a nonresident-alien spouse, and only then. Plans without either keep their state byte for byte.

### D4. The spouse's income leaves the return: a share per booking

This is most of the work. Each US booking is scaled by the share of the income that belongs to people **on the US return** this year:

```
usShare(state, action, canonicalKey) =
    state.usOffReturnPersons absent → 1                               (fast path: every plan today)
    else Σ over owners p of fraction(p) × (p on the return ? 1 : 0)
```

- `fraction(p)` is `resolveAttributionFractions` (design 76), the same resolver the AU side already uses. A joint account is split by its ownership fractions.
- `state.usOffReturnPersons` is set at the 1 January period advance, next to the filing status, and only for a plan with a nonresident-alien spouse and election `NONE`. Its absence is the fast path: one property read per booking on every other plan. Design 139's rule: no change may be slower.
- **Unresolved ownership** (the resolver returns null): Q4.

The ~45 booking sites (31 `usOrdinaryIncomeYTD`, 13 `usNetInvestmentIncomeYTD`, 9 `usCapitalGainsYTD`, 3 `usNegativeIncomeYTD`, plus the per-person wage, SE and FEIE maps, collectibles, §1250, the passive and foreign baskets) live in 7 files, chiefly `us-tax-module-2026.js` (a handler map) and `au-tax-module-2026.js` (the `bookAu*` helpers).

**Two ways to apply the share.**

- **(a) At each site**: multiply the booked amount by `usShare`. That is explicit, and a reader sees it at the booking. It costs more edits, and a new classifier can forget it. A golden whose spouse owns everything catches the omission (§6).
- **(b) In one wrapper** round the handler map: run the handler, then scale every `us*YTD` field it changed by the share. Few edits, but it scales by field name, and handlers also touch non-additive state (basis, wash-sale replacement lots, §1291 pools). A wrapper that scales the wrong field fails silently.

*Proposed: (a)*, with the helper and a test that fails for any handler that books an action carrying a spouse's personKey at full value.

### D5. The FTC and the Art 22(2) handoff follow the same people

- **FTC.** The AU settle stages `action.tax` (the household's AU tax) as creditable. Under D4 it stages the sum of `personTaxDetails[p].tax` over people on the return only. An NRA spouse's Australian tax credits nothing on the citizen's return. Their income is not on it either, so nothing is lost.
- **The FITO handoff** (design 52 §4.6) measures the US tax on the return's US-source income. With the spouse's income off the return it is the citizen's alone, and it must be paid to the citizen's AU return only. Phase 2 checks how the AUD handoff is split across `personTaxDetails` today, and pins it to the citizen.
- **The spouse's own US-source income** (a US account the spouse owns) would in law go on a 1040-NR, or bear treaty withholding (Art 10–11). It is dropped here, as the `usPersonHousehold` gate already drops it for a household with no US person. Q5.

### D6. The state return

A nonresident-alien spouse makes no difference to the state return while the household lives in Australia: there is no state return. In a move year, the state still files on the federal "not MFJ" proxy. No state module has MFS tables, and this design adds none (§7).

### D7. Phasing

1. **Phase 1, status and tables.** D1–D3: the parameter, the NRA test, MFS, its tables and thresholds, the §21 denial, the editor control and its help. The spouse's income is still on the return: an MFS return over joint income. **Not shippable alone** for a plan that sets `NONE`. So phase 1 lands only with phase 2, or with `NONE` hidden behind a warning.
2. **Phase 2, attribution.** D4–D5: `usShare` at every site, the FTC and handoff restricted to people on the return. Golden `nra-spouse-hoh` and `nra-spouse-mfs`.
3. **Phase 3, advisory.** A load-time advisory, like `pfic-advisory.js`: a spouse is not a US citizen; name the status each year will take and the election parameter.

Phases 1 and 2 are one PR.

## 4. Engine cost

Plans without a nonresident-alien spouse pay one `undefined` property read per booking (`state.usOffReturnPersons`) and one more comparison at the 1 January advance. Measured with `scripts/lab/perf-path.mjs --ab` on the reference plan before merge, as #822 requires.

## 5. Optimizer

The election is a whole-plan categorical. It is visible to a compare (two Copies of the plan, a paired MC run, design 138) from phase 1. Whether the optimizer should search it is Q6.

## 6. Tests

- `us-filing-status.test.js`: the D3 table. NRA spouse with and without a qualifying person, elected or not, the death of either spouse (the survivor's status is design 144's; an NRA survivor files no US return), a move year (per Q3).
- Rate modules: MFS brackets, breakpoints and standard deduction against the Rev. Proc. tables, 2024–2027; NIIT and Additional Medicare at ½ of joint; \$1,500 capital loss.
- §21: zero for MFS, and for HOH with an NRA spouse; unchanged for MFJ and a single parent.
- Attribution: an action carrying the spouse's personKey books nothing; a joint account books its citizen fraction; every handler in the map is exercised by a spouse-owned action (the guard D4 (a) needs).
- FTC: only the citizen's AU tax is staged.
- Goldens: every existing golden unchanged (no plan has a non-citizen spouse); two new ones.
- EVT ids `EVT-NRA-1…n`.

## 7. What this does not do

- **MFS for two citizens**, or for an electing couple after the first year (Pub. 54 Example 1). It is rarely cheaper for a couple who can file jointly, and it needs the second spouse's return.
- **The spouse's own US return** (1040-NR, or a dual-status return in a move year), and withholding on their US-source income. Q5.
- **State MFS tables.** D6.
- **AMT** (the MFS exemption is half the joint one): the model has no AMT.
- **Community property**: none of the model's states or Australia has it.

## 8. Questions for the owner

**Decided 15 Dec 2026: every answer below as proposed.**

1. **The default for `usNraSpouseElection`.** *Proposed: `NONE`, the law's default*, since no plan reaches it. A user who adds a non-citizen spouse then sees what an unelected couple files, and phase 3's advisory points at the choice.
2. **Revocation.** Model a revocation year (elected through year R, MFS/HOH from R+1, never again)? *Proposed: no.* A whole-plan switch; revisit if a study needs "elect while working, revoke in retirement".
3. **The move year.** A spouse who is a US resident for part of the year is a nonresident alien under §6013(a)(1) "at any time". Without the election, *proposed:* the spouse's income for the **whole** year is off the citizen's return (their US-period income belongs on their own dual-status return, which is not modelled), and the citizen files HOH/MFS. Alternatively, only the non-resident months could come off. That is closer to the spouse's tax, but not to the citizen's return, which the model computes.
4. **Income whose ownership does not resolve.** *Proposed: on the return in full* (the citizen's), and counted in the advisory, so an unowned account overstates rather than hides US tax.
5. **The spouse's US-source income.** *Proposed: out of scope, named in the advisory* ("the spouse's US-source income bears US tax the model does not compute"), as the household-level gate already does.
6. **The optimizer.** Should it search the election? *Proposed: later.* A paired compare answers it for one plan now, and a whole-plan categorical is a new kind of optimizer dimension.

## 9. As built (15 Dec 2026)

- **D4 uses option (b), the wrapper, not (a).** The objection to (b) in §3 was that it would scale "by field name" and so could reach non-additive state. The settle already keeps the exact list of this year's US return inputs: the fields it resets (`YTD_FIELDS.US` and the per-person maps). The wrapper scales only those, so basis, pools, wash-sale lots, balances and every AU accumulator are out of its reach by construction. With that list it also covers every handler written later, which (a) could not.
  - The list moved to a leaf module, `src/finance/tax/us/us-return-fields.js`, which both the settle and the dispatch import, so there is no import cycle.
  - The wrapper is `reduceOnUsReturn` in `us-return-share.js`. It is called from the two dispatch points (`TaxEngine.registerDynamic`, `DynamicTaxReducer`) and the static `registerReducers`. The two reducers that book US interest themselves (`UsSavingsInterestCreditReducer`, `CashSleeveInterestApplyReducer`) call it too.
  - EVT-NRA-9 is the guard §3 asked for: a handler that books to every return input loses all of it for a spouse-owned action, and keeps its AU and pool writes.
- **The NRA test needs the year's moves in advance.** §6013(a)(1) says "at any time", so a spouse who leaves in July is an NRA from 1 January. US_TAX therefore seeds `usNraSpouse` with the household's starting residency and its resolved moves. The 1 January patch reads that record, not the live `people` residency.
- **Unowned accounts.** `ownershipFractions` already treats an account with no owner as joint, so half of its income is on the return. Q4's "on the return in full" applies only when nothing resolves, an action with no personKey, stateKey or owners. The phase 3 advisory names the unowned accounts.
- **§2(a)(2)(B).** A survivor whose nonresident-alien spouse died in such a year gets no QSS (`qssBarred`).
- **Cost.** `perf-path --ab` on the reference plan, both trees in the scratchpad, 6 rounds each way: −0.5% and +0.4%, i.e. no slower. The fast-path check is inline at the two dispatch points.
- **Goldens.** Every existing golden is byte-identical; the run with ELECT is byte-identical to main. New: `nra-spouse-mfs` and `nra-spouse-hoh`. Both start in 2030, so they also fire `AU_CGT_DEEMED_SALE_LATE` (#788), which moves from `KNOWN_GAPS` to `COVERED`.
- **Help:** `help/concepts/non-citizen-spouse.md`. Tests: `tests/unit/evt-nra-spouse.test.mjs`, EVT-NRA-1…12.

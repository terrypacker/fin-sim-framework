/*
 * Copyright (c) 2026 Terry Packer.
 *
 * Licensed under the Apache License, Version 2.0 (the "License");
 * you may not use this file except in compliance with the License.
 * You may obtain a copy of the License at
 *
 *     http://www.apache.org/licenses/LICENSE-2.0
 */

import { superIncomeStreamTax, isMsbs } from './account-rules/au/msbs.js';
import { transferBalanceCap } from './tax/au/au-super-limits.js';
import { auPartYear } from './tax/au/au-part-year.js';
import { UsTaxRates2024 } from './tax/us/us-tax-rates-2024.js';
import { UsTaxRates2025 } from './tax/us/us-tax-rates-2025.js';
import { UsTaxRates2026 } from './tax/us/us-tax-rates-2026.js';
import { UsTaxRates2027 } from './tax/us/us-tax-rates-2027.js';
import { AuTaxRates2024 } from './tax/au/au-tax-rates-2024.js';
import { AuTaxRates2025 } from './tax/au/au-tax-rates-2025.js';
import { AuTaxRates2026 } from './tax/au/au-tax-rates-2026.js';
import { AuTaxRates2027 } from './tax/au/au-tax-rates-2027.js';
import { LAST_PUBLISHED_FICA_YEAR } from './tax/us/fica-rates.js';
import { usFilingStatusOf } from './tax/us/us-filing-status.js';
import {
  InflationAdjustedUsTaxRates,
  InflationAdjustedAuTaxRates,
  bracketIndexationFactor,
  BRACKET_INDEX_SERIES,
  DEFAULT_BRACKET_INDEX_SPREADS,
} from './tax/inflation-adjusted-tax-rates.js';

// Per-person AU maps whose non-zero balance means a person accrued AU tax
// exposure this fiscal year. Used by computeAuTaxPerPerson to detect a person
// who died mid-year (already gone from state.people) but still owes a final-year
// return (design/68 Gap 1). Franking credits / earned-income views are excluded:
// they are credits or duplicate views, not a standalone reason to file.
// Household AU scalars that design 76 migrated to per-person maps. Anything left in
// one of these at settle time is income that resolved to nobody, and it gets divided
// by headcount below — the very behaviour design 76 exists to remove. Post-P3 both
// reference scenarios drain these to zero, so a non-zero value means a newly added
// income type skipped attribution. Warned about rather than thrown on: the scalar is
// still a correct-in-total fallback, and a hard throw would take down a user's run
// over an accuracy regression. `tests/unit/design-76-no-household-residue.test.mjs`
// is the enforcing check.
const AU_MIGRATED_HOUSEHOLD_FIELDS = [
  'auOrdinaryIncomeYTD',
  'auCapitalGainsYTD',
  'auDiscountableGainsYTD',
  'auRealCapitalGainsYTD',
  'auDeferredCapitalGainsYTD',
  'auDeferredDiscountableGainsYTD',
  'auGrossCapitalLossesYTD',
  'usSourceOrdinaryAudYTD',
  'usSourceCapGainsAudYTD',
  'usSourceRealCapGainsAudYTD',
  'usSourceGrossCapLossesAudYTD',
];

/**
 * True in dev/test, false in a production build — mirrors state-utils' strict gate.
 *
 * Read per call rather than cached at module load so a test can opt a single case out
 * of the escalation (the two that deliberately exercise the legacy shared-pool split).
 * Runs once per country per simulated year, so the cost is irrelevant.
 */
function _attributionWarningsOn() {
  try {
    if (typeof process !== 'undefined' && process.env) {
      if (process.env.AU_ATTRIBUTION_WARN === 'off') return false;
      if (process.env.AU_ATTRIBUTION_WARN === 'on')  return true;
      if (process.env.NODE_ENV === 'production') return false;
    }
  } catch { /* no process (browser) */ }
  return true;
}
/**
 * Escalate the warning to a throw. On in dev/test — where an un-attributed income
 * type is a programming error being introduced right now, and failing at the point
 * of introduction is worth far more than a correct-in-total number — and off in a
 * production build, where the user's run should survive.
 */
function _attributionStrict() {
  try {
    if (typeof process !== 'undefined' && process.env) {
      if (process.env.AU_ATTRIBUTION_STRICT === 'off') return false;
      if (process.env.AU_ATTRIBUTION_STRICT === 'on')  return true;
      if (process.env.NODE_ENV === 'production') return false;
    }
  } catch { /* no process (browser) */ }
  try {
    if (typeof import.meta !== 'undefined' && import.meta.env && import.meta.env.PROD) return false;
  } catch { /* import.meta.env absent */ }
  return true;
}
/** Fields already reported this session — one warning each, not one per settle. */
const _warnedFields = new Set();

const AU_PER_PERSON_INCOME_FIELDS = [
  'auPersonOrdinaryIncomeYTD',
  'auPersonCapitalGainsYTD',
  'auPersonDiscountableGainsYTD',
  'auPersonRealCapitalGainsYTD',
  'auPersonDeferredCapitalGainsYTD',
  'auPersonDeferredDiscountableGainsYTD',
  'auPersonPost2027DiscountBaseYTD',
  'auPersonPost2027NewDwellingYTD',
  'auPersonGrossCapitalLossesYTD',
  'auPersonNonResidentWithholdingYTD',
  'auPersonNrWithholdingInterestYTD',
  'auPersonNrWithholdingUnfrankedDividendYTD',
  'auPersonSuperTaxYTD',
];

/**
 * TaxSettleService — year-aware computation of end-of-period tax liability.
 *
 * Holds a registry of BaseTaxRatesModule instances keyed by country+year.
 * At settlement time, the correct module is resolved from state.currentPeriods,
 * using the same highest-year-<= logic as TaxEngine.
 *
 * Registered modules (ordered by country and financial year):
 *   US 2024  — IRS Rev. Proc. 2023-34 MFJ brackets
 *   US 2025  — IRS Rev. Proc. 2024-40 MFJ brackets
 *   US 2026  — IRS Rev. Proc. 2025-32 MFJ brackets (permanent OBBBA schedule)
 *   US 2027  — IRS Rev. Proc. 2026-35 MFJ brackets
 *   AU 2024  — ATO FY2024-25 (Stage 3 tax cuts)
 *   AU 2025  — ATO FY2025-26 (30% bracket extended to $135k)
 *   AU 2026  — ATO FY2026-27 ($18,201–$45,000 band cut 16% → 15%; CGT unchanged)
 *   AU 2027  — ATO FY2027-28 (CGT reform: 50% discount removed + 30% min tax; band 15% → 14%)
 *
 * For years beyond the highest registered year, the highest available module
 * is used as a forward-compatibility fallback.
 */
/**
 * Every person's concessional contributions for the financial year, summed — the
 * s293-30 "low tax contributed amounts" for a return with no per-person split.
 */
function _sumConcessional(byPerson) {
  if (byPerson == null) return 0;
  return Object.values(byPerson)
    .reduce((sum, rec) => sum + Math.max(0, rec?.concessionalYTD ?? 0), 0);
}

/** See `TaxSettleService.usBracketBaseYear` — pinned, never the newest table's year. */
const US_REAL_DOLLAR_BASE_YEAR = 2026;

export class TaxSettleService {
  constructor() {
    /** @type {Record<string, import('./tax/base-tax-rates-module.js').BaseTaxRatesModule>} */
    this._modules = {};

    for (const m of [
      new UsTaxRates2024(),
      new UsTaxRates2025(),
      new UsTaxRates2026(),
      new UsTaxRates2027(),
      new AuTaxRates2024(),
      new AuTaxRates2025(),
      new AuTaxRates2026(),
      new AuTaxRates2027(),
    ]) {
      this._modules[`${m.countryCode}_${m.year}`] = m;
    }
  }

  /**
   * Compute total US federal tax liability for the period.
   *
   * Resolves the correct year's module from state.currentPeriods.US.
   * Filing status: Married Filing Jointly (MFJ).
   * FTC credit applied after computing gross liability (cannot exceed liability).
   *
   * @param {object} state - Simulation state snapshot
   * @param {object} [opts] - passed to the module's computeTax (`art22Floor`, #772)
   * @returns {TaxComputationResult} Structured result including line items, rates, netLiability, and taxYear
   */
  computeUsTax(state, opts) {
    const result = this._getModule('US', state).computeTax(state, opts);
    const period = state.currentPeriods?.US;
    result.taxYear = period ? new Date(period.startMs).getUTCFullYear() : undefined;
    return result;
  }

  /**
   * Compute total AU tax liability for the period.
   *
   * Resolves the correct year's module from state.currentPeriods.AU.
   * Resident:     progressive brackets + Medicare levy, franking credits offset.
   * Non-resident: flat brackets (no threshold), withholding added directly.
   *
   * taxYear reflects the financial year start (e.g. 2025 = FY2025-26 starting July 2025).
   *
   * @param {object} state - Simulation state snapshot
   * @returns {TaxComputationResult} Structured result including line items, rates, netLiability, and taxYear
   */
  computeAuTax(state) {
    // Design 95 §9.4 phase 8 — the household fallback path. `auLowTaxContributionsYTD`
    // is written per person by `computeAuTaxPerPerson`; this branch never runs that
    // loop, so without the aggregation here Div 293 was STRUCTURALLY zero on a
    // peopleless or whole-household AU run, however high the income. Summed rather
    // than apportioned: there is one notional taxpayer on this path, and Div 293 is
    // charged on the contributions they made.
    const period = state.currentPeriods?.AU;
    // Design 143 phase 1b — one notional taxpayer on this path, so the primary's history.
    const partYear = period
      ? auPartYear(Object.values(state.people ?? {})[0]?.residencyHistory, period.startMs, period.endMs)
      : null;
    const result = this._getModule('AU', state).computeTax({
      ...state,
      auLowTaxContributionsYTD: state.auLowTaxContributionsYTD
        ?? _sumConcessional(state.auSuperCapsByPerson),
      ...(partYear ? { auPartYear: partYear } : {}),
    });
    if (partYear) result.partYear = partYear;
    result.taxYear = period ? new Date(period.startMs).getUTCFullYear() : undefined;
    return result;
  }

  /**
   * Compute AU tax separately for each person who was resident during the fiscal
   * year — the living residents in state.people PLUS anyone who accrued AU income
   * this year and has since died (design/68 Gap 1). A person who dies partway
   * through the year is removed from state.people the moment PERSON_DIED fires,
   * but their per-person accumulators still hold the pre-death income at settle
   * time (the reset runs later, in the apply reducer), so their final-year return
   * must still be filed and its liability debited. Prior-year deaths were already
   * zeroed at their own settle, so the non-zero-balance check naturally excludes
   * them and does not dilute numResidents.
   *
   * Each AU YTD field is resolved as:
   *   personValue = auPersonXYTD[key] + auXYTD / numResidents
   *
   * This lets each income type migrate incrementally: once an event writes
   * directly to the per-person map its shared-pool contribution drops to 0,
   * while un-migrated types continue to split evenly from the shared pool.
   *
   * Used when state.auPersonOrdinaryIncomeYTD is populated (i.e. the
   * InternationalRetirementFinancialState is in use).
   *
   * @param {object} state - Simulation state snapshot
   * @returns {{ personKey: string, personName: string, taxDetail: TaxComputationResult }[]}
   */
  computeAuTaxPerPerson(state) {
    const people   = state.people ?? {};
    const deceased = state.deceased ?? {};
    const period   = state.currentPeriods?.AU;

    // Resident-of-the-year set: living residents ∪ mid-year-deceased who were AU
    // residents for part of this fiscal year. Two independent signals so both the
    // migrated-income and shared-pool-only cases are covered:
    //   (1) a non-zero per-person AU balance — catches income already migrated to
    //       the per-person maps (design 52/55).
    //   (2) an AU-resident death dated inside this fiscal period — catches income
    //       that only ever lived in the shared pool (no per-person attribution),
    //       and keeps numResidents correct so the survivor's shared-pool split is
    //       unchanged from the pre-death allocation.
    const activeKeys = new Set(Object.keys(people).filter(k => people[k] != null));
    for (const field of AU_PER_PERSON_INCOME_FIELDS) {
      const map = state[field];
      if (!map) continue;
      for (const [k, v] of Object.entries(map)) {
        if (v) activeKeys.add(k);
      }
    }
    if (period) {
      for (const [k, rec] of Object.entries(deceased)) {
        if (rec?.taxJurisdiction !== 'AU') continue;
        const t = rec.date instanceof Date ? rec.date.getTime()
                : (rec.date != null ? new Date(rec.date).getTime() : NaN);
        if (!Number.isNaN(t) && t >= period.startMs && t < period.endMs) activeKeys.add(k);
      }
    }

    const residentKeys = [...activeKeys];
    const numResidents = Math.max(1, residentKeys.length);
    const auModule = this._getModule('AU', state);
    const taxYear  = period ? new Date(period.startMs).getUTCFullYear() : undefined;

    // Design 76 P5: every AU-assessable income type now attributes to a person, so
    // nothing should be sitting on these household scalars. Anything that is has
    // skipped attribution, and dividing it by headcount is the bug this design
    // exists to remove — right only by accident, for a jointly held asset with equal
    // owners, and wrong for everything else.
    //
    // Surfaced rather than silently split, and surfaced loudly in dev/test because
    // that is where a newly added income type gets introduced. Production keeps
    // running: the scalar is still correct in TOTAL, so a household's headline tax
    // is right even when the split is not, and taking down someone's simulation over
    // an accuracy regression is the wrong trade. `AU_ATTRIBUTION_STRICT=on` forces
    // the throw anywhere; `AU_ATTRIBUTION_WARN=off` silences the warning.
    const residues = AU_MIGRATED_HOUSEHOLD_FIELDS
      .map(field => ({ field, value: state[field] ?? 0 }))
      .filter(r => Math.abs(r.value) > 0.005);
    if (residues.length > 0 && numResidents > 1) {
      const detail = residues.map(r => `${r.field}=${r.value.toFixed(2)}`).join(', ');
      const message =
        `[design 76] AU income reached the settle unattributed and would be split `
        + `${numResidents} ways: ${detail}. Australia has no joint assessment — stamp the `
        + `emitting action with personKey / stateKey / owner fields so it attributes to `
        + `whoever actually earns it.`;
      if (_attributionStrict()) throw new Error(message);
      for (const { field } of residues) {
        if (_attributionWarningsOn() && !_warnedFields.has(field)) {
          _warnedFields.add(field);
          console.warn(`${message} (AU_ATTRIBUTION_WARN=off to silence.)`);
        }
      }
    }

    // Each person's US-source income (AUD), on the same hybrid as everything below.
    // Hoisted because the FITO *tax* apportionment (design 76 Gap D / P4) needs the
    // household total as its denominator, not just this person's slice.
    const usSourceFor = (k) =>
        (state.auPersonUsSourceOrdinaryAudYTD?.[k] ?? 0) + (state.usSourceOrdinaryAudYTD ?? 0) / numResidents
      + (state.auPersonUsSourceCapGainsAudYTD?.[k] ?? 0) + (state.usSourceCapGainsAudYTD ?? 0) / numResidents;
    // Design 146 D5 — the US tax was paid on the citizen's return only when a nonresident-alien
    // spouse is off it, so only the people on that return share the handoff.
    const offUsReturn = state.usOffReturnPersons;
    const onUsReturn  = offUsReturn?.length > 0 ? residentKeys.filter(k => !offUsReturn.includes(k)) : residentKeys;
    const usSourceTotal = onUsReturn.reduce((sum, k) => sum + usSourceFor(k), 0);

    return residentKeys.map((key) => {
      // Living person, else the death-captured record (name + Age Pension flag).
      const person = people[key] ?? deceased[key] ?? {};

      const perPersonShare = (map, shared) =>
        (map?.[key] ?? 0) + (shared ?? 0) / numResidents;

      // Design 143 phase 1b (#440) — the person's part-year residency this income year
      // (ITRA s18 months, MLA s9 days), or null for a year spent in one country.
      const partYear = period
        ? auPartYear(person.residencyHistory, period.startMs, period.endMs)
        : null;

      const personState = {
        ...state,
        ...(partYear ? { auPartYear: partYear } : {}),
        auOrdinaryIncomeYTD:         perPersonShare(state.auPersonOrdinaryIncomeYTD,         state.auOrdinaryIncomeYTD),
        auCapitalGainsYTD:           perPersonShare(state.auPersonCapitalGainsYTD,            state.auCapitalGainsYTD),
        auDiscountableGainsYTD:      perPersonShare(state.auPersonDiscountableGainsYTD,       state.auDiscountableGainsYTD),
        // design 83 G7 step 3 — the apportioned base and its relief travel with the
        // discountable gain they belong to, or the person's return would apply a flat
        // 50% to a base someone else's apportionment had already reduced.
        auDiscountApportionedBaseYTD: perPersonShare(state.auPersonDiscountApportionedBaseYTD, state.auDiscountApportionedBaseYTD),
        auDiscountAllowanceYTD:       perPersonShare(state.auPersonDiscountAllowanceYTD,       state.auDiscountAllowanceYTD),
        auRealCapitalGainsYTD:       perPersonShare(state.auPersonRealCapitalGainsYTD,        state.auRealCapitalGainsYTD),
        // design 132 — written only when present, so a plan with no lot held across
        // 1 July 2027 hands the rates module exactly the state it always did.
        ...((state.auPersonDeferredCapitalGainsYTD != null || state.auDeferredCapitalGainsYTD != null) ? {
          auDeferredCapitalGainsYTD:      perPersonShare(state.auPersonDeferredCapitalGainsYTD,      state.auDeferredCapitalGainsYTD),
          auDeferredDiscountableGainsYTD: perPersonShare(state.auPersonDeferredDiscountableGainsYTD, state.auDeferredDiscountableGainsYTD),
        } : {}),
        // design 132 §4 step 4 — the year's post-2027 losses, gross, which s102-5 Step 1
        // spends on the deferred gain first. Present only in a year that made one.
        ...((state.auPersonGrossCapitalLossesYTD != null || state.auGrossCapitalLossesYTD != null) ? {
          auGrossCapitalLossesYTD:      perPersonShare(state.auPersonGrossCapitalLossesYTD,      state.auGrossCapitalLossesYTD),
          usSourceGrossCapLossesAudYTD: perPersonShare(state.auPersonUsSourceGrossCapLossesAudYTD, state.usSourceGrossCapLossesAudYTD),
        } : {}),
        // design 132 §7.5 — the s115-115 discount on a post-2027 dwelling gain (Case A),
        // present only in a year that sold one.
        ...(state.auPersonPost2027DiscountBaseYTD != null ? {
          auPost2027DiscountBaseYTD:      perPersonShare(state.auPersonPost2027DiscountBaseYTD,      0),
          auPost2027DiscountAllowanceYTD: perPersonShare(state.auPersonPost2027DiscountAllowanceYTD, 0),
          // #789 — the s115-102 part of that base, outside the minimum tax (s119-5(2)(b)).
          ...(state.auPersonPost2027NewDwellingYTD != null
            ? { auPost2027NewDwellingYTD: perPersonShare(state.auPersonPost2027NewDwellingYTD, 0) } : {}),
        } : {}),
        auNonResidentWithholdingYTD: perPersonShare(state.auPersonNonResidentWithholdingYTD,  state.auNonResidentWithholdingYTD),
        auNrWithholdingInterestYTD:          perPersonShare(state.auPersonNrWithholdingInterestYTD,          state.auNrWithholdingInterestYTD),
        auNrWithholdingUnfrankedDividendYTD: perPersonShare(state.auPersonNrWithholdingUnfrankedDividendYTD, state.auNrWithholdingUnfrankedDividendYTD),
        auSuperTaxYTD:               perPersonShare(state.auPersonSuperTaxYTD,                state.auSuperTaxYTD),
        // design 95 §9.1 phase 6b — the s290-150 deduction. The classifier attributes
        // it to the contributor, so the map is normally the whole story; the shared
        // term is the peopleless-run fallback and splits like every other one here.
        auDeductibleSuperYTD:        perPersonShare(state.auPersonDeductibleSuperYTD,          state.auDeductibleSuperYTD),
        // design 95 §9.4 phase 8 — s293-30 low tax contributed amounts, i.e. this
        // person's CONCESSIONAL contributions for the financial year. Read straight
        // off the phase-7 caps record and NOT through `perPersonShare`: Div 293 is a
        // per-individual liability on their own contributions, and there is no
        // household bucket that could sensibly be split between two members.
        auLowTaxContributionsYTD:    state.auSuperCapsByPerson?.[key]?.concessionalYTD ?? 0,
        // Div 36 loss pool (design 86 G1). NOT a perPersonShare: there is no household
        // scalar to split, because a carried-forward loss belongs to one taxpayer and
        // splitting it would let one spouse's loss shelter the other's income.
        auTaxLossPool:               state.auPersonTaxLossPool?.[key] ?? 0,
        // s102-5 net capital losses (design 90 §5). NOT a perPersonShare, for exactly the
        // reason stated above, and a DIFFERENT pool from the Div 36 one: s102-10(2)
        // forbids a net capital loss from reducing assessable income at all.
        auCapitalLossPool:           state.auPersonCapitalLossPool?.[key] ?? 0,
        auFrankingCreditYTD:         perPersonShare(state.auPersonFrankingCreditYTD,          state.auFrankingCreditYTD),
        // Design 119 phase 5 — an MSBS pension's assessable amount and its non-refundable
        // offsets (Div 301), the defined benefit income cap applied (Div 303).
        auSuperIncomeStream:         superIncomeStreamTax(state.auPersonSuperStreamYTD?.[key],
          definedBenefitIncomeCap(state, key)),
        // FITO (design 52 §4.5): the US-source removal set — the slice
        // _assessResidentPreFito subtracts for the "without US-source" pass that
        // sizes the FITO limit. Design 76 Gap D migrates it per-person on the same
        // hybrid as the income above, and that pairing is load-bearing rather than
        // cosmetic: this set MUST be attributed identically to the income it is a
        // subset of. Give Terry 100% of an IRA distribution's assessable income but
        // only half its US-source slice and his "without" pass removes too little,
        // overstating his limit, while Jeanne's removes income she never had.
        usSourceOrdinaryAudYTD:      perPersonShare(state.auPersonUsSourceOrdinaryAudYTD,     state.usSourceOrdinaryAudYTD),
        usSourceCapGainsAudYTD:      perPersonShare(state.auPersonUsSourceCapGainsAudYTD,     state.usSourceCapGainsAudYTD),
        usSourceRealCapGainsAudYTD:  perPersonShare(state.auPersonUsSourceRealCapGainsAudYTD, state.usSourceRealCapGainsAudYTD),
        // Design 76 Gap D / P4 — the one FITO input that cannot be *attributed*.
        // US tax is assessed MFJ and stamped once per US settle, so there is no
        // per-person value to migrate to; it has to be APPORTIONED. The basis is each
        // person's share of the US-source income Australia is also taxing, which is
        // exactly what the three lines above now provide.
        //
        // Why that basis: this figure exists to cap the FITO, and the cap is meant to
        // relieve the US tax borne on the income AU is taxing a second time. Handing a
        // person half the household's US tax when they hold 90% of the US-source income
        // under-relieves them and over-relieves their spouse, whose own limit then
        // wastes the excess (FITO has no carryforward — §4.5). Apportioning by income
        // share keeps each person's offset proportionate to the double tax they bear,
        // and degrades to the old even split when the two shares are equal.
        //
        // Zero US-source income across the household ⇒ nothing to apportion by; fall
        // back to the even split rather than dividing by zero.
        usTaxPaidOnUsSourceAud: !onUsReturn.includes(key) ? 0
          : usSourceTotal > 0
            ? (state.usTaxPaidOnUsSourceAud ?? 0) * (usSourceFor(key) / usSourceTotal)
            : (state.usTaxPaidOnUsSourceAud ?? 0) / Math.max(1, onUsReturn.length),
        // AU CGT reform (design 57 §6.6): this person's Age Pension / JobSeeker
        // exemption from the 30% CGT minimum tax; read by AuTaxRates2027._cgtRelief.
        auMinTaxExempt:              person.incomeSupportRecipient === true,
      };

      const taxDetail = auModule.computeTax(personState);
      taxDetail.taxYear = taxYear;
      if (partYear) taxDetail.partYear = partYear;

      return { personKey: key, personName: person.name || key, taxDetail };
    });
  }

  // ─── Private ───────────────────────────────────────────────────────────────

  /**
   * Wrap a rates module with inflation-adjusted brackets when inflation has elapsed
   * SINCE THE MODULE'S OWN YEAR.  Returns the base module unchanged when the factor
   * is effectively 1 — which is now the case for every year that has its own
   * statutory table, not merely the sim's first year.
   *
   * The anchor is the point: `bracketIndexationFactor` divides the bracket-index level
   * now by the level in `baseModule.year`, so a published table is used at its
   * published thresholds. Anchoring at sim start (what this did before) double-indexed
   * every registered AU year after the sim's first — FY2026-27 and FY2027-28 are
   * legislated and were being inflated on top of their own indexation.
   *
   * The rate the projection rides is CPI plus the per-country bracket-index spread
   * (`usFederalBracketIndexSpread` / `auBracketIndexSpread`), which is why a US and an
   * AU table past their horizons can diverge from each other and from wage inflation.
   *
   * @param {string} cc
   * @param {import('./tax/base-tax-rates-module.js').BaseTaxRatesModule} baseModule
   * @param {object} state
   * @returns {import('./tax/base-tax-rates-module.js').BaseTaxRatesModule}
   */
  _inflationWrap(cc, baseModule, state) {
    const year = baseModule.year;
    if (cc === 'AU') {
      const factor = bracketIndexationFactor(state, BRACKET_INDEX_SERIES.AU, year);
      return factor > 1.0 ? new InflationAdjustedAuTaxRates(baseModule, factor) : baseModule;
    }
    if (cc === 'US') {
      // Three series, because the three groups of figures on a US table are indexed
      // by three different mechanisms — see BRACKET_INDEX_SERIES. They coincide until
      // a scenario sets a spread on one of them, which is exactly when collapsing
      // them would start quietly moving figures nobody asked to move.
      const factors = {
        bracket: bracketIndexationFactor(state, BRACKET_INDEX_SERIES.US, year),
        // Anchored at SSA's published year, NOT the rates module's. The module sets
        // `_ficaWageBase` from `ficaWageBase(year)`, which clamps to the last SSA
        // announcement — so registering a US 2027 table while SSA has published only
        // through 2026 would leave the module carrying the 2026 figure while an
        // anchor of `year` believed it was already a 2027 one, dropping a year of
        // projection. It is also the anchor the payroll withholding uses, and the two
        // must agree by construction rather than by the two years happening to match.
        fica: bracketIndexationFactor(state, BRACKET_INDEX_SERIES.US_FICA,
                                      LAST_PUBLISHED_FICA_YEAR),
        // The FEIE cap IS a per-rates-module figure (§911; each year module carries
        // its own), so the module's year is its anchor.
        feie: bracketIndexationFactor(state, BRACKET_INDEX_SERIES.US_FEIE, year),
      };
      if (Object.values(factors).every(f => f <= 1.0)) return baseModule;
      return new InflationAdjustedUsTaxRates(baseModule, factors);
    }
    return baseModule;
  }

  /**
   * Resolve the best-matching rates module for the given country.
   *
   * Uses state.currentPeriods[cc].startMs to derive the tax year, then picks
   * the highest registered year <= that year (same strategy as TaxEngine.get()).
   * Falls back to the highest available year if no period is set in state.
   *
   * @param {string} cc    Country code ('US' or 'AU')
   * @param {object} state Simulation state snapshot
   * @returns {import('./tax/base-tax-rates-module.js').BaseTaxRatesModule}
   */
  _getModule(cc, state) {
    const period = state.currentPeriods?.[cc];
    const baseModule = period
      ? this.ratesForYear(cc, new Date(period.startMs).getUTCFullYear())
      // No period in state — use highest available year as fallback
      : this.ratesForYear(cc, Infinity);
    return this._inflationWrap(cc, baseModule, state);
  }

  /** Registered years for a country, ascending. */
  _yearsFor(cc) {
    const years = Object.keys(this._modules)
      .filter(k => k.startsWith(cc + '_'))
      .map(k => parseInt(k.split('_')[1], 10))
      .sort((a, b) => a - b);
    if (years.length === 0) {
      throw new Error(`[TaxSettleService] No rates module registered for country: ${cc}`);
    }
    return years;
  }

  /**
   * The STATUTORY (un-inflated) rates module for a calendar year — the highest
   * registered year <= `year`, the same selection `_getModule` makes before the
   * inflation wrap. Public so bracket-shaped levers (Roth-conversion ceilings,
   * the MPC cockpit's bracket labels) read the same tables the settle path does
   * instead of pinning a base year of their own.
   *
   * @param {string} cc    Country code ('US' or 'AU')
   * @param {number} year  Calendar year; Infinity selects the highest registered.
   * @returns {import('./tax/base-tax-rates-module.js').BaseTaxRatesModule}
   */
  ratesForYear(cc, year) {
    const years = this._yearsFor(cc);
    const best  = years.filter(y => y <= year).pop() ?? years[0];
    return this._modules[`${cc}_${best}`];
  }

  /**
   * Base year for REAL (inflation-free) US amounts — the year whose dollars a real
   * Roth-conversion or early-withdrawal target is quoted in. `state.inflationAccumulator.US`
   * is 1.0 in the default sim's first year (2026), so this is where quoted-real and nominal
   * coincide.
   *
   * PINNED, not derived from the registry. It used to be "the newest registered US
   * table", which was 2026 by coincidence: registering the 2027 table (Rev. Proc. 2026-35)
   * would have moved it to 2027 and silently re-read every authored real target as one
   * year's inflation larger. The bracket ceilings no longer need it to match a table —
   * they index each year's table from that table's own year, as the settle does.
   *
   * @returns {number}
   */
  get usBracketBaseYear() {
    return US_REAL_DOLLAR_BASE_YEAR;
  }

  /**
   * The US standard deduction the settle will apply for the tax year in `state`: the
   * same module and inflation indexing as `_getModule`, for the year's filing status
   * (`usFilingStatusOf`: MFJ, Single, head of household or surviving spouse), with the
   * §63(f) amount for each person on the return who is 65 (#863).
   * For handlers that must measure income in taxable-income space before the settle runs.
   *
   * The §151(d)(5)(C) senior deduction is not in it: it is not part of the standard deduction,
   * and it moves with the year's MAGI, which a handler mid-year does not have.
   *
   * @param {object} state Simulation state snapshot
   * @returns {number}
   */
  usStandardDeduction(state) {
    return this._getModule('US', state).standardDeductionFor(state);
  }

  /**
   * Gross ordinary income (usOrdinaryIncomeYTD) at the TOP of the MFJ bracket
   * with the given marginal rate, for the given year.
   *
   * "Top of bracket" = lower threshold of the next higher bracket (in taxable-income
   * space) + the standard deduction — the usOrdinaryIncomeYTD level at which a
   * household crosses into the next bracket. Returns Infinity for the top (37%) bracket.
   *
   * Mirrors the settle path: `year`'s statutory table, then indexed by inflation the
   * way `_inflationWrap` indexes it — from THAT TABLE'S OWN YEAR (`bracketIndexationFactor`
   * anchors at the module year), so a year with its own statutory module (2026 = Rev.
   * Proc. 2025-32, 2027 = Rev. Proc. 2026-35) is quoted at its published thresholds and a
   * year past the newest table rides the newest one forward.
   *
   * Past the newest table the brackets ride `annualInflation + bracketSpread` — the same
   * CPI-plus-`usFederalBracketIndexSpread` path `InflationAdjustReducer` advances the
   * settle's US series on, so a "fill to the top of 22%" target lands on the edge the
   * settle will actually use.
   *
   * @param {number} rate            Target marginal rate, e.g. 0.22
   * @param {number} year            Tax year to compute for
   * @param {number} annualInflation Annual inflation (the scenario's `inflationRate`)
   * @param {number} [bracketSpread] `usFederalBracketIndexSpread`; defaults to the model default
   * @returns {number}
   */
  usBracketGrossIncomeCeiling(rate, year, annualInflation = 0.03,
                              bracketSpread = DEFAULT_BRACKET_INDEX_SPREADS.US) {
    const base   = this.ratesForYear('US', year);
    const factor = Math.pow(1 + annualInflation + bracketSpread, year - base.year);

    const idx = base._brackets_mfj.findIndex(([, r]) => r === rate);
    if (idx < 0 || idx + 1 >= base._brackets_mfj.length) return Infinity;
    return (base._brackets_mfj[idx + 1][0] + base._stdDeduction_mfj) * factor;
  }

  /**
   * Gross income (ordinary + long-term gains, before the standard deduction) at the TOP of the
   * MFJ 0% long-term capital-gains band for `year`: the band's taxable-income threshold plus the
   * standard deduction, indexed like {@link usBracketGrossIncomeCeiling}. Below it, a long-term
   * gain is taxed at 0%. Ordinary income stacks UNDER gains (IRC §1(h)), so each ordinary dollar
   * added while gains sit in the band pushes one gain dollar from 0% to 15%.
   * @param {number} year
   * @param {number} [annualInflation=0.03]
   * @param {number} [bracketSpread] `usFederalBracketIndexSpread`; defaults to the model default
   * @returns {number}
   */
  usLtcgZeroBandGrossCeiling(year, annualInflation = 0.03,
                             bracketSpread = DEFAULT_BRACKET_INDEX_SPREADS.US) {
    const base   = this.ratesForYear('US', year);
    const factor = Math.pow(1 + annualInflation + bracketSpread, year - base.year);
    const top    = base._ltcg_mfj?.[1]?.[0];
    if (!Number.isFinite(top)) return Infinity;
    return (top + base._stdDeduction_mfj) * factor;
  }

  /**
   * {@link usBracketGrossIncomeCeiling} as the settle will apply it to the tax year in
   * `state`: the same module, the same realised bracket index (`_inflationWrap`) and the
   * filing status the settle uses (`usFilingStatusOf`). The flat-rate form projects the
   * index at compile time and drifts from the settle once the CPI path departs from the flat
   * rate (issue #769); a handler firing inside the year reads this instead. The index only
   * advances at the period roll, so on 31 Dec it is the very factor the settle reads.
   *
   * @param {object} state Simulation state snapshot
   * @param {number} rate  Target marginal rate, e.g. 0.22
   * @returns {number} Infinity for the top bracket or a rate not on the table
   */
  usBracketGrossCeilingForState(state, rate) {
    const m = this._getModule('US', state);
    const status = usFilingStatusOf(state);
    const { brackets } = m.tablesFor(status);
    const idx = brackets.findIndex(([, r]) => r === rate);
    if (idx < 0 || idx + 1 >= brackets.length) return Infinity;
    return brackets[idx + 1][0] + m.standardDeductionFor(state, status);
  }

  /**
   * {@link usLtcgZeroBandGrossCeiling} as the settle will apply it to the tax year in
   * `state` — see {@link usBracketGrossCeilingForState}.
   * @param {object} state Simulation state snapshot
   * @returns {number}
   */
  usLtcgZeroBandGrossCeilingForState(state) {
    const m = this._getModule('US', state);
    const status = usFilingStatusOf(state);
    const top = m.tablesFor(status).ltcgBrackets?.[1]?.[0];
    if (!Number.isFinite(top)) return Infinity;
    return top + m.standardDeductionFor(state, status);
  }
}

/** Shared read-only instance for the module-level bracket helpers below. */
let _sharedService = null;
function _shared() {
  if (!_sharedService) _sharedService = new TaxSettleService();
  return _sharedService;
}

/**
 * Base year for REAL base-year USD amounts — see `TaxSettleService.usBracketBaseYear`.
 * Read through the service so there is one owner instead of a literal restated at
 * each call site.
 */
export const US_BRACKET_BASE_YEAR = _shared().usBracketBaseYear;

/** The statutory US rates module for `year` — see `TaxSettleService.ratesForYear`. */
export function usRatesForYear(year) {
  return _shared().ratesForYear('US', year);
}

/**
 * Free-function form of `TaxSettleService.usBracketGrossIncomeCeiling`, for callers
 * (scenario toolsets, the MPC cockpit) that have a year and an inflation rate but no
 * simulation state. Previously lived in `us-tax-rates-2025.js` and was hard-pinned to
 * the 2025 tables; it now resolves the year's registered module.
 *
 * @param {number} rate            Target marginal rate, e.g. 0.22
 * @param {number} year            Tax year to compute for
 * @param {number} annualInflation Annual inflation (the scenario's `inflationRate`)
 * @param {number} [bracketSpread]  `usFederalBracketIndexSpread` (undefined ⇒ model default)
 * @returns {number}
 */
export function usBracketGrossIncomeCeiling(rate, year, annualInflation = 0.03, bracketSpread) {
  return _shared().usBracketGrossIncomeCeiling(rate, year, annualInflation, bracketSpread);
}

/** Free-function form of `TaxSettleService.usLtcgZeroBandGrossCeiling`. */
export function usLtcgZeroBandGrossCeiling(year, annualInflation = 0.03, bracketSpread) {
  return _shared().usLtcgZeroBandGrossCeiling(year, annualInflation, bracketSpread);
}

/**
 * A person's defined benefit income cap for the AU year being settled (ITAA 1997 s303-4):
 * the general transfer balance cap ÷ 16, rounded up. In the year their defined benefit
 * income first attracts s301-10 or s301-100 — an MSBS pension at 60 or over — it is pro
 * rata to the days left in the year after that day, plus one (s303-4(2)).
 */
function definedBenefitIncomeCap(state, personKey) {
  const startMs = state.currentPeriods?.AU?.startMs;
  if (startMs == null) return Infinity;
  const fy    = new Date(startMs).getUTCFullYear();
  const full  = Math.ceil(transferBalanceCap(fy, state.limitIndexAccumulator?.AU ?? 1) / 16);
  const born  = state.people?.[personKey]?.birthDate;
  let firstMs = null;
  for (const a of Object.values(state)) {
    const p = a?.pension;
    if (!isMsbs(a) || !p || p.recipientKey !== personKey || born == null) continue;
    const b = new Date(born);
    const at60 = Date.UTC(b.getUTCFullYear() + 60, b.getUTCMonth(), b.getUTCDate());
    const ms = Math.max(p.startMs, at60);
    if (firstMs == null || ms < firstMs) firstMs = ms;
  }
  const endMs = Date.UTC(fy + 1, 6, 1);
  if (firstMs == null || firstMs < startMs || firstMs >= endMs) return full;
  const DAY = 86_400_000;
  const days = Math.round((endMs - startMs) / DAY);
  const left = Math.round((endMs - firstMs) / DAY) - 1;
  return Math.ceil(full * (1 + left) / days);
}

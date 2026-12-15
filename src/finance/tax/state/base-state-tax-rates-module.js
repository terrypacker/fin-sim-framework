/*
 * Copyright (c) 2026 Terry Packer.
 *
 * Licensed under the Apache License, Version 2.0 (the "License");
 * you may not use this file except in compliance with the License.
 * You may obtain a copy of the License at
 *
 *     http://www.apache.org/licenses/LICENSE-2.0
 */

import {
  applyBracketsDetailed,
  marginalBracketRate as _marginalBracketRate,
  flatRateBand,
} from '../bracket-schedule.js';
import { stateNolFor, stateReturnRow } from './state-nol.js';
import { dependentsInYear } from '../../dependents.js';
import { usAge65Count } from '../us/us-age-65.js';
import { US_FILING_STATUS, US_FILING_STATUS_LABEL, usFilingStatusOf, usJointRates, householdUsResident }
  from '../us/us-filing-status.js';

/**
 * BaseStateTaxRatesModule — abstract base for US state + year income-tax rate
 * modules (design 34). The state analog of UsTaxRatesBase.
 *
 * `computeTax(state)` derives state taxable income from the household state
 * accumulators (`stateOrdinaryIncomeYTD`, `statePensionIncomeYTD`,
 * `stateSsIncomeYTD`, `stateCapitalGainsYTD`) and applies the state's brackets,
 * deduction, and treatment flags. All cross-state variation lives in the flags
 * a subclass sets — most states only set brackets + a standard deduction.
 *
 * Treatment flags (subclass-settable):
 *   hasIncomeTax            — false ⇒ zero tax (e.g. South Dakota). No-op states.
 *   _taxesSocialSecurity    — true ⇒ 85% of gross SS is taxable ordinary income.
 *   _pensionExclusionFraction — fraction of statePensionIncomeYTD excluded (HI=1).
 *   _capitalGainsMode       — 'ordinary' (fold CG into the bracket base) or
 *                             'alternative' (tax CG separately at _capitalGainsAltRate, HI).
 *
 * Filing status follows the federal one (`usFilingStatusOf`): a joint return or a surviving
 * spouse reads the MFJ table, a head of household the HOH table when the state has one (the
 * Single table when it does not), and everyone else the Single table (design 144 phase 5).
 */
export class BaseStateTaxRatesModule {
  /** @returns {string}  two-letter state code, e.g. 'NE' | 'HI' | 'SD' */
  get stateCode() { throw new Error(`${this.constructor.name}: stateCode not implemented`); }
  /** @returns {number}  tax year, e.g. 2024 */
  get year()      { throw new Error(`${this.constructor.name}: year not implemented`); }

  /** States with no individual income tax set this false (SD). */
  hasIncomeTax = true;

  // Subclasses set the following in their constructors:
  _brackets_mfj    = [];   // [[threshold, rate], ...] ascending by threshold
  _brackets_single = [];
  _stdDeduction_mfj    = 0;
  _stdDeduction_single = 0;
  // Design 144 phase 5 — a head-of-household table. null: the state's law on disk gives none,
  // and a head of household files on the Single table.
  _brackets_hoh     = null;
  _stdDeduction_hoh = null;
  // #863 — the addition to the standard deduction for each person on the return who is 65 (the
  // federal §63(f) count, us-age-65.js). Nebraska's standard deduction chart (Form 1040N line 6;
  // the 1040N-ES "Additional Standard Deduction for Elderly and/or Blind"): the higher amount
  // on a single or head-of-household return. 0 elsewhere.
  _agedAddition_married   = 0;
  _agedAddition_unmarried = 0;

  // Design 144 phase 5 — a nonrefundable credit per personal exemption: one for the filer, two
  // on a joint return, plus one per dependent the federal return claims a child or other
  // dependent credit for. Nebraska 77-2716.01(1)(b). 0 elsewhere.
  _personalExemptionCredit = 0;
  // Design 144 phase 5 — the state's nonrefundable child and dependent care credit, as a share
  // of the federal §21 credit, for a federal AGI above the floor. Nebraska Form 1040N line 23:
  // 25% above \$29,000. 0 elsewhere.
  _dependentCareCreditRate    = 0;
  _dependentCareCreditAgiFloor = 0;
  // #864 — at or below the floor, a REFUNDABLE credit of the whole federal §21 credit before
  // its tax limit, up to this federal AGI, falling 10 points per \$1,000 or part above it, to 0
  // past the floor. Nebraska 77-2715.07(2)(b) and Form 2441N: \$22,000. Null elsewhere.
  _refundableCareCreditFullAgi = null;

  _taxesSocialSecurity      = false;  // most modeled states exempt SS
  _pensionExclusionFraction = 0;      // 0 = pension fully taxable; 1 = fully excluded (HI)
  _capitalGainsMode         = 'ordinary'; // 'ordinary' | 'alternative'
  _capitalGainsAltRate      = 0;      // used when mode === 'alternative' (HI 0.0725)
  // Design 134 step 4f — the share of community-college property tax paid that the state
  // refunds as an income tax credit. 0 everywhere but Nebraska (77-6706(4): 100% from 2024).
  _communityCollegeCreditRate = 0;

  // Design 145 D2 — how a part-year resident is taxed, transcribed from the state's own
  // instructions: 'prorate-deductions' (Hawaii Form N-15) or 'tax-times-ratio' (Nebraska
  // Schedule III). null in a state with no income tax, which never needs one.
  _partYearMethod = null;

  // #795 — the state starts from federal AGI and has its own NOL computed from the federal
  // one (state-nol.js). Nebraska: 77-2716(2). Off elsewhere until a state's law is on disk.
  _nolFollowsFederal = false;

  computeTax(state) {
    const ret = this._returnOf(state);
    const nol = stateNolFor(this, state, state);
    if (!nol) return this._computeFrom(state, ret, 1);
    const r = this._computeFrom(_withNol(state, nol.excessBusinessLoss, nol.deduction), ret, 1);
    return this._attachNol(r, nol, ret, 1);
  }

  /**
   * Who the return is (design 144 phase 5): the federal status, the table it reads, and the
   * nonrefundable credits that come off the tax before any ratio. Computed once per settle.
   * @private
   */
  _returnOf(state) {
    const status = usFilingStatusOf(state);
    const table = usJointRates(status) ? 'mfj'
      : status === US_FILING_STATUS.HOH && this._brackets_hoh ? 'hoh' : 'single';
    const credits = [];
    if (this._personalExemptionCredit > 0) {
      const exemptions = (status === US_FILING_STATUS.MFJ ? 2 : 1) + this._federalDependentCredits(state);
      credits.push({ kind: 'exemption', exemptions, amount: exemptions * this._personalExemptionCredit,
        label: `Personal Exemption Credit (${exemptions} × ${_dollars(this._personalExemptionCredit)})` });
    }
    let refundableCareCredit = null;
    if (this._dependentCareCreditRate > 0) {
      const federal = federalDependentCareRecord(state, _taxYear(state));
      if (federal && federal.credit > 0 && federal.agi > this._dependentCareCreditAgiFloor) {
        credits.push({ kind: 'dependentCare', federalCredit: federal.credit,
          amount: federal.credit * this._dependentCareCreditRate,
          label: 'Child/Dependent Care Credit (nonrefundable)' });
      }
      // #864 — Form 2441N, at or below the floor. Line 10 is the federal credit before its tax
      // limit; line 9 the share; line 11 the credit (Form 1040N line 42).
      const allowable = federal?.allowable ?? federal?.credit ?? 0;
      if (this._refundableCareCreditFullAgi != null && allowable > 0
          && federal.agi <= this._dependentCareCreditAgiFloor) {
        const share = refundableCareCreditShare(federal.agi, this._refundableCareCreditFullAgi);
        if (share > 0) {
          refundableCareCredit = { federalCredit: allowable, share, amount: allowable * share,
            label: 'Child/Dependent Care Credit (refundable, Form 2441N)' };
        }
      }
    }
    // #863 — the line 2a boxes for age, as the federal return checks them.
    const agedPersons = this._agedAddition_married > 0 || this._agedAddition_unmarried > 0
      ? usAge65Count(state, _taxYear(state)) : 0;
    const agedPerPerson = status === US_FILING_STATUS.SINGLE || status === US_FILING_STATUS.HOH
      ? this._agedAddition_unmarried : this._agedAddition_married;
    const aged = { persons: agedPersons, perPerson: agedPerPerson, amount: agedPersons * agedPerPerson };
    return { status, table, credits, refundableCareCredit, aged };
  }

  /**
   * The dependents the federal return claims a child tax credit or a credit for other
   * dependents for (§24(a), §24(h)(4)): the rule `_computeChildTaxCredit` counts by. Each
   * qualifies whether or not the phase-out leaves any credit (Form 1040N line 4c: dependents
   * "that qualify for the child tax credit or dependent tax credit").
   * @private
   */
  _federalDependentCredits(state) {
    const rows = state.dependents;
    const taxYear = _taxYear(state);
    if (!Array.isArray(rows) || rows.length === 0 || taxYear == null) return 0;
    const year = dependentsInYear(rows, taxYear, { usResident: householdUsResident(state) });
    return year.ctcChildren.length + year.otherDependents.length;
  }

  /** @private */
  _bracketsFor(table) {
    return table === 'mfj' ? this._brackets_mfj : table === 'hoh' ? this._brackets_hoh : this._brackets_single;
  }

  /**
   * The return's NOL figures, the row a later carryback reads, and the informational lines
   * (#795). The carryback refund is paid by the settle apart from the year's liability, as
   * the federal one is.
   * @private
   */
  _attachNol(r, nol, ret, ratio) {
    const historyRow = nol.keepsHistory
      ? stateReturnRow(nol, { taxable: r.taxableIncome, ratio, brackets: this._bracketsFor(ret.table),
        credits: r.nonrefundableCredits ?? 0 })
      : null;
    r.stateNol = { ...nol, historyRow };
    if (nol.closing > 0.005) {
      r.lineItems.push({ label: 'Net Operating Loss — carried forward', amount: nol.closing });
    }
    if (nol.carrybackRefund > 0.005) {
      r.lineItems.push({ label: 'Net Operating Loss carried back 2 years — refund', amount: -nol.carrybackRefund });
    }
    return r;
  }

  /**
   * A part-year resident's return (design 145 D2): the part's own income against the whole
   * year's, by the method the state's instructions give. A full-year resident never comes
   * here; the settle calls `computeTax`.
   *
   * @param {object} part  the part's buckets, keyed like the state accumulators
   *                       (`stateOrdinaryIncomeYTD` …, `stateCommunityCollegeTaxYTD`)
   * @param {object} year  every routed amount of the calendar year, whatever the residency,
   *                       keyed the same way (the whole-year column)
   * @param {object} state the simulation state (filing status)
   * @returns {object} the `computeTax` result shape plus `partYear`
   */
  computePartYearTax(part, year, state) {
    const ret = this._returnOf(state);
    if (!this.hasIncomeTax) {
      return { ...this._computeFrom(part, ret, 1), partYear: { method: null, ratio: 0, stateAgi: 0, totalAgi: 0 } };
    }
    // #795 — the NOL comes off the whole-year column and the part alike (Schedule I's
    // "three adjustments"); the excess business loss is added back to each.
    const nol = stateNolFor(this, state, year, part);
    if (nol) {
      part = _withNol(part, nol.addBackPart, nol.deduction);
      year = _withNol(year, nol.excessBusinessLoss, nol.deduction);
    }
    const stateAgi = this._agi(part);
    const totalAgi = this._agi(year);
    if (this._partYearMethod === 'prorate-deductions') {
      const ratio = hawaiiRatio(stateAgi, totalAgi);
      const r = this._computeFrom(part, ret, ratio);
      if (nol) this._attachNol(r, nol, ret, 1);
      return { ...r, partYear: { method: this._partYearMethod, ratio, stateAgi, totalAgi } };
    }
    if (this._partYearMethod === 'tax-times-ratio') {
      const ratio = nebraskaRatio(stateAgi, totalAgi);
      // Schedule III line 6: the tax on the WHOLE year's taxable income, less the care credit
      // (6c); line 7 the exemption credit; line 8 what is left, never below zero (design 144
      // phase 5). The refundable community-college credit is not on Schedule III: it follows
      // the property tax paid in the part, so the whole-year figure is computed without it
      // and the part's is applied.
      const full = this._computeFrom({ ...year, stateCommunityCollegeTaxYTD: 0 }, ret, 1);
      const fullTax = full.ordinaryTax + full.capitalGainsTax;
      const afterCredits = Math.max(0, fullTax) - (full.nonrefundableCredits ?? 0);   // line 8
      const tax = afterCredits * ratio;                               // line 9
      const nonresidentShare = tax - afterCredits;
      const communityCollegeCredit = this._communityCollegeCreditRate
        * Math.max(0, part.stateCommunityCollegeTaxYTD ?? 0);
      // #864 — the refundable care credit times the ratio (Form 2441N line 12).
      const refundableCare = ret.refundableCareCredit
        ? { ...ret.refundableCareCredit, amount: ret.refundableCareCredit.amount * ratio } : null;
      const netLiability = tax - communityCollegeCredit - (refundableCare?.amount ?? 0);
      const partGross = this._agiGross(part);
      const lineItems = full.lineItems.filter(li =>
        li.label !== 'Net State Tax Liability' && !li.label.startsWith('Community College')
        && li.label !== ret.refundableCareCredit?.label);
      // After lines 6-8 (the tax and the credits that come off it before the ratio).
      const at = lineItems.findIndex(li => li.label === 'Capital Gains Tax (alternative)') + ret.credits.length;
      lineItems.splice(at + 1, 0, { label: 'Nonresident-Period Share of Tax', amount: nonresidentShare });
      if (communityCollegeCredit > 0) {
        lineItems.push({ label: 'Community College Tax Credit (refundable)', amount: -communityCollegeCredit });
      }
      if (refundableCare?.amount > 0) lineItems.push({ label: refundableCare.label, amount: -refundableCare.amount });
      lineItems.push({ label: 'Net State Tax Liability', amount: netLiability });
      const result = {
        ...full,
        ordinaryTax: full.ordinaryTax * ratio,
        capitalGainsTax: full.capitalGainsTax * ratio,
        communityCollegeCredit,
        ...(refundableCare ? { refundableCareCredit: refundableCare } : {}),
        netLiability,
        effectiveRate: partGross > 0 ? netLiability / partGross : 0,
        lineItems,
        partYear: { method: this._partYearMethod, ratio, stateAgi, totalAgi, fullYearTax: fullTax },
      };
      return nol ? this._attachNol(result, nol, ret, ratio) : result;
    }
    throw new Error(`${this.constructor.name}: no part-year method transcribed for ${this.stateCode}`);
  }

  /** State AGI after the state's own adjustments (pension exclusion, SS exclusion). @private */
  _agi(b) {
    const pension = Math.max(0, b.statePensionIncomeYTD ?? 0) * (1 - this._pensionExclusionFraction);
    const ss      = this._taxesSocialSecurity ? Math.max(0, b.stateSsIncomeYTD ?? 0) * 0.85 : 0;
    const agi = (b.stateOrdinaryIncomeYTD ?? 0) + pension + ss + Math.max(0, b.stateCapitalGainsYTD ?? 0);
    return b.stateNolAddBack || b.stateNolDeduction
      ? agi + (b.stateNolAddBack ?? 0) - (b.stateNolDeduction ?? 0) : agi;
  }

  /** Gross income before the state's exclusions: the effective-rate denominator. @private */
  _agiGross(b) {
    return (b.stateOrdinaryIncomeYTD ?? 0) + Math.max(0, b.statePensionIncomeYTD ?? 0)
      + Math.max(0, b.stateSsIncomeYTD ?? 0) + Math.max(0, b.stateCapitalGainsYTD ?? 0);
  }

  /**
   * The return on one set of buckets. `ret` is `_returnOf(state)`. `stdDeductionScale` is
   * Hawaii's line 37 ratio for a part-year resident and 1 otherwise.
   * @private
   */
  _computeFrom(b, ret, stdDeductionScale) {
    const {
      stateOrdinaryIncomeYTD = 0,
      statePensionIncomeYTD  = 0,
      stateSsIncomeYTD       = 0,
      stateCapitalGainsYTD   = 0,
      stateCommunityCollegeTaxYTD = 0,
      stateNolAddBack   = 0,   // #795: the federal §461(l) add-back
      stateNolDeduction = 0,   // #795: the state NOL deduction
    } = b;

    const filingStatus = US_FILING_STATUS_LABEL[ret.status];
    const tableName = ret.table === 'mfj' ? 'MFJ' : ret.table === 'hoh' ? 'HOH' : 'Single';

    if (!this.hasIncomeTax) {
      return _zeroResult(this.stateCode, filingStatus, tableName, {
        stateOrdinaryIncomeYTD, statePensionIncomeYTD, stateSsIncomeYTD, stateCapitalGainsYTD,
      });
    }

    const brackets     = this._bracketsFor(ret.table);
    const fullStdDeduction = (ret.table === 'mfj' ? this._stdDeduction_mfj
      : ret.table === 'hoh' ? this._stdDeduction_hoh : this._stdDeduction_single) + (ret.aged?.amount ?? 0);
    const stdDeduction = stdDeductionScale === 1 ? fullStdDeduction : fullStdDeduction * stdDeductionScale;

    const pensionTaxable = Math.max(0, statePensionIncomeYTD) * (1 - this._pensionExclusionFraction);
    const ssTaxable      = this._taxesSocialSecurity ? Math.max(0, stateSsIncomeYTD) * 0.85 : 0;
    const cg             = Math.max(0, stateCapitalGainsYTD);
    const cgInOrdinary   = this._capitalGainsMode === 'alternative' ? 0 : cg;

    const income = stateOrdinaryIncomeYTD + pensionTaxable + ssTaxable + cgInOrdinary;
    const hasNol = stateNolAddBack !== 0 || stateNolDeduction !== 0;
    const taxableOrdinary  = Math.max(0, (hasNol ? income + stateNolAddBack - stateNolDeduction : income) - stdDeduction);
    // `.tax` is identical to the scalar applyBrackets; the bands ride along for the
    // worksheet export (design 71 §11.3).
    const ordinarySchedule = applyBracketsDetailed(taxableOrdinary, brackets);
    const ordinaryTax      = ordinarySchedule.tax;

    // Hawaii-style alternative capital-gains tax: CG taxed at a flat preferential
    // rate instead of folding into the ordinary base.
    const capitalGainsTax = this._capitalGainsMode === 'alternative' ? cg * this._capitalGainsAltRate : 0;

    // A REFUNDABLE credit (design 134 step 4f): it may take the liability below zero, and
    // the settle then refunds the difference.
    // Design 144 phase 5 — the nonrefundable credits, taken in the return's order (Form 1040N
    // line 18 the exemption credit, then line 23 the care credit) up to the tax, never below
    // zero. The unused part of the exemption credit goes only against "other tax", which the
    // model has none of. `taken` is what the return shows; `amount` the credit before the limit.
    let room = Math.max(0, ordinaryTax + capitalGainsTax);
    const credits = ret.credits.map(c => {
      const taken = Math.min(c.amount, room);
      room -= taken;
      return { ...c, taken };
    });
    const nonrefundableCredits = credits.reduce((sum, c) => sum + c.taken, 0);
    const communityCollegeCredit = this._communityCollegeCreditRate * Math.max(0, stateCommunityCollegeTaxYTD);
    // #864 — refundable, like the community-college credit.
    const refundableCareCredit = ret.refundableCareCredit?.amount ?? 0;
    const netLiability = Math.max(0, ordinaryTax + capitalGainsTax) - nonrefundableCredits
      - communityCollegeCredit - refundableCareCredit;

    const totalGrossIncome = stateOrdinaryIncomeYTD + Math.max(0, statePensionIncomeYTD) + Math.max(0, stateSsIncomeYTD) + cg;
    const effectiveRate    = totalGrossIncome > 0 ? netLiability / totalGrossIncome : 0;
    const marginalRate     = _marginalBracketRate(taxableOrdinary, brackets);

    return {
      stateCode:    this.stateCode,
      filingStatus,
      inputs: {
        ordinaryIncome:  stateOrdinaryIncomeYTD,
        pensionIncome:   statePensionIncomeYTD,
        socialSecurity:  stateSsIncomeYTD,
        capitalGains:    stateCapitalGainsYTD,
        standardDeduction: stdDeduction,
        ...(ret.aged?.amount > 0 ? { agedAddition: ret.aged } : {}),
        pensionExclusionFraction: this._pensionExclusionFraction,
        taxesSocialSecurity:      this._taxesSocialSecurity,
      },
      taxableIncome:   taxableOrdinary,
      ordinaryTax,
      capitalGainsTax,
      communityCollegeCredit,
      ...(credits.length > 0 ? { nonrefundableCredits, credits } : {}),
      ...(ret.refundableCareCredit ? { refundableCareCredit: ret.refundableCareCredit } : {}),
      netLiability,
      effectiveRate,
      marginalRate,
      brackets: {
        table:    tableName,
        ordinary: ordinarySchedule.bands,
        // Only meaningful in 'alternative' mode (Hawaii-style flat preferential CG
        // rate); null when capital gains are folded into the ordinary base, where
        // they are already inside the ordinary bands above.
        capitalGains: this._capitalGainsMode === 'alternative'
          ? flatRateBand(this._capitalGainsAltRate, cg, capitalGainsTax)
          : null,
      },
      lineItems: [
        { label: 'State Ordinary Income',          amount:  stateOrdinaryIncomeYTD },
        { label: 'Pension/Retirement Income',      amount:  statePensionIncomeYTD },
        { label: 'Pension Excluded',               amount: -(statePensionIncomeYTD - pensionTaxable) },
        { label: 'Social Security (taxable)',      amount:  ssTaxable },
        { label: 'Capital Gains (in ordinary)',    amount:  cgInOrdinary },
        ...(stateNolAddBack > 0
          ? [{ label: 'Excess Business Loss Added Back (federal §461(l))', amount: stateNolAddBack }] : []),
        ...(stateNolDeduction > 0
          ? [{ label: 'Net Operating Loss Deduction', amount: -stateNolDeduction }] : []),
        { label: 'Standard Deduction',             amount: -stdDeduction },
        { label: 'Taxable Income',                 amount:  taxableOrdinary },
        { label: 'Tax on Ordinary Income',         amount:  ordinaryTax },
        { label: 'Capital Gains Tax (alternative)', amount:  capitalGainsTax },
        ...credits.map(c => ({ label: c.label, amount: -c.taken })),
        ...(communityCollegeCredit > 0
          ? [{ label: 'Community College Tax Credit (refundable)', amount: -communityCollegeCredit }]
          : []),
        ...(refundableCareCredit > 0
          ? [{ label: ret.refundableCareCredit.label, amount: -refundableCareCredit }] : []),
        { label: 'Net State Tax Liability',        amount:  netLiability },
      ],
    };
  }
}

/**
 * Form 2441N line 9 (77-2715.07(2)(b)): the share of the federal §21 credit refunded at a
 * federal AGI at or below the floor. 1 up to `fullAgi`; then 10 points less for each \$1,000
 * "or fraction thereof" above it, so \$22,000.01 gives 0.9 and \$29,000 gives 0.3. Never below 0.
 * Whole thousandths of a dollar are compared, so a float AGI a hair above a step stays on it.
 */
export function refundableCareCreditShare(agi, fullAgi) {
  if (!(agi > fullAgi)) return 1;
  const steps = Math.ceil(Math.round((agi - fullAgi) * 1000) / 1_000_000);
  return Math.max(0, Math.round((10 - steps)) / 10);
}

// ─── Helpers ──────────────────────────────────────────────────────────────────

/** The tax year a settle closes: the US period's calendar year. */
function _taxYear(state) {
  const startMs = state?.currentPeriods?.US?.startMs;
  return startMs != null ? new Date(startMs).getUTCFullYear() : null;
}

/** A whole-dollar amount as a return prints it, e.g. \$171. */
function _dollars(n) {
  return `$${Math.round(n).toLocaleString('en-US')}`;
}

/**
 * The federal §21 figures for `taxYear` the federal settle left for the state (design 144
 * phase 5), or null. The federal settle has reset the US year-to-date fields by the time the
 * state settle runs, so it cannot read the return itself (the `usNolForState` pattern).
 */
export function federalDependentCareRecord(state, taxYear) {
  const r = state?.usDependentCareForState;
  return r && r.year === taxYear ? r : null;
}

/** A return's buckets with the NOL adjustments (#795): only the fields a return reads. */
function _withNol(b, addBack, deduction) {
  return {
    stateOrdinaryIncomeYTD: b.stateOrdinaryIncomeYTD ?? 0,
    statePensionIncomeYTD:  b.statePensionIncomeYTD ?? 0,
    stateSsIncomeYTD:       b.stateSsIncomeYTD ?? 0,
    stateCapitalGainsYTD:   b.stateCapitalGainsYTD ?? 0,
    stateCommunityCollegeTaxYTD: b.stateCommunityCollegeTaxYTD ?? 0,
    stateNolAddBack: addBack,
    stateNolDeduction: deduction,
  };
}

/**
 * Hawaii Form N-15 line 37 (2025 instructions, docs/us-tax/state/): Hawaii AGI ÷ total AGI,
 * computed to 3 places and rounded to 2. 0 when Hawaii AGI ≤ 0; 1 when total AGI ≤ 0 <
 * Hawaii AGI, or when Hawaii AGI exceeds total AGI. Integer steps, so the two roundings
 * are exact.
 */
export function hawaiiRatio(stateAgi, totalAgi) {
  if (!(stateAgi > 0)) return 0;
  if (!(totalAgi > 0) || stateAgi > totalAgi) return 1;
  const thousandths = Math.round((stateAgi / totalAgi) * 1000);
  return Math.round(thousandths / 10) / 100;
}

/**
 * Nebraska Schedule III line 4 (2025 booklet, docs/us-tax/state/): Nebraska income ÷ total
 * income, computed to 6 places and rounded to 5, never above 1. A Nebraska share of zero or
 * less leaves no Nebraska tax, so it reads as 0; a total of zero or less beside a positive
 * Nebraska share is "100% or more".
 */
export function nebraskaRatio(stateAgi, totalAgi) {
  if (!(stateAgi > 0)) return 0;
  if (!(totalAgi > 0) || stateAgi >= totalAgi) return 1;
  const millionths = Math.round((stateAgi / totalAgi) * 1e6);
  return Math.min(1, Math.round(millionths / 10) / 1e5);
}
//
// `_applyBrackets` / `_marginalBracketRate` no longer live here: design 71 §3 moved
// them (and the byte-identical copies in the US federal and AU rate modules) to the
// shared `../bracket-schedule.js`, imported at the top under the same local names.
// The state per-band breakdown is deferred with the state worksheet (design 71 §9).

function _zeroResult(stateCode, filingStatus, table, inputs) {
  return {
    stateCode, filingStatus, inputs,
    taxableIncome: 0, ordinaryTax: 0, capitalGainsTax: 0,
    netLiability: 0, effectiveRate: 0, marginalRate: 0,
    // A no-income-tax state has no schedule at all — an empty band list, not a
    // missing field, so consumers can read `brackets.ordinary` unconditionally.
    brackets: { table, ordinary: [], capitalGains: null },
    lineItems: [{ label: 'Net State Tax Liability', amount: 0 }],
  };
}

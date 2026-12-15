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
 * Filing status follows the federal `usFilingSingle` flag for parity.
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
    const single = state.usFilingSingle ?? false;
    const nol = stateNolFor(this, state, state);
    if (!nol) return this._computeFrom(state, single, 1);
    const r = this._computeFrom(_withNol(state, nol.excessBusinessLoss, nol.deduction), single, 1);
    return this._attachNol(r, nol, single, 1);
  }

  /**
   * The return's NOL figures, the row a later carryback reads, and the informational lines
   * (#795). The carryback refund is paid by the settle apart from the year's liability, as
   * the federal one is.
   * @private
   */
  _attachNol(r, nol, single, ratio) {
    const historyRow = nol.keepsHistory
      ? stateReturnRow(nol, { taxable: r.taxableIncome, ratio, brackets: single ? this._brackets_single : this._brackets_mfj })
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
    const single = state.usFilingSingle ?? false;
    if (!this.hasIncomeTax) {
      return { ...this._computeFrom(part, single, 1), partYear: { method: null, ratio: 0, stateAgi: 0, totalAgi: 0 } };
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
      const r = this._computeFrom(part, single, ratio);
      if (nol) this._attachNol(r, nol, single, 1);
      return { ...r, partYear: { method: this._partYearMethod, ratio, stateAgi, totalAgi } };
    }
    if (this._partYearMethod === 'tax-times-ratio') {
      const ratio = nebraskaRatio(stateAgi, totalAgi);
      // Schedule III line 6: the tax on the WHOLE year's taxable income. The refundable
      // community-college credit is not on Schedule III: it follows the property tax paid in
      // the part, so the whole-year figure is computed without it and the part's is applied.
      const full = this._computeFrom({ ...year, stateCommunityCollegeTaxYTD: 0 }, single, 1);
      const fullTax = full.ordinaryTax + full.capitalGainsTax;
      const tax = Math.max(0, fullTax) * ratio;                       // line 9
      const nonresidentShare = tax - fullTax;
      const communityCollegeCredit = this._communityCollegeCreditRate
        * Math.max(0, part.stateCommunityCollegeTaxYTD ?? 0);
      const netLiability = tax - communityCollegeCredit;
      const partGross = this._agiGross(part);
      const lineItems = full.lineItems.filter(li =>
        li.label !== 'Net State Tax Liability' && !li.label.startsWith('Community College'));
      const at = lineItems.findIndex(li => li.label === 'Capital Gains Tax (alternative)');
      lineItems.splice(at + 1, 0, { label: 'Nonresident-Period Share of Tax', amount: nonresidentShare });
      if (communityCollegeCredit > 0) {
        lineItems.push({ label: 'Community College Tax Credit (refundable)', amount: -communityCollegeCredit });
      }
      lineItems.push({ label: 'Net State Tax Liability', amount: netLiability });
      const result = {
        ...full,
        ordinaryTax: full.ordinaryTax * ratio,
        capitalGainsTax: full.capitalGainsTax * ratio,
        communityCollegeCredit,
        netLiability,
        effectiveRate: partGross > 0 ? netLiability / partGross : 0,
        lineItems,
        partYear: { method: this._partYearMethod, ratio, stateAgi, totalAgi, fullYearTax: fullTax },
      };
      return nol ? this._attachNol(result, nol, single, ratio) : result;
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
   * The return on one set of buckets. `stdDeductionScale` is Hawaii's line 37 ratio for a
   * part-year resident and 1 otherwise.
   * @private
   */
  _computeFrom(b, usFilingSingle, stdDeductionScale) {
    const {
      stateOrdinaryIncomeYTD = 0,
      statePensionIncomeYTD  = 0,
      stateSsIncomeYTD       = 0,
      stateCapitalGainsYTD   = 0,
      stateCommunityCollegeTaxYTD = 0,
      stateNolAddBack   = 0,   // #795: the federal §461(l) add-back
      stateNolDeduction = 0,   // #795: the state NOL deduction
    } = b;

    const filingStatus = usFilingSingle ? 'Single' : 'Married Filing Jointly';

    if (!this.hasIncomeTax) {
      return _zeroResult(this.stateCode, filingStatus, {
        stateOrdinaryIncomeYTD, statePensionIncomeYTD, stateSsIncomeYTD, stateCapitalGainsYTD,
      });
    }

    const brackets     = usFilingSingle ? this._brackets_single     : this._brackets_mfj;
    const fullStdDeduction = usFilingSingle ? this._stdDeduction_single : this._stdDeduction_mfj;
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
    const communityCollegeCredit = this._communityCollegeCreditRate * Math.max(0, stateCommunityCollegeTaxYTD);
    const netLiability = Math.max(0, ordinaryTax + capitalGainsTax) - communityCollegeCredit;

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
        pensionExclusionFraction: this._pensionExclusionFraction,
        taxesSocialSecurity:      this._taxesSocialSecurity,
      },
      taxableIncome:   taxableOrdinary,
      ordinaryTax,
      capitalGainsTax,
      communityCollegeCredit,
      netLiability,
      effectiveRate,
      marginalRate,
      brackets: {
        table:    filingStatus === 'Single' ? 'Single' : 'MFJ',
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
        ...(communityCollegeCredit > 0
          ? [{ label: 'Community College Tax Credit (refundable)', amount: -communityCollegeCredit }]
          : []),
        { label: 'Net State Tax Liability',        amount:  netLiability },
      ],
    };
  }
}

// ─── Helpers ──────────────────────────────────────────────────────────────────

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

function _zeroResult(stateCode, filingStatus, inputs) {
  return {
    stateCode, filingStatus, inputs,
    taxableIncome: 0, ordinaryTax: 0, capitalGainsTax: 0,
    netLiability: 0, effectiveRate: 0, marginalRate: 0,
    // A no-income-tax state has no schedule at all — an empty band list, not a
    // missing field, so consumers can read `brackets.ordinary` unconditionally.
    brackets: { table: filingStatus === 'Single' ? 'Single' : 'MFJ', ordinary: [], capitalGains: null },
    lineItems: [{ label: 'Net State Tax Liability', amount: 0 }],
  };
}

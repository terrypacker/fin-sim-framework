/*
 * Copyright (c) 2026 Terry Packer.
 *
 * Licensed under the Apache License, Version 2.0 (the "License");
 * you may not use this file except in compliance with the License.
 * You may obtain a copy of the License at
 *
 *     http://www.apache.org/licenses/LICENSE-2.0
 */

import { BaseTaxRatesModule } from '../base-tax-rates-module.js';
import { FICA_SS_RATE, FICA_MEDICARE_RATE } from './fica-rates.js';
import { toUSD } from '../tax-fx.js';
import { carryLossBack, nolDeductionFor } from '../loss-carryback.js';
import { dependentsInYear } from '../../dependents.js';
import { US_FILING_STATUS, US_FILING_STATUS_LABEL, usFilingStatusOf, usJointRates, householdUsResident }
  from './us-filing-status.js';
import { usAge65Count } from './us-age-65.js';
import {
  applyBrackets as _applyBrackets,
  applyBracketsDetailed,
  marginalBracketRate as _marginalBracketRate,
  subtractBands,
  flatRateBand,
} from '../bracket-schedule.js';

/** The US tax year of `state`'s current period, or null when there is none. */
function _usTaxYear(state) {
  const startMs = state?.currentPeriods?.US?.startMs;
  return startMs != null ? new Date(startMs).getUTCFullYear() : null;
}

/** The §24 result for a return with no dependents (design 144): every figure zero. */
const NO_CHILD_TAX_CREDIT = Object.freeze({
  children: 0, others: 0, beforePhaseOut: 0, threshold: 0, phaseOut: 0, credit: 0, limit: 0,
  nonrefundable: 0, refundable: 0, earnedIncome: 0, earnedPart: 0, socialSecurityTaxes: 0,
  feieTaken: false, dependents: [],
});

/** The §21 result for a return with no care to credit (design 144 phase 4): every figure zero. */
const NO_DEPENDENT_CARE_CREDIT = Object.freeze({
  qualifying: 0, expensesPaid: 0, dollarLimit: 0, earnedLimit: 0, earnedBySpouse: [],
  allowedExpenses: 0, agi: 0, rate: 0, credit: 0, limit: 0, nonrefundable: 0,
});

/**
 * UsTaxRatesBase — base class for US federal tax rate computation.
 *
 * Implements computeTax() for four filing statuses (design 144 phase 3), read by
 * `usFilingStatusOf(state)`: Married Filing Jointly (the default), Single (when
 * `state.usFilingSingle`), and, for a plan with dependents, Head of Household and
 * Qualifying Surviving Spouse from `state.usFilingStatus`.
 *
 * Subclasses set year-specific bracket tables and deduction amounts for MFJ, Single and
 * head of household; a surviving spouse uses the MFJ ones.
 *
 * State fields consumed:
 *   usOrdinaryIncomeYTD, usNegativeIncomeYTD, usCapitalGainsYTD,
 *   usPenaltyYTD, usFilingSingle, usFilingStatus, plus the design-52 cross-border-relief fields
 *   (foreign{General,Passive}IncomeYTD, ftcCurrent*, ftcPool*, usFeieElected)
 */
/** Flat rate on collectible gains (IRC §1(h)(4)); statutory, not inflation-indexed. */
const COLLECTIBLES_RATE = 0.28;

/**
 * Ceiling on unrecaptured section 1250 gain — IRC §1(h)(1)(D). Statutory, not indexed.
 * A MAXIMUM, not a flat rate: the slice is stacked on ordinary income and taxed at the
 * ordinary marginal rates up to this cap, so a taxpayer whose marginal rate is below
 * 25% pays their own rate. That distinction is why this is not modelled the way
 * COLLECTIBLES_RATE is — a retired household selling a long-held rental is exactly the
 * taxpayer for whom a flat 25% would be wrong.
 */
const UNRECAPTURED_1250_MAX_RATE = 0.25;

/**
 * The \$20,000 de minimis in the Form 1116 *adjustment exception* — design 90 §4.5 step 9.
 * Below this much foreign source net capital gain (plus foreign qualified dividends, of
 * which this model has none: every dividend it books is taxed at ordinary rates) a
 * taxpayer may elect not to make the §904(b)(2) rate differential adjustment at all.
 *
 * **Not inflation-indexed**, for the same reason `ORDINARY_CAPITAL_LOSS_CAP` is not: it is
 * a fixed figure in the instructions and in Reg. §1.904(b)-1(b)(3), with no indexing
 * mechanism attached. Inflating it would widen an exception Treasury has not widened.
 */
const RATE_DIFFERENTIAL_EXCEPTION_CAP = 20_000;

/**
 * The other half of the adjustment exception: taxable ordinary income (QDCGT worksheet
 * line 5) must not exceed a threshold the Form 1116 instructions state as \$394,600 MFJ /
 * \$197,300 otherwise for 2025.
 *
 * Those are **the floor of the 32% ordinary bracket**, to the dollar — `UsTaxRates2025`
 * already carries `[394_600, 0.32]` and `[197_300, 0.32]`. So the threshold is read off
 * the module's own bracket table rather than transcribed, which makes it track the rate
 * modules and the bracket-inflation wrapper for free. A transcribed pair would be a
 * second, silently stale copy of a figure the module already knows — the
 * `published-base-guard` failure in miniature.
 */
const ADJUSTMENT_EXCEPTION_BRACKET_RATE = 0.32;

export class UsTaxRatesBase extends BaseTaxRatesModule {
  get countryCode() { return 'US'; }

  // Subclasses set these in their constructors:

  /** Ordinary income brackets (MFJ): [[threshold, rate], ...] ascending by threshold */
  _brackets_mfj     = [];
  /** Long-term capital gains brackets (MFJ): [[threshold, rate], ...] ascending */
  _ltcg_mfj         = [];
  /** Standard deduction for MFJ filing status */
  _stdDeduction_mfj = 0;

  /** Ordinary income brackets (Single): [[threshold, rate], ...] ascending by threshold */
  _brackets_single     = [];
  /** Long-term capital gains brackets (Single): [[threshold, rate], ...] ascending */
  _ltcg_single         = [];
  /** Standard deduction for Single filing status */
  _stdDeduction_single = 0;

  /**
   * Head of household (§1(b), §1(j)(2)(B); design 144 phase 3): its own brackets, §1(h)
   * breakpoints and standard deduction. Null in a module that sets none, which then files a
   * head of household on the Single tables rather than on nothing.
   */
  _brackets_hoh     = null;
  _ltcg_hoh         = null;
  _stdDeduction_hoh = null;

  /**
   * Married filing separately (§1(d), §1(j)(2)(D); design 146): brackets and §1(h) breakpoints.
   * Null in a module that sets none, which then files MFS on the Single tables.
   */
  _brackets_mfs     = null;
  _ltcg_mfs         = null;

  /**
   * The rate tables for a filing status: the joint ones for MFJ and a qualifying surviving
   * spouse (§1(a), §1(j)(2)(A) "and surviving spouses"; the standard deduction and §1(h)
   * breakpoints are tabled the same way), the head-of-household ones for HOH, Single otherwise.
   * @param {'MFJ'|'SINGLE'|'HOH'|'QSS'} status
   * @returns {{ brackets: Array, ltcgBrackets: Array, stdDeduction: number }}
   */
  tablesFor(status) {
    if (usJointRates(status)) {
      return { brackets: this._brackets_mfj, ltcgBrackets: this._ltcg_mfj, stdDeduction: this._stdDeduction_mfj };
    }
    if (status === US_FILING_STATUS.HOH && this._brackets_hoh) {
      return { brackets: this._brackets_hoh, ltcgBrackets: this._ltcg_hoh, stdDeduction: this._stdDeduction_hoh };
    }
    // Design 146: §1(j)(2)(D) and its §1(h) amounts; the standard deduction is the single one
    // (§63(c)(2)(C), "any other case").
    if (status === US_FILING_STATUS.MFS && this._brackets_mfs) {
      return { brackets: this._brackets_mfs, ltcgBrackets: this._ltcg_mfs, stdDeduction: this._stdDeduction_single };
    }
    return { brackets: this._brackets_single, ltcgBrackets: this._ltcg_single, stdDeduction: this._stdDeduction_single };
  }

  /**
   * §63(f) for the return in `state` (#863): one amount for each person on it who is 65 at
   * the close of `taxYear` (us-age-65.js). The amount follows the filing status, as the
   * Form 1040 standard deduction chart does: the §63(f)(3) higher one on a single or
   * head-of-household return, the other on a joint, separate or surviving-spouse return.
   *
   * @param {object} state
   * @param {string} status   `usFilingStatusOf(state)`
   * @param {?number} taxYear
   * @returns {{ persons: number, perPerson: number, amount: number }}
   */
  agedAddition(state, status, taxYear) {
    const persons = usAge65Count(state, taxYear);
    const unmarried = status === US_FILING_STATUS.SINGLE || status === US_FILING_STATUS.HOH;
    const perPerson = unmarried ? this._agedAddition_unmarried : this._agedAddition_married;
    return { persons, perPerson, amount: persons * perPerson };
  }

  /**
   * The standard deduction the return in `state` takes: the status's basic amount (§63(c)(2))
   * plus {@link agedAddition} (§63(c)(1)(B)). The tax year is the US period's.
   * @param {object} state
   * @param {string} [status]
   * @returns {number}
   */
  standardDeductionFor(state, status = usFilingStatusOf(state)) {
    return (this.tablesFor(status).stdDeduction ?? 0) + this.agedAddition(state, status, _usTaxYear(state)).amount;
  }

  /**
   * §151(d)(5)(C) (#863): the senior deduction, a deduction from AGI that a non-itemizer
   * takes too (Schedule 1-A Part V). The qualified individuals are the persons on the return
   * who are 65, the same count as §63(f). (v): a married individual takes it only on a joint
   * return, so a separate return takes none, and nor does a head of household married to a
   * nonresident alien (design 146: the spouse is off the return, and §2(b)(2)(B) makes the
   * citizen unmarried for the head-of-household test only). (iii): each \$6,000 is reduced by
   * 6% of modified AGI over the threshold; `magi` is AGI with the §911 exclusion still in it.
   *
   * @returns {{ persons: number, perPerson: number, threshold: number, magi: number, amount: number }}
   */
  seniorDeduction(state, status, taxYear, magi) {
    const none = { persons: 0, perPerson: 0, threshold: 0, magi, amount: 0 };
    if (taxYear == null || taxYear < this._seniorFirstYear || taxYear > this._seniorLastYear) return none;
    if (status === US_FILING_STATUS.MFS || state?.usOffReturnPersons?.length > 0) return none;
    const persons = usAge65Count(state, taxYear);
    if (persons === 0) return none;
    const threshold = status === US_FILING_STATUS.MFJ ? this._seniorPhaseOutMfj : this._seniorPhaseOutOther;
    const perPerson = Math.max(0, this._seniorDeduction - this._seniorPhaseOutRate * Math.max(0, magi - threshold));
    return { persons, perPerson, threshold, magi, amount: persons * perPerson };
  }

  /**
   * §63(f)(1) and (3) (#863): the additional standard deduction for each person on the return
   * who is 65, the higher amount for a single or head-of-household return. Indexed like the
   * standard deduction. 0 in a module that sets none.
   */
  _agedAddition_married   = 0;
  _agedAddition_unmarried = 0;

  /**
   * §151(d)(5)(C), added by P.L. 119-21 §70103 (#863): \$6,000 for each qualified individual
   * aged 65, for tax years beginning before 1 January 2029, less 6% of modified AGI over
   * \$75,000 (\$150,000 on a joint return). None of these figures is indexed, so they live
   * here rather than in a year module, and the inflation wrap leaves them alone.
   */
  _seniorDeduction          = 6_000;
  _seniorFirstYear          = 2025;
  _seniorLastYear           = 2028;
  _seniorPhaseOutMfj        = 150_000;
  _seniorPhaseOutOther      = 75_000;
  _seniorPhaseOutRate       = 0.06;

  /** Social Security wage base (informational; not used in income tax calc) */
  _ficaWageBase     = 0;

  /**
   * §199A (design 134 step 4e). The threshold amount (§199A(e)(2)), the width of the
   * phase-in range (§199A(b)(3)(B)), and the §199A(i) minimum deduction with the active QBI
   * it needs. Zero thresholds in a module that sets none phase the wage limit in at once,
   * which with no W-2 wages is the smaller deduction.
   */
  _qbiThresholdMfj    = 0;
  _qbiThresholdSingle = 0;
  _qbiPhaseInMfj      = 100_000;
  _qbiPhaseInSingle   = 50_000;
  _qbiMinDeduction    = 0;
  _qbiMinActiveQbi    = 1_000;

  /**
   * §461(l) excess business loss threshold (design 134 step 4g). Infinity in a module that sets
   * none: no limit, rather than disallowing every business loss.
   */
  _eblThresholdMfj    = Infinity;
  _eblThresholdSingle = Infinity;

  /**
   * Foreign Earned Income Exclusion cap (Form 2555), USD (design 52 §4.2).
   * Year-specific statutory amount set on each subclass; 0 on the base means no
   * exclusion. Inflation-indexed by InflationAdjustedUsTaxRates like the brackets,
   * so 2026+ derive from the 2025 base × the cumulative factor.
   */
  _feieCap = 0;

  /**
   * §24 child tax credit (design 144 phase 2). The per-child credit (§24(h)(2), indexed from
   * 2026 by §24(i)(2)) and the per-child refundable cap (§24(h)(5), indexed by §24(i)(1)),
   * from each year's Rev. Proc. 0 on the base means no credit. Projected years scale the
   * latest year's figures and round down to \$100 (§24(i)(3)), in InflationAdjustedUsTaxRates.
   * The \$500 other-dependent credit, the \$2,500 earned-income floor and the phase-out
   * thresholds are statutory and not indexed (§24(h)(3), (h)(4), (h)(6)).
   */
  _ctcPerChild       = 0;
  _ctcRefundableCap  = 0;
  _ctcOtherDependent = 500;
  _ctcEarnedFloor    = 2_500;
  _ctcPhaseOutMfj    = 400_000;
  _ctcPhaseOutOther  = 200_000;

  /**
   * Net Investment Income Tax (IRC §1411) — a flat 3.8% Chapter-2A surtax on the
   * lesser of net investment income and the excess of MAGI over a statutory
   * threshold. The thresholds are fixed by statute and, unlike the income-tax
   * brackets, are NOT inflation-indexed — so they are intentionally omitted from
   * the InflationAdjustedUsTaxRates scaling list and stay constant across years.
   */
  _niitRate            = 0.038;
  _niitThresholdMfj    = 250_000;
  _niitThresholdSingle = 200_000;

  /**
   * Self-employment tax (SECA, IRC §1401) — design 69. Net SE earnings are the
   * gross SE income × 0.9235 (the §1402(a)(12) employer-half deduction). The
   * Social Security (OASDI) portion is capped at the annual _ficaWageBase (which
   * IS inflation-indexed), coordinated with SS-covered wages that fill the base
   * first; the Medicare (HI) portion is uncapped. The Additional Medicare surtax
   * (IRC §1401(b)(2)) is 0.9% on earned income over a statutory threshold; like
   * the NIIT thresholds it is fixed by statute and NOT inflation-indexed.
   */
  _seNetFactor              = 0.9235;
  _seSsRate                 = 0.124;
  _seMedicareRate           = 0.029;

  /**
   * EMPLOYEE FICA (Chapter 21) — design 95 phase 4.
   *
   * IRC §3101(a): 6.2% OASDI on wages up to the §3121(a)(1) contribution and
   * benefit base (the same `_ficaWageBase` SECA already coordinates against).
   * IRC §3101(b)(1): 1.45% HI, uncapped. §3101(b)(2)'s 0.9% Additional Medicare
   * surtax is `_addlMedicareRate` above and is charged SEPARATELY — an employee
   * over the threshold pays 1.45% + 0.9%, so this rate must stay at 1.45% or the
   * surtax is double-counted.
   *
   * These are exactly half the SECA rates above, which is the point: a
   * self-employed person pays both halves. The employER half of an employee's
   * FICA is the employer's liability, not the household's, and is not modelled.
   *
   * Before phase 4 the model charged SECA and the 0.9% surtax but NO employee
   * FICA at all, so a W-2 earner paid income tax and nothing else — overstating
   * take-home by up to 7.65% of pay for every working year.
   */
  // Design 95 phase 5: taken from the leaf module the payroll WITHHOLDING also
  // reads, so the monthly debit and the annual charge cannot use different rates.
  _ficaSsRate               = FICA_SS_RATE;
  _ficaMedicareRate         = FICA_MEDICARE_RATE;
  _addlMedicareRate         = 0.009;
  _addlMedicareThresholdMfj    = 250_000;
  _addlMedicareThresholdSingle = 200_000;

  /**
   * @param {object} state
   * @param {object} [opts]
   * @param {number} [opts.art22Floor] USD of regular tax the FTC may not reduce: the
   *   portion Australia credits under Art. 22(2). Only `UsTaxSettleHandler` passes it,
   *   and only once it has measured that portion; see `_computeFtc`.
   */
  computeTax(state, { art22Floor = 0 } = {}) {
    const {
      usOrdinaryIncomeYTD: _usOrdinaryIncomeRaw = 0,
      usNegativeIncomeYTD    = 0,
      usCapitalGainsYTD      = 0,
      usCollectibleGainsYTD  = 0,
      // Unrecaptured section 1250 gain (design 83 G7 step 3b) — the depreciation slice
      // of a real-property gain, taxed at its own ceiling and never excludable under
      // §121. Absent on every pre-G7 state, so it defaults to a fully inert 0.
      usUnrecaptured1250GainYTD = 0,
      usPenaltyYTD           = 0,
      usSeEarningsYTD        = 0,
      usSsWagesYTD           = 0,
      // Per-person SS-covered wages (design 95 phase 4). The §3121(a)(1) contribution
      // and benefit base is per EMPLOYEE, so OASDI must be capped person by person;
      // the household total above would let two earners share one base and under-pay.
      // Empty ⇒ fall back to the household total, which is the single-earner answer
      // and what every pre-phase-4 action replays as.
      usSsWagesByPersonYTD   = null,
      // `usFilingSingle` / `usFilingStatus` are read through `usFilingStatusOf` below
      // (design 144 phase 3), never destructured here.
      // §988 ordinary exchange LOSS on foreign-currency debt (design 86 G7 / P8),
      // stored positive. It is an above-the-line ordinary deduction, taken here
      // rather than netted into usOrdinaryIncomeYTD by the classifier — see the
      // SECTION_988_GAIN classifier for why (G5b: a negative that reduces gross
      // income without reducing any basket breaks the §904 partition). Entering
      // via BOTH `agi` and `unrelatedDeductions` is what keeps the Form 1116
      // identity exact; that is the same pair usNegativeIncomeYTD uses.
      usSection988LossYTD    = 0,
      // Design 150 — the §1296(a)(2) deduction, stored positive. "Allowable in computing
      // adjusted gross income" (§1296(c)(1)(B)), so it takes the §988 loss's route: AGI and
      // the unrelated deductions, never a negative in usOrdinaryIncomeYTD.
      usPficDeductionYTD     = 0,
      // #792 — the year's signed federal bond interest (coupons + accretion), a subset
      // of usOrdinaryIncomeYTD. Absent on every state with no bond income.
      usBondInterestYTD      = 0,
    } = state;

    // Step 0a: §469 passive activity loss limitation (design 86 G5/G5b).
    // Applied before anything else reads income, because it changes what income IS.
    const pal = _computePassiveLossLimitation(state);
    const usOrdinaryIncomeYTD = _usOrdinaryIncomeRaw + pal.adjustment;

    // Step 0a2: §1211/§1212 capital-loss netting (design 90 §4). Runs before anything
    // reads a gain figure, because it decides what each rate group's gain IS: the four
    // `*Gain` outputs below REPLACE the raw YTD accumulators everywhere downstream.
    // Reading `usCapitalGainsYTD` directly past this point is a bug — it is the
    // pre-netting figure and may be negative.
    const capLoss = _computeCapitalLossLimitation(state);

    // Step 0a2: the §904 half of the same netting (design 90 §4.5). Derived here, beside
    // `capLoss`, because it consumes exactly those post-netting figures as Pub 514's
    // "worldwide capital gain" — computing it near its use site in `_computeFtc` would
    // separate it from the thing that defines it.
    const capBasket = _computeCapitalLossBasketAdjustment(state, capLoss);

    // Step 0b: §163(d) investment interest (design 86 G3 error 1). Computed after the
    // §469 pass because its own limit reads `usPassiveActivityIncomeYTD` to carve
    // passive rents out of net investment income, and taken as a deduction below
    // rather than netted into income — see the function's header for both reasons.
    const invInt = _computeInvestmentInterestLimitation(state);

    // Design 144 phase 3: the status picks the rate tables; `usFilingSingle` ("not MFJ") stays
    // the switch for every threshold whose statute says "a joint return" (us-filing-status.js).
    const status = usFilingStatusOf(state);
    // "Not a joint return": a surviving spouse and a head of household make none. Derived from
    // the status so the two cannot disagree; for a state without `usFilingStatus` it is the
    // stored flag.
    const usFilingSingle = status !== US_FILING_STATUS.MFJ;
    const { brackets, ltcgBrackets, stdDeduction: basicStdDeduction } = this.tablesFor(status);
    const filingStatus = US_FILING_STATUS_LABEL[status];
    const taxYear = _usTaxYear(state);
    // §63(c)(1)(B) (#863): the standard deduction is the basic amount plus §63(f)'s.
    const agedAddition = this.agedAddition(state, status, taxYear);
    const stdDeduction = basicStdDeduction + agedAddition.amount;

    // Step 0: Self-employment tax (SECA, IRC §1401) — design 69. Computed first
    // because half the regular SE tax is an above-the-line deduction reducing AGI
    // (IRC §164(f)). This is NOT circular: SECA depends only on SE earnings and
    // SS-covered wages, never on AGI. See §2.1 of design/69.
    const seNet          = Math.max(0, usSeEarningsYTD) * this._seNetFactor;
    const ssWages        = Math.max(0, usSsWagesYTD);
    const ssBaseLeft     = Math.max(0, this._ficaWageBase - ssWages);   // wage base filled by W-2 wages first
    const seSsTax        = Math.min(seNet, ssBaseLeft) * this._seSsRate;
    const seMedicareTax  = seNet * this._seMedicareRate;
    const selfEmploymentTax = seSsTax + seMedicareTax;                  // regular SE tax (half deductible)
    const seDeduction    = selfEmploymentTax * 0.5;

    // Employee FICA (IRC §3101) — design 95 phase 4. Charged on SS-covered WAGES,
    // which `usSsWagesYTD` accumulates GROSS: §3121(a) defines wages for Chapter 21
    // without the §402(g) exclusion, so an elective 401(k) deferral reduces income
    // tax and does NOT reduce this base. That asymmetry is the single easiest thing
    // in this design to get wrong, and it is structural here rather than asserted:
    // `K401_CONTRIBUTION_TAX` writes only `usNegativeIncomeYTD`, never this.
    //
    // Unlike SECA there is no ½ deduction — §164(f) relieves the employer-half a
    // self-employed person pays on their own behalf, which an employee never does.
    //
    // OASDI is capped PER PERSON: §3121(a)(1) applies the contribution and benefit
    // base to each employee separately, so two earners each get a full base and a
    // household with \$120k + \$120k pays OASDI on all \$240k. Pooling their wages
    // against one base — which the household accumulator alone would do — silently
    // under-charges every two-earner household from the moment their combined pay
    // passes the base, which for a real couple is most of their career.
    //
    // Medicare is uncapped, so it is charged on the household total either way.
    const perPerson = usSsWagesByPersonYTD && Object.keys(usSsWagesByPersonYTD).length > 0
      ? Object.values(usSsWagesByPersonYTD)
      : [ssWages];
    const ficaSsTax = perPerson.reduce(
      (acc, w) => acc + Math.min(Math.max(0, w), this._ficaWageBase) * this._ficaSsRate, 0);
    const ficaMedicareTax = ssWages * this._ficaMedicareRate;
    const ficaTax         = ficaSsTax + ficaMedicareTax;

    // Additional Medicare surtax (IRC §1401(b)(2)) — 0.9% on combined earned
    // income (Medicare wages + net SE earnings) over the statutory threshold.
    // §1401(b)(2)(A) and §3101(b)(2): \$250,000 "in the case of a joint return", \$200,000
    // "in any other case", so a surviving spouse and a head of household take \$200,000.
    // §1401(b)(2)(A)(ii) and §3101(b)(2)(B): ½ of the joint figure on a separate return (design 146).
    const addlMedThreshold  = status === US_FILING_STATUS.MFS ? this._addlMedicareThresholdMfj / 2
      : usFilingSingle ? this._addlMedicareThresholdSingle : this._addlMedicareThresholdMfj;
    const earnedForAddlMed  = ssWages + seNet;
    const additionalMedicareTax = Math.max(0, earnedForAddlMed - addlMedThreshold) * this._addlMedicareRate;

    // Step 1: AGI and taxable ordinary income (AGI reduced by the ½ SE-tax
    // deduction — the surtax is not deductible).
    // Short-term capital gain is ORDINARY income for rate purposes — §1(h) reserves the
    // preferential rates for "net capital gain", which §1222(11) defines as the excess of
    // net LONG-term gain over net short-term loss. So it joins AGI here rather than
    // stacking in the LTCG brackets below. The §1211(b) allowance leaves AGI on the same
    // line, alongside the two deductions that already enter this way (design 90 §4.2
    // step 4): `usNegativeIncomeYTD` and `usSection988LossYTD` are the documented pair
    // whose above-the-line treatment keeps the Form 1116 identity exact, and a capital
    // loss deduction belongs in the same place (§62(a)(3)).
    const agiBeforeLosses = usOrdinaryIncomeYTD + capLoss.shortTermGain - capLoss.allowance
                            - usNegativeIncomeYTD - seDeduction - usSection988LossYTD
                            - usPficDeductionYTD - invInt.allowed;
    // Step 1-: §461(l) and the §172 net operating loss (design 134 step 4g). A business loss
    // over the threshold is added back and carried as an NOL; a loss the rest of the return
    // cannot absorb is carried too; last years' NOL comes off here, above the line.
    const nol = _computeBusinessLossLimits(state, {
      agi: agiBeforeLosses, stdDeduction, capitalLossAllowance: capLoss.allowance,
      netCapitalGain: capLoss.longTermGain + capLoss.collectibleGain + capLoss.unrecaptured1250Gain,
      taxYear,
    }, this, usFilingSingle);   // §461(l)(3)(A)(ii)(II): "200 percent … in the case of a joint return"
    const agi             = agiBeforeLosses + nol.excessBusinessLoss - nol.deduction;
    // §151(d)(5)(C) (#863), from AGI like the standard deduction. Its MAGI is the `magi` the
    // NIIT reads below: this model's `agi` is ordinary-only and keeps the §911 exclusion in it,
    // so the gains are added back and the exclusion is not. It is left out of the NOL above:
    // §172(d)(3) allows no §151 deduction in figuring an NOL.
    const senior = this.seniorDeduction(state, status, taxYear,
      agi + capLoss.longTermGain + capLoss.collectibleGain + capLoss.unrecaptured1250Gain);
    // Step 1a: §199A (design 134 step 4e), a deduction from taxable income, not from AGI.
    // It enters exactly where the standard deduction does, so every reader below that
    // stacks gains on taxable ordinary income, or keeps the Form 1116 identity, sees one
    // deduction figure.
    // §199A(e)(1) taxable income is figured before the §199A deduction only, so the senior
    // deduction is in it.
    const qbi = _computeQbiDeduction(state, {
      agi, stdDeduction: stdDeduction + senior.amount, seDeduction, usSeEarningsYTD,
      netCapitalGain: capLoss.longTermGain + capLoss.collectibleGain + capLoss.unrecaptured1250Gain,
    }, this, usFilingSingle);   // §199A(e)(2)(A): "200 percent … in the case of a joint return"
    const belowTheLine    = stdDeduction + senior.amount + qbi.deduction;
    const taxableOrdinary = Math.max(0, agi - belowTheLine);

    // The part of the deduction ordinary income could not absorb. Form 1040 line 15 is
    // AGI *less* the deduction, and AGI includes capital gain — so a deduction larger
    // than ordinary income shelters preferential-rate income rather than evaporating.
    // This model's `agi` is ordinary-only (gains live in their own buckets), so the
    // floor above silently dropped the remainder: the gains were taxed in full and the
    // §904 denominator was overstated by the same amount, breaking the Form 1116
    // identity `totalTaxable = grossIncomeAllSources − unrelatedDeductions − FEIE`
    // documented at `unrelatedDeductions` below. Restoring it is what this is for.
    //
    // **Which layer absorbs it is statutory, not a choice.** §1(h)(1)(D)(ii) subtracts
    // from the unrecaptured §1250 gain "the excess of … the sum of the amount on which
    // tax is determined under subparagraph (A) plus the net capital gain, over …
    // taxable income" — which is exactly this shortfall — and §1(h)(1)(E) then does the
    // same for 28-percent rate gain against whatever is left. So the order is §1250
    // first, then collectibles, then the 0/15/20 layer last. That is the most expensive
    // order for the taxpayer of the three available, and it is the one the statute names.
    const unusedDeduction = Math.max(0, belowTheLine - agi);
    const shelter1250     = Math.min(capLoss.unrecaptured1250Gain, unusedDeduction);
    const shelterColl     = Math.min(capLoss.collectibleGain,      unusedDeduction - shelter1250);
    const shelterLtcg     = Math.min(capLoss.longTermGain,         unusedDeduction - shelter1250 - shelterColl);

    // Step 1b: FEIE (Form 2555) — exclude foreign *earned* income up to the cap
    // per qualifying person (design 52 §4.2). Excluded income is already inside
    // usOrdinaryIncomeYTD/agi (AU wages/SE are worldwide income), so the exclusion
    // is applied via the IRS stacking method below rather than by reducing AGI.
    const feieExcluded    = this._computeFeie(state);
    const excludedStacked = Math.min(feieExcluded, taxableOrdinary);

    // Step 2: ordinary income tax via marginal brackets, with the FEIE stacking
    // rule (IRS Foreign Earned Income Tax Worksheet): the non-excluded income is
    // taxed at its true marginal rate, i.e. tax(all) − tax(excluded stacked at the
    // bottom). With feieExcluded = 0 this is exactly tax(taxableOrdinary).
    //
    // The `Detailed` variants carry the per-band breakdown alongside the same
    // scalar totals (design 71 §3.1–3.2); `.tax` is bit-identical to the scalar
    // `_applyBrackets` these lines used before.
    const ordinarySchedule = applyBracketsDetailed(taxableOrdinary, brackets);
    const feieSchedule     = applyBracketsDetailed(excludedStacked, brackets);
    const ordinaryTax      = ordinarySchedule.tax - feieSchedule.tax;
    const taxableOrdinaryAfterFeie = Math.max(0, taxableOrdinary - excludedStacked);

    // Step 2b: unrecaptured section 1250 gain — design 83 G7 step 3b. The slice of a
    // real-property gain attributable to depreciation already taken. §1(h)(1)(D) taxes
    // it at the ordinary rates but never above 25%, and §1(h) stacks it BELOW the
    // 0/15/20 capital-gain layer — so it is computed first and the LTCG layer then
    // stacks on ordinary + this.
    //
    // Modelled as a bracket differential capped at the ceiling, rather than a flat 25%,
    // because "maximum 25%" is doing real work for a retired household: a couple with
    // modest ordinary income pays their own marginal rate on much of the slice. A flat
    // rate would have been simpler and the same shape as COLLECTIBLES_RATE, and it
    // would have overstated the tax for precisely the taxpayer this models.
    // Post-§1211 netting (design 90 §4): a capital loss walks the long-term rate groups
    // highest-rate-first, so each of these three may have been reduced before it is taxed.
    // `unrecap1250` stays GROSS — it is income, and the income-side consumers below
    // (NII, MAGI, Form 1116 line 3e) are all pre-deduction figures. Only the rate layer
    // is sheltered, which is what §1(h)(1)(D) reduces.
    const unrecap1250      = capLoss.unrecaptured1250Gain;
    const unrecap1250Taxed = unrecap1250 - shelter1250;
    //
    // The ceiling is applied PER DOLLAR, over a copy of the table clamped at 25% — the
    // same shape as the 28% layer below. An aggregate `min(differential, 25% × slice)`
    // overcharges a slice straddling the 24%→32% boundary: the worksheet taxes the part
    // below the 24% top at regular rates (lines 21/44) and only the rest at 25% (lines
    // 35–40), so 10k at 24% + 10k above is 4,900, not min(5,600, 5,000) = 5,000.
    const u1250Brackets   = brackets.map(([lower, rate]) => [lower, Math.min(rate, UNRECAPTURED_1250_MAX_RATE)]);
    const u1250Stacked    = applyBracketsDetailed(taxableOrdinaryAfterFeie + unrecap1250Taxed, u1250Brackets);
    const u1250Base       = applyBracketsDetailed(taxableOrdinaryAfterFeie,                    u1250Brackets);
    const unrecap1250Tax  = u1250Stacked.tax - u1250Base.tax;

    // Step 2c: 28-percent rate gain (§1(h)(4)) — collectibles held more than a year.
    // 28% is a CEILING, not a flat rate: §1(h)(1) says the tax "shall not exceed" the
    // layered sum, and the Schedule D Tax Worksheet taxes the part of this gain that
    // falls below the 24% bracket top at the regular rates (line 21 → line 44) and only
    // the rest at 28% (lines 41–43). Stacked directly on ordinary + §1250 — worksheet
    // lines 38–39 give the below-25% space to §1250 first — and taxed per dollar at
    // min(bracket rate, 28%). With no ordinary bracket between 24% and 32%, that per-band
    // clamp IS the worksheet, exactly.
    // Reference: docs/us-tax/IRS-Schedule-D-Instructions-2025.txt, "Schedule D Tax
    // Worksheet"; docs/us-tax/USCODE-2024-title26-subtitleA-chap1-subchapA-partI-sec1.txt
    const collectibles      = capLoss.collectibleGain;
    const collectiblesTaxed = collectibles - shelterColl;
    const collFloor         = taxableOrdinaryAfterFeie + unrecap1250Taxed;
    const collBrackets      = brackets.map(([lower, rate]) => [lower, Math.min(rate, COLLECTIBLES_RATE)]);
    const collStacked       = applyBracketsDetailed(collFloor + collectiblesTaxed, collBrackets);
    const collBase          = applyBracketsDetailed(collFloor,                     collBrackets);
    const collectiblesTax   = collStacked.tax - collBase.tax;

    // Step 3: long-term capital gains tax — stack on top of taxable ordinary
    // income (IRC §1(h)). Capital gains sit in the brackets above the ordinary
    // income ceiling, so the tax is the bracket differential, not the bracket
    // applied to gains alone. The §1250 and 28% layers sit between the two, so the LTCG
    // base includes both: worksheet line 14 (taxable income less the ADJUSTED net capital
    // gain, which excludes lines 18 and 19) is where the 0% band starts.
    const cg              = capLoss.longTermGain;
    const cgTaxed         = cg - shelterLtcg;
    const ltcgFloor       = collFloor + collectiblesTaxed;
    const ltcgStacked     = applyBracketsDetailed(ltcgFloor + cgTaxed, ltcgBrackets);
    const ltcgBase        = applyBracketsDetailed(ltcgFloor,           ltcgBrackets);
    const capitalGainsTax = ltcgStacked.tax - ltcgBase.tax;

    // Step 4b: §904(b)(2) capital gain rate differential (design 90 §4.5, step 9).
    // Computed here rather than beside `capBasket` because it needs the 0/15/20 rate-group
    // split, and that split only exists once the LTCG layer has been stacked — which is
    // step 3, two lines up. `ltcgStacked − ltcgBase` band-wise IS the split: the two
    // schedules bracket the same interval, so their per-band differences sum to `cg`.
    const topOrdinaryRate = brackets.length > 0 ? brackets[brackets.length - 1][1] : 0;
    const rateDiff = _computeRateDifferentialAdjustment({
      ltcgBands: ltcgStacked.bands.map((b, i) => ({
        rate: b.rate, income: b.income - (ltcgBase.bands[i]?.income ?? 0),
      })),
      // The sheltered figures, matching the `ltcgBands` above (which bracket `cgTaxed`)
      // and the `totalTaxable` this adjustment is subtracted from. Feeding gross amounts
      // here would adjust a denominator for gain the denominator no longer contains.
      collectibleGain:      collectiblesTaxed,
      unrecaptured1250Gain: unrecap1250Taxed,
      shortTermGain:        capLoss.shortTermGain,
      topOrdinaryRate,
      netGeneral: capBasket.netGeneral ?? 0,
      netPassive: capBasket.netPassive ?? 0,
      // QDCGT worksheet line 5 = taxable income less the preferential-rate layer, which
      // is this model's `taxableOrdinary` exactly. Pre-FEIE-stacking deliberately: Form
      // 1040 line 15 is not reduced by the exclusion either — §911 is applied through the
      // tax worksheet, not by shrinking taxable income.
      taxableOrdinary,
      exceptionThreshold: _adjustmentExceptionThreshold(brackets),
    });

    // Step 5: the Chapter-1 income tax, split in two because only one half is the
    // §904 limitation base (design 83 G2).
    //
    //   regularTax — the "regular tax liability" of IRC §26(b)(1): Form 1040 line 16
    //     plus Schedule 2 line 1z. Form 1116 line 20 asks for exactly this ("your
    //     total U.S. income tax against which the credit is allowed … Don't include
    //     any taxes listed in section 26(b)(2)").
    //   penaltyTax — the §72(t) additional tax on early withdrawals. A §26(b)(2) tax,
    //     reported in Schedule 2 **Part II** and not on line 1z, so the FTC may not be
    //     credited against it. It is still tax owed: it stays inside grossTax and is
    //     added to netLiability *after* the credit, on the same side of the line as
    //     NIIT / SECA / Additional Medicare below.
    //
    // Before design 83 the penalty sat in the limitation base, which inflated the
    // §904 limit in exactly the years a penalty was incurred — CY2030 of the
    // reference run had a base 12× larger than the true one.
    const penaltyTax  = Math.max(0, usPenaltyYTD);
    // §1301 farm income averaging (design 134 step 4g-3), an elected recomputation of the
    // regular tax. Opt-in; with it off, or base years missing, the reduction is 0.
    const averaging = _computeFarmIncomeAveraging(state, {
      taxYear, ordinary: taxableOrdinary, gain: cgTaxed + collectiblesTaxed + unrecap1250Taxed,
      seAdjustment: qbi.seAdjustment, excessBusinessLoss: nol.excessBusinessLoss,
      brackets, ltcgBrackets,
    });
    const regularTax  = ordinaryTax + capitalGainsTax + collectiblesTax + unrecap1250Tax
                        - averaging.reduction;
    const chapter1Tax = regularTax + penaltyTax;

    // Step 5b: Net Investment Income Tax (IRC §1411) — a flat 3.8% surtax on the
    // lesser of net investment income and (MAGI − statutory threshold). NII is
    // interest/dividends/coupons/net-rents (usNetInvestmentIncomeYTD) plus net
    // capital gains and collectible gains; distributions from qualified
    // retirement plans, wages and Social Security are excluded by construction
    // (they never enter usNetInvestmentIncomeYTD). A US person is taxed on
    // WORLDWIDE net investment income, so AU-source interest, dividends and net
    // rents feed usNetInvestmentIncomeYTD too (via the AU classifiers) — and since
    // NIIT is a Chapter-2A tax outside the FTC system, the AU tax already paid on
    // that income cannot offset the 3.8%. MAGI = AGI + the §911 FEIE
    // add-back (§1411(d)(1)); with no FEIE this is just AGI. NIIT is a Chapter-2A
    // tax OUTSIDE the foreign tax credit system, so it is excluded from the FTC
    // limitation base and added on top of net liability — the FTC can never
    // offset it (per the design decision for cross-border years).
    // §1411(b)(1): "a joint return under section 6013 or a surviving spouse (as defined in
    // section 2(a))" — the one "joint" threshold that takes in a surviving spouse.
    // §1411(b)(2): "½ of the dollar amount determined under paragraph (1)" for a married
    // taxpayer filing a separate return (design 146).
    const niitThreshold       = usJointRates(status) ? this._niitThresholdMfj
      : status === US_FILING_STATUS.MFS ? this._niitThresholdMfj / 2 : this._niitThresholdSingle;
    // Design 90 §4.4 — `26 CFR 1.1411-4` gives TWO rules where this line had one.
    // (d)(2): "The calculation of net gain may not be less than zero" — satisfied by
    // construction, since every gain figure here is post-§1211 netting and floored.
    // (f)(4)(i): the §1211(b) allowance is a DEDUCTION against other net investment
    // income, "the amount of losses that were allowable under chapter 1 in excess of the
    // amounts taken into account in computing net gain" — all of it, since net gain has
    // already floored. Without it a loss year overstated NII by up to the allowance.
    // Short-term gain is net gain too (§1411(c)(1)(A)(iii) does not distinguish character).
    const netGainForNii       = cg + collectibles + unrecap1250 + capLoss.shortTermGain;
    const netInvestmentIncome = Math.max(0, (state.usNetInvestmentIncomeYTD ?? 0) + netGainForNii - capLoss.allowance);
    // MAGI = AGI + FEIE add-back (§1411(d)). This model's `agi` is ordinary-only
    // (capital/collectible gains are tracked in separate buckets and never folded
    // into it), so the gains — which are part of true AGI — are added back here.
    // The §911 add-back is NOT added: this model never takes the exclusion out of
    // `agi` (Step 1b applies it by stacking), so `agi` already is AGI plus the
    // exclusion. Adding `feieExcluded` again counted the excluded wages twice (#852).
    const magi                = agi + cg + collectibles + unrecap1250;
    const niitBase            = Math.max(0, Math.min(netInvestmentIncome, magi - niitThreshold));
    const niitTax             = niitBase * this._niitRate;

    // Step 5c: the two Form 1116 line-3 inputs that turn a *gross* basket income
    // into a foreign *taxable* income (design 83 G1).
    //
    //   3e — gross income from all sources, before any deduction. The instructions
    //     are explicit that lines 3d and 3e both "include any foreign earned income
    //     you have excluded on Form 2555", so this is deliberately NOT net of FEIE
    //     (line 1a is; the apportionment fraction is not).
    //   3c — the deductions that don't definitely relate to any class of income:
    //     the standard deduction (line 3a) plus, per line 3b, "any other deductions
    //     that don't definitely relate to any specific type of income (for example,
    //     deductions shown on Schedule 1 (Form 1040), Part II, Adjustments to
    //     Income)" — which is where both the ½-SE-tax deduction and this model's
    //     usNegativeIncomeYTD (deductible IRA/401k contributions) live.
    //
    // Including all three is what makes the limitation footable: the identity
    //   totalTaxable = grossIncomeAllSources − unrelatedDeductions − FEIE
    // holds exactly. Apportioning the standard deduction alone would leave the SE and
    // contribution deductions unallocated and the fractions could overshoot for a
    // reason that IS a defect.
    //
    // The identity describes the denominator BEFORE §904(b)(2)(B)(ii), which the
    // `totalTaxable:` argument below then subtracts `rateDiff.worldwide` from. So it
    // does NOT imply "Σ basket numerators can never exceed the denominator" — this
    // comment used to claim that, and design 83 §22 is the measurement that falsified
    // it. (B)(ii) is worldwide in scope and (B)(i) is per basket, so a domestic capital
    // gain shrinks the denominator without touching any numerator. Form 1116 answers
    // that with the line 19 clamp and the line 33 cap, both implemented below.
    // §1250 gain joins the gross and the §904 denominator with the other gain buckets.
    // Leaving it out of either is the G5b failure in miniature: a basket numerator that
    // includes the whole foreign property gain, over a denominator that does not.
    // Short-term gain joins gross income (it is in AGI); the §1211(b) allowance joins the
    // unrelated deductions below. Both are required to keep the Form 1116 identity
    // `totalTaxable = grossIncomeAllSources − unrelatedDeductions − FEIE` exact — the same
    // pairing usNegativeIncomeYTD and the §988 loss already use.
    //
    // #792 — a TIPS deflation adjustment larger than the year's bond interest. Treas.
    // Reg. §1.1275-7(f)(1)(i): a deflation adjustment "reduces the amount of interest
    // otherwise includible in income … with respect to the debt instrument", and "the
    // excess is treated as an ordinary loss". So the part that offsets bond interest
    // nets inside gross income, as the classifier already books it, but the excess is
    // a deduction, and gross income cannot go below zero on a loss. The classifier
    // nets the whole adjustment into `usOrdinaryIncomeYTD`, so in a deflation year
    // gross income from all sources fell below the baskets. The bond is US-source and
    // in no basket for a US resident, so nothing reduced the baskets to match. Seed 47
    // of a dot-com MC booked −14,047 of bond interest against 8,197 of AU passive
    // income and threw. Adding the excess back here and taking it in
    // `unrelatedDeductions` keeps the identity exact, the same pair the §988 loss uses.
    // AGI is unaffected: the loss already sits inside `usOrdinaryIncomeYTD`.
    //
    // Accepted approximations, all inside a loss nobody's tax changes on: the netting is
    // household-wide (the regulation nets per instrument, the model has no per-instrument
    // ledger); the loss is not capped at the instrument's prior net interest inclusions,
    // and no excess is carried forward (the third and fourth sentences of (f)(1)(i));
    // and it joins the UNRELATED pool, so a slice is apportioned to the foreign
    // baskets. Under §1.861-8 it relates to US-source interest, so all of it would go
    // to US-source income. That last one costs slightly less credit, never more, which
    // is the same direction as the §988 and §163(d) entries below.
    const bondDeflationLoss     = Math.max(0, -usBondInterestYTD);
    // The §461(l) add-back (design 134 step 4g) is income the loss could not cancel, so it
    // is gross income here; the NOL deduction joins the unrelated deductions below.
    const totalGrossIncome      = usOrdinaryIncomeYTD + bondDeflationLoss + nol.excessBusinessLoss
                                  + capLoss.shortTermGain + cg + collectibles + unrecap1250;
    const grossIncomeAllSources = Math.max(0, totalGrossIncome);
    const unrelatedDeductions   = belowTheLine + seDeduction + Math.max(0, usNegativeIncomeYTD)
                                  + bondDeflationLoss + nol.deduction
                                  + Math.max(0, usSection988LossYTD)
                                  // Design 150 — the §1296 deduction. §1296(c)(2) would
                                  // allocate it as a loss on the stock; pro rata here is the
                                  // simplification the §988 loss makes.
                                  + Math.max(0, usPficDeductionYTD)
                                  // §163(d) investment interest (design 86 G3 error 1).
                                  // Form 1116 would apportion it against the investment
                                  // income it definitely relates to; here it joins the
                                  // unrelated pool for the same reason the §988 loss
                                  // does — it is the only route that keeps the identity
                                  // above exact, and both errors point the same way
                                  // (slightly less foreign taxable income in every
                                  // basket, so slightly less credit, never more).
                                  + Math.max(0, invInt.allowed)
                                  + Math.max(0, capLoss.allowance);

    // Step 6: Foreign Tax Credit — per §904 basket (design 52 §4.3). Replaces the
    // pre-52 `min(ftcYTD, grossTax)` income-credit hack: credit the *actual* AU
    // tax paid on AU-source income (funded into ftcCurrent*/ftcPool* at the AU
    // settle), capped per basket by grossTax × foreignTaxableIncome / totalTaxable,
    // drawing current-year foreign tax first then carryover vintages oldest→newest.
    // The limitation base is the §26(b)(1) regular tax only; NIIT, SECA, the
    // Additional Medicare surtax and the §72(t) penalty are all outside it.
    const ftc          = this._computeFtc(state, {
      grossTax: regularTax,
      art22Floor,
      // §904(b)(2)(B)(ii) — "the entire taxable income shall include gain … only in an
      // amount equal to capital gain net income reduced by the rate differential portion
      // of net capital gain". This is the Form 1116 *Worksheet for Line 18*, whose
      // per-group multipliers are the exact complements of the line-1a factors.
      // Sheltered, so this stays Form 1040 line 15: when the deduction outruns ordinary
      // income the remainder comes off the gains here too, which is what keeps the
      // identity `totalTaxable = grossIncomeAllSources − unrelatedDeductions − FEIE`
      // exact instead of overstating the §904 denominator by the unused deduction.
      totalTaxable: taxableOrdinaryAfterFeie + cgTaxed + collectiblesTaxed + unrecap1250Taxed
                    - rateDiff.worldwide,
      grossIncomeAllSources,
      unrelatedDeductions,
      // §904(b)(2)(B)(i), per basket. Passed separately rather than netted into
      // `*Gross` above, because Form 1116's line 3d instruction is explicit that the
      // deduction-apportionment fraction takes capital gains "**without regard to any
      // adjustments**" — so this comes off line 7 AFTER 3g, not off 3d before it.
      generalCapGainAdjustment: rateDiff.general,
      passiveCapGainAdjustment: rateDiff.passive,
      // Per basket: gross foreign income in the category (Form 1116 line 3d) and
      // the part of it excluded on Form 2555 (removed at line 1a, but NOT from 3d).
      //
      // Design 83 G3: each basket is genuinely-foreign income PLUS the US-source
      // income re-sourced to foreign by Art. 27(1)(c), booked to general or passive
      // by character in the US classifiers. There is no third "re-sourced by treaty"
      // basket — see _computeFtc.
      //
      // The re-sourced half is kept in its own accumulators rather than added
      // straight into foreign*IncomeYTD, for one load-bearing reason: the FITO
      // handoff in UsTaxSettleHandler re-runs this whole computation on a
      // counterfactual with the US-source income removed, and it has to be able to
      // remove it from the BASKETS too. Merged in at source, the counterfactual
      // return would keep claiming limitation room for income it no longer contains
      // — which is how design 83 G8 went wrong the first time, and the §904
      // invariants catch it immediately.
      // Design 90 §4.5 — less the U.S. capital loss adjustment. A capital loss reaches
      // `grossIncomeAllSources` through the netting but cannot reach an accumulator that
      // was summed during the year, so without this the baskets keep the gross gain and
      // the partition breaks by the absorbed loss. Same failure as the §469 line below,
      // and as design 83 G9's rent; see `_computeCapitalLossBasketAdjustment`.
      generalGross:    Math.max(0, (state.foreignGeneralIncomeYTD ?? 0) + (state.usSourceGeneralUsdYTD ?? 0)
                                   - capBasket.general),
      generalExcluded: Math.max(0, feieExcluded),
      // The §469 adjustment must reach the basket too, or the partition breaks.
      // A suspended loss is removed from `usOrdinaryIncomeYTD` (hence from
      // `grossIncomeAllSources`), so leaving it inside the passive accumulator — where
      // the Math.max floors it away — makes the general basket's gross exceed total
      // gross income and the §904 denominator collapse to zero. That is precisely the
      // invariant violation design 86 G5b records; suspending the loss in both places
      // is what restores `Σ basket gross ≤ grossIncomeAllSources`.
      passiveGross:    Math.max(0, (state.foreignPassiveIncomeYTD ?? 0) + (state.usSourcePassiveUsdYTD ?? 0)
                                   + pal.foreignAdjustment - capBasket.passive),
    });
    const credits      = ftc.credit;
    // Design 144 phase 2 — §24, after the FTC (Schedule 8812 Credit Limit Worksheet A). Its
    // own block, not folded into `credits`: the FITO handoff reads `credits` as the Art.
    // 22(4) relief it must not let erode the 22(2) portion, and the child credit is not that.
    // Design 144 phase 4 — §21, after the FTC and before §24: Form 2441's Credit Limit
    // Worksheet subtracts the FTC, and Schedule 8812's Worksheet A subtracts this credit
    // (Schedule 3, line 2). Nonrefundable, and its own block for the same reason as §24.
    const dependentCareCredit = this._computeDependentCareCredit(state, {
      taxYear, status, regularTax, ftcCredit: credits,
      // §21(a)(2) reads plain AGI. The model's `magi` still holds the §911 exclusion (#852).
      agi: Math.max(0, magi - feieExcluded),
      seDeduction, usSeEarningsYTD,
    });
    const childTaxCredit = this._computeChildTaxCredit(state, {
      taxYear, regularTax, ftcCredit: credits + dependentCareCredit.nonrefundable, magi, feieExcluded, usFilingSingle,
      seDeduction, selfEmploymentTax, ficaTax, additionalMedicareTax, ssWages, seNet,
    });
    // Total gross tax includes NIIT; net liability credits the FTC against the
    // §26(b)(1) regular tax only, then adds the uncreditable taxes back on top.
    // SECA, the Additional Medicare surtax and the §72(t) penalty are Chapter-2/2A
    // or §26(b)(2) taxes: not creditable by the FTC and outside the §904 limitation
    // base — added on top of net liability exactly like NIIT (design 69 §2.1.4,
    // design 83 G2).
    // FICA joins SECA and the surtax: a Chapter-21 tax, not creditable by the FTC
    // and outside the §904 limitation base, so it is added on top of net liability
    // rather than into the base the credit is measured against.
    const grossTax     = chapter1Tax + niitTax + selfEmploymentTax + additionalMedicareTax + ficaTax;
    // The nonrefundable child credit comes off the regular tax beside the FTC; the refundable
    // ACTC comes off everything and may take the liability below zero, which the settle pays
    // back as a refund (`US_TAX_REFUND_CREDIT`).
    const netLiability = Math.max(0, regularTax - credits - dependentCareCredit.nonrefundable
                                    - childTaxCredit.nonrefundable)
      + penaltyTax + niitTax + selfEmploymentTax + additionalMedicareTax + ficaTax
      - childTaxCredit.refundable;

    const effectiveRate    = totalGrossIncome > 0 ? netLiability / totalGrossIncome : 0;
    const marginalRate     = _marginalBracketRate(taxableOrdinary, brackets);

    return {
      filingStatus,
      inputs: {
        grossOrdinaryIncome: usOrdinaryIncomeYTD,
        adjustments:         usNegativeIncomeYTD,
        // PRE-netting, deliberately: this block reports what came IN, and after design
        // 90 that figure can be negative. Anything wanting the taxed amount must read
        // `capitalLoss.longTermGain` / `.collectibleGain` below, not these.
        capitalGains:        usCapitalGainsYTD,
        collectibleGains:    usCollectibleGainsYTD,
        penalties:           usPenaltyYTD,
        foreignEarnedIncomeExclusion: feieExcluded,
        standardDeduction:   stdDeduction,
        // #863: the §63(f) part of `standardDeduction`, and the §151(d)(5)(C) senior deduction.
        agedAddition,
        seniorDeduction:     senior.amount,
        qbiDeduction:        qbi.deduction,
        nolDeduction:        nol.deduction,
        excessBusinessLoss:  nol.excessBusinessLoss,
      },
      adjustedGrossIncome: agi,
      taxableIncome:       taxableOrdinary,
      // §199A (design 134 step 4e). `closing` is the qualified business loss carried to next
      // year (§199A(c)(2)); UsTaxSettleApplyReducer persists it, as it does the other pools.
      qbi,
      // §461(l) and §172 (design 134 step 4g). `closing` is the NOL carried to next year;
      // UsTaxSettleApplyReducer persists it, and pays `carrybackRefund`.
      nol,
      // §1301 (step 4g-3) and what this year's return leaves for later years' carrybacks and
      // Schedule J (`usReturnHistory`, kept by UsTaxSettleApplyReducer).
      averaging,
      returnSummary: {
        year: taxYear, ordinary: taxableOrdinary, gain: cgTaxed + collectiblesTaxed + unrecap1250Taxed,
        nolBase: nol.base, nolUsed: nol.deduction, brackets, ltcgBrackets,
      },
      // §1211/§1212 (design 90 §4). `closingShort`/`closingLong` are what
      // UsTaxSettleApplyReducer persists; everything else is for the worksheet and for
      // tests that need to see the netting without re-deriving it.
      capitalLoss:            capLoss,
      shortTermCapitalGain:   capLoss.shortTermGain,
      capitalLossDeduction:   capLoss.allowance,
      // #792 — TIPS deflation beyond the year's bond interest (§1.1275-7(f)(1)(i)).
      // Already inside `adjustedGrossIncome`; reported because it moves Form 1116
      // line 3e and line 3c, which nothing else here shows.
      bondDeflationLoss,
      // The two Pub 514 adjustments to foreign source capital gains, in the order the
      // publication runs them: §904(b)(3)(A)'s U.S. capital loss adjustment (design 90
      // §4.5 step 8), then §904(b)(2)(B)'s rate differential (step 9). Reported rather
      // than re-derived, because neither is visible from `ftc` alone — the basket rows
      // show only the net line 7.
      capitalLossBasketAdjustment: capBasket,
      rateDifferential:            rateDiff,
      feieExcluded,
      // The exclusion ACTUALLY applied — `feieExcluded` capped at taxable ordinary
      // income by the stacking rule. The two differ when the qualifying exclusion
      // exceeds taxable income, and only this one keeps the Income section footing
      // (design 71 §7.1).
      feieApplied: excludedStacked,
      taxableIncomeAfterFeie: taxableOrdinaryAfterFeie,
      ordinaryTax,
      capitalGainsTax,
      collectiblesTax,
      unrecapturedSection1250Gain: unrecap1250,
      unrecapturedSection1250Tax: unrecap1250Tax,
      penaltyTax,
      netInvestmentIncome,
      modifiedAgi: magi,
      niitThreshold,
      niitTax,
      selfEmploymentTax,
      selfEmploymentTaxDeduction: seDeduction,
      seNetEarnings:              seNet,
      additionalMedicareTax,
      ficaTax, ficaSsTax, ficaMedicareTax,
      // The §26(b)(1) regular tax — the §904 limitation base, and the only tax the
      // FTC may be credited against. `grossTax` is this plus the §26(b)(2)/Chapter-2A
      // taxes (§72(t) penalty, NIIT, SECA, Additional Medicare); design 83 G2.
      regularTax,
      grossTax,
      credits,
      ftc,
      // §24 (design 144 phase 2): Schedule 8812's lines. Zero everywhere with no dependents.
      childTaxCredit,
      // §21 (design 144 phase 4): Form 2441's lines. Zero everywhere with no care paid.
      dependentCareCredit,
      netLiability,
      effectiveRate,
      marginalRate,
      // §469 suspended-loss pool (design 86 G5). `closing` is what the settle
      // reducer persists; the rest is the return's own arithmetic.
      passiveLoss: pal,
      // §163(d) investment interest (design 86 G3 error 1). `closing` is what the
      // settle reducer persists; same contract as `passiveLoss` above.
      investmentInterest: invInt,
      brackets: this._bracketBreakdown({
        filingStatus, ordinarySchedule, feieSchedule, excludedStacked,
        u1250Stacked, u1250Base, unrecap1250Taxed, unrecap1250Tax,
        ltcgStacked, ltcgBase, collectiblesTaxed, collectiblesTax, collStacked, collBase,
        niitThreshold, netInvestmentIncome, magi, niitBase, niitTax,
        usSeEarningsYTD, seNet, ssWages, ssBaseLeft, seSsTax, seMedicareTax,
        selfEmploymentTax, seDeduction,
        addlMedThreshold, earnedForAddlMed, additionalMedicareTax,
      }),
      lineItems: [
        { label: 'Gross Ordinary Income',               amount:  usOrdinaryIncomeYTD },
        // §469 (design 86 G5). Shown only when there is something to show, so an
        // ordinary return is unchanged. `Gross Ordinary Income` above is already net
        // of these; the lines exist so a reader can see WHY a rental loss did not
        // reduce this year's income, and how much is waiting to be released.
        ...(pal.suspended > 0
          ? [{ label: 'Passive Loss Suspended (§469)',  amount:  pal.suspended }]
          : []),
        ...(pal.released > 0
          ? [{ label: 'Suspended Passive Loss Released', amount: -pal.released }]
          : []),
        ...(pal.closing > 0
          ? [{ label: 'Suspended Passive Losses — carried forward', amount: pal.closing }]
          : []),
        { label: 'Adjustments (Pre-tax Contributions)', amount: -usNegativeIncomeYTD },
        ...(seDeduction > 0
          ? [{ label: '½ Self-Employment Tax Deduction', amount: -seDeduction }]
          : []),
        // §988 (design 86 G7). The gain is already inside grossOrdinaryIncome; only
        // the deductible loss is a separate line. The disallowed personal loss is
        // printed too, at zero effect — an amount that cost real money and produces
        // no deduction is exactly the thing a reader must not have to infer.
        ...((state.usSection988GainYTD ?? 0) > 0
          ? [{ label: '§988 Exchange Gain on Foreign Debt (in gross income)', amount: 0 }]
          : []),
        ...(usSection988LossYTD > 0
          ? [{ label: '§988 Exchange Loss on Foreign Debt', amount: -usSection988LossYTD }]
          : []),
        // Design 150 — Form 8621 Part IV. The inclusion is already inside gross ordinary
        // income, so its line has zero effect; the deduction is its own line.
        ...((state.usPficInclusionYTD ?? 0) > 0
          ? [{ label: '§1296 PFIC Ordinary Income, mark and sale (in gross income)', amount: 0 }]
          : []),
        ...(usPficDeductionYTD > 0
          ? [{ label: '§1296 PFIC Ordinary Loss Deduction, mark and sale', amount: -usPficDeductionYTD }]
          : []),
        // #792 — zero effect for the same reason as the §988 gain line: the loss is
        // already netted inside Gross Ordinary Income. It is shown because it is why
        // that line can be smaller than the year's interest and dividends.
        ...(bondDeflationLoss > 0
          ? [{ label: 'TIPS Deflation Loss (Reg. §1.1275-7(f)(1), in gross income)', amount: 0 }]
          : []),
        ...((state.usSection988DisallowedLossYTD ?? 0) > 0
          ? [{ label: '§988 Personal Exchange Loss — DISALLOWED (§165(c))', amount: 0 }]
          : []),
        // §163(d) (design 86 G3 error 1). The deduction alone cannot show a reader
        // that interest was DISALLOWED this year — which is the entire behaviour of
        // the limitation — so the pool gets its own line whenever it is non-empty,
        // exactly as the §469 pool does above.
        ...(invInt.allowed > 0
          ? [{ label: 'Investment Interest Deduction (§163(d))', amount: -invInt.allowed }]
          : []),
        ...(invInt.closing > 0
          ? [{ label: 'Disallowed Investment Interest — carried forward (limited to net investment income)',
               amount: invInt.closing }]
          : []),
        // §1211/§1212 (design 90 §4). Three lines because three different things can
        // happen to a capital loss and a reader must be able to tell them apart:
        // short-term gain is taxed HERE at ordinary rates (not in the §1(h) stack
        // below), the allowance is the deduction, and the pools are the part that got
        // nothing this year. Without the pool lines a return showing a \$3,000 deduction
        // against a \$40,000 loss looks like an arithmetic error.
        ...(capLoss.shortTermGain > 0
          ? [{ label: 'Short-Term Capital Gain (taxed at ordinary rates, §1(h))', amount: capLoss.shortTermGain }]
          : []),
        ...(capLoss.allowance > 0
          ? [{ label: 'Capital Loss Deduction (§1211(b), capped at \$3,000)', amount: -capLoss.allowance }]
          : []),
        ...(capLoss.closingShort > 0
          ? [{ label: 'Short-Term Capital Loss — carried forward (§1212(b)(1)(A))', amount: capLoss.closingShort }]
          : []),
        ...(capLoss.closingLong > 0
          ? [{ label: 'Long-Term Capital Loss — carried forward (§1212(b)(1)(B))', amount: capLoss.closingLong }]
          : []),
        { label: 'Adjusted Gross Income',               amount:  agi },
        { label: 'Standard Deduction',                  amount: -stdDeduction },
        ...(agedAddition.amount > 0
          ? [{ label: `  incl. Age 65 Additional Amount (§63(f), ${agedAddition.persons} × \$${agedAddition.perPerson.toLocaleString('en-US', { maximumFractionDigits: 0 })})`,
            amount: 0 }]
          : []),
        ...(senior.amount > 0
          ? [{ label: 'Enhanced Deduction for Seniors (§151(d)(5)(C))', amount: -senior.amount }]
          : []),
        ...(nol.excessBusinessLoss > 0
          ? [{ label: 'Excess Business Loss disallowed (§461(l))', amount: nol.excessBusinessLoss }]
          : []),
        ...(nol.deduction > 0
          ? [{ label: 'Net Operating Loss Deduction (§172)', amount: -nol.deduction }]
          : []),
        ...(nol.closing > 0
          ? [{ label: 'Net Operating Loss — carried forward (§172(b))', amount: nol.closing }]
          : []),
        ...(nol.carrybackRefund > 0
          ? [{ label: 'Farming Loss carried back 2 years (§172(b)(1)(B)) — refund', amount: -nol.carrybackRefund }]
          : []),
        ...(averaging.reduction > 0
          ? [{ label: 'Farm Income Averaging (§1301, Schedule J)', amount: -averaging.reduction }]
          : []),
        ...(qbi.deduction > 0
          ? [{ label: 'Qualified Business Income Deduction (§199A)', amount: -qbi.deduction }]
          : []),
        ...(qbi.closing > 0
          ? [{ label: 'Qualified Business Loss — carried forward (§199A(c)(2))', amount: qbi.closing }]
          : []),
        { label: 'Taxable Ordinary Income',             amount:  taxableOrdinary },
        ...(feieExcluded > 0
          ? [{ label: 'Foreign Earned Income Exclusion (Form 2555)', amount: -excludedStacked }]
          : []),
        { label: 'Tax on Ordinary Income',              amount:  ordinaryTax },
        { label: 'Long-Term Capital Gains Tax',         amount:  capitalGainsTax },
        { label: 'Collectibles Tax (28% max)',          amount:  collectiblesTax },
        ...(unrecap1250 > 0
          ? [{ label: 'Unrecaptured \u00a71250 Gain (25% max)',  amount:  unrecap1250Tax }]
          : []),
        { label: 'Early Withdrawal Penalties',          amount:  penaltyTax },
        ...(niitTax > 0
          ? [{ label: 'Net Investment Income Tax (3.8%)', amount: niitTax }]
          : []),
        ...(selfEmploymentTax > 0
          ? [{ label: 'Self-Employment Tax (SECA)',       amount: selfEmploymentTax }]
          : []),
        ...(ficaTax > 0
          ? [{ label: 'FICA \u2014 Social Security (6.2%)', amount: ficaSsTax },
             { label: 'FICA \u2014 Medicare (1.45%)',       amount: ficaMedicareTax }]
          : []),
        ...(additionalMedicareTax > 0
          ? [{ label: 'Additional Medicare Tax (0.9%)',   amount: additionalMedicareTax }]
          : []),
        { label: 'Gross Tax',                           amount:  grossTax },
        ...(ftc.hasActivity
          ? [
              { label: 'Foreign Tax Credit — General (§904)', amount: -ftc.general.credit },
              { label: 'Foreign Tax Credit — Passive (§904)', amount: -ftc.passive.credit },
            ]
          : [{ label: 'Foreign Tax Credit',              amount: -credits }]),
        ...(childTaxCredit.nonrefundable > 0
          ? [{ label: 'Child Tax Credit (§24)',           amount: -childTaxCredit.nonrefundable }]
          : []),
        ...(childTaxCredit.refundable > 0
          ? [{ label: 'Additional Child Tax Credit (refundable)', amount: -childTaxCredit.refundable }]
          : []),
        { label: 'Net Tax Liability',                   amount:  netLiability },
      ],
    };
  }

  /**
   * Per-band breakdown of every bracketed and flat-rate tax in this return —
   * design 71 §3.3. Purely derived from figures `computeTax` already computed; it
   * adds no arithmetic of its own, so it cannot change a liability. Reported on the
   * TaxComputationResult so the tax worksheet export can show *which* income fell in
   * *which* bracket, and so `Σ band.tax` can be checked against the line total.
   *
   * @returns {object} see design 71 §3.3 for the shape
   */
  _bracketBreakdown({
    filingStatus, ordinarySchedule, feieSchedule, excludedStacked,
    u1250Stacked, u1250Base, unrecap1250Taxed, unrecap1250Tax,
    ltcgStacked, ltcgBase, collectiblesTaxed, collectiblesTax, collStacked, collBase,
    niitThreshold, netInvestmentIncome, magi, niitBase, niitTax,
    usSeEarningsYTD, seNet, ssWages, ssBaseLeft, seSsTax, seMedicareTax,
    selfEmploymentTax, seDeduction,
    addlMedThreshold, earnedForAddlMed, additionalMedicareTax,
  }) {
    // With no FEIE the subtracted stack is all zeros, so reporting the raw ordinary
    // schedule keeps `Σ band.tax` exactly equal to `ordinaryTax` (differencing two
    // schedules can leave sub-ulp residue). When FEIE *is* elected the differenced
    // bands are the substance of the stacking rule, so they are what we report.
    const hasFeie = excludedStacked > 0;

    return {
      table: { 'Single': 'Single', 'Head of Household': 'HOH' }[filingStatus] ?? 'MFJ',
      ordinary: hasFeie
        ? subtractBands(ordinarySchedule.bands, feieSchedule.bands)
        : ordinarySchedule.bands,
      feieStacked: hasFeie ? feieSchedule.bands : null,
      // The LTCG differential IS the computation (IRC §1(h) stacking), so these
      // bands are always differenced — they show which LTCG band the gain reached
      // given the ordinary income sitting underneath it.
      ltcg: subtractBands(ltcgStacked.bands, ltcgBase.bands),
      // Unrecaptured §1250 gain (§1(h)(1)(D)) — the differential over the 25%-clamped
      // table, so Σ band.tax IS the line and each band reports the rate that applied
      // (regular below the 24% top, 25% above). The old aggregate min needed a
      // `ceilingApplied` flag to pick between two presentations; per-dollar it does not.
      unrecap1250: unrecap1250Taxed > 0
        ? {
            gain:        unrecap1250Taxed,
            tax:         unrecap1250Tax,
            ceilingRate: UNRECAPTURED_1250_MAX_RATE,
            bands:       subtractBands(u1250Stacked.bands, u1250Base.bands),
          }
        : null,
      // 28-percent rate gain: the differential over the 28%-clamped table, so each band
      // reports the rate that actually applied (regular below the 24% top, 28% above).
      collectibles: {
        ...flatRateBand(COLLECTIBLES_RATE, collectiblesTaxed, collectiblesTax),
        bands: subtractBands(collStacked.bands, collBase.bands),
      },
      niit: {
        ...flatRateBand(this._niitRate, niitBase, niitTax),
        threshold: niitThreshold,
        netInvestmentIncome,
        magi,
      },
      // SECA (design 69) is a Chapter-2 tax with its own multi-step worksheet
      // rather than a bracket schedule; null when the household has no SE income
      // and no Additional Medicare exposure.
      seca: (selfEmploymentTax > 0 || additionalMedicareTax > 0)
        ? {
            grossSeIncome:     usSeEarningsYTD,
            netFactor:         this._seNetFactor,
            netEarnings:       seNet,
            ssWageBase:        this._ficaWageBase,
            ssWagesApplied:    ssWages,      // W-2 wages fill the base before SE earnings
            ssBaseRemaining:   ssBaseLeft,
            socialSecurity:    flatRateBand(this._seSsRate, Math.min(seNet, ssBaseLeft), seSsTax),
            medicare:          flatRateBand(this._seMedicareRate, seNet, seMedicareTax),
            tax:               selfEmploymentTax,
            deduction:         seDeduction,  // half, above-the-line (IRC §164(f))
            additionalMedicare: {
              ...flatRateBand(
                this._addlMedicareRate,
                Math.max(0, earnedForAddlMed - addlMedThreshold),
                additionalMedicareTax,
              ),
              threshold:    addlMedThreshold,
              earnedIncome: earnedForAddlMed,
            },
          }
        : null,
    };
  }

  /**
   * Foreign Earned Income Exclusion (Form 2555), USD — design 52 §4.2.
   *
   * When `usFeieElected`, exclude each qualifying person's AU-source *earned*
   * income (wages/SE, tracked in AUD by auPersonEarnedIncomeYTD) up to that
   * person's own cap (`_feieCap`, MFJ answer: each spouse's own cap), then
   * aggregate. A person qualifies only while AU-resident AND after the first
   * full qualifying tax year — a partial-year move-in is suppressed (proxying
   * the BFR/PPT timing) by comparing the person's `residencySinceMs` stamp to
   * the start of the US tax year. `residencySinceMs == null` means resident from
   * the outset (no mid-sim move), which qualifies.
   *
   * Returns 0 when FEIE is not elected or `_feieCap` is 0, so the stacking calc
   * collapses to the plain bracket tax (byte-identical to pre-52 behavior).
   */
  /**
   * The §24 child tax credit and credit for other dependents, as Schedule 8812 (2025) figures
   * it (design 144 phase 2). Pure; reads the year's dependents through `dependentsInYear`.
   *
   *   line 5  = children × per-child credit;  line 7 = others × \$500
   *   line 11 = \$50 for each \$1,000 or fraction of MAGI over the threshold (§24(b)(1))
   *   line 12 = max(0, 5 + 7 − 11)
   *   line 14 = min(12, regular tax − FTC)        — Credit Limit Worksheet A: FTC first
   *   line 27 = ACTC = min(12 − 14, children × refundable cap,
   *                        15% × (earned − \$2,500), or with 3+ children the larger of that and
   *                        social security taxes, §24(d)(1)(B)(ii)); 0 when the §911 exclusion
   *                        is taken (§24(d)(3))
   *
   * `magi` is this return's AGI plus gains; the §911 exclusion is already inside the model's
   * `agi` (#852), so it is §24(b)(1)'s modified AGI as it stands. Earned income follows the Earned Income Worksheet: Form 1040 line 1z wages (W-2 wages
   * less elective 401(k) deferrals, plus AU-source earned income) and SE profit, less the
   * deductible half of SE tax. The earned income credit is not modelled (#850), so it subtracts
   * nothing from the three-child alternative.
   *
   * The phase-out threshold is the joint one for MFJ and the other for every other status
   * (§24(h)(3)); the household's residency on the settle decides whether a non-citizen
   * dependent is a US resident (`dependentsInYear`).
   */
  _computeChildTaxCredit(state, {
    taxYear, regularTax, ftcCredit, magi, feieExcluded, usFilingSingle,
    seDeduction, selfEmploymentTax, ficaTax, additionalMedicareTax, ssWages, seNet,
  }) {
    const rows = state.dependents;
    if (!Array.isArray(rows) || rows.length === 0 || !(this._ctcPerChild > 0) || taxYear == null) {
      return NO_CHILD_TAX_CREDIT;
    }
    const year = dependentsInYear(rows, taxYear, { usResident: householdUsResident(state) });
    const children = year.ctcChildren.length;
    const others   = year.otherDependents.length;
    if (children + others === 0) return { ...NO_CHILD_TAX_CREDIT, dependents: year.detail };

    const beforePhaseOut = children * this._ctcPerChild + others * this._ctcOtherDependent;
    const threshold = usFilingSingle ? this._ctcPhaseOutOther : this._ctcPhaseOutMfj;
    const over      = Math.max(0, magi - threshold);
    const phaseOut  = Math.ceil(over / 1_000) * 50;
    const credit    = Math.max(0, beforePhaseOut - phaseOut);
    const limit     = Math.max(0, regularTax - ftcCredit);
    const nonrefundable = Math.min(credit, limit);

    // The refundable part: only for qualifying children, never beside the §911 exclusion.
    const feieTaken = feieExcluded > 0;
    const deferrals = Object.values(state.k401ContributionsYTD ?? {})
      .reduce((sum, c) => sum + Math.max(0, c?.deferral ?? 0), 0);
    const auEarnedUsd = Object.values(state.auPersonEarnedIncomeYTD ?? {})
      .reduce((sum, aud) => sum + Math.max(0, toUSD(aud ?? 0, 'AUD', state)), 0);
    const wages  = Math.max(0, ssWages - deferrals) + auEarnedUsd;
    const earned = Math.max(0, wages + Math.max(0, state.usSeEarningsYTD ?? 0) - seDeduction);
    let refundable = 0;
    let earnedPart = 0;
    let socialSecurityTaxes = 0;
    if (children > 0 && !feieTaken) {
      const unused  = credit - nonrefundable;
      const cap     = Math.min(unused, children * this._ctcRefundableCap);
      earnedPart    = 0.15 * Math.max(0, earned - this._ctcEarnedFloor);
      let allowed   = earnedPart;
      if (children >= 3 && earnedPart < cap) {
        // §24(d)(2): §3101 taxes (the Additional Medicare tax on wages included) and half the
        // §1401 tax (the Additional Medicare tax on SE income included), less the EIC (none).
        const addlBase  = ssWages + seNet;
        const addlWages = addlBase > 0 ? additionalMedicareTax * (ssWages / addlBase) : 0;
        socialSecurityTaxes = ficaTax + addlWages
          + 0.5 * (selfEmploymentTax + (additionalMedicareTax - addlWages));
        allowed = Math.max(earnedPart, socialSecurityTaxes);
      }
      refundable = Math.max(0, Math.min(cap, allowed));
    }
    return {
      children, others, beforePhaseOut, threshold, phaseOut, credit, limit,
      nonrefundable, refundable, earnedIncome: earned, earnedPart, socialSecurityTaxes,
      feieTaken, dependents: year.detail,
    };
  }

  _computeFeie(state) {
    if (!state.usFeieElected || !(this._feieCap > 0)) return 0;
    const people    = state.people ?? {};
    const earnedMap = state.auPersonEarnedIncomeYTD ?? {};
    const taxYearStartMs = state.currentPeriods?.US?.startMs ?? null;

    let excluded = 0;
    for (const [key, person] of Object.entries(people)) {
      if (!person || person.residency !== 'AU') continue;
      const since = person.residencySinceMs;
      const fullYear = since == null || (taxYearStartMs != null && since <= taxYearStartMs);
      if (!fullYear) continue;   // suppress the partial move-in year
      const earnedUsd = toUSD(earnedMap[key] ?? 0, 'AUD', state);
      excluded += Math.min(Math.max(0, earnedUsd), this._feieCap);
    }
    return excluded;
  }

  /**
   * Each person's §911 exclusion, keyed by person: the same rule as `_computeFeie`, kept
   * apart so the every-return path allocates nothing. Form 2441 takes it out of that
   * person's earned income (design 144 phase 4); read only when there is care to credit.
   * Change the two together.
   */
  _feieByPerson(state) {
    const out = {};
    if (!state.usFeieElected || !(this._feieCap > 0)) return out;
    const people    = state.people ?? {};
    const earnedMap = state.auPersonEarnedIncomeYTD ?? {};
    const taxYearStartMs = state.currentPeriods?.US?.startMs ?? null;

    for (const [key, person] of Object.entries(people)) {
      if (!person || person.residency !== 'AU') continue;
      const since = person.residencySinceMs;
      const fullYear = since == null || (taxYearStartMs != null && since <= taxYearStartMs);
      if (!fullYear) continue;   // suppress the partial move-in year
      const earnedUsd = toUSD(earnedMap[key] ?? 0, 'AUD', state);
      out[key] = Math.min(Math.max(0, earnedUsd), this._feieCap);
    }
    return out;
  }

  /**
   * The §21 credit for child and dependent care expenses, as Form 2441 (2025) figures it
   * (design 144 phase 4). Pure; reads the year's dependents through `dependentsInYear` and
   * the care paid through `usDependentCareYTD`, which the monthly expenses handler books.
   *
   *   line 2  = qualifying persons: dependents under 13, and disabled dependents (§21(b)(1))
   *   line 3  = care paid, capped at \$3,000 for one, \$6,000 for two or more (§21(c))
   *   line 4-6 = the lower of that and each spouse's earned income (§21(d)(1)), or the
   *             filer's own when the return is not joint
   *   line 8  = the applicable percentage of AGI (§21(a)(2); from 2026 P.L. 119-21 §70405)
   *   line 10 = Credit Limit Worksheet: Form 1040 line 18 less the FTC
   *   line 11 = min(line 9, line 10): nonrefundable
   *
   * Earned income per person, from the Form 2441 instructions (lines 4 and 5): wages (US W-2
   * wages less elective 401(k) deferrals, plus AU-source earned income) less the §911
   * exclusion, plus SE profit less that person's share of the deductible half of SE tax
   * (shared by SE profit; the model figures SE tax for the household).
   *
   * Not modelled, and stated in the help topic: §21(d)(2)'s deemed income for a spouse who is
   * a student or disabled, a disabled spouse as a qualifying person (§21(b)(1)(C)), employer
   * dependent care benefits (§129, which would lower the cap), and care paid for one dependent
   * in a year another qualifies (the care is one household figure).
   */
  _computeDependentCareCredit(state, { taxYear, status, regularTax, ftcCredit, agi, seDeduction, usSeEarningsYTD }) {
    const rows = state.dependents;
    const paid = state.usDependentCareYTD ?? 0;
    if (!Array.isArray(rows) || rows.length === 0 || !(paid > 0) || taxYear == null) {
      return NO_DEPENDENT_CARE_CREDIT;
    }
    const year = dependentsInYear(rows, taxYear, { usResident: householdUsResident(state) });
    const qualifying = year.careQualifying.length;
    if (qualifying === 0) return { ...NO_DEPENDENT_CARE_CREDIT, expensesPaid: paid };
    // Design 146 — §21(e)(2): "If the taxpayer is married at the close of the taxable year, the
    // credit shall be allowed … only if the taxpayer and his spouse file a joint return." A
    // citizen whose spouse is a nonresident alien and who has not elected to file jointly is
    // still married here: §2(b)(2)(B) makes them unmarried "for purposes of this subsection",
    // the head-of-household test only. So MFS and that HOH both lose the credit.
    if (status !== US_FILING_STATUS.MFJ && state.usOffReturnPersons?.length > 0) {
      return { ...NO_DEPENDENT_CARE_CREDIT, qualifying, expensesPaid: paid, marriedNotJoint: true };
    }

    const dollarLimit = qualifying >= 2 ? 6_000 : 3_000;
    const joint = status === US_FILING_STATUS.MFJ;
    // Who the return's earners are: both spouses on a joint return (the one who died this
    // year included), otherwise the filer.
    const living  = Object.keys(state.people ?? {});
    const spouses = joint ? [...new Set([...living, ...Object.keys(state.deceased ?? {})])] : living.slice(0, 1);
    const earnedBySpouse = this._dependentCareEarnedIncome(state, spouses, { seDeduction, usSeEarningsYTD });
    const earnedLimit = earnedBySpouse.length > 0 ? Math.min(...earnedBySpouse.map(e => e.earned)) : 0;
    const allowedExpenses = Math.max(0, Math.min(paid, dollarLimit, earnedLimit));

    const rate   = dependentCareRate(agi, taxYear, joint);
    const credit = allowedExpenses * rate;
    const limit  = Math.max(0, regularTax - ftcCredit);
    return {
      qualifying, expensesPaid: paid, dollarLimit, earnedLimit, earnedBySpouse,
      allowedExpenses, agi, rate, credit, limit, nonrefundable: Math.min(credit, limit),
    };
  }

  /** Each named person's §21 earned income (see `_computeDependentCareCredit`). */
  _dependentCareEarnedIncome(state, keys, { seDeduction, usSeEarningsYTD }) {
    const primary  = Object.keys(state.people ?? {})[0] ?? keys[0];
    const wagesMap = state.usSsWagesByPersonYTD ?? {};
    const seMap    = state.usSeEarningsByPersonYTD ?? {};
    // Income booked with no person key belongs to the first person, the single-earner answer
    // `usSsWagesByPersonYTD` already falls back to.
    const wagesUnkeyed = Math.max(0, (state.usSsWagesYTD ?? 0) - Object.values(wagesMap).reduce((a, b) => a + b, 0));
    const seUnkeyed    = (usSeEarningsYTD ?? 0) - Object.values(seMap).reduce((a, b) => a + b, 0);
    const seTotal      = Math.max(0, usSeEarningsYTD ?? 0);
    const feie         = this._feieByPerson(state);
    return keys.map((key) => {
      const unkeyed  = key === primary;
      const deferral = Math.max(0, state.k401ContributionsYTD?.[key]?.deferral ?? 0);
      const usWages  = Math.max(0, (wagesMap[key] ?? 0) + (unkeyed ? wagesUnkeyed : 0) - deferral);
      const auEarned = Math.max(0, toUSD(state.auPersonEarnedIncomeYTD?.[key] ?? 0, 'AUD', state));
      const wages    = Math.max(0, usWages + auEarned - (feie[key] ?? 0));
      const se       = (seMap[key] ?? 0) + (unkeyed ? seUnkeyed : 0);
      const seShare  = seTotal > 0 ? Math.max(0, se) / seTotal : 0;
      // A loss from self-employment reduces earned income (Form 2441 instructions, Caution).
      const earned   = Math.max(0, wages + se - seDeduction * seShare);
      return { key, earned };
    });
  }

  /**
   * Per-§904-basket Foreign Tax Credit with 10-year carryforward pools — §4.3,
   * with the Form 1116 deduction apportionment of design 83 G1.
   *
   * For each basket (General, Passive — design 83 G3 deleted the third), following
   * the form's own lines:
   *   3d     = gross foreign source income in the category (FEIE still in it)
   *   3f     = 3d ÷ 3e                                       // 3e = gross, all sources
   *   3g     = 3c × 3f                                       // ratable share of deductions
   *   line 7 = (3d − FEIE) − 3g                              // foreign TAXABLE income
   *   frac   = clamp01(line 7 ÷ totalTaxable)
   *   limit  = grossTax × frac                               // §904 limitation
   *   avail  = currentYearForeignTax + Σ pool vintages
   *   credit = min(avail, limit)
   * then draw the credit down current-year-first, carryover oldest→newest, bank
   * the unused current-year remainder as a new vintage, and expire vintages >10y.
   * Pure: returns the credit breakdown AND the resulting pool state; the settle
   * reducer persists nextPool{General,Passive}.
   *
   * Before G1 the numerator was the *gross* basket income while the denominator was
   * net of the standard deduction, so the fractions could sum well past 1 — CY2034 of
   * the reference run produced a single fraction of 5.157. See _assertFtcInvariants.
   */
  _computeFtc(state, {
    grossTax, totalTaxable, art22Floor = 0,
    grossIncomeAllSources = 0, unrelatedDeductions = 0,
    generalGross = 0, generalExcluded = 0, generalCapGainAdjustment = 0,
    passiveGross = 0, passiveCapGainAdjustment = 0,
  }) {
    const currentCY = state.currentPeriods?.US?.startMs != null
      ? new Date(state.currentPeriods.US.startMs).getUTCFullYear()
      : 0;

    // Overall §904 headroom. With G1's apportionment the fractions provably sum to
    // ≤ 1, so this can no longer bind on that account — but it stays as a hard
    // backstop against crediting more than the US tax actually due, which would
    // break the return's footing (gross + credits = net). Baskets draw in
    // declaration order; whichever runs second keeps its unused foreign tax banked
    // in its own pool rather than losing it.
    //
    // #772 — Art. 22(4), last sentence: *"The credit so allowed against United States
    // tax shall not reduce that portion of the United States tax that is creditable
    // against Australian tax in accordance with paragraph (2)."* Australia has already
    // relieved that portion by FITO (the settle hands it over as
    // `usTaxPaidOnUsSourceAud`), so the US credit stops above it. Without this floor
    // both States relieved the same US-source income: Australia credited the US tax
    // on it, and the US then credited the Australian residue against that same tax,
    // because the income also sits in a §904 basket (re-sourced, Art. 27(1)(c)). The
    // floor is taken off the headroom, not off a basket: the treaty limits the credit
    // as a whole, and foreign tax it squeezes out is banked by `_drawDownBasket` like
    // any other unused tax.
    const floor = Math.min(Math.max(0, grossTax), Math.max(0, art22Floor));
    let headroom = Math.max(0, grossTax) - floor;

    // Form 1116 line 3g. The fraction 3f uses GROSS foreign income — including
    // anything excluded on Form 2555, which lines 3d and 3e both keep even though
    // line 1a drops it.
    const apportionedShare = (gross) => grossIncomeAllSources > 0
      ? unrelatedDeductions * Math.min(1, gross / grossIncomeAllSources)
      : 0;

    const basket = (gross, excluded, capGainAdjustment, currentTax, pool) => {
      const apportionedDeduction = apportionedShare(gross);
      // Form 1116 line 7 — foreign TAXABLE income: gross in the category, less the
      // Form 2555 exclusion, less the ratable share of unrelated deductions, less the
      // §904(b)(2)(B)(i) rate differential portion of this category's net capital gain.
      //
      // Order matters and it is the form's: 3g apportions against UNADJUSTED gross
      // (line 3d: capital gains enter it "without regard to any adjustments"), and the
      // rate differential comes off afterwards. Netting it into `gross` instead would
      // shrink the apportionment fraction as well and quietly hand the basket back part
      // of the deduction it should have borne.
      //
      // The zero clamp is an approximation: a real return would carry the shortfall
      // as an overall foreign loss subject to §904(f) recapture in later years, which
      // this model does not track. Design 90 §4.7 measured it — the clamp fires, but
      // never as an overall foreign loss: deductions are apportioned proportionally
      // above, so this and `totalTaxable` go negative TOGETHER, and a clamped year is a
      // whole-return no-taxable-income year with no credit at stake. A real OFL needs a
      // deduction definitely related to foreign income; if one is ever added, this line
      // is where the account would be opened. Design 83 §10 records the clamp as accepted.
      //
      // §904(b)(2)(B)(i) broke the "TOGETHER" half of that: the rate differential is
      // charged to the basket that holds the gain, so ONE basket can clamp while another
      // stays positive — and, design 83 §22, the denominator does not have to reach zero
      // for that to happen. `rawNumerator` is the pre-clamp figure, exposed because
      // `numerator`'s own floor at zero hides exactly how far a basket outran the
      // denominator; the invariants no longer read it (§22 withdrew those two checks),
      // but a reader auditing a clamped year cannot reconstruct it from anything else.
      const rawNumerator = gross - excluded - apportionedDeduction - capGainAdjustment;
      const numerator = Math.max(0, rawNumerator);
      const frac  = totalTaxable > 0 ? Math.min(1, Math.max(0, numerator / totalTaxable)) : 0;
      const limit = Math.min(Math.max(0, grossTax) * frac, headroom);
      const poolTotal = Object.values(pool).reduce((s, v) => s + v, 0);
      const avail = currentTax + poolTotal;
      const credit = Math.min(avail, limit);
      headroom = Math.max(0, headroom - credit);
      const { nextPool, currentYearUsed, carryoverUsed } = _drawDownBasket(currentTax, pool, credit, currentCY);
      const carryforwardRemaining = Object.values(nextPool).reduce((s, v) => s + v, 0);
      return { gross, excluded, apportionedDeduction, capGainAdjustment, rawNumerator, numerator, frac, limit,
               currentTax, poolTotal, avail, credit,
               currentYearUsed, carryoverUsed, carryforwardRemaining, nextPool };
    };

    // Design 83 G3 — two baskets, not three. The "certain income re-sourced by
    // treaty" category (Form 1116 category F) used to be a third basket here, on the
    // reading that Art. 27(1)(c) re-sourcing needs its own limitation. It does not,
    // for THIS taxpayer: Reg. §1.904-4(k)(1)(iv)(A) disapplies §904(d)(6) and
    // ¶(k)(1) entirely for relief *"solely applicable to U.S. citizens who are
    // residents of the other Contracting State"*, which is Art. 22(4)'s opening
    // clause. Re-sourced income lands in general or passive by its own character;
    // the US classifiers book it there directly.
    //
    // G4 — the vintage pools followed. `ftcPoolResourced` is folded into the general
    // pool below rather than migrated by category, because the pools record only
    // amount and vintage. A simulator has no filed return to preserve, so a
    // re-derived run is the accurate answer and the fold exists only so a SAVED
    // state carrying a resourced balance does not silently lose it.
    // G4 option A+C: re-derive, and heal rather than migrate. A run from simStart
    // never populates these, so on a fresh run both are empty and the fold is a
    // no-op; a SAVED state written before G3 carries real balances, and folding them
    // into general (the residual §904 category) is the bounded, one-line answer.
    // Apportioning each vintage by its year's general/passive income ratio — option
    // B — buys accuracy no simulator needs, since re-running is free and exact.
    // Design 52 §4.4 — apportion the staged AU liability across the baskets HERE,
    // not at the AU settle that staged it. Reg. §1.904-6(a) allocates a foreign tax
    // to the category of the income it was imposed on, and `generalGross`/`passiveGross`
    // above are that income measured over the whole US calendar year — the same
    // figures the limitation itself runs on, so the tax and the room it is tested
    // against can no longer disagree.
    //
    // The AU settle used to do this split on 30 June, reading US-side accumulators
    // that the US settle resets on 31 December. That gave it a half-year snapshot, and
    // an empty one defaulted the whole liability into general, where it sat behind an
    // empty basket until it expired. `AuTaxSettleApplyReducer._extraStatePatches`
    // carries the measurement.
    //
    // A year with no foreign-source income in EITHER basket credits nothing whichever
    // way this lands (both fractions are zero), so the fallback only decides which pool
    // banks the vintage for later. It goes to passive: §904(d)(2)(B) passive category
    // income is interest, dividends, rents, royalties, annuities and capital gains,
    // which is what a foreign-resident taxpayer with a staged foreign liability and no
    // current basket income is overwhelmingly holding. General is the residual category
    // as a matter of statutory structure, but banking a vintage there on a technicality
    // is what produced the dead pool this replaces.
    const stagedForeignTax   = Math.max(0, state.ftcCurrentForeignTax ?? 0);
    const apportionBase      = generalGross + passiveGross;
    const stagedGeneral      = apportionBase > 0 ? stagedForeignTax * (generalGross / apportionBase) : 0;
    const stagedPassive      = stagedForeignTax - stagedGeneral;

    // The pre-split `ftcCurrent*` fields are added on top rather than replaced: a state
    // saved before the split moved carries real balances in them, and several unit
    // tests drive `computeTax` with a basket figure directly. A run from simStart never
    // populates them, so on a fresh run these terms are zero.
    const general = basket(generalGross, generalExcluded, generalCapGainAdjustment,
      stagedGeneral + (state.ftcCurrentGeneral ?? 0) + (state.ftcCurrentResourced ?? 0),
      _mergeVintagePools(state.ftcPoolGeneral ?? {}, state.ftcPoolResourced ?? {}));
    const passive = basket(passiveGross, 0, passiveCapGainAdjustment,
      stagedPassive + (state.ftcCurrentPassive ?? 0), state.ftcPoolPassive ?? {});
    const hasActivity = general.avail > 0 || passive.avail > 0
      || general.numerator > 0 || passive.numerator > 0;

    const result = {
      credit: general.credit + passive.credit,
      general, passive,
      nextPoolGeneral:   general.nextPool,
      nextPoolPassive:   passive.nextPool,
      hasActivity,
      // The two denominators of the §904 limitation. Without them a reader can see
      // `frac` and `limit` but cannot check either, since neither the ratio's
      // denominator nor the tax it scales appears anywhere else on the return
      // (design 71 §13).
      totalTaxable,
      limitationBase: grossTax,
      // #772 — the Art. 22(4) non-erosion floor the credit stopped above (0 when the
      // settle did not need to apply one).
      art22Floor: floor,
      grossIncomeAllSources,
      unrelatedDeductions,
    };
    _assertFtcInvariants(result);
    return result;
  }
}

// ─── Private helpers ──────────────────────────────────────────────────────────

/** Tolerance for the §904 invariants, in USD. Float noise only, not a fudge. */
const FTC_INVARIANT_EPSILON = 0.01;

/**
 * Sum two { [vintageCY]: USD } pools key-wise — design 83 G4.
 *
 * Only ever used to fold the deleted re-sourced pool into general. Returns a fresh
 * object; neither input is mutated, because both are live state and the journal
 * stores diffs by reference (see [[journal-diff-live-alias]]).
 */
/**
 * The Form 1116 adjustment-exception income threshold for a bracket table — the floor of
 * the `ADJUSTMENT_EXCEPTION_BRACKET_RATE` band. See that constant for why it is read off
 * the table instead of transcribed. Returns Infinity when no such band exists, which
 * makes the exception depend on the \$20,000 test alone rather than silently vanishing.
 *
 * @param {Array<[number, number]>} brackets  ascending by threshold
 */
function _adjustmentExceptionThreshold(brackets) {
  const band = (brackets ?? []).find(([, rate]) => rate >= ADJUSTMENT_EXCEPTION_BRACKET_RATE);
  return band ? band[0] : Infinity;
}

function _mergeVintagePools(a, b) {
  if (!b || Object.keys(b).length === 0) return a;
  const out = { ...a };
  for (const [vintage, amount] of Object.entries(b)) {
    out[vintage] = (out[vintage] ?? 0) + amount;
  }
  return out;
}

/**
 * True in dev/test, false in a production build — mirrors the AU_ATTRIBUTION_STRICT
 * gate in tax-settle-service.js. A broken §904 limitation is a programming error
 * being introduced right now and is worth failing on at the point of introduction;
 * a user's run should survive it.
 */
function _ftcStrict() {
  try {
    if (typeof process !== 'undefined' && process.env) {
      if (process.env.FTC_LIMITATION_STRICT === 'off') return false;
      if (process.env.FTC_LIMITATION_STRICT === 'on')  return true;
      if (process.env.NODE_ENV === 'production') return false;
    }
  } catch { /* no process (browser) */ }
  try {
    if (typeof import.meta !== 'undefined' && import.meta.env && import.meta.env.PROD) return false;
  } catch { /* import.meta.env absent */ }
  return true;
}

/**
 * IRC §469 passive activity loss limitation — design 86 G5.
 *
 * Rental activity is passive **per se** under §469(c)(2), so a net rental loss cannot
 * offset wages, interest, dividends or gains. It is *suspended* and carried forward
 * under §469(b) until the taxpayer has passive income to absorb it, or disposes of
 * the activity. Before this, the signed rental result went straight into
 * `usOrdinaryIncomeYTD` and a foreign rental loss reduced US ordinary income without
 * limit — driving it negative in a measured run.
 *
 * ─── why this also fixes the §904 partition (G5b) ────────────────────────────
 * The unlimited loss reduced `usOrdinaryIncomeYTD`, hence `grossIncomeAllSources`,
 * while the same loss inside `foreignPassiveIncomeYTD` was floored away by the
 * `Math.max(0, …)` that forms the basket gross. Total gross income therefore fell
 * BELOW the general basket's own gross, the baskets stopped partitioning income, and
 * `totalTaxable` collapsed to zero with a positive numerator still sitting on it —
 * tripping `_assertFtcInvariants`. Suspending the loss removes it from both places at
 * once, which is what restores `Σ basket gross ≤ grossIncomeAllSources`.
 *
 * ─── the §469(i) allowance is deliberately not modelled ──────────────────────
 * §469(i) lets an actively-participating individual deduct up to \$25,000 of rental
 * loss against non-passive income, but it phases out over \$100,000–\$150,000 MAGI and
 * is gone entirely above \$150,000. It also requires active participation, which a
 * foreign rental managed by an agent generally fails. Modelling it would add a
 * phase-out cliff that almost never binds for this model's taxpayers; the omission is
 * conservative (it suspends slightly more loss than a real return might).
 *
 * ─── release on disposal is likewise not modelled ────────────────────────────
 * §469(g) frees the whole suspended pool on a fully taxable disposition of the
 * activity. The engine has no activity-level disposal signal — a property sale is a
 * CGT event with no link back to the rental. So the pool is released only against
 * later passive income. That defers relief rather than destroying it, and it is the
 * one place this treatment is materially harsher than the statute; recorded here
 * rather than hidden.
 *
 * Pure — the caller persists `closing` at the settle. This runs inside a computeTax
 * that is itself re-run on counterfactual states (the FITO handoff), so it must never
 * draw down the pool it was handed.
 *
 * @param {object} state
 * @returns {{ opening: number, netPassive: number, suspended: number, released: number,
 *             closing: number, adjustment: number, foreignAdjustment: number }}
 *   `adjustment` is added to `usOrdinaryIncomeYTD`; `foreignAdjustment` is its
 *   foreign-source share, added to the passive basket's gross.
 */
/**
 * §461(l) excess business loss and the §172 net operating loss, for an individual
 * (design 134 step 4g). Sources: `sec461`, `sec172` and the Rev. Procs in docs/us-tax/.
 *
 * **§461(l).** The household's aggregate business net is `usSeEarningsYTD`: the
 * business-income rows (signed) plus any self-employed job. Wages are left out, as
 * (3)(A)'s last sentence requires. A net business loss over the year's threshold is
 * disallowed: it is added back to income this year (`excessBusinessLoss`) and joins the
 * NOL carried out (§461(l)(2)).
 *
 * **The year's NOL** (§172(c), (d)). Only a business loss makes one, and in this model that
 * is a business-income row's loss (`usQbiYTD` < 0), since a job pays no negative wage. It is
 * the part of the allowed loss that the rest of the return cannot absorb, figured with the
 * §172(d) modifications:
 * - no NOL deduction, so the carry-in is ignored ((d)(1));
 * - a capital loss counts only against capital gains, so the §1211(b) allowance is added
 *   back ((d)(2));
 * - the standard deduction counts only against nonbusiness income ((d)(4)).
 *
 * Nonbusiness income is approximated as income less gross W-2 wages and positive
 * self-employment earnings. A §402(g) deferral therefore lowers it a little, which makes
 * the NOL a little smaller, never larger.
 *
 * **The NOL deduction** (§172(a)(2)(B)). Every loss in a run arises after 2017, so the
 * deduction is the lesser of the carry-in and 80% of taxable income figured without it and
 * without §199A. It is taken above the line (Schedule 1 line 8a), so it lowers AGI and
 * everything read from AGI after it. In a year that makes a new NOL, taxable income is 0, so
 * no carry-in is used. A carryforward has no time limit ((b)(1)(A)(ii)(II)).
 *
 * The farming-loss 2-year carryback (§172(b)(1)(B)) is not here. This helper treats every
 * loss as carried forward, as the (b)(3) waiver election does.
 *
 * Pure: the settle persists `closing`.
 *
 * @returns {{ businessNet, threshold, excessBusinessLoss, allowedLoss, opening, base, deduction,
 *   arising, closing }}
 */
export function _computeBusinessLossLimits(state, { agi, stdDeduction, capitalLossAllowance, netCapitalGain, taxYear = null }, rates, filingSingle) {
  const businessNet = state?.usSeEarningsYTD ?? 0;
  const rowNet      = state?.usQbiYTD ?? 0;
  const opening     = Math.max(0, state?.usNolCarryforward ?? 0);
  const threshold   = filingSingle ? rates._eblThresholdSingle : rates._eblThresholdMfj;
  const excessBusinessLoss = Math.max(0, -businessNet - threshold);
  const gains = Math.max(0, netCapitalGain);

  // The year's NOL, from the loss left after §461(l).
  let arising = 0;
  const allowedLoss = Math.max(0, -rowNet - excessBusinessLoss);
  if (allowedLoss > 0) {
    const income = agi + excessBusinessLoss + Math.max(0, capitalLossAllowance) + gains;
    const businessIncome = Math.max(0, state?.usSsWagesYTD ?? 0) + Math.max(0, businessNet - rowNet);
    const nonbusiness = Math.max(0, income + allowedLoss - businessIncome);
    const modifiedTaxable = income - Math.min(stdDeduction, nonbusiness);
    arising = Math.min(allowedLoss, Math.max(0, -modifiedTaxable));
  }

  // The farming-loss carryback (step 4g-3). Every row is a Schedule F, so the whole NOL
  // that arises is a farming loss ((b)(1)(B)(ii)). The §461(l) part is not: (l)(2) makes it a
  // carryover only.
  const { carriedBack, refund: carrybackRefund, years: carryback } =
    _farmingLossCarryback(state, arising, taxYear);

  const base = Math.max(0, agi + excessBusinessLoss + gains - stdDeduction);
  const deduction = nolDeductionFor(opening, base);
  const closing = opening - deduction + (arising - carriedBack) + excessBusinessLoss;
  return {
    businessNet, threshold, excessBusinessLoss, allowedLoss, opening, base, deduction, arising,
    carriedBack, carrybackRefund, carryback, closing,
  };
}

/**
 * Regular income tax on ordinary taxable income with preferential gain stacked on it, at one
 * year's ordinary and capital-gain brackets (design 134 step 4g-3). What a carryback and
 * Schedule J recompute a past year with. It is the 0/15/20 layer only, so collectible and
 * §1250 gain are taxed at the capital-gain rates and no FEIE or credits are applied.
 */
export function _regularTaxOn(ordinary, gain, brackets, ltcgBrackets) {
  const o = Math.max(0, ordinary);
  const g = Math.max(0, gain);
  return _applyBrackets(o, brackets) + _applyBrackets(o + g, ltcgBrackets) - _applyBrackets(o, ltcgBrackets);
}

/** A past year's taxable income less an NOL absorbed in it: ordinary first, then gain. */
function _lessAbsorbed(row, absorbed) {
  const ordinary = Math.max(0, row.ordinary);
  return { ordinary: ordinary - Math.min(ordinary, absorbed), gain: Math.max(0, row.gain - Math.max(0, absorbed - ordinary)) };
}

/**
 * §172(b)(1)(B) farming-loss carryback (design 134 step 4g-3): the loss goes to the second
 * preceding year first, then the first ((b)(2)), each absorbing at most 80% of that year's
 * taxable income figured without NOL deductions or §199A, less the NOL deductions it already
 * took ((b)(2)(A), (C)). The refund is that year's regular tax recomputed on the lower income
 * (Form 1045).
 *
 * The past years are `state.usReturnHistory`, so a year before the run carries the loss back
 * only if Q31 gave it. With the (b)(1)(B)(iv) waiver (`usFarmingLossCarryback` false) nothing
 * is carried back.
 *
 * Approximations: the recomputation is the regular tax only. A past year's §199A deduction is
 * not refigured, though it would shrink with the income, so the refund is a little high when
 * that year had one. Nor are its credits.
 */
export function _farmingLossCarryback(state, loss, taxYear) {
  const none = { carriedBack: 0, refund: 0, years: [] };
  if (!(loss > 0) || taxYear == null || state?.usFarmingLossCarryback === false) return none;
  const history = Array.isArray(state?.usReturnHistory) ? state.usReturnHistory : [];
  return carryLossBack({
    loss, history, years: [taxYear - 2, taxYear - 1],
    refundOf: (row, absorbed) => {
      const after = _lessAbsorbed(row, absorbed);
      return _regularTaxOn(row.ordinary, row.gain, row.brackets, row.ltcgBrackets)
        - _regularTaxOn(after.ordinary, after.gain, row.brackets, row.ltcgBrackets);
    },
  });
}

/**
 * §1301 farm income averaging, Schedule J (design 134 step 4g-3). Opt-in
 * (`usFarmIncomeAveraging`). Sources: `sec1301` and the Schedule J instructions on disk.
 *
 * Part of this year's taxable income from farming, the elected farm income (EFI), is taxed at
 * the three base years' rates: a third added to each base year's taxable income, at that
 * year's brackets for that year's filing status. The rest is taxed this year.
 *
 * - **EFI.** The rows' Schedule F net, less the farm's share of the self-employment-tax
 *   deduction, less any excess business loss (which the instructions say is not used), capped
 *   at taxable income.
 * - **Choosing it.** The taxpayer elects whatever amount gives the least tax. The total is
 *   piecewise linear in EFI, so the least is at a bracket edge or an end, and those are all
 *   tried.
 * - **Base years.** These are `state.usReturnHistory`, each as previously adjusted by an
 *   earlier election or carryback, which the settle records. A base year below zero is
 *   floored at 0, where the instructions' worksheet can allow a negative amount, so the model
 *   errs toward less benefit. With a base year missing (before the run, with no Q31 entry)
 *   there is no election.
 *
 * Only the ordinary part of EFI is averaged: the rows carry no farm capital gain. Not for
 * AMT, which the election does not apply to.
 *
 * @returns {{ elected: boolean, electedFarmIncome, reduction, baseYears, unavailable? }}
 */
export function _computeFarmIncomeAveraging(state, { taxYear, ordinary, gain, seAdjustment = 0, excessBusinessLoss = 0, brackets, ltcgBrackets }) {
  const none = { elected: false, electedFarmIncome: 0, reduction: 0, baseYears: [] };
  if (state?.usFarmIncomeAveraging !== true || taxYear == null) return none;
  const farm = (state?.usQbiYTD ?? 0) - seAdjustment - excessBusinessLoss;
  const maxEfi = Math.min(Math.max(0, farm), Math.max(0, ordinary));
  if (!(maxEfi > 0)) return none;
  const history = Array.isArray(state?.usReturnHistory) ? state.usReturnHistory : [];
  const base = [taxYear - 3, taxYear - 2, taxYear - 1].map(y => history.find(r => r?.year === y));
  if (base.some(r => !r || !Array.isArray(r.brackets))) {
    return { ...none, unavailable: `base years ${[taxYear - 3, taxYear - 2, taxYear - 1].filter((y, i) => !base[i]).join(', ')} not on record` };
  }
  const jBase = (r) => Math.max(0, r.jBase ?? r.ordinary);
  const total = (e) => _regularTaxOn(ordinary - e, gain, brackets, ltcgBrackets)
    + base.reduce((s, r) => s + _regularTaxOn(jBase(r) + e / 3, r.gain, r.brackets, r.ltcgBrackets)
      - _regularTaxOn(jBase(r), r.gain, r.brackets, r.ltcgBrackets), 0);

  // Every EFI where one of the schedules changes rate.
  const edges = new Set([0, maxEfi]);
  const add = (e) => { if (e > 0 && e < maxEfi) edges.add(e); };
  for (const [lo] of brackets) add(ordinary - lo);
  for (const [lo] of ltcgBrackets) { add(ordinary + gain - lo); add(ordinary - lo); }
  for (const r of base) {
    for (const [lo] of r.brackets) add(3 * (lo - jBase(r)));
    for (const [lo] of r.ltcgBrackets) { add(3 * (lo - jBase(r) - r.gain)); add(3 * (lo - jBase(r))); }
  }
  const none0 = total(0);
  let best = 0, bestTax = none0;
  for (const e of [...edges].sort((a, b) => a - b)) {
    const tx = total(e);
    if (tx < bestTax - 1e-9) { best = e; bestTax = tx; }
  }
  const reduction = none0 - bestTax;
  return {
    elected: best > 0, electedFarmIncome: best, reduction: best > 0 ? reduction : 0,
    baseYears: base.map(r => ({ year: r.year, taxableIncome: jBase(r), allocated: best / 3 })),
  };
}

/**
 * IRC §199A, the qualified business income deduction (design 134 step 4e;
 * docs/us-tax/…-sec199A.txt as amended by P.L. 119-21 §70105).
 *
 * **What QBI is here.** `usQbiYTD` is the year's business-income rows (Schedule F nets),
 * signed. QBI is reduced by "the deductible part of self-employment tax" attributable to the
 * business (Form 8995 instructions 2025): the ½ SE-tax deduction × the business's share of
 * the year's SE earnings. Health insurance and retirement contributions are the other two
 * adjustments the instructions list; the model has neither for a business. A self-employed
 * JOB is not fed in: whether it is a specified service trade (§199A(d)) is a question the
 * model cannot answer, and including it would change every self-employed plan.
 *
 * **One trade or business.** All the household's rows are treated as one aggregated trade
 * (Reg. §1.199A-4 lets commonly controlled businesses elect that), so their W-2 wages and
 * UBIA (`usQbiW2WagesYTD`, `usQbiUbiaYTD`) are summed, and a loss row nets against a profitable
 * one before the 20%.
 *
 * **The steps**, in the statute's order:
 *   1. QBI = Σ rows − the SE-tax adjustment − last year's qualified business loss (§199A(c)(2)).
 *      If that is negative there is no deduction, and it carries forward (`closing`).
 *   2. 20% × QBI, limited above the threshold by the greater of 50% of W-2 wages or 25% of
 *      W-2 wages + 2.5% of UBIA (§199A(b)(2)); phased in linearly across the range
 *      (§199A(b)(3)(B)). With no wages or UBIA, the deduction phases out to 0 across the range.
 *   3. The lesser of that and 20% × (taxable income − net capital gain) (§199A(a)), taxable
 *      income figured without this deduction (§199A(e)(1)).
 *   4. From 2026, at least the minimum deduction (§199A(i)) when active QBI is at least its
 *      floor. An operator materially participates, so a farm row is active.
 *
 * Pure, like the other limitation helpers: the FITO counterfactual re-runs computeTax, so
 * the settle persists `closing` rather than this drawing a pool down.
 *
 * @returns {{ qbiIncome, seAdjustment, opening, qbi, w2Wages, ubia, taxableIncome, threshold,
 *   phaseIn, twentyPercent, wageLimit, component, incomeCap, minimum, deduction, closing }}
 */
export function _computeQbiDeduction(state, { agi, stdDeduction, seDeduction, usSeEarningsYTD, netCapitalGain }, rates, filingSingle) {
  const qbiIncome = state?.usQbiYTD ?? 0;
  const jobIncome  = Math.max(0, state?.usQbiJobYTD  ?? 0);
  const sstbIncome = Math.max(0, state?.usQbiSstbYTD ?? 0);
  const opening   = Math.max(0, state?.usQbiLossCarryforward ?? 0);
  const w2Wages   = Math.max(0, state?.usQbiW2WagesYTD ?? 0);
  const ubia      = Math.max(0, state?.usQbiUbiaYTD ?? 0);
  const threshold = filingSingle ? rates._qbiThresholdSingle : rates._qbiThresholdMfj;
  const phaseIn   = filingSingle ? rates._qbiPhaseInSingle   : rates._qbiPhaseInMfj;
  const gains     = Math.max(0, netCapitalGain);
  const taxableIncome = Math.max(0, agi + gains - stdDeduction);
  // §199A(d)(3)(B): 100% reduced by (taxable income − threshold) / the phase-in range.
  const applicablePercentage = Math.min(1, Math.max(0, 1 - (taxableIncome - threshold) / phaseIn));
  const zero = {
    qbiIncome, jobIncome, sstbIncome, seAdjustment: 0, jobSeAdjustment: 0, sstbSeAdjustment: 0,
    opening, qbi: 0, w2Wages, ubia, taxableIncome: 0, threshold: 0, phaseIn: 0,
    applicablePercentage: 1, sstbQbi: 0, twentyPercent: 0, wageLimit: 0, component: 0,
    incomeCap: 0, minimum: false, deduction: 0, closing: 0,
  };
  if (qbiIncome === 0 && jobIncome === 0 && sstbIncome === 0 && opening === 0) return zero;

  // The deductible part of SE tax, by each business's share of the year's SE earnings.
  // Normalised only when the shares exceed the whole (a loss row lowers the denominator).
  let shareRows = qbiIncome > 0 && usSeEarningsYTD > 0 ? qbiIncome / usSeEarningsYTD : 0;
  let shareJob  = jobIncome  > 0 && usSeEarningsYTD > 0 ? jobIncome  / usSeEarningsYTD : 0;
  let shareSstb = sstbIncome > 0 && usSeEarningsYTD > 0 ? sstbIncome / usSeEarningsYTD : 0;
  const shareSum = shareRows + shareJob + shareSstb;
  if (shareSum > 1) { shareRows /= shareSum; shareJob /= shareSum; shareSstb /= shareSum; }
  const seAdjustment     = seDeduction * shareRows;
  const jobSeAdjustment  = seDeduction * shareJob;
  const sstbSeAdjustment = seDeduction * shareSstb;

  // Schedule A first: only the applicable percentage of an SSTB's items counts.
  const rows = qbiIncome - seAdjustment;
  const job  = jobIncome - jobSeAdjustment;
  const sstbQbi = applicablePercentage * (sstbIncome - sstbSeAdjustment);

  // Schedule C: a qualified business loss (this year's loss row plus the carryforward) is
  // apportioned among the businesses with positive QBI in proportion to their QBI.
  const losses   = Math.max(0, -rows) + opening;
  const positive = [rows, job, sstbQbi].map(q => Math.max(0, q));
  const posSum   = positive[0] + positive[1] + positive[2];
  const qbi = posSum - losses;
  const common = {
    qbiIncome, jobIncome, sstbIncome, seAdjustment, jobSeAdjustment, sstbSeAdjustment, opening,
    w2Wages, ubia, taxableIncome, threshold, phaseIn, applicablePercentage, sstbQbi,
  };
  if (qbi <= 0) {
    return { ...zero, ...common, qbi, taxableIncome: zero.taxableIncome, threshold: 0, phaseIn: 0,
      closing: -qbi };
  }
  const netted = positive.filter(q => q > 0).length === 1
    ? positive.map(q => (q > 0 ? q - losses : 0))     // one business: exact, no apportioning
    : positive.map(q => q - losses * q / posSum);
  const [rowsNet, jobNet, sstbNet] = netted;

  // Each business's 20%, limited by its own W-2 wages and UBIA above the threshold. The rows
  // are one aggregated trade with their wages; a job has none, and an SSTB cannot be
  // aggregated with anything (Form 8995-A Schedule B, requirement 2).
  const limited = (q, wageLimit) => {
    const twenty = 0.20 * q;
    if (taxableIncome <= threshold || wageLimit >= twenty) return twenty;
    if (taxableIncome >= threshold + phaseIn) return wageLimit;
    return twenty - (twenty - wageLimit) * (taxableIncome - threshold) / phaseIn;
  };
  const wageLimit = Math.max(0.50 * w2Wages, 0.25 * w2Wages + 0.025 * ubia);
  const twentyPercent = 0.20 * qbi;
  const component = limited(rowsNet, wageLimit)
    + (jobNet  > 0 ? limited(jobNet, 0)  : 0)
    + (sstbNet > 0 ? limited(sstbNet, 0) : 0);

  const incomeCap = 0.20 * Math.max(0, taxableIncome - gains);
  let deduction = Math.min(component, incomeCap);
  const minimum = rates._qbiMinDeduction > 0 && qbi >= rates._qbiMinActiveQbi && deduction < rates._qbiMinDeduction;
  if (minimum) deduction = rates._qbiMinDeduction;
  return {
    ...common, qbi, twentyPercent, wageLimit, component, incomeCap, minimum, deduction, closing: 0,
  };
}

/**
 * IRC §163(d) investment interest limitation — design 86 G3 error 1.
 *
 * Interest on money borrowed to buy income-producing property that is NOT a rental is
 * deductible only up to the year's **net investment income**; the disallowed excess is
 * treated as investment interest paid in the following year (§163(d)(2)) and so carries
 * forward indefinitely. Before this, a standalone `LoanAccount` accrued interest and
 * produced no deduction at all, which is why §10.2 recorded "an arm that borrows
 * against something other than the rental and invests the proceeds is not modellable".
 *
 * ─── this is NOT the §469 pool, and must never become it ─────────────────────
 * Both limitations suspend a deduction and release it later, which is exactly what
 * makes the shortcut tempting. They are not interchangeable: §469 releases against
 * later *passive* income and frees the whole pool on disposal of the activity;
 * §163(d) releases against later *investment* income and has no disposal event at
 * all. Routing investment interest through the passive pool would suspend it behind
 * rental profits it has nothing to do with.
 *
 * ─── the deduction is taken above the line, which the real return does not ───
 * §163(d) interest is an itemized deduction (Schedule A, line 9). This model has no
 * itemized-deduction machinery — every taxpayer takes the standard deduction — so the
 * allowed amount enters AGI directly, the same shortcut `usSection988LossYTD` takes.
 * It therefore relieves tax for a taxpayer who in reality would not itemize, and
 * over-relieves by the standard deduction's shadow for one who would. Stated here
 * rather than buried: it is the largest single approximation in this channel.
 *
 * Pure — the caller persists `closing` at the settle. `computeTax` is re-run on
 * counterfactual states (the FITO handoff), so this must never draw down the pool it
 * was handed.
 *
 * @param {object} state
 * @returns {{ opening: number, expense: number, nii: number, allowed: number, closing: number }}
 *   `allowed` is the deduction for the year (USD); `closing` is the new pool.
 */
export function _computeInvestmentInterestLimitation(state) {
  const opening = Math.max(0, state?.usInvestmentInterestCarryforward ?? 0);
  const expense = Math.max(0, state?.usInvestmentInterestYTD ?? 0);

  // §163(d)(4)(A) net investment income = investment income − investment expenses.
  // This model's `usNetInvestmentIncomeYTD` is the §1411 pool: interest, dividends,
  // coupons AND net rents. Rents must come out — §163(d)(4)(D) excludes income from a
  // passive activity, and rental activity is passive per se (§469(c)(2)), which is the
  // same classification G5 already relies on. Subtracting the passive result (floored,
  // because a passive LOSS never enlarges investment income) is exactly that carve-out
  // expressed against the accumulators we have.
  //
  // Net capital gain and qualified dividends are deliberately NOT included. §163(d)(4)
  // (B)(iii) lets a taxpayer ELECT to treat them as investment income, at the price of
  // giving up the preferential rate on the elected amount. The election is a real
  // planning lever, but modelling it means modelling the trade-off, and defaulting it
  // ON would silently overstate the deduction in every gain year. Not electing is the
  // statutory default and the conservative one.
  const nii = Math.max(0, (state?.usNetInvestmentIncomeYTD ?? 0)
                        - Math.max(0, state?.usPassiveActivityIncomeYTD ?? 0));

  const available = opening + expense;
  const allowed   = Math.min(available, nii);
  const closing   = available - allowed;
  return { opening, expense, nii, allowed, closing };
}

/**
 * IRC §1211(b) — the annual allowance against ordinary income. \$3,000, or \$1,500 for
 * a married individual filing separately.
 *
 * **Not inflation-indexed, and that is not an oversight in this model.** The figure has
 * stood at \$3,000 since 1978; the amendment history in
 * `docs/us-tax/USCODE-2024-…-sec1211.txt` ends in 1986. It must therefore be excluded
 * from the bracket-inflation wrapper — over a 44-year horizon its real value decays to
 * near-nothing, which is the correct behaviour and the whole reason the relief matters
 * less each year. Inflating it would invent relief Congress has not granted.
 *
 * The \$1,500 for "a married individual filing a separate return" is
 * `MFS_ORDINARY_CAPITAL_LOSS_CAP` (design 146).
 */
export const ORDINARY_CAPITAL_LOSS_CAP = 3_000;
/** §1211(b)(1): "(\$1,500 in the case of a married individual filing a separate return)". */
export const MFS_ORDINARY_CAPITAL_LOSS_CAP = 1_500;

/**
 * IRC §1211(b) + §1212(b) — capital-loss netting, the ordinary-income allowance, and the
 * two carryforward pools (design 90 §4).
 *
 * Pure, and for the same reason its two siblings below are: `computeTax` is re-run on the
 * US-source-removed counterfactual that sizes the FITO limit (design 52 §4.5, design 83
 * G8), so this must never draw down the pools it was handed. It REPORTS `closingShort` /
 * `closingLong` and `UsTaxSettleApplyReducer._extraStatePatches` owns the write-back, on
 * the real pass only.
 *
 * ## Netting order, and why the groups are walked highest-rate-first
 *
 * §1222(5)–(8) nets within each character, then §1211(b) allows the excess against
 * ordinary income. Where the model has more than one long-term rate group — collectibles
 * at 28% (§1(h)(4)), unrecaptured §1250 at its 25% ceiling (§1(h)(1)(D)), and the
 * 0/15/20 layer — a loss is applied to the HIGHEST-taxed group first. That is the §1(h)
 * netting rule, and it is also the only ordering that does not silently under-value a
 * loss: spending it against the 0/15/20 layer while 28% gain stands would waste up to
 * 13 points of relief.
 *
 * ## What is deliberately not modelled
 *
 * - **§1091 wash sales.** Design 90 §11. Nothing here re-tests a substitute purchase, so
 *   a harvested loss is always allowed. This over-values harvesting and is the single
 *   most important thing to fix before the harvest lever is tuned.
 * - **§1212(b)(2)'s "adjusted taxable income" limit.** The allowance is capped at the
 *   lesser of \$3,000 and the loss, but §1212(b)(2)(B) further limits how much counts as
 *   absorbed when taxable income is itself negative. Ignoring it means a household with
 *   no income to shelter still burns \$3,000 of pool. Conservative in the wrong
 *   direction, but only by up to \$3,000 in a year that by construction pays no tax.
 *
 * @param {object} state
 * @returns {{ openingShort:number, openingLong:number, shortTermGain:number,
 *   longTermGain:number, collectibleGain:number, unrecaptured1250Gain:number,
 *   allowance:number, closingShort:number, closingLong:number, netLoss:number }}
 *   The four `*Gain` figures are post-netting and floored at zero — what the rate
 *   schedules should tax. `allowance` is the §1211(b) ordinary deduction.
 */
export function _computeCapitalLossLimitation(state) {
  const openingShort = Math.max(0, state?.usShortTermCapitalLossCarryforward ?? 0);
  const openingLong  = Math.max(0, state?.usLongTermCapitalLossCarryforward  ?? 0);

  const rawShort       = state?.usShortTermCapitalGainsYTD ?? 0;
  const rawLong        = state?.usCapitalGainsYTD          ?? 0;
  const rawCollectible = state?.usCollectibleGainsYTD      ?? 0;

  // The long-term rate groups, highest rate first. §1250 gain is structurally
  // non-negative (depreciation already taken cannot be un-taken), so it never
  // contributes to the loss side.
  let coll28 = Math.max(0, rawCollectible);
  let g25    = Math.max(0, state?.usUnrecaptured1250GainYTD ?? 0);
  let g20    = Math.max(0, rawLong);

  // Long-term losses from every source: this year's 0/15/20 loss, this year's
  // collectible loss (a collectible loss is an ordinary capital loss — the 28% rate
  // attaches to net collectible GAIN only), and the pool §1212(b)(1)(B) carried in.
  let ltLoss = Math.max(0, -rawLong) + Math.max(0, -rawCollectible) + openingLong;
  let stGain = Math.max(0, rawShort);
  let stLoss = Math.max(0, -rawShort) + openingShort;

  /** Spend `loss` against `gain`; returns the pair after absorption. */
  const absorb = (loss, gain) => {
    const used = Math.min(loss, gain);
    return [loss - used, gain - used];
  };

  // §1222: within character first. A long-term loss walks the long groups
  // highest-rate-first; a short-term loss meets short-term gain.
  [ltLoss, coll28] = absorb(ltLoss, coll28);
  [ltLoss, g25]    = absorb(ltLoss, g25);
  [ltLoss, g20]    = absorb(ltLoss, g20);
  [stLoss, stGain] = absorb(stLoss, stGain);

  // §1211(b): then across character, in the same highest-rate-first order.
  [stLoss, coll28] = absorb(stLoss, coll28);
  [stLoss, g25]    = absorb(stLoss, g25);
  [stLoss, g20]    = absorb(stLoss, g20);
  [ltLoss, stGain] = absorb(ltLoss, stGain);

  // What survives on both sides is the net capital loss for the year.
  const netLoss   = stLoss + ltLoss;
  const cap       = usFilingStatusOf(state) === US_FILING_STATUS.MFS
    ? MFS_ORDINARY_CAPITAL_LOSS_CAP : ORDINARY_CAPITAL_LOSS_CAP;
  const allowance = Math.min(cap, netLoss);

  // §1212(b)(2): the amount allowed under §1211(b) is "treated as a short-term capital
  // gain" when sizing the carryover, so it consumes the SHORT-term loss first. That
  // ordering is worth money in the taxpayer's favour and is easy to get backwards:
  // short-term loss is the more valuable pool (it can shelter ordinary-rate gain), so
  // spending the cheap \$3,000 allowance on it first is exactly wrong intuitively and
  // exactly right statutorily.
  let remaining = allowance;
  const fromShort = Math.min(stLoss, remaining); remaining -= fromShort;
  const fromLong  = Math.min(ltLoss, remaining);

  return {
    openingShort, openingLong,
    shortTermGain:        +stGain.toFixed(2),
    longTermGain:         +g20.toFixed(2),
    collectibleGain:      +coll28.toFixed(2),
    unrecaptured1250Gain: +g25.toFixed(2),
    allowance:            +allowance.toFixed(2),
    closingShort:         +(stLoss - fromShort).toFixed(2),
    closingLong:          +(ltLoss - fromLong).toFixed(2),
    netLoss:              +netLoss.toFixed(2),
  };
}

/**
 * The **U.S. capital loss adjustment** — IRS Pub 514 (2025) p.28, *Adjustments to Foreign
 * Source Capital Gains and Losses* (design 90 §4.5).
 *
 * A capital loss reduces total gross income through `_computeCapitalLossLimitation`, which
 * nets it against the year's gains and can draw down a §1212(b) carryforward besides. The
 * §904 basket accumulators are built during the year and know nothing about either. Without
 * this, the baskets keep the gross gain while `grossIncomeAllSources` keeps the net one, and
 * the partition breaks by exactly the absorbed loss — which is the failure design 83 §12.1
 * has now recorded three times, after rent (G9) and the §469 suspended loss (design 86 G5b).
 *
 * The publication's mechanic, verbatim in structure:
 *
 *   foreign source capital gain = foreign-source capital gains − foreign-source capital losses
 *   worldwide capital gain      = worldwide gains − worldwide losses, floored at zero
 *   U.S. capital loss adjustment = foreign source capital gain − worldwide capital gain
 *
 * then *"apportion the U.S. capital loss adjustment among your separate categories that have
 * a net capital gain … **pro rata based on the amount of net capital gain in each separate
 * category**"*. Note what that settles: losses net WITHIN a category first — which the signed
 * per-basket accumulators do for free — and only the residue apportions across categories,
 * weighted by each category's NET capital gain rather than by its total income. Weighting by
 * total income is the obvious wrong answer and would move relief between baskets.
 *
 * **This makes `Σ basket gross ≤ grossIncomeAllSources` hold by construction**, because the
 * capital component of the baskets is capped at exactly the capital component of gross
 * income. The ordinary components already partitioned it.
 *
 * ## Why the carryforward's own source is not traced
 *
 * §1212(b) treats a carryover as a capital loss *of the succeeding year*, so it lands inside
 * `worldwideCapGain` above and enlarges the adjustment. It is NOT separately assigned to the
 * basket it arose in. That is the publication's own treatment — its adjustment is computed
 * from the year's net figures and never asks where a carryover came from — and the two
 * readings coincide whenever the gains are all foreign-source, which is the case §865(a)
 * produces for a US citizen resident abroad. They diverge only when a US-source capital gain
 * and a foreign-source carryover meet in one year; design 90 §4.5 records that as accepted.
 *
 * @param {object} state
 * @param {{shortTermGain:number, longTermGain:number, collectibleGain:number,
 *          unrecaptured1250Gain:number}} capLoss  the post-netting figures from
 *          {@link _computeCapitalLossLimitation} — i.e. the "worldwide capital gain".
 * @returns {{general:number, passive:number, adjustment:number,
 *            foreignSourceCapGain:number, worldwideCapGain:number}} amounts to SUBTRACT
 *          from each basket's gross, in USD.
 */
export function _computeCapitalLossBasketAdjustment(state, capLoss) {
  // Net capital gain per separate category. Signed accumulators, so a foreign-source loss
  // has already reduced its own basket; the floor is Pub 514's "categories that have a net
  // capital gain", which are the only ones the adjustment is apportioned among.
  const general = Math.max(0, (state?.foreignGeneralCapGainsYTD ?? 0)
                            + (state?.usSourceGeneralCapGainsUsdYTD ?? 0));
  const passive = Math.max(0, (state?.foreignPassiveCapGainsYTD ?? 0)
                            + (state?.usSourcePassiveCapGainsUsdYTD ?? 0));

  const foreignSourceCapGain = general + passive;
  const worldwideCapGain = Math.max(0, (capLoss?.shortTermGain ?? 0) + (capLoss?.longTermGain ?? 0)
                                     + (capLoss?.collectibleGain ?? 0) + (capLoss?.unrecaptured1250Gain ?? 0));
  const adjustment = Math.max(0, foreignSourceCapGain - worldwideCapGain);

  if (!(adjustment > 0) || !(foreignSourceCapGain > 0)) {
    return { general: 0, passive: 0, adjustment: 0, foreignSourceCapGain, worldwideCapGain,
             netGeneral: general, netPassive: passive };
  }

  const general904 = adjustment * (general / foreignSourceCapGain);
  const passive904 = adjustment * (passive / foreignSourceCapGain);
  return {
    general: general904,
    passive: passive904,
    adjustment, foreignSourceCapGain, worldwideCapGain,
    // Each basket's net capital gain AFTER the adjustment — Pub 514's "resulting
    // \$250 / \$500 on line 1a". This is §904(b)(3)(A)'s "foreign source capital gain
    // net income", the base the §904(b)(2)(B) rate differential then scales; the
    // publication is explicit that the two run in that order.
    netGeneral: general - general904,
    netPassive: passive - passive904,
  };
}

/**
 * The **capital gain rate differential adjustment** — IRC §904(b)(2)(B) and §904(b)(3)(E),
 * as implemented by IRS Pub 514 (2025) pp.30–32 and the Form 1116 *Worksheet for Line 18*
 * (design 90 §4.5, step 9).
 *
 * Preferential-rate income does not deserve full-rate limitation room. A dollar of
 * long-term gain taxed at 15% generates 15/37 of the US tax that a dollar of ordinary
 * income does, so §904(b)(2)(B) includes it in the §904 fraction at 15/37 of face — on
 * BOTH sides of that fraction. Clause (i) does the foreign numerator, clause (ii) "the
 * entire taxable income", i.e. the denominator. Adjusting one without the other is worse
 * than adjusting neither.
 *
 * **§904(b)(3)(E), verbatim** — the rate differential portion is the same proportion of
 * the amount as *"the excess of (I) the highest rate of tax set forth in subsection (a),
 * (b), (c), (d), or (e) of section 1 (whichever applies), over (II) the alternative rate
 * of tax determined under section 1(h), bears to (ii) that rate referred to in subclause
 * (I)"* — i.e. `portion = amount × (topRate − altRate) ÷ topRate`, so the amount that
 * survives is `amount × altRate ÷ topRate`. Pub 514's published factors are that formula
 * at a 37% top rate: 15/37 = 0.4054, 20/37 = 0.5405, 25/37 = 0.6757, 28/37 = 0.7568, and
 * the line-18 worksheet uses the exact complements (0.5946, 0.4595, 0.3243, 0.2432).
 * They are derived here rather than transcribed so a rate module with a different top
 * bracket — or the bracket-inflation wrapper — cannot silently keep 2025's arithmetic.
 *
 * ## The rate groups, and where each one comes from
 *
 * Pub 514 Table 4 lists six. All six are already computed by the time this runs, which is
 * why step 9 needs no new state at all:
 *
 * | group | source |
 * |---|---|
 * | 0% / 15% / 20% | the per-band split of `applyBracketsDetailed(ltcgFloor + cg)` less its base |
 * | 25% | `capLoss.unrecaptured1250Gain` (§1(h)(1)(D)) |
 * | 28% | `capLoss.collectibleGain` (§1(h)(4)) |
 * | short-term | `capLoss.shortTermGain` — taxed at ordinary rates, so its factor is 1 |
 *
 * The 25% group uses the statutory 25% ceiling, not the bracket differential `computeTax`
 * actually charges. §904(b)(3)(E)(i)(II) says "the alternative rate of tax determined
 * under section 1(h)", and for §1(h)(1)(D) that rate is 25%; a household whose marginal
 * rate puts the real charge below the ceiling still uses the group's rate, which is what
 * Pub 514's flat 0.6757 encodes.
 *
 * ## Why one blended factor, and when that is exact
 *
 * Pub 514 Step 2 apportions per separate category *per rate group*. This model knows the
 * rate-group split only at the worldwide level, and structurally cannot know it per
 * basket: the 0/15/20 split depends on where the year's gain stacks at year end, which is
 * not knowable at the moment a disposal books to a basket. So the worldwide *included
 * fraction* is applied to each basket's net capital gain.
 *
 * **That is exact whenever a single basket holds all the capital gain**, which is this
 * model's structural situation — design 90 §4.5 records that `foreignGeneralCapGainsYTD`
 * is zero at every disposal classifier, and every disposal books to passive. It diverges
 * only when two baskets hold gains with genuinely different rate-group mixes (a foreign
 * 25% property gain meeting a US-source 20% gain in one year). Recorded as accepted, in
 * the same terms as the carryforward-source question one function above.
 *
 * ## The adjustment exception
 *
 * The Form 1116 instructions let a taxpayer elect not to adjust at all when taxable
 * ordinary income is under the 32%-bracket floor AND foreign source net capital gain is
 * under \$20,000. Not adjusting always yields a larger fraction, so the election is taken
 * whenever it is available — which is what any preparer does, and what keeps a year
 * carrying a trivial gain bit-identical to one carrying none.
 *
 * @param {object} args
 * @param {Array<{rate:number, income:number}>} args.ltcgBands  per-band 0/15/20 split
 * @param {number} args.collectibleGain        28% rate group
 * @param {number} args.unrecaptured1250Gain   25% rate group
 * @param {number} args.shortTermGain          short-term rate group (factor 1)
 * @param {number} args.topOrdinaryRate        §1(a)–(e) highest rate
 * @param {number} args.netGeneral             general-basket net capital gain, post-§904(b)(3)(A)
 * @param {number} args.netPassive             passive-basket net capital gain, post-§904(b)(3)(A)
 * @param {number} args.taxableOrdinary        QDCGT worksheet line 5 analogue
 * @param {number} args.exceptionThreshold     the 32%-bracket floor for this filing status
 * @returns {{ worldwide:number, general:number, passive:number, includedFraction:number,
 *   worldwideCapGain:number, adjustedCapGain:number, exceptionApplied:boolean }}
 *   `worldwide` is subtracted from the §904 denominator; `general`/`passive` from their
 *   own Form 1116 line 7. All non-negative.
 */
export function _computeRateDifferentialAdjustment({
  ltcgBands = [], collectibleGain = 0, unrecaptured1250Gain = 0, shortTermGain = 0,
  topOrdinaryRate = 0, netGeneral = 0, netPassive = 0,
  taxableOrdinary = 0, exceptionThreshold = Infinity,
}) {
  const groups = [
    ...ltcgBands.map(b => ({ rate: b.rate, amount: b.income })),
    { rate: UNRECAPTURED_1250_MAX_RATE, amount: unrecaptured1250Gain },
    { rate: COLLECTIBLES_RATE,          amount: collectibleGain },
    // Short-term gain is taxed at ordinary rates, so its alternative rate IS the top
    // rate and its factor is 1. It is carried explicitly rather than dropped: it belongs
    // in the blend's denominator, or a basket holding short-term gain would be scaled by
    // a factor derived only from the long-term groups.
    { rate: topOrdinaryRate,            amount: shortTermGain },
  ].filter(g => g.amount > 0);

  const worldwideCapGain = groups.reduce((s, g) => s + g.amount, 0);
  const foreignNetCapGain = Math.max(0, netGeneral) + Math.max(0, netPassive);

  const exceptionApplied = taxableOrdinary <= exceptionThreshold
                        && foreignNetCapGain < RATE_DIFFERENTIAL_EXCEPTION_CAP;

  const inert = {
    worldwide: 0, general: 0, passive: 0, includedFraction: 1,
    worldwideCapGain, adjustedCapGain: worldwideCapGain, exceptionApplied,
  };
  if (exceptionApplied || !(worldwideCapGain > 0) || !(topOrdinaryRate > 0)) return inert;

  const adjustedCapGain = groups.reduce(
    (s, g) => s + g.amount * Math.min(1, g.rate / topOrdinaryRate), 0);
  const includedFraction = adjustedCapGain / worldwideCapGain;
  const removed = 1 - includedFraction;

  return {
    // §904(b)(2)(B)(ii) — off the denominator, at full worldwide scope.
    worldwide: worldwideCapGain * removed,
    // §904(b)(2)(B)(i) — off each basket's own line 7. Σ of these can never exceed
    // `worldwide`, because §904(b)(3)(A) already capped Σ basket gain at the worldwide
    // figure (that is what `_computeCapitalLossBasketAdjustment` enforces), so the
    // denominator always falls by at least as much as the numerators do and the design
    // 83 partition invariant survives this adjustment by construction.
    general: Math.max(0, netGeneral) * removed,
    passive: Math.max(0, netPassive) * removed,
    includedFraction, worldwideCapGain, adjustedCapGain, exceptionApplied,
  };
}

export function _computePassiveLossLimitation(state) {
  const opening    = Math.max(0, state?.usPassiveLossCarryforward ?? 0);
  const netPassive = state?.usPassiveActivityIncomeYTD ?? 0;
  const foreignNet = state?.usForeignPassiveActivityIncomeYTD ?? 0;

  // A loss year suspends the whole net loss; a profit year releases as much of the
  // pool as it can absorb. The two are mutually exclusive by construction.
  const suspended = Math.max(0, -netPassive);
  const released  = Math.min(opening, Math.max(0, netPassive));
  const closing   = opening + suspended - released;

  // `adjustment` ADDS BACK the suspended loss (raising income) and SUBTRACTS the
  // released loss (lowering it), so income moves in the opposite direction to the pool.
  const adjustment = suspended - released;

  // The share of the adjustment that belongs to the foreign passive basket. A loss
  // year apportions by the foreign share of the loss; a release apportions by the
  // foreign share of the income absorbing it. Both fall back to 1 when the split is
  // unavailable — every rental in the cross-border scenarios this serves is foreign,
  // so over-attributing to the foreign basket is the safe default: it keeps the
  // basket gross from exceeding total gross income, which is the invariant at stake.
  const share = (part, whole) => (Math.abs(whole) > 1e-9 ? Math.min(1, Math.max(0, part / whole)) : 1);
  const foreignAdjustment = netPassive < 0
    ? suspended * share(Math.max(0, -foreignNet), suspended)
    : -released * share(Math.max(0, foreignNet), Math.max(0, netPassive));

  return { opening, netPassive, suspended, released, closing, adjustment, foreignAdjustment };
}

/**
 * The §904 invariants — design 83 §8. None of these were asserted before, and
 * `npm run crossfoot` cannot see them: it only checks worksheet lines carrying a
 * `drillReport` link, and no §904 line has one. A limitation fraction of 5.157 sat
 * in a shipped export for weeks because nothing here was checked.
 *
 * 1. the baskets' gross income partitions gross income from all sources;
 * 2. total credit ≤ the limitation base.
 *
 * (1) is the one the message has always named, and the only one that constrains the
 * CLASSIFIER: a basket accumulator is a subset-TAG of gross income, so a classifier
 * that double-counts, or that routes income to a basket without adding it to the US
 * totals, breaks it at the moment it is introduced.
 *
 * (2) is Form 1116 **line 33**, "Enter the smaller of line 20 or line 32". It is
 * enforced by construction in `basket()` — `headroom` starts at `grossTax` and each
 * basket's `limit` is capped by what is left of it — so this asserts a property the
 * code already guarantees rather than one it hopes for. Kept because it is the check
 * that would actually catch an over-credit.
 *
 * ─── two checks that used to live here and were NOT invariants (design 83 §22) ───
 *
 * `Σ numerators ≤ totalTaxable` and `Σ fractions ≤ 1` were both asserted, on the
 * strength of the identity `totalTaxable = grossIncomeAllSources − unrelatedDeductions
 * − FEIE`. That identity is real, but it describes the denominator BEFORE
 * §904(b)(2)(B)(ii), and the denominator this function receives is
 * `… − rateDiff.worldwide`. Nothing removes that quantity from the numerators.
 *
 * The two provisions have different SCOPES, and that is the whole of it. (B)(ii)
 * removes the rate-differential portion of net capital gain from **worldwide** taxable
 * income — including gain that is US-source and therefore in no basket at all. (B)(i)
 * removes it **per basket**, from that basket's own foreign gain. A taxpayer whose
 * worldwide income is dominated by DOMESTIC capital gain while the foreign baskets
 * hold ORDINARY income (rent, interest, dividends) therefore has a denominator that
 * collapses while the numerators barely move. Measured on the reference plan: a
 * denominator of 99,360.90 reduced to 4,516.70 against basket numerators summing to
 * 19,016.25 — Σ fractions 1.23, on more than half of a 30-path MC sweep.
 *
 * **The IRS anticipates exactly this.** The Worksheet for Line 18 ends "if the result
 * is zero or less, enter -0-"; line 19's instruction is "If line 17 is more than
 * line 18, enter '1'"; and the line 33 instruction carries the note:
 *
 *     "Generally, line 32 will exceed line 20 only if you have U.S. capital gains or
 *      qualified dividends that are subject to the capital gain rate differential
 *      (figured in the Worksheet for Line 18)."
 *
 * — which is this taxpayer, named. The form's answer is the per-basket clamp at 1
 * plus the overall cap at line 33, both of which this code implements. So a fraction
 * sum above 1 is a lawful outcome, not a defect, and asserting against it turned a
 * correct computation into an unrecoverable mid-run throw.
 *
 * An earlier pass found the same asymmetry and relaxed only the PER-BASKET form of
 * the check, on the reading that it mattered only when the denominator collapsed to
 * zero — a no-taxable-income year with no credit at stake. It does not need to reach
 * zero; 4,516.70 with a live credit is enough.
 *
 * Warn-then-throw rather than a bare throw so the message names the offender; in a
 * production build it degrades to a console warning.
 */
function _assertFtcInvariants(ftc) {
  const { totalTaxable, limitationBase, general, passive } = ftc;
  const baskets = [['general', general], ['passive', passive]]
    .filter(([, b]) => b != null);

  const failures = [];
  const grossSum = baskets.reduce((s, [, b]) => s + (b.gross ?? 0), 0);
  if (grossSum > (ftc.grossIncomeAllSources ?? 0) + FTC_INVARIANT_EPSILON) {
    failures.push(`basket gross sums to ${grossSum.toFixed(2)}, which exceeds gross income `
      + `from all sources ${(ftc.grossIncomeAllSources ?? 0).toFixed(2)}`);
  }
  // Form 1116 line 33. Enforced by `headroom` in basket(), so this asserts what the
  // code already guarantees — and it is the only check here that would catch money
  // actually leaving through the wrong door.
  if (ftc.credit > limitationBase + FTC_INVARIANT_EPSILON) {
    failures.push(`credit ${ftc.credit.toFixed(2)} exceeds the limitation base `
      + `${limitationBase.toFixed(2)} (Form 1116 line 33)`);
  }
  if (failures.length === 0) return;

  const message = `§904 limitation invariant violated — ${failures.join('; ')}. `
    + `Gross income all sources ${ftc.grossIncomeAllSources?.toFixed(2)}, `
    + `unrelated deductions ${ftc.unrelatedDeductions?.toFixed(2)}, `
    + `§904 denominator ${totalTaxable?.toFixed(2)}, `
    + `basket gross ${baskets.map(([n, b]) => `${n}=${b.gross?.toFixed(2)}`).join(' ')}. `
    + 'The basket accumulators should partition gross income (design 83 §8/§22).';
  if (_ftcStrict()) throw new Error(message);
  console.warn(message);
}

/**
 * Draw `creditUsed` from a basket's foreign-tax sources and return the updated
 * vintage pool (design 52 §4.3). Order: current-year foreign tax first, then
 * carryover vintages oldest→newest. The unused remainder of the current-year tax
 * opens a new vintage keyed by the settle year; vintages older than 10 years
 * (settleYear − vintage > 10) expire. Uses a small epsilon to drop residual dust.
 *
 * @param {number} currentTax  current-year foreign tax available (USD)
 * @param {Record<string, number>} pool  existing vintages { [vintageCY]: USD }
 * @param {number} creditUsed  credit actually taken this year (≤ currentTax + Σpool)
 * @param {number} currentCY   settle calendar year (vintage key for the remainder)
 */
export function _drawDownBasket(currentTax, pool, creditUsed, currentCY) {
  const EPS = 1e-9;
  let remaining = creditUsed;

  // 1. current-year foreign tax first
  const fromCurrent = Math.min(remaining, currentTax);
  remaining -= fromCurrent;
  const currentRemainder = currentTax - fromCurrent;

  // 2. carryover vintages, oldest → newest
  const nextPool = {};
  let carryoverUsed = 0;
  for (const v of Object.keys(pool).map(Number).sort((a, b) => a - b)) {
    const avail = pool[v];
    const draw  = Math.min(remaining, avail);
    remaining     -= draw;
    carryoverUsed += draw;
    const left = avail - draw;
    if (left > EPS) nextPool[v] = left;
  }

  // 3. bank the unused current-year remainder as a new vintage
  if (currentRemainder > EPS) {
    nextPool[currentCY] = (nextPool[currentCY] ?? 0) + currentRemainder;
  }

  // 4. expire vintages older than the 10-year §904(c) window
  for (const v of Object.keys(nextPool)) {
    if (currentCY - Number(v) > 10) delete nextPool[v];
  }

  return { nextPool, currentYearUsed: fromCurrent, carryoverUsed };
}

// `_applyBrackets` / `_marginalBracketRate` used to live here as private copies,
// duplicated byte-for-byte in the AU and US-state rate modules. Design 71 §3 moved
// them to the shared `../bracket-schedule.js` — imported at the top of this file
// under the same local names — and added the per-band detail that `computeTax` now
// reports in its `brackets` field.

/**
 * §21(a)(2)'s applicable percentage for a year's AGI (design 144 phase 4). Not indexed.
 *
 * Through 2025: 35%, less 1 point for each \$2,000 or fraction of AGI over \$15,000, to 20%.
 * From 2026 (P.L. 119-21 §70405): 50%, less 1 point for each \$2,000 or fraction over \$15,000
 * down to 35%; then a further point for each \$2,000 (\$4,000 on a joint return) or fraction
 * over \$75,000 (\$150,000 joint), down to 20%.
 *
 * @param {number}  agi
 * @param {number}  taxYear
 * @param {boolean} joint  a joint return (a surviving spouse files none: "joint return" in the statute)
 * @returns {number} a fraction
 */
export function dependentCareRate(agi, taxYear, joint) {
  const steps = (over, per) => (over > 0 ? Math.ceil(over / per) : 0);
  if (taxYear <= 2025) return Math.max(20, 35 - steps(agi - 15_000, 2_000)) / 100;
  const first = Math.max(35, 50 - steps(agi - 15_000, 2_000));
  const second = joint ? steps(agi - 150_000, 4_000) : steps(agi - 75_000, 2_000);
  return Math.max(20, first - second) / 100;
}

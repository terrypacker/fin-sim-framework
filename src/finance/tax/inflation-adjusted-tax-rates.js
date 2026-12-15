/*
 * Copyright (c) 2026 Terry Packer.
 *
 * Licensed under the Apache License, Version 2.0 (the "License");
 * you may not use this file except in compliance with the License.
 * You may obtain a copy of the License at
 *
 *     http://www.apache.org/licenses/LICENSE-2.0
 */

import { UsTaxRatesBase } from './us/us-tax-rates-base.js';
import { AuTaxRatesBase } from './au/au-tax-rates-base.js';

/**
 * The statutory-amount projection series. One per group of figures that a real
 * authority indexes on its OWN schedule, because collapsing any two of them means a
 * scenario cannot express a change to one without silently making the same change to
 * the other.
 *
 *   US        — federal brackets, LTCG breakpoints, standard deduction (§1(f), C-CPI-U)
 *   US_STATE  — state brackets and deductions. States file on the US calendar year but
 *               legislate their own schedules; neither HI nor NE indexes at all.
 *   US_FICA   — the §3121(a)(1) contribution and benefit base. Moves with the SSA
 *               AVERAGE WAGE INDEX, not with prices: it has historically outrun CPI by
 *               roughly the economy's real wage growth (≈1 pp/yr since 1992).
 *   US_FEIE   — the §911 foreign earned income exclusion cap. Indexed to the same
 *               chained CPI as the brackets, but a DIFFERENT act of Congress: freezing
 *               the brackets to model bracket creep must not silently freeze the FEIE.
 *   AU        — AU resident/non-resident brackets and the Medicare levy threshold.
 */
export const BRACKET_INDEX_SERIES = Object.freeze({
  US: 'US', AU: 'AU', US_STATE: 'US_STATE', US_FICA: 'US_FICA', US_FEIE: 'US_FEIE',
});

/**
 * Default spread over the scenario's inflation for each series (design 108 param
 * descriptions carry the user-facing wording). Measured, not assumed — data and method in
 * `docs/us-tax/SOURCES.md` ("Bracket indexation spreads"):
 *
 *   US, US_FEIE  −0.0025  C-CPI-U (the §1(f)(3) index) ran 0.26 pp/yr below CPI-U over the
 *                         Sep–Aug index years 2002–2025 (0.30 pp the last ten); below it in
 *                         23 of 24 years. The model's inflation is CPI-U (FRED CPIAUCSL).
 *   US_FICA      +0.010   the SSA average wage index grew 1.01 pp/yr faster than CPI-U over
 *                         1992–2025 (§230 indexes the base to it from the 1992 AWI).
 *   US_STATE, AU  0       not CPI-indexed in law; a scenario models freezes explicitly.
 *
 * Changed from all-zero on 2026-11-11: every whole-state golden was regolded.
 */
export const DEFAULT_BRACKET_INDEX_SPREADS = Object.freeze({
  US: -0.0025, US_FEIE: -0.0025, US_FICA: 0.010, US_STATE: 0, AU: 0,
});

/**
 * How much to index a PUBLISHED rates table by: the bracket-index level now, divided
 * by the level in the table's own year.
 *
 * Two things are load-bearing here.
 *
 * **The anchor.** `bracketIndexAccumulator` is 1.0 at SIM START, so using it directly
 * indexes a published table for every year between the sim's first year and the
 * table's — indexation the authority already baked into the figures it published. For
 * the US that was coincidentally harmless (the newest table, 2026, IS the sim's usual
 * first year), but Australia registers tables out to FY2027-28 while an AU period
 * commonly starts at FY2025-26, so the statutory FY2026-27 and FY2027-28 tables were
 * being inflated on top of their own indexation — and the offset never washed out,
 * leaving every later year on a 2027 table pre-inflated by two extra years. Same class
 * of anchor bug `limitIndexAccumulator` fixes for contribution caps.
 *
 * **The series.** Projecting a table past its published horizon means ASSUMING how
 * thresholds move, and outside the US that assumption is not law — neither the AU
 * federal brackets nor Hawaii's or Nebraska's are statutorily indexed. So the rate is
 * `CPI + spread` with a per-series settable spread, not CPI itself; see
 * `InflationAdjustReducer`. A recorded history rather than `(1+r)^n` is what makes
 * this exact when the realised rate differs year to year, which it does under both an
 * economic-regimes run and any non-zero spread.
 *
 * **A table older than the run** (issue #488): a run that starts in 2035 on the newest
 * table, 2027, has no recorded level for 2027. Indexing from the sim start would leave the
 * brackets eight years stale for the whole run. So the gap from the table's year to the
 * first recorded year is compounded at the scenario's authored inflation for the series'
 * country plus the series' spread: the same rate the reducer would have applied, assumed
 * constant because the years before the run were never simulated.
 *
 * With no recorded level and no older table (an old snapshot with no bracket series), it
 * degrades to the sim-start anchor on whichever series is available.
 *
 * @param {object} state      Simulation state snapshot
 * @param {string} series     One of BRACKET_INDEX_SERIES ('US' | 'AU' | 'US_STATE')
 * @param {number} moduleYear The rates table's own published year
 * @returns {number} Multiplicative factor, >= 1 under a non-negative indexation rate
 */
export function bracketIndexationFactor(state, series, moduleYear) {
  // The country whose inflation series backs this one, for the legacy fallback below.
  const cc     = series === BRACKET_INDEX_SERIES.AU ? 'AU' : 'US';
  const level  = state?.bracketIndexAccumulator?.[series]
              ?? state?.inflationAccumulator?.[cc] ?? 1.0;
  const levels = state?.bracketIndexAccumulatorByYear?.[series];
  const anchor = levels?.[moduleYear];
  if (anchor > 0) return level / anchor;

  // The first recorded year and its level; before the first advance, the current period's
  // year at the current level (1.0 at the start).
  // An old snapshot with no bracket series at all keeps the legacy sim-start fallback: its
  // inflation accumulator has advanced from a year the state does not record.
  if (state?.bracketIndexAccumulator?.[series] == null) return level;
  const years = levels ? Object.keys(levels).map(Number).filter(Number.isFinite) : [];
  const firstYear  = years.length > 0
    ? Math.min(...years)
    : new Date(state?.currentPeriods?.[cc]?.startMs ?? NaN).getUTCFullYear();
  const firstLevel = years.length > 0 ? levels[firstYear] : level;
  if (Number.isFinite(firstYear) && Number.isFinite(moduleYear) && moduleYear < firstYear && firstLevel > 0) {
    const rate = (state?.inflationRates?.[cc] ?? 0) + (state?.bracketIndexSpreads?.[series] ?? 0);
    return (level / firstLevel) * Math.pow(1 + rate, firstYear - moduleYear);
  }
  return level;
}

/**
 * InflationAdjustedUsTaxRates — US federal rates with each statutory dollar amount
 * projected on the series that actually governs it.
 *
 * Wraps a UsTaxRatesBase instance (e.g. UsTaxRates2026) and scales the bracket
 * thresholds, LTCG breakpoints and standard deduction by `bracket`; the §3121(a)(1)
 * wage base by `fica`; and the §911 exclusion cap by `feie`. Rates, the NIIT
 * thresholds and the Additional Medicare threshold are NOT scaled — the first are not
 * amounts, the last two are fixed by statute with no indexation at all.
 *
 * **Three factors, not one.** All three used to ride the bracket factor, which was
 * invisible while that factor was simply CPI but becomes wrong the moment brackets are
 * projected on an assumption of their own: the wage base follows the SSA average wage
 * index rather than prices, and the FEIE cap — though indexed to the same chained CPI
 * as the brackets — is a separate act of Congress, so modelling a bracket freeze must
 * not silently freeze either of them.
 *
 * @param {UsTaxRatesBase}      baseRates – Base-year rates module to project.
 * @param {number|object}       factors   – A single number applies to all three
 *   (kept for callers that only care about brackets); otherwise
 *   `{ bracket, fica = bracket, feie = bracket }`.
 */
export class InflationAdjustedUsTaxRates extends UsTaxRatesBase {
  constructor(baseRates, factors) {
    super();
    const { bracket, fica, feie } = _usFactors(factors);
    this._brackets_mfj        = baseRates._brackets_mfj.map(([t, r]) => [t * bracket, r]);
    this._ltcg_mfj            = baseRates._ltcg_mfj.map(([t, r]) => [t * bracket, r]);
    this._stdDeduction_mfj    = baseRates._stdDeduction_mfj * bracket;
    this._brackets_single     = baseRates._brackets_single.map(([t, r]) => [t * bracket, r]);
    this._ltcg_single         = baseRates._ltcg_single.map(([t, r]) => [t * bracket, r]);
    this._stdDeduction_single = baseRates._stdDeduction_single * bracket;
    // Head of household (design 144 phase 3): the §1(j)(2)(B) table rides the same index.
    this._brackets_hoh        = baseRates._brackets_hoh?.map(([t, r]) => [t * bracket, r]) ?? null;
    this._ltcg_hoh            = baseRates._ltcg_hoh?.map(([t, r]) => [t * bracket, r]) ?? null;
    this._stdDeduction_hoh    = baseRates._stdDeduction_hoh != null ? baseRates._stdDeduction_hoh * bracket : null;
    // §63(f) (#863): indexed like the standard deduction (§63(c)(4)). The §151(d)(5)(C) senior
    // deduction is not indexed, so its figures keep the base class's statutory values.
    this._agedAddition_married   = baseRates._agedAddition_married   * bracket;
    this._agedAddition_unmarried = baseRates._agedAddition_unmarried * bracket;
    // Married filing separately (design 146): the §1(j)(2)(D) table rides the same index.
    this._brackets_mfs        = baseRates._brackets_mfs?.map(([t, r]) => [t * bracket, r]) ?? null;
    this._ltcg_mfs            = baseRates._ltcg_mfs?.map(([t, r]) => [t * bracket, r]) ?? null;
    this._ficaWageBase        = baseRates._ficaWageBase * fica;
    this._feieCap             = baseRates._feieCap      * feie;
    // §199A (design 134 step 4e). The threshold is indexed like the brackets (§199A(e)(2)(B)),
    // and so are the minimum deduction and its QBI floor (§199A(i)(3)). The phase-in RANGE is
    // a fixed width in the statute (\$150,000 / \$75,000), so it is copied, not scaled.
    this._qbiThresholdMfj     = baseRates._qbiThresholdMfj    * bracket;
    this._qbiThresholdSingle  = baseRates._qbiThresholdSingle * bracket;
    this._qbiPhaseInMfj       = baseRates._qbiPhaseInMfj;
    this._qbiPhaseInSingle    = baseRates._qbiPhaseInSingle;
    this._qbiMinDeduction     = baseRates._qbiMinDeduction    * bracket;
    this._qbiMinActiveQbi     = baseRates._qbiMinActiveQbi    * bracket;
    // §461(l)(3)(C): the excess business loss threshold is indexed like the brackets.
    this._eblThresholdMfj     = baseRates._eblThresholdMfj    * bracket;
    this._eblThresholdSingle  = baseRates._eblThresholdSingle * bracket;
    // §24(i) (design 144 phase 2): the credit and its refundable cap are indexed on the §1(f)(3)
    // index like the brackets, and an increase that is not a multiple of \$100 rounds DOWN to
    // one (§24(i)(3)). Both base figures are multiples of \$100, so rounding the total down is
    // the same thing. The \$500, the \$2,500 floor and the phase-out thresholds are not indexed.
    this._ctcPerChild         = Math.floor((baseRates._ctcPerChild      * bracket) / 100) * 100;
    this._ctcRefundableCap    = Math.floor((baseRates._ctcRefundableCap * bracket) / 100) * 100;
    this._baseYear            = baseRates.year;
  }

  get year()        { return this._baseYear; }
  get countryCode() { return 'US'; }
}

/** Normalise the scalar-or-object factor argument. @private */
function _usFactors(factors) {
  if (typeof factors === 'number') return { bracket: factors, fica: factors, feie: factors };
  const bracket = factors?.bracket ?? 1;
  return { bracket, fica: factors?.fica ?? bracket, feie: factors?.feie ?? bracket };
}

/**
 * InflationAdjustedAuTaxRates — Australian income tax rates scaled by a
 * cumulative inflation factor.
 *
 * Wraps an existing AuTaxRatesBase instance and scales every bracket threshold
 * and the Medicare levy low-income threshold by cumulativeFactor.
 *
 * @param {AuTaxRatesBase} baseRates       – Base-year rates module to inflate.
 * @param {number}         cumulativeFactor – Cumulative inflation factor.
 */
export class InflationAdjustedAuTaxRates extends AuTaxRatesBase {
  constructor(baseRates, cumulativeFactor) {
    super();
    // Keep a reference to the wrapped year module so year-specific CGT policy
    // (the FY2027+ reform: discount removal + indexation + 30% minimum tax) is
    // NOT lost when the brackets are inflated. Without this delegation the wrapper
    // silently reverts every inflation-adjusted year to AuTaxRatesBase's flat 50%
    // discount (design 57 Bug 1 — the reform never fires past the base year).
    this._base = baseRates;
    this._brackets            = baseRates._brackets.map(([t, r]) => [t * cumulativeFactor, r]);
    this._nonResidentBrackets = baseRates._nonResidentBrackets.map(([t, r]) => [t * cumulativeFactor, r]);
    this._medicareLevy = {
      ...baseRates._medicareLevy,
      lowerThreshold: baseRates._medicareLevy.lowerThreshold * cumulativeFactor,
    };
    this._cgtDiscountRate = baseRates._cgtDiscountRate;
    // ITRA s20(1)'s pro-rated slice rides the threshold it is a slice of (design 143 Q12).
    this._partYearSlice = baseRates._partYearSlice * cumulativeFactor;
    this._baseYear = baseRates.year;
  }

  get year()        { return this._baseYear; }
  get countryCode() { return 'AU'; }

  // Delegate the per-year CGT relief hook (and its label) to the wrapped module so
  // the FY2027 indexation + minimum-tax regime survives inflation adjustment
  // (design 57 §6.1/§6.3). Bracket inflation is orthogonal to CGT relief.
  _cgtRelief(state, auCapitalGainsYTD) { return this._base._cgtRelief(state, auCapitalGainsYTD); }
  // Design 132 — FY2027 nets losses against the s112-160 deferred gain first.
  _applyCapitalLosses(state)           { return this._base._applyCapitalLosses(state); }
  _cgtReliefLabel()                    { return this._base._cgtReliefLabel(); }
}

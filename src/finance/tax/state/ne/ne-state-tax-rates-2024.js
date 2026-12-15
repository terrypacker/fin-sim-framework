/*
 * Copyright (c) 2026 Terry Packer.
 *
 * Licensed under the Apache License, Version 2.0 (the "License");
 * you may not use this file except in compliance with the License.
 * You may obtain a copy of the License at
 *
 *     http://www.apache.org/licenses/LICENSE-2.0
 */

import { BaseStateTaxRatesModule } from '../base-state-tax-rates-module.js';

/**
 * NeStateTaxRates2024 — Nebraska individual income tax, tax year 2024.
 *
 * Sources (docs/us-tax/state/): the 2024 Nebraska Tax Calculation Schedule (brackets, top
 * rate 5.84%) and the 2024 booklet (standard deduction chart, line 6; personal exemption
 * credit \$166, line 18; child/dependent care credit, line 23). LB 754 glides the top rate
 * down to a flat 3.99% by 2027; each later year is its own module (2025, 2026, 2027).
 *
 * Social Security: fully exempt from Nebraska income tax beginning 2024
 * (LB 873, accelerated). Retirement/pension distributions: taxed (no general
 * exclusion). Capital gains: taxed as ordinary income.
 *
 * Not modelled: the additional standard deduction for age 65 or blindness (the chart's
 * "boxes checked" rows), itemized deductions, and the refundable care credit for a federal
 * AGI of \$29,000 or less (Form 2441N, not on disk).
 */
export class NeStateTaxRates2024 extends BaseStateTaxRatesModule {
  get stateCode() { return 'NE'; }
  get year()      { return 2024; }

  constructor() {
    super();
    // 2024 Tax Calculation Schedule. Married filing separately uses the Single table.
    this._brackets_mfj = [
      [      0, 0.0246],
      [  7_790, 0.0351],
      [ 46_760, 0.0501],
      [ 75_340, 0.0584],
    ];
    this._brackets_single = [
      [      0, 0.0246],
      [  3_900, 0.0351],
      [ 23_370, 0.0501],
      [ 37_670, 0.0584],
    ];
    this._brackets_hoh = [
      [      0, 0.0246],
      [  7_270, 0.0351],
      [ 37_400, 0.0501],
      [ 55_850, 0.0584],
    ];
    // 2024 booklet, line 6 chart, no boxes checked. A qualifying surviving spouse takes the
    // joint figure.
    this._stdDeduction_mfj    = 16_700;
    this._stdDeduction_single =  8_350;
    this._stdDeduction_hoh    = 12_250;
    // #863 — the addition for each 65-or-older box on line 2a: the 2024 booklet chart (line 6; 18,300 − 16,700 and 10,300 − 8,350) (docs/us-tax/state/).
    this._agedAddition_married   = 1_600;
    this._agedAddition_unmarried = 1_950;
    // Design 144 phase 5 — 77-2716.01(1)(b) (docs/ne-law/); the 2024 figure is the booklet's
    // line 18. Residents take it on line 18, part-year residents on Schedule III line 7.
    this._personalExemptionCredit = 166;
    // Booklet line 23: 25% of the federal §21 credit (Schedule 3 line 2) when federal AGI is
    // above \$29,000. Part-year residents take it on Schedule III line 6c.
    this._dependentCareCreditRate     = 0.25;
    this._dependentCareCreditAgiFloor = 29_000;
    // #864 — at or below that floor the credit is refundable instead (77-2715.07(2)(b),
    // docs/ne-law/; Form 2441N, docs/us-tax/state/): all of the federal §21 credit up to
    // \$22,000 of federal AGI, 10 points less for each \$1,000 or part of one above it.
    this._refundableCareCreditFullAgi = 22_000;

    this._taxesSocialSecurity      = false; // SS exempt 2024+
    this._pensionExclusionFraction = 0;     // pensions taxed
    this._capitalGainsMode         = 'ordinary';
    // Neb. Rev. Stat. 77-6706(4) (docs/ne-law/): for taxable years from 1 January 2024 a
    // refundable credit equal to 100% of the community college taxes paid in the year
    // (design 134 step 4f). Inherited by every later year.
    this._communityCollegeCreditRate = 1;
    // Design 145 D2 — Schedule III (2025 booklet, docs/us-tax/state/): a part-year resident
    // pays the tax on the whole year's income times Nebraska's share of it (lines 4, 6, 9).
    this._partYearMethod = 'tax-times-ratio';
    // #795 — Neb. Rev. Stat. 77-2716(2) (docs/ne-law/): a Nebraska NOL is the federal NOL
    // adjusted by that section's modifications; the 2025 Form NOL gives the arithmetic.
    this._nolFollowsFederal = true;
  }
}

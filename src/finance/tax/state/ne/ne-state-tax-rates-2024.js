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
 * Source: Nebraska DOR 2024 rate schedules. Top rate 5.84% (LB 754 begins its
 * multi-year glide toward a flat 3.99% by 2027 — see NeStateTaxRates2025 for the
 * first step, which is exactly the year-over-year change the per-year modules exist for).
 *
 * Social Security: fully exempt from Nebraska income tax beginning 2024
 * (LB 873, accelerated). Retirement/pension distributions: taxed (no general
 * exclusion). Capital gains: taxed as ordinary income.
 *
 * Bracket figures are starting values; refine against the official schedule
 * (design 34 §12 Q1).
 */
export class NeStateTaxRates2024 extends BaseStateTaxRatesModule {
  get stateCode() { return 'NE'; }
  get year()      { return 2024; }

  constructor() {
    super();
    this._brackets_mfj = [
      [      0, 0.0246],
      [  7_390, 0.0351],
      [ 44_310, 0.0501],
      [ 71_360, 0.0584],
    ];
    this._brackets_single = [
      [      0, 0.0246],
      [  3_700, 0.0351],
      [ 22_170, 0.0501],
      [ 35_690, 0.0584],
    ];
    this._stdDeduction_mfj    = 15_000;
    this._stdDeduction_single =  7_500;

    this._taxesSocialSecurity      = false; // SS exempt 2024+
    this._pensionExclusionFraction = 0;     // pensions taxed
    this._capitalGainsMode         = 'ordinary';
    // Neb. Rev. Stat. 77-6706(4) (docs/ne-law/): for taxable years from 1 January 2024 a
    // refundable credit equal to 100% of the community college taxes paid in the year
    // (design 134 step 4f). Inherited by 2025.
    this._communityCollegeCreditRate = 1;
    // Design 145 D2 — Schedule III (2025 booklet, docs/us-tax/state/): a part-year resident
    // pays the tax on the whole year's income times Nebraska's share of it (lines 4, 6, 9).
    this._partYearMethod = 'tax-times-ratio';
    // #795 — Neb. Rev. Stat. 77-2716(2) (docs/ne-law/): a Nebraska NOL is the federal NOL
    // adjusted by that section's modifications; the 2025 Form NOL gives the arithmetic.
    this._nolFollowsFederal = true;
  }
}

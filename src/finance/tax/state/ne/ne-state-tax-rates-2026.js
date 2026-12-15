/*
 * Copyright (c) 2026 Terry Packer.
 *
 * Licensed under the Apache License, Version 2.0 (the "License");
 * you may not use this file except in compliance with the License.
 * You may obtain a copy of the License at
 *
 *     http://www.apache.org/licenses/LICENSE-2.0
 */

import { NeStateTaxRates2025 } from './ne-state-tax-rates-2025.js';

/**
 * NeStateTaxRates2026 — Nebraska individual income tax, tax year 2026.
 *
 * LB 754 rate glide: the third and fourth brackets both drop to 4.55% (#858). Sources
 * (docs/us-tax/state/): DOR's Table 1 rate chronology (Rev. 2-2026: rates, 2026 brackets,
 * the \$176 exemption credit, the Single and joint standard deductions) and the 2026
 * Form 1040N-ES (its rate schedule, and the head-of-household standard deduction).
 */
export class NeStateTaxRates2026 extends NeStateTaxRates2025 {
  get year() { return 2026; }

  constructor() {
    super();
    this._brackets_mfj = [
      [      0, 0.0246],
      [  8_250, 0.0351],
      [ 49_530, 0.0455],
      [ 79_800, 0.0455],
    ];
    this._brackets_single = [
      [      0, 0.0246],
      [  4_130, 0.0351],
      [ 24_760, 0.0455],
      [ 39_900, 0.0455],
    ];
    this._brackets_hoh = [
      [      0, 0.0246],
      [  7_700, 0.0351],
      [ 39_620, 0.0455],
      [ 59_160, 0.0455],
    ];
    this._stdDeduction_mfj    = 17_700;
    this._stdDeduction_single = 8_850;
    this._stdDeduction_hoh    = 12_950;
    // #863 — the addition for each 65-or-older box on line 2a: the 2026 Form 1040N-ES, page 5 (docs/us-tax/state/).
    this._agedAddition_married   = 1_700;
    this._agedAddition_unmarried = 2_050;
    this._personalExemptionCredit = 176;
  }
}

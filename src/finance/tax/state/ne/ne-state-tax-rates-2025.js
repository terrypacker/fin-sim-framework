/*
 * Copyright (c) 2026 Terry Packer.
 *
 * Licensed under the Apache License, Version 2.0 (the "License");
 * you may not use this file except in compliance with the License.
 * You may obtain a copy of the License at
 *
 *     http://www.apache.org/licenses/LICENSE-2.0
 */

import { NeStateTaxRates2024 } from './ne-state-tax-rates-2024.js';

/**
 * NeStateTaxRates2025 — Nebraska individual income tax, tax year 2025.
 *
 * LB 754 rate glide: the top marginal rate steps down from 5.84% (2024) to 5.20% (2025).
 * Sources (docs/us-tax/state/): the 2025 Nebraska Tax Calculation Schedule (brackets) and
 * the 2025 booklet (standard deduction chart, line 6; personal exemption credit \$171,
 * line 18). Everything else is inherited from 2024.
 */
export class NeStateTaxRates2025 extends NeStateTaxRates2024 {
  get year() { return 2025; }

  constructor() {
    super();
    this._brackets_mfj = [
      [      0, 0.0246],
      [  8_040, 0.0351],
      [ 48_250, 0.0501],
      [ 77_730, 0.0520],
    ];
    this._brackets_single = [
      [      0, 0.0246],
      [  4_030, 0.0351],
      [ 24_120, 0.0501],
      [ 38_870, 0.0520],
    ];
    this._brackets_hoh = [
      [      0, 0.0246],
      [  7_510, 0.0351],
      [ 38_590, 0.0501],
      [ 57_630, 0.0520],
    ];
    this._stdDeduction_mfj    = 17_200;
    this._stdDeduction_single = 8_600;
    this._stdDeduction_hoh    = 12_600;
    // #863 — the addition for each 65-or-older box on line 2a: the 2025 booklet chart (line 6; 18,850 − 17,200 and 10,600 − 8,600) (docs/us-tax/state/).
    this._agedAddition_married   = 1_650;
    this._agedAddition_unmarried = 2_000;
    this._personalExemptionCredit = 171;
  }
}

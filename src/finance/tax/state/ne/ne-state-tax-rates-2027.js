/*
 * Copyright (c) 2026 Terry Packer.
 *
 * Licensed under the Apache License, Version 2.0 (the "License");
 * you may not use this file except in compliance with the License.
 * You may obtain a copy of the License at
 *
 *     http://www.apache.org/licenses/LICENSE-2.0
 */

import { NeStateTaxRates2026 } from './ne-state-tax-rates-2026.js';

/**
 * NeStateTaxRates2027 — Nebraska individual income tax, tax year 2027.
 *
 * LB 754's last step: the top two brackets at 3.99% (#858). Source (docs/us-tax/state/):
 * the 2027 Form 1040N-ES (rate schedule, standard deductions, \$181 exemption credit). The
 * DOR publishes it ahead of the year as an estimate; the final booklet replaces it. Every
 * later year projects this table (InflationAdjustedStateTaxRates).
 */
export class NeStateTaxRates2027 extends NeStateTaxRates2026 {
  get year() { return 2027; }

  constructor() {
    super();
    this._brackets_mfj = [
      [      0, 0.0246],
      [  8_520, 0.0351],
      [ 51_150, 0.0399],
      [ 82_410, 0.0399],
    ];
    this._brackets_single = [
      [      0, 0.0246],
      [  4_270, 0.0351],
      [ 25_570, 0.0399],
      [ 41_200, 0.0399],
    ];
    this._brackets_hoh = [
      [      0, 0.0246],
      [  7_960, 0.0351],
      [ 40_910, 0.0399],
      [ 61_100, 0.0399],
    ];
    this._stdDeduction_mfj    = 18_200;
    this._stdDeduction_single = 9_100;
    this._stdDeduction_hoh    = 13_400;
    this._personalExemptionCredit = 181;
  }
}

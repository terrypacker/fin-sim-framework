/*
 * Copyright (c) 2026 Terry Packer.
 *
 * Licensed under the Apache License, Version 2.0 (the "License");
 * you may not use this file except in compliance with the License.
 * You may obtain a copy of the License at
 *
 *     http://www.apache.org/licenses/LICENSE-2.0
 */

import { UsTaxRatesBase } from './us-tax-rates-base.js';

/**
 * UsTaxRates2024 — US federal tax rates for tax year 2024.
 *
 * Source: IRS Rev. Proc. 2023-34.
 * Filing status: Married Filing Jointly (MFJ).
 */
export class UsTaxRates2024 extends UsTaxRatesBase {
  get year() { return 2024; }

  constructor() {
    super();

    // MFJ ordinary income brackets (IRS Rev. Proc. 2023-34)
    this._brackets_mfj = [
      [        0, 0.10],
      [   23_200, 0.12],
      [   94_300, 0.22],
      [  201_050, 0.24],
      [  383_900, 0.32],
      [  487_450, 0.35],
      [  731_200, 0.37],
    ];

    // MFJ long-term capital gains brackets
    this._ltcg_mfj = [
      [        0, 0.00],
      [   94_050, 0.15],
      [  583_750, 0.20],
    ];

    this._stdDeduction_mfj = 29_200;

    // Single ordinary income brackets (IRS Rev. Proc. 2023-34)
    this._brackets_single = [
      [        0, 0.10],
      [   11_600, 0.12],
      [   47_150, 0.22],
      [  100_525, 0.24],
      [  191_950, 0.32],
      [  243_725, 0.35],
      [  609_350, 0.37],
    ];

    // Single long-term capital gains brackets
    this._ltcg_single = [
      [        0, 0.00],
      [   47_025, 0.15],
      [  518_900, 0.20],
    ];

    this._stdDeduction_single = 14_600;

    // Head of household (design 144 phase 3): Rev. Proc. 2023-34, Table 2 (§1(j)(2)(B)) for the
    // brackets, the maximum zero and 15 percent rate amounts (§1(j)(5)(B)) and the standard
    // deduction (§63(c)(2)) (its table prints the 32% line's "excess over" as $191,150, a
    // misprint: the band starts at $191,950 and $37,417 = $15,469 + 24% × $91,450).
    this._brackets_hoh = [
      [        0, 0.10],
      [   16_550, 0.12],
      [   63_100, 0.22],
      [  100_500, 0.24],
      [  191_950, 0.32],
      [  243_700, 0.35],
      [  609_350, 0.37],
    ];
    this._ltcg_hoh = [
      [        0, 0.00],
      [   63_000, 0.15],
      [  551_350, 0.20],
    ];
    this._stdDeduction_hoh = 21_900;
    // §63(f) additional amounts for the aged (#863): Rev. Proc. 2023-34, "Aged or blind"
    // (docs/us-tax/IRS-Rev-Proc-2023-34-*.txt). The higher one is for an individual "unmarried and
    // not a surviving spouse" (§63(f)(3)).
    this._agedAddition_married   = 1_550;
    this._agedAddition_unmarried = 1_950;

    // Married filing separately (design 146): Rev. Proc. 2023-34, Table 4 (§1(j)(2)(D)) for the brackets
    // and the maximum zero and 15 percent rate amounts (§1(j)(5)(B)). The standard deduction is
    // the single one (§63(c)(2)(C), "any other case"), so tablesFor() reads that.
    this._brackets_mfs = [
      [        0, 0.10],
      [   11_600, 0.12],
      [   47_150, 0.22],
      [  100_525, 0.24],
      [  191_950, 0.32],
      [  243_725, 0.35],
      [  365_600, 0.37],
    ];
    this._ltcg_mfs = [
      [        0, 0.00],
      [   47_025, 0.15],
      [  291_850, 0.20],
    ];

    // §199A (design 134 step 4e): Rev. Proc. 2023-34 §3.27 (docs/us-tax/IRS-Rev-Proc-2023-34-Inflation-Adjustments-2024.txt). Phase-in: the pre-P.L. 119-21 $50,000 / $100,000 range; no minimum deduction before 2026.
    this._qbiThresholdMfj    = 383_900;
    this._qbiThresholdSingle = 191_950;
    this._qbiPhaseInMfj      = 100_000;
    this._qbiPhaseInSingle   = 50_000;
    this._qbiMinDeduction    = 0;
    this._qbiMinActiveQbi    = 1_000;
    // §461(l)(3)(A)(ii)(II) excess business loss threshold (design 134 step 4g): Rev. Proc. 2023-34 §3.32 (docs/us-tax/IRS-Rev-Proc-2023-34-Inflation-Adjustments-2024.txt).
    this._eblThresholdMfj    = 610_000;
    this._eblThresholdSingle = 305_000;

    this._ficaWageBase        = 168_600; // IRS Social Security wage base 2024
    this._feieCap             = 126_500; // Foreign Earned Income Exclusion cap 2024 (IRC §911)
    // §24 child tax credit (design 144 phase 2): §24(h)(2) (pre-P.L. 119-21); refundable cap Rev. Proc. 2023-34 §3.05 (docs/us-tax/).
    this._ctcPerChild      = 2_000;
    this._ctcRefundableCap = 1_700;
  }
}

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
import { ficaWageBase } from './fica-rates.js';

/**
 * UsTaxRates2027 — US federal tax rates for tax year 2027.
 *
 * Source: IRS Rev. Proc. 2026-35, on disk at
 * `docs/us-tax/IRS-Rev-Proc-2026-35-Inflation-Adjustments-2027.txt`:
 * §3.01 Tables 1 and 3 (ordinary brackets), §3.03 (maximum zero / 15 percent rate
 * amounts), §3.15 (standard deduction), §3.41 (§911 exclusion).
 * Filing status: Married Filing Jointly (MFJ) and Single.
 */
export class UsTaxRates2027 extends UsTaxRatesBase {
  get year() { return 2027; }

  constructor() {
    super();

    // MFJ ordinary income brackets (Rev. Proc. 2026-35 §3.01 Table 1)
    this._brackets_mfj = [
      [        0, 0.10],
      [   25_600, 0.12],
      [  104_050, 0.22],
      [  218_250, 0.24],
      [  416_650, 0.32],
      [  529_100, 0.35],
      [  793_650, 0.37],
    ];

    // MFJ long-term capital gains brackets (§3.03)
    this._ltcg_mfj = [
      [        0, 0.00],
      [  102_100, 0.15],
      [  633_600, 0.20],
    ];

    this._stdDeduction_mfj = 33_200;   // §3.15

    // Single ordinary income brackets (§3.01 Table 3)
    this._brackets_single = [
      [        0, 0.10],
      [   12_800, 0.12],
      [   52_025, 0.22],
      [  109_125, 0.24],
      [  208_325, 0.32],
      [  264_550, 0.35],
      [  661_375, 0.37],
    ];

    // Single ("All Other Individuals") long-term capital gains brackets (§3.03)
    this._ltcg_single = [
      [        0, 0.00],
      [   51_050, 0.15],
      [  563_200, 0.20],
    ];

    this._stdDeduction_single = 16_600;   // §3.15

    // Head of household (design 144 phase 3): Rev. Proc. 2026-35, Table 2 (§1(j)(2)(B)) for the
    // brackets, the maximum zero and 15 percent rate amounts (§1(j)(5)(B)) and the standard
    // deduction (§63(c)(2)).
    this._brackets_hoh = [
      [        0, 0.10],
      [   18_250, 0.12],
      [   69_650, 0.22],
      [  109_100, 0.24],
      [  208_300, 0.32],
      [  264_550, 0.35],
      [  661_350, 0.37],
    ];
    this._ltcg_hoh = [
      [        0, 0.00],
      [   68_350, 0.15],
      [  598_400, 0.20],
    ];
    this._stdDeduction_hoh = 24_925;
    // §63(f) additional amounts for the aged (#863): Rev. Proc. 2026-35, "Aged or blind"
    // (docs/us-tax/IRS-Rev-Proc-2026-35-*.txt). The higher one is for an individual "unmarried and
    // not a surviving spouse" (§63(f)(3)).
    this._agedAddition_married   = 1_700;
    this._agedAddition_unmarried = 2_100;

    // Married filing separately (design 146): Rev. Proc. 2026-35, Table 4 (§1(j)(2)(D)) for the brackets
    // and the maximum zero and 15 percent rate amounts (§1(j)(5)(B)). The standard deduction is
    // the single one (§63(c)(2)(C), "any other case"), so tablesFor() reads that.
    this._brackets_mfs = [
      [        0, 0.10],
      [   12_800, 0.12],
      [   52_025, 0.22],
      [  109_125, 0.24],
      [  208_325, 0.32],
      [  264_550, 0.35],
      [  396_825, 0.37],
    ];
    this._ltcg_mfs = [
      [        0, 0.00],
      [   51_050, 0.15],
      [  316_800, 0.20],
    ];

    // §199A (design 134 step 4e): Rev. Proc. 2026-35 §3.28 (docs/us-tax/IRS-Rev-Proc-2026-35-Inflation-Adjustments-2027.txt). Phase-in: §199A(i)(3) indexed minimum, §3.28(2).
    this._qbiThresholdMfj    = 416_600;
    this._qbiThresholdSingle = 208_300;
    this._qbiPhaseInMfj      = 150_000;
    this._qbiPhaseInSingle   = 75_000;
    this._qbiMinDeduction    = 415;
    this._qbiMinActiveQbi    = 1_030;
    // §461(l)(3)(A)(ii)(II) excess business loss threshold (design 134 step 4g): Rev. Proc. 2026-35 §3.33.
    this._eblThresholdMfj    = 528_000;
    this._eblThresholdSingle = 264_000;

    this._ficaWageBase        = ficaWageBase(2027);  // §3121(a)(1), from fica-rates.js
    this._feieCap             = 137_300; // §3.41 — Foreign Earned Income Exclusion (IRC §911)
    // §24 child tax credit (design 144 phase 2): Rev. Proc. 2026-35 §3.05(1)–(2) (docs/us-tax/).
    this._ctcPerChild      = 2_300;
    this._ctcRefundableCap = 1_800;
  }
}

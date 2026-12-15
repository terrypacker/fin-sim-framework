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
 * UsTaxRates2026 — US federal tax rates for tax year 2026.
 *
 * Source: IRS Rev. Proc. 2025-32 (the first inflation adjustment made under the
 * permanent OBBBA rate schedule — the 2026 thresholds are NOT a plain CPI step
 * up from 2025, so they cannot be reproduced by inflating the 2025 module).
 * Filing status: Married Filing Jointly (MFJ) and Single.
 */
export class UsTaxRates2026 extends UsTaxRatesBase {
  get year() { return 2026; }

  constructor() {
    super();

    // MFJ ordinary income brackets (IRS Rev. Proc. 2025-32)
    this._brackets_mfj = [
      [        0, 0.10],
      [   24_800, 0.12],
      [  100_800, 0.22],
      [  211_400, 0.24],
      [  403_550, 0.32],
      [  512_450, 0.35],
      [  768_700, 0.37],
    ];

    // MFJ long-term capital gains brackets
    this._ltcg_mfj = [
      [        0, 0.00],
      [   98_900, 0.15],
      [  613_700, 0.20],
    ];

    this._stdDeduction_mfj = 32_200;

    // Single ordinary income brackets (IRS Rev. Proc. 2025-32)
    this._brackets_single = [
      [        0, 0.10],
      [   12_400, 0.12],
      [   50_400, 0.22],
      [  105_700, 0.24],
      [  201_775, 0.32],
      [  256_225, 0.35],
      [  640_600, 0.37],
    ];

    // Single long-term capital gains brackets
    this._ltcg_single = [
      [        0, 0.00],
      [   49_450, 0.15],
      [  545_500, 0.20],
    ];

    this._stdDeduction_single = 16_100;

    // Head of household (design 144 phase 3): Rev. Proc. 2025-32, Table 2 (§1(j)(2)(B)) for the
    // brackets, the maximum zero and 15 percent rate amounts (§1(j)(5)(B)) and the standard
    // deduction (§63(c)(2)).
    this._brackets_hoh = [
      [        0, 0.10],
      [   17_700, 0.12],
      [   67_450, 0.22],
      [  105_700, 0.24],
      [  201_750, 0.32],
      [  256_200, 0.35],
      [  640_600, 0.37],
    ];
    this._ltcg_hoh = [
      [        0, 0.00],
      [   66_200, 0.15],
      [  579_600, 0.20],
    ];
    this._stdDeduction_hoh = 24_150;
    // §63(f) additional amounts for the aged (#863): Rev. Proc. 2025-32, "Aged or blind"
    // (docs/us-tax/IRS-Rev-Proc-2025-32-*.txt). The higher one is for an individual "unmarried and
    // not a surviving spouse" (§63(f)(3)).
    this._agedAddition_married   = 1_650;
    this._agedAddition_unmarried = 2_050;

    // Married filing separately (design 146): Rev. Proc. 2025-32, Table 4 (§1(j)(2)(D)) for the brackets
    // and the maximum zero and 15 percent rate amounts (§1(j)(5)(B)). The standard deduction is
    // the single one (§63(c)(2)(C), "any other case"), so tablesFor() reads that.
    this._brackets_mfs = [
      [        0, 0.10],
      [   12_400, 0.12],
      [   50_400, 0.22],
      [  105_700, 0.24],
      [  201_775, 0.32],
      [  256_225, 0.35],
      [  384_350, 0.37],
    ];
    this._ltcg_mfs = [
      [        0, 0.00],
      [   49_450, 0.15],
      [  306_850, 0.20],
    ];

    // §199A (design 134 step 4e): Rev. Proc. 2025-32 §3.26 (docs/us-tax/IRS-Rev-Proc-2025-32-Inflation-Adjustments-2026.txt). Phase-in: P.L. 119-21 §70105(a) range; §199A(i) minimum $400 on $1,000 of active QBI, unindexed in 2026.
    this._qbiThresholdMfj    = 403_500;
    this._qbiThresholdSingle = 201_750;
    this._qbiPhaseInMfj      = 150_000;
    this._qbiPhaseInSingle   = 75_000;
    this._qbiMinDeduction    = 400;
    this._qbiMinActiveQbi    = 1_000;
    // §461(l)(3)(A)(ii)(II) excess business loss threshold (design 134 step 4g): Rev. Proc. 2025-32 §3.31; P.L. 119-21 §70601(b) re-based the indexing to 2024, hence below 2025.
    this._eblThresholdMfj    = 512_000;
    this._eblThresholdSingle = 256_000;

    this._ficaWageBase        = ficaWageBase(2026);  // §3121(a)(1), from fica-rates.js
    this._feieCap             = 132_900; // Foreign Earned Income Exclusion cap 2026 (IRC §911)
    // §24 child tax credit (design 144 phase 2): Rev. Proc. 2025-32 §4.05(1)–(2) (docs/us-tax/).
    this._ctcPerChild      = 2_200;
    this._ctcRefundableCap = 1_700;
  }
}

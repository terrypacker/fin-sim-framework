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

// `usBracketGrossIncomeCeiling` used to live here, hard-pinned to the 2025 tables.
// It now resolves the year's registered statutory module and is exported from
// `tax-settle-service.js` (which owns the year→module registry), so the
// Roth-conversion ceilings track the same brackets the settle path applies.

/**
 * UsTaxRates2025 — US federal tax rates for tax year 2025.
 *
 * Source: IRS Rev. Proc. 2024-40.
 * Filing status: Married Filing Jointly (MFJ).
 */
export class UsTaxRates2025 extends UsTaxRatesBase {
  get year() { return 2025; }

  constructor() {
    super();

    // MFJ ordinary income brackets (IRS Rev. Proc. 2024-40)
    this._brackets_mfj = [
      [        0, 0.10],
      [   23_850, 0.12],
      [   96_950, 0.22],
      [  206_700, 0.24],
      [  394_600, 0.32],
      [  501_050, 0.35],
      [  751_600, 0.37],
    ];

    // MFJ long-term capital gains brackets
    this._ltcg_mfj = [
      [        0, 0.00],
      [   96_700, 0.15],
      [  600_050, 0.20],
    ];

    // Standard deduction: §63(c)(7) as amended by P.L. 119-21 §70102(b), effective for taxable
    // years beginning after 31 Dec 2024 (§70102(c)); docs/us-tax/PLAW-119-21-Reconciliation-Act-2025-07-04.txt.
    // §63(c)(2)(A) gives joint returns and surviving spouses twice the $15,750 basic amount.
    // Rev. Proc. 2024-40's $30,000 / $15,000 / $22,500 predate the Act (Rev. Proc. 2025-32 sec. 2.08 says so).
    this._stdDeduction_mfj = 31_500;

    // Single ordinary income brackets (IRS Rev. Proc. 2024-40)
    this._brackets_single = [
      [        0, 0.10],
      [   11_925, 0.12],
      [   48_475, 0.22],
      [  103_350, 0.24],
      [  197_300, 0.32],
      [  250_525, 0.35],
      [  626_350, 0.37],
    ];

    // Single long-term capital gains brackets
    this._ltcg_single = [
      [        0, 0.00],
      [   48_350, 0.15],
      [  533_400, 0.20],
    ];

    this._stdDeduction_single = 15_750;   // §70102(b)(2)

    // Head of household (design 144 phase 3): Rev. Proc. 2024-40, Table 2 (§1(j)(2)(B)) for the
    // brackets, the maximum zero and 15 percent rate amounts (§1(j)(5)(B)) and the standard
    // deduction (§63(c)(2)), except that the standard deduction is P.L. 119-21 §70102(b)(1)'s
    // $23,625, which replaced the Rev. Proc.'s $22,500 (see the joint figure above).
    this._brackets_hoh = [
      [        0, 0.10],
      [   17_000, 0.12],
      [   64_850, 0.22],
      [  103_350, 0.24],
      [  197_300, 0.32],
      [  250_500, 0.35],
      [  626_350, 0.37],
    ];
    this._ltcg_hoh = [
      [        0, 0.00],
      [   64_750, 0.15],
      [  566_700, 0.20],
    ];
    this._stdDeduction_hoh = 23_625;
    // §63(f) additional amounts for the aged (#863): Rev. Proc. 2024-40, "Aged or blind"
    // (docs/us-tax/IRS-Rev-Proc-2024-40-*.txt). The higher one is for an individual "unmarried and
    // not a surviving spouse" (§63(f)(3)).
    this._agedAddition_married   = 1_600;
    this._agedAddition_unmarried = 2_000;

    // Married filing separately (design 146): Rev. Proc. 2024-40, Table 4 (§1(j)(2)(D)) for the brackets
    // and the maximum zero and 15 percent rate amounts (§1(j)(5)(B)). The standard deduction is
    // the single one (§63(c)(2)(C), "any other case"), so tablesFor() reads that.
    this._brackets_mfs = [
      [        0, 0.10],
      [   11_925, 0.12],
      [   48_475, 0.22],
      [  103_350, 0.24],
      [  197_300, 0.32],
      [  250_525, 0.35],
      [  375_800, 0.37],
    ];
    this._ltcg_mfs = [
      [        0, 0.00],
      [   48_350, 0.15],
      [  300_000, 0.20],
    ];

    // §199A (design 134 step 4e): Form 8995 instructions 2025, Exceptions 1–2 (docs/us-tax/IRS-Form-8995-Instructions-2025.txt). Phase-in: P.L. 119-21 §70105 widens the range only from 2026.
    this._qbiThresholdMfj    = 394_600;
    this._qbiThresholdSingle = 197_300;
    this._qbiPhaseInMfj      = 100_000;
    this._qbiPhaseInSingle   = 50_000;
    this._qbiMinDeduction    = 0;
    this._qbiMinActiveQbi    = 1_000;
    // §461(l)(3)(A)(ii)(II) excess business loss threshold (design 134 step 4g): Rev. Proc. 2024-40 §3.32 (docs/us-tax/IRS-Rev-Proc-2024-40-Inflation-Adjustments-2025.txt).
    this._eblThresholdMfj    = 626_000;
    this._eblThresholdSingle = 313_000;

    this._ficaWageBase        = ficaWageBase(2025);  // §3121(a)(1), from fica-rates.js
    this._feieCap             = 130_000; // Foreign Earned Income Exclusion cap 2025 (IRC §911)
    // §24 child tax credit (design 144 phase 2): P.L. 119-21 §70104(a); refundable cap Rev. Proc. 2024-40 §2.05 (docs/us-tax/).
    this._ctcPerChild      = 2_200;
    this._ctcRefundableCap = 1_700;
  }
}

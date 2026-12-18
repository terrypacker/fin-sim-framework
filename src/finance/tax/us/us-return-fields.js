/*
 * Copyright (c) 2026 Terry Packer.
 *
 * Licensed under the Apache License, Version 2.0 (the "License");
 * you may not use this file except in compliance with the License.
 * You may obtain a copy of the License at
 *
 *     http://www.apache.org/licenses/LICENSE-2.0
 */

/**
 * The US return's per-year inputs: every accumulator the US settle consumes and resets.
 * A leaf module (no imports) so that both the settle (`tax-settle-classes.js`) and the tax
 * dispatch (`us-return-share.js`, design 146) read the one list without an import cycle.
 */

// YTD fields reset to zero after each annual US settlement. See tax-settle-classes.js for the
// reset asymmetry (design 52 §5): carryforward pools and usTaxPaidOnUsSourceAud are not here.
export const US_YTD_FIELDS = Object.freeze(['usOrdinaryIncomeYTD', 'usNegativeIncomeYTD', 'usCapitalGainsYTD', 'usCollectibleGainsYTD',
       // design 90 §4.3 — the year's short-term result. Its POOL
       // (usShortTermCapitalLossCarryforward) and the long-term pool are deliberately
       // NOT here: §1212(b) carries an unused capital loss forward indefinitely, and
       // resetting either would destroy the carryover this design exists to create.
       'usShortTermCapitalGainsYTD', 'usNetInvestmentIncomeYTD', 'usPenaltyYTD',
       // design 83 G7 step 3b — the §1250 depreciation slice; per-year like every gain bucket
       'usUnrecaptured1250GainYTD',
       // design 86 G5 — the SIGNED per-year passive results. The suspended-loss POOL
       // (usPassiveLossCarryforward) is deliberately NOT here: it must survive.
       'usPassiveActivityIncomeYTD', 'usForeignPassiveActivityIncomeYTD',
       'usSourcePassiveActivityUsdYTD',
       // design 86 G3 error 1 — the year's §163(d) investment interest. Its POOL
       // (usInvestmentInterestCarryforward) is deliberately not here either: §163(d)(2)
       // carries the disallowed excess forward indefinitely.
       'usInvestmentInterestYTD',
       // design 69 — self-employment tax (SECA) accumulators
       'usSeEarningsYTD', 'usSsWagesYTD',
       // design 144 phase 4 — the year's dependent care paid (§21); written only with dependents
       'usDependentCareYTD',
       // design 134 step 4e — the year's §199A inputs. The qualified business LOSS carried
       // forward (usQbiLossCarryforward) is deliberately not here: §199A(c)(2) carries it.
       'usQbiYTD', 'usQbiW2WagesYTD', 'usQbiUbiaYTD',
       // #796 — a self-employed job's QBI, qualified and specified-service.
       'usQbiJobYTD', 'usQbiSstbYTD',
       // Design 95 phase 5 — payroll withholding, credited against the liability
       // below and then reset with the rest. It was written by the wages reducer and
       // read by NOTHING before this phase, and was not even in this list, so it
       // accumulated monotonically for the life of the run.
       'usWithheldYTD',
       'foreignGeneralIncomeYTD', 'foreignPassiveIncomeYTD', 'usSourceOrdinaryUsdYTD', 'usSourceCapGainsUsdYTD',
       // design 90 §4.5 — the capital-gain component of each basket. Per-year like the
       // baskets they slice; the §1212(b) POOLS above are the things that survive.
       'foreignGeneralCapGainsYTD', 'foreignPassiveCapGainsYTD',
       'usSourceGeneralCapGainsUsdYTD', 'usSourcePassiveCapGainsUsdYTD',
       // design 83 G3 — re-sourced income, split by §904 category
       'usSourceGeneralUsdYTD', 'usSourcePassiveUsdYTD',
       // design 83 G10 part 2 — treaty-rate-capped subsets of usSourceOrdinaryUsdYTD
       'usSourceDividendsUsdYTD', 'usSourceInterestUsdYTD',
       // design 52 §4.4 — the AU liability staged for THIS US return, unapportioned.
       // Resets with the rest: the US settle consumes it, splits it by full-year basket
       // income, and banks whatever the limitation could not absorb into the vintages.
       'ftcCurrentForeignTax',
       // Pre-split staging fields, kept in the reset so a state saved before the split
       // moved is drained rather than double-counted. `ftcCurrentPassive` is written again
       // by design 143 phase 2c: the AU tax on CGT event I1, staged straight to passive.
       'ftcCurrentGeneral', 'ftcCurrentPassive', 'ftcCurrentResourced',
       // design 63 §6.5 — heir-paid NE inheritance tax (reporting bucket; debited at the inheritance date)
       'neInheritanceTaxYTD',
       // design 86 G7 / P8 — §988 exchange gain/loss on foreign-currency debt. All
       // three are per-year: §988 gain and loss are ordinary and current, with no
       // carryforward of their own (a loss that outruns income becomes an NOL, which
       // this model does not have — stated in design 86 §3 "Out of scope").
       'usSection988GainYTD', 'usSection988LossYTD', 'usSection988DisallowedLossYTD',
       // design 150 — the year's §1296 inclusion (a tag inside usOrdinaryIncomeYTD) and its
       // deduction. Per-year: the running sum that limits the deduction lives on each lot.
       'usPficInclusionYTD', 'usPficDeductionYTD',
       // #792 — the year's signed bond interest. Per-year: the regulation's carryforward
       // of an unabsorbed deflation adjustment is not modelled (us-tax-rates-base.js).
       'usBondInterestYTD',
       // #859 — the year's interest in federal AGI that the state base leaves out (Treasury
       // interest net of out-of-state muni interest), for the state NOL. Written only in a
       // plan with business-income rows, and only when non-zero.
       'usStateExemptInterestYTD']);

/**
 * Per-person US accumulator maps reset after each US settlement (design 95 §7.3).
 *
 * `k401ContributionsYTD` is `{ personKey: { deferral, additions } }` — §402(g) and
 * §414(v) measure the employee's own deferrals, §415(c) measures all annual
 * additions including the employer's. Both are per TAXABLE YEAR, so both die here.
 *
 * Without this reset the totals accumulate for the life of the run and §415(c)
 * silently strangles every contribution once the balance passes the annual-additions
 * limit — which is exactly what the golden caught on the first run of phase 3.
 */
export const PER_PERSON_US_FIELDS = ['k401ContributionsYTD'];

/**
 * Per-person US accumulators that reset to a plain 0 rather than to an object.
 *
 * `auPersonEarnedIncomeYTD` is AU-named because the AU classifier books it, but its only
 * reader is the §911 cap in `_computeFeie`, which the US settle runs on the calendar year.
 * Reset by the AU settle it held only July–December at 31 December, and the exclusion was
 * about half what it should be (#851).
 */
export const PER_PERSON_US_SCALAR_FIELDS = ['usSsWagesByPersonYTD', 'auPersonEarnedIncomeYTD',
  // Design 144 phase 4 — net SE earnings per person, for §21(d). Only in a plan with dependents.
  'usSeEarningsByPersonYTD'];


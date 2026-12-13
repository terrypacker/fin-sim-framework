/*
 * Copyright (c) 2026 Terry Packer.
 *
 * Licensed under the Apache License, Version 2.0 (the "License");
 * you may not use this file except in compliance with the License.
 * You may obtain a copy of the License at
 *
 *     http://www.apache.org/licenses/LICENSE-2.0
 */

import { TAX_FX_PAIR }  from '../tax-fx.js';
import { taxYearLabel } from '../tax-year-label.js';

/**
 * StateTaxDocumentReporter (design 34 Phase 2).
 *
 * Renders a STATE_TAX_SETTLE_APPLY journal entry as a TaxDocument for the
 * timeline tax-document modal — the state analog of TaxDocumentRegistry, but a
 * single generic formatter: the per-state-per-year rates module already emits a
 * structured `lineItems` array in its result, so there is no need for
 * per-state-per-year document modules. The state and year ride on the
 * settlement's `taxDetail`.
 *
 * Returns null when the entry carries no state taxDetail (e.g. no residency
 * state configured) — the settle handler already skips emitting in that case.
 */
export class StateTaxDocumentReporter {
  /**
   * @param {object} journalEntry - a STATE_TAX_SETTLE_APPLY entry
   * @returns {object|null} TaxDocument
   */
  generate(journalEntry) {
    const taxDetail = journalEntry?.action?.data?.taxDetail;
    if (!taxDetail || !taxDetail.stateCode) return null;

    const taxYear = taxDetail.taxYear ?? new Date(journalEntry.date).getUTCFullYear();
    const grossTax = (taxDetail.ordinaryTax ?? 0) + (taxDetail.capitalGainsTax ?? 0);
    const inputs   = taxDetail.inputs ?? {};
    const fxRate   = journalEntry?.action?.data?.fxRate;

    const partYear = taxDetail.partYear ?? null;
    const form = partYear
      ? `${taxDetail.stateCode} Part-Year Resident Income Tax (${_day(partYear.fromMs)} to ${_day(partYear.toMs)})`
      : `${taxDetail.stateCode} State Income Tax`;
    const sections = this._sections(taxDetail, grossTax);
    if (partYear) sections.push(_partYearSection(taxDetail.stateCode, partYear));

    return {
      title:        `${form} — ${taxYearLabel('US', taxYear)}`,
      country:      'US',
      state:        taxDetail.stateCode,
      taxYear,
      // The state return is USD-only, but its base comes from FX-normalized
      // federal accumulators, so it reports the same rate (see taxFxRate).
      ...(fxRate != null ? { fxRate, fxPair: TAX_FX_PAIR } : {}),
      filingStatus: taxDetail.filingStatus ?? 'Married Filing Jointly',
      sections,
      ...(partYear ? { notes: PART_YEAR_NOTES } : {}),
      summary: {
        grossIncome: (inputs.ordinaryIncome ?? 0)
          + Math.max(0, inputs.pensionIncome ?? 0)
          + Math.max(0, inputs.capitalGains ?? 0),
        grossTax,
        credits:       0,
        netLiability:  taxDetail.netLiability ?? 0,
        effectiveRate: taxDetail.effectiveRate ?? 0,
        marginalRate:  taxDetail.marginalRate ?? 0,
      },
    };
  }

  /**
   * Split the rate module's flat `lineItems` into Income and Tax Computation
   * sections, mirroring Form 1040 (design 71 §11.3).
   *
   * This is not cosmetic. A single mixed section cannot be checked: income lines and
   * tax lines summed together mean nothing. Split, each section foots — income lines
   * arrive at Taxable Income, tax lines arrive at Gross Tax — and the generic
   * worksheet verifier applies to state returns with no state-specific rules.
   *
   * A `Gross Tax` line replaces the module's `Net State Tax Liability` line: no state
   * credits are modeled, so the two are equal, and `Gross Tax` is the label the
   * footing check keys on. Net liability is not lost — it is the Summary block's
   * headline, which is where the federal documents put it too.
   */
  _sections(taxDetail, grossTax) {
    const items  = taxDetail.lineItems ?? [];
    const br     = taxDetail.brackets ?? {};
    const pick   = labels => items.filter(li => labels.includes(li.label));

    const income = pick([
      'State Ordinary Income', 'Pension/Retirement Income', 'Pension Excluded',
      'Social Security (taxable)', 'Capital Gains (in ordinary)',
      'Standard Deduction', 'Taxable Income',
    ]);

    const computation = [
      ...pick(['Tax on Ordinary Income']).map(li => ({ ...li, bands: br.ordinary })),
      ...pick(['Capital Gains Tax (alternative)']).map(li => ({ ...li, flat: br.capitalGains ?? undefined })),
      // Design 145: Nebraska Schedule III taxes the whole year's income, then keeps the
      // Nebraska share; this line removes the rest, so the lines still foot to Gross Tax.
      ...pick(['Nonresident-Period Share of Tax']),
      { label: 'Gross Tax', amount: grossTax },
    ];

    // Fall back to the module's own flat list if the labels ever diverge from what
    // this reporter expects — a mislabeled line must not silently vanish from the
    // document. Losing a line is far worse than an unsplit section.
    if (income.length + computation.length - 1 < items.length - 1) {
      return [{ heading: `${taxDetail.stateCode} Resident Return`, lineItems: items }];
    }

    return [
      { heading: 'Income',          lineItems: income },
      { heading: 'Tax Computation', lineItems: computation },
    ];
  }
}

// ─── Part-year (design 145) ───────────────────────────────────────────────────

/** What a part-year return here leaves out, stated on the document (design 145 §5, Q1, Q3). */
const PART_YEAR_NOTES = Object.freeze([
  'Part-year return: income while resident in the state, against the whole year\'s income '
    + '(income while abroad included, as if a full-year resident) for the ratio.',
  'Not modelled: income from sources in the state received while not resident (rent, '
    + 'business or farm income there), which the state also taxes (design 145 Q1, a later phase).',
  'The household moves together: a joint return with only one spouse part-year resident is '
    + 'out of scope (design 145 Q3).',
]);

const METHOD_LABEL = Object.freeze({
  'prorate-deductions': 'Standard deduction × ratio (Form N-15 lines 37, 40b)',
  'tax-times-ratio':    'Whole-year tax × ratio (Schedule III lines 4, 9)',
});

/**
 * The ratio worksheet. `WORKSHEET` and `RATE` rows are intermediates, outside every footing
 * sum (tax-worksheet-export §13).
 */
function _partYearSection(stateCode, partYear) {
  return {
    heading: 'Part-Year Ratio',
    lineItems: [
      { label: `${stateCode} Income (state period)`, amount: partYear.stateAgi, rowType: 'WORKSHEET' },
      { label: 'Total Income (whole year)',          amount: partYear.totalAgi, rowType: 'WORKSHEET' },
      { label: `Ratio — ${METHOD_LABEL[partYear.method] ?? 'no income tax'}`, amount: partYear.ratio, rowType: 'RATE' },
      ...(partYear.fullYearTax != null
        ? [{ label: 'Tax on Whole-Year Income', amount: partYear.fullYearTax, rowType: 'WORKSHEET' }]
        : []),
    ],
  };
}

/** A UTC day as `YYYY-MM-DD`. */
function _day(ms) {
  return new Date(ms).toISOString().slice(0, 10);
}

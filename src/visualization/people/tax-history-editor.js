/*
 * Copyright (c) 2026 Terry Packer.
 *
 * Licensed under the Apache License, Version 2.0 (the "License");
 * you may not use this file except in compliance with the License.
 * You may obtain a copy of the License at
 *
 *     http://www.apache.org/licenses/LICENSE-2.0
 */

import { BaseComponent } from '../components/base-component.js';
import { buildRowListEditor } from '../components/row-list-editor.js';
import { usStateOptionPairs } from '../../finance/tax/state/us-states.js';

/**
 * tax-history-editor.js — what the household earned, and paid in tax, before the plan starts
 * (issue #897): US prior returns, and the first tax year's income to date per country.
 *
 * Prior returns are a list, one row per year. Income to date is the other way round: the
 * figures run down and the people across, because there are up to nineteen figures and one or two
 * people, and a payslip is read down. A person whose column is left blank has no row.
 *
 * Save runs the loader's own checks (`replaceScenarioTaxHistory`) and shows what it refuses.
 */

/** The prior-returns columns, as the help generator reads them. `dataId` is `prior_<field>`. */
export const PRIOR_RETURN_FORM_FIELDS = Object.freeze([
  { field: 'year',               label: 'Year',                 kind: 'number' },
  { field: 'taxableIncome',      label: 'Taxable Income',       kind: 'number' },
  { field: 'stateCode',          label: 'State',                kind: 'select' },
  { field: 'stateTaxableIncome', label: 'State Taxable Income', kind: 'number' },
  { field: 'stateNolBase',       label: 'State NOL Base',       kind: 'number' },
  { field: 'stateRatio',         label: 'State Ratio',          kind: 'number' },
  { field: 'stateCredits',       label: 'State Credits',        kind: 'number' },
]);

const money = (field, label) => ({ field, label, kind: 'number' });

/** One line per column of `usIncomeToDate`, in USD. A cell's id is `us_<field>`. */
export const US_INCOME_FORM_FIELDS = Object.freeze([
  money('wages',                   'Taxable Wages'),
  money('socialSecurityWages',     'Social Security Wages'),
  money('selfEmployment',          'Self-Employment Profit'),
  money('qualifiedBusinessIncome', 'of which Qualified Business Income'),
  money('investmentIncome',        'Interest and Dividends'),
  money('stateExemptInterest',     'of which Treasury Interest'),
  money('retirementIncome',        'IRA, 401(k) and Pension'),
  money('socialSecurity',          'Social Security Benefits'),
  money('otherIncome',             'Other Income'),
  money('adjustments',             'Deductible Contributions'),
  money('shortTermGain',           'Short-Term Gain'),
  money('longTermGain',            'Long-Term Gain'),
  money('foreignWages',            'Australian Wages (USD)'),
  money('foreignInvestmentIncome', 'Australian Interest and Dividends (USD)'),
  money('foreignTaxPaid',          'Australian Tax on Those (USD)'),
  money('k401Deferral',            '401(k): Your Deferrals'),
  money('k401Employer',            '401(k): Employer'),
  money('federalTaxPaid',          'Federal Tax Paid'),
  money('stateTaxPaid',            'State Tax Paid'),
]);

/** One line per column of `auIncomeToDate`, in AUD. A cell's id is `au_<field>`. */
export const AU_INCOME_FORM_FIELDS = Object.freeze([
  money('income',            'Assessable Income'),
  money('usSourceIncome',    'of which from the US'),
  money('frankedDividends',  'Franked Dividends'),
  money('frankingCredits',   'Franking Credits'),
  money('discountGain',      'Gains Held 12 Months or More'),
  money('otherGain',         'Other Gains'),
  money('employerSuper',     'Super: Employer'),
  money('otherConcessional', 'Super: Other Concessional'),
  money('nonConcessional',   'Super: Non-Concessional'),
  money('taxPaid',           'Tax Paid'),
]);

const PRIOR_EXTRAS = {
  year:         { width: '0.7fr', step: '1', min: '1900', placeholder: 'year' },
  stateCode:    { type: 'select', width: '0.9fr', options: () => usStateOptionPairs({ blankLabel: '—' }) },
  stateNolBase: { placeholder: 'state income' },
  stateRatio:   { width: '0.7fr', step: '0.0001', min: '0', max: '1', placeholder: '1' },
  stateCredits: { min: '0', placeholder: 'personal' },
};

export class TaxHistoryEditor extends BaseComponent {
  /**
   * @param {object} o
   * @param {HTMLElement} o.container
   * @param {{usPriorReturns: Array, usIncomeToDate: Array, auIncomeToDate: Array}} o.tables
   *        the scenario's rows (copied, never mutated)
   * @param {Array<{id: string, name?: string}>} o.people
   * @param {{us: boolean, au: boolean}} o.show  the income tables to draw (`incomeToDateTables`)
   * @param {string|Date|null} [o.simStart]
   * @param {function(object): string[]} o.onSave  writes the tables; returns the problems that
   *        stopped it (empty on success)
   */
  constructor({ parent, container, tables, people = [], show = { us: false, au: false }, simStart = null, onSave }) {
    super({ parent });
    this._container = container;
    this._prior  = (tables?.usPriorReturns ?? []).map(r => ({ ...r }));
    this._people = (people ?? []).filter(p => p?.id != null);
    this._us = this._byPerson(tables?.usIncomeToDate);
    this._au = this._byPerson(tables?.auIncomeToDate);
    this._show = show;
    this._simStart = simStart == null ? null : new Date(simStart);
    this.onSave = onSave ?? null;
  }

  /** A working row per person. One naming nobody is kept, so Save can say so. */
  _byPerson(rows) {
    const out = (rows ?? []).map(r => ({ ...r }));
    for (const p of this._people) if (!out.some(r => r.personId === p.id)) out.push({ personId: p.id });
    return out;
  }

  render() {
    const el = this._getTemplate('tpl-tax-history-editor');
    const fields = el.querySelector('[data-id="fields"]');
    const until = this._simStart && Number.isFinite(this._simStart.getTime())
      ? this._simStart.toISOString().slice(0, 10) : 'the plan\'s start';

    if (this._show.us) fields.appendChild(this._section('us',
      `US income from 1 January to ${until}, in USD`, this._incomeTable('us', US_INCOME_FORM_FIELDS, this._us)));
    if (this._show.au) fields.appendChild(this._section('au',
      `Australian income from 1 July to ${until}, in AUD`, this._incomeTable('au', AU_INCOME_FORM_FIELDS, this._au)));

    const prior = buildRowListEditor({
      rows:      this._prior,
      columns:   PRIOR_RETURN_FORM_FIELDS.map(f => ({
        field: f.field, label: f.label, dataId: `prior_${f.field}`, step: '1', ...PRIOR_EXTRAS[f.field] })),
      newRow:    () => ({ year: this._nextPriorYear() }),
      addLabel:  '+ Add Year',
      emptyText: 'No earlier returns. Only a plan with business income reads them.',
    });
    prior.classList.add('prior-returns-table');
    fields.appendChild(this._section('prior', 'US returns of earlier years', prior));

    const errorEl = el.querySelector('[data-id="error"]');
    this.listen(el.querySelector('[data-id="saveBtn"]'), 'click', () => {
      const problems = this.onSave ? this.onSave(this.readTables()) : [];
      errorEl.textContent   = problems.join('\n');
      errorEl.style.display = problems.length > 0 ? '' : 'none';
    });

    this._container.replaceChildren(el);
    this._rootEl = el;
  }

  /** The year before the earliest one listed; the year before the plan when there is none. */
  _nextPriorYear() {
    const years = this._prior.map(r => Number(r.year)).filter(Number.isInteger);
    if (years.length > 0) return Math.min(...years) - 1;
    const start = this._simStart?.getUTCFullYear();
    return Number.isInteger(start) ? start - 1 : null;
  }

  _section(id, title, body) {
    const wrap = document.createElement('div');
    wrap.className  = 'tax-history-section';
    wrap.dataset.id = `section-${id}`;
    const head = document.createElement('div');
    head.className = 'tax-history-title';
    head.textContent = title;
    wrap.append(head, body);
    return wrap;
  }

  /** Figures down, people across. Each cell writes straight into its person's working row. */
  _incomeTable(prefix, formFields, rows) {
    const grid = document.createElement('div');
    grid.className = 'tax-history-grid';
    grid.style.gridTemplateColumns = `minmax(200px, 1.6fr) repeat(${Math.max(1, rows.length)}, minmax(110px, 1fr))`;
    const text = (t) => {
      const span = document.createElement('span');
      span.className = 'age-band-col-label';
      span.textContent = t;
      return span;
    };
    const nameOf = (r) => this._people.find(p => p.id === r.personId)?.name || r.personId;
    grid.append(text(''), ...rows.map(r => text(nameOf(r))));
    for (const f of formFields) {
      grid.appendChild(text(f.label));
      for (const row of rows) {
        const input = document.createElement('input');
        input.type      = 'number';
        input.step      = 'any';
        input.className = 'age-band-input';
        input.dataset.id     = `${prefix}_${f.field}`;
        input.dataset.person = row.personId;
        input.setAttribute('aria-label', `${f.label}, ${nameOf(row)}`);
        input.value = row[f.field] ?? '';
        input.addEventListener('input', () => {
          row[f.field] = input.value === '' ? null : Number(input.value);
        });
        grid.appendChild(input);
      }
    }
    return grid;
  }

  /** The three tables as edited. */
  readTables() {
    const copy = (rows) => rows.map(r => ({ ...r }));
    return { usPriorReturns: copy(this._prior), usIncomeToDate: copy(this._us), auIncomeToDate: copy(this._au) };
  }
}

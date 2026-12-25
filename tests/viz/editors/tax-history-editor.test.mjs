/*
 * Copyright (c) 2026 Terry Packer.
 *
 * Licensed under the Apache License, Version 2.0 (the "License");
 * you may not use this file except in compliance with the License.
 * You may obtain a copy of the License at
 *
 *     http://www.apache.org/licenses/LICENSE-2.0
 */

/** Issue #897 — the Tax History form: income before the plan starts, and prior US returns. */

import { loadHtml, makeMockContainer } from '../../helpers/viz-utils.js';
import { TaxHistoryEditor } from '../../../src/visualization/people/tax-history-editor.js';

const PEOPLE = [{ id: 'a', name: 'Ann' }, { id: 'b', name: 'Bob' }];

function editorFor({ tables = {}, show = { us: true, au: false }, onSave = () => [] } = {}) {
  const editor = new TaxHistoryEditor({ container: makeMockContainer(), tables, people: PEOPLE, show,
    simStart: '2026-10-30', onSave });
  editor.render();
  return editor;
}
const cell = (root, id, person) => root.querySelector(`[data-id="${id}"][data-person="${person}"]`);
const type = (input, value, event = 'input') => { input.value = value; input.dispatchEvent(new Event(event)); };

describe('Tax History editor (#897)', () => {
  beforeEach(() => loadHtml('../../index.html'));

  test('draws a column per person and only the income tables the plan can use', () => {
    const root = editorFor({ tables: { usIncomeToDate: [{ personId: 'b', wages: 100, federalTaxPaid: 20 }] } })._rootEl;
    expect(cell(root, 'us_wages', 'a').value).toBe('');
    expect(cell(root, 'us_wages', 'b').value).toBe('100');
    expect(cell(root, 'us_wages', 'b').getAttribute('aria-label')).toBe('Taxable Wages, Bob');
    expect(root.querySelector('[data-id="section-us"]').textContent).toMatch(/2026-10-30, in USD/);
    expect(root.querySelector('[data-id="section-au"]')).toBeNull();
    expect(root.querySelector('[data-id="section-prior"]')).not.toBeNull();
  });

  test('Save hands over every table as edited, without touching the scenario\'s rows', () => {
    const rows = [{ personId: 'a', wages: 1, federalTaxPaid: 0 }];
    let saved = null;
    const root = editorFor({ tables: { usIncomeToDate: rows }, show: { us: true, au: true },
      onSave: t => { saved = t; return []; } })._rootEl;
    type(cell(root, 'us_wages', 'a'), '250');
    type(cell(root, 'au_taxPaid', 'b'), '0');
    root.querySelector('[data-id="section-prior"] [data-id="addRow"]').click();
    type(root.querySelector('[data-id="prior_taxableIncome"]'), '-500', 'change');
    root.querySelector('[data-id="saveBtn"]').click();
    expect(saved.usIncomeToDate.find(r => r.personId === 'a').wages).toBe(250);
    expect(saved.auIncomeToDate.find(r => r.personId === 'b').taxPaid).toBe(0);
    expect(saved.usPriorReturns).toHaveLength(1);
    expect(saved.usPriorReturns[0]).toMatchObject({ year: 2025 });
    expect(Number(saved.usPriorReturns[0].taxableIncome)).toBe(-500);
    expect(rows[0].wages).toBe(1);
  });

  test('a refused Save shows why', () => {
    const root = editorFor({ onSave: () => ['wages need federalTaxPaid'] })._rootEl;
    root.querySelector('[data-id="saveBtn"]').click();
    const err = root.querySelector('[data-id="error"]');
    expect(err.style.display).toBe('');
    expect(err.textContent).toMatch(/federalTaxPaid/);
  });
});

/*
 * Copyright (c) 2026 Terry Packer.
 *
 * Licensed under the Apache License, Version 2.0 (the "License");
 * you may not use this file except in compliance with the License.
 * You may obtain a copy of the License at
 *
 *     http://www.apache.org/licenses/LICENSE-2.0
 */

/** Issue #897 — writing the tax-history tables onto the scenario record. */

import { test } from 'node:test';
import assert   from 'node:assert/strict';

import { listTaxHistory, incomeToDateTables, replaceScenarioTaxHistory, deletePersonTaxHistory, PRIOR_RETURN_NUMBERS }
  from '../../src/scenarios/scenario-tax-history.js';
import { mergeRecordEdits } from '../../src/scenarios/record-edits.js';
import { US_INCOME_TO_DATE_COLUMNS, AU_INCOME_TO_DATE_COLUMNS } from '../../src/finance/tax/income-to-date.js';
import { US_INCOME_FORM_FIELDS, AU_INCOME_FORM_FIELDS, PRIOR_RETURN_FORM_FIELDS }
  from '../../src/visualization/people/tax-history-editor.js';

const plan = (o = {}) => ({ simStart: '2026-10-30', persons: [{ id: 'a' }, { id: 'b' }],
  toolsets: ['US_RETIREMENT', 'AU_RETIREMENT'], ...o });

test('TH-1: blanks are dropped, numbers stored as numbers, and a person with no figure has no row', () => {
  const s = plan();
  assert.deepEqual(replaceScenarioTaxHistory(s, {
    usIncomeToDate: [{ personId: 'a', wages: '90000', investmentIncome: '', federalTaxPaid: 0 }, { personId: 'b', wages: null }],
    auIncomeToDate: [{ personId: 'b', otherGain: 0 }],
    usPriorReturns: [{ year: '2025', taxableIncome: 50, stateCode: '' }, { year: 2024, taxableIncome: -5 }],
  }), []);
  assert.deepEqual(s.usIncomeToDate, [{ personId: 'a', wages: 90000, federalTaxPaid: 0 }]);
  assert.deepEqual(s.auIncomeToDate, [{ personId: 'b', otherGain: 0 }], 'a 0 is a figure');
  assert.deepEqual(s.usPriorReturns, [{ year: 2024, taxableIncome: -5 }, { year: 2025, taxableIncome: 50 }]);
  assert.deepEqual(replaceScenarioTaxHistory(s, {}), []);
  assert.deepEqual([s, listTaxHistory(s)], [plan(), { usPriorReturns: [], usIncomeToDate: [], auIncomeToDate: [] }]);
});

test('TH-2: a problem in one table writes none of them', () => {
  const s = plan();
  const problems = replaceScenarioTaxHistory(s, { usIncomeToDate: [{ personId: 'a', wages: 5 }],
    usPriorReturns: [{ year: 2025, taxableIncome: 5 }] });
  assert.match(problems.join(), /federalTaxPaid/);
  assert.deepEqual(s, plan());
});

test('TH-3: an income table is offered mid-year, and whenever it has rows', () => {
  assert.deepEqual(incomeToDateTables(plan()), { us: true, au: true });
  assert.deepEqual(incomeToDateTables(plan({ simStart: '2026-01-01' })), { us: false, au: true });
  assert.deepEqual(incomeToDateTables(plan({ simStart: new Date(Date.UTC(2026, 6, 1)) })), { us: true, au: false });
  assert.deepEqual(incomeToDateTables(plan({ toolsets: ['US_RETIREMENT'] })), { us: true, au: false });
  assert.equal(incomeToDateTables(plan({ simStart: '2026-01-01', usIncomeToDate: [{ personId: 'a' }] })).us, true);
});

test('TH-4: a node Save carries the tables, and deleting a person drops their rows', () => {
  const live = plan({ params: [], usIncomeToDate: [{ personId: 'a', wages: 1, federalTaxPaid: 0 }, { personId: 'b', otherIncome: 1 }],
    auIncomeToDate: [{ personId: 'b', otherGain: 1 }], usPriorReturns: [{ year: 2025, taxableIncome: 1 }] });
  const stored = mergeRecordEdits(plan({ params: [] }), live);
  assert.deepEqual(listTaxHistory(stored), listTaxHistory(live));
  deletePersonTaxHistory(live, 'b');
  assert.deepEqual(live.usIncomeToDate.map(r => r.personId), ['a']);
  assert.equal('auIncomeToDate' in live, false);
});

test('TH-5: the form has a line for every column the tables read', () => {
  const names = (fields) => fields.map(f => f.field).sort();
  assert.deepEqual(names(US_INCOME_FORM_FIELDS), Object.keys(US_INCOME_TO_DATE_COLUMNS).sort());
  assert.deepEqual(names(AU_INCOME_FORM_FIELDS), Object.keys(AU_INCOME_TO_DATE_COLUMNS).sort());
  assert.deepEqual(names(PRIOR_RETURN_FORM_FIELDS), ['year', 'stateCode', ...PRIOR_RETURN_NUMBERS].sort());
});

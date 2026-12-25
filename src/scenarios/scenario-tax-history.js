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
 * Authoring the tax history: `cfg.usPriorReturns` (design 134 Q31, #860), `cfg.usIncomeToDate`
 * and `cfg.auIncomeToDate` (design 152). Issue #897. One store, like `cfg.dependents`: the
 * serializer reads the lists off the active scenario record and the loader validates them.
 */

import { validateUsPriorReturns } from '../finance/payroll/business-income.js';
import { validateUsIncomeToDate, validateAuIncomeToDate,
  US_INCOME_TO_DATE_COLUMNS, AU_INCOME_TO_DATE_COLUMNS } from '../finance/tax/income-to-date.js';

/** The number columns of a prior-return row; `year` and `stateCode` are the other two. */
export const PRIOR_RETURN_NUMBERS = Object.freeze(
  ['taxableIncome', 'stateTaxableIncome', 'stateNolBase', 'stateRatio', 'stateCredits']);

const TABLES = Object.freeze(['usPriorReturns', 'usIncomeToDate', 'auIncomeToDate']);
const given = (v) => v != null && v !== '';

/** The scenario's three tables, each a list, never null. */
export function listTaxHistory(scenario) {
  return Object.fromEntries(TABLES.map(t => [t, Array.isArray(scenario?.[t]) ? scenario[t] : []]));
}

/**
 * Which income-to-date tables the plan can use: a country's, when the plan starts part-way
 * through its tax year. One that already has rows is always offered, or rows left behind by a
 * change of start date would stop the plan loading with nowhere to remove them.
 *
 * @returns {{us: boolean, au: boolean}}
 */
export function incomeToDateTables(scenario) {
  const start = new Date(scenario?.simStart ?? NaN);
  const midYear = (month) => Number.isFinite(start.getTime())
    && !(start.getUTCMonth() === month && start.getUTCDate() === 1);
  const has = (id) => (scenario?.toolsets ?? []).some(t => String(t).split('_').includes(id));
  return {
    us: scenario?.usIncomeToDate?.length > 0 || (midYear(0) && has('US')),
    au: scenario?.auIncomeToDate?.length > 0 || (midYear(6) && has('AU')),
  };
}

/** `r` with its given number columns as numbers and its blank ones gone; other keys kept. */
function storedNumbers(r, columns) {
  const out = { ...r };
  for (const c of columns) {
    if (!given(out[c])) delete out[c];
    else out[c] = Number(out[c]);
  }
  return out;
}

/** An income row with no figure in it is no row. A 0 is a figure: it says "none". */
const incomeRows = (rows, columns) => (rows ?? []).map(r => storedNumbers(r, Object.keys(columns)))
  .filter(r => Object.keys(columns).some(c => given(r[c])));

/**
 * Replace the three tables, after the loader's own checks. All or nothing: a problem in any
 * table writes none of them. An empty table removes its key.
 *
 * @param {object} scenario the active scenario record
 * @param {{usPriorReturns?: Array, usIncomeToDate?: Array, auIncomeToDate?: Array}} tables
 * @param {Array<{id: string}>} [persons] the plan's people as they stand now
 * @returns {string[]} the problems; empty when the tables were written
 */
export function replaceScenarioTaxHistory(scenario, tables, persons = scenario?.persons ?? []) {
  const next = {
    usPriorReturns: (tables.usPriorReturns ?? []).map(r => {
      const out = storedNumbers(r, ['year', ...PRIOR_RETURN_NUMBERS]);
      if (!given(out.stateCode)) delete out.stateCode;
      return out;
    }).sort((a, b) => (a.year ?? 0) - (b.year ?? 0)),
    usIncomeToDate: incomeRows(tables.usIncomeToDate, US_INCOME_TO_DATE_COLUMNS),
    auIncomeToDate: incomeRows(tables.auIncomeToDate, AU_INCOME_TO_DATE_COLUMNS),
  };
  const errors = [
    ...validateUsPriorReturns(next.usPriorReturns),
    ...validateUsIncomeToDate(next.usIncomeToDate, persons, scenario.simStart),
    ...validateAuIncomeToDate(next.auIncomeToDate, persons, scenario.simStart),
  ];
  if (errors.length > 0) return errors;
  for (const t of TABLES) {
    if (next[t].length > 0) scenario[t] = next[t];
    else delete scenario[t];
  }
  return [];
}

/** Drop a deleted person's income rows: a row naming no person stops the next load. */
export function deletePersonTaxHistory(scenario, personId) {
  for (const t of ['usIncomeToDate', 'auIncomeToDate']) {
    if (!Array.isArray(scenario?.[t])) continue;
    const kept = scenario[t].filter(r => r?.personId !== personId);
    if (kept.length > 0) scenario[t] = kept;
    else delete scenario[t];
  }
}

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
 * income-to-date.js — what the household earned, and paid in tax, in the plan's first tax year
 * before the plan starts (issue #891).
 *
 * A run that starts part-way through a tax year opens every year-to-date accumulator at 0, so
 * its first return is computed on the stub alone: the lowest brackets, the 0% gains band and the
 * Social Security wage base all look unused. These two tables fill the accumulators instead.
 * Nothing else is new: the settle prices the whole year, credits the tax already paid, charges
 * or refunds the balance, and resets everything, as it does for income the run earned itself.
 *
 * One flat row per person per country, every amount column additive (none is an "of which")
 * except where its comment says so. A table per country, as the prior-returns tables are:
 *
 *   `cfg.usIncomeToDate`  USD, 1 January to the plan's start
 *   `cfg.auIncomeToDate`  AUD, 1 July to the plan's start
 *
 * Kept a leaf (no imports), as `business-income.js` is.
 */

/** Amount columns of `usIncomeToDate`. `signed` ones may be negative. */
export const US_INCOME_TO_DATE_COLUMNS = Object.freeze({
  wages:                 {},               // taxable wages, W-2 box 1: after pre-tax deferrals
  socialSecurityWages:   {},               // W-2 box 3 uncapped / box 5; default `wages`
  selfEmployment:        { signed: true }, // net self-employment profit, before the SECA factor
  qualifiedBusinessIncome: {},             // of which: the part of `selfEmployment` that is QBI
  investmentIncome:      {},               // interest and dividends
  stateExemptInterest:   {},               // of which: Treasury interest a state cannot tax
  retirementIncome:      {},               // taxable IRA, 401(k) and pension payments
  socialSecurity:        {},               // gross benefits
  otherIncome:           { signed: true }, // any other ordinary income
  adjustments:           {},               // above-the-line deductions (deductible IRA, HSA)
  shortTermGain:         { signed: true },
  longTermGain:          { signed: true },
  foreignWages:          {},               // pay for work done in Australia, in USD
  foreignInvestmentIncome: {},             // Australian interest and dividends, in USD
  foreignTaxPaid:        {},               // Australian tax on that income, in USD
  k401Deferral:          {},               // the employee's own elective deferrals
  k401Employer:          {},               // the employer's contributions
  federalTaxPaid:        {},               // withheld + estimated, Social Security and Medicare included
  stateTaxPaid:          {},               // withheld + estimated
});

/** Amount columns of `auIncomeToDate`. */
export const AU_INCOME_TO_DATE_COLUMNS = Object.freeze({
  income:                { signed: true }, // assessable income after deductions: pay, interest, unfranked dividends
  frankedDividends:      {},               // the cash received
  frankingCredits:       {},               // the credits attached, from the statements
  discountGain:          { signed: true }, // gains on assets held 12 months or more, before the discount
  otherGain:             { signed: true }, // every other capital gain
  usSourceIncome:        {},               // of which: the part of `income` with a US source
  employerSuper:         {},               // the employer's guarantee contributions
  otherConcessional:     {},               // salary sacrifice and other concessional contributions
  nonConcessional:       {},
  taxPaid:               {},               // PAYG withheld + instalments
});

/**
 * State keys these tables can add that no plan without them opens with. A saved plan's
 * `initialState` carries them, so clearing the table must drop them (`_evictStaleDerivedState`).
 */
export const INCOME_TO_DATE_STATE_KEYS = Object.freeze([
  'usNetInvestmentIncomeYTD', 'usShortTermCapitalGainsYTD', 'usSsWagesByPersonYTD',
  'usSeEarningsByPersonYTD', 'usQbiJobYTD', 'k401ContributionsYTD', 'usWithheldYTD',
  'statePrepaidTaxYTD', 'taxInstalmentsPaid',
]);

const given = (v) => v != null && v !== '';
const num = (v) => (given(v) ? Number(v) : 0);
const cents = (v) => +v.toFixed(2);

function validateTable(rows, { name, columns, personIds, simStart, month, yearStart }) {
  if (rows == null) return [];
  if (!Array.isArray(rows)) return [`${name} must be a list`];
  if (rows.length === 0) return [];
  const errors = [];
  const start = simStart == null ? null : new Date(simStart);
  if (start && start.getUTCMonth() === month && start.getUTCDate() === 1) {
    errors.push(`${name}: the plan starts on ${yearStart}, so no income comes before it in that tax year.`);
  }
  const seen = new Set();
  for (const r of rows) {
    const label = `${name} "${r?.personId ?? '?'}"`;
    if (!personIds.has(r?.personId)) { errors.push(`${label}: personId names no person.`); continue; }
    if (seen.has(r.personId)) errors.push(`${label}: one row per person.`);
    seen.add(r.personId);
    for (const key of Object.keys(r)) {
      // A misspelled column would be income silently missing from the return.
      if (key !== 'personId' && key !== 'source' && !Object.hasOwn(columns, key)) {
        errors.push(`${label}: "${key}" is not a column.`);
      }
    }
    for (const [key, { signed }] of Object.entries(columns)) {
      if (!given(r[key])) continue;
      if (!Number.isFinite(Number(r[key]))) errors.push(`${label}: ${key} must be a number.`);
      else if (!signed && Number(r[key]) < 0) errors.push(`${label}: ${key} cannot be negative.`);
    }
  }
  return errors;
}

/** One column cannot exceed the column it is part of. */
function partErrors(rows, name, part, whole) {
  return (Array.isArray(rows) ? rows : [])
    .filter(r => num(r?.[part]) > Math.max(0, num(r?.[whole])) + 0.005)
    .map(r => `${name} "${r.personId}": ${part} is part of ${whole}, so it cannot be larger.`);
}

/**
 * Every reason `cfg.usIncomeToDate` cannot be read.
 *
 * Tax paid is required beside wages. Left out, the first settle would charge Social Security,
 * Medicare and income tax a second time on pay that already had them withheld.
 */
export function validateUsIncomeToDate(rows, persons, simStart) {
  const name = 'usIncomeToDate';
  const errors = validateTable(rows, { name, columns: US_INCOME_TO_DATE_COLUMNS,
    personIds: new Set((persons ?? []).map(p => p?.id)), simStart, month: 0, yearStart: '1 January' });
  for (const r of Array.isArray(rows) ? rows : []) {
    if (num(r?.wages) > 0 && !given(r.federalTaxPaid)) {
      errors.push(`${name} "${r.personId}": wages need federalTaxPaid (0 if none was withheld).`);
    }
  }
  return [...errors, ...partErrors(rows, name, 'qualifiedBusinessIncome', 'selfEmployment'),
    ...partErrors(rows, name, 'stateExemptInterest', 'investmentIncome')];
}

/** Every reason `cfg.auIncomeToDate` cannot be read. */
export function validateAuIncomeToDate(rows, persons, simStart) {
  const name = 'auIncomeToDate';
  const errors = validateTable(rows, { name, columns: AU_INCOME_TO_DATE_COLUMNS,
    personIds: new Set((persons ?? []).map(p => p?.id)), simStart, month: 6, yearStart: '1 July' });
  for (const r of Array.isArray(rows) ? rows : []) {
    if (num(r?.income) > 0 && !given(r.taxPaid)) {
      errors.push(`${name} "${r.personId}": income needs taxPaid (0 if none was withheld).`);
    }
  }
  return [...errors, ...partErrors(rows, name, 'usSourceIncome', 'income')];
}

const totalOf = (rows, key) => cents(rows.reduce((s, r) => s + num(r[key]), 0));
const byPerson = (rows, value) => Object.fromEntries(rows.map(r => [r.personId, cents(value(r))]));
const ssWagesOf = (r) => (given(r.socialSecurityWages) ? num(r.socialSecurityWages) : num(r.wages));

/**
 * The opening US accumulators, {} without rows. Each amount lands where the run's own income of
 * that kind is booked (`us-tax-module-2026.js`), so the settle cannot tell the two apart.
 *
 * @param {Array<object>} rows `cfg.usIncomeToDate`
 * @param {object} [o]
 * @param {boolean} [o.dependents=false] the plan has dependents: §21(d) then reads SE per person
 */
export function usIncomeToDatePatches(rows, { dependents = false } = {}) {
  if (!(rows?.length > 0)) return {};
  const t = (key) => totalOf(rows, key);
  const foreignWages = t('foreignWages'), foreignInvestment = t('foreignInvestmentIncome');
  const k401 = rows.filter(r => num(r.k401Deferral) + num(r.k401Employer) > 0);
  const short = t('shortTermGain'), qbi = t('qualifiedBusinessIncome');
  return {
    usOrdinaryIncomeYTD: cents(t('wages') + t('selfEmployment') + t('investmentIncome')
      + t('retirementIncome') + 0.85 * t('socialSecurity') + t('otherIncome')
      + foreignWages + foreignInvestment),
    usNegativeIncomeYTD:      t('adjustments'),
    usCapitalGainsYTD:        t('longTermGain'),
    usNetInvestmentIncomeYTD: cents(t('investmentIncome') + foreignInvestment),
    usSeEarningsYTD:          t('selfEmployment'),
    usSsWagesYTD:             cents(rows.reduce((s, r) => s + ssWagesOf(r), 0)),
    usSsWagesByPersonYTD:     byPerson(rows, ssWagesOf),
    foreignGeneralIncomeYTD:  foreignWages,
    foreignPassiveIncomeYTD:  foreignInvestment,
    ftcCurrentForeignTax:     t('foreignTaxPaid'),
    usWithheldYTD:            t('federalTaxPaid'),
    ...(short !== 0 ? { usShortTermCapitalGainsYTD: short } : {}),
    ...(qbi > 0 ? { usQbiJobYTD: qbi } : {}),
    ...(dependents ? { usSeEarningsByPersonYTD: byPerson(rows, r => num(r.selfEmployment)) } : {}),
    // §402(g) and §415(c) are per person per year: what is left of each is what payroll may defer.
    ...(k401.length > 0 ? { k401ContributionsYTD: Object.fromEntries(k401.map(r => [r.personId, {
      deferral: num(r.k401Deferral), additions: cents(num(r.k401Deferral) + num(r.k401Employer)) }])) } : {}),
  };
}

/**
 * The opening state-return accumulators, {} without rows. For a household resident in a taxing
 * state on day one, and taken to have been resident there since 1 January.
 */
export function stateIncomeToDatePatches(rows) {
  if (!(rows?.length > 0)) return {};
  const t = (key) => totalOf(rows, key);
  const prepaid = t('stateTaxPaid');
  return {
    stateOrdinaryIncomeYTD: cents(t('wages') + t('selfEmployment') + t('investmentIncome')
      - t('stateExemptInterest') + t('otherIncome') + t('foreignWages') + t('foreignInvestmentIncome')),
    statePensionIncomeYTD: t('retirementIncome'),
    stateSsIncomeYTD:      t('socialSecurity'),
    stateCapitalGainsYTD:  cents(Math.max(0, t('shortTermGain') + t('longTermGain'))),
    ...(prepaid > 0 ? { statePrepaidTaxYTD: prepaid } : {}),
  };
}

/**
 * Fill the opening AU state in place, a no-op without rows. In place because AU_TAX has just
 * built the per-person maps at 0 and every person must stay in them.
 *
 * @param {object} state the AU_TAX opening state
 * @param {Array<object>} rows `cfg.auIncomeToDate`
 */
export function applyAuIncomeToDate(state, rows) {
  for (const r of rows ?? []) {
    const id = r.personId;
    const discount = num(r.discountGain), gain = cents(discount + num(r.otherGain));
    // s207-20: the credit is assessable income on top of the cash, and an offset.
    state.auPersonOrdinaryIncomeYTD[id] = cents(num(r.income) + num(r.frankedDividends) + num(r.frankingCredits));
    state.auPersonFrankingCreditYTD[id] = num(r.frankingCredits);
    state.auPersonCapitalGainsYTD[id]     = gain;
    state.auPersonDiscountableGainsYTD[id] = discount;
    // The post-1-July-2027 measure of the same gains. No indexation is claimed for them.
    state.auPersonRealCapitalGainsYTD[id] = gain;
    state.auPersonUsSourceOrdinaryAudYTD[id] = num(r.usSourceIncome);
    Object.assign(state.auSuperCapsByPerson[id], {
      concessionalYTD:    cents(num(r.employerSuper) + num(r.otherConcessional)),
      sgYTD:              num(r.employerSuper),
      nonConcessionalYTD: num(r.nonConcessional),
    });
  }
  const paid = totalOf(rows ?? [], 'taxPaid');
  if (paid > 0) state.taxInstalmentsPaid = { AU: paid };
  return state;
}

/**
 * The §911 accumulator, which the model keeps in AUD: `foreignWages` at the plan's opening rate.
 * @param {number} usdAud AUD per USD
 */
export function applyForeignWagesToDate(state, usRows, usdAud) {
  for (const r of usRows ?? []) {
    if (num(r.foreignWages) > 0 && r.personId in state.auPersonEarnedIncomeYTD) {
      state.auPersonEarnedIncomeYTD[r.personId] = cents(num(r.foreignWages) * usdAud);
    }
  }
  return state;
}

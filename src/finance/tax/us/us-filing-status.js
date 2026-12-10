/*
 * Copyright (c) 2026 Terry Packer.
 *
 * Licensed under the Apache License, Version 2.0 (the "License");
 * you may not use this file except in compliance with the License.
 * You may obtain a copy of the License at
 *
 *     http://www.apache.org/licenses/LICENSE-2.0
 */

import { dependentsInYear } from '../../dependents.js';

/**
 * The US filing status (design 144 phase 3). Four of the five §1 statuses; married filing
 * separately is #847.
 *
 *   MFJ    — §1(a), both spouses living, and in the year one of them dies (a joint return is
 *            still made for that year).
 *   QSS    — §2(a), the two tax years after the year of a death, while a dependent son or
 *            daughter (or step-) lives with the survivor all year. §1(a) rates.
 *   HOH    — §2(b), an unmarried filer (configured single, or a survivor past the QSS years)
 *            with a qualifying person. §1(b) rates.
 *   SINGLE — §1(c), otherwise.
 *
 * The status lives in `state.usFilingStatus` only for a plan with dependents: without any,
 * the status is MFJ or SINGLE and `usFilingSingle` already says which, so such a plan gains
 * no state key (design 144 §6.3).
 *
 * `usFilingSingle` stays, as "not MFJ". That is not a shorthand: it is exactly what every
 * threshold that says "a joint return" needs, because a surviving spouse and a head of
 * household make no joint return. §24(h)(3), §199A(e)(2), §461(l)(3)(A)(ii)(II), §3101(b)(2)
 * and §1401(b)(2), and §121(b)(2) each read it unchanged. The ones that give a surviving
 * spouse the joint figure read the status instead: the §1 rates (§1(j)(2)(A)), the standard
 * deduction (§63(c)(2), Rev. Proc. tables "and surviving spouses"), the §1(h) breakpoints
 * and §1411(b)(1).
 */
export const US_FILING_STATUS = Object.freeze({ MFJ: 'MFJ', SINGLE: 'SINGLE', HOH: 'HOH', QSS: 'QSS' });

/** The name each status has on Form 1040. */
export const US_FILING_STATUS_LABEL = Object.freeze({
  MFJ:    'Married Filing Jointly',
  SINGLE: 'Single',
  HOH:    'Head of Household',
  QSS:    'Qualifying Surviving Spouse',
});

/** The status on the state: the stored one, else what `usFilingSingle` says. */
export function usFilingStatusOf(state) {
  const s = state?.usFilingStatus;
  if (s && US_FILING_STATUS[s]) return s;
  return state?.usFilingSingle === true ? US_FILING_STATUS.SINGLE : US_FILING_STATUS.MFJ;
}

/** The §1(a) joint rates and standard deduction: a joint return or a surviving spouse. */
export const usJointRates = (status) => status === US_FILING_STATUS.MFJ || status === US_FILING_STATUS.QSS;

/**
 * Does the household live in the US this year, so that a non-citizen dependent living with
 * it is a US resident (§152(b)(3)(A))? `state.people` holds the living only.
 */
export function householdUsResident(state) {
  return Object.values(state?.people ?? {}).some(p => (p?.residency ?? 'US') === 'US');
}

/** The calendar year of a stored death date (a Date, epoch ms or an ISO string), or null. */
function deathYear(date) {
  if (date == null) return null;
  const d = date instanceof Date ? date : new Date(date);
  const y = d.getUTCFullYear();
  return Number.isFinite(y) ? y : null;
}

/**
 * The filing status for `taxYear`. Pure.
 *
 * @param {object}  o
 * @param {boolean} o.singleBase   the configured status is single (no spouse in the plan)
 * @param {object}  [o.deceased]   `state.deceased`: deaths before this tax year began
 * @param {Array}   [o.dependents] `cfg.dependents` rows
 * @param {number}  o.taxYear
 * @param {boolean} [o.usResident] see {@link householdUsResident}
 * @returns {'MFJ'|'SINGLE'|'HOH'|'QSS'}
 */
export function usFilingStatusForYear({ singleBase, deceased, dependents, taxYear, usResident = false }) {
  const widowed = Object.keys(deceased ?? {}).length > 0;
  const deathYears = Object.values(deceased ?? {}).map(r => deathYear(r?.date)).filter(y => y != null);
  if (!singleBase && !widowed) return US_FILING_STATUS.MFJ;
  const year = Array.isArray(dependents) && dependents.length > 0 && taxYear != null
    ? dependentsInYear(dependents, taxYear, { usResident })
    : null;
  if (!singleBase && widowed && deathYears.length > 0 && year?.qssQualifyingChild) {
    // §2(a)(1)(A): "either of his two taxable years immediately following the taxable year in
    // which his spouse died". Remarriage is not modelled.
    const since = taxYear - Math.max(...deathYears);
    if (since === 1 || since === 2) return US_FILING_STATUS.QSS;
  }
  // §2(b)(1): not married at the close of the year and not a surviving spouse.
  if (year?.hohQualifyingPerson) return US_FILING_STATUS.HOH;
  return US_FILING_STATUS.SINGLE;
}

/**
 * The state patch the 1 Jan period advance (and the initial state) writes: `usFilingSingle`
 * always, `usFilingStatus` only when the plan has dependents.
 *
 * @param {object} state   needs `usFilingSingleBase`, `deceased`, `dependents`, `people`
 * @param {number} taxYear
 */
export function usFilingStatusPatch(state, taxYear) {
  const status = usFilingStatusForYear({
    singleBase: state?.usFilingSingleBase ?? false,
    deceased:   state?.deceased,
    dependents: state?.dependents,
    taxYear,
    usResident: householdUsResident(state),
  });
  const patch = { usFilingSingle: status !== US_FILING_STATUS.MFJ };
  if (Array.isArray(state?.dependents) && state.dependents.length > 0) patch.usFilingStatus = status;
  return patch;
}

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
 * The US filing status (design 144 phase 3; MFS design 146). The five §1 statuses.
 *
 *   MFJ    — §1(a), both spouses living, and in the year one of them dies (a joint return is
 *            still made for that year).
 *   QSS    — §2(a), the two tax years after the year of a death, while a dependent son or
 *            daughter (or step-) lives with the survivor all year. §1(a) rates.
 *   HOH    — §2(b), an unmarried filer (configured single, or a survivor past the QSS years)
 *            with a qualifying person. §1(b) rates.
 *   MFS    — §1(d), design 146: a citizen whose spouse is a nonresident alien this year
 *            (§6013(a)(1) bars the joint return) and who has not made the §6013(g) election,
 *            with no qualifying person for HOH. The spouse's income is off the return
 *            (`usOffReturnPersons`, us-return-share.js).
 *   SINGLE — §1(c), otherwise.
 *
 * The status lives in `state.usFilingStatus` only for a plan with dependents or a
 * nonresident-alien spouse who has not elected (`state.usNraSpouse`): without either, the
 * status is MFJ or SINGLE and `usFilingSingle` already says which, so such a plan gains no
 * state key (design 144 §6.3).
 *
 * `usFilingSingle` stays, as "not MFJ". That is not a shorthand: it is exactly what every
 * threshold that says "a joint return" needs, because a surviving spouse and a head of
 * household make no joint return. §24(h)(3), §199A(e)(2), §461(l)(3)(A)(ii)(II), §3101(b)(2)
 * and §1401(b)(2), and §121(b)(2) each read it unchanged. The ones that give a surviving
 * spouse the joint figure read the status instead: the §1 rates (§1(j)(2)(A)), the standard
 * deduction (§63(c)(2), Rev. Proc. tables "and surviving spouses"), the §1(h) breakpoints
 * and §1411(b)(1).
 */
export const US_FILING_STATUS = Object.freeze({ MFJ: 'MFJ', SINGLE: 'SINGLE', HOH: 'HOH', QSS: 'QSS', MFS: 'MFS' });

/** The name each status has on Form 1040. */
export const US_FILING_STATUS_LABEL = Object.freeze({
  MFJ:    'Married Filing Jointly',
  SINGLE: 'Single',
  HOH:    'Head of Household',
  QSS:    'Qualifying Surviving Spouse',
  MFS:    'Married Filing Separately',
});

/**
 * The §6013(g) election (design 146), the values of the `usNraSpouseElection` param.
 *   ELECT — the couple elect to treat the nonresident-alien spouse as a US resident from the
 *           first year it can apply, and never revoke: a joint return over both incomes.
 *   NONE  — no election, the law's default (§6013(a)(1)).
 */
export const US_NRA_SPOUSE_ELECTION = Object.freeze({ ELECT: 'ELECT', NONE: 'NONE' });

/**
 * The record US_TAX seeds as `state.usNraSpouse` when a plan has a US citizen married to a
 * person who is not one and the election is `NONE`. Null otherwise, and then the plan gains no
 * key and none of design 146 runs.
 *
 * @param {Array<object>} people     the configured persons (`citizen`, `residency`, `id`)
 * @param {string} election          `usNraSpouseElection`
 * @param {object} o
 * @param {string} o.startingResidency  the household's residency on the first day
 * @param {Array<{date: string, country: string}>} o.moves  the resolved residency moves
 * @returns {?{personKey: string, citizenKey: string, startingResidency: string, timeline: Array<[number, string]>}}
 */
export function usNraSpouseRecord(people, election, { startingResidency = 'US', moves = [] } = {}) {
  if ((election ?? US_NRA_SPOUSE_ELECTION.NONE) !== US_NRA_SPOUSE_ELECTION.NONE) return null;
  if (!Array.isArray(people) || people.length !== 2) return null;
  const isCitizen = (p) => (Array.isArray(p?.citizen) ? p.citizen : ['US']).includes('US');
  const citizens = people.filter(isCitizen);
  if (citizens.length !== 1) return null;
  const spouse = people.find(p => !isCitizen(p));
  if (spouse?.id == null || citizens[0]?.id == null) return null;
  // Plain JSON: state is serialised (persistence, the undo log), so no -Infinity sentinel.
  const timeline = [];
  for (const m of moves ?? []) {
    const ms = Date.parse(m.date);
    if (Number.isFinite(ms)) timeline.push([ms, m.country]);
  }
  timeline.sort((a, b) => a[0] - b[0]);
  return { personKey: spouse.id, citizenKey: citizens[0].id,
    startingResidency: startingResidency ?? 'US', timeline };
}

/**
 * Is the spouse in `record` a nonresident alien at any time in `taxYear` (§6013(a)(1))? A
 * non-citizen is taken to be a resident alien while the household lives in the US (§7701(b):
 * a green card or substantial presence), and a nonresident alien on every day it does not.
 */
export function usNraSpouseInYear(record, taxYear) {
  if (!record || taxYear == null) return false;
  const from = Date.UTC(taxYear, 0, 1);
  const to   = Date.UTC(taxYear + 1, 0, 1);
  // Segments: the starting residency until the first move, then each move's country until the next.
  const tl = record.timeline ?? [];
  let start = -Infinity;
  let country = record.startingResidency ?? 'US';
  for (let i = 0; i <= tl.length; i++) {
    const end = i < tl.length ? tl[i][0] : Infinity;
    if (end > from && start < to && country !== 'US') return true;
    if (i < tl.length) { start = tl[i][0]; country = tl[i][1]; }
  }
  return false;
}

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
 * @param {boolean} [o.nraSpouse]  both spouses alive at the start of the year, the spouse a
 *                                 nonresident alien in it, and no §6013(g) election (design 146)
 * @param {boolean} [o.qssBarred]  the death was of such a spouse, in such a year
 * @returns {'MFJ'|'SINGLE'|'HOH'|'QSS'|'MFS'}
 */
export function usFilingStatusForYear({ singleBase, deceased, dependents, taxYear, usResident = false,
  nraSpouse = false, qssBarred = false }) {
  const widowed = Object.keys(deceased ?? {}).length > 0;
  const deathYears = Object.values(deceased ?? {}).map(r => deathYear(r?.date)).filter(y => y != null);
  if (!singleBase && !widowed && !nraSpouse) return US_FILING_STATUS.MFJ;
  const year = Array.isArray(dependents) && dependents.length > 0 && taxYear != null
    ? dependentsInYear(dependents, taxYear, { usResident })
    : null;
  if (!singleBase && !widowed && nraSpouse) {
    // Design 146: §6013(a)(1) bars the joint return. §2(b)(2)(B) makes the citizen "not
    // married" for the HOH test only, so a qualifying person gives HOH, and MFS otherwise.
    return year?.hohQualifyingPerson ? US_FILING_STATUS.HOH : US_FILING_STATUS.MFS;
  }
  // §2(a)(2)(B): no surviving spouse unless a joint return could have been made for the year
  // of the death, which a nonresident-alien spouse without the election rules out.
  if (!singleBase && widowed && !qssBarred && deathYears.length > 0 && year?.qssQualifyingChild) {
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
 * always, `usFilingStatus` only when the plan has dependents or a `usNraSpouse`, and with a
 * `usNraSpouse` the year's `usOffReturnPersons` (the spouse's key, or null).
 *
 * @param {object} state   needs `usFilingSingleBase`, `deceased`, `dependents`, `people`,
 *                         `usNraSpouse`
 * @param {number} taxYear
 */
export function usFilingStatusPatch(state, taxYear) {
  const nra       = state?.usNraSpouse ?? null;
  const deceased  = state?.deceased ?? {};
  // Design 146. The spouse is off the return in every year they are a nonresident alien and
  // alive on 1 January (the year of their death too: §6013(a)(1) "at any time").
  const offReturn = nra != null && deceased[nra.personKey] == null && usNraSpouseInYear(nra, taxYear);
  const citizenAlive = nra != null && deceased[nra.citizenKey] == null;
  const deathOfNra   = nra != null && deceased[nra.personKey] != null
    && usNraSpouseInYear(nra, deathYear(deceased[nra.personKey]?.date));
  const status = usFilingStatusForYear({
    singleBase: state?.usFilingSingleBase ?? false,
    deceased,
    dependents: state?.dependents,
    taxYear,
    usResident: householdUsResident(state),
    nraSpouse:  offReturn && citizenAlive,
    qssBarred:  deathOfNra,
  });
  const patch = { usFilingSingle: status !== US_FILING_STATUS.MFJ };
  if ((Array.isArray(state?.dependents) && state.dependents.length > 0) || nra != null) {
    patch.usFilingStatus = status;
  }
  if (nra != null) patch.usOffReturnPersons = offReturn ? [nra.personKey] : null;
  return patch;
}

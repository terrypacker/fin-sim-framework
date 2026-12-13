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
 * dependents.js — the household's dependents, `cfg.dependents` (design 144 phase 1). A leaf
 * module: the loader validates with it, and every later phase (the §24 credit, filing status,
 * §21) reads a year through `dependentsInYear` and nothing else, so the age, abode and
 * citizenship tests live in one place.
 *
 * One flat row per dependent, household-wide (design 144 Q11), tax facts only (Q4):
 *
 *   { id, name?, birthDate: 'YYYY-MM-DD', relationship, usCitizen?, hasSsn?,
 *     studentThroughYear?, disabled?, fromDate?, untilDate?, careExpenseAnnual? }
 *
 * `careExpenseAnnual` (design 144 phase 4) is the one field that is not a tax fact alone: the
 * yearly cost of care, in today's money, that the household pays while the dependent is under
 * 13 or, for a disabled dependent, while they live there. The monthly expenses handler pays it
 * (`dependentCareThisMonth`) and the §21 credit reads what was paid.
 *
 * The law is read from disk (`docs/us-tax/`): §152 for who is a dependent, §24(c), (h)(4) and
 * (h)(7) for the child tax credit, §2(a) and §2(b) for filing status, and the Form 1040
 * instructions (2025) for a child born, adopted or placed during the year.
 *
 * **Assumed, not modelled** (design 144 §4 phase 1, Q3, Q9): every dependent is supported by
 * the household, has no income of their own (so a qualifying relative passes §152(d)(1)(B)),
 * is unmarried and files no joint return, and is younger than the taxpayer; the household
 * pays over half the cost of its home; no one outside the plan claims them. A dependent who
 * is not a qualifying child is a qualifying relative for the years they are in the household,
 * so an adult child stays a dependent until `untilDate`.
 */

/**
 * The relationships a row may carry. Every one is a §152(d)(2) relationship, so each can be a
 * qualifying relative; those in `QUALIFYING_CHILD_RELATIONSHIPS` can also be a qualifying child.
 */
export const DEPENDENT_RELATIONSHIPS = Object.freeze([
  'CHILD', 'ADOPTED_CHILD', 'STEPCHILD', 'FOSTER_CHILD', 'GRANDCHILD',
  'SIBLING', 'NIECE_NEPHEW', 'PARENT', 'OTHER_RELATIVE',
]);

/** §152(c)(2): a child or a descendant of one; a sibling (step- and half-) or a descendant of one. */
const QUALIFYING_CHILD_RELATIONSHIPS = new Set([
  'CHILD', 'ADOPTED_CHILD', 'STEPCHILD', 'FOSTER_CHILD', 'GRANDCHILD', 'SIBLING', 'NIECE_NEPHEW',
]);

/** §2(a)(1)(B)(i): a son, stepson, daughter or stepdaughter; adopted counts (§152(f)(1)(B)), foster does not. */
const SURVIVING_SPOUSE_RELATIONSHIPS = new Set(['CHILD', 'ADOPTED_CHILD', 'STEPCHILD']);

/**
 * Form 1040 instructions (2025), "Exception to time lived with you": a child adopted, placed
 * for adoption, or placed as a foster child during the year counts by the time since then,
 * as a child born during it does.
 */
const PLACED_RELATIONSHIPS = new Set(['ADOPTED_CHILD', 'FOSTER_CHILD']);

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;
const DAY_MS = 86_400_000;

/** A date-ish value as `YYYY-MM-DD`, or null when it is not one. */
export function dependentDay(v) {
  if (v == null || v === '') return null;
  if (v instanceof Date) return Number.isNaN(v.getTime()) ? null : v.toISOString().slice(0, 10);
  const s = String(v).slice(0, 10);
  return ISO_DATE.test(s) && Number.isFinite(Date.parse(s)) ? s : null;
}

const dayMs = (s) => Date.parse(`${s}T00:00:00Z`);

/** The authored rows of a cfg (or scenario record), never null. */
export function authoredDependents(cfg) {
  return Array.isArray(cfg?.dependents) ? cfg.dependents : [];
}

/** A row's citizenship, defaulted: missing means a US citizen. */
export const isUsCitizen = (row) => row?.usCitizen !== false;

/** A row's SSN flag, defaulted (design 144 Q10): true for a US citizen, false otherwise. */
export const hasSsn = (row) => (row?.hasSsn == null ? isUsCitizen(row) : row.hasSsn === true);

/**
 * Every problem with the authored rows, as sentences. Empty when they are valid. An error,
 * not a warning: a dependent with no birth date is a credit silently missing.
 *
 * @param {Array<object>} rows
 * @returns {string[]}
 */
export function validateDependents(rows) {
  if (rows == null) return [];
  if (!Array.isArray(rows)) return ['dependents must be a list of rows.'];
  const errors = [];
  const ids = new Set();
  rows.forEach((r, i) => {
    // The name, or the row's place: an id is assigned on Save and never shown in the table.
    const at = r?.name ? `Dependent "${r.name}"` : `Dependent in row ${i + 1}`;
    if (typeof r?.id !== 'string' || r.id === '') errors.push(`${at}: needs an id.`);
    else if (r.id.includes('.')) errors.push(`${at}: an id may not contain a dot.`);
    else if (ids.has(r.id)) errors.push(`${at}: the id is used twice.`);
    else ids.add(r.id);
    const birth = dependentDay(r?.birthDate);
    if (birth == null) errors.push(`${at}: "${r?.birthDate ?? ''}" is not a birth date (YYYY-MM-DD).`);
    if (!DEPENDENT_RELATIONSHIPS.includes(r?.relationship)) {
      errors.push(`${at}: relationship must be one of ${DEPENDENT_RELATIONSHIPS.join(', ')}.`);
    }
    if (r?.careExpenseAnnual != null && r.careExpenseAnnual !== ''
        && !(typeof r.careExpenseAnnual === 'number' && Number.isFinite(r.careExpenseAnnual) && r.careExpenseAnnual >= 0)) {
      errors.push(`${at}: careExpenseAnnual must be an amount of zero or more.`);
    }
    for (const f of ['usCitizen', 'hasSsn', 'disabled']) {
      if (r?.[f] != null && typeof r[f] !== 'boolean') errors.push(`${at}: ${f} must be true or false.`);
    }
    const from  = r?.fromDate  == null || r.fromDate  === '' ? null : dependentDay(r.fromDate);
    const until = r?.untilDate == null || r.untilDate === '' ? null : dependentDay(r.untilDate);
    if (r?.fromDate != null && r.fromDate !== '' && from == null) errors.push(`${at}: "${r.fromDate}" is not a date (YYYY-MM-DD).`);
    if (r?.untilDate != null && r.untilDate !== '' && until == null) errors.push(`${at}: "${r.untilDate}" is not a date (YYYY-MM-DD).`);
    if (birth != null && from != null && from < birth) errors.push(`${at}: joins the household (${from}) before being born (${birth}).`);
    const start = from ?? birth;
    if (start != null && until != null && until <= start) errors.push(`${at}: leaves the household (${until}) before joining it (${start}).`);
    if (r?.studentThroughYear != null && r.studentThroughYear !== '') {
      const y = r.studentThroughYear;
      if (!Number.isInteger(y)) errors.push(`${at}: studentThroughYear must be a year.`);
      else if (birth != null && y < Number(birth.slice(0, 4))) errors.push(`${at}: is a student through ${y}, before being born.`);
    }
  });
  return errors;
}

/**
 * Where a row stands in one tax year, from its own facts alone.
 *
 * Abode: the household is the dependent's home from `fromDate` (or birth) to the day before
 * `untilDate`. §152(c)(1)(B) wants more than half the year; a child born, adopted or placed
 * during the year counts by the time since then (Form 1040 instructions), and counts as
 * living there all year when it stays.
 */
function standing(row, taxYear) {
  const birth = dependentDay(row?.birthDate);
  if (birth == null) return null;
  const start = dependentDay(row.fromDate) ?? birth;
  const until = dependentDay(row.untilDate);
  const yStart = Date.UTC(taxYear, 0, 1);
  const yEnd   = Date.UTC(taxYear + 1, 0, 1);
  const s = dayMs(start);
  const e = until == null ? Infinity : dayMs(until);
  if (s >= yEnd || e <= yStart) return null;
  const present = (Math.min(e, yEnd) - Math.max(s, yStart)) / DAY_MS;
  const sinceArrival = s > yStart && (start === birth || PLACED_RELATIONSHIPS.has(row.relationship));
  const span = ((sinceArrival ? yEnd - s : yEnd - yStart)) / DAY_MS;
  const age = taxYear - Number(birth.slice(0, 4));   // §152(c)(3): as of the close of the year
  const student = Number.isInteger(row.studentThroughYear) && taxYear <= row.studentThroughYear;
  return {
    age,
    moreThanHalf: present * 2 > span,
    allYear:      present >= span,
    student,
    disabled:     row.disabled === true,
  };
}

/**
 * The year's dependents, sorted into what each US rule needs. Pure.
 *
 * @param {Array<object>} rows     `cfg.dependents`
 * @param {number}        taxYear  the calendar year
 * @param {object}        [o]
 * @param {boolean}       [o.usResident=false]  the household lives in the US this year, which
 *        makes a non-citizen dependent who lives with it a US resident (§152(b)(3)(A)). Who is
 *        a resident alien is §7701(b), not on disk: this is the model's reading, stated.
 * @returns {{
 *   ctcChildren: string[],        // §24(c) qualifying children under 17 with an SSN
 *   otherDependents: string[],    // §24(h)(4): every other dependent, a child without an SSN included
 *   careUnder13: string[],        // §21(b)(1)(A): dependent qualifying children under 13 at the start of the year
 *   careQualifying: string[],     // §21(b)(1)(A) and (B): careUnder13, plus a disabled dependent of any age
 *   hohQualifyingPerson: boolean, // §2(b)(1)(A): a qualifying child or a dependent lives there over half the year
 *   qssQualifyingChild: boolean,  // §2(a)(1)(B): a dependent son or daughter (or step-) lives there all year
 *   detail: Array<object>,        // one entry per row present in the year, for the tax document
 * }}
 */
export function dependentsInYear(rows, taxYear, { usResident = false } = {}) {
  const out = {
    ctcChildren: [], otherDependents: [], careUnder13: [], careQualifying: [],
    hohQualifyingPerson: false, qssQualifyingChild: false, detail: [],
  };
  for (const row of Array.isArray(rows) ? rows : []) {
    const st = standing(row, taxYear);
    if (st == null || !st.moreThanHalf) continue;
    // §152(c): relationship, abode over half the year, and the age test.
    const qualifyingChild = QUALIFYING_CHILD_RELATIONSHIPS.has(row.relationship)
      && (st.age < 19 || (st.student && st.age < 24) || st.disabled);
    // §152(b)(3): a citizen, a US resident, or (B) an adopted child living there all year.
    const citizenshipOk = isUsCitizen(row) || usResident
      || (row.relationship === 'ADOPTED_CHILD' && st.allYear);
    // Every relationship here is a §152(d)(2) one, and support and income are assumed (Q3, Q9).
    const dependent = citizenshipOk;
    const ctcChild = qualifyingChild && dependent && st.age < 17 && hasSsn(row);
    if (ctcChild) out.ctcChildren.push(row.id);
    else if (dependent) out.otherDependents.push(row.id);
    const under13 = qualifyingChild && dependent && st.age - 1 < 13;
    if (under13) out.careUnder13.push(row.id);
    // §21(b)(1)(B): a dependent "physically or mentally incapable of caring for himself" who
    // lives there over half the year; §152 is read without (b)(1), (b)(2) and (d)(1)(B), which
    // this model never applies anyway (Q3).
    if (under13 || (dependent && st.disabled)) out.careQualifying.push(row.id);
    // §2(b)(1)(A)(i): an unmarried qualifying child counts even when (b)(3) makes it no dependent.
    if (qualifyingChild || dependent) out.hohQualifyingPerson = true;
    if (dependent && st.allYear && SURVIVING_SPOUSE_RELATIONSHIPS.has(row.relationship)) {
      out.qssQualifyingChild = true;
    }
    out.detail.push({
      id: row.id, name: row.name ?? row.id, age: st.age, qualifyingChild, dependent,
      ctcChild, ssn: hasSsn(row),
    });
  }
  return out;
}

/** A month's date as `YYYY-MM-DD` plus `years`, for the 13th-birthday test. */
function addYears(day, years) {
  return `${String(Number(day.slice(0, 4)) + years).padStart(4, '0')}${day.slice(4)}`;
}

/**
 * The rows that carry a care cost, reduced to what the monthly payment needs. Empty when no
 * row has one, so the handler that pays it stays inert.
 *
 * @param {Array<object>} rows  `cfg.dependents`
 * @returns {Array<{ id: string, annual: number, start: string, until: string|null, endCare: string|null }>}
 *   `endCare` is the 13th birthday, or null for a disabled dependent, whose care has no age limit.
 */
export function dependentCareRows(rows) {
  const out = [];
  for (const r of Array.isArray(rows) ? rows : []) {
    const annual = r?.careExpenseAnnual;
    const birth  = dependentDay(r?.birthDate);
    if (!(typeof annual === 'number' && annual > 0) || birth == null) continue;
    out.push({
      id: r.id, annual,
      start:   dependentDay(r.fromDate) ?? birth,
      until:   dependentDay(r.untilDate),
      endCare: r.disabled === true ? null : addYears(birth, 13),
    });
  }
  return out;
}

/**
 * The care cost due in the month that contains `date`, in today's money: one twelfth of each
 * row's `careExpenseAnnual`, for each dependent living with the household and in care on that
 * day. Paying it month by month is what limits the 13th-birthday year to the months before
 * the birthday (Form 2441 instructions, 2025: "the part of the year they were under age 13").
 *
 * @param {ReturnType<typeof dependentCareRows>} careRows
 * @param {Date} date
 * @returns {number}
 */
export function dependentCareThisMonth(careRows, date) {
  if (!careRows?.length || !(date instanceof Date)) return 0;
  const day = date.toISOString().slice(0, 10);
  let total = 0;
  for (const c of careRows) {
    if (day < c.start) continue;
    if (c.until != null && day >= c.until) continue;
    if (c.endCare != null && day >= c.endCare) continue;
    total += c.annual / 12;
  }
  return total;
}

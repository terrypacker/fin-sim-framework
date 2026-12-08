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
 * residency-moves.js — the household's residency moves, `cfg.residencyMoves` (design 143
 * phase 1a). A leaf module: the loader validates with it, the param generator reads its
 * lever reach, and US_AU_CROSS_BORDER schedules one CHANGE_RESIDENCY per row from it.
 *
 * One flat row per move, household-wide (design 143 Q13):
 *
 *   { id, date: 'YYYY-MM-DD', country: 'US' | 'AU', usState?: string, i1Electors?: string[] }

 * `i1Electors` (phase 2): on a move out of Australia, the people who make the s104-165
 * election on this departure, so CGT event I1 books nothing for them (design 143 Q10).
 *
 * `date` is the first day in the new country, so residency ends at the end of the day
 * before (design 143 §6). Any day (phase 1b): a move inside an AU income year makes it a
 * part-year residency year for the AU settle (`tax/au/au-part-year.js`).
 *
 * **The legacy `moveDate` param.** A plan with no rows and a `moveDate` has one move to
 * AU on that date, exactly as before, still pinned to 1 July. It is not migrated into a row: a cfg reaches the
 * engine by several roads (the loader, a Monte Carlo or optimizer param bag applied before
 * the loader, the sweep harvest), and a migration any one of them skipped would leave the
 * date silently inert (design 98 W0). A plan that sets both is rejected.
 */

import { toMs } from './account-rules/main-residence.js';

/** The countries a move may go to. */
export const MOVE_COUNTRIES = Object.freeze(['US', 'AU']);

/** How far a move date lever reaches either side of its value, in months (±2 years). */
export const MOVE_DATE_REACH_MONTHS = 24;

/** The least two moves may close to, in months: one full AU income year apart. */
export const MOVE_MIN_GAP_MONTHS = 12;

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

/** A date-ish value as `YYYY-MM-DD`, or null when it is not one. */
export function moveDay(v) {
  if (v == null || v === '') return null;
  if (v instanceof Date) return Number.isNaN(v.getTime()) ? null : v.toISOString().slice(0, 10);
  const s = String(v).slice(0, 10);
  return ISO_DATE.test(s) && Number.isFinite(Date.parse(s)) ? s : null;
}

/** The authored rows of a cfg (or scenario record), never null. */
export function authoredResidencyMoves(cfg) {
  return Array.isArray(cfg?.residencyMoves) ? cfg.residencyMoves : [];
}

/**
 * The moves a compile schedules, sorted by date: the authored rows, or — when there are
 * none — the one move the legacy `moveDate` param describes. A legacy date on a plan that
 * starts AU-resident describes no move (#776): `moveDate` is US→AU only.
 *
 * @param {Array<object>} rows        `cfg.residencyMoves`
 * @param {object}        parameters  the flat param bag (`moveDate`, `startingResidency`)
 * @returns {Array<{id: string, date: string, country: string, usState: ?string, electors: string[], legacy: boolean}>}
 */
export function resolveResidencyMoves(rows, parameters = {}) {
  const authored = Array.isArray(rows) ? rows : [];
  if (authored.length > 0) {
    return authored
      .map(r => ({ id: r.id, date: moveDay(r.date), country: r.country,
        usState: r.country === 'US' && r.usState ? r.usState : null,
        electors: r.country === 'US' && Array.isArray(r.i1Electors) ? [...r.i1Electors] : [],
        legacy: false }))
      .filter(r => r.date != null)
      .sort((a, b) => a.date.localeCompare(b.date));
  }
  const legacy = moveDay(parameters.moveDate);
  if (legacy == null || (parameters.startingResidency ?? 'US') === 'AU') return [];
  return [{ id: 'moveDate', date: legacy, country: 'AU', usState: null, electors: [], legacy: true }];
}

/**
 * Every problem with the authored rows, as sentences. Empty when they are valid.
 * An error, not a warning: a move that cannot happen is a silently wrong answer.
 *
 * @param {Array<object>} rows
 * @param {object} [o]
 * @param {string} [o.startingResidency='US']
 * @param {*}      [o.legacyMoveDate]  the `moveDate` param, which may not be set beside rows
 * @param {?Date|string} [o.simStart]
 * @param {?string[]} [o.personIds]  the plan's people, when known: an elector must be one
 * @returns {string[]}
 */
export function validateResidencyMoves(rows, { startingResidency = 'US', legacyMoveDate = null, simStart = null, personIds = null } = {}) {
  if (rows == null) return [];
  if (!Array.isArray(rows)) return ['residencyMoves must be a list of rows.'];
  if (rows.length === 0) return [];
  const errors = [];
  if (moveDay(legacyMoveDate) != null) {
    errors.push('Both the Move Date param and Residency Moves rows are set. Use one: clear Move '
      + 'Date and add the move as a row.');
  }
  const ids = new Set();
  const dates = new Map();
  const startMs = toMs(simStart);
  rows.forEach((r, i) => {
    const at = `Residency move ${r?.id ? `"${r.id}"` : `#${i + 1}`}`;
    if (typeof r?.id !== 'string' || r.id === '') errors.push(`${at}: needs an id.`);
    else if (r.id.includes('.')) errors.push(`${at}: an id may not contain a dot.`);
    else if (ids.has(r.id)) errors.push(`${at}: the id is used twice.`);
    else ids.add(r.id);
    const day = moveDay(r?.date);
    if (day == null) errors.push(`${at}: "${r?.date ?? ''}" is not a date (YYYY-MM-DD).`);
    else {
      if (startMs != null && toMs(day) <= startMs) errors.push(`${at}: ${day} is not after the plan starts.`);
      if (dates.has(day)) errors.push(`${at}: another move is also on ${day}.`);
      dates.set(day, r);
    }
    if (!MOVE_COUNTRIES.includes(r?.country)) {
      errors.push(`${at}: country must be one of ${MOVE_COUNTRIES.join(', ')}.`);
    }
    if (r?.usState != null && r.usState !== '' && r.country !== 'US') {
      errors.push(`${at}: a US state applies only to a move to the US.`);
    }
    if (r?.i1Electors != null) {
      if (!Array.isArray(r.i1Electors) || r.i1Electors.some(k => typeof k !== 'string')) {
        errors.push(`${at}: i1Electors must be a list of person ids.`);
      } else if (r.i1Electors.length > 0 && r.country !== 'US') {
        errors.push(`${at}: the s104-165 election is made on leaving Australia, so it applies `
          + 'only to a move to the US.');
      } else if (Array.isArray(personIds)) {
        for (const k of r.i1Electors) {
          if (!personIds.includes(k)) errors.push(`${at}: "${k}" is not a person in this plan.`);
        }
      }
    }
  });
  // Each move must change the country: a move to where the household already lives
  // would schedule a step-up (or a departure) that cannot happen.
  let inForce = startingResidency ?? 'US';
  for (const r of resolveResidencyMoves(rows)) {
    if (r.country === inForce) {
      errors.push(`Residency move "${r.id}" on ${r.date}: the household already lives in `
        + `${inForce} then. Each move must change the country.`);
    }
    inForce = r.country;
  }
  return errors;
}

/** Whole calendar months from a to b. */
function monthsBetween(a, b) {
  const x = new Date(toMs(a)), y = new Date(toMs(b));
  return (y.getUTCFullYear() * 12 + y.getUTCMonth()) - (x.getUTCFullYear() * 12 + x.getUTCMonth());
}

/**
 * How far each authored move's date may move, in months, before it could meet a
 * neighbour: half the room to each neighbour less `MOVE_MIN_GAP_MONTHS`, capped at
 * `MOVE_DATE_REACH_MONTHS`. Every combination of in-range values then keeps the rows in
 * order and a year apart — the reach the optimizer and Monte Carlo date rows clip to, as a
 * job's dates do (design 116 Q2).
 *
 * @param {Array<object>} rows
 * @returns {Map<string, {down: number, up: number}>} by row id
 */
export function moveDateReach(rows) {
  const sorted = resolveResidencyMoves(rows);
  const out = new Map();
  const cap  = MOVE_DATE_REACH_MONTHS;
  const room = (a, b) => Math.max(0, monthsBetween(a.date, b.date) - MOVE_MIN_GAP_MONTHS);
  sorted.forEach((r, i) => {
    const before = i > 0 ? room(sorted[i - 1], r) : Infinity;
    const after  = i < sorted.length - 1 ? room(r, sorted[i + 1]) : Infinity;
    // The earlier row takes the larger half of an odd split, so the two never add to
    // more than the room between them.
    const down = Math.min(cap, Number.isFinite(before) ? Math.floor(before / 2) : Infinity);
    const up   = Math.min(cap, Number.isFinite(after) ? after - Math.floor(after / 2) : Infinity);
    out.set(r.id, { down, up });
  });
  return out;
}

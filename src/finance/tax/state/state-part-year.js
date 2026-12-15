/*
 * Copyright (c) 2026 Terry Packer.
 *
 * Licensed under the Apache License, Version 2.0 (the "License");
 * you may not use this file except in compliance with the License.
 * You may obtain a copy of the License at
 *
 *     http://www.apache.org/licenses/LICENSE-2.0
 */

import { primaryResidencyState, primaryPersonKey, getResidency } from '../../residency-utils.js';

/**
 * Part-year US state residency (design 145 D1).
 *
 * State fields, present only in a plan that has a residency move and names a US state:
 *
 *   stateMoveYears    the calendar years with a move, from the compile.
 *   stateYear*YTD     every routed amount of the calendar year, whatever the residency: the
 *                     whole-year column of both states' part-year returns. It exists only
 *                     during a move year (seeded by US_STATE_TAX when the run starts in one,
 *                     opened by the settle before one, dropped by every other settle), and
 *                     its presence is the switch: any other year, and any plan without a
 *                     move, never sees these fields, the parts, or this code.
 *   stateClosedParts  `[{ stateCode, fromMs, toMs, buckets }]`, the state residencies that
 *                     ended in the year, each with its own `state*YTD` amounts.
 *   statePartFromMs   when the residency in force began, if that was inside the year.
 *
 * The 31 December settle files one return per part and clears all three.
 */

/** The whole-year bucket of each state income accumulator (the credit bucket has none). */
export const STATE_YEAR_BUCKET = Object.freeze({
  stateOrdinaryIncomeYTD: 'stateYearOrdinaryIncomeYTD',
  statePensionIncomeYTD:  'stateYearPensionIncomeYTD',
  stateSsIncomeYTD:       'stateYearSsIncomeYTD',
  stateCapitalGainsYTD:   'stateYearCapitalGainsYTD',
});

export const STATE_YEAR_YTD_FIELDS = Object.freeze(Object.values(STATE_YEAR_BUCKET));

/** The part's own buckets, closed out at a residency change. */
const PART_FIELDS = Object.freeze([...Object.keys(STATE_YEAR_BUCKET), 'stateCommunityCollegeTaxYTD']);

/**
 * #861 — the year's business net (`SE_INCOME_US_TAX`, signed), the part's and the whole
 * year's, so a part-year return can take its own share of the §461(l) excess business loss.
 * Only a move year of a plan with business-income rows has them (the plans that keep
 * `usReturnHistory`, the only ones that can make an excess): they are opened and dropped with
 * the whole-year column, and the year twin's presence is the switch. A part carries its
 * bucket only when the plan has it, so no other plan's parts change.
 */
export const STATE_BUSINESS_NET = 'stateBusinessNetYTD';
export const STATE_YEAR_BUSINESS_NET = 'stateYearBusinessNetYTD';

/** True when this year tracks the business net per part (#861). */
export function tracksBusinessNet(state) {
  return STATE_YEAR_BUSINESS_NET in state;
}

/** The part buckets this state carries. @private */
function partFields(state) {
  return tracksBusinessNet(state) ? [...PART_FIELDS, STATE_BUSINESS_NET] : PART_FIELDS;
}

/** True when this year tracks part-year state residency (a move falls in it). */
export function tracksPartYear(state) {
  return 'stateYearOrdinaryIncomeYTD' in state;
}

/** True when the year after `taxYear` has a move, so its whole-year column must be open. */
export function tracksYear(state, year) {
  return state.stateMoveYears?.includes(year) ?? false;
}

/** True when this year's state return is a part-year one. */
export function isPartYear(state) {
  return state.statePartFromMs != null || (state.stateClosedParts?.length ?? 0) > 0;
}

function yearStartMs(ms) {
  return Date.UTC(new Date(ms).getUTCFullYear(), 0, 1);
}

/**
 * The state patch for a residency change on `moveMs`, made BEFORE the change is applied:
 * closes the state residency in force (if the primary is a US resident in a state) into a
 * part, zeroes its accumulators, and starts the next part at `moveMs`. Null when the plan
 * does not track parts, or when the move falls on the year's first instant (the 1 January
 * state move of design 117 D5): no income has accrued and the new residency is a full year.
 *
 * @param {object} state
 * @param {?number} moveMs
 * @returns {?object} fields to spread over the state
 */
export function closeStatePart(state, moveMs) {
  if (moveMs == null || !tracksPartYear(state)) return null;
  const fromMs = state.statePartFromMs ?? yearStartMs(moveMs);
  if (moveMs <= fromMs) return null;
  const patch = { statePartFromMs: moveMs };
  const stateCode = primaryResidencyState(state);
  if (stateCode && getResidency(state, primaryPersonKey(state)) === 'US') {
    const buckets = {};
    for (const f of partFields(state)) {
      buckets[f] = state[f] ?? 0;
      if (f in state) patch[f] = 0;
    }
    patch.stateClosedParts = [...(state.stateClosedParts ?? []), { stateCode, fromMs, toMs: moveMs, buckets }];
  }
  return patch;
}

/**
 * Every part of the year, in order: the closed ones, then the open one if the primary is a
 * US resident in a state on 31 December.
 *
 * @param {object} state
 * @param {number} taxYear
 * @returns {Array<{stateCode: string, fromMs: number, toMs: number, buckets: object}>}
 */
export function statePartsOfYear(state, taxYear) {
  const parts = [...(state.stateClosedParts ?? [])];
  const stateCode = primaryResidencyState(state);
  if (stateCode && getResidency(state, primaryPersonKey(state)) === 'US') {
    const buckets = {};
    for (const f of partFields(state)) buckets[f] = state[f] ?? 0;
    parts.push({ stateCode, fromMs: state.statePartFromMs ?? Date.UTC(taxYear, 0, 1),
      toMs: Date.UTC(taxYear, 11, 31), buckets });
  }
  return parts;
}

/** The whole-year column, keyed like the state accumulators so a rates module reads it as a part. */
export function stateYearBuckets(state) {
  const out = {};
  for (const [f, y] of Object.entries(STATE_YEAR_BUCKET)) out[f] = state[y] ?? 0;
  if (tracksBusinessNet(state)) out[STATE_BUSINESS_NET] = state[STATE_YEAR_BUSINESS_NET];
  return out;
}

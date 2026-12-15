/*
 * Copyright (c) 2026 Terry Packer.
 *
 * Licensed under the Apache License, Version 2.0 (the "License");
 * you may not use this file except in compliance with the License.
 * You may obtain a copy of the License at
 *
 *     http://www.apache.org/licenses/LICENSE-2.0
 */

import { resolveAttributionFractions } from '../../ownership-utils.js';
import { US_YTD_FIELDS, PER_PERSON_US_SCALAR_FIELDS } from './us-return-fields.js';

/**
 * Design 146 D4 — keep a nonresident-alien spouse's income off the citizen's US return.
 *
 * In a year the citizen files without the §6013(g) election, "you generally report only your
 * own income" (Pub. 501, *Married Filing Separately*). The year's `state.usOffReturnPersons`
 * names the spouse, and every tax action is booked to the US return at the share of it that
 * belongs to the people still on it:
 *
 *   share = 1 − Σ fraction(p) over owners p who are off the return
 *
 * with the owners resolved as design 76 resolves them for the AU return
 * (`resolveAttributionFractions`: the earner's personKey, the account's owners, or the owners
 * stamped on the action). Unresolved ownership keeps the whole amount on the return (design
 * 146 Q4: overstate rather than hide US tax).
 *
 * **Where.** In the one function every tax handler is dispatched through (`TaxEngine`,
 * `DynamicTaxReducer`), plus the two reducers that book US interest themselves. The handler
 * runs unchanged; afterwards each field the US settle treats as this year's return input
 * (`US_YTD_FIELDS` and the per-person maps, the list it resets) is moved back toward its
 * value before the action by (1 − share). Nothing else is touched: AU accumulators, basis,
 * carryforward pools, wash-sale lots and account balances are not on the list.
 *
 * This is design 146 D4 option (b), chosen while building over the proposed (a). Option (a)
 * scaled the amount at each of ~45 booking sites; the objection to (b) was that it would
 * scale "by field name" and so could touch non-additive state. Scaling exactly the settle's
 * own reset list removes that objection, and (b) then also covers every handler written later,
 * which (a) could not.
 *
 * **Cost.** Without a nonresident-alien spouse, `usOffReturnPersons` is absent and this is
 * one property read per tax action (design 139: no change may be slower).
 */

/** The return inputs scaled: the settle's reset list, less the FTC staging the AU settle writes. */
const SCALED_FIELDS = Object.freeze([
  ...US_YTD_FIELDS.filter(k => !k.startsWith('ftcCurrent')),
  ...PER_PERSON_US_SCALAR_FIELDS,
]);

/**
 * The share of `action`'s income that belongs on the US return this year, 0–1.
 *
 * @param {object} state
 * @param {object} action
 * @param {Array<{personKey: string, fraction: number}>|null} [fractions] overrides the resolver
 * @returns {number}
 */
export function usReturnShare(state, action, fractions) {
  const off = state?.usOffReturnPersons;
  if (off == null || off.length === 0) return 1;
  const fr = fractions !== undefined ? fractions : resolveAttributionFractions(state, action, null);
  if (fr == null) return 1;
  let share = 1;
  for (const { personKey, fraction } of fr) {
    if (off.includes(personKey)) share -= fraction;
  }
  return share <= 1e-12 ? 0 : share;
}

const copyOf = (v) => (v != null && typeof v === 'object' ? { ...v } : v);

/**
 * Run a tax handler and keep only `share` of what it booked to the US return.
 *
 * @param {function(object, object, Date): object} fn
 * @param {object} state
 * @param {object} action
 * @param {Date}   date
 * @param {Array<{personKey: string, fraction: number}>|null} [fractions]
 * @returns {object}
 */
export function reduceOnUsReturn(fn, state, action, date, fractions) {
  if (state?.usOffReturnPersons == null) return fn(state, action, date);
  const share = usReturnShare(state, action, fractions);
  if (share === 1) return fn(state, action, date);

  // Snapshot first: a handler on the tracked path may write through `state` in place.
  const before = {};
  for (const k of SCALED_FIELDS) {
    if (k in state) before[k] = copyOf(state[k]);
  }
  const next = fn(state, action, date);
  if (next == null) return next;
  for (const k of SCALED_FIELDS) {
    const after = next[k];
    const prior = before[k];
    if (after === prior || after === undefined) continue;
    if (typeof after === 'number') {
      const base = typeof prior === 'number' ? prior : 0;
      if (after !== base) next[k] = base + share * (after - base);
    } else if (after != null && typeof after === 'object') {
      const out = { ...after };
      let changed = false;
      for (const [p, v] of Object.entries(after)) {
        if (typeof v !== 'number') continue;
        const base = typeof prior?.[p] === 'number' ? prior[p] : 0;
        if (v !== base) { out[p] = base + share * (v - base); changed = true; }
      }
      if (changed) next[k] = out;
    }
  }
  return next;
}

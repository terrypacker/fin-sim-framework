/*
 * Copyright (c) 2026 Terry Packer.
 *
 * Licensed under the Apache License, Version 2.0 (the "License");
 * you may not use this file except in compliance with the License.
 * You may obtain a copy of the License at
 *
 *     http://www.apache.org/licenses/LICENSE-2.0
 */

import { MSBS_SCHEME } from '../account-rules/au/msbs.js';
import { deriveNetWorth } from './net-worth.js';
import { deriveNetLiquidity } from './net-liquidity.js';
import { deriveOffsetCapacity } from './offset-capacity.js';

/**
 * The state entries any household metric reads, in state order (design 137 §6.1): a
 * numeric `balance` (accounts, loans, offsets), a numeric `value` (property,
 * collectibles, company equity), or an MSBS record (its unfunded benefit). On a real plan
 * that is ~26 of ~200 top-level values; the rest are rates, ledgers, people and flags.
 *
 * Every metric below skips anything outside this set, so iterating it instead of
 * `Object.values(state)` gives each the same values in the same order: the sums are
 * bit-identical.
 *
 * @param {object} state
 * @returns {object[]}
 */
export function metricRecords(state) {
  const out = [];
  for (const v of Object.values(state)) {
    if (v === null || typeof v !== 'object') continue;
    if (typeof v.balance === 'number' || typeof v.value === 'number' || v.scheme === MSBS_SCHEME) out.push(v);
  }
  return out;
}

/**
 * Net worth, net liquidity and offset capacity after an event, from ONE walk over the
 * state (design 137 §6.1). They used to walk all ~200 values three times, after every
 * event. Writes the same `state.metrics` keys in the same order as registering the three
 * separately.
 *
 * @param {object} state
 * @param {Date}   date - the registry's second argument
 */
export function deriveHouseholdMetrics(state, date) {
  const records = metricRecords(state);
  deriveNetWorth(state, 'USD', records);
  deriveNetLiquidity(state, date, records);
  deriveOffsetCapacity(state, 'USD', records);
}

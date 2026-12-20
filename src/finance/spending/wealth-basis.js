/*
 * Copyright (c) 2026 Terry Packer.
 *
 * Licensed under the Apache License, Version 2.0 (the "License");
 * you may not use this file except in compliance with the License.
 * You may obtain a copy of the License at
 *
 *     http://www.apache.org/licenses/LICENSE-2.0
 */

import { computeNetLiquidity, isDrawdownAccessible } from '../derived-metrics/net-liquidity.js';
import { computeNetWorth } from '../derived-metrics/net-worth.js';
import { computeGuardrailPortfolioValue } from './guardrail-portfolio-value.js';
import { buildAllocationCube, CUBE_SOURCE } from '../allocation-reporting/allocation-cube.js';
import { ASSET_CLASS } from '../allocation-reporting/asset-class.js';
import { claimValueNative } from '../pools/pool-metrics.js';
import { toBaseCurrency, currencyOf } from '../fx/to-base-currency.js';

/**
 * The wealth a PERCENT_OF_WEALTH spend is a percentage of (design 96 §4).
 *
 * The presets are the model's existing measures, not new copies of them. Design 96 D1 asked
 * for one traversal that the three metrics become presets over; since then all three share
 * one FX convention (`toBaseCurrency` / `currencyOf`), which removes the drift D1 guarded
 * against, and net worth and net liquidity run on design 137's single walk. Re-expressing
 * them would cost speed for no change in any number, so the presets call them.
 *
 *   NET_LIQUIDITY  drawdown accounts the owner can reach at this date (the control metric)
 *   DRAWDOWN_POOL  every drawdown account, age-gated or not (the guardrail's portfolio)
 *   NET_WORTH      everything recognised, loans negative, speculative assets at zero
 *   POOL           what one liquidity-graph pool's claims hold (design 151 §4.1)
 */
export const WEALTH_BASIS = Object.freeze({
  NET_LIQUIDITY: 'NET_LIQUIDITY',
  DRAWDOWN_POOL: 'DRAWDOWN_POOL',
  NET_WORTH:     'NET_WORTH',
  POOL:          'POOL',
});

/**
 * Design 151 §4.1 — what one pool of the LIVE graph holds, in `baseCurrency`: the same
 * holdings-first claim value the pool metrics read (`claimValueNative`), from the accounts
 * directly rather than the cube, so it does not depend on when the flow reducer last stamped
 * it. The live graph is `state.liquidityGraph` (design 109 lets it change mid-run); a shape
 * that has no such pool holds nothing, so the basis is zero there.
 */
export function poolWealth(state, poolId, baseCurrency = 'USD') {
  const pool = (state?.liquidityGraph?.pools ?? []).find(p => p.id === poolId);
  if (!pool) return 0;
  let total = 0;
  for (const { key, sleeves } of pool.claims ?? []) {
    const account = state[key];
    if (!account || typeof account !== 'object') continue;
    total += toBaseCurrency(claimValueNative(account, sleeves ?? null), currencyOf(account, baseCurrency), baseCurrency, state);
  }
  return total;
}

/** The asset classes a basis may be filtered to (UNKNOWN and LIABILITY are not choices). */
export const WEALTH_CLASS_CHOICES = Object.freeze([
  ASSET_CLASS.EQUITY, ASSET_CLASS.BOND, ASSET_CLASS.CASH, ASSET_CLASS.GOLD,
  ASSET_CLASS.REAL_ESTATE, ASSET_CLASS.PRIVATE_EQUITY, ASSET_CLASS.COLLECTIBLE,
]);

/** Which state entries a preset counts, for the class-filtered path. */
function _inScope(basis, entry, state, date) {
  if (basis === WEALTH_BASIS.NET_WORTH) return true;
  if (typeof entry?.balance !== 'number' || entry.drawdownPriority == null) return false;
  return basis === WEALTH_BASIS.DRAWDOWN_POOL || isDrawdownAccessible(entry, state, date);
}

/**
 * The wealth basis in `baseCurrency`.
 *
 * With `classes` (an ASSET_CLASS include-list, design 96 D2/D4) the preset's entries are
 * decomposed by the allocation cube and only the listed classes are summed. An account's
 * holdings-vs-balance drift (the cube's reconciliation row) is spread over that account's
 * classified rows by value, so a full include-list equals the unfiltered basis. Any other
 * unclassifiable value in scope throws (design 96 Q1, decided 8 Dec 2026): when the user filters
 * by class, an asset the model cannot classify would otherwise silently raise or cut spending.
 *
 * @param {object} state
 * @param {object} [opts]
 * @param {string}   [opts.basis='NET_LIQUIDITY']
 * @param {?string[]} [opts.classes=null]  null = no filter
 * @param {?Date}    [opts.date=null]       needed by NET_LIQUIDITY's age gate
 * @param {string}   [opts.baseCurrency='USD']
 * @returns {number}
 */
export function computeWealthBasis(state, { basis = WEALTH_BASIS.NET_LIQUIDITY, classes = null, date = null, baseCurrency = 'USD',
  poolId = null } = {}) {
  if (!WEALTH_BASIS[basis]) throw new Error(`Unknown wealth basis "${basis}"`);
  if (basis === WEALTH_BASIS.POOL) {
    if (classes != null) throw new Error('Wealth basis POOL takes no class filter: the pool\'s claims already say what it holds (design 151 §4.1).');
    return poolWealth(state, poolId, baseCurrency);
  }
  if (classes == null) {
    if (basis === WEALTH_BASIS.NET_WORTH)     return computeNetWorth(state, baseCurrency);
    if (basis === WEALTH_BASIS.DRAWDOWN_POOL) return computeGuardrailPortfolioValue(state, baseCurrency);
    return computeNetLiquidity(state, date, baseCurrency);
  }

  const wanted = new Set(classes);
  const netWorth = basis === WEALTH_BASIS.NET_WORTH;
  const rows = buildAllocationCube(state, {
    date, baseCurrency, includeNonHoldingAssets: netWorth, includeLiabilities: netWorth,
  });

  // Group the in-scope rows by entry, so a reconciliation residual stays with its account.
  const byKey = new Map();
  for (const row of rows) {
    if (row.speculative) continue;                      // net worth recognises these at zero
    if (!_inScope(basis, state[row.stateKey], state, date)) continue;
    if (!byKey.has(row.stateKey)) byKey.set(row.stateKey, []);
    byKey.get(row.stateKey).push(row);
  }

  let total = 0;
  for (const [stateKey, list] of byKey) {
    const residual = list.filter(r => r.source === CUBE_SOURCE.RECONCILIATION)
      .reduce((s, r) => s + r.marketValue, 0);
    const known = list.filter(r => r.source !== CUBE_SOURCE.RECONCILIATION);
    const unknown = known.filter(r => r.assetClass === ASSET_CLASS.UNKNOWN && Math.abs(r.marketValue) > 0.005);
    const classified = known.filter(r => r.assetClass !== ASSET_CLASS.UNKNOWN);
    const classifiedSum = classified.reduce((s, r) => s + r.marketValue, 0);
    if (unknown.length > 0 || (Math.abs(residual) > 0.005 && !(Math.abs(classifiedSum) > 0))) {
      throw new Error(`Wealth basis filtered by asset class, but "${stateKey}" holds value the model `
        + 'cannot classify. Give its holdings an allocation, or clear Wealth Spend Classes (design 96 Q1).');
    }
    const scale = Math.abs(classifiedSum) > 0 ? 1 + residual / classifiedSum : 1;
    for (const r of classified) {
      if (r.assetClass === ASSET_CLASS.LIABILITY || wanted.has(r.assetClass)) total += r.marketValue * scale;
    }
  }
  return total;
}

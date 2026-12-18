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
 * add-value-price-level.test.mjs — #880: new money into an existing lot is indexed from the
 * AU level it was bought at.
 *
 * AU CGT indexation reads `acquisitionPriceLevel` (holdings-fifo `_indexFactor`:
 * level / acquisitionPriceLevel). `addValue` used to leave it alone, so every top-up was
 * indexed from the lot's ORIGINAL level. It now blends, as a lot merge does: the harmonic
 * mean weighted by AU base, which keeps Σ base × now / level exact.
 *
 * APL-1  the blend keeps the indexed base exact, and weights by the AU base when there is one.
 * APL-2  no level offered, income (basisDelta 0), or a lot with no stamped level: unchanged.
 * APL-3  the opportunistic rebalancer's buy into an existing lot blends at today's level.
 */

import { test } from 'node:test';
import assert   from 'node:assert/strict';

import { addValue } from '../../src/finance/holdings/holding-utils.js';
import { OpportunisticRebalanceApplyReducer } from '../../src/finance/behavioral/opportunistic-rebalance-apply-reducer.js';

const lot = (over = {}) => ({ id: 'l', allocation: 'EQUITY', marketValue: 10_000, costBasis: 10_000,
  acquisitionPriceLevel: 1.0, ...over });
const close = (a, b) => assert.ok(Math.abs(a - b) < 1e-12, `${a} vs ${b}`);

test('APL-1: the blend keeps Σ base × now / level exact', () => {
  const now = 1.5;
  const out = addValue(lot(), 5_000, { priceLevel: 1.25 });
  // indexed base before + new money's indexed base == the merged lot's indexed base
  close(out.costBasis * now / out.acquisitionPriceLevel, 10_000 * now / 1.0 + 5_000 * now / 1.25);
  // AU base, not costBasis, is what is indexed — and so what weights the blend
  const au = addValue(lot({ costBaseByCountry: { AU: 20_000 } }), 5_000, { priceLevel: 1.25 });
  close(au.acquisitionPriceLevel, 25_000 / (20_000 / 1.0 + 5_000 / 1.25));
});

test('APL-2: no level, income, or an unstamped lot is left as it is', () => {
  assert.equal(addValue(lot(), 5_000).acquisitionPriceLevel, 1.0, 'no level offered');
  assert.equal(addValue(lot(), 5_000, { basisDelta: 0, priceLevel: 1.25 }).acquisitionPriceLevel, 1.0,
    'growth credited as value, not a purchase');
  assert.equal(addValue(lot({ acquisitionPriceLevel: null }), 5_000, { priceLevel: 1.25 }).acquisitionPriceLevel, null,
    'an unstamped lot is back-cast from its date instead');
});

test('APL-3: the opportunistic rebalancer buys into an existing lot at today\'s level', () => {
  const state = { cpiAccumulator: { AU: 1.2 }, acct: { balance: 20_000, holdings: [
    lot({ id: 'eq' }), { id: 'bd', allocation: 'BOND', marketValue: 10_000, costBasis: 10_000, acquisitionPriceLevel: 1.0 },
  ] } };
  const out = new OpportunisticRebalanceApplyReducer().reduce(state, { type: 'OPPORTUNISTIC_REBALANCE_APPLY',
    stateKey: 'acct', legs: [{ allocation: 'BOND', delta: -5_000 }, { allocation: 'EQUITY', delta: 5_000 }] });
  const eq = (out.state ?? out).acct.holdings.find(h => h.id === 'eq');
  close(eq.acquisitionPriceLevel, 15_000 / (10_000 / 1.0 + 5_000 / 1.2));
});

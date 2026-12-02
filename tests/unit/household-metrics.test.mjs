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
 * household-metrics.test.mjs — design 137 §6.1.
 *
 * `deriveHouseholdMetrics` computes net worth, net liquidity and offset capacity from one
 * walk over the state, iterating only `metricRecords(state)`. It must write exactly what
 * registering the three separately wrote — same keys, same order, same bits — on a state
 * that reaches every branch each metric has: an account, a loan, an offset, property with a
 * mortgage, a speculative collectible, company equity, a preserved MSBS benefit, a foreign
 * account converted at a rate, and an age-gated account before and after its gate.
 */

import { test }   from 'node:test';
import assert     from 'node:assert/strict';
import { deriveHouseholdMetrics, metricRecords } from '../../src/finance/derived-metrics/household-metrics.js';
import { deriveNetWorth }        from '../../src/finance/derived-metrics/net-worth.js';
import { deriveNetLiquidity }    from '../../src/finance/derived-metrics/net-liquidity.js';
import { deriveOffsetCapacity }  from '../../src/finance/derived-metrics/offset-capacity.js';

const world = () => ({
  people: { primary: { id: 'primary', birthDate: '1970-03-01' } },
  effectiveExchangeRates: { USD_AUD: 1.5 },
  inflationAccumulator: { US: 1.1 },
  someFlag: true,
  aList: [1, 2, 3],
  checking:   { stateKey: 'checking', balance: 12_345.67, currency: { code: 'USD' }, drawdownPriority: 1 },
  auSavings:  { stateKey: 'auSavings', balance: 30_000, currency: { code: 'AUD' }, drawdownPriority: 2 },
  ira:        { stateKey: 'ira', balance: 250_000, currency: { code: 'USD' }, drawdownPriority: 3,
                minimumAge: 59.5, ownerId: 'primary', type: 'traditional-ira' },
  homeLoan:   { stateKey: 'homeLoan', type: 'loan', balance: 400_000, currency: 'AUD', linkedPropertyKey: 'home' },
  offset:     { stateKey: 'offset', type: 'offset', balance: 150_000, currency: 'AUD', offsetsPropertyKey: 'home' },
  home:       { kind: 'real-property', value: 900_000, mortgageBalance: 0, currency: 'AUD' },
  art:        { kind: 'collectible', value: 50_000, speculative: true },
  company:    { kind: 'company', value: 75_000 },
  msbsAccount:{ scheme: 'MSBS', role: 'super', ownerId: 'primary', balance: 1, currency: 'AUD',
                employerBenefit: { funded: 100, unfunded: 1_000 } },
  metrics:    {},
});

function separately(state, date) {
  deriveNetWorth(state, date);
  deriveNetLiquidity(state, date);
  deriveOffsetCapacity(state, date);
  return state.metrics;
}

for (const date of [new Date(Date.UTC(2026, 0, 1)), new Date(Date.UTC(2031, 0, 1))]) {
  test(`HHM-1 (${date.getUTCFullYear()}): one walk writes what the three separate metrics wrote`, () => {
    const a = separately(world(), date);
    const s = world();
    deriveHouseholdMetrics(s, date);
    assert.deepEqual(Object.entries(s.metrics), Object.entries(a), 'same keys, same order, same values');
  });
}

test('HHM-2: the age gate moves net liquidity, so both dates are a real test', () => {
  const before = separately(world(), new Date(Date.UTC(2026, 0, 1))).netLiquidity;
  const after  = separately(world(), new Date(Date.UTC(2031, 0, 1))).netLiquidity;
  assert.notEqual(before, after);
});

test('HHM-3: metricRecords keeps state order and drops everything no metric reads', () => {
  const keys = metricRecords(world()).map(r => r.stateKey ?? r.kind ?? r.scheme);
  assert.deepEqual(keys,
    ['checking', 'auSavings', 'ira', 'homeLoan', 'offset', 'real-property', 'collectible', 'company', 'MSBS']);
});

test('HHM-4: an MSBS record with no balance still reaches the unfunded benefit', () => {
  const s = world();
  delete s.msbsAccount.balance;
  const a = separately(structuredClone(s), new Date(Date.UTC(2026, 0, 1)));
  deriveHouseholdMetrics(s, new Date(Date.UTC(2026, 0, 1)));
  assert.equal(s.metrics.msbsUnfundedBenefit, a.msbsUnfundedBenefit);
  assert.ok(s.metrics.msbsUnfundedBenefit > 0);
});

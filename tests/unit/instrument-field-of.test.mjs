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
 * instrument-field-of.test.mjs — design 137 §5.
 *
 * `instrumentFieldOf(h, securityOf(h, securities), f)` replaces `instrumentOf(h, securities)[f]`
 * on hot paths. It must give the same answer for every field in every case the spread
 * distinguishes, including the two the `instrumentOf` docblock warns about: a field the
 * security carries as an explicit `null` overrides the holding's value, and an absent one
 * does not.
 */

import { test }   from 'node:test';
import assert     from 'node:assert/strict';
import { instrumentOf, securityOf, instrumentFieldOf } from '../../src/finance/holdings/holding-utils.js';

const securities = Object.freeze({
  full:    Object.freeze({ id: 'full', rateKey: 'EQUITY_US', dividendYield: 0.015, hedgeRatio: 0.5 }),
  nulls:   Object.freeze({ id: 'nulls', rateKey: null, dividendYield: null }),
  sparse:  Object.freeze({ id: 'sparse' }),
});

const holdings = [
  { id: 'h1', securityId: 'full',   rateKey: 'GOLD', dividendYield: 0.9, marketValue: 100 },
  { id: 'h2', securityId: 'nulls',  rateKey: 'GOLD', dividendYield: 0.9, marketValue: 100 },
  { id: 'h3', securityId: 'sparse', rateKey: 'GOLD', couponRate: 0.04,   marketValue: 100 },
  { id: 'h4', securityId: 'missing', rateKey: 'GOLD', marketValue: 100 },
  { id: 'h5', rateKey: 'EQUITY_AU', marketValue: 100 },
  { id: 'h6', securityId: null, marketValue: 100 },
];

const FIELDS = ['id', 'rateKey', 'dividendYield', 'hedgeRatio', 'couponRate', 'marketValue', 'nope'];

for (const registry of [securities, null]) {
  test(`IFO-1 (${registry ? 'with' : 'without'} a registry): every field equals the spread view's`, () => {
    for (const h of holdings) {
      const view = instrumentOf(h, registry);
      const sec  = securityOf(h, registry);
      for (const f of FIELDS) {
        assert.equal(instrumentFieldOf(h, sec, f), view[f], `${h.id}.${f}`);
      }
    }
  });
}

test('IFO-2: an explicit null on the security wins; an absent field falls through to the lot', () => {
  const [, nulls, sparse] = holdings;
  assert.equal(instrumentFieldOf(nulls, securityOf(nulls, securities), 'rateKey'), null);
  assert.equal(instrumentFieldOf(sparse, securityOf(sparse, securities), 'rateKey'), 'GOLD');
  assert.equal(instrumentFieldOf(holdings[0], securityOf(holdings[0], securities), 'id'), 'full',
    "the security's id, as the spread gives it");
});

test('IFO-3: securityOf is null exactly where instrumentOf returns the holding itself', () => {
  for (const h of holdings) {
    assert.equal(securityOf(h, securities) === null, instrumentOf(h, securities) === h, h.id);
  }
});

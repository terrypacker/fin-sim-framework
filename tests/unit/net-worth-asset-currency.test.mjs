/*
 * Copyright (c) 2026 Terry Packer.
 *
 * This file is part of Terry Packer's Work.
 * See www.terrypacker.com for further info.
 *
 * Licensed under the Apache License, Version 2.0 (the "License");
 * you may not use this file except in compliance with the License.
 * You may obtain a copy of the License at
 *
 *     http://www.apache.org/licenses/LICENSE-2.0
 *
 * Unless required by applicable law or agreed to in writing, software
 * distributed under the License is distributed on an "AS IS" BASIS,
 * WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
 * See the License for the specific language governing permissions and
 * limitations under the License.
 */

// #876 — an asset held outside the plan's base currency counts in net worth at its
// converted value. Net worth reads an entry's currency (`currencyOf`) and falls back to
// the base currency, so an asset whose state carried no `currency` counted at face value.
//
// NWC-1  a collectible's state carries its currency, from the country when none is authored
// NWC-2  an AU collectible counts at its USD value in a USD plan
// NWC-3  a promoted bequest record with no currency is seeded in its country's currency

import { test } from 'node:test';
import assert   from 'node:assert/strict';

import { US_COLLECTIBLES } from '../../src/scenarios/toolsets/us-collectibles-toolset.js';
import { BequestService } from '../../src/finance/services/bequest-service.js';
import { computeNetWorth } from '../../src/finance/derived-metrics/net-worth.js';
import { AUD } from '../../src/finance/assets/account.js';
import { toBaseCurrency } from '../../src/finance/fx/to-base-currency.js';

const SPOT = 1.5;   // 1 USD = A$1.50

const project = (collectibles) => US_COLLECTIBLES.state({ collectibles });

test('NWC-1: a collectible\'s state carries its currency', () => {
  const st = project([
    { stateKey: 'car', country: 'AU', value: 1 },
    { stateKey: 'art', country: 'US', value: 1 },
    { stateKey: 'gold', value: 1 },
    { stateKey: 'odd', country: 'US', currency: AUD, value: 1 },
  ]);
  assert.equal(st.car.currency.code, 'AUD');
  assert.equal(st.art.currency.code, 'USD');
  assert.equal(st.gold.currency.code, 'USD', 'no country is US');
  assert.equal(st.odd.currency.code, 'AUD', 'an authored currency wins over the country');
});

test('NWC-2: net worth converts a collectible held in the other currency', () => {
  const st = { effectiveExchangeRates: { USD_AUD: SPOT },
    ...project([{ stateKey: 'car', country: 'AU', value: 150_000 }]) };
  assert.equal(computeNetWorth(st, 'USD'), 100_000, 'A$150,000 at 1.5');
  assert.equal(computeNetWorth(st, 'AUD'), 150_000, 'in its own currency, as is');
});

test('NWC-2b: an AUD base converts a USD amount through the inverse pair (#877)', () => {
  const st = { effectiveExchangeRates: { USD_AUD: SPOT } };
  assert.equal(toBaseCurrency(100, 'USD', 'AUD', st), 150, 'USD 100 at USD_AUD 1.5 is A$150');
  assert.equal(toBaseCurrency(150, 'AUD', 'USD', st), 100, 'the direct pair is unchanged');
  assert.equal(toBaseCurrency(100, 'USD', 'AUD', { effectiveExchangeRates: { AUD_USD: 0.5, USD_AUD: SPOT } }), 200,
    'a direct pair, when present, wins');
  assert.equal(toBaseCurrency(100, 'NZD', 'AUD', st), 100, 'no pair either way is par');
  const both = { effectiveExchangeRates: { USD_AUD: SPOT },
    ...project([{ stateKey: 'art', country: 'US', value: 100_000 }]) };
  assert.equal(computeNetWorth(both, 'AUD'), 150_000, 'a USD collectible in an AUD base');
});

test('NWC-3: a promoted bequest record with no currency is seeded in its country\'s', () => {
  const seed = (record, category) => BequestService.prototype._seedFromRecord.call({}, record, category);
  for (const category of ['collectible', 'real-property', 'account']) {
    assert.equal(seed({ stateKey: 'x', country: 'AU', currency: null }, category).currency.code, 'AUD', category);
    assert.equal(seed({ stateKey: 'x', country: 'US', currency: null }, category).currency.code, 'USD', category);
  }
  assert.equal(seed({ stateKey: 'x', country: 'US', currency: AUD }, 'collectible').currency.code, 'AUD', 'authored wins');
});

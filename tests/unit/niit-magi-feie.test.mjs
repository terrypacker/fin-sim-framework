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
 * niit-magi-feie.test.mjs — #852. §1411(d) modified AGI is AGI plus the §911 exclusion. This
 * model leaves the excluded wages inside `agi` (the exclusion is applied by stacking), so the
 * exclusion must not be added again: electing the FEIE leaves modified AGI where it was.
 */

import { test } from 'node:test';
import assert   from 'node:assert/strict';

import { UsTaxRates2026 } from '../../src/finance/tax/us/us-tax-rates-2026.js';

const state = {
  usFilingSingle: false,
  currentPeriods: { US: { startMs: Date.UTC(2026, 0, 1) } },
  effectiveExchangeRates: { USD_AUD: 1 },
  people: { primary: { residency: 'AU' } },
  auPersonEarnedIncomeYTD: { primary: 120_000 },
  usOrdinaryIncomeYTD: 220_000,          // 120k AU wages + 100k interest
  usNetInvestmentIncomeYTD: 100_000,
};

test('NIIT-MAGI-1: electing the FEIE does not raise modified AGI, so it does not raise NIIT', () => {
  const off = new UsTaxRates2026().computeTax({ ...state, usFeieElected: false });
  const on  = new UsTaxRates2026().computeTax({ ...state, usFeieElected: true });
  assert.ok(on.feieExcluded > 0);
  assert.equal(on.modifiedAgi, off.modifiedAgi);
  assert.equal(on.modifiedAgi, 220_000, 'the wages are counted once');
  assert.equal(on.niitTax, off.niitTax);
  assert.equal(on.niitTax, 0, 'under the $250,000 threshold; counted twice it was 340,000 and paid 3.8% of 90,000');
});

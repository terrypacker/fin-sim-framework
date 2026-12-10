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
 * evt-s121-surviving-spouse.test.mjs — #854, IRC §121(b)(4).
 *
 * "In the case of a sale or exchange of property by an unmarried individual whose spouse is
 * deceased on the date of such sale, paragraph (1) shall be applied by substituting
 * '$500,000' for '$250,000' if such sale occurs not later than 2 years after the date of
 * death of such spouse and the requirements of paragraph (2)(A) were met immediately before
 * such date of death."
 *
 * The survivor files single (or as a qualifying surviving spouse, or head of household) from
 * the year after the death, and `usFilingSingle` is true for all three, so the model gave
 * every such sale $250,000. Both §121 callers (the US house and the AU house) now take the
 * ceiling from `us121CeilingUsd`.
 *
 * Run with: node --test tests/unit/evt-s121-surviving-spouse.test.mjs
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  us121CeilingUsd, us121SurvivingSpouseWithinTwoYears,
} from '../../src/finance/account-rules/main-residence.js';
import { UsHouseSaleApplyReducer } from '../../src/finance/account-rules/us/us-real-property-classes.js';
import { AuTaxModule2026 } from '../../src/finance/tax/au/au-tax-module-2026.js';

const D = (y, m = 0, d = 1) => Date.UTC(y, m, d);
const DEATH = D(2040, 5, 15);   // 15 June 2040

const widowed = (extra = {}) => ({
  usFilingSingle: true, usFilingSingleBase: false,
  deceased: { spouse: { date: new Date(DEATH), taxJurisdiction: 'US' } },
  ...extra,
});

test('EVT-121S-1: within two years of the death the survivor keeps $500,000', () => {
  assert.equal(us121CeilingUsd(widowed(), D(2041, 2, 1)), 500_000, 'the year after');
  assert.equal(us121CeilingUsd(widowed(), D(2042, 5, 15)), 500_000, '"not later than 2 years": the day itself');
  assert.equal(us121CeilingUsd(widowed(), D(2042, 5, 16)), 250_000, 'the day after is outside');
  assert.equal(us121CeilingUsd(widowed(), D(2045)), 250_000, 'long after');
});

test('EVT-121S-2: a joint return needs no rule, and a single plan never had a spouse', () => {
  // The death year: the survivor still makes a joint return, so usFilingSingle is false.
  assert.equal(us121CeilingUsd({ ...widowed(), usFilingSingle: false }, D(2040, 8)), 500_000);
  assert.equal(us121CeilingUsd({ usFilingSingle: false }, D(2040)), 500_000);
  // Configured single: §121(b)(4) needs a spouse, and the plan has none.
  assert.equal(us121CeilingUsd(widowed({ usFilingSingleBase: true }), D(2041)), 250_000);
  assert.equal(us121CeilingUsd({ usFilingSingle: true }, D(2041)), 250_000, 'no death on record');
});

test('EVT-121S-3: the death must be on or before the sale, and the date is read in any shape', () => {
  assert.equal(us121SurvivingSpouseWithinTwoYears(widowed(), D(2040, 0, 1)), false, 'sale before the death');
  assert.equal(us121SurvivingSpouseWithinTwoYears(widowed(), null), false, 'no sale date');
  for (const date of [DEATH, new Date(DEATH).toISOString(), new Date(DEATH)]) {
    const st = widowed({ deceased: { spouse: { date } } });
    assert.equal(us121SurvivingSpouseWithinTwoYears(st, D(2041)), true, `date as ${typeof date}`);
  }
});

// ── The US house ────────────────────────────────────────────────────────────

const usSale = (state, saleMs) => {
  const reducer = new UsHouseSaleApplyReducer({
    accountService: { transaction: () => {}, creditPurchase: () => {} },
    stateRegistry:  {},
  });
  const result = reducer.reduce({
    usSavingsAccount: { balance: 5_000 },
    usHouseProperty:  { isPrimaryResidence: true, accumulatedDepreciation: 0 },
    ...state,
  }, {
    type: 'US_HOUSE_SALE_APPLY',
    salePrice: 1_000_000, costBasis: 400_000,   // $600k gain
    mortgageBalance: 0, stateKey: 'usHouseProperty',
    destinationKey: 'usSavingsAccount', residency: 'US',
  }, new Date(saleMs));
  return result.next.find(a => a.type === 'US_HOUSE_SALE_TAX');
};

test('EVT-121S-4: the US house — a widowed seller within two years excludes $500,000', () => {
  assert.equal(usSale(widowed(), D(2041, 9)).gain, 100_000, '600k − 500k');
  assert.equal(usSale(widowed(), D(2043)).gain, 350_000, 'past two years: 600k − 250k');
  // A head-of-household or surviving-spouse status changes nothing: usFilingSingle is
  // true for both, and (b)(4) is the only route to the joint figure.
  assert.equal(usSale(widowed({ usFilingStatus: 'QSS' }), D(2041, 9)).gain, 100_000);
});

// ── The AU house (US side of an Australian dwelling) ────────────────────────

test('EVT-121S-5: the AU house — the same ceiling, converted to AUD', () => {
  const fn = new AuTaxModule2026().getReducerFns().get('AU_HOUSE_SALE_TAX');
  const run = (saleMs) => fn({
    usCapitalGainsYTD: 0, auCapitalGainsYTD: 0,
    effectiveExchangeRates: { USD_AUD: 1.5, AUD_USD: 1 / 1.5 },
    ...widowed(),
  }, {
    type: 'AU_HOUSE_SALE_TAX', residency: 'US',
    gain: 1_200_000, auLongTermGain: 1_200_000, auShortTermGain: 0,
    auTaxableFraction: 1, depreciationGain: 0,
    ownershipType: 'joint', ownerId: 'primary', owners: [],
    acquisitionMs: D(2010), saleMs, isPrimaryResidence: true,
  });
  // A$1.2m gain; the US$500,000 ceiling is A$750,000 at 1.5, leaving A$450,000 = US$300,000.
  const within = run(D(2041, 9)).usCapitalGainsYTD;
  assert.ok(Math.abs(within - 300_000) < 0.01, `within two years: ${within}`);
  // Past two years: A$375,000 excluded, A$825,000 = US$550,000 taxable.
  const after = run(D(2043)).usCapitalGainsYTD;
  assert.ok(Math.abs(after - 550_000) < 0.01, `after two years: ${after}`);
});

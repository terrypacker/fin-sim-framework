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
 * #789 — s115-102 new residential dwellings (design 143 phase 6). The author states that a
 * dwelling is new (s26-160(3) leaves the test to a ministerial instrument); the model then
 * applies the Act's consequences:
 *   - s112-155(1)(e): the 1 July 2027 deemed sale does not reach it;
 *   - s115-100(a): its gain from 1 July 2027 keeps the 50% discount;
 *   - s114-25(2)(a): it is not indexed;
 *   - s119-5(2)(b): it is not a minimum tax capital gain;
 *   - s115-102(1)(b): none of this for an owner s115-105 reaches (Case A / B instead).
 */

import { test } from 'node:test';
import assert   from 'node:assert/strict';

import { AuCgtDeemedSale2027Reducer, AU_DEEMED_SALE_MS } from '../../src/finance/tax/au/au-cgt-deemed-sale-2027.js';
import { deemedSaleExclusion, isAuNewResidentialDwelling } from '../../src/finance/tax/au/au-cgt-2027-property.js';
import { AuHouseSaleApplyReducer } from '../../src/finance/account-rules/au/au-real-property-classes.js';
import { AuTaxModule2027 } from '../../src/finance/tax/au/au-tax-module-2027.js';
import { AuTaxRates2027 } from '../../src/finance/tax/au/au-tax-rates-2027.js';
import { ScenarioSerializer } from '../../src/scenarios/scenario-serializer.js';
import { makeAccount, makeServices } from '../helpers/reducer-fixtures.js';

const ms = (iso) => Date.parse(iso);
const close = (a, b, msg) => assert.ok(Math.abs((a ?? 0) - b) < 0.02, `${msg}: got ${a}, want ${b}`);

const house = (over = {}) => ({
  kind: 'real-property', stateKey: 'auHouse', name: 'AU House', country: 'AU',
  value: 900_000, costBasis: 400_000, mortgageBalance: 0,
  acquisitionDate: '2017-07-01', isPrimaryResidence: false,
  ownershipType: 'sole', ownerId: 'p1', auNewResidentialDwelling: true,
  accumulatedDepreciation: 0, capitalizedImprovements: 0, ...over,
});
const world = (prop, person = {}) => ({
  people: { primary: { id: 'p1', residency: 'AU', ...person } },
  cpiRates: { AU: 0.03 }, cpiAccumulator: { AU: 1.2 },
  auSavingsAccount: makeAccount({ stateKey: 'auSavingsAccount', currency: 'AUD',
    holdings: [{ id: 'h', marketValue: 1000, costBasis: 1000 }] }),
  auHouse: prop,
});
const sellAu = (state, date = '2032-07-01') =>
  new AuHouseSaleApplyReducer(makeServices()).reduce({ ...state, cpiAccumulator: { AU: 1.38 } }, {
    type: 'AU_HOUSE_SALE_APPLY', salePrice: 1_100_000, costBasis: 400_000, mortgageBalance: 0,
    residency: 'AU', ownershipType: 'sole', ownerId: 'p1',
    stateKey: 'auHouse', destinationKey: 'auSavingsAccount',
  }, new Date(date)).next.find(a => a.type === 'AU_HOUSE_SALE_TAX');

test('ND-1: s112-155(1)(e) — the 1 July 2027 deemed sale leaves a new dwelling alone', () => {
  const stamped = new AuCgtDeemedSale2027Reducer().reduce(world(house()),
    { type: 'AU_PERIOD_ADVANCE', period: { startMs: AU_DEEMED_SALE_MS } }).auHouse.auDeemedSale2027;
  assert.equal(stamped.applied, false);
  assert.equal(stamped.reason, 'new-residential-dwelling');
  assert.equal(isAuNewResidentialDwelling(house({ country: 'US' })), false, 'an Australian dwelling only (s26-160(4A))');
  assert.equal(deemedSaleExclusion(world(house({ auNewResidentialDwelling: false })), house({ auNewResidentialDwelling: false })), null);
});

test('ND-2: the sale is flagged and not indexed (s114-25(2)(a)); before 2027 it is not flagged', () => {
  const tax = sellAu(world(house()));
  assert.equal(tax.auNewResidentialDwelling, true);
  assert.equal(tax.auIndexedGain, 700_000, 'the nominal gain: no indexation');
  assert.equal(tax.auDeferredGain, undefined, 'no deemed sale, so no deferred gain');
  const plain = sellAu(world(house({ auNewResidentialDwelling: false })));
  assert.ok(plain.auIndexedGain < 700_000, 'an ordinary dwelling is indexed');
  assert.equal(sellAu(world(house()), '2027-03-01').auNewResidentialDwelling, undefined);
});

const houseTax = (over = {}) => ({
  type: 'AU_HOUSE_SALE_TAX', residency: 'AU', ownershipType: 'sole', ownerId: 'p1',
  gain: 700_000, auShortTermGain: 0, auLongTermGain: 700_000, auIndexedGain: 700_000,
  auTaxableFraction: 1, acquisitionMs: ms('2017-07-01'), saleMs: ms('2032-07-01'),
  auDeemedSaleReason: 'new-residential-dwelling', auNewResidentialDwelling: true, ...over,
});
const books = (person, over) => new AuTaxModule2027().getReducerFns().get('AU_HOUSE_SALE_TAX')(
  { people: { primary: { id: 'p1', residency: 'AU', ...person } }, auCapitalGainsYTD: 0,
    usCapitalGainsYTD: 0, usOrdinaryIncomeYTD: 0 }, houseTax(over));

test('ND-3: a resident owner\'s gain is a 50% discount gain, recorded outside the minimum tax', () => {
  const out = books({});
  close(out.auPersonPost2027DiscountBaseYTD.primary, 700_000, 'base');
  close(out.auPersonPost2027DiscountAllowanceYTD.primary, 350_000, 's115-100(a): 50%');
  close(out.auPersonPost2027NewDwellingYTD.primary, 700_000, 'excluded from s119-5');
  close(out.auPersonRealCapitalGainsYTD.primary, 700_000, 'the real gain is the nominal one');
});

test('ND-4: s115-102 does not apply — an owner abroad, a sale within 12 months, a loss', () => {
  const abroad = books({ residencyHistory: [{ fromMs: null, country: 'AU' },
    { fromMs: ms('2029-01-01'), country: 'US' }, { fromMs: ms('2030-01-01'), country: 'AU' }] });
  assert.equal(abroad.auPersonPost2027NewDwellingYTD, undefined, 's115-102(1)(b)');
  assert.ok(abroad.auPersonPost2027DiscountAllowanceYTD.primary < 350_000, 'Case A instead, at s115-115');
  assert.equal(books({}, { acquisitionMs: ms('2032-01-01') }).auPersonPost2027NewDwellingYTD, undefined, 's115-25');
  assert.equal(books({}, { gain: -10_000, auLongTermGain: -10_000, auIndexedGain: -10_000 })
    .auPersonPost2027NewDwellingYTD, undefined, 'a loss is not a discount gain');
});

test('ND-5: the rates keep a new dwelling\'s gain out of the 30% minimum tax', () => {
  const r = new AuTaxRates2027();
  const base = { people: { primary: { residency: 'AU' } }, auOrdinaryIncomeYTD: 0, auNonResidentWithholdingYTD: 0,
    auSuperTaxYTD: 0, auFrankingCreditYTD: 0, auCapitalGainsYTD: 100_000, auRealCapitalGainsYTD: 100_000,
    auPost2027DiscountBaseYTD: 100_000, auPost2027DiscountAllowanceYTD: 50_000 };
  const caseA = r.computeTax(base);
  const nd    = r.computeTax({ ...base, auPost2027NewDwellingYTD: 100_000 });
  assert.equal(nd.discountedCapitalGains, caseA.discountedCapitalGains, 'the same 50% discount');
  assert.ok(caseA.cgtMinimumTaxTopUp > 0, 'a 50% gain in the floor\'s base is topped up');
  assert.equal(nd.cgtMinimumTaxTopUp, 0, 's119-5(2)(b)');
  const lossy = r._applyCapitalLosses({ ...base, auPost2027NewDwellingYTD: 100_000, auCapitalLossPool: 40_000 });
  close(lossy.post2027NewDwelling, 60_000, 'losses net it in proportion');
});

test('ND-6: the flag round-trips through the serializer, and is left out when unset', () => {
  const out = ScenarioSerializer._makeRealProperty({ value: 1, country: 'AU', auNewResidentialDwelling: true });
  assert.equal(out.auNewResidentialDwelling, true);
  assert.equal(ScenarioSerializer._makeRealProperty({ value: 1, country: 'AU' }).auNewResidentialDwelling, false);
});

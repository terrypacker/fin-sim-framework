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
 * au-cgt-collectable-exemptions.test.mjs — issue #787.
 *
 * ITAA97 s118-5(a) disregards a capital gain or loss from a car; s118-10(1) one from a
 * collectable whose first cost-base element is $500 or less (docs/au-tax/ITAA-1997 VOL03).
 * Neither was modelled, so the au-single-homeowner golden's classic car paid AU CGT. The US
 * side of the sale is unchanged.
 */

import { test } from 'node:test';
import assert   from 'node:assert/strict';

import { CollectibleSaleApplyReducer } from '../../src/finance/account-rules/us/us-collectible-classes.js';
import { Collectible }        from '../../src/finance/assets/collectible.js';
import { ScenarioSerializer } from '../../src/scenarios/scenario-serializer.js';
import { UsTaxModule2026 }    from '../../src/finance/tax/us/us-tax-module-2026.js';

const reducer = () => new CollectibleSaleApplyReducer({ accountService: { transaction() {}, creditPurchase() {} }, stateRegistry: {} });

function sell(col, { salePrice = 80_000, costBasis = 45_000 } = {}) {
  const state = {
    people: { primary: { residency: 'AU' } },
    auSavingsAccount: { balance: 0 },
    col: { value: salePrice, country: 'AU', currency: { code: 'AUD' }, ...col },
  };
  const next = reducer().reduce(state, {
    salePrice, costBasis, residency: 'AU', stateKey: 'col', destinationKey: 'auSavingsAccount',
  }, new Date(Date.UTC(2030, 0, 15)));
  return next.next.find(a => a.type === 'COLLECTIBLE_SALE_TAX');
}

test('a car: no AU gain, no AU character, marked s118-5; the US gain stands', () => {
  const tax = sell({ auCgtExemption: 'CAR' });
  assert.equal(tax.auCgtExempt, 's118-5');
  assert.equal(tax.auGain, 0);
  assert.equal(tax.auIndexedGain, 0);
  assert.equal(tax.auShortTermGain + tax.auLongTermGain, 0);
  assert.equal(tax.gain, 35_000, 'the US still taxes the sale');
});

test('a car sold at a loss: the AU loss is disregarded too', () => {
  const tax = sell({ auCgtExemption: 'CAR' }, { salePrice: 30_000 });
  assert.equal(tax.auShortTermGain + tax.auLongTermGain, 0);
});

test('a collectable that cost $500 or less is exempt without a flag (s118-10)', () => {
  assert.equal(sell({}, { salePrice: 2_000, costBasis: 500 }).auCgtExempt, 's118-10');
  assert.equal(sell({}, { salePrice: 2_000, costBasis: 501 }).auCgtExempt, undefined);
});

test('bullion is not a collectable: the $500 test never reaches gold', () => {
  assert.equal(sell({ isGold: true }, { salePrice: 2_000, costBasis: 400 }).auCgtExempt, undefined);
});

test('an ordinary collectible is unchanged', () => {
  const tax = sell({});
  assert.equal(tax.auCgtExempt, undefined);
  assert.equal(tax.auGain, 35_000);
});

test('an AU-resident US citizen books no AU gain from the car', () => {
  const tax = sell({ auCgtExemption: 'CAR' });
  const fn = new UsTaxModule2026().getReducerFns().get('COLLECTIBLE_SALE_TAX');
  const next = fn({ people: { primary: { residency: 'AU' } }, auCapitalGainsYTD: 0,
    usCollectibleGainsYTD: 0, exchangeRates: { USD_AUD: 1 } }, tax);
  assert.equal(next.auCapitalGainsYTD ?? 0, 0);
  assert.equal(next.usCollectibleGainsYTD, 35_000);
});

test('the flag round-trips, and an unflagged collectible gains no key', () => {
  const flagged = ScenarioSerializer._serializeCollectible(new Collectible(1, { auCgtExemption: 'CAR' }));
  assert.equal(flagged.auCgtExemption, 'CAR');
  assert.equal(ScenarioSerializer._makeCollectible(flagged).auCgtExemption, 'CAR');
  assert.ok(!('auCgtExemption' in ScenarioSerializer._serializeCollectible(new Collectible(1, {}))));
});

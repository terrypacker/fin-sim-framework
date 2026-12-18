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

// #875 — a company stake priced in AUD is credited and taxed in AUD, not as USD.
//
// CS-1  the proceeds are credited in the stake's currency; the tax action states it
// CS-2  the US module converts the gain to USD before booking it
// CS-3  an AU resident's AU buckets take the AUD gain once, and an AU stake stays out of
//       the Art. 22(2) removal set; the FY2027 real bucket converts the same way
// CS-4  a US stake's sale is exactly as before: no currency field, gain read as USD
// CS-5  the state capital-gains bucket converts an AUD disposal gain
// CS-6  design 149 — with the measure on, the US gain is from the opening rate
// CS-7  the stake's state carries its currency, so net worth converts it

import { test } from 'node:test';
import assert   from 'node:assert/strict';

import { CompanySaleApplyReducer } from '../../src/finance/account-rules/us/us-income-classes.js';
import { UsTaxModule2026 } from '../../src/finance/tax/us/us-tax-module-2026.js';
import { AuTaxModule2027 } from '../../src/finance/tax/au/au-tax-module-2027.js';
import { StateIncomeClassificationReducer } from '../../src/finance/tax/state/state-income-classification.js';
import { hasNonUsdAsset, US_AU_CROSS_BORDER } from '../../src/scenarios/toolsets/us-au-cross-border-toolset.js';
import { US_COMPANY_SALE } from '../../src/scenarios/toolsets/us-company-sale-toolset.js';
import { makeAccount } from '../helpers/reducer-fixtures.js';

const SPOT  = 1.5;   // 1 USD = A$1.50
const SALE  = new Date(Date.UTC(2032, 0, 15));
const close = (a, b, msg) => assert.ok(Math.abs((a ?? 0) - b) < 0.02, `${msg}: got ${a}, want ${b}`);

/** A household holding one stake; the design 149 measure on only when `opening` is given. */
function household({ residency = 'US', opening = null, stake = {} } = {}) {
  return {
    people: { primary: { residency } },
    effectiveExchangeRates: { USD_AUD: SPOT },
    ...(opening != null ? { usFxOpeningRate: opening } : {}),
    usCapitalGainsYTD: 0,
    auCapitalGainsYTD: 0, auDiscountableGainsYTD: 0,
    usSavingsAccount: makeAccount({ stateKey: 'usSavingsAccount', currency: 'USD', balance: 0 }),
    auSavingsAccount: makeAccount({ stateKey: 'auSavingsAccount', currency: 'AUD', balance: 0 }),
    currentPeriods: { US: { startMs: Date.UTC(2032, 0, 1) }, AU: { startMs: Date.UTC(2031, 6, 1) } },
    stake: { kind: 'company', stateKey: 'stake', value: 300_000, costBasis: 100_000,
             country: 'AU', currency: { code: 'AUD' }, ...stake },
  };
}

/** Sell the stake to `destinationKey`, recording every credit the account service is asked for. */
function sell(state, { destinationKey = 'auSavingsAccount', salePrice = 300_000, costBasis = 100_000 } = {}) {
  const credits = [];
  const accountService = { creditPurchase: (acct, v) => credits.push([acct.stateKey, v]), transaction() {} };
  const next = new CompanySaleApplyReducer({ accountService, stateRegistry: {} })
    .reduce(state, { salePrice, costBasis, residency: state.people.primary.residency, stateKey: 'stake', destinationKey }, SALE);
  return { next, credits, tax: next.next.find(a => a.type === 'COMPANY_SALE_TAX'),
           fx: next.next.find(a => a.type === 'INTL_TRANSFER_RECORD') };
}

const usBook = (state, tax) => new UsTaxModule2026().getReducerFns().get('COMPANY_SALE_TAX')(state, tax);

test('CS-1: an AUD stake\'s proceeds are credited in AUD, and its tax action says so', () => {
  const { credits, tax, fx } = sell(household());
  assert.deepEqual(credits, [['auSavingsAccount', 300_000]], 'A$300,000 into AU cash, no conversion');
  assert.equal(fx, undefined, 'no international transfer');
  assert.equal(tax.currency, 'AUD');
  assert.equal(tax.gain, 200_000, 'in the stake\'s currency');
  assert.equal(tax.proceeds, 300_000);
  // Into a US account the AUD price is converted, not read as dollars.
  const us = sell(household(), { destinationKey: 'usSavingsAccount' });
  assert.ok(us.credits[0][1] < 200_001, `converted: ${us.credits[0][1]}`);
  assert.equal(us.fx?.from, 'AUD');
});

test('CS-2: the US module books the AUD gain in dollars', () => {
  const { next, tax } = sell(household());
  const booked = usBook(next, tax);
  close(booked.usCapitalGainsYTD, 200_000 / SPOT, 'A$200,000 at 1.5');
});

test('CS-3: an AU resident\'s AU buckets take the AUD gain once; an AU stake is not US-source for Art. 22(2)', () => {
  const s = household({ residency: 'AU' });
  const { next, tax } = sell(s);
  const booked = usBook(next, tax);
  // Attributed to the holder (design 76 Gap B), so the per-person twins carry it.
  close(booked.auPersonCapitalGainsYTD?.primary, 200_000, 'the AUD gain, not ×1.5');
  close(booked.auPersonDiscountableGainsYTD?.primary, 200_000, 'discountable');
  assert.equal(booked.auPersonUsSourceCapGainsAudYTD?.primary ?? 0, 0, 'out of the Art. 22(2) removal set');
  assert.equal(booked.usSourceCapGainsAudYTD ?? 0, 0);
  close(booked.usCapitalGainsYTD, 200_000 / SPOT, 'US side in dollars');
  // The FY2027 real bucket converts from the same currency (no indexation level stamped).
  const au = new AuTaxModule2027().getReducerFns().get('COMPANY_SALE_TAX')({ ...next, auRealCapitalGainsYTD: 0 }, tax);
  close(au.auPersonRealCapitalGainsYTD?.primary, 200_000, 'real AU gain in AUD');
  assert.equal(au.auPersonUsSourceRealCapGainsAudYTD?.primary ?? 0, 0, 'AU-source');
});

test('CS-4: a US stake\'s sale is unchanged', () => {
  const s = household({ stake: { country: 'US', currency: { code: 'USD' } } });
  const { next, tax, credits } = sell(s, { destinationKey: 'usSavingsAccount' });
  assert.deepEqual(credits, [['usSavingsAccount', 300_000]]);
  assert.equal(tax.currency, undefined, 'no currency field on a USD sale');
  assert.equal(tax.stateKey, undefined);
  assert.equal(tax.usCostBasis, undefined);
  assert.equal(usBook(next, tax).usCapitalGainsYTD, 200_000);
  // A stake with no state entry at all is USD, as it always was.
  const bare = new CompanySaleApplyReducer({ accountService: { creditPurchase() {}, transaction() {} }, stateRegistry: {} })
    .reduce(household(), { salePrice: 50_000, costBasis: 10_000, residency: 'US', destinationKey: 'usSavingsAccount' }, SALE);
  assert.equal(bare.next.find(a => a.type === 'COMPANY_SALE_TAX').currency, undefined);
});

test('CS-5: the state capital-gains bucket converts an AUD disposal gain', () => {
  const r = new StateIncomeClassificationReducer('COMPANY_SALE_TAX');
  const base = { ...household(), residencyState: 'CA', people: { primary: { residency: 'US', state: 'CA' } } };
  const v = r._amount(base, { type: 'COMPANY_SALE_TAX', gain: 150_000, currency: 'AUD' });
  close(v, 100_000, 'A$150,000 at 1.5');
  assert.equal(r._amount(base, { type: 'COMPANY_SALE_TAX', gain: 150_000 }), 150_000, 'a USD gain as is');
  // The same for an AUD collectible or brokerage disposal.
  close(new StateIncomeClassificationReducer('COLLECTIBLE_SALE_TAX')._amount(base, { gain: 30_000, currency: 'AUD' }), 20_000, 'collectible');
  close(new StateIncomeClassificationReducer('STOCK_WITHDRAWAL_TAX')._amount(base, { gain: 30_000, currency: 'AUD' }), 20_000, 'brokerage');
});

test('CS-6: with design 149 on, the US gain is measured from the opening rate', () => {
  // A$100,000 at 1.4 = US$71,429 = A$107,143 today; A$300,000 = US$200,000 ⇒ US$128,571.
  const { next, tax } = sell(household({ opening: 1.4 }));
  close(tax.gain, 300_000 - 100_000 * SPOT / 1.4, 'US gain, in today\'s AUD');
  close(tax.usCostBasis, 100_000 * SPOT / 1.4, 'US basis');
  assert.equal(tax.auGain, 200_000, 'the AU gain keeps the AUD cost');
  close(usBook(next, tax).usCapitalGainsYTD, 200_000 - 100_000 / 1.4, 'US$200,000 less US$71,429');
  assert.equal(hasNonUsdAsset([{ kind: 'company', country: 'AU' }]), true, 'an AUD stake turns it on');
  // ...and the cross-border toolset passes the plan's stakes to it.
  const on = (country) => US_AU_CROSS_BORDER.state({ parameters: {}, accounts: [], realProperties: [],
    collectibles: [], persons: [], companyEquities: [{ stateKey: 'c', country }] }).usFxOpeningRate;
  assert.ok(on('AU') > 0, 'a plan whose only AUD asset is a stake');
  assert.equal(on('US'), undefined, 'a USD stake leaves the measure off');
});

test('CS-7: a stake\'s state carries its currency', () => {
  const st = US_COMPANY_SALE.state({ companyEquities: [
    { stateKey: 'auCo', country: 'AU', value: 1, costBasis: 0 },
    { stateKey: 'usCo', country: 'US', value: 1, costBasis: 0 },
  ] });
  assert.equal(st.auCo.currency.code, 'AUD');
  assert.equal(st.usCo.currency.code, 'USD');
});

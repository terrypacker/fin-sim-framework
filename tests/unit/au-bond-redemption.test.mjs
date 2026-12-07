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
 * Design 142 phase 3 (#805) — Australia's s26BB result when an AU resident's USD nominal
 * bond matures: AUD proceeds less AUD cost, ordinary, signed; and a roll re-acquires.
 */
import { test, describe } from 'node:test';
import assert             from 'node:assert/strict';

import { BondMaturityReducer } from '../../src/finance/economic-regimes/bond-maturity-reducer.js';
import { ALLOCATION }          from '../../src/finance/holdings/allocation.js';
import { RATE_KEYS }           from '../../src/finance/economic-regimes/rate-keys.js';
import { AU_PRE2027_KEY }      from '../../src/finance/tax/au/au-cgt-2027-constants.js';
import { AU_TRADITIONAL_SECURITY_REDEMPTION, auRedemptionResult } from '../../src/finance/tax/au/au-bond-redemption.js';
import { UsTaxModule2026 }     from '../../src/finance/tax/us/us-tax-module-2026.js';

const ms = (y, m = 0, d = 1) => Date.UTC(y, m, d);

/** 10,000 USD of par, bought at par when the rate was `rate`; matures on 1 Jan 2030. */
function lot(over = {}) {
  return {
    id: 'b1', allocation: ALLOCATION.BOND, marketValue: 10_000, faceValue: 10_000,
    costBasis: 10_000, rateKey: RATE_KEYS.FIXED_INCOME_US, duration: 5,
    purchaseDate: new Date(ms(2025)), maturityDate: new Date(ms(2030)),
    auFxBasisRate: 1.5, ...over,
  };
}

function stateWith(h, { spot = 1.6, residency = 'AU', currency = 'USD', type = 'brokerage' } = {}) {
  return {
    people: { primary: { residency } },
    effectiveExchangeRates: { USD_AUD: spot },
    effectiveInterestRates: { [RATE_KEYS.FIXED_INCOME_US]: 0.04 },
    currentPeriods: { US: { startMs: ms(2030) } },
    acct: { type, currency: { code: currency }, balance: h.marketValue, holdings: [h] },
  };
}

const redeem = (h, opts) => new BondMaturityReducer().reduce(stateWith(h, opts), { type: 'US_PERIOD_ADVANCE' });
const auAction = (next) => (next.next ?? []).find(a => a.type === AU_TRADITIONAL_SECURITY_REDEMPTION);

describe('design 142 phase 3 — the AU result of a USD bond redeemed at par', () => {
  test('AUD fell (1.50 → 1.60): an ordinary gain of 10,000 × 0.10 = 1,000 AUD', () => {
    const a = auAction(redeem(lot()));
    assert.equal(a.residency, 'AU');
    assert.equal(a.currency, 'USD');
    // In USD at today's rate: 10,000 − 10,000 × 1.5/1.6 = 625 USD = 1,000 AUD.
    assert.equal(a.auTraditionalGain, 625);
    assert.equal(+(a.auTraditionalGain * 1.6).toFixed(2), 1000);
  });

  test('AUD rose (1.50 → 1.25): an s70B loss of 2,500 AUD, signed', () => {
    const a = auAction(redeem(lot(), { spot: 1.25 }));
    assert.equal(+(a.auTraditionalGain * 1.25).toFixed(2), -2500);
  });

  test('rate flat and bought at par: nothing to book', () => {
    assert.equal(auAction(redeem(lot(), { spot: 1.5 })), undefined);
  });

  test('a lot bought below par with the rate flat books only the s26BB discount', () => {
    const a = auAction(redeem(lot({ costBasis: 9_600 }), { spot: 1.5 }));
    assert.equal(a.auTraditionalGain, 400);
  });

  test('no AU entry for a non-resident, an AUD account, a retirement wrapper or a TIPS', () => {
    assert.equal(auAction(redeem(lot(), { residency: 'US' })), undefined);
    assert.equal(auAction(redeem(lot(), { currency: 'AUD' })), undefined);
    assert.equal(auAction(redeem(lot(), { type: 'ira' })), undefined);
    assert.equal(auAction(redeem(lot({ inflationLinked: true }))), undefined);
  });

  test('a rung that rolls is redeemed for Australia, and the new bond is acquired at par today', () => {
    const next = redeem(lot({ rollAtMaturity: true, costBasis: 9_800,
      costBaseByCountry: { AU: 9_900 }, acquisitionDateByCountry: { AU: ms(2026) } }));
    const a = auAction(next);
    assert.equal(a.auTraditionalGain, +(10_000 - 9_900 * 1.5 / 1.6).toFixed(2));
    const rolled = next.acct.holdings[0];
    assert.equal(rolled.allocation, ALLOCATION.BOND);
    assert.equal(rolled.costBasis, 9_800, 'the US basis is carried (design 87 §G9)');
    assert.equal(rolled.costBaseByCountry.AU, 10_000);
    assert.equal(rolled.auFxBasisRate, 1.6);
    assert.equal(rolled.acquisitionDateByCountry.AU, ms(2030));
  });

  test('a lot carrying the 2027 deemed sale yields its deferred gain, as a sale would', () => {
    const h = lot({ costBaseByCountry: { AU: 9_900, [AU_PRE2027_KEY]: 9_700 }, auFxBasisRate: 1.6 });
    const r = auRedemptionResult(h, 10_000, { auSpot: 1.6 }, ms(2030));
    assert.equal(r.trad, 100);
    assert.equal(r.deferred, 200);
    assert.equal(r.deferredDiscountable, 200);
    const a = auAction(redeem(h));
    assert.equal(a.auDeferredGain, 200);
  });
});

describe('design 142 phase 3 — the US tax module books it as AU ordinary income', () => {
  const fn = new Map(new UsTaxModule2026().getReducerFns()).get(AU_TRADITIONAL_SECURITY_REDEMPTION);

  test('converted at spot, attributed to the owner, and kept out of the Art. 22(2) removal set', () => {
    const state = { people: { primary: { residency: 'AU' } }, effectiveExchangeRates: { USD_AUD: 1.6 },
      acct: { type: 'brokerage', ownerId: 'primary' } };
    const next = fn(state, { type: AU_TRADITIONAL_SECURITY_REDEMPTION, stateKey: 'acct',
      currency: 'USD', residency: 'AU', auTraditionalGain: 625 });
    const ord = next.auPersonOrdinaryIncomeYTD?.primary ?? next.auOrdinaryIncomeYTD;
    assert.equal(ord, 1000);
    assert.equal(next.auPersonUsSourceOrdinaryAudYTD, undefined);
    assert.equal(next.usSourceOrdinaryAudYTD, undefined);
  });

  test('a non-resident books nothing', () => {
    const state = { effectiveExchangeRates: { USD_AUD: 1.6 } };
    assert.equal(fn(state, { residency: 'US', auTraditionalGain: 625 }), state);
  });
});

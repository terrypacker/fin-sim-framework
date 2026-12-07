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
 * au-fx-basis.test.mjs — design 142 phase 1: every foreign-currency brokerage lot an AU
 * resident acquires (or is stepped up into under s855-45) carries the AUD rate of that
 * acquisition, and the rate survives top-ups, merges and partial lots as an
 * AU-base-weighted blend, so the AUD cost Σ base × rate is conserved.
 *
 * Phase 1 changes no tax. These tests pin where the rate is written; phase 2 reads it.
 */

import { test, describe } from 'node:test';
import assert             from 'node:assert/strict';
import fs                 from 'node:fs';
import path               from 'node:path';
import { fileURLToPath }  from 'node:url';

import { assetCurrency, auBaseMul, auFxAssetStampRate, auFxContext, auFxStampRate, blendedAuFxRate, mergedAuFxRate, withAuFxRate } from '../../src/finance/holdings/au-fx-basis.js';
import { addValue, distributeHoldingsCredit, compactLots, LOT_POLICIES, lotVintage, establish } from '../../src/finance/holdings/holding-utils.js';
import { ladderCarryover } from '../../src/finance/behavioral/bond-ladder-reducer.js';
import { consumeHoldings } from '../../src/finance/holdings/holdings-fifo.js';
import { stampDeemedSale, stampDeemedSaleScalar, scalarDeferredGainFields, AU_PRE2027_KEY } from '../../src/finance/tax/au/au-cgt-deemed-sale-2027.js';
import { AccountService } from '../../src/finance/services/account-service.js';
import { Graph } from '../../src/graph/graph.js';
import { GraphQueryApi } from '../../src/graph/graph-query-api.js';
import { EventBus } from '../../src/simulation-framework/event-bus.js';

const FIXTURES = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'fixtures');
const YEAR_MS  = 365 * 24 * 60 * 60 * 1000;
const NOW      = Date.UTC(2040, 0, 1);

const usBrokerage = (over = {}) => ({ type: 'brokerage', currency: { code: 'USD' }, country: 'US', holdings: [], ...over });
const auState = (rate = 1.5, residency = 'AU') => ({
  people: { primary: { residency } },
  effectiveExchangeRates: { USD_AUD: rate },
  currentPeriods: { US: { startMs: NOW }, AU: { startMs: NOW } },
});

describe('design 142 — which lots get a rate', () => {
  test('a USD brokerage lot opened while AU-resident takes today\'s rate', () => {
    assert.equal(auFxStampRate(auState(1.52), usBrokerage()), 1.52);
  });

  test('no rate while US-resident, in an AUD account, outside a brokerage, or with no FX in state', () => {
    assert.equal(auFxStampRate(auState(1.52, 'US'), usBrokerage()), null);
    assert.equal(auFxStampRate(auState(1.52), usBrokerage({ currency: { code: 'AUD' } })), null);
    assert.equal(auFxStampRate(auState(1.52), usBrokerage({ type: 'ira' })), null,
      'a retirement wrapper\'s lots are never AU CGT lots');
    assert.equal(auFxStampRate({ people: { p: { residency: 'AU' } } }, usBrokerage()), null);
  });

  test('lotVintage carries the rate only when one is due, so an unstamped plan\'s vintage is unchanged', () => {
    assert.equal(lotVintage(auState(1.4), usBrokerage()).auFxRate, 1.4);
    assert.equal('auFxRate' in lotVintage(auState(1.4, 'US'), usBrokerage()), false);
  });
});

describe('design 142 — the AUD cost is conserved through top-ups and merges', () => {
  test('a top-up blends the rate by AU base: 100 @ 1.5 + 100 @ 1.7 = 200 @ 1.6', () => {
    const h = { id: 'a', allocation: 'EQUITY', marketValue: 100, costBasis: 100, auFxBasisRate: 1.5 };
    const out = addValue(h, 100, { auFxRate: 1.7 });
    assert.equal(out.auFxBasisRate, 1.6);
    assert.equal(out.costBasis * out.auFxBasisRate, 100 * 1.5 + 100 * 1.7);
  });

  test('the blend weights by the AU (stepped-up) base, not the US basis', () => {
    // AU base 300 (stepped up), US basis 100: the AUD cost is 300 × 1.5 + 100 × 2.0 = 650 on 400.
    const h = { auFxBasisRate: 1.5, costBasis: 100, costBaseByCountry: { AU: 300 } };
    assert.equal(blendedAuFxRate(h, 100, 2.0), 1.625);
  });

  test('no rate offered, a sale, or an unstamped lot leave the rate alone', () => {
    const h = { id: 'a', marketValue: 100, costBasis: 100, auFxBasisRate: 1.5 };
    assert.equal(addValue(h, 50).auFxBasisRate, 1.5, 'a caller with no rate keeps the lot\'s');
    assert.equal(blendedAuFxRate(h, -50, 1.9), 1.5, 'a sale never moves the rate');
    assert.equal(addValue({ id: 'b', marketValue: 100, costBasis: 100 }, 50, { auFxRate: 1.9 }).auFxBasisRate, undefined,
      'a lot not yet acquired for Australia is not stamped by a top-up');
  });

  test('a merge is AU-base-weighted over the stamped lots', () => {
    assert.equal(mergedAuFxRate([
      { costBasis: 100, auFxBasisRate: 1.4 }, { costBasis: 300, auFxBasisRate: 1.6 },
    ]), 1.55);
    assert.equal(mergedAuFxRate([{ costBasis: 100 }]), undefined);
  });

  test('a ladder rebuild carries the replaced lots\' blended rate', () => {
    const carry = ladderCarryover([
      { marketValue: 100, costBasis: 100, auFxBasisRate: 1.4 },
      { marketValue: 300, costBasis: 300, auFxBasisRate: 1.6 },
    ], 1);
    assert.equal(carry.auFxRate, 1.55);
    assert.equal('auFxRate' in ladderCarryover([{ marketValue: 100, costBasis: 100 }], 1), false);
  });

  test('compaction blends two stamped lots and never merges a stamped one with an unstamped one', () => {
    const lot = (id, over) => ({
      id, allocation: 'EQUITY', marketValue: 10_000, costBasis: 8_000, rateKey: 'EQ',
      purchaseDate: new Date(NOW - 3 * YEAR_MS), acquisitionPriceLevel: 1.2, label: '',
      dividendYield: 0.02, couponRate: null, duration: null, taxExemption: 'none',
      issuingState: null, costBaseByCountry: null, ...over,
    });
    const compact = hs => compactLots(hs, { asOfMs: NOW, policy: LOT_POLICIES.REINVEST });
    const merged = compact([lot('reinvest-a', { auFxBasisRate: 1.4 }), lot('reinvest-b', { auFxBasisRate: 1.6 })]);
    assert.equal(merged.length, 1);
    assert.equal(merged[0].auFxBasisRate, 1.5);
    assert.equal(compact([lot('reinvest-a', { auFxBasisRate: 1.4 }), lot('reinvest-b')]).length, 2);
  });
});

describe('design 142 — where lots are opened', () => {
  test('a vintage lot is stamped; with no rate it carries no field at all', () => {
    const holdings = [{ id: 'eq', allocation: 'EQUITY', marketValue: 1000, costBasis: 1000, rateKey: 'EQ' }];
    const opts = { stateKey: 'acct', year: 2040, purchaseMs: NOW, priceLevel: 1 };
    const stamped = distributeHoldingsCredit(holdings, 100, { ...opts, auFxRate: 1.45 });
    assert.equal(stamped.find(h => h.id !== 'eq').auFxBasisRate, 1.45);
    const plain = distributeHoldingsCredit(holdings, 100, opts);
    assert.equal('auFxBasisRate' in plain.find(h => h.id !== 'eq'), false);
  });

  test('re-establishing an emptied lot replaces a stale rate, or drops it', () => {
    const h = { id: 'a', marketValue: 0, costBasis: 0, auFxBasisRate: 1.2 };
    assert.equal(establish(h, 100, 1.6).auFxBasisRate, 1.6);
    assert.equal('auFxBasisRate' in establish(h, 100, null), false);
    assert.equal(establish(h, 100).auFxBasisRate, 1.2, 'a caller with no clock leaves it');
  });

  test('withAuFxRate writes the field only for a real rate', () => {
    assert.deepEqual(withAuFxRate({ id: 'a' }, null), { id: 'a' });
    assert.equal(withAuFxRate({ id: 'a' }, 1.3).auFxBasisRate, 1.3);
  });

  test('the s855-45 step-up stamps the move-date rate on a USD brokerage, not on an AUD one', () => {
    const graph = new Graph();
    const svc = new AccountService(graph, new GraphQueryApi(graph), new EventBus());
    const us = usBrokerage({ holdings: [{ id: 'x', allocation: 'EQUITY', marketValue: 500, costBasis: 200 }] });
    const au = usBrokerage({ currency: { code: 'AUD' }, holdings: [{ id: 'y', allocation: 'EQUITY', marketValue: 500, costBasis: 200 }] });
    for (const a of [us, au]) svc.recordResidencyChange(a, { country: 'AU', stepUp: true, priceLevel: 1, asOfMs: NOW, auFxRate: 1.48 });
    assert.equal(us.holdings[0].auFxBasisRate, 1.48);
    assert.equal(us.holdings[0].costBaseByCountry.AU, 500);
    assert.equal('auFxBasisRate' in au.holdings[0], false);
  });
});

test('design 142 invariant — every non-cash lot with an AU cost base in a USD brokerage has a rate (goldens)', () => {
  // A redeemed bond becomes CASH and drops its rate (a cash sleeve has no per-lot AU basis;
  // USD cash under Div 775 is #835), so cash is outside the invariant.
  const missing = [];
  let checked = 0;
  for (const f of fs.readdirSync(FIXTURES).filter(n => /^golden-.*\.json$/.test(n))) {
    const doc = JSON.parse(fs.readFileSync(path.join(FIXTURES, f), 'utf8'));
    const state = doc.state ?? doc;
    for (const [key, a] of Object.entries(state)) {
      if (a?.type !== 'brokerage' || !Array.isArray(a.holdings)) continue;
      const ccy = a.currency?.code ?? a.currency;
      if (!ccy || ccy === 'AUD') continue;
      for (const h of a.holdings) {
        if (h?.costBaseByCountry?.AU == null || h.allocation === 'CASH') continue;
        checked++;
        if (!(h.auFxBasisRate > 0)) missing.push(`${f} ${key} ${h.id}`);
      }
    }
  }
  assert.ok(checked > 0, 'the goldens exercise at least one stepped-up USD lot');
  assert.deepEqual(missing, []);
});

describe('design 142 phase 2 — consumeHoldings measures the AU base at the lot\'s rate', () => {
  // A lot: 1,000 USD of value on an 800 USD cost, bought at 1.50 AUD per USD; sold at 1.60.
  // s960-50(4): AUD proceeds 1,600 − AUD cost 1,200 = 400 AUD of gain = 250 USD at today's
  // rate. Today's arithmetic (USD gain × spot) would have said 200 USD = 320 AUD.
  const lot = (over = {}) => ({
    id: 'a', allocation: 'EQUITY', marketValue: 1000, costBasis: 800,
    purchaseDate: new Date(NOW - 3 * YEAR_MS), auFxBasisRate: 1.5, ...over,
  });
  const sell = (holdings, auSpot) => consumeHoldings(holdings, 1000, {
    terms: { asOfMs: NOW, countries: ['US', 'AU'] }, auSpot,
    indexation: { level: 1, asOfMs: NOW, country: 'AU', cpiRate: 0 },
  });

  test('the AU basis is re-expressed at today\'s rate; the US basis is untouched', () => {
    const r = sell([lot()], 1.6);
    assert.equal(r.realizedBasis, 800);
    assert.equal(r.realizedBasisByCountry.AU, 750);
    assert.equal((1000 - r.realizedBasisByCountry.AU) * 1.6, 400, 'AUD gain = AUD proceeds − AUD cost');
    assert.equal(r.realizedGainByCountryAndTerm.AU.long, 250);
    assert.equal(r.realizedGainByCountryAndTerm.US.long, 200);
    assert.equal(r.realizedDiscountableGainByCountry.AU, 250);
  });

  test('a stepped-up lot translates its AU base, not its US basis', () => {
    const r = sell([lot({ costBaseByCountry: { AU: 960 } })], 1.6);   // 960 × 1.5 / 1.6
    assert.equal(r.realizedBasisByCountry.AU, 900);
  });

  test('the AUD rising turns a USD gain into an AU loss', () => {
    const r = sell([lot({ auFxBasisRate: 1.5 })], 1.1);   // 1,100 AUD proceeds vs 1,200 AUD cost
    assert.ok(r.realizedGainByCountryAndTerm.AU.long < 0);
    assert.equal(+(r.realizedGainByCountryAndTerm.AU.long * 1.1).toFixed(2), -100);
  });

  test('a nominal bond\'s currency movement lands in the traditional-security slice (ordinary)', () => {
    const r = sell([lot({ allocation: 'BOND' })], 1.6);
    assert.equal(+(r.traditionalSecurityByCountry.AU.proceeds - r.traditionalSecurityByCountry.AU.basis).toFixed(2), 250);
  });

  test('no spot, no rate, or rate = spot: exactly today\'s figures', () => {
    for (const r of [sell([lot()], null), sell([lot({ auFxBasisRate: undefined })], 1.6), sell([lot({ auFxBasisRate: 1.6 })], 1.6)]) {
      assert.equal(r.realizedGainByCountryAndTerm.AU.long, 200);
    }
  });
});

describe('design 142 Q1 — a plan that starts AU-resident', () => {
  test('an opening lot with no rate of its own is measured from the plan\'s opening rate', () => {
    const ctx = auFxContext({ auFxOpeningRate: 1.5, effectiveExchangeRates: { USD_AUD: 1.6 } }, { currency: { code: 'USD' } });
    assert.deepEqual(ctx, { auSpot: 1.6, auOpeningRate: 1.5 });
    assert.equal(auBaseMul({ allocation: 'EQUITY' }, ctx), 1.5 / 1.6);
    assert.equal(auBaseMul({ allocation: 'EQUITY', auFxBasisRate: 1.2 }, ctx), 1.2 / 1.6, 'a lot\'s own rate wins');
    assert.equal(auBaseMul({ allocation: 'CASH' }, ctx), 1, 'cash has no capital gain');
  });

  test('a plan that starts in the US has no opening rate: unstamped lots keep today\'s arithmetic', () => {
    const ctx = auFxContext({ effectiveExchangeRates: { USD_AUD: 1.6 } }, { currency: { code: 'USD' } });
    assert.equal('auOpeningRate' in ctx, false);
    assert.equal(auBaseMul({ allocation: 'EQUITY' }, ctx), 1);
  });
});

describe('design 142 / #790 — the 1 July 2027 deemed sale fixes the deferred gain in AUD', () => {
  // Held across the date: 1,000 USD value on an 800 USD cost bought at 1.50; on 30 June 2027
  // the rate is 1.60. s112-160's deferred gain is 1,000 × 1.60 − 800 × 1.50 = 400 AUD.
  const lot = {
    id: 'a', allocation: 'EQUITY', marketValue: 1000, costBasis: 800,
    purchaseDate: new Date(Date.UTC(2020, 0, 1)), auFxBasisRate: 1.5,
  };

  test('the deemed sale re-expresses the pre-2027 base at that day\'s rate and stamps it', () => {
    const s = stampDeemedSale(lot, 1.2, { auSpot: 1.6 });
    assert.equal(s.costBaseByCountry.AU, 1000);
    assert.equal(s.costBaseByCountry[AU_PRE2027_KEY], 750);
    assert.equal(s.auFxBasisRate, 1.6);
    assert.equal((s.costBaseByCountry.AU - s.costBaseByCountry[AU_PRE2027_KEY]) * 1.6, 400);
  });

  test('a sale years later at a different rate still books 400 AUD of deferred gain', () => {
    const s = { ...stampDeemedSale(lot, 1.2, { auSpot: 1.6 }), marketValue: 1100 };
    const r = consumeHoldings([s], 1100, {
      terms: { asOfMs: NOW, countries: ['US', 'AU'] }, auSpot: 1.4,
      indexation: { level: 1.2, asOfMs: NOW, country: 'AU', cpiRate: 0 },
    });
    // The FIFO rounds its tallies to the cent in USD, so the AUD figure is good to a cent.
    assert.ok(Math.abs(r.deferredGainByCountry.AU.gain * 1.4 - 400) <= 0.015);
    // …and the post-2027 part carries the movement after the date: 1,540 − 1,600 = −60 AUD.
    assert.ok(Math.abs((1100 - r.realizedBasisByCountry.AU) * 1.4 - -60) <= 0.015);
  });

  test('an AUD account (no fx) is stamped exactly as before', () => {
    const s = stampDeemedSale({ ...lot, auFxBasisRate: undefined }, 1.2);
    assert.equal(s.costBaseByCountry[AU_PRE2027_KEY], 800);
    assert.equal(s.auFxBasisRate, undefined);
  });
});

describe('design 142 Q3 — non-holding USD assets follow the same rule', () => {
  test('an asset with no currency descriptor is priced in its country\'s currency', () => {
    assert.equal(assetCurrency({ country: 'US' }), 'USD');
    assert.equal(assetCurrency({ country: 'AU' }), 'AUD');
    assert.equal(assetCurrency({ currency: { code: 'USD' }, country: 'AU' }), 'USD');
  });

  test('a US dwelling, collectible or stake bought while AU-resident takes today\'s rate', () => {
    assert.equal(auFxAssetStampRate(auState(1.55), { country: 'US' }), 1.55);
    assert.equal(auFxAssetStampRate(auState(1.55), { country: 'AU' }), null);
    assert.equal(auFxAssetStampRate(auState(1.55, 'US'), { country: 'US' }), null);
  });

  test('a scalar asset\'s 2027 deferred gain is fixed in AUD like a lot\'s', () => {
    // 1,000 USD value on an 800 cost at 1.50; deemed sale at 1.60; sold when the rate is 1.40.
    const a = { kind: 'company', value: 1000, costBasis: 800, auFxBasisRate: 1.5,
      acquisitionDate: Date.UTC(2020, 0, 1) };
    const s = stampDeemedSaleScalar(a, 1.2, { auSpot: 1.6 });
    assert.equal(s.auFxBasisRate, 1.6);
    const f = scalarDeferredGainFields(s, NOW, auBaseMul(s, { auSpot: 1.4 }));
    assert.ok(Math.abs(f.auDeferredGain * 1.4 - 400) <= 0.015);
  });
});

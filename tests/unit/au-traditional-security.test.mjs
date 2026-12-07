/*
 * Copyright (c) 2026 Terry Packer.
 * Licensed under the Apache License, Version 2.0 (the "License");
 * you may not use this file except in compliance with the License.
 * You may obtain a copy of the License at
 *     http://www.apache.org/licenses/LICENSE-2.0
 */

/**
 * au-traditional-security.test.mjs — #806: a nominal bond sold by an Australian resident is
 * a traditional security (s26BB / s70B ITAA 1936), so its gain or loss is ORDINARY for
 * Australia: no CGT discount, no capital-loss quarantine. The US side is unchanged.
 * Inflation-linked bonds stay on the CGT path (#805).
 *
 * Run with: node --test tests/unit/au-traditional-security.test.mjs
 */

import { test } from 'node:test';
import assert   from 'node:assert/strict';

import { consumeHoldings } from '../../src/finance/holdings/holdings-fifo.js';
import { withoutTraditionalSecurity } from '../../src/finance/tax/au/au-traditional-security.js';
import { AuStockWithdrawalApplyReducer } from '../../src/finance/account-rules/au/au-brokerage-classes.js';
import { UsTaxModule2026 } from '../../src/finance/tax/us/us-tax-module-2026.js';
import { AuTaxModule2027 } from '../../src/finance/tax/au/au-tax-module-2027.js';
import { ALLOCATION }    from '../../src/finance/holdings/allocation.js';
import { RATE_KEYS }     from '../../src/finance/economic-regimes/rate-keys.js';
import { makeAccount, makeServices } from '../helpers/reducer-fixtures.js';

const FX = 1.5;
const close = (a, b, msg) => assert.ok(Math.abs((a ?? 0) - b) < 0.02, `${msg}: got ${a}, want ${b}`);
const SALE_MS = Date.UTC(2032, 0, 1);
const OLD = new Date(Date.UTC(2020, 0, 1));          // held well over 12 months

const bondLot = (over = {}) => ({
  id: 'lot-bond', allocation: ALLOCATION.BOND, rateKey: RATE_KEYS.FIXED_INCOME_AU,
  marketValue: 100_000, costBasis: 80_000, purchaseDate: OLD,
  costBaseByCountry: null, acquisitionDateByCountry: null, ...over,
});
const equityLot = (over = {}) => ({
  id: 'lot-eq', allocation: ALLOCATION.EQUITY, rateKey: RATE_KEYS.EQUITY_AU,
  marketValue: 100_000, costBasis: 60_000, purchaseDate: OLD,
  costBaseByCountry: null, acquisitionDateByCountry: null, ...over,
});
const consume = (holdings, amount, securities = null) => consumeHoldings(holdings, amount, {
  indexation: { level: null, asOfMs: SALE_MS, country: 'AU', cpiRate: 0 },
  terms: { asOfMs: SALE_MS, countries: ['US', 'AU'] },
  selection: { sleeveOrder: [ALLOCATION.BOND, ALLOCATION.EQUITY] },
  securities,
});

test('TS806-1: consumeHoldings tallies the AU slice of a nominal bond lot, and only that', () => {
  const r = consume([bondLot(), equityLot()], 150_000);
  const t = r.traditionalSecurityByCountry?.AU;
  assert.ok(t, 'a nominal bond was consumed ⇒ a slice');
  // The whole bond (100k, basis 80k) went first, then half the equity.
  close(t.proceeds, 100_000, 'bond proceeds');
  close(t.basis, 80_000, 'bond AU basis');
  close(t.long, 20_000, 'bond gain, long-term');
  close(t.discountable, 20_000, 'what the CGT tally counted as discountable');

  const eqOnly = consume([equityLot()], 50_000);
  assert.equal(eqOnly.traditionalSecurityByCountry, undefined, 'no bond ⇒ no field at all');
});

test('TS806-2: an inflation-linked bond is not a traditional security (left for #805)', () => {
  const securities = { tips: { id: 'tips', inflationLinked: true } };
  const r = consume([bondLot({ securityId: 'tips' })], 50_000, securities);
  assert.equal(r.traditionalSecurityByCountry, undefined);
});

test('TS806-3: withoutTraditionalSecurity leaves only the equity in the AU CGT fields', () => {
  const r = consume([bondLot(), equityLot()], 150_000);
  const auBasis = (r.realizedBasisByCountry.AU ?? r.realizedBasis);
  const fields = {
    auGain: 150_000 - auBasis, auIndexedGain: 150_000 - auBasis,
    auDiscountableGain: r.realizedDiscountableGainByCountry.AU,
    auShortTermGain: r.realizedGainByCountryAndTerm.AU.short,
    auLongTermGain:  r.realizedGainByCountryAndTerm.AU.long,
  };
  const out = withoutTraditionalSecurity(r, { proceeds: 150_000, auBasis }, fields);
  close(out.auGain, 20_000, 'equity gain only (50k − 30k)');
  close(out.auDiscountableGain, 20_000, 'equity is still discountable');
  close(out.auLongTermGain, 20_000, 'AU long split excludes the bond');
  close(out.auTraditionalGain, 20_000, 'bond gain, now ordinary');

  const none = withoutTraditionalSecurity(null, { proceeds: 1, auBasis: 0 }, { auGain: 5 });
  assert.deepEqual(none, { auGain: 5, auTraditionalGain: 0 }, 'no slice ⇒ fields unchanged');
});

test('TS806-4: a bond LOSS is signed and kept out of the capital buckets (s70B, not quarantined)', () => {
  const r = consume([bondLot({ costBasis: 110_000 })], 100_000);
  const out = withoutTraditionalSecurity(r, { proceeds: 100_000, auBasis: (r.realizedBasisByCountry.AU ?? r.realizedBasis) }, {
    auGain: 0, auIndexedGain: 0, auDiscountableGain: 0,
    auShortTermGain: r.realizedGainByCountryAndTerm.AU.short,
    auLongTermGain:  r.realizedGainByCountryAndTerm.AU.long,
  });
  close(out.auTraditionalGain, -10_000, 'signed loss');
  close(out.auLongTermGain, 0, 'nothing left to net as a capital loss');
  close(out.auGain, 0, 'no capital gain');
});

// ── Through the AU brokerage sale and both tax modules ──────────────────────────────

const buckets = () => ({
  people: { primary: { residency: 'AU' } },
  effectiveExchangeRates: { USD_AUD: FX },
  usCapitalGainsYTD: 0, usCollectibleGainsYTD: 0, usOrdinaryIncomeYTD: 0,
  auCapitalGainsYTD: 0, auDiscountableGainsYTD: 0, auRealCapitalGainsYTD: 0,
  auOrdinaryIncomeYTD: 0,
});
const PERSON = {
  auCapitalGainsYTD: 'auPersonCapitalGainsYTD', auDiscountableGainsYTD: 'auPersonDiscountableGainsYTD',
  auOrdinaryIncomeYTD: 'auPersonOrdinaryIncomeYTD',
};
const au = (s, k) => (s[k] ?? 0) + Object.values(s[PERSON[k]] ?? {}).reduce((a, b) => a + b, 0);

function sell(holdings, salePrice, residency = 'AU') {
  const state = {
    ...buckets(),
    auSavingsAccount: makeAccount({ stateKey: 'auSavingsAccount', currency: 'AUD', balance: 5_000 }),
    auStockAccount:   makeAccount({ stateKey: 'auStockAccount', currency: 'AUD', holdings }),
    currentPeriods: { US: { startMs: SALE_MS }, AU: { startMs: Date.UTC(2031, 6, 1) } },
  };
  const next = new AuStockWithdrawalApplyReducer(makeServices()).reduce(state,
    { type: 'AU_STOCK_WITHDRAWAL_APPLY', salePrice, residency }, new Date(SALE_MS));
  const us = new UsTaxModule2026().getReducerFns();
  const auFns = new AuTaxModule2027().getReducerFns();
  let s = next;
  for (const a of next.next ?? []) for (const fns of [us, auFns]) { const fn = fns.get(a.type); if (fn) s = fn(s, a); }
  return { taxed: s, actions: next.next ?? [] };
}

test('TS806-5: an AU resident selling a bond gain books AU ORDINARY income, no discount; US still a capital gain', () => {
  const { taxed } = sell([bondLot()], 100_000);
  close(au(taxed, 'auOrdinaryIncomeYTD'), 20_000, 'bond gain is ordinary (s26BB)');
  close(au(taxed, 'auCapitalGainsYTD'), 0, 'nothing in the AU capital bucket');
  close(au(taxed, 'auDiscountableGainsYTD'), 0, 'no Division 115 discount');
  close(taxed.usCapitalGainsYTD, 20_000 / FX, 'US side unchanged: a long-term capital gain');
});

test('TS806-6: an AU resident selling a bond loss gets an ordinary deduction, not a quarantined capital loss', () => {
  const { taxed } = sell([bondLot({ costBasis: 110_000 })], 100_000);
  close(au(taxed, 'auOrdinaryIncomeYTD'), -10_000, 'bond loss reduces ordinary income (s70B)');
  close(au(taxed, 'auCapitalGainsYTD'), 0, 'not a capital loss');
});

test('TS806-7: a mixed sale splits — equity stays CGT, the bond goes ordinary', () => {
  const { taxed } = sell([bondLot(), equityLot()], 150_000);
  close(au(taxed, 'auOrdinaryIncomeYTD'), 20_000, 'bond slice');
  close(au(taxed, 'auCapitalGainsYTD'), 20_000, 'equity slice');
  close(au(taxed, 'auDiscountableGainsYTD'), 20_000, 'equity keeps its discount');
});

test('TS806-8: a non-resident is unaffected — no AU booking at all', () => {
  const { taxed } = sell([bondLot()], 100_000, 'US');
  close(au(taxed, 'auOrdinaryIncomeYTD'), 0, 'no AU ordinary');
  close(au(taxed, 'auCapitalGainsYTD'), 0, 'no AU capital');
});

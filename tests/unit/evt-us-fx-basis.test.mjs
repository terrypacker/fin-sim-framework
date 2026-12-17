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
 * Design 149 (#871) — the USD basis of a US person's lot in a non-USD brokerage.
 *
 * §1.988-2(a)(2)(iv): the basis is the currency paid at the purchase-date spot rate, the
 * amount realised the currency received at the sale-date spot rate. Before design 149 the
 * model converted the AUD gain at the sale-date rate, which re-marked the basis to the sale.
 *
 * Rates are AUD per USD (`effectiveExchangeRates.USD_AUD`, a lot's `fxBasisRate`).
 */

import { test } from 'node:test';
import assert   from 'node:assert/strict';

import { AuStockWithdrawalApplyReducer } from '../../src/finance/account-rules/au/au-brokerage-classes.js';
import { UsTaxModule2026 } from '../../src/finance/tax/us/us-tax-module-2026.js';
import { AuTaxModule2026 } from '../../src/finance/tax/au/au-tax-module-2026.js';
import { consumeHoldings } from '../../src/finance/holdings/holdings-fifo.js';
import { addValue, distributeHoldingsCredit, compactLots, LOT_POLICIES, lotVintage } from '../../src/finance/holdings/holding-utils.js';
import {
  usFxStampRate, usFxContext, usBaseMul, blendedUsFxRate, mergedUsFxRate,
} from '../../src/finance/holdings/us-fx-basis.js';
import { hasNonUsdBrokerage } from '../../src/scenarios/toolsets/us-au-cross-border-toolset.js';
import { ALLOCATION } from '../../src/finance/holdings/allocation.js';
import { RATE_KEYS }  from '../../src/finance/economic-regimes/rate-keys.js';
import { makeAccount, makeServices } from '../helpers/reducer-fixtures.js';
import { AccountService }   from '../../src/finance/services/account-service.js';
import { CheckingAccount, AUD } from '../../src/finance/assets/account.js';
import { BrokerageAccount } from '../../src/finance/assets/investment-account.js';
import { Graph }            from '../../src/graph/graph.js';
import { GraphQueryApi }    from '../../src/graph/graph-query-api.js';
import { EventBus }         from '../../src/simulation-framework/event-bus.js';
import { ACCOUNT_ROLES }    from '../../src/finance/state/account-roles.js';

const SPOT = 1.5;      // today: 1 USD = A$1.50
const close = (a, b, msg) => assert.ok(Math.abs((a ?? 0) - b) < 0.02, `${msg}: got ${a}, want ${b}`);
const SALE  = new Date(Date.UTC(2032, 0, 1));

const equityLot = (over = {}) => ({
  id: 'lot-eq', allocation: ALLOCATION.EQUITY, rateKey: RATE_KEYS.EQUITY_AU ?? null,
  marketValue: 150_000, costBasis: 100_000, purchaseDate: new Date(Date.UTC(2028, 0, 1)),
  costBaseByCountry: null, acquisitionDateByCountry: null, ...over,
});

/** A US-resident household with an AUD brokerage, the measure on unless `opening` is null. */
function household(holdings, { opening = 1.4 } = {}) {
  return {
    people: { primary: { residency: 'US' } },
    effectiveExchangeRates: { USD_AUD: SPOT },
    ...(opening != null ? { usFxOpeningRate: opening } : {}),
    usCapitalGainsYTD: 0, usCollectibleGainsYTD: 0,
    auSavingsAccount: makeAccount({ stateKey: 'auSavingsAccount', currency: 'AUD', balance: 5_000 }),
    auStockAccount: { ...makeAccount({ stateKey: 'auStockAccount', country: 'AU', currency: 'AUD', holdings }), type: 'brokerage' },
    currentPeriods: { US: { startMs: Date.UTC(2032, 0, 1) }, AU: { startMs: Date.UTC(2031, 6, 1) } },
  };
}

/** Sell `price` of the AUD brokerage and book the emitted actions through the US module. */
function sell(state, price) {
  const next = new AuStockWithdrawalApplyReducer(makeServices()).reduce(state,
    { type: 'AU_STOCK_WITHDRAWAL_APPLY', salePrice: price, residency: 'US' }, SALE);
  // The US gain on an AUD brokerage sale is booked by the AU module's AU_STOCK_WITHDRAWAL_TAX;
  // the gold slice's by the US module's COLLECTIBLE_SALE_TAX.
  const mods = [new UsTaxModule2026().getReducerFns(), new AuTaxModule2026().getReducerFns()];
  let s = next;
  for (const a of next.next ?? []) for (const fns of mods) { const fn = fns.get(a.type); if (fn) s = fn(s, a); }
  return { state: s, actions: next.next ?? [] };
}

// ── The measure ─────────────────────────────────────────────────────────────────────

test('USFX-1: the US gain is proceeds at the sale rate less basis at the purchase rate (§1.988-2(a)(2)(iv))', () => {
  // Bought for A$100,000 when 1 USD = A$1.25 (US$80,000); sold for A$150,000 at A$1.50
  // (US$100,000). US gain US$20,000. The old measure, A$50,000 ÷ 1.5, was US$33,333.
  const { state, actions } = sell(household([equityLot({ fxBasisRate: 1.25 })]), 150_000);
  close(state.usCapitalGainsYTD, 20_000, 'US long-term gain in USD');
  const tax = actions.find(a => a.type === 'AU_STOCK_WITHDRAWAL_TAX');
  close(tax.usCostBasis, 100_000 * SPOT / 1.25, 'Form 8949 basis, in AUD at today\'s rate');
  assert.equal(tax.costBasis, 100_000, 'the AUD basis the AU side reads is unchanged');
});

test('USFX-2: a currency LOSS can turn an AUD gain into a US loss', () => {
  // A$10,000 AUD gain, but the lot was bought at parity: US$100,000 basis, US$73,333 realised.
  const { state } = sell(household([equityLot({ marketValue: 110_000, fxBasisRate: 1.0 })]), 110_000);
  close(state.usCapitalGainsYTD, 110_000 / SPOT - 100_000, 'a US capital loss');
});

test('USFX-3: a lot with no rate of its own stands at the plan\'s opening rate (Q1)', () => {
  const { state } = sell(household([equityLot()], { opening: 1.4 }), 150_000);
  close(state.usCapitalGainsYTD, 150_000 / SPOT - 100_000 / 1.4, 'basis at the opening rate');
});

test('USFX-4: with the measure off (no opening rate projected) nothing changes', () => {
  const { state, actions } = sell(household([equityLot({ fxBasisRate: 1.25 })], { opening: null }), 150_000);
  close(state.usCapitalGainsYTD, 50_000 / SPOT, 'the AUD gain at the sale rate, as before');
  assert.equal(actions[0].usCostBasis, undefined);
});

test('USFX-5: a gold sleeve in the AUD brokerage takes the same measure on its 28% slice', () => {
  const gold = equityLot({ id: 'lot-gold', allocation: ALLOCATION.GOLD, rateKey: RATE_KEYS.GOLD, fxBasisRate: 1.25 });
  const { state } = sell(household([gold]), 150_000);
  close(state.usCollectibleGainsYTD, 20_000, 'US collectible gain in USD');
  close(state.usCapitalGainsYTD, 0, 'nothing in the ordinary bucket');
});

test('USFX-6: BOND and CASH lots take no multiplier; a partial sale keeps the lot\'s rate', () => {
  const ctx = { usSpot: SPOT, usOpeningRate: 1.4 };
  assert.equal(usBaseMul({ allocation: 'BOND', fxBasisRate: 1.25 }, ctx), 1);
  assert.equal(usBaseMul({ allocation: 'CASH' }, ctx), 1);
  assert.equal(usBaseMul({ allocation: 'EQUITY', fxBasisRate: 1.25 }, ctx), SPOT / 1.25);
  const r = consumeHoldings([equityLot({ fxBasisRate: 1.25 })], 75_000, { ...ctx, terms: { asOfMs: SALE.getTime(), countries: ['US'] } });
  close(r.realizedBasisByCountry.US, 50_000 * SPOT / 1.25, 'half the basis, re-expressed');
  assert.equal(r.newHoldings[0].fxBasisRate, 1.25, 'the remainder keeps its rate');
  close(r.realizedGainByCountryAndTerm.US.long, 75_000 - 60_000, 'long-term, in AUD at today\'s rate');
});

// ── The stamp ───────────────────────────────────────────────────────────────────────

test('USFX-7: the stamp is due only for a non-USD brokerage in a plan with the measure on', () => {
  const s = household([equityLot()]);
  assert.equal(usFxStampRate(s, s.auStockAccount), SPOT);
  assert.equal(usFxStampRate({ ...s, usFxOpeningRate: undefined }, s.auStockAccount), null, 'measure off');
  assert.equal(usFxStampRate(s, { ...s.auStockAccount, type: 'savings' }), null, 'not a brokerage');
  assert.equal(usFxStampRate(s, { type: 'brokerage', currency: { code: 'USD' } }), null, 'USD');
  assert.deepEqual(usFxContext(s, { type: 'brokerage', currency: 'USD' }), {});
  assert.equal(hasNonUsdBrokerage([{ type: 'brokerage', country: 'AU' }]), true);
  assert.equal(hasNonUsdBrokerage([{ type: 'brokerage', currency: { code: 'USD' } }, { type: 'savings', country: 'AU' }]), false);
});

test('USFX-8: a reinvested lot is stamped at today\'s rate; a BOND or CASH lot never is', () => {
  const s = household([]);
  const v = lotVintage(s, s.auStockAccount);
  assert.equal(v.usFxRate, SPOT);
  const lots = [equityLot(), { ...equityLot({ id: 'lot-bond', allocation: ALLOCATION.BOND, rateKey: RATE_KEYS.BOND_AU ?? null }) }];
  const out = distributeHoldingsCredit(lots, 1_000, { ...v, stateKey: 'auStockAccount', year: 2032, purchaseMs: SALE.getTime() });
  const fresh = out.filter(h => h.id.startsWith('reinvest-'));
  assert.equal(fresh.length, 2);
  assert.equal(fresh.find(h => h.allocation === 'EQUITY').fxBasisRate, SPOT);
  assert.equal(fresh.find(h => h.allocation === 'BOND').fxBasisRate, undefined, 'phase 3, not here');
});

test('USFX-9: new money into a lot blends its rate harmonically, an unstamped lot standing at the opening rate', () => {
  // A$100,000 at 1.25 (US$80,000) + A$30,000 at 1.5 (US$20,000) = A$130,000 for US$100,000.
  assert.equal(blendedUsFxRate(equityLot({ fxBasisRate: 1.25 }), 30_000, 1.5), 1.3);
  assert.equal(addValue(equityLot({ fxBasisRate: 1.25 }), 30_000, { usFxRate: 1.5 }).fxBasisRate, 1.3);
  // Unstamped, opening 1.25: the same answer, and the lot is stamped from now on.
  assert.equal(addValue(equityLot(), 30_000, { usFxRate: 1.5, usFxOpening: 1.25 }).fxBasisRate, 1.3);
  // Unstamped and no opening rate: stays unstamped.
  assert.equal(addValue(equityLot(), 30_000, { usFxRate: 1.5 }).fxBasisRate, undefined);
  // A BOND lot is never blended.
  assert.equal(blendedUsFxRate({ allocation: 'BOND', costBasis: 1, fxBasisRate: 1.25 }, 1, 1.5), 1.25);
});

test('USFX-10: compaction merges stamped lots at the harmonic rate and never mixes stamped with unstamped', () => {
  assert.equal(mergedUsFxRate([{ costBasis: 100_000, fxBasisRate: 1.25 }, { costBasis: 30_000, fxBasisRate: 1.5 }]), 1.3);
  const asOfMs = Date.UTC(2040, 0, 1);
  const lot = (id, rate, basis) => ({ ...equityLot({ id, costBasis: basis, marketValue: basis, purchaseDate: new Date(Date.UTC(2030, 0, 1)) }), ...(rate ? { fxBasisRate: rate } : {}) });
  const merged = compactLots([lot('reinvest-a-2030', 1.25, 100_000), lot('reinvest-a-2031', 1.5, 30_000)], { asOfMs, policy: LOT_POLICIES.REINVEST });
  assert.equal(merged.length, 1);
  assert.equal(merged[0].fxBasisRate, 1.3);
  const apart = compactLots([lot('reinvest-a-2030', 1.25, 100_000), lot('reinvest-a-2031', null, 30_000)], { asOfMs, policy: LOT_POLICIES.REINVEST });
  assert.equal(apart.length, 2);
});

// ── The drawdown path (AccountService), the one spending and replenishment take ─────────

test('USFX-11: a spending draw on an AUD brokerage books the US gain at the lot\'s purchase rate', () => {
  const svc = new AccountService(new Graph(), new GraphQueryApi(new Graph()), new EventBus());
  const savings = new CheckingAccount(0, { country: 'AU', currency: AUD });
  savings.stateKey = 'savingsAccount';
  const brokerage = new BrokerageAccount(0, { country: 'AU', currency: AUD, drawdownPriority: 1 });
  brokerage.stateKey = 'brokerage';
  brokerage.role     = ACCOUNT_ROLES.AU_STOCK;
  brokerage.holdings = [equityLot({ fxBasisRate: 1.25 })];
  brokerage.balance  = 150_000;
  const state = {
    savingsAccount: savings, brokerage, personBirthDate: new Date(1970, 0, 1),
    activeRegimes: [], regimeActions: {}, people: { p1: { residency: 'US' } },
    currentPeriods: { US: { startMs: Date.UTC(2032, 0, 1) }, AU: { startMs: Date.UTC(2031, 6, 1) } },
    securities: null, washPendingLosses: [], usCapitalGainsYTD: 0,
    effectiveExchangeRates: { USD_AUD: SPOT }, usFxOpeningRate: 1.4,
  };
  assert.equal(brokerage.type, 'brokerage');
  const r = svc.replenishSavings(state, 'savingsAccount', 75_000, SALE);
  const a = r.pendingTaxActions.find(x => x.type === 'STOCK_WITHDRAWAL_TAX');
  assert.ok(a, 'a sale was booked');
  close(a.usCostBasis, a.costBasis * SPOT / 1.25, 'US basis re-expressed at today\'s rate');
  close(a.gain, a.proceeds - a.usCostBasis, 'the US gain is measured on it');
  const fns = new UsTaxModule2026().getReducerFns();
  const s = r.pendingTaxActions.reduce((st, x) => (fns.get(x.type) ? fns.get(x.type)(st, x) : st), state);
  close(s.usCapitalGainsYTD, a.proceeds / SPOT - a.costBasis / 1.25, '§1.988-2(a)(2)(iv)(A) less (B), in USD');
});

test('USFX-12 (#873): an AU resident\'s §904 passive basket takes the US-measured gain, not the AU one', () => {
  // US gain US$20,000 (USFX-1). The AU gain is A$50,000, which at the sale rate is US$33,333:
  // the figure the basket took before #873.
  const s0 = { ...household([equityLot({ fxBasisRate: 1.25 })]), people: { primary: { residency: 'AU' } },
    auCapitalGainsYTD: 0, auDiscountableGainsYTD: 0, foreignPassiveIncomeYTD: 0 };
  const next = new AuStockWithdrawalApplyReducer(makeServices()).reduce(s0,
    { type: 'AU_STOCK_WITHDRAWAL_APPLY', salePrice: 150_000, residency: 'AU' }, SALE);
  const fns = new AuTaxModule2026().getReducerFns();
  const s = (next.next ?? []).reduce((st, a) => (fns.get(a.type) ? fns.get(a.type)(st, a) : st), next);
  close(s.usCapitalGainsYTD, 20_000, 'US gain');
  close(s.foreignPassiveIncomeYTD, s.usCapitalGainsYTD + (s.usShortTermCapitalGainsYTD ?? 0), 'basket = the US gain');
  close(s.foreignPassiveCapGainsYTD, 20_000, 'the basket\'s capital slice');
  const auBooked = (s.auCapitalGainsYTD ?? 0) + Object.values(s.auPersonCapitalGainsYTD ?? {}).reduce((t, v) => t + v, 0);
  close(auBooked, 50_000, 'the AU gain is still AUD minus AUD');
});

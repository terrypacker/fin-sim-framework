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
  blendedBondFxRate, mergedBondFxRate,
} from '../../src/finance/holdings/us-fx-basis.js';
import { mergeCouponReinvestLots } from '../../src/finance/holdings/holdings-earnings.js';
import { buyIntoLadder, materializeLadder, ladderCarryover, absorbIntoLadder } from '../../src/finance/behavioral/bond-ladder-reducer.js';
import { BondMaturityReducer } from '../../src/finance/economic-regimes/bond-maturity-reducer.js';
import { hasNonUsdBrokerage, hasNonUsdAsset } from '../../src/scenarios/toolsets/us-au-cross-border-toolset.js';
import { AuHouseSaleApplyReducer } from '../../src/finance/account-rules/au/au-real-property-classes.js';
import { CollectibleSaleApplyReducer } from '../../src/finance/account-rules/us/us-collectible-classes.js';
import { PropertyPurchaseApplyReducer } from '../../src/finance/account-rules/property-purchase.js';
import { HouseRepairApplyReducer } from '../../src/finance/reducers/house-repair-apply-reducer.js';
import { ExpenseEventApplyReducer } from '../../src/finance/spending/strategies/expense-event-apply-reducer.js';
import { InheritApplyReducer } from '../../src/finance/account-rules/inheritance-classes.js';
import { ALLOCATION } from '../../src/finance/holdings/allocation.js';
import { RATE_KEYS }  from '../../src/finance/economic-regimes/rate-keys.js';
import { RebalanceToTargetApplyReducer } from '../../src/finance/behavioral/rebalance-to-target-apply-reducer.js';
import { StockHarvestApplyReducer }      from '../../src/finance/behavioral/stock-harvest-apply-reducer.js';
import { TaxLossHarvestHandler }         from '../../src/finance/behavioral/tax-loss-harvest-handler.js';
import { applyCorporateAction }          from '../../src/finance/holdings/corporate-action.js';
import { usHarvestView }                 from '../../src/finance/holdings/us-fx-basis.js';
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

test('USFX-8: a reinvested lot is stamped at today\'s rate, a BOND lot too (phase 3)', () => {
  const s = household([]);
  const v = lotVintage(s, s.auStockAccount);
  assert.equal(v.usFxRate, SPOT);
  const lots = [equityLot(), { ...equityLot({ id: 'lot-bond', allocation: ALLOCATION.BOND, rateKey: RATE_KEYS.BOND_AU ?? null }) }];
  const out = distributeHoldingsCredit(lots, 1_000, { ...v, stateKey: 'auStockAccount', year: 2032, purchaseMs: SALE.getTime() });
  const fresh = out.filter(h => h.id.startsWith('reinvest-'));
  assert.equal(fresh.length, 2);
  assert.equal(fresh.find(h => h.allocation === 'EQUITY').fxBasisRate, SPOT);
  assert.equal(fresh.find(h => h.allocation === 'BOND').fxBasisRate, SPOT, 'phase 3: G9\'s §988 rate');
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

// ── Phase 2: the rebalancer, the harvester and corporate actions ────────────────────

test('USFX-13: a rebalance sale from an AUD brokerage books the US gain at the lot\'s purchase rate', () => {
  const s0 = { ...household([equityLot({ fxBasisRate: 1.25 })]),
    activeRegimes: [], regimeActions: {} };
  s0.auStockAccount = { ...s0.auStockAccount, role: ACCOUNT_ROLES.AU_STOCK, balance: 150_000 };
  const r = new RebalanceToTargetApplyReducer().reduce(s0, {
    type: 'REBALANCE_TO_TARGET_APPLY', stateKey: 'auStockAccount', role: ACCOUNT_ROLES.AU_STOCK,
    taxable: true, country: 'AU',
    legs: [{ allocation: ALLOCATION.EQUITY, delta: -75_000 }, { allocation: ALLOCATION.BOND, delta: 75_000 }],
  }, SALE);
  const tax = (r.next ?? []).find(a => a.type === 'AU_STOCK_WITHDRAWAL_TAX');
  assert.ok(tax, `an AU_STOCK_WITHDRAWAL_TAX (got ${(r.next ?? []).map(a => a.type)})`);
  // Half the lot: A$75,000 for A$50,000 of AUD basis = US$40,000 at 1.25; realised US$50,000.
  close(tax.usCostBasis, 50_000 * SPOT / 1.25, 'US basis, in AUD at today\'s rate');
  close(tax.gain, 75_000 - 60_000, 'gain on the US basis');
  assert.equal(tax.costBasis, 50_000, 'the AUD basis the AU side reads');
  const booked = new AuTaxModule2026().getReducerFns().get('AU_STOCK_WITHDRAWAL_TAX')(r, tax);
  close(booked.usCapitalGainsYTD, 10_000, 'US$50,000 realised less US$40,000 basis');
});

test('USFX-14: the loss harvester picks a lot that is a dollar loss though an AUD gain', () => {
  // A$100,000 → A$105,000 is an AUD gain, but bought at parity it cost US$100,000 and is
  // worth US$70,000 at 1.5. The reverse lot (AUD loss, dollar gain) is left alone.
  const dollarLoss = equityLot({ id: 'lot-dloss', marketValue: 105_000, fxBasisRate: 1.0 });
  const dollarGain = equityLot({ id: 'lot-dgain', marketValue: 95_000, fxBasisRate: 2.0 });
  const s0 = household([dollarLoss, dollarGain, equityLot({ id: 'lot-sub', marketValue: 1_000, costBasis: 1_000 })]);
  const view = usHarvestView(s0, s0.auStockAccount);
  close(view.basisOf(dollarLoss), 150_000, 'US basis of the dollar-loss lot, in today\'s AUD');
  const acts = new TaxLossHarvestHandler({ taxableStateKeys: ['auStockAccount'] }).call({ state: s0 });
  const picked = acts.filter(a => a.type === 'STOCK_HARVEST_APPLY').map(a => a.sourceHoldingId);
  assert.ok(picked.includes('lot-dloss'), `the dollar loss is harvested (picked ${picked})`);
  assert.ok(!picked.includes('lot-dgain'), 'the AUD loss that is a dollar gain is not');
});

test('USFX-15: a capped partial loss harvest sells the cap\'s worth in dollars', () => {
  // US$30,000 dollar loss on A$105,000; a US$3,000 cap sells a tenth of it.
  const s0 = household([equityLot({ id: 'lot-dloss', marketValue: 105_000, fxBasisRate: 1.0 }),
    equityLot({ id: 'lot-sub', marketValue: 1_000, costBasis: 1_000 })]);
  const acts = new TaxLossHarvestHandler({ taxableStateKeys: ['auStockAccount'], taxLossHarvestCap: 3_000 }).call({ state: s0 });
  const a = acts.find(x => x.sourceHoldingId === 'lot-dloss');
  close(a.sellAmount, 10_500, 'a tenth of the lot');
});

test('USFX-16: the harvest sale measures the US loss on the lot\'s purchase rate and stamps Form 8949', () => {
  const s0 = household([equityLot({ id: 'lot-dloss', marketValue: 105_000, fxBasisRate: 1.0 })]);
  const r = new StockHarvestApplyReducer().reduce(s0, {
    type: 'STOCK_HARVEST_APPLY', stateKey: 'auStockAccount', sellAmount: 105_000,
    sourceHoldingId: 'lot-dloss', substituteHoldingId: 'lot-dloss', purpose: 'LOSS', residency: 'US' }, SALE);
  const tax = r.next.find(a => a.type === 'STOCK_WITHDRAWAL_TAX');
  close(tax.gain, 105_000 - 150_000, 'the US loss, in today\'s AUD');
  close(tax.usCostBasis, 150_000, 'Form 8949 basis');
  assert.equal(tax.costBasis, 100_000, 'the AUD basis');
  assert.ok(tax.auGain > 0, 'still an AUD gain for Australia');
  const booked = new UsTaxModule2026().getReducerFns().get('STOCK_WITHDRAWAL_TAX')(r, tax);
  close(booked.usCapitalGainsYTD, 70_000 - 100_000, 'US$30,000 loss');
});

test('USFX-17: a spin-off\'s new lot keeps its parent\'s USD rate', () => {
  const h = equityLot({ securityId: 'sec-p', fxBasisRate: 1.25 });
  const r = applyCorporateAction(h, { kind: 'SPIN_OFF', securityId: 'sec-p', fmvFraction: 0.2,
    newSecurity: { id: 'sec-s' } }, { dateMs: SALE.getTime(), auPriceLevel: 1, usSpot: SPOT, usOpeningRate: 1.4 });
  assert.equal(r.spun.fxBasisRate, 1.25, 'the spun lot');
  assert.equal(r.position.fxBasisRate, 1.25, 'the parent');
});

test('USFX-18: a return of capital is applied against the dollar basis, the rest kept at the lot\'s rate', () => {
  // Basis A$100,000 at 1.25 = US$80,000, A$120,000 at 1.5. A A$130,000 payment (US$86,667)
  // exceeds it by A$10,000 (US$6,667); for Australia it exceeds the A$100,000 base by A$30,000.
  const h = equityLot({ securityId: 'sec-p', marketValue: 150_000, fxBasisRate: 1.25 });
  const ctx = { dateMs: SALE.getTime(), auPriceLevel: 1, usSpot: SPOT, usOpeningRate: 1.4 };
  const r = applyCorporateAction(h, { kind: 'RETURN_OF_CAPITAL', securityId: 'sec-p', fmvFraction: 130_000 / 150_000 }, ctx);
  close(r.tax.gain, 10_000, 'the US excess over basis, in today\'s AUD');
  close(r.tax.auGain, 30_000, 'the AU excess over the AUD base');
  assert.equal(r.position.costBasis, 0, 'US basis exhausted');
  assert.equal(r.position.costBaseByCountry.AU, 0, 'AU base exhausted');
  // A smaller payment leaves basis, stored back at the lot's rate.
  const r2 = applyCorporateAction(h, { kind: 'RETURN_OF_CAPITAL', securityId: 'sec-p', fmvFraction: 0.2 }, ctx);
  close(r2.position.costBasis, (120_000 - 30_000) / (SPOT / 1.25), 'US$60,000 left, at the lot\'s rate');
  close(r2.position.costBaseByCountry.AU, 70_000, 'A$70,000 left for Australia');
  assert.equal(r2.tax, null, 'no excess either side');
});

test('USFX-19: a merger\'s boot is measured against the dollar basis', () => {
  // All-cash: A$150,000 for a lot that cost US$80,000 ⇒ US$20,000 gain, A$30,000 in today\'s AUD.
  const h = equityLot({ securityId: 'sec-p', marketValue: 150_000, fxBasisRate: 1.25 });
  const ctx = { dateMs: SALE.getTime(), auPriceLevel: 1, usSpot: SPOT, usOpeningRate: 1.4 };
  const r = applyCorporateAction(h, { kind: 'MERGER', securityId: 'sec-p', cashFraction: 1 }, ctx);
  close(r.tax.gain, 30_000, 'the US gain, in today\'s AUD');
  close(r.tax.auGain, 50_000, 'the AU gain');
  // Half cash: §356 recognises min(gain, boot) = A$30,000; §358 carries 120k − 75k + 30k = A$75,000
  // in today\'s AUD, stored at the lot's rate.
  const r2 = applyCorporateAction(h, { kind: 'MERGER', securityId: 'sec-p', cashFraction: 0.5 }, ctx);
  close(r2.tax.gain, 30_000, 'recognised boot gain');
  close(r2.position.costBasis, 75_000 / (SPOT / 1.25), 'carried US basis, at the lot\'s rate');
  close(r2.position.costBaseByCountry.AU, 50_000, 'AU s124-785 base');
});

// ── Phase 3: bonds bought in the run take G9's §988 rate ────────────────────────────────
//
// §1.988-2(b)(5): the holder's exchange gain on principal is measured from "the holder's
// purchase price in units of nonfunctional currency". A bond the run buys in an AUD
// brokerage is stamped at that day's rate, which turns G9's principal leg on for it.

const bondLot = (over = {}) => ({
  id: 'lot-bd', allocation: ALLOCATION.BOND, rateKey: 'FIXED_INCOME_AU',
  marketValue: 100_000, costBasis: 100_000, faceValue: 100_000,
  purchaseDate: new Date(Date.UTC(2028, 0, 1)), ...over,
});

test('USFX-20: a bond lot that grows blends its G9 rate by principal, not basis', () => {
  // Par A$100,000 at 1.25 (US$80,000) + par A$30,000 at 1.5 (US$20,000) = A$130,000 for
  // US$100,000 ⇒ 1.3. The basis (A$90,000 + A$30,000) would give a different answer.
  const before = bondLot({ costBasis: 90_000, fxBasisRate: 1.25 });
  const after  = { ...before, marketValue: 130_000, faceValue: 130_000, costBasis: 120_000 };
  assert.equal(blendedBondFxRate(before, after, 1.5), 1.3);
  // Through addValue on a fund lot (no face: its principal is its value).
  const fund = bondLot({ faceValue: null, fxBasisRate: 1.25 });
  assert.equal(addValue(fund, 30_000, { usFxRate: 1.5 }).fxBasisRate, 1.3);
  // Unstamped: stands at the opening rate (Q1 (b)); with none it stays unstamped.
  assert.equal(addValue(bondLot({ faceValue: null }), 30_000, { usFxRate: 1.5, usFxOpening: 1.25 }).fxBasisRate, 1.3);
  assert.equal(addValue(bondLot({ faceValue: null }), 30_000, { usFxRate: 1.5 }).fxBasisRate, undefined);
  // A CASH lot is never stamped.
  assert.equal(addValue({ allocation: 'CASH', marketValue: 1, costBasis: 1 }, 1, { usFxRate: 1.5 }).fxBasisRate, undefined);
});

test('USFX-21: a reinvested coupon opens a stamped vintage and tops it up by principal', () => {
  const buckets = [{ amount: 30_000, rateKey: 'FIXED_INCOME_AU', taxExemption: 'none' }];
  const opened = mergeCouponReinvestLots([bondLot({ fxBasisRate: 1.25 })], {
    stateKey: 'auStockAccount', buckets, prevailingRate: 0.04, year: 2032, purchaseMs: SALE.getTime(),
    usFxRate: SPOT, usFxOpening: 1.4,
  });
  const vintage = opened.find(h => h.id.startsWith('reinvest-'));
  assert.equal(vintage.fxBasisRate, SPOT, 'a new vintage is bought today');
  // A second coupon the same year, at a different rate, joins the vintage at the blend.
  const topped = mergeCouponReinvestLots(opened, {
    stateKey: 'auStockAccount', buckets, prevailingRate: 0.04, year: 2032, purchaseMs: SALE.getTime(),
    usFxRate: 1.2, usFxOpening: 1.4,
  });
  const v2 = topped.find(h => h.id === vintage.id);
  close(v2.fxBasisRate, 60_000 / (30_000 / SPOT + 30_000 / 1.2), 'harmonic by principal');
  // No stamp offered (a USD plan, or the measure off) ⇒ no key at all.
  const plain = mergeCouponReinvestLots([bondLot()], {
    stateKey: 'acct', buckets, prevailingRate: 0.04, year: 2032, purchaseMs: SALE.getTime(),
  });
  assert.equal('fxBasisRate' in plain.find(h => h.id.startsWith('reinvest-')), false);
});

test('USFX-22: ladder purchases are stamped; a rebuild carries the sleeve\'s rate, or none', () => {
  const intent = { rungs: 3, spacingYears: 1, roll: true, rateKey: 'FIXED_INCOME_AU', taxExemption: 'none' };
  const bought = buyIntoLadder([], 30_000, intent, { purchaseMs: SALE.getTime(), usFxRate: SPOT });
  assert.ok(bought.length > 0);
  for (const r of bought) assert.equal(r.fxBasisRate, SPOT);
  // Fresh rungs take today's rate.
  const fresh = materializeLadder({ bondValue: 90_000, rungs: 3, asOfMs: SALE.getTime(), usFxRate: SPOT });
  for (const r of fresh) assert.equal(r.fxBasisRate, SPOT);
  // A carried sleeve keeps its own principal-weighted rate, not today's.
  const carry = ladderCarryover([bondLot({ fxBasisRate: 1.25 }), bondLot({ id: 'b2', marketValue: 30_000, costBasis: 30_000, faceValue: 30_000, fxBasisRate: 1.5 })], 1);
  assert.equal(carry.usFxRate, 1.3);
  const rebuilt = materializeLadder({ bondValue: 130_000, rungs: 3, asOfMs: SALE.getTime(), usFxRate: SPOT, carry });
  for (const r of rebuilt) assert.equal(r.fxBasisRate, 1.3);
  // An unstamped (opening) sleeve stays unstamped: phase 3 stamps only what the run buys.
  const bare = ladderCarryover([bondLot()], 1, { usFxOpening: 1.4 });
  assert.equal(bare.usFxRate, undefined);
  for (const r of materializeLadder({ bondValue: 100_000, rungs: 2, asOfMs: SALE.getTime(), usFxRate: SPOT, carry: bare })) {
    assert.equal('fxBasisRate' in r, false);
  }
  // A mixed sleeve: the unstamped lot stands at the opening rate.
  const mixed = ladderCarryover([bondLot({ fxBasisRate: 1.5, marketValue: 30_000, costBasis: 30_000, faceValue: 30_000 }), bondLot({ id: 'b2' })], 1, { usFxOpening: 1.25 });
  assert.equal(mixed.usFxRate, 1.3);
  // Absorbed fund money keeps its own carried rate.
  const intentA = { ...intent, anchorMs: SALE.getTime() };
  const absorbed = absorbIntoLadder([], [bondLot({ faceValue: null, fxBasisRate: 1.25 })], { asOfMs: SALE.getTime(), intent: intentA, usFxRate: SPOT });
  for (const r of absorbed) assert.equal(r.fxBasisRate, 1.25);
});

test('USFX-23: compaction merges seasoned bond vintages at the principal-weighted rate', () => {
  assert.equal(mergedBondFxRate([bondLot({ fxBasisRate: 1.25 }), bondLot({ faceValue: 30_000, fxBasisRate: 1.5 })]), 1.3);
  assert.equal(mergedBondFxRate([bondLot({ fxBasisRate: 1.37 }), bondLot({ fxBasisRate: 1.37 })]), 1.37, 'a shared rate is kept exactly');
  assert.equal(mergedBondFxRate([bondLot(), bondLot()]), undefined);
  const asOfMs = Date.UTC(2040, 0, 1);
  const lot = (id, rate, par) => ({ ...bondLot({ id, marketValue: par, costBasis: par, faceValue: null, purchaseDate: new Date(Date.UTC(2030, 0, 1)) }), fxBasisRate: rate });
  const merged = compactLots([lot('reinvest-a-2030', 1.25, 100_000), lot('reinvest-a-2031', 1.5, 30_000)], { asOfMs, policy: LOT_POLICIES.REINVEST });
  assert.equal(merged.length, 1, 'yearly rates must not stop vintages compacting');
  assert.equal(merged[0].fxBasisRate, 1.3);
  // An explicit null still keys exactly: it never merges with a stamped lot.
  const apart = compactLots([lot('reinvest-a-2030', 1.25, 100_000), lot('reinvest-a-2031', null, 30_000)], { asOfMs, policy: LOT_POLICIES.REINVEST });
  assert.equal(apart.length, 2);
});

test('USFX-24: a roll in a stamped plan is a purchase: stamped, and its redemption realises §988', () => {
  const matured = new Date(Date.UTC(2031, 6, 1)).toISOString();
  const state = household([bondLot({ maturityDate: matured, rollAtMaturity: true, rollTermYears: 5 })]);
  state.effectiveInterestRates = {}; state.yieldCurve = {};
  state.auStockAccount.balance = 100_000;
  const rolled = new BondMaturityReducer().reduce(state, { type: 'AU_PERIOD_ADVANCE' }).auStockAccount.holdings[0];
  assert.equal(rolled.allocation, ALLOCATION.BOND);
  assert.equal(rolled.fxBasisRate, SPOT, 'an unstamped bond\'s roll is stamped at the roll rate');
  // Measure off (no opening rate): the roll stays unstamped, as before.
  const off = household([bondLot({ maturityDate: matured, rollAtMaturity: true, rollTermYears: 5 })], { opening: null });
  off.effectiveInterestRates = {}; off.yieldCurve = {};
  const rolledOff = new BondMaturityReducer().reduce(off, { type: 'AU_PERIOD_ADVANCE' }).auStockAccount.holdings[0];
  assert.equal(rolledOff.fxBasisRate ?? null, null);
  // The rolled bond, redeemed when the AUD has strengthened to 1.2: par A$100,000 cost
  // US$66,667 and returns US$83,333 ⇒ a US$16,667 §988 gain.
  const later = household([{ ...rolled, maturityDate: matured, rollAtMaturity: false }]);
  later.effectiveExchangeRates = { USD_AUD: 1.2 };
  later.effectiveInterestRates = {}; later.yieldCurve = {};
  const res = new BondMaturityReducer().reduce(later, { type: 'AU_PERIOD_ADVANCE' });
  const s988 = (res.next ?? []).filter(a => a.type === 'SECTION_988_GAIN');
  assert.equal(s988.length, 1);
  close(s988[0].gross, 100_000 / 1.2 - 100_000 / SPOT, '§988 on principal');
});

test('USFX-25: a rebalance buy and a pool purchase of AUD bonds are stamped; USD bonds are not', () => {
  const s0 = { ...household([equityLot({ fxBasisRate: 1.25 })]), activeRegimes: [], regimeActions: {} };
  s0.auStockAccount = { ...s0.auStockAccount, role: ACCOUNT_ROLES.AU_STOCK, balance: 150_000 };
  const r = new RebalanceToTargetApplyReducer().reduce(s0, {
    type: 'REBALANCE_TO_TARGET_APPLY', stateKey: 'auStockAccount', role: ACCOUNT_ROLES.AU_STOCK,
    taxable: true, country: 'AU',
    legs: [{ allocation: ALLOCATION.EQUITY, delta: -75_000 }, { allocation: ALLOCATION.BOND, delta: 75_000 }],
  }, SALE);
  const bond = r.auStockAccount.holdings.find(h => h.allocation === ALLOCATION.BOND);
  assert.equal(bond.fxBasisRate, SPOT, 'the rebalancer\'s new bond sleeve');

  const svc = new AccountService(new Graph(), new GraphQueryApi(new Graph()), new EventBus());
  const acct = { ...household([]).auStockAccount, holdings: [] };
  svc._creditTarget(acct, 20_000, SALE, ALLOCATION.BOND, 1, household([]));
  assert.equal(acct.holdings[0].fxBasisRate, SPOT, 'a pool purchase opening a bond sleeve');
  const usd = { ...makeAccount({ stateKey: 'usBrokerage', currency: 'USD', holdings: [] }), type: 'brokerage' };
  svc._creditTarget(usd, 20_000, SALE, ALLOCATION.BOND, 1, household([]));
  assert.equal(usd.holdings[0].fxBasisRate ?? null, null, 'a USD bond takes no rate');
});

// ── Phase 4: assets outside a brokerage ────────────────────────────────────────────────
//
// §1.988-2(a)(2)(ii)(B): property bought for nonfunctional currency takes as its basis the
// dollars that currency fetched at that day's spot (the machine example). An AU dwelling or
// collectible carries one asset-level `fxBasisRate`.

const auHouse = (over = {}) => ({
  kind: 'real-property', stateKey: 'auHouse', name: 'AU House', country: 'AU', currency: { code: 'AUD' },
  value: 1_000_000, costBasis: 400_000, mortgageBalance: 0, acquisitionDate: '2016-07-01',
  isPrimaryResidence: false, accumulatedDepreciation: 0, capitalizedImprovements: 0, ...over,
});

function sellHouse(house, { opening = 1.4 } = {}) {
  const state = { ...household([], { opening }), auHouse: house, cpiAccumulator: { AU: 1.2 }, cpiRates: { AU: 0.03 } };
  const next = new AuHouseSaleApplyReducer(makeServices()).reduce(state, {
    type: 'AU_HOUSE_SALE_APPLY', salePrice: 1_000_000, costBasis: house.costBasis, mortgageBalance: 0,
    residency: 'US', ownershipType: 'sole', ownerId: 'primary', stateKey: 'auHouse', destinationKey: 'auSavingsAccount',
  }, new Date('2032-01-15'));
  const tax = next.next.find(a => a.type === 'AU_HOUSE_SALE_TAX');
  const booked = new AuTaxModule2026().getReducerFns().get('AU_HOUSE_SALE_TAX')(
    { ...next, usCapitalGainsYTD: 0, usShortTermCapitalGainsYTD: 0 }, tax);
  return { tax, booked };
}

test('USFX-26: an AU dwelling\'s US gain is measured from its purchase-date rate; the AUD gain is untouched', () => {
  // A$400,000 at 1.25 = US$320,000; sold for A$1,000,000 at 1.5 = US$666,667 ⇒ US$346,667,
  // A$520,000 in today's AUD. The old measure: A$600,000 at 1.5 = US$400,000.
  const { tax, booked } = sellHouse(auHouse({ fxBasisRate: 1.25 }));
  close(tax.usGain, 520_000, 'US gain, in today\'s AUD');
  close(tax.usCostBasis, 480_000, 'US basis, in today\'s AUD');
  assert.equal(tax.gain, 600_000, 'the AUD gain Australia reads');
  close(booked.usCapitalGainsYTD, 346_666.67, 'US$666,667 realised less US$320,000');
  // An unstamped dwelling stands at the opening rate.
  close(sellHouse(auHouse(), { opening: 1.25 }).tax.usGain, 520_000, 'opening rate');
  // The measure off: no US field, the old figure.
  const off = sellHouse(auHouse({ fxBasisRate: 1.25 }), { opening: null });
  assert.equal('usGain' in off.tax, false);
  close(off.booked.usCapitalGainsYTD, 400_000, 'the AUD gain at the sale-date rate');
});

test('USFX-27: a rental\'s depreciation leaves the US basis at the same rate, and the §1250 slice follows', () => {
  // A$400,000 less A$60,000 of depreciation, at 1.25 ⇒ US$272,000 = A$408,000 today.
  const { tax } = sellHouse(auHouse({ fxBasisRate: 1.25, accumulatedDepreciation: 60_000 }));
  close(tax.usGain, 592_000, 'US gain');
  close(tax.usDepreciationGain, 72_000, 'unrecaptured §1250 gain: A$60,000 at the purchase rate, in today\'s AUD');
  assert.equal(tax.depreciationGain, 60_000, 'the AUD figure stays');
});

test('USFX-28: an AUD collectible\'s US gain is measured from its purchase-date rate', () => {
  const state = { ...household([]), usCollectibleGainsYTD: 0,
    col: { kind: 'collectible', value: 80_000, country: 'AU', currency: { code: 'AUD' }, fxBasisRate: 1.25 } };
  const next = new CollectibleSaleApplyReducer({ accountService: { transaction() {}, creditPurchase() {} }, stateRegistry: {} })
    .reduce(state, { salePrice: 80_000, costBasis: 45_000, residency: 'US', stateKey: 'col', destinationKey: 'auSavingsAccount' },
      new Date(Date.UTC(2032, 0, 15)));
  const tax = next.next.find(a => a.type === 'COLLECTIBLE_SALE_TAX');
  // A$45,000 at 1.25 = US$36,000 = A$54,000 today; A$80,000 = US$53,333 ⇒ US$17,333.
  close(tax.gain, 26_000, 'US gain, in today\'s AUD');
  close(tax.usCostBasis, 54_000, 'US basis');
  assert.equal(tax.auGain, 35_000, 'the AU gain keeps the AUD cost');
  const booked = new UsTaxModule2026().getReducerFns().get('COLLECTIBLE_SALE_TAX')(next, tax);
  close(booked.usCollectibleGainsYTD, 17_333.33, 'US$53,333 less US$36,000');
});

test('USFX-29: a dwelling bought in the run is stamped; an improvement blends into its rate', () => {
  const state = { ...household([]), cpiAccumulator: { AU: 1.1 },
    auSavingsAccount: makeAccount({ stateKey: 'auSavingsAccount', currency: 'AUD',
      holdings: [{ id: 'h', marketValue: 900_000, costBasis: 900_000 }] }),
    newHouse: { kind: 'real-property', stateKey: 'newHouse', country: 'AU', currency: { code: 'AUD' }, value: 0, costBasis: 0 } };
  const bought = new PropertyPurchaseApplyReducer(makeServices()).reduce(state, {
    type: 'PROPERTY_PURCHASE_APPLY', stateKey: 'newHouse', cashKey: 'auSavingsAccount', price: 800_000, cashDue: 800_000,
  }, new Date('2032-03-01'));
  assert.equal(bought.newHouse.fxBasisRate, SPOT);
  // A$400,000 at 1.25 (US$320,000) + A$100,000 capitalised at 1.5 (US$66,667).
  const s1 = { ...household([]), auHouse: auHouse({ fxBasisRate: 1.25 }) };
  const repaired = new HouseRepairApplyReducer().reduce(s1, { type: 'HOUSE_REPAIR_APPLY', amount: 100_000, capitalize: 1, stateKey: 'auHouse' });
  close(repaired.auHouse.fxBasisRate * 1000, 500_000 / (320_000 + 100_000 / 1.5) * 1000, 'harmonic, cost-weighted');
  // A one-off expense event capitalised into the dwelling does the same.
  const s2 = { ...household([]), auHouse: auHouse({ fxBasisRate: 1.25 }) };
  const improved = new ExpenseEventApplyReducer().reduce(s2, { type: 'EXPENSE_EVENT_APPLY', amount: 100_000, capitalizeAmount: 100_000, propertyKey: 'auHouse' });
  close(improved.auHouse.fxBasisRate * 1000, 500_000 / (320_000 + 100_000 / 1.5) * 1000, 'expense event');
  // A USD dwelling, or the measure off, takes no rate.
  const usd = new HouseRepairApplyReducer().reduce({ ...household([]), h: auHouse({ country: 'US', currency: { code: 'USD' } }) },
    { type: 'HOUSE_REPAIR_APPLY', amount: 100_000, capitalize: 1, stateKey: 'h' });
  assert.equal(usd.h.fxBasisRate, undefined);
});

test('USFX-30: an inheritance is acquired at the death-date rate for a US-citizen heir (§1014)', () => {
  const inherit = (state, action) => new InheritApplyReducer().reduce(state, { type: 'INHERIT_APPLY', ...action });
  // A fresh state each call: the engine's newState writes in place (design 137).
  const fresh = () => ({ ...household([]), inheritedHome: auHouse({ stateKey: 'inheritedHome', value: 0, costBasis: 0 }) });
  const citizen = inherit(fresh(), { stateKey: 'inheritedHome', category: 'real-property', inheritedValue: 700_000, usCitizen: true });
  assert.equal(citizen.inheritedHome.fxBasisRate, SPOT);
  assert.equal(citizen.inheritedHome.costBasis, 700_000);
  const other = inherit(fresh(), { stateKey: 'inheritedHome', category: 'real-property', inheritedValue: 700_000, deceasedCostBase: 300_000, usCitizen: false });
  assert.equal(other.inheritedHome.fxBasisRate, undefined, 'a carried-over basis: its rate is not known');
  // The brokerage lot an inheritance opens (phase 1 left it unstamped).
  const sb = { ...household([]) };
  sb.auStockAccount = { ...sb.auStockAccount, holdings: [] };
  const acct = inherit(sb, { stateKey: 'auStockAccount', category: 'account', inheritedValue: 50_000, usCitizen: true, inheritanceDateMs: SALE.getTime() });
  assert.equal(acct.auStockAccount.holdings[0].fxBasisRate, SPOT);
});

test('USFX-31: a plan with an AUD dwelling or collectible turns the measure on', () => {
  assert.equal(hasNonUsdAsset([{ country: 'AU' }]), true);
  assert.equal(hasNonUsdAsset([{ country: 'US' }, { currency: { code: 'USD' } }]), false);
  assert.equal(hasNonUsdAsset([]), false);
});

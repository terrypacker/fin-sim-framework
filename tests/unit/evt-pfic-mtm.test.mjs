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
 * Design 150 (#844) phase 1 — the §1296 mark-to-market of a US person's PFIC lots.
 *
 * Rates are AUD per USD (`effectiveExchangeRates.USD_AUD`, a lot's `fxBasisRate`). The
 * numbers are design 150 §5's worked example: A$10,000 bought at 1.50 (US basis $6,667).
 */

import { test } from 'node:test';
import assert   from 'node:assert/strict';

import {
  markPficLot, measurePficAccount, inheritPficLot, isUsPerson, declaresPficMtm, bookPficMtm,
  PficMtmYearEndHandler, PficMtmApplyReducer, PficMtmBookReducer,
  PFIC_MTM_INCLUSION, PFIC_MTM_APPLY, PFIC_MTM_YEAR_END, PFIC_MTM_ORDER,
  pficArrivalStepUp, measurePficArrival, usPficArrivalsRecord, householdInUsDuring,
  PficArrivalApplyReducer, PFIC_ARRIVAL_BASIS_APPLY,
} from '../../src/finance/tax/us/pfic-mtm.js';
import { pficArrivalWarnings } from '../../src/scenarios/pfic-advisory.js';
import { makeSecurity } from '../../src/finance/holdings/security.js';
import { Holding } from '../../src/finance/holdings/holding.js';
import { consumeHoldings } from '../../src/finance/holdings/holdings-fifo.js';
import { compactLots, LOT_POLICIES, resize, addValue } from '../../src/finance/holdings/holding-utils.js';
import { usFxContext, usFxStamp, isUsDebtLot, takesUsFxRate } from '../../src/finance/holdings/us-fx-basis.js';
import { section988ForRedemption } from '../../src/finance/account-rules/bond-currency-basis.js';
import { UsTaxRates2026 } from '../../src/finance/tax/us/us-tax-rates-2026.js';
import { US_YTD_FIELDS } from '../../src/finance/tax/us/us-return-fields.js';
import { US_TAX } from '../../src/scenarios/toolsets/us-tax-toolset.js';
import { loadScenarioSim, NO_STARTING_RATES } from '../helpers/scenario-harness.js';
import { characterizeCapitalGain } from '../../src/finance/tax/capital-gain-character.js';
import { pficOrdinaryFields } from '../../src/finance/holdings/holding-period.js';
import { UsTaxModule2026 } from '../../src/finance/tax/us/us-tax-module-2026.js';
import { AuTaxModule2027 } from '../../src/finance/tax/au/au-tax-module-2027.js';
import { JournalReportingService } from '../../src/finance/journal-reporting-service.js';
import { InheritApplyReducer } from '../../src/finance/account-rules/inheritance-classes.js';
import { TaxLossHarvestHandler } from '../../src/finance/behavioral/tax-loss-harvest-handler.js';

const close = (a, b, msg, tol = 0.02) => assert.ok(Math.abs((a ?? 0) - b) < tol, `${msg}: got ${a}, want ${b}`);

const SECURITIES = {
  VAS: makeSecurity({ id: 'VAS', usTaxVehicle: 'PFIC_MTM' }),
  BHP: makeSecurity({ id: 'BHP', usTaxVehicle: 'DIRECT' }),
};

/** An AUD brokerage owned by one person, with a PFIC lot and a direct share. */
function world({ mv = 11_000, spot = 1.40, person = { id: 'p1', residency: 'AU', citizen: ['US'] },
                 lot = {}, currency = 'AUD' } = {}) {
  return {
    people: { primary: person },
    usFxOpeningRate: 1.50,
    effectiveExchangeRates: { USD_AUD: spot },
    securities: SECURITIES,
    usOrdinaryIncomeYTD: 0,
    au: { type: 'brokerage', name: 'AU broker', currency, ownershipType: 'sole', ownerId: 'p1', holdings: [
      { id: 'fund', allocation: 'EQUITY', securityId: 'VAS', marketValue: mv, costBasis: 10_000,
        fxBasisRate: 1.50, purchaseDate: '2025-01-01', ...lot },
      { id: 'share', allocation: 'EQUITY', securityId: 'BHP', marketValue: 5_000, costBasis: 4_000,
        fxBasisRate: 1.50, purchaseDate: '2025-01-01' },
    ] },
  };
}

test('PFIC-1: a rise in dollar value is included; the US basis rises by it and the AU base does not (the issue\'s test)', () => {
  const m = markPficLot(world().au.holdings[0], { usSpot: 1.40, usOpeningRate: 1.50 });
  close(m.inclusion, 11_000 / 1.40 - 10_000 / 1.50, 'FMV $7,857 less basis $6,667');
  assert.equal(m.deduction, 0);
  close(m.lot.costBasis / m.lot.fxBasisRate, 11_000 / 1.40, 'the adjusted basis is the FMV');
  assert.equal(m.lot.costBasis, 10_000, 'the AU (and generic) cost base is untouched');
  assert.equal(m.lot.usPficUnreversed, m.inclusion, '§1296(d): the inclusion is now unreversed');
});

test('PFIC-2: a fall is deductible only up to the unreversed inclusions (§1296(a)(2))', () => {
  const y1 = markPficLot(world().au.holdings[0], { usSpot: 1.40, usOpeningRate: 1.50 }).lot;
  // Y2: A$10,500 at 1.60 = $6,563, $1,294 under the $7,857 basis; only $1,190 is unreversed.
  const y2 = markPficLot({ ...y1, marketValue: 10_500 }, { usSpot: 1.60 });
  close(y2.deduction, 11_000 / 1.40 - 10_000 / 1.50, 'capped at the Y1 inclusion');
  assert.equal(y2.inclusion, 0);
  assert.equal(y2.lot.usPficUnreversed, 0);
  close(y2.lot.fxBasisRate, 1.50, 'back to the original dollar basis', 1e-6);
  // A lot with no inclusions behind it deducts nothing (Reg. §1.1296-1(c)(7) Example 6).
  assert.equal(markPficLot(world({ mv: 9_000 }).au.holdings[0], { usSpot: 1.50 }), null);
});

test('PFIC-3: the year\'s sale is measured from the adjusted basis (design 150 §5)', () => {
  let lot = markPficLot(world().au.holdings[0], { usSpot: 1.40 }).lot;
  lot = markPficLot({ ...lot, marketValue: 10_500 }, { usSpot: 1.60 }).lot;
  const r = consumeHoldings([{ ...lot, marketValue: 12_000 }], 12_000, { usSpot: 1.45, usOpeningRate: 1.50 });
  close((12_000 - r.realizedBasisByCountry.US) / 1.45, 12_000 / 1.45 - 10_000 / 1.50, 'the $1,609 dollar gain');
});

test('PFIC-4: the account measure reaches PFIC lots only, for a US-person owner, in any brokerage currency', () => {
  const s = world();
  const m = measurePficAccount(s, 'au');
  assert.equal(m.holdings[1], s.au.holdings[1], 'a DIRECT share is not marked');
  assert.ok(m.inclusion > 0);
  const nonUs = world({ person: { id: 'p1', residency: 'AU', citizen: ['AU'] } });
  assert.equal(measurePficAccount(nonUs, 'au'), null, 'an Australian who is not a US person');
  const resident = world({ person: { id: 'p1', residency: 'US', citizen: ['AU'] } });
  assert.ok(measurePficAccount(resident, 'au') != null, 'a US resident is a US person whatever the citizenship');
  assert.ok(measurePficAccount(world({ currency: 'USD' }), 'au') != null, 'a USD account is marked (#884)');
  const bond = world({ lot: { allocation: 'BOND' } });
  assert.ok(measurePficAccount(bond, 'au') != null, 'a bond fund is marked as an equity fund is (#883)');
  assert.equal(measurePficAccount(world({ lot: { allocation: 'CASH' } }), 'au'), null, 'a CASH lot is not');
  const off = { ...world(), usFxOpeningRate: undefined };
  assert.equal(measurePficAccount(off, 'au'), null, 'no design 149 measure, no mark');
  assert.equal(isUsPerson({ residency: 'AU' }), true, 'a person with no citizen list is a US citizen (person.js)');
});

test('PFIC-5: the handler emits one inclusion and one restamp; the apply reducer writes the marked lots', () => {
  const s = world();
  const actions = new PficMtmYearEndHandler().call({ state: s });
  assert.deepEqual(actions.map(a => a.type), [PFIC_MTM_INCLUSION, PFIC_MTM_APPLY]);
  const inc = actions[0];
  assert.equal(inc.stateKey, 'au');
  assert.equal(inc.currency, 'USD');
  assert.equal(inc.net, inc.inclusion);
  const out = new PficMtmApplyReducer().reduce(structuredClone(s), actions[1]);
  const fund = out.au.holdings[0];
  assert.equal(fund.usPficUnreversed, inc.inclusion);
  assert.equal(fund.costBasis, 10_000);
  assert.equal(fund.costBaseByCountry, undefined, 'no AU base is written');
  assert.deepEqual(out.au.holdings[1], s.au.holdings[1]);
  // A second mark on the same day moves nothing: the basis is already the FMV.
  assert.deepEqual(new PficMtmYearEndHandler().call({ state: out }), []);
});

test('PFIC-6: the booking — ordinary income, NIIT net gain, a tag; the deduction on its own line', () => {
  const s = { usOrdinaryIncomeYTD: 100, usNetInvestmentIncomeYTD: 10 };
  const a = bookPficMtm(s, { inclusion: 1_190, deduction: 0 });
  assert.equal(a.usOrdinaryIncomeYTD, 1_290);
  assert.equal(a.usPficInclusionYTD, 1_190);
  assert.equal(a.usNetInvestmentIncomeYTD, 1_200, 'Reg. §1.1411-10(c)(2)(ii)');
  assert.equal(a.foreignPassiveIncomeYTD, undefined, 'US source: no §904 basket (Q3 (a))');
  const b = bookPficMtm(s, { inclusion: 0, deduction: 500 });
  assert.equal(b.usOrdinaryIncomeYTD, 100, 'never a negative in ordinary income (design 86 G5b)');
  assert.equal(b.usPficDeductionYTD, 500);
  assert.equal(b.usNetInvestmentIncomeYTD, -490);
  assert.equal(bookPficMtm(s, { inclusion: 0, deduction: 0 }), s);
  assert.ok(US_YTD_FIELDS.includes('usPficInclusionYTD') && US_YTD_FIELDS.includes('usPficDeductionYTD'),
    'both reset with the year');
  const r = new PficMtmBookReducer().reduce({ ...s }, { type: PFIC_MTM_INCLUSION, inclusion: 50, deduction: 0 });
  assert.equal(r.usOrdinaryIncomeYTD, 150);
});

test('PFIC-7: the deduction comes off AGI above the line (§1296(c)(1)(B))', () => {
  const base = { usOrdinaryIncomeYTD: 80_000, usCapitalGainsYTD: 0, usFilingSingle: true };
  const without = new UsTaxRates2026().computeTax(base);
  const withDed = new UsTaxRates2026().computeTax({ ...base, usPficDeductionYTD: 5_000 });
  close(without.adjustedGrossIncome - withDed.adjustedGrossIncome, 5_000, 'AGI falls by the deduction');
  assert.ok(withDed.netLiability < without.netLiability);
});

test('PFIC-8: the vehicle field — two modelled values, reserved ones refused by name', () => {
  assert.equal(makeSecurity({ id: 'x', usTaxVehicle: 'PFIC_MTM' }).usTaxVehicle, 'PFIC_MTM');
  assert.equal('usTaxVehicle' in makeSecurity({ id: 'y' }), false, 'absent stays absent (rule 2)');
  assert.throws(() => makeSecurity({ id: 'z', usTaxVehicle: 'PFIC_1291' }), /reserved and not modelled/);
  assert.throws(() => makeSecurity({ id: 'z', usTaxVehicle: 'pfic' }), /must be one of/);
  assert.equal(declaresPficMtm([{ id: 'a' }, { id: 'b', usTaxVehicle: 'PFIC_MTM' }]), true);
  assert.equal(declaresPficMtm({ a: { id: 'a', usTaxVehicle: 'DIRECT' } }), false);
});

test('PFIC-9: the unreversed sum is per share — a partial sale, a resize and a merge carry it', () => {
  const lot = { id: 'l', allocation: 'EQUITY', marketValue: 1_000, costBasis: 800, fxBasisRate: 1.2,
                usPficUnreversed: 100, purchaseDate: '2020-01-01' };
  const r = consumeHoldings([lot], 250, { usSpot: 1.5 });
  assert.equal(r.newHoldings[0].usPficUnreversed, 75);
  assert.equal(resize(lot, 0.4).usPficUnreversed, 40);
  // Two seasoned rebalance vintages that differ only in their unreversed sums merge, and the
  // merged lot carries both: compaction does not key on the field (design 150 D3).
  const vintage = { ...lot, id: 'reb-1', fxBasisRate: 1.2 };
  const merged = compactLots([vintage, { ...vintage, id: 'reb-2', fxBasisRate: 1.6, usPficUnreversed: 20 }],
    { asOfMs: Date.parse('2030-01-01'), policy: LOT_POLICIES.REBALANCE });
  assert.equal(merged.length, 1);
  assert.equal(merged[0].usPficUnreversed, 120);
  close(merged[0].costBasis / merged[0].fxBasisRate, 800 / 1.2 + 800 / 1.6, 'the dollar bases add', 1e-3);
  const h = Holding.fromJSON({ allocation: 'EQUITY', marketValue: 1, costBasis: 1, usPficUnreversed: 5 });
  assert.equal(h.toJSON().usPficUnreversed, 5);
  assert.equal('usPficUnreversed' in Holding.fromJSON({ allocation: 'EQUITY' }).toJSON(), false,
    'absent on every other lot, so no golden gains the key');
});

test('PFIC-10: the series and reducers exist only in a plan that declares a PFIC_MTM security', () => {
  const ctx = (securities) => ({
    startDate: new Date('2026-01-01'), endDate: new Date('2028-01-01'), people: [], parameters: {},
    securities,
  });
  const has = (c) => US_TAX.schedules(c).some(e => e.type === PFIC_MTM_YEAR_END);
  assert.equal(has(ctx([])), false);
  assert.equal(has(ctx([{ id: 'a', usTaxVehicle: 'DIRECT' }])), false);
  const c = ctx([{ id: 'a', usTaxVehicle: 'PFIC_MTM' }]);
  assert.equal(has(c), true);
  assert.equal(US_TAX.schedules(c).find(e => e.type === PFIC_MTM_YEAR_END).order, PFIC_MTM_ORDER);
  assert.ok(US_TAX.handlers(c).some(h => h.handledEvents?.some(e => e.type === PFIC_MTM_YEAR_END)));
  const names = US_TAX.reducers(c).map(r => r.constructor.name);
  assert.ok(names.includes('PficMtmApplyReducer') && names.includes('PficMtmBookReducer'));
  assert.equal(US_TAX.reducers(ctx([])).some(r => r.constructor.name === 'PficMtmBookReducer'), false);
});

test('PFIC-11: usFxContext is what the mark reads — today\'s spot and the opening rate', () => {
  const s = world();
  assert.deepEqual(usFxContext(s, s.au), { usSpot: 1.40, usOpeningRate: 1.50 });
});

test('PFIC-12: in a full run, a US citizen\'s AU fund lot is marked each 31 December', () => {
  const { sim } = loadScenarioSim({
    params: { ...NO_STARTING_RATES },
    mutateCfg: (cfg) => {
      cfg.securities = [...(cfg.securities ?? []), { id: 'VAS', usTaxVehicle: 'PFIC_MTM' }];
      cfg.accounts.find(a => a.role === 'au-stock').holdings = [{ id: 'fund', allocation: 'EQUITY',
        securityId: 'VAS', marketValue: 100_000, costBasis: 80_000, purchaseDate: '2020-01-01' }];
    },
    stepTo: new Date('2027-01-02'),
  });
  const s = sim.state ?? sim.currentState;
  const fund = s.auStockAccount.holdings.find(h => h.securityId === 'VAS');
  assert.ok(fund.usPficUnreversed > 0, 'the first year end included the rise');
  assert.notEqual(fund.fxBasisRate, s.usFxOpeningRate, 'the US basis moved');
  assert.equal(fund.costBaseByCountry ?? null, null, 'no AU base was written');
  close(fund.costBasis / fund.fxBasisRate - fund.usPficUnreversed, fund.costBasis / s.usFxOpeningRate,
    'adjusted basis = the cost at the opening rate + the unreversed inclusions', 0.05);
});

// ── Phase 2: the sale (D6) and the harvester (D8) ──────────────────────────────────────

const TERMS = { asOfMs: Date.UTC(2027, 5, 1), countries: ['US', 'AU'] };
const sell = (lots, amount, spot) => consumeHoldings(lots, amount,
  { terms: TERMS, securities: SECURITIES, usSpot: spot, usOpeningRate: 1.50 });

test('PFIC-13: a sale\'s gain on a PFIC lot is all ordinary; a direct share beside it stays capital (D6)', () => {
  // §5: the Y2 lot is back at its $6,667 basis; sold for A$12,000 at 1.45 = $8,276.
  let lot = markPficLot(world().au.holdings[0], { usSpot: 1.40 }).lot;
  lot = markPficLot({ ...lot, marketValue: 10_500 }, { usSpot: 1.60 }).lot;
  const share = world().au.holdings[1];
  const r = sell([{ ...lot, marketValue: 12_000 }, share], 17_000, 1.45);
  close(r.usPficOrdinary / 1.45, 12_000 / 1.45 - 10_000 / 1.50, 'the $1,609 gain, in AUD at the sale');
  const shareGain = 5_000 - 4_000 * 1.45 / 1.50;
  close(r.realizedGainByCountryAndTerm.US.long, shareGain, 'only the share is a capital gain');
  close(r.realizedGainByCountryAndTerm.AU.long, 12_000 - 10_000 + 1_000, 'the AU side is untouched');
  assert.deepEqual(pficOrdinaryFields(r), { usPficOrdinaryGain: r.usPficOrdinary });
  assert.deepEqual(pficOrdinaryFields(sell([share], 5_000, 1.45)), {}, 'no PFIC lot, no key');
});

test('PFIC-14: a loss is ordinary up to the lot\'s share of its unreversed inclusions; the rest is capital (§1.1296-1(c)(4))', () => {
  // After Y1: basis $7,857, $1,190.48 unreversed. Sold for A$9,000 at 1.60 = $5,625.
  const lot = markPficLot(world().au.holdings[0], { usSpot: 1.40 }).lot;
  const r = sell([{ ...lot, marketValue: 9_000 }], 9_000, 1.60);
  const loss = 9_000 / 1.60 - 11_000 / 1.40;
  close(r.usPficOrdinary / 1.60, -lot.usPficUnreversed, 'ordinary up to the unreversed sum');
  close(r.realizedGainByCountryAndTerm.US.long / 1.60, loss + lot.usPficUnreversed, 'the capital remainder', 0.05);
  // Half the lot carries half the unreversed sum.
  const h = sell([{ ...lot, marketValue: 9_000 }], 4_500, 1.60);
  close(h.usPficOrdinary / 1.60, -lot.usPficUnreversed / 2, 'half the cap');
});

test('PFIC-15: with the PFIC field present, the booking trusts the signed capital terms', () => {
  const a = { usShortTermGain: 0, usLongTermGain: 0, usPficOrdinaryGain: 2_333 };
  assert.deepEqual(characterizeCapitalGain(a, 2_333), { short: 0, long: 0 });
  const { usPficOrdinaryGain, ...plain } = a;
  assert.deepEqual(characterizeCapitalGain(plain, 2_333), { short: 0, long: 2_333 }, 'unchanged without it');
});

const usState = (over = {}) => ({
  people: { primary: { id: 'primary', residency: 'US', citizen: ['US'] } },
  effectiveExchangeRates: { USD_AUD: 1.45 },
  usOrdinaryIncomeYTD: 0, usCapitalGainsYTD: 0, usNetInvestmentIncomeYTD: 0,
  auCapitalGainsYTD: 0, auDiscountableGainsYTD: 0, foreignPassiveIncomeYTD: 0, ...over,
});

test('PFIC-16: the bookings — ordinary income or the D5 deduction, not a capital gain, on all three actions', () => {
  const US = new UsTaxModule2026().getReducerFns();
  const AU = new AuTaxModule2027().getReducerFns();
  const gainUsd = 2_333 / 1.45;
  const sale = { gain: 2_333, usShortTermGain: 0, usLongTermGain: 0, usPficOrdinaryGain: 2_333, residency: 'US' };
  for (const [fn, action] of [
    [US.get('STOCK_WITHDRAWAL_TAX'), { type: 'STOCK_WITHDRAWAL_TAX', currency: 'AUD', ...sale }],
    [AU.get('AU_STOCK_WITHDRAWAL_TAX'), { type: 'AU_STOCK_WITHDRAWAL_TAX', ...sale }],
    [US.get('COLLECTIBLE_SALE_TAX'), { type: 'COLLECTIBLE_SALE_TAX', currency: 'AUD', isGold: true, ...sale }],
  ]) {
    const out = fn(usState(), action);
    close(out.usOrdinaryIncomeYTD, gainUsd, `${action.type}: ordinary`);
    close(out.usPficInclusionYTD, gainUsd, `${action.type}: tagged`);
    close(out.usNetInvestmentIncomeYTD, gainUsd, `${action.type}: NIIT net gain`);
    close((out.usCapitalGainsYTD ?? 0) + (out.usCollectibleGainsYTD ?? 0), 0, `${action.type}: no capital gain`);
  }
  // A covered loss is the above-the-line deduction, and NIIT nets it.
  const out = US.get('STOCK_WITHDRAWAL_TAX')(usState(), { type: 'STOCK_WITHDRAWAL_TAX', currency: 'AUD',
    gain: 0, usShortTermGain: 0, usLongTermGain: -500, usPficOrdinaryGain: -1_000, residency: 'US' });
  close(out.usPficDeductionYTD, 1_000 / 1.45, 'the deduction');
  close(out.usCapitalGainsYTD, -500 / 1.45, 'the rest a capital loss');
  close(out.usNetInvestmentIncomeYTD, -1_000 / 1.45, 'NIIT');
  assert.equal(out.usOrdinaryIncomeYTD, 0);
});

test('PFIC-17: an AU resident\'s sale — the ordinary part joins the passive basket, outside the capital-gain patch', () => {
  const AU = new AuTaxModule2027().getReducerFns();
  const s = usState({ people: { primary: { id: 'primary', residency: 'AU', citizen: ['US'] } },
    auStockAccount: { ownershipType: 'sole', ownerId: 'primary' } });
  const out = AU.get('AU_STOCK_WITHDRAWAL_TAX')(s, { type: 'AU_STOCK_WITHDRAWAL_TAX', residency: 'AU',
    stateKey: 'auStockAccount', gain: 3_000, auGain: 3_000, auDiscountableGain: 3_000,
    usShortTermGain: 0, usLongTermGain: 1_000, auShortTermGain: 0, auLongTermGain: 3_000,
    usPficOrdinaryGain: 2_000 });
  close(out.foreignPassiveIncomeYTD, 3_000 / 1.45, 'the whole US gain is foreign passive');
  close(out.foreignPassiveCapGainsYTD ?? 0, 1_000 / 1.45, 'only the capital part takes the rate patch');
  close(out.usOrdinaryIncomeYTD, 2_000 / 1.45, 'ordinary');
  close(out.usCapitalGainsYTD, 1_000 / 1.45, 'capital');
});

test('PFIC-18: the loss harvester leaves a PFIC lot alone (D8)', () => {
  const s = world({ mv: 8_000 });
  s.au.holdings[1].marketValue = 3_000;   // the direct share is under water too
  // Each names the other as its partner, so neither is skipped for want of a substitute.
  s.au.holdings[0].taxLossPartner = 'share';
  s.au.holdings[1].taxLossPartner = 'fund';
  const actions = new TaxLossHarvestHandler({ taxableStateKeys: ['au'] }).call({ state: s });
  const touched = JSON.stringify(actions);
  assert.ok(actions.some(a => a.type === 'STOCK_HARVEST_APPLY' && a.sourceHoldingId === 'share'),
    `control: the direct share is harvested (${touched})`);
  assert.ok(!actions.some(a => a.sourceHoldingId === 'fund'), 'the PFIC lot is not harvested');
});

test('PFIC-19: in a full run, selling a marked lot books its dollar gain as ordinary, and the journal keeps the field', () => {
  const { sim } = loadScenarioSim({
    params: { ...NO_STARTING_RATES },
    mutateCfg: (cfg) => {
      cfg.securities = [...(cfg.securities ?? []), { id: 'VAS', usTaxVehicle: 'PFIC_MTM' }];
      cfg.accounts.find(a => a.role === 'au-stock').holdings = [{ id: 'fund', allocation: 'EQUITY',
        securityId: 'VAS', marketValue: 100_000, costBasis: 80_000, purchaseDate: '2020-01-01' }];
    },
  });
  sim.stepTo(new Date('2027-01-05'));
  sim.schedule({ date: new Date('2027-03-15'), type: 'AU_STOCK_WITHDRAWAL', data: { salePrice: 20_000 } });
  sim.stepTo(new Date('2027-03-31'));
  const sale = sim.journal.getActions('AU_STOCK_WITHDRAWAL_TAX').at(-1).action.data;
  // pickPayload keeps declared fields only (design 149's lesson): the field must survive it.
  assert.ok(sale.usPficOrdinaryGain > 0, 'the journal carries the ordinary part');
  close(sale.usPficOrdinaryGain, sale.gain, 'a gain on a PFIC lot is all ordinary');
  assert.equal(sale.usLongTermGain, 0, 'no capital gain');
  assert.ok(sale.auGain > sale.gain, 'Australia measures from the unmarked cost');
  const s = sim.state;
  close(s.usPficInclusionYTD, sale.usPficOrdinaryGain / s.effectiveExchangeRates.USD_AUD, 'booked in USD as ordinary');
  assert.equal(s.usCapitalGainsYTD, 0);
});

// ── Phase 3: inheritance (D9) ─────────────────────────────────────────────────────────

test('PFIC-20: §1296(i) — the heir takes the decedent\'s adjusted basis when it is lower than §1014\'s', () => {
  const lot = { id: 'i', allocation: 'EQUITY', securityId: 'VAS', marketValue: 12_000, costBasis: 12_000, fxBasisRate: 1.50 };
  const ctx = { securities: SECURITIES, currency: 'AUD', openingRate: 1.50 };
  const capped = inheritPficLot(lot, 7_000, ctx);   // §1014: $8,000
  close(capped.costBasis / capped.fxBasisRate, 7_000, 'the decedent\'s $7,000', 1e-6);
  assert.equal(capped.costBasis, 12_000, 'the AU and generic base is untouched');
  assert.equal(capped.usPficUnreversed, undefined, 'the inclusions were the decedent\'s');
  assert.equal(inheritPficLot(lot, 9_000, ctx), lot, 'a higher decedent basis leaves §1014\'s');
  assert.equal(inheritPficLot({ ...lot, securityId: 'BHP' }, 7_000, ctx).fxBasisRate, 1.50, 'a direct share keeps §1014');
  const usd = inheritPficLot({ ...lot, fxBasisRate: undefined, costBasis: 8_000 }, 7_000, { securities: SECURITIES, currency: 'USD' });
  assert.equal(usd.costBasis, 7_000, 'a USD account carries it in costBasis');
});

test('PFIC-21: an inherited brokerage names its security, and the INHERIT reducer applies §1296(i)', () => {
  const state = {
    securities: SECURITIES, usFxOpeningRate: 1.50, effectiveExchangeRates: { USD_AUD: 1.50 },
    inh: { type: 'brokerage', name: 'Inherited', country: 'AU', currency: { code: 'AUD' }, balance: 0, holdings: [] },
  };
  const r = new InheritApplyReducer({});
  const base = { type: 'INHERIT_APPLY', stateKey: 'inh', name: 'Inherited', category: 'account',
    isRetirement: false, isSuper: false, inheritedValue: 12_000, usCitizen: true, auResident: false,
    inheritanceDateMs: Date.UTC(2030, 5, 1) };
  const lotOf = (a) => (r.reduce(state, a, new Date(2030, 5, 1)).state ?? state).inh.holdings[0];
  const plain = lotOf(base);
  assert.equal(plain.securityId, 'sec-auto-EQUITY_AU', 'without the field: the market\'s synthetic security, as before');
  const named = lotOf({ ...base, inheritedSecurityId: 'VAS' });
  assert.equal(named.securityId, 'VAS');
  close(named.costBasis / named.fxBasisRate, 8_000, '§1014 FMV in dollars', 0.01);
  const capped = lotOf({ ...base, inheritedSecurityId: 'VAS', deceasedUsAdjustedBasis: 7_000 });
  close(capped.costBasis / capped.fxBasisRate, 7_000, '§1296(i)', 0.01);
});

test('PFIC-22: the US return carries Form 8621 Part IV — the year-end lines per PFIC, and a year\'s sales as "multiple"', () => {
  const { sim } = loadScenarioSim({
    params: { ...NO_STARTING_RATES },
    mutateCfg: (cfg) => {
      cfg.securities = [...(cfg.securities ?? []), { id: 'VAS', usTaxVehicle: 'PFIC_MTM' }];
      cfg.accounts.find(a => a.role === 'au-stock').holdings = [{ id: 'fund', allocation: 'EQUITY',
        securityId: 'VAS', marketValue: 100_000, costBasis: 80_000, purchaseDate: '2020-01-01' }];
    },
  });
  sim.stepTo(new Date('2027-01-05'));
  sim.schedule({ date: new Date('2027-03-15'), type: 'AU_STOCK_WITHDRAWAL', data: { salePrice: 20_000 } });
  sim.stepTo(new Date('2028-01-05'));
  const entries = sim.journal.journal;
  const svc = new JournalReportingService();
  const form = (year) => {
    const settle = entries.find(e => e.action?.type === 'US_TAX_SETTLE_APPLY' && new Date(e.date).getUTCFullYear() === year);
    return [svc.generate(settle, entries)].flat().find(d => d?.title === `Form 8621 Part IV — ${year}`);
  };
  const line = (sec, prefix) => sec.lineItems.find(l => l.label.startsWith(prefix)).amount;
  const marks = sim.journal.getActions('PFIC_MTM_INCLUSION').map(e => e.action.data);

  const f26 = form(2026);
  assert.equal(f26.sections.length, 1, 'a mark and no sale');
  const m26 = marks.find(m => m.inclusion > 0);
  assert.equal(line(f26.sections[0], '10a'), m26.lines[0].fmv);
  assert.equal(line(f26.sections[0], '10c / 12'), m26.inclusion, 'the inclusion the return booked');

  const f27 = form(2027);
  const sale = sim.journal.getActions('AU_STOCK_WITHDRAWAL_TAX').at(-1).action.data;
  const disp = f27.sections.find(s => s.heading.startsWith('Dispositions'));
  close(line(disp, '13c'), sale.usPficOrdinaryGain / 1.52, 'the sale\'s ordinary gain, in USD at the sale');
  assert.equal(line(disp, '14c'), 0);
});

// ── #883: a PFIC bond fund is stock, not a §988 debt instrument ─────────────────────────

const BOND_SECURITIES = { ...SECURITIES, VAF: makeSecurity({ id: 'VAF', usTaxVehicle: 'PFIC_MTM' }) };
const bondFund = (over = {}) => ({ id: 'bf', allocation: 'BOND', securityId: 'VAF', marketValue: 11_000,
  costBasis: 10_000, fxBasisRate: 1.50, purchaseDate: '2025-01-01', ...over });

test('PFIC-23: a PFIC bond fund takes the §1001 rate and is no debt instrument; a plain bond keeps G9 (#883)', () => {
  const plain = { ...bondFund(), securityId: undefined };
  assert.equal(isUsDebtLot(bondFund(), BOND_SECURITIES), false);
  assert.equal(takesUsFxRate(bondFund(), BOND_SECURITIES), true);
  assert.equal(isUsDebtLot(plain, BOND_SECURITIES), true, 'a bond with no PFIC security is G9\'s');
  assert.equal(takesUsFxRate(bondFund()), false, 'with no registry a BOND is read as before');
  // The mark is equity's: §5's PFIC-1 figures on a bond lot.
  const m = markPficLot(bondFund(), { usSpot: 1.40, usOpeningRate: 1.50 });
  close(m.inclusion, 11_000 / 1.40 - 10_000 / 1.50, 'FMV less basis, in USD');
  close(m.lot.costBasis / m.lot.fxBasisRate, 11_000 / 1.40, 'the rate carries the adjusted basis');
});

test('PFIC-24: selling a marked PFIC bond fund is all §1296 ordinary, measured from its adjusted basis, with no §988 leg (#883)', () => {
  const lot = markPficLot(bondFund(), { usSpot: 1.40 }).lot;
  const r = consumeHoldings([{ ...lot, marketValue: 12_000 }], 12_000,
    { terms: TERMS, securities: BOND_SECURITIES, usSpot: 1.45, usOpeningRate: 1.50 });
  assert.equal(r.section988, null, 'no principal leg');
  close(r.usPficOrdinary / 1.45, 12_000 / 1.45 - 11_000 / 1.40, 'the rise since the mark, in USD');
  close(r.realizedBasisByCountry.US / 1.45, 11_000 / 1.40, 'the US basis is the adjusted basis');
  // The same lot under a plain bond security keeps G9's leg.
  const g9 = consumeHoldings([{ ...bondFund(), securityId: undefined, marketValue: 12_000 }], 12_000,
    { terms: TERMS, securities: BOND_SECURITIES, usSpot: 1.45, usOpeningRate: 1.50 });
  assert.ok(g9.section988?.principal > 0, 'a debt instrument still has its §988 principal');
  assert.deepEqual(section988ForRedemption({ securities: BOND_SECURITIES, effectiveExchangeRates: { USD_AUD: 1.45 } },
    'au', { type: 'brokerage', currency: 'AUD' }, bondFund(), Date.UTC(2027, 0, 1)), [], 'nor at redemption');
});

test('PFIC-25: new money blends a PFIC bond fund\'s rate by basis, and a merge does likewise (#883)', () => {
  const lot = bondFund({ marketValue: 20_000, costBasis: 10_000, fxBasisRate: 1.25 });
  const stamp = usFxStamp({ securities: BOND_SECURITIES, usFxOpeningRate: 1.50, effectiveExchangeRates: { USD_AUD: 1.60 } },
    { type: 'brokerage', currency: 'AUD' });
  assert.equal(stamp.securities, BOND_SECURITIES, 'the stamp carries the registry');
  const out = addValue(lot, 4_000, stamp);
  close(out.costBasis / out.fxBasisRate, 10_000 / 1.25 + 4_000 / 1.60, 'USD basis is old plus new', 1e-6);
  const byPrincipal = addValue(lot, 4_000, { usFxRate: 1.60, usFxOpening: 1.50 });
  assert.notEqual(byPrincipal.fxBasisRate, out.fxBasisRate, 'without the registry it would blend by principal');
  const asOfMs = Date.UTC(2030, 0, 1);
  const a = { ...lot, id: 'reinvest-au-x-2025', purchaseDate: '2025-01-01' };
  const b = { ...lot, id: 'reinvest-au-x-2026', purchaseDate: '2026-01-01', marketValue: 5_000, costBasis: 4_000, fxBasisRate: 1.60 };
  const [merged] = compactLots([a, b], { asOfMs, policy: LOT_POLICIES.REINVEST, securities: BOND_SECURITIES });
  close(merged.costBasis / merged.fxBasisRate, 10_000 / 1.25 + 4_000 / 1.60, 'merged by basis', 1e-6);
});

// ── #884: a PFIC lot in a USD brokerage ──────────────────────────────────────────────────

test('PFIC-26: in a USD account the mark moves costBasis, pinning the AU base first for an AU resident (#884)', () => {
  const s = world({ currency: 'USD', lot: { fxBasisRate: undefined } });
  const m = measurePficAccount(s, 'au');
  close(m.inclusion, 1_000, 'FMV $11,000 less basis $10,000');
  const fund = m.holdings[0];
  assert.equal(fund.costBasis, 11_000, 'the US basis rises by the inclusion');
  assert.deepEqual(fund.costBaseByCountry, { AU: 10_000 }, 'the AU base does not');
  assert.equal(fund.usPficUnreversed, 1_000);
  // A US-resident owner's lot needs no pin.
  const us = measurePficAccount(world({ currency: 'USD', person: { id: 'p1', residency: 'US', citizen: ['US'] } }), 'au');
  assert.equal(us.holdings[0].costBaseByCountry, undefined);
  // A fall: deductible up to the unreversed inclusions, and the basis falls by it.
  const fall = markPficLot({ ...fund, marketValue: 9_000 }, { usd: true });
  assert.equal(fall.deduction, 1_000, 'capped at $1,000 unreversed');
  assert.equal(fall.lot.costBasis, 10_000);
  // A US base a corporate action wrote is the one that moves.
  const ca = markPficLot({ ...bondFund(), costBaseByCountry: { US: 9_500, AU: 10_000 } }, { usd: true });
  assert.deepEqual(ca.lot.costBaseByCountry, { US: 11_000, AU: 10_000 });
  assert.equal(ca.lot.costBasis, 10_000);
});

test('PFIC-27: selling a marked lot in a USD account is ordinary from the adjusted basis; the AU gain is from cost (#884)', () => {
  const lot = measurePficAccount(world({ currency: 'USD', lot: { fxBasisRate: undefined } }), 'au').holdings[0];
  const r = consumeHoldings([{ ...lot, marketValue: 12_000 }], 12_000, { terms: TERMS, securities: SECURITIES });
  close(r.usPficOrdinary, 1_000, 'the rise since the mark');
  close(r.realizedGainByCountryAndTerm.AU.long, 2_000, 'the AU gain from the pinned cost');
});

// ── #882: §1296(l), a non-citizen who becomes a US person (design 150 §14) ──────────────

/** Reg. §1.1296-1(d)(5) Example: bought for $50, worth $100 on the arrival year's 1 January. */
const exampleLot = (extra = {}) => ({ id: 'fx', allocation: 'EQUITY', securityId: 'VAS',
  marketValue: 100, costBasis: 50, purchaseDate: '1995-01-01', ...extra });

test('PFIC-28: the regulation\'s example, figure for figure — $10 included, $60 for §1001, then $10 ordinary and $50 capital (D11–D13)', () => {
  // The step-up: value $100 over basis $50, in a USD account.
  const arrival = pficArrivalStepUp(exampleLot(), { usd: true });
  assert.equal(arrival.stepUp, 50);
  assert.equal(arrival.lot.costBasis, 50, 'the §1001 basis does not move on arrival');
  // 31 December: $110. Measured from the §1296 basis of $100.
  const m = markPficLot({ ...arrival.lot, marketValue: 110 }, { usd: true });
  assert.equal(m.inclusion, 10);
  assert.equal(m.basisUsd, 100, 'Form 8621 line 10b is the §1296 basis');
  assert.equal(m.lot.costBasis, 60, '"and to $60 for all other tax purposes"');
  assert.equal(m.lot.usPficStepUp, 50, 'the step-up is unchanged by the mark');
  // Sold for $120: §1001 gain $60, of which $10 ordinary and $50 long-term capital.
  const r = consumeHoldings([{ ...m.lot, marketValue: 120 }], 120, { terms: TERMS, securities: SECURITIES });
  close(r.usPficOrdinary, 10, 'ordinary from the §1296 basis of $110');
  close(r.realizedGainByCountryAndTerm.US.long, 50, 'capital from the §1001 basis of $60');
  close(r.usPficOrdinary + r.realizedGainByCountryAndTerm.US.long, 60, 'the §1001 gain');
  // The same lot in an AUD account at 1.50 (A$150 = $100), the step-up carried through the rate.
  const aud = pficArrivalStepUp(exampleLot({ marketValue: 150, costBasis: 75, fxBasisRate: 1.50 }), { usSpot: 1.50 });
  close(aud.stepUp, 50, 'USD step-up');
  const am = markPficLot({ ...aud.lot, marketValue: 165 }, { usSpot: 1.50 });
  close(am.inclusion, 10, 'included');
  close(am.lot.costBasis / am.lot.fxBasisRate, 60, 'the §1001 basis is $60');
  const ar = consumeHoldings([{ ...am.lot, marketValue: 180 }], 180,
    { terms: TERMS, securities: SECURITIES, usSpot: 1.50, usOpeningRate: 1.50 });
  close(ar.usPficOrdinary / 1.50, 10, 'ordinary $10');
  close(ar.realizedGainByCountryAndTerm.US.long / 1.50, 50, 'capital $50');
});

test('PFIC-29: a §1296 loss beside a §1001 gain — an ordinary loss to the unreversed sum, the rest capital (Q9)', () => {
  // §1296 basis $110 (unreversed $10), §1001 basis $60; sold for $90.
  const lot = exampleLot({ marketValue: 90, costBasis: 60, usPficStepUp: 50, usPficUnreversed: 10 });
  const r = consumeHoldings([lot], 90, { terms: TERMS, securities: SECURITIES });
  close(r.usPficOrdinary, -10, 'the §1296 loss of $20, capped at the $10 unreversed');
  close(r.realizedGainByCountryAndTerm.US.long, 40, 'the §1001 gain of $30 less the ordinary loss');
});

test('PFIC-30: the step-up is stamped only for an account no US person owns, the year before the household arrives', () => {
  const nonUs = { id: 'p1', residency: 'AU', citizen: ['AU'] };
  const record = { startingResidency: 'AU', timeline: [[Date.UTC(2027, 6, 1), 'US']] };
  assert.equal(householdInUsDuring(record, 2026), false);
  assert.equal(householdInUsDuring(record, 2027), true);
  assert.equal(householdInUsDuring({ startingResidency: 'US', timeline: [[Date.UTC(2026, 6, 1), 'AU']] }, 2027), false);
  const s = { ...world({ person: nonUs }), usPficArrivals: record };
  const m = measurePficArrival(s, 'au', 2027);
  close(m.holdings[0].usPficStepUp, 11_000 / 1.40 - 10_000 / 1.50, 'FMV over basis, in USD');
  assert.equal(m.holdings[1], s.au.holdings[1], 'a DIRECT share gets none');
  assert.equal(m.lines[0].securityId, 'VAS');
  assert.equal(measurePficArrival(s, 'au', 2026), null, 'no arrival that year');
  assert.equal(measurePficArrival({ ...world(), usPficArrivals: record }, 'au', 2027), null,
    'a citizen already marks the lot (D16)');
  assert.equal(measurePficArrival({ ...world({ person: nonUs, mv: 9_000 }), usPficArrivals: record }, 'au', 2027),
    null, 'value below basis: the basis is already the greater');
  // A second arrival adds to the step-up, measured from the §1296 basis already there.
  const again = pficArrivalStepUp({ ...m.holdings[0], marketValue: 12_000 }, { usSpot: 1.40 });
  close(again.stepUp, 1_000 / 1.40, 'only the rise above the earlier §1296 basis');
  close(again.lot.usPficStepUp, 12_000 / 1.40 - 10_000 / 1.50, 'summed');
  // The record: a PFIC, a non-citizen and a move to the US, or nothing.
  const sec = [{ id: 'VAS', usTaxVehicle: 'PFIC_MTM' }];
  const moves = [{ date: '2027-07-01', country: 'US' }];
  assert.deepEqual(usPficArrivalsRecord([nonUs], { securities: sec, startingResidency: 'AU', moves }), record);
  assert.equal(usPficArrivalsRecord([{ id: 'c' }], { securities: sec, moves }), null, 'all citizens');
  assert.equal(usPficArrivalsRecord([nonUs], { securities: [], moves }), null, 'no PFIC');
  assert.equal(usPficArrivalsRecord([nonUs], { securities: sec, moves: [{ date: '2027-07-01', country: 'AU' }] }), null);
});

test('PFIC-31: the year-end handler emits the arrival restamp, and its reducer writes it', () => {
  const s = { ...world({ person: { id: 'p1', residency: 'AU', citizen: ['AU'] } }),
    usPficArrivals: { startingResidency: 'AU', timeline: [[Date.UTC(2027, 0, 1), 'US']] } };
  const actions = new PficMtmYearEndHandler().call({ state: s, date: new Date(Date.UTC(2026, 11, 31)) });
  assert.deepEqual(actions.map(a => a.type), [PFIC_ARRIVAL_BASIS_APPLY], 'no mark: no US person yet');
  assert.equal(actions[0].year, 2027);
  assert.deepEqual(actions[0].accounts, ['au']);
  const out = new PficArrivalApplyReducer().reduce(structuredClone(s), actions[0]);
  assert.ok(out.au.holdings[0].usPficStepUp > 0);
  assert.equal(out.au.holdings[0].costBasis, 10_000, 'no basis moves');
  assert.equal(out.au.holdings[0].fxBasisRate, 1.50);
  // Without the record the handler does exactly what it did before.
  assert.deepEqual(new PficMtmYearEndHandler().call({ state: world(), date: new Date(Date.UTC(2026, 11, 31)) })
    .map(a => a.type), [PFIC_MTM_INCLUSION, PFIC_MTM_APPLY]);
});

test('PFIC-32: the step-up is per share — a partial sale, a resize and a merge carry it', () => {
  assert.equal(Holding.fromJSON({ allocation: 'EQUITY', marketValue: 1, costBasis: 1, usPficStepUp: 40 })
    .toJSON().usPficStepUp, 40, 'Holding keeps the field');
  assert.equal('usPficStepUp' in Holding.fromJSON({ allocation: 'EQUITY' }).toJSON(), false, 'absent otherwise');
  const lot = { id: 'l', allocation: 'EQUITY', marketValue: 1_000, costBasis: 800, fxBasisRate: 1.2,
                usPficStepUp: 40, purchaseDate: '2020-01-01' };
  assert.equal(consumeHoldings([lot], 250, { usSpot: 1.5 }).newHoldings[0].usPficStepUp, 30, 'three quarters remain');
  assert.equal(resize(lot, 0.5).usPficStepUp, 20);
  const vintage = { ...lot, id: 'reb-1' };
  const merged = compactLots([vintage, { ...vintage, id: 'reb-2', usPficStepUp: 10 }],
    { asOfMs: Date.parse('2030-01-01'), policy: LOT_POLICIES.REBALANCE });
  assert.equal(merged.length, 1);
  assert.equal(merged[0].usPficStepUp, 50, 'summed, and not a key');
});

test('PFIC-33: the loader warns of a first-year arrival with no step-up given', () => {
  const cfg = { simStart: '2027-01-01', parameters: { startingResidency: 'AU' },
    persons: [{ id: 'p1', name: 'Kim', citizen: ['AU'] }],
    securities: [{ id: 'VAS', usTaxVehicle: 'PFIC_MTM' }],
    residencyMoves: [{ id: 'm', date: '2027-07-01', country: 'US' }],
    accounts: [{ name: 'Broker', holdings: [{ id: 'f', securityId: 'VAS', allocation: 'EQUITY' }] }] };
  assert.equal(pficArrivalWarnings(cfg).length, 1);
  assert.deepEqual(pficArrivalWarnings({ ...cfg, accounts: [{ name: 'Broker',
    holdings: [{ id: 'f', securityId: 'VAS', allocation: 'EQUITY', usPficStepUp: 0 }] }] }), [], 'given');
  assert.deepEqual(pficArrivalWarnings({ ...cfg, simStart: '2026-01-01' }), [], 'an earlier 31 December stamps it');
  assert.deepEqual(pficArrivalWarnings({ ...cfg, persons: [{ id: 'p1' }] }), [], 'a citizen');
});

test('PFIC-34: in a full run, a non-citizen moving to the US has the step-up stamped on the 31 December before', () => {
  const { sim } = loadScenarioSim({
    params: { ...NO_STARTING_RATES },
    mutateCfg: (cfg) => {
      delete cfg.parameters.moveDate;
      cfg.parameters.startingResidency = 'AU';
      for (const p of cfg.persons) p.citizen = ['AU'];
      cfg.residencyMoves = [{ id: 'm', date: '2027-07-01', country: 'US' }];
      cfg.securities = [...(cfg.securities ?? []), { id: 'VAS', usTaxVehicle: 'PFIC_MTM' }];
      cfg.accounts.find(a => a.role === 'au-stock').holdings = [{ id: 'fund', allocation: 'EQUITY',
        securityId: 'VAS', marketValue: 100_000, costBasis: 80_000, purchaseDate: '2020-01-01' }];
    },
    stepTo: new Date('2027-01-02'),
  });
  const s = sim.state;
  assert.ok(s.usPficArrivals != null, 'the compile wrote the arrival record');
  const arrival = sim.journal.getActions(PFIC_ARRIVAL_BASIS_APPLY).map(e => e.action.data);
  assert.equal(arrival.length, 1, 'one restamp, at the end of 2026');
  assert.equal(arrival[0].year, 2027);
  const line = arrival[0].lines[0];
  assert.equal(line.securityId, 'VAS');
  close(line.stepUp, line.fmv - line.basis, 'FMV over the US basis');
  assert.ok(line.stepUp > 0);
  assert.equal(sim.journal.getActions(PFIC_MTM_INCLUSION).length, 0, 'no US person in 2026: no mark');
  // The line sums the fund's lots (reinvested dividends make more). A sale since may have taken
  // part of them; the step-up and the §1001 basis shrink together.
  const lots = s.auStockAccount.holdings.filter(h => h.securityId === 'VAS');
  const fund = lots[0];
  const stepNow  = lots.reduce((t, h) => t + (h.usPficStepUp ?? 0), 0);
  const basisNow = lots.reduce((t, h) => t + h.costBasis / (h.fxBasisRate ?? s.usFxOpeningRate), 0);
  assert.ok(basisNow <= line.basis + 0.05, 'the §1001 basis did not rise with the stamp');
  close(stepNow / line.stepUp, basisNow / line.basis, 'the step-up is on the lots, per share', 2e-3);
  assert.equal(fund.costBaseByCountry?.AU ?? null, null, 'no AU base was written');
});

// ── A gold PFIC lot's capital remainder is long-term gain, not collectible (design 150 D6) ──

test('PFIC-35: a gold PFIC lot\'s long-term capital remainder leaves the 28% group; a bullion lot beside it stays', () => {
  const secs = { ...SECURITIES, GOLDF: makeSecurity({ id: 'GOLDF', usTaxVehicle: 'PFIC_MTM' }) };
  // USD account. The fund: §1001 basis $60, step-up $50, unreversed $10, sold for $120.
  // The bullion: basis $70, sold for $100.
  const fund = { id: 'gf', allocation: 'GOLD', securityId: 'GOLDF', marketValue: 120, costBasis: 60,
                 usPficStepUp: 50, usPficUnreversed: 10, purchaseDate: '2020-01-01' };
  const bar  = { id: 'bar', allocation: 'GOLD', marketValue: 100, costBasis: 70, purchaseDate: '2020-01-01' };
  const r = consumeHoldings([fund, bar], 220, { terms: TERMS, securities: secs });
  close(r.collectibleUsPficOrdinary, 10, 'the §1296 gain is ordinary');
  close(r.collectibleUsPficLongTermCapital, 50, 'the step-up part is capital');
  close(r.collectibleGainByCountryAndTerm.US.long, 80, 'both lots\' capital ride the gold action');
  const f = pficOrdinaryFields(r, { collectible: true });
  assert.equal(f.usPficLongTermCapital, r.collectibleUsPficLongTermCapital);
  assert.equal(f.usPficCapitalLoss, undefined, 'a step-up gain is no line 14c loss');
  const US = new UsTaxModule2026().getReducerFns();
  const out = US.get('COLLECTIBLE_SALE_TAX')(usState(), { type: 'COLLECTIBLE_SALE_TAX', currency: 'USD',
    isGold: true, residency: 'US', gain: 90, usShortTermGain: 0, usLongTermGain: 80, ...f });
  close(out.usCollectibleGainsYTD, 30, 'only the bullion is collectible gain');
  close(out.usCapitalGainsYTD, 50, 'the fund\'s remainder is long-term gain');
  close(out.usOrdinaryIncomeYTD, 10, 'and its §1296 part ordinary');
  // Without a PFIC lot the gold booking is as before.
  const plain = US.get('COLLECTIBLE_SALE_TAX')(usState(), { type: 'COLLECTIBLE_SALE_TAX', currency: 'USD',
    isGold: true, residency: 'US', gain: 30, usShortTermGain: 0, usLongTermGain: 30 });
  close(plain.usCollectibleGainsYTD, 30, 'bullion');
  close(plain.usCapitalGainsYTD, 0, 'nothing else');
});

test('PFIC-36: Form 8621 line 14c is the §1296 loss beyond the unreversed inclusions, not the §1001 remainder (#882)', () => {
  // §1296 basis $110 (unreversed $10), §1001 basis $60, sold for $90: line 13c −20, 14b −10, 14c −10,
  // while the return books an ordinary loss of $10 and a capital gain of $40.
  const lot = exampleLot({ marketValue: 90, costBasis: 60, usPficStepUp: 50, usPficUnreversed: 10 });
  const r = consumeHoldings([lot], 90, { terms: TERMS, securities: SECURITIES });
  close(r.usPficCapital, -10, 'line 14c');
  // No step-up: 14c is the capital remainder, as before.
  const plain = consumeHoldings([exampleLot({ marketValue: 90, costBasis: 110, usPficUnreversed: 10 })], 90,
    { terms: TERMS, securities: SECURITIES });
  close(plain.usPficCapital, -10, 'unchanged');
  close(plain.realizedGainByCountryAndTerm.US.long, -10, 'the same capital loss');
});

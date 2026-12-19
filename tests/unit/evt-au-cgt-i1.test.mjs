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
 * evt-au-cgt-i1.test.mjs — design 143 phase 2: CGT event I1 on leaving Australia
 * (s104-160) and the s104-165 election — brokerage lots (2a); standalone collectibles,
 * company equity and US real property (2b); the I1 tax staged to the US passive basket (2c); the
 * worksheet rows (2d); and, phase 3 (#836), s230-490 on Div 230 bonds.
 */

import { test } from 'node:test';
import assert   from 'node:assert/strict';

import {
  AU_CGT_I1, AuCgtEventI1Handler, AuCgtI1ApplyReducer, bookAuCgtI1, clearAuAcquisition, pinElected,
  measureI1Account, measureI1Scalar, isI1Property, isI1Lot, withI1Ledger, withoutI1, AU_DIV230_DEPARTURE, endAuElection,
} from '../../src/finance/tax/au/au-cgt-event-i1.js';
import { vintageLotId, distributeHoldingsCredit } from '../../src/finance/holdings/holding-utils.js';
import { consumeHoldings } from '../../src/finance/holdings/holdings-fifo.js';
import { UsTaxModule2026 } from '../../src/finance/tax/us/us-tax-module-2026.js';
import { AuTaxSettleApplyReducer } from '../../src/finance/tax/tax-settle-classes.js';
import { TaxDocumentRegistry }     from '../../src/finance/tax/tax-document-registry.js';
import { validateResidencyMoves } from '../../src/finance/residency-moves.js';
import { ScenarioParamGenerator, decodeGeneratedParamKey } from '../../src/scenarios/params/scenario-param-generator.js';
import { ScenarioLoader }         from '../../src/scenarios/scenario-loader.js';
import { BaseScenario }           from '../../src/scenarios/base-scenario.js';
import { ServiceRegistry }        from '../../src/services/service-registry.js';
import { IntlRetirementScenario } from '../../src/scenarios/intl-retirement-scenario.js';

const quiet = (fn) => { const w = console.warn; console.warn = () => {}; try { return fn(); } finally { console.warn = w; } };
const ms = (iso) => Date.parse(`${iso}T00:00:00Z`);

// ── the pieces ──────────────────────────────────────────────────────────────

const lot = (over) => ({ allocation: 'EQUITY', marketValue: 150, costBasis: 100, purchaseDate: '2020-01-01', ...over });
const account = (holdings, over = {}) => ({ type: 'brokerage', currency: 'AUD', holdings, ownershipType: 'sole', ownerId: 'p1', ...over });
const people = { p1: { id: 'p1', residency: 'AU' }, p2: { id: 'p2', residency: 'AU' } };

test('EVT-I1-1: an account measures as a sale of every lot at market value; cash is left out, a nominal bond is not', () => {
  const a = account([lot(), lot({ marketValue: 80, costBasis: 100 }),
    lot({ allocation: 'CASH', marketValue: 500, costBasis: 500 }), lot({ allocation: 'BOND', marketValue: 900, costBasis: 100 })]);
  const m = measureI1Account({ people }, a, ms('2028-03-14'));
  // #842 — the bond is a CGT asset I1 reaches; s26BB needs a disposal or redemption.
  assert.equal(m.proceeds, 1130);
  assert.equal(m.costBasis, 300);
  // Signed per lot: +50, −20 and +800, all held over a year.
  assert.equal(m.auShortTermGain + m.auLongTermGain, 830);
  assert.equal(measureI1Account({ people }, account([lot({ allocation: 'CASH' })]), 0), null);
});

test('EVT-I1-2: the handler books each non-electing owner\'s share, and only that', () => {
  const state = { people, acct: account([lot()], { ownershipType: 'JOINT', ownerId: null,
    owners: [{ personId: 'p1', ownershipPct: 50 }, { personId: 'p2', ownershipPct: 50 }] }) };
  const out = new AuCgtEventI1Handler().call({ data: { moveId: 'out', electors: ['p2'] }, state, date: new Date(ms('2028-03-14')) });
  const i1 = out.filter(a => a.type === AU_CGT_I1);
  assert.deepEqual(i1.map(a => a.personKey), ['p1'], 'p2 elected');
  assert.equal(i1[0].proceeds, 75);
  assert.equal(i1[0].auLongTermGain, 25);
  const apply = out.find(a => a.type === 'AU_CGT_I1_APPLY');
  assert.deepEqual(apply.accounts, [{ stateKey: 'acct', electors: ['p2'] }]);
});

test('EVT-I1-3: a realised lot loses its AU acquisition; an elected one is pinned and stamped', () => {
  const h = lot({ costBaseByCountry: { US: 100, AU: 120, AU_PRE2027: 90 }, acquisitionDateByCountry: { AU: 1 },
    acquisitionPriceLevel: 1.1, auFxBasisRate: 1.5 });
  assert.deepEqual(clearAuAcquisition(h), lot({ costBaseByCountry: { US: 100 } }));
  const bare = lot();
  const pinned = pinElected(bare, ['p1'], 7);
  assert.deepEqual(pinned.costBaseByCountry, { AU: 100 }, 'the FIFO fallback made explicit, so a return skips it');
  assert.deepEqual(pinned.auElected, { p1: 7 });
  const r = new AuCgtI1ApplyReducer().reduce({ acct: account([h]) },
    { type: 'AU_CGT_I1_APPLY', ms: 7, accounts: [{ stateKey: 'acct', electors: [] }] });
  assert.equal(r.acct.holdings[0].costBaseByCountry.AU, undefined);
});

test('EVT-I1-27: an elector\'s USD lot is pinned with the rate the FIFO assumed, so its AU base carries one (design 142)', () => {
  // A USD brokerage in a plan that started AU-resident: the unstamped lot's AU base was
  // read at the opening rate (auBaseMul), and pinning now writes that rate beside the base.
  const state = { auFxOpeningRate: 1.48, acct: account([lot({ id: 'a' }), lot({ id: 'b', auFxBasisRate: 1.6 }),
    lot({ id: 'c', allocation: 'CASH' })], { currency: { code: 'USD' } }),
    aud: account([lot({ id: 'd' })]) };
  const r = new AuCgtI1ApplyReducer().reduce(structuredClone(state), { type: 'AU_CGT_I1_APPLY', ms: 7,
    accounts: [{ stateKey: 'acct', electors: ['p1'] }, { stateKey: 'aud', electors: ['p1'] }] });
  const [a, b, c] = r.acct.holdings;
  assert.equal(a.auFxBasisRate, 1.48, 'the opening rate, which auBaseMul already used');
  assert.equal(a.costBaseByCountry.AU, 100);
  assert.equal(b.auFxBasisRate, 1.6, 'a stamped rate is kept');
  assert.equal('auFxBasisRate' in c, false, 'cash carries no rate');
  assert.equal('auFxBasisRate' in r.aud.holdings[0], false, 'an AUD account needs none');
  // Nothing is re-measured: the AU basis a sale realises is the same with the rate written.
  const ctx = { auSpot: 1.55, auOpeningRate: 1.48, terms: { asOfMs: Date.UTC(2028, 0, 1), countries: ['AU'] } };
  const before = consumeHoldings([pinElected(lot({ id: 'a' }), ['p1'], 7)], 150, ctx);
  const after  = consumeHoldings([a], 150, ctx);
  assert.equal(after.realizedBasisByCountry.AU, before.realizedBasisByCountry.AU);
});

test('EVT-I1-4: an I1 loss and gain book signed to the person, the deferred gain beside them', () => {
  const state = { people: { p1: { residency: 'AU' } }, auPersonCapitalGainsYTD: { p1: 1000 } };
  const loss = bookAuCgtI1(state, { type: AU_CGT_I1, personKey: 'p1', residency: 'AU', currency: 'AUD',
    auGain: 0, auShortTermGain: -200, auLongTermGain: -300, auDeferredGain: 400, auDeferredDiscountableGain: 400 });
  assert.equal(loss.auPersonCapitalGainsYTD.p1, 500, 's102-5: the loss nets against the year\'s gain');
  assert.equal(loss.auPersonDeferredCapitalGainsYTD.p1, 400, 's977-5: I1 realises the 2027 deferred gain');
  assert.equal(bookAuCgtI1(state, { residency: 'US' }), state);
});

// ── the row, its lever and its checks ───────────────────────────────────────

test('EVT-I1-5: the electors are checked — departures only, people in the plan', () => {
  const errs = (rows, o) => validateResidencyMoves(rows, o).join('\n');
  assert.equal(errs([{ id: 'o', date: '2028-03-15', country: 'US', i1Electors: ['p1'] }],
    { startingResidency: 'AU', personIds: ['p1', 'p2'] }), '');
  assert.match(errs([{ id: 'i', date: '2028-03-15', country: 'AU', i1Electors: ['p1'] }]), /only to a move to the US/);
  assert.match(errs([{ id: 'o', date: '2028-03-15', country: 'US', i1Electors: ['zz'] }],
    { startingResidency: 'AU', personIds: ['p1'] }), /"zz" is not a person/);
  assert.match(errs([{ id: 'o', date: '2028-03-15', country: 'US', i1Electors: 'p1' }],
    { startingResidency: 'AU' }), /must be a list/);
});

test('EVT-I1-6: each person on a departure gets move.<id>.elect.<personId>', () => {
  const cfg = { persons: [{ id: 'p1', name: 'Pat' }, { id: 'p2', name: 'Sam' }], residencyMoves: [
    { id: 'out', date: '2028-03-15', country: 'US', i1Electors: ['p2'] },
    { id: 'back', date: '2030-03-15', country: 'AU' }] };
  const e = ScenarioParamGenerator.generate(cfg).filter(x => x.key.includes('.elect.'));
  assert.deepEqual(e.map(x => [x.key, x.defaultValue]), [['move.out.elect.p1', false], ['move.out.elect.p2', true]]);
  assert.equal(e[0].type, 'Boolean');
  assert.deepEqual(decodeGeneratedParamKey('move.out.elect.p1'), { type: 'residencyMove', id: 'out.elect', field: 'p1' });
});

// ── end to end ──────────────────────────────────────────────────────────────

function run(rows, params = {}) {
  ServiceRegistry.resetAll();
  const services = ServiceRegistry.getInstance();
  const cfg = IntlRetirementScenario.buildDefaultConfig({},
    '2026-01-01T00:00:00.000Z', '2031-01-01T00:00:00.000Z');
  delete cfg.parameters.moveDate;
  Object.assign(cfg.parameters, { startingResidency: 'AU', ...params });
  cfg.residencyMoves = rows;
  const scenario = new BaseScenario({
    context: services.simulationContext, initialState: cfg.initialState ?? {},
    simStart: new Date(cfg.simStart), simEnd: new Date(cfg.simEnd),
  });
  scenario.buildSim();
  new ScenarioLoader().load(cfg, services);
  return { cfg, sim: scenario.sim };
}

function actionsOf(sim, type) {
  const seen = new Set();
  return sim.journal.journal.filter(e => e.action?.type === type && !seen.has(e.action.instanceId)
    && seen.add(e.action.instanceId)).map(e => ({ day: new Date(e.date).toISOString().slice(0, 10), ...(e.action.data ?? e.action) }));
}

test('EVT-I1-7: not elected, I1 books on the last resident day; elected, nothing books and every lot is stamped', () => quiet(() => {
  const out = run([{ id: 'out', date: '2028-03-15', country: 'US' }]);
  out.sim.stepTo(new Date(out.cfg.simEnd));
  const booked = actionsOf(out.sim, AU_CGT_I1);
  assert.ok(booked.length > 0);
  assert.ok(booked.every(a => a.day === '2028-03-14'), 'once, on the last resident day');

  const el = run([{ id: 'out', date: '2028-03-15', country: 'US', i1Electors: ['primary', 'spouse'] }]);
  // The day after: a lot bought while away is never stamped, so look before any are.
  el.sim.stepTo(new Date('2028-03-16T00:00:00Z'));
  for (const key of new Set(booked.map(a => a.stateKey))) {
    // #840 — a US retirement account is elected as one interest, not lot by lot.
    if (el.sim.state[key].auInterest != null) {
      assert.ok(Object.keys(el.sim.state[key].auInterest.auElected ?? {}).length > 0, `${key} interest stamped`);
      continue;
    }
    if (!Array.isArray(el.sim.state[key].holdings)) continue;
    const lots = el.sim.state[key].holdings.filter(h => isI1Lot(h, el.sim.state.securities ?? null));
    assert.ok(lots.length > 0 && lots.every(h => Object.keys(h.auElected ?? {}).length > 0), `${key} stamped`);
  }
  el.sim.stepTo(new Date(el.cfg.simEnd));
  assert.equal(actionsOf(el.sim, AU_CGT_I1).length, 0);
  const tax = (sim) => actionsOf(sim, 'AU_TAX_SETTLE_APPLY').find(a => a.day === '2028-06-30').tax;
  assert.notEqual(tax(out.sim), tax(el.sim), 'the election changes the departure year\'s AU tax');
}));

test('EVT-I1-8: a 1 July departure books I1 on 30 June, into the year that ends that day', () => quiet(() => {
  const { cfg, sim } = run([{ id: 'out', date: '2028-07-01', country: 'US' }]);
  sim.stepTo(new Date(cfg.simEnd));
  const booked = actionsOf(sim, AU_CGT_I1);
  assert.ok(booked.length > 0 && booked.every(a => a.day === '2028-06-30'));
  const settle = sim.journal.journal.find(e => e.action?.type === 'AU_TAX_SETTLE_APPLY'
    && new Date(e.date).toISOString().startsWith('2028-06-30'));
  const i1At = sim.journal.journal.findIndex(e => e.action?.type === AU_CGT_I1);
  assert.ok(i1At < sim.journal.journal.indexOf(settle), 'before the settle of that day');
}));

test('EVT-I1-9: leaving and coming back steps the realised lots up again at the return', () => quiet(() => {
  const { cfg, sim } = run([
    { id: 'out', date: '2028-07-01', country: 'US' },
    { id: 'back', date: '2030-07-01', country: 'AU' },
  ]);
  let atReturn = null;
  sim.stepTo(new Date('2030-07-01T00:00:00Z'));
  sim.stepTo(new Date('2030-07-02T00:00:00Z'));
  // Equity is checked here; a nominal bond (#842) is cleared by I1 the same way, EVT-I1-23.
  atReturn = sim.state.usStockAccount.holdings.filter(h => h.marketValue > 0 && h.allocation === 'EQUITY');
  assert.ok(atReturn.length > 0);
  for (const h of atReturn) {
    assert.ok(Math.abs(h.costBaseByCountry.AU - h.marketValue) < 2000, 'stepped up near the return\'s value');
    assert.equal(new Date(h.acquisitionDateByCountry.AU).toISOString().slice(0, 10), '2030-07-01',
      'the return is the AU acquisition, not the first arrival');
    assert.equal(h.costBaseByCountry.AU_PRE2027, undefined, 'the deferred gain was realised by I1');
  }
  void cfg;
}));

// ── phase 2b: collectibles, company equity, US real property ────────────────

const scalar = (over) => ({ kind: 'company', country: 'US', currency: 'AUD', value: 300, costBasis: 100,
  ownershipType: 'sole', ownerId: 'p1', ...over });

test('EVT-I1-10: a company stake measures from its AU base, indexed; a true collectible is not indexed', () => {
  const state = { people, cpiAccumulator: { AU: 1.2 } };
  const co = measureI1Scalar(state, scalar({ costBaseByCountry: { AU: 200 }, acquisitionPriceLevel: 1.0 }), ms('2030-03-14'));
  assert.equal(co.proceeds, 300);
  assert.equal(co.costBasis, 200, 'the s855-45 base, not the US cost');
  assert.equal(co.auGain, 100);
  assert.equal(co.auIndexedGain, 60, '300 − 200 × 1.2');
  const art = measureI1Scalar(state, scalar({ kind: 'collectible', value: 5000, costBasis: 1000, acquisitionPriceLevel: 1.0 }), ms('2030-03-14'));
  assert.equal(art.auIndexedGain, art.auGain, 'a collectable is not indexed under the reform');
  const gold = measureI1Scalar(state, scalar({ kind: 'collectible', isGold: true, value: 5000, costBasis: 1000, acquisitionPriceLevel: 1.0 }), ms('2030-03-14'));
  assert.equal(gold.auIndexedGain, 3800, 'bullion is an ordinary CGT asset and indexes');
});

test('EVT-I1-11: an exempt collectable has no I1 result; a scalar\'s 2027 deferred gain rides along', () => {
  const state = { people };
  assert.equal(measureI1Scalar(state, scalar({ kind: 'collectible', value: 900, costBasis: 400 }), 0), null, 's118-10: cost ≤ A$500');
  assert.equal(measureI1Scalar(state, scalar({ kind: 'collectible', auCgtExemption: 'CAR', value: 90_000, costBasis: 1 }), 0), null, 's118-5');
  const m = measureI1Scalar(state, scalar({ costBaseByCountry: { AU: 250, AU_PRE2027: 100 } }), ms('2030-03-14'));
  assert.equal(m.auDeferredGain, 150, 's112-160: the 2027 deemed sale\'s gain, realised by I1');
  assert.equal(m.auGain, 50, 'and the gain since 1 July 2027');
});

test('EVT-I1-12: the handler books scalars; the reducer clears or pins the record itself', () => {
  const state = { people, co: scalar({ costBaseByCountry: { AU: 200 } }),
    house: { kind: 'real-property', country: 'AU', value: 900, ownershipType: 'sole', ownerId: 'p1' } };
  assert.equal(isI1Property(state.house), false, 's104-160(3): Australian real property is taxable Australian property');
  const out = new AuCgtEventI1Handler().call({ data: { moveId: 'out', electors: [] }, state, date: new Date(ms('2030-03-14')) });
  assert.deepEqual(out.filter(a => a.type === AU_CGT_I1).map(a => [a.stateKey, a.auLongTermGain]), [['co', 100]]);
  const apply = out.find(a => a.type === 'AU_CGT_I1_APPLY');
  assert.deepEqual(apply.accounts, [{ stateKey: 'co', electors: [] }]);
  const cleared = new AuCgtI1ApplyReducer().reduce({ ...state }, apply);
  assert.equal(cleared.co.costBaseByCountry?.AU, undefined);
  const pinned = new AuCgtI1ApplyReducer().reduce({ ...state }, { ...apply, accounts: [{ stateKey: 'co', electors: ['p1'] }] });
  assert.equal(pinned.co.costBaseByCountry.AU, 200);
  assert.deepEqual(pinned.co.auElected, { p1: apply.ms });
});

test('EVT-I1-13: arrive, leave, return — the stake, the collectible and the US house step up at the return', () => quiet(() => {
  const { sim } = run([
    { id: 'in', date: '2027-07-01', country: 'AU' },
    { id: 'out', date: '2029-07-01', country: 'US' },
    { id: 'back', date: '2030-07-01', country: 'AU' },
  ], { startingResidency: 'US' });
  sim.stepTo(new Date('2030-06-01T00:00:00Z'));
  const keys = ['companyEquityAccount', 'collectibleAccount', 'usHouseProperty'];
  const booked = actionsOf(sim, AU_CGT_I1).map(a => a.stateKey);
  for (const k of keys) {
    assert.ok(booked.includes(k), `${k}: I1 booked`);
    assert.equal(sim.state[k].costBaseByCountry?.AU, undefined, `${k}: realised, so no AU base while away`);
  }
  sim.stepTo(new Date('2030-07-02T00:00:00Z'));
  for (const k of keys) {
    const a = sim.state[k];
    assert.ok(Math.abs(a.costBaseByCountry.AU - a.value) / a.value < 0.01, `${k}: stepped up to the return's value`);
    assert.equal(new Date(a.acquisitionDateByCountry.AU).toISOString().slice(0, 10), '2030-07-01',
      `${k}: the return is the AU acquisition`);
  }
}));

// ── phase 2c: the I1 tax into the US passive basket ─────────────────────────

test('EVT-I1-14: the ledger records what I1 booked, and withoutI1 takes exactly that out', () => {
  const state = { people, auPersonCapitalGainsYTD: { p1: 1000 }, auPersonDiscountableGainsYTD: { p1: 400 } };
  const book = withI1Ledger(bookAuCgtI1);
  const a1 = { type: AU_CGT_I1, personKey: 'p1', residency: 'AU', currency: 'AUD',
    auGain: 300, auShortTermGain: 100, auLongTermGain: 200, auDeferredGain: 50, auDeferredDiscountableGain: 50 };
  const next = book(book(state, a1), { ...a1, auGain: 0, auShortTermGain: -40, auLongTermGain: 0,
    auDeferredGain: undefined, auDeferredDiscountableGain: undefined });
  assert.deepEqual(next.auPersonI1YTD, { p1: { auPersonCapitalGainsYTD: 260, auPersonDiscountableGainsYTD: 200,
    auPersonDeferredCapitalGainsYTD: 50, auPersonDeferredDiscountableGainsYTD: 50 } }, 'two I1 rows, summed');
  const back = withoutI1(next);
  assert.equal(back.auPersonCapitalGainsYTD.p1, 1000, 'the year\'s other gains are left alone');
  assert.equal(back.auPersonDiscountableGainsYTD.p1, 400);
  assert.equal(back.auPersonDeferredCapitalGainsYTD.p1, 0);
  assert.equal(back.auPersonI1YTD, undefined);
  assert.equal(withoutI1(state), state, 'no ledger, no copy');
  assert.equal(book(state, { residency: 'US' }), state, 'a non-resident\'s I1 books nothing and ledgers nothing');
});

test('EVT-I1-15: the settle stages the I1 slice to passive and only the rest for apportioning', () => {
  const r = new AuTaxSettleApplyReducer();
  const fx = { fxRates: { AUD: 1 }, ftcCurrentPassive: 0 };
  const p = r._extraStatePatches(fx, { tax: 1000, i1Tax: 700, personTaxDetails: [] });
  assert.ok(Math.abs(p.ftcCurrentPassive + p.ftcCurrentForeignTax - (r._extraStatePatches(fx, { tax: 1000, personTaxDetails: [] }).ftcCurrentForeignTax)) < 1e-9,
    'the split moves tax between baskets; it creates none');
  assert.ok(p.ftcCurrentPassive > 0 && p.ftcCurrentForeignTax > 0);
  assert.ok(Math.abs(p.ftcCurrentPassive / (p.ftcCurrentPassive + p.ftcCurrentForeignTax) - 0.7) < 1e-9);
  const capped = r._extraStatePatches(fx, { tax: 500, i1Tax: 700, personTaxDetails: [] });
  assert.equal(capped.ftcCurrentForeignTax, 0, 'never more than the creditable tax');
  assert.equal(r._extraStatePatches(fx, { tax: 1000, personTaxDetails: [] }).ftcCurrentPassive, undefined,
    'a year without I1 does not write the passive field');
});

test('EVT-I1-16: end to end — the departure year\'s I1 tax banks in the passive pool, not general', () => quiet(() => {
  const out = run([{ id: 'out', date: '2028-03-15', country: 'US' }]);
  out.sim.stepTo(new Date('2028-07-02T00:00:00Z'));
  const settle = actionsOf(out.sim, 'AU_TAX_SETTLE_APPLY').find(a => a.day === '2028-06-30');
  assert.ok(settle.i1Tax > 0 && settle.i1Tax < settle.tax, `i1Tax ${settle.i1Tax} of ${settle.tax}`);
  assert.ok(out.sim.state.ftcCurrentPassive > 0, 'staged to passive');
  assert.deepEqual(out.sim.state.auPersonI1YTD, {}, 'the ledger closes with the year');

  const el = run([{ id: 'out', date: '2028-03-15', country: 'US', i1Electors: ['primary', 'spouse'] }]);
  el.sim.stepTo(new Date('2028-07-02T00:00:00Z'));
  assert.equal(el.sim.state.ftcCurrentPassive, 0, 'elected: no I1, nothing staged');
  const elSettle = actionsOf(el.sim, 'AU_TAX_SETTLE_APPLY').find(a => a.day === '2028-06-30');
  assert.equal(elSettle.i1Tax, undefined);
  // The slice is what I1 added to the year; the rest is close to the elected run's tax
  // (not equal: the election also changes what later sales in the year book against).
  assert.ok(Math.abs((settle.tax - settle.i1Tax) - elSettle.tax) / elSettle.tax < 0.25,
    `rest ${settle.tax - settle.i1Tax} vs elected ${elSettle.tax}`);
}));

// ── phase 2d: the worksheet ─────────────────────────────────────────────────

test('EVT-I1-17: the departure year\'s CGT worksheet has an I1 row per asset, categorised, and foots to the return', () => quiet(() => {
  const { sim } = run([
    { id: 'in', date: '2027-07-01', country: 'AU' },
    { id: 'out', date: '2030-03-15', country: 'US', i1Electors: ['spouse'] },
  ], { startingResidency: 'US' });
  sim.stepTo(new Date('2030-07-02T00:00:00Z'));
  const j = sim.journal.journal;
  const settle = j.find(e => e.action?.type === 'AU_TAX_SETTLE_APPLY' && new Date(e.date).toISOString().startsWith('2030-06-30'));
  const docs = new TaxDocumentRegistry().generate(settle, j);
  const ws = docs.find(d => d.personKey === 'primary' && /CGT Worksheet/.test(d.title));
  const text = (c) => (c && typeof c === 'object') ? (c.text ?? c.value) : c;
  const rows = ws.table.rows.map(r => (r.cells ?? r).map(text)).filter(r => /^CGT event I1/.test(r[0]));
  const byAsset = Object.fromEntries(rows.map(r => [r[0].replace('CGT event I1 — ', ''), r]));
  assert.equal(byAsset.usStockAccount[1], 'Other shares');
  assert.equal(byAsset.auStockAccount[1], 'Listed shares (ASX)');
  assert.equal(byAsset.companyEquityAccount[1], 'Other shares');
  assert.equal(byAsset.usHouseProperty[1], 'Other real estate');
  assert.ok(!('auHouseProperty' in byAsset), 's104-160(3): no row for Australian real estate');
  const house = byAsset.usHouseProperty;
  assert.equal(house[5] + house[6] + house[7], 0, 'a fully exempt main residence shows no gain, whatever the raw split');
  for (const r of rows) assert.equal(r[2], '14 Mar 2030', 'the last resident day');
  // The keyed cell carries the label as a prefix, so the modal keeps it in front of the
  // display name it swaps in for the description.
  const keyed = ws.table.rows.map(r => (r.cells ?? r)[0]).filter(c => c?.stateKey && c.prefix);
  assert.equal(keyed.length, rows.length);
  // #840 — a US retirement interest's row carries the caveat that no ruling settles it.
  const interestKeys = new Set(['iraAccount', 'rothAccount', 'k401Account']);
  assert.ok(keyed.every(c => c.prefix === (interestKeys.has(c.stateKey)
    ? 'CGT event I1 (US retirement account as a foreign-trust interest; not settled by any ruling) — '
    : 'CGT event I1 — ')), keyed.map(c => `${c.stateKey}: ${c.prefix}`).join('\n'));
  const interests = rows.filter(r => interestKeys.has(r[0].replace('CGT event I1 — ', '')));
  assert.ok(interests.length > 0, 'the departure reaches the primary\'s retirement accounts');
  for (const r of interests) assert.equal(r[1], 'Other CGT assets');
  // It foots: the worksheet's net is the capital gains the return assessed.
  const t = ws.table.totals.map(text);
  const pd = settle.action.data.personTaxDetails.find(p => p.personKey === 'primary').taxDetail;
  assert.ok(Math.abs((t[5] + t[6] - t[7]) - pd.inputs.capitalGains) < 1, `${t[5] + t[6] - t[7]} vs ${pd.inputs.capitalGains}`);
  // The spouse elected and owns half the house only: no I1 row on their worksheet.
  const spouse = docs.find(d => d.personKey === 'spouse' && /CGT Worksheet/.test(d.title));
  assert.ok(!spouse || !JSON.stringify(spouse).includes('CGT event I1'));
}));

// ── phase 3 (#836): s230-490 on Div 230 bonds ───────────────────────────────

/** A 10,000 USD TIPS lot bought at par when the rate was 1.5, maturing in 2035: Div 230. */
const tips = (over = {}) => ({ id: 't1', allocation: 'BOND', inflationLinked: true, marketValue: 10_500,
  faceValue: 10_000, costBasis: 10_000, purchaseDate: new Date(ms('2026-01-01')),
  maturityDate: new Date(ms('2035-01-01')), costBaseByCountry: { AU: 10_000 }, auFxBasisRate: 1.5,
  acquisitionDateByCountry: { AU: ms('2026-01-01') }, ...over });
const bondState = (holdings, { currency = 'USD' } = {}) => ({
  people: { primary: { residency: 'AU' } }, effectiveExchangeRates: { USD_AUD: 1.6 },
  acct: { type: 'brokerage', currency: { code: currency }, ownerId: 'primary', ownershipType: 'sole', holdings },
});

test('EVT-I1-18: leaving books s230-490 on a Div 230 bond at fair value, election or not', () => {
  const nominal = tips({ id: 'n1', inflationLinked: false });
  for (const electors of [[], ['primary']]) {
    const out = new AuCgtEventI1Handler().call({ data: { moveId: 'out', electors },
      state: bondState([tips(), nominal]), date: new Date(ms('2030-03-14')) });
    const d = out.filter(a => a.type === AU_DIV230_DEPARTURE);
    assert.equal(d.length, 1, `one per account (electors ${electors})`);
    // AUD: 10,500 × 1.6 − 10,000 × 1.5 = 1,800; in USD at spot, 10,500 − 10,000 × 1.5/1.6.
    assert.ok(Math.abs(d[0].auTraditionalGain - (10_500 - 10_000 * 1.5 / 1.6)) < 0.01, `${d[0].auTraditionalGain}`);
    assert.deepEqual(out.find(a => a.type === 'AU_CGT_I1_APPLY').div230Accounts, ['acct']);
  }
  const none = new AuCgtEventI1Handler().call({ data: { electors: [] },
    state: bondState([tips()], { currency: 'AUD' }), date: new Date(ms('2030-03-14')) });
  assert.equal(none.filter(a => a.type === AU_DIV230_DEPARTURE).length, 0,
    'an AUD account is outside the redemption scope, and outside s230-490(1)(c) as plainly');
});

test('EVT-I1-19: the Div 230 lot is reacquired (s230-490(2)(b)); a nominal bond is left alone', () => {
  const state = bondState([tips(), tips({ id: 'n1', inflationLinked: false })]);
  const next = new AuCgtI1ApplyReducer().reduce(state,
    { type: 'AU_CGT_I1_APPLY', ms: ms('2030-03-14'), accounts: [], div230Accounts: ['acct'] });
  const [t, n] = next.acct.holdings;
  assert.equal(t.costBaseByCountry?.AU, undefined, 'a return re-stamps it at that day\'s fair value');
  assert.equal(t.auFxBasisRate, undefined);
  assert.equal(n.costBaseByCountry.AU, 10_000, 'a nominal bond is not a Div 230 arrangement');
});

test('EVT-I1-20: booked as ordinary income to the owner, and ledgered for the passive basket', () => {
  const fn = new Map(new UsTaxModule2026().getReducerFns()).get(AU_DIV230_DEPARTURE);
  const state = bondState([]);
  const next = fn(state, { type: AU_DIV230_DEPARTURE, stateKey: 'acct', currency: 'USD', residency: 'AU',
    auTraditionalGain: 1125 });
  assert.equal(next.auPersonOrdinaryIncomeYTD.primary, 1800);
  assert.equal(next.auPersonI1YTD.primary.auPersonOrdinaryIncomeYTD, 1800);
  assert.equal(withoutI1(next).auPersonOrdinaryIncomeYTD.primary, 0);
  assert.equal(next.usSourceOrdinaryAudYTD, undefined, 'not in the Art. 22(2) removal set');
});

test('EVT-I1-21: end to end — an elector\'s TIPS still meets s230-490, and is stepped up again on return', () => quiet(() => {
  ServiceRegistry.resetAll();
  const services = ServiceRegistry.getInstance();
  const cfg = IntlRetirementScenario.buildDefaultConfig({}, '2026-01-01T00:00:00.000Z', '2032-01-01T00:00:00.000Z');
  delete cfg.parameters.moveDate;
  cfg.residencyMoves = [{ id: 'in', date: '2027-07-01', country: 'AU' },
    { id: 'out', date: '2029-03-15', country: 'US', i1Electors: ['primary'] },
    { id: 'back', date: '2031-07-01', country: 'AU' }];
  // The plan's dated Treasury, made a TIPS: Div 230 (more than 12 months to run).
  cfg.accounts.find(a => a.stateKey === 'usStockAccount').holdings.find(h => h.id === 'h-us-treasury').inflationLinked = true;
  const scenario = new BaseScenario({ context: services.simulationContext, initialState: cfg.initialState ?? {},
    simStart: new Date(cfg.simStart), simEnd: new Date(cfg.simEnd) });
  scenario.buildSim();
  new ScenarioLoader().load(cfg, services);
  const sim = scenario.sim;
  const lot = () => sim.state.usStockAccount.holdings.find(h => h.id === 'h-us-treasury');

  sim.stepTo(new Date('2029-03-16T00:00:00Z'));
  const d = actionsOf(sim, AU_DIV230_DEPARTURE);
  assert.equal(d.length, 1);
  assert.equal(d[0].day, '2029-03-14', 'the last resident day');
  assert.equal(d[0].stateKey, 'usStockAccount');
  assert.equal(lot().costBaseByCountry?.AU, undefined, 'reacquired; Australia measures nothing while away');
  assert.ok(sim.state.auPersonI1YTD.primary.auPersonOrdinaryIncomeYTD !== 0, 'ledgered for the passive basket');

  sim.stepTo(new Date('2029-07-02T00:00:00Z'));
  const settle = actionsOf(sim, 'AU_TAX_SETTLE_APPLY').find(a => a.day === '2029-06-30');
  assert.ok(settle.i1Tax > 0 && sim.state.ftcCurrentPassive > 0, 'its AU tax is staged to passive');

  sim.stepTo(new Date('2031-07-02T00:00:00Z'));
  const back = lot();
  assert.ok(Math.abs(back.costBaseByCountry.AU - back.marketValue) / back.marketValue < 0.01, 'the return\'s fair value');
  assert.equal(new Date(back.acquisitionDateByCountry.AU).toISOString().slice(0, 10), '2031-07-01');
}));

// ── phase 4 (#778): while away, and the return ──────────────────────────────

test('EVT-I1-22: the election ends on return — only the stamp goes; a record without one is untouched', () => {
  const elected = pinElected(lot({ id: 'a', acquisitionDateByCountry: { AU: ms('2024-01-01') }, auFxBasisRate: 1.5 }), ['p1'], 7);
  const ended = endAuElection(elected);
  assert.equal(ended.auElected, undefined);
  assert.deepEqual({ ...ended, auElected: elected.auElected }, elected, 'base, date and AUD rate kept (s855-45(1)(a))');
  const plain = lot({ id: 'b' });
  assert.equal(endAuElection(plain), plain, 'same reference: no journal churn');
});

test('EVT-I1-23: money reinvested while away opens its own vintage, not the elected one', () => {
  const v = (id, over) => ({ ...lot({ id, purchaseDate: new Date(ms('2028-02-01')) }), ...over });
  assert.equal(vintageLotId([v('reinvest-a-E-2028')], 'reinvest-a-E-2028'), 'reinvest-a-E-2028');
  const stamped = [v('reinvest-a-E-2028', { auElected: { p1: 1 } })];
  assert.equal(vintageLotId(stamped, 'reinvest-a-E-2028'), 'reinvest-a-E-2028-2');
  assert.equal(vintageLotId([...stamped, v('reinvest-a-E-2028-2', { auElected: { p1: 2 } })], 'reinvest-a-E-2028'),
    'reinvest-a-E-2028-3', 'a second elected departure in the year');
  // Through the credit path: the elected vintage keeps its pinned base and its money.
  const held = [pinElected(v('reinvest-acct-EQUITY-2028'), ['p1'], 1)];
  const out = distributeHoldingsCredit(held, 50, { stateKey: 'acct', year: 2028, purchaseMs: ms('2028-09-01') });
  const old = out.find(h => h.id === 'reinvest-acct-EQUITY-2028');
  assert.equal(old.marketValue, 150);
  assert.equal(old.costBaseByCountry.AU, 100);
  const fresh = out.find(h => h.id !== old.id);
  assert.ok(fresh && fresh.marketValue === 50 && fresh.auElected == null && fresh.costBaseByCountry == null,
    'the new money has no AU base, so the return steps it up');
});

test('EVT-I1-24: a sale while US-resident books no AU tax, elected (Art 13(6)) or not (s855-10)', () => {
  const fns = new Map(new UsTaxModule2026().getReducerFns());
  const state = { ...bondState([lot({ id: 'a', auElected: { primary: 1 } })]), usCapitalGainsYTD: 0,
    people: { primary: { residency: 'US' } } };
  const auKeys = (s) => Object.keys(s).filter(k => /^au|^foreignPassive|^usSource/.test(k)).sort();
  const sale = { stateKey: 'acct', currency: 'USD', residency: 'US', gain: 50, auGain: 50, auIndexedGain: 40,
    auDiscountableGain: 50, usLongTermGain: 50, auLongTermGain: 50, proceeds: 150, costBasis: 100,
    auDeferredGain: 20, auDeferredDiscountableGain: 20 };
  for (const type of ['STOCK_WITHDRAWAL_TAX', 'COLLECTIBLE_SALE_TAX', 'COMPANY_SALE_TAX', 'US_HOUSE_SALE_TAX']) {
    const next = fns.get(type)(state, { type, ...sale });
    assert.deepEqual(auKeys(next), auKeys(state), `${type}: nothing Australian booked`);
    assert.ok(Object.keys(next).some(k => /^us(?!Source)/.test(k) && next[k] !== state[k]),
      `${type}: the US taxes it as a resident's sale`);
  }
});

test('EVT-I1-25: an elector\'s round trip — elected lots keep their AU base, lots bought away step up', () => quiet(() => {
  const { sim } = run([
    { id: 'out', date: '2028-03-15', country: 'US', i1Electors: ['primary', 'spouse'] },
    { id: 'back', date: '2030-07-01', country: 'AU' },
  ]);
  // Every brokerage lot with a value, keyed `<account>/<lot id>`.
  const lots = () => new Map(Object.entries(sim.state).filter(([, v]) => v?.type === 'brokerage' && Array.isArray(v.holdings))
    .flatMap(([k, v]) => v.holdings.filter(h => h.marketValue > 0).map(h => [`${k}/${h.id}`, h])));
  const ratio = (h) => (h.costBaseByCountry?.AU ?? 0) / h.costBasis;

  sim.stepTo(new Date('2028-03-16T00:00:00Z'));
  const atDeparture = lots();
  const before = new Map([...atDeparture].filter(([, h]) => h.auElected != null)
    .map(([id, h]) => [id, { ratio: ratio(h), date: h.acquisitionDateByCountry?.AU, fx: h.auFxBasisRate }]));
  assert.ok(before.size > 0, 'the departure stamped lots');

  sim.stepTo(new Date('2030-06-30T00:00:00Z'));
  assert.equal(actionsOf(sim, AU_CGT_I1).length, 0, 'the election realised nothing');
  // A vintage lot is dated its fiscal year's start, so "bought away" is "not there at the departure".
  const away = [...lots()].filter(([id, h]) => !atDeparture.has(id) && h.allocation === 'EQUITY');
  assert.ok(away.length > 0, 'lots were bought while away');
  assert.ok(away.every(([, h]) => h.auElected == null && h.costBaseByCountry?.AU == null),
    'unstamped, with no AU base: new money never joins an elected vintage');

  sim.stepTo(new Date('2030-07-02T00:00:00Z'));
  const now = lots();
  let kept = 0;
  for (const [id, b] of before) {
    const h = now.get(id);
    if (!h) continue;   // sold while away
    kept++;
    assert.equal(h.auElected, undefined, `${id}: the election ended (s104-165(3)(b))`);
    assert.ok(Math.abs(ratio(h) - b.ratio) < 1e-6, `${id}: the original AU base, not the return's value`);
    assert.equal(h.acquisitionDateByCountry?.AU, b.date, `${id}: the original AU acquisition date`);
    assert.equal(h.auFxBasisRate, b.fx, `${id}: the original AUD rate`);
  }
  assert.ok(kept > 0);
  for (const [id] of away) {
    const h = now.get(id);
    if (!h) continue;
    assert.ok(Math.abs(h.costBaseByCountry.AU - h.marketValue) / h.marketValue < 0.01, `${id}: stepped up`);
    assert.equal(new Date(h.acquisitionDateByCountry.AU).toISOString().slice(0, 10), '2030-07-01');
  }
}));

test('EVT-I1-26: an elector\'s stake, collectible and US house keep their AU base on return', () => quiet(() => {
  const { sim } = run([
    { id: 'in', date: '2027-07-01', country: 'AU' },
    { id: 'out', date: '2029-07-01', country: 'US', i1Electors: ['primary', 'spouse'] },
    { id: 'back', date: '2030-07-01', country: 'AU' },
  ], { startingResidency: 'US' });
  const keys = ['companyEquityAccount', 'collectibleAccount', 'usHouseProperty'];
  sim.stepTo(new Date('2029-07-02T00:00:00Z'));
  const pinned = Object.fromEntries(keys.map(k => [k, sim.state[k].costBaseByCountry?.AU]));
  for (const k of keys) {
    assert.ok(sim.state[k].auElected != null, `${k}: stamped`);
    assert.ok(pinned[k] > 0, `${k}: base pinned`);
  }
  sim.stepTo(new Date('2030-07-02T00:00:00Z'));
  for (const k of keys) {
    const a = sim.state[k];
    assert.equal(a.auElected, undefined, `${k}: the election ended`);
    assert.equal(a.costBaseByCountry.AU, pinned[k], `${k}: not stepped up`);
    assert.equal(new Date(a.acquisitionDateByCountry.AU).toISOString().slice(0, 10), '2027-07-01',
      `${k}: still acquired at the first arrival`);
  }
}));

// ── #842: a nominal bond meets I1 ───────────────────────────────────────────

test('EVT-I1-22: a nominal bond books an I1 capital gain beside the Div 230 lot\'s s230-490 result', () => {
  const nominal = tips({ id: 'n1', inflationLinked: false });
  const out = new AuCgtEventI1Handler().call({ data: { moveId: 'out', electors: [] },
    state: bondState([tips(), nominal]), date: new Date(ms('2030-03-14')) });
  const i1 = out.filter(a => a.type === AU_CGT_I1);
  assert.equal(i1.length, 1, 'one I1 row for the account');
  // Only the nominal lot: 10,500 proceeds; its AU base 10,000 re-expressed at today's rate.
  assert.equal(i1[0].proceeds, 10_500);
  assert.ok(Math.abs(i1[0].costBasis - 10_000 * 1.5 / 1.6) < 0.01, `${i1[0].costBasis}`);
  assert.equal(out.filter(a => a.type === AU_DIV230_DEPARTURE).length, 1, 'the TIPS still meets s230-490');
});

test('EVT-I1-23: the nominal bond loses its AU acquisition, so a return steps it up', () => {
  const state = bondState([tips(), tips({ id: 'n1', inflationLinked: false })]);
  const next = new AuCgtI1ApplyReducer().reduce(state, { type: 'AU_CGT_I1_APPLY', ms: ms('2030-03-14'),
    accounts: [{ stateKey: 'acct', electors: [] }], div230Accounts: [] });
  const [t, n] = next.acct.holdings;
  assert.equal(n.costBaseByCountry?.AU, undefined, 'cleared by I1');
  assert.equal(n.acquisitionDateByCountry?.AU, undefined);
  assert.equal(t.costBaseByCountry.AU, 10_000, 'the Div 230 lot is s230-490\'s, not I1\'s');
});

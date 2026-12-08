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
 * evt-au-cgt-i1.test.mjs — design 143 phase 2a: CGT event I1 on leaving Australia
 * (s104-160) and the s104-165 election, for brokerage lots.
 */

import { test } from 'node:test';
import assert   from 'node:assert/strict';

import {
  AU_CGT_I1, AuCgtEventI1Handler, AuCgtI1ApplyReducer, bookAuCgtI1, clearAuAcquisition, pinElected,
  measureI1Account,
} from '../../src/finance/tax/au/au-cgt-event-i1.js';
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

test('EVT-I1-1: an account measures as a sale of every lot at market value; cash and bonds are left out', () => {
  const a = account([lot(), lot({ marketValue: 80, costBasis: 100 }),
    lot({ allocation: 'CASH', marketValue: 500, costBasis: 500 }), lot({ allocation: 'BOND', marketValue: 900, costBasis: 100 })]);
  const m = measureI1Account({ people }, a, ms('2028-03-14'));
  assert.equal(m.proceeds, 230);
  assert.equal(m.costBasis, 200);
  // Signed per lot: +50 and −20, both held over a year.
  assert.equal(m.auShortTermGain + m.auLongTermGain, 30);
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
    const lots = el.sim.state[key].holdings.filter(h => h.allocation === 'EQUITY' && h.marketValue > 0);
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
  // Equity: bonds are outside I1 until phase 3, so they keep their first arrival's base.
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

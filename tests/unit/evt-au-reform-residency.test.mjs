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
 * Design 143 phase 5 (#779) — the 2027 reform's residency tests per asset: s115-105 and
 * s112-155(1)(d), s114-25, and the s115-115 percentage, read from the owner's residency
 * spells.
 */

import { test } from 'node:test';
import assert   from 'node:assert/strict';

import {
  residencySpells, foreignMsIn, auResidencyTest, s115_115Fraction, auSpellsForDisposal,
  withoutDeemedSale, auScalarReform, scalarPost2027DiscountFields, S115_105_EPOCH_MS,
} from '../../src/finance/tax/au/au-residency-tests.js';
import { ownerPassesS112_155d } from '../../src/finance/tax/au/au-cgt-2027-property.js';
import { consumeHoldings }      from '../../src/finance/holdings/holdings-fifo.js';
import { measureI1Scalar }      from '../../src/finance/tax/au/au-cgt-event-i1.js';
import { AuTaxModule2027 }      from '../../src/finance/tax/au/au-tax-module-2027.js';
import { ScenarioLoader }         from '../../src/scenarios/scenario-loader.js';
import { BaseScenario }           from '../../src/scenarios/base-scenario.js';
import { ServiceRegistry }        from '../../src/services/service-registry.js';
import { IntlRetirementScenario } from '../../src/scenarios/intl-retirement-scenario.js';

const quiet = (fn) => { const w = console.warn; console.warn = () => {}; try { return fn(); } finally { console.warn = w; } };
const ms  = (iso) => Date.parse(`${iso}T00:00:00Z`);
const DAY = 86_400_000;

/** Resident from before the run, abroad from `out` to `back`. */
const roundTrip = (out, back) => [{ fromMs: null, country: 'AU' }, { fromMs: ms(out), country: 'US' }, { fromMs: ms(back), country: 'AU' }];

// ── the tests themselves ────────────────────────────────────────────────────

test('RT-1: spells come from the history, else from residencySinceMs as design 132 read it', () => {
  const h = roundTrip('2029-01-01', '2031-01-01');
  assert.equal(residencySpells({ residency: 'AU', residencyHistory: h }), h);
  assert.deepEqual(residencySpells({ residency: 'AU' }), [{ fromMs: null, country: 'AU' }]);
  assert.deepEqual(residencySpells({ residency: 'AU', residencySinceMs: ms('2030-01-01') }),
    [{ fromMs: null, country: null }, { fromMs: ms('2030-01-01'), country: 'AU' }]);
  assert.equal(foreignMsIn(h, ms('2028-01-01'), ms('2032-01-01')), ms('2031-01-01') - ms('2029-01-01'));
  assert.equal(foreignMsIn(h, ms('2031-06-01'), ms('2032-01-01')), 0);
});

test('RT-2: s115-105 applies only for a foreign day after 8 May 2012 in the testing period', () => {
  const h = roundTrip('2029-01-01', '2031-01-01');
  assert.equal(auResidencyTest([{ fromMs: null, country: 'AU' }], ms('2020-01-01'), ms('2033-01-01')), null, 'never abroad');
  assert.equal(auResidencyTest(h, ms('2031-06-01'), ms('2033-01-01')), null, 'bought after the return');
  assert.equal(auResidencyTest(h, ms('2020-01-01'), ms('2028-12-31')), null, 'sold before leaving');
  const early = [{ fromMs: null, country: 'US' }, { fromMs: ms('2010-01-01'), country: 'AU' }];
  assert.equal(auResidencyTest(early, ms('2005-01-01'), ms('2033-01-01')), null, 'abroad only before 9 May 2012');
});

test('RT-3: Case A after a stay abroad from 2027; Case B when the stay ended before it', () => {
  const a = auResidencyTest(roundTrip('2029-01-01', '2031-01-01'), ms('2020-01-01'), ms('2033-01-01'));
  assert.equal(a.caseA, true, 's114-25: a foreign day after 1 July 2027');
  const testing = ms('2033-01-01') - ms('2020-01-01');
  const foreign = ms('2031-01-01') - ms('2029-01-01');
  assert.ok(Math.abs(a.fraction - 0.5 * (testing - foreign) / testing) < 1e-12, 's115-115(2)');
  const b = auResidencyTest(roundTrip('2016-01-01', '2018-01-01'), ms('2014-01-01'), ms('2033-01-01'));
  assert.equal(b.caseA, false, 'Case B: abroad, but not after 1 July 2027');
});

test('RT-4: s115-115(3) — days before 9 May 2012 count as resident; an unknown acquisition starts there', () => {
  const h = roundTrip('2029-01-01', '2031-01-01');
  const f = s115_115Fraction(h, ms('2000-01-01'), ms('2033-01-01'));
  const testing = ms('2033-01-01') - ms('2000-01-01');
  assert.ok(Math.abs(f - 0.5 * (testing - (ms('2031-01-01') - ms('2029-01-01'))) / testing) < 1e-12);
  assert.ok(Math.abs(s115_115Fraction(h, null, ms('2033-01-01'))
    - s115_115Fraction(h, S115_105_EPOCH_MS, ms('2033-01-01'))) < 1e-12);
});

test('RT-5: the dwelling test (s112-155(1)(d)) gives design 132\'s answer without history, and sees a return', () => {
  const since = (iso) => ({ residency: 'AU', residencySinceMs: ms(iso) });
  assert.equal(ownerPassesS112_155d({ residency: 'AU' }, ms('2015-01-01')), true);
  assert.equal(ownerPassesS112_155d(since('2016-01-01'), ms('2015-01-01')), false);
  assert.equal(ownerPassesS112_155d(since('2016-01-01'), ms('2017-01-01')), true);
  assert.equal(ownerPassesS112_155d(since('2011-01-01'), null), true, 'resident since before 9 May 2012');
  assert.equal(ownerPassesS112_155d(since('2013-01-01'), null), false);
  // A stay abroad and a return: residencySinceMs alone (the return) would have read it too,
  // but only the history knows the owner was resident in between.
  const back = { residency: 'AU', residencyHistory: roundTrip('2029-01-01', '2031-01-01') };
  assert.equal(ownerPassesS112_155d(back, ms('2020-01-01')), false);
  assert.equal(ownerPassesS112_155d(back, ms('2031-02-01')), true);
});

test('RT-6: the disposal reads the primary person\'s spells, only when resident and once abroad', () => {
  const h = roundTrip('2029-01-01', '2031-01-01');
  assert.equal(auSpellsForDisposal({ people: { p: { residency: 'AU' } } }), null);
  assert.equal(auSpellsForDisposal({ people: { p: { residency: 'US', residencyHistory: h } } }), null,
    'a non-resident\'s disposal books nothing Australian, so nothing changes');
  assert.equal(auSpellsForDisposal({ people: { p: { residency: 'AU', residencyHistory: h } } }), h);
});

// ── a lot ───────────────────────────────────────────────────────────────────

/** A lot bought in 2020 for 100, deemed sold at 150 on 30 June 2027, now worth 200. */
const stamped = () => ({ id: 'l', allocation: 'EQUITY', marketValue: 200, costBasis: 100,
  purchaseDate: new Date(ms('2020-01-01')), acquisitionPriceLevel: 1.0,
  costBaseByCountry: { AU: 150, AU_PRE2027: 100 } });
const sell = (spells, lot = stamped()) => consumeHoldings([lot], 200, {
  indexation: { level: 1.2, asOfMs: ms('2033-01-01'), country: 'AU', cpiRate: 0, auSpells: spells },
  terms: { asOfMs: ms('2033-01-01'), countries: ['US', 'AU'] } });

test('RT-7: a lot whose owner never left is measured exactly as before', () => {
  const before = sell(null);
  assert.equal(before.realizedBasisByCountry.AU, 150);
  assert.equal(before.realizedIndexedBasisByCountry.AU, 180, 'indexed from July 2027');
  assert.deepEqual(before.deferredGainByCountry.AU, { gain: 50, discountable: 50 });
  assert.deepEqual(sell([{ fromMs: null, country: 'AU' }]), before);
});

test('RT-8: Case A — the deemed sale undone, no indexation, the s115-115 discount on the whole gain', () => {
  const spells = roundTrip('2029-01-01', '2031-01-01');
  const r = sell(spells);
  assert.equal(r.realizedBasisByCountry.AU, 100, 's112-155(1)(d): the pre-2027 base');
  assert.equal(r.realizedIndexedBasisByCountry.AU, 100, 's114-25: not indexed');
  assert.equal(r.deferredGainByCountry, undefined, 'no deferred gain: there was no deemed sale');
  const f = auResidencyTest(spells, ms('2020-01-01'), ms('2033-01-01')).fraction;
  assert.deepEqual(r.post2027DiscountByCountry.AU, { base: 100, allowance: +(100 * f).toFixed(2) });
  assert.equal(r.realizedGainByCountryAndTerm.AU.long, 100, 'the term split measures from the same base');
  assert.equal(r.newHoldings.length, 0);
});

test('RT-9: Case B — the deemed sale undone and nothing indexed, but no discount', () => {
  // Bought in 2014, abroad 2016–2018: a foreign day after 8 May 2012, none after 1 July 2027.
  const r = sell(roundTrip('2016-01-01', '2018-01-01'), { ...stamped(), purchaseDate: new Date(ms('2014-01-01')) });
  assert.equal(r.realizedBasisByCountry.AU, 100);
  assert.equal(r.realizedIndexedBasisByCountry.AU, 100, 's960-275(1B): no factor for pre-2027 cost');
  assert.equal(r.post2027DiscountByCountry, undefined);
  assert.equal(r.deferredGainByCountry, undefined);
});

test('RT-10: a partial sale keeps the real lot for the remainder, deemed sale and all', () => {
  const r = consumeHoldings([stamped()], 50, {
    indexation: { level: 1.2, asOfMs: ms('2033-01-01'), country: 'AU', auSpells: roundTrip('2029-01-01', '2031-01-01') } });
  assert.deepEqual(r.newHoldings[0].costBaseByCountry, { AU: 112.5, AU_PRE2027: 75 });
  assert.equal(r.realizedBasisByCountry.AU, 25);
  assert.equal(withoutDeemedSale(stamped()).costBaseByCountry.AU, 100);
});

test('RT-11: a lot bought after the return, or a nominal bond, is never reached', () => {
  const spells = roundTrip('2029-01-01', '2031-01-01');
  const fresh = { id: 'f', allocation: 'EQUITY', marketValue: 200, costBasis: 100, acquisitionPriceLevel: 1.0,
    purchaseDate: new Date(ms('2031-06-01')) };
  assert.deepEqual(sell(spells, fresh), sell(null, fresh));
});

// ── scalars ─────────────────────────────────────────────────────────────────

test('RT-12: a stake measures from its pre-2027 base, unindexed, with Case A\'s discount', () => {
  const people = { p: { id: 'p', residency: 'AU', residencyHistory: roundTrip('2029-01-01', '2031-01-01') } };
  const state = { people, cpiAccumulator: { AU: 1.2 } };
  const stake = { kind: 'company', country: 'US', currency: 'AUD', value: 300, costBasis: 100, ownerId: 'p',
    ownershipType: 'sole', acquisitionPriceLevel: 1.0, acquisitionDateByCountry: { AU: ms('2020-01-01') },
    costBaseByCountry: { AU: 200, AU_PRE2027: 100 } };
  const reform = auScalarReform(state, stake, ms('2033-01-01'));
  assert.equal(reform.caseA, true);
  assert.equal(reform.asset.costBaseByCountry.AU, 100);
  const m = measureI1Scalar(state, stake, ms('2033-01-01'));
  assert.equal(m.costBasis, 100);
  assert.equal(m.auIndexedGain, m.auGain, 'not indexed');
  assert.equal(m.auDeferredGain, undefined);
  assert.equal(m.auPost2027DiscountBase, 200);
  assert.equal(m.auPost2027DiscountAllowance, +(200 * reform.fraction).toFixed(2));
  assert.deepEqual(scalarPost2027DiscountFields({ ...reform, acqMs: ms('2032-06-01') }, 200, ms('2033-01-01')), {},
    'held under 12 months: not a discount gain');
  assert.equal(auScalarReform({ ...state, people: { p: { residency: 'AU' } } }, stake, ms('2033-01-01')), null);
});

test('RT-13: the 2027 module books Case A to the owner, in AUD', () => {
  const fns = new AuTaxModule2027().getReducerFns();
  const state = { people: { p: { id: 'p', residency: 'AU' }, q: { id: 'q', residency: 'AU' } }, effectiveExchangeRates: { USD_AUD: 1.5 },
    acct: { type: 'brokerage', ownershipType: 'sole', ownerId: 'q' } };
  const next = fns.get('STOCK_WITHDRAWAL_TAX')(state, { type: 'STOCK_WITHDRAWAL_TAX', currency: 'USD', residency: 'AU',
    stateKey: 'acct', gain: 100, auGain: 100, auIndexedGain: 100, auLongTermGain: 100,
    auPost2027DiscountBase: 100, auPost2027DiscountAllowance: 40 });
  assert.deepEqual(next.auPersonPost2027DiscountBaseYTD, { q: 150 });
  assert.deepEqual(next.auPersonPost2027DiscountAllowanceYTD, { q: 60 });
  const plain = fns.get('STOCK_WITHDRAWAL_TAX')(state, { type: 'STOCK_WITHDRAWAL_TAX', currency: 'USD', residency: 'AU',
    stateKey: 'acct', gain: 100, auGain: 100, auIndexedGain: 90, auLongTermGain: 100 });
  assert.equal(plain.auPersonPost2027DiscountBaseYTD, undefined, 'no field, no bucket');
});

// ── end to end ──────────────────────────────────────────────────────────────

function run(rows) {
  ServiceRegistry.resetAll();
  const services = ServiceRegistry.getInstance();
  const cfg = IntlRetirementScenario.buildDefaultConfig({}, '2026-01-01T00:00:00.000Z', '2034-01-01T00:00:00.000Z');
  delete cfg.parameters.moveDate;
  Object.assign(cfg.parameters, { startingResidency: 'AU' });
  cfg.residencyMoves = rows;
  const scenario = new BaseScenario({ context: services.simulationContext, initialState: cfg.initialState ?? {},
    simStart: new Date(cfg.simStart), simEnd: new Date(cfg.simEnd) });
  scenario.buildSim();
  new ScenarioLoader().load(cfg, services);
  scenario.sim.stepTo(new Date(cfg.simEnd));
  return scenario.sim;
}
const companySale = (sim) => {
  const e = sim.journal.journal.find(x => x.action?.type === 'COMPANY_SALE_TAX');
  return { day: new Date(e.date).toISOString().slice(0, 10), ...(e.action.data ?? e.action) };
};

test('RT-14: end to end — an elected stake sold after the return takes Case A; a realised one does not', () => quiet(() => {
  const moves = (electors) => [
    { id: 'out', date: '2028-03-15', country: 'US', ...(electors ? { i1Electors: electors } : {}) },
    { id: 'back', date: '2030-07-01', country: 'AU' }];
  const el = companySale(run(moves(['primary', 'spouse'])));
  assert.ok(el.day > '2030-07-01' && el.residency === 'AU');
  assert.equal(el.auIndexedGain, el.auGain, 's114-25: no indexation');
  assert.equal(el.auDeferredGain, undefined, 's112-155(1)(d): the deemed sale is undone');
  assert.equal(el.auPost2027DiscountBase, +el.auGain.toFixed(2));
  const pct = el.auPost2027DiscountAllowance / el.auPost2027DiscountBase;
  assert.ok(pct > 0.4 && pct < 0.5, `the s115-115 percentage, ${pct}`);

  const re = companySale(run(moves(null)));
  assert.equal(re.auPost2027DiscountBase, undefined, 'stepped up on return: acquired then, never abroad since');
  assert.ok(re.auIndexedGain < re.auGain, 'and indexed');
}));

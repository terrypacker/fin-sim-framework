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
 * Design 143 §10 (#840) — a US IRA, 401(k) or Roth as an AU CGT asset at CGT event I1:
 * the member's interest in a foreign trust, with an account-level AU cost base that moves
 * only with money crossing the account boundary.
 */
import { test } from 'node:test';
import assert   from 'node:assert/strict';
import {
  AU_INTEREST, RETIREMENT_INTEREST_KIND, applyFlow, newAuInterest, stepUpAuInterest,
  currentAuInterest, auInterestFlow, auInterestCarry, paidIn, i1ReachesRetirementAccounts,
} from '../../src/finance/tax/au/au-retirement-interest.js';
import { AU_CGT_I1, AuCgtEventI1Handler, AuCgtI1ApplyReducer } from '../../src/finance/tax/au/au-cgt-event-i1.js';
import { seedAuInterests, AuCgtDeemedSale2027Reducer } from '../../src/finance/tax/au/au-cgt-deemed-sale-2027.js';
import { AU_DEEMED_SALE_MS } from '../../src/finance/tax/au/au-cgt-2027-constants.js';
import { AccountService }   from '../../src/finance/services/account-service.js';
import { ScenarioLoader }   from '../../src/scenarios/scenario-loader.js';
import { BaseScenario }     from '../../src/scenarios/base-scenario.js';
import { ServiceRegistry }  from '../../src/services/service-registry.js';
import { IntlRetirementScenario } from '../../src/scenarios/intl-retirement-scenario.js';

const quiet = (fn) => { const w = console.warn; console.warn = () => {}; try { return fn(); } finally { console.warn = w; } };
const ms = (iso) => Date.parse(`${iso}T00:00:00Z`);

const ira = (over = {}) => ({
  type: 'ira', currency: 'USD', name: 'IRA', balance: 1000, contributionBasis: 600, earningsBasis: 400,
  ownershipType: 'sole', ownerId: 'p1', ...over,
});
const people = (residency = 'AU') => ({ p1: { id: 'p1', residency } });
const rec = (over = {}) => ({ ...newAuInterest(ira(), { cost: 800, asOfMs: ms('2026-07-01'), priceLevel: 1, auFxRate: 1.5 }), ...over });

// ── the record ──────────────────────────────────────────────────────────────

test('RI-1: money out scales every base by the balance ratio; trades inside do not touch it', () => {
  const r = rec({ costBaseByCountry: { AU: 800, AU_PRE2027: 600 } });
  const out = applyFlow(r, 1000, 750);
  assert.deepEqual(out.costBaseByCountry, { AU: 600, AU_PRE2027: 450 }, 'a quarter of the interest goes');
  assert.equal(out.auFxBasisRate, 1.5, 'the rate of what is left is unchanged');
  assert.equal(applyFlow(r, 1000, 1000), r, 'no money moved, no change');
});

test('RI-2: money in is a further acquisition at cost; the deferred gain is unchanged, rate and level blend', () => {
  const r = rec({ costBaseByCountry: { AU: 800, AU_PRE2027: 600 } });
  const out = applyFlow(r, 1000, 1200, { auFxRate: 1.6, priceLevel: 1.2 });
  assert.equal(out.costBaseByCountry.AU, 1000);
  assert.equal(out.costBaseByCountry.AU - out.costBaseByCountry.AU_PRE2027, 200, 's112-160 gain fixed at the deemed sale');
  assert.ok(Math.abs(out.auFxBasisRate - (1.5 * 800 + 1.6 * 200) / 1000) < 1e-12);
  assert.ok(Math.abs(out.acquisitionPriceLevel - (1 * 800 + 1.2 * 200) / 1000) < 1e-12);
});

test('RI-3: s855-45 — arrival stamps the interest at the balance; an elected record is kept', () => {
  const a = ira();
  stepUpAuInterest(a, { asOfMs: 5, priceLevel: 1.1, auFxRate: 1.4 });
  assert.deepEqual(a[AU_INTEREST], { kind: RETIREMENT_INTEREST_KIND, currency: 'USD',
    costBaseByCountry: { AU: 1000 }, acquisitionDateByCountry: { AU: 5 }, acquisitionPriceLevel: 1.1, auFxBasisRate: 1.4 });
  const pinned = { ...rec(), auElected: { p1: 1 } };
  const b = ira({ [AU_INTEREST]: pinned });
  stepUpAuInterest(b, { asOfMs: 9, priceLevel: 2, auFxRate: 2 });
  assert.equal(b[AU_INTEREST], pinned, 's855-45(1)(a): taxable Australian property is not stepped up');
  const brokerage = { type: 'brokerage', balance: 10 };
  stepUpAuInterest(brokerage, { asOfMs: 1 });
  assert.equal(brokerage[AU_INTEREST], undefined, 'a brokerage is measured lot by lot');
});

test('RI-4: a plan that starts AU-resident seeds the record at the amounts paid in; a US resident gets none', () => {
  const a = ira({ rolloverContribBasis: 50, rolloverEarningsBasis: 25 });
  assert.equal(paidIn(a), 675);
  const seeded = currentAuInterest({ people: people('AU'), acct: a }, 'acct', a);
  assert.equal(seeded.costBaseByCountry.AU, 675);
  assert.equal(seeded.acquisitionDateByCountry, undefined, 'unknown age: long-held, as a seed lot is');
  assert.equal(currentAuInterest({ people: people('US'), acct: a }, 'acct', a), null);
  assert.deepEqual(Object.keys(seedAuInterests({ people: people('AU'), acct: a, other: { type: 'brokerage' } })), ['acct']);
  assert.deepEqual(seedAuInterests({ people: people('AU'), acct: ira({ [AU_INTEREST]: rec() }) }), {}, 'never re-seeded');
  assert.deepEqual(seedAuInterests({ people: people('AU'), acct: ira({ [AU_INTEREST]: null }) }), {}, 'nor once I1 settled it');
});

test('RI-5: the generic path (AccountService.transaction) moves the record as a reducer flow does', () => {
  const a = ira({ [AU_INTEREST]: rec() });
  new AccountService().transaction(a, -500, null);
  assert.equal(a.balance, 500);
  assert.equal(a[AU_INTEREST].costBaseByCountry.AU, 400);
  const b = ira({ [AU_INTEREST]: rec() });
  const patch = auInterestFlow({ people: people('AU'), b, effectiveExchangeRates: { USD_AUD: 1.5 } }, 'b', b, 500);
  assert.equal(patch[AU_INTEREST].costBaseByCountry.AU, 400);
  assert.deepEqual(auInterestFlow({ people: people('US') }, 'c', ira(), 0), {}, 'nothing to move for a US resident');
});

test('RI-6: a 401(k) → IRA rollover carries the moved share of the base, not a step-up', () => {
  const k = ira({ type: '401k', balance: 1000, [AU_INTEREST]: rec({ costBaseByCountry: { AU: 400 } }) });
  const i = ira({ balance: 200, [AU_INTEREST]: rec({ costBaseByCountry: { AU: 200 } }) });
  const { src, dst } = auInterestCarry({ people: people('AU'), k, i }, 'k', k, 'i', i, 500);
  assert.equal(src[AU_INTEREST].costBaseByCountry.AU, 200);
  assert.equal(dst[AU_INTEREST].costBaseByCountry.AU, 400, '200 + half of 400');
});

// ── the event ───────────────────────────────────────────────────────────────

test('RI-7: I1 books the interest as a scalar: balance less the base, as a retirement-interest row', () => {
  const state = { people: people('AU'), effectiveExchangeRates: { USD_AUD: 1.5 },
    acct: ira({ [AU_INTEREST]: rec() }) };
  const out = new AuCgtEventI1Handler().call({ data: { moveId: 'out', electors: [] }, state, date: new Date(ms('2028-03-14')) });
  const i1 = out.filter(a => a.type === AU_CGT_I1);
  assert.equal(i1.length, 1);
  assert.equal(i1[0].assetKind, RETIREMENT_INTEREST_KIND);
  assert.equal(i1[0].currency, 'USD');
  assert.equal(i1[0].proceeds, 1000);
  assert.equal(i1[0].costBasis, 800, 'stamped at the spot rate, so no FX re-expression');
  assert.equal(i1[0].auLongTermGain, 200, 'held over 12 months from the arrival');
  assert.deepEqual(out.find(a => a.type === 'AU_CGT_I1_APPLY').accounts, [{ stateKey: 'acct', electors: [], interest: true }]);
});

test('RI-8: auI1RetirementAccounts off books nothing, and the departure still clears the record', () => {
  const state = { people: people('AU'), auI1RetirementAccounts: false, acct: ira({ [AU_INTEREST]: rec() }) };
  assert.equal(i1ReachesRetirementAccounts(state), false);
  const out = new AuCgtEventI1Handler().call({ data: { electors: [] }, state, date: new Date(ms('2028-03-14')) });
  assert.equal(out.filter(a => a.type === AU_CGT_I1).length, 0);
  const apply = out.find(a => a.type === 'AU_CGT_I1_APPLY');
  const r = new AuCgtI1ApplyReducer().reduce(structuredClone(state), apply);
  assert.equal(r.acct[AU_INTEREST], null, 'settled, so a return steps it up afresh');
});

test('RI-9: an elector\'s interest is pinned and stamped; a seeded one travels with the restamp', () => {
  const state = { people: people('AU'), acct: ira() };
  const out = new AuCgtEventI1Handler().call({ data: { electors: ['p1'] }, state, date: new Date(ms('2028-03-14')) });
  assert.equal(out.filter(a => a.type === AU_CGT_I1).length, 0);
  const apply = out.find(a => a.type === 'AU_CGT_I1_APPLY');
  const r = new AuCgtI1ApplyReducer().reduce(structuredClone(state), apply);
  assert.equal(r.acct[AU_INTEREST].costBaseByCountry.AU, 600, 'the seed: paid in');
  assert.ok(r.acct[AU_INTEREST].auElected.p1 > 0);
});

test('RI-10: s112-155 stamps the interest on 1 July 2027 like any scalar', () => {
  const state = { people: people('AU'), cpiAccumulator: { AU: 1.1 }, acct: ira({ [AU_INTEREST]: rec() }) };
  const r = new AuCgtDeemedSale2027Reducer().reduce(state, { type: 'AU_PERIOD_ADVANCE', period: { startMs: AU_DEEMED_SALE_MS } });
  assert.deepEqual(r.acct[AU_INTEREST].costBaseByCountry, { AU: 1000, AU_PRE2027: 800 });
  assert.equal(r.acct[AU_INTEREST].acquisitionPriceLevel, 1.1);
  assert.equal(r.acct[AU_INTEREST].value, undefined, 'the record holds no value; the balance is the value');
});

// ── end to end ──────────────────────────────────────────────────────────────

function run(rows, params = {}) {
  ServiceRegistry.resetAll();
  const services = ServiceRegistry.getInstance();
  const cfg = IntlRetirementScenario.buildDefaultConfig({},
    '2026-01-01T00:00:00.000Z', '2031-01-01T00:00:00.000Z');
  delete cfg.parameters.moveDate;
  Object.assign(cfg.parameters, params);
  cfg.residencyMoves = rows;
  const scenario = new BaseScenario({
    context: services.simulationContext, initialState: cfg.initialState ?? {},
    simStart: new Date(cfg.simStart), simEnd: new Date(cfg.simEnd),
  });
  scenario.buildSim();
  new ScenarioLoader().load(cfg, services);
  return { cfg, sim: scenario.sim };
}

const i1Rows = (sim) => sim.journal.journal.filter(e => e.action?.type === AU_CGT_I1)
  .map(e => e.action.data ?? e.action);
const settleTax = (sim, day) => sim.journal.journal.find(e => e.action?.type === 'AU_TAX_SETTLE_APPLY'
  && new Date(e.date).toISOString().startsWith(day))?.action;

test('RI-11: a round trip US → AU → US books I1 on the retirement interests, and the lever takes it away', () => quiet(() => {
  const rows = [{ id: 'in', date: '2026-07-01', country: 'AU' }, { id: 'out', date: '2029-07-01', country: 'US' }];
  const on = run(rows, { startingResidency: 'US' });
  on.sim.stepTo(new Date('2026-07-02T00:00:00Z'));
  const stamped = Object.entries(on.sim.state).filter(([, a]) => a?.[AU_INTEREST] != null);
  assert.ok(stamped.length > 0, 'the arrival stamped at least one retirement interest');
  for (const [, a] of stamped) assert.equal(a[AU_INTEREST].acquisitionDateByCountry.AU, ms('2026-07-01'));
  on.sim.stepTo(new Date(on.cfg.simEnd));
  const booked = i1Rows(on.sim).filter(a => a.assetKind === RETIREMENT_INTEREST_KIND);
  assert.ok(booked.length > 0, 'I1 reached them');
  for (const [key] of stamped) assert.equal(on.sim.state[key][AU_INTEREST], null, `${key}: settled by I1, never re-seeded`);

  const off = run(rows, { startingResidency: 'US', auI1RetirementAccounts: false });
  off.sim.stepTo(new Date(off.cfg.simEnd));
  assert.equal(i1Rows(off.sim).filter(a => a.assetKind === RETIREMENT_INTEREST_KIND).length, 0);
  // The effect, not the field: the departure year's AU tax moves with the lever.
  const t = (sim) => settleTax(sim, '2029-06-30')?.tax ?? settleTax(sim, '2029-06-30')?.data?.tax;
  assert.notEqual(t(on.sim), t(off.sim), 'the lever changes the departure year\'s AU tax');
}));

test('RI-12: a plan that starts AU-resident seeds the interests at the first AU year turn', () => quiet(() => {
  const { sim } = run([], { startingResidency: 'AU' });
  sim.stepTo(new Date('2026-07-02T00:00:00Z'));
  const seeded = Object.values(sim.state).filter(a => a?.[AU_INTEREST] != null);
  assert.ok(seeded.length > 0);
  for (const a of seeded) assert.equal(a[AU_INTEREST].acquisitionDateByCountry, undefined);
}));

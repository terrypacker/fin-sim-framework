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
 * #788 (design 143 Q7) — a run that starts after 1 July 2027. The deemed sale happened in
 * law but the run never saw the date, so on its first day the stamp is applied at the
 * 30 June 2027 value: the author's (a security's price × units, or an asset's value), else
 * interpolated from the cost at acquisition to the value at the start, else (undated) the
 * start value. The July 2027 CPI level is the start level deflated at the run's CPI rate.
 *
 * Run with: node --test tests/unit/au-cgt-deemed-sale-late.test.mjs
 */

import { test } from 'node:test';
import assert   from 'node:assert/strict';

import { AuCgtDeemedSale2027Reducer, AU_DEEMED_SALE_LATE, AU_PRE2027_KEY,
         lateJune2027Value, lateJune2027PriceLevel } from '../../src/finance/tax/au/au-cgt-deemed-sale-2027.js';
import { AU_TAX } from '../../src/scenarios/toolsets/au-tax-toolset.js';
import { ScenarioSerializer } from '../../src/scenarios/scenario-serializer.js';
import { makeSecurity } from '../../src/finance/holdings/security.js';
import { ScenarioLoader }         from '../../src/scenarios/scenario-loader.js';
import { BaseScenario }           from '../../src/scenarios/base-scenario.js';
import { ServiceRegistry }        from '../../src/services/service-registry.js';
import { IntlRetirementScenario } from '../../src/scenarios/intl-retirement-scenario.js';

const ms = (iso) => Date.parse(iso);
const close = (a, b, msg, tol = 0.02) => assert.ok(Math.abs((a ?? 0) - b) < tol, `${msg}: got ${a}, want ${b}`);
const START = ms('2029-07-01');

test('LS-1: the 30 June 2027 value — authored, interpolated, or the start value', () => {
  assert.deepEqual(lateJune2027Value({ authored: 160_000, cost: 100_000, value: 180_000, acqMs: ms('2020-01-01'), startMs: START }),
    { value: 160_000, source: 'authored' });
  // Constant growth from 100k (2020-01-01) to 180k (2029-07-01), read at 2027-07-01.
  const t = (ms('2027-07-01') - ms('2020-01-01')) / (START - ms('2020-01-01'));
  const v = lateJune2027Value({ cost: 100_000, value: 180_000, acqMs: ms('2020-01-01'), startMs: START });
  assert.equal(v.source, 'interpolated');
  close(v.value, 100_000 * 1.8 ** t, 'geometric');
  close(lateJune2027Value({ cost: 0, value: 100, acqMs: ms('2020-01-01'), startMs: START }).value, 100 * t, 'linear from a zero cost');
  assert.deepEqual(lateJune2027Value({ cost: 1, value: 500, acqMs: null, startMs: START }), { value: 500, source: 'start-value' });
  assert.equal(lateJune2027Value({ authored: '', cost: 100, value: 200, acqMs: ms('2020-01-01'), startMs: START }).source,
    'interpolated', 'a blank field is not a value');
});

test('LS-2: the July 2027 CPI level is the start level deflated at the run\'s rate', () => {
  close(lateJune2027PriceLevel({ cpiAccumulator: { AU: 1 }, cpiRates: { AU: 0.03 } }, ms('2029-07-01')),
    1 / 1.03 ** ((ms('2029-07-01') - ms('2027-07-01')) / (365 * 86_400_000)), 'two years back (2028 is a leap year)', 1e-9);
});

const world = () => ({
  people: { primary: { id: 'p1', residency: 'AU' } },
  cpiAccumulator: { AU: 1 }, cpiRates: { AU: 0.03 },
  securities: { VAS: { id: 'VAS', auPriceJune2027: 95 } },
  broker: { type: 'brokerage', ownershipType: 'sole', ownerId: 'p1', holdings: [
    { id: 'a', securityId: 'VAS', units: 1000, marketValue: 110_000, costBasis: 70_000, purchaseDate: '2018-01-01' },
    { id: 'b', marketValue: 50_000, costBasis: 30_000, purchaseDate: '2019-01-01' },
    { id: 'c', marketValue: 20_000, costBasis: 18_000, purchaseDate: '2028-01-01' },
  ] },
  stake: { kind: 'company', value: 500_000, costBasis: 50_000, ownershipType: 'sole', ownerId: 'p1',
           purchaseDate: '2015-01-01', auValueJune2027: 400_000 },
  house: { kind: 'real-property', country: 'AU', value: 1_200_000, costBasis: 600_000, ownershipType: 'sole',
           ownerId: 'p1', acquisitionDate: '2016-01-01', accumulatedDepreciation: 0, capitalizedImprovements: 0 },
});
const late = (s, startMs = START) => new AuCgtDeemedSale2027Reducer().reduce(s, { type: AU_DEEMED_SALE_LATE, startMs });

test('LS-3: the late stamp — a security\'s price, an interpolated lot, a stake\'s value, a dwelling', () => {
  const out = late(world());
  const level = lateJune2027PriceLevel(world(), START);
  const [a, b, c] = out.broker.holdings;
  assert.equal(a.costBaseByCountry.AU, 95_000, 'units × the 30 June 2027 price');
  assert.equal(a.costBaseByCountry[AU_PRE2027_KEY], 70_000);
  assert.equal(a.marketValue, 110_000, 'the market value is untouched');
  assert.equal(a.acquisitionPriceLevel, level);
  assert.equal(a.auDeemedSale2027Source, 'authored');
  assert.equal(b.auDeemedSale2027Source, 'interpolated');
  assert.ok(b.costBaseByCountry.AU > 30_000 && b.costBaseByCountry.AU < 50_000);
  assert.deepEqual(c, world().broker.holdings[2], 'bought after the date: untouched');
  assert.equal(out.stake.costBaseByCountry.AU, 400_000);
  assert.equal(out.stake.value, 500_000);
  assert.equal(out.stake.auDeemedSale2027Source, 'authored');
  assert.equal(out.house.value, 1_200_000);
  assert.equal(out.house.auDeemedSale2027.applied, true);
  assert.equal(out.house.auDeemedSale2027.valueSource, 'interpolated');
  assert.ok(out.house.auDeemedSale2027.value > 600_000 && out.house.auDeemedSale2027.value < 1_200_000);
});

test('LS-4: nothing happens for a start on or before the date, or for a foreign resident', () => {
  const s = world();
  assert.equal(late(s, ms('2027-07-01')).broker, s.broker);
  const foreign = { ...s, people: { primary: { id: 'p1', residency: 'US' } } };
  assert.equal(late(foreign).broker, foreign.broker);
  assert.equal(late(foreign).stake, foreign.stake);
});

test('LS-5: the event is scheduled only for a run that starts after 1 July 2027', () => {
  const ctx = (start) => ({ startDate: new Date(start), endDate: new Date('2040-01-01'), people: [] });
  const has = (c) => AU_TAX.schedules(c).some(e => e.type === AU_DEEMED_SALE_LATE);
  assert.equal(has(ctx('2026-01-01')), false);
  assert.equal(has(ctx('2027-07-01')), false, 'the period advance stamps this one');
  const c = ctx('2029-03-01');
  assert.equal(has(c), true);
  assert.ok(AU_TAX.handlers(c).some(h => h.handledEvents?.some(e => e.type === AU_DEEMED_SALE_LATE)));
});

test('LS-6: the fields round-trip, and are left out when unset', () => {
  const eq = ScenarioSerializer._makeCompanyEquity({ value: 1, auValueJune2027: 400 });
  assert.equal(eq.auValueJune2027, 400);
  assert.equal('auValueJune2027' in ScenarioSerializer._makeCompanyEquity({ value: 1 }), false);
  assert.equal(makeSecurity({ id: 'X', auPriceJune2027: 12.5 }).auPriceJune2027, 12.5);
});

test('LS-7: end to end — a 2029 start stamps on its first day', () => {
  const log = console.log, warn = console.warn;
  console.log = () => {}; console.warn = () => {};
  try {
    ServiceRegistry.resetAll();
    const services = ServiceRegistry.getInstance();
    const cfg = IntlRetirementScenario.buildDefaultConfig({}, '2029-03-01T00:00:00.000Z', '2031-01-01T00:00:00.000Z');
    delete cfg.parameters.moveDate;
    Object.assign(cfg.parameters, { startingResidency: 'AU' });
    const scenario = new BaseScenario({ context: services.simulationContext, initialState: cfg.initialState ?? {},
      simStart: new Date(cfg.simStart), simEnd: new Date(cfg.simEnd) });
    scenario.buildSim();
    new ScenarioLoader().load(cfg, services);
    scenario.sim.stepTo(new Date('2029-03-02'));
    const st = scenario.sim.state;
    assert.equal(scenario.sim.journal.journal.filter(e => e.action?.type === AU_DEEMED_SALE_LATE).length, 1);
    assert.ok(st.companyEquityAccount.costBaseByCountry[AU_PRE2027_KEY] != null, 'the stake is stamped');
    assert.ok(st.auHouseProperty.auDeemedSale2027 != null, 'the dwelling has its record');
    assert.ok(st.auStockAccount.holdings.some(h => h.auDeemedSale2027Source != null), 'lots are stamped');
  } finally { console.log = log; console.warn = warn; }
});

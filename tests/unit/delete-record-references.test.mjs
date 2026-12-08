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
 * delete-record-references.test.mjs — issue #766.
 *
 * Deleting a property in the workbench left its sale event, `prop.<key>.*` params, handler
 * `propertyKeys`, watchlist entries and `initialState.<key>` / `<key>Loan` in the saved
 * scenario. A headless run boots its state from `initialState`, so it carried the deleted
 * house and its full loan to the end of the run.
 */

import { test } from 'node:test';
import assert   from 'node:assert/strict';

import { ScenarioSerializer }        from '../../src/scenarios/scenario-serializer.js';
import { ScenarioLoader }            from '../../src/scenarios/scenario-loader.js';
import { BaseScenario }              from '../../src/scenarios/base-scenario.js';
import { ServiceRegistry }           from '../../src/services/service-registry.js';
import { UsSingleHomeownerScenario } from '../../src/scenarios/us-single-homeowner-scenario.js';
import { mergeRecordEdits }          from '../../src/scenarios/record-edits.js';
import { pruneRecordReferences, orphanRecordReferences } from '../../src/scenarios/prune-record-references.js';

const KEY = 'usHouseProperty';
const W   = ['2026-01-01T00:00:00.000Z', '2036-01-01T00:00:00.000Z'];
const quiet = (fn) => { const w = console.warn; console.warn = () => {}; try { return fn(); } finally { console.warn = w; } };

const save = (cfg) => JSON.parse(JSON.stringify(ScenarioSerializer.serializeScenario({
  ...cfg, simStart: new Date(cfg.simStart), simEnd: new Date(cfg.simEnd), scenarioId: 'us-single-homeowner' })));

/** Load and run four years, as the app (or `run-scenario.mjs`) opens a file. */
function open(input) {
  ServiceRegistry.resetAll();
  const services = ServiceRegistry.getInstance();
  const cfg = structuredClone(input);
  const scenario = new BaseScenario({
    context: services.simulationContext, initialState: cfg.initialState ?? {},
    simStart: new Date(cfg.simStart), simEnd: new Date(cfg.simEnd),
  });
  scenario.buildSim({ telemetry: 'off' });
  new ScenarioLoader().load(cfg, services);
  scenario.sim.stepTo(new Date(Date.UTC(2030, 0, 1)));
  return { cfg, services, state: scenario.sim.state };
}

/** The household with a mortgaged house that is to be sold, saved, with a watchlist on it. */
function withHouse() {
  const cfg = { ...UsSingleHomeownerScenario.buildDefaultConfig({}, ...W), scenarioId: 'us-single-homeowner' };
  cfg.realProperties.find(r => r.stateKey === KEY).plannedSaleDate = '2033-07-01';
  const { cfg: loaded } = open(cfg);
  const stored = save(loaded);
  stored.watchlists = [{ id: 'w', name: 'House', entries: [{ path: `${KEY}.value` }, { path: `${KEY}Loan.balance` },
    { path: 'usSavingsAccount.balance' }] }];
  return stored;
}

/** The workbench delete: the service drops the record, the node Save snapshots and merges. */
function deleteHouse(stored) {
  const { cfg: live, services } = open(stored);
  const id = services.realPropertyService.getAll().find(p => p.stateKey === KEY).id;
  services.realPropertyService.deleteProperty(id);
  Object.assign(live, ScenarioSerializer.snapshotDomainRecords(services));
  ScenarioLoader.recordDeletedDefaults(live);
  return mergeRecordEdits(stored, live);
}

test('the precondition: the saved scenario names the house everywhere the issue lists', () => quiet(() => {
  const stored = withHouse();
  assert.ok(stored.initialState[KEY] && stored.initialState[`${KEY}Loan`], 'starting state for both');
  assert.ok(stored.events.some(e => e.data?.stateKey === KEY), 'the sale event');
  assert.ok(stored.params.some(p => p.name.startsWith(`prop.${KEY}.`)), 'its params');
  // This household wires no running-cost or repair handler, so `propertyKeys` is covered by
  // the pure test at the end.
}));

test('deleting the house removes every reference but the tombstone', () => quiet(() => {
  const next = deleteHouse(withHouse());
  assert.deepEqual(next.deletedDefaults.realProperties, [KEY]);
  const { deletedDefaults: _t, ...rest } = next;
  const text = JSON.stringify(rest);
  assert.ok(!text.includes(KEY), `nothing else names ${KEY}: ${text.slice(Math.max(0, text.indexOf(KEY) - 120), text.indexOf(KEY) + 60)}`);
  assert.deepEqual(next.watchlists[0].entries, [{ path: 'usSavingsAccount.balance' }], 'other entries stay');
  assert.ok(next.handlers.some(h => h.__type === 'UsHouseSaleHandler'), 'the shared sale handler stays');
}));

test('a headless run of the saved file carries no house and no loan', () => quiet(() => {
  const { state } = open(deleteHouse(withHouse()));
  assert.equal(state[KEY], undefined);
  assert.equal(state[`${KEY}Loan`], undefined);
}));

test('a file saved before the fix is warned about on load, and any node Save cleans it', () => {
  const stored = withHouse();
  // The old behaviour: the record gone and tombstoned, everything else left as it was.
  const old = structuredClone(stored);
  old.realProperties = old.realProperties.filter(r => r.stateKey !== KEY);
  old.deletedDefaults = { ...(old.deletedDefaults ?? {}), realProperties: [KEY] };
  const orphans = orphanRecordReferences(old);
  assert.deepEqual(orphans.map(o => o.key), [KEY]);
  assert.ok(orphans[0].where.includes(`initialState.${KEY}`));

  const warned = [];
  const w = console.warn; console.warn = (m) => warned.push(String(m));
  try { open(old); } finally { console.warn = w; }
  assert.ok(warned.some(m => m.includes(`deleted record "${KEY}"`) && m.includes('net worth')), warned.join('\n'));

  // Saving an unrelated record (live = the same records) prunes the leftovers.
  const cleaned = mergeRecordEdits(old, structuredClone(old));
  assert.deepEqual(orphanRecordReferences(cleaned), []);
  assert.equal(cleaned.initialState[KEY], undefined);
});

test('pruneRecordReferences leaves live records and generic machinery alone', () => {
  const cfg = {
    realProperties: [{ stateKey: 'keep' }],
    events: [{ id: 'e1', data: { stateKey: 'gone' } }, { id: 'e2', data: { stateKey: 'keep' } }, { id: 'e3' }],
    handlers: [{ handledEventIds: ['e1', 'e2', 'e3'], propertyKeys: ['gone', 'keep'] }],
    params: [{ name: 'prop.gone.value' }, { name: 'prop.keep.value' }, { name: 'monthlyExpenses' }],
    parameters: { 'prop.gone.value': 1, 'prop.gone.valueCurrency': 'USD', 'prop.keep.value': 2, x: 3 },
    initialState: { gone: {}, goneLoan: {}, keep: {}, keepLoan: {} },
    deletedDefaults: { realProperties: ['gone'] },
  };
  pruneRecordReferences(cfg, ['gone']);
  assert.deepEqual(cfg.events.map(e => e.id), ['e2', 'e3']);
  assert.deepEqual(cfg.handlers[0], { handledEventIds: ['e2', 'e3'], propertyKeys: ['keep'] });
  assert.deepEqual(cfg.params.map(p => p.name), ['prop.keep.value', 'monthlyExpenses']);
  assert.deepEqual(cfg.parameters, { 'prop.keep.value': 2, x: 3 });
  assert.deepEqual(Object.keys(cfg.initialState), ['keep', 'keepLoan']);
  assert.deepEqual(cfg.deletedDefaults, { realProperties: ['gone'] });
});

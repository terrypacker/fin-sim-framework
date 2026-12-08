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
 * scenario-save-fixed-point.test.mjs — issue #802.
 *
 * A scenario must reopen as the run it was saved from. A `buildDefaultConfig()` bag left the
 * scenario-class params out (`drawdownStrategy` and friends), so its first load never ran the
 * accountPriority cascade (owner banding), and the save's reload — which did get them, from
 * `_mergeParamSchema` — drew accounts in another order.
 * Headless runs (MC/Opt fallback, every lab, the test harness) therefore disagreed with the app's
 * prebuilt, which carries the schema from registration.
 *
 *   FIX-1  every scenario class: fresh load → save → load runs the SAME state, and the second
 *          save is byte-identical to the first
 *   FIX-2  the headless default is the app's default: the owner-banded drawdown order
 */

import { test } from 'node:test';
import assert   from 'node:assert/strict';

import { ScenarioSerializer }        from '../../src/scenarios/scenario-serializer.js';
import { ScenarioLoader }            from '../../src/scenarios/scenario-loader.js';
import { BaseScenario }              from '../../src/scenarios/base-scenario.js';
import { ServiceRegistry }           from '../../src/services/service-registry.js';
import { IntlRetirementScenario }    from '../../src/scenarios/intl-retirement-scenario.js';
import { UsSingleHomeownerScenario } from '../../src/scenarios/us-single-homeowner-scenario.js';
import { AuSingleHomeownerScenario } from '../../src/scenarios/au-single-homeowner-scenario.js';
import { BlankScenario }             from '../../src/scenarios/blank-scenario.js';
import { FarmScenario }              from '../../src/scenarios/farm-scenario.js';

const CLASSES = [IntlRetirementScenario, UsSingleHomeownerScenario, AuSingleHomeownerScenario,
                 BlankScenario, FarmScenario];

/** What the Save button writes, through JSON — with the class id every app scenario carries. */
function save(cfg, Cls) {
  return JSON.parse(JSON.stringify(ScenarioSerializer.serializeScenario({
    ...cfg, simStart: new Date(cfg.simStart), simEnd: new Date(cfg.simEnd),
    scenarioId: Cls.scenarioId(),
  })));
}

/** Load and run two years (or to the end, if shorter), as the app opens a scenario. */
function open(input) {
  ServiceRegistry.resetAll();
  const services = ServiceRegistry.getInstance();
  const cfg = structuredClone(input);
  const start = new Date(cfg.simStart);
  const end = new Date(Math.min(new Date(cfg.simEnd).getTime(),
    Date.UTC(start.getUTCFullYear() + 2, start.getUTCMonth(), start.getUTCDate())));
  const scenario = new BaseScenario({
    context: services.simulationContext, initialState: cfg.initialState ?? {},
    simStart: start, simEnd: new Date(cfg.simEnd),
  });
  scenario.buildSim({ telemetry: 'off' });
  new ScenarioLoader().load(cfg, services);
  scenario.sim.stepTo(end);
  return { cfg, state: canonical(JSON.parse(JSON.stringify(scenario.sim.state))) };
}

/**
 * The state as key-SORTED JSON. One difference is order-only and deliberate to ignore: the root
 * `securities` registry is assigned onto the sim's boot state, which is empty on a fresh load
 * (so it lands first) and is the saved state on a reload (so it keeps its saved position).
 * Every value is compared.
 */
function canonical(v) {
  return JSON.stringify(v, (_k, x) => (x && typeof x === 'object' && !Array.isArray(x))
    ? Object.fromEntries(Object.keys(x).sort().map(k => [k, x[k]])) : x);
}

const quiet = (fn) => { const w = console.warn; console.warn = () => {}; try { return fn(); } finally { console.warn = w; } };

for (const Cls of CLASSES) {
  test(`FIX-1 ${Cls.scenarioId()}: a fresh scenario is a fixed point of save → load`, () => quiet(() => {
    const fresh = Cls.buildDefaultConfig({}, '2026-01-01T00:00:00.000Z', '2036-01-01T00:00:00.000Z');
    // The blank canvas has no window of its own; the app gives every scenario one.
    fresh.simStart ??= '2026-01-01T00:00:00.000Z';
    fresh.simEnd   ??= '2036-01-01T00:00:00.000Z';
    // Headless (no class id, as every lab and the MC/Opt fallback build it): the reload of its
    // save runs what it ran.
    const first  = open(fresh);
    assert.equal(open(save(first.cfg, Cls)).state, first.state, 'the reload runs what the first load ran');

    // As the app holds it (the class id is on every scenario record): the save is a fixed point too.
    const app    = open({ ...structuredClone(fresh), scenarioId: Cls.scenarioId() });
    assert.equal(app.state, first.state, 'naming the class changes nothing about the run');
    const saved1 = save(app.cfg, Cls);
    const second = open(saved1);
    assert.equal(second.state, app.state);
    assert.deepEqual(save(second.cfg, Cls), saved1, 'and saving it again changes nothing');
  }));
}

test('FIX-2 the headless default runs the app default: owner-banded TAXABLE_FIRST', () => quiet(() => {
  const { cfg } = open(IntlRetirementScenario.buildDefaultConfig({}));
  const pri = Object.fromEntries(cfg.accounts.map(a => [a.stateKey, a.drawdownPriority]));
  // PRIMARY_FIRST stride 100: the spouse's accounts follow every primary account.
  assert.ok(pri.spouseIraAccount >= 100 && pri.spouseRothAccount >= 100,
    `spouse accounts are banded after the primary's (${JSON.stringify(pri)})`);
  assert.equal(cfg.parameters.drawdownStrategy, 'TAXABLE_FIRST', 'the bag names the strategy it ran');
}));

test('FIX-3 the expense denomination owns monthlyExpensesCurrency; the Money currency never writes it', () => quiet(() => {
  // AU-only: no denomination param, so it is RESIDENCE on every load — the Money currency (USD)
  // used to take the key on the reopen and convert the AUD budget at spot.
  const au = AuSingleHomeownerScenario.buildDefaultConfig({}, '2026-01-01T00:00:00.000Z', '2036-01-01T00:00:00.000Z');
  const auSaved = save(open({ ...au, scenarioId: 'au-single-homeowner' }).cfg, AuSingleHomeownerScenario);
  const reopened = open(auSaved).cfg;
  assert.equal(reopened.parameters.monthlyExpensesCurrency, undefined, 'RESIDENCE by default, on a reopen too');
  assert.equal(reopened.params.find(p => p.name === 'monthlyExpenses').currency, 'USD',
    'the figure\'s own currency is kept on the entry, for display');

  // Intl: an AUTHORED denomination survives a reload whatever order the entries sync in.
  const intl = IntlRetirementScenario.buildDefaultConfig({}, '2026-01-01T00:00:00.000Z', '2036-01-01T00:00:00.000Z');
  const saved = save(open({ ...intl, scenarioId: 'intl-retirement' }).cfg, IntlRetirementScenario);
  saved.params.find(p => p.name === 'monthlyExpensesCurrency').value = 'AUD';
  const i = saved.params.findIndex(p => p.name === 'monthlyExpenses');
  saved.params.push(...saved.params.splice(i, 1));        // the Money entry now syncs LAST
  assert.equal(open(saved).cfg.parameters.monthlyExpensesCurrency, 'AUD');
}));

test('FIX-4 Monthly Expenses names the units the sim uses, on every load (#820)', () => quiet(() => {
  const unit = (cfg) => cfg.params.find(p => p.name === 'monthlyExpenses').unitCurrency;
  const W = ['2026-01-01T00:00:00.000Z', '2036-01-01T00:00:00.000Z'];

  // AU-only: the handler's base is AUD. Saved and reopened, still AUD.
  const au = open({ ...AuSingleHomeownerScenario.buildDefaultConfig({}, ...W), scenarioId: 'au-single-homeowner' }).cfg;
  assert.equal(unit(au), 'AUD');
  assert.equal(unit(open(save(au, AuSingleHomeownerScenario)).cfg), 'AUD');

  // Cross-border: USD under RESIDENCE; a fixed denomination names its own currency.
  const intl = open({ ...IntlRetirementScenario.buildDefaultConfig({}, ...W), scenarioId: 'intl-retirement' }).cfg;
  assert.equal(unit(intl), 'USD');
  assert.match(intl.params.find(p => p.name === 'monthlyExpenses').unitNote, /RESIDENCE/);
  const saved = save(intl, IntlRetirementScenario);
  saved.params.find(p => p.name === 'monthlyExpensesCurrency').value = 'AUD';
  const fixed = open(saved).cfg;
  assert.equal(unit(fixed), 'AUD');
  assert.match(fixed.params.find(p => p.name === 'monthlyExpenses').unitNote, /Expense Denomination/);
}));

test('FIX-5 a headless node-backed choice survives a save without the class id (#804)', () => quiet(() => {
  const W = ['2026-01-01T00:00:00.000Z', '2036-01-01T00:00:00.000Z'];
  const headless = IntlRetirementScenario.buildDefaultConfig({ drawdownStrategy: 'ROTH_FIRST' }, ...W);
  const first = open(headless);
  // Saved as a headless caller saves it: no class id.
  const bare = (cfg) => JSON.parse(JSON.stringify(ScenarioSerializer.serializeScenario({
    ...cfg, simStart: new Date(cfg.simStart), simEnd: new Date(cfg.simEnd) })));
  const saved = bare(first.cfg);
  assert.equal(saved.params.find(p => p.name === 'drawdownStrategy')?.value, 'ROTH_FIRST',
    'the save carries the strategy the run used');
  const second = open({ ...saved, scenarioId: 'intl-retirement' });
  assert.equal(second.state, first.state, 'the first open with the class runs what the headless load ran');
  const third = open(save(second.cfg, IntlRetirementScenario));
  assert.equal(third.state, first.state, 'and so does the next one');
  assert.equal(third.cfg.parameters.drawdownStrategy, 'ROTH_FIRST');
}));

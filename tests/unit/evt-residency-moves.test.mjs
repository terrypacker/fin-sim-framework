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
 * evt-residency-moves.test.mjs — design 143 phase 1a: the residency-moves table.
 *
 * A household can move between the US and Australia any number of times, one
 * `cfg.residencyMoves` row per move. The legacy `moveDate` is one move to AU and compiles to
 * exactly what it did before. No tax is booked on leaving yet (phases 2–3).
 */

import { test } from 'node:test';
import assert   from 'node:assert/strict';

import {
  resolveResidencyMoves, validateResidencyMoves, moveDateReach,
} from '../../src/finance/residency-moves.js';
import { ChangeResidencyApplyReducer } from '../../src/finance/reducers/change-residency-apply-reducer.js';
import { ChangeResidencyHandler }      from '../../src/finance/handlers/change-residency-handler.js';
import { ScenarioLoader }         from '../../src/scenarios/scenario-loader.js';
import { BaseScenario }           from '../../src/scenarios/base-scenario.js';
import { ServiceRegistry }        from '../../src/services/service-registry.js';
import { IntlRetirementScenario } from '../../src/scenarios/intl-retirement-scenario.js';
import { ScenarioParamGenerator, decodeGeneratedParamKey } from '../../src/scenarios/params/scenario-param-generator.js';
import { mcRowFor } from '../../src/finance/monte-carlo/mc-config.js';
import { replaceScenarioResidencyMoves, nextResidencyMoveId } from '../../src/scenarios/scenario-residency-moves.js';

const quiet = (fn) => { const w = console.warn; console.warn = () => {}; try { return fn(); } finally { console.warn = w; } };
const ms = (y, m0, d) => Date.UTC(y, m0, d);

// ── the rows ────────────────────────────────────────────────────────────────

test('EVT-RM-1: a valid back-and-forth table has no errors', () => {
  const rows = [
    { id: 'out', date: '2028-07-01', country: 'US', usState: 'HI' },
    { id: 'back', date: '2030-07-01', country: 'AU' },
  ];
  assert.deepEqual(validateResidencyMoves(rows, { startingResidency: 'AU', simStart: '2026-01-01' }), []);
});

test('EVT-RM-2: every loader check fires', () => {
  const errs = (rows, o = {}) => validateResidencyMoves(rows, { startingResidency: 'US', ...o }).join('\n');
  assert.match(errs([{ id: 'a', date: '2028-07-01', country: 'AU' }], { legacyMoveDate: '2027-07-01' }),
    /Both the Move Date param and Residency Moves rows/);
  assert.match(errs([{ id: 'a', date: '2028-07-01', country: 'US' }]), /already lives in US/);
  // Any day since phase 1b: a mid-year move is a part-year residency year, not an error.
  assert.equal(errs([{ id: 'a', date: '2028-03-15', country: 'AU' }]), '');
  assert.match(errs([{ id: 'a', date: '2028-07-01', country: 'AU' }, { id: 'b', date: '2028-07-01', country: 'US' }]),
    /another move is also on 2028-07-01/);
  assert.match(errs([{ id: 'a', date: '2028-07-01', country: 'AU' }, { id: 'a', date: '2029-07-01', country: 'US' }]),
    /id is used twice/);
  assert.match(errs([{ id: 'a.b', date: '2028-07-01', country: 'AU' }]), /may not contain a dot/);
  assert.match(errs([{ id: 'a', date: '2028-07-01', country: 'AU', usState: 'HI' }]), /US state applies only/);
  assert.match(errs([{ id: 'a', date: '2028-07-01', country: 'NZ' }]), /country must be one of US, AU/);
  assert.match(errs([{ id: 'a', date: '2025-07-01', country: 'AU' }], { simStart: '2026-01-01' }), /not after the plan starts/);
  assert.match(errs([{ id: 'a', date: 'soon', country: 'AU' }]), /is not a date/);
});

test('EVT-RM-3: rows resolve sorted; the legacy moveDate is one move to AU, and none on an AU start', () => {
  const rows = [{ id: 'b', date: '2031-07-01', country: 'US' }, { id: 'a', date: '2029-07-01', country: 'AU' }];
  assert.deepEqual(resolveResidencyMoves(rows).map(r => r.id), ['a', 'b']);
  assert.deepEqual(resolveResidencyMoves([], { moveDate: '2029-07-01' }),
    [{ id: 'moveDate', date: '2029-07-01', country: 'AU', usState: null, electors: [], legacy: true }]);
  assert.deepEqual(resolveResidencyMoves([], { moveDate: '2029-07-01', startingResidency: 'AU' }), []);
});

test('EVT-RM-4: a move date reaches whole months, and never as far as a neighbour less a year', () => {
  const reach = moveDateReach([
    { id: 'a', date: '2028-07-01', country: 'AU' },
    { id: 'b', date: '2030-07-01', country: 'US' },   // 2 years after a: 1 year of room
    { id: 'c', date: '2040-07-01', country: 'AU' },
  ]);
  assert.deepEqual(reach.get('a'), { down: 24, up: 6 }, 'the 12 months of room split evenly');
  assert.deepEqual(reach.get('b'), { down: 6, up: 24 });
  assert.deepEqual(reach.get('c'), { down: 24, up: 24 });
});

// ── the generated lever ─────────────────────────────────────────────────────

test('EVT-RM-5: each row generates move.<id>.date, any day, with its reach, and decodes to its row', () => {
  const cfg = { residencyMoves: [
    { id: 'out', date: '2028-07-01', country: 'US' }, { id: 'back', date: '2030-07-01', country: 'AU' }] };
  const entries = ScenarioParamGenerator.generate(cfg).filter(e => e.key.startsWith('move.'));
  assert.deepEqual(entries.map(e => e.key), ['move.out.date', 'move.back.date']);
  const out = entries[0];
  assert.equal(out.dateAnchor, undefined, 'phase 1b: no longer pinned to 1 July');
  assert.equal(out.group, 'Cross Border');
  assert.deepEqual(out.dateReach, { down: 24, up: 6 });
  assert.deepEqual(decodeGeneratedParamKey('move.out.date'), { type: 'residencyMove', id: 'out', field: 'date' });
  // Monte Carlo draws inside the reach, so a draw never reorders the two moves.
  const row = mcRowFor('date', '2028-07-01', out);
  assert.equal(row.min, '2026-07-01');
  assert.equal(row.max, '2029-01-01');
  assert.equal(row.anchor, undefined);
  // The day clamps into a short month rather than rolling into the next one.
  const end = mcRowFor('date', '2028-08-31', { ...out, dateReach: { down: 6, up: 6 } });
  assert.deepEqual([end.min, end.max], ['2028-02-29', '2029-02-28']);
});

// ── the handler and the reducer ─────────────────────────────────────────────

test('EVT-RM-6: the handler carries the destination; a legacy event keeps its old action', () => {
  const h = new ChangeResidencyHandler();
  assert.deepEqual(h.call({ data: {} })[0], { type: 'CHANGE_RESIDENCY_APPLY' });
  assert.deepEqual(h.call({ data: { to: 'US', usState: 'HI', moveId: 'x' } })[0],
    { type: 'CHANGE_RESIDENCY_APPLY', to: 'US', usState: 'HI' });
});

function reducer(calls = [], expensesCurrency) {
  return new ChangeResidencyApplyReducer({
    accountService: { recordResidencyChange: (...a) => calls.push(a) },
    stateRegistry:  { getAccounts: () => [{ stateKey: 'acct' }] },
    ...(expensesCurrency ? { expensesCurrency } : {}),
  });
}

test('EVT-RM-7: leaving Australia flips residency, records it, sets the state, and steps up nothing', () => {
  const calls = [];
  const state = { people: { p1: { residency: 'AU', residencySinceMs: 5, residencyState: null } } };
  const at = new Date(ms(2030, 6, 1));
  const next = reducer(calls).reduce(state, { type: 'CHANGE_RESIDENCY_APPLY', to: 'US', usState: 'HI' }, at);
  assert.equal(calls.length, 0, 'no cost base moves on leaving');
  assert.equal(next.people.p1.residency, 'US');
  assert.equal(next.people.p1.residencySinceMs, at.getTime());
  assert.equal(next.people.p1.residencyState, 'HI');
  assert.deepEqual(next.people.p1.residencyHistory,
    [{ fromMs: null, country: 'AU' }, { fromMs: at.getTime(), country: 'US' }]);
});

test('EVT-RM-8: coming back steps up again and appends to the history', () => {
  const calls = [];
  const history = [{ fromMs: null, country: 'AU' }, { fromMs: ms(2030, 6, 1), country: 'US' }];
  const state = { people: { p1: { residency: 'US', residencySinceMs: ms(2030, 6, 1), residencyHistory: history } } };
  const at = new Date(ms(2033, 6, 1));
  const next = reducer(calls).reduce(state, { type: 'CHANGE_RESIDENCY_APPLY', to: 'AU' }, at);
  assert.equal(calls.length, 1, 's855-45 applies on becoming resident again');
  assert.equal(next.people.p1.residency, 'AU');
  assert.deepEqual(next.people.p1.residencyHistory, [...history, { fromMs: at.getTime(), country: 'AU' }]);
});

test('EVT-RM-9: a move to where the household already lives does nothing', () => {
  const calls = [];
  const state = { people: { p1: { residency: 'US' } } };
  const next = reducer(calls).reduce(state, { type: 'CHANGE_RESIDENCY_APPLY', to: 'US' }, new Date(ms(2030, 6, 1)));
  assert.equal(calls.length, 0);
  assert.deepEqual(next.people, state.people);
});

test('EVT-RM-10: leaving re-bases a RESIDENCE expense figure out of AUD at the PPP rate, and only then', () => {
  // Arrived when PPP was 1.1: the AUD cost froze at base × 1.1. Leaving at PPP 1.21, the same
  // basket costs F × 1.65 / (1.5 × 1.21) USD, so the figure scales by 1.1 / 1.21.
  const state = {
    people: { p1: { residency: 'AU' } },
    baseExchangeRates: { USD_AUD: 1.5 }, fxPppIndex: { USD_AUD: 1.21 },
    expenseRebaseRates: { USD_AUD: 1.65 },
    monthlyExpenses: 1210, expenses: { essential: 605, discretionary: 605 },
    inflationAccumulator: { US: 1.3, AU: 1.4, RESIDENCE: 1.21 },
  };
  const k = 1.65 / (1.5 * 1.21);
  const next = reducer().reduce(structuredClone(state), { type: 'CHANGE_RESIDENCY_APPLY', to: 'US' }, new Date(ms(2030, 6, 1)));
  assert.ok(Math.abs(next.monthlyExpenses - 1210 * k) < 1e-9);
  assert.ok(Math.abs(next.expenses.essential - 605 * k) < 1e-9);
  assert.ok(Math.abs(next.inflationAccumulator.RESIDENCE - 1.21 * k) < 1e-12, 'the real reading does not jump');
  assert.equal(next.inflationAccumulator.AU, 1.4);
  assert.ok(!('expenseRebaseRates' in next), 'the frozen rate goes with the stay');
  // A fixed-USD figure is not re-based: it never was.
  const usd = reducer([], 'USD').reduce(structuredClone(state), { type: 'CHANGE_RESIDENCY_APPLY', to: 'US' }, new Date(ms(2030, 6, 1)));
  assert.equal(usd.monthlyExpenses, 1210);
  // PPP off: nothing to undo.
  const flat = { ...structuredClone(state), fxPppIndex: undefined, expenseRebaseRates: undefined };
  const noPpp = reducer().reduce(flat, { type: 'CHANGE_RESIDENCY_APPLY', to: 'US' }, new Date(ms(2030, 6, 1)));
  assert.equal(noPpp.monthlyExpenses, 1210);
});

// ── end to end ──────────────────────────────────────────────────────────────

function build(params, mutate = () => {}, { journal = false } = {}) {
  ServiceRegistry.resetAll();
  const services = ServiceRegistry.getInstance();
  const cfg = IntlRetirementScenario.buildDefaultConfig({},
    '2026-01-01T00:00:00.000Z', '2036-01-01T00:00:00.000Z');
  delete cfg.parameters.moveDate;
  Object.assign(cfg.parameters, params);
  mutate(cfg);
  const scenario = new BaseScenario({
    context: services.simulationContext, initialState: cfg.initialState ?? {},
    simStart: new Date(cfg.simStart), simEnd: new Date(cfg.simEnd),
  });
  // The journal (which the settle assertions read) is kept only with telemetry on.
  if (journal) scenario.buildSim(); else scenario.buildSim({ telemetry: 'off' });
  new ScenarioLoader().load(cfg, services);
  return { cfg, sim: scenario.sim };
}

function auResidentBySettle(sim) {
  const out = {};
  const seen = new Set();
  for (const e of sim.journal.journal) {
    if (e.action?.type !== 'AU_TAX_SETTLE_APPLY' || seen.has(e.action.instanceId)) continue;
    seen.add(e.action.instanceId);
    const d = e.action.data ?? e.action;
    const detail = (d.personTaxDetails ?? [])[0]?.taxDetail;
    if (detail) out[new Date(e.date).toISOString().slice(0, 10)] = detail.isResident;
  }
  return out;
}

test('EVT-RM-11: AU → US → AU → US in one plan; the AU settle follows each move', () => quiet(() => {
  const { cfg, sim } = build({ startingResidency: 'AU' }, (c) => {
    c.residencyMoves = [
      { id: 'out1', date: '2028-07-01', country: 'US' },
      { id: 'back', date: '2030-07-01', country: 'AU' },
      { id: 'out2', date: '2033-07-01', country: 'US' },
    ];
  }, { journal: true });
  assert.equal(cfg.events.filter(e => e.type === 'CHANGE_RESIDENCY').length, 3);
  sim.stepTo(new Date(cfg.simEnd));
  const p = sim.state.people.primary;
  assert.equal(p.residency, 'US');
  assert.deepEqual(p.residencyHistory.map(h => h.country), ['AU', 'US', 'AU', 'US']);
  assert.deepEqual(p.residencyHistory.slice(1).map(h => new Date(h.fromMs).toISOString().slice(0, 10)),
    ['2028-07-01', '2030-07-01', '2033-07-01']);
  const resident = auResidentBySettle(sim);
  assert.equal(resident['2028-06-30'], true,  'resident through the last day before leaving');
  assert.equal(resident['2029-06-30'], false, 'a foreign resident while away');
  assert.equal(resident['2030-06-30'], false);
  assert.equal(resident['2031-06-30'], true,  'resident again after the return');
  assert.equal(resident['2033-06-30'], true);
  assert.equal(resident['2034-06-30'], false);
}));

test('EVT-RM-12: a plan with only moveDate compiles the same graph as before (one unnamed-destination move)', () => quiet(() => {
  const { cfg } = build({ moveDate: '2029-07-01' });
  const moves = cfg.events.filter(e => e.type === 'CHANGE_RESIDENCY');
  assert.equal(moves.length, 1);
  assert.equal(moves[0].name, 'Change Residency');
  assert.deepEqual(moves[0].data ?? {}, {});
}));

test('EVT-RM-13: a sweep value on move.<id>.date lands on its row', () => quiet(() => {
  const { sim, cfg } = build({ startingResidency: 'AU', 'move.out.date': '2031-07-01' }, (c) => {
    c.residencyMoves = [{ id: 'out', date: '2028-07-01', country: 'US' }];
  });
  assert.equal(cfg.residencyMoves[0].date, '2031-07-01');
  const move = cfg.events.find(e => e.type === 'CHANGE_RESIDENCY');
  assert.equal(new Date(move.date).toISOString().slice(0, 10), '2031-07-01');
  assert.ok(sim);
}));

test('EVT-RM-14: the loader rejects a table it cannot run', () => quiet(() => {
  assert.throws(() => build({ moveDate: '2029-07-01' }, (c) => {
    c.residencyMoves = [{ id: 'x', date: '2031-07-01', country: 'AU' }];
  }), /residency moves are invalid[\s\S]*Both the Move Date param/);
}));

// ── authoring ───────────────────────────────────────────────────────────────


test('EVT-RM-15: saving the table writes sorted rows with ids, and drops a state on a move to AU', () => {
  const scenario = { simStart: '2026-01-01', params: [{ name: 'startingResidency', value: 'AU' }] };
  const problems = replaceScenarioResidencyMoves(scenario, [
    { date: '2030-07-01', country: 'AU', usState: 'HI' },
    { date: '2028-07-01', country: 'US', usState: 'HI' },
  ]);
  assert.deepEqual(problems, []);
  assert.deepEqual(scenario.residencyMoves, [
    { id: 'move2', date: '2028-07-01', country: 'US', usState: 'HI' },
    { id: 'move1', date: '2030-07-01', country: 'AU' },
  ]);
  assert.equal(nextResidencyMoveId(scenario.residencyMoves), 'move3');
});

test('EVT-RM-16: a table the loader would refuse is not written; an empty one removes the key', () => {
  const scenario = { simStart: '2026-01-01', parameters: { startingResidency: 'US', moveDate: '2029-07-01' },
    residencyMoves: [{ id: 'keep', date: '2031-07-01', country: 'AU' }] };
  const problems = replaceScenarioResidencyMoves(scenario, [{ date: '2032-07-01', country: 'AU' }]);
  assert.match(problems.join('\n'), /Both the Move Date param/);
  assert.deepEqual(scenario.residencyMoves, [{ id: 'keep', date: '2031-07-01', country: 'AU' }], 'unchanged');
  delete scenario.parameters.moveDate;
  assert.deepEqual(replaceScenarioResidencyMoves(scenario, []), []);
  assert.ok(!('residencyMoves' in scenario));
});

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
 * liquidity-axis-bake.test.mjs — issue #798.
 *
 * A `pool.` / `gate.` / `shape.` axis value that reached `cfg.params` (an old study file, or
 * `buildVariant` before it baked) used to be RESET to its identity by the loader's design 55 §6
 * harvest, so the arm ran the plan's value in the app and after every reload, silently. The
 * axes are runner-only; the graph is the one authority. So:
 *
 *   BAKE-1  the bake is the resolver's overlay, pure, and identity hands back the same objects
 *   BAKE-1b a delta shape (design 114) bakes to what the resolver runs
 *   BAKE-2  a persisted value is BAKED on load, said out loud, and survives save → load
 *   BAKE-3  a runner's injected value is the run — never baked under it
 *   BAKE-4  buildVariant bakes, byte-identical to the lever
 *   BAKE-5  CLASS GUARD — every node-less generated param is one the loader bakes, and every
 *           one of them survives load → save → load. The next record-less lever fails here.
 */

import { test } from 'node:test';
import assert   from 'node:assert/strict';

import { bakeLiquidityAxes, isLiquidityAxisKey }
                                  from '../../src/finance/pools/liquidity-axis-bake.js';
import { poolTargetScaleKey, poolTargetScalesFrom, scaleRawPoolGraph }
                                  from '../../src/finance/pools/pool-target-scale.js';
import { gateAxisKey, GATE_AXIS_FIELD, gateOverridesFrom, applyGateOverridesToGraph }
                                  from '../../src/finance/pools/pool-gate-axis.js';
import { expandLiquidityShapes }  from '../../src/finance/pools/pool-shape-expansion.js';
import { shapeYearShiftKey }      from '../../src/finance/pools/pool-shape-year-axis.js';
import { ScenarioParamGenerator } from '../../src/scenarios/params/scenario-param-generator.js';
import { ScenarioSerializer }     from '../../src/scenarios/scenario-serializer.js';
import { ScenarioLoader }         from '../../src/scenarios/scenario-loader.js';
import { BaseScenario }           from '../../src/scenarios/base-scenario.js';
import { ServiceRegistry }        from '../../src/services/service-registry.js';
import { buildVariant }           from '../../scripts/lib/variant.mjs';
import { loadScenarioSim }        from '../helpers/scenario-harness.js';

const SCALE  = poolTargetScaleKey('reserve');
const THRESH = gateAxisKey('harvest', GATE_AXIS_FIELD.THRESHOLD);
const DWELL  = gateAxisKey('harvest', GATE_AXIS_FIELD.DWELL);
const SHIFT  = shapeYearShiftKey('bridge');

const poolsAt = (years) => [
  { id: 'cash',    spendOrder: 10, claims: [{ key: 'usSavingsAccount' }],
    target: { mode: 'YEARS_OF_SPEND', value: 1 } },
  { id: 'reserve', spendOrder: 20, claims: [{ key: 'usStockAccount', sleeves: ['BOND'] }],
    target: { mode: 'YEARS_OF_SPEND', value: years } },
  { id: 'growth',  spendOrder: 30, claims: [{ key: 'usStockAccount', sleeves: ['EQUITY', 'GOLD', 'CASH'] }] },
];
const FLOWS = [
  { id: 'r2c', from: 'reserve', to: 'cash',    trigger: { belowTargetFraction: 0.5 } },
  { id: 'g2r', from: 'growth',  to: 'reserve',
    gate: { id: 'harvest', sourceDrawdownUnder: 0.05, drawdownBasis: 'INDEX' } },
];

/** All three families have something to address: a target, an id'd gate, a scheduled shape. */
const RUN = {
  behavioralStrategies:   ['LIQUIDITY_POOLS', 'TARGET_ALLOCATION'],
  liquidityGraph:         { pools: poolsAt(4), flows: FLOWS },
  liquidityShapes:        { bridge: { pools: poolsAt(6), flows: FLOWS } },
  liquidityGraphSchedule: [{ year: 2031, shape: 'bridge' }],
};
const SPAN = { simStart: '2026-01-01', simEnd: '2034-01-01', stepTo: '2034-01-01', telemetry: 'off' };

/** One non-identity value per family. */
const ARM = { [SCALE]: 0.5, [THRESH]: 0.01, [DWELL]: 2, [SHIFT]: -2 };

const targetOf = (g, id) => g.pools.find(p => p.id === id).target.value;
const gateOf   = (g) => g.flows.find(f => f.id === 'g2r').gate;
const paramOf  = (cfg, k) => cfg.params.find(p => p.name === k)?.value;

/**
 * The plan as a SETTLED saved file. A harness-built cfg is not a fixed point of save → load on
 * its first trip (the scenario-class params and drawdown priorities are filled in by the first
 * load), so every comparison here starts from a file that has already been through one.
 */
let _settled = null;
function settledPlan() {
  _settled ??= save(open(save(loadScenarioSim({ params: RUN, ...SPAN }).cfg)).cfg);
  return structuredClone(_settled);
}

/** What the Save button writes, through JSON — no `parameters` bag, no live classes. */
function save(cfg) {
  return JSON.parse(JSON.stringify(ScenarioSerializer.serializeScenario({
    ...cfg, simStart: new Date(cfg.simStart), simEnd: new Date(cfg.simEnd),
    scenarioId: 'intl-retirement',
  })));
}

/** Open a saved scenario the way the app does: a fresh registry, buildSim, then the loader. */
function open(saved) {
  ServiceRegistry.resetAll();
  const services = ServiceRegistry.getInstance();
  const cfg = structuredClone(saved);
  const scenario = new BaseScenario({
    context: services.simulationContext, initialState: cfg.initialState ?? {},
    simStart: new Date(cfg.simStart), simEnd: new Date(cfg.simEnd),
  });
  scenario.buildSim({ telemetry: 'off' });
  new ScenarioLoader().load(cfg, services);
  scenario.sim.stepTo(new Date(SPAN.stepTo));
  return { cfg, sim: scenario.sim };
}

/** Capture console.warn while `fn` runs. */
function warnings(fn) {
  const seen = [];
  const orig = console.warn;
  console.warn = (...a) => { seen.push(a.join(' ')); };
  try { return { result: fn(), seen }; } finally { console.warn = orig; }
}

/** The plan saved with `axes` written into cfg.params — the shape of an old study file. */
function savedWithPersistedAxes(axes) {
  const saved = settledPlan();
  for (const [name, value] of Object.entries(axes)) saved.params.push({ name, value });
  return saved;
}

/** The same plan with the arm written into the graph by hand — what the bake must equal. */
function savedHandBaked() {
  const saved = settledPlan();
  const g = paramOf(saved, 'liquidityGraph');
  g.pools.find(p => p.id === 'reserve').target.value = 2;
  Object.assign(gateOf(g), { sourceDrawdownUnder: 0.01, sustainedYears: 2 });
  const b = paramOf(saved, 'liquidityShapes').bridge;
  b.pools.find(p => p.id === 'reserve').target.value = 3;
  Object.assign(gateOf(b), { sourceDrawdownUnder: 0.01, sustainedYears: 2 });
  paramOf(saved, 'liquidityGraphSchedule')[0].year = 2029;
  return saved;
}

// ── BAKE-1 ─────────────────────────────────────────────────────────────────────────────

test('BAKE-1 the bake is the resolver overlay, pure; identity returns the same objects', () => {
  const graphs = structuredClone({
    liquidityGraph: RUN.liquidityGraph, liquidityShapes: RUN.liquidityShapes,
    liquidityGraphSchedule: RUN.liquidityGraphSchedule });
  const before = JSON.stringify(graphs);

  const { graphs: out, moved, ignored } = bakeLiquidityAxes(graphs, { ...ARM, unrelated: 7 });
  assert.equal(JSON.stringify(graphs), before, 'the input is untouched');
  assert.deepEqual(moved.sort(), Object.keys(ARM).sort());
  assert.deepEqual(ignored, [], 'a non-axis key is not an axis');
  assert.equal(targetOf(out.liquidityGraph, 'reserve'), 2);
  assert.equal(targetOf(out.liquidityShapes.bridge, 'reserve'), 3, 'one factor, every shape');
  assert.equal(gateOf(out.liquidityGraph).sourceDrawdownUnder, 0.01);
  assert.equal(gateOf(out.liquidityShapes.bridge).sustainedYears, 2);
  assert.deepEqual(out.liquidityGraphSchedule, [{ year: 2029, shape: 'bridge' }]);

  const id = bakeLiquidityAxes(graphs, { [SCALE]: 1, [SHIFT]: 0, [THRESH]: 0.05, [DWELL]: 1 });
  assert.deepEqual(id.moved, []);
  assert.equal(id.ignored.length, 4);
  for (const k of Object.keys(graphs)) assert.equal(id.graphs[k], graphs[k], `${k}: same object`);
  assert.ok(isLiquidityAxisKey(SCALE) && isLiquidityAxisKey(THRESH) && isLiquidityAxisKey(SHIFT));
  assert.equal(isLiquidityAxisKey('acct.usStockAccount.balance'), false);
});

test('BAKE-1b a DELTA shape bakes to what the resolver runs: bake ∘ expand = expand ∘ overlay', () => {
  // Design 114: a delta inherits the base's pools and flows. The bake writes the delta raw, so it
  // must commute with expansion — an inherited pool is scaled once, via its base, never twice.
  const delta = { extends: 'base',
    pools: [poolsAt(6)[1]],                              // overrides `reserve`, inherits the rest
    remove: { flows: ['r2c'] } };                        // and inherits the gated g2r flow
  const graphs = { liquidityGraph: RUN.liquidityGraph, liquidityShapes: { bridge: delta },
                   liquidityGraphSchedule: RUN.liquidityGraphSchedule };
  const baked = bakeLiquidityAxes(graphs, ARM).graphs;
  assert.equal(baked.liquidityShapes.bridge.extends, 'base', 'still a delta');

  const scales = poolTargetScalesFrom(ARM);
  const gates  = gateOverridesFrom(ARM);
  const lever  = expandLiquidityShapes(graphs.liquidityGraph, graphs.liquidityShapes).bridge;
  const want   = applyGateOverridesToGraph(scaleRawPoolGraph(lever, scales), gates);
  const got    = expandLiquidityShapes(baked.liquidityGraph, baked.liquidityShapes).bridge;
  assert.deepEqual(got, want);
  assert.equal(targetOf(got, 'reserve'), 3);
  assert.equal(targetOf(got, 'cash'), 1, 'an inherited unscaled pool is not touched');
  assert.equal(gateOf(got).sourceDrawdownUnder, 0.01, 'an inherited gate is overridden once');
});

// ── BAKE-2 ─────────────────────────────────────────────────────────────────────────────

test('BAKE-2 a persisted axis value is baked on load, warned, and survives save → load', () => {
  const { result: first, seen } = warnings(() => open(savedWithPersistedAxes(ARM)));
  assert.equal(first.cfg.params.some(p => isLiquidityAxisKey(p.name)), false,
    'the hidden key is gone from cfg.params');
  assert.equal(Object.keys(first.cfg.parameters).some(isLiquidityAxisKey), false,
    'and from the flat bag, or the resolver would apply it a second time on top of the bake');
  assert.equal(targetOf(paramOf(first.cfg, 'liquidityGraph'), 'reserve'), 2,
    'the arm\'s half, not the reset 1.0 the issue found');
  assert.ok(seen.some(m => m.includes(SCALE) && m.includes('#798')), 'and it says so');

  const hand = open(savedHandBaked());
  assert.equal(JSON.stringify(first.sim.state), JSON.stringify(hand.sim.state),
    'the baked run IS the arm');

  // The issue's failure was on the SECOND open: the app re-opening, or a Rebuild.
  const { result: again, seen: quiet } = warnings(() => open(save(first.cfg)));
  assert.equal(JSON.stringify(again.sim.state), JSON.stringify(hand.sim.state));
  assert.equal(quiet.some(m => m.includes('#798')), false, 'a baked file has nothing to say');
});

test('BAKE-2b a persisted identity value is dropped quietly and changes nothing', () => {
  const plan = open(settledPlan());
  const { result, seen } = warnings(() => open(savedWithPersistedAxes({ [SCALE]: 1, [SHIFT]: 0 })));
  assert.equal(result.cfg.params.some(p => isLiquidityAxisKey(p.name)), false);
  assert.equal(seen.some(m => m.includes('#798')), false);
  assert.equal(JSON.stringify(result.sim.state), JSON.stringify(plan.sim.state));
});

// ── BAKE-3 ─────────────────────────────────────────────────────────────────────────────

test('BAKE-3 a runner-injected value differing from the persisted one is the run, unbaked', () => {
  // An MC path / grid cell writes its own value into the flat bag. Baking the persisted 0.5
  // underneath a cell's 1.5 would run 0.75 — the cell must run at 1.5 of the AUTHORED graph.
  const saved = savedWithPersistedAxes({ [SCALE]: 0.5 });
  const cell = structuredClone(saved);
  cell.parameters = { [SCALE]: 1.5 };
  const { cfg, sim } = warnings(() => open(cell)).result;
  assert.equal(targetOf(paramOf(cfg, 'liquidityGraph'), 'reserve'), 4, 'the authored graph is untouched');
  assert.equal(cfg.parameters[SCALE], 1.5, 'the cell value stays in the bag');
  // By 2034 the run is on the bridge shape: its authored 6 years × the cell's 1.5.
  assert.equal(targetOf(sim.state.liquidityGraph, 'reserve'), 9, '6 × 1.5, not 6 × 0.5 × 1.5');
});

// ── BAKE-4 ─────────────────────────────────────────────────────────────────────────────

test('BAKE-4 buildVariant bakes the axis into the graph, byte-identical to the lever', () => {
  const base = settledPlan();
  const variant = buildVariant(base, { params: ARM });
  assert.equal(variant.params.some(p => isLiquidityAxisKey(p.name)), false, 'no hidden key written');
  assert.equal(targetOf(paramOf(variant, 'liquidityGraph'), 'reserve'), 2);
  assert.equal(targetOf(paramOf(base, 'liquidityGraph'), 'reserve'), 4, 'the base is not mutated');

  // The lever and the bake, on the same (bag) load path: byte-identical.
  const lever = loadScenarioSim({ params: { ...RUN, ...ARM }, ...SPAN });
  const { graphs } = bakeLiquidityAxes(RUN, ARM);
  const bakedBag = loadScenarioSim({ params: { ...RUN, ...graphs }, ...SPAN });
  assert.equal(JSON.stringify(bakedBag.sim.state), JSON.stringify(lever.sim.state),
    'the baked graph and the lever are the same run');

  // The variant, on the saved-file path, is the hand-baked plan — and stays it after a reload.
  const hand = JSON.stringify(open(savedHandBaked()).sim.state);
  const baked = open(variant);
  assert.equal(JSON.stringify(baked.sim.state), hand);
  assert.equal(JSON.stringify(open(save(baked.cfg)).sim.state), hand,
    'and it is still that run after a save and a reload');
});

// ── BAKE-5: the class guard ────────────────────────────────────────────────────────────

test('BAKE-5 every node-less generated param is baked by the loader and survives a reload', () => {
  // A generated key with a `node` is owned by a record: the record is its authority and the
  // harvest refreshes the param from it. A generated key WITHOUT one has no record to carry its
  // value across a save, so the loader must bake it somewhere that is saved — or it is the
  // #798 defect again. A new record-less family fails the first assertion and has to be taught
  // to `isLiquidityAxisKey` (or given a home of its own) before it can ship.
  const { cfg } = loadScenarioSim({ params: RUN, ...SPAN });
  const nodeLess = ScenarioParamGenerator.generate(cfg).filter(s => !s.node);
  assert.ok(nodeLess.length >= 4, 'the fixture exercises every leg-C family');
  for (const s of nodeLess) {
    assert.ok(isLiquidityAxisKey(s.key),
      `${s.key} is generated with no record and no bake — an authored value would be lost on reload`);
  }

  // A non-identity value per FAMILY, so a pool or clause added to the fixture is covered too.
  const armValue = (key) => key.startsWith('pool.') ? 0.5
    : key.endsWith('.threshold') ? 0.01 : key.endsWith('.dwell') ? 2
    : key.startsWith('shape.') ? -2 : undefined;
  for (const s of nodeLess) {
    const value = armValue(s.key);
    assert.notEqual(value, undefined, `${s.key}: give the class guard a non-identity value`);
    const plan = open(settledPlan());
    const { result: first } = warnings(() => open(savedWithPersistedAxes({ [s.key]: value })));
    const reloaded = open(save(first.cfg));
    assert.notEqual(JSON.stringify(reloaded.sim.state), JSON.stringify(plan.sim.state),
      `${s.key} = ${value} survives load → save → load as a different run`);
    assert.equal(JSON.stringify(reloaded.sim.state), JSON.stringify(first.sim.state),
      `${s.key}: the reload runs what the first load ran`);
  }
});

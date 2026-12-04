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
 * spending-stream.test.mjs — design 136 §7 (phase 1c, #813).
 *
 * A Monte Carlo `spending` path runs at `stream`: no journal is kept, and the spending
 * cube is built by a `SpendingCubeBuilder` the journal hands each entry to. Decision 5:
 * the streamed summary must EQUAL `summarizeSpendingForRun(buildSpendingCube(...))` of the
 * same path run at `diffs`, field for field and bit for bit. Compared as JSON (key order
 * included) and with `deepStrictEqual` (which tells -0 from 0 and NaN from null).
 *
 *   STREAM-1   goldens (static FX: the rate history comes from tax settlements)
 *   STREAM-2   MC paths of the default scenario (its own FX process), through the worker
 *   STREAM-3   the builder resets with the journal, and the journal refuses a rewind
 *   STREAM-4   the builder asks for a payload only where the cube reads one
 *
 * `scripts/lab/verify-spending-stream.mjs` runs the same comparison over every golden and
 * any plan file, at any number of seeds.
 */

import { test }   from 'node:test';
import assert     from 'node:assert/strict';

import { GOLDEN_SPECS }    from '../helpers/golden-specs.js';
import { buildGoldenCfg }  from '../helpers/golden-harness.js';
import { BaseScenario }    from '../../src/scenarios/base-scenario.js';
import { ScenarioLoader }  from '../../src/scenarios/scenario-loader.js';
import { ServiceRegistry } from '../../src/services/service-registry.js';
import { Journal, JournalEntry } from '../../src/simulation-framework/journal.js';
import { buildSpendingCube, SpendingCubeBuilder } from '../../src/finance/spending-reporting/spending-cube.js';
import { summarizeSpendingForRun } from '../../src/finance/spending-reporting/spending-distribution.js';
import { IntlRetirementMcRunner } from '../../src/finance/monte-carlo/intl-retirement-mc-runner.js';
import { perturbParams, buildIteration, spendingCubeOf } from '../../src/finance/monte-carlo/parallel/mc-worker-core.js';

const quiet = (fn) => {
  const { log, warn } = console;
  console.log = () => {}; console.warn = () => {};
  try { return fn(); } finally { console.log = log; console.warn = warn; }
};

/** Run a golden's cfg at `telemetry`, with a builder on the journal. */
function runGoldenAt(spec, telemetry) {
  ServiceRegistry.resetAll();
  const services = ServiceRegistry.getInstance();
  const cfg = buildGoldenCfg(spec);
  const scenario = new BaseScenario({
    context: services.simulationContext, initialState: cfg.initialState ?? {},
    simStart: new Date(cfg.simStart), simEnd: new Date(cfg.simEnd),
  });
  scenario.buildSim({ telemetry });
  const builder = scenario.sim.journal.addSink(new SpendingCubeBuilder());
  new ScenarioLoader().load(cfg, services);
  quiet(() => scenario.sim.stepTo(new Date(cfg.simEnd)));
  return { sim: scenario.sim, builder };
}

function assertSameSummary(streamed, posthoc, label) {
  assert.ok(posthoc, `${label}: the post-hoc cube is not empty`);
  assert.equal(JSON.stringify(streamed), JSON.stringify(posthoc), `${label}: JSON (and key order) equal`);
  assert.deepStrictEqual(streamed, posthoc, `${label}: field for field`);
}

const GOLDENS = ['cross-border-reference', 'au-dividend-cash'];

test('STREAM-1: on the goldens, the streamed summary is the post-hoc one exactly', () => {
  for (const name of GOLDENS) {
    const spec = GOLDEN_SPECS.find(s => s.name === name);
    const diffs  = runGoldenAt(spec, 'diffs');
    const stream = runGoldenAt(spec, 'stream');
    assert.equal(stream.sim.journal.journal.length, 0, `${name}: stream keeps no journal`);
    assert.ok(diffs.sim.journal.journal.length > 0);

    const posthoc  = summarizeSpendingForRun(buildSpendingCube({ journal: diffs.sim.journal, state: diffs.sim.state }));
    const streamed = summarizeSpendingForRun(stream.builder.finish({ state: stream.sim.state }));
    assertSameSummary(streamed, posthoc, name);
  }
});

test('STREAM-2: an MC spending path at stream equals the same path at diffs, post hoc', () => {
  const simStart = new Date(Date.UTC(2026, 0, 1)), simEnd = new Date(Date.UTC(2036, 0, 1));
  const { ctx } = new IntlRetirementMcRunner({ n: 3, simStart, simEnd, spending: true })._prepare();
  assert.equal(ctx.spending, true);

  for (const seed of [1, 2, 3]) {
    const params = perturbParams(ctx.base, seed - 1, ctx.variables, ctx.scenarioKind);
    const run = (telemetry) => quiet(() => {
      const { sim } = buildIteration(ctx, params, seed, { telemetry });
      sim.stepTo(simEnd);
      return sim;
    });
    const stream = run(null);   // the batch's own level
    const diffs  = run('diffs');
    assert.equal(stream.journal.retain, false, 'a spending path runs at stream');
    assert.equal(stream.journal.journal.length, 0);

    const posthoc = summarizeSpendingForRun(buildSpendingCube({
      journal: diffs.journal, state: diffs.state, services: null, currency: 'USD' }));
    assertSameSummary(summarizeSpendingForRun(spendingCubeOf(stream)), posthoc, `seed ${seed}`);
  }
});

/** An entry carrying one diff, as the engine writes it. */
const entry = (field, delta, { type = 'EXPENSE_DEBIT', data = null, date = '2030-01-15' } = {}) =>
  new JournalEntry({
    id: null, date: new Date(date), executionId: null, event: { type: 'E' },
    action: { instanceId: 'i', type, data }, reducer: { name: 'r' },
    stateDiff: [{ field, before: 100, after: 100 + delta, delta }],
    emittedInstanceIds: [], emittedTypes: [],
  });

test('STREAM-3: the builder resets with its journal; a journal with sinks refuses a rewind', () => {
  const journal = new Journal({ enabled: true, retain: false });
  const builder = journal.addSink(new SpendingCubeBuilder());
  journal.addEntry(entry('cash.balance', -10));
  assert.equal(builder.finish().rows.length, 1);

  journal.reset();
  assert.equal(builder.finish().rows.length, 0, 'a replay starts the fold over');
  assert.throws(() => journal.truncate(0, 0), /cannot be rewound/);

  const plain = new Journal({ enabled: true });
  plain.addEntry(entry('cash.balance', -10));
  plain.truncate(0, 0);
  assert.equal(plain.journal.length, 0);
  assert.equal(plain._seq, 0);
});

test('STREAM-4: the builder asks for a payload only where the cube reads one', () => {
  const b = new SpendingCubeBuilder();
  assert.equal(b.wantsPayload(entry('cash.balance', -10)), true, 'a debit is classified from its payload');
  assert.equal(b.wantsPayload(entry('cash.balance', 10)), false, 'a credit is not read');
  assert.equal(b.wantsPayload(entry('liquidityPools.p.balance', -10)), false, 'a derived readout is not read');
  assert.equal(b.wantsPayload(entry('metrics.netWorth', -10)), false, 'not a balance');
  assert.equal(b.wantsPayload(entry('metrics.x', 0, { type: 'US_TAX_SETTLE_APPLY' })), true,
    "a settlement's fxRate is the rate history of a static-FX run");
});

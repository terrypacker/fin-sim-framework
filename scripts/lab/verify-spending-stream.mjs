#!/usr/bin/env node
/*
 * Copyright (c) 2026 Terry Packer.
 * Licensed under the Apache License, Version 2.0 (the "License");
 * you may not use this file except in compliance with the License.
 * You may obtain a copy of the License at
 *     http://www.apache.org/licenses/LICENSE-2.0
 */

/**
 * verify-spending-stream.mjs — the gate of design 136 decision 5 (#813).
 *
 * A Monte Carlo `spending` path runs at `stream`: it keeps no journal, and its cube is built
 * by a `SpendingCubeBuilder` the journal hands each entry to. The gate: the streamed summary
 * must EQUAL `summarizeSpendingForRun(buildSpendingCube(...))` of the same path run at
 * `diffs`, field for field and bit for bit. This runs both for every golden (static FX: the
 * rate history comes from tax settlements) and for MC paths of a plan (its own FX process),
 * and reports any difference by field. It also times each level, for the no-slower rule.
 *
 * Usage:
 *   node scripts/lab/verify-spending-stream.mjs [--scenario plan.json] [--seeds 1,2,3] [--no-goldens]
 *
 * The unit test `tests/unit/spending-stream.test.mjs` runs the same comparison on two
 * goldens and three seeds of the default scenario.
 */

import { isDeepStrictEqual } from 'node:util';

import { parseFlags } from '../lib/cli.mjs';
import { quiet } from '../lib/run.mjs';
import { loadBaseConfig, describeSource } from '../lib/scenario-source.mjs';
import { buildMcConfig } from '../lib/mc.mjs';
import { GOLDEN_SPECS } from '../../tests/helpers/golden-specs.js';
import { buildGoldenCfg } from '../../tests/helpers/golden-harness.js';
import { BaseScenario } from '../../src/scenarios/base-scenario.js';
import { ScenarioLoader } from '../../src/scenarios/scenario-loader.js';
import { ServiceRegistry } from '../../src/services/service-registry.js';
import { IntlRetirementMcRunner } from '../../src/finance/monte-carlo/intl-retirement-mc-runner.js';
import { perturbParams, buildIteration, spendingCubeOf } from '../../src/finance/monte-carlo/parallel/mc-worker-core.js';
import { buildSpendingCube, SpendingCubeBuilder } from '../../src/finance/spending-reporting/spending-cube.js';
import { summarizeSpendingForRun } from '../../src/finance/spending-reporting/spending-distribution.js';

const opts = parseFlags(process.argv.slice(2), {
  usage: 'node scripts/lab/verify-spending-stream.mjs [--scenario plan.json] [--seeds 1,2,3] [--no-goldens]\n\n'
       + 'verify-spending-stream — the streamed spending summary equals the post-hoc cube (design 136 §7).',
  scenario:  { type: 'string', help: 'plan to run MC paths of (default: the built-in synthetic scenario)' },
  index:     { type: 'number', default: 0, help: 'which scenario inside that file' },
  seeds:     { type: 'list',   default: [1, 2, 3, 4, 5], help: 'MC path seeds (1-based) to compare' },
  noGoldens: { type: 'flag',   help: 'skip the goldens' },
});

/** The first differing paths between two summaries, as `path: a ≠ b`. */
function differences(a, b, path = '', out = []) {
  if (out.length >= 10) return out;
  if (Object.is(a, b)) return out;
  if (a && b && typeof a === 'object' && typeof b === 'object') {
    const ka = Object.keys(a), kb = Object.keys(b);
    if (ka.join() !== kb.join()) out.push(`${path || '.'}: keys [${ka}] ≠ [${kb}]`);
    for (const k of new Set([...ka, ...kb])) differences(a[k], b[k], `${path}.${k}`, out);
    return out;
  }
  out.push(`${path || '.'}: ${JSON.stringify(a)} ≠ ${JSON.stringify(b)}`);
  return out;
}

let failures = 0;
function compare(label, streamed, posthoc, ms) {
  // Both null is the same answer — a run with no debits has no cube either way — but say
  // so, because a level that silently produced nothing would look the same.
  const same = JSON.stringify(streamed) === JSON.stringify(posthoc) && isDeepStrictEqual(streamed, posthoc);
  const timing = `diffs ${ms.diffs.toFixed(0)} ms · stream ${ms.stream.toFixed(0)} ms`;
  const note = same && posthoc == null ? '  (no debits: both null)' : '';
  console.log(`${same ? 'SAME' : 'DIFF'}  ${label.padEnd(44)} ${timing}${note}`);
  if (!same) {
    failures++;
    for (const d of differences(streamed, posthoc)) console.log(`      ${d}`);
  }
}

const timed = (fn) => { const t = performance.now(); const v = fn(); return [v, performance.now() - t]; };

// ─── the goldens ──────────────────────────────────────────────────────────────

function runGoldenAt(spec, telemetry) {
  ServiceRegistry.resetAll();
  const services = ServiceRegistry.getInstance();
  const cfg = buildGoldenCfg(spec);
  const scenario = new BaseScenario({
    context: services.simulationContext, initialState: cfg.initialState ?? {},
    simStart: new Date(cfg.simStart), simEnd: new Date(cfg.simEnd),
  });
  scenario.buildSim({ telemetry });
  const builder = telemetry === 'stream' ? scenario.sim.journal.addSink(new SpendingCubeBuilder()) : null;
  new ScenarioLoader().load(cfg, services);
  quiet(() => scenario.sim.stepTo(new Date(cfg.simEnd)));
  const sim = scenario.sim;
  const cube = builder ? builder.finish({ state: sim.state }) : buildSpendingCube({ journal: sim.journal, state: sim.state });
  return summarizeSpendingForRun(cube);
}

if (!opts.noGoldens) {
  console.log(`\n${GOLDEN_SPECS.length} goldens`);
  for (const spec of GOLDEN_SPECS) {
    const [posthoc, diffsMs]  = timed(() => runGoldenAt(spec, 'diffs'));
    const [streamed, streamMs] = timed(() => runGoldenAt(spec, 'stream'));
    compare(spec.name, streamed, posthoc, { diffs: diffsMs, stream: streamMs });
  }
}

// ─── MC paths of a plan ─────────────────────────────────────────────────────────

const source = loadBaseConfig({ file: opts.scenario, index: opts.index });
const cfg = source.cfg;
const { mcConfig, shocks } = quiet(() => buildMcConfig(cfg, { recentre: true }));
const simStart = new Date(cfg.simStart), simEnd = new Date(cfg.simEnd);
const runner = new IntlRetirementMcRunner({ n: 1, mcConfig, cfgTemplate: cfg, simStart, simEnd, spending: true });
const { ctx } = quiet(() => runner._prepare({ shocks }));
const seeds = opts.seeds.map(Number).filter(Number.isInteger);

console.log(`\n${describeSource(source)} — MC paths, seeds ${seeds.join(', ')}`);
for (const seed of seeds) {
  const params = perturbParams(ctx.base, seed - 1, ctx.variables, ctx.scenarioKind);
  const run = (telemetry) => quiet(() => {
    const { sim } = buildIteration(ctx, params, seed, { telemetry });
    sim.stepTo(simEnd);
    return telemetry === 'diffs'
      ? summarizeSpendingForRun(buildSpendingCube({ journal: sim.journal, state: sim.state, services: null, currency: 'USD' }))
      : summarizeSpendingForRun(spendingCubeOf(sim));
  });
  const [posthoc, diffsMs]   = timed(() => run('diffs'));
  const [streamed, streamMs] = timed(() => run(null));
  compare(`seed ${seed}`, streamed, posthoc, { diffs: diffsMs, stream: streamMs });
}

console.log(failures ? `\n${failures} DIFFERENT — decision 5 says investigate, never tolerate` : '\nall equal');
process.exitCode = failures ? 1 : 0;

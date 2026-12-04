#!/usr/bin/env node
/*
 * Copyright (c) 2026 Terry Packer.
 * Licensed under the Apache License, Version 2.0 (the "License");
 * you may not use this file except in compliance with the License.
 * You may obtain a copy of the License at
 *     http://www.apache.org/licenses/LICENSE-2.0
 */

/**
 * perf-path.mjs — what one path costs, headless. Design 136 §9.1 (#815).
 *
 * Runs one path of a plan `--reps` times at one telemetry level and reports the median and
 * fastest wall time, the heap the finished path still holds, events, reducer runs,
 * ns per reducer run, and the work counts the CI gates check (design 136 §9.2,
 * `tests/unit/work-count-gates.test.mjs`).
 *
 *   node scripts/lab/perf-path.mjs [--scenario plan.json] [--telemetry off|journal|metrics|diffs|stream|full]
 *                                  [--undo] [--reps 5] [--profile] [--ab <other-tree> [--rounds 3]]
 *
 * --scenario  defaults to the built-in synthetic plan, so the probe runs anywhere. A real
 *             plan is passed by path and never committed.
 * --profile   one more path under the V8 profiler: where the time goes by function, and
 *             the state-utils time attributed to the engine function that called it (the
 *             attribution design 136 §2 was built from). V8 names the calling function, not
 *             the line of the call.
 * --ab DIR    the no-slower check. Runs the same plan in THIS tree and in DIR (another
 *             checkout, e.g. `git worktree add ../main-wt main`), alternating child
 *             processes `--rounds` times so drift on the machine lands on both sides, and
 *             reports the median of each side and the difference. DIR needs only `src/`;
 *             the probe itself runs from this tree. Work counts show as "—" for a tree
 *             that predates them.
 *
 * Timing is for people. CI gates count work instead (§9.2): a wall-clock threshold flakes.
 */

import { spawnSync } from 'node:child_process';
import { mkdtempSync, writeFileSync, rmSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve, dirname, relative, basename } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

import { parseFlags } from '../lib/cli.mjs';
import { loadBaseConfig, describeSource } from '../lib/scenario-source.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const THIS_TREE = resolve(HERE, '../..');
const LEVELS = ['off', 'journal', 'metrics', 'diffs', 'stream', 'full'];

const opts = parseFlags(process.argv.slice(2), {
  usage: 'node scripts/lab/perf-path.mjs [--scenario plan.json] [--telemetry off|journal|metrics|diffs|stream|full]\n'
       + '                               [--undo] [--reps 5] [--profile] [--ab <other-tree> [--rounds 3]]\n\n'
       + 'perf-path — what one path costs, headless (design 136 §9.1).',
  scenario:  { type: 'string', help: 'plan to run (default: the built-in synthetic plan)' },
  index:     { type: 'number', default: 0, help: 'which scenario inside that file' },
  telemetry: { type: 'string', default: 'off', help: `telemetry level: ${LEVELS.join('|')}` },
  undo:      { type: 'flag',   help: 'keep the undo log (design 139), as the workbench does' },
  reps:      { type: 'number', default: 5, help: 'paths to time; the first warms the JIT and is dropped when reps > 1' },
  profile:   { type: 'flag',   help: 'profile one more path: top functions, and state-utils time by the engine function that called it' },
  ab:        { type: 'string', help: 'another checkout to compare against, alternating child processes' },
  rounds:    { type: 'number', default: 3, help: 'with --ab: how many times to alternate the two trees' },
  tree:      { type: 'string', help: '(internal) the tree whose src/ runs the path' },
  json:      { type: 'flag',   help: '(internal) print one JSON result line' },
});

if (!LEVELS.includes(opts.telemetry)) {
  console.error(`--telemetry must be one of ${LEVELS.join(', ')}; got '${opts.telemetry}'`);
  process.exit(2);
}

// ─── the parent: re-run as a child with --expose-gc, or alternate two trees ────────

if (opts.ab || typeof globalThis.gc !== 'function') {
  const source = loadBaseConfig({ file: opts.scenario, index: opts.index });
  // One cfg file for every child, so both trees run byte-identical input.
  const dir = mkdtempSync(join(tmpdir(), 'perf-path-'));
  const cfgFile = join(dir, 'plan.json');
  writeFileSync(cfgFile, JSON.stringify({ scenarios: [source.cfg] }));

  const child = (tree) => {
    const args = ['--expose-gc', fileURLToPath(import.meta.url), '--scenario', cfgFile,
      '--telemetry', opts.telemetry, '--reps', String(opts.reps), '--tree', tree, '--json',
      ...(opts.undo ? ['--undo'] : []), ...(opts.profile && !opts.ab ? ['--profile'] : [])];
    const r = spawnSync(process.execPath, args, {
      encoding: 'utf8', maxBuffer: 64 * 1024 * 1024,
      env: { ...process.env, JOURNAL_STRICT: process.env.JOURNAL_STRICT ?? 'off' },
    });
    const line = (r.stdout ?? '').trim().split('\n').filter(l => l.startsWith('{')).pop();
    if (r.status !== 0 || !line) {
      process.stderr.write(r.stderr ?? '');
      throw new Error(`perf-path child failed in ${tree} (exit ${r.status})`);
    }
    return JSON.parse(line);
  };

  try {
    console.log(`\n${describeSource(source)} · telemetry ${opts.telemetry}${opts.undo ? ' + undo' : ''}`
      + ` · ${opts.reps} rep(s) a process · JOURNAL_STRICT=${process.env.JOURNAL_STRICT ?? 'off'}`);
    if (!opts.ab) {
      report(child(THIS_TREE));
    } else {
      const other = resolve(opts.ab);
      if (!existsSync(join(other, 'src'))) throw new Error(`--ab ${other}: no src/ there`);
      const runs = { a: [], b: [] };
      for (let round = 0; round < opts.rounds; round++) {
        runs.a.push(child(THIS_TREE));
        runs.b.push(child(other));
      }
      compare(runs, THIS_TREE, other);
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
  process.exit(0);
}

// ─── the child: run the path ───────────────────────────────────────────────────────

const tree = resolve(opts.tree ?? THIS_TREE);
const imp = (p) => import(pathToFileURL(join(tree, p)).href);
const { ServiceRegistry } = await imp('src/services/service-registry.js');
const { BaseScenario }    = await imp('src/scenarios/base-scenario.js');
const { ScenarioLoader }  = await imp('src/scenarios/scenario-loader.js');
const counters = existsSync(join(tree, 'src/simulation-framework/work-counters.js'))
  ? await imp('src/simulation-framework/work-counters.js') : null;

const { cfg } = loadBaseConfig({ file: opts.scenario, index: opts.index });

const silence = (fn) => {
  const { log, warn, info } = console;
  console.log = console.warn = console.info = () => {};
  try { return fn(); } finally { console.log = log; console.warn = warn; console.info = info; }
};

/** Build, load and run one path. Returns the sim, its wall time, and the work counts. */
function runPath({ count = true } = {}) {
  ServiceRegistry.resetAll();
  const services = ServiceRegistry.getInstance();
  const scenario = new BaseScenario({
    context: services.simulationContext, initialState: structuredClone(cfg.initialState ?? {}),
    simStart: new Date(cfg.simStart), simEnd: new Date(cfg.simEnd),
  });
  scenario.buildSim({ telemetry: opts.telemetry, undo: opts.undo });
  new ScenarioLoader().load(structuredClone(cfg), services);
  counters?.resetWork({ on: count });
  const t = performance.now();
  silence(() => scenario.sim.stepTo(new Date(cfg.simEnd)));
  const ms = performance.now() - t;
  const work = counters ? counters.workSnapshot() : null;
  counters?.resetWork({ on: false });
  return { sim: scenario.sim, ms, work };
}

const times = [];
let held = [], last = null;
for (let i = 0; i < Math.max(1, opts.reps); i++) {
  globalThis.gc(); const h0 = process.memoryUsage().heapUsed;
  // Timed with the counters OFF: the timing is of the engine as it ships.
  const r = runPath({ count: false });
  globalThis.gc(); held.push((process.memoryUsage().heapUsed - h0) / 1e6);
  times.push(r.ms);
  last = r;
}
// One more, untimed path for the work counts: the sim is deterministic, so they are this
// path's counts exactly.
last = { ...last, work: counters ? runPath({ count: true }).work : null };
// The first path pays for the JIT; drop it when there is more than one.
const kept = times.length > 1 ? times.slice(1) : times;
const keptHeld = held.length > 1 ? held.slice(1) : held;
const sorted = [...kept].sort((a, b) => a - b);
const sim = last.sim;
const result = {
  tree,
  medianMs: sorted[Math.floor(sorted.length / 2)],
  minMs: sorted[0],
  heldMb: keptHeld.reduce((a, b) => a + b, 0) / keptHeld.length,
  events: sim.eventExecutions,
  reducers: sim.reducerExecutions,
  work: last.work,
  profile: opts.profile ? await profilePath() : null,
};
result.nsPerReducer = result.reducers ? (result.medianMs * 1e6) / result.reducers : null;
console.log(JSON.stringify(result));

/**
 * One more path under the V8 sampling profiler, with the work counters off. Self time by
 * function, and every sample inside state-utils.js charged to the first frame above it
 * that is NOT in state-utils.js — the engine function that asked for the copy or the diff.
 */
async function profilePath() {
  const { Session } = await import('node:inspector/promises');
  const session = new Session();
  session.connect();
  await session.post('Profiler.enable');
  await session.post('Profiler.setSamplingInterval', { interval: 100 });
  await session.post('Profiler.start');
  runPath({ count: false });   // the counters would show up in the profile
  const { profile } = await session.post('Profiler.stop');
  session.disconnect();

  const byId = new Map(profile.nodes.map(n => [n.id, n]));
  const parent = new Map();
  for (const n of profile.nodes) for (const c of n.children ?? []) parent.set(c, n.id);
  const self = new Map();
  for (let i = 0; i < profile.samples.length; i++) {
    self.set(profile.samples[i], (self.get(profile.samples[i]) ?? 0) + (profile.timeDeltas[i] ?? 0));
  }

  const label = (n) => {
    const f = n.callFrame;
    const file = f.url ? relative(tree, fileURLToPath(f.url.startsWith('file:') ? f.url : pathToFileURL(f.url).href)) : '(native)';
    return `${f.functionName || '(anonymous)'}  ${file}:${f.lineNumber + 1}`;
  };
  const inStateUtils = (n) => basename(n.callFrame.url ?? '') === 'state-utils.js';

  let total = 0, stateUtils = 0;
  const fnSelf = new Map(), sites = new Map();
  for (const [id, us] of self) {
    const n = byId.get(id);
    total += us;
    // The profiler's own frames (node:inspector) and idle time are not the path.
    if (n.callFrame.functionName === '(idle)' || n.callFrame.functionName === '(program)'
      || (n.callFrame.url ?? '').startsWith('node:')) { total -= us; continue; }
    fnSelf.set(label(n), (fnSelf.get(label(n)) ?? 0) + us);
    if (inStateUtils(n)) {
      stateUtils += us;
      let p = parent.get(id);
      while (p != null && inStateUtils(byId.get(p))) p = parent.get(p);
      const site = p != null ? label(byId.get(p)) : '(root)';
      sites.set(site, (sites.get(site) ?? 0) + us);
    }
  }
  const top = (m, k) => [...m].sort((a, b) => b[1] - a[1]).slice(0, k).map(([name, us]) => ({ name, ms: us / 1000 }));
  return { totalMs: total / 1000, stateUtilsMs: stateUtils / 1000, topFunctions: top(fnSelf, 15), stateUtilsSites: top(sites, 10) };
}

// ─── reporting (parent) ─────────────────────────────────────────────────────────────

function fmtWork(w) {
  if (!w) return '—  (this tree has no work counters)';
  const share = w.keysCaptured ? `${((w.keysWalked / w.keysCaptured) * 100).toFixed(1)}% of keys walked` : 'no reducer diffs';
  return `cloneState ${w.cloneState} · snapshotForDiff ${w.snapshotForDiff} · diffStates ${w.diffStates}`
    + ` · reducer diffs ${w.reducerDiffs} (${share}) · event diffs ${w.eventDiffs}`;
}

function report(r) {
  console.log(`\n  time      median ${r.medianMs.toFixed(0)} ms · fastest ${r.minMs.toFixed(0)} ms`);
  console.log(`  held      ~${r.heldMb.toFixed(1)} MB of heap still held by the finished path`);
  console.log(`  path      ${r.events} events · ${r.reducers} reducer runs · ${r.nsPerReducer?.toFixed(0)} ns a reducer run`);
  console.log(`  work      ${fmtWork(r.work)}`);
  if (r.profile) {
    const p = r.profile;
    console.log(`\n  profile   ${p.totalMs.toFixed(0)} ms sampled · state-utils ${p.stateUtilsMs.toFixed(0)} ms`
      + ` (${((p.stateUtilsMs / p.totalMs) * 100).toFixed(0)}%)`);
    console.log('\n  top functions, self time');
    for (const f of p.topFunctions) console.log(`    ${f.ms.toFixed(0).padStart(6)} ms  ${f.name}`);
    console.log('\n  state-utils time by the engine function that called it');
    if (!p.stateUtilsSites.length) console.log('    (none)');
    for (const f of p.stateUtilsSites) console.log(`    ${f.ms.toFixed(0).padStart(6)} ms  ${f.name}`);
  }
  console.log('');
}

function compare(runs, a, b) {
  const med = (xs) => { const s = [...xs].sort((x, y) => x - y); return s[Math.floor(s.length / 2)]; };
  const side = (rs) => ({ ms: med(rs.map(r => r.medianMs)), min: Math.min(...rs.map(r => r.minMs)),
    held: med(rs.map(r => r.heldMb)), last: rs[rs.length - 1] });
  const A = side(runs.a), B = side(runs.b);
  const row = (name, s, tree) => console.log(
    `  ${name}  ${s.ms.toFixed(0).padStart(6)} ms median · ${s.min.toFixed(0).padStart(6)} ms fastest`
    + ` · ~${s.held.toFixed(1)} MB held   ${tree}`);
  console.log('');
  row('A (this tree)', A, 'this tree');
  row('B (--ab)     ', B, opts.ab);
  const d = (A.ms - B.ms) / B.ms;
  console.log(`\n  A vs B   ${d >= 0 ? '+' : ''}${(d * 100).toFixed(1)}% median time`
    + `   (per-round medians A: ${runs.a.map(r => r.medianMs.toFixed(0)).join(', ')}`
    + ` · B: ${runs.b.map(r => r.medianMs.toFixed(0)).join(', ')})`);
  console.log(`  path     A ${A.last.events} events / ${A.last.reducers} reducer runs · B ${B.last.events} / ${B.last.reducers}`
    + (A.last.events !== B.last.events || A.last.reducers !== B.last.reducers ? '   ** the trees ran different paths **' : ''));
  console.log(`  work A   ${fmtWork(A.last.work)}`);
  console.log(`  work B   ${fmtWork(B.last.work)}\n`);
}

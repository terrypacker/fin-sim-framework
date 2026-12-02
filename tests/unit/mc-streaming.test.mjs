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
 * mc-streaming.test.mjs — design 138 §3, §5.2 (STREAM-1, STREAM-3).
 *
 * Paths are index-seeded, so the first k paths of an n-path batch ARE a k-path batch. A
 * stopped run, and every partial result streamed on the way, must equal an ordinary
 * n = k run in every field but `summary.stopped`. That holds serially and on the pool,
 * where paths finish out of order and the result is cut at the contiguous index prefix.
 */

import { test, describe } from 'node:test';
import assert             from 'node:assert/strict';

import { IntlRetirementMcRunner } from '../../src/finance/monte-carlo/intl-retirement-mc-runner.js';
import { IntlRetirementScenario } from '../../src/scenarios/intl-retirement-scenario.js';
import { McWorkerPool }           from '../../src/finance/monte-carlo/parallel/mc-worker-pool.js';
import { WorkerPool, CANCELLED }  from '../../src/finance/parallel/worker-pool.js';
import { nodeMcSpawn }            from './helpers/node-mc-spawn.mjs';

const SIM_END = new Date(Date.UTC(2030, 0, 1));

function runner({ n = 6, ...opts } = {}) {
  const cfgTemplate = IntlRetirementScenario.buildDefaultConfig(
    { fxProcessModel: 'NONE' }, undefined, SIM_END);
  return new IntlRetirementMcRunner({ n, simEnd: SIM_END, cfgTemplate, ...opts });
}

const nodePool = (size) => new McWorkerPool({ size, spawn: nodeMcSpawn() });

/** The result with `summary.stopped` removed: the one field a stop adds. */
function sansStopped({ runs, summary }) {
  const { stopped: _s, ...rest } = summary;
  return { runs, summary: rest };
}

describe('Streaming Monte Carlo (design 138)', () => {
  test('STREAM-1a (serial): a run stopped at k equals an n = k run', async () => {
    const ac = new AbortController();
    const stopped = await runner({ n: 6 }).run({}, (done) => { if (done === 3) ac.abort(); }, { signal: ac.signal });
    assert.deepEqual(stopped.summary.stopped, { at: 3, of: 6 });
    const three = await runner({ n: 3 }).run();
    assert.equal(three.summary.stopped, undefined, 'an unstopped run carries no stop record');
    assert.deepStrictEqual(sansStopped(stopped), three);
  });

  test('STREAM-1b (pool): a stop keeps the dispatched prefix, and it equals an n = k run', async () => {
    const pool = nodePool(2);
    try {
      const ac = new AbortController();
      const stopped = await runner({ n: 8, workerPool: pool })
        .run({}, (done) => { if (done === 2) ac.abort(); }, { signal: ac.signal });
      const k = stopped.summary.stopped.at;
      assert.ok(k >= 2 && k < 8, `stopped at ${k}`);
      assert.deepStrictEqual(stopped.runs.map(r => r.seed), Array.from({ length: k }, (_, i) => i + 1),
        'a contiguous prefix of seeds');
      const exact = await runner({ n: k }).run();
      assert.deepStrictEqual(sansStopped(stopped), exact);
    } finally {
      pool.terminate();
    }
  });

  test('STREAM-1c (pool): every partial result equals an n = k run, and k only grows', async () => {
    const pool = nodePool(3);
    const partials = new Map();
    let last = 0;
    try {
      const full = await runner({ n: 6, workerPool: pool }).run({}, undefined, {
        onPartial: (k, build) => {
          assert.ok(k > last, `prefix grew ${last} → ${k}`);
          last = k;
          partials.set(k, build());
        },
      });
      assert.equal(last, 6);
      assert.equal(full.summary.stopped, undefined);
      assert.deepStrictEqual(partials.get(6), full, 'the last partial is the result');
    } finally {
      pool.terminate();
    }
    for (const [k, partial] of partials) {
      if (k === 6) continue;
      assert.deepStrictEqual(partial, await runner({ n: k }).run(), `partial at ${k}`);
    }
  });

  test('STREAM-3a: a cancelled batch leaves the pool usable for the next one', async () => {
    const pool = nodePool(2);
    try {
      const ac = new AbortController();
      await runner({ n: 8, workerPool: pool }).run({}, (done) => { if (done === 1) ac.abort(); }, { signal: ac.signal });
      const after = await runner({ n: 4, workerPool: pool }).run();
      assert.deepStrictEqual(after, await runner({ n: 4 }).run());
    } finally {
      pool.terminate();
    }
  });

  test('STREAM-3b: abort resolves queued tasks as CANCELLED; in-flight ones still return; callbacks skip cancelled', async () => {
    // A fake worker that answers only when told to, so what is in flight at the abort is exact.
    const handles = [];
    const spawn = () => {
      let on = null;
      const h = {
        sent: [],
        postMessage: (m) => { if (m.type === 'task') h.sent.push(m); },
        onMessage: (fn) => { on = fn; },
        reply: (m) => on({ taskId: m.taskId, result: m.payload * 10 }),
        terminate: () => {},
      };
      handles.push(h);
      return h;
    };
    const pool = new WorkerPool({ size: 2, spawn });
    const ac = new AbortController();
    const results = [];
    const p = pool.mapTasks([0, 1, 2, 3, 4], 't', { signal: ac.signal, onResult: (i, r) => results.push([i, r]) });
    assert.equal(handles.flatMap(h => h.sent).length, 2, 'two in flight, three queued');
    ac.abort();
    for (const h of handles) for (const m of h.sent) h.reply(m);
    const out = await p;
    assert.deepEqual(out, [0, 10, CANCELLED, CANCELLED, CANCELLED]);
    assert.deepEqual(results.sort(), [[0, 0], [1, 10]]);
    // And the pool still works.
    const q = pool.mapTasks([7], 't');
    const h = handles.find(x => x.sent.some(m => m.payload === 7));
    h.reply(h.sent.find(m => m.payload === 7));
    assert.deepEqual(await q, [70]);
  });
});

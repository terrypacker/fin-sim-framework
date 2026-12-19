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
 * worker-pool-failure.test.mjs — what a worker-level error does to the shared pool.
 *
 * A browser worker whose module never loaded reports a bare `Event` with no message,
 * which used to surface as "Error: [object Event]" and fail every later run until the
 * page reloaded. The pool now names the failure, terminates the dead workers, and
 * recovers on the next `setContext`. Fake in-process workers stand in for real ones:
 * what is under test is the pool's bookkeeping, not a thread.
 */

import { test, describe } from 'node:test';
import assert             from 'node:assert/strict';

import { WorkerPool, workerError } from '../../src/finance/parallel/worker-pool.js';
import { RolloutWorkerPool }       from '../../src/finance/optimization/parallel/rollout-worker-pool.js';

/**
 * A spawn whose workers echo `payload * 2` once they hold a context, and remember
 * their handlers so a test can fire an error at them.
 */
function fakeSpawn() {
  const spawned = [];
  const spawn = () => {
    const w = { ctx: null, terminated: false, onMsg: null, onErr: null, held: [] };
    w.handle = {
      postMessage: (m) => {
        if (m.type === 'init') { w.ctx = m.ctx; return; }
        if (m.type === 'task') w.held.push(m);   // answered by `flush`
      },
      onMessage: (cb) => { w.onMsg = cb; },
      onError:   (cb) => { w.onErr = cb; },
      terminate: () => { w.terminated = true; },
    };
    spawned.push(w);
    return w.handle;
  };
  /** Answer held tasks (async, like a real worker) until none is left: an answer can
   *  dispatch a queued task to a worker already visited. */
  const flush = () => new Promise((r) => setTimeout(() => {
    const live = () => spawned.filter(w => !w.terminated && w.held.length);
    for (let ws = live(); ws.length; ws = live()) {
      for (const w of ws) {
        for (const m of w.held.splice(0)) {
          w.onMsg({ taskId: m.taskId, result: w.ctx == null ? 'NO CONTEXT' : m.payload * 2 });
        }
      }
    }
    r();
  }, 0));
  return { spawn, spawned, flush };
}

/** A browser module-script load failure: a plain Event, no message. */
const loadFailure = () => new Event('error');

describe('WorkerPool failure and recovery', () => {
  test('a bare Event names a script that did not load, not "[object Event]"', () => {
    const e = workerError(loadFailure());
    assert.ok(e instanceof Error);
    assert.doesNotMatch(e.message, /object Event/);
    assert.match(e.message, /failed to start/);
    assert.match(e.message, /reload the page/);
  });

  test('an ErrorEvent-like report keeps its message and location', () => {
    const e = workerError({ type: 'error', message: 'Uncaught TypeError: x is undefined',
      filename: 'mc-worker-core.js', lineno: 42 });
    assert.equal(e.message, 'Worker error: Uncaught TypeError: x is undefined (mc-worker-core.js:42)');
  });

  test('an Error passes through unchanged', () => {
    const err = new Error('boom');
    assert.equal(workerError(err), err);
  });

  test('a worker error rejects the run, terminates the workers, and setContext recovers', async () => {
    const { spawn, spawned, flush } = fakeSpawn();
    const pool = new WorkerPool({ size: 2, spawn });
    pool.setContext({ k: 1 });
    const run = pool.mapTasks([1, 2, 3], 'iteration');
    for (const w of spawned) w.onErr(loadFailure());   // every worker reports it
    await assert.rejects(run, /failed to start/);
    assert.ok(spawned.every(w => w.terminated), 'the dead workers are terminated');

    // Without a new context the pool stays failed, and spawns nothing.
    await assert.rejects(pool.mapTasks([4], 'iteration'), /failed to start/);
    assert.equal(spawned.length, 2);

    // The next run's broadcast respawns fresh workers that hold the context.
    pool.setContext({ k: 2 });
    assert.equal(spawned.length, 4);
    const next = pool.mapTasks([1, 2, 3], 'iteration');
    await flush();
    assert.deepEqual(await next, [2, 4, 6]);
    pool.terminate();
  });

  test('a late error from an already-terminated worker does not fail the fresh pool', async () => {
    const { spawn, spawned, flush } = fakeSpawn();
    const pool = new WorkerPool({ size: 1, spawn });
    pool.setContext({});
    spawned[0].onErr(loadFailure());
    pool.setContext({});
    spawned[0].onErr(loadFailure());                    // stale: from the old set
    const run = pool.mapTasks([5], 'iteration');
    await flush();
    assert.deepEqual(await run, [10]);
    pool.terminate();
  });

  test('a rollout pool re-broadcasts the SAME problem after a failure', () => {
    const { spawn, spawned } = fakeSpawn();
    const pool = new RolloutWorkerPool({ size: 1, spawn });
    const problem = {
      _cfgTemplate: () => ({}), _resolveBase: () => ({}), variables: [],
      simStart: null, simEnd: null, initialState: null, horizonYears: 1, objective: {},
    };
    pool.setProblem(problem);
    spawned[0].onErr(loadFailure());
    pool.setProblem(problem);                             // ref-dedup must not skip this
    assert.equal(spawned.length, 2);
    assert.ok(spawned[1].ctx, 'the fresh worker got the context');
    pool.terminate();
  });
});

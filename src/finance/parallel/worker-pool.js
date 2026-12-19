/*
 * Copyright (c) 2026 Terry Packer.
 *
 * Licensed under the Apache License, Version 2.0 (the "License");
 * you may not use this file except in compliance with the License.
 * You may obtain a copy of the License at
 *
 *     http://www.apache.org/licenses/LICENSE-2.0
 */

const MAX_POOL = 8;

/**
 * What a task cancelled before it was sent resolves to (design 138 §5.2). A marker rather
 * than a rejection: a stop is not an error, and `Promise.all` must still settle with every
 * result that did land.
 */
export const CANCELLED = Object.freeze({ cancelled: true });

/**
 * Turn whatever a worker's `error` event delivered into an Error that says what happened.
 *
 * A browser worker reports two different things on `error`. An exception thrown inside
 * it arrives as an `ErrorEvent` carrying a message, file and line. A script that never
 * loaded (the module fetch failed, as it does when the dev server has stopped or
 * restarted under an open page) arrives as a bare `Event` with no message at all, which
 * `String()` renders as the useless "[object Event]".
 */
export function workerError(err) {
  if (err instanceof Error) return err;
  if (err?.message) {
    const where = err.filename ? ` (${err.filename}:${err.lineno ?? '?'})` : '';
    return new Error(`Worker error: ${err.message}${where}`);
  }
  if (err && typeof err === 'object' && 'type' in err) {
    return new Error('A worker failed to start: its script did not load. If the dev server '
      + 'was stopped or restarted since this page loaded, reload the page.');
  }
  return new Error(`Worker error: ${String(err)}`);
}

/** Pool size: one worker per core, capped, with a conservative fallback. */
export function defaultPoolSize() {
  const c = (typeof navigator !== 'undefined' && navigator.hardwareConcurrency) || 4;
  return Math.max(1, Math.min(c, MAX_POOL));
}

/**
 * WorkerPool — the environment-agnostic half of the rollout pool (design 46 Phase
 * 0.5), extracted so Monte Carlo can reuse it without depending on the optimizer.
 *
 * The pool knows only three things, none of them domain-specific:
 *
 *   1. `spawn()` returns a normalized handle `{ postMessage, onMessage, onError?,
 *      terminate }`. The browser subclass wraps a Vite module worker; tests inject a
 *      `node:worker_threads` spawn, which is what keeps `node:worker_threads` out of
 *      the production bundle.
 *   2. The heavy shared context is broadcast ONCE via `setContext` as
 *      `{ type: 'init', ctx }`; per task only a small payload travels. Per-worker
 *      message ORDER guarantees a worker processes `init` before any `task`.
 *   3. Tasks carry a `taskId`, so completion order is irrelevant — `mapTasks`
 *      resolves each payload's promise by id and returns results in the CALLER's
 *      order. A domain that wants completion-order feedback asks for it explicitly
 *      via `onSettled`, which fires as each result lands.
 *
 * A worker-level error fails the pool: every pending and queued task rejects, and so
 * does everything submitted afterwards. That is deliberate — a worker that failed to
 * build its resident context would otherwise return quietly wrong answers. The dead
 * workers are terminated at once, and the next `setContext` clears the failure and
 * spawns fresh ones, so a long-lived owner recovers on its next run instead of failing
 * until the page reloads. Only `setContext` recovers: a fresh worker holds no context,
 * so tasks without a new broadcast would run against nothing.
 */
export class WorkerPool {
  constructor({ size, spawn } = {}) {
    if (typeof spawn !== 'function') throw new Error('WorkerPool: `spawn` is required');
    this._size    = size ?? defaultPoolSize();
    this._spawn   = spawn;
    this._handles = null;            // lazily started
    this._idle    = [];
    this._queue   = [];              // { payload, kind, opts, resolve, reject }
    this._pending = new Map();       // taskId → { resolve, reject, handle }
    this._taskId  = 0;
    this._context = null;
    this._fatal   = null;            // a worker-level error fails the pool until setContext
  }

  /** Number of workers this pool will run (spawned lazily on first use). */
  get size() { return this._size; }

  _start() {
    if (this._handles) return;
    this._handles = [];
    for (let i = 0; i < this._size; i++) {
      const h = this._spawn();
      h.onMessage((msg) => this._onMessage(h, msg));
      h.onError?.((err) => this._onError(err, h));
      this._handles.push(h);
      this._idle.push(h);
    }
  }

  /**
   * Broadcast the shared context; every worker rebuilds its resident state. After a
   * worker-level error this is also the recovery: it clears the failure, and `_start`
   * spawns fresh workers in place of the terminated ones.
   */
  setContext(ctx) {
    this._fatal   = null;
    this._context = ctx;
    this._start();
    for (const h of this._handles) h.postMessage({ type: 'init', ctx });
  }

  /**
   * Run one task per payload, resolving to results in INPUT order.
   *
   * @param {Array}    payloads          one small, structured-clone-safe value per task
   * @param {string}   [kind]            passed through to the worker entry
   * @param {object}   [opts]
   * @param {object}   [opts.opts]       extra per-task options, passed through
   * @param {Function} [opts.onSettled]  called as each task lands, in COMPLETION
   *        order, with (completed, total). Progress is the one thing a caller cannot
   *        reconstruct from the input-ordered result array.
   * @param {Function} [opts.onResult]   called as each task lands, BEFORE `onSettled`,
   *        with (index, result): the input index, so a caller can stream results.
   * @param {AbortSignal} [opts.signal]  on abort, this call's tasks still QUEUED resolve
   *        to `CANCELLED` and are never sent (design 138 §5.2). Tasks already on a worker
   *        finish: interrupting one would mean terminating a warm worker. The queue is
   *        FIFO, so what still lands is a prefix of `payloads`. Neither callback fires
   *        for a cancelled task, and the pool stays usable.
   */
  mapTasks(payloads, kind, { opts, onSettled, onResult, signal } = {}) {
    // A failed pool spawns nothing here: fresh workers would hold no context.
    if (!this._fatal) this._start();
    const total = payloads.length;
    let done = 0;
    const batch = {};
    const all = Promise.all(payloads.map((p, i) => this._enqueue(p, kind, opts, batch).then(
      (r) => {
        if (r === CANCELLED) return r;
        if (onResult) onResult(i, r);
        if (onSettled) onSettled(++done, total);
        return r;
      },
      (e) => { if (onSettled) onSettled(++done, total); throw e; },
    )));
    if (!signal) return all;
    const abort = () => this._cancelBatch(batch);
    if (signal.aborted) abort();
    else signal.addEventListener('abort', abort, { once: true });
    return all.finally(() => signal.removeEventListener('abort', abort));
  }

  /** Resolve one `mapTasks` call's still-queued tasks as `CANCELLED` and drop them. */
  _cancelBatch(batch) {
    const keep = [];
    for (const job of this._queue) {
      if (job.batch === batch) job.resolve(CANCELLED);
      else keep.push(job);
    }
    this._queue = keep;
  }

  _enqueue(payload, kind, opts, batch = null) {
    if (this._fatal) return Promise.reject(this._fatal);
    return new Promise((resolve, reject) => {
      this._queue.push({ payload, kind, opts, batch, resolve, reject });
      this._pump();
    });
  }

  _pump() {
    while (this._idle.length && this._queue.length) {
      const h   = this._idle.pop();
      const job = this._queue.shift();
      const taskId = this._taskId++;
      this._pending.set(taskId, { ...job, handle: h });
      h.postMessage({ type: 'task', kind: job.kind, taskId, payload: job.payload, opts: job.opts });
    }
  }

  _onMessage(handle, msg) {
    if (msg == null || msg.taskId == null) return;
    const job = this._pending.get(msg.taskId);
    if (!job) return;
    this._pending.delete(msg.taskId);
    this._idle.push(handle);
    if (msg.error) job.reject(new Error(msg.error));
    else           job.resolve(msg.result);
    this._pump();
  }

  _onError(err, handle) {
    // Every worker of a pool whose script failed to load reports it; only the first
    // counts, and a late one from an already-terminated set must not fail a fresh one.
    if (handle && !this._handles?.includes(handle)) return;
    const e = workerError(err);
    const jobs = [...this._pending.values(), ...this._queue];
    this.terminate();               // drop the dead workers; setContext respawns
    this._fatal = e;
    for (const job of jobs) job.reject(e);
  }

  /** Tear down all workers. Subclasses that memoize context must clear it here. */
  terminate() {
    if (!this._handles) return;
    for (const h of this._handles) h.terminate();
    this._handles = null;
    this._idle = [];
    this._queue = [];
    this._pending.clear();
    this._context = null;
  }
}

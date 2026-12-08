/*
 * Copyright (c) 2026 Terry Packer.
 *
 * Licensed under the Apache License, Version 2.0 (the "License");
 * you may not use this file except in compliance with the License.
 * You may obtain a copy of the License at
 *
 *     http://www.apache.org/licenses/LICENSE-2.0
 */

/** Issue #692 — what changed in a clicked chart window, from the journal. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { explainChanges } from '../../src/visualization/chart/change-explainer.js';

const D = (s) => new Date(s);
const entry = (date, event, action, diffs) => ({
  date: D(date), event: { name: event }, action: { name: action },
  stateDiff: diffs.map(([field, before, after]) => ({ field, before, after, delta: after - before })),
});
const J = [
  entry('2040-01-31', 'Month End', 'Growth', [['usStockAccount.balance', 100, 110], ['metrics.netWorth', 1, 2]]),
  entry('2040-02-28', 'Month End', 'Growth', [['usStockAccount.balance', 110, 120]]),
  entry('2040-03-15', 'Inheritance', 'Bequest Received', [['usSavingsAccount.balance', 0, 500000],
    ['usStockAccount.holdings.0.marketValue', 1, 2]]),
  entry('2040-03-20', 'Expenses', 'Pay', [['usSavingsAccount.balance', 500000, 499000]]),
  entry('2041-01-01', 'Month End', 'Growth', [['usStockAccount.balance', 120, 999]]),
];

test('CHG-1: a charted balance is matched by its own field, summed per event and action', () => {
  const r = explainChanges(J, { fromMs: D('2040-01-01').getTime(), toMs: D('2040-12-31').getTime(),
    paths: ['usStockAccount.balance'] });
  assert.equal(r.rows.length, 1);
  assert.deepEqual({ ...r.rows[0], firstMs: 0, lastMs: 0 },
    { event: 'Month End', action: 'Growth', field: 'usStockAccount.balance', delta: 20, count: 2, firstMs: 0, lastMs: 0 });
  assert.equal(r.byRecordFields, false);
});

test('CHG-2: a derived metric falls back to record money fields, largest first; holdings are not double counted', () => {
  const r = explainChanges(J, { fromMs: D('2040-01-01').getTime(), toMs: D('2040-12-31').getTime(),
    paths: ['metrics.netLiquidity'] });
  assert.equal(r.byRecordFields, true);
  assert.deepEqual(r.rows.map(x => [x.event, x.field, x.delta]), [
    ['Inheritance', 'usSavingsAccount.balance', 500000],
    ['Expenses', 'usSavingsAccount.balance', -1000],
    ['Month End', 'usStockAccount.balance', 20],
  ]);
});

test('CHG-3: the window is (from, to]; limit reports the rest', () => {
  const r = explainChanges(J, { fromMs: D('2040-01-31').getTime(), toMs: D('2040-03-15').getTime(), paths: [], limit: 1 });
  assert.deepEqual(r.rows.map(x => x.delta), [500000]);
  assert.equal(r.more, 1);
  assert.equal(r.entryCount, 2);
  assert.deepEqual(explainChanges([], { fromMs: 0, toMs: 1 }).rows, []);
});

/*
 * Copyright (c) 2026 Terry Packer.
 *
 * Licensed under the Apache License, Version 2.0 (the "License");
 * you may not use this file except in compliance with the License.
 * You may obtain a copy of the License at
 *
 *     http://www.apache.org/licenses/LICENSE-2.0
 */

import assert from 'node:assert/strict';
import { ChartController } from '../../../src/visualization/chart/chart-controller.js';
import { ChartPresenter }  from '../../../src/visualization/chart/chart-presenter.js';
import { EventBus }        from '../../../src/simulation-framework/event-bus.js';
import { StateSchemaRegistry } from '../../../src/finance/services/state-schema-registry.js';
import { FieldFormatter }  from '../../../src/visualization/state/field-format.js';
import { EXECUTION_KINDS, EXECUTION_PHASES } from '../../../src/simulation-framework/bus-messages.js';

// ─── DOM / globals ──────────────────────────────────────────────────────────────

beforeEach(() => {
  document.body.innerHTML = '';
  global.requestAnimationFrame = cb => setTimeout(cb, 0);
  global.performance = global.performance ?? { now: () => Date.now() };
});

// ─── Mock view ──────────────────────────────────────────────────────────────────
// Records calls without needing the Chart library.

function makeMockView() {
  const calls = {
    addSnapshot:       [],
    setDatasetVisible: [],
    setSeriesKind:     [],
    setSeriesBackfilled: [],
    removeSeries:      [],
    resetHistory:      0,
    startViz:          0,
    stopViz:           0,
    addAnnotation:     [],
    removeAnnotation:  [],
  };
  return {
    calls,
    running: false,
    addSnapshot(date, data)         { calls.addSnapshot.push({ date, data }); },
    setDatasetVisible(key, visible) { calls.setDatasetVisible.push({ key, visible }); },
    setSeriesKind(key, kind)        { calls.setSeriesKind.push({ key, kind }); },
    setSeriesBackfilled(key, on)    { calls.setSeriesBackfilled.push({ key, on }); },
    removeSeries(key)               { calls.removeSeries.push(key); },
    resetHistory()                  { calls.resetHistory++; },
    startViz()                      { calls.startViz++; this.running = true; },
    stopViz()                       { calls.stopViz++;  this.running = false; },
    addAnnotation(id, opts)         { calls.addAnnotation.push({ id, opts }); },
    removeAnnotation(id)            { calls.removeAnnotation.push(id); },
    resize() {},
  };
}

function makePresenter(viewOverride) {
  const controller = new ChartController();
  const view       = viewOverride ?? makeMockView();
  const presenter  = new ChartPresenter({ controller, view });
  return { presenter, controller, view };
}

const D1 = new Date(2025, 0, 1);
const D2 = new Date(2025, 6, 1);

function makeSimBus() { return new EventBus(); }

function makeExecEndMsg(date, metrics = {}, extraState = {}) {
  return {
    type:          `EXECUTION_${EXECUTION_PHASES.END}`,
    kind:          EXECUTION_KINDS.EVENT,
    date:          date.toISOString(),
    sim:           { state: { metrics, ...extraState } },
  };
}

// ─── Lifecycle ──────────────────────────────────────────────────────────────────

test('ChartPresenter.startViz: delegates to view.startViz', () => {
  const { presenter, view } = makePresenter();
  presenter.startViz();
  assert.strictEqual(view.calls.startViz, 1);
});

test('ChartPresenter.stopViz: delegates to view.stopViz', () => {
  const { presenter, view } = makePresenter();
  presenter.stopViz();
  assert.strictEqual(view.calls.stopViz, 1);
});

// ─── Annotations ────────────────────────────────────────────────────────────────

test('ChartPresenter.addAnnotation: delegates to view', () => {
  const { presenter, view } = makePresenter();
  presenter.addAnnotation('evt1', { label: 'A', date: D1 });
  assert.strictEqual(view.calls.addAnnotation.length, 1);
  assert.strictEqual(view.calls.addAnnotation[0].id, 'evt1');
});

test('ChartPresenter.removeAnnotation: delegates to view', () => {
  const { presenter, view } = makePresenter();
  presenter.removeAnnotation('evt1');
  assert.deepStrictEqual(view.calls.removeAnnotation, ['evt1']);
});

// ─── _doRender — allow-list only (the hang fix; no auto-charting) ────────────────

test('_doRender: nothing is ingested when the active set is empty', () => {
  const { presenter, view } = makePresenter();
  const bus = makeSimBus();
  presenter.wireSimBus(bus);
  bus.publish(makeExecEndMsg(D1, { netWorth: 500_000, income: 120_000 }));
  presenter._doRender();
  assert.strictEqual(view.calls.addSnapshot.length, 0,
    'no auto-charting — only the active set is ingested');
});

test('_doRender: only active paths are ingested (metrics included)', () => {
  const { presenter, view } = makePresenter();
  const bus = makeSimBus();
  presenter.wireSimBus(bus);
  presenter.activatePath('metrics.netWorth');
  bus.publish(makeExecEndMsg(D1, { netWorth: 500_000, income: 120_000 }));
  presenter._doRender();
  const data = view.calls.addSnapshot[0].data;
  assert.strictEqual(data['metrics.netWorth'], 500_000);
  assert.strictEqual(data['metrics.income'],  undefined, 'unselected metric not ingested');
});

test('_doRender: non-active non-metrics paths are NOT ingested (the hang fix)', () => {
  const { presenter, view } = makePresenter();
  const bus = makeSimBus();
  presenter.wireSimBus(bus);
  presenter.activatePath('metrics.netWorth');
  bus.publish(makeExecEndMsg(D1, { netWorth: 1 }, { usSavingsAccount: { balance: 75_000 } }));
  presenter._doRender();
  const data = view.calls.addSnapshot[0].data;
  assert.strictEqual(data['usSavingsAccount.balance'], undefined,
    'non-active path must not be ingested');
  assert.strictEqual(data['metrics.netWorth'], 1);
});

test('_doRender: an activated non-metrics path IS ingested', () => {
  const { presenter, view } = makePresenter();
  const bus = makeSimBus();
  presenter.wireSimBus(bus);
  presenter.activatePath('usSavingsAccount.balance');
  bus.publish(makeExecEndMsg(D1, {}, { usSavingsAccount: { balance: 75_000 } }));
  presenter._doRender();
  const data = view.calls.addSnapshot[0].data;
  assert.strictEqual(data['usSavingsAccount.balance'], 75_000);
});

test('_doRender: reads a key-matched array path (holdings[id=..])', () => {
  const { presenter, view } = makePresenter();
  const bus = makeSimBus();
  presenter.wireSimBus(bus);
  presenter.activatePath('acct.holdings[id=sfbay].marketValue');
  bus.publish(makeExecEndMsg(D1, {}, {
    acct: { holdings: [{ id: 'other', marketValue: 1 }, { id: 'sfbay', marketValue: 999 }] },
  }));
  presenter._doRender();
  assert.strictEqual(view.calls.addSnapshot[0].data['acct.holdings[id=sfbay].marketValue'], 999);
});

test('_doRender: handles a message without a sim gracefully', () => {
  const { presenter } = makePresenter();
  const bus = makeSimBus();
  presenter.wireSimBus(bus);
  bus.publish({ type: `EXECUTION_${EXECUTION_PHASES.END}`, kind: EXECUTION_KINDS.EVENT, date: D1.toISOString() });
  assert.doesNotThrow(() => presenter._doRender());
});

test('_doRender: empty state with no active paths adds nothing', () => {
  const { presenter, view } = makePresenter();
  const bus = makeSimBus();
  presenter.wireSimBus(bus);
  bus.publish({ type: `EXECUTION_${EXECUTION_PHASES.END}`, kind: EXECUTION_KINDS.EVENT, date: D1.toISOString(), sim: { state: {} } });
  presenter._doRender();
  assert.strictEqual(view.calls.addSnapshot.length, 0);
});

test('_doRender: drains and processes each queued message', () => {
  const { presenter, view } = makePresenter();
  const bus = makeSimBus();
  presenter.wireSimBus(bus);
  presenter.activatePath('metrics.netWorth');
  bus.publish(makeExecEndMsg(D1, { netWorth: 1 }));
  bus.publish(makeExecEndMsg(D2, { netWorth: 2 }));
  presenter._doRender();
  assert.strictEqual(view.calls.addSnapshot.length, 2);
});

// ─── activatePath ───────────────────────────────────────────────────────────────

test('activatePath: adds to active set, discovers, makes visible', () => {
  const { presenter, controller, view } = makePresenter();
  presenter.activatePath('effectiveExchangeRates.USD_AUD');
  assert.ok(presenter.isPathActive('effectiveExchangeRates.USD_AUD'));
  assert.ok(controller.getAllKeys().includes('effectiveExchangeRates.USD_AUD'));
  const vis = view.calls.setDatasetVisible.filter(c => c.key === 'effectiveExchangeRates.USD_AUD' && c.visible);
  assert.strictEqual(vis.length, 1);
});

test('activatePath: resolves the series kind from the registry (not hard-coded unknown)', () => {
  const { presenter, view } = makePresenter();
  presenter.activatePath('effectiveExchangeRates.USD_AUD');
  const kindCall = view.calls.setSeriesKind.find(c => c.key === 'effectiveExchangeRates.USD_AUD');
  assert.ok(kindCall, 'setSeriesKind should be called');
  assert.notStrictEqual(kindCall.kind, 'unknown',
    'a typed FX path must resolve to a real kind, fixing the v1 hard-coded-unknown bug');
});

test('activatePath: backfills from fieldStore when provided', () => {
  const { presenter, view } = makePresenter();
  const fieldStore = {
    getOrBackfill(path) {
      if (path === 'metrics.netWorth') {
        return { series: [{ date: D1, value: 100_000 }, { date: D2, value: 110_000 }], backfilled: true };
      }
      return { series: [], backfilled: false };
    },
  };
  presenter.activatePath('metrics.netWorth', fieldStore);
  const snaps = view.calls.addSnapshot.filter(c => c.data['metrics.netWorth'] !== undefined);
  assert.strictEqual(snaps.length, 2);
  assert.strictEqual(snaps[0].data['metrics.netWorth'], 100_000);
  assert.strictEqual(snaps[1].data['metrics.netWorth'], 110_000);
});

test('activatePath: works without fieldStore (no throw)', () => {
  const { presenter } = makePresenter();
  assert.doesNotThrow(() => presenter.activatePath('some.path'));
});

// ─── deactivatePath / isPathActive ──────────────────────────────────────────────

test('deactivatePath: removes from active set and drops the view series', () => {
  const { presenter, view } = makePresenter();
  presenter.activatePath('usSavingsAccount.balance');
  presenter.deactivatePath('usSavingsAccount.balance');
  assert.strictEqual(presenter.isPathActive('usSavingsAccount.balance'), false);
  assert.deepStrictEqual(view.calls.removeSeries, ['usSavingsAccount.balance']);
});

test('deactivatePath: a deactivated path is no longer ingested', () => {
  const { presenter, view } = makePresenter();
  const bus = makeSimBus();
  presenter.wireSimBus(bus);
  presenter.activatePath('usSavingsAccount.balance');
  presenter.deactivatePath('usSavingsAccount.balance');
  bus.publish(makeExecEndMsg(D1, {}, { usSavingsAccount: { balance: 5 } }));
  presenter._doRender();
  const ingested = view.calls.addSnapshot.some(c => c.data['usSavingsAccount.balance'] !== undefined);
  assert.strictEqual(ingested, false);
});

// ─── resetHistory ───────────────────────────────────────────────────────────────

test('resetHistory: delegates to view.resetHistory', () => {
  const { presenter, view } = makePresenter();
  presenter.resetHistory();
  assert.strictEqual(view.calls.resetHistory, 1);
});

test('resetHistory: active-path selection survives a rewind', () => {
  const { presenter, view } = makePresenter();
  const bus = makeSimBus();
  presenter.wireSimBus(bus);
  presenter.activatePath('usSavingsAccount.balance');
  presenter.resetHistory();
  assert.ok(presenter.isPathActive('usSavingsAccount.balance'), 'active set must persist across reset');
  // On replay the path is still ingested.
  bus.publish(makeExecEndMsg(D1, {}, { usSavingsAccount: { balance: 9 } }));
  presenter._doRender();
  assert.ok(view.calls.addSnapshot.some(c => c.data['usSavingsAccount.balance'] === 9));
});

// ─── syncActivePaths (design 101 W2: the active list's charted entries) ─────────

test('syncActivePaths: activates every listed path', () => {
  const { presenter } = makePresenter();
  presenter.syncActivePaths(['metrics.netWorth', 'effectiveExchangeRates.USD_AUD']);
  assert.ok(presenter.isPathActive('metrics.netWorth'));
  assert.ok(presenter.isPathActive('effectiveExchangeRates.USD_AUD'));
});

test('syncActivePaths: no-op for null or empty list on an empty chart', () => {
  const { presenter, controller } = makePresenter();
  presenter.syncActivePaths(null);
  presenter.syncActivePaths([]);
  assert.strictEqual(controller.getAllKeys().length, 0);
});

test('syncActivePaths: drops paths no longer listed, and leaves kept ones untouched', () => {
  const { presenter, view } = makePresenter();
  let backfills = 0;
  const store = { getOrBackfill: () => { backfills++; return { series: [], backfilled: false }; } };
  presenter.syncActivePaths(['a', 'b'], store);
  presenter.syncActivePaths(['b', 'c'], store);
  assert.deepStrictEqual(presenter.activePaths.sort(), ['b', 'c']);
  assert.deepStrictEqual(view.calls.removeSeries, ['a']);
  assert.strictEqual(backfills, 3, "'b' is not re-activated (and re-backfilled) by the second sync");
});

// ─── FieldFormatter: one registry for kinds and labels (design 101 R2, R-9) ──────

function withFormatter() {
  const reg = new StateSchemaRegistry();
  reg.registerAccount('superAccount', { currency: { code: 'AUD' }, type: 'super', name: 'Super', country: 'AU' });
  const state = { superAccount: { holdings: [{ id: 'h1', label: 'Growth' }, { id: 'h2', label: 'Growth' }] } };
  const made = makePresenter();
  made.view.setSeriesLabel = function (key, label) { (this.calls.setSeriesLabel ??= []).push({ key, label }); };
  made.presenter.formatter = new FieldFormatter({ registry: reg, stateProvider: () => state });
  return made;
}

test('activatePath: kind and label come from the injected formatter', () => {
  const { presenter, view } = withFormatter();
  presenter.activatePath('superAccount.balance');
  assert.deepStrictEqual(view.calls.setSeriesKind.at(-1), { key: 'superAccount.balance', kind: 'currency' },
    'the stamped registry types the balance as the account\'s money');
  assert.deepStrictEqual(view.calls.setSeriesLabel.at(-1), { key: 'superAccount.balance', label: 'AU Super · Balance' });
});

test('activatePath: equal context labels are made unique for the legend', () => {
  const { presenter, view } = withFormatter();
  presenter.activatePath('superAccount.holdings[id=h1].marketValue');
  presenter.activatePath('superAccount.holdings[id=h2].marketValue');
  assert.deepStrictEqual(view.calls.setSeriesLabel.map(c => c.label),
    ['AU Super · Growth · Market Value', 'AU Super · Growth · Market Value (2)']);
});

test('resetHistory: kinds and labels are restored for the surviving selection', () => {
  const { presenter, view } = withFormatter();
  presenter.activatePath('effectiveGrowthRates.EQUITY_US');
  view.calls.setSeriesKind.length = 0;
  presenter.resetHistory();
  assert.deepStrictEqual(view.calls.setSeriesKind, [{ key: 'effectiveGrowthRates.EQUITY_US', kind: 'rate' }],
    'without this a rate series replays on the money axis');
});

test('applySeriesMeta: a watch label replaces the context label; clearing restores it (W3)', () => {
  document.body.innerHTML = '<div id="chartActiveSeries"></div>';
  const { presenter, view } = withFormatter();
  presenter.activatePath('superAccount.balance');
  presenter.applySeriesMeta([{ path: 'superAccount.balance', label: 'Super', axis: 'auto' }]);
  assert.deepStrictEqual(view.calls.setSeriesLabel.at(-1), { key: 'superAccount.balance', label: 'Super' });
  assert.strictEqual(document.querySelector('#chartActiveSeries .wb-series-chip span').textContent, 'Super');
  presenter.applySeriesMeta([{ path: 'superAccount.balance', label: null, axis: 'auto' }]);
  assert.deepStrictEqual(view.calls.setSeriesLabel.at(-1), { key: 'superAccount.balance', label: 'AU Super · Balance' });
});

test('applySeriesMeta: an axis override reaches the view, and survives a rewind (W3)', () => {
  const { presenter, view } = withFormatter();
  const axes = [];
  view.setSeriesAxis = (key, axis) => axes.push([key, axis]);
  presenter.activatePath('superAccount.balance');
  presenter.applySeriesMeta([{ path: 'superAccount.balance', label: null, axis: 'right' }]);
  presenter.applySeriesMeta([{ path: 'superAccount.balance', label: null, axis: 'right' }]);  // no-op
  presenter.resetHistory();
  assert.deepStrictEqual(axes, [['superAccount.balance', 'right'], ['superAccount.balance', 'right']]);
  presenter.applySeriesMeta([{ path: 'not-charted', label: 'x', axis: 'left' }]);
  assert.strictEqual(axes.length, 2, 'an entry that is not on the chart is ignored');
});

test('chips show the context label', () => {
  document.body.innerHTML = '<div id="chartActiveSeries"></div>';
  const { presenter } = withFormatter();
  presenter.activatePath('superAccount.holdings[id=h1].marketValue');
  assert.strictEqual(document.querySelector('#chartActiveSeries .wb-series-chip span').textContent,
    'AU Super · Growth · Market Value');
});

// ─── wireSimBus filtering ───────────────────────────────────────────────────────

test('wireSimBus: only EXECUTION_END(EVENT) messages are queued', () => {
  const { presenter } = makePresenter();
  const bus = makeSimBus();
  presenter.wireSimBus(bus);
  bus.publish({ type: `EXECUTION_${EXECUTION_PHASES.END}`, kind: EXECUTION_KINDS.HANDLER, date: D1.toISOString() });
  assert.strictEqual(presenter._drainExecEndMsgs().length, 0);
});

// ─── The field store is filled by WatchCapture, only read here (design 101 W2) ───

test('_doRender: the chart no longer writes the field store', () => {
  const { presenter } = makePresenter();
  const appends = [];
  presenter.fieldStore = { append: (path, date, value) => appends.push([path, value]), getOrBackfill: () => ({ series: [], backfilled: false }) };
  const bus = makeSimBus();
  presenter.wireSimBus(bus);
  presenter.activatePath('usSavingsAccount.balance');
  bus.publish(makeExecEndMsg(D1, {}, { usSavingsAccount: { balance: 4242 } }));
  presenter._doRender();
  assert.deepStrictEqual(appends, [], 'capture is WatchCapture\'s job, whatever is charted');
});

test('_doRender: points already backfilled from the live buffer are not plotted twice', () => {
  // Capture appends synchronously, so the store can be ahead of this frame queue: a path
  // charted mid-run is backfilled with D1, and the queued D1 message must not re-add it.
  const { presenter, view } = makePresenter();
  const store = { getOrBackfill: () => ({ series: [{ date: D1, value: 5 }], backfilled: false }) };
  const bus = makeSimBus();
  presenter.wireSimBus(bus);
  bus.publish(makeExecEndMsg(D1, { netWorth: 5 }));   // queued, not yet drained
  presenter.activatePath('metrics.netWorth', store);  // backfills D1 from the live buffer
  bus.publish(makeExecEndMsg(D2, { netWorth: 6 }));
  presenter._doRender();
  const plotted = view.calls.addSnapshot
    .filter(c => 'metrics.netWorth' in c.data)
    .map(c => [new Date(c.date).getTime(), c.data['metrics.netWorth']]);
  assert.deepStrictEqual(plotted, [[D1.getTime(), 5], [D2.getTime(), 6]]);
});

// ─── R10.1 coarse (backfilled) series badge ─────────────────────────────────────

test('activatePath: a backfilled series is marked on the view (dashed)', () => {
  const { presenter, view } = makePresenter();
  const store = { getOrBackfill: () => ({ series: [{ date: D1, value: 5 }], backfilled: true }) };
  presenter.activatePath('metrics.netWorth', store);
  const mark = view.calls.setSeriesBackfilled.find(c => c.key === 'metrics.netWorth');
  assert.ok(mark && mark.on === true, 'series flagged backfilled');
});

test('_doRender: a live value clears the backfilled badge', () => {
  const { presenter, view } = makePresenter();
  const store = { append: () => {}, getOrBackfill: () => ({ series: [{ date: D1, value: 5 }], backfilled: true }) };
  presenter.fieldStore = store;
  const bus = makeSimBus();
  presenter.wireSimBus(bus);
  presenter.activatePath('metrics.netWorth', store);   // becomes backfilled
  bus.publish(makeExecEndMsg(D1, { netWorth: 9 }));
  presenter._doRender();                                 // live value arrives
  const last = view.calls.setSeriesBackfilled.filter(c => c.key === 'metrics.netWorth').at(-1);
  assert.strictEqual(last.on, false, 'badge cleared once live data lands');
});

// ─── R8.5 perf regression guard — _seriesMap tracks the active set, not the state ──

test('R8.5: only active paths reach the view, regardless of state size', () => {
  const { presenter, view } = makePresenter();
  const bus = makeSimBus();
  presenter.wireSimBus(bus);
  presenter.activatePath('metrics.netWorth');
  // A holdings-heavy snapshot with many numeric leaves — none should be ingested.
  const holdings = Array.from({ length: 200 }, (_, i) => ({ id: `h${i}`, marketValue: i }));
  bus.publish(makeExecEndMsg(D1, { netWorth: 1 }, { acct: { holdings } }));
  presenter._doRender();
  const keys = Object.keys(view.calls.addSnapshot[0].data);
  assert.deepStrictEqual(keys, ['metrics.netWorth'],
    'ingestion is O(active set), not O(state paths) — the hang guard');
});

// ─── Real value basis: the rate/level track (design 79 §5) ─────────────────────

test('_doRender: feeds every snapshot to the rate track, even with nothing charted', () => {
  const view = makeMockView();
  view.rateSamples = [];
  view.addRateSample = (date, snap) => view.rateSamples.push({ date, lvl: snap.inflationAccumulator?.US });
  const { presenter } = makePresenter(view);
  const bus = makeSimBus();
  presenter.wireSimBus(bus);
  bus.publish(makeExecEndMsg(D1, {}, { inflationAccumulator: { US: 1 } }));
  bus.publish(makeExecEndMsg(D2, {}, { inflationAccumulator: { US: 1.03 } }));
  presenter._doRender();
  assert.deepStrictEqual(view.rateSamples.map(s => s.lvl), [1, 1.03]);
  assert.strictEqual(view.calls.addSnapshot.length, 0);
});

test('activatePath: an empty rate track is backfilled from the store\'s snapshots', () => {
  const view = makeMockView();
  view.hasRateTrack = false;
  view.rateSamples = [];
  view.addRateSample = (t, sample) => view.rateSamples.push({ t, sample });
  const { presenter } = makePresenter(view);
  const at = (y) => new Date(Date.UTC(y, 0, 1));
  const history = {
    'inflationAccumulator.US':        [{ date: at(2026), value: 1 },   { date: at(2027), value: 1.03 }],
    'inflationAccumulator.AU':        [{ date: at(2026), value: 1 },   { date: at(2027), value: 1.04 }],
    'effectiveExchangeRates.USD_AUD': [{ date: at(2026), value: 1.5 }, { date: at(2027), value: 1.45 }],
  };
  const store = {
    backfill:      (path) => history[path] ?? [],
    getOrBackfill: () => ({ series: [], backfilled: false }),
  };
  presenter.activatePath('metrics.netWorth', store);
  assert.deepStrictEqual(view.rateSamples.map(s => s.sample), [
    { effectiveExchangeRates: { USD_AUD: 1.5 },  inflationAccumulator: { US: 1,    AU: 1 } },
    { effectiveExchangeRates: { USD_AUD: 1.45 }, inflationAccumulator: { US: 1.03, AU: 1.04 } },
  ]);
});

// ─── SIM_REWOUND (design 139 §5) ─────────────────────────────────────────────────

test('SIM_REWOUND: plots what is still queued, then cuts the view back to the date', () => {
  const order = [];
  const view = makeMockView();
  view.addSnapshot  = (date, data) => order.push(['add', new Date(date).getTime()]);
  view.truncateTo   = (date) => order.push(['truncate', new Date(date).getTime()]);
  const { presenter } = makePresenter(view);
  const bus = makeSimBus();
  presenter.wireSimBus(bus);
  presenter.activatePath('metrics.netWorth');
  bus.publish(makeExecEndMsg(D2, { netWorth: 1 }));          // queued, not yet drawn
  bus.publish({ type: 'SIM_REWOUND', date: D1, seq: 0, eventIndex: 1 });
  assert.deepStrictEqual(order, [['add', D2.getTime()], ['truncate', D1.getTime()]],
    'a point from an undone event cannot land after the cut');
  presenter._doRender();
  assert.equal(order.length, 2, 'nothing left queued');
});

// ─── Design 136 §5.3: values are read as the event ends, not at the frame ─────────

test('_project: a queued event keeps the values live state had when it was published', () => {
  const view = makeMockView();
  view.rateSamples = [];
  view.addRateSample = (date, s) => view.rateSamples.push(s.inflationAccumulator.US);
  const { presenter } = makePresenter(view);
  const bus = makeSimBus();
  presenter.wireSimBus(bus);
  presenter.activatePath('metrics.netWorth');
  const state = { metrics: { netWorth: 1 }, inflationAccumulator: { US: 1 } };
  const sim = { state };
  bus.publish({ type: `EXECUTION_${EXECUTION_PHASES.END}`, kind: EXECUTION_KINDS.EVENT, date: D1.toISOString(), sim });
  state.metrics.netWorth = 2;              // the next event, before the frame
  state.inflationAccumulator.US = 1.5;
  bus.publish({ type: `EXECUTION_${EXECUTION_PHASES.END}`, kind: EXECUTION_KINDS.EVENT, date: D2.toISOString(), sim });
  presenter._doRender();
  assert.deepStrictEqual(view.calls.addSnapshot.map(c => c.data['metrics.netWorth']), [1, 2]);
  assert.deepStrictEqual(view.rateSamples, [1, 1.5]);
});

test('SIM_REWOUND at eventIndex 0 (a reset) empties the chart and drops what is queued (#818)', () => {
  const view = makeMockView();
  view.truncateTo = () => { throw new Error('a reset must not cut back by date'); };
  const { presenter } = makePresenter(view);
  const bus = makeSimBus();
  presenter.wireSimBus(bus);
  presenter.activatePath('metrics.netWorth');
  bus.publish(makeExecEndMsg(D2, { netWorth: 1 }));          // queued from the old run
  bus.publish({ type: 'SIM_REWOUND', date: D1, seq: 0, eventIndex: 0 });
  assert.equal(view.calls.resetHistory, 1);
  presenter._doRender();
  assert.equal(view.calls.addSnapshot.length, 0, 'the old run\'s event never lands');
  assert.ok(presenter.isPathActive('metrics.netWorth'), 'the selection survives');
});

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
 * mc-streaming-ui.test.mjs — design 138 §5.3.
 *
 * The app side of streaming Monte Carlo: Run turns into Stop while a batch runs; partial
 * redraws are throttled, carry a banner, and offer no baseline button; a stopped result
 * says where it stopped; a stop before any path finished keeps the previous result; and
 * the baseline comparison shows its paired-path count and the settled intervals.
 *
 * Run with: npm run test:viz
 */

import { McResultsPanel }      from '../../src/visualization/monte-carlo/mc-results-panel.js';
import { McConfigPanel }       from '../../src/visualization/monte-carlo/mc-config-panel.js';
import { MonteCarloPresenter, PARTIAL_MIN_PATHS, PARTIAL_REDRAW_MS }
  from '../../src/visualization/monte-carlo/monte-carlo-presenter.js';
import { ServiceRegistry }     from '../../src/services/service-registry.js';

global.ResizeObserver = class { observe() {} unobserve() {} disconnect() {} };

const div = () => { const el = document.createElement('div'); document.body.appendChild(el); return el; };

const pairing = (n) => ({
  n, seeds: Array.from({ length: n }, (_, i) => i + 1), mcSequenceRisk: true,
  sampled: [{ key: 'usEquityGrowthRate', draws: 2 }],
});
const run = (seed, failed, nw) => ({
  seed, scenarioFailed: failed, finalNetWorthUsd: nw, afterTaxNetWorthUsd: nw, timeSeries: [],
});
const batch = (runs, extra = {}) => ({
  runs,
  summary: { successRate: runs.filter(r => !r.scenarioFailed).length / runs.length,
    p10: 1, p50: 2, p90: 3, pairing: pairing(runs.length), ...extra },
});
const cards = (root) => Object.fromEntries([...root.querySelectorAll('.mc-badge-card')]
  .map(c => [c.querySelector('.mc-badge-label').textContent, c.querySelector('.mc-badge-value').textContent]));

describe('McResultsPanel — streaming (design 138)', () => {
  test('a partial redraw carries a banner and no baseline button', () => {
    const panel = new McResultsPanel(div());
    const b = batch([run(1, false, 1), run(2, true, 0)]);
    panel.showResults(b.summary, b.runs, { partial: { done: 2, total: 10 } });
    const root = panel._container;
    expect(root.querySelector('.mc-stream-banner').textContent).toContain('Partial: 2 of 10 paths');
    expect(root.querySelector('.mc-baseline-btn')).toBeNull();
    panel.showResults(b.summary, b.runs);
    expect(root.querySelector('.mc-stream-banner')).toBeNull();
    expect(root.querySelector('.mc-baseline-btn')).not.toBeNull();
    panel.destroy();
  });

  test('a stopped result says where it stopped and can be kept as the baseline', () => {
    const panel = new McResultsPanel(div());
    const b = batch([run(1, false, 1)], { stopped: { at: 1, of: 40 } });
    panel.showResults(b.summary, b.runs);
    const root = panel._container;
    expect(root.querySelector('.mc-stream-banner').textContent).toContain('Stopped at 1 of 40 paths');
    expect(root.querySelector('.mc-stream-banner').textContent).toContain('exactly a 1-path run');
    expect(root.querySelector('.mc-baseline-btn')).not.toBeNull();
    panel.destroy();
  });

  test('a shorter run pairs with a longer baseline on the shared seeds, and says how many', () => {
    const panel = new McResultsPanel(div());
    const base  = batch(Array.from({ length: 6 }, (_, i) => run(i + 1, i < 3, 100)));
    const short = batch(Array.from({ length: 4 }, (_, i) => run(i + 1, false, 200)));
    panel.showResults(short.summary, short.runs, { baseline: { result: base, keptAt: null } });
    const section = panel._container.querySelector('.mc-ab-section');
    expect(section.querySelector('.mc-ab-banner')).toBeNull();
    expect(section.querySelector('.mc-section-label').textContent).toContain('paired on 4 paths');
    const c = cards(section);
    expect(c['Rescues']).toBe('3');
    expect(c['Failure Rate Change']).toBe('−75.0 pp');
    expect(c['Failure Verdict']).toBe('not settled yet');
    expect(c['Ahead − Behind (after-tax NW)']).toBe('+100.0 pp');
    panel.destroy();
  });

  test('paired on a subset, the side-by-side levels are over the shared paths too', () => {
    // The baseline's two extra paths are far from the rest. Over the shared four, the two
    // batches are identical, so the table must show no change, not the extra paths.
    const panel = new McResultsPanel(div());
    const base  = batch([...Array.from({ length: 4 }, (_, i) => run(i + 1, false, 100)),
      run(5, false, 1e9), run(6, false, 1e9)]);
    const short = batch(Array.from({ length: 4 }, (_, i) => run(i + 1, false, 100)));
    panel.showResults(short.summary, short.runs, { baseline: { result: base, keptAt: null } });
    const table = panel._container.querySelector('.mc-ab-table');
    expect(table.querySelector('th').textContent).toBe('Side by side, 4 shared paths');
    const row = (name) => [...table.querySelectorAll('tbody tr')].find(tr => tr.children[0].textContent === name);
    expect(row('P90 Net Worth').children[1].textContent).toBe(row('P90 Net Worth').children[2].textContent);
    expect(row('P90 Net Worth').children[3].textContent).toBe('+$0');
    panel.destroy();
  });

  test('a clear paired effect over enough worlds is marked settled, by direction', () => {
    const panel = new McResultsPanel(div());
    const n = 400;
    const base  = batch(Array.from({ length: n }, (_, i) => run(i + 1, i % 4 === 0, 100)));
    const treat = batch(Array.from({ length: n }, (_, i) => run(i + 1, false, i % 10 === 0 ? 50 : 150)));
    panel.showResults(treat.summary, treat.runs, { baseline: { result: base, keptAt: null } });
    const c = cards(panel._container.querySelector('.mc-ab-section'));
    expect(c['Failure Verdict']).toBe('fewer failures — settled');
    expect(c['Ahead Verdict']).toBe('ahead — settled');
    panel.destroy();
  });
});

describe('McConfigPanel — Run becomes Stop (design 138)', () => {
  test('a stoppable batch shows Stop, and clicking it fires onStop, not onRun', () => {
    const panel = new McConfigPanel(div());
    let runs = 0, stops = 0;
    panel.onRun  = () => { runs++; };
    panel.onStop = () => { stops++; };
    const btn = panel._runBtn;
    panel.showProgress('Running 3 / 10…', { stoppable: true });
    expect(btn.textContent).toBe('■ Stop');
    expect(btn.disabled).toBe(false);
    btn.click();
    expect(stops).toBe(1);
    expect(runs).toBe(0);
    panel.showProgress('Stopping…');
    expect(btn.disabled).toBe(true);
    panel.enableRun();
    expect(btn.textContent).toBe('▶ Run Monte Carlo');
    expect(btn.disabled).toBe(false);
    panel.destroy();
  });
});

describe('MonteCarloPresenter — streaming (design 138)', () => {
  let rafOrig;
  beforeEach(() => {
    ServiceRegistry.resetAll();
    ServiceRegistry.getInstance().scenarioService.getActive = () => ({ params: [], accounts: [] });
    rafOrig = global.requestAnimationFrame;
    global.requestAnimationFrame = (fn) => fn();
  });
  afterEach(() => { global.requestAnimationFrame = rafOrig; ServiceRegistry.resetAll(); });

  function makePresenter(runMonteCarlo) {
    const view = { configPane: div(), resultsPane: div(), runsPane: div(), destroy() {} };
    return new MonteCarloPresenter({
      controller: { runMonteCarlo },
      view,
      scenario: { simStart: new Date(Date.UTC(2026, 0, 1)), simEnd: new Date(Date.UTC(2041, 0, 1)), params: {} },
    });
  }

  test('partials are throttled, the stop aborts the signal, and a stopped result says so', async () => {
    let opts = null, finish = null;
    const p = makePresenter((o) => { opts = o; return new Promise(res => { finish = res; }); });
    const drawn = [];
    const show = p._resultsPanel.showResults.bind(p._resultsPanel);
    p._resultsPanel.showResults = (s, r, o = {}) => { drawn.push(o.partial ?? 'final'); show(s, r, o); };
    let t = 0;
    p._now = () => t;

    p._onRun({ n: 200, variableConfigs: [] });
    const b = (k) => () => batch(Array.from({ length: k }, (_, i) => run(i + 1, false, 1)));
    opts.onPartial(PARTIAL_MIN_PATHS - 1, b(PARTIAL_MIN_PATHS - 1));   // too few
    opts.onPartial(PARTIAL_MIN_PATHS, b(PARTIAL_MIN_PATHS));           // first redraw
    t += PARTIAL_REDRAW_MS - 1;
    opts.onPartial(PARTIAL_MIN_PATHS + 5, b(PARTIAL_MIN_PATHS + 5));   // throttled
    t += 1;
    opts.onPartial(PARTIAL_MIN_PATHS + 9, b(PARTIAL_MIN_PATHS + 9));   // second redraw
    expect(drawn).toEqual([{ done: PARTIAL_MIN_PATHS, total: 200 }, { done: PARTIAL_MIN_PATHS + 9, total: 200 }]);

    expect(p._configPanel._runBtn.textContent).toBe('■ Stop');
    p._configPanel._runBtn.click();
    expect(opts.signal.aborted).toBe(true);
    opts.onPartial(PARTIAL_MIN_PATHS + 20, b(PARTIAL_MIN_PATHS + 20)); // after a stop: no redraw
    expect(drawn.length).toBe(2);

    finish(batch(Array.from({ length: 70 }, (_, i) => run(i + 1, false, 1)), { stopped: { at: 70, of: 200 } }));
    await new Promise(r => setTimeout(r, 0));
    expect(drawn[2]).toBe('final');
    expect(p._configPanel._statusEl.textContent).toBe('Stopped at 70 of 200 paths');
    expect(p._configPanel._runBtn.textContent).toBe('▶ Run Monte Carlo');
    expect(p._lastResult.summary.stopped.at).toBe(70);
    p.destroy();
  });

  test('a stop before any path finished keeps the previous result', async () => {
    const prev = batch([run(1, false, 9)]);
    const p = makePresenter(() => Promise.resolve({ runs: [], summary: { stopped: { at: 0, of: 50 } } }));
    p._lastResult = prev;
    p._onRun({ n: 50, variableConfigs: [] });
    await new Promise(r => setTimeout(r, 0));
    expect(p._lastResult).toBe(prev);
    expect(p._configPanel._statusEl.textContent).toContain('previous result is kept');
    p.destroy();
  });
});

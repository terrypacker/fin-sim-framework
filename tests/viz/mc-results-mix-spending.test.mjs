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
 * mc-results-mix-spending.test.mjs — design 100 §4.
 *
 * The asset-mix and spending sections of the MC results panel. Each appears only for a run
 * made with its opt-in flag; these pin that, the one-class-at-a-time chips (bands are
 * marginal, never stacked), the threshold and failed-vs-survived tables, and the spending
 * cross-checks design 89 §21.4 asked for. Design 140's spending-over-time view needs no
 * opt-in: it reads every path's consumption series.
 *
 * Run with: npm run test:viz
 */

import { McResultsPanel } from '../../src/visualization/monte-carlo/mc-results-panel.js';
import { ServiceRegistry } from '../../src/services/service-registry.js';
import { DEFAULT_MIX_THRESHOLDS } from '../../src/finance/allocation-reporting/mix-distribution.js';

global.ResizeObserver = class { observe() {} unobserve() {} disconnect() {} };

function makePanel() {
  const container = document.createElement('div');
  document.body.appendChild(container);
  return { container, panel: new McResultsPanel(container) };
}

const pt = (year, gross, mix) => ({ date: new Date(Date.UTC(year, 0, 1)), netWorthUsd: gross, grossAssetsUsd: gross, mix });

// Survivors hold equity; the failed path ends all house.
const mixRun = (seed, failed, endMix) => ({
  seed, scenarioFailed: failed, finalNetWorthUsd: 1e6, finalNetLiquidity: 1e5,
  timeSeries: [pt(2030, 100, { EQUITY: 0.6, REAL_ESTATE: 0.4 }), pt(2031, 100, endMix)],
});
const MIX_RUNS = [
  mixRun(1, false, { EQUITY: 0.7, REAL_ESTATE: 0.3 }),
  mixRun(2, false, { EQUITY: 0.5, REAL_ESTATE: 0.5 }),
  mixRun(3, true,  { REAL_ESTATE: 1 }),
];

const spendRec = (over) => ({
  spendingReal: 1_000_000, spendingNominal: 1_500_000, totalReal: 1_200_000, taxReal: 300_000,
  taxShare: 0.3, overstatement: 1, inflationFactor: 1.5, shortfallReal: 0, wentShort: false,
  byCategoryReal: { HOUSING: 400_000, TAX_INCOME: 300_000 }, unclassifiedTypes: [], ...over,
});
const summary = { successRate: 0.5, failureCount: 1, p10: 1e6, p50: 1e6, p90: 1e6 };

describe('McResultsPanel — asset mix section', () => {
  test('absent for a run made without mix', () => {
    const { panel, container } = makePanel();
    panel.showResults(summary, [{ seed: 1, finalNetWorthUsd: 1, timeSeries: [pt(2030, 1, undefined)] }]);
    expect(container.querySelector('.mc-mix-section')).toBeNull();
    panel.destroy();
  });

  test('one chip per class some path held, EQUITY selected first', () => {
    const { panel, container } = makePanel();
    panel.showResults(summary, MIX_RUNS);
    const chips = [...container.querySelectorAll('.mc-mix-chip')];
    expect(chips.map(c => c.dataset.cls).sort()).toEqual(['EQUITY', 'REAL_ESTATE']);
    expect(container.querySelector('.mc-mix-chip--active').dataset.cls).toBe('EQUITY');
    panel.destroy();
  });

  test('clicking a chip selects that class', () => {
    const { panel, container } = makePanel();
    panel.showResults(summary, MIX_RUNS);
    container.querySelector('.mc-mix-chip[data-cls="REAL_ESTATE"]').click();
    expect(container.querySelector('.mc-mix-chip--active').dataset.cls).toBe('REAL_ESTATE');
    expect(panel._mixChartOption().series.find(s => s.id === 'p50').data).toBeDefined();
    panel.destroy();
  });

  test('the y-axis rescales to the selected class, not a fixed 0–100%', () => {
    const lowCash = (seed, cash) => ({
      seed, scenarioFailed: false, finalNetWorthUsd: 1e6, finalNetLiquidity: 1e5,
      timeSeries: [pt(2030, 100, { EQUITY: 1 - cash, CASH: cash }), pt(2031, 100, { EQUITY: 1 - cash, CASH: cash })],
    });
    const { panel, container } = makePanel();
    panel.showResults(summary, [lowCash(1, 0.01), lowCash(2, 0.02), lowCash(3, 0.03)]);
    expect(panel._mixChartOption().yAxis.max).toBe(1);
    container.querySelector('.mc-mix-chip[data-cls="CASH"]').click();
    const max = panel._mixChartOption().yAxis.max;
    expect(max).toBeLessThanOrEqual(0.05);
    expect(max).toBeGreaterThanOrEqual(0.03);
    panel.destroy();
  });

  test('the chart option carries the failed-path median only when something failed', () => {
    const { panel } = makePanel();
    panel.showResults(summary, MIX_RUNS);
    expect(panel._mixChartOption().series.map(s => s.id)).toContain('failed');
    panel.destroy();

    const b = makePanel();
    b.panel.showResults(summary, MIX_RUNS.filter(r => !r.scenarioFailed));
    expect(b.panel._mixChartOption().series.map(s => s.id)).not.toContain('failed');
    b.panel.destroy();
  });

  test('threshold table has one row per default threshold', () => {
    const { panel, container } = makePanel();
    panel.showResults(summary, MIX_RUNS);
    expect(container.querySelectorAll('.mc-threshold-table tbody tr')).toHaveLength(DEFAULT_MIX_THRESHOLDS.length);
    panel.destroy();
  });

  test('failed-vs-survived table leads with the widest gap', () => {
    const { panel, container } = makePanel();
    panel.showResults(summary, MIX_RUNS);
    const rows = [...container.querySelectorAll('.mc-gap-table tbody tr')].map(tr => [...tr.children].map(td => td.textContent));
    expect(rows[0][0]).toMatch(/EQUITY|REAL_ESTATE/);
    expect(rows[0][3].startsWith('+') || rows[0][3].startsWith('-')).toBe(true);
    expect(container.querySelector('.mc-gap-block .mc-section-label').textContent).toContain('1 failed / 2 survived');
    panel.destroy();
  });
});

describe('McResultsPanel — spending section', () => {
  const run = (seed, failed, spending) => ({ seed, scenarioFailed: failed, finalNetWorthUsd: 1, timeSeries: [], spending });

  test('absent for a run made without spending', () => {
    const { panel, container } = makePanel();
    panel.showResults(summary, [run(1, false, null)]);
    expect(container.querySelector('.mc-spend-section')).toBeNull();
    panel.destroy();
  });

  test('shows went-short beside the failure rate, and the category table', () => {
    const { panel, container } = makePanel();
    panel.showResults(summary, [
      run(1, false, spendRec()),
      run(2, true,  spendRec({ wentShort: true, taxShare: 0.6, shortfallReal: 5000 })),
    ]);
    const cards = Object.fromEntries([...container.querySelectorAll('.mc-spend-section .mc-badge-card')]
      .map(c => [c.querySelector('.mc-badge-label').textContent, c.querySelector('.mc-badge-value').textContent]));
    expect(cards['Went Short']).toBe('50.0%');
    expect(cards['Failure Rate']).toBe('50.0%');
    expect(cards['Tax > 50% of Spending']).toBe('50.0%');
    const cats = [...container.querySelectorAll('.mc-spend-table tbody tr')].map(tr => tr.children[0].textContent);
    expect(cats).toEqual(['HOUSING', 'TAX_INCOME']);
    // The tier travels with each row, so a non-spending category cannot read as cost.
    const heads = [...container.querySelectorAll('.mc-spend-table thead th')].map(th => th.textContent);
    expect(heads).toEqual(['Category', 'Tier', 'P10', 'P50', 'P90', 'Fired']);
    const firstRow = container.querySelector('.mc-spend-table tbody tr');
    expect(firstRow.children).toHaveLength(6);
    expect(container.querySelector('.mc-spend-banner')).toBeNull();
    panel.destroy();
  });

  test('names unclassified action types in a banner', () => {
    const { panel, container } = makePanel();
    panel.showResults(summary, [run(1, false, spendRec({ unclassifiedTypes: ['MYSTERY_DEBIT'] }))]);
    expect(container.querySelector('.mc-spend-banner').textContent).toContain('MYSTERY_DEBIT (1 path)');
    panel.destroy();
  });
});

// ─── Spending over time (design 140) ─────────────────────────────────────────

/**
 * A path whose living spend is `spend[i]` in year 2026 + i, sampled the way the MC sampler
 * stamps it: one point per calendar year carrying lifetime consumption so far. The last entry
 * is the zero year a 1 January horizon reads.
 */
const spendPath = (seed, spend, { failed = false, oof = null, nw = 2e6, floorMo = null } = {}) => {
  let cum = 0;
  return {
    seed, scenarioFailed: failed, outOfFundsDate: oof, finalNetWorthUsd: nw, finalNetLiquidity: nw / 2,
    terminalRates: { priceLevels: { US: 2 }, usdAud: 1.5 },
    timeSeries: spend.map((s, i) => {
      cum += s;
      return { date: new Date(Date.UTC(2026 + i, 0, 1)), netWorthUsd: nw, consumption: cum,
        rates: { priceLevels: { US: 1 }, usdAud: 1.5 }, ...(floorMo != null ? { essentialReal: floorMo } : {}) };
    }),
  };
};
// simStart mid-2026 (a stub first year), simEnd 1 Jan 2031 (a zero year at 2031).
const CTX = { simStart: new Date(Date.UTC(2026, 6, 1)), simEnd: new Date(Date.UTC(2031, 0, 1)),
  crraGamma: 1.5, strategies: ['FIXED'] };
const SPEND_RUNS = [
  spendPath(1, [30_000, 60_000, 60_000, 60_000, 60_000, 0]),
  spendPath(2, [30_000, 72_000, 66_000, 70_000, 72_000, 0], { nw: 3e6 }),
  // Failed in the final month: not short before the final year.
  spendPath(3, [30_000, 48_000, 48_000, 40_000, 36_000, 0], { failed: true, oof: new Date(Date.UTC(2030, 11, 1)), nw: 5e5 }),
  // Failed early.
  spendPath(4, [30_000, 60_000, 20_000, 12_000, 12_000, 0], { failed: true, oof: new Date(Date.UTC(2028, 3, 1)), nw: 1e5 }),
];
const spendSummary = (over = {}) => ({ ...summary, successRate: 0.5, spendingContext: { ...CTX, ...over } });
const spendCards = (container) => Object.fromEntries([...container.querySelectorAll('.mc-spend-badges .mc-badge-card')]
  .map(c => [c.querySelector('.mc-badge-label').textContent, c.querySelector('.mc-badge-value').textContent]));

describe('McResultsPanel — spending over time (design 140)', () => {
  test('present at default telemetry, over the full years only', () => {
    const { panel, container } = makePanel();
    panel.showResults(spendSummary(), SPEND_RUNS);
    const section = container.querySelector('.mc-spend-section');
    expect(section).not.toBeNull();
    expect(section.querySelector('.mc-section-label').textContent).toContain('full years 2027–2030');
    // The stub 2026 and the zero 2031 are both gone from the chart.
    expect(panel._spendChartOption().xAxis.data).toEqual([2027, 2028, 2029, 2030]);
    expect(container.querySelector('.mc-spend-table')).toBeNull();   // no cube without Record spending
    panel.destroy();
  });

  test('leads with CE spend at the scenario γ, beside the other §4.3 badges', () => {
    const { panel, container } = makePanel();
    panel.showResults(spendSummary(), SPEND_RUNS);
    expect(Object.keys(spendCards(container))).toEqual(['CE Spend (γ 1.5)', 'Floor Spend', 'Typical Spend',
      'Deepest Cut', 'Short Before Final Year', 'Failure Rate']);
    expect(container.querySelector('.mc-spend-headline')).not.toBeNull();
    expect(spendCards(container)['CE Spend (γ 1.5)']).toMatch(/^\$\d+(\.\d)?k\/mo$/);
    panel.destroy();
  });

  test('a final-month failure counts in the failure rate but not before the final year', () => {
    const { panel, container } = makePanel();
    panel.showResults(spendSummary(), SPEND_RUNS);
    const cards = spendCards(container);
    expect(cards['Failure Rate']).toBe('50.0%');
    expect(cards['Short Before Final Year']).toBe('25.0%');
    panel.destroy();
  });

  test('the γ picker opens at the scenario γ and moves the CE down as γ rises', () => {
    const { panel, container } = makePanel();
    panel.showResults(spendSummary(), SPEND_RUNS);
    const sel = container.querySelector('.mc-spend-gamma');
    expect([...sel.options].map(o => o.value)).toEqual(['1', '1.5', '2', '3', '5']);
    expect(sel.value).toBe('1.5');
    const ceAt = (g) => {
      sel.value = g; sel.dispatchEvent(new Event('change'));
      return panel._spend.quality.ce;
    };
    const c1 = ceAt('1'), c5 = ceAt('5');
    expect(c5).toBeLessThan(c1);
    expect(Object.keys(spendCards(container))[0]).toBe('CE Spend (γ 5)');
    // A redraw (a streaming batch) keeps the pick.
    panel.showResults(spendSummary(), SPEND_RUNS, { partial: { done: 4, total: 8 } });
    expect(container.querySelector('.mc-spend-gamma').value).toBe('5');
    panel.destroy();
  });

  test('the fan carries the failed-path median only when something failed', () => {
    const { panel } = makePanel();
    panel.showResults(spendSummary(), SPEND_RUNS);
    expect(panel._spendChartOption().series.map(s => s.id)).toEqual(['lo', 'band', 'p50', 'failed']);
    panel.destroy();
    const b = makePanel();
    b.panel.showResults(spendSummary(), SPEND_RUNS.filter(r => !r.scenarioFailed));
    expect(b.panel._spendChartOption().series.map(s => s.id)).not.toContain('failed');
    b.panel.destroy();
  });

  test('the scatter puts each path at (lifetime spend, real estate), and toggles to path CE', () => {
    const { panel, container } = makePanel();
    panel.showResults(spendSummary(), SPEND_RUNS);
    const opt = panel._scatterChartOption();
    const failed = opt.series.find(s => s.id === 'failed').data;
    expect(failed.map(d => d.seed).sort()).toEqual([3, 4]);
    const p1 = opt.series.find(s => s.id === 'survived').data.find(d => d.seed === 1);
    expect(p1.value).toEqual([240_000, 1e6]);   // 4 full years × 60k; 2e6 / price level 2
    container.querySelector('.mc-spend-x .mc-mix-chip[data-mode="ce"]').click();
    const ce1 = panel._scatterChartOption().series.find(s => s.id === 'survived').data.find(d => d.seed === 1);
    expect(ce1.value[0]).toBeCloseTo(5_000, 6);   // a constant 60k/yr path's CE, per month
    panel.destroy();
  });

  test('an adaptive spending rule gets a pointer under the headline badges; FIXED does not', () => {
    const { panel, container } = makePanel();
    panel.showResults(spendSummary({ strategies: ['FIXED', 'AMORTIZED'] }), SPEND_RUNS);
    const ptr = container.querySelector('.mc-spend-pointer');
    expect(ptr.textContent).toContain('AMORTIZED');
    expect(ptr.previousElementSibling.classList.contains('mc-badge-grid')).toBe(true);
    panel.destroy();
    const b = makePanel();
    b.panel.showResults(spendSummary(), SPEND_RUNS);
    expect(b.container.querySelector('.mc-spend-pointer')).toBeNull();
    b.panel.destroy();
  });

  test('with Record spending, the cube block sits under it and Failure Rate shows once', () => {
    const { panel, container } = makePanel();
    panel.showResults(spendSummary(), SPEND_RUNS.map((r, i) => ({ ...r, spending: spendRec({ wentShort: i > 1 }) })));
    expect(container.querySelector('.mc-spend-cube .mc-section-label').textContent).toContain('USD cost');
    const labels = [...container.querySelectorAll('.mc-spend-section .mc-badge-label')].map(l => l.textContent);
    expect(labels.filter(l => l === 'Failure Rate')).toHaveLength(1);
    expect(labels).toContain('Went Short');
    expect(container.querySelector('.mc-spend-table')).not.toBeNull();
    panel.destroy();
  });

  test('no section without a consumption series or the cube (a lever-grid cell\'s runs)', () => {
    const { panel, container } = makePanel();
    panel.showResults(spendSummary(), [{ seed: 1, scenarioFailed: false, finalNetWorthUsd: 1, timeSeries: [] }]);
    expect(container.querySelector('.mc-spend-section')).toBeNull();
    panel.destroy();
  });
});

describe('McResultsPanel — the essential floor (design 140 phase 2)', () => {
  // A 4,000/mo floor = 48k/yr. Path 4 spends 20k and 12k in two full years: below it.
  const WITH_FLOOR = SPEND_RUNS.map(r => spendPath(r.seed,
    [30_000, ...(r.seed === 4 ? [60_000, 20_000, 12_000, 12_000] : [60_000, 60_000, 60_000, 60_000]), 0],
    { failed: r.scenarioFailed, oof: r.outOfFundsDate, nw: r.finalNetWorthUsd, floorMo: 4_000 }));

  test('a floor line on the fan and a Below Floor badge, when the paths carry the floor', () => {
    const { panel, container } = makePanel();
    panel.showResults(spendSummary(), WITH_FLOOR);
    const floor = panel._spendChartOption().series.find(s => s.id === 'floor');
    expect(floor.data).toEqual([48_000, 48_000, 48_000, 48_000]);
    // 3 of path 4's 4 full years are below 48k (60k is not): 3 of 16 path-years.
    expect(spendCards(container)['Below Floor']).toBe('18.8%');
    panel.destroy();
  });

  test('runs from before phase 2 get neither, rather than a 0%', () => {
    const { panel, container } = makePanel();
    panel.showResults(spendSummary(), SPEND_RUNS);
    expect(panel._spendChartOption().series.map(s => s.id)).not.toContain('floor');
    expect(Object.keys(spendCards(container))).not.toContain('Below Floor');
    panel.destroy();
  });
});

describe('McResultsPanel — the cube per year (design 140 phase 3)', () => {
  // SPEND_RUNS plus a cube summary on 2026–2031: living, a repair on path 1, and tax.
  const byYear = (r) => {
    const years = [2026, 2027, 2028, 2029, 2030, 2031];
    const living = r.timeSeries.map((p, i) => p.consumption - (r.timeSeries[i - 1]?.consumption ?? 0));
    const repair = years.map((y) => (r.seed === 1 && y === 2028 ? 40_000 : 0));
    const tax = years.map(() => (r.scenarioFailed ? 20_000 : 10_000));
    return { years, categories: { LIVING: living, HOUSING_REPAIR: repair, TAX_AU: tax },
      tax, total: years.map((_, i) => living[i] + repair[i] + tax[i]), shortfall: years.map(() => 0),
      livingConsumption: living };
  };
  const CUBE_RUNS = SPEND_RUNS.map(r => ({ ...r, spending: { ...spendRec(), byYearReal: byYear(r) } }));

  test('measure chips: Living spend first, then Total cost, Tax and each category', () => {
    const { panel, container } = makePanel();
    panel.showResults(spendSummary(), CUBE_RUNS);
    const chips = [...container.querySelectorAll('.mc-spend-measures .mc-mix-chip')].map(c => c.textContent);
    expect(chips).toEqual(['Living spend', 'Total cost', 'Tax', 'Living cost', 'Housing repair']);
    expect(container.querySelector('.mc-spend-measures .mc-mix-chip--active').textContent).toBe('Living spend');
    panel.destroy();
  });

  test('a cube measure is labelled USD cost and drops the floor, which is in the other money', () => {
    const { panel, container } = makePanel();
    const withFloor = CUBE_RUNS.map(r => ({ ...r, timeSeries: r.timeSeries.map(p => ({ ...p, essentialReal: 4_000 })) }));
    panel.showResults(spendSummary(), withFloor);
    expect(panel._spendChartOption().series.map(s => s.id)).toContain('floor');
    container.querySelector('.mc-spend-measures .mc-mix-chip[data-measure="TAX"]').click();
    expect(container.querySelector('.mc-spend-section').textContent).toContain('Tax per year — USD cost');
    const opt = panel._spendChartOption();
    expect(opt.series.map(s => s.id)).not.toContain('floor');
    // Two paths at 10k and two failed paths at 20k: the P50 interpolates to 15k.
    expect(opt.series.find(s => s.id === 'p50').data).toEqual([15_000, 15_000, 15_000, 15_000]);
    expect(opt.series.find(s => s.id === 'failed').data).toEqual([20_000, 20_000, 20_000, 20_000]);
    panel.destroy();
  });

  test('the composition stacks means that sum to the mean total, split by outcome', () => {
    const { panel, container } = makePanel();
    panel.showResults(spendSummary(), CUBE_RUNS);
    const opt = panel._compChartOption();
    expect(opt.series.map(s => s.id)).toEqual(['LIVING', 'HOUSING_REPAIR', 'TAX']);
    expect(opt.series.every(s => s.stack === 'cost')).toBe(true);
    // 2028: living 60+66+48+20 = 194k/4, repair 40k/4, tax (10+10+20+20)k/4
    const t = 1;
    const sum = opt.series.reduce((a, s) => a + s.data[t], 0);
    expect(sum).toBeCloseTo((194_000 + 40_000 + 60_000) / 4, 6);
    container.querySelector('.mc-spend-comp-filter .mc-mix-chip[data-filter="failed"]').click();
    expect(panel._compChartOption().series.find(s => s.id === 'TAX').data[t]).toBe(20_000);
    panel.destroy();
  });

  test('Deepest Cut names its two percentiles, and with the cube is read on living spend', () => {
    const { panel, container } = makePanel();
    panel.showResults(spendSummary(), CUBE_RUNS);
    const card = [...container.querySelectorAll('.mc-spend-badges .mc-badge-card')]
      .find(c => c.querySelector('.mc-badge-label').textContent === 'Deepest Cut');
    expect(card.querySelector('.mc-badge-value').textContent).toMatch(/^P50 \d+% · P90 \d+%$/);
    expect(card.title).toContain('living spend alone');
    panel.destroy();
    const b = makePanel();
    b.panel.showResults(spendSummary(), SPEND_RUNS);
    const card2 = [...b.container.querySelectorAll('.mc-spend-badges .mc-badge-card')]
      .find(c => c.querySelector('.mc-badge-label').textContent === 'Deepest Cut');
    expect(card2.title).toContain('Tick Record spending');
    b.panel.destroy();
  });

  test('the measure pick survives a redraw from a streaming batch', () => {
    const { panel, container } = makePanel();
    panel.showResults(spendSummary(), CUBE_RUNS);
    container.querySelector('.mc-spend-measures .mc-mix-chip[data-measure="TOTAL"]').click();
    panel.showResults(spendSummary(), CUBE_RUNS, { partial: { done: 4, total: 8 } });
    expect(container.querySelector('.mc-spend-measures .mc-mix-chip--active').dataset.measure).toBe('TOTAL');
    panel.destroy();
  });
});

describe('McResultsPanel — spending and the display settings', () => {
  /** Run `fn` with the schema registry's currency and basis stubbed, then put them back. */
  function withDisplay({ currency, basis }, fn) {
    const reg = ServiceRegistry.getInstance().schemaRegistry;
    const saved = { c: reg.displayCurrencyCode, b: reg.valueBasis };
    reg.displayCurrencyCode = () => currency;
    reg.valueBasis = () => basis;
    try { fn(); } finally { reg.displayCurrencyCode = saved.c; reg.valueBasis = saved.b; }
  }

  test('the section says it is always real, and says so again when the app is set to Nominal', () => {
    withDisplay({ currency: 'USD', basis: 'nominal' }, () => {
      const { panel, container } = makePanel();
      panel.showResults(spendSummary(), SPEND_RUNS);
      const sec = container.querySelector('.mc-spend-section');
      expect(sec.querySelector('.mc-spend-real-tag').textContent).toBe('always real');
      expect(sec.textContent).toContain('set to Nominal, but spending stays real');
      panel.destroy();
    });
    withDisplay({ currency: 'USD', basis: 'real' }, () => {
      const { panel, container } = makePanel();
      panel.showResults(spendSummary(), SPEND_RUNS);
      expect(container.querySelector('.mc-spend-section').textContent).not.toContain('set to Nominal');
      panel.destroy();
    });
  });

  test('AUD shows base-year AUD at each path\'s own anchor rate, and the clamp with it', () => {
    // Path 1 carries its own sampled anchor; the rest take the batch's base value.
    const runs = SPEND_RUNS.map(r => (r.seed === 1 ? { ...r, params: { exchangeRateUsdToAud: 1.6 } } : r));
    withDisplay({ currency: 'AUD', basis: 'real' }, () => {
      const { panel, container } = makePanel();
      panel.showResults(spendSummary({ anchorUsdAud: 1.5 }), runs);
      expect(container.querySelector('.mc-spend-section .mc-section-label').textContent).toContain('base-year AUD');
      const p = panel._spend.series.paths;
      expect(p[0].spend[0]).toBeCloseTo(60_000 * 1.6, 6);
      expect(p[1].spend[0]).toBeCloseTo(72_000 * 1.5, 6);
      expect(panel._spend.subsistence).toBeCloseTo(12_000 * 1.5, 6);
      expect(spendCards(container)['CE Spend (γ 1.5)']).toMatch(/^A\$/);
      // The cube's measures stay USD cost: AUD at spot would be neither convention.
      panel.destroy();
    });
  });
});

describe('McResultsPanel — spending against a kept baseline (design 140 phase 4)', () => {
  const PAIRING = { equityStart: null };
  const baseRuns = SPEND_RUNS;
  // Every world spends 10% more in every year.
  const thisRuns = SPEND_RUNS.map(r => ({ ...r, timeSeries: r.timeSeries.map(p => ({ ...p, consumption: p.consumption * 1.1 })) }));
  const pairedCards = (container) => Object.fromEntries([...container.querySelectorAll('.mc-spend-paired .mc-badge-card')]
    .map(c => [c.querySelector('.mc-badge-label').textContent, c.querySelector('.mc-badge-value').textContent]));

  test('with a paired baseline it shows the CE and floor changes and counts the worlds that improved', () => {
    const { panel, container } = makePanel();
    const baseline = { result: { summary: spendSummary({}), runs: baseRuns } };
    baseline.result.summary.pairing = PAIRING;
    panel.showResults({ ...spendSummary(), pairing: PAIRING }, thisRuns, { baseline });
    const cards = pairedCards(container);
    expect(container.querySelector('.mc-spend-paired').textContent).toContain('same 4 worlds');
    expect(cards['CE Spend Change (γ 1.5)']).toMatch(/^\+\$\d/);
    expect(cards['Floor Spend Change']).toMatch(/^\+\$\d/);
    expect(cards['Worst Year Better']).toBe('4 of 4');
    // Four worlds cannot settle anything: the honest answer.
    expect(cards['Worst Year Verdict']).toBe('not settled yet');
    panel.destroy();
  });

  test('no block without a baseline, or when the baseline is not paired', () => {
    const { panel, container } = makePanel();
    panel.showResults(spendSummary(), thisRuns);
    expect(container.querySelector('.mc-spend-paired').children.length).toBe(0);
    const baseline = { result: { summary: { ...spendSummary(), pairing: { equityStart: 'ROLLING' } }, runs: baseRuns } };
    panel.showResults({ ...spendSummary(), pairing: PAIRING }, thisRuns, { baseline });
    expect(container.querySelector('.mc-spend-paired').children.length).toBe(0);
    panel.destroy();
  });
});

describe('McResultsPanel — the survivor trim is a statistic, not a cut', () => {
  // Path 1's second person dies during 2028; a run that records deaths has the field everywhere.
  const withDeaths = SPEND_RUNS.map(r => ({ ...r, timeSeries: r.timeSeries.map((p, i) => ({
    ...p, deaths: r.seed === 1 && i >= 2 ? 1 : 0 })) }));

  test('Survivor Step appears when deaths are recorded, and not for an older run', () => {
    const { panel, container } = makePanel();
    panel.showResults(spendSummary(), withDeaths);
    const cards = spendCards(container);
    expect(cards['Survivor Step']).toMatch(/^P50 \d+% · 25\.0% of paths$/);
    expect(panel._spend.quality.deathsRecorded).toBe(true);
    panel.showResults(spendSummary(), SPEND_RUNS);
    expect(spendCards(container)['Survivor Step']).toBeUndefined();
    panel.destroy();
  });
});


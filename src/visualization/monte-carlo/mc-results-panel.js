/*
 * Copyright (c) 2026 Terry Packer.
 *
 * Licensed under the Apache License, Version 2.0 (the "License");
 * you may not use this file except in compliance with the License.
 * You may obtain a copy of the License at
 *
 *     http://www.apache.org/licenses/LICENSE-2.0
 */

import * as echarts from 'echarts';
import { BaseComponent } from '../components/base-component.js';
import { readThemeColor } from '../theme.js';
import { initEChartWhenReady } from '../components/echarts-init.js';
import { fmtCompact, fmtWhole } from '../money-format.js';
import { realFromUsd } from '../../finance/fx/real-basis.js';
import { ServiceRegistry } from '../../services/service-registry.js';
import { formatAxisValue } from './mc-grid-format.js';
import { formatReturnPaths } from './mc-config-panel.js';
import {
  runsToRows, failureByBand, failureDrivers, RETURN_BAND_EDGES,
  pairingMismatches, pairedRescues, pairedMetric, failureRate, byStartYear, sharedSeedCount,
} from '../../finance/monte-carlo/mc-analysis.js';
import { pairedSequences } from '../../finance/monte-carlo/confidence-sequence.js';
import { median, percentile } from '../../finance/monte-carlo/mc-runner.js';

/**
 * The side-by-side figures of a set of runs, by the same rules as the runner's summary:
 * `ScenarioRunner.summarize`'s floor-index P10/P50/P90 of final net worth, and the
 * `summary.pathShape` median CAGR and P10 liquidity trough. Used when a comparison is
 * restricted to the seeds two batches share (design 138 §5.1), where the batches' own
 * summaries cover different paths.
 */
function sideBySideFigures(runs) {
  const nw = runs.map(r => r.finalNetWorthUsd).sort((x, y) => x - y);
  const at = (q) => (nw.length ? nw[Math.floor(nw.length * q)] : null);
  return {
    p10: at(0.1), p50: at(0.5), p90: at(0.9),
    pathShape: {
      medianNetWorthCagr:        median(runs.map(r => r.pathShape?.netWorthCagr)),
      p10TroughRealNetLiquidity: percentile(runs.map(r => r.pathShape?.troughRealNetLiquidity), 0.10),
    },
  };
}
import { HISTORICAL_LAST_YEAR, ROLLING_SHADE_YEARS } from '../../finance/economic-regimes/bootstrap-window.js';
import {
  GRID_METRICS, GRID_STATS, GRID_READINGS, FAILURE_RATE, GRID_CONSTRAINT_OPS,
  gridMetric, gridCellMetric, rankCells, normalizeGridReading,
  activeConstraints, gridConstraintCheck, betterOp,
} from '../../finance/monte-carlo/mc-grid-metrics.js';
import { buildRowListEditor } from '../components/row-list-editor.js';
import {
  mixSeriesFromRuns, mixBands, mixByOutcome, thresholdProbabilities, outcomeGapAt,
  DEFAULT_MIX_THRESHOLDS,
} from '../../finance/allocation-reporting/mix-distribution.js';
import { colorForSeriesKey } from '../../finance/allocation-reporting/allocation-palette.js';
import {
  aggregateSpendingRuns, exceedanceRate, describeSpendingDistribution,
} from '../../finance/spending-reporting/spending-distribution.js';
import {
  spendingSeriesFromRuns, spendBands, spendingQualitySummary, pathSpendingQuality, isAdaptiveSpending, floorLine,
  cubeSeriesFromRuns, meanComposition, CUBE_MEASURE, anchorUsdAudOf, pairedSpendingDeltas,
  CE_SUBSISTENCE_ANNUAL, CE_GAMMA_CHOICES, DEFAULT_CRRA_GAMMA,
} from '../../finance/spending-reporting/spending-over-time.js';
import { colorForCategory } from '../../finance/spending-reporting/spending-palette.js';

const HIST_BUCKETS = 20;

function quantile(sorted, q) {
  if (!sorted.length) return 0;
  const idx = q * (sorted.length - 1);
  const lo  = Math.floor(idx);
  const hi  = Math.ceil(idx);
  if (lo === hi) return sorted[lo];
  return sorted[lo] * (hi - idx) + sorted[hi] * (idx - lo);
}

const fmtK      = (v) => fmtCompact(v);
const fmtDollar = (v) => fmtWhole(v);

function fmtPct(v) { return v == null ? '—' : (v * 100).toFixed(1) + '%'; }

// Real base-year USD in the consumption convention (design 140 §3). Never put through the
// display-currency conversion: today's rate on a base-year basket is neither convention.
// Base-year AUD is the same basket at the path's anchor rate (`anchorUsdAudOf`), so it is
// shown as A$ beside it, never converted at spot.
const SPEND_SYMBOL = { USD: '$', AUD: 'A$' };
function moneyK(v, ccy = 'USD') {
  if (v == null || !Number.isFinite(v)) return '—';
  const sym = SPEND_SYMBOL[ccy] ?? '$';
  const a = Math.abs(v), sign = v < 0 ? '-' : '';
  if (a >= 1e6) return `${sign}${sym}${(a / 1e6).toFixed(1)}M`;
  return `${sign}${sym}${(a / 1000).toFixed(a < 10_000 ? 1 : 0)}k`;
}
function moneyWhole(v, ccy = 'USD') {
  return v == null || !Number.isFinite(v) ? '—' : `${SPEND_SYMBOL[ccy] ?? '$'}${Math.round(v).toLocaleString('en-US')}`;
}
const usdK = (v) => moneyK(v, 'USD');
/** A fan measure's chip label: Living, Total cost, Tax, or the category in words. */
const LIVING_MEASURE = 'LIVING_SPEND';
function measureLabel(m) {
  // The two livings are two monies (§3): what the household's basket was, and what it cost in USD.
  if (m === LIVING_MEASURE) return 'Living spend';
  if (m === 'LIVING') return 'Living cost';
  if (m === CUBE_MEASURE.TOTAL) return 'Total cost';
  if (m === CUBE_MEASURE.TAX) return 'Tax';
  const s = String(m).toLowerCase().replace(/_/g, ' ');
  return s.charAt(0).toUpperCase() + s.slice(1);
}
/** The palette colour of a measure or composition layer; TAX borrows the federal-tax gold. */
function measureColor(m, i, dark) {
  if (m === LIVING_MEASURE) return readThemeColor('--blue-muted');
  if (m === CUBE_MEASURE.TOTAL) return readThemeColor('--blue-muted');
  return colorForCategory(m === CUBE_MEASURE.TAX ? 'TAX_US_FEDERAL' : m, i, { dark });
}

// Round-number share ceilings for the asset-mix y-axis, so a 3% class isn't drawn on 0–100%.
const SHARE_AXIS_CEILINGS = [0.01, 0.02, 0.03, 0.05, 0.075, 0.1, 0.15, 0.2, 0.25, 0.3, 0.4, 0.5, 0.6, 0.75, 0.8, 1];
function shareAxisMax(...seriesList) {
  let hi = 0;
  for (const s of seriesList) for (const v of s ?? []) if (v != null && v > hi) hi = v;
  return SHARE_AXIS_CEILINGS.find(c => c >= hi * 1.05) ?? 1;
}
function fmtDate(v) { return v instanceof Date ? v.toISOString().slice(0, 7) : '—'; }
function fmtMoneyOrDash(v) { return v == null || !isFinite(v) ? '—' : fmtWhole(v); }

/** Same rule as the Allocation panel: an explicit theme wins; the workbench ships dark. */
function isDarkTheme() {
  const theme = typeof document !== 'undefined' ? document.documentElement?.dataset?.theme : null;
  return theme ? theme !== 'light' : true;
}

/** "< 0%", "4%–5%", "12%+" — the first and last edges are sentinels, not real bounds. */
function bandLabel({ lo, hi }) {
  const p = (v) => `${Math.round(v * 100)}%`;
  if (lo <= -1) return `< ${p(hi)}`;
  if (hi >= 1)  return `${p(lo)}+`;
  return `${p(lo)}–${p(hi)}`;
}

function cell(text, cls) {
  const td = document.createElement('td');
  if (cls) td.className = cls;
  td.textContent = text;
  return td;
}

const fmtSignedMoney = (v) => (v == null || !isFinite(v) ? '—' : `${v >= 0 ? '+' : '−'}${fmtWhole(Math.abs(v))}`);
const fmtSignedPct   = (v) => (v == null ? '—' : `${v >= 0 ? '+' : '−'}${Math.abs(v * 100).toFixed(1)}%`);
const fmtPp          = (v) => (v == null ? '—' : `${v >= 0 ? '+' : '−'}${Math.abs(v * 100).toFixed(1)} pp`);

const STAT_LABELS = { p10: 'P10', p50: 'P50', p90: 'P90', winRate: 'Win rate' };
const LEVEL_STAT_OPTIONS = [GRID_STATS.P10, GRID_STATS.P50, GRID_STATS.P90].map(s => [s, STAT_LABELS[s]]);
const OP_LABELS = { [GRID_CONSTRAINT_OPS.GE]: '≥', [GRID_CONSTRAINT_OPS.LE]: '≤' };
/** What a constraint's threshold is typed in (design 100 §10.10). */
const THRESHOLD_HINT = { money: '$', pct: '%', count: 'count' };

/** A grid metric's value in its registry unit (design 100 §10.4). */
function fmtUnit(unit, v) {
  if (v == null || !isFinite(v)) return '—';
  if (unit === 'money') return fmtK(v);
  if (unit === 'pct')   return fmtPct(v);
  return String(+v.toFixed(1));
}

/** A paired difference in the metric's unit: compact money, points, or a count. */
function fmtSignedUnit(unit, v) {
  if (v == null || !isFinite(v)) return '—';
  if (unit === 'pct') return fmtPp(v);
  const sign = v > 0 ? '+' : v < 0 ? '−' : '';
  return unit === 'money' ? `${sign}${fmtK(Math.abs(v))}` : `${sign}${+Math.abs(v).toFixed(1)}`;
}

function spanEl(cls, text) {
  const el = document.createElement('span');
  el.className = cls;
  el.textContent = text;
  return el;
}

/** A `.mc-badge-grid` of `{ label, value, cls?, title? }` cards. */
function badgeGrid(badges) {
  const grid = document.createElement('div');
  grid.className = 'mc-badge-grid';
  for (const b of badges) {
    const card = document.createElement('div');
    card.className = 'mc-badge-card';
    if (b.title) card.title = b.title;
    const l = document.createElement('div');
    l.className = 'mc-badge-label';
    l.textContent = b.label;
    const v = document.createElement('div');
    v.className = `mc-badge-value ${b.cls ?? 'mc-badge-value--muted'}`;
    v.textContent = b.value;
    card.append(l, v);
    grid.appendChild(card);
  }
  return grid;
}

function noteEl(text) {
  const el = document.createElement('div');
  el.className = 'mc-shape-note';
  el.textContent = text;
  return el;
}

const METRIC_LABELS = {
  netWorthUsd:  'Net Worth',
  netLiquidity: 'Net Liquidity',
};

/**
 * McResultsPanel — center pane of the MC tab.
 *
 * Displays:
 *   1. Metric toggle + badges (success rate, failure count, P10/P50/P90)
 *   2. Fan chart — P10/P25/P50/P75/P90 confidence bands over time
 *   3. Histogram — terminal value distribution
 *   4. Path shape — sequence-risk and liquidity readouts, failure by realized return,
 *      and what separates a failing path (design 100 §3)
 *   5. Asset mix — per-class share bands, threshold probabilities, failed vs survived
 *      (only for a run made with `mix: true`; design 100 §4, design 82 §8)
 *   6. Spending over time — CE and spending-quality badges, the living-spend fan and the
 *      spend-vs-estate scatter, from every path's consumption series (design 140); plus the
 *      lifetime cost by category for a run made with `spending: true` (design 89 §21)
 *   7. Against baseline — paired rescues and money delta against a kept batch, placed
 *      under the badges (design 100 §5)
 *
 * Public API:
 *   showResults(summary, runs, { baseline }) — populate; `baseline` is `{ result, keptAt }`
 *   clearResults()             — restore idle placeholder
 *   onMetricChange             — callback(metric) fired when the user switches metrics
 *   onKeepBaseline / onClearBaseline — the header's baseline button
 *   showGrid(grid, { ref, sel, rank }) — a lever grid instead of a batch (design 100 §7),
 *                                ranked on `rank` (design 100 §10)
 */
export class McResultsPanel extends BaseComponent {
  constructor(containerEl) {
    super();
    this._container       = containerEl;
    this._fanChart        = null;
    this._fanChartRo      = null;
    this._histChart       = null;
    this._histChartRo     = null;
    this._wrapperEl       = null;
    this._metric          = 'netWorthUsd';
    this._fanDataByMetric = {};
    this._histDataByMetric = {};
    this._runs            = null;
    this._summary         = null;
    this._badgeGridEl     = null;
    this._fanLabelEl      = null;
    this._histLabelEl     = null;
    this._fanDiv          = null;
    this._histDiv         = null;
    this._mixChart        = null;
    this._mixChartRo      = null;
    this._mixDiv          = null;
    this._mixData         = null;
    this._mixClass        = null;
    // Spending over time (design 140): the series, γ and scatter axis. The γ and axis
    // picks survive a redraw, so a streaming batch does not reset them.
    this._spend           = null;
    this._spendChart      = null;
    this._spendChartRo    = null;
    this._spendDiv        = null;
    this._scatterChart    = null;
    this._scatterChartRo  = null;
    this._scatterDiv      = null;
    this._spendSectionEl  = null;
    this._spendBadgesEl   = null;
    this._baseline        = null;
    this._grid            = null;   // design 100 §7
    this._gridRef         = 0;      // reference cell index
    this._gridSel         = null;   // cell being read against it
    this._gridRank        = null;   // what the cells show and are ranked on (design 100 §10)

    /** Callback fired when the user toggles metrics: onMetricChange(metric) */
    this.onMetricChange = null;
    /** Header baseline button: pin this batch / clear the pinned one. */
    this.onKeepBaseline  = null;
    this.onClearBaseline = null;
    /** Grid: onGridCellSelected({ ref, sel, shown }) — the cell being read changed. */
    this.onGridCellSelected = null;
    /** Rolling batch: onStartYearSelected(year) — a By Start Year tile was clicked (design 133). */
    this.onStartYearSelected = null;
    /** Spend-vs-estate scatter: onSpendPathSelected(seed) — a dot was clicked (design 140 §4.4). */
    this.onSpendPathSelected = null;

    this._renderIdle();
  }

  // ── Public API ────────────────────────────────────────────────────────────────

  clearResults() {
    this._destroyCharts();
    this._renderIdle();
  }

  /**
   * @param {object} summary
   * @param {Array}  runs
   * @param {object} [opts]
   * @param {object} [opts.baseline]  `{ result, keptAt }`
   * @param {object} [opts.partial]   `{ done, total }` while a batch is still streaming
   *        (design 138 §5.3): a banner says so, the baseline button is hidden, and the
   *        scroll position is kept across redraws.
   */
  showResults(summary, runs, { baseline = null, partial = null } = {}) {
    const scrollTop = this._container?.scrollTop ?? 0;
    const keepScroll = !!(partial || this._partial);
    this._destroyCharts();
    this._baseline = baseline;
    this._partial  = partial;
    this._renderResults(summary, runs);
    if (keepScroll && this._container) this._container.scrollTop = scrollTop;
  }

  destroy() {
    this._destroyCharts();
    super.destroy();
  }

  // ── Private ───────────────────────────────────────────────────────────────────

  _destroyCharts() {
    if (this._fanChartRo)  { this._fanChartRo.disconnect();  this._fanChartRo  = null; }
    if (this._histChartRo) { this._histChartRo.disconnect(); this._histChartRo = null; }
    if (this._fanChart)    { this._fanChart.dispose();       this._fanChart    = null; }
    if (this._histChart)   { this._histChart.dispose();      this._histChart   = null; }
    if (this._mixChartRo)  { this._mixChartRo.disconnect();  this._mixChartRo  = null; }
    if (this._mixChart)    { this._mixChart.dispose();       this._mixChart    = null; }
    if (this._spendChartRo)   { this._spendChartRo.disconnect();   this._spendChartRo   = null; }
    if (this._spendChart)     { this._spendChart.dispose();        this._spendChart     = null; }
    if (this._scatterChartRo) { this._scatterChartRo.disconnect(); this._scatterChartRo = null; }
    if (this._scatterChart)   { this._scatterChart.dispose();      this._scatterChart   = null; }
    if (this._compChartRo)    { this._compChartRo.disconnect();    this._compChartRo    = null; }
    if (this._compChart)      { this._compChart.dispose();         this._compChart      = null; }
    this._compDiv        = null;
    this._spendDiv       = null;
    this._scatterDiv     = null;
    this._spendSectionEl = null;
    this._spendBadgesEl  = null;
    this._mixDiv  = null;
    this._mixData = null;
    this._grid    = null;
    if (this._wrapperEl)   { this._wrapperEl.remove();       this._wrapperEl   = null; }
    this._fanDataByMetric  = {};
    this._histDataByMetric = {};
    this._runs             = null;
    this._summary          = null;
    this._badgeGridEl      = null;
    this._fanLabelEl       = null;
    this._histLabelEl      = null;
    this._fanDiv           = null;
    this._histDiv          = null;
    this._container.innerHTML = '';
  }

  _renderIdle() {
    this._container.innerHTML =
      '<div class="mc-idle-msg"><span>Configure and run Monte Carlo to see results.</span></div>';
  }

  /**
   * A badge stating, positively, which world these results describe.
   *
   * The banner below only appears when something is wrong, and silence is ambiguous:
   * it reads the same whether the run was verified against the plan or nobody ever
   * checked. This says which — so "on scenario" is a claim the panel makes, not an
   * assumption the reader brings. Absent only when the runner reported no provenance
   * at all (an older result, or a caller that doesn't produce one).
   */
  _buildProvenanceBadge(provenance) {
    if (!provenance) return null;
    const off = (provenance.syntheticCenters?.length ?? 0) + (provenance.divergentCenters?.length ?? 0);
    const el = document.createElement('span');
    el.className   = `mc-provenance-badge${provenance.fromScenario ? '' : ' mc-provenance-badge--off'}`;
    el.textContent = provenance.fromScenario ? 'on scenario' : `⚠ off-plan (${off})`;
    el.title       = provenance.fromScenario
      ? 'Every sampled variable was centered on this scenario\'s own values.'
      : 'Some variables were centered away from this scenario — see the note below.';
    return el;
  }

  /**
   * A banner naming the world these results describe, when it is NOT simply the
   * plan as written (see summarizeProvenance). A failure rate sampled around
   * framework defaults or user-set centers is an answer about a different plan, and
   * charts alone can't show that — so it is labelled on the results themselves
   * rather than left to the reader's assumption. Returns null when nothing to say.
   */
  _buildProvenanceBanner(provenance) {
    if (!provenance) return null;
    // A lever every path ignored (design 129 §3.4) is worth saying even on a plan-centred run.
    const inert = provenance.inertWarnings ?? [];
    if (provenance.fromScenario && inert.length === 0) return null;
    const notes = [...inert];
    if (provenance.syntheticCenters?.length) {
      notes.push(`${provenance.syntheticCenters.length} variable(s) sampled around FRAMEWORK DEFAULTS `
        + `(not in this scenario): ${provenance.syntheticCenters.join(', ')}`);
    }
    if (provenance.divergentCenters?.length) {
      notes.push('centers set away from the scenario value: '
        + provenance.divergentCenters.map(d => `${d.paramKey} (${d.center} vs ${d.scenarioValue})`).join(', '));
    }
    if (notes.length === 0) return null;

    const el = document.createElement('div');
    el.className = 'mc-provenance-banner';
    el.textContent = provenance.fromScenario
      ? `⚠ ${notes.join(' ')}`
      : `⚠ Not centered on the plan as written — ${notes.join('; ')}.`;
    el.title = notes.join('\n');
    return el;
  }

  _renderResults(summary, runs) {
    this._runs    = runs;
    this._summary = summary;
    this._real    = this._realBasis(runs);

    this._fanDataByMetric  = {
      netWorthUsd:  this._buildFanData(runs, 'netWorthUsd'),
      netLiquidity: this._buildFanData(runs, 'netLiquidity'),
    };
    this._histDataByMetric = {
      netWorthUsd:  this._buildHistData(runs, 'netWorthUsd'),
      netLiquidity: this._buildHistData(runs, 'netLiquidity'),
    };

    const wrapper = document.createElement('div');
    wrapper.className = 'mc-results-wrapper';
    this._wrapperEl = wrapper;

    // ── Header row: "Results — N runs" + metric toggle ────────────────────────
    const headerRow = document.createElement('div');
    headerRow.className = 'mc-results-header-row';

    const header = document.createElement('div');
    header.className = 'mc-results-header';
    header.textContent = `Results — ${runs.length} runs`;
    const basisNote = this._buildBasisNote();

    const toggle = this._buildToggle();
    const badge  = this._buildProvenanceBadge(summary?.provenance);
    const actions = document.createElement('div');
    actions.className = 'mc-results-header-actions';
    // Only a finished or stopped batch can become the baseline (design 138 §5.3).
    if (this._partial) actions.append(toggle);
    else actions.append(this._buildBaselineButton(runs), toggle);
    headerRow.append(header, ...(badge ? [badge] : []), actions);
    wrapper.appendChild(headerRow);

    const streamBanner = this._buildStreamBanner(summary);
    if (streamBanner) wrapper.appendChild(streamBanner);

    const ranWith = this._buildRanWith(summary?.returnPaths);
    if (ranWith) wrapper.appendChild(ranWith);
    const provenance = this._buildProvenanceBanner(summary?.provenance);
    if (provenance) wrapper.appendChild(provenance);
    if (basisNote) wrapper.appendChild(basisNote);

    // ── Badge grid ─────────────────────────────────────────────────────────────
    const badgeGrid = document.createElement('div');
    badgeGrid.className = 'mc-badge-grid';
    this._badgeGridEl = badgeGrid;
    this._populateBadgeGrid(badgeGrid);
    wrapper.appendChild(badgeGrid);

    // ── Against baseline (design 100 §5) — the headline when there is one ──────
    const ab = this._buildBaselineSection(summary, runs);
    if (ab) wrapper.appendChild(ab);

    // ── Fan chart ──────────────────────────────────────────────────────────────
    const hasFan = this._fanDataByMetric.netWorthUsd || this._fanDataByMetric.netLiquidity;
    if (hasFan) {
      const fanLabel = document.createElement('div');
      fanLabel.className = 'mc-section-label';
      fanLabel.textContent = `${METRIC_LABELS[this._metric]} — Confidence Bands`;
      this._fanLabelEl = fanLabel;
      wrapper.appendChild(fanLabel);

      const fanWrap = document.createElement('div');
      fanWrap.className = 'mc-fan-wrap';
      const fanDiv = document.createElement('div');
      fanDiv.className = 'mc-chart-fill';
      this._fanDiv = fanDiv;
      fanWrap.appendChild(fanDiv);
      wrapper.appendChild(fanWrap);
    }

    // ── Histogram ──────────────────────────────────────────────────────────────
    const histData = this._histDataByMetric[this._metric];
    if (histData?.data.length) {
      const histLabel = document.createElement('div');
      histLabel.className = 'mc-section-label';
      histLabel.textContent = `Terminal ${METRIC_LABELS[this._metric]} Distribution`;
      this._histLabelEl = histLabel;
      wrapper.appendChild(histLabel);

      const histWrap = document.createElement('div');
      histWrap.className = 'mc-hist-wrap';
      const histDiv = document.createElement('div');
      histDiv.className = 'mc-chart-fill';
      this._histDiv = histDiv;
      histWrap.appendChild(histDiv);
      wrapper.appendChild(histWrap);
    }

    // ── Path shape (design 100 §3) ─────────────────────────────────────────────
    const shape = this._buildPathShapeSection(summary, runs);
    if (shape) wrapper.appendChild(shape);

    // ── By start year (design 133 §4.3) — only a rolling batch has one ─────────
    const starts = this._buildStartYearSection(summary, runs);
    if (starts) wrapper.appendChild(starts);

    // ── Opt-in telemetry sections (design 100 §4) ─────────────────────────────
    const mixSection = this._buildMixSection(runs);
    if (mixSection) wrapper.appendChild(mixSection);
    const spendSection = this._buildSpendingSection(summary, runs);
    if (spendSection) wrapper.appendChild(spendSection);
    const pointer = this._buildAdaptivePointer(summary);
    if (pointer) badgeGrid.after(pointer);

    this._container.appendChild(wrapper);

    if (this._spendDiv) {
      this._spendChartRo = initEChartWhenReady(this._spendDiv, () => {
        this._spendChart = echarts.init(this._spendDiv, null, { renderer: 'canvas' });
        this._spendChart.setOption(this._spendChartOption());
        const ro = new ResizeObserver(() => this._spendChart?.resize());
        ro.observe(this._spendDiv);
        this._spendChartRo = ro;
      });
    }
    if (this._compDiv) {
      this._compChartRo = initEChartWhenReady(this._compDiv, () => {
        this._compChart = echarts.init(this._compDiv, null, { renderer: 'canvas' });
        this._compChart.setOption(this._compChartOption());
        const ro = new ResizeObserver(() => this._compChart?.resize());
        ro.observe(this._compDiv);
        this._compChartRo = ro;
      });
    }
    if (this._scatterDiv) {
      this._scatterChartRo = initEChartWhenReady(this._scatterDiv, () => {
        this._scatterChart = echarts.init(this._scatterDiv, null, { renderer: 'canvas' });
        this._scatterChart.setOption(this._scatterChartOption());
        this._scatterChart.on('click', (e) => {
          if (e?.data?.seed != null) this.onSpendPathSelected?.(e.data.seed);
        });
        const ro = new ResizeObserver(() => this._scatterChart?.resize());
        ro.observe(this._scatterDiv);
        this._scatterChartRo = ro;
      });
    }

    if (this._mixDiv) {
      this._mixChartRo = initEChartWhenReady(this._mixDiv, () => {
        this._mixChart = echarts.init(this._mixDiv, null, { renderer: 'canvas' });
        this._mixChart.setOption(this._mixChartOption());
        const ro = new ResizeObserver(() => this._mixChart?.resize());
        ro.observe(this._mixDiv);
        this._mixChartRo = ro;
      });
    }

    if (this._fanDiv) {
      this._fanChartRo = initEChartWhenReady(this._fanDiv, () => {
        const data = this._fanDataByMetric[this._metric];
        if (data) this._fanChart = this._createFanChart(this._fanDiv, data);
        const ro = new ResizeObserver(() => this._fanChart?.resize());
        ro.observe(this._fanDiv);
        this._fanChartRo = ro;
      });
    }
    if (this._histDiv) {
      this._histChartRo = initEChartWhenReady(this._histDiv, () => {
        const data = this._histDataByMetric[this._metric];
        if (data) this._histChart = this._createHistChart(this._histDiv, data);
        const ro = new ResizeObserver(() => this._histChart?.resize());
        ro.observe(this._histDiv);
        this._histChartRo = ro;
      });
    }
  }

  // ── Lever grid (design 100 §7) ────────────────────────────────────────────────

  /**
   * A lever grid in place of a batch: the heatmap, then the selected cell read against
   * the reference cell with step 3's paired blocks.
   *
   * The heatmap is an HTML table, not a chart. There are at most 15 × 15 cells, each must
   * be clickable and carry its own number, and a table is its own accessible view.
   * Shading is one hue, light to dark, and never the only encoding.
   */
  showGrid(grid, { ref = null, sel = null, rank = null } = {}) {
    this._destroyCharts();
    this._grid     = grid;
    this._gridRef  = ref ?? grid?.referenceCell?.index ?? 0;
    this._gridSel  = sel;
    this._gridRank = normalizeGridReading(rank, grid?.mode);
    this._renderGrid();
    this._emitGridSelection();
  }

  /**
   * Tell the presenter which cell is being read, so the Runs panel can list that cell's
   * paths (the selected cell, or the reference when nothing is selected), and what the
   * cells are ranked on, so a re-render keeps it.
   */
  _emitGridSelection() {
    if (!this._grid) return;
    this.onGridCellSelected?.({
      ref: this._gridRef, sel: this._gridSel, shown: this._gridSel ?? this._gridRef, rank: this._gridRank,
    });
  }

  _renderGrid() {
    const g = this._grid;
    if (this._wrapperEl) { this._wrapperEl.remove(); this._wrapperEl = null; }
    this._container.innerHTML = '';
    if (!g?.cells?.length) { this._renderIdle(); return; }

    const det = g.mode === 'deterministic';
    const [rowAxis, colAxis] = g.axes;
    const ref = g.cells[this._gridRef];

    const wrapper = document.createElement('div');
    wrapper.className = 'mc-results-wrapper mc-grid-results';
    this._wrapperEl = wrapper;

    const header = document.createElement('div');
    header.className = 'mc-results-header';
    header.textContent = `Grid — ${rowAxis.values.length} × ${colAxis ? colAxis.values.length : 1} cells · `
      + (det ? 'one deterministic run each' : `${g.n} paths each`);
    wrapper.appendChild(header);

    if (g.removedFromSampling?.length) {
      wrapper.appendChild(noteEl(`Not sampled in this grid, because they are axes: ${g.removedFromSampling.join(', ')}.`));
    }
    if (g.referenceCell && !g.referenceCell.exact) {
      wrapper.appendChild(noteEl('No cell sits exactly on the plan\'s values, so the reference starts at the nearest one.'));
    }

    const view = this._gridRankView(g, ref);
    wrapper.appendChild(this._buildGridControls(g, det));
    wrapper.appendChild(this._buildGridConstraints(det));
    if (view.unpaired) {
      const banner = document.createElement('div');
      banner.className = 'mc-ab-banner';
      banner.textContent = `⚠ Not paired with the reference: ${view.unpaired.join('; ')}. Showing levels instead.`;
      wrapper.appendChild(banner);
    }
    if (view.metric.caveat) {
      const caveat = noteEl(view.metric.caveat);
      caveat.classList.add('mc-grid-caveat');
      wrapper.appendChild(caveat);
    }
    if (view.paired) {
      wrapper.appendChild(noteEl(`Ranked against the reference: ${this._gridCellLabel(g, this._gridRef)}.`));
    }
    if (view.checks) {
      const k = view.eligible.filter(Boolean).length;
      const line = noteEl(k ? `${k} of ${g.cells.length} cells meet the constraints; the rest are greyed and unranked.`
        : 'No cell meets every constraint, so nothing is ranked.');
      line.classList.add('mc-grid-qualify');
      wrapper.appendChild(line);
    }
    wrapper.appendChild(this._buildGridTable(g, det, ref, view));
    wrapper.appendChild(noteEl(this._gridNote(det, view)));
    wrapper.appendChild(this._buildGridList(g, det, view));
    wrapper.appendChild(this._buildGridDetail(g, ref));
    this._container.appendChild(wrapper);
  }

  /**
   * Every cell's value and rank on the chosen reading (design 100 §10). The paired reading
   * needs every cell paired with the reference. The construction guarantees that and this
   * checks anyway, falling back to levels with the reason named (§10.3.6).
   */
  _gridRankView(g, ref) {
    let rank = this._gridRank;
    let unpaired = null;
    if (rank.reading === GRID_READINGS.PAIRED) {
      unpaired = g.cells.map(c => pairingMismatches(ref.summary.pairing, c.summary.pairing)).find(m => m.length) ?? null;
      if (unpaired) rank = normalizeGridReading({ ...rank, reading: GRID_READINGS.LEVEL }, g.mode);
    }
    const metric  = gridMetric(rank.metric);
    const results = g.cells.map(c => gridCellMetric(c.rows, { ...rank, refRows: ref.rows }));
    const paired  = rank.reading === GRID_READINGS.PAIRED;
    // Constraints read each cell's own level, so moving the reference never changes which
    // cells qualify (§10.10). Null when none is active: every cell is in play.
    const active   = activeConstraints(rank.constraints);
    const checks   = active.length ? g.cells.map(c => gridConstraintCheck(c.rows, active)) : null;
    const eligible = checks?.map(c => c.meets) ?? null;
    return {
      rank, metric, results, ranks: rankCells(results, eligible), unpaired, paired, checks, eligible,
      // A difference has a sign, so it shades on two hues around zero; a win rate does not.
      diverging: paired && (metric.id === FAILURE_RATE || rank.stat !== GRID_STATS.WIN_RATE),
    };
  }

  /**
   * "Rank by" controls: the metric, then (MC mode only) the statistic, the reading and
   * survivors-only. A deterministic cell has one path, so it has none of those three.
   * A change re-renders; nothing re-runs.
   */
  _buildGridControls(g, det) {
    const rank = this._gridRank;
    const bar = document.createElement('div');
    bar.className = 'mc-grid-rank-controls';
    const set = (patch) => this._setGridRank(patch);
    const select = (cls, title, options, value, key) => {
      const s = document.createElement('select');
      s.className = cls;
      s.title = title;
      for (const [v, text] of options) {
        const o = document.createElement('option');
        o.value = v;
        o.textContent = text;
        s.appendChild(o);
      }
      s.value = value;
      s.addEventListener('change', () => set({ [key]: s.value }));
      return s;
    };

    bar.append(spanEl('mc-grid-rank-label', 'Rank by'),
      select('mc-grid-metric', 'What each cell shows and is ranked on',
        GRID_METRICS.map(m => [m.id, m.label]), rank.metric, 'metric'));
    if (det) return bar;

    const paired = rank.reading === GRID_READINGS.PAIRED;
    if (rank.metric !== FAILURE_RATE) {
      const stats = [GRID_STATS.P10, GRID_STATS.P50, GRID_STATS.P90, ...(paired ? [GRID_STATS.WIN_RATE] : [])];
      bar.appendChild(select('mc-grid-stat', 'Which percentile of the cell\'s paths (or of the paired difference)',
        stats.map(s => [s, STAT_LABELS[s]]), rank.stat, 'stat'));
    }
    bar.appendChild(select('mc-grid-reading', 'Each cell\'s own value, or its difference from the reference world by world',
      [[GRID_READINGS.LEVEL, 'Level'], [GRID_READINGS.PAIRED, 'Δ vs reference']], rank.reading, 'reading'));

    if (rank.metric !== FAILURE_RATE) {
      const label = document.createElement('label');
      label.className = 'mc-grid-survivors-label';
      label.title = 'Take the statistic over the paths that survived (paired: the worlds where both cells survive)';
      const box = document.createElement('input');
      box.type = 'checkbox';
      box.className = 'mc-grid-survivors';
      box.checked = rank.survivorsOnly;
      box.addEventListener('change', () => set({ survivorsOnly: box.checked }));
      label.append(box, document.createTextNode(' Survivors only'));
      bar.appendChild(label);
    }
    return bar;
  }

  /** Change how the cells are read. A re-render, never a re-run; the presenter hears it. */
  _setGridRank(patch) {
    this._gridRank = normalizeGridReading({ ...this._gridRank, ...patch }, this._grid.mode);
    this._renderGrid();
    this._emitGridSelection();
  }

  /** Read a cell against the reference, from the heatmap or the list. */
  _selectGridCell(index) {
    this._gridSel = index;
    this._renderGrid();
    this._emitGridSelection();
  }

  /**
   * The constraints editor (design 100 §10.10): typed rows of metric, statistic,
   * comparison and threshold, in a collapsible section that opens once any is set.
   */
  _buildGridConstraints(det) {
    const rows = this._gridRank.constraints;
    // The editor edits rows in place and does not say which cell changed. A row whose
    // metric changed takes that metric's better direction; the user can flip it after.
    const was = new Map(rows.map(r => [r, r.metric]));
    const editor = buildRowListEditor({
      rows,
      columns: [
        { field: 'metric', label: 'Metric', type: 'select', width: '2fr',
          options: GRID_METRICS.map(m => [m.id, m.label]) },
        ...(det ? [] : [{ field: 'stat', label: 'Statistic', type: 'select',
          options: (row) => (row?.metric === FAILURE_RATE ? [[GRID_STATS.P50, '—']] : LEVEL_STAT_OPTIONS) }]),
        { field: 'op', label: '', type: 'select', width: '48px', options: Object.entries(OP_LABELS) },
        { field: 'threshold', label: 'Threshold', type: 'number', step: 'any',
          placeholder: (row) => THRESHOLD_HINT[gridMetric(row.metric).unit] },
      ],
      newRow: () => ({ metric: FAILURE_RATE, stat: GRID_STATS.P50, op: GRID_CONSTRAINT_OPS.LE, threshold: 10 }),
      addLabel: '+ Constraint',
      emptyText: 'No constraints: every cell is ranked.',
      onChange: () => {
        for (const r of rows) if (was.has(r) && was.get(r) !== r.metric) r.op = betterOp(r.metric);
        this._setGridRank({ constraints: rows });
      },
    });
    return this._gridSection('mc-grid-constraints', '_gridConstraintsOpen', rows.length > 0,
      `Constraints${activeConstraints(rows).length ? ` (${activeConstraints(rows).length} active)` : ''}`, editor);
  }

  /** A collapsible section whose open state outlives the re-render a change causes. */
  _gridSection(cls, openKey, openByDefault, title, body) {
    const details = document.createElement('details');
    details.className = `mc-grid-section ${cls}`;
    details.open = this[openKey] ?? openByDefault;
    details.addEventListener('toggle', () => { this[openKey] = details.open; });
    const summary = document.createElement('summary');
    summary.textContent = title;
    details.append(summary, body);
    return details;
  }

  /** A constraint in words: "P10 Net-liquidity trough (real) ≥ $50k". */
  _constraintText(c, det) {
    const m = gridMetric(c.metric);
    const stat = det || m.id === FAILURE_RATE ? '' : `${STAT_LABELS[c.stat]} `;
    const t = m.unit === 'pct' ? `${c.threshold}%` : m.unit === 'money' ? fmtK(c.threshold) : String(c.threshold);
    return `${stat}${m.label} ${OP_LABELS[c.op]} ${t}`;
  }

  /** What a cell missed, with its own value beside each constraint. */
  _missText(misses, det) {
    return misses.map(({ constraint: c, value, unavailable }) => `${this._constraintText(c, det)} `
      + `(${unavailable ? 'unavailable' : fmtUnit(gridMetric(c.metric).unit, value)})`).join('; ');
  }

  /**
   * The ranked list (design 100 §10.10 C): one row per cell with the ranking column and
   * the chosen columns side by side. A header click sorts, a second reverses; a row click
   * selects the cell as a heatmap click does.
   */
  _buildGridList(g, det, view) {
    const { rank, metric: m, results, ranks, checks, paired } = view;
    const statOf = (id, stat) => (det || id === FAILURE_RATE ? '' : `${STAT_LABELS[stat]} `);

    // The chosen columns read levels. One that repeats the ranking column is dropped.
    const repeats = (c) => !paired && !rank.survivorsOnly && c.metric === m.id
      && (m.id === FAILURE_RATE || c.stat === rank.stat);
    const seen = new Set();
    const chosen = rank.columns.filter(c => !repeats(c)).map(c => {
      const cm  = gridMetric(c.metric);
      const res = g.cells.map(cell => gridCellMetric(cell.rows, c));
      return { key: `col:${c.metric}:${c.stat}`, label: `${statOf(c.metric, c.stat)}${cm.label}`, res, better: cm.better,
        text: (k) => this._gridValueText(res[k], { metric: cm, rank: { stat: c.stat }, paired: false }, false) };
    }).filter(c => !seen.has(c.key) && seen.add(c.key));

    const heads = [
      { key: 'rank', label: '#' },
      // The axes are named once, in the header; a row carries only its values. The full
      // label on every row pushed the value columns off the pane.
      { key: 'cell', label: g.axes.map(a => a.label).join(' · ') },
      { key: 'objective', label: `${paired ? 'Δ ' : ''}${statOf(m.id, rank.stat)}${m.label}`
        + (rank.survivorsOnly ? ' (survivors)' : '') },
      ...chosen,
      ...(checks ? [{ key: 'meets', label: 'Meets' }] : []),
    ];

    // Sort keys: smaller sorts first in a column's natural order (best first); null sorts
    // last in either direction. The ranking column sorts by rank, which already places
    // degenerate and ineligible cells.
    const valueKey = (r, better) => (r.unavailable || r.degenerate || !Number.isFinite(r.value) ? null
      : (better === 'higher' ? -r.value : r.value));
    const sort = rank.listSort;
    const keyOf = {
      rank: k => ranks[k], objective: k => ranks[k], cell: k => k,
      meets: k => (checks ? (checks[k].meets ? 0 : 1) : null),
      ...Object.fromEntries(chosen.map(c => [c.key, k => valueKey(c.res[k], c.better)])),
    }[sort.key] ?? (k => ranks[k]);
    const order = g.cells.map((_, k) => k).sort((a, b) => {
      const x = keyOf(a), y = keyOf(b);
      if (x == null || y == null) return (x == null) - (y == null) || a - b;
      return (sort.reversed ? y - x : x - y) || a - b;
    });

    const table = document.createElement('table');
    table.className = 'mc-shape-table mc-grid-list';
    const headRow = document.createElement('tr');
    for (const { key, label } of heads) {
      const th = document.createElement('th');
      th.dataset.key = key;
      th.title = 'Sort on this column; click again to reverse';
      th.textContent = label + (sort.key === key ? (sort.reversed ? ' ↑' : ' ↓') : '');
      th.addEventListener('click', () => this._setGridRank({
        listSort: { key, reversed: sort.key === key ? !sort.reversed : false },
      }));
      headRow.appendChild(th);
    }
    table.appendChild(document.createElement('thead')).appendChild(headRow);

    const body = table.appendChild(document.createElement('tbody'));
    for (const k of order) {
      const tr = document.createElement('tr');
      tr.className = 'mc-grid-list-row';
      tr.dataset.cell = String(k);
      if (k === this._gridRef) tr.classList.add('mc-grid-list-row--ref');
      if (k === this._gridSel) tr.classList.add('mc-grid-list-row--sel');
      if (view.eligible && !view.eligible[k]) tr.classList.add('mc-grid-list-row--excluded');
      const name = cell(g.cells[k].values.map(v => formatAxisValue(v)).join(' · ')
        + (k === this._gridRef ? ' (ref)' : ''), 'mc-shape-name');
      name.title = this._gridCellLabel(g, k);
      tr.append(
        cell(ranks[k] != null ? `#${ranks[k]}` : '—'),
        name,
        cell(this._gridValueText(results[k], view, k === this._gridRef)),
        ...chosen.map(c => cell(c.text(k))),
      );
      if (checks) tr.appendChild(cell(checks[k].meets ? '✓' : `✗ ${this._missText(checks[k].misses, det)}`, 'mc-grid-list-meets'));
      tr.addEventListener('click', () => this._selectGridCell(k));
      body.appendChild(tr);
    }

    const section = document.createElement('div');
    section.className = 'mc-ab-section mc-grid-list-section';
    const label = document.createElement('div');
    label.className = 'mc-section-label';
    label.textContent = 'Cells, ranked';
    const wrap = document.createElement('div');
    wrap.className = 'mc-grid-table-wrap';
    wrap.appendChild(table);
    section.append(label, this._buildGridColumns(det), wrap);
    return section;
  }

  /** The list's columns: a reorderable row-list of metric and statistic. */
  _buildGridColumns(det) {
    const rows = this._gridRank.columns;
    const editor = buildRowListEditor({
      rows,
      reorderable: true,
      columns: [
        { field: 'metric', label: 'Metric', type: 'select', width: '2fr',
          options: GRID_METRICS.map(m => [m.id, m.label]) },
        ...(det ? [] : [{ field: 'stat', label: 'Statistic', type: 'select',
          options: (row) => (row?.metric === FAILURE_RATE ? [[GRID_STATS.P50, '—']] : LEVEL_STAT_OPTIONS) }]),
      ],
      newRow: () => ({ metric: 'afterTaxNW', stat: GRID_STATS.P50 }),
      addLabel: '+ Column',
      emptyText: 'Only the ranking column.',
      onChange: () => this._setGridRank({ columns: rows }),
    });
    return this._gridSection('mc-grid-columns', '_gridColumnsOpen', false, 'Columns', editor);
  }

  /** What the cells show, in a sentence under the table. */
  _gridNote(det, { rank, metric: m, paired }) {
    const stat = STAT_LABELS[rank.stat];
    const ranked = '#n is the cell\'s rank.';
    if (det) return `Each cell: ${m.label} on its one run; ✗ marks a run that failed. Darker is better; ${ranked}`;
    const same = ' Every cell runs the same worlds, so any two cells compare path by path.';
    if (paired) {
      if (m.id === FAILURE_RATE) {
        return 'Each cell: worlds it rescues / makes worse than the reference; ⚠ marks state-dependent harm. '
          + `Green is better than the reference, red is worse; ${ranked}`;
      }
      if (rank.stat === GRID_STATS.WIN_RATE) {
        return `Each cell: the share of worlds where its ${m.label} beats the reference's. Darker is better; ${ranked}`;
      }
      return `Each cell: the ${stat} of its ${m.label} minus the reference's, world by world. `
        + `Green is better than the reference, red is worse; ${ranked}`;
    }
    if (m.id === FAILURE_RATE) return `Each cell: the share of its paths that failed. Darker is better; ${ranked}${same}`;
    const pool  = rank.survivorsOnly ? 'surviving paths (their count beside it)' : 'paths';
    const fails = m.zeroOnFailure && !rank.survivorsOnly
      ? ` "fails" marks a cell whose ${stat} falls among its failed paths; those rank last, fewest failures first.`
      : '';
    return `Each cell: the ${stat} of ${m.label} across its ${pool}. Darker is better; ${ranked}${fails}${same}`;
  }

  /** A cell's printed value on the view's reading. */
  _gridValueText(res, { metric: m, rank, paired }, isRef) {
    if (res.unavailable) return '—';
    if (res.degenerate)  return 'fails';
    if (paired) {
      if (isRef) return 'ref';
      // A zero count carries no sign: "−0" read as a loss that was not there.
      if (m.id === FAILURE_RATE) {
        return `${res.rescues ? '+' : ''}${res.rescues} / ${res.reverseRescues ? '−' : ''}${res.reverseRescues}`
          + (res.reverseRescues ? ' ⚠' : '');
      }
      if (rank.stat === GRID_STATS.WIN_RATE) return fmtPct(res.value);
      return fmtSignedUnit(m.unit, res.value);
    }
    return fmtUnit(m.unit, res.value);
  }

  /**
   * Each cell's shade (and hue, for a difference). Darker is better for every metric
   * (§10.3.5): values are turned so higher is better, then spread over the grid's own
   * range. A difference shades on its size, green where it beats the reference and red
   * where it trails. Unranked and degenerate cells stay blank, and so does a grid where
   * every cell ties, because nothing there stands out.
   */
  _gridShades({ results, ranks, diverging }) {
    const turned = results.map((r, k) => (ranks[k] == null || r.degenerate ? null
      : (r.better === 'higher' ? r.value : -r.value)));
    const vals = turned.filter(v => v != null);
    if (diverging) {
      const max = Math.max(0, ...vals.map(Math.abs));
      return turned.map(v => (v == null || v === 0 || !(max > 0)) ? { shade: 0, tone: null }
        : { shade: Math.round(10 + 50 * Math.abs(v) / max), tone: v > 0 ? 'gain' : 'loss' });
    }
    const lo = Math.min(...vals), hi = Math.max(...vals);
    return turned.map(v => ({ shade: v == null || !(hi > lo) ? 0 : Math.round(10 + 50 * (v - lo) / (hi - lo)), tone: null }));
  }

  _gridCellLabel(g, index) {
    const [rowAxis, colAxis] = g.axes;
    const v = g.cells[index].values;
    return `${rowAxis.label} ${formatAxisValue(v[0])}`
      + (colAxis ? `, ${colAxis.label} ${formatAxisValue(v[1])}` : '');
  }

  _buildGridTable(g, det, ref, view) {
    const [rowAxis, colAxis] = g.axes;
    const { metric: m, results, ranks } = view;
    const shades  = this._gridShades(view);
    // The best cell is outlined only when something ranks below it: a grid where every
    // cell ties has no best cell to point at.
    const maxRank = Math.max(0, ...ranks.filter(r => r != null));

    const wrap = document.createElement('div');
    wrap.className = 'mc-grid-table-wrap';
    const table = document.createElement('table');
    table.className = `mc-grid-table mc-grid-table--${det ? 'det' : 'mc'}`;

    const colValues = colAxis ? colAxis.values : [null];
    const thead = document.createElement('thead');
    // The column axis is named in a row of its own, spanning its values. In the corner it
    // set the width of the row-header column, and a long lever name pushed every cell off
    // to the right.
    if (colAxis) {
      const axisRow = document.createElement('tr');
      axisRow.appendChild(document.createElement('th'));
      const title = document.createElement('th');
      title.className = 'mc-grid-axis-title';
      title.colSpan = colValues.length;
      title.textContent = `${colAxis.label} →`;
      axisRow.appendChild(title);
      thead.appendChild(axisRow);
    }
    const headRow = document.createElement('tr');
    const corner = document.createElement('th');
    corner.className = 'mc-grid-corner';
    corner.textContent = `${rowAxis.label} ↓`;
    headRow.appendChild(corner);
    for (const v of colValues) {
      const th = document.createElement('th');
      th.textContent = colAxis ? formatAxisValue(v) : (view.paired ? `Δ ${m.label}` : m.label);
      if (colAxis && v === g.planValues?.[1]) { th.classList.add('mc-grid-plan'); th.title = 'The plan\'s value'; }
      headRow.appendChild(th);
    }
    thead.appendChild(headRow);
    table.appendChild(thead);

    const body = document.createElement('tbody');
    rowAxis.values.forEach((rv, r) => {
      const tr = document.createElement('tr');
      const th = document.createElement('th');
      th.textContent = formatAxisValue(rv);
      if (rv === g.planValues?.[0]) { th.classList.add('mc-grid-plan'); th.title = 'The plan\'s value'; }
      tr.appendChild(th);
      colValues.forEach((_, c) => {
        const index = r * colValues.length + c;
        const s = g.cells[index].summary;
        const res = results[index];
        const failed = det && s.failures > 0;
        const td = document.createElement('td');
        td.className = 'mc-grid-cell';
        td.dataset.cell = String(index);
        td.style.setProperty('--shade', `${shades[index].shade}%`);
        if (shades[index].tone) td.classList.add(`mc-grid-cell--${shades[index].tone}`);
        td.appendChild(spanEl('mc-grid-val',
          this._gridValueText(res, view, index === this._gridRef) + (failed ? ' ✗' : '')));
        if (res.survivors != null) {
          const sub = spanEl('mc-grid-sub', String(res.survivors));
          sub.title = 'surviving paths';
          td.appendChild(sub);
        }
        if (ranks[index] != null) td.appendChild(spanEl('mc-grid-rank', `#${ranks[index]}`));
        if (failed) td.classList.add('mc-grid-cell--failed');
        if (res.degenerate) td.classList.add('mc-grid-cell--degenerate');
        if (ranks[index] === 1 && maxRank > 1) td.classList.add('mc-grid-cell--best');
        if (view.paired && res.reverseRescues) td.classList.add('mc-grid-cell--harm');
        if (index === this._gridRef) td.classList.add('mc-grid-cell--ref');
        if (index === this._gridSel) td.classList.add('mc-grid-cell--sel');
        if (view.eligible && !view.eligible[index]) td.classList.add('mc-grid-cell--excluded');
        td.title = this._gridCellTitle(g, index, det, ref.rows, view, maxRank);
        td.addEventListener('click', () => this._selectGridCell(index));
        tr.appendChild(td);
      });
      body.appendChild(tr);
    });
    table.appendChild(body);
    wrap.appendChild(table);
    return wrap;
  }

  /** The hover text: the cell, its number, and its paired reading against the reference. */
  _gridCellTitle(g, index, det, refRows, view, maxRank) {
    const s = g.cells[index].summary;
    const m = view.metric;
    const stat = !det && m.id !== FAILURE_RATE ? `${STAT_LABELS[view.rank.stat]} ` : '';
    const rank = view.ranks[index];
    const lines = [
      this._gridCellLabel(g, index),
      det ? `after-tax NW ${fmtMoneyOrDash(s.medianAfterTaxNW)}${s.failures ? ' · the run failed' : ''}`
          : `failure ${fmtPct(s.failureRate)} (${s.failures} of ${s.n} paths)`,
      `${view.paired ? 'vs reference, ' : ''}${stat}${m.label}: `
        + this._gridValueText(view.results[index], view, index === this._gridRef)
        + (rank != null ? ` · rank #${rank} of ${maxRank}` : ''),
    ];
    const check = view.checks?.[index];
    if (check && !check.meets) lines.push(`misses: ${this._missText(check.misses, det)}`);
    if (index === this._gridRef) {
      lines.push('the reference cell');
    } else {
      const rows = g.cells[index].rows;
      const pm = pairedMetric(refRows, rows, 'afterTaxNW');
      if (det) {
        lines.push(`vs reference: after-tax NW ${fmtSignedMoney(pm.p50)}`);
      } else {
        const pr = pairedRescues(refRows, rows);
        lines.push(`vs reference: ${pr.rescues} rescued, ${pr.reverseRescues} reverse, `
          + `paired Δ P50 ${fmtSignedMoney(pm.p50)}`);
      }
    }
    return lines.join('\n');
  }

  /** The selected cell against the reference, or a hint when nothing is selected. */
  _buildGridDetail(g, ref) {
    const section = document.createElement('div');
    section.className = 'mc-ab-section mc-grid-detail';
    const head = document.createElement('div');
    head.className = 'mc-ab-head';
    const label = document.createElement('div');
    label.className = 'mc-section-label';
    head.appendChild(label);
    section.appendChild(head);

    const sel = this._gridSel;
    if (sel == null || sel === this._gridRef) {
      label.textContent = `Reference — ${this._gridCellLabel(g, this._gridRef)}`;
      section.appendChild(noteEl('Click a cell to read it against the reference (outlined). '
        + '"Make reference" moves the outline.'));
      return section;
    }

    label.textContent = `${this._gridCellLabel(g, sel)} vs reference ${this._gridCellLabel(g, this._gridRef)}`;
    const make = document.createElement('button');
    make.className = 'mc-metric-btn mc-grid-make-ref';
    make.textContent = 'Make reference';
    make.addEventListener('click', () => {
      this._gridRef = sel;
      this._gridSel = null;
      this._renderGrid();
      this._emitGridSelection();
    });
    head.appendChild(make);

    const cellB = g.cells[sel];
    // Paired by construction, and checked anyway: the construction is exactly the kind of
    // thing that breaks quietly (design 100 §6).
    const mismatches = pairingMismatches(ref.summary.pairing, cellB.summary.pairing);
    if (mismatches.length) {
      const banner = document.createElement('div');
      banner.className = 'mc-ab-banner';
      banner.textContent = `⚠ Not paired: ${mismatches.join('; ')}.`;
      section.appendChild(banner);
    } else {
      section.append(...this._buildPairedBlocks(ref.rows, cellB.rows, { a: 'the reference', b: 'this cell' }));
    }
    section.appendChild(this._buildSideBySideTable(ref.summary, ref.rows, cellB.summary, cellB.rows,
      { aName: 'Reference', bName: 'This cell' }));
    return section;
  }

  /**
   * "Partial: k of n" while a batch streams, or "Stopped at k of n" on a stopped result
   * (design 138). A stopped result is exactly a k-path run, because paths are seeded by
   * index, and the banner says so: it is a result, not a fragment of one.
   */
  _buildStreamBanner(summary) {
    let text = null;
    if (this._partial) {
      text = `Partial: ${this._partial.done} of ${this._partial.total} paths. `
        + 'The bands refine as paths land; Stop keeps what has finished.';
    } else if (summary?.stopped) {
      text = `Stopped at ${summary.stopped.at} of ${summary.stopped.of} paths. Paths are seeded by index, `
        + `so this is exactly a ${summary.stopped.at}-path run.`;
    }
    if (!text) return null;
    const el = document.createElement('div');
    el.className = 'mc-stream-banner';
    el.textContent = text;
    return el;
  }

  /** "Keep as baseline", or — when this batch IS the baseline — a pressed "Baseline ✕". */
  _buildBaselineButton(runs) {
    const isBaseline = !!this._baseline && this._baseline.result?.runs === runs;
    const btn = document.createElement('button');
    btn.className = 'mc-metric-btn mc-baseline-btn' + (isBaseline ? ' mc-metric-btn--active' : '');
    btn.textContent = isBaseline ? 'Baseline ✕' : (this._baseline ? 'Replace baseline' : 'Keep as baseline');
    btn.title = isBaseline
      ? 'This batch is the baseline. Click to clear it.'
      : 'Pin this batch. Later runs are compared against it, path by path.';
    btn.addEventListener('click', () => (isBaseline ? this.onClearBaseline : this.onKeepBaseline)?.());
    return btn;
  }

  /**
   * This batch against the kept baseline (design 100 §5).
   *
   * Paired first: path i is seeded by index, so it is the same world in both batches, and
   * the question becomes "in how many worlds did the change flip the outcome" — sharper
   * than two failure rates, which mix the change with sampling noise. Reverse rescues lead
   * because a nonzero count is state-dependent harm, the thing an average hides.
   *
   * Paired only when `pairingMismatches` finds nothing. Otherwise a banner names why, and
   * only the unpaired side-by-side is shown: a paired count across two random streams would
   * look exactly as precise and mean nothing.
   */
  _buildBaselineSection(summary, runs) {
    const base = this._baseline;
    if (!base?.result?.runs || base.result.runs === runs) return null;
    const bSummary = base.result.summary;
    const aRows = runsToRows(base.result.runs);
    const bRows = runsToRows(runs);

    const section = document.createElement('div');
    section.className = 'mc-ab-section';

    const head = document.createElement('div');
    head.className = 'mc-ab-head';
    const label = document.createElement('div');
    label.className = 'mc-section-label';
    const kept = base.keptAt instanceof Date ? ` kept ${base.keptAt.toTimeString().slice(0, 5)}` : '';
    // Design 138 §5.1: two different path counts pair on the seeds both have.
    const shared = sharedSeedCount(bSummary?.pairing, summary?.pairing);
    const paired = shared !== base.result.runs.length || shared !== runs.length
      ? ` · paired on ${shared} path${shared === 1 ? '' : 's'}` : '';
    label.textContent = `Against Baseline — ${base.result.runs.length} runs${kept}${paired}`;
    const clear = document.createElement('button');
    clear.className = 'mc-metric-btn mc-ab-clear';
    clear.textContent = 'Clear';
    clear.addEventListener('click', () => this.onClearBaseline?.());
    head.append(label, clear);
    section.appendChild(head);

    const mismatches = pairingMismatches(bSummary?.pairing, summary?.pairing);
    if (mismatches.length) {
      const banner = document.createElement('div');
      banner.className = 'mc-ab-banner';
      banner.textContent = `⚠ Not paired: ${mismatches.join('; ')}. Showing the two batches side by side only; `
        + 'a difference there mixes the change with sampling noise.';
      section.appendChild(banner);
    } else {
      section.append(this._buildSettledBlock(aRows, bRows), ...this._buildPairedBlocks(aRows, bRows));
    }

    if (mismatches.length || (shared === base.result.runs.length && shared === runs.length)) {
      section.appendChild(this._buildSideBySideTable(bSummary, aRows, summary, bRows));
    } else {
      // Paired on a subset (design 138 §5.1): compare the levels on the same paths too, or
      // the paths only one batch has read as a change.
      const inA = new Set(base.result.runs.map(r => r.seed));
      const inB = new Set(runs.map(r => r.seed));
      const aRuns = base.result.runs.filter(r => inB.has(r.seed));
      const bRuns = runs.filter(r => inA.has(r.seed));
      section.appendChild(this._buildSideBySideTable(sideBySideFigures(aRuns), runsToRows(aRuns),
        sideBySideFigures(bRuns), runsToRows(bRuns), { title: `Side by side, ${shared} shared paths` }));
    }
    return section;
  }

  /**
   * How sure the paired answer is (design 138 §4): the change in failure rate, and worlds
   * ahead minus worlds behind on after-tax net worth, each with a 95% confidence SEQUENCE.
   * It stays valid however often it is looked at, so a run can be stopped the moment the
   * answer it needs is settled. Settled = the interval excludes zero.
   */
  _buildSettledBlock(aRows, bRows) {
    const { failure, ahead } = pairedSequences(aRows, bRows, { metric: 'afterTaxNW' });
    const range = (s) => (s.n ? `[${fmtPp(s.lo)}, ${fmtPp(s.hi)}]` : '');
    const verdict = (s, { better, worse, betterSign }) => {
      if (!s.n) return { text: '—' };
      if (!s.settled) return { text: 'not settled yet' };
      const good = s.settled === betterSign;
      return { text: `${good ? better : worse} — settled`, cls: good ? 'mc-badge-value--success' : 'mc-badge-value--failure' };
    };
    const fv = verdict(failure, { better: 'fewer failures', worse: 'more failures', betterSign: -1 });
    const av = verdict(ahead,   { better: 'ahead',          worse: 'behind',        betterSign: 1 });
    const block = document.createElement('div');
    block.className = 'mc-ab-settled';
    const grid = badgeGrid([
      { label: 'Failure Rate Change', value: fmtPp(failure.mean),
        title: `This run − the baseline, over ${failure.n} paired paths. 95% interval ${range(failure)}.` },
      { label: 'Failure: 95% Interval', value: range(failure) || '—' },
      { label: 'Failure Verdict', value: fv.text, cls: fv.cls },
      { label: 'Ahead − Behind (after-tax NW)', value: fmtPp(ahead.mean),
        title: `(worlds ahead − worlds behind) ÷ ${ahead.n} paired paths. 95% interval ${range(ahead)}.` },
      { label: 'Ahead: 95% Interval', value: range(ahead) || '—' },
      { label: 'Ahead Verdict', value: av.text, cls: av.cls },
    ]);
    block.append(grid, noteEl('95% intervals that stay valid however often you look, so you can stop the run once '
      + 'the answer you need is settled (the interval excludes zero). A change that flips very few worlds may '
      + 'never settle; that is the honest answer, not a shortfall in paths.'));
    return block;
  }

  /**
   * Rescue counts, then the paired after-tax NW delta. `names` words the two arms: a
   * baseline and this run in the batch view, the reference and a cell in the grid.
   */
  _buildPairedBlocks(aRows, bRows, names = { a: 'the baseline', b: 'this run' }) {
    const r = pairedRescues(aRows, bRows);
    const blocks = [
      badgeGrid([
        { label: 'Reverse Rescues', value: String(r.reverseRescues),
          cls: r.reverseRescues ? 'mc-badge-value--failure' : undefined,
          title: `Worlds that survived ${names.a} and fail in ${names.b}.` },
        { label: 'Rescues', value: String(r.rescues),
          cls: r.rescues ? 'mc-badge-value--success' : undefined,
          title: `Worlds that failed in ${names.a} and survive in ${names.b}.` },
        { label: 'Fail in Both',    value: String(r.both) },
        { label: 'Survive in Both', value: String(r.neither) },
      ]),
    ];
    blocks[0].classList.add('mc-ab-rescues');
    blocks.push(noteEl(r.reverseRescues
      ? `${r.reverseRescues} world(s) that survived ${names.a} fail here: state-dependent harm to explain, `
        + 'not noise to average away.'
      : r.rescues
        ? `No world got worse. On survival the change weakly dominates across these ${r.n} paths.`
        : `No world changed outcome across these ${r.n} paths.`));

    const pm = pairedMetric(aRows, bRows, 'afterTaxNW');
    if (pm.n) {
      const grid = badgeGrid([
        { label: 'Ahead (after-tax NW)',  value: String(pm.wins),
          title: `Worlds where ${names.b} ends with more after-tax net worth than ${names.a}.` },
        { label: 'Behind (after-tax NW)', value: String(pm.losses),
          cls: pm.losses ? 'mc-badge-value--warning' : undefined },
        { label: 'Paired Δ P10', value: fmtSignedMoney(pm.p10) },
        { label: 'Paired Δ P50', value: fmtSignedMoney(pm.p50) },
        { label: 'Paired Δ P90', value: fmtSignedMoney(pm.p90) },
      ]);
      grid.classList.add('mc-ab-delta');
      blocks.push(grid, noteEl(
        `Percentiles of each world's own difference (${names.b} − ${names.a}), not of either arm's level. `
        + `Median relative change ${fmtSignedPct(pm.medianRel)}`
        + (pm.ties ? `; ${pm.ties} tied` : '')
        + (pm.missing ? `; ${pm.missing} path(s) had no after-tax value` : '') + '.'));
    }
    return blocks;
  }

  /** Both batches' headline numbers side by side, with the change. Shown paired or not. */
  _buildSideBySideTable(aSummary, aRows, bSummary, bRows,
    { aName = 'Baseline', bName = 'This run', title = 'Side by side' } = {}) {
    const rows = [
      { name: 'Failure rate', a: failureRate(aRows), b: failureRate(bRows), pct: true, lowerIsBetter: true },
      { name: 'P10 Net Worth', a: aSummary?.p10, b: bSummary?.p10 },
      { name: 'P50 Net Worth', a: aSummary?.p50, b: bSummary?.p50 },
      { name: 'P90 Net Worth', a: aSummary?.p90, b: bSummary?.p90 },
      { name: 'Median NW CAGR', a: aSummary?.pathShape?.medianNetWorthCagr,
        b: bSummary?.pathShape?.medianNetWorthCagr, pct: true },
      { name: 'Liquidity Trough P10', a: aSummary?.pathShape?.p10TroughRealNetLiquidity,
        b: bSummary?.pathShape?.p10TroughRealNetLiquidity },
    ].filter(r => r.a != null || r.b != null);

    const table = document.createElement('table');
    table.className = 'mc-shape-table mc-ab-table';
    table.innerHTML = `<thead><tr><th class="mc-shape-name">${title}</th>`
      + `<th>${aName}</th><th>${bName}</th><th>Change</th></tr></thead>`;
    const body = document.createElement('tbody');
    for (const r of rows) {
      const d = (r.a != null && r.b != null) ? r.b - r.a : null;
      const fmt = r.pct ? fmtPct : fmtMoneyOrDash;
      const better = d == null || d === 0 ? null : (r.lowerIsBetter ? d < 0 : d > 0);
      const tr = document.createElement('tr');
      tr.append(
        cell(r.name, 'mc-shape-name'), cell(fmt(r.a)), cell(fmt(r.b)),
        cell(r.pct ? fmtPp(d) : fmtSignedMoney(d),
          better == null ? undefined : `mc-ab-change--${better ? 'better' : 'worse'}`),
      );
      body.appendChild(tr);
    }
    table.appendChild(body);
    return table;
  }

  /**
   * Path shape, failure by realized return, and what separates a failing path (design 100
   * §3). All of it was already on the result — `summary.pathShape` and each run's own
   * `pathShape` — and nothing displayed it.
   *
   * Absent, not zero, for a result without `pathShape` (an older or restored result): a
   * row of 0% badges would read as a measurement.
   */
  _buildPathShapeSection(summary, runs) {
    const ps = summary?.pathShape;
    if (!ps) return null;

    const section = document.createElement('div');
    section.className = 'mc-shape-section';

    const label = document.createElement('div');
    label.className = 'mc-section-label';
    label.textContent = 'Path Shape — sequence risk and liquidity';
    section.appendChild(label);

    const badges = [
      { label: 'Median NW CAGR',          value: fmtPct(ps.medianNetWorthCagr) },
      { label: 'Median Worst 5-yr',       value: fmtPct(ps.medianWorst5yrCagr) },
      { label: 'Median Max Drawdown',     value: fmtPct(ps.medianMaxDrawdown) },
      { label: 'Fail | Weak 1st Decade',  value: fmtPct(ps.failureRateBelowMedianDecade),
        cls: 'mc-badge-value--failure',
        title: 'Failure rate among paths whose net worth at ~10 years was below the cross-path median.' },
      // Muted, not green: it is still a FAILURE rate, and green reads as "good".
      { label: 'Fail | Strong 1st Decade', value: fmtPct(ps.failureRateAboveMedianDecade),
        title: 'Failure rate among paths whose net worth at ~10 years was at or above the median. '
          + 'A wide gap to the weak-decade rate is sequence-of-returns risk stated directly.' },
      { label: 'Liquidity Trough P50',    value: fmtMoneyOrDash(ps.medianTroughRealNetLiquidity),
        title: 'Real (base-year) spendable wealth at its deepest fall from peak. Excludes the house and company equity.' },
      { label: 'Liquidity Trough P10',    value: fmtMoneyOrDash(ps.p10TroughRealNetLiquidity) },
    ];
    // Plan-dependent readouts appear only when the plan has the thing they describe.
    if (ps.medianHouseCagr != null) {
      badges.push(
        { label: 'Median House CAGR',     value: fmtPct(ps.medianHouseCagr) },
        { label: 'Median House Drawdown', value: fmtPct(ps.medianHouseMaxDrawdown) },
      );
    }
    if ((ps.p90RepairSpend ?? 0) > 0) {
      badges.push(
        { label: 'Repair Spend P50', value: fmtMoneyOrDash(ps.medianRepairSpend) },
        { label: 'Repair Spend P90', value: fmtMoneyOrDash(ps.p90RepairSpend) },
      );
    }

    const grid = document.createElement('div');
    grid.className = 'mc-badge-grid';
    for (const b of badges) {
      const card = document.createElement('div');
      card.className = 'mc-badge-card';
      if (b.title) card.title = b.title;
      const l = document.createElement('div');
      l.className = 'mc-badge-label';
      l.textContent = b.label;
      const v = document.createElement('div');
      v.className = `mc-badge-value ${b.cls ?? 'mc-badge-value--muted'}`;
      v.textContent = b.value;
      card.append(l, v);
      grid.appendChild(card);
    }
    section.appendChild(grid);

    const rows = runsToRows(runs);
    const bandTable = this._buildReturnBandTable(rows);
    if (bandTable) section.appendChild(bandTable);
    const drivers = this._buildDriversTable(rows);
    if (drivers) section.appendChild(drivers);
    return section;
  }

  /**
   * "Ran with: Equity: Historical bootstrap, 1951–2023 …" — the return processes and the
   * historical years this batch sampled (design 133), as recorded when it ran. The Monte Carlo
   * tab's return-paths line describes the plan NOW; once the plan moves on, this is the only
   * place that says what these results are.
   */
  _buildRanWith(info) {
    const text = info ? formatReturnPaths(info) : '';
    if (!text) return null;
    const el = document.createElement('div');
    el.className = 'mc-ran-with';
    el.textContent = `Ran with: ${text}`;
    el.title = 'The return processes and historical years this batch ran with, recorded when it ran.';
    return el;
  }

  /**
   * The rolling-start strip (design 133 §4.3): one tile per historical start year, marked
   * when any of its paths failed, and shaded when its pinned run is under 15 years (§11 Q4:
   * shaded, never dropped). The tile's title and the table under it carry success, the
   * lowest real spendable wealth and the median terminal net worth. Shown only for a batch
   * that rolled: a pinned or random batch has no start years to compare.
   */
  _buildStartYearSection(summary, runs) {
    if (summary?.pairing?.equityStart !== 'ROLLING') return null;
    // The yearly series holds a point at each year boundary, the first and the last included,
    // so a 15-year plan has 16 points and 15 years of returns.
    const horizonYears = Math.max(0, ...runs.map(r => (r.timeSeries?.length ?? 1) - 1)) || null;
    const years = byStartYear(runsToRows(runs), {
      lastYear: HISTORICAL_LAST_YEAR, horizonYears, shadeYears: ROLLING_SHADE_YEARS,
    });
    if (!years.length) return null;

    const section = document.createElement('div');
    section.className = 'mc-shape-section mc-start-section';
    const label = document.createElement('div');
    label.className = 'mc-section-label';
    label.textContent = 'By Start Year — rolling historical starts';
    section.appendChild(label);

    const failing = years.filter(y => y.failed > 0);
    const counts  = new Set(years.map(y => y.n));
    // Tint by rank of the median terminal net worth: a plan that never fails still shows which
    // starts left it poorest. Rank, not value: a few rich starts would wash the rest out.
    const ranked  = years.filter(y => y.medianNw != null && isFinite(y.medianNw))
      .sort((a, b) => a.medianNw - b.medianNw);
    const shadeOf = new Map(ranked.map((y, i) =>
      [y.startYear, ranked.length > 1 ? Math.round(60 * (1 - i / (ranked.length - 1))) : 0]));
    // Named only where three is a few of many: of a handful of starts, the tiles say it.
    const poorest = ranked.length >= 10 ? ranked.slice(0, 3).map(y => y.startYear) : [];
    const money   = years[0].real ? 'in today\'s dollars' : 'nominal';
    const summaryEl = document.createElement('div');
    summaryEl.className = 'mc-start-summary';
    summaryEl.textContent = (failing.length
      ? `Fails in ${failing.length} of ${years.length} start years: ${failing.map(y => y.startYear).join(', ')}.`
      : `Survives all ${years.length} start years.`)
      + (poorest.length ? ` Least wealth at the end (${money}): ${poorest.join(', ')}.` : '')
      + (counts.size > 1 ? ' Some start years ran more paths than others: set the runs to a multiple of '
        + `${years.length} to run each the same number of times.` : '');
    section.appendChild(summaryEl);

    const strip = document.createElement('div');
    strip.className = 'mc-start-strip';
    strip.setAttribute('role', 'list');
    for (const y of years) {
      // A button: it opens that start year's runs in the run list (design 133 §4.3).
      const tile = document.createElement('button');
      tile.type = 'button';
      tile.className = 'mc-start-tile'
        + (y.failed > 0 ? ' mc-start-tile--fails' : '')
        + (y.short ? ' mc-start-tile--short' : '');
      tile.setAttribute('role', 'listitem');
      tile.dataset.startYear = String(y.startYear);
      if (shadeOf.has(y.startYear)) tile.style.setProperty('--shade', `${shadeOf.get(y.startYear)}%`);
      const mark = y.n === 1 ? (y.failed ? '✗' : '✓') : fmtPct(y.successRate);
      tile.textContent = `${y.startYear} ${mark}`;
      tile.title = `${y.startYear}: ${y.n} path${y.n === 1 ? '' : 's'}, success ${fmtPct(y.successRate)}; `
        + `lowest real spendable ${fmtMoneyOrDash(y.minRealNetLiq)}; median terminal net worth `
        + `${fmtMoneyOrDash(y.medianNw)}${y.real ? ' in today\'s dollars' : ' (nominal)'}; replays ${y.pinnedYears} year${y.pinnedYears === 1 ? '' : 's'} of history`
        + (y.short ? ', then random blocks' : '') + '. Click to show its runs.';
      tile.addEventListener('click', () => this.onStartYearSelected?.(y.startYear));
      strip.appendChild(tile);
    }
    section.appendChild(strip);

    const note = document.createElement('div');
    note.className = 'mc-shape-note';
    const shortN = years.filter(y => y.short).length;
    note.textContent = 'Each path replays its start year and the years after it in order. '
      + `The darker a tile, the less net worth that start ended with (${money}, ranked). `
      + (shortN ? `${shortN} faded start year${shortN === 1 ? '' : 's'} replay fewer than `
        + `${Math.min(ROLLING_SHADE_YEARS, horizonYears ?? ROLLING_SHADE_YEARS)} years before the `
        + `history ends in ${HISTORICAL_LAST_YEAR}; random blocks carry the rest, so read them as partly history.`
        : 'Every start replays history for the whole plan.');
    section.appendChild(note);

    const details = document.createElement('details');
    details.className = 'mc-start-details';
    const sum = document.createElement('summary');
    sum.textContent = 'Table';
    details.appendChild(sum);
    const table = document.createElement('table');
    table.className = 'mc-shape-table mc-start-table';
    const nwHead = years[0].real ? 'Median terminal NW (today\'s USD)' : 'Median terminal NW (USD, nominal)';
    table.innerHTML = '<thead><tr><th class="mc-shape-name">Start year</th><th>Paths</th>'
      + `<th>Success</th><th>Lowest real spendable</th><th>${nwHead}</th>`
      + '<th>History years</th></tr></thead>';
    const body = document.createElement('tbody');
    for (const y of years) {
      const tr = document.createElement('tr');
      const cls = [y.failed > 0 ? 'mc-start-row--fails' : '', y.short ? 'mc-start-row--short' : '']
        .filter(Boolean).join(' ');
      if (cls) tr.className = cls;
      tr.append(
        cell(String(y.startYear), 'mc-shape-name'),
        cell(String(y.n)),
        cell(fmtPct(y.successRate)),
        cell(fmtMoneyOrDash(y.minRealNetLiq)),
        cell(fmtMoneyOrDash(y.medianNw)),
        cell(String(y.pinnedYears)),
      );
      body.appendChild(tr);
    }
    table.appendChild(body);
    details.appendChild(table);
    section.appendChild(details);
    return section;
  }

  /**
   * Failure rate by realized net-worth CAGR (design 100 §3). Realized, not the sampled
   * mean: since design 98 M3 every path draws its own year-by-year returns, so the
   * sampled mean no longer says which paths fail.
   */
  _buildReturnBandTable(rows) {
    const bands = failureByBand(rows, 'netWorthCagr', RETURN_BAND_EDGES).filter(b => b.n > 0);
    if (!bands.length) return null;
    const unbanded = rows.filter(r => typeof r.netWorthCagr !== 'number').length;

    const wrap = document.createElement('div');
    wrap.className = 'mc-shape-block mc-band-block';
    const label = document.createElement('div');
    label.className = 'mc-section-label';
    label.textContent = 'Failure Rate by Realized Return';
    wrap.appendChild(label);

    const table = document.createElement('table');
    table.className = 'mc-shape-table mc-band-table';
    table.innerHTML = '<thead><tr><th class="mc-shape-name">Realized NW CAGR</th>'
      + '<th>Paths</th><th>Failure Rate</th></tr></thead>';
    const body = document.createElement('tbody');
    for (const b of bands) {
      const tr = document.createElement('tr');
      if (b.rate > 0) tr.className = 'mc-band-row--fails';
      tr.append(
        cell(bandLabel(b), 'mc-shape-name'),
        cell(String(b.n)),
        cell(fmtPct(b.rate)),
      );
      body.appendChild(tr);
    }
    table.appendChild(body);
    wrap.appendChild(table);

    const note = document.createElement('div');
    note.className = 'mc-shape-note';
    note.textContent = 'Turns "N% of paths fail" into a return threshold: the realized growth below which '
      + 'this plan fails.'
      + (unbanded ? ` ${unbanded} path(s) had no computable CAGR (net worth reached zero) and are not banded.` : '');
    wrap.appendChild(note);
    return wrap;
  }

  /** Failed vs surviving paths on the explanatory fields. Omitted when nothing failed. */
  _buildDriversTable(rows) {
    const d = failureDrivers(rows, ['netWorthCagr', 'worst5yrCagr', 'maxDrawdown']);
    if (!d.nFailed || !d.nSurvived) return null;

    const wrap = document.createElement('div');
    wrap.className = 'mc-shape-block mc-drivers-block';
    const label = document.createElement('div');
    label.className = 'mc-section-label';
    label.textContent = `What Separates a Failing Path — ${d.nFailed} failed / ${d.nSurvived} survived`;
    wrap.appendChild(label);

    const table = document.createElement('table');
    table.className = 'mc-shape-table mc-drivers-table';
    table.innerHTML = '<thead><tr><th class="mc-shape-name">Mean of</th>'
      + '<th>Failed</th><th>Survived</th></tr></thead>';
    const body = document.createElement('tbody');
    const NAMES = { netWorthCagr: 'Realized NW CAGR', worst5yrCagr: 'Worst 5-yr window', maxDrawdown: 'Max drawdown' };
    for (const f of d.fields) {
      if (f.failed == null && f.survived == null) continue;
      const tr = document.createElement('tr');
      tr.append(cell(NAMES[f.key], 'mc-shape-name'), cell(fmtPct(f.failed)), cell(fmtPct(f.survived)));
      body.appendChild(tr);
    }
    if (d.oofYears.length) {
      const tr = document.createElement('tr');
      const mid = d.oofYears[Math.floor((d.oofYears.length - 1) / 2)];
      // Both years describe FAILED paths — a survivor has no out-of-funds year — so they
      // share the Failed column; splitting them across the two columns read as a survivor
      // running out of money.
      tr.append(cell('Out-of-funds year', 'mc-shape-name'),
        cell(`median ${mid} · earliest ${d.oofYears[0]}`), cell('—'));
      body.appendChild(tr);
    }
    table.appendChild(body);
    wrap.appendChild(table);
    return wrap;
  }

  /**
   * The asset mix as a distribution (design 82 §8, design 100 §4). Present only for a run
   * made with `mix: true`.
   *
   * One class at a time, picked by chip: per-class bands are MARGINAL — the p90 of one class
   * and of another come from different paths — so they are never stacked, and six overlaid
   * bands are unreadable. The failed paths' median rides on the same chart as a dashed line,
   * because "is the shape the failure mechanism?" is the question this view exists for.
   */
  _buildMixSection(runs) {
    const ms = mixSeriesFromRuns(runs);
    if (!ms) return null;

    const all      = mixBands(ms);
    const byOut    = mixByOutcome(ms, { percentiles: [0.5] });
    // A class no path ever held is a chip that draws nothing — drop it.
    const classes  = ms.classes.filter(c => (all.bands[c]?.[0.9] ?? []).some(v => v > 0));
    if (!classes.length) return null;
    this._mixData  = { years: ms.years, bands: all.bands, failed: byOut.failed.bands, nFailed: byOut.nFailed };
    this._mixClass = classes.includes('EQUITY') ? 'EQUITY' : classes[0];

    const section = document.createElement('div');
    section.className = 'mc-shape-section mc-mix-section';
    const label = document.createElement('div');
    label.className = 'mc-section-label';
    label.textContent = 'Asset Mix — share of gross assets, P10–P90 per class';
    section.appendChild(label);

    const dark  = isDarkTheme();
    const chips = document.createElement('div');
    chips.className = 'mc-mix-chips';
    classes.forEach((cls, i) => {
      const chip = document.createElement('button');
      chip.className = 'mc-mix-chip' + (cls === this._mixClass ? ' mc-mix-chip--active' : '');
      chip.dataset.cls = cls;
      const swatch = document.createElement('i');
      swatch.style.background = colorForSeriesKey(cls, i, { dark });
      chip.append(swatch, document.createTextNode(cls));
      chip.addEventListener('click', () => {
        this._mixClass = cls;
        for (const c of chips.children) c.classList.toggle('mc-mix-chip--active', c.dataset.cls === cls);
        this._mixChart?.setOption(this._mixChartOption(), true);
      });
      chips.appendChild(chip);
    });
    section.appendChild(chips);

    const wrap = document.createElement('div');
    wrap.className = 'mc-mix-wrap';
    const div = document.createElement('div');
    div.className = 'mc-chart-fill';
    this._mixDiv = div;
    wrap.appendChild(div);
    section.appendChild(wrap);

    const note = document.createElement('div');
    note.className = 'mc-shape-note';
    note.textContent = 'Bands are marginal: the P90 of one class and of another come from different paths, '
      + 'so they do not sum to 100%. Dashed = median share on paths that failed.';
    section.appendChild(note);

    section.appendChild(this._buildThresholdTable(ms));
    const gap = this._buildOutcomeGapTable(ms);
    if (gap) section.appendChild(gap);
    return section;
  }

  /** eCharts option for the selected class: P10–P90 band, P50 line, failed-path median. */
  _mixChartOption() {
    const { years, bands, failed, nFailed } = this._mixData;
    const cls   = this._mixClass;
    const b     = bands[cls] ?? {};
    const color = colorForSeriesKey(cls, 0, { dark: isDarkTheme() });
    const p10   = b[0.1] ?? [];
    const p90   = b[0.9] ?? [];
    const textDim = readThemeColor('--text-dim');
    const border  = readThemeColor('--border');
    const red     = readThemeColor('--red');
    // Rescale per class: pinned at 0–100%, a low-share class is flattened against the floor.
    const yMax  = shareAxisMax(p90, b[0.5], nFailed > 0 ? failed[cls]?.[0.5] : null);
    const pct = (v) => (v == null ? '—' : `${+(v * 100).toFixed(v < 0.1 ? 1 : 0)}%`);

    const series = [
      { id: 'lo', type: 'line', stack: 'band', data: p10, symbol: 'none', lineStyle: { opacity: 0 },
        tooltip: { show: false }, emphasis: { disabled: true } },
      { id: 'band', type: 'line', stack: 'band', data: p90.map((v, i) => (v == null || p10[i] == null ? null : v - p10[i])),
        symbol: 'none', lineStyle: { opacity: 0 }, areaStyle: { color, opacity: 0.25 },
        tooltip: { show: false }, emphasis: { disabled: true } },
      { id: 'p50', name: 'P50', type: 'line', data: b[0.5] ?? [], symbol: 'none', lineStyle: { color, width: 2 } },
    ];
    if (nFailed > 0) {
      series.push({ id: 'failed', name: 'Failed P50', type: 'line', data: failed[cls]?.[0.5] ?? [],
        symbol: 'none', lineStyle: { color: red, width: 1.5, type: 'dashed' } });
    }
    return {
      backgroundColor: 'transparent',
      animation: false,
      grid: { top: 12, right: 16, bottom: 28, left: 16, containLabel: true },
      xAxis: { type: 'category', data: years, axisLabel: { color: textDim, fontSize: 10, fontFamily: 'monospace' },
        axisLine: { lineStyle: { color: border } } },
      yAxis: { type: 'value', min: 0, max: yMax, axisLabel: { color: textDim, fontSize: 10, fontFamily: 'monospace', formatter: pct },
        splitLine: { lineStyle: { color: border } } },
      tooltip: {
        trigger: 'axis',
        formatter: (params) => {
          const i = params[0]?.dataIndex;
          if (i == null) return '';
          const lines = [`${years[i]} · ${cls}`, `P10 ${pct(p10[i])} · P50 ${pct(b[0.5]?.[i])} · P90 ${pct(p90[i])}`];
          if (nFailed > 0) lines.push(`failed paths P50 ${pct(failed[cls]?.[0.5]?.[i])}`);
          return lines.join('<br>');
        },
      },
      series,
    };
  }

  /** P(threshold) over the paths — the readouts worth quoting (design 82 §8.2). */
  _buildThresholdTable(ms) {
    const rows = thresholdProbabilities(ms, DEFAULT_MIX_THRESHOLDS);
    const wrap = document.createElement('div');
    wrap.className = 'mc-shape-block mc-threshold-block';
    const label = document.createElement('div');
    label.className = 'mc-section-label';
    label.textContent = 'Share of Paths Meeting Each Condition';
    wrap.appendChild(label);

    const table = document.createElement('table');
    table.className = 'mc-shape-table mc-threshold-table';
    table.innerHTML = '<thead><tr><th class="mc-shape-name">Condition</th><th>Paths</th><th>Probability</th></tr></thead>';
    const body = document.createElement('tbody');
    for (const r of rows) {
      const tr = document.createElement('tr');
      tr.title = r.excluded ? `${r.excluded} path(s) had no assets left in the window and are excluded.` : '';
      tr.append(cell(r.label, 'mc-shape-name'), cell(`${r.hits} / ${r.n}`), cell(fmtPct(r.rate)));
      body.appendChild(tr);
    }
    table.appendChild(body);
    wrap.appendChild(table);
    return wrap;
  }

  /** Median share at the horizon, failed vs survived, sorted by gap. Omitted without both. */
  _buildOutcomeGapTable(ms) {
    const g = outcomeGapAt(ms);
    if (!g.nFailed || !g.nSurvived) return null;
    const rows = g.rows
      .filter(r => (r.failed ?? 0) > 0.005 || (r.survived ?? 0) > 0.005)
      .sort((a, b) => Math.abs(b.gap ?? 0) - Math.abs(a.gap ?? 0));
    if (!rows.length) return null;

    const wrap = document.createElement('div');
    wrap.className = 'mc-shape-block mc-gap-block';
    const label = document.createElement('div');
    label.className = 'mc-section-label';
    label.textContent = `Mix at ${g.year} — ${g.nFailed} failed / ${g.nSurvived} survived (median share)`;
    wrap.appendChild(label);

    const table = document.createElement('table');
    table.className = 'mc-shape-table mc-gap-table';
    table.innerHTML = '<thead><tr><th class="mc-shape-name">Class</th><th>Failed</th><th>Survived</th><th>Gap</th></tr></thead>';
    const body = document.createElement('tbody');
    for (const r of rows) {
      const tr = document.createElement('tr');
      const gapTxt = r.gap == null ? '—' : `${r.gap > 0 ? '+' : ''}${(r.gap * 100).toFixed(1)}%`;
      tr.append(cell(r.key, 'mc-shape-name'), cell(fmtPct(r.failed)), cell(fmtPct(r.survived)), cell(gapTxt));
      body.appendChild(tr);
    }
    table.appendChild(body);
    wrap.appendChild(table);

    const note = document.createElement('div');
    note.className = 'mc-shape-note';
    note.textContent = 'A large positive gap on an illiquid class means the paths that ran out of money '
      + 'were the paths that ended holding it — the shape is the failure mechanism.';
    wrap.appendChild(note);
    return wrap;
  }

  /**
   * Spending over time (design 140). Always present when the paths carry a consumption
   * reading, which every batch run does at default telemetry. It judges a plan by what it lets
   * the household spend, not only by whether the liquid book hit zero. That matters most under
   * an adaptive rule, where the failure rate stops measuring plan quality (§1).
   *
   * Contents:
   * - the badges, led by the CE spend
   * - the annual living-spend fan
   * - the spend-vs-estate scatter
   * - with *Record spending*, the cube's lifetime table (design 89 §21.4)
   *
   * Living spend is in the consumption convention (anchor FX, residence index) and the cube
   * in the USD-cost convention (spot FX, US index). They are never drawn on one axis (§3).
   */
  _buildSpendingSection(summary, runs) {
    const ctx    = summary?.spendingContext ?? null;
    const series = spendingSeriesFromRuns(runs, ctx);
    const records = (runs ?? []).map(r => r.spending ?? null);
    const hasCube = records.some(Boolean);
    if (!series && !hasCube) return null;

    const section = document.createElement('div');
    section.className = 'mc-shape-section mc-spend-section';
    this._spendSectionEl = section;

    // Follow the display currency where it can be done exactly. Base-year AUD is base-year USD
    // times the path's anchor rate, the rate consumption was converted at. Anything else in AUD
    // (spot) would be neither convention, so USD and AUD are the two choices.
    const reg = ServiceRegistry.getInstance?.()?.schemaRegistry;
    const ccy = reg?.displayCurrencyCode?.() === 'AUD' ? 'AUD' : 'USD';
    const baseAnchor = ctx?.anchorUsdAud ?? null;
    const scaled = series && ccy === 'AUD'
      ? spendingSeriesFromRuns(runs, ctx, { scale: (r) => anchorUsdAudOf(r, baseAnchor) })
      : series;
    const baseSeries = series ? this._baselineSpendSeries(summary, runs, ccy) : null;

    const label = document.createElement('div');
    label.className = 'mc-section-label';
    label.textContent = series
      ? `Spending over Time — base-year ${ccy}, full years ${series.from}–${series.to}`
      : 'Spending — lifetime, real base-year dollars';
    if (series) {
      const tag = document.createElement('span');
      tag.className = 'mc-spend-real-tag';
      tag.textContent = 'always real';
      tag.title = 'Spending is recorded in real terms as the run goes, and every figure here '
        + '(CE, cuts, the floor) only means something in real terms. The Real / Nominal switch '
        + 'changes net worth, not this section.';
      label.appendChild(tag);
    }
    section.appendChild(label);
    if (series && reg?.valueBasis?.() !== 'real') {
      section.appendChild(noteEl('The app is set to Nominal, but spending stays real here. In nominal '
        + 'dollars inflation alone would raise each year\'s spend: a real cut would hide and the CE '
        + 'would reward inflation.'));
    }

    if (series) {
      const scenarioGamma = ctx?.crraGamma ?? DEFAULT_CRRA_GAMMA;
      const cube = cubeSeriesFromRuns(runs, ctx);
      const measures = [LIVING_MEASURE, ...(cube?.measures ?? [])];
      const keptMeasure = this._spend?.measure;
      this._spend = {
        ccy,
        // The subsistence clamp in the shown currency: $1,000/mo, or its base-year AUD.
        subsistence: ccy === 'AUD' ? CE_SUBSISTENCE_ANNUAL * anchorUsdAudOf(null, baseAnchor) : CE_SUBSISTENCE_ANNUAL,
        cube,
        measures,
        measure: measures.includes(keptMeasure) ? keptMeasure : LIVING_MEASURE,
        compFilter: this._spend?.compFilter ?? 'all',
        series: scaled,
        baseSeries,
        scenarioGamma,
        keepGamma: this._spend?.keepGamma ?? null,
        gamma: this._spend?.keepGamma ?? scenarioGamma,
        xMode: this._spend?.xMode ?? 'lifetime',
        failRate: summary?.successRate != null ? 1 - summary.successRate : null,
      };
      section.appendChild(this._buildSpendControls());
      const badges = document.createElement('div');
      badges.className = 'mc-spend-badges';
      this._spendBadgesEl = badges;
      const paired = document.createElement('div');
      paired.className = 'mc-spend-paired';
      this._spendPairEl = paired;
      this._fillSpendBadges();
      section.append(badges, paired);

      const fanLabel = document.createElement('div');
      fanLabel.className = 'mc-section-label mc-spend-sub';
      this._spendFanLabelEl = fanLabel;
      section.appendChild(fanLabel);
      if (measures.length > 1) section.appendChild(this._buildMeasureChips());
      const wrap = document.createElement('div');
      wrap.className = 'mc-mix-wrap mc-spend-fan-wrap';
      const div = document.createElement('div');
      div.className = 'mc-chart-fill';
      this._spendDiv = div;
      wrap.appendChild(div);
      section.appendChild(wrap);
      const fanNote = noteEl('');
      this._spendFanNoteEl = fanNote;
      section.appendChild(fanNote);
      this._labelSpendFan();

      if (cube) section.appendChild(this._buildCompositionBlock());

      if (this._scatterPoints().length) {
        const scLabel = document.createElement('div');
        scLabel.className = 'mc-section-label mc-spend-sub';
        scLabel.textContent = 'Spend vs Estate — one dot per path';
        section.appendChild(scLabel);
        section.appendChild(this._buildScatterToggle());
        const scWrap = document.createElement('div');
        scWrap.className = 'mc-mix-wrap mc-spend-scatter-wrap';
        const scDiv = document.createElement('div');
        scDiv.className = 'mc-chart-fill';
        this._scatterDiv = scDiv;
        scWrap.appendChild(scDiv);
        section.appendChild(scWrap);
        section.appendChild(noteEl('y = terminal real net worth, the house included. A die-with-zero plan sits '
          + 'low and right. Red = failed. Click a dot to find that path in MC Runs.'));
      }
    }

    if (hasCube) section.appendChild(this._buildSpendingCubeBlock(summary, records, !series));
    return section;
  }

  /**
   * One measure at a time on the fan (design 140 §4.1): Living, then with *Record spending*
   * Total cost, Tax and each category. Per-category percentiles are marginal, so they are
   * never stacked; the composition below stacks MEANS instead.
   */
  _buildMeasureChips() {
    const chips = document.createElement('div');
    chips.className = 'mc-mix-chips mc-spend-measures';
    const dark = isDarkTheme();
    this._spend.measures.forEach((m, i) => {
      const chip = document.createElement('button');
      chip.className = 'mc-mix-chip' + (m === this._spend.measure ? ' mc-mix-chip--active' : '');
      chip.dataset.measure = m;
      const swatch = document.createElement('i');
      swatch.style.background = measureColor(m, i, dark);
      chip.append(swatch, document.createTextNode(measureLabel(m)));
      chip.addEventListener('click', () => {
        this._spend.measure = m;
        for (const c of chips.children) c.classList.toggle('mc-mix-chip--active', c.dataset.measure === m);
        this._labelSpendFan();
        this._spendChart?.setOption(this._spendChartOption(), true);
      });
      chips.appendChild(chip);
    });
    return chips;
  }

  /**
   * The fan's data for a measure. Living comes from every path's consumption series, in the
   * consumption convention, with the floor. A cube measure comes from the spending cube, in
   * the USD-cost convention, and has no floor: the floor is in the other money (§3).
   */
  _spendMeasureData(measure) {
    const sp = this._spend;
    if (measure === LIVING_MEASURE) {
      sp._living ??= {
        years: sp.series.years,
        bands: spendBands(sp.series.paths),
        failedBands: spendBands(sp.series.paths.filter(p => p.failed), { ps: [0.5] }),
        nFailed: sp.series.paths.filter(p => p.failed).length,
        floor: sp.series.hasFloor ? floorLine(sp.series.paths) : null,
      };
      return sp._living;
    }
    sp._byMeasure ??= {};
    if (!sp._byMeasure[measure]) {
      const paths = sp.cube.paths.map(p => ({ spend: p.values[measure], failed: p.failed }));
      sp._byMeasure[measure] = {
        years: sp.cube.years,
        bands: spendBands(paths),
        failedBands: spendBands(paths.filter(p => p.failed), { ps: [0.5] }),
        nFailed: paths.filter(p => p.failed).length,
        floor: null,
      };
    }
    return sp._byMeasure[measure];
  }

  /** The fan's heading and note name the measure and the money it is in. */
  _labelSpendFan() {
    const m = this._spend.measure;
    const d = this._spendMeasureData(m);
    const living = m === LIVING_MEASURE;
    this._spendFanLabelEl.textContent = living
      ? 'Living spend per year — P10–P90, P50'
      : `${measureLabel(m)} per year — USD cost, P10–P90, P50`;
    this._spendFanNoteEl.textContent = (living
      ? 'Living spend is the expense debits the household actually paid: AUD at the base-year anchor rate, '
        + 'deflated by the residence country\'s index, so it measures the household\'s own basket. That is '
        + 'not the same "real" as the net-worth chart, which uses the shown currency\'s index and spot FX. '
      : 'USD cost: every debit converted at that day\'s exchange rate and deflated by the US index, the '
        + 'cost in dollars. It is a different money from Living, so the floor is not drawn here. ')
      + 'Bands are per year and marginal: the P10 in one year and the next come from different paths. '
      + (d.nFailed ? 'Dashed = median on paths that failed. ' : '')
      + (d.floor ? 'Grey "floor" = the essential floor (median across paths).' : '');
  }

  /**
   * What the cost is made of (design 140 §4.2): the MEAN of each category per year, stacked.
   * Means add up and percentiles do not. A toggle splits the paths by outcome, to show whether
   * the failure mechanism is tax, housing or living.
   */
  _buildCompositionBlock() {
    const block = document.createElement('div');
    block.className = 'mc-shape-block mc-spend-comp';
    const label = document.createElement('div');
    label.className = 'mc-section-label mc-spend-sub';
    label.textContent = 'What the Cost Is Made Of — mean per year, USD cost';
    block.appendChild(label);

    const nFailed = this._spend.cube.paths.filter(p => p.failed).length;
    const nAll = this._spend.cube.paths.length;
    if (nFailed > 0 && nFailed < nAll) {
      const chips = document.createElement('div');
      chips.className = 'mc-mix-chips mc-spend-comp-filter';
      for (const [f, text] of [['all', `All (${nAll})`], ['failed', `Failed (${nFailed})`], ['survived', `Survived (${nAll - nFailed})`]]) {
        const chip = document.createElement('button');
        chip.className = 'mc-mix-chip' + (f === this._spend.compFilter ? ' mc-mix-chip--active' : '');
        chip.dataset.filter = f;
        chip.textContent = text;
        chip.addEventListener('click', () => {
          this._spend.compFilter = f;
          for (const c of chips.children) c.classList.toggle('mc-mix-chip--active', c.dataset.filter === f);
          this._compChart?.setOption(this._compChartOption(), true);
        });
        chips.appendChild(chip);
      }
      block.appendChild(chips);
    } else {
      this._spend.compFilter = 'all';
    }

    const wrap = document.createElement('div');
    wrap.className = 'mc-mix-wrap mc-spend-comp-wrap';
    const div = document.createElement('div');
    div.className = 'mc-chart-fill';
    this._compDiv = div;
    wrap.appendChild(div);
    block.appendChild(wrap);
    block.appendChild(noteEl('Means, not percentiles: the mean of each category adds up to the mean total, '
      + 'and percentiles would not. Hover for each category\'s share of that year.'));
    return block;
  }

  _compChartOption() {
    const { cube, compFilter } = this._spend;
    const filter = compFilter === 'failed' ? (p => p.failed)
      : compFilter === 'survived' ? (p => !p.failed) : (() => true);
    const comp = meanComposition(cube, { filter });
    const dark = isDarkTheme();
    const textDim = readThemeColor('--text-dim');
    const border  = readThemeColor('--border');
    const series = comp.layers.map((k, i) => ({
      id: k, name: measureLabel(k), type: 'line', stack: 'cost', symbol: 'none',
      data: comp.means[k], lineStyle: { width: 0 },
      areaStyle: { color: measureColor(k, i, dark), opacity: 0.85 }, itemStyle: { color: measureColor(k, i, dark) },
    }));
    return {
      backgroundColor: 'transparent',
      animation: false,
      grid: { top: 12, right: 16, bottom: 28, left: 16, containLabel: true },
      xAxis: { type: 'category', data: cube.years, axisLabel: { color: textDim, fontSize: 10, fontFamily: 'monospace' },
        axisLine: { lineStyle: { color: border } } },
      yAxis: { type: 'value', min: 0, axisLabel: { color: textDim, fontSize: 10, fontFamily: 'monospace', formatter: usdK },
        splitLine: { lineStyle: { color: border } } },
      tooltip: {
        trigger: 'axis',
        formatter: (params) => {
          const t = params[0]?.dataIndex;
          if (t == null) return '';
          const total = comp.layers.reduce((a, k) => a + (comp.means[k][t] ?? 0), 0);
          const lines = [`${cube.years[t]} · mean ${usdK(total)} (${comp.n} paths)`];
          for (const k of [...comp.layers].reverse()) {
            const v = comp.means[k][t] ?? 0;
            lines.push(`${measureLabel(k)} ${usdK(v)} · ${total > 0 ? Math.round(100 * v / total) : 0}%`);
          }
          return lines.join('<br>');
        },
      },
      series,
    };
  }

  /** The γ picker: the scenario's `crraGamma` plus 1 / 2 / 3 / 5 (design 140 §9 Q1). */
  _buildSpendControls() {
    const row = document.createElement('div');
    row.className = 'mc-spend-controls';
    const lab = document.createElement('label');
    lab.className = 'mc-spend-gamma-label';
    lab.title = 'Risk aversion for the CE badge and the scatter\'s CE axis. It opens at the '
      + 'scenario\'s crraGamma, the γ the optimizer scores.';
    lab.textContent = 'Risk aversion γ ';
    const sel = document.createElement('select');
    sel.className = 'mc-spend-gamma';
    const gammas = [...new Set([this._spend.scenarioGamma, ...CE_GAMMA_CHOICES])].sort((a, b) => a - b);
    for (const g of gammas) {
      const opt = document.createElement('option');
      opt.value = String(g);
      opt.textContent = g === this._spend.scenarioGamma ? `${g} (scenario)` : String(g);
      sel.appendChild(opt);
    }
    sel.value = String(this._spend.gamma);
    sel.addEventListener('change', () => {
      this._spend.gamma = Number(sel.value);
      this._spend.keepGamma = this._spend.gamma;
      this._fillSpendBadges();
      if (this._spend.xMode === 'ce') this._scatterChart?.setOption(this._scatterChartOption(), true);
    });
    lab.appendChild(sel);
    row.appendChild(lab);
    return row;
  }

  /** The §4.3 badge row at the picked γ. Amounts are per month, like the CE. */
  _fillSpendBadges() {
    const sp = this._spend;
    const q  = spendingQualitySummary(sp.series, { gamma: sp.gamma, subsistence: sp.subsistence });
    sp.quality = q;
    const mo  = (v) => (v == null ? '—' : `${moneyK(v / 12, sp.ccy)}/mo`);
    const cut = (v) => (v == null ? '—' : `${Math.round(v * 100)}%`);
    const clamp = moneyWhole(sp.subsistence / 12, sp.ccy);
    const badges = [
      { label: `CE Spend (γ ${sp.gamma})`, value: mo(q.ce), cls: 'mc-badge-value--success mc-spend-headline',
        title: 'Certainty-equivalent spending: the steady real monthly spend for life that is as good as this '
          + `whole spread of spending paths, at risk aversion γ. A year below ${clamp}/mo is scored at `
          + `${clamp}/mo, so one broke year cannot decide everything. Wealth left at the end scores nothing.` },
      { label: 'Floor Spend', value: mo(q.floorSpend),
        title: 'P10 across paths of each path\'s worst full year: how low a bad world takes spending.' },
      { label: 'Typical Spend', value: mo(q.typicalSpend),
        title: 'P50 across paths of each path\'s mean annual spend.' },
      { label: 'Deepest Cut', value: `P50 ${cut(q.deepestCutP50)} · P90 ${cut(q.deepestCutP90)}`,
        title: 'Each path\'s largest fall in spending from an earlier high (peak to trough), as a share of '
          + 'that high. Three 10% cuts in a row count as one 27% cut. P50 and P90 across paths. '
          + (q.cutBasis === 'living'
            ? 'Measured on living spend alone, so a one-off cost or repair is not read as a cut. '
            : 'Measured on all expense debits, so a year after a one-off cost or repair reads as a cut. '
              + 'Tick Record spending to measure living spend alone. ')
          + (q.deathsRecorded
            ? 'A death is not read as a cut: the year of a death is set aside and the cut is measured on '
              + 'each side of it. Survivor Step shows that fall on its own.'
            : 'A death still shows, because the survivor\'s spending is trimmed.') },
      ...(q.deathsRecorded ? [{ label: 'Survivor Step',
        value: q.survivorStepP50 == null ? '—' : `P50 ${cut(q.survivorStepP50)} · ${fmtPct(q.survivorPaths)} of paths`,
        title: 'On paths with a death inside the plan: how much lower spending sat in the first full year '
          + 'after it than in the last full year before. The plan trims a survivor\'s spending (essentials '
          + 'and discretionary by their own multipliers), so this is mostly a modelled fall in need, plus '
          + 'whatever the spending rule did across those two years. The share is of all paths.' }] : []),
      ...(sp.series.hasFloor ? [{ label: 'Below Floor', value: fmtPct(q.pathYearsBelowFloor), cls: 'mc-badge-value--warning',
        title: 'Share of path-years whose spending fell short of that path\'s own essential floor (a '
          + 'survivor\'s trimmed floor counts). ' + (q.pathsBelowFloor == null ? ''
          : `${fmtPct(q.pathsBelowFloor)} of paths had at least one such year.`) }] : []),
      { label: 'Short Before Final Year', value: fmtPct(q.shortBeforeFinalYear), cls: 'mc-badge-value--failure',
        title: `Paths that ran out of funds before 1 Jan ${sp.series.to}. This is the failure rate with `
          + 'the end-of-plan shortfall set aside: a rule that aims the portfolio at zero can come up '
          + 'short in the final month without being ruined (#819).' },
      { label: 'Failure Rate', value: fmtPct(sp.failRate), cls: 'mc-badge-value--failure',
        title: 'From the run summary: paths whose liquid book ran out at any point. A gap with Short '
          + 'Before Final Year is failures in the final year.' },
    ];
    this._spendBadgesEl.replaceChildren(badgeGrid(badges));
    this._fillSpendPaired();
  }

  /**
   * The kept baseline's spending series in the section's currency, or null when there is no
   * baseline, it is this batch, it is not paired with this batch (the baseline section says
   * why), or it recorded no consumption.
   */
  _baselineSpendSeries(summary, runs, ccy) {
    const base = this._baseline;
    if (!base?.result?.runs || base.result.runs === runs) return null;
    if (pairingMismatches(base.result.summary?.pairing, summary?.pairing).length) return null;
    const bctx = base.result.summary?.spendingContext ?? summary?.spendingContext ?? null;
    const anchor = bctx?.anchorUsdAud ?? null;
    return spendingSeriesFromRuns(base.result.runs, bctx,
      ccy === 'AUD' ? { scale: (r) => anchorUsdAudOf(r, anchor) } : {});
  }

  /**
   * Spending against the kept baseline on the same worlds (design 140 §4.6), at the picked γ.
   * The CE and floor changes are point readings; the verdicts come from the per-world signs,
   * which design 138's anytime-valid intervals cover.
   */
  _fillSpendPaired() {
    const sp = this._spend, el = this._spendPairEl;
    if (!el) return;
    const d = sp.baseSeries ? pairedSpendingDeltas(sp.baseSeries, sp.series, { gamma: sp.gamma, subsistence: sp.subsistence }) : null;
    if (!d?.n) { el.replaceChildren(); return; }
    const mo = (v) => (v == null ? '—' : `${moneyK(v / 12, sp.ccy)}/mo`);
    const signedMo = (v) => (v == null ? '—' : `${v >= 0 ? '+' : '−'}${mo(Math.abs(v))}`);
    const range = (s) => (s.n ? `[${fmtPp(s.lo)}, ${fmtPp(s.hi)}]` : '—');
    const verdict = (s) => {
      if (!s.n) return { text: '—' };
      if (!s.settled) return { text: 'not settled yet' };
      return s.settled > 0
        ? { text: 'more improved — settled', cls: 'mc-badge-value--success' }
        : { text: 'more got worse — settled', cls: 'mc-badge-value--failure' };
    };
    const w = d.worstYear, c = d.pathCe;
    const wv = verdict(w), cv = verdict(c);
    const label = document.createElement('div');
    label.className = 'mc-section-label mc-spend-sub';
    label.textContent = `Against Baseline — spending on the same ${d.n} worlds`;
    const grid = badgeGrid([
      { label: `CE Spend Change (γ ${sp.gamma})`, value: signedMo(d.ce.delta),
        title: `The baseline ${mo(d.ce.a)} → this run ${mo(d.ce.b)}, over the ${d.n} paths both have.` },
      { label: 'Floor Spend Change', value: signedMo(d.floor.delta),
        title: `P10 of each path's worst full year: the baseline ${mo(d.floor.a)} → this run ${mo(d.floor.b)}.` },
      { label: 'Worst Year Better', value: `${w.better} of ${w.n}`,
        title: `Worlds whose worst full year rose. ${w.worse} fell; ${w.ties} were unchanged.` },
      { label: 'Worst Year: Better − Worse', value: fmtPp(w.mean),
        title: `(better − worse) ÷ ${w.n} worlds. 95% interval ${range(w)}.` },
      { label: 'Worst Year Verdict', value: wv.text, cls: wv.cls },
      { label: 'Own CE: Better − Worse', value: fmtPp(c.mean),
        title: `Worlds whose own CE rose (${c.better}) minus those whose CE fell (${c.worse}), ÷ ${c.n}; `
          + `${c.ties} unchanged. 95% interval ${range(c)}.` },
      { label: 'Own CE Verdict', value: cv.text, cls: cv.cls },
    ]);
    const parts = [label, grid, noteEl('The two changes are point readings: a CE and a P10 are not averages of '
      + 'per-world amounts, so they carry no interval. The verdicts count worlds that got better against '
      + 'worlds that got worse, with intervals that stay valid however often you look (design 138).'
      + (d.sameYears ? '' : ' The two batches cover different years, so a worst year is not like for like.'))];
    el.replaceChildren(...parts);
  }

  /** x: lifetime spend or the path's own CE; y: terminal real net worth. */
  _buildScatterToggle() {
    const chips = document.createElement('div');
    chips.className = 'mc-mix-chips mc-spend-x';
    for (const [mode, text] of [['lifetime', 'Lifetime spend'], ['ce', 'Path CE']]) {
      const chip = document.createElement('button');
      chip.className = 'mc-mix-chip' + (mode === this._spend.xMode ? ' mc-mix-chip--active' : '');
      chip.dataset.mode = mode;
      chip.textContent = text;
      chip.addEventListener('click', () => {
        this._spend.xMode = mode;
        for (const c of chips.children) c.classList.toggle('mc-mix-chip--active', c.dataset.mode === mode);
        this._scatterChart?.setOption(this._scatterChartOption(), true);
      });
      chips.appendChild(chip);
    }
    return chips;
  }

  /**
   * One point per path with a real terminal net worth. A path from before design 79 has no
   * rates to restate it and is left out rather than plotted nominal beside real ones.
   */
  _scatterPoints() {
    const sp = this._spend;
    const out = [];
    for (const p of sp.series.paths) {
      // The estate is net worth, so it is real by net worth's rule (design 79): the shown
      // currency's own price index at the end, like the net-worth fan.
      const y = realFromUsd(p.run.finalNetWorthUsd, p.run.terminalRates, sp.ccy);
      if (y == null) continue;
      const q = pathSpendingQuality(p.spend, { gamma: sp.gamma, subsistence: sp.subsistence });
      const x = sp.xMode === 'ce' ? (q.ce == null ? null : q.ce / 12) : q.lifetime;
      if (x == null) continue;
      out.push({ seed: p.seed, failed: p.failed, x, y });
    }
    return out;
  }

  _scatterChartOption() {
    const pts = this._scatterPoints();
    const textDim = readThemeColor('--text-dim');
    const border  = readThemeColor('--border');
    const red     = readThemeColor('--red');
    const blue    = readThemeColor('--blue-muted');
    const ce      = this._spend.xMode === 'ce';
    const fmt     = (v) => moneyK(v, this._spend.ccy);
    const xFmt    = (v) => (ce ? `${fmt(v)}/mo` : fmt(v));
    const axisLabel = { color: textDim, fontSize: 10, fontFamily: 'monospace' };
    const mk = (failed) => ({
      id: failed ? 'failed' : 'survived', name: failed ? 'Failed' : 'Survived', type: 'scatter',
      symbolSize: 6, itemStyle: { color: failed ? red : blue, opacity: 0.75 },
      data: pts.filter(p => p.failed === failed).map(p => ({ value: [p.x, p.y], seed: p.seed })),
    });
    return {
      backgroundColor: 'transparent',
      animation: false,
      grid: { top: 12, right: 16, bottom: 36, left: 16, containLabel: true },
      xAxis: { type: 'value', scale: true, name: ce ? `path CE (γ ${this._spend.gamma})` : 'lifetime real spend',
        nameLocation: 'middle', nameGap: 22, nameTextStyle: axisLabel,
        axisLabel: { ...axisLabel, formatter: xFmt }, splitLine: { lineStyle: { color: border } } },
      yAxis: { type: 'value', scale: true, axisLabel: { ...axisLabel, formatter: fmt },
        splitLine: { lineStyle: { color: border } } },
      tooltip: {
        trigger: 'item',
        formatter: (p) => `seed #${p.data.seed}<br>${ce ? 'CE' : 'spend'} ${xFmt(p.value[0])} · estate ${fmt(p.value[1])}`,
      },
      series: [mk(false), mk(true)],
    };
  }

  /** eCharts option for the living-spend fan: P10–P90 band, P50 line, failed-path median. */
  _spendChartOption() {
    const m = this._spend.measure;
    const { years, bands, failedBands, nFailed, floor } = this._spendMeasureData(m);
    // Living spend is in the section's currency; a cube measure is USD cost (§3).
    const fmt = m === LIVING_MEASURE ? (v) => moneyK(v, this._spend.ccy) : usdK;
    const p10 = bands[0.1], p50 = bands[0.5], p90 = bands[0.9];
    const color   = measureColor(m, Math.max(0, this._spend.measures.indexOf(m) - 1), isDarkTheme());
    const textDim = readThemeColor('--text-dim');
    const border  = readThemeColor('--border');
    const red     = readThemeColor('--red');
    const out = [
      { id: 'lo', type: 'line', stack: 'band', data: p10, symbol: 'none', lineStyle: { opacity: 0 },
        tooltip: { show: false }, emphasis: { disabled: true }, stackStrategy: 'all' },
      { id: 'band', type: 'line', stack: 'band', data: p90.map((v, i) => (v == null || p10[i] == null ? null : v - p10[i])),
        symbol: 'none', lineStyle: { opacity: 0 }, areaStyle: { color, opacity: 0.25 },
        tooltip: { show: false }, emphasis: { disabled: true }, stackStrategy: 'all' },
      { id: 'p50', name: 'P50', type: 'line', data: p50, symbol: 'none', lineStyle: { color, width: 2 } },
    ];
    if (nFailed > 0) {
      out.push({ id: 'failed', name: 'Failed P50', type: 'line', data: failedBands[0.5],
        symbol: 'none', lineStyle: { color: red, width: 1.5, type: 'dashed' } });
    }
    if (floor) {
      // Solid and labelled: under a wide P90 the floor sits near the axis, and a faint line
      // there reads as the axis itself.
      out.push({ id: 'floor', name: 'Essential floor', type: 'line', data: floor, symbol: 'none',
        lineStyle: { color: readThemeColor('--text-muted'), width: 1.5 },
        endLabel: { show: true, formatter: 'floor', color: textDim, fontSize: 10, fontFamily: 'monospace' } });
    }
    return {
      backgroundColor: 'transparent',
      animation: false,
      grid: { top: 12, right: 40, bottom: 28, left: 16, containLabel: true },
      xAxis: { type: 'category', data: years, axisLabel: { color: textDim, fontSize: 10, fontFamily: 'monospace' },
        axisLine: { lineStyle: { color: border } } },
      yAxis: { type: 'value', min: 0, axisLabel: { color: textDim, fontSize: 10, fontFamily: 'monospace', formatter: fmt },
        splitLine: { lineStyle: { color: border } } },
      tooltip: {
        trigger: 'axis',
        formatter: (params) => {
          const i = params[0]?.dataIndex;
          if (i == null) return '';
          const lines = [`${years[i]} · ${m === LIVING_MEASURE ? 'living spend' : `${measureLabel(m).toLowerCase()} (USD cost)`}`,
            `P10 ${fmt(p10[i])} · P50 ${fmt(p50[i])} · P90 ${fmt(p90[i])}`];
          if (nFailed > 0) lines.push(`failed paths P50 ${fmt(failedBands[0.5][i])}`);
          if (floor) lines.push(`essential floor ${fmt(floor[i])}`);
          return lines.join('<br>');
        },
      },
      series: out,
    };
  }

  /**
   * Lifetime spending across paths from the cube (design 89 §21.4, design 100 §4). Present
   * only for a run made with `spending: true`. This is the USD-cost convention (spot FX, US
   * index), so it sits apart from the living-spend views. `alone` is true when the paths
   * carry no consumption series, so this block is all the section holds and keeps its own
   * Failure Rate badge.
   */
  _buildSpendingCubeBlock(summary, records, alone) {
    const agg = aggregateSpendingRuns(records);
    const block = document.createElement('div');
    block.className = 'mc-shape-block mc-spend-cube';
    if (!alone) {
      const label = document.createElement('div');
      label.className = 'mc-section-label mc-spend-sub';
      label.textContent = 'Lifetime Cost by Category — USD cost (Record spending)';
      block.appendChild(label);
    }

    const header = document.createElement('div');
    header.className = 'mc-shape-note';
    header.textContent = describeSpendingDistribution(agg);
    block.appendChild(header);

    const failRate = summary?.successRate != null ? 1 - summary.successRate : null;
    const badges = [
      { label: 'Real Cost P50',        value: fmtMoneyOrDash(agg.spendingReal?.p50) },
      { label: 'Tax > 50% of Spending', value: fmtPct(exceedanceRate(records, 'taxShare', 0.5)),
        title: 'Share of paths where tax was more than half of lifetime spending.' },
      { label: 'Went Short',           value: fmtPct(agg.wentShortRate), cls: 'mc-badge-value--failure',
        title: 'Paths that could not fund what they intended at some point. An independent check on the failure rate.' },
    ];
    if (alone) {
      badges.push({ label: 'Failure Rate', value: fmtPct(failRate), cls: 'mc-badge-value--failure',
        title: 'From the run summary. Should match Went Short; a gap is a real signal about one of the two.' });
    }
    block.appendChild(badgeGrid(badges));

    if (agg.unclassifiedTypes?.length) {
      const banner = document.createElement('div');
      banner.className = 'mc-spend-banner';
      banner.textContent = '⚠ Unclassified spending — action types with no category: '
        + agg.unclassifiedTypes.map(t => `${t.actionType} (${t.paths} path${t.paths === 1 ? '' : 's'})`).join(', ');
      block.appendChild(banner);
    }

    const table = document.createElement('table');
    table.className = 'mc-shape-table mc-spend-table';
    // Tier travels with each row: roughly half of "all debits" is not spending (internal
    // moves, revaluation, principal — design 89), and a table without the tier reads those
    // rows as cost next to a header that excludes them.
    table.innerHTML = '<thead><tr><th class="mc-shape-name">Category</th>'
      + '<th title="Design 89 spend tier — only spending tiers count toward Real Cost">Tier</th>'
      + '<th>P10</th><th>P50</th><th>P90</th>'
      + '<th title="Share of paths in which this category moved any money">Fired</th></tr></thead>';
    const body = document.createElement('tbody');
    for (const key of agg.categories) {
      const c = agg.byCategoryReal[key];
      const tr = document.createElement('tr');
      tr.append(cell(key, 'mc-shape-name'), cell(c.tier ?? '—'), cell(fmtMoneyOrDash(c.p10)),
        cell(fmtMoneyOrDash(c.p50)), cell(fmtMoneyOrDash(c.p90)), cell(fmtPct(c.firedRate)));
      body.appendChild(tr);
    }
    table.appendChild(body);
    block.appendChild(table);
    return block;
  }

  /**
   * Under an adaptive spending rule the failure rate stops measuring plan quality (design
   * 140 §1), so one line under the headline badges points to the spending section (§9 Q3).
   * The layout itself stays fixed.
   */
  _buildAdaptivePointer(summary) {
    const strategies = summary?.spendingContext?.strategies;
    if (!isAdaptiveSpending(strategies) || !this._spendSectionEl) return null;
    const rule = (Array.isArray(strategies) ? strategies : [strategies]).filter(s => isAdaptiveSpending([s])).join(' + ');
    const el = document.createElement('button');
    el.className = 'mc-spend-pointer';
    el.textContent = `${rule} adjusts spending to the portfolio, so the success rate understates or `
      + 'overstates this plan. See Spending over Time ↓';
    el.addEventListener('click', () => this._spendSectionEl?.scrollIntoView?.({ block: 'start', behavior: 'smooth' }));
    return el;
  }

  _buildToggle() {
    const toggle = document.createElement('div');
    toggle.className = 'mc-metric-toggle';

    for (const [metric, label] of Object.entries(METRIC_LABELS)) {
      const btn = document.createElement('button');
      btn.className = 'mc-metric-btn' + (metric === this._metric ? ' mc-metric-btn--active' : '');
      btn.textContent = label;
      btn.dataset.metric = metric;
      btn.addEventListener('click', () => this._switchMetric(metric, toggle));
      toggle.appendChild(btn);
    }
    return toggle;
  }

  _switchMetric(metric, toggleEl) {
    if (metric === this._metric) return;
    this._metric = metric;

    // Update toggle button states
    for (const btn of toggleEl.querySelectorAll('.mc-metric-btn')) {
      btn.classList.toggle('mc-metric-btn--active', btn.dataset.metric === metric);
    }

    // Update section labels
    if (this._fanLabelEl)  this._fanLabelEl.textContent  = `${METRIC_LABELS[metric]} — Confidence Bands`;
    if (this._histLabelEl) this._histLabelEl.textContent = `Terminal ${METRIC_LABELS[metric]} Distribution`;

    // Update badge grid
    if (this._badgeGridEl) this._populateBadgeGrid(this._badgeGridEl);

    // Refresh charts
    this._refreshFanChart();
    this._refreshHistChart();

    if (this.onMetricChange) this.onMetricChange(metric);
  }

  _populateBadgeGrid(grid) {
    const metric  = this._metric;
    const summary = this._summary;
    const runs    = this._runs;

    let p10, p50, p90;
    if (this._real) {
      // Each path restated by its OWN inflation and FX first, then ranked (design 79 §9):
      // the P50 of real paths, not the nominal P50 divided by some level.
      const vals = this._terminalValues(runs, metric).sort((a, b) => a - b);
      p10 = quantile(vals, 0.10);
      p50 = quantile(vals, 0.50);
      p90 = quantile(vals, 0.90);
    } else if (metric === 'netLiquidity') {
      const vals = (runs ?? [])
        .map(r => r.finalNetLiquidity)
        .filter(v => v != null && isFinite(v))
        .sort((a, b) => a - b);
      p10 = quantile(vals, 0.10);
      p50 = quantile(vals, 0.50);
      p90 = quantile(vals, 0.90);
    } else {
      p10 = summary?.p10;
      p50 = summary?.p50;
      p90 = summary?.p90;
    }

    const metricLabel = METRIC_LABELS[metric];
    const badges = [
      { label: 'Success Rate',              value: fmtPct(summary?.successRate),           cls: 'mc-badge-value--success' },
      { label: 'Failures',                  value: String(summary?.failureCount ?? 0),     cls: 'mc-badge-value--failure' },
      { label: 'Median Failure',            value: fmtDate(summary?.medianOutOfFundsDate), cls: 'mc-badge-value--warning' },
      { label: `P90 ${metricLabel}`,        value: this._moneyWhole(p90),                  cls: 'mc-badge-value--muted'   },
      { label: `P50 ${metricLabel}`,        value: this._moneyWhole(p50),                  cls: 'mc-badge-value--muted'   },
      { label: `P10 ${metricLabel}`,        value: this._moneyWhole(p10),                  cls: 'mc-badge-value--muted'   },
    ];

    grid.innerHTML = '';
    for (const b of badges) {
      const card = document.createElement('div');
      card.className = 'mc-badge-card';
      card.innerHTML =
        `<div class="mc-badge-label">${b.label}</div>` +
        `<div class="mc-badge-value ${b.cls}">${b.value}</div>`;
      grid.appendChild(card);
    }
  }

  _refreshFanChart() {
    if (!this._fanDiv) return;
    const data = this._fanDataByMetric[this._metric];
    if (!data) return;
    if (this._fanChart) { this._fanChart.dispose(); this._fanChart = null; }
    this._fanChart = this._createFanChart(this._fanDiv, data);
  }

  _refreshHistChart() {
    if (!this._histDiv) return;
    const data = this._histDataByMetric[this._metric];
    if (!data) return;
    if (this._histChart) { this._histChart.dispose(); this._histChart = null; }
    this._histChart = this._createHistChart(this._histDiv, data);
  }

  // ─── Real value basis (design 79 §9) ─────────────────────────────────────

  /**
   * `{ currency }` when these paths should be shown in real money, else null. Every path
   * is its own world — its own inflation path, and under stochastic FX its own rate — so
   * each is restated by the rates it recorded before anything is ranked. ALL OR
   * NOTHING: one path, or one yearly point, without recorded rates (a run from before
   * design 79) and the whole panel stays nominal, because a band mixing real and nominal
   * paths is a percentile of nothing.
   */
  _realBasis(runs) {
    const reg = ServiceRegistry.getInstance?.()?.schemaRegistry;
    this._realRequested = reg?.valueBasis?.() === 'real';
    if (!this._realRequested || !runs?.length) return null;
    const currency = reg.displayCurrencyCode?.() ?? 'USD';
    const ok = runs.every(r =>
      realFromUsd(r.finalNetWorthUsd ?? 0, r.terminalRates, currency) != null
      && (r.timeSeries ?? []).every(pt => realFromUsd(pt.netWorthUsd ?? 0, pt.rates, currency) != null));
    return ok ? { currency } : null;
  }

  /** Each run's terminal value of `metric`, restated per path under a real basis. */
  _terminalValues(runs, metric) {
    const field = metric === 'netLiquidity' ? 'finalNetLiquidity' : 'finalNetWorthUsd';
    return (runs ?? [])
      .map(r => (this._real ? realFromUsd(r[field], r.terminalRates, this._real.currency) : r[field]))
      .filter(v => v != null && isFinite(v));
  }

  /** Compact money for the fan, histogram and badges: already in the display currency when real. */
  _moneyK(v) {
    return this._real ? fmtCompact(v, this._real.currency) : fmtK(v);
  }

  _moneyWhole(v) {
    return this._real ? fmtWhole(v, this._real.currency) : fmtDollar(v);
  }

  /**
   * One line saying which basis the headline figures are in, shown only while the app
   * is set to real — the only time the answer is not obvious.
   */
  _buildBasisNote() {
    if (!this._realRequested) return null;
    const el = document.createElement('div');
    el.className = 'mc-provenance-banner';
    el.dataset.basisNote = this._real ? 'real' : 'nominal';
    el.textContent = this._real
      ? 'Real: the bands, the distribution and P10–P90 restate each path by its own inflation and '
        + 'exchange rate before ranking. Other money figures are nominal unless named Real.'
      : 'Nominal: these runs did not record the rates needed to restate them. Re-run to see them in real terms.';
    return el;
  }

  _buildFanData(runs, metric) {
    const dateMap = new Map();
    for (const run of runs) {
      if (!run.timeSeries?.length) continue;
      for (const pt of run.timeSeries) {
        const val = this._real ? realFromUsd(pt[metric], pt.rates, this._real.currency) : pt[metric];
        if (val == null) continue;
        const ts = pt.date.getTime();
        if (!dateMap.has(ts)) dateMap.set(ts, []);
        dateMap.get(ts).push(val);
      }
    }
    if (!dateMap.size) return null;

    const sortedTs = [...dateMap.keys()].sort((a, b) => a - b);
    const p10 = [], p25 = [], p50 = [], p75 = [], p90 = [];

    for (const ts of sortedTs) {
      const vals = dateMap.get(ts).slice().sort((a, b) => a - b);
      p10.push([ts, quantile(vals, 0.10)]);
      p25.push([ts, quantile(vals, 0.25)]);
      p50.push([ts, quantile(vals, 0.50)]);
      p75.push([ts, quantile(vals, 0.75)]);
      p90.push([ts, quantile(vals, 0.90)]);
    }
    return { p10, p25, p50, p75, p90 };
  }

  _buildHistData(runs, metric) {
    const values = this._terminalValues(runs, metric);
    if (!values.length) return { labels: [], data: [], min: 0, bucketSize: 0 };

    const min = Math.min(...values);
    const max = Math.max(...values);
    const range = max - min || 1;
    const bucketSize = range / HIST_BUCKETS;

    const counts     = new Array(HIST_BUCKETS).fill(0);
    const bucketMins = counts.map((_, i) => min + i * bucketSize);
    for (const v of values) {
      const idx = Math.min(Math.floor((v - min) / bucketSize), HIST_BUCKETS - 1);
      counts[idx]++;
    }

    return { labels: bucketMins.map(v => this._moneyK(v)), data: counts, bucketMins };
  }

  _createFanChart(container, { p10, p25, p50, p75, p90 }) {
    const outerBase = p10;
    const outerFill = p10.map(([ts, lo], i) => [ts, p90[i][1] - lo]);
    const innerBase = p25;
    const innerFill = p25.map(([ts, lo], i) => [ts, p75[i][1] - lo]);

    const tipMap = new Map(p50.map(([ts, v], i) => [ts, {
      p10: p10[i][1], p25: p25[i][1], p50: v, p75: p75[i][1], p90: p90[i][1]
    }]));

    // A band is a hidden base with its height stacked on it. ECharts' default stackStrategy
    // 'samesign' stacks positive and negative values apart, so over a negative base (net
    // liquidity below zero) the band was stacked on 0 instead; 'all' stacks on the base.
    const baseSeriesOpts = {
      type: 'line', symbol: 'none', smooth: true,
      lineStyle: { opacity: 0 }, areaStyle: { opacity: 0 },
      emphasis: { disabled: true }, tooltip: { show: false }, stackStrategy: 'all',
    };

    const blueMuted  = readThemeColor('--blue-muted');
    const textDim    = readThemeColor('--text-dim');
    const border     = readThemeColor('--border');
    const borderHi   = readThemeColor('--border-hi');
    const textPrim   = readThemeColor('--text-primary');
    const textMuted  = readThemeColor('--text-muted');
    const bgPanel2   = readThemeColor('--bg-panel2');

    const chart = echarts.init(container, null, { renderer: 'canvas' });
    chart.setOption({
      backgroundColor: 'transparent',
      animation: false,
      grid: { top: 24, right: 16, bottom: 36, left: 16, containLabel: true },
      xAxis: {
        type: 'time',
        axisLabel: { color: textDim, fontSize: 10, fontFamily: 'monospace' },
        splitLine: { show: false },
        axisLine: { lineStyle: { color: border } },
        axisTick: { lineStyle: { color: border } },
      },
      yAxis: {
        type: 'value',
        axisLabel: { color: textDim, fontSize: 10, fontFamily: 'monospace', formatter: v => this._moneyK(v) },
        splitLine: { lineStyle: { color: border } },
        axisLine: { show: false },
        axisTick: { show: false },
      },
      tooltip: {
        trigger: 'axis',
        backgroundColor: bgPanel2,
        borderColor: borderHi,
        borderWidth: 1,
        textStyle: { color: textPrim, fontSize: 10, fontFamily: 'monospace' },
        axisPointer: { lineStyle: { color: textMuted + '4d' } },
        formatter: params => {
          const p50param = params.find(p => p.seriesId === 'p50');
          if (!p50param) return '';
          const pt = tipMap.get(p50param.value[0]);
          if (!pt) return '';
          const d  = new Date(p50param.value[0]);
          const ds = d.getUTCFullYear() + '-' + String(d.getUTCMonth() + 1).padStart(2, '0');
          return `<span style="font-size:10px;color:${textMuted}">${ds}</span><br/>` +
            `P90: <b>${this._moneyK(pt.p90)}</b><br/>P75: <b>${this._moneyK(pt.p75)}</b><br/>` +
            `P50: <b>${this._moneyK(pt.p50)}</b><br/>P25: <b>${this._moneyK(pt.p25)}</b><br/>` +
            `P10: <b>${this._moneyK(pt.p10)}</b>`;
        },
      },
      series: [
        { ...baseSeriesOpts, id: 'outer-base', data: outerBase, stack: 'outer' },
        { ...baseSeriesOpts, id: 'outer-fill', data: outerFill, stack: 'outer',
          lineStyle: { opacity: 0 }, areaStyle: { color: blueMuted + '17', opacity: 1 } },
        { ...baseSeriesOpts, id: 'inner-base', data: innerBase, stack: 'inner' },
        { ...baseSeriesOpts, id: 'inner-fill', data: innerFill, stack: 'inner',
          lineStyle: { opacity: 0 }, areaStyle: { color: blueMuted + '29', opacity: 1 } },
        { id: 'p90-line', type: 'line', data: p90, symbol: 'none', smooth: true,
          lineStyle: { color: blueMuted + '47', width: 1 }, tooltip: { show: false } },
        { id: 'p10-line', type: 'line', data: p10, symbol: 'none', smooth: true,
          lineStyle: { color: blueMuted + '47', width: 1 }, tooltip: { show: false } },
        { id: 'p50', name: 'Median (P50)', type: 'line', data: p50, symbol: 'none', smooth: true,
          lineStyle: { color: blueMuted, width: 2.5 } },
      ],
    });
    return chart;
  }

  _createHistChart(container, { labels, data, bucketMins }) {
    const textDim   = readThemeColor('--text-dim');
    const border    = readThemeColor('--border');
    const borderHi  = readThemeColor('--border-hi');
    const textPrim  = readThemeColor('--text-primary');
    const bgPanel2  = readThemeColor('--bg-panel2');
    const red       = readThemeColor('--red');
    const blueMuted = readThemeColor('--blue-muted');

    const chart = echarts.init(container, null, { renderer: 'canvas' });
    chart.setOption({
      backgroundColor: 'transparent',
      animation: false,
      grid: { top: 10, right: 16, bottom: 60, left: 16, containLabel: true },
      xAxis: {
        type: 'category',
        data: labels,
        axisLabel: {
          color: textDim, fontSize: 9, fontFamily: 'monospace',
          rotate: 45,
          interval: Math.max(0, Math.floor(labels.length / 10) - 1),
        },
        splitLine: { show: false },
        axisLine: { lineStyle: { color: border } },
        axisTick: { lineStyle: { color: border } },
      },
      yAxis: {
        type: 'value',
        axisLabel: { color: textDim, fontSize: 10, fontFamily: 'monospace' },
        splitLine: { lineStyle: { color: border } },
        axisLine: { show: false },
        axisTick: { show: false },
      },
      tooltip: {
        trigger: 'axis',
        backgroundColor: bgPanel2,
        borderColor: borderHi,
        borderWidth: 1,
        textStyle: { color: textPrim, fontSize: 10, fontFamily: 'monospace' },
        formatter: params => {
          const n = params[0]?.value;
          return `${params[0]?.name}: <b>${n} run${n !== 1 ? 's' : ''}</b>`;
        },
      },
      series: [{
        type: 'bar',
        data: data.map((v, i) => ({
          value: v,
          itemStyle: { color: bucketMins[i] < 0 ? red + 'bf' : blueMuted + 'bf' },
        })),
        barMaxWidth: 40,
        itemStyle: { borderRadius: [2, 2, 0, 0] },
      }],
    });
    return chart;
  }
}

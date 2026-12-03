/*
 * Copyright (c) 2026 Terry Packer.
 *
 * Licensed under the Apache License, Version 2.0 (the "License");
 * you may not use this file except in compliance with the License.
 * You may obtain a copy of the License at
 *
 *     http://www.apache.org/licenses/LICENSE-2.0
 */

import { BaseComponent } from '../components/base-component.js';
import { fmtCompact } from '../money-format.js';
import { realFromUsd } from '../../finance/fx/real-basis.js';
import { ServiceRegistry } from '../../services/service-registry.js';
import { buildParamStats, paramRowsForRun, fmtParamValue, fmtParamDelta } from './mc-run-params.js';
import {
  spendingSeriesFromRuns, pathSpendingQuality, DEFAULT_CRRA_GAMMA,
} from '../../finance/spending-reporting/spending-over-time.js';

function stddev(values) {
  if (values.length < 2) return 0;
  const mean = values.reduce((s, v) => s + v, 0) / values.length;
  return Math.sqrt(values.reduce((s, v) => s + (v - mean) ** 2, 0) / values.length);
}

const fmtK = (v) => fmtCompact(v);

const METRIC_FIELD = {
  netWorthUsd:  'finalNetWorthUsd',
  netLiquidity: 'finalNetLiquidity',
};

const METRIC_SERIES_FIELD = {
  netWorthUsd:  'netWorthUsd',
  netLiquidity: 'netLiquidity',
};

/** Sort orders offered over the full run list. */
const SORTS = {
  metricAsc:  { label: 'value ↑', cmp: (val) => (a, b) => (val(a) ?? 0) - (val(b) ?? 0) },
  metricDesc: { label: 'value ↓', cmp: (val) => (a, b) => (val(b) ?? 0) - (val(a) ?? 0) },
  seed:       { label: 'seed',    cmp: ()  => (a, b) => a.seed - b.seed },
  // Design 133 §4.3 — offered only for a rolling batch (see `_sorts`).
  startYear:  { label: 'start year', rolling: true,
                cmp: () => (a, b) => (startYearOf(a) - startYearOf(b)) || (a.seed - b.seed) },
};

/** The historical year a pinned path's replay opened with, or null (design 133 §4). */
function startYearOf(run) {
  const y = run?.params?.equityReturnBootstrapStartYear;
  return y == null ? null : Number(y);
}

/**
 * Select at most 6 representative runs from the full MC results.
 * Deduplicates by seed so the same run doesn't appear twice.
 * Representatives are chosen relative to the active metric.
 */
/**
 * The path with the lowest certainty-equivalent spending at the scenario's γ (design 140 §4.5),
 * with that CE (annual real base-year USD). Every other pick is by net worth; under an adaptive
 * rule this is the world worth replaying. Null when no path recorded consumption.
 */
export function leanestSpendingRun(runs, summary) {
  const ctx = summary?.spendingContext ?? null;
  const series = spendingSeriesFromRuns(runs, ctx);
  if (!series) return null;
  const gamma = ctx?.crraGamma ?? DEFAULT_CRRA_GAMMA;
  let best = null;
  for (const p of series.paths) {
    const ce = pathSpendingQuality(p.spend, { gamma }).ce;
    if (ce != null && (!best || ce < best.ce)) best = { run: p.run, ce, gamma };
  }
  return best;
}

function selectRepresentativeRuns(runs, summary, metric, val, real = false) {
  if (!runs.length) return [];

  const sorted = [...runs].sort((a, b) => (val(a) ?? 0) - (val(b) ?? 0));
  const best   = sorted.at(-1);
  const worst  = sorted[0];

  // The summary's P50 is nominal: in real money the median is the middle real value.
  const p50 = real ? (val(sorted[Math.floor((sorted.length - 1) / 2)]) ?? 0) : (summary.p50 ?? 0);
  const median = runs.reduce((c, r) =>
    Math.abs((val(r) ?? 0) - p50) < Math.abs((val(c) ?? 0) - p50) ? r : c
  );

  const seriesField = METRIC_SERIES_FIELD[metric] ?? 'netWorthUsd';
  const mostVolatile = runs.reduce((most, r) => {
    const a = stddev((r.timeSeries    ?? []).map(p => p[seriesField] ?? 0));
    const b = stddev((most.timeSeries ?? []).map(p => p[seriesField] ?? 0));
    return a > b ? r : most;
  });

  const failures  = runs.filter(r => r.scenarioFailed && r.outOfFundsDate);
  const earlyFail = failures.length
    ? failures.reduce((e, r) => r.outOfFundsDate < e.outOfFundsDate ? r : e)
    : null;

  const candidates = [
    { label: 'Best',          run: best         },
    { label: 'Worst',         run: worst        },
    { label: 'Median',        run: median       },
    { label: 'Most Volatile', run: mostVolatile },
  ];
  if (earlyFail) candidates.push({ label: 'Early Failure', run: earlyFail });

  const seen = new Set();
  const picks = candidates.filter(({ run }) => {
    if (!run || seen.has(run.seed)) return false;
    seen.add(run.seed);
    return true;
  });
  // Leanest spending joins a card it shares a seed with rather than vanish: "Worst" alone
  // would hide that the same world is also the leanest to live in.
  const lean = leanestSpendingRun(runs, summary);
  if (lean) {
    const label = 'Leanest Spending';
    const note = `CE $${(lean.ce / 12 / 1000).toFixed(1)}k/mo real (γ ${lean.gamma})`;
    const same = picks.find(c => c.run.seed === lean.run.seed);
    if (same) { same.label = `${same.label} · ${label}`; same.note = note; }
    else picks.push({ label, run: lean.run, note });
  }
  return picks;
}

/**
 * McRunsPanel — right pane of the MC tab.
 *
 * Two sections over the same runs:
 *
 *   - REPRESENTATIVE RUNS. Best, Worst, Median, Most Volatile, Early Failure. A fast
 *     read of the shape of the batch.
 *   - ALL RUNS. Every iteration, sortable and filterable to failures. The
 *     representatives answer "how bad does it get"; only the full list answers "how
 *     many of them look like that", and a panel that shows five of a thousand runs
 *     with no way to reach the rest sends people back to re-running the batch.
 *
 * Every run in either section expands to its PARAMS, ranked by how far each one sits
 * from the batch median (see mc-run-params.js) — the difference between knowing a run
 * failed and knowing what failed it.
 *
 * Params tables are built on expand, not on render: a thousand runs times a hundred
 * params is 100k rows that nobody has asked to see yet.
 *
 * Callbacks:
 *   onRunSelected(run)   — fired when the user clicks Replay on a row.
 *   onClearReplaySeed()  — fired by the replay badge's Clear button.
 */
export class McRunsPanel extends BaseComponent {
  constructor(containerEl) {
    super();
    this._container    = containerEl;
    this.onRunSelected = null;
    this.onClearReplaySeed = null;

    this._runs        = [];
    this._summary     = null;
    this._metric      = 'netWorthUsd';
    this._paramStats  = new Map();
    this._sort        = 'metricAsc';
    this._failsOnly   = false;
    this._replaySeed  = null;
    this._context     = null;
    this._focusYear   = null;
    this._focusSeed   = null;   // a dot clicked in the spend-vs-estate scatter (design 140 §4.4)

    this._renderIdle();
  }

  /**
   * A line above the runs naming where they come from, e.g. a grid cell (design 100 §7).
   * The same seed exists in every cell of a grid, so without it a run's seed does not say
   * which world it is. Null clears it.
   */
  setContext(text) {
    this._context = text ?? null;
    if (this._runs.length) this._render();
  }

  // ── Public API ────────────────────────────────────────────────────────────────

  /**
   * Show the runs that opened with historical year `year` (design 133 §4.3, a tile in the
   * results' By Start Year strip): sort by start year, mark them, and scroll the first into
   * view. A no-op unless the batch rolled.
   */
  focusStartYear(year) {
    if (!this._rolling()) return;
    this._sort = 'startYear';
    this._failsOnly = false;
    this._focusYear = Number(year);
    this._render();
    this._container.querySelector('.mc-run-line--focus')?.scrollIntoView?.({ block: 'nearest' });
  }

  /**
   * Show one run, picked by seed in MC Results' spend-vs-estate scatter (design 140 §4.4):
   * clear the failed-only filter so it is listed, mark it, and scroll it into view. From
   * there it can be replayed, and the Spending panel shows it over time.
   */
  focusSeed(seed) {
    if (!this._runs.some(r => r.seed === seed)) return;
    this._failsOnly = false;
    this._focusYear = null;
    this._focusSeed = seed;
    this._render();
    this._container.querySelector('.mc-run-line--focus')?.scrollIntoView?.({ block: 'nearest' });
  }

  clearResults() {
    this._runs    = [];
    this._summary = null;
    this._container.innerHTML = '';
    this._renderIdle();
  }

  /**
   * Mark which run (if any) the live scenario is currently pinned to.
   * Rendered as a badge with a Clear button so a pinned seed is never a hidden mode.
   */
  setReplaySeed(seed) {
    this._replaySeed = seed ?? null;
    if (this._runs.length) this.showResults(this._summary, this._runs, this._metric);
  }

  showResults(summary, runs, metric = 'netWorthUsd') {
    this._summary = summary;
    this._metric  = metric;
    // Recompute only when the batch itself changes — a metric switch or a re-render
    // reuses the stats, which are a property of the runs and not of the view.
    if (runs !== this._runs) {
      this._focusYear  = null;
      this._focusSeed  = null;
      this._runs       = runs ?? [];
      this._paramStats = buildParamStats(this._runs);
    }
    this._render();
  }

  // ── Private ───────────────────────────────────────────────────────────────────

  _renderIdle() {
    this._container.innerHTML =
      '<div class="mc-idle-msg"><span>Run Monte Carlo to see representative scenarios.</span></div>';
  }

  _render() {
    this._container.innerHTML = '';
    const runs = this._runs;
    this._basis = this._valueBasis(runs);
    const reps = selectRepresentativeRuns(runs, this._summary ?? {}, this._metric,
      (r) => this._value(r), !!this._basis);

    const wrapper = document.createElement('div');
    wrapper.className = 'mc-runs-wrapper';

    if (this._replaySeed != null) wrapper.appendChild(this._buildReplayBadge());
    if (this._context) {
      const ctx = document.createElement('div');
      ctx.className = 'mc-runs-context';
      ctx.textContent = this._context;
      wrapper.appendChild(ctx);
    }

    const header = document.createElement('div');
    header.className = 'node-header';
    header.textContent = 'Representative Runs';
    if (this._basis) header.appendChild(this._basisTag());
    wrapper.appendChild(header);

    if (!reps.length) {
      const empty = document.createElement('div');
      empty.className = 'mc-runs-empty';
      empty.textContent = 'No runs to display.';
      wrapper.appendChild(empty);
    } else {
      for (const { label, run, note } of reps) wrapper.appendChild(this._buildRow(label, run, note));
    }

    if (runs.length) wrapper.appendChild(this._buildAllRunsSection(runs));

    this.append(this._container, wrapper);
  }

  /** "Scenario pinned to seed N" + Clear. */
  _buildReplayBadge() {
    const badge = document.createElement('div');
    badge.className = 'mc-replay-badge';

    const text = document.createElement('span');
    text.textContent = `▶ Scenario is replaying seed ${this._replaySeed} — params and RNG path pinned to that run.`;
    badge.appendChild(text);

    // Design 133 §4.3 — a rolling path's replay pins the plan's history to its start year.
    const year = this._rolling() ? startYearOf(this._runs.find(r => r.seed === this._replaySeed)) : null;
    if (year != null) {
      const pin = document.createElement('span');
      pin.className = 'mc-replay-pin';
      pin.textContent = ` History is pinned to open in ${year} while it replays.`;
      text.appendChild(pin);   // in the sentence, not a column of its own (the badge is a flex row)
    }
    text.appendChild(document.createTextNode(' Clear puts your plan\'s own settings back.'));

    const clear = document.createElement('button');
    clear.className = 'btn btn-xs btn-ghost';
    clear.textContent = 'Clear';
    clear.title = 'Rebuild at the scenario\'s own seed, and put back every param the replay changed'
      + (year != null ? ` (the start year ${year} among them)` : '')
      + '. A param you edited while replaying keeps your edit.';
    this.listen(clear, 'click', () => this.onClearReplaySeed?.());
    badge.appendChild(clear);

    return badge;
  }

  // ── All runs ──────────────────────────────────────────────────────────────────

  _buildAllRunsSection(runs) {
    const failCount = runs.filter(r => r.scenarioFailed).length;

    const section = document.createElement('div');
    section.className = 'mc-all-runs';

    const header = document.createElement('div');
    header.className = 'node-header mc-all-runs-header';

    const title = document.createElement('span');
    title.textContent = `All Runs (${runs.length}${failCount ? `, ${failCount} failed` : ''})`;
    header.appendChild(title);

    const controls = document.createElement('div');
    controls.className = 'mc-all-runs-controls';

    const sortSel = document.createElement('select');
    sortSel.className = 'mc-run-sort';
    sortSel.title = 'Sort order';
    if (SORTS[this._sort]?.rolling && !this._rolling()) this._sort = 'metricAsc';
    for (const [key, { label }] of this._sorts()) {
      const opt = document.createElement('option');
      opt.value = key;
      opt.textContent = label;
      sortSel.appendChild(opt);
    }
    sortSel.value = this._sort;
    this.listen(sortSel, 'change', () => { this._sort = sortSel.value; this._render(); });
    controls.appendChild(sortSel);

    if (failCount) {
      const filterLabel = document.createElement('label');
      filterLabel.className = 'mc-run-filter';
      const cb = document.createElement('input');
      cb.type = 'checkbox';
      cb.checked = this._failsOnly;
      this.listen(cb, 'change', () => { this._failsOnly = cb.checked; this._render(); });
      filterLabel.append(cb, document.createTextNode('failed only'));
      controls.appendChild(filterLabel);
    }

    header.appendChild(controls);
    section.appendChild(header);

    const shown = (this._failsOnly ? runs.filter(r => r.scenarioFailed) : [...runs])
      .sort(SORTS[this._sort].cmp((r) => this._value(r)));

    const list = document.createElement('div');
    list.className = 'mc-run-list';
    for (const run of shown) list.appendChild(this._buildCompactRow(run));
    section.appendChild(list);

    return section;
  }

  /** One line in the full list: seed, value, status, expand, replay. */
  _buildCompactRow(run) {
    const row = document.createElement('div');
    row.className = 'mc-run-line';
    if (run.scenarioFailed) row.classList.add('mc-run-line--fail');

    const toggle = document.createElement('button');
    toggle.className = 'mc-run-expand';
    toggle.textContent = '▸';
    toggle.title = 'Show the parameters this run used';

    const seedEl = document.createElement('span');
    seedEl.className = 'mc-run-line-seed';
    seedEl.textContent = `#${run.seed}`;

    const valEl = document.createElement('span');
    valEl.className = run.scenarioFailed ? 'mc-run-nw mc-run-nw--fail' : 'mc-run-nw';
    valEl.textContent = this._fmtValue(run);

    const statusEl = document.createElement('span');
    statusEl.className = 'mc-run-line-status';
    statusEl.textContent = run.outOfFundsDate instanceof Date
      ? `⊘ ${run.outOfFundsDate.toISOString().slice(0, 7)}`
      : '';

    const replayBtn = document.createElement('button');
    replayBtn.className = 'btn btn-xs mc-run-line-replay';
    replayBtn.textContent = '▶';
    replayBtn.title = 'Replay this run';
    this.listen(replayBtn, 'click', () => this.onRunSelected?.(run));

    const year = this._rolling() ? startYearOf(run) : null;
    if (year != null && year === this._focusYear) row.classList.add('mc-run-line--focus');
    if (this._focusSeed != null && run.seed === this._focusSeed) row.classList.add('mc-run-line--focus');
    row.append(toggle, seedEl, ...(year != null ? [this._startTag(year)] : []), valEl, statusEl, replayBtn);

    const wrap = document.createElement('div');
    wrap.className = 'mc-run-line-wrap';
    wrap.appendChild(row);

    this._wireParamsToggle(toggle, wrap, run);
    return wrap;
  }

  // ── Value basis ───────────────────────────────────────────────────────────────

  /**
   * `{ currency, why }` when the runs are shown and ranked in real money, else null.
   *
   * Real when the app's value basis is real (design 79, as the results panel does), and
   * ALWAYS for a rolling batch (design 133 §4.3): its starts differ mostly in the inflation
   * they carry, so nominal wealth puts the 1970s starts at the top and the run list would
   * contradict the By Start Year table beside it, which ranks in today's dollars. All or
   * nothing: a run without recorded rates keeps the whole list nominal.
   */
  _valueBasis(runs) {
    const reg = ServiceRegistry.getInstance?.()?.schemaRegistry;
    const asked = reg?.valueBasis?.() === 'real';
    if ((!asked && !this._rolling()) || !runs?.length) return null;
    const currency = asked ? (reg.displayCurrencyCode?.() ?? 'USD') : 'USD';
    const field = this._field();
    const ok = runs.every(r => realFromUsd(r[field] ?? 0, r.terminalRates, currency) != null);
    return ok ? { currency, why: asked ? 'basis' : 'rolling' } : null;
  }

  /** A run's terminal value of the metric, in real money when `_basis` says so. */
  _value(run) {
    const field = this._field();
    return this._basis ? realFromUsd(run[field] ?? 0, run.terminalRates, this._basis.currency) : run[field];
  }

  _fmtValue(run) {
    return this._basis ? fmtCompact(this._value(run), this._basis.currency) : fmtK(run[this._field()]);
  }

  _field() { return METRIC_FIELD[this._metric] ?? 'finalNetWorthUsd'; }

  /** "today's USD", on the header, so a reader knows which money the values are. */
  _basisTag() {
    const tag = document.createElement('span');
    tag.className = 'mc-runs-basis';
    tag.textContent = ` · today's ${this._basis.currency}`;
    tag.title = this._basis.why === 'rolling'
      ? 'Each run restated by its own inflation. A rolling batch\'s start years differ mostly in the '
        + 'inflation they carry, so nominal wealth would rank the 1970s starts near the top; ranked '
        + 'in today\'s dollars, as By Start Year is.'
      : 'Each run restated by its own inflation and exchange rate (the value basis is real).';
    return tag;
  }

  /** True when the batch rolled its historical start years (design 133 §4.3). */
  _rolling() { return this._summary?.pairing?.equityStart === 'ROLLING'; }

  /** The sort orders this batch offers: start year only when it rolled. */
  _sorts() { return Object.entries(SORTS).filter(([, d]) => !d.rolling || this._rolling()); }

  /** The "opened with 1966" tag a rolling path's row carries. */
  _startTag(year) {
    const tag = document.createElement('span');
    tag.className = 'mc-run-start';
    tag.textContent = String(year);
    tag.title = `This path replays history in order from ${year}`;
    return tag;
  }

  // ── Representative cards ──────────────────────────────────────────────────────

  _buildRow(label, run, note = null) {
    const card = document.createElement('div');
    card.className = 'mc-run-card';

    const topRow = document.createElement('div');
    topRow.className = 'mc-run-top-row';

    const labelEl = document.createElement('span');
    labelEl.className = 'mc-run-label';
    labelEl.textContent = label;

    const failBadge = document.createElement('span');
    failBadge.className = run.scenarioFailed
      ? 'mc-run-badge mc-run-badge--fail'
      : 'mc-run-badge mc-run-badge--ok';
    failBadge.textContent = run.scenarioFailed ? 'FAILED' : 'OK';

    topRow.append(labelEl, failBadge);
    card.appendChild(topRow);

    const metricsRow = document.createElement('div');
    metricsRow.className = 'mc-run-metrics';

    const seedEl = document.createElement('span');
    seedEl.textContent = `seed ${run.seed}`;

    const valEl = document.createElement('span');
    valEl.className = run.scenarioFailed ? 'mc-run-nw mc-run-nw--fail' : 'mc-run-nw';
    valEl.textContent = this._fmtValue(run);

    metricsRow.append(seedEl, valEl);
    const year = this._rolling() ? startYearOf(run) : null;
    if (year != null) metricsRow.appendChild(this._startTag(year));

    if (run.outOfFundsDate instanceof Date) {
      const failDate = document.createElement('span');
      failDate.className = 'mc-run-date';
      failDate.textContent = '⊘ ' + run.outOfFundsDate.toISOString().slice(0, 7);
      metricsRow.appendChild(failDate);
    }

    card.appendChild(metricsRow);
    if (note) {
      const noteRow = document.createElement('div');
      noteRow.className = 'mc-run-note';
      noteRow.textContent = note;
      noteRow.title = 'This path\'s own certainty-equivalent spending (base-year USD), the lowest of the batch.';
      card.appendChild(noteRow);
    }

    const btnRow = document.createElement('div');
    btnRow.className = 'mc-run-btn-row';

    const paramsBtn = document.createElement('button');
    paramsBtn.className = 'btn btn-xs btn-ghost mc-run-params-btn';
    paramsBtn.textContent = '▸ Params';

    const replayBtn = document.createElement('button');
    replayBtn.className = 'btn btn-primary mc-replay-btn';
    replayBtn.textContent = '▶ Replay This Run';
    this.listen(replayBtn, 'click', () => this.onRunSelected?.(run));

    btnRow.append(paramsBtn, replayBtn);
    card.appendChild(btnRow);

    this._wireParamsToggle(paramsBtn, card, run, '▸ Params', '▾ Params');
    return card;
  }

  // ── Params table ──────────────────────────────────────────────────────────────

  /**
   * Wire an expand control to a lazily-built params table appended to `host`.
   * The table is built once, on first expand, then shown/hidden.
   */
  _wireParamsToggle(btn, host, run, collapsedText = '▸', expandedText = '▾') {
    let table = null;
    this.listen(btn, 'click', () => {
      if (!table) {
        table = this._buildParamsTable(run);
        host.appendChild(table);
      } else {
        table.hidden = !table.hidden;
      }
      btn.textContent = table.hidden ? collapsedText : expandedText;
    });
  }

  _buildParamsTable(run) {
    const { varying, fixed } = paramRowsForRun(run, this._paramStats);

    const box = document.createElement('div');
    box.className = 'mc-params-box';

    if (!varying.length && !fixed.length) {
      const empty = document.createElement('div');
      empty.className = 'mc-runs-empty';
      empty.textContent = 'This run carries no parameters.';
      box.appendChild(empty);
      return box;
    }

    if (varying.length) {
      box.appendChild(this._paramsSubhead(
        `Sampled (${varying.length}) — params that differ across the batch`,
        'The largest σ is this run\'s most unusual draw, and the first place to look for '
        + 'what made it good or bad.'));
      box.appendChild(this._paramsTable(varying, true));
    }

    if (fixed.length) {
      const details = document.createElement('details');
      details.className = 'mc-params-fixed';
      const sum = document.createElement('summary');
      sum.textContent = `Fixed (${fixed.length}) — identical in every run`;
      details.appendChild(sum);
      details.appendChild(this._paramsTable(fixed, false));
      box.appendChild(details);
    }

    return box;
  }

  _paramsSubhead(text, title) {
    const el = document.createElement('div');
    el.className = 'mc-params-subhead';
    el.textContent = text;
    el.title = title;
    return el;
  }

  /**
   * @param {Array}   rows
   * @param {boolean} withDelta  include the comparison column (sampled params only —
   *   a param that is identical in every run has nothing to be compared against).
   */
  _paramsTable(rows, withDelta) {
    const table = document.createElement('table');
    table.className = 'mc-params-table';

    // Headers, because none of these three columns announces itself. The third one
    // especially: "▲0.0848 2.2σ" reads as a change from some default unless the header
    // says otherwise, and the comparison is against the BATCH — the median of this
    // param across the runs just executed — not against the scenario's own value.
    const thead = document.createElement('thead');
    const htr   = document.createElement('tr');
    const cols  = [
      { text: 'Parameter', cls: 'mc-params-name',
        title: 'Parameter key, as the MC variable list addresses it' },
      { text: 'Value', cls: 'mc-params-value',
        title: 'The value this run actually used' },
    ];
    if (withDelta) {
      cols.push({ text: 'Δ vs median', cls: 'mc-params-delta',
        title: 'How far this run\'s draw sits from the median of the same parameter '
             + 'across every run in this batch — NOT from the scenario value or a default. '
             + '▲ above, ▼ below, and σ is that distance in batch standard deviations, '
             + 'so 2σ or more is an unusual draw.' });
    }
    for (const c of cols) {
      const th = document.createElement('th');
      th.className = c.cls;
      th.textContent = c.text;
      th.title = c.title;
      htr.appendChild(th);
    }
    thead.appendChild(htr);
    table.appendChild(thead);

    const tbody = document.createElement('tbody');
    for (const row of rows) {
      const tr = document.createElement('tr');

      const nameTd = document.createElement('td');
      nameTd.className = 'mc-params-name';
      nameTd.textContent = row.path;
      nameTd.title = row.path;

      const valTd = document.createElement('td');
      valTd.className = 'mc-params-value';
      valTd.textContent = fmtParamValue(row.value);

      tr.append(nameTd, valTd);

      if (withDelta) {
        const dTd = document.createElement('td');
        dTd.className = 'mc-params-delta';
        dTd.textContent = fmtParamDelta(row);
        // Two sigma is the conventional "this one is unusual" line and it is the only
        // thing worth colouring: direction is not signal here, because a high draw is
        // good for a return rate and bad for an inflation rate.
        if (row.z != null && Math.abs(row.z) >= 2) dTd.classList.add('mc-params-delta--far');
        tr.appendChild(dTd);
      }

      tbody.appendChild(tr);
    }
    table.appendChild(tbody);
    return table;
  }
}

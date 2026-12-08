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
import { readThemeColor, CHART_PALETTE } from '../theme.js';
import { APP_EVENTS } from '../app-display-settings.js';
import { keptByRewind } from '../../simulation-framework/bus-messages.js';

/** Half the width, in pixels, of the time window a chart click explains (#692). */
const CLICK_HALF_WIDTH_PX = 8;

// Toolbox icons for the hover-popup toggle: a speech bubble, struck through when the
// popup is off. ECharts scales the path to the icon box, so the coordinates are only
// relative to each other.
const TOOLTIP_ICON =
    'path://M64,96 H960 V608 H448 L256,800 V608 H64 Z';
const TOOLTIP_ICON_OFF =
    'path://M64,96 H960 V608 H448 L256,800 V608 H64 Z M96,64 L992,832';

/**
 * ECharts rendering layer. Extends BaseComponent so it participates in
 * the parent→child destroy lifecycle (e.g. MapFilterMultiSelect cleanup).
 *
 * Series are discovered automatically from keys passed to addSnapshot().
 * Non-primitive values are skipped unless serializePrimitive() returns a number.
 *
 * Use setDatasetVisible(key, visible) to show/hide a series without losing data.
 */
export class ChartView extends BaseComponent {
  /**
   * @param {object}  opts
   * @param {Element} opts.container  - div element for ECharts to own
   * @param {Date}    opts.simStart
   * @param {Date}    opts.simEnd
   * @param {Array}   [opts.series]   - optional [{key, color, label}] overrides
   * @param {object}  [opts.appBus]            - app event bus (display-settings changes)
   * @param {object}  [opts.schemaRegistry]    - resolves each series' native currency code
   * @param {object}  [opts.currencyConverter] - native → display conversion
   * @param {object}  [opts.displaySettings]   - active display currency
   * @param {function}[opts.rateStateProvider] - () => state carrying effectiveExchangeRates
   */
  constructor({ container, simStart, simEnd, series,
                appBus, schemaRegistry, currencyConverter, displaySettings, rateStateProvider,
                formatter } = {}) {
    super();
    this.container = container;
    this.simStart  = simStart;
    this.simEnd    = simEnd;
    this.running   = false;

    this._chart        = null;
    this._ro           = null;
    this._io           = null;
    this._seriesMap    = new Map();  // key → { colorIdx, dataArr, spans } — dataArr is NATIVE currency;
                                     // spans[i] = [first, last] event counts that wrote point i
                                     // (undefined for an untagged point, e.g. a backfill)
    this._colorIdx     = 0;
    this._annotations  = {};         // id → { date, label, color, position }
    this._bands        = {};         // id → { from, to, label, color }: a span of the run, not of its history
    this._hiddenSeries = new Set();
    // Panel-local, deliberately not persisted: the popup is the useful half and the
    // cluttering half at once, so the toggle is a per-view mood, not a preference.
    this._tooltipOn    = true;

    this._seriesConfig = new Map((series ?? []).map(s => [s.key, s]));
    this._seriesKinds  = new Map(); // key → ParameterValueType.kind string
    this._seriesLabels = new Map(); // key → legend/tooltip name (design 101 R2 context label)
    this._seriesAxes   = new Map(); // key → 'left' | 'right': a watch entry's override (design 101 W3)
    this._backfilledSeries = new Set(); // keys shown at snapshot resolution → dashed (R10.1)
    this._formatter    = formatter ?? null; // FieldFormatter: tooltip values (design 101 R2)

    // Display-currency conversion (design 10 §Phase 4). Currency series are stored
    // native and converted to the display currency at build time, so switching
    // currency only needs a re-render — never a re-run.
    this._schemaRegistry    = schemaRegistry    ?? null;
    this._currencyConverter = currencyConverter ?? null;
    this._displaySettings   = displaySettings   ?? null;
    this._rateStateProvider = rateStateProvider ?? null;

    // Real value basis (design 79 §5): a chart spans the whole plan, so each point is
    // converted at ITS OWN date's FX rate and divided by ITS OWN date's price level.
    // `_rateTrack` is that history — [{ t, state: { effectiveExchangeRates,
    // inflationAccumulator } }] ascending, one entry per change — fed by the presenter
    // from the same snapshots the series come from. `_plotted` records what each
    // currency series was actually drawn in, for the axis, tooltip and legend.
    this._rateTrack = [];
    this._plotted   = new Map(); // key → { code, basis: 'real'|'nominal' }
    if (appBus?.subscribe) {
      const unsub = appBus.subscribe(APP_EVENTS.DISPLAY_SETTINGS_CHANGED, () => {
        if (this._chart) this.scheduleRender(() => this._doChartUpdate());
      });
      this.onCleanup?.(unsub);
    }
  }

  // ── Resize ────────────────────────────────────────────────────────────────────

  resize() {
    this._chart?.resize();
  }

  // ── Dataset visibility ────────────────────────────────────────────────────────

  setDatasetVisible(key, visible) {
    if (visible) {
      this._hiddenSeries.delete(key);
    } else {
      this._hiddenSeries.add(key);
    }
    if (this._chart) {
      this._chart.setOption({
        legend: { selected: { [this._labelFor(key)]: visible } }
      });
    }
  }

  /**
   * Remove a series entirely (its data and bookkeeping) and re-render so it is
   * dropped from the chart. Uses replaceMerge so ECharts actually discards the
   * stale series rather than index-merging it back. (Design 31 / R1.3.)
   */
  removeSeries(key) {
    this._seriesMap.delete(key);
    this._seriesKinds.delete(key);
    this._seriesLabels.delete(key);
    this._seriesAxes.delete(key);
    this._hiddenSeries.delete(key);
    this._backfilledSeries.delete(key);
    if (!this._chart) return;
    const { series, selected } = this._buildSeriesAndLegend();
    this._chart.setOption(
      { series, legend: { selected }, yAxis: this._buildYAxes() },
      { replaceMerge: ['series'] }
    );
  }

  /**
   * Record the ParameterValueType.kind for a series so it can be bucketed
   * onto the correct Y-axis (rate/percentage → right; currency/other → left).
   */
  setSeriesKind(key, kind) {
    this._seriesKinds.set(key, kind ?? 'unknown');
  }

  /**
   * The name a series shows in the legend and tooltip. Set once when the series is
   * charted: the legend keys its on/off state by this name, so it must not drift.
   */
  setSeriesLabel(key, label) {
    if (label) this._seriesLabels.set(key, label);
    else       this._seriesLabels.delete(key);
    this._scheduleSeriesRefresh();
  }

  /**
   * Force a series onto the 'left' or 'right' axis whatever its kind; 'auto' (or
   * anything else) returns it to kind-based bucketing (design 101 W3, §6.4).
   */
  setSeriesAxis(key, axis) {
    if (axis === 'left' || axis === 'right') this._seriesAxes.set(key, axis);
    else                                     this._seriesAxes.delete(key);
    this._scheduleSeriesRefresh();
  }

  /**
   * Re-emit the series with replaceMerge. A renamed series is merged by id, but its
   * legend entry is keyed by name, so a plain merge would leave the old name behind.
   */
  _scheduleSeriesRefresh() {
    if (!this._chart) return;
    this.scheduleRender(() => {
      if (!this._chart) return;
      const { series, selected } = this._buildSeriesAndLegend();
      this._chart.setOption({ series, legend: { selected }, yAxis: this._buildYAxes() }, { replaceMerge: ['series'] });
    });
  }

  /** Mark a series as backfilled (snapshot resolution) → rendered dashed (R10.1). */
  setSeriesBackfilled(key, on) {
    if (on) this._backfilledSeries.add(key);
    else    this._backfilledSeries.delete(key);
    if (this._chart) this.scheduleRender(() => this._doChartUpdate());
  }

  // ── Hook ─────────────────────────────────────────────────────────────────────

  /**
   * Override to handle non-primitive values in a snapshot.
   * Return a number to plot it, or null/undefined to skip the key entirely.
   */
  serializePrimitive(key, value) {  // eslint-disable-line no-unused-vars
    return undefined;
  }

  // ── Public API ───────────────────────────────────────────────────────────────

  /**
   * @param {*} date
   * @param {Object<string, number>} data
   * @param {number} [n] the sim's event count at the event that produced `data`; a point
   *   is one per date, so it remembers the first and last event that wrote it (`rewound`)
   */
  addSnapshot(date, data, n) {
    if (!data || typeof data !== 'object') return;
    const t = new Date(date).getTime();
    let didAdd = false;

    for (const [key, raw] of Object.entries(data)) {
      let value = raw;
      if (typeof value === 'object' && value !== null) {
        value = this.serializePrimitive(key, raw);
        if (value == null) continue;
      }
      if (typeof value !== 'number' && typeof value !== 'boolean') continue;
      const num = Number(value);

      if (!this._seriesMap.has(key)) {
        this._seriesMap.set(key, { colorIdx: this._colorIdx++, dataArr: [], spans: [] });
      }
      const { dataArr, spans } = this._seriesMap.get(key);
      const last = dataArr.length - 1;
      if (last >= 0 && dataArr[last][0] === t) {
        dataArr[last][1] = num;
        if (n !== undefined) spans[last] = [spans[last]?.[0] ?? n, n];
      } else {
        dataArr.push([t, num]);
        spans.push(n !== undefined ? [n, n] : undefined);
      }
      didAdd = true;
    }

    if (didAdd && this._chart) {
      this.scheduleRender(() => this._doChartUpdate());
    }
  }

  /**
   * Record the FX rates and price levels in force from `date` on (design 79 §5).
   * Consecutive identical samples collapse: both are step functions, so the track only
   * needs the instants they move.
   * @param {Date|number|string} date
   * @param {{ effectiveExchangeRates?: object, inflationAccumulator?: object }} sample
   * @param {number} [n] the sim's event count at the event that produced `sample`
   */
  addRateSample(date, sample, n) {
    const t = new Date(date).getTime();
    if (!Number.isFinite(t) || !sample) return;
    const state = {
      effectiveExchangeRates: { ...(sample.effectiveExchangeRates ?? {}) },
      inflationAccumulator:   { ...(sample.inflationAccumulator ?? {}) },
    };
    const last = this._rateTrack.at(-1);
    if (last && last.t > t) {                 // out of order (a backfill): insert sorted
      this._rateTrack.push({ t, state });
      this._rateTrack.sort((a, b) => a.t - b.t);
      return;
    }
    if (last && _sameRates(last.state, state)) return;
    if (last && last.t === t) {
      last.state = state;
      if (n !== undefined) { last.first ??= n; last.last = n; }
    } else {
      this._rateTrack.push(n !== undefined ? { t, state, first: n, last: n } : { t, state });
    }
  }

  /**
   * The sim stepped back (SIM_REWOUND, design 139 §5, #818): keep the points and rate
   * samples of events still done (`keptByRewind`). A point is one per date, overwritten by
   * each event on it, so the last one kept may hold the value of an undone event on the
   * same date: it takes the value live state has now, the state after the last event
   * still done, which is on that date.
   * @param {{date: *, eventCount?: number|null}} msg
   * @param {{ values: Object<string, number>, rates: object }} live the sim's live values
   *   for the series' keys, and its rates
   */
  rewound(msg, live) {
    const c = Number.isFinite(msg.eventCount) ? msg.eventCount : null;
    let changed = false;
    for (const [key, s] of this._seriesMap) {
      const a = s.dataArr, spans = s.spans ?? [];
      let w = 0;
      for (let i = 0; i < a.length; i++) {
        if (keptByRewind(msg, spans[i]?.[0], a[i][0])) { a[w] = a[i]; spans[w] = spans[i]; w++; }
      }
      if (w !== a.length) changed = true;
      a.length = w;
      spans.length = w;
      const lastSpan = spans[w - 1];
      if (c !== null && lastSpan && lastSpan[1] > c) {
        const v = live?.values?.[key];
        if (typeof v === 'number' && isFinite(v)) { a[w - 1][1] = v; spans[w - 1] = [lastSpan[0], c]; }
        else { a.length = spans.length = w - 1; }
        changed = true;
      }
    }
    const track = this._rateTrack;
    let r = 0;
    for (const s of track) if (keptByRewind(msg, s.first, s.t)) track[r++] = s;
    if (r !== track.length) { track.length = r; changed = true; }
    const lastRate = track[r - 1];
    if (c !== null && lastRate?.last > c && live?.rates) {
      lastRate.state = {
        effectiveExchangeRates: { ...(live.rates.effectiveExchangeRates ?? {}) },
        inflationAccumulator:   { ...(live.rates.inflationAccumulator ?? {}) },
      };
      lastRate.last = c;
      changed = true;
    }
    if (changed && this._chart) this.scheduleRender(() => this._doChartUpdate());
  }

  /**
   * Drop every point, and every rate sample, after `date`: the sim was stepped back to it
   * (design 139 §5). Points ON the date stay; they are the state the sim now stands on.
   * @param {Date|number|string} date
   */
  truncateTo(date) {
    const t = new Date(date).getTime();
    let changed = false;
    for (const s of this._seriesMap.values()) {
      const a = s.dataArr;
      if (a.length === 0 || a[a.length - 1][0] <= t) continue;
      let w = 0;                                   // in place: the array is the series'
      for (let i = 0; i < a.length; i++) {
        if (a[i][0] <= t) { a[w] = a[i]; if (s.spans) s.spans[w] = s.spans[i]; w++; }
      }
      a.length = w;
      if (s.spans) s.spans.length = w;
      changed = true;
    }
    let r = this._rateTrack.length;
    while (r > 0 && this._rateTrack[r - 1].t > t) r--;
    if (r !== this._rateTrack.length) { this._rateTrack.length = r; changed = true; }
    if (changed && this._chart) this.scheduleRender(() => this._doChartUpdate());
  }

  /** Whether any rate sample has been recorded (a backfill is needed when not). */
  get hasRateTrack() { return this._rateTrack.length > 0; }

  addAnnotation(id, { label, date, color = readThemeColor('--amber'), position = 'start' }) {
    this._annotations[id] = { label, date: new Date(date), color, position };
    if (this._chart) {
      this.scheduleRender(() => this._doChartUpdate());
    }
  }

  /**
   * Shade a span of the run's dates, e.g. the years a pinned bootstrap replays history in order
   * (design 133). A property of the run, not of what has been drawn, so `resetHistory` keeps it.
   */
  addBand(id, { label, from, to, color = readThemeColor('--warning') }) {
    this._bands[id] = { label, from: new Date(from), to: new Date(to), color };
    if (this._chart) this.scheduleRender(() => this._doChartUpdate());
  }

  removeBand(id) {
    delete this._bands[id];
    if (this._chart) this.scheduleRender(() => this._doChartUpdate());
  }

  removeAnnotation(id) {
    delete this._annotations[id];
    if (this._chart) {
      this.scheduleRender(() => this._doChartUpdate());
    }
  }

  resetHistory() {
    this._seriesMap.clear();
    this._seriesKinds.clear();
    this._seriesLabels.clear();
    this._seriesAxes.clear();
    this._backfilledSeries.clear();
    this._rateTrack   = [];
    this._plotted.clear();
    this._colorIdx    = 0;
    this._annotations = {};
    this._hiddenSeries.clear();
    if (this._chart) {
      this._chart.clear();
      this._applyBaseOptions();
    }
  }

  startViz() {
    this.running = true;
    if (!this._chart) this._initChart();
  }

  stopViz() {
    this.running = false;
    this._ro?.disconnect();
    this._ro = null;
    this._io?.disconnect();
    this._io = null;
    if (this._chart) {
      this._chart.dispose();
      this._chart = null;
    }
  }

  // ── Private ──────────────────────────────────────────────────────────────────

  _colorFor(idx) {
    return CHART_PALETTE[idx % CHART_PALETTE.length];
  }

  _labelFor(key) {
    const cfg = this._seriesConfig.get(key);
    if (cfg?.label) return cfg.label;
    const label = this._seriesLabels.get(key);
    if (label) return label;
    return key
      .replace(/([A-Z])/g, ' $1')
      .replace(/_/g, ' ')
      .replace(/\b\w/g, c => c.toUpperCase())
      .trim();
  }

  _kindToAxisIndex(kind) {
    return (kind === 'rate' || kind === 'percentage' || kind === 'fxRate') ? 1 : 0;
  }

  /** The axis a series is drawn on: its watch entry's override, else by kind. */
  _axisIndexFor(key) {
    const forced = this._seriesAxes.get(key);
    if (forced) return forced === 'right' ? 1 : 0;
    return this._kindToAxisIndex(this._seriesKinds.get(key) ?? 'unknown');
  }

  /** A fraction shown as a percentage (rate / percentage kinds; not fxRate). */
  _isPercentKind(kind) {
    return kind === 'rate' || kind === 'percentage';
  }

  /**
   * Whether the right axis reads as percent: every right-axis series is a rate or
   * percentage. An FX multiplier shares the axis, so one present keeps plain numbers.
   */
  _rightAxisIsPercent() {
    const kinds = [...this._seriesKinds.keys()]
      .filter(key => this._axisIndexFor(key) === 1)
      .map(key => this._seriesKinds.get(key));
    return kinds.length > 0 && kinds.every(k => this._isPercentKind(k));
  }

  /** Currency symbol for a code, e.g. 'USD' → '$', 'AUD' → 'A$'. */
  _symbolFor(code) {
    if (!code) return '';
    try {
      return new Intl.NumberFormat('en-US', { style: 'currency', currency: code })
        .formatToParts(0).find(p => p.type === 'currency')?.value ?? '';
    } catch { return ''; }
  }

  /**
   * The display currency code to label the left (value) axis with — but only
   * when conversion is wired and every left-axis series is a currency series, so
   * the symbol is unambiguous. Returns null otherwise (axis stays plain numbers).
   */
  _leftAxisCurrencyCode() {
    if (!this._displaySettings || !this._currencyConverter || !this._schemaRegistry) return null;
    let hasCurrency = false;
    for (const key of this._seriesMap.keys()) {
      if (this._axisIndexFor(key) !== 0) continue; // only the left axis
      if (this._isCurrencySeries(key)) hasCurrency = true;
      else return null;                                    // mixed → ambiguous symbol
    }
    return hasCurrency ? (this._displaySettings.displayCurrency ?? null) : null;
  }

  /**
   * Convert a native currency series to the active display currency (design 10
   * §Phase 4), and under a real value basis restate it in base-year money (design 79
   * §5). Returns `dataArr` unchanged for non-currency series, when display already
   * equals native, or when no rate is available.
   *
   * Nominal applies a single current FX rate across the series; per-point historical
   * rates for nominal land with design 10's Phase 6. Real cannot take that shortcut —
   * the price level runs from 1.0 to several times that across a plan, and dividing a
   * point by one date's level while converting it at another date's rate is
   * internally inconsistent — so real reads BOTH off `_rateTrack` at each point.
   */
  _displaySeriesData(key, dataArr) {
    this._plotted.delete(key);
    const conv = this._currencyConverter, ds = this._displaySettings, reg = this._schemaRegistry;
    if (!conv || !ds || !reg) return dataArr;
    if (ds.valueBasis === 'real' && reg.resolve(key)?.kind === 'currency') {
      const real = this._realSeriesData(key, dataArr);
      if (real) return real;
    }
    // Determine currency-ness and native code from the injected (stamped) registry,
    // NOT _seriesKinds — that comes from state-paths' module registry, which lacks
    // per-account stamps (e.g. metrics.<stateKey> balance series resolve to 'metric'
    // there but are really the account's currency). design 10 §Phase 4.
    const vt = reg.resolve(key);
    if (vt?.kind !== 'currency') return dataArr;
    const native  = vt.currencyCode;
    const display = ds.displayCurrency;
    if (!native || native === display) return dataArr;
    const state  = this._rateStateProvider?.() ?? null;
    const factor = conv.convert(1, native, display, state);
    if (factor == null) return dataArr; // no recorded rate → plot native
    return dataArr.map(([t, v]) => [t, v * factor]);
  }

  /**
   * The real (base-year) series, each point at its own date's FX rate and price level
   * — the country of the currency it lands in (design 79 §7). Null, meaning "plot
   * nominal and say so", when any point cannot be restated: no track, a point that
   * would stay native while its neighbours convert, or no recorded level. A series
   * that is partly real is worse than one that is plainly nominal.
   */
  _realSeriesData(key, dataArr) {
    if (this._rateTrack.length === 0 || dataArr.length === 0) return null;
    const reg = this._schemaRegistry;
    const vt = reg.resolve(key);
    const native = vt?.currencyCode;
    if (!native) return null;
    const typeOpts = vt.displayOpts?.() ?? {};
    const out = new Array(dataArr.length);
    let code = null;
    for (let i = 0; i < dataArr.length; i++) {
      const [t, v] = dataArr[i];
      const state = this._rateStateAt(t);
      const p = reg.presentForDisplay(v, native, { ...typeOpts, state, priceLevel: state.inflationAccumulator });
      if (p.basis !== 'real' || (code != null && p.code !== code)) return null;
      code = p.code;
      out[i] = [t, p.value];
    }
    this._plotted.set(key, { code, basis: 'real' });
    return out;
  }

  /** The rate/level state in force at `t`: the latest sample at or before it, else the first. */
  _rateStateAt(t) {
    const track = this._rateTrack;
    if (t <= track[0].t) return track[0].state;
    let lo = 0, hi = track.length - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (track[mid].t <= t) lo = mid; else hi = mid - 1;
    }
    return track[lo].state;
  }

  /** Whether every currency series on the left axis is plotted real. */
  _leftAxisIsReal() {
    let any = false;
    for (const key of this._seriesMap.keys()) {
      if (this._axisIndexFor(key) !== 0 || !this._isCurrencySeries(key)) continue;
      if (this._plotted.get(key)?.basis !== 'real') return false;
      any = true;
    }
    return any;
  }

  /** Whether a series key is a currency series per the injected (stamped) registry. */
  _isCurrencySeries(key) {
    return this._schemaRegistry?.resolve(key)?.kind === 'currency';
  }

  _buildSeriesOption(key, dataArr) {
    const { colorIdx } = this._seriesMap.get(key);
    const cfg        = this._seriesConfig.get(key);
    const color      = cfg?.color ?? this._colorFor(colorIdx);
    const yAxisIndex = this._axisIndexFor(key);
    const backfilled = this._backfilledSeries.has(key);
    return {
      type:           'line',
      id:             key,
      name:           this._labelFor(key),  // keep stable for legend.selected matching
      data:           this._displaySeriesData(key, dataArr),
      yAxisIndex,
      smooth:         true,
      smoothMonotone: 'x',
      // Hidden at rest, drawn on hover: with tooltip trigger 'axis' ECharts pops a
      // symbol onto every series at the hovered x, which reads as a highlight point
      // instead of the permanent bead-on-a-string a shown symbol gives.
      symbol:         'circle',
      symbolSize:     6,
      showSymbol:     false,
      sampling:       'lttb',
      emphasis:       { focus: 'series', scale: 1.6 },
      lineStyle:      { color, width: 2, type: backfilled ? 'dashed' : 'solid' },
      itemStyle:      { color },
    };
  }

  _buildAnnotationSeries() {
    const annList  = Object.values(this._annotations);
    const bandList = Object.values(this._bands);
    if (annList.length === 0 && bandList.length === 0) return null;
    return {
      type:            'line',
      id:              '__annotations__',
      name:            '__annotations__',
      data:            [],
      silent:          false,
      legendHoverLink: false,
      tooltip:         { show: false },
      lineStyle:       { opacity: 0 },
      symbol:          'none',
      markLine: {
        symbol:  ['none', 'none'],
        silent:  false,
        data: annList.map(ann => ({
          name:      ann.label,
          xAxis:     ann.date.getTime(),
          lineStyle: { color: ann.color, width: 2, type: 'dashed' },
          label: {
            show:            true,
            position:        ann.position === 'end' ? 'insideEndTop' : 'insideStartTop',
            formatter:       ann.label,
            color:           ann.color,
            fontSize:        11,
            fontFamily:      'monospace',
            backgroundColor: ann.color + '22',
            padding:         [2, 4],
          }
        }))
      },
      markArea: {
        silent: false,
        data: bandList.map(b => [
          { name: b.label, xAxis: b.from.getTime(),
            itemStyle: { color: b.color, opacity: 0.08 },
            label: { show: true, position: 'insideTop', formatter: b.label, color: b.color,
                     fontSize: 10, fontFamily: 'monospace' } },
          { xAxis: b.to.getTime() },
        ]),
      },
    };
  }

  _buildYAxes() {
    // Determine which axis indices are actually in use
    const hasRateAxis = [...this._seriesKinds.keys()].some(key => this._axisIndexFor(key) === 1);
    const rightPercent = this._rightAxisIsPercent();

    const leftSymbol = this._symbolFor(this._leftAxisCurrencyCode());
    const leftAxis = {
      type:      'value',
      position:  'left',
      // The one place a real chart says it is real (design 79 §5): the axis is read
      // before any tooltip is, and a base-year number under a bare "$" reads as current.
      name:          this._leftAxisIsReal() ? 'real' : '',
      nameTextStyle: { color: readThemeColor('--text-dim'), fontSize: 11, fontFamily: 'monospace' },
      axisLabel: {
        color:      readThemeColor('--text-dim'),
        fontSize:   11,
        fontFamily: 'monospace',
        formatter:  (val) => leftSymbol + Number(val).toLocaleString(),
      },
      splitLine: { lineStyle: { color: readThemeColor('--border-light'), width: 1 } },
      axisLine:  { show: false },
      axisTick:  { show: false },
    };

    if (!hasRateAxis) return leftAxis; // single axis — keep existing shape for ECharts

    const rightAxis = {
      type:      'value',
      position:  'right',
      axisLabel: {
        color:      readThemeColor('--text-dim'),
        fontSize:   11,
        fontFamily: 'monospace',
        formatter:  rightPercent
          ? (val) => `${(Number(val) * 100).toLocaleString('en-US', { maximumFractionDigits: 2 })}%`
          : (val) => Number(val).toLocaleString('en-US', { maximumFractionDigits: 4 }),
      },
      splitLine: { show: false },
      axisLine:  { show: false },
      axisTick:  { show: false },
    };

    return [leftAxis, rightAxis];
  }

  _buildSeriesAndLegend() {
    const series = [];
    const selected = {};
    for (const [key, { dataArr }] of this._seriesMap) {
      series.push(this._buildSeriesOption(key, dataArr));
      selected[this._labelFor(key)] = !this._hiddenSeries.has(key);
    }
    const annSeries = this._buildAnnotationSeries();
    if (annSeries) series.push(annSeries);
    return { series, selected };
  }

  _doChartUpdate() {
    if (!this._chart) return;
    const { series, selected } = this._buildSeriesAndLegend();
    this._chart.setOption({ series, legend: { selected }, yAxis: this._buildYAxes() });
  }

  /**
   * The toolbox, rebuilt on every tooltip-toggle so the icon can report its own state.
   */
  _buildToolbox() {
    const off = !this._tooltipOn;
    return {
      right: 12,
      top:    6,
      feature: {
        dataZoom: {
          yAxisIndex: 'none',
          title:      { zoom: 'Select Zoom', back: 'Undo Zoom' },
          brushStyle: { color: readThemeColor('--cyan-glow'), borderColor: readThemeColor('--blue-muted'), borderWidth: 1 },
        },
        restore: { title: 'Reset View' },
        // A toolbox feature rather than chrome of our own: the toggle then sits with
        // the chart's other view controls and moves with them. ECharts renders a custom
        // feature only when its key is prefixed `my`; without that the icon is dropped
        // silently, with no warning.
        myTooltipToggle: {
          show:    true,
          title:   off ? 'Show Values' : 'Hide Values',
          icon:    off ? TOOLTIP_ICON_OFF : TOOLTIP_ICON,
          onclick: () => this._setTooltipOn(!this._tooltipOn),
        },
      },
      iconStyle: { borderColor: readThemeColor(off ? '--border-hi' : '--text-muted') },
      emphasis:  { iconStyle: { borderColor: readThemeColor('--text-dim') } },
    };
  }

  /**
   * Show or hide the hover popup. Panel-local and not persisted (the caller asked for
   * a mood, not a setting); the axis pointer and the highlight points stay either way.
   */
  _setTooltipOn(on) {
    this._tooltipOn = on;
    if (!this._chart) return;
    this._chart.dispatchAction({ type: 'hideTip' });
    this._chart.setOption({ toolbox: this._buildToolbox() });
  }

  _applyBaseOptions() {
    this._chart.setOption({
      backgroundColor: 'transparent',
      animation:       false,
      grid: {
        top:          40,
        right:        16,
        bottom:       24,
        left:         16,
        containLabel: true,
      },
      legend: {
        show:     false,
        selected: {},
      },
      toolbox: this._buildToolbox(),
      xAxis: {
        type:  'time',
        axisLabel: {
          color:      readThemeColor('--text-dim'),
          fontSize:   11,
          fontFamily: 'monospace',
        },
        splitLine: { show: false },
        axisLine:  { lineStyle: { color: readThemeColor('--border') } },
        axisTick:  { lineStyle: { color: readThemeColor('--border') } },
      },
      yAxis: this._buildYAxes(),
      tooltip: {
        // 'axis' rather than 'item': the pointer snaps to a date and reports every
        // series there, so comparing lines does not mean landing the cursor on one.
        trigger:     'axis',
        // The chart lives in a workbench pane that clips its overflow, so the popup
        // is hung off <body> and confined to the viewport instead of the pane.
        appendTo:    () => document.body,
        confine:     true,
        axisPointer: {
          type:       'line',
          snap:       true,
          lineStyle:  { color: readThemeColor('--border-hi') },
          crossStyle: { color: readThemeColor('--border-hi') },
        },
        backgroundColor: readThemeColor('--bg-panel2'),
        borderColor:     readThemeColor('--border-hi'),
        borderWidth:     1,
        textStyle:       { color: readThemeColor('--text-primary'), fontSize: 11, fontFamily: 'monospace' },
        // Off returns nothing rather than setting `show:false`, which would take the
        // axis pointer and the hover highlights with it — the popup is the clutter,
        // the circles on the lines are not.
        formatter:       (params) => (this._tooltipOn ? this._fmtTooltip(params) : ''),
      },
      dataZoom: [
        { type: 'inside', xAxisIndex: 0, filterMode: 'filter' },
      ],
      series: [],
    });
  }

  _initChart() {
    if (!this.container) return;

    if (this.container.clientWidth === 0 && this.container.clientHeight === 0) {
      this._ro = new ResizeObserver((entries) => {
        const r = entries[0]?.contentRect;
        if (r?.width > 0 || r?.height > 0) {
          this._ro.disconnect();
          this._ro = null;
          this._initChart();
        }
      });
      this._ro.observe(this.container);
      return;
    }

    this._chart = echarts.init(this.container, null, { renderer: 'canvas' });

    // Auto-resize when the container's dimensions change (covers tab-switch and pane-resize).
    this._ro = new ResizeObserver(() => this._chart?.resize());
    this._ro.observe(this.container);

    // The tooltip is parented to <body> (see `appendTo` in _applyBaseOptions), so it
    // outlives the chart going away: switching tabs while the cursor sits on the plot
    // hides the canvas without ever firing a mouseout, and the popup is left stranded
    // on the next panel. Dismiss it whenever the pointer or the panel leaves.
    this.container.addEventListener(
        'mouseleave', () => this._chart?.dispatchAction({ type: 'hideTip' }));
    if (typeof IntersectionObserver === 'function') {
      this._io = new IntersectionObserver((entries) => {
        if (!entries.some(e => e.isIntersecting)) this._chart?.dispatchAction({ type: 'hideTip' });
      });
      this._io.observe(this.container);
    }

    this._applyBaseOptions();
    // 'Reset View' restores the option the chart was initialised with, which would put
    // the toggle's icon back to on while the flag says otherwise.
    this._chart.on('restore', () => this._chart?.setOption({ toolbox: this._buildToolbox() }));
    // #692 — a click on the plot asks what changed between the nearest sample and the one
    // before it. Anywhere on the plot, not only on a point: the line's symbols are hidden.
    this._chart.getZr().on('click', (e) => this._onPlotClick(e));
    if (this._seriesMap.size > 0) this._doChartUpdate();
  }

  /**
   * The window a click means (#692). The chart samples every event, so the sample before
   * the clicked one is usually a day away; a step the eye sees on the line spans a few
   * pixels. The window is the time under ±`CLICK_HALF_WIDTH_PX` of the click, snapped
   * outward to the visible series' samples so a step at the edge is inside it.
   * @param {number} tLo  time at the left edge of the click
   * @param {number} tHi  time at the right edge
   * @returns {{fromMs: number, toMs: number, keys: string[]}|null}
   */
  sampleWindowAt(tLo, tHi = tLo) {
    let fromMs = Infinity, toMs = -Infinity;
    const keys = [];
    for (const [key, s] of this._seriesMap) {
      if (this._hiddenSeries.has(key) || !s.dataArr?.length) continue;
      keys.push(key);
      const a = s.dataArr;
      // First sample at or after tLo, and the one before it (the window opens after that).
      let lo = 0, hi = a.length;
      while (lo < hi) { const mid = (lo + hi) >> 1; if (a[mid][0] < tLo) lo = mid + 1; else hi = mid; }
      fromMs = Math.min(fromMs, lo > 0 ? a[lo - 1][0] : -Infinity);
      // Last sample at or before tHi (at least the first one in the window).
      let j = lo;
      while (j + 1 < a.length && a[j + 1][0] <= tHi) j++;
      toMs = Math.max(toMs, a[Math.min(j, a.length - 1)][0]);
    }
    return keys.length ? { fromMs, toMs, keys } : null;
  }

  _onPlotClick(e) {
    if (!this.onPointClick || !this._chart) return;
    const px = [e.offsetX, e.offsetY];
    if (!this._chart.containPixel({ gridIndex: 0 }, px)) return;
    // Against the grid: [time, value]. (`{xAxisIndex: 0}` returns null for this chart.)
    const timeAt = (x) => { const c = this._chart.convertFromPixel({ gridIndex: 0 }, [x, px[1]]); return Array.isArray(c) ? c[0] : c; };
    const tLo = timeAt(px[0] - CLICK_HALF_WIDTH_PX);
    const tHi = timeAt(px[0] + CLICK_HALF_WIDTH_PX);
    if (!Number.isFinite(tLo) || !Number.isFinite(tHi)) return;
    const win = this.sampleWindowAt(tLo, tHi);
    if (win) this.onPointClick(win);
  }

  /**
   * Show the change list for a clicked window (#692), over the plot; ✕ or Esc closes it.
   * @param {{rows: object[], more: number, entryCount: number, byRecordFields: boolean}} result
   * @param {{fromMs: number, toMs: number, journalEmpty?: boolean}} win
   */
  showChanges(result, win) {
    const host = this.container?.parentElement;
    if (!host) return;
    this.hideChanges();
    const fmtDate = (ms) => Number.isFinite(ms) ? new Date(ms).toISOString().slice(0, 10) : 'start';
    const fmtNum  = (n) => (n > 0 ? '+' : '') + n.toLocaleString('en-US', { maximumFractionDigits: 2 });
    const box = document.createElement('div');
    box.className = 'chart-changes';
    box.dataset.id = 'chart-changes';
    const head = document.createElement('div');
    head.className = 'chart-changes-head';
    head.textContent = `What changed ${fmtDate(win.fromMs)} → ${fmtDate(win.toMs)}`;
    const close = document.createElement('button');
    close.className = 'chart-changes-close';
    close.textContent = '✕';
    close.title = 'Close';
    close.addEventListener('click', () => this.hideChanges());
    head.appendChild(close);
    box.appendChild(head);
    const body = document.createElement('div');
    body.className = 'chart-changes-body';
    if (win.journalEmpty) {
      body.textContent = 'This run kept no journal, so its changes cannot be listed.';
    } else if (result.rows.length === 0) {
      body.textContent = 'No reducer changed these figures in this window.';
    } else {
      const table = document.createElement('table');
      for (const r of result.rows) {
        const tr = document.createElement('tr');
        const cells = [fmtNum(r.delta), r.field, `${r.event} › ${r.action}${r.count > 1 ? ` ×${r.count}` : ''}`];
        cells.forEach((text, i) => {
          const td = document.createElement('td');
          td.textContent = text;
          if (i === 0) td.className = r.delta < 0 ? 'chart-changes-neg' : 'chart-changes-pos';
          tr.appendChild(td);
        });
        table.appendChild(tr);
      }
      body.appendChild(table);
      const notes = [];
      if (result.more > 0) notes.push(`${result.more} smaller change${result.more > 1 ? 's' : ''} not shown.`);
      if (result.byRecordFields) notes.push('Derived figures: listed by the balances and values they are made of, each in its own currency.');
      if (notes.length) {
        const foot = document.createElement('div');
        foot.className = 'chart-changes-foot';
        foot.textContent = notes.join(' ');
        body.appendChild(foot);
      }
    }
    box.appendChild(body);
    host.appendChild(box);
    this._changesBox = box;
    this._changesEsc = (ev) => { if (ev.key === 'Escape') this.hideChanges(); };
    document.addEventListener('keydown', this._changesEsc);
  }

  hideChanges() {
    this._changesBox?.remove();
    this._changesBox = null;
    if (this._changesEsc) document.removeEventListener('keydown', this._changesEsc);
    this._changesEsc = null;
  }

  _fmtTooltip(params) {
    if (!params || params.length === 0) return '';

    // Normalize both:
    // trigger: 'axis' => array
    // trigger: 'item' => single object
    const list = Array.isArray(params) ? params : [params];

    if (!list || list.length === 0) {
      return '';
    }

    // Filter out hidden/internal series
    // With trigger 'axis' every series reports at the hovered date, including the
    // ones with no point there; a null line is noise, not information.
    const filtered = list.filter(p =>
        p &&
        p.seriesName &&
        p.seriesName !== '__annotations__' &&
        (Array.isArray(p.value) ? p.value[1] : p.value) != null
    );

    if (filtered.length === 0) {
      return '';
    }

    // Timestamp extraction
    const first = filtered[0];
    let ts = null;
    if (Array.isArray(first.value)) {
      ts = first.value[0];
    } else {
      ts = first.axisValue;
    }

    // Date formatting
    let dateStr = '';
    if (ts != null) {
      const d = new Date(ts);
      dateStr =
          d.getUTCFullYear() +
          '-' +
          String(d.getUTCMonth() + 1).padStart(2, '0');
    }

    const lines = [];
    if (dateStr) {
      lines.push(
          `<span style="font-size:10px;color:${readThemeColor('--text-muted')}">${dateStr}</span>`
      );
    }

    for (const p of filtered) {
      const rawVal = Array.isArray(p.value) ? p.value[1] : p.value;
      const formattedVal = typeof rawVal === 'number' ? this._fmtSeriesValue(p.seriesId, rawVal) : rawVal;
      lines.push(
          `${p.marker}${p.seriesName}: <b>${formattedVal}</b>`
      );
    }

    return lines.join('<br/>');
  }

  /**
   * One plotted value as the tooltip shows it (design 101 R2). Money is already in the
   * currency it was plotted in (see _displaySeriesData), so it is formatted in that
   * currency, never converted again. Everything else goes through the FieldFormatter,
   * so a rate reads 7.15% and an FX multiplier 1.5500, as in the State panel.
   */
  _fmtSeriesValue(key, value) {
    const code = this._plottedCurrency(key);
    if (code) {
      const money = new Intl.NumberFormat('en-US', { style: 'currency', currency: code }).format(value);
      return this._plotted.get(key)?.basis === 'real' ? `${money} real` : money;
    }
    if (!this._isCurrencySeries(key)) {
      const formatted = this._formatter?.format(key, value);
      if (formatted != null) return formatted;
    }
    if (this._isPercentKind(this._seriesKinds.get(key))) {
      return `${(value * 100).toLocaleString('en-US', { maximumFractionDigits: 3 })}%`;
    }
    return value.toLocaleString('en-US', { maximumFractionDigits: 2 });
  }

  /**
   * The currency a currency series is plotted in: the display currency when
   * _displaySeriesData converted it, else its native code. Null for a non-currency or
   * code-less series.
   */
  _plottedCurrency(key) {
    const plotted = this._plotted.get(key);
    if (plotted) return plotted.code;
    const vt = this._schemaRegistry?.resolve(key);
    if (vt?.kind !== 'currency' || !vt.currencyCode) return null;
    const native  = vt.currencyCode;
    const display = this._displaySettings?.displayCurrency;
    if (!this._currencyConverter || !display || display === native) return native;
    const factor = this._currencyConverter.convert(1, native, display, this._rateStateProvider?.() ?? null);
    return factor == null ? native : display;
  }
}

/** Whether two rate/level samples carry identical numbers (both maps are flat). */
function _sameRates(a, b) {
  for (const k of ['effectiveExchangeRates', 'inflationAccumulator']) {
    const x = a[k], y = b[k];
    const keys = Object.keys(x);
    if (keys.length !== Object.keys(y).length) return false;
    for (const key of keys) if (x[key] !== y[key]) return false;
  }
  return true;
}

/*
 * Copyright (c) 2026 Terry Packer.
 *
 * Licensed under the Apache License, Version 2.0 (the "License");
 * you may not use this file except in compliance with the License.
 * You may obtain a copy of the License at
 *
 *     http://www.apache.org/licenses/LICENSE-2.0
 */

import { isParamVisible, visibleWhenControllers, isParamInert, inertWhenControllers } from '../../finance/param-schema-utils.js';
import { paramAdvisory, hasAdvisory, ADVISORY_INPUTS, PARAM_EDITED_EVENT } from './param-advisories.js';
import { scenarioSecurityRegistry } from '../../finance/holdings/security.js';
import { normalizeFilter, matchesFilter, FilteredFoldState } from '../components/text-filter.js';
import { collectRunPlayability } from '../../finance/mpc/run-compile-fold.js';
import { enhanceMoneyInput } from '../common/money-input.js';
import {
  buildMixListEditor, buildAllocationGlidepathEditor, buildAllocationRegimeTargetsEditor,
  buildDrawdownSequenceEditor, buildLiquidityGraphEditor,
  buildLiquidityShapesEditor, buildLiquidityGraphScheduleEditor, buildLiquidityTargetScheduleEditor,
  buildMpcRunsEditor, buildMpcRunSelect,
  buildLocationPolicyEditor, buildClassRestrictionsEditor, buildYieldCurveShapeEditor, buildYieldCurveScheduleEditor,
  buildRateKeyMapEditor,
} from './structured-param-editors.js';

/** Local plain-object test — the structured editors' own helper is not exported. */
const isPlainObject_ = (v) => !!v && typeof v === 'object' && !Array.isArray(v);

/**
 * The live `MpcRunSelect` editor for a param object, so the sibling `MpcRuns` editor can refresh
 * it. A WeakMap and NOT a field on the param: a param is DATA. It is structured-cloned into the
 * Monte Carlo workers and serialized with the scenario, and a DOM element stored on it made every
 * MC run on a plan with an active recorded run fail with `DataCloneError: HTMLDivElement object
 * could not be cloned`. Keyed weakly, so a re-rendered panel's old editors are not retained.
 */
const _mpcRunSelectEditors = new WeakMap();


/** Design 114 §7.1 — the Liquidity Pools group and the order its rows are drawn in. */
const LIQUIDITY_POOLS_GROUP = 'Liquidity Pools';
const LIQUIDITY_GROUP_ORDER = Object.freeze(['liquidityGraph', 'liquidityGraphSchedule', 'liquidityTargetSchedule']);

export class ScenarioTabView {
  constructor() {

    // The Monte Carlo tab edits a few of these params on the same record (design 133): redraw
    // so this list shows what it set. This view lives as long as the app, so no removal.
    document.addEventListener(PARAM_EDITED_EVENT, (e) => {
      if (e.detail?.source === 'mc' && this._activeScenario) this._renderParamsList(this._activeScenario);
    });

    /** @type {function(string)|null} */
    this.onOpen = null;
    /** @type {function()|null} */
    this.onRebuild = null;

    // Linked-node resolution for params with a `node` declaration. The
    // presenter wires these so the params list reflects current account/person
    // names instead of frozen schema labels.
    /** @type {function({type,stateKey?,id?,field}): {name:string,kind:string,node?:object,found?:boolean}|null} */
    this.nodeLookup = null;
    /** @type {function(object): void} */
    this.onOpenLinkedNode = null;
    /**
     * Ask the Help panel for the full text on one thing (design 108 §8). Called with
     * exactly one of `{ param: key }` or `{ group: label }`.
     *
     * A CALLBACK rather than a bus publish because this view knows nothing about the
     * workbench — it is also driven by the non-workbench scenario page — and because the
     * `?` must simply not render when no one is listening. An affordance that opens
     * nothing is worse than no affordance.
     * @type {function({param?:string, group?:string}): void|null}
     */
    this.onOpenHelp = null;
    /**
     * Supplies the list of persons for person-picker param editors (e.g. the
     * ExpenseEventList Person column). The presenter wires this from the
     * personService so the view stays service-agnostic.
     * @type {function(): Array<{id:string,name:string}>|null}
     */
    this.personsProvider = null;
    // Supplies the account list the design-97 pool editors select over. Null-safe: with no
    // provider the selects render empty and a stored key still shows as "(not found)"
    // rather than being silently re-saved as a different account.
    this.accountsProvider = null;
    /** @type {function()|null} */
    this.onNew = null;
    /** @type {function()|null} */
    this.onNewBlank = null;
    /** @type {function(string)|null} */
    this.onDelete = null;
    /** @type {function()|null} */
    this.onResetDefaults = null;


    /** @type {function(string)|null} */
    this.onNameChange = null;
    /** @type {function(Date)|null} */
    this.onStartChange = null;
    /** @type {function(Date)|null} */
    this.onEndChange = null;
    /** @type {function({})|null} */
    this.onAddParameter = null;
    /** @type {function({scenario} */
    this.onSave   = null;
    /** @type {function()|null} */
    this.onDownloadJson = null;
    /** @type {function(file)|null} */
    this.onUploadJson = null;
    /** @type {function()|null} */
    this.onDownloadCsv = null;
    /** @type {function(file)|null} */
    this.onUploadCsv = null;

    // Parameters list: live filter substring + per-group expand state.
    // Mirrors StatePanelView's filter/foldable-section behaviour. Groups are
    // collapsed by default; absence from _expandedGroups means collapsed.
    this._paramFilter       = '';
    // Matching and group folding are shared with the State panel (text-filter.js).
    this._groupFold         = new FilteredFoldState();
    this._expandedGroups    = this._groupFold.expanded;   // the unfiltered set
    // Which param fields the filter searches. Defaults to description only.
    this._paramFilterFields = new Set(['description']);
    this._activeScenario    = null;

    this._bound = false;
    // Bind immediately when DOM elements already exist (test environment).
    // In production the ScenarioPlugin hasn't mounted yet, so bind() must be
    // called explicitly from WorkbenchApp.initView() after the shell mounts.
    if (this._el('scenarioSelect')) {
      this._init();
      this._bound = true;
    }
  }

  // ─── DOM wiring ───────────────────────────────────────────────────────────

  /**
   * Attach event listeners to the ScenarioPlugin DOM.
   * Must be called after ScenarioPlugin has mounted (elements exist in DOM).
   * Safe to call multiple times — wires only once.
   */
  /**
   * The runtime-owned hosts this view's markup lives in (Scenario and Parameters panels).
   * While a tab is closed its host is detached from the document, so every lookup goes
   * through `_el()`. Call before `bind()`. Unit tests skip it and use the document.
   *
   * @param {HTMLElement[]} hosts
   */
  setHosts(hosts = []) {
    this._hosts = hosts.filter(Boolean);
  }

  /** An element of this view: inside one of its hosts, else the document. */
  _el(id) {
    for (const h of this._hosts ?? []) {
      const el = h.querySelector(`#${id}`);
      if (el) return el;
    }
    return document.getElementById(id);
  }

  bind() {
    if (this._bound) return;
    this._bound = true;
    this._init();
  }

  _init() {
    this._el('scenarioSelect')?.addEventListener('change', (e) => {
      if(this.onOpen) this.onOpen(e.target.value || '')
    });

    this._el('loadScenarioBtn')?.addEventListener('click', () => {
      if(this.onRebuild) this.onRebuild();
    });

    this._el('newScenarioBtn')?.addEventListener('click', () => {
      if(this.onNew) this.onNew();
    });

    this._el('newBlankScenarioBtn')?.addEventListener('click', () => {
      if(this.onNewBlank) this.onNewBlank();
    });

    this._el('deleteScenarioBtn')?.addEventListener('click', () => {
      if(this.onDelete) this.onDelete();
    });

    this._el('resetDefaultsBtn')?.addEventListener('click', () => {
      if(this.onResetDefaults) this.onResetDefaults();
    });

    this._el('scenarioName')?.addEventListener('input', (e) => {
      if(this.onNameChange) this.onNameChange(e.target.value);
    });

    this._el('simStartInput')?.addEventListener('change', (e) => {
      if(this.onStartChange) this.onStartChange(e.target.value);
    });

    this._el('simEndInput')?.addEventListener('change', (e) => {
      if(this.onEndChange) this.onEndChange(e.target.value);
    });

    this._el('paramsFilter')?.addEventListener('input', (e) => {
      this._paramFilter = normalizeFilter(e.target.value);
      if (this._activeScenario) this._renderParamsList(this._activeScenario);
    });

    this._buildFilterFieldSelect(this._el('paramsFilterFields'));

    // The recorded-run guard re-checks after ANY edit in the list. Delegated from the document,
    // not bound to #paramsList: the Parameters panel mounts on its own schedule, and the
    // structured editors change values from inputs, selects and row buttons alike. Deferred a
    // tick so the editor's own handler has written `param.value` before the check reads it.
    const recheck = (e) => {
      if (!e.target?.closest?.('#paramsList')) return;
      setTimeout(() => { if (this._activeScenario) this._refreshRunGuard(this._activeScenario); }, 0);
    };
    for (const type of ['input', 'change', 'click']) document.addEventListener(type, recheck);

    this._el('addParamBtn')?.addEventListener('click', () => {
      if(this.onAddParameter) this.onAddParameter({ name: '', type: 'Number', value: 0 });
    });

    this._el('saveScenarioBtn')?.addEventListener('click', () => {
      if(this.onSave) this.onSave();
    });

    this._el('downloadJsonBtn')?.addEventListener('click', () => {
      if(this.onDownloadJson) this.onDownloadJson();
    });

    this._el('uploadJsonFileInput')?.addEventListener('change', async (e) => {
      if(this.onUploadJson) {
        const file = e.target.files[0];
        if (!file) return;
        try {
          this.onUploadJson(file);
        } catch (err) {
          alert('Failed to parse JSON file: ' + err.message);
        }
        e.target.value = '';
      }
    });

    this._el('downloadCsvBtn')?.addEventListener('click', () => {
      if(this.onDownloadCsv) this.onDownloadCsv();
    });

    this._el('uploadCsvFileInput')?.addEventListener('change', async (e) => {
      if(this.onUploadCsv) {
        const file = e.target.files[0];
        if (!file) return;
        try {
          await this.onUploadCsv(file);
        } catch (err) {
          alert('Failed to import CSV: ' + err.message);
        }
        e.target.value = '';
      }
    });
  }

  updateSelectOption(name) {
    const sel = this._el('scenarioSelect');
    if (sel?.selectedIndex >= 0) sel.options[sel.selectedIndex].textContent = name || 'Unnamed';
  }

  _refreshScenarioSelect(scenarios, active) {
    const sel = this._el('scenarioSelect');
    if (!sel) return;
    sel.innerHTML = '';

    // ── Pre-built scenarios optgroup ─────────────────────────────────────────
    const prebuiltScenarios = scenarios.filter(s => s.prebuilt === true);
    if (prebuiltScenarios.length > 0) {
      const group = document.createElement('optgroup');
      group.label = 'Pre-built Scenarios';
      for (const pb of prebuiltScenarios) {
        const opt = document.createElement('option');
        opt.value       = pb.id;
        opt.textContent = pb.name;
        group.appendChild(opt);
      }
      sel.appendChild(group);
    }

    // ── User-saved scenarios optgroup ────────────────────────────────────────
    const userScenarios = scenarios.filter(s => s.prebuilt === false);
    if (userScenarios.length > 0) {
      const group = document.createElement('optgroup');
      group.label = 'Saved Scenarios';
      userScenarios.forEach((s, i) => {
        const opt = document.createElement('option');
        opt.value       = s.id;
        opt.textContent = s.name || `Scenario ${i + 1}`;
        group.appendChild(opt);
      });
      sel.appendChild(group);
    }

    if(active) {
      sel.value = active.id;
      this._populateScenarioForm(active);
    }
  }

  _populateScenarioForm(scenario) {
    const set = (id, val) => { const el = this._el(id); if (el) el.value = val; };

    // Registry / cfg invariant (Design 15): simStart/simEnd are full ISO strings.
    // <input type="date"> only accepts YYYY-MM-DD, so slice the first 10 chars.
    const toInputDate = (val, fallback) => {
      if (!val) return fallback;
      const iso = val instanceof Date ? val.toISOString() : String(val);
      return iso.slice(0, 10);
    };
    const simStart = toInputDate(scenario?.simStart, '2026-01-01');
    const simEnd   = toInputDate(scenario?.simEnd,   '2041-01-01');

    set('scenarioName',  scenario?.name ?? scenario?.label ?? '');
    set('simStartInput', simStart);
    set('simEndInput',   simEnd);

    const addBtn = this._el('addParamBtn');
    if (addBtn) addBtn.disabled = !!scenario?.prebuilt;

    this._renderParamsList(scenario);
  }

  /**
   * Reveal a param: clear the filter, expand its group, re-render, then scroll
   * the row into view and briefly highlight it. Backs an editor's 🔗 click-through
   * (design/32).
   */
  revealParam(param, scenario) {
    if (!param) return;
    this._paramFilter = '';
    const filterInput = this._el('paramsFilter');
    if (filterInput) filterInput.value = '';
    if (param.group) this._expandedGroups.add(param.group);
    this._renderParamsList(scenario);

    const row = this._el('paramsList')?.querySelector(`.param-row[data-param-name="${CSS.escape(param.name)}"]`);
    if (row) {
      row.scrollIntoView({ block: 'center' });
      row.classList.add('param-row--revealed');
      setTimeout(() => row.classList.remove('param-row--revealed'), 1500);
    }
  }

  _renderParamsList(scenario) {
    const container = this._el('paramsList');
    if (!container) return;
    container.innerHTML = '';
    this._advisoryEls = new Map();
    this._inertEls = new Map();
    this._activeScenario = scenario;
    this._refreshRunGuard(scenario);
    if (!scenario?.params?.length) return;

    // Sort by group in place. Array.sort mutates, so the indices captured below
    // stay valid for splice-on-delete.
    scenario.params.sort((a, b) => (a.group ?? '').localeCompare(b.group ?? ''));

    const filter = this._paramFilter;

    // Conditional visibility (visibleWhen): a param can declare it should only
    // show when another param's value satisfies a predicate (e.g. a strategy
    // config knob is shown only when its strategy is selected). Pure UI — the
    // compiler still receives every param. valueByName resolves the controlling
    // param's current value; controllerNames are the params others depend on, so
    // a change to one re-renders the list to reveal/hide dependents.
    const valueByName = new Map(scenario.params.map(p => [p.name, p.value]));
    // Controllers are params others depend on, so a change re-renders the list.
    // Two dependency kinds: visibleWhen (reveal/hide) and dynamicOptionsFrom (an
    // Enum whose selectable options are extended by a sibling list param).
    this._controllerNames = new Set([
      ...scenario.params.flatMap(p => visibleWhenControllers(p)),
      ...scenario.params.map(p => p.dynamicOptionsFrom).filter(Boolean),
    ]);
    // inertWhen (#767) needs no re-render: the row stays, and `_refreshInert` re-marks it in
    // place, so an edit inside a list editor (the Roth schedule) keeps its focus.
    this._inertControllers = new Set(scenario.params.flatMap(p => inertWhenControllers(p)));

    // Group visible params (preserving original index for delete) by group label.
    const groups = new Map();   // group label → [{ param, index }]
    scenario.params.forEach((param, index) => {
      if (param.hidden) return;
      if (!this._paramVisible(param, valueByName)) return;
      if (filter && !this._paramMatchesFilter(param, filter)) return;
      const key = param.group || '';
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push({ param, index });
    });

    for (const [group, entries] of groups) {
      // Ungrouped params render directly with no (collapsible) header.
      if (!group) {
        entries.forEach(({ param, index }) =>
          container.appendChild(this._buildParamRow(param, index, scenario)));
        continue;
      }

      // Collapsed by default; a filter opens its matches, and a group the user folds
      // under that filter stays folded until the filter changes.
      const expanded = this._groupFold.isExpanded(group, filter);
      container.appendChild(this._buildGroupHeader(group, expanded, scenario));
      if (!expanded) continue;

      if (group === LIQUIDITY_POOLS_GROUP) {
        this._renderLiquidityGroup(container, entries, scenario);
        continue;
      }
      entries.forEach(({ param, index }) =>
        container.appendChild(this._buildParamRow(param, index, scenario)));
    }
  }

  /**
   * Design 114 §7.1 (S4) — the Liquidity Pools group in a FIXED order: the two switches on one
   * line, the Structure (base graph and shapes, as one tabbed editor), the schedule, the target
   * schedule; then a note about the two neighbours that share the word "pool" and are not these.
   *
   * `liquidityShapes` has no row of its own: its tabs are drawn by the `liquidityGraph` row. A
   * filter that matches only the shapes still draws the Structure, via the graph's row.
   */
  _renderLiquidityGroup(container, entries, scenario) {
    const byName = new Map(entries.map(e => [e.param.name, e]));
    if (byName.has('liquidityShapes') && !byName.has('liquidityGraph')) {
      const index = scenario.params.findIndex(p => p.name === 'liquidityGraph');
      if (index >= 0) byName.set('liquidityGraph', { param: scenario.params[index], index });
    }
    if (byName.has('liquidityGraph')) byName.delete('liquidityShapes');

    const row = (name) => {
      const e = byName.get(name);
      byName.delete(name);
      return e ? this._buildParamRow(e.param, e.index, scenario) : null;
    };
    const switches = ['liquidityGraphEnabled', 'poolFlowsEnabled'].map(row).filter(Boolean);
    if (switches.length) {
      const pair = document.createElement('div');
      pair.className = 'param-row-pair';
      switches.forEach(r => pair.appendChild(r));
      container.appendChild(pair);
    }
    for (const name of LIQUIDITY_GROUP_ORDER) {
      const r = row(name);
      if (r) container.appendChild(r);
    }
    // Anything else in the group, in list order — nothing is dropped by the arrangement.
    for (const e of byName.values()) container.appendChild(this._buildParamRow(e.param, e.index, scenario));

    // The two neighbours, explained where the confusion happens rather than moved.
    const sizing = scenario.params.filter(p => p.name === 'poolCashYears' || p.name === 'poolBondYears');
    if (sizing.length) {
      const note = document.createElement('div');
      note.className = 'param-group-note';
      note.dataset.id = 'pool-sizing-note';
      note.append('Cash Pool and Bond Pool (years of spend), under ' + (sizing[0].group ?? 'another group')
        + ', size the allocation MIX — they are not these pools. ');
      const link = document.createElement('button');
      link.type = 'button';
      link.className = 'param-link-btn';
      link.textContent = 'Show them';
      link.addEventListener('click', () => this.revealParam(sizing[0], scenario));
      note.appendChild(link);
      container.appendChild(note);
    }
  }

  /**
   * Evaluate a param's `visibleWhen` condition against the current param values
   * (shared evaluator — same DSL as the MC/Opt variable lists).
   * @param {object} param  the param being tested
   * @param {Map<string,*>} valueByName  name → current value for every param
   */
  _paramVisible(param, valueByName) {
    return isParamVisible(param, (name) => valueByName.get(name));
  }

  /**
   * Re-render the params list when a param that others' visibility depends on
   * changes — so dependent rows appear/disappear live. No-op for params nothing
   * depends on, keeping ordinary edits cheap.
   */
  /**
   * Design 81 D11, at edit time — the same verdict `assertRunIsPlayable` reaches at compile.
   *
   * A recorded run that decided a lever whose mechanic an edit then disables (a POOL_TARGET
   * run, and Liquidity Pools Enabled switched off) REFUSES to compile: playing it would drop
   * those decisions and run a different plan. Found only at the next Rebuild or reload, that
   * lands on the load-error page, far from the edit that caused it. So the panel says so the
   * moment the edit is made, names the lever, and offers the switch built for it
   * (`mpcRunEnabled: false`, which keeps the run and its selection).
   */
  _refreshRunGuard(scenario) {
    const box = this._el('paramsRunGuard');
    if (!box) return;
    box.innerHTML = '';
    const bag = Object.fromEntries((scenario?.params ?? []).map(p => [p.name, p.value]));
    // Pre-checked here because the resolver WARNS on a selection naming no bag entry, and this
    // runs on every keystroke; that case runs the base plan and has nothing to guard anyway.
    const selected = bag.mpcRunEnabled !== false && bag.mpcRuns?.[bag.mpcActiveRun];
    const { run, disabled } = selected ? collectRunPlayability(bag) : { run: null, disabled: [] };
    box.hidden = !disabled.length;
    if (!disabled.length) return;

    const head = document.createElement('div');
    head.className = 'param-run-guard-head';
    head.textContent = `Recorded MPC run '${run.runId}' can no longer play — this scenario will `
      + 'refuse to load until the mechanic is re-enabled or the run is turned off.';
    const list = document.createElement('ul');
    for (const { lever, requirement } of disabled) {
      const li = document.createElement('li');
      li.textContent = `${lever} — ${requirement}`;
      list.appendChild(li);
    }
    const off = document.createElement('button');
    off.type = 'button';
    off.className = 'btn btn-sm';
    off.dataset.id = 'run-guard-off';
    off.textContent = 'Turn off the recorded run';
    off.title = 'Set MPC Run Enabled to false. The run and its selection are kept.';
    off.addEventListener('click', () => {
      const param = scenario.params.find(p => p.name === 'mpcRunEnabled');
      if (param) param.value = false;
      else scenario.params.push({ name: 'mpcRunEnabled', label: 'MPC Run Enabled',
                                  type: 'Boolean', group: 'MPC Runs', value: false });
      this._renderParamsList(scenario);
    });
    box.append(head, list, off);
  }

  /** A pool graph with pools, not switched off — the state in which it compiles the spend order. */
  _poolGraphIsLive(scenario) {
    const val = (n) => scenario.params.find(x => x.name === n)?.value;
    return val('liquidityGraphEnabled') !== false && (val('liquidityGraph')?.pools?.length ?? 0) > 0;
  }

  /** `drawdownSequence` while a pool graph is live: a statement, and a Clear when it is authored. */
  _buildSupersededSequence(param, scenario) {
    const box = document.createElement('div');
    box.className = 'param-group-note';
    box.dataset.id = 'sequence-superseded';
    box.append('Superseded — the Liquidity Pools graph compiles the spend order. ');
    const authored = Array.isArray(param.value) && param.value.length > 0;
    if (authored) {
      box.append('A sequence is still authored here, and authoring both refuses the plan at load. ');
      const clear = document.createElement('button');
      clear.type = 'button';
      clear.className = 'param-link-btn';
      clear.dataset.id = 'sequence-clear';
      clear.textContent = 'Clear it';
      clear.addEventListener('click', () => { param.value = null; this._renderParamsList(scenario); });
      box.appendChild(clear);
    } else {
      box.append('Switch Liquidity Pools Enabled off to author one by hand.');
    }
    return box;
  }

  /** The live accounts, for the pool editors' account selects. `[]` when unavailable. */
  _accounts() {
    return (typeof this.accountsProvider === 'function' ? this.accountsProvider() : null) ?? [];
  }

  /**
   * #767 — mark every rendered row whose `inertWhen` holds: dimmed, with `inertReason` said
   * under it and on hover. The input stays editable, because the value is read again once
   * the condition stops holding (an OVERLAY switch, an emptied schedule).
   */
  _refreshInert(scenario) {
    if (!this._inertEls?.size) return;
    const valueByName = new Map(scenario.params.map(p => [p.name, p.value]));
    for (const { row, note, param } of this._inertEls.values()) {
      const inert = isParamInert(param, (n) => valueByName.get(n));
      row.classList.toggle('param-row--inert', inert);
      note.hidden = !inert;
      note.textContent = inert ? (param.inertReason ?? 'Not read with the current settings.') : '';
      row.title = inert ? note.textContent : '';
    }
  }

  _maybeRerenderForController(param, scenario) {
    if (this._controllerNames?.has(param.name)) this._renderParamsList(scenario);
  }

  /**
   * Every typed word must appear in one of the param fields the user opted into via the
   * filter-field multi-select (defaults to description only). Same rule as the State
   * panel (text-filter.js).
   */
  _paramMatchesFilter(param, filter) {
    const fields = this._paramFilterFields;
    const parts = [];
    if (fields.has('label'))       parts.push(param.label ?? '');
    if (fields.has('name'))        parts.push(param.name ?? '');
    if (fields.has('group'))       parts.push(param.group ?? '');
    if (fields.has('description')) parts.push(param.description ?? '');
    return matchesFilter(filter, ...parts);
  }

  /** Build a clickable, collapsible group header (caret + label). */
  _buildGroupHeader(group, expanded, scenario) {
    const header = document.createElement('div');
    header.className = 'param-group-header';
    if (!expanded) header.classList.add('param-group-header--collapsed');

    const caret = document.createElement('span');
    caret.className = 'param-group-caret';
    caret.textContent = expanded ? '▼' : '▶';

    const label = document.createElement('span');
    label.textContent = group;

    header.append(caret, label);

    // `stopPropagation`, because the header's own click toggles the fold: without it,
    // asking for help on a group would also collapse the group you asked about.
    if (typeof this.onOpenHelp === 'function') {
      const helpBtn = document.createElement('button');
      helpBtn.type = 'button';
      helpBtn.className = 'param-help-btn param-help-btn--group';
      helpBtn.textContent = '?';
      helpBtn.title = `Help: ${group}`;
      helpBtn.addEventListener('click', (e) => {
        e.preventDefault();
        e.stopPropagation();
        this.onOpenHelp({ group });
      });
      header.appendChild(helpBtn);
    }

    header.addEventListener('click', () => {
      this._groupFold.toggle(group, this._paramFilter);
      this._renderParamsList(scenario);
    });
    return header;
  }

  /**
   * Build the filter-field multi-select dropdown — a toggle button plus a popup
   * of checkboxes controlling which param fields _paramMatchesFilter searches.
   * Self-contained (no BaseComponent) to match this view's plain-DOM style.
   */
  _buildFilterFieldSelect(container) {
    if (!container) return;
    container.innerHTML = '';

    const FIELDS = [
      { key: 'label',       label: 'Label' },
      { key: 'name',        label: 'Name' },
      { key: 'group',       label: 'Group' },
      { key: 'description', label: 'Description' },
    ];

    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'param-filter-fields-btn';
    btn.title = 'Choose which fields the filter searches';

    const menu = document.createElement('div');
    menu.className = 'param-filter-fields-menu';
    menu.style.display = 'none';

    const syncBtnLabel = () => {
      const sel = FIELDS.filter(f => this._paramFilterFields.has(f.key)).map(f => f.label);
      btn.textContent = (sel.length === 0 ? 'Search: none'
        : sel.length === FIELDS.length ? 'Search: all'
        : `Search: ${sel.join(', ')}`) + ' ▾';
    };

    FIELDS.forEach(({ key, label }) => {
      const row = document.createElement('label');
      row.className = 'param-filter-fields-option';

      const cb = document.createElement('input');
      cb.type = 'checkbox';
      cb.checked = this._paramFilterFields.has(key);
      cb.addEventListener('change', () => {
        if (cb.checked) this._paramFilterFields.add(key);
        else this._paramFilterFields.delete(key);
        syncBtnLabel();
        if (this._activeScenario) this._renderParamsList(this._activeScenario);
      });

      row.append(cb, document.createTextNode(label));
      menu.appendChild(row);
    });

    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      menu.style.display = menu.style.display === 'none' ? '' : 'none';
    });
    // Close when clicking outside the dropdown.
    document.addEventListener('click', (e) => {
      if (!container.contains(e.target)) menu.style.display = 'none';
    });

    syncBtnLabel();
    container.append(btn, menu);
  }

  /** Build a single param row (label/value/type/delete). Returns the row element. */
  _buildParamRow(param, i, scenario) {
      // ── Resolve linked-node label/state (account or person) ───────────────
      // For params with a `node` declaration, derive the displayed label from
      // the live account/person so that renaming an account in the
      // Configuration list updates the params panel automatically.
      let linkedInfo = null;
      if (param.node && typeof this.nodeLookup === 'function') {
        linkedInfo = this.nodeLookup(param.node);
      }
      const linkedFound = !linkedInfo ? null : (linkedInfo.found !== false);
      const fallbackLabel = param.label ?? param.name;
      const displayLabel = (linkedInfo && linkedFound)
        ? `${linkedInfo.name} — ${this._humanizeField(param.node.field)}`
        : (linkedInfo && linkedFound === false)
          ? `(unlinked) ${fallbackLabel}`
          : fallbackLabel;

      const row = document.createElement('div');
      row.className = 'param-row';
      row.dataset.paramName = param.name; // for revealParam() click-through (design/32)
      if (linkedFound === false) row.classList.add('param-row--unlinked');

      // ── node-field: label + value input ───────────────────────────────────
      const field = document.createElement('div');
      field.className = 'node-field param-field';

      const labelEl = document.createElement('label');
      labelEl.textContent = displayLabel;
      // Tooltip: prefer the schema description (richest), then the key name,
      // so hovering surfaces the toolset's authoritative documentation.
      const tooltip = param.description || (param.label ? param.name : '');
      if (tooltip) labelEl.title = tooltip;

      // The `?` opens the WHOLE description in the Help panel. The `title` above stays as
      // the hover shortcut: it is right for the short ones, and the reason this button
      // exists is that it is wrong for the 134 descriptions over 200 characters, which a
      // native tooltip truncates (design 108 §2).
      if (typeof this.onOpenHelp === 'function' && param.label) {
        const helpBtn = document.createElement('button');
        helpBtn.type = 'button';
        helpBtn.className = 'param-help-btn';
        helpBtn.textContent = '?';
        helpBtn.title = `Help: ${param.label}`;
        helpBtn.addEventListener('click', (e) => {
          e.preventDefault();
          this.onOpenHelp({ param: param.name });
        });
        labelEl.appendChild(helpBtn);
      }

      // Click-through to open the linked account/person editor. Only shown
      // when a node was resolved and the presenter wired a handler.
      if (param.node && linkedFound && typeof this.onOpenLinkedNode === 'function') {
        const linkBtn = document.createElement('button');
        linkBtn.type = 'button';
        linkBtn.className = 'param-link-btn';
        linkBtn.textContent = '↗';
        linkBtn.title = `Open ${linkedInfo.name}`;
        linkBtn.addEventListener('click', (e) => {
          e.preventDefault();
          this.onOpenLinkedNode(param.node);
        });
        labelEl.appendChild(linkBtn);
      }

      field.appendChild(labelEl);

      // For user-defined params (no label), also provide an editable name input above the value
      if (!param.label) {
        const nameInput = document.createElement('input');
        nameInput.placeholder = 'key';
        nameInput.value = param.name;
        nameInput.addEventListener('input', () => {
          param.name = nameInput.value;
          labelEl.textContent = nameInput.value;
        });
        field.appendChild(nameInput);
      }

      // ── Value input — type-appropriate control ────────────────────────────
      let valueInput;
      if (param.type === 'Boolean') {
        valueInput = document.createElement('select');
        ['true', 'false'].forEach(v => {
          const opt = document.createElement('option');
          opt.value = v; opt.textContent = v;
          valueInput.appendChild(opt);
        });
        valueInput.value = String(param.value ?? 'false');
        valueInput.addEventListener('change', () => {
          param.value = valueInput.value === 'true';
          this._maybeRerenderForController(param, scenario);
        });
      } else if (param.type === 'Date' && param.dateAnchor) {
        valueInput = _buildAnchoredDateEditor(param);
      } else if (param.type === 'Date') {
        valueInput = document.createElement('input');
        valueInput.type = 'date';
        const iso = param.value instanceof Date
          ? param.value.toISOString().slice(0, 10)
          : String(param.value ?? '').slice(0, 10);
        valueInput.value = iso;
        valueInput.addEventListener('change', () => { param.value = valueInput.value; });
      } else if (param.type === 'ShockList') {
        valueInput = _buildShockListEditor(param);
      } else if (param.type === 'AgeBandList') {
        valueInput = _buildAgeBandListEditor(param);
      } else if (param.type === 'ExpenseBandList') {
        valueInput = _buildExpenseBandListEditor(param);
      } else if (param.type === 'RothScheduleList') {
        valueInput = _buildRothScheduleListEditor(param);
      } else if (param.type === 'PrimeScheduleList') {
        valueInput = _buildPrimeScheduleListEditor(param);
      } else if (param.type === 'EarlyWithdrawalScheduleList') {
        valueInput = _buildEarlyWithdrawalScheduleListEditor(param);
      } else if (param.type === 'ExpenseEventList') {
        valueInput = _buildExpenseEventListEditor(param, this.personsProvider);
      } else if (param.type === 'MixList') {
        valueInput = buildMixListEditor(param);
      } else if (param.type === 'AllocationGlidepath') {
        valueInput = buildAllocationGlidepathEditor(param);
      } else if (param.type === 'AllocationRegimeTargets') {
        valueInput = buildAllocationRegimeTargetsEditor(param);
      } else if (param.type === 'LocationPolicy') {
        valueInput = buildLocationPolicyEditor(param);
      } else if (param.type === 'ClassRestrictions') {
        // Design 115. Accounts and people are read LIVE: the US-citizen advisory names who
        // owns which super, and either can change without this editor being rebuilt.
        valueInput = buildClassRestrictionsEditor(param, () => this._accounts(),
          () => (typeof this.personsProvider === 'function' ? this.personsProvider() : null) ?? []);
      } else if (param.type === 'YieldCurveShape') {
        valueInput = buildYieldCurveShapeEditor(param);
      } else if (param.type === 'YieldCurveSchedule') {
        valueInput = buildYieldCurveScheduleEditor(param);
      } else if (param.type === 'RateKeyMap') {
        valueInput = buildRateKeyMapEditor(param);
      } else if (param.type === 'DrawdownSequence' && this._poolGraphIsLive(scenario)) {
        // Design 114 §7.1 — with a live pool graph this is the SECOND authority on the spend
        // order, and authoring both refuses the plan at load. Say so instead of offering an input.
        valueInput = this._buildSupersededSequence(param, scenario);
      } else if (param.type === 'DrawdownSequence') {
        valueInput = buildDrawdownSequenceEditor(param, this._accounts());
      } else if (param.type === 'LiquidityGraph' || param.type === 'LiquidityShapes') {
        // Design 110 §10.5 / CTRL-15. The two master switches are SIBLING params, and the
        // readouts under the graph tables have to name which of them is in force: a compiled
        // spend order rendered under `liquidityGraphEnabled: false` describes an order the
        // run will not use, and hiding the readout instead would make the switch a way to
        // stop seeing the graph you are editing (validation already refuses to do that).
        //
        // Read LIVE off `scenario.params`, for the reason the schedule editor reads its shape
        // ids live below: a switch toggled without a full re-render would otherwise leave the
        // line stating the state the graph was in when the editor was built.
        const graphFlags = () => ({
          liquidityGraphEnabled: scenario.params.find(x => x.name === 'liquidityGraphEnabled')?.value,
          poolFlowsEnabled:      scenario.params.find(x => x.name === 'poolFlowsEnabled')?.value,
          // §4.3's advisories. They are about the SHAPES and the SCHEDULE, which are sibling
          // params this editor cannot see, so they arrive from the one authority that reads
          // the whole bag (`collectAuthoredGraphProblems`) rather than being re-derived here.
          problems: typeof this.graphProblemsProvider === 'function'
            ? this.graphProblemsProvider() : [],
        });
        // Design 114 §7.1 — the graph's row is the group's ONE Structure editor: the base graph
        // as its first tab, the named shapes after it. The shapes param keeps its own value.
        const shapesParam = scenario.params.find(x => x.name === 'liquidityShapes');   // shapes: raw-ok (the param the editor writes)
        valueInput = param.type === 'LiquidityGraph'
          ? (shapesParam
            ? buildLiquidityShapesEditor(shapesParam, this._accounts(), graphFlags, {
                baseParam: param,
                schedule:  () => scenario.params.find(x => x.name === 'liquidityGraphSchedule')?.value,
              })
            : buildLiquidityGraphEditor(param, this._accounts(), graphFlags))
          : buildLiquidityShapesEditor(param, this._accounts(), graphFlags, {
              // Design 114 — a shape can inherit from the base graph, and each tab names the
              // years the schedule selects it. Both are sibling params, read live.
              baseGraph: () => scenario.params.find(x => x.name === 'liquidityGraph')?.value,
              schedule:  () => scenario.params.find(x => x.name === 'liquidityGraphSchedule')?.value,
            });
      } else if (param.type === 'LiquidityGraphSchedule') {
        // The shape ids are read LIVE off the sibling param rather than captured, so a shape
        // added or renamed without a full re-render still offers the right options here.
        valueInput = buildLiquidityGraphScheduleEditor(param, () => {
          const src = scenario.params.find(x => x.name === 'liquidityShapes')?.value;   // shapes: raw-ok (ids only)
          return isPlainObject_(src) ? Object.keys(src) : [];
        }, () => scenario?.simEnd ?? null);   // design 123: the last row's tail names the plan end
      } else if (param.type === 'LiquidityTargetSchedule') {
        // Design 112. The graphs are read LIVE, like the shape ids above: the pool options and
        // the derived size column describe the pools as they are now, not when this was built.
        valueInput = buildLiquidityTargetScheduleEditor(param, () => ({
          liquidityGraph:  scenario.params.find(x => x.name === 'liquidityGraph')?.value,
          liquidityShapes: scenario.params.find(x => x.name === 'liquidityShapes')?.value,   // shapes: raw-ok (bag; editor expands)
        }), () => scenario?.simEnd ?? null);
      } else if (param.type === 'MpcRuns') {
        // Design 81 §8 / 5b. The two params are siblings and each has to see the other: the
        // editor renames or deletes a run, and the select above has to stop offering it (or
        // start saying "(not found)" when it was the one selected) without a full re-render.
        valueInput = buildMpcRunsEditor(param, () => {
          const sel = scenario.params.find(x => x.name === 'mpcActiveRun');
          (sel && _mpcRunSelectEditors.get(sel))?.refresh?.();
        });
      } else if (param.type === 'MpcRunSelect') {
        // Read the bag LIVE off the sibling param for the same reason the liquidity schedule
        // editor reads its shape ids live: a run added or renamed without a full re-render
        // must still be offered here.
        valueInput = buildMpcRunSelect(param, () =>
          scenario.params.find(x => x.name === 'mpcRuns')?.value);
        _mpcRunSelectEditors.set(param, valueInput);
      } else if (param.type === 'DrawdownStrategyList') {
        valueInput = _buildDrawdownStrategyListEditor(
          param, () => this._maybeRerenderForController(param, scenario),
          scenario.params);
      } else if (param.type === 'Enum') {
        valueInput = document.createElement('select');
        // Static schema options plus any names contributed by a sibling list
        // param named in `dynamicOptionsFrom` (e.g. custom drawdown strategies).
        let enumOptions = param.options ?? [];
        if (param.dynamicOptionsFrom) {
          const src = scenario.params.find(p => p.name === param.dynamicOptionsFrom);
          const extra = Array.isArray(src?.value)
            ? src.value.map(s => s?.name).filter(Boolean) : [];
          enumOptions = [...enumOptions, ...extra];
        }
        enumOptions.forEach(opt => {
          const el = document.createElement('option');
          // `optionLabels` maps a stored id to what the dropdown shows (design 102 §3),
          // so an id can be renamed for the reader without breaking a saved scenario.
          el.value = opt; el.textContent = param.optionLabels?.[opt] ?? opt;
          valueInput.appendChild(el);
        });
        valueInput.value = param.value ?? (param.options?.[0] ?? '');
        valueInput.addEventListener('change', () => {
          param.value = valueInput.value;
          this._maybeRerenderForController(param, scenario);
        });
      } else if (param.type === 'EnumMulti') {
        valueInput = _buildEnumMultiEditor(
          param, () => this._maybeRerenderForController(param, scenario), scenario);
      } else if (param.type === 'Money') {
        // Numeric value + inline native-currency selector (design 10 §Phase 5).
        // The value stays numeric (the compiler reads it as-is); the chosen
        // currency rides on param.currency and is stamped at load time.
        valueInput = document.createElement('div');
        valueInput.className = 'param-money';

        const num = document.createElement('input');
        num.placeholder = 'value';
        // Thousands separators shown, a plain number read back (#332).
        enhanceMoneyInput(num, { currency: param.unitCurrency ?? param.currency ?? param.defaultCurrency ?? 'USD' });
        num.value = param.value ?? '';
        num.addEventListener('input', () => {
          const raw = num.value;
          param.value = raw.trim() === '' ? null : parseFloat(raw);
        });

        valueInput.appendChild(num);
        if (param.unitCurrency) {
          // #820 — the loader stamped the units the sim really uses (Monthly Expenses: the
          // expense handler's currency). A selector here would change nothing, so say it.
          const unit = document.createElement('span');
          unit.className = 'param-money-unit';
          unit.dataset.id = `unit-${param.name}`;
          unit.textContent = param.unitCurrency;
          if (param.unitNote) unit.title = param.unitNote;
          valueInput.appendChild(unit);
        } else {
          const cur = document.createElement('select');
          ['USD', 'AUD'].forEach(c => {
            const o = document.createElement('option');
            o.value = c; o.textContent = c;
            cur.appendChild(o);
          });
          cur.value = param.currency ?? param.defaultCurrency ?? 'USD';
          cur.addEventListener('change', () => { param.currency = cur.value; });
          valueInput.appendChild(cur);
        }
      } else if (param.type === 'Object') {
        // Structured params (maps / tables) carry a real object|array value — a plain
        // text input would store a String and corrupt them. Render a JSON textarea that
        // parses on input: empty ⇒ null; invalid JSON is flagged and leaves the last
        // valid value untouched so a mid-edit keystroke never clobbers the model.
        valueInput = document.createElement('textarea');
        valueInput.className = 'param-json';
        valueInput.rows = 3;
        valueInput.spellcheck = false;
        valueInput.placeholder = 'JSON — blank = default (see description)';
        valueInput.value = (param.value == null) ? '' : JSON.stringify(param.value);
        valueInput.addEventListener('input', () => {
          const raw = valueInput.value.trim();
          if (raw === '') { param.value = null; valueInput.classList.remove('param-json-invalid'); return; }
          try { param.value = JSON.parse(raw); valueInput.classList.remove('param-json-invalid'); }
          catch { valueInput.classList.add('param-json-invalid'); }   // keep last valid value
        });
      } else {
        valueInput = document.createElement('input');
        valueInput.placeholder = 'value';
        valueInput.value = String(param.value ?? '');
        valueInput.addEventListener('input', () => {
          const raw = valueInput.value;
          param.value = param.type === 'Number'
            ? (raw.trim() === '' ? null : parseFloat(raw))
            : raw;
        });
        // A typed value can reveal or hide a dependent row (Start Year → Start Run): redraw
        // when the field is left, not per keystroke, which would take the focus away.
        valueInput.addEventListener('change', () => this._maybeRerenderForController(param, scenario));
      }
      if (tooltip) valueInput.title = tooltip;
      field.appendChild(valueInput);
      row.appendChild(field);

      // ── Type select (custom params only) ──────────────────────────────────
      // Schema-defined params (those carrying a label) have a fixed, non-editable
      // type, so the type-select is always disabled for them — it just crowds the
      // value field into a narrow first column. Show it only for custom,
      // user-added params, where changing the type is meaningful.
      if (!param.label) {
        const typeSelect = document.createElement('select');
        ['Number', 'String', 'Boolean', 'Date', 'Money'].forEach(t => {
          const opt = document.createElement('option');
          opt.value = t; opt.textContent = t;
          typeSelect.appendChild(opt);
        });
        typeSelect.value = param.type ?? 'Number';
        typeSelect.addEventListener('change', () => {
          param.type = typeSelect.value;
          this._renderParamsList(scenario);
        });
        row.appendChild(typeSelect);
      }

      // ── Delete button (custom params only) ────────────────────────────────
      // Predefined (labeled) params are owned by the schema and regenerate on
      // Rebuild, so deleting them is meaningless — only custom, user-added params
      // get a delete button. This also lets the value field span the full row.
      if (!param.label) {
        const delBtn = document.createElement('button');
        delBtn.className   = 'btn btn-warn btn-sm';
        delBtn.textContent = '✕';
        delBtn.addEventListener('click', () => {
          scenario.params.splice(i, 1);
          this._renderParamsList(scenario);
        });
        row.appendChild(delBtn);
      }

      // ── Inert (#767) — sibling params make the run ignore this one ─────────
      if (param.inertWhen) {
        const note = document.createElement('div');
        note.className = 'param-inert-note';
        note.dataset.id = `inert-${param.name}`;
        note.hidden = true;
        row.appendChild(note);
        this._inertEls.set(param.name, { row, note, param });
        this._refreshInert(scenario);
      }
      if (this._inertControllers?.has(param.name)) {
        // `click` too: a list editor's add and remove buttons change the value with no
        // `change` event.
        const redraw = () => this._refreshInert(scenario);
        row.addEventListener('change', redraw);
        row.addEventListener('click',  redraw);
      }

      // ── Advisory (param-advisories.js) — what the compile would warn, said here ─
      if (hasAdvisory(param.name)) {
        const note = document.createElement('div');
        note.className = 'param-advisory';
        note.dataset.id = `advisory-${param.name}`;
        row.appendChild(note);
        (this._advisoryEls ??= new Map()).set(param.name, note);
        this._refreshAdvisory(param.name, scenario);
      }
      // A committed edit, announced for readers of the live plan that sit in other panels (the
      // Monte Carlo return-paths line, design 133). `change`, not `input`: once per edit.
      row.addEventListener('change', () => document.dispatchEvent(
        new CustomEvent(PARAM_EDITED_EVENT, { detail: { name: param.name } })));
      // Bubbled from whichever control this row built, so every control type is covered.
      if (ADVISORY_INPUTS.has(param.name)) {
        const redraw = () => this._refreshAdvisories(scenario);
        row.addEventListener('input', redraw);
        row.addEventListener('change', redraw);
      }

      return row;
  }

  /** Redraw every advisory row on screen (an input to them changed). */
  _refreshAdvisories(scenario) {
    for (const name of this._advisoryEls?.keys() ?? []) this._refreshAdvisory(name, scenario);
  }

  _refreshAdvisory(name, scenario) {
    const el = this._advisoryEls?.get(name);
    if (!el) return;
    const values = Object.fromEntries((scenario?.params ?? []).map(p => [p.name, p.value]));
    const a = paramAdvisory(name, values, { simStart: scenario?.simStart });
    el.textContent = a?.text ?? '';
    el.hidden = !a;
    el.classList.toggle('param-advisory--refused', !!a?.refused);
  }

  /**
   * Turn a node field name (e.g. `balance`, `monthlyWage`) into a
   * human-readable label. A small overrides map handles fields whose plain
   * camelCase split is misleading; everything else falls back to camelCase splitting.
   * @private
   */
  _humanizeField(field) {
    if (!field) return '';
    const OVERRIDES = {
      minimumBalance: 'Min Balance',
      balance:        'Balance',
    };
    if (OVERRIDES[field]) return OVERRIDES[field];
    return field
      .replace(/([a-z])([A-Z])/g, '$1 $2')
      .replace(/^./, c => c.toUpperCase());
  }

  downloadJson(data) {
    this.downloadFile('fin-sim-scenarios.json', JSON.stringify(data, null, 2), 'application/json');
  }

  /** Trigger a browser download of arbitrary text content. */
  downloadFile(filename, text, mime = 'text/plain') {
    const blob = new Blob([text], { type: mime });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  }

  readUploadedJson(file) {
    return this.readUploadedText(file).then(JSON.parse);
  }

  /** Read an uploaded file as text. */
  readUploadedText(file) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = (e) => resolve(e.target.result);
      reader.onerror = reject;
      reader.readAsText(file);
    });
  }

  /** Surface a CSV import summary ({ applied, skipped, errors } or { error }). */
  reportCsvImport(result) {
    if (!result) return;
    if (result.error) { alert('CSV import failed: ' + result.error); return; }
    const lines = [`Applied ${result.applied} parameter${result.applied === 1 ? '' : 's'}.`];
    if (result.skipped?.length) {
      lines.push(`Skipped ${result.skipped.length} unknown key${result.skipped.length === 1 ? '' : 's'}: ${result.skipped.join(', ')}`);
    }
    if (result.errors?.length) {
      lines.push(`${result.errors.length} error${result.errors.length === 1 ? '' : 's'}:`, ...result.errors);
    }
    lines.push('', 'Click Rebuild Simulation to apply.');
    alert(lines.join('\n'));
  }

  /**
   * Report the authored-mix problems that blocked a Rebuild / Load.
   *
   * The compiler rejects a non-unit mix outright (design 61 §12.2 Q3), and that
   * rejection used to arrive as an exception that emptied the whole page. Here it is
   * a message naming every bad anchor, raised while the editors are still on screen.
   */
  reportInvalidMixes(action, scenarioName, problems = []) {
    const lines = [
      `${action} refused: "${scenarioName ?? 'this scenario'}" has ` +
      `${problems.length} invalid allocation mix${problems.length === 1 ? '' : 'es'}.`,
      '',
      ...problems.map(p => `\u2022 ${p.message}`),
      '',
      'Allocation weights must sum to exactly 1 — they are NOT rescaled for you.',
      'Fix them in the Parameters list (each mix shows a live \u03a3, and a Normalize',
      'button appears next to any that is off), then Rebuild.',
    ];
    alert(lines.join('\n'));
  }

  /**
   * Confirm a save that persists an invalid mix. Returns true to proceed.
   *
   * Refusing outright would strand every other edit in the form, so the save is the
   * user's call — but it is the value that will fail to load next time, so say so.
   */
  confirmSaveInvalidPools(problems = []) {
    const body = [
      `Save anyway? ${problems.length} liquidity-pool value${problems.length === 1 ? '' : 's'} ` +
      `${problems.length === 1 ? 'is' : 'are'} invalid:`,
      '',
      ...problems.map(p => `\u2022 ${p.message}`),
      '',
      'The scenario will save, but it cannot be simulated \u2014 or re-opened \u2014 until',
      'these are fixed.',
    ].join('\n');
    if (typeof window === 'undefined' || typeof window.confirm !== 'function') return true;
    return window.confirm(body);
  }

  /**
   * Refuse a build whose liquidity graph carries a value the compiler rejects.
   *
   * The mix twin above, for design 97's pool sizes. Same reason it exists: the throw
   * happens inside `ScenarioLoader.load()`, which on the NEXT page load runs before any
   * tab renders — so a value saved unchecked here takes the whole workbench down and can
   * only be repaired from the load-error overlay.
   */
  reportInvalidPools(action, scenarioName, problems = []) {
    alert([
      `${action} refused: "${scenarioName ?? 'this scenario'}" has ` +
      `${problems.length} invalid liquidity-pool value${problems.length === 1 ? '' : 's'}.`,
      '',
      ...problems.map(p => `\u2022 ${p.message}`),
      '',
      'Fix them in the Parameters list under liquidityGraph \u2014 each pool\'s Size cell',
      'takes its range from the Target mode beside it (a PERCENT is a FRACTION: 0.05 is 5%).',
    ].join('\n'));
  }

  confirmSaveInvalidMixes(problems = []) {
    const body = [
      `Save anyway? ${problems.length} allocation mix${problems.length === 1 ? '' : 'es'} ` +
      `${problems.length === 1 ? 'does' : 'do'} not sum to 1:`,
      '',
      ...problems.map(p => `\u2022 ${p.message}`),
      '',
      'The scenario will save, but it cannot be simulated until these are fixed.',
    ].join('\n');
    if (typeof window === 'undefined' || typeof window.confirm !== 'function') return true;
    return window.confirm(body);
  }

}

// ─── ShockList editor ─────────────────────────────────────────────────────────

/**
 * Build a self-contained DOM editor for a ShockList parameter.
 *
 * Each entry in `param.value` (an array) is rendered as a row with:
 *   - a preset <select> populated from `param.options`
 *   - a "when" <select>: on a date, or a random arrival in a window (design 126 §3)
 *   - on a date: a date <input type="date"> for startDate
 *   - random in a window: from / to (years from the run's start) and the chance it happens at
 *     all, written to `arrival: { mode: 'WINDOW', fromYears, toYears, probability }`
 *   - random at a rate (§3.8): times per year, an optional from / to, a cap on the count and the
 *     gap between arrivals (blank = the episode's own span), written to
 *     `arrival: { mode: 'RATE', perYear, fromYears, toYears, maxCount, minGapYears }`
 *   - a remove button
 *
 * An "Add Shock" button appends a blank entry `{ preset: 'none', startDate: '' }`.
 * Mutations are written directly onto the param.value array in-place so the
 * scenario picks them up on the next rebuild.
 *
 * @param {object} param  The param descriptor ({ value, options, ... })
 * @returns {HTMLElement}
 */
function _buildShockListEditor(param) {
  const options = Array.isArray(param.options) ? param.options : [];

  const container = document.createElement('div');
  container.className = 'shock-list-editor';

  const render = () => {
    container.innerHTML = '';
    const shocks = Array.isArray(param.value) ? param.value : [];

    shocks.forEach((shock, idx) => {
      const row = document.createElement('div');
      row.className = 'shock-list-row';

      // Preset dropdown
      const presetSel = document.createElement('select');
      presetSel.className = 'shock-preset-select';
      options.forEach(({ value, label }) => {
        const opt = document.createElement('option');
        opt.value = value;
        opt.textContent = label;
        presetSel.appendChild(opt);
      });
      presetSel.value = shock.preset ?? 'none';
      presetSel.addEventListener('change', () => { shock.preset = presetSel.value; });
      row.appendChild(presetSel);

      // When: an authored date, or a random arrival (design 126 §3). Switching keeps the other
      // mode's fields off the entry, so a saved row says exactly one thing about its timing.
      const mode = shock.arrival?.mode === 'WINDOW' || shock.arrival?.mode === 'RATE'
        ? shock.arrival.mode : 'FIXED';
      const whenSel = document.createElement('select');
      whenSel.className = 'shock-when-select';
      for (const [value, label] of [['FIXED', 'On a date'], ['WINDOW', 'Random, in a window'],
        ['RATE', 'Random, at a rate']]) {
        const opt = document.createElement('option');
        opt.value = value;
        opt.textContent = label;
        whenSel.appendChild(opt);
      }
      whenSel.value = mode;
      whenSel.addEventListener('change', () => {
        if (whenSel.value === 'WINDOW') {
          delete shock.startDate;
          shock.arrival = { mode: 'WINDOW', fromYears: 0, toYears: 15, probability: 1 };
        } else if (whenSel.value === 'RATE') {
          delete shock.startDate;
          shock.arrival = { mode: 'RATE', perYear: 0.1 };
        } else {
          delete shock.arrival;
          shock.startDate = '';
        }
        render();
      });
      row.appendChild(whenSel);

      if (mode !== 'FIXED') {
        // Blank is meaningful for RATE's optional fields (no cap, the default gap, the run's
        // end), so clearing one removes it rather than leaving the last value behind.
        const optional = mode === 'RATE' ? new Set(['fromYears', 'toYears', 'maxCount', 'minGapYears']) : new Set();
        const num = (field, label, step, min, max) => {
          const input = document.createElement('input');
          input.type = 'number';
          input.step = step;
          input.min = min;
          if (max != null) input.max = max;
          input.className = `shock-arrival-${field}`;
          input.title = label;
          input.placeholder = label;
          input.value = shock.arrival[field] ?? '';
          input.addEventListener('change', () => {
            const v = Number(input.value);
            if (input.value === '' && optional.has(field)) delete shock.arrival[field];
            else if (input.value !== '' && Number.isFinite(v)) shock.arrival[field] = v;
          });
          return input;
        };
        if (mode === 'RATE') {
          row.appendChild(num('perYear', 'Times per year on average (0.1 = once a decade)', '0.01', '0'));
          row.appendChild(num('fromYears', 'From (years after the start; blank = 0)', '1', '0'));
          row.appendChild(num('toYears', 'To (years after the start; blank = the end of the run)', '1', '0'));
          row.appendChild(num('maxCount', 'At most this many times (blank = no limit)', '1', '1'));
          row.appendChild(num('minGapYears', 'Years between arrivals (blank = until the last one has run its course)', '0.5', '0'));
        } else {
          row.appendChild(num('fromYears', 'From (years after the start)', '1', '0'));
          row.appendChild(num('toYears', 'To (years after the start)', '1', '0'));
          row.appendChild(num('probability', 'Chance it happens at all (0–1)', '0.05', '0', '1'));
        }
      } else {
        const dateInput = document.createElement('input');
        dateInput.type = 'date';
        dateInput.className = 'shock-date-input';
        const rawDate = shock.startDate;
        dateInput.value = rawDate
          ? (rawDate instanceof Date ? rawDate.toISOString() : String(rawDate)).slice(0, 10)
          : '';
        dateInput.addEventListener('change', () => { shock.startDate = dateInput.value; });
        row.appendChild(dateInput);
      }

      // Remove button
      const rmBtn = document.createElement('button');
      rmBtn.type = 'button';
      rmBtn.className = 'btn btn-warn btn-sm';
      rmBtn.textContent = '✕';
      rmBtn.addEventListener('click', () => {
        shocks.splice(idx, 1);
        param.value = shocks;
        render();
      });
      row.appendChild(rmBtn);

      container.appendChild(row);
    });

    // Add button
    const addBtn = document.createElement('button');
    addBtn.type = 'button';
    addBtn.className = 'btn btn-sm shock-add-btn';
    addBtn.textContent = '+ Add Shock';
    addBtn.addEventListener('click', () => {
      if (!Array.isArray(param.value)) param.value = [];
      param.value.push({ preset: 'none', startDate: '' });
      render();
    });
    container.appendChild(addBtn);
  };

  render();
  return container;
}

// ─── AgeBandList editor ───────────────────────────────────────────────────────

const _MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/**
 * A Date param pinned to one day of the year (design 117 D5 — the moves): the author picks
 * the YEAR and the day is shown, not typed, so the editor cannot produce a date the
 * toolset would reject. Blank is "no move" (null).
 */
function _buildAnchoredDateEditor(param) {
  const [mm, dd] = String(param.dateAnchor).split('-');
  const wrap = document.createElement('span');
  wrap.className = 'anchored-date';
  const year = document.createElement('input');
  year.type = 'number';
  year.step = '1';
  year.min  = '1900';
  year.max  = '2200';
  year.placeholder = 'year';
  year.dataset.id = 'anchored-date-year';
  const v = param.value instanceof Date ? param.value.toISOString() : String(param.value ?? '');
  year.value = /^\d{4}/.test(v) ? v.slice(0, 4) : '';
  const day = document.createElement('span');
  day.className = 'anchored-date-day';
  day.textContent = ` on ${Number(dd)} ${_MONTHS[Number(mm) - 1]}`;
  day.title = 'This date is fixed to one day of the year until part-year tax residency is modelled.';
  year.addEventListener('change', () => {
    const y = year.value.trim();
    param.value = /^\d{4}$/.test(y) ? `${y}-${mm}-${dd}` : null;
  });
  wrap.append(year, day);
  return wrap;
}

/**
 * Build a self-contained DOM editor for an AgeBandList parameter (design/33).
 *
 * Each entry in `param.value` is a band `{ startAge, multiplier, annualRealDrift }`
 * rendered as a row of three number inputs plus a remove button. An "Add Band"
 * button appends a blank band. Bands are kept sorted by `startAge` on every edit
 * so the runtime factor function (which assumes ascending order) stays correct.
 *
 * The incoming value is deep-cloned up front so we never mutate the shared
 * DEFAULT_AGE_BANDS constant referenced by the schema default.
 *
 * @param {object} param  The param descriptor ({ value, ... })
 * @returns {HTMLElement}
 */
function _buildAgeBandListEditor(param) {
  // Clone so in-place edits don't corrupt the module-level default table.
  param.value = (Array.isArray(param.value) ? param.value : []).map(b => ({ ...b }));

  const container = document.createElement('div');
  container.className = 'age-band-list-editor';

  const COLUMNS = [
    { field: 'startAge',        label: 'Start Age', step: '1'    },
    { field: 'multiplier',      label: 'Multiplier', step: '0.01' },
    { field: 'annualRealDrift', label: 'Drift/yr',  step: '0.001' },
  ];

  const render = () => {
    container.innerHTML = '';
    const bands = param.value;

    // Column header
    const header = document.createElement('div');
    header.className = 'age-band-row age-band-header';
    COLUMNS.forEach(({ label }) => {
      const h = document.createElement('span');
      h.className = 'age-band-col-label';
      h.textContent = label;
      header.appendChild(h);
    });
    header.appendChild(document.createElement('span')); // spacer over remove button
    container.appendChild(header);

    bands.forEach((band, idx) => {
      const row = document.createElement('div');
      row.className = 'age-band-row';

      COLUMNS.forEach(({ field, step }) => {
        const input = document.createElement('input');
        input.type = 'number';
        input.step = step;
        input.className = 'age-band-input';
        input.value = band[field] ?? '';
        input.addEventListener('change', () => {
          const raw = input.value;
          band[field] = raw.trim() === '' ? 0 : parseFloat(raw);
          if (field === 'startAge') {
            // Re-sort and re-render so the ascending-order invariant holds.
            param.value.sort((a, b) => (a.startAge ?? 0) - (b.startAge ?? 0));
            render();
          }
        });
        row.appendChild(input);
      });

      const rmBtn = document.createElement('button');
      rmBtn.type = 'button';
      rmBtn.className = 'btn btn-warn age-band-remove';
      rmBtn.textContent = '✕';
      rmBtn.title = 'Remove band';
      rmBtn.addEventListener('click', () => {
        bands.splice(idx, 1);
        render();
      });
      row.appendChild(rmBtn);

      container.appendChild(row);
    });

    const addBtn = document.createElement('button');
    addBtn.type = 'button';
    addBtn.className = 'btn btn-sm age-band-add-btn';
    addBtn.textContent = '+ Add Band';
    addBtn.addEventListener('click', () => {
      const lastAge = param.value.length ? (param.value[param.value.length - 1].startAge ?? 0) : 0;
      param.value.push({ startAge: lastAge + 5, multiplier: 1.0, annualRealDrift: 0 });
      render();
    });
    container.appendChild(addBtn);
  };

  render();
  return container;
}

// ─── ExpenseBandList editor (EXPLICIT_BANDS spending, design 38 §6.1) ─────────

/**
 * Build a self-contained DOM editor for an ExpenseBandList parameter
 * (`spendingExpenseBands`). Each band is `{ startAge, monthlyAmount }` (base-year
 * currency), rendered as a two-column row (Start Age, Monthly Amount) plus a
 * remove button, with an "Add Band" button. Mirrors the AgeBandList editor but
 * with the two fields this strategy uses — so it is no longer a raw text input
 * showing "[object Object]".
 */
function _buildExpenseBandListEditor(param) {
  param.value = (Array.isArray(param.value) ? param.value : []).map(b => ({ ...b }));

  const container = document.createElement('div');
  container.className = 'age-band-list-editor';   // reuse the shared band-editor styles

  const COLUMNS = [
    { field: 'startAge',      label: 'Start Age',     step: '1'  },
    { field: 'monthlyAmount', label: 'Monthly Amount', step: '100' },
  ];
  const GRID = '1fr 1fr 26px';   // two fields + remove (overrides the 3-col default)

  const render = () => {
    container.innerHTML = '';
    const bands = param.value;

    const header = document.createElement('div');
    header.className = 'age-band-row age-band-header';
    header.style.gridTemplateColumns = GRID;
    COLUMNS.forEach(({ label }) => {
      const h = document.createElement('span');
      h.className = 'age-band-col-label';
      h.textContent = label;
      header.appendChild(h);
    });
    header.appendChild(document.createElement('span')); // spacer over remove button
    container.appendChild(header);

    bands.forEach((band, idx) => {
      const row = document.createElement('div');
      row.className = 'age-band-row';
      row.style.gridTemplateColumns = GRID;

      COLUMNS.forEach(({ field, step }) => {
        const input = document.createElement('input');
        input.type = 'number';
        input.step = step;
        input.min = '0';
        input.className = 'age-band-input';
        input.value = band[field] ?? '';
        input.addEventListener('change', () => {
          const raw = input.value;
          band[field] = raw.trim() === '' ? 0 : parseFloat(raw);
          if (field === 'startAge') {
            param.value.sort((a, b) => (a.startAge ?? 0) - (b.startAge ?? 0));
            render();
          }
        });
        row.appendChild(input);
      });

      const rmBtn = document.createElement('button');
      rmBtn.type = 'button';
      rmBtn.className = 'btn btn-warn age-band-remove';
      rmBtn.textContent = '✕';
      rmBtn.title = 'Remove band';
      rmBtn.addEventListener('click', () => { bands.splice(idx, 1); render(); });
      row.appendChild(rmBtn);

      container.appendChild(row);
    });

    const addBtn = document.createElement('button');
    addBtn.type = 'button';
    addBtn.className = 'btn btn-sm age-band-add-btn';
    addBtn.textContent = '+ Add Band';
    addBtn.addEventListener('click', () => {
      const last = param.value[param.value.length - 1];
      param.value.push({
        startAge:      (last?.startAge ?? 60) + 10,
        monthlyAmount: last?.monthlyAmount ?? 6000,
      });
      render();
    });
    container.appendChild(addBtn);
  };

  render();
  return container;
}

// ─── RothScheduleList editor (per-year Roth conversion schedule, design 39) ───

/**
 * Build a self-contained DOM editor for a RothScheduleList parameter
 * (`rothConversionSchedule`). Each entry is `{ year, incomeTarget }` — the
 * income-fill ceiling for that year in real base-year (2025) USD, the per-year
 * control form the MPC cockpit actuates. Rendered as a two-column row (Year,
 * Income Target) plus a remove button, with an "Add Year" button. Mirrors the
 * ExpenseBandList editor (entries kept sorted, here by `year`) so it is no longer
 * a raw text input showing "[object Object],[object Object],…".
 *
 * Legacy `{ year, bracketCeiling }` entries (statutory rate) are still accepted
 * by the toolset; the editor surfaces the `incomeTarget` field, so converting a
 * legacy entry is a matter of re-entering its target here.
 *
 * The incoming value is cloned up front so in-place edits never mutate a shared
 * schema default; a non-array value (e.g. a stale string from the old free-text
 * input) is coerced to an empty list.
 */
function _buildRothScheduleListEditor(param) {
  param.value = (Array.isArray(param.value) ? param.value : []).map(e => ({ ...e }));

  const container = document.createElement('div');
  container.className = 'age-band-list-editor';   // reuse the shared band-editor styles

  const COLUMNS = [
    { field: 'year',         label: 'Year',                step: '1',    min: '1900' },
    { field: 'incomeTarget', label: 'Income Target (real $)', step: '1000', min: '0' },
  ];
  const GRID = '1fr 1fr 26px';   // two fields + remove

  const render = () => {
    container.innerHTML = '';
    const entries = param.value;

    const header = document.createElement('div');
    header.className = 'age-band-row age-band-header';
    header.style.gridTemplateColumns = GRID;
    COLUMNS.forEach(({ label }) => {
      const h = document.createElement('span');
      h.className = 'age-band-col-label';
      h.textContent = label;
      header.appendChild(h);
    });
    header.appendChild(document.createElement('span')); // spacer over remove button
    container.appendChild(header);

    entries.forEach((entry, idx) => {
      const row = document.createElement('div');
      row.className = 'age-band-row';
      row.style.gridTemplateColumns = GRID;

      COLUMNS.forEach(({ field, step, min }) => {
        const input = document.createElement('input');
        input.type = 'number';
        input.step = step;
        input.min = min;
        input.className = 'age-band-input';
        input.value = entry[field] ?? '';
        input.addEventListener('change', () => {
          const raw = input.value;
          entry[field] = raw.trim() === '' ? 0 : parseFloat(raw);
          if (field === 'year') {
            param.value.sort((a, b) => (a.year ?? 0) - (b.year ?? 0));
            render();
          }
        });
        row.appendChild(input);
      });

      const rmBtn = document.createElement('button');
      rmBtn.type = 'button';
      rmBtn.className = 'btn btn-warn age-band-remove';
      rmBtn.textContent = '✕';
      rmBtn.title = 'Remove year';
      rmBtn.addEventListener('click', () => { entries.splice(idx, 1); render(); });
      row.appendChild(rmBtn);

      container.appendChild(row);
    });

    const addBtn = document.createElement('button');
    addBtn.type = 'button';
    addBtn.className = 'btn btn-sm age-band-add-btn';
    addBtn.textContent = '+ Add Year';
    addBtn.addEventListener('click', () => {
      const last = param.value[param.value.length - 1];
      param.value.push({
        year:         (last?.year ?? new Date().getUTCFullYear()) + 1,
        incomeTarget: 0,
      });
      param.value.sort((a, b) => (a.year ?? 0) - (b.year ?? 0));
      render();
    });
    container.appendChild(addBtn);
  };

  render();
  return container;
}

// ─── PrimeScheduleList editor (per-year central-bank Prime path, design 56) ───

/**
 * Build a self-contained DOM editor for a PrimeScheduleList parameter
 * (`primeSchedule`, design 56 §5 Phase 2b). Each entry is `{ year, PRIME_US, PRIME_AU }`
 * — the ABSOLUTE central-bank policy rates taking effect that year and holding until the
 * next row (a step path). Rendered as a three-column row (Year, PRIME_US, PRIME_AU) plus a
 * remove button, with an "Add Year" button; mirrors the RothScheduleList editor (entries
 * kept sorted by `year`) so it is not a raw text input showing "[object Object],…".
 *
 * An empty rate cell is stored as `null` — the toolset compiler reads `!= null`, so a
 * blank means "leave that country's Prime at its seed for this step" rather than 0% (ZIRP).
 * The incoming value is cloned up front so in-place edits never mutate a shared schema
 * default; a non-array value is coerced to an empty list.
 */
function _buildPrimeScheduleListEditor(param) {
  param.value = (Array.isArray(param.value) ? param.value : []).map(e => ({ ...e }));

  const container = document.createElement('div');
  container.className = 'age-band-list-editor';   // reuse the shared band-editor styles

  const COLUMNS = [
    { field: 'year',     label: 'Year',     step: '1',      min: '1900' },
    { field: 'PRIME_US', label: 'PRIME_US', step: '0.0025', min: '0' },
    { field: 'PRIME_AU', label: 'PRIME_AU', step: '0.0025', min: '0' },
  ];
  const GRID = '1fr 1fr 1fr 26px';   // three fields + remove

  const render = () => {
    container.innerHTML = '';
    const entries = param.value;

    const header = document.createElement('div');
    header.className = 'age-band-row age-band-header';
    header.style.gridTemplateColumns = GRID;
    COLUMNS.forEach(({ label }) => {
      const h = document.createElement('span');
      h.className = 'age-band-col-label';
      h.textContent = label;
      header.appendChild(h);
    });
    header.appendChild(document.createElement('span')); // spacer over remove button
    container.appendChild(header);

    entries.forEach((entry, idx) => {
      const row = document.createElement('div');
      row.className = 'age-band-row';
      row.style.gridTemplateColumns = GRID;

      COLUMNS.forEach(({ field, step, min }) => {
        const input = document.createElement('input');
        input.type = 'number';
        input.step = step;
        input.min = min;
        input.className = 'age-band-input';
        input.value = entry[field] ?? '';
        input.addEventListener('change', () => {
          const raw = input.value;
          // Year coerces to a number; a blank rate cell stays null (no move that country).
          entry[field] = raw.trim() === ''
            ? (field === 'year' ? 0 : null)
            : parseFloat(raw);
          if (field === 'year') {
            param.value.sort((a, b) => (a.year ?? 0) - (b.year ?? 0));
            render();
          }
        });
        row.appendChild(input);
      });

      const rmBtn = document.createElement('button');
      rmBtn.type = 'button';
      rmBtn.className = 'btn btn-warn age-band-remove';
      rmBtn.textContent = '✕';
      rmBtn.title = 'Remove year';
      rmBtn.addEventListener('click', () => { entries.splice(idx, 1); render(); });
      row.appendChild(rmBtn);

      container.appendChild(row);
    });

    const addBtn = document.createElement('button');
    addBtn.type = 'button';
    addBtn.className = 'btn btn-sm age-band-add-btn';
    addBtn.textContent = '+ Add Year';
    addBtn.addEventListener('click', () => {
      const last = param.value[param.value.length - 1];
      param.value.push({
        year:     (last?.year ?? new Date().getUTCFullYear()) + 1,
        PRIME_US: 0.045,
        PRIME_AU: 0.0435,
      });
      param.value.sort((a, b) => (a.year ?? 0) - (b.year ?? 0));
      render();
    });
    container.appendChild(addBtn);
  };

  render();
  return container;
}

// ─── EarlyWithdrawalScheduleList editor (per-year per-class decant, design 45) ─

/**
 * Build a self-contained DOM editor for an EarlyWithdrawalScheduleList parameter
 * (`earlyWithdrawalSchedule`). Each entry is
 * `{ year, taxDeferredAmount, rothAmount, destinationKey? }` — the per-class GROSS
 * draw for that year in real base-year (2025) USD, the per-year control form the
 * MPC cockpit's EARLY_WITHDRAWAL lever actuates. Rendered as a three-column row
 * (Year, Tax-Deferred, Roth) plus a remove button, with an "Add Year" button.
 * Mirrors the RothScheduleList editor (entries kept sorted by `year`) so it is no
 * longer a raw text input showing "[object Object],[object Object],…".
 *
 * `destinationKey` (an optional brokerage-account override; default the owner's US
 * brokerage) is not surfaced as a column — it is preserved through the up-front
 * clone for any entry that already carries one, and left unset on new entries. It may
 * be a state key or a per-owner `{ ownerId: stateKey }` map (design 84 G6), so the
 * clone below has to reach INTO it: a shallow `{ ...e }` would hand every clone the
 * same map object and an edit here would reach back into the active scenario, which is
 * the shallow-copy trap design 39 §13 already paid for once.
 *
 * The incoming value is cloned up front so in-place edits never mutate a shared
 * schema default; a non-array value (e.g. a stale string from the old free-text
 * input) is coerced to an empty list.
 */
function _buildEarlyWithdrawalScheduleListEditor(param) {
  param.value = (Array.isArray(param.value) ? param.value : []).map(e => ({
    ...e,
    ...(e?.destinationKey != null && typeof e.destinationKey === 'object'
      ? { destinationKey: { ...e.destinationKey } }
      : {}),
  }));

  const container = document.createElement('div');
  container.className = 'age-band-list-editor';   // reuse the shared band-editor styles

  const COLUMNS = [
    { field: 'year',              label: 'Year',                  step: '1',    min: '1900' },
    { field: 'taxDeferredAmount', label: 'Tax-Deferred (real $)', step: '1000', min: '0' },
    { field: 'rothAmount',        label: 'Roth (real $)',         step: '1000', min: '0' },
  ];
  const GRID = '1fr 1fr 1fr 26px';   // three fields + remove

  const render = () => {
    container.innerHTML = '';
    const entries = param.value;

    const header = document.createElement('div');
    header.className = 'age-band-row age-band-header';
    header.style.gridTemplateColumns = GRID;
    COLUMNS.forEach(({ label }) => {
      const h = document.createElement('span');
      h.className = 'age-band-col-label';
      h.textContent = label;
      header.appendChild(h);
    });
    header.appendChild(document.createElement('span')); // spacer over remove button
    container.appendChild(header);

    entries.forEach((entry, idx) => {
      const row = document.createElement('div');
      row.className = 'age-band-row';
      row.style.gridTemplateColumns = GRID;

      COLUMNS.forEach(({ field, step, min }) => {
        const input = document.createElement('input');
        input.type = 'number';
        input.step = step;
        input.min = min;
        input.className = 'age-band-input';
        input.value = entry[field] ?? '';
        input.addEventListener('change', () => {
          const raw = input.value;
          entry[field] = raw.trim() === '' ? 0 : parseFloat(raw);
          if (field === 'year') {
            param.value.sort((a, b) => (a.year ?? 0) - (b.year ?? 0));
            render();
          }
        });
        row.appendChild(input);
      });

      const rmBtn = document.createElement('button');
      rmBtn.type = 'button';
      rmBtn.className = 'btn btn-warn age-band-remove';
      rmBtn.textContent = '✕';
      rmBtn.title = 'Remove year';
      rmBtn.addEventListener('click', () => { entries.splice(idx, 1); render(); });
      row.appendChild(rmBtn);

      container.appendChild(row);
    });

    const addBtn = document.createElement('button');
    addBtn.type = 'button';
    addBtn.className = 'btn btn-sm age-band-add-btn';
    addBtn.textContent = '+ Add Year';
    addBtn.addEventListener('click', () => {
      const last = param.value[param.value.length - 1];
      param.value.push({
        year:              (last?.year ?? new Date().getUTCFullYear()) + 1,
        taxDeferredAmount: 0,
        rothAmount:        0,
      });
      param.value.sort((a, b) => (a.year ?? 0) - (b.year ?? 0));
      render();
    });
    container.appendChild(addBtn);
  };

  render();
  return container;
}

// ─── ExpenseEventList editor ──────────────────────────────────────────────────

/**
 * Build a self-contained DOM editor for an ExpenseEventList parameter
 * (`expenseEvents`), design 86 G8/G9 — generalized from the HealthcareEventList
 * editor this replaces.
 *
 * Each entry in `param.value` is a dated one-off expense
 * `{ date, amount, currency, category, fundFrom, personId }` rendered as a row of
 * inputs plus a remove button. An "Add Event" button appends a blank event.
 * Mutations are written in-place onto the cloned `param.value` array so the
 * scenario picks them up on the next rebuild.
 *
 * The incoming value is cloned up front so in-place edits never mutate the shared
 * schema default. A non-array value (e.g. a stale string from the old free-text
 * input) is coerced to an empty list.
 *
 * `propertyKey` and `capitalize` are NOT surfaced as columns — the row is already
 * six fields wide and they are a rarer pairing. They are preserved through the
 * up-front clone for any entry that already carries them, exactly as the
 * EarlyWithdrawalScheduleList editor preserves `destinationKey`, so authoring them
 * in a spec file and then editing the row here does not silently drop them.
 *
 * Two columns need explaining:
 *   - **Currency** is the event's own denomination. Blank inherits the linked
 *     property's currency, else the household expense currency — which is what
 *     every event did unconditionally before G8.
 *   - **Fund From** is a state key debited directly, the way to draw an
 *     out-of-queue account such as an offset WITHOUT giving it a drawdownPriority.
 *     Blank falls back to the Person's residency-appropriate savings account.
 *
 * The Person column is a <select> populated from `personsProvider`; it picks whose
 * residency drives that fallback. A blank "— Any —" leaves personId null so the
 * handler falls back to the first person.
 *
 * @param {object} param  The param descriptor ({ value, ... })
 * @param {function(): Array<{id:string,name:string}>} [personsProvider]
 * @returns {HTMLElement}
 */
function _buildExpenseEventListEditor(param, personsProvider) {
  param.value = (Array.isArray(param.value) ? param.value : []).map(e => ({ ...e }));

  const container = document.createElement('div');
  container.className = 'healthcare-event-list-editor';

  const persons = (typeof personsProvider === 'function' ? personsProvider() : null) ?? [];

  const COLUMNS = [
    { field: 'date',     label: 'Date',      type: 'date'   },
    { field: 'amount',   label: 'Amount',    type: 'number', step: '100' },
    { field: 'currency', label: 'Ccy',       type: 'text',   placeholder: 'auto' },
    { field: 'category', label: 'Category',  type: 'text',   placeholder: 'e.g. repair' },
    { field: 'fundFrom', label: 'Fund From', type: 'text',   placeholder: 'default' },
    { field: 'personId', label: 'Person',    type: 'person' },
  ];

  const render = () => {
    container.innerHTML = '';
    const events = param.value;

    // Column header
    const header = document.createElement('div');
    header.className = 'healthcare-event-row healthcare-event-header';
    COLUMNS.forEach(({ label }) => {
      const h = document.createElement('span');
      h.className = 'healthcare-event-col-label';
      h.textContent = label;
      header.appendChild(h);
    });
    header.appendChild(document.createElement('span')); // spacer over remove button
    container.appendChild(header);

    events.forEach((evt, idx) => {
      const row = document.createElement('div');
      row.className = 'healthcare-event-row';

      COLUMNS.forEach(({ field, type, step, placeholder }) => {
        if (type === 'person') {
          const sel = document.createElement('select');
          sel.className = 'healthcare-event-input';
          const anyOpt = document.createElement('option');
          anyOpt.value = '';
          anyOpt.textContent = '— Any —';
          sel.appendChild(anyOpt);
          persons.forEach(({ id, name }) => {
            const opt = document.createElement('option');
            opt.value = id;
            opt.textContent = name ?? id;
            sel.appendChild(opt);
          });
          sel.value = evt.personId ?? '';
          sel.addEventListener('change', () => {
            evt.personId = sel.value === '' ? null : sel.value;
          });
          row.appendChild(sel);
          return;
        }

        const input = document.createElement('input');
        input.type = type;
        if (step) input.step = step;
        if (placeholder) input.placeholder = placeholder;
        input.className = 'healthcare-event-input';
        const raw = evt[field];
        input.value = field === 'date'
          ? (raw ? (raw instanceof Date ? raw.toISOString() : String(raw)).slice(0, 10) : '')
          : (raw ?? '');
        input.addEventListener('change', () => {
          const v = input.value;
          if (field === 'amount') {
            evt.amount = v.trim() === '' ? null : parseFloat(v);
          } else if (field === 'currency') {
            // NULL, not '', when blank: the handler resolves the denomination with
            // `data.currency ?? property ?? household`, and '' is not nullish — an
            // empty string would win that chain and reach the converter as a bogus
            // currency code instead of falling through to the intended default.
            evt.currency = v.trim() === '' ? null : v.trim().toUpperCase();
          } else if (field === 'fundFrom') {
            evt.fundFrom = v.trim() === '' ? null : v.trim();   // same nullish contract
          } else {
            evt[field] = v.trim() === '' ? '' : v;
          }
        });
        row.appendChild(input);
      });

      const rmBtn = document.createElement('button');
      rmBtn.type = 'button';
      rmBtn.className = 'btn btn-warn healthcare-event-remove';
      rmBtn.textContent = '✕';
      rmBtn.title = 'Remove event';
      rmBtn.addEventListener('click', () => {
        events.splice(idx, 1);
        render();
      });
      row.appendChild(rmBtn);

      container.appendChild(row);
    });

    const addBtn = document.createElement('button');
    addBtn.type = 'button';
    addBtn.className = 'btn btn-sm healthcare-event-add-btn';
    addBtn.textContent = '+ Add Event';
    addBtn.addEventListener('click', () => {
      param.value.push({
        date: '', amount: null, currency: null, category: '',
        fundFrom: null, personId: null,
      });
      render();
    });
    container.appendChild(addBtn);
  };

  render();
  return container;
}

// ─── DrawdownStrategyList editor ──────────────────────────────────────────────

/**
 * Build a self-contained DOM editor for a DrawdownStrategyList parameter.
 *
 * `param.value` is an array of user-authored strategies, each
 * `{ name, roles: { <role>: <order> } }`. `param.options` is the list of
 * drawdown-eligible roles to render a rank input for. Each strategy renders as a
 * card: a name input + one numeric "order" input per role + a remove button. An
 * "Add Strategy" button appends a blank strategy.
 *
 * The named strategies become selectable as the active Drawdown Strategy and as
 * Optimize sweep values, so `onChange` (a list re-render) fires on structural
 * edits — add / remove / rename — to refresh the sibling dropdown. Per-role rank
 * edits mutate in place without a re-render so the input keeps focus.
 *
 * The incoming value is deep-cloned up front so in-place edits never corrupt the
 * shared schema default (`[]`) or a round-tripped reference.
 *
 * @param {object}   param         The param descriptor ({ value, options, ... })
 * @param {function} onChange      Called after structural edits to refresh siblings
 * @param {Array}    [siblingParams] The scenario's full params array — used to
 *   follow a rename through to any Enum that selected this strategy by name
 *   (e.g. the Drawdown Strategy dropdown), so the selection doesn't dangle on
 *   the old name and silently fall back to authored defaults.
 * @returns {HTMLElement}
 */
function _buildDrawdownStrategyListEditor(param, onChange, siblingParams) {
  const roles = Array.isArray(param.options) ? param.options : [];
  // Clone so edits don't mutate the shared module-level default / saved value.
  param.value = (Array.isArray(param.value) ? param.value : [])
    .map(s => ({ name: s?.name ?? '', roles: { ...(s?.roles ?? {}) } }));

  const container = document.createElement('div');
  container.className = 'drawdown-strategy-list-editor';

  const render = () => {
    container.innerHTML = '';
    const strategies = param.value;

    strategies.forEach((strategy, idx) => {
      const card = document.createElement('div');
      card.className = 'drawdown-strategy-card';

      // Header: name input + remove button
      const head = document.createElement('div');
      head.className = 'drawdown-strategy-head';

      const nameInput = document.createElement('input');
      nameInput.type = 'text';
      nameInput.className = 'drawdown-strategy-name';
      nameInput.placeholder = 'Strategy name';
      nameInput.value = strategy.name ?? '';
      // Last committed name, so a rename can be propagated to any sibling Enum
      // that selected this strategy. Tracked across multiple blurs without a
      // re-render (the input handler mutates strategy.name live on each keystroke).
      let committedName = strategy.name ?? '';
      nameInput.addEventListener('input', () => { strategy.name = nameInput.value; });
      // On blur: follow the rename through to any sibling selection, then refresh
      // the sibling dropdown. Done on blur (not per-keystroke) so typing keeps focus.
      nameInput.addEventListener('change', () => {
        const newName = nameInput.value;
        if (committedName && newName && committedName !== newName && Array.isArray(siblingParams)) {
          for (const sp of siblingParams) {
            if (sp?.dynamicOptionsFrom === param.name && sp.value === committedName) {
              sp.value = newName;
            }
          }
        }
        committedName = newName;
        onChange?.();
      });
      head.appendChild(nameInput);

      const rmBtn = document.createElement('button');
      rmBtn.type = 'button';
      rmBtn.className = 'btn btn-warn btn-sm drawdown-strategy-remove';
      rmBtn.textContent = '✕';
      rmBtn.addEventListener('click', () => {
        strategies.splice(idx, 1);
        onChange?.();
      });
      head.appendChild(rmBtn);
      card.appendChild(head);

      // One rank input per drawdown-eligible role. Empty = excluded (stays null).
      roles.forEach(role => {
        const row = document.createElement('div');
        row.className = 'drawdown-strategy-role-row';

        const label = document.createElement('span');
        label.className = 'drawdown-strategy-role-label';
        label.textContent = role;
        row.appendChild(label);

        const rank = document.createElement('input');
        rank.type = 'number';
        rank.min = '1';
        rank.step = '1';
        rank.className = 'drawdown-strategy-rank';
        rank.placeholder = '—';
        const cur = strategy.roles?.[role];
        rank.value = (cur == null ? '' : String(cur));
        rank.addEventListener('input', () => {
          const raw = rank.value.trim();
          if (raw === '') delete strategy.roles[role];
          else strategy.roles[role] = parseInt(raw, 10);
        });
        row.appendChild(rank);

        card.appendChild(row);
      });

      container.appendChild(card);
    });

    const addBtn = document.createElement('button');
    addBtn.type = 'button';
    addBtn.className = 'btn btn-sm drawdown-strategy-add-btn';
    addBtn.textContent = '+ Add Strategy';
    addBtn.addEventListener('click', () => {
      param.value.push({ name: 'New Strategy', roles: {} });
      onChange?.();
    });
    container.appendChild(addBtn);
  };

  render();
  return container;
}

// ─── EnumMulti editor ─────────────────────────────────────────────────────────

/**
 * Build a checkbox-group editor for an EnumMulti parameter.
 *
 * param.value is an array of selected option strings (e.g. ['FIXED', 'REGIME_AWARE']).
 * param.options is a string array of all available choices.
 * Mutations write directly onto param.value so the scenario picks them up
 * on the next rebuild.
 *
 * @param {object} param  The param descriptor ({ value, options, ... })
 * @returns {HTMLElement}
 */
/**
 * Options for an EnumMulti whose choices are SCENARIO DATA rather than an enum.
 *
 * Design 94 step 9. `drawdownSecurityOrder` shipped at step 6 with `options: []` and a
 * comment saying the only honest fixed list is no list — the ids are whatever
 * `cfg.securities` holds, so a hard-coded set would be wrong for every scenario but the
 * one it was written against. This is the resolver that comment was waiting for.
 *
 * The four synthetic market securities are included, and deliberately: they are what
 * every migrated equity lot names (design 94 §9.1), so "draw the international sleeve
 * before the domestic one" is expressible on a plan that authored no instruments at all.
 */
function _dynamicEnumOptions(param, scenario) {
  if (param.optionsFrom !== 'securities') return null;
  try {
    return Object.keys(scenarioSecurityRegistry(scenario));
  } catch { return null; }   // a malformed cfg.securities must not break the params tab
}

/**
 * A SET of options, expressed as checkboxes.
 *
 * Order rides on CHECK ORDER here — `selected` is seeded from the stored array in its
 * stored order and a newly ticked box appends — which is exactly right for a set-valued
 * param (`behavioralStrategies`: the strategies run, and "which ones" is the whole
 * question). It under-serves an ORDER-valued one, because there is no way to move an
 * entry without unticking everything after it. Design 94 step 9 recorded that as a
 * limitation; step 10 answers it with `ordered: true`, which routes to
 * {@link _buildOrderedEnumEditor} instead. The two are different controls because they
 * are different parameters, not one control with a flag: the ordered one has no notion
 * of "unticked but present", and the set one has no notion of position.
 */
function _buildEnumMultiEditor(param, onChange, scenario = null) {
  if (param.ordered === true) return _buildOrderedEnumEditor(param, onChange, scenario);

  const container = document.createElement('div');
  container.className = 'enum-multi-editor';

  // A scalar value is one selection, not "nothing selected". A param retyped from
  // Text/Enum to EnumMulti (e.g. `bondLadderRole`) arrives on already-saved scenarios
  // as a bare string; reading that as [] would show every box unchecked and then
  // DISCARD the user's real setting on the first click.
  const selected = new Set(
    Array.isArray(param.value) ? param.value
      : (param.value == null || param.value === '') ? [] : [param.value]);
  const options  = _dynamicEnumOptions(param, scenario)
    ?? (Array.isArray(param.options) ? param.options : []);

  if (options.length === 0 && param.optionsFrom) {
    const note = document.createElement('span');
    note.className = 'enum-multi-empty';
    note.textContent = 'no securities in this scenario';
    container.appendChild(note);
  }

  options.forEach(opt => {
    const label = document.createElement('label');
    label.className = 'enum-multi-option';

    const cb = document.createElement('input');
    cb.type    = 'checkbox';
    cb.value   = opt;
    cb.checked = selected.has(opt);
    cb.addEventListener('change', () => {
      if (cb.checked) selected.add(opt); else selected.delete(opt);
      param.value = [...selected];
      onChange?.();
    });

    label.appendChild(cb);
    label.appendChild(document.createTextNode(opt));
    container.appendChild(label);
  });

  return container;
}

// ─── Ordered multi-select editor ──────────────────────────────────────────────

/**
 * An ORDER over a set of options — design 94 step 10, closing §10.2c.
 *
 * `drawdownSecurityOrder` is a sequence: "sell the employer stock before the index fund"
 * is a statement about position, and the checkbox group could only express it as the
 * order the boxes happened to be ticked in. Re-ordering meant unticking everything after
 * the entry you wanted to move — a control that is not wrong so much as unusable, and
 * one whose value the reader cannot even SEE, since a column of ticked boxes shows
 * membership and not sequence.
 *
 * So the selected entries are rendered as a numbered list in their stored order, moved
 * with the arrows or by dragging, and removed with ✕; unselected options live in an Add
 * picker below. Three notes on what that costs:
 *
 * - **The value is the LIST, in list order.** `param.value` is rewritten from the DOM on
 *   every mutation, so what the reader sees is the value — there is no separate selection
 *   set that could drift from it.
 * - **Drag state lives in this closure, not on `dataTransfer`.** jsdom has no
 *   DataTransfer, so a control that stored the dragged index there would be untestable
 *   in this repo's test environment — and a reorder control nobody can test is how the
 *   arrows silently stop working.
 * - **An option the scenario no longer offers is KEPT and marked.** A security deleted
 *   from `cfg.securities` while it was in the order would otherwise vanish from the
 *   control on the next render while remaining in the saved value: the panel and the run
 *   would disagree, silently, in the direction that is hardest to notice.
 */
function _buildOrderedEnumEditor(param, onChange, scenario = null) {
  const container = document.createElement('div');
  container.className = 'ordered-enum-editor';

  const options = _dynamicEnumOptions(param, scenario)
    ?? (Array.isArray(param.options) ? param.options : []);
  // Same coercion as the set editor, and for the same reason: a param retyped from
  // Text/Enum arrives on already-saved scenarios as a bare string, and reading that as []
  // would DISCARD the user's real setting on the first click.
  let value = Array.isArray(param.value) ? [...param.value]
    : (param.value == null || param.value === '') ? [] : [param.value];

  let dragFrom = null;   // index being dragged; see the header note on dataTransfer

  const commit = (next) => {
    value = next;
    param.value = [...next];
    render();
    onChange?.();
  };

  const move = (from, to) => {
    if (to < 0 || to >= value.length || from === to) return;
    const next = [...value];
    next.splice(to, 0, next.splice(from, 1)[0]);
    commit(next);
  };

  function render() {
    container.replaceChildren();

    if (options.length === 0 && param.optionsFrom) {
      const note = document.createElement('span');
      note.className   = 'enum-multi-empty';
      note.textContent = 'no securities in this scenario';
      container.appendChild(note);
    }

    const list = document.createElement('div');
    list.className = 'ordered-enum-list';
    list.dataset.role = 'list';

    value.forEach((opt, i) => {
      const row = document.createElement('div');
      row.className   = 'ordered-enum-row';
      row.draggable   = true;
      row.dataset.opt = opt;
      row.dataset.i   = String(i);

      const rank = document.createElement('span');
      rank.className   = 'ordered-enum-rank';
      rank.textContent = `${i + 1}`;

      const name = document.createElement('span');
      name.className   = 'ordered-enum-name';
      name.textContent = opt;
      // Kept rather than dropped — see the header note.
      if (options.length && !options.includes(opt)) {
        row.classList.add('ordered-enum-row--missing');
        name.title = 'Not offered by this scenario any more. Kept because it is still in the '
                   + 'saved value: dropping it here would leave the panel and the run disagreeing.';
        name.textContent = `${opt} (not in this scenario)`;
      }

      const up = _iconBtn('↑', 'Move earlier', () => move(i, i - 1));
      up.disabled = i === 0;
      const down = _iconBtn('↓', 'Move later', () => move(i, i + 1));
      down.disabled = i === value.length - 1;
      const del = _iconBtn('✕', 'Remove from the order', () => commit(value.filter((_, j) => j !== i)));

      row.addEventListener('dragstart', () => { dragFrom = i; row.classList.add('is-dragging'); });
      row.addEventListener('dragend',   () => { dragFrom = null; row.classList.remove('is-dragging'); });
      row.addEventListener('dragover',  (e) => e.preventDefault());
      row.addEventListener('drop',      (e) => { e.preventDefault(); if (dragFrom != null) move(dragFrom, i); });

      row.append(rank, name, up, down, del);
      list.appendChild(row);
    });

    if (value.length === 0) {
      const empty = document.createElement('span');
      empty.className   = 'ordered-enum-empty';
      empty.textContent = 'none — no bias; the draw follows the sleeve order alone';
      list.appendChild(empty);
    }
    container.appendChild(list);

    const remaining = options.filter(o => !value.includes(o));
    if (remaining.length) {
      const adder = document.createElement('div');
      adder.className = 'ordered-enum-add';

      const select = document.createElement('select');
      select.dataset.role = 'add';
      select.innerHTML = [`<option value="">— add —</option>`,
        ...remaining.map(o => `<option value="${_escAttr(o)}">${_escAttr(o)}</option>`)].join('');
      // Appends, because a new entry has no position until the author gives it one, and
      // guessing one (front? by id?) would be a silent editorial decision about money.
      select.addEventListener('change', () => {
        if (select.value) commit([...value, select.value]);
      });

      adder.appendChild(select);
      container.appendChild(adder);
    }
  }

  render();
  return container;
}

function _iconBtn(glyph, title, onClick) {
  const b = document.createElement('button');
  b.type        = 'button';
  b.className   = 'ordered-enum-btn';
  b.textContent = glyph;
  b.title       = title;
  b.addEventListener('click', onClick);
  return b;
}

function _escAttr(s) {
  return String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
}

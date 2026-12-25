/*
 * Copyright (c) 2026 Terry Packer.
 *
 * This file is part of Terry Packer's Work.
 * See www.terrypacker.com for further info.
 *
 * Licensed under the Apache License, Version 2.0 (the "License");
 * you may not use this file except in compliance with the License.
 * You may obtain a copy of the License at
 *
 *     http://www.apache.org/licenses/LICENSE-2.0
 *
 * Unless required by applicable law or agreed to in writing, software
 * distributed under the License is distributed on an "AS IS" BASIS,
 * WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
 * See the License for the specific language governing permissions and
 * limitations under the License.
 */

import { WorkbenchShell }              from '../visualization/workbench/workbench-shell.js';
import { PanelMenu }                   from '../visualization/workbench/panel-menu.js';
import { BaseComponent }               from '../visualization/components/base-component.js';
import { $, fmtUTC }                   from '../visualization/ui-utils.js';
import { STATE_PANEL_HOST }             from '../visualization/workbench/plugins/finance/state-panel-plugin.js';
import { DASHBOARD_HOST }               from '../visualization/workbench/plugins/finance/dashboard-plugin.js';
import { chartHost }                    from '../visualization/workbench/plugins/finance/chart-plugin.js';
import { ACTION_DETAIL_HOST }           from '../visualization/workbench/plugins/finance/action-detail-plugin.js';
import { SCENARIO_PANEL_HOST }          from '../visualization/workbench/plugins/finance/scenario-plugin.js';
import { PARAMETERS_PANEL_HOST }        from '../visualization/workbench/plugins/finance/parameters-plugin.js';
import { AppDisplaySettings, APP_EVENTS } from '../visualization/app-display-settings.js';
import { EventBus }                      from '../simulation-framework/event-bus.js';
import { ScenarioLoader }             from '../scenarios/scenario-loader.js';
import { applyParamBagToConfig, snapshotParamStores, restoreParamStores }
  from '../scenarios/scenario-param-apply.js';
import { pinnedHistorySpan } from '../finance/economic-regimes/bootstrap-window.js';
import { applyFarmPath, snapshotFarmPriceVol, restoreFarmPriceVol } from '../finance/farm/farm-mc.js';
import { farmMcStore } from '../visualization/workbench/plugins/finance/farm-mc-store.js';
import { ScenarioSerializer }         from '../scenarios/scenario-serializer.js';
import { ParamFieldLinks }            from '../visualization/scenario/param-field-links.js';
import { ChartController }            from '../visualization/chart/chart-controller.js';
import { ChartView }                  from '../visualization/chart/chart-view.js';
import { ChartPresenter }             from '../visualization/chart/chart-presenter.js';
import { TimelineController }         from '../visualization/timeline/timeline-controller.js';
import { TimelineView }               from '../visualization/timeline/timeline-view.js';
import { TimelinePresenter }          from '../visualization/timeline/timeline-presenter.js';
import { TimeControls }               from '../visualization/time-controls.js';
import { GraphBuilderPresenter }      from '../visualization/graph-builder/graph-builder-presenter.js';
import { wireExecutionLayerReset }    from '../visualization/graph-builder/execution-layer-reset.js';
import { ConfigGraphView }            from '../visualization/graph-builder/config-graph-view.js';
import { ServiceRegistry }            from '../services/service-registry.js';
import {
  BusMessage, EXECUTION_KINDS, EXECUTION_PHASES,
  SIMULATION_BUS_MESSAGES,
} from '../simulation-framework/bus-messages.js';
import { PeopleController }           from '../visualization/people/people-controller.js';
import { PersonEditor }               from '../visualization/people/person-editor.js';
import { decorateNodeFields }         from '../visualization/help/node-field-help.js';
import { AccountsController }         from '../visualization/accounts/accounts-controller.js';
import { AccountEditor }              from '../visualization/accounts/account-editor.js';
import { RealPropertyEditor }         from '../visualization/assets/real-property-editor.js';
import { CollectibleEditor }          from '../visualization/assets/collectible-editor.js';
import { CompanyEquityEditor }        from '../visualization/assets/company-equity-editor.js';
import { SecurityEditor }             from '../visualization/assets/security-editor.js';
import { ResidencyMovesEditor }       from '../visualization/residency/residency-moves-editor.js';
import { DependentsEditor }           from '../visualization/people/dependents-editor.js';
import { listScenarioDependents, replaceScenarioDependents } from '../scenarios/scenario-dependents.js';
import { listTaxHistory, incomeToDateTables, replaceScenarioTaxHistory, deletePersonTaxHistory }
  from '../scenarios/scenario-tax-history.js';
import { TaxHistoryEditor } from '../visualization/people/tax-history-editor.js';
import { listScenarioResidencyMoves, replaceScenarioResidencyMoves } from '../scenarios/scenario-residency-moves.js';
import { BequestEditor }              from '../visualization/assets/bequest-editor.js';
import { RealProperty }               from '../finance/assets/real-property.js';
import { Collectible }                from '../finance/assets/collectible.js';
import { CompanyEquity }              from '../finance/assets/company-equity.js';
import { Bequest }                    from '../finance/assets/bequest.js';
import { USD, AUD }                   from '../finance/assets/account.js';
import { NodeEditModal }              from '../visualization/components/node-edit-modal.js';
import { ConfigurationListComponent } from '../visualization/configuration/configuration-list.js';
import { ScenarioTabPresenter }       from '../visualization/scenario/scenario-tab-presenter.js';
import { StatePanelView }             from '../visualization/simulation/state-panel-view.js';
import { FieldSeriesStore }           from '../visualization/state/field-series-store.js';
import { WatchCapture }               from '../visualization/watchlist/watch-capture.js';
import { FieldFormatter }             from '../visualization/state/field-format.js';
import { WatchlistController }        from '../visualization/watchlist/watchlist-controller.js';
import { SimulationAnimator }         from '../visualization/simulation/simulation-animator.js';
import { ScenarioTabView }            from '../visualization/scenario/scenario-tab-view.js';
import { JournalReportingService }    from '../finance/journal-reporting-service.js';
import { liveJournalPriceLevels }     from '../finance/journal-reporting/journal-price-levels.js';
import { TaxDocumentModal }           from '../visualization/timeline/tax-document-modal.js';
import { ScenarioTabController }      from '../visualization/scenario/scenario-tab-controller.js';
import { MonteCarloView }             from '../visualization/monte-carlo/monte-carlo-view.js';
import { MonteCarloController }       from '../visualization/monte-carlo/monte-carlo-controller.js';
import { MonteCarloPresenter }        from '../visualization/monte-carlo/monte-carlo-presenter.js';
import { OptimizationView }           from '../visualization/optimization/optimization-view.js';
import { OptimizationController }     from '../visualization/optimization/optimization-controller.js';
import { OptimizationPresenter }      from '../visualization/optimization/optimization-presenter.js';
import { GraphNodeInspectorPanel }    from '../visualization/graph-builder/graph-node-inspector-panel.js';
import { GraphNodeExecHistory }       from '../visualization/graph-builder/graph-node-exec-history.js';
import { GraphNodeLineage }           from '../visualization/graph-builder/graph-node-lineage.js';
import {
  FINANCE_PLUGINS,
  FINANCE_DEFAULT_LAYOUT,
  FINANCE_VIEW_TEMPLATES,
  FINANCE_INITIAL_VIEW,
} from '../visualization/workbench/plugins/finance/finance-plugin-package.js';
import { WB_EVENTS } from '../visualization/workbench/workbench-runtime.js';
import { createAllocationSampler }   from '../finance/allocation-reporting/allocation-sampler.js';
import { withBalances }             from '../finance/spending-reporting/account-flow-tie.js';
import { scenarioParamValues, primeRatesOf, marketRatesOf } from '../finance/param-schema-utils.js';
import { scenarioSecurityRegistry } from '../finance/holdings/security.js';
import { listScenarioSecurities, upsertScenarioSecurity, deleteScenarioSecurity, scenarioSecurityUsage }
  from '../scenarios/scenario-securities.js';
import { listScenarioJobs, listPersonJobs, replacePersonJobs, deletePersonJobs,
  listPersonBonuses, replacePersonBonuses }
  from '../scenarios/scenario-jobs.js';
import { ScenarioComparePresenter }  from '../visualization/scenario-compare/scenario-compare-presenter.js';
import { DecisionGraphPresenter }    from '../visualization/decision-graph/decision-graph-presenter.js';
import { showScenarioLoadError, storedCopyProblems }
  from '../visualization/scenario/scenario-load-error-overlay.js';
import { pruneRecordReferences, recordStateKeys, orphanRecordReferences } from '../scenarios/prune-record-references.js';

const STORAGE_KEY = 'sim-workbench-layout-prod';

/** Map an asset currency code to its {code,symbol} descriptor; null when unknown. */
function _assetCurrency(code) {
  if (code === 'AUD') return AUD;
  if (code === 'USD') return USD;
  return null;
}

/** The active scenario's Prime rates, current rather than last-rebuilt. See `primeRatesOf`. */
function _primeRates(registry) {
  return primeRatesOf(registry?.scenarioService?.getActive?.());
}

/**
 * WorkbenchApp — composition root for the workbench UI.
 *
 * Instantiates and wires all sub-modules. Contains no domain logic,
 * no DOM-rendering logic, and no state-management logic.
 *
 * Sub-modules:
 *   ScenarioTabPresenter       — scenario CRUD UI and data
 *   StatePanelView             — state/metrics panels and value formatting
 *   SimulationAnimator         — playback, config-graph highlighting, dashboard cards
 *   ConfigurationListComponent — unified config list (recreated per buildScenario)
 *   NodeEditModal              — modal editor for any config node (created once)
 *   GraphBuilderPresenter      — event-graph editor (recreated per buildScenario)
 */
export class WorkbenchApp extends BaseComponent {
  /**
   * @param {object}             opts
   * @param {Array<{cls,order,active,simStart,simEnd}>} [opts.prebuiltScenarios=[]] - Pre-built scenario class entries.
   * @param {Array|null}         [opts.chartSeries]  - Chart series config.
   */
  constructor({ chartSeries, prebuiltScenarios = [] }) {
    super();
    this.chartSeries        = chartSeries ?? null;
    this._prebuiltScenarios = prebuiltScenarios;
    this.scenario           = null; //TODO Remove for #146

    // UI handles (recreated each buildScenario)
    this.configGraphView       = null;
    this.configPresenter       = null;
    this.chartPresenter        = null;
    this.timelinePresenter     = null;
    this.timeControls          = null;
    this.configList            = null;
    this.scenarioTabPresenter  = null;
    this._animator             = null;
    this.mcPresenter           = null;
    this.optPresenter          = null;
    this.comparePresenter      = null;
    this.dgPresenter           = null;
    this._graphNodeInspector   = null;
    this._graphNodeExecHistory = null;
    this._graphNodeLineage     = null;

    // { seed, scenarioId } while an MC run is being replayed; null otherwise.
    // Survives Rebuild so the replayed world holds still — see _activeReplaySeed.
    this._replaySeed           = null;
    // { result, scenarioId } — the last MC batch, carried across a rebuild.
    this._mcResultCarry        = null;
    // { baseline, scenarioId } — the MC baseline slot (design 100 §5), carried the same way.
    this._mcBaselineCarry      = null;
    // { state, scenarioId } — the MC lever grid (design 100 §7), carried the same way.
    this._mcGridCarry          = null;
    this._mcControlsCarry      = null;

    // App-lifetime event bus — shared across all app-level services and components.
    this.appBus = new EventBus();

    // App-lifetime display settings service (timezone, currency, theme + persistence).
    this.displaySettings = new AppDisplaySettings(this.appBus);

    // Created once — survive scenario rebuilds.
    this._statePanelView   = new StatePanelView({ displaySettings: this.displaySettings, appBus: this.appBus });
    this._scenarioTabView  = new ScenarioTabView();
    // typeRegistry: the AU CGT worksheet reads each disposal's currency off the
    // toolset manifest through it (design 91 §8.6 step 3).
    this._reportingService = new JournalReportingService({
      typeRegistry: ServiceRegistry.getInstance().typeRegistry,
    });
    this._taxDocModal      = new TaxDocumentModal();
    this._editModal        = new NodeEditModal();

    // Playback/slider state
    this.lastSliderValue = 0;
    this._currentDate    = null;

    this._wbShell = null;
  }

  // ── View lifecycle ────────────────────────────────────────────────────────

  initView() {
    const container = document.getElementById('workbench-root');
    if (!container) {
      console.error('WorkbenchApp: #workbench-root element not found');
      return;
    }

    let firstVisit = false;
    try { firstVisit = localStorage.getItem(STORAGE_KEY) == null; } catch { /* private mode */ }

    this._wbShell = new WorkbenchShell({
      defaultLayout: FINANCE_DEFAULT_LAYOUT,
      plugins:       FINANCE_PLUGINS,
      storageKey:    STORAGE_KEY,
    });
    this._wbShell.init(container);
    // The default layout is EVERY panel — the universe the views close panels out of, not
    // somewhere to start. A first visit opens in a task view instead.
    if (firstVisit) this._applyTemplateKey(`builtin:${FINANCE_INITIAL_VIEW}`);

    // Give the tax modal access to the workbench runtime so drill-down buttons work.
    this._taxDocModal.runtime = this._wbShell.runtime;

    // The State view renders on every sim step and is cleared on every rebuild, whether
    // or not the State, Chart or Action Detail tabs are open, so it gets the RUNTIME's
    // hosts (see WorkbenchRuntime.paneHost), never document lookups. Before initLiveState()
    // below, so the filter and collapse controls are wired even when the State tab starts
    // closed.
    const rt = this._wbShell.runtime;
    this._statePanelView.setHosts({
      state:        rt.paneHost('liveStatePanel', STATE_PANEL_HOST).inner,
      actionDetail: rt.paneHost('actionPanelDetails', ACTION_DETAIL_HOST).inner,
      chart:        chartHost(rt).outer,
    });

    // Activate the journal-report plugin pane whenever a drill-down fires.
    this._wbShell.runtime.bus.subscribe(WB_EVENTS.JOURNAL_REPORT_OPEN, () => {
      this._wbShell.activatePlugin('journal-report');
    });

    // Activate the cross-action-query panel when ActionDetail fires the event.
    this._wbShell.runtime.bus.subscribe(WB_EVENTS.CROSS_ACTION_QUERY_OPEN, () => {
      this._wbShell.activatePlugin('cross-action-query');
    });

    // Re-render the Scenario panel's params list when a non-UI writer edits the
    // active scenario's param values in place — today the MPC harvest (design 39
    // §13.5). The panel holds that array by reference, so the values would
    // otherwise change underneath it while the editors keep showing the old ones.
    this._wbShell.runtime.bus.subscribe(WB_EVENTS.PARAMS_CHANGED, () => {
      this.scenarioTabPresenter?.refreshParams();
    });

    // Any panel can ask for a field's history (design 101 W-D7); the State panel owns
    // the modal. The Watchlist panel's row click is the first asker.
    this._wbShell.runtime.bus.subscribe(WB_EVENTS.FIELD_HISTORY_OPEN, ({ path }) => {
      if (path) this._statePanelView.openFieldHistory(path);
    });

    // Any panel can ask for another to be shown (the Farm MC panel opens its results).
    this._wbShell.runtime.bus.subscribe(WB_EVENTS.PANEL_OPEN, ({ id }) => {
      if (id) this._wbShell.activatePlugin(id);
    });

    // Farm MC Results replays a path, and its badge clears it (design 134 §17.12).
    this._wbShell.runtime.bus.subscribe(WB_EVENTS.FARM_MC_REPLAY, (msg) => this._replayFarmPath(msg));
    this._wbShell.runtime.bus.subscribe(WB_EVENTS.FARM_MC_REPLAY_CLEAR, () => this.clearFarmReplay());

    // Show action detail when a row in the cross-action-query panel is clicked.
    this._wbShell.runtime.bus.subscribe(WB_EVENTS.ACTION_ENTRY_OPEN, ({ entry }) => {
      this._statePanelView.showNodeDetail(entry);
      this._wbShell.activatePlugin('action-detail');
    });

    // Bridge app bus → workbench bus so plugins can subscribe without a direct
    // reference to AppDisplaySettings.
    this.appBus.subscribe(APP_EVENTS.DISPLAY_SETTINGS_CHANGED, (event) => {
      this._wbShell.runtime.bus.publish({
        type:     WB_EVENTS.DISPLAY_SETTINGS_CHANGED,
        settings: event,
      });
    });

    // The `?` beside a param label or group header → the Help panel (design 108 §8).
    // Wired here rather than in ScenarioTabPresenter because the presenter holds the
    // SERVICE bus, and this is a workbench-UI event; the view stays ignorant of both.
    this._scenarioTabView.onOpenHelp = (ref) => this._openHelp(ref);

    // The toolbar's `?` help button, which until now was wired to nothing at all — it
    // has sat in the markup since before the workbench, pointing at the five-line
    // `public/help/main.htm` that nothing ever referenced (design 108 §2). It opens the
    // Help panel on the active tab.
    document.getElementById('btnHelp')?.addEventListener('click', () => {
      this._wbShell.activatePlugin('help');
    });

    // The header's Panels menu — the way back to a closed tab short of resetting the
    // whole layout.
    const panelsBtn = document.getElementById('btnPanels');
    if (panelsBtn) {
      this._panelMenu = new PanelMenu({
        shell: this._wbShell, button: panelsBtn, footerActions: () => this._templateMenuActions(),
      });
    }

    // Bind scenario tab view now that ScenarioPlugin DOM exists
    // Runtime-owned hosts, so the Scenario and Parameters controls are wired even when
    // those tabs start closed (see WorkbenchRuntime.paneHost).
    this._scenarioTabView.setHosts([
      this._wbShell.runtime.paneHost('scenarioPane', SCENARIO_PANEL_HOST).inner,
      this._wbShell.runtime.paneHost('parametersPane', PARAMETERS_PANEL_HOST).inner,
    ]);
    this._scenarioTabView.bind();

    this._wireSimControls();
    this._wireTemplates();

    // Wire the State panel's controls. They live in the runtime's host (setHosts above),
    // so this works whether or not the State tab is open.
    this._statePanelView.initLiveState();
  }

  // ── Scenario lifecycle ────────────────────────────────────────────────────

  /**
   * Every `?` in the app → the Help panel: a param label, a group header, an edit-form
   * field, an MC or Optimize variable row. `ref` is a HELP_OPEN payload.
   *
   * Activate BEFORE publishing: the panel subscribes on its first mount, so a publish to
   * a never-mounted Help tab would be delivered to nobody. Activating first also means the
   * TAB_ACTIVATED it triggers (which the panel ignores for its own id) cannot land after
   * the HELP_OPEN and overwrite it.
   */
  _openHelp(ref) {
    this._wbShell?.activatePlugin('help');
    this._wbShell?.runtime.bus.publish({ type: WB_EVENTS.HELP_OPEN, ...ref });
  }

  /**
   * The DOM host for a panel, from the runtime rather than from the document.
   *
   * `getElementById` was wrong here for a reason that is easy to re-introduce: a workbench
   * plugin's `render()` runs on its first MOUNT, so a tab the user has CLOSED contributes
   * no DOM — and the components below are built at `initScenario()` whether or not anyone
   * is looking at them. Eleven panels used to hand `null` into a constructor that
   * dereferences it, and the throw was uncaught at boot, taking the scenario list with it.
   * See `WorkbenchRuntime.paneHost`.
   */
  _paneHost(id, opts) {
    return this._wbShell.runtime.paneHost(id, opts).inner;
  }

  initScenario() {
    //TODO Clean up for #146
    const registry = ServiceRegistry.getInstance();
    registry.scenarioRegistry.loadPrebuilt(this._prebuiltScenarios);

    // ── Config graph (visual node canvas + filter bar) ────────────────────────
    this.configGraphView = new ConfigGraphView({
      parent:                  null,
      graph:                   registry.graph,
      graphQueryApi:           registry.graphQueryApi,
      // From the runtime, not `getElementById`: the element exists from boot, whereas
      // the Graph PANEL only renders its DOM on first mount — so a saved layout with that
      // tab closed used to hand `null` to a view that dereferences it (see `graphHost()`).
      graphRoot:               this._wbShell.runtime.graphHost().root,
      displayNodeStateChanges: (changes) => this._statePanelView.showNodeStateChanges(changes),
      bus:                     registry.bus,
      displaySettings:         this.displaySettings,
      appBus:                  this.appBus,
    });

    this.configPresenter = new GraphBuilderPresenter({
      graphRenderer:  this.configGraphView.graphRenderer,
      eventService:   registry.eventService,
      handlerService: registry.handlerService,
      actionService:  registry.actionService,
      reducerService: registry.reducerService,
      onEditNode:     (node) => this._openNodeInInspector(node),
    });
    // #348 — a reset (TimeControls, over the app bus) clears the nodes' execution layer.
    this._unsubExecLayerReset?.();
    this._unsubExecLayerReset = wireExecutionLayerReset(this.appBus, {
      eventService:   registry.eventService,
      handlerService: registry.handlerService,
      actionService:  registry.actionService,
      reducerService: registry.reducerService,
    });

    //TODO This should be put into the builder-presenter too
    // Breakpoint listener: delegate to animator once it is created.
    this.configPresenter._graphRenderer.registerBreakpointChangeListener((node) => {
      this._animator?.toggleBreakpoint(node);
    });

    // ── People / Accounts controllers ────────────────────────────────────────
    const peopleController   = new PeopleController({ personService: registry.personService });
    const accountsController = new AccountsController({ accountService: registry.accountService });

    // ── Configuration list (left panel) ──────────────────────────────────────
    this.configList = new ConfigurationListComponent({
      parent:        this,
      container:     this._paneHost('configGroupNodes'),
      graphQueryApi: registry.graphQueryApi,
      bus:           registry.bus,
      // Design 94 step 10. Securities are cfg data on the scenario record, not service
      // records on the config graph (see `scenario-securities.js` for why), so the list
      // is handed its rows rather than querying the graph for a kind nothing registers.
      // `kind` is stamped here because it is what the modal's editor factory dispatches
      // on — the rows are plain specs everywhere else.
      itemsByKind: {
        security: () => listScenarioSecurities(registry.scenarioService?.getActive?.())
          .map(sec => ({ ...sec, kind: 'security', name: sec.name || sec.symbol || sec.id })),
        // Design 143 phase 1a. The household's moves; any row opens the whole table, because
        // whether a move is valid depends on the moves before it.
        'residency-move': () => listScenarioResidencyMoves(registry.scenarioService?.getActive?.())
          .map(m => ({ ...m, kind: 'residency-move',
            name: `Move to ${m.country} — ${m.date ?? '?'}${m.usState ? ` (${m.usState})` : ''}` })),
        // Design 144 phase 1. The household's dependents; any row opens the whole table.
        dependent: () => listScenarioDependents(registry.scenarioService?.getActive?.())
          .map(d => ({ ...d, kind: 'dependent',
            name: `${d.name || d.id} — born ${d.birthDate ?? '?'}` })),
        // Issue #897. Income and returns from before the plan; any row opens the one form.
        'tax-history': () => {
          const t = listTaxHistory(registry.scenarioService?.getActive?.());
          const people = new Map(registry.graphQueryApi.getByKind('person').map(p => [p.id, p]));
          const toDate = (rows, cc) => rows.map(r => ({ id: `${cc}-${r.personId}`, kind: 'tax-history',
            name: `${cc} income to date — ${people.get(r.personId)?.name ?? r.personId}` }));
          return [...toDate(t.usIncomeToDate, 'US'), ...toDate(t.auIncomeToDate, 'AU'),
            ...t.usPriorReturns.map(r => ({ id: `prior-${r.year}`, kind: 'tax-history', name: `US return ${r.year}` }))];
        },
        // Design 116. A job is edited in its person's Jobs table, so a job row opens that
        // person (see onItemClick) rather than a form of its own.
        job: () => {
          const people = new Map(registry.graphQueryApi.getByKind('person').map(p => [p.id, p]));
          return listScenarioJobs(registry.scenarioService?.getActive?.()).map(j => ({
            ...j, kind: 'job',
            name: `${people.get(j.personId)?.name ?? j.personId} — ${j.startDate ?? 'start'} → ${j.endDate ?? 'open'}`,
          }));
        },
      },
    });

    this.configList.onItemClick = (node) => {
      if (node?.kind === 'job') {
        const person = registry.graphQueryApi.getByKind('person').find(p => p.id === node.personId);
        if (person) this._openNodeInInspector(person);
        return;
      }
      this._openNodeInInspector(node);
    };

    this.configList.onAddClick = (kind) => {
      if (kind === 'person') {
        this._editModal.open({ kind: 'person', id: null, name: 'New Person' });
      } else if (kind === 'account') {
        this._editModal.open({ kind: 'account', id: null, name: 'New Account' });
      } else if (kind === 'real-property') {
        this._editModal.open({ kind: 'real-property', id: null, name: 'New Property' });
      } else if (kind === 'collectible') {
        this._editModal.open({ kind: 'collectible', id: null, name: 'New Collectible' });
      } else if (kind === 'company') {
        this._editModal.open({ kind: 'company', id: null, name: 'New Company Equity' });
      } else if (kind === 'bequest') {
        this._editModal.open({ kind: 'bequest', id: null, name: 'New Inheritance' });
      } else if (kind === 'security') {
        this._editModal.open({ kind: 'security', id: null, name: 'New Security' });
      } else if (kind === 'residency-move') {
        this._editModal.open({ kind: 'residency-move', id: null, name: 'Residency Moves' });
      } else if (kind === 'dependent') {
        this._editModal.open({ kind: 'dependent', id: null, name: 'Dependents' });
      } else if (kind === 'tax-history') {
        this._editModal.open({ kind: 'tax-history', id: null, name: 'Tax History' });
      } else if (kind === 'job') {
        // A job belongs to a person and is added in their Jobs table: open the first one.
        const person = registry.graphQueryApi.getByKind('person')[0];
        if (person) this._editModal.open(person);
      } else {
        const newNode = this.configPresenter.createNode(kind, null);
        this._editModal.open(newNode);
      }
    };

    // ── Shared editor factory (used by modal and inspector panel) ─────────────
    // Param↔field linking (design/32): build a fresh links index per editor open
    // from the active scenario's params, plus the callbacks an editor uses to
    // write a linked field's param and to jump to it in the Scenario panel.
    const paramLinkProps = () => ({
      links: new ParamFieldLinks(this.scenarioTabPresenter?.getActiveParams?.() ?? []),
      onParamChange: () => this.scenarioTabPresenter?.refreshParams(),
      onOpenParam: (p) => {
        this._editModal?.close();
        this._wbShell?.activatePlugin('scenario');
        this.scenarioTabPresenter?.revealParam(p);
      },
    });

    const buildEditor = (node, container) => {
      if (node?.kind === 'person') {
        const editor = new PersonEditor({
          container,
          node,
          // Design 95 §17 phase 10. The payroll section shows each election's
          // INHERITED household value as placeholder text, and offers the wage-split
          // destinations from the sibling accounts.
          // `scenarioParamValues` and NOT `getActive().parameters`: a scenario
          // carries its params in TWO stores, and the flat bag alone reads "unset"
          // for every toolset default on a freshly compiled scenario (230 typed
          // params against 70 bag entries on the reference plan, with every
          // design-95 election among the missing ones). Every "inherit 10%" hint
          // would then degrade to "inherit (unset)" — a placeholder that is not
          // wrong so much as silently useless.
          householdParams: scenarioParamValues(registry.scenarioService.getActive()),
          accounts:        registry.graphQueryApi.getByKind('account'),
          // Design 116 §7 — jobs are scenario data (`scenario-jobs.js`), not a service
          // record, so the editor is handed this person's rows and the save writes them
          // back to the ACTIVE SCENARIO RECORD. Like securities, they reach the run on
          // the next Rebuild.
          jobs:            node?.id
            ? listPersonJobs(registry.scenarioService?.getActive?.(), node.id) : [],
          bonuses:         node?.id
            ? listPersonBonuses(registry.scenarioService?.getActive?.(), node.id) : [],
          ...paramLinkProps(),
          onSave: (data) => {
            const { jobs = [], bonuses = [], ...personData } = data;
            const scenario = registry.scenarioService?.getActive?.() ?? null;
            // Validate the jobs BEFORE touching the person, so a refused edit commits
            // nothing. The person id is not known yet for a new person, so a placeholder
            // stands in for the check.
            try {
              if (scenario && jobs.length > 0) {
                replacePersonJobs({ jobs: [] }, personData.id ?? '__new__', jobs);
              }
            } catch (e) {
              window.alert(`Jobs:\n${e.message}`);
              return;
            }
            // Bonuses are checked against the jobs as they will be saved, for the same
            // reason: a bonus outside every USD job would stop the scenario loading.
            try {
              if (scenario && bonuses.length > 0) {
                replacePersonBonuses({ bonuses: [] },
                  { ...(node ?? {}), ...personData, id: personData.id ?? '__new__' },
                  bonuses, jobs);
              }
            } catch (e) {
              window.alert(`Bonuses:\n${e.message}`);
              return;
            }
            let personId = personData.id;
            if (personId) {
              const { id, ...changes } = personData;
              peopleController.update(id, changes);
            } else {
              personId = peopleController.create(personData)?.id ?? null;
            }
            if (scenario && personId) {
              replacePersonJobs(scenario, personId, jobs);
              replacePersonBonuses(scenario, { ...(node ?? {}), ...personData, id: personId },
                bonuses, jobs);
            }
            this._persistRecordEdits();
            this._editModal.close();
            this.configList?.render();
          },
          onDelete: (id) => {
            peopleController.delete(id);
            // A job naming no person fails the next load (design 116 §4.6).
            deletePersonJobs(registry.scenarioService?.getActive?.(), id);
            deletePersonTaxHistory(registry.scenarioService?.getActive?.(), id);   // likewise
            this._persistRecordEdits();
            this._editModal.close();
            this.configList?.render();
          },
        });
        editor.render();
        return editor;
      }

      if (node?.kind === 'account') {
        const people = registry.graphQueryApi.getByKind('person');
        const realProperties = registry.graphQueryApi.getByKind('real-property');
        // Prime rates (design 56) — the cash rate field edits an absolute (Prime +
        // spread) and stores the spread, so it needs the CURRENT per-country Prime.
        const primeRates = _primeRates(registry);
        const editor = new AccountEditor({
          container,
          node,
          people,
          realProperties,
          // Sibling accounts back the loan "Payment Source" picker (design 54 P4).
          accounts: registry.graphQueryApi.getByKind('account'),
          primeRates,
          // Design 94 step 9 — the security picker's option list. The SAME composition
          // ScenarioLoader projects into `state.securities`, via the one shared builder,
          // so the picker cannot offer an instrument the run does not have.
          securities: scenarioSecurityRegistry(registry?.scenarioService?.getActive?.()),
          // Design 99 P3 — the plan's CURRENT market returns, for the read-only expected
          // return the editor derives from the holdings (an account has no rate of its own).
          marketRates: marketRatesOf(registry?.scenarioService?.getActive?.()),
          ...paramLinkProps(),
          onSave: (data) => {
            if (data.id) {
              const { id, type: _type, ...changes } = data;
              accountsController.update(id, changes);
            } else {
              accountsController.create(data);
            }
            this._persistRecordEdits();
            this._editModal.close();
          },
          onDelete: (id) => {
            accountsController.delete(id);
            this._persistRecordEdits();
            this._editModal.close();
          },
          onHistory: (account) => {
            const journal = this.scenario?.sim?.journal;
            const entries = journal
              ? accountsController.getHistory(account.id, journal)
              : [];
            this._showAccountHistory(entries, account.name, account.currency?.symbol ?? '$');
          },
        });
        editor.render();
        return editor;
      }

      if (node?.kind === 'real-property') {
        const people   = registry.graphQueryApi.getByKind('person');
        const accounts = registry.graphQueryApi.getByKind('account');
        // Prime rates (design 56) — the mortgage rate field edits an absolute (Prime +
        // spread) and stores the spread, so it needs the CURRENT per-country Prime.
        const primeRates = _primeRates(registry);
        const editor = new RealPropertyEditor({
          container,
          node,
          people,
          accounts,
          primeRates,
          ...paramLinkProps(),
          onSave: (data) => {
            // Map the editor's currency code to a {code,symbol} descriptor (or
            // null → registerAsset falls back to country). Design 10 §Phase 5.
            data.currency = _assetCurrency(data.currency);
            if (data.id) {
              const { id, ...changes } = data;
              registry.realPropertyService.updateProperty(id, changes);
            } else {
              const prop = new RealProperty(data.value ?? 0, data);
              registry.realPropertyService.createProperty(prop);
            }
            this._persistRecordEdits();
            this._editModal.close();
          },
          onDelete: (id) => {
            registry.realPropertyService.deleteProperty(id);
            this._persistRecordEdits();
            this._editModal.close();
          },
        });
        editor.render();
        return editor;
      }

      if (node?.kind === 'collectible') {
        const people   = registry.graphQueryApi.getByKind('person');
        const accounts = registry.graphQueryApi.getByKind('account');
        const editor = new CollectibleEditor({
          container,
          node,
          people,
          accounts,
          ...paramLinkProps(),
          onSave: (data) => {
            data.currency = _assetCurrency(data.currency);
            if (data.id) {
              const { id, ...changes } = data;
              registry.collectibleService.updateCollectible(id, changes);
            } else {
              const col = new Collectible(data.value ?? 0, data);
              registry.collectibleService.createCollectible(col);
            }
            this._persistRecordEdits();
            this._editModal.close();
          },
          onDelete: (id) => {
            registry.collectibleService.deleteCollectible(id);
            this._persistRecordEdits();
            this._editModal.close();
          },
        });
        editor.render();
        return editor;
      }

      if (node?.kind === 'company') {
        const people   = registry.graphQueryApi.getByKind('person');
        const accounts = registry.graphQueryApi.getByKind('account');
        const editor = new CompanyEquityEditor({
          container,
          node,
          people,
          accounts,
          ...paramLinkProps(),
          onSave: (data) => {
            data.currency = _assetCurrency(data.currency);
            if (data.id) {
              const { id, ...changes } = data;
              registry.companyEquityService.updateCompanyEquity(id, changes);
            } else {
              const eq = new CompanyEquity(data.value ?? 0, data);
              registry.companyEquityService.createCompanyEquity(eq);
            }
            this._persistRecordEdits();
            this._editModal.close();
          },
          onDelete: (id) => {
            registry.companyEquityService.deleteCompanyEquity(id);
            this._persistRecordEdits();
            this._editModal.close();
          },
        });
        editor.render();
        return editor;
      }

      // ── design 94 step 10: the securities editor ──────────────────────────────
      //
      // Not a service record (see `scenario-securities.js`): the save writes straight to
      // the ACTIVE SCENARIO RECORD, which is design 15's source of truth and the only
      // place `cfg.securities` lives. Like every param edit, it reaches the running sim
      // on the next Rebuild — but it reaches the security PICKERS immediately, because
      // those read `scenarioSecurityRegistry(getActive())` at render time.
      if (node?.kind === 'security') {
        const scenario = registry.scenarioService?.getActive?.() ?? null;
        const editor = new SecurityEditor({
          container,
          node,
          existingIds: listScenarioSecurities(scenario).map(s => s.id),
          onSave: (spec) => {
            try {
              upsertScenarioSecurity(scenario, spec);
            } catch (e) {
              // The registry's own rules, surfaced where they can still be fixed. A
              // scenario that fails to build its registry does not open at all.
              window.alert(e.message);
              return;
            }
            this._persistRecordEdits();
            this._editModal.close();
            this.configList?.render();
            // The drawdown-order param resolves its options from this list at render
            // time (design 94 §10.2c), so a security authored here must show up there
            // without a Rebuild.
            this.scenarioTabPresenter?.refreshParams();
          },
          onDelete: (id) => {
            // Positions naming it are deliberately NOT rewritten — see
            // `deleteScenarioSecurity`. Say how many there are, because the lot keeps
            // pointing at an id that now resolves to nothing and silently falls back to
            // its own inline fields.
            const held = scenarioSecurityUsage(scenario, id);
            if (held.length) {
              const where = held.map(h => `${h.name} (${h.lots})`).join(', ');
              const ok = window.confirm(
                `${held.reduce((n, h) => n + h.lots, 0)} position(s) still name '${id}' — ${where}.\n\n`
                + 'They are not rewritten: a position is a position IN something, and changing that in '
                + 'place would relabel history (design 94 §11). Each will fall back to its own inline '
                + 'fields until you re-point it. Delete anyway?');
              if (!ok) return;
            }
            deleteScenarioSecurity(scenario, id);
            this._persistRecordEdits();
            this._editModal.close();
            this.configList?.render();
            this.scenarioTabPresenter?.refreshParams();
          },
        });
        editor.render();
        return editor;
      }

      // ── design 143 phase 1a: the residency-moves table ────────────────────────
      //
      // Scenario data like securities: the save writes the active scenario record and
      // reaches the run on the next Rebuild. The loader's checks run on Save, so a table
      // that would not load is refused here, with the reason, and the form stays open.
      if (node?.kind === 'residency-move') {
        const scenario = registry.scenarioService?.getActive?.() ?? null;
        const editor = new ResidencyMovesEditor({
          container,
          moves: listScenarioResidencyMoves(scenario),
          people: scenario?.persons ?? [],
          onSave: (rows) => {
            const problems = replaceScenarioResidencyMoves(scenario, rows);
            if (problems.length > 0) return problems;
            this._persistRecordEdits();
            this._editModal.close();
            this.configList?.render();
            this.scenarioTabPresenter?.refreshParams();
            return [];
          },
        });
        editor.render();
        return editor;
      }

      // ── design 144 phase 1: the dependents table ─────────────────────────────
      //
      // Scenario data like the residency moves: Save runs the loader's checks, writes the
      // active scenario record, and reaches the run on the next Rebuild.
      if (node?.kind === 'dependent') {
        const scenario = registry.scenarioService?.getActive?.() ?? null;
        const editor = new DependentsEditor({
          container,
          dependents: listScenarioDependents(scenario),
          onSave: (rows) => {
            const problems = replaceScenarioDependents(scenario, rows);
            if (problems.length > 0) return problems;
            this._persistRecordEdits();
            this._editModal.close();
            this.configList?.render();
            return [];
          },
        });
        editor.render();
        return editor;
      }

      // ── issue #897: income and returns from before the plan ──────────────────
      // Scenario data like the dependents: checked on Save, in the run on the next Rebuild.
      if (node?.kind === 'tax-history') {
        const scenario = registry.scenarioService?.getActive?.() ?? null;
        const people = registry.graphQueryApi.getByKind('person');
        const editor = new TaxHistoryEditor({
          container,
          tables:   listTaxHistory(scenario),
          people,
          show:     incomeToDateTables(scenario),
          simStart: scenario?.simStart ?? null,
          onSave: (tables) => {
            const problems = replaceScenarioTaxHistory(scenario, tables, people);
            if (problems.length > 0) return problems;
            this._persistRecordEdits();
            this._editModal.close();
            this.configList?.render();
            return [];
          },
        });
        editor.render();
        return editor;
      }

      if (node?.kind === 'bequest') {
        const people = registry.graphQueryApi.getByKind('person');
        // Design 63 §14: an active bequest's brokerage / property / collectible are
        // promoted to real records tagged with the bequest's stateKey. Surface them
        // (read-only) in the editor so they stay visible in context.
        const linkId = node?.stateKey ?? node?.id;
        const promotedAssets = [
          ...registry.accountService.getAll(),
          ...registry.realPropertyService.getAll(),
          ...registry.collectibleService.getAll(),
        ].filter(r => r.inherited && r.bequestId === linkId);
        const editor = new BequestEditor({
          container,
          node,
          people,
          promotedAssets,
          ...paramLinkProps(),
          onSave: (data) => {
            if (data.id) {
              const { id, ...changes } = data;
              registry.bequestService.updateBequest(id, changes);
            } else {
              registry.bequestService.createBequest(new Bequest(data));
            }
            this._persistRecordEdits();
            this._editModal.close();
          },
          onDelete: (id) => {
            registry.bequestService.deleteBequest(id);
            this._persistRecordEdits();
            this._editModal.close();
          },
        });
        editor.render();
        return editor;
      }

      // Graph nodes: event / handler / action / reducer
      return this.configPresenter._view.createAndRenderEditor(node, container);
    };

    /**
     * Every node edit form, with its help attached (design 111 §6).
     *
     * One wrapper rather than a call inside each of the eight editors: the modal and the
     * Nodes→Edit pane share this factory, so decorating here is the only place that
     * cannot be forgotten by the next editor added. It is deliberately not awaited — the
     * modal calls this synchronously and wants its editor back; the `?` and the tooltips
     * land a tick later, when the index resolves.
     */
    const editorFactory = (node, container) => {
      const editor = buildEditor(node, container);
      decorateNodeFields(container, node?.kind, {
        onOpenHelp: (ref) => this._openHelp(ref),
      });
      // The person form carries the Jobs table, whose cells are documented as `job`.
      if (node?.kind === 'person') {
        decorateNodeFields(container, 'job', { onOpenHelp: (ref) => this._openHelp(ref) });
      }
      return editor;
    };

    this._editModal.setEditorFactory(editorFactory);

    // ── Graph node inspector panel (left column EDIT sub-tab) ─────────────────
    this._graphNodeInspector = new GraphNodeInspectorPanel({
      container: this._paneHost('graphNodeEditPane'),
      onShowTab: () => this._showGraphEditTab(),
    });
    this._graphNodeInspector.setEditorFactory(editorFactory);

    // ── Graph node execution history (right column GRAPH group) ───────────────
    this._graphNodeExecHistory = new GraphNodeExecHistory({
      container:      this._paneHost('graphNodeHistoryPane'),
      graphRenderer:  this.configGraphView.graphRenderer,
      graphQueryApi:  registry.graphQueryApi,
      schemaRegistry: registry.schemaRegistry,
      appBus:         this.appBus,
    });

    this._graphNodeLineage = new GraphNodeLineage({
      container:     this._paneHost('graphNodeLineagePane'),
      graphQueryApi: registry.graphQueryApi,
    });

    // Wire node click → exec history + lineage panels
    this.configPresenter._graphRenderer.registerNodeClickListener((_evt, node) => {
      this._graphNodeExecHistory.showNode(node);
      this._graphNodeLineage.showNode(node);
    });

    // Scenario Tab
    const scenarioTabController = new ScenarioTabController({ scenarioService: registry.scenarioService });
    this.scenarioTabPresenter = new ScenarioTabPresenter({
      controller:    scenarioTabController,
      view:          this._scenarioTabView,
      bus:           registry.bus,
      initScenario:  () => { this.destroyScenario(); this.initScenario(); },
      editModal:     this._editModal,
    });

    // ── Build scenario ────────────────────────────────────────────────────────
    //This will create the active scenario
    this.scenario = registry.scenarioService.createActiveScenario();
    // Allocation sampling rides the run itself (design 82 §6): the panel reads what
    // was recorded as the sim advanced, so it never re-steps the primary sim and
    // never disturbs playback. Unconditional on purpose — ~45 cube builds per run is
    // not worth a mode the user can be in the wrong half of, and a panel whose empty
    // state reads "re-run with sampling on" is a panel people stop opening.
    // `withBalances` (design 89 §7 b) layers per-account balances onto the SAME record.
    // buildSim takes one sampler, and the alternative — having the spending panel
    // reconstruct closing balances from the journal — would make its flow-ties-to-stock
    // check compare the journal against itself. Sharing the sampler also means the two
    // panels read the same instant rather than two instants that agree.
    //
    // `seed` is normally null — "caller said nothing" — which lets the scenario's own
    // `randomSeed` parameter fill it in (ScenarioLoader._applyRandomSeed) and otherwise
    // falls back to 1. It is non-null ONLY while an MC/optimizer run is being replayed,
    // and that is the whole point of `_replaySeed`: every in-loop stochastic process (FX,
    // the yield curve, equity return paths, regime draws, house repairs) draws from
    // `sim.rng`, so a replay that did not carry the run's seed reproduced the run's
    // SCALARS on a DIFFERENT random path. A failing MC path replayed as a passing one,
    // with nothing on screen to say why — see _replayMcRun.
    this.scenario.buildSim({
      seed: this._activeReplaySeed(),
      sampler: withBalances(createAllocationSampler({
        displayNameFor: (stateKey) => registry.schemaRegistry.displayNameFor(stateKey),
      })),
      samplerCadence: 'year-boundary',
      // Step back and the slider rewind undo events rather than replay from the start
      // (design 139); the log replaces the periodic history checkpoints.
      undo: true,
    });

    // Design 15: the active scenario cfg is the single source of truth. Defaults
    // are materialized once at registry registration; Rebuild reads whatever the
    // user has saved/edited. ScenarioLoader dispatches to deserializeGraph() (if
    // cfg carries a saved graph snapshot) or toolset compilation.
    const activeConfig = registry.scenarioService.getActive();
    // Remember which cfg is loaded into the services so destroyScenario() harvests
    // in-flight edits back into THIS scenario, even after the active pointer moves
    // to a different scenario on a switch (prevents cross-scenario holdings leak).
    this._loadedCfg = activeConfig;
    // A saved scenario can carry a value the compiler REJECTS rather than repairs — a
    // non-unit allocation mix is the one that happens (design 61 §12.2 Q3). That throw
    // escapes the whole boot path, leaving a blank page whose only diagnosis is a
    // console stack, and the params editor that could fix the value never renders. So
    // the failure gets a surface of its own: it stops the boot (a half-compiled graph
    // must never be presented as a run) and hands over a repair + scenario switcher.
    try {
      new ScenarioLoader().load(activeConfig, registry);
    } catch (err) {
      console.error('[WorkbenchApp] scenario failed to load', err);
      showScenarioLoadError({
        error: err,
        config: activeConfig,
        scenarioRegistry: registry.scenarioRegistry,
      });
      throw err;
    }

    // Display-currency conversion (design 10 §Phase 4): give the schema registry
    // the active display currency and a live rate source (the current sim state
    // carries effectiveExchangeRates). Set each rebuild so the closure tracks the
    // freshly built sim; the registry itself persists across rebuilds.
    registry.schemaRegistry.displaySettings   = this.displaySettings;
    registry.schemaRegistry.rateStateProvider = () => this.scenario?.sim?.state ?? null;
    // Real value basis (design 79 §3): a value formatted `{ at: <date> }` deflates by the
    // run's own price level at that date, recovered from the journal's accumulator diffs.
    registry.schemaRegistry.priceLevelSource = liveJournalPriceLevels(
      () => this.scenario?.sim?.journal ?? null,
      {
        fallbackLevel: cc => this.scenario?.sim?.state?.inflationAccumulator?.[cc] ?? null,
        fallbackRate:  () => this.scenario?.sim?.state?.effectiveExchangeRates?.USD_AUD ?? null,
      },
    );
    this._labelValueBasis(this.scenario.simStart);

    //TODO this should be wired to a bus event (AND removed from constructor of tab presenter)
    this.scenarioTabPresenter._refresh();

    this._statePanelView.schemaRegistry = registry.schemaRegistry;
    this._statePanelView.typeRegistry   = registry.typeRegistry;
    this._statePanelView.journal        = this.scenario.sim.journal;
    this._statePanelView.executionGraph = this.scenario.sim.executionGraph;
    const fieldStore = new FieldSeriesStore();
    fieldStore.simulationHistory = this.scenario.sim.history;
    fieldStore.undoLog = this.scenario.sim.undoLog;
    this.scenario.sim.bus.subscribe('SIM_REWOUND', (msg) => fieldStore.rewound(msg));
    this._statePanelView.fieldSeriesStore = fieldStore;
    this._statePanelView.onOpenNode     = (nodeId) => {
      const node = registry.graph.getNode(nodeId);
      if (node) this._editModal.open(node);
    };
    this._statePanelView.onShowActionDetail = () => {
      this._wbShell?.activatePlugin('action-detail');
    };
    this._statePanelView.onOpenCrossActionQuery = (field, actionType) => {
      this._wbShell?.runtime.bus.publish({ type: WB_EVENTS.CROSS_ACTION_QUERY_OPEN, field, actionType });
    };

    // ── Visualization views ───────────────────────────────────────────────────
    const eventColors = new Map(
      registry.eventService.getAll()
        .filter(e => e.enabled && e.interval)
        .map(e => [e.type, e.color])
        .filter(([, c]) => c)
    );

    // Design 101 R2: one FieldFormatter over the one stamped registry (R-9) gives the
    // chart its series kinds, legend/chip labels and tooltip values. The State panel
    // builds its own over the same registry.
    const fieldFormatter = new FieldFormatter({
      registry:      registry.schemaRegistry,
      stateProvider: () => this.scenario?.sim?.state ?? null,
    });
    const chartController = new ChartController();
    const chartView = new ChartView({
      formatter: fieldFormatter,
      container: chartHost(this._wbShell.runtime).inner,
      simStart:  this.scenario.simStart,
      simEnd:    this.scenario.simEnd,
      series:    this.chartSeries ?? undefined,
      // Display-currency conversion (design 10 §Phase 4)
      appBus:            this.appBus,
      schemaRegistry:    registry.schemaRegistry,
      currencyConverter: registry.currencyConverter,
      displaySettings:   this.displaySettings,
      rateStateProvider: () => this.scenario?.sim?.state ?? null,
    });
    this.chartPresenter = new ChartPresenter({ controller: chartController, view: chartView });
    this.chartPresenter.fieldStore = fieldStore;   // read to backfill a path when it is charted
    this.chartPresenter.formatter  = fieldFormatter;
    this.chartPresenter.startViz();
    // Design 133 — the years this run replays history in order (a pinned start year, or a
    // replayed rolling path's): shaded, so a reader sees which part of the chart is 1966.
    const runParams = Array.isArray(this.scenario.params)
      ? Object.fromEntries(this.scenario.params.map(p => [p.name, p.value]))
      : (this.scenario.params ?? {});
    const pinned = pinnedHistorySpan(runParams, this.scenario.simStart, this.scenario.simEnd);
    if (pinned) {
      const span = pinned.toYear > pinned.startYear ? `${pinned.startYear}–${pinned.toYear}` : `${pinned.startYear}`;
      this.chartPresenter.addBand('bootstrap_pinned', { label: `History ${span} in order`, from: pinned.from, to: pinned.to });
    }

    // Design 101 W2: the scenario's watchlists drive the chart (the active list's
    // charted entries), full-resolution capture (every entry of every list), and the
    // State panel checkboxes (membership of the active list). The model seeds
    // "Overview" = [net worth] for a scenario with none (§5.4), replacing D15's seed.
    this._watchCapture = new WatchCapture({ fieldStore });
    this._watchCapture.wireSimBus(this.scenario.sim.bus);
    this._watchlists = new WatchlistController({
      cfg:        activeConfig,
      chart:      this.chartPresenter,
      fieldStore,
      capture:    this._watchCapture,
      statePanel: this._statePanelView,
      bus:        this._wbShell?.runtime.bus ?? null,
    });
    this._statePanelView.isPathWatched     = (path) => this._watchlists.isWatched(path);
    this._statePanelView.onWatchToggle     = (path, on) => this._watchlists.toggleWatched(path, on);
    this._statePanelView.onWatchlistSelect = (id) => this._watchlists.selectList(id);
    // Chip ✕ un-charts; the field stays watched and its checkbox stays checked (W-D5).
    this.chartPresenter.onChipRemove = (path) => this._watchlists.uncharted(path);
    if (this._wbShell) this._wbShell.runtime.watchlist = this._watchlists.facade();
    this._watchlists.start();

    this.timelinePresenter = new TimelinePresenter({
      controller:    new TimelineController(),
      view:          new TimelineView({ container: this._paneHost('timelineContainer', { outerClass: 'wb-pane-host', innerClass: 'tl-container' }) }),
      appBus:        this.appBus,
      onDetail:      (entry) => this._statePanelView.showNodeDetail(entry),
      onTaxDocument: (entry, journal) => {
        const doc = this._reportingService.generate(entry, journal);
        if (doc) this._taxDocModal.open(doc);
      },
      onRewind: (date) => {
        const pct     = (date.getTime() - this.scenario.simStart.getTime()) /
            (this.scenario.simEnd.getTime() - this.scenario.simStart.getTime());
        const clamped = Math.max(0, Math.min(1, pct));
        this.timeControls.rewindTo(clamped);
        const sliderVal    = Math.round(clamped * 100);
        $('timeSlider').value = sliderVal;
        this.lastSliderValue  = sliderVal;
      },
      onNavigateToNode: (nodeId) => {
        const node = registry.graph.getNode(nodeId);
        if (node) this._editModal.open(node);
      },
      displaySettings: this.displaySettings,
    });
    this.timelinePresenter.attach(this.scenario.sim.journal);
    this.timelinePresenter.schemaRegistry = registry.schemaRegistry;
    // Display-currency conversion of on-screen amounts (design 10 §Phase 4)
    this.timelinePresenter.currencyConverter = registry.currencyConverter;
    this.timelinePresenter.rateStateProvider = () => this.scenario?.sim?.state ?? null;
    this.timelinePresenter.typeRegistry      = registry.typeRegistry;
    // Tax-document modal converts amounts to the display currency (design 10 §Phase 4)
    this._taxDocModal.schemaRegistry = registry.schemaRegistry;

    this.timeControls = new TimeControls({
      scenario:        this.scenario,
      timelineView:    this.timelinePresenter,
      chartView:       this.chartPresenter,
      timeLabel:       $('timeLabel'),
      timeSlider:      $('timeSlider'),
      displaySettings: this.displaySettings,
      appBus:          this.appBus,
      onReset: (date, state) => {
        this._animator?.updateDashCards(date);
        this._statePanelView.updateStatePanel(date, state);
      },
    });
    // Expose the live time controls to plugins (e.g. the MPC cockpit drives the
    // real clock through this — design 39 Step 5a). Re-assigned each rebuild
    // since TimeControls is recreated, while the runtime persists.
    this._wbShell.runtime.timeControls = this.timeControls;

    // ── Simulation animator ───────────────────────────────────────────────────
    this._animator = new SimulationAnimator({
      scenario:        this.scenario,
      timeControls:    this.timeControls,
      statePanelView:  this._statePanelView,
      chartView:       this.chartPresenter,
      graphRenderer:   this.configPresenter._graphRenderer,
      displaySettings: this.displaySettings,
      appBus:          this.appBus,
      dashCardsRoot:   this._paneHost('dashCards', DASHBOARD_HOST),
    });

    this._animator.toggleBreakpoint();
    this._animator.wireSimBus(this.scenario.sim.bus);
    this._graphNodeExecHistory?.wireSimBus(this.scenario.sim.bus);
    this._graphNodeLineage?.wireSimBus(this.scenario.sim.bus);

    // Track _currentDate for subclass access. Subscribes to the per-run sim bus,
    // which is discarded (with this subscription) on the next Rebuild.
    this.scenario.sim.bus.subscribe(`EXECUTION_${EXECUTION_PHASES.BEGIN}`, { kind: EXECUTION_KINDS.EVENT }, ({ date }) => {
      this._currentDate = new Date(date);
    });

    this._animator.updateDashCards(this.scenario.simStart);

    $('timeSlider').value      = 0;
    this.lastSliderValue       = 0;
    this._currentDate          = this.scenario.simStart;
    $('timeLabel').textContent = this.displaySettings.formatDate(this.scenario.simStart);

    // ── Monte Carlo ───────────────────────────────────────────────────────────
    this.mcPresenter = new MonteCarloPresenter({
      controller: new MonteCarloController(),
      view:       new MonteCarloView({ hostFor: (id) => this._paneHost(id, { innerClass: '' }) }),
      scenario:   this.scenario,
      appBus:     this.appBus,
      onOpenHelp: (ref) => this._openHelp(ref),
    });
    this.mcPresenter.onReplayRun = (run) => this._replayMcRun(run);
    this.mcPresenter.onClearReplaySeed = () => this.clearReplaySeed();
    // The iterations and telemetry options are the user's, not the plan's: every scenario.
    if (this._mcControlsCarry) this.mcPresenter.restoreRunControls(this._mcControlsCarry);
    // Hand back the batch the previous presenter was showing (see destroyScenario).
    // Scoped to the scenario it was run on: a batch describes ONE plan, and re-presenting
    // it under a different scenario's name would be a chart that lies about its subject.
    // The baseline goes first so the restored result renders against it. Same scoping:
    // a baseline from another scenario is a different plan, not a lever on this one.
    if (this._mcBaselineCarry?.scenarioId === (activeConfig?.id ?? null)) {
      this.mcPresenter.restoreBaseline(this._mcBaselineCarry.baseline);
    } else {
      this._mcBaselineCarry = null;
    }
    if (this._mcResultCarry?.scenarioId === (activeConfig?.id ?? null)) {
      this.mcPresenter.restoreResult(this._mcResultCarry.result, this._activeReplaySeed());
    } else {
      this._mcResultCarry = null;
    }
    // After the batch, so a grid that was on screen is what shows again.
    if (this._mcGridCarry?.scenarioId === (activeConfig?.id ?? null)) {
      this.mcPresenter.restoreGrid(this._mcGridCarry.state, this._activeReplaySeed());
    } else {
      this._mcGridCarry = null;
    }

    // ── Scenario Compare ─────────────────────────────────────────────────────
    const comparePaneEl = this._paneHost('scenarioComparePane');
    if (comparePaneEl) {
      this.comparePresenter = new ScenarioComparePresenter({
        containerEl:      comparePaneEl,
        scenarioRegistry: registry.scenarioRegistry,
      });
    }

    // ── Decision Graph ────────────────────────────────────────────────────────
    const dgConfigEl   = this._paneHost('dgConfigPane');
    const dgResultsEl  = this._paneHost('dgResultsPane');
    if (dgConfigEl && dgResultsEl) {
      this.dgPresenter = new DecisionGraphPresenter({
        configContainerEl:  dgConfigEl,
        resultsContainerEl: dgResultsEl,
        dgRegistry:         registry.dgRegistry,
        scenarioRegistry:   registry.scenarioRegistry,
        resultStorage:      registry.dgResultStorage,
      });
      this.dgPresenter.onCompareLeaf = async (leafEntry, baseEntry) => {
        if (this.comparePresenter) {
          await this.comparePresenter.compareDirect(baseEntry, leafEntry);
          this._wbShell?.activatePlugin('scenario-compare');
        }
      };
    }

    // ── Optimization ──────────────────────────────────────────────────────────
    this.optPresenter = new OptimizationPresenter({
      controller: new OptimizationController(),
      view:       new OptimizationView({ hostFor: (id) => this._paneHost(id, { innerClass: '' }) }),
      scenario:   this.scenario,
      appBus:     this.appBus,
      onOpenHelp: (ref) => this._openHelp(ref),
    });
    this.optPresenter.onApplyCandidate = (params) => this._applyOptCandidate(params);

    // Send Scenario Ready Message to the sim bus
    registry.bus.publish(new BusMessage({ type: SIMULATION_BUS_MESSAGES.SCENARIO_READY, date: this.scenario.simStart }));

    // ── Workbench wiring ──────────────────────────────────────────────────────
    const runtime = this._wbShell?.runtime;
    if (!runtime || !this.scenario) return;

    // Publish SCENARIO_READY so PerfPlugin and other bus-aware plugins can wire up.
    runtime.scenarioReady(this.scenario);

    // When a graph node is clicked, also focus the exec-history plugin.
    this.configPresenter?._graphRenderer?.registerNodeClickListener(() => {
      this._wbShell?.activatePlugin('exec-history');
    });

    // Bridge sim-bus BREAKPOINT_HIT → workbench bus so timeline/graph plugins react.
    // Subscribes to the per-run sim bus, discarded with it on the next Rebuild.
    this.scenario.sim.bus.subscribe('BREAKPOINT_HIT', (msg) => {
      runtime.breakpointHit({
        nodeId: msg.nodeId,
        stage:  msg.stage,
        date:   msg.date,
        kind:   msg.kind,
      });
      // Highlight the last journaled action row in the timeline (the entry just before pause).
      const journal = this.scenario?.sim?.journal?.journal;
      if (journal?.length > 0) {
        const lastSeq = journal[journal.length - 1].seq;
        this.timelinePresenter?._view?.highlightBreakpoint(lastSeq);
      }
    });
  }

  /**
   * Destroy all existing data, prepare for initScenario().
   * Clears config + execution layers so ScenarioLoader starts with a fresh graph.
   */
  destroyScenario() {
    const registry = ServiceRegistry.getInstance();

    // Carry the Monte Carlo batch across the rebuild. Every panel is recreated by
    // initScenario, so without this the results disappear the moment the user replays a
    // run from them — which is precisely when they still want the list to compare against.
    // Keyed to the scenario it was run on (`_loadedCfg`, not getActive(), for the same
    // reason the harvest below is).
    const mcResult = this.mcPresenter?.getLastResult?.();
    if (mcResult) this._mcResultCarry = { result: mcResult, scenarioId: this._loadedCfg?.id ?? null };
    // Unconditional, unlike the result: a baseline the user cleared must stay cleared.
    if (this.mcPresenter) {
      const baseline = this.mcPresenter.getBaseline?.() ?? null;
      this._mcBaselineCarry = baseline ? { baseline, scenarioId: this._loadedCfg?.id ?? null } : null;
      const gridState = this.mcPresenter.getGridState?.() ?? null;
      this._mcGridCarry = gridState ? { state: gridState, scenarioId: this._loadedCfg?.id ?? null } : null;
      this._mcControlsCarry = this.mcPresenter.getRunControls?.() ?? this._mcControlsCarry;
    }

    // Harvest in-flight free-field domain edits (currency, holdings, names, …)
    // into the scenario record BEFORE reset so Rebuild rebuilds what the user
    // currently has configured (design/32), not the last-Saved cfg. Records only
    // — not the graph — so ScenarioLoader still recompiles toolsets, and the
    // param→node cascade re-applies node-linked fields from their params.
    //
    // Harvest into the cfg that is actually LOADED in the services (`_loadedCfg`),
    // NOT scenarioService.getActive(): on a scenario switch the active pointer has
    // already moved to the incoming scenario, so getActive() would write the
    // outgoing scenario's live holdings into the incoming one (cross-scenario
    // leak). On a Rebuild the two are identical, so this is a no-op difference.
    if (this._loadedCfg) {
      Object.assign(this._loadedCfg, ScenarioSerializer.snapshotDomainRecords(registry));
      // Record which default records the user has deleted (absent from the just-
      // harvested live set) so the upcoming toolset recompile's drift-merge does
      // not re-add them. Runs here — after the harvest, before ScenarioLoader.load
      // runs drift-merge — so "absent" means a real deletion.
      ScenarioLoader.recordDeletedDefaults(this._loadedCfg);
    }

    registry?.graph.clearLayer('config');
    ServiceRegistry.reset();

    this._statePanelView.clearStateContent();   // safe with the State tab closed
    this._statePanelView.clearFieldHistory();

    this._editModal?.close();
    // These are recreated each initScenario and subscribe to the persistent
    // ServiceRegistry bus — destroy() (not just clear/showNode) is required so
    // their bus subscriptions are released and they don't pin prior simulations.
    this._graphNodeInspector?.destroy();
    this._graphNodeExecHistory?.destroy();
    this._graphNodeLineage?.destroy();
    if (this._animator)         this._animator.destroy();
    if (this.timeControls)      this.timeControls.destroy();
    if (this.chartPresenter)  { this.chartPresenter.stopViz(); this.chartPresenter.destroy(); }
    this._watchlists?.destroy();
    this._watchCapture?.destroy();
    if (this._wbShell) this._wbShell.runtime.watchlist = null;
    if (this.configGraphView)   this.configGraphView.destroy();
    if (this.configPresenter)   this.configPresenter.destroy();
    this._unsubExecLayerReset?.();
    this._unsubExecLayerReset = null;
    if (this.configList)        this.configList.destroy();
    if (this.timelinePresenter) this.timelinePresenter.destroy();
    if (this.mcPresenter)       this.mcPresenter.destroy();
    if (this.optPresenter)      this.optPresenter.destroy();
    if (this.comparePresenter)  this.comparePresenter.destroy();
    if (this.dgPresenter)       this.dgPresenter.destroy();
  }

  // ── Simulation controls ────────────────────────────────────────────────────

  /**
   * Name the base year on the Real option itself (design 79 §8): real means sim-start
   * purchasing power, which is "today's" only when the plan starts this year.
   */
  _labelValueBasis(simStart) {
    const opt = $('valueBasis')?.querySelector('option[value="real"]');
    if (opt && simStart) opt.textContent = `Real (${new Date(simStart).getUTCFullYear()} $)`;
  }

  _wireSimControls() {
    $('displayCurrency')?.addEventListener('change', () => {
      this.displaySettings.setCurrency($('displayCurrency').value);
    });

    $('tzSelect')?.addEventListener('change', () => {
      this.displaySettings.setTimezone($('tzSelect').value);
    });

    $('themeSelect')?.addEventListener('change', () => {
      this.displaySettings.setTheme($('themeSelect').value);
    });

    $('valueBasis')?.addEventListener('change', () => {
      this.displaySettings.setValueBasis($('valueBasis').value);
    });

    // Initialize selects from persisted state so they reflect the loaded settings.
    const ds = this.displaySettings;
    if ($('tzSelect'))        $('tzSelect').value        = ds.timezone;
    if ($('displayCurrency')) $('displayCurrency').value = ds.displayCurrency;
    if ($('themeSelect'))     $('themeSelect').value     = ds.theme;
    if ($('valueBasis'))      $('valueBasis').value      = ds.valueBasis;

    $('playPause')?.addEventListener('click', () => {
      if (this._animator?.playing) this._animator.stopPlaying();
      else                         this._animator?.startPlaying();
    });

    const stepForwardButton = $('stepForward');
    const stepBackButton    = $('stepBackward');

    stepForwardButton?.addEventListener('click', () => {
      const ctrl = this.scenario?.sim?.control;
      if (ctrl?.paused) {
        if (!ctrl.pendingExecution) ctrl.resuming = true;
        ctrl.paused        = false;
        ctrl.breakpointHit = null;
        this._animator?.clearBreakpointStatus();
      }
      this.showBusyInputOverlay(stepBackButton, () => this.timeControls.stepForward());
      if (ctrl?.paused) this._animator?.showBreakpointPaused(ctrl.breakpointHit);
    });

    stepBackButton?.addEventListener('click', () => {
      this.showBusyInputOverlay(stepBackButton, () => {
        this.timeControls.stepBack();
        // A reducer step back re-pauses (BREAKPOINT_HIT shows where); anything else
        // ends the pause, so its banner goes.
        if (!this.scenario?.sim?.control?.paused) this._animator?.clearBreakpointStatus();
      });
    });

    //TODO Need to have a central location to reset the sim  See #135
    $('resetBtn')?.addEventListener('click', () => this.timeControls?.reset());

    let sliderTimeout;
    $('timeSlider')?.addEventListener('input', () => {
      clearTimeout(sliderTimeout);
      sliderTimeout = setTimeout(() => {
        const val = +$('timeSlider').value;
        // Direction from the sim's own clock, not the last value dragged to: playback and
        // stepping move the clock without touching lastSliderValue, so a drag back after
        // playing used to call stepTo with a date behind the clock (#620).
        const span   = this.scenario.simEnd.getTime() - this.scenario.simStart.getTime();
        const target = this.scenario.simStart.getTime() + (val / 100) * span;
        if (target >= this.scenario.sim.currentDate.getTime()) {
          this.showBusyInputOverlay(stepBackButton, () => this.timeControls.stepTo(val / 100));
        } else {
          this.showBusyInputOverlay(stepBackButton, () => this.timeControls.rewindTo(val / 100));
        }
        this.lastSliderValue = val;
      }, 60);
    });

    // rebuildBtn is in the Scenario panel's runtime-owned host, so this works with the tab closed
    this._scenarioTabView._el('rebuildBtn')?.addEventListener('click', () => {
      this.destroyScenario();
      this.initScenario();
    });

    window.addEventListener('resize', () => this.resizeCanvases());
  }

  /**
   * The header's template picker. It shows the template the layout CAME from — read back
   * from the layout, so it survives a reload instead of falling back to the first option
   * — and marks it "(modified)" once panels are opened, closed or moved (the shell's
   * LAYOUT_CHANGED). Picking the same template again cannot fire `change`, so reverting a
   * modified one lives in the Panels menu (`_templateMenuActions`).
   */
  _wireTemplates() {
    const select  = document.getElementById('workbenchTemplate');
    const saveBtn = document.getElementById('btnSaveTemplate');
    const delBtn  = document.getElementById('btnDeleteTemplate');
    if (!select) return;

    const option = (value, name, current, modified) => {
      const opt = document.createElement('option');
      opt.value = value;
      opt.textContent = value === current && modified ? `${name} (modified)` : name;
      return opt;
    };

    const refresh = () => {
      const current  = this._currentTemplateKey();
      const modified = this._wbShell.layout.getTemplateState().modified;
      select.innerHTML = '';

      const builtinGroup = document.createElement('optgroup');
      builtinGroup.label = 'Built-in';
      for (const name of Object.keys(FINANCE_VIEW_TEMPLATES)) {
        builtinGroup.appendChild(option(`builtin:${name}`, name, current, modified));
      }
      select.appendChild(builtinGroup);

      const saved = this._wbShell.layout.listSavedTemplates();
      if (saved.length > 0) {
        const savedGroup = document.createElement('optgroup');
        savedGroup.label = 'Saved';
        for (const name of saved) {
          savedGroup.appendChild(option(`saved:${name}`, name, current, modified));
        }
        select.appendChild(savedGroup);
      }

      // A view that no longer exists — a retired built-in, a deleted saved one — leaves the
      // layout as it was; say so rather than claim a view it is not.
      if (![...select.options].some(o => o.value === current)) {
        const custom = document.createElement('option');
        custom.value = current;
        custom.textContent = 'Custom layout';
        custom.disabled = true;
        select.prepend(custom);
      }
      select.value = current;
      select.title = modified
        ? 'Workspace layout — panels changed since this template was applied (Panels ▾ to revert)'
        : 'Workspace layout template';
      delBtn.disabled = !select.value.startsWith('saved:');
    };

    refresh();
    this._wbShell.runtime.bus.subscribe(WB_EVENTS.LAYOUT_CHANGED, refresh);

    select.addEventListener('change', () => this._applyTemplateKey(select.value));

    saveBtn?.addEventListener('click', () => {
      const name = prompt('Template name:');
      if (!name?.trim()) return;
      this._wbShell.layout.saveTemplate(name.trim());
      refresh();
    });

    delBtn?.addEventListener('click', () => {
      const val = select.value;
      if (!val.startsWith('saved:')) return;
      const name = val.slice(6);
      if (confirm(`Delete template "${name}"?`)) {
        this._wbShell.layout.deleteTemplate(name);
        refresh();
      }
    });
  }

  /** The template the current layout came from; a layout predating the record is Everything's. */
  _currentTemplateKey() {
    return this._wbShell.layout.getTemplateState().template ?? 'builtin:Everything';
  }

  /**
   * Apply a template by its picker key. A built-in is EXHAUSTIVE — the panels it lists are
   * the only ones open (see `WorkbenchLayoutModel.applyTemplate`); a saved one restores its
   * own closed set.
   */
  _applyTemplateKey(key) {
    if (key.startsWith('builtin:')) {
      const layoutObj = FINANCE_VIEW_TEMPLATES[key.slice(8)];
      if (layoutObj) this._wbShell.applyLayout(layoutObj, { exhaustive: true, template: key });
    } else if (key.startsWith('saved:')) {
      const layoutObj = this._wbShell.layout.loadTemplate(key.slice(6));
      if (layoutObj) this._wbShell.applyLayout(layoutObj, { template: key });
    }
  }

  /** The Panels menu's footer: revert a modified view, and show all panels. */
  _templateMenuActions() {
    const key = this._currentTemplateKey();
    const { modified } = this._wbShell.layout.getTemplateState();
    const actions = [];
    if (modified) {
      actions.push({ label: `Revert to “${key.replace(/^\w+:/, '')}”`, run: () => this._applyTemplateKey(key) });
    }
    if (key !== 'builtin:Everything' || modified) {
      actions.push({ label: 'Show all panels (Everything)', run: () => this._applyTemplateKey('builtin:Everything') });
    }
    return actions;
  }

  // ── MC / Opt replay ───────────────────────────────────────────────────────

  /**
   * Rebuild the scenario as one Monte Carlo iteration ran it, then switch to the
   * Timeline plugin so the user can step through the replayed simulation.
   *
   * An MC iteration is TWO things — a param bag and a seed — and a replay that carries
   * only the first is not a replay of anything. `run.seed` is the ScenarioRunner
   * iteration index that MC hands to `buildSim({ seed })`, and it selects the entire
   * in-loop random path: FX under a MEAN_REVERTING process, the yield curve, equity
   * return paths, regime draws, house repair draws. Without it a replay ran at the
   * scenario's own `randomSeed` (or 1), so the two paths a user is most likely to
   * replay — the failures — were exactly the ones least likely to reproduce.
   *
   * The seed is STICKY across Rebuilds of the same scenario (see `_activeReplaySeed`)
   * so the replayed world holds still while it is being examined. `clearReplaySeed()`
   * returns to the scenario's own seed.
   */
  _replayMcRun(run) {
    const registry = ServiceRegistry.getInstance();
    const active   = registry.scenarioService.getActive();
    // A replay of a replay keeps the plan's values from before the first one.
    const before = this._replaySeed?.before && this._replaySeed.scenarioId === (active?.id ?? null)
      ? this._replaySeed.before
      : (active ? snapshotParamStores(active) : null);
    this._replaySeed = run.seed != null
      ? { seed: run.seed, scenarioId: active?.id ?? null, before, after: null }
      : null;
    this._applyParamsToActive(run.params);
    this.destroyScenario();
    this.initScenario();
    // Taken after the load, so the comparison on Clear sees what the loader made of the bag.
    if (this._replaySeed && active) this._replaySeed.after = snapshotParamStores(active);
    this._wbShell?.activatePlugin('timeline');
  }

  /**
   * Replay one farm Monte Carlo path as the live scenario (design 134 §17.12): write the path
   * onto the active farm (`applyFarmPath`: its param bag, and the price vol the batch filled
   * in), rebuild, run the season to its end, and open the Field P&L, whose tables and charts
   * are then that season's.
   *
   * Undone by `clearFarmReplay`, as the household replay is by `clearReplaySeed`: the param
   * stores and the vol are snapshotted before and after, and a replay of a replay keeps the
   * plan's values from before the first. No seed is pinned: a farm path draws nothing from it.
   *
   * @param {{ run: object, index: number, priceVolFilled?: object, label?: string }} msg
   */
  _replayFarmPath({ run, index, priceVolFilled = {}, label = null } = {}) {
    const active = ServiceRegistry.getInstance().scenarioService.getActive();
    if (!active?.farm || !run) return;
    const id = active.id ?? null;
    const prior = this._farmReplay?.scenarioId === id ? this._farmReplay : null;
    const before = prior?.before ?? { params: snapshotParamStores(active), priceVol: snapshotFarmPriceVol(active) };
    applyFarmPath(active, run, priceVolFilled);
    this.destroyScenario();
    this.initScenario();
    // Taken after the load, so the comparison on Clear sees what the loader made of the bag.
    this._farmReplay = {
      scenarioId: id, before,
      after: { params: snapshotParamStores(active), priceVol: snapshotFarmPriceVol(active) },
    };
    this._runToEnd();
    farmMcStore(this._wbShell?.runtime).setReplay({ index, seed: run.seed ?? null, label, scenarioId: id });
    this._wbShell?.activatePlugin('field-pnl');
  }

  /**
   * Put back what a farm replay changed (a param or vol edited since stays) and rebuild.
   * @returns {boolean} true if a replay was in force and the scenario was rebuilt.
   */
  clearFarmReplay() {
    const store = farmMcStore(this._wbShell?.runtime);
    const r = this._farmReplay;
    this._farmReplay = null;
    store.setReplay(null);
    if (!r) return false;
    const active = ServiceRegistry.getInstance().scenarioService.getActive();
    if (!active || (active.id ?? null) !== r.scenarioId) return false;
    restoreParamStores(active, r.before.params, r.after.params);
    restoreFarmPriceVol(active, r.before.priceVol, r.after.priceVol);
    this.destroyScenario();
    this.initScenario();
    this._runToEnd();
    return true;
  }

  /** Step the live run to its end and put the slider there (a farm season is a few hundred events). */
  _runToEnd() {
    if (!this.timeControls) return;
    this.timeControls.stepTo(1);
    if (this.timeControls.timeSlider) this.timeControls.timeSlider.value = 100;
  }

  /**
   * Rebuild the scenario with the merged params from a selected optimization candidate,
   * then switch to the Chart plugin to compare the outcome.
   */
  _applyOptCandidate(params) {
    this._applyParamsToActive(params);
    this.destroyScenario();
    this.initScenario();
    this._wbShell?.activatePlugin('chart');
  }

  /**
   * Drop any replay seed and rebuild at the scenario's own seed.
   * @returns {boolean} true if a seed was in effect and the scenario was rebuilt.
   */
  clearReplaySeed() {
    if (!this._replaySeed) return false;
    // The replay wrote the path's whole param bag onto the plan: every sampled lever, the MC's
    // own process settings, a rolling path's start year (design 133 §4.3). Faithful while
    // replaying; left behind, it is the plan. Clear puts back what the plan had, except a param
    // edited since. Only on the scenario it was taken on.
    const { before, after, scenarioId } = this._replaySeed;
    const active = ServiceRegistry.getInstance().scenarioService.getActive();
    if (active && (active.id ?? null) === scenarioId) restoreParamStores(active, before, after);
    this._replaySeed = null;
    this.destroyScenario();
    this.initScenario();
    return true;
  }

  /** The seed currently pinned by a replay, or null. */
  replaySeed() { return this._activeReplaySeed(); }

  /**
   * The seed a rebuild should use: a replay's seed, or null to mean "caller said
   * nothing" so `randomSeed` / the default can apply.
   *
   * Scoped to the scenario it was captured on, and DISCARDED when the active scenario
   * changes. A Rebuild and a scenario switch reach `initScenario()` through the same
   * callback, so the scenario id is the only thing that tells them apart — and pinning
   * one scenario's MC seed onto a different scenario is precisely the silent-wrong-path
   * failure this whole change is about.
   * @private
   */
  _activeReplaySeed() {
    if (!this._replaySeed) return null;
    const activeId = ServiceRegistry.getInstance().scenarioService.getActive()?.id ?? null;
    if (this._replaySeed.scenarioId !== activeId) { this._replaySeed = null; return null; }
    return this._replaySeed.seed;
  }

  /**
   * Write replay/candidate params into the active scenario record.
   *
   * Delegates to the SAME function an MC iteration uses (`applyParamBagToConfig`), which
   * is the fix for a replay that used to apply a strict subset of the bag: it walked
   * `cfg.params` matching `params[p.name]`, which silently dropped every aliased key
   * (all the account balances, both wages, both house sale years), every nested key
   * (`shocks[N].severity`, `people.<key>.lifeExpectancy`) and every key with no typed
   * entry. See applyParamBagToConfig for why both param stores have to be written.
   *
   * This mutates the live active record, as it always has. Nothing here writes to
   * localStorage — but the record IS the object `ScenarioRegistry._persistUserScenarios`
   * later serializes, so for a user scenario these values reach storage on the next
   * action that saves anything (a scenario switch, a delete, an upload, Save to Browser).
   */
  /**
   * Persist a config-node Save (Person, Account, Property, …) so a reload keeps it, with
   * no Save to Browser.
   *
   * Harvests the services into the loaded record exactly as Rebuild does
   * (`destroyScenario`), then writes only the record slice to storage
   * (`ScenarioRegistry.persistRecordEdits`). In-flight Scenario-panel params stay
   * unsaved, and a patched copy that would fail the recovery overlay's load check is not
   * written — so the overlay's "discard the unsaved changes" exit still reaches a stored
   * copy that loads. A prebuilt is never persisted; graph nodes (event / handler /
   * action / reducer) still need Save to Browser, which freezes the graph.
   * @private
   */
  _persistRecordEdits() {
    const cfg = this._loadedCfg;
    if (!cfg || cfg.prebuilt) return;
    const registry = ServiceRegistry.getInstance();
    const before = recordStateKeys(cfg);
    Object.assign(cfg, ScenarioSerializer.snapshotDomainRecords(registry));
    ScenarioLoader.recordDeletedDefaults(cfg);
    // #766 — the live copy too, so an export before the next Rebuild carries no leftovers.
    const after = recordStateKeys(cfg);
    pruneRecordReferences(cfg, [...[...before].filter(k => !after.has(k)),
                                ...orphanRecordReferences(cfg).map(o => o.key)]);
    const written = registry.scenarioRegistry.persistRecordEdits(
      cfg, (next) => storedCopyProblems(next).length === 0);
    if (!written) console.info('[WorkbenchApp] node edit kept in memory only — not persisted');
  }

  _applyParamsToActive(params) {
    if (!params) return;
    const registry = ServiceRegistry.getInstance();
    const active   = registry.scenarioService.getActive();
    if (!active) return;
    applyParamBagToConfig(active, params);
  }

  // ── UI utilities ──────────────────────────────────────────────────────────

  showBusyInputOverlay(input, action, message) {
    const tmpl  = document.getElementById('tpl-time-control-slider-overlay');
    const node  = tmpl.content.firstElementChild.cloneNode(true);
    const dest  = $('sliderWrapper');
    if (message) node.innerText = message;
    dest.appendChild(node);
    const removeMe = () => node.remove();
    input.disabled = true;
    requestAnimationFrame(() => {
      requestAnimationFrame(() => {
        action();
        removeMe();
        input.disabled = false;
      });
    });
  }

  resizeCanvases() {
    const canvas = document.getElementById('chartCanvas');
    if (canvas) {
      const wrap = canvas.parentElement;
      if (wrap) {
        canvas.width  = wrap.clientWidth;
        canvas.height = wrap.clientHeight;
      }
    }
  }

  /** Open a node in the left-panel inspector plugin instead of the modal. */
  _openNodeInInspector(node) {
    this._graphNodeInspector?.open(node);
    this._graphNodeExecHistory?.showNode(node);
    this._graphNodeLineage?.showNode(node);
  }

  /** Switch the left column to the inspector plugin. */
  _showGraphEditTab() {
    this._wbShell?.activatePlugin('inspector');
  }

  // ── Account history modal ─────────────────────────────────────────────────

  _showAccountHistory(entries, accountName, currencySymbol = '$') {
    document.getElementById('accountHistoryModal')?.remove();

    const overlay = document.createElement('div');
    overlay.id = 'accountHistoryModal';
    overlay.className = 'sim-modal-overlay';
    overlay.addEventListener('click', (e) => { if (e.target === overlay) overlay.remove(); });

    const modal = document.createElement('div');
    modal.className = 'sim-modal sim-modal--acct-history';

    const header = document.createElement('div');
    header.className = 'acct-history-header';

    const title = document.createElement('span');
    title.className = 'acct-history-title';
    title.textContent = `Transaction History — ${accountName}`;

    const closeBtn = document.createElement('button');
    closeBtn.className   = 'btn btn-sm';
    closeBtn.textContent = '✕';
    closeBtn.addEventListener('click', () => overlay.remove());
    header.append(title, closeBtn);

    const body = document.createElement('div');
    body.className = 'acct-history-body';

    if (!entries || entries.length === 0) {
      const empty = document.createElement('span');
      empty.className = 'acct-history-empty';
      empty.textContent = 'No transactions recorded. Run a simulation first.';
      body.appendChild(empty);
    } else {
      const table = document.createElement('table');
      table.className = 'acct-history-tbl';

      const thead = table.createTHead();
      const hrow  = thead.insertRow();
      for (const col of ['Date', 'Event', 'Reducer', 'Amount', 'Balance']) {
        const th = document.createElement('th');
        th.textContent = col;
        th.className   = 'acct-history-tbl-th';
        hrow.appendChild(th);
      }

      const sym   = currencySymbol;
      const tbody = table.createTBody();
      for (const entry of entries) {
        const tr = tbody.insertRow();
        tr.className = 'acct-history-tbl-row';

        const dateStr = entry.date instanceof Date ? fmtUTC(entry.date) : String(entry.date);
        const amt = entry.amount;
        const bal = entry.balanceAfter;
        const amtStr = (amt >= 0 ? '+' + sym : '-' + sym) + Math.abs(amt).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
        const balStr = bal != null ? (bal < 0 ? '-' + sym : sym) + Math.abs(bal).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : '—';

        const cells = [
          { text: dateStr, cls: 'acct-history-tbl-td' },
          { text: entry.event?.type ?? '',    cls: 'acct-history-tbl-td acct-history-tbl-td--muted' },
          { text: entry.reducer?.name ?? '',  cls: 'acct-history-tbl-td acct-history-tbl-td--muted' },
          { text: amtStr, cls: `acct-history-tbl-td acct-history-tbl-td--mono ${amt >= 0 ? 'acct-history-tbl-td--pos' : 'acct-history-tbl-td--neg'}` },
          { text: balStr, cls: `acct-history-tbl-td acct-history-tbl-td--mono${bal != null && bal < 0 ? ' acct-history-tbl-td--neg' : ''}` },
        ];

        for (const { text, cls } of cells) {
          const td = tr.insertCell();
          td.textContent = text;
          td.className   = cls;
        }
      }
      body.appendChild(table);
    }

    modal.append(header, body);
    overlay.appendChild(modal);
    document.body.appendChild(overlay);
  }
}


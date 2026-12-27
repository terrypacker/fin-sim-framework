/*
 * Copyright (c) 2026 Terry Packer.
 *
 * Licensed under the Apache License, Version 2.0 (the "License");
 * you may not use this file except in compliance with the License.
 * You may obtain a copy of the License at
 *
 *     http://www.apache.org/licenses/LICENSE-2.0
 */

import { buildSpellsByPerson } from '../../finance/payroll/employment.js';
import {
  HoldingTransactReducer, HoldingRevalueReducer, HoldingSetBasisReducer,
  HoldingSplitReducer, HoldingRetitleReducer,
  HOLDING_REDUCER_CLASSES,
} from '../../finance/holdings/holding-reducers.js';
import { registerHoldingActionTypes } from '../../finance/holdings/holding-actions.js';
import { AssetAppreciateReducer } from '../../finance/handlers/asset-appreciation-handler.js';
import { LoanPaymentApplyReducer } from '../../finance/account-rules/loan-classes.js';
import { PeriodService } from '../../finance/period/period-service.js';
import { assertRunIsPlayable, foldQueueLeverRuns } from '../../finance/mpc/run-compile-fold.js';
import { collectDerivedManifest } from './derived-manifest.js';
import { openingPriceWindows } from '../../finance/economic-regimes/inflation-ledger.js';

/**
 * ScenarioCompiler — consumes a declarative scenario definition and a
 * ToolsetRegistry, resolves toolset dependencies, collects contributions
 * (state, schedules, handlers, reducers), and registers everything with
 * the simulation services.
 *
 * JSON scenario definition shape:
 * {
 *   "toolsets": ["US_RETIREMENT"],
 *   "simStart": "2026-01-01",
 *   "simEnd":   "2046-01-01",
 *   "parameters": { "inflationRate": 0.03, ... },
 *   "persons": [...],
 *   "accounts": [...]
 * }
 */
export class ScenarioCompiler {
  constructor(registry) {
    this.registry = registry;
  }

  /**
   * Compile a declarative scenario definition into a fully wired simulation.
   *
   * @param {object} definition — parsed JSON scenario (toolsets, simStart, simEnd, parameters)
   * @param {object} services — ServiceRegistry instance
   * @returns {{ paramSchema: Array }} merged typed schema for UI rendering
   */
  compile(definition, services) {
    const resolved   = this._resolveToolsets(definition.toolsets);

    // Phase 3: register all resolved toolsets' class + action-type metadata
    // BEFORE any handlers/reducers are instantiated, so the TypeRegistry is
    // populated when the simulation pipeline first runs.
    for (const toolset of resolved) {
      services.typeRegistry?.registerToolset(toolset);
    }
    // Framework-owned substrate (holdings, design 25) is not toolset-bound.
    // Register here so any TypeRegistry instance (incl. test detectors that
    // swap the registry after ServiceRegistry construction) sees it.
    if (services.typeRegistry) {
      registerHoldingActionTypes(services.typeRegistry);
      for (const ctor of Object.values(HOLDING_REDUCER_CLASSES)) {
        services.typeRegistry.registerClass(ctor);
      }
      services.typeRegistry.registerClass(AssetAppreciateReducer);
      services.typeRegistry.registerActionType({
        type: 'ASSET_APPRECIATE_APPLY', family: 'REAL_PROPERTY_CASH', cc: null,
        fields: { stateKey: {}, delta: {} },
      });
    }

    // ── design 81 §6.3 / D11 — the ONE load-order dependency in the recorded-run design ──
    //
    // Both queue levers' rows must be part of `parameters` BEFORE the toolsets' `schedules()`
    // run, because that is where `rothConversionSchedule` / `earlyWithdrawalSchedule` are read
    // and turned into events, and a reducer cannot touch the queue afterwards. This seam is
    // the only place that ordering can be guaranteed rather than hoped for, so it is asserted
    // by a test that names the ORDER (an outcome test would pass for a fold that merely
    // happens to run first today).
    //
    // The refusal comes FIRST: a run that names a disabled mechanic must not be half-folded
    // and then thrown on. Both are no-ops when no run is selected, so a scenario that does not
    // use design 81 compiles through the same two calls unchanged.
    const authored = this._resolveParameters(definition, resolved);
    assertRunIsPlayable(authored);
    const parameters = foldQueueLeverRuns(authored);
    const paramSchema = resolved.flatMap(t => t.paramSchema?.({}) ?? []);
    const context    = this._buildContext(definition, services, parameters, paramSchema);
    // Which toolsets this compile resolved, for a contribution two toolsets can own: the FX
    // process layer belongs to ECONOMIC_REGIMES when it is loaded and to US_AU_CROSS_BORDER
    // otherwise (design 120 §5.3), and each needs to know whether the other is here.
    context.toolsetIds = resolved.map(t => t.id);

    const statePatches = {};
    const schedules    = [];
    const handlers     = [];
    const reducers     = [];

    for (const toolset of resolved) {
      _mergeStatePatches(statePatches, toolset.state?.(context) ?? {});

      const ts = toolset.schedules?.(context) ?? [];
      for (const s of ts) {
        schedules.push(s);
        context.schedulesById[s.type] = s;
      }

      for (const h of toolset.handlers?.(context) ?? []) {
        h._sourceToolset = toolset.id;
        handlers.push(h);
      }

      reducers.push(...(toolset.reducers?.(context) ?? []));
    }

    // Design 154 D2 — a run that starts part-way through a country's price window says where
    // it opened, so the first step credits only the time since. Read after every toolset, as
    // each tax toolset contributes its own country's period.
    const priceStepFrom = openingPriceWindows(statePatches.currentPeriods, context.startDate?.getTime());
    if (priceStepFrom) statePatches.priceStepFrom = priceStepFrom;

    // Warn on duplicate EventSeries types (same recurring event registered twice)
    const seenSeries = new Set();
    for (const s of schedules) {
      if (s.interval !== undefined && seenSeries.has(s.type)) {
        console.warn(`[ScenarioCompiler] duplicate EventSeries type '${s.type}'`);
      }
      seenSeries.add(s.type);
    }

    // Expose the shared period service built by tax toolsets so downstream
    // consumers (e.g. JournalQueryApi / journal-report-plugin) can call
    // PeriodService.aggregate() without re-deriving period boundaries.
    if (context.periodService.getAllPeriods().length) {
      services.periodService = context.periodService;
    }

    // Register everything with the simulation services
    const sim = services.simulationRegistry.getPrimary();
    try {
      Object.assign(sim.state, structuredClone(statePatches));
    } catch {
      Object.assign(sim.state, JSON.parse(JSON.stringify(statePatches)));
    }

    // Design 39 §14.9.4 — what this compile DERIVED from params, as opposed to what a run
    // realizes. Read only by a snapshot-seeded MPC rollout, which keeps these from the compile
    // and everything else from the snapshot. Not state, so no golden or serializer sees it.
    sim.derivedManifest = collectDerivedManifest(resolved, context);

    // Note: display-format currency codes for accounts/assets are stamped by
    // ScenarioLoader._registerDisplayCurrencies() (covers both the compile and
    // deserialize load paths), not here.
    // #845 — a handler routed by its class's static `eventType` alone (FX Tick, Market Index
    // Step) has no `handledEvents`, so the config graph drew no edge from the event that fires
    // it. Link it to the registered schedules of that type. Routing is unchanged: the adapter
    // registers a linked handler under its events' types, which is that same `eventType`.
    for (const h of handlers) {
      const type = h.constructor?.eventType;
      if (!type || (h.handledEvents?.length ?? 0) > 0) continue;
      const fired = schedules.filter(s => s.type === type);
      if (fired.length) h.handledEvents = fired;
    }

    for (const s of schedules) services.eventService.register(s);
    for (const h of handlers)  services.handlerService.register(h);
    for (const r of reducers)  services.reducerService.register(r);

    // Framework substrate reducers (design 25 holdings) — always present,
    // not toolset-owned. Registered last so they live in the same pipeline
    // and run at their declared priorities relative to toolset reducers.
    for (const r of _frameworkSubstrateReducers(services)) {
      services.reducerService.register(r);
    }

    return { paramSchema, statePatches };
  }

  _resolveToolsets(requestedIds) {
    const resolved = new Map();
    const visit = (id) => {
      if (resolved.has(id)) return;
      const toolset = this.registry.get(id);
      for (const dep of toolset.dependencies ?? []) visit(dep);
      resolved.set(id, toolset);
    };
    for (const id of requestedIds) visit(id);
    return [...resolved.values()];
  }

  _resolveParameters(definition, resolvedToolsets) {
    const defaults = {};
    for (const toolset of resolvedToolsets) {
      for (const entry of toolset.paramSchema?.({}) ?? []) {
        if (entry.defaultValue !== undefined) {
          defaults[entry.key] = entry.defaultValue;
        }
      }
    }
    return { ...defaults, ...(definition.parameters ?? {}) };
  }

  _buildContext(definition, services, parameters, paramSchema) {
    const bequests = services.bequestService?.getAll() ?? [];
    // Design 63 §14: inherited brokerage / real property / collectible are now
    // first-class SERVICE records (promoted by ScenarioLoader._promoteBequestAssets
    // then deserialized into their services), so they arrive through
    // services.*.getAll() like any owned record — their own
    // toolsets seed (at 0), grow, draw, and sell them; the INHERIT event funds
    // them at the date. No transient context-injection (and so no double-serialize).
    const people = services.personService?.getAll() ?? [];
    // Design 116 — `job` records are authored SCENARIO data, like `corporateActions`:
    // one store (`cfg.jobs`), no service copy. Resolved once here into each person's
    // sorted spells, which both the state projection and the compile-time readers
    // (payroll gating, work end date) use; ScenarioLoader has already validated them.
    const jobs = definition?.jobs ?? [];
    return {
      startDate:      new Date(definition.simStart),
      endDate:        new Date(definition.simEnd),
      // Design 126 §3.3 — the seed a compile-time draw (a shock's random arrival) keys on.
      rngSeed:        resolveRunSeed(services.simulationRegistry?.getPrimary?.(), parameters),
      people,
      jobs,
      // Dated one-off bonuses, `cfg.bonuses`: scenario data like `jobs`, already
      // validated by ScenarioLoader. US_INCOME turns each into a BONUS event.
      bonuses:        Array.isArray(definition?.bonuses) ? definition.bonuses : [],
      // Design 143 phase 1a — the household's residency moves, `cfg.residencyMoves`: scenario
      // data like `bonuses`, already validated by ScenarioLoader. US_AU_CROSS_BORDER turns
      // each row into a CHANGE_RESIDENCY event.
      residencyMoves: Array.isArray(definition?.residencyMoves) ? definition.residencyMoves : [],
      // Design 144 — the household's dependents, `cfg.dependents`: tax facts the US settle
      // reads a year at a time through `dependentsInYear`. Already validated by ScenarioLoader.
      dependents:     Array.isArray(definition?.dependents) ? definition.dependents : [],
      // Design 134 step 4b — `cfg.businessIncome`, validated by ScenarioLoader. US_INCOME
      // turns each row into one BUSINESS_INCOME event a year.
      businessIncome: Array.isArray(definition?.businessIncome) ? definition.businessIncome : [],
      // Its farm MC paths (step 4d), drawn one per year when `businessIncomeFarmPaths` is on.
      businessIncomePaths: Array.isArray(definition?.businessIncomePaths) ? definition.businessIncomePaths : [],
      // Step 4g-3 (Q31): the household's taxable income in the years before the run.
      usPriorReturns: Array.isArray(definition?.usPriorReturns) ? definition.usPriorReturns : [],
      // Issue #891 — income and tax paid in the first tax year before the run, per country.
      usIncomeToDate: Array.isArray(definition?.usIncomeToDate) ? definition.usIncomeToDate : [],
      auIncomeToDate: Array.isArray(definition?.auIncomeToDate) ? definition.auIncomeToDate : [],
      spellsByPerson: buildSpellsByPerson(jobs, people, new Date(definition.simStart)),
      accounts:       services.accountService?.getAll()      ?? [],
      realProperties: services.realPropertyService?.getAll() ?? [],
      collectibles:   services.collectibleService?.getAll()  ?? [],
      companyEquities: services.companyEquityService?.getAll() ?? [],
      // Design 94 §7 — dated corporate actions are authored SCENARIO data, like
      // `cfg.securities`, not service records: they describe what an ISSUER did, so
      // there is nothing for a service to own. Read off the definition for the same
      // reason `parameters` is.
      corporateActions: definition?.corporateActions ?? [],
      // Design 134 — the farm records (`farm-records.js`). Plain authored data, like jobs.
      farm: definition?.farm ?? null,
      // Design 120 — the authored securities, read at compile time only to decide whether a
      // currency overlay can run (a security declares a hedge ratio). The run-time registry
      // is `state.securities`, projected by ScenarioLoader.
      securities: Array.isArray(definition?.securities) ? definition.securities : [],
      bequests,
      parameters,
      paramSchema,
      stateRegistry:  services.stateRegistry,
      accountService: services.accountService,
      // Needed by ChangeResidencyApplyReducer to step up gold collectibles at the
      // AU move (design 57 Part 2, Item C) and foreign real property (design 62 §5).
      collectibleService: services.collectibleService,
      realPropertyService: services.realPropertyService,
      // ...and company equity at the AU move (design 72 §3).
      companyEquityService: services.companyEquityService,
      // BequestService.expand() turns Bequest containers into zero-seed state +
      // INHERIT schedules (design 63); the INHERITANCE toolset consumes it.
      bequestService: services.bequestService,
      schedulesById:  {},
      // Shared across toolsets — each tax toolset adds its periods here so
      // US and AU periods end up in one service available for journal reports.
      periodService:  new PeriodService(),
    };
  }
}

/**
 * Build fresh instances of the framework-owned (non-toolset) reducers.
 * Currently: design 25 holdings substrate, plus the country-agnostic loan
 * payment reducer (design 54) — shared by US_LOAN_PAYMENT / AU_LOAN_PAYMENT, so
 * it is registered once here rather than per real-property toolset. Adding a new
 * substrate reducer here is the standard extension point.
 *
 * @param {object} services — ServiceRegistry (for the shared accountService)
 */
function _frameworkSubstrateReducers(services) {
  return [
    new HoldingTransactReducer(),
    new HoldingRevalueReducer(),
    new HoldingSetBasisReducer(),
    new HoldingSplitReducer(),
    new HoldingRetitleReducer(),
    new AssetAppreciateReducer(),
    new LoanPaymentApplyReducer({ accountService: services?.accountService }),
  ];
}

/**
 * Merge incoming state patches into the accumulator.
 *
 * Most keys are overwritten (last toolset wins, matching Object.assign semantics).
 * A small set of well-known object keys that multiple toolsets may contribute to
 * are merged shallowly so that each toolset's entries are additive rather than
 * destructive:
 *
 *   currentPeriods     — US_TAX contributes { US }, AU_TAX contributes { AU }
 *   inflationRates     — US_RETIREMENT contributes { US }, AU_RETIREMENT { AU }, etc.
 *   inflationAccumulator — same pattern as inflationRates
 *   limitIndexAccumulator — same pattern again (design 95 §10)
 *   bracketIndexSpreads / bracketIndexAccumulator[ByYear] — US_TAX contributes
 *                          { US }, US_STATE_TAX { US_STATE }, AU_TAX { AU }
 *
 * @param {object} acc     — accumulator (mutated in place)
 * @param {object} patches — new patches from a single toolset
 */
function _mergeStatePatches(acc, patches) {
  const SHALLOW_MERGE_KEYS = new Set([
    'currentPeriods',
    'inflationRates',
    'inflationAccumulator',
    // Dedicated ATO CPI series (design 57 Part 2, Item A) — AU_TAX seeds { AU },
    // other toolsets may contribute per-country entries; merge rather than clobber.
    'cpiRates',
    'cpiAccumulator',
    // design 95 §10 phase 9 — the contribution-limit index factor, per country.
    // Anchored at each country's last PUBLISHED limit year rather than at sim start,
    // which is why it is a third accumulator and not a reuse of the two above.
    'limitIndexAccumulator',
    // Tax-bracket projection series. THREE toolsets each contribute one key —
    // US_TAX { US }, US_STATE_TAX { US_STATE }, AU_TAX { AU } — so a plain overwrite
    // would leave whichever compiled last as the only series in state, silently
    // stranding the others at their sim-start default.
    'bracketIndexSpreads',
    'bracketIndexAccumulator',
    'bracketIndexAccumulatorByYear',
  ]);
  for (const [key, value] of Object.entries(patches)) {
    if (SHALLOW_MERGE_KEYS.has(key) && acc[key] != null && typeof acc[key] === 'object'
        && value != null && typeof value === 'object') {
      acc[key] = { ...acc[key], ...value };
    } else {
      acc[key] = value;
    }
  }
}

/**
 * The seed this run will draw from, resolved at COMPILE (design 126 §3.3).
 *
 * `ScenarioLoader` compiles before `_applyRandomSeed` reseeds the sim from the `randomSeed`
 * parameter — the parameters do not exist any earlier — so `sim.rngSeed` here is still the
 * `buildSim()` fallback for a single run with an authored seed. This applies the loader's own
 * precedence instead: an explicit `buildSim({ seed })` (Monte Carlo's per-iteration seed)
 * wins, then a valid `randomSeed`, then the fallback; and `Simulation.reseed`'s coercion.
 *
 * @param {?object} sim
 * @param {object} parameters
 * @returns {?number}
 */
export function resolveRunSeed(sim, parameters) {
  if (!sim) return null;
  if (sim.seedWasExplicit) return sim.rngSeed;
  const s = parameters?.randomSeed;
  return (s != null && Number.isFinite(Number(s))) ? Math.trunc(Number(s)) : sim.rngSeed;
}

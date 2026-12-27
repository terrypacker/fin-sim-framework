/*
 * Copyright (c) 2026 Terry Packer.
 *
 * Licensed under the Apache License, Version 2.0 (the "License");
 * you may not use this file except in compliance with the License.
 * You may obtain a copy of the License at
 *
 *     http://www.apache.org/licenses/LICENSE-2.0
 */

import { ScenarioSerializer }     from './scenario-serializer.js';
import { scenarioSecurityRegistry } from '../finance/holdings/security.js';
import { ToolsetRegistry }         from './toolsets/toolset-registry.js';
import { ScenarioCompiler }        from './toolsets/scenario-compiler.js';
import { ScenarioParamGenerator, isGeneratedParamKey, decodeGeneratedParamKey } from './params/scenario-param-generator.js';
import { retireRateParams }        from './retired-rate-params.js';
import { retireBehavioralStrategies } from './retired-strategies.js';
import { retireRothConversionDate } from './retired-roth-conversion-date.js';
import { stockBondCorrelationWarnings } from '../finance/economic-regimes/stock-bond-correlation.js';
import { pficExposureWarnings, pficArrivalWarnings } from './pfic-advisory.js';
import { nraSpouseWarnings } from './nra-spouse-advisory.js';
import { spendingStrategyConflicts } from '../finance/spending/spending-strategy-registry.js';
import { StateRegistry }          from '../finance/services/state-registry.js';
import { IntlRetirementScenario }  from './intl-retirement-scenario.js';
import { BlankScenario }           from './blank-scenario.js';
import { UsSingleHomeownerScenario } from './us-single-homeowner-scenario.js';
import { AuSingleHomeownerScenario } from './au-single-homeowner-scenario.js';
import { US_BANKING }         from './toolsets/us-banking-toolset.js';
import { US_TAX }             from './toolsets/us-tax-toolset.js';
import { US_STATE_TAX }       from './toolsets/us-state-tax-toolset.js';
import { US_RETIREMENT }      from './toolsets/us-retirement-toolset.js';
import { AU_BANKING }         from './toolsets/au-banking-toolset.js';
import { AU_TAX }             from './toolsets/au-tax-toolset.js';
import { AU_RETIREMENT }      from './toolsets/au-retirement-toolset.js';
import { US_AU_CROSS_BORDER } from './toolsets/us-au-cross-border-toolset.js';
import { US_REAL_PROPERTY }   from './toolsets/us-real-property-toolset.js';
import { AU_REAL_PROPERTY }   from './toolsets/au-real-property-toolset.js';
import { US_COLLECTIBLES }    from './toolsets/us-collectibles-toolset.js';
import { CORPORATE_ACTIONS }  from './toolsets/corporate-actions-toolset.js';
import { US_ROTH_CONVERSION } from './toolsets/us-roth-conversion-toolset.js';
import { US_EARLY_WITHDRAWAL } from './toolsets/us-early-withdrawal-toolset.js';
import { US_BROKERAGE }      from './toolsets/us-brokerage-toolset.js';
import { AU_BROKERAGE }      from './toolsets/au-brokerage-toolset.js';
import { US_INCOME }         from './toolsets/us-income-toolset.js';
import { US_COMPANY_SALE }   from './toolsets/us-company-sale-toolset.js';
import { AU_INCOME }         from './toolsets/au-income-toolset.js';
import { INHERITANCE }       from './toolsets/inheritance-toolset.js';
import { ECONOMIC_REGIMES }  from './toolsets/economic-regimes-toolset.js';
import { US_FARM_OPERATIONS } from './toolsets/us-farm-operations-toolset.js';
import { FarmScenario }      from './farm-scenario.js';
import { validateFarm }      from '../finance/farm/farm-records.js';
import { seedIndexLevels }   from '../finance/economic-regimes/market-index.js';
import { normalizeCountryCode, currencyForCountry } from '../finance/country-codes.js';
import { loanKeyForProperty } from '../finance/account-rules/loan-classes.js';
import { LOAN_MONEY_STAMPS } from '../finance/services/state-schema-registry.js';
import { inheritedAssetMeta } from '../finance/services/bequest-service.js';
import { deriveEarningsBasis } from '../finance/assets/investment-account.js';
import { rescaleHoldingsToBalance } from '../finance/holdings/holding-utils.js';
import { ACCOUNT_ROLES } from '../finance/state/account-roles.js';
import { roundRecordField, DATE_RECORD_FIELDS } from './params/record-field-rounding.js';

// Retirement roles carry the contribution/earnings basis ledger (design 53 §2)
// whose `earningsBasis` is DERIVED from `balance − contributionBasis` (design 53
// §8). Gated on ROLE, not type: at the compile-seed stage cfg.accounts have no
// `type` discriminator, and brokerage roles (us-stock/fixed-income/…) carry a
// write-only-dead `contributionBasis` that must NOT gain a derived earningsBasis.
const RETIREMENT_ROLES = new Set([
  ACCOUNT_ROLES.IRA, ACCOUNT_ROLES.K401, ACCOUNT_ROLES.ROTH, ACCOUNT_ROLES.SUPER,
]);

const SCENARIO_CLASS_BY_ID = new Map([
  [IntlRetirementScenario.scenarioId(), IntlRetirementScenario],
  [BlankScenario.scenarioId(),          BlankScenario],
  [UsSingleHomeownerScenario.scenarioId(), UsSingleHomeownerScenario],
  [AuSingleHomeownerScenario.scenarioId(), AuSingleHomeownerScenario],
  [FarmScenario.scenarioId(),           FarmScenario],
]);

const BUILT_IN_TOOLSETS = [
  US_BANKING, US_TAX, US_STATE_TAX, US_RETIREMENT,
  AU_BANKING, AU_TAX, AU_RETIREMENT,
  US_AU_CROSS_BORDER,
  US_REAL_PROPERTY, AU_REAL_PROPERTY,
  US_COLLECTIBLES, US_ROTH_CONVERSION, US_EARLY_WITHDRAWAL,
  US_BROKERAGE, AU_BROKERAGE, US_INCOME, AU_INCOME, US_COMPANY_SALE,
  INHERITANCE,
  ECONOMIC_REGIMES,
  CORPORATE_ACTIONS,
  US_FARM_OPERATIONS,
];

/*
 * Design 81 phase 2 — `synthesizeWeightedPriorities` MOVED to `./params/lever-weights.js`
 * (a leaf) beside the weight keys it reads, and re-exported here so existing importers are
 * unchanged. The cascade below still calls it; design 81's `DRAWDOWN_WEIGHTS.applyAt` now
 * calls the SAME function rather than a third copy (D7), and it cannot import this module.
 */
import { synthesizeWeightedPriorities, resolveOwnerBanding } from './params/lever-weights.js';
import { migrateYearFieldsToDates } from './year-date-migration.js';
import { validateJobs, validateBonuses, bonusJobProblem, buildSpells } from '../finance/payroll/employment.js';
import { validateResidencyMoves } from '../finance/residency-moves.js';
import { validateDependents } from '../finance/dependents.js';
import { validateBusinessIncome, validateBusinessIncomePaths, validateUsPriorReturns } from '../finance/payroll/business-income.js';
import { validateUsIncomeToDate, validateAuIncomeToDate, INCOME_TO_DATE_STATE_KEYS } from '../finance/tax/income-to-date.js';
import { validateMsbsAccounts } from '../finance/account-rules/au/msbs.js';
import { JOB_DATE_PARAM_FIELDS, FARM_PARAM_TABLES } from './params/record-param-templates.js';
import { bakeLiquidityAxes, isLiquidityAxisKey, LIQUIDITY_AXIS_TARGET_PARAMS } from '../finance/pools/liquidity-axis-bake.js';
import { MonthlyExpensesHandler } from '../finance/handlers/monthly-expenses-handler.js';
import { orphanRecordReferences } from './prune-record-references.js';
export { synthesizeWeightedPriorities } from './params/lever-weights.js';

/**
 * Keys `_evictStaleDerivedState` is allowed to remove — see that method. Each is compiled by a
 * toolset's `state()` from params or records, and only sometimes: when its setting is off the
 * key is absent. So a copy in a saved `initialState` is a cache, never an authority.
 *
 * A toolset that starts emitting a top-level key conditionally must add it here, or switching
 * the setting off does nothing in a run booted from a saved plan (issue #900).
 * `derived-state-eviction.test.mjs` toggles every on/off and choice param to catch a miss.
 */
export const TOOLSET_DERIVED_STATE_KEYS = Object.freeze([
  'liquidityGraph', 'drawdownSequence',       // design 97 §12
  'drawdownSecurityOrder',                    // only when it names a security
  'failureExcusedFrom',                       // #819: only under AMORTIZED spending
  'equityAnchor',                             // design 141 §4.2: only while the two anchors differ
  'priceStepFrom',                            // design 154: only for a start part-way through a price window
  'startingRates',                            // design 141 §5: only while a rate starts off its level
  'fxLongRun',                                // design 141 §7: only with a long run apart from the start
  'hedgeOverlay', 'shockArrivals',            // designs 120 and 126 §3.5
  'auRmdTreatment', 'auI1RetirementAccounts', // only away from their defaults
  'auForexMethod', 'auForexOpeningRate',      // design 147: only in a plan that is ever AU-resident
  'auForexElectionAccounts',                  // design 147 phase 3: only with the $250,000 election
  'auFxOpeningRate', 'usFxOpeningRate',       // designs 142 and 149
  'dependents',                               // design 144: only with dependents
  'usNraSpouse', 'usOffReturnPersons',        // design 146: only with a non-citizen spouse
  'usFilingStatus',                           // either of the two above
  'usPficArrivals',                           // design 150 §14
  ...INCOME_TO_DATE_STATE_KEYS,               // #891: only with income-to-date rows
]);

/**
 * Money siblings (`<key>Currency`) that are NOT the Money param's currency (issue #802).
 *
 * `monthlyExpensesCurrency` is the expense DENOMINATION (`RESIDENCE` / `USD` / `AUD`, default
 * RESIDENCE), and every reader — the retirement toolsets, the spending and behavioral strategies —
 * reads it as that. It is also the name the generic Money sync gives `monthlyExpenses`' currency
 * (default USD). With both writing one key, the last entry in `cfg.params` won: on an intl plan
 * the denomination did; on an AU-only plan (no denomination param) a fresh load ran RESIDENCE and
 * every reopen ran USD converted at spot. The denomination owns the key; the Money currency of the
 * figure stays on the param entry, for display.
 */
const DENOMINATION_SIBLINGS = new Set(['monthlyExpensesCurrency']);
const moneySiblingOf = (key) => {
  const k = `${key}Currency`;
  return DENOMINATION_SIBLINGS.has(k) ? null : k;
};

/** Loader warnings already printed this process (design 129 §3.3: one per message, not per MC path). */
const _warnedOnce = new Set();

/**
 * ScenarioLoader — single entry point for restoring a scenario configuration
 * into the simulation services.
 *
 * Two-branch dispatch:
 *   - If `cfg` carries a saved graph (events/handlers/actions/reducers),
 *     restore it via ScenarioSerializer.deserializeGraph().
 *   - Otherwise, if `cfg.toolsets` is non-empty, synthesize the graph by
 *     compiling the declarative toolsets.
 *
 * Persons / accounts / real-properties / collectibles are always restored
 * via ScenarioSerializer.deserializePersonsAccounts() before the graph step,
 * so the toolset compiler can read them from the services.
 */
export class ScenarioLoader {
  constructor() {
    this._toolsetRegistry = new ToolsetRegistry();
    for (const t of BUILT_IN_TOOLSETS) this._toolsetRegistry.register(t);
  }

  /**
   * Populate `services` from `cfg`. Caller is responsible for having created
   * the Simulation (via `scenario.buildSim()`) before calling this.
   *
   * Compile branch — runs the toolset compiler, which mutates sim.state. The
   * resulting state is snapshotted into `cfg.initialState` so the next save/load
   * cycle can restore it without re-running the compiler.
   *
   * Deserialize branch — restores the graph from a saved snapshot, then re-hydrates
   * sim.state from `cfg.initialState`. buildSim() can't do this on its own because
   * scenario subclasses (e.g. IntlRetirementScenario) don't thread initialState
   * through their constructor, so sim.state starts empty regardless.
   *
   * @param {object} cfg      - serialized scenario config
   * @param {object} services - ServiceRegistry instance
   */
  load(cfg, services) {
    if (!cfg) return;

    // Design 117: sale and purchase YEARS are dates now. First, before anything reads a
    // record or a param, so every later step sees one shape (idempotent).
    migrateYearFieldsToDates(cfg);

    // Resolve scenarioId string → class so that _driftMergeDomainRecords and
    // _mergeParamSchema can apply scenario-level schema even for re-imported JSONs
    // (serializeScenario writes a string id; the class reference isn't serializable).
    if (cfg.scenarioId && !cfg.scenarioClass) {
      // Handle both bare class IDs ('intl-retirement') and prefixed prebuilt IDs
      // ('p:intl-retirement') — the latter is what newScenario() stores when copying
      // a prebuilt, and what gets preserved when a user scenario is copied again.
      const rawId = cfg.scenarioId.startsWith('p:') ? cfg.scenarioId.slice(2) : cfg.scenarioId;
      cfg.scenarioClass = SCENARIO_CLASS_BY_ID.get(rawId) ?? SCENARIO_CLASS_BY_ID.get(cfg.scenarioId) ?? null;
    }

    if (cfg.toolsets?.length > 0) {
      this._driftMergeDomainRecords(cfg);
      // Design 63 §14: hoist each ACTIVE bequest's inherited brokerage / property /
      // collectible OUT of `cfg.bequests[].assets` into `cfg.accounts / realProperties
      // / collectibles` as tagged records — BEFORE the param cascade, so their
      // per-record params (drawdownPriority, plannedSaleDate, rate overrides) cascade
      // onto them like any owned record (the §14.4 load-order invariant). Retirement /
      // super stay inline. Runs after drift-merge (so drift-added bequests hoist too).
      this._promoteBequestAssets(cfg);
      this._normalizeParams(cfg);
      this._normalizeRetirementBasis(cfg);
    }

    // Design 116 §4.6 — job records that cannot run are an error, not a warning: an
    // overlapping or orphaned spell would otherwise be a silently wrong wage. Before
    // anything is built, so a bad scenario never half-loads.
    const jobErrors = validateJobs(cfg.jobs, cfg.persons, cfg.accounts);
    if (jobErrors.length > 0) {
      throw new Error(`Scenario jobs are invalid:\n  ${jobErrors.join('\n  ')}`);
    }
    const bonusErrors = validateBonuses(cfg.bonuses, cfg.persons, cfg.jobs, { checkJobs: false });
    if (bonusErrors.length > 0) {
      throw new Error(`Scenario bonuses are invalid:\n  ${bonusErrors.join('\n  ')}`);
    }
    // Design 134 step 4b — a business-income row that cannot run is an error, as a job is.
    const businessErrors = [
      ...validateBusinessIncome(cfg.businessIncome, cfg.persons),
      ...validateBusinessIncomePaths(cfg.businessIncomePaths, cfg.businessIncome),
      ...validateUsPriorReturns(cfg.usPriorReturns),
      ...validateUsIncomeToDate(cfg.usIncomeToDate, cfg.persons, cfg.simStart),
      ...validateAuIncomeToDate(cfg.auIncomeToDate, cfg.persons, cfg.simStart),
    ];
    if (businessErrors.length > 0) {
      throw new Error(`Scenario business income is invalid:\n  ${businessErrors.join('\n  ')}`);
    }
    // Design 143 phase 1a — a residency move that cannot happen is an error for jobs' reason.
    const moveErrors = validateResidencyMoves(cfg.residencyMoves, {
      startingResidency: cfg.parameters?.startingResidency ?? 'US',
      legacyMoveDate:    cfg.parameters?.moveDate ?? null,
      simStart:          cfg.simStart ?? null,
      personIds:         Array.isArray(cfg.persons) ? cfg.persons.map(p => p.id) : null,
    });
    if (moveErrors.length > 0) {
      throw new Error(`Scenario residency moves are invalid:\n  ${moveErrors.join('\n  ')}`);
    }
    // Design 144 phase 1 — a dependent that cannot be read is a credit silently missing.
    const dependentErrors = validateDependents(cfg.dependents);
    if (dependentErrors.length > 0) {
      throw new Error(`Scenario dependents are invalid:\n  ${dependentErrors.join('\n  ')}`);
    }
    // Design 96 §8 — two strategies that each set the spending level cannot share a plan.
    const spendConflicts = spendingStrategyConflicts(cfg.parameters?.spendingStrategy ?? []);
    if (spendConflicts.length > 0) throw new Error(spendConflicts.join('\n'));
    this._warnUnpaidBonuses(cfg);
    this._warnAuJobsWithoutFund(cfg);
    this._warnOrphanRecordReferences(cfg);
    // Issue #780 — PFIC treatment is not modelled; a US citizen's AU funds are under-taxed.
    // Design 146 phase 3 — a citizen filing without a non-citizen spouse's income.
    // #882 — a §1296(l) step-up on a first-year arrival, which only the author can give.
    for (const msg of [...pficExposureWarnings(cfg), ...pficArrivalWarnings(cfg), ...nraSpouseWarnings(cfg)]) {
      if (_warnedOnce.has(msg)) continue;
      _warnedOnce.add(msg);
      console.warn(msg);
    }
    // Design 134 — farm records that cannot run are an error for jobs' reason: a dangling
    // join is a cost silently missing from a field's P&L.
    const farmErrors = validateFarm(cfg.farm);
    if (farmErrors.length > 0) {
      throw new Error(`Scenario farm records are invalid:\n  ${farmErrors.join('\n  ')}`);
    }
    const msbsErrors = validateMsbsAccounts(cfg.accounts);
    if (msbsErrors.length > 0) {
      throw new Error(`Scenario MSBS accounts are invalid:\n  ${msbsErrors.join('\n  ')}`);
    }

    ScenarioSerializer.deserializePersonsAccounts(cfg, services);

    // Design 94 §4 — project the instrument registry into `state.securities`.
    this._projectSecurities(cfg, services);

    // Design 72 §2: rewrite any `saleDestinationAccount` persisted as an account
    // *id* into that account's stateKey, before either load path reads it.
    this._normalizeSaleDestinations(cfg, services);

    // Stamp display-format currency codes for every account/asset/person and
    // free-standing money param (design 10 §Phase 3/4/5) here — after
    // persons/accounts are registered but before the compile-vs-deserialize
    // fork — so codes exist on BOTH load paths. (The deserialize path does not
    // run the toolset compiler.)
    this._registerDisplayCurrencies(cfg, services);

    if (cfg.toolsets?.length > 0) {
      this._compileFromToolsets(cfg, services);
    } else if (ScenarioSerializer.hasSerializedGraph(cfg)) {
      this._restoreFromGraph(cfg, services);
    }

    this._stampExpenseFigure(services, cfg);
    this._seedIndexLevels(cfg, services);
    this._applyRandomSeed(cfg, services);
  }

  /**
   * Tag the expense-figure state paths with the units the MonthlyExpensesHandler
   * actually keeps them in: its base currency (USD, or AUD for an AU-only plan) under
   * RESIDENCE, re-based at the anchor; the fixed currency under USD/AUD. Read off the
   * built handler, not the Monthly Expenses param's currency, which the sim does not
   * read. After the compile/restore fork, so it holds on both load paths.
   * @private
   */
  _stampExpenseFigure(services, cfg) {
    const reg = services.schemaRegistry;
    const h = (services.handlerService?.getAll?.() ?? []).find(x => x instanceof MonthlyExpensesHandler);
    const entry = Array.isArray(cfg?.params) ? cfg.params.find(p => p?.name === 'monthlyExpenses') : null;
    if (!h) {
      if (entry) { delete entry.unitCurrency; delete entry.unitNote; }
      return;
    }
    const base = h.baseCurrency ?? 'USD';
    const mode = h.expensesCurrency ?? 'RESIDENCE';
    reg?.stampExpenseFigure?.(base, mode);
    // #820 — the Parameters panel shows these units as a read-only label where a Money
    // param would offer a currency selector: the sim never reads that selector for this
    // param. Re-stamped on every load, so a saved copy never goes stale.
    if (entry) {
      const fixed = mode === 'USD' || mode === 'AUD';
      entry.unitCurrency = fixed ? mode : base;
      entry.unitNote = fixed
        ? `${mode}, set by Expense Denomination.`
        : `${base}, this plan's expense currency, in today's prices and re-based for the `
          + `country you live in (Expense Denomination: RESIDENCE).`;
    }
  }

  /**
   * Issue #766 — a scenario saved before deleting a record cleaned up after it still names the
   * deleted stateKey. The one that costs money is `initialState`: the sim boots from it before
   * this load runs, so the deleted property and its loan are carried, and counted in net
   * worth, to the end of the run. Said once per message, as the other load warnings are.
   * @private
   */
  _warnOrphanRecordReferences(cfg) {
    for (const { key, where } of orphanRecordReferences(cfg)) {
      const msg = `Scenario still references deleted record "${key}" in ${where.join(', ')}. `
        + (where.some(w => w.startsWith('initialState.'))
          ? 'Its starting state is carried into the run (and its value counted in net worth). '
          : '')
        + 'Open the scenario in the workbench and save any record to clean it up (issue #766).';
      if (_warnedOnce.has(msg)) continue;
      _warnedOnce.add(msg);
      console.warn(msg);
    }
  }

  /**
   * Warn about an Australian job whose person owns no super fund (design 119 §6.3). Its
   * SG, sacrifice and personal contributions go nowhere: payroll no longer borrows
   * another person's fund. A warning, not an error, because a plan may model the wage
   * alone on purpose.
   *
   * @private
   */
  _warnUnpaidBonuses(cfg) {
    for (const b of cfg.bonuses ?? []) {
      const person = (cfg.persons ?? []).find(p => p?.id === b.personId);
      const problem = bonusJobProblem(b, person, buildSpells(cfg.jobs, person, null));
      if (problem) console.warn(`Bonus "${b.id}" is not paid: ${problem}.`);
    }
  }

  _warnAuJobsWithoutFund(cfg) {
    const accounts = cfg.accounts ?? [];
    const onePerson = (cfg.persons ?? []).length <= 1;
    const hasFund = personId => accounts.some(a =>
      (a?.role === ACCOUNT_ROLES.SUPER || a?.__type === 'SuperannuationAccount')
      && (a.ownerId === personId || (a.ownerId == null && onePerson)));
    const warned = new Set();
    for (const j of cfg.jobs ?? []) {
      const au = j?.workCountry === 'AU' || (j?.workCountry == null && j?.wageCurrency === 'AUD');
      if (!au || warned.has(j.personId) || hasFund(j.personId)) continue;
      warned.add(j.personId);
      console.warn(`Person "${j.personId}" has an Australian job ("${j.id}") but no super `
        + 'fund of their own; no AU super contributions will be made for them.');
    }
  }

  /**
   * Seed the market and security index levels at 100 (design 101 §6). After the fork,
   * because it needs the growth rates a toolset seeds and the registry
   * `_projectSecurities` wrote; here rather than in a toolset's `state()`, for
   * `_projectSecurities`' reason: one call site that reaches both load paths. A scenario
   * without growth rates (no economic-regimes toolset) gets no index.
   *
   * @private
   */
  _seedIndexLevels(cfg, services) {
    const sim = services?.simulationRegistry?.getPrimary?.();
    if (!sim?.state || sim.state.marketIndex) return;
    const start = cfg?.simStart ?? sim.startDate ?? null;
    if (start == null) return;
    Object.assign(sim.state, seedIndexLevels(sim.state, new Date(start).getTime()));
  }

  /**
   * Project `cfg.securities` into `sim.state.securities` (design 94 §4).
   *
   * **Here, and not in `buildSim()`, for the same reason `_applyRandomSeed` is here**:
   * `buildSim()` runs BEFORE the config is loaded, so at construction time the scenario does
   * not yet know its own securities. A registry written into `cfg.initialState` would be
   * read at a moment when it is not there yet — the "config field in state is not read"
   * trap, which in this case would degrade silently to Option A rather than throwing.
   *
   * And here rather than in either branch below, because it must reach BOTH the toolset
   * compile path and the serialized-graph path. `state.people` has had three drifted
   * projections in this repo; one shared call site is how that stops happening again.
   *
   * The registry is FROZEN (`buildSecurityRegistry`), which is what makes `cloneState`'s
   * by-reference sharing safe — see design 94 §6.4.
   *
   * @private
   */
  _projectSecurities(cfg, services) {
    const sim = services?.simulationRegistry?.getPrimary?.();
    if (!sim) return;
    // Design 94 step 3 REVERSED step 2's "absent means absent" for this key, and the
    // reversal is the migration itself: once every equity lot is a position in a security,
    // there is no such thing as a scenario with no registry. The four synthetic market
    // securities (§9.1) are always present — including markets the scenario does not hold
    // at boot, because a lot born mid-run picks its market from `resolveRateKey`, not from
    // the boot portfolio, and a lot naming an absent security is silently back on Option A.
    //
    // Authored securities come SECOND but may not collide: `buildSecurityRegistry` throws
    // on a duplicate id, so the `sec-auto-` prefix is reserved rather than shadowable.
    sim.state.securities = scenarioSecurityRegistry(cfg);
  }

  /**
   * Apply the scenario's `randomSeed` parameter to the live sim's in-loop RNG.
   *
   * This has to happen HERE rather than in `buildSim()`, and the ordering is the
   * whole point: `buildSim()` runs BEFORE the params are loaded, so at construction
   * time the scenario does not yet know its own seed. Every stochastic process —
   * FX (design 47), the yield curve (design 67), equity return paths (design 74) —
   * draws from `sim.rng`, so before this existed there was no way to vary a single
   * deterministic run's path at all: `randomSeed` was simply an unread key, and
   * every run of a stochastic scenario drew the identical sequence. That silently
   * made a seed sweep look like a robust result when it was one path measured
   * repeatedly.
   *
   * An explicit `buildSim({ seed })` always wins (`seedWasExplicit`). Monte Carlo
   * relies on that: its per-iteration seed is the entire mechanism for drawing
   * distinct paths, and letting a scenario parameter override it would collapse
   * every iteration onto one ordering — the design 74 defect, re-introduced from
   * the other side.
   *
   * @private
   */
  _applyRandomSeed(cfg, services) {
    const sim = services?.simulationRegistry?.getPrimary?.();
    // Design 107 §15.5 — year-keyed substreams, for comparing two arms against ONE realised
    // path. Applied here rather than at `buildSim()` for the same reason the seed is: the
    // parameters do not exist yet at construction. Read even when no seed is authored, because
    // the two settings are independent — the default seed is still a seed.
    if (sim && cfg?.parameters?.rngStreams === true) sim.useRngStreams = true;
    const seed = cfg?.parameters?.randomSeed;
    if (seed == null) return;
    if (!sim || sim.seedWasExplicit) return;
    sim.reseed(seed);
  }

  /**
   * Normalize every `saleDestinationAccount` from an account **id** to that
   * account's **stateKey** (design 72 §2).
   *
   * The asset editors write `a.stateKey ?? a.id` into the field, so a destination
   * chosen while the account had no stateKey yet — every UI-created account, whose
   * stateKey is stamped later — persists as a bare id. So does any scenario saved
   * before that fallback existed. Runtime account state carries `stateKey` but not
   * `id`, so `resolveSaleDestinationKey` cannot recover from it downstream: the
   * lookup misses and the proceeds silently fall back to the country cash pool,
   * where they earn the savings rate instead of the chosen account's returns for
   * the rest of the run. That mis-routing was Gap 2's ~3%-instead-of-~8% marginal
   * compounding.
   *
   * Both carriers are rewritten, because either can be the live one: the domain
   * records feed the toolset-compile path, and the persisted `events[].data` feeds
   * the serialized-graph path.
   *
   * @private
   */
  _normalizeSaleDestinations(cfg, services) {
    const byId      = new Map();
    const stateKeys = new Set();
    for (const a of services.accountService?.getAll() ?? []) {
      if (!a.stateKey) continue;
      stateKeys.add(a.stateKey);
      if (a.id) byId.set(a.id, a.stateKey);
    }
    if (byId.size === 0) return;
    // A value that already names a live account's stateKey is left alone, so an
    // id that happens to collide with another account's stateKey cannot hijack it.
    const remap = (holder) => {
      const dest = holder?.saleDestinationAccount;
      if (dest && !stateKeys.has(dest) && byId.has(dest)) holder.saleDestinationAccount = byId.get(dest);
    };
    // The deserialized service records are what the toolsets actually read; the
    // cfg lists are rewritten too so a re-serialization persists the normal form.
    for (const list of [
      cfg.companyEquities, cfg.realProperties, cfg.collectibles,
      services.companyEquityService?.getAll(),
      services.realPropertyService?.getAll(),
      services.collectibleService?.getAll(),
    ]) {
      for (const rec of (list ?? [])) remap(rec);
    }
    for (const ev of (cfg.events ?? [])) remap(ev?.data);
    for (const b of (cfg.bequests ?? [])) {
      for (const a of (b?.assets ?? [])) remap(a);
    }
  }

  /**
   * Register each account/asset/person native currency code, plus any
   * free-standing money param's currency, with the schema registry so the
   * display layer can convert money fields (design 10 §Phase 4/5). Runs on
   * both the compile and deserialize paths.
   * @private
   */
  _registerDisplayCurrencies(cfg, services) {
    const reg = services.schemaRegistry;
    if (!reg) return;
    for (const a of services.accountService?.getAll() ?? []) {
      if (a.stateKey) reg.registerAccount(a.stateKey, a);
    }
    for (const p of services.realPropertyService?.getAll() ?? []) {
      if (!p.stateKey) continue;
      reg.registerAsset(p.stateKey, p);
      // Design 54 P2: the property toolsets synthesize the mortgage as a plain
      // `<prop>Loan` state entry that is never in accountService, so stamp it here
      // in the property's currency (the same fallback the toolsets stamp on it).
      if ((p.mortgageBalance ?? 0) > 0) {
        const code = p.currency?.code ?? currencyForCountry(p.country ?? 'US');
        const loanKey = loanKeyForProperty(p.stateKey);
        reg.registerCurrencyPaths(['balance', 'minimumBalance', 'monthlyPayment', ...LOAN_MONEY_STAMPS]
          .map(f => `${loanKey}.${f}`), code);
        // Kind 'loan', NOT 'account': accountBalanceKeys() scopes the shipped reports,
        // and keeping these loans out of it is what stops the mortgage double-count
        // (spending-classification.js, `DEBT_PRINCIPAL`).
        reg.registerDisplayRecord(loanKey, {
          name: `${p.name ?? p.stateKey} Loan`, country: p.country ?? 'US', ownerId: p.ownerId ?? null,
        }, 'loan');
      }
    }
    for (const c of services.collectibleService?.getAll() ?? []) {
      if (c.stateKey) reg.registerAsset(c.stateKey, c);
    }
    for (const e of services.companyEquityService?.getAll() ?? []) {
      if (e.stateKey) reg.registerAsset(e.stateKey, e);
    }
    // Design 63: funded inherited-asset state keys + the death-tax reporting buckets.
    for (const b of services.bequestService?.getAll() ?? []) {
      for (const a of (b.assets ?? [])) {
        if (!a.stateKey) continue;
        const code = a.currency?.code ?? (a.country === 'AU' ? 'AUD' : 'USD');
        reg.registerCurrencyPaths([`${a.stateKey}.balance`, `${a.stateKey}.value`, `${a.stateKey}.costBasis`], code);
        // Inline inherited assets are plain descriptors, not model instances, so
        // they need the display-name stamp registerAccount/registerAsset give the
        // promoted ones for free (design 70 §5) — otherwise `beq1IraAccount`
        // renders as "Beq 1 Ira Account".
        // `kind` follows the tagged type so a RealProperty/Collectible bequest is
        // not mistaken for an account by accountBalanceKeys().
        const kind = (a.__type === 'RealProperty' || a.__type === 'Collectible') ? 'asset' : 'account';
        reg.registerDisplayRecord(a.stateKey, { ...a, ownerId: a.ownerId ?? b.heirId ?? null }, kind);
      }
    }
    reg.registerCurrencyPaths(['neInheritanceTaxYTD'], 'USD');
    reg.registerCurrencyPaths(['auSuperDeathTaxYTD'], 'AUD');
    // Per-person income currency (monthlyWage / socialSecurityMonthly).
    for (const person of services.personService?.getAll() ?? []) {
      reg.registerPerson(person);
      // Design 116 — a person with jobs carries `spells` instead of `monthlyWage`; each
      // spell's base is in its own wage currency.
      reg.registerSpells(person, (cfg.jobs ?? []).filter(j => j?.personId === person.id));
    }
    // Free-standing money params (e.g. monthlyExpenses) stamp the state paths
    // they own with the currency chosen in the param editor.
    for (const p of (Array.isArray(cfg?.params) ? cfg.params : [])) {
      if (p?.type === 'Money' && Array.isArray(p.currencyStateKeys)) {
        reg.registerCurrencyPaths(p.currencyStateKeys, p.currency ?? p.defaultCurrency);
      }
    }
  }

  /**
   * Design 63 §14: promote each ACTIVE bequest's inherited brokerage / real-property
   * / collectible OUT of `cfg.bequests[].assets` into the matching top-level cfg
   * record list (accounts / realProperties / collectibles), tagged
   * `{ inherited, bequestId }` + basis metadata and seeded at value/balance 0. Once
   * hoisted they are ordinary config records — they deserialize into their services,
   * flow through the per-record param generation + cascade, appear in the UI/opt
   * lists, and serialize ONCE (never double). Retirement / super stay inline (SECURE
   * stream / lump-sum). An inert bequest (no inheritanceDate) is left untouched so the
   * reference golden is byte-identical (§14 regression guard). Idempotent: a record
   * already present by stateKey (a new-format save) is not re-added.
   * @private
   */
  _promoteBequestAssets(cfg) {
    const bequests = cfg.bequests ?? [];
    if (bequests.length === 0) return;
    cfg.accounts       = cfg.accounts       ?? [];
    cfg.realProperties = cfg.realProperties ?? [];
    cfg.collectibles   = cfg.collectibles   ?? [];
    for (const b of bequests) {
      if (b.inheritanceDate == null) continue;
      const remaining = [];
      for (const asset of (b.assets ?? [])) {
        const meta = inheritedAssetMeta(asset.__type);
        // AU super stays inline (forced taxed lump-sum, not an ongoing account);
        // non-inherited or keyless descriptors untouched. Brokerage / property /
        // collectible AND — since design 63 §15 (P8) — inherited IRA/401(k)/Roth are
        // promoted to first-class records (RAs take a dedicated `inherited-*` role).
        if (!meta || meta.isSuper || !asset.stateKey) { remaining.push(asset); continue; }
        const { list, rec } = this._bequestAssetToRecord(asset, meta, b, cfg);
        if (!list.some(r => r.stateKey === asset.stateKey)) list.push(rec);
      }
      b.assets = remaining;
    }
  }

  /**
   * Build the top-level cfg record (serialized shape) for one inherited brokerage /
   * real-property / collectible asset, plus the cfg list it belongs in. The `INHERIT`
   * event funds it at the date; here it seeds at value/balance 0. The record carries
   * the inheritance metadata the funding reducer reads (design 63 §14 P1).
   * @private
   * @returns {{ list: object[], rec: object }}
   */
  _bequestAssetToRecord(asset, meta, bequest, cfg) {
    const country  = asset.country ?? 'US';
    const currency = asset.currency ?? (country === 'AU'
      ? { code: 'AUD', symbol: 'A$' } : { code: 'USD', symbol: '$' });
    const ownerId  = asset.ownerId ?? bequest.heirId ?? null;
    const inh = {
      inherited:                  true,
      // Link on the bequest's STATEKEY, not its id: the id is (re)assigned by
      // BequestService.createBequest at deserialize (after this hoist), so it isn't
      // stable here; the stateKey is the bequest's durable identity.
      bequestId:                  bequest.stateKey ?? bequest.id,
      inheritedValue:             asset.inheritedValue ?? 0,
      deceasedCostBase:           asset.deceasedCostBase ?? null,
      deceasedAcquisitionDate:    asset.deceasedAcquisitionDate ?? null,
      inheritedFromMainResidence: asset.inheritedFromMainResidence ?? false,
      // Design 150 D9 — an inherited brokerage lot's security and the decedent's §1296 basis.
      ...(asset.inheritedSecurityId != null ? { inheritedSecurityId: asset.inheritedSecurityId } : {}),
      ...(asset.deceasedUsAdjustedBasis != null ? { deceasedUsAdjustedBasis: asset.deceasedUsAdjustedBasis } : {}),
    };
    if (meta.category === 'real-property') {
      return { list: cfg.realProperties, rec: {
        __type: 'RealProperty', name: asset.name ?? 'Inherited Home', stateKey: asset.stateKey,
        value: 0, appreciationRate: asset.appreciationRate ?? 0.04,
        plannedSaleDate: asset.plannedSaleDate ?? null, ownerId, country, currency,
        isPrimaryResidence: false, ...inh } };
    }
    if (meta.category === 'collectible') {
      return { list: cfg.collectibles, rec: {
        __type: 'Collectible', name: asset.name ?? 'Inherited Collectible', stateKey: asset.stateKey,
        value: 0, appreciationRate: asset.appreciationRate ?? 0.035,
        plannedSaleDate: asset.plannedSaleDate ?? null, isGold: asset.isGold ?? false,
        ownerId, country, currency, ...inh } };
    }
    // Inherited RETIREMENT (design 63 §15, P8): IRA / 401(k) / Roth promote to a
    // first-class account under a DEDICATED `inherited-*` role, so the heir's own
    // role-keyed RMD / contribution / conversion machinery never touches it, while
    // the SECURE 10-year stream (which drains by stateKey) still drains it and
    // `drawdownPriority: null` keeps it out of discretionary drawdown. It keeps its
    // RA class (`__type`) + `contributionBasis: 0` (IRD — whole balance is ordinary
    // income on distribution). Super never reaches here (excluded by the caller).
    if (meta.isRetirement) {
      return { list: cfg.accounts, rec: {
        __type: asset.__type, name: asset.name ?? 'Inherited Retirement', stateKey: asset.stateKey,
        type: meta.accountType, role: meta.inheritedRole, balance: 0,
        ownerId, country, currency, drawdownPriority: null, allowsEarlyWithdrawal: true,
        contributionBasis: 0,
        // Carry any directly-authored SECURE 10-year drawdown knobs onto the promoted
        // record so `_inheritedRaAccounts` reads them there (design 63 §15). The
        // `raAsset.*` params (regenerated from this record) re-cascade over these on
        // every load, so a param and a directly-authored value converge to one source.
        distributionMode: asset.distributionMode ?? null,
        fillCeiling:      asset.fillCeiling ?? null,
        lumpYear:         asset.lumpYear ?? null,
        weights:          asset.weights ?? null,
        ...inh } };
    }
    // account (inherited brokerage).
    return { list: cfg.accounts, rec: {
      __type: 'BrokerageAccount', name: asset.name ?? 'Inherited Brokerage', stateKey: asset.stateKey,
      type: 'brokerage', role: country === 'AU' ? 'au-stock' : 'us-stock', balance: 0,
      ownerId, country, currency, drawdownPriority: asset.drawdownPriority ?? 2,
      growthRate: asset.growthRate ?? null, dividendRate: asset.dividendRate ?? null, ...inh } };
  }

  /**
   * Back-compat shim: rewrite legacy country-code spellings ('AUS'→'AU', 'USA'→'US')
   * on persisted scenarios to the canonical ISO-3166-1 alpha-2 form (design 20 §10.2).
   * Covers the country-coded fields that ride on a saved cfg: person residency/citizen
   * records and the `startingResidency` parameter (both the flat map and the typed
   * params array). Can be removed once local dev caches predating the rename are gone.
   * @private
   */
  _normalizeCountryCodes(cfg) {
    for (const rec of (cfg.persons ?? [])) {
      if (rec.residency != null) rec.residency = normalizeCountryCode(rec.residency);
      if (Array.isArray(rec.citizen)) rec.citizen = rec.citizen.map(normalizeCountryCode);
    }
    if (cfg.parameters?.startingResidency != null) {
      cfg.parameters.startingResidency = normalizeCountryCode(cfg.parameters.startingResidency);
    }
    for (const p of (Array.isArray(cfg.params) ? cfg.params : [])) {
      if (p?.name === 'startingResidency' && p.value != null) {
        p.value = normalizeCountryCode(p.value);
      }
    }
  }

  /**
   * Derive `earningsBasis` from the seed `balance − contributionBasis` on every
   * retirement account in the config (design 53 §8), the same way a holdings-bearing
   * account's `balance` is derived from Σ holdings. The user authors `balance` (or
   * holdings) and `contributionBasis`; earnings is the remainder, so the invariant
   * `contributionBasis + earningsBasis == balance` holds by construction and any
   * hand-entered `earningsBasis` (or an older over-committed save) is normalized away.
   *
   * Seed-only (§8.3): runs on the COMPILE-from-toolsets branch, where cfg.accounts
   * are initial values the sim re-evolves — never on a toolset-less serialized graph,
   * whose ledger legitimately diverges mid-run (that divergence is the deferred-tax
   * signal). Must run after `_normalizeParams` (which cascades the `contributionBasis`
   * param onto the record) and before `deserializePersonsAccounts` reads it.
   * @private
   */
  _normalizeRetirementBasis(cfg) {
    // Design 84 G2 — how much of a wrapper's OPENING earnings to treat as already
    // derived. 1 (default) reproduces the pre-G2 s99B charge on the opening slice, so
    // G2 changes only what the sim itself accrues; 0 asserts the whole opening balance
    // is unrealised appreciation. The truth is between, unknowable from the plan, and
    // therefore a sweep axis rather than a number to guess.
    const raw = cfg?.parameters?.openingDerivedFraction
      ?? (cfg?.params ?? []).find(p => p?.name === 'openingDerivedFraction')?.value;
    const openingDerivedFraction = Number.isFinite(raw) ? raw : 1;
    for (const acct of (Array.isArray(cfg.accounts) ? cfg.accounts : [])) {
      if (acct && RETIREMENT_ROLES.has(acct.role)) deriveEarningsBasis(acct, { openingDerivedFraction });
    }
  }

  /**
   * Sync cfg.params → cfg.parameters and cascade param values onto person/account
   * records via each param's optional `node` declaration.
   *
   * Must run before deserializePersonsAccounts so that param-driven person fields
   * (e.g. birthDate, monthlyWage) are up to date when the service reads the records.
   * @private
   */
  _normalizeParams(cfg) {
    this._normalizeCountryCodes(cfg);
    this._applyParamAliases(cfg);
    // Issue #798 — before the sync, so the flat bag the compiler reads gets the baked graph.
    this._bakePersistedLiquidityAxes(cfg);

    // Sync cfg.params (typed UI array) → cfg.parameters (plain key→value the compiler reads).
    if (Array.isArray(cfg.params) && cfg.params.length > 0) {
      cfg.parameters = cfg.parameters ?? {};
      for (const p of cfg.params) {
        cfg.parameters[p.name] = (p.type === 'Date' && p.value) ? new Date(p.value) : p.value;
        // Money params keep a numeric value (the compiler reads it as-is); their
        // currency rides alongside on the param entry. Default it when absent so
        // older configs (saved before Phase 5) acquire the schema's currency.
        if (p.type === 'Money') {
          if (p.currency == null && p.defaultCurrency != null) {
            p.currency = p.defaultCurrency;
          }
          // Expose the chosen native currency to the compiler/toolsets under a
          // sibling `<key>Currency` key, since cfg.parameters is a flat number
          // map that otherwise drops it. Handlers that debit a Money figure
          // (expenses, healthcare) convert it into the target account currency.
          const sib = moneySiblingOf(p.name);
          if (sib) cfg.parameters[sib] = p.currency ?? p.defaultCurrency ?? null;
        }
      }
    }

    // Issue #802 — after the sync, before the cascade: the first compile runs the values the
    // first save will write.
    this._seedScenarioSchemaDefaults(cfg);

    // Fallback node-lookup from scenario class schemas. Configs saved before the
    // `node` declaration was introduced for a given param won't have it on the stored
    // entry. The scenario schema is the ground truth; using it here means the cascade
    // works on the first Rebuild of an old config, before _mergeParamSchema (which
    // runs after compilation) has had a chance to backfill.
    //
    // When cfg.scenarioClass is unresolved (e.g. user-created scenarios whose
    // scenarioId is a user-generated "u:N" ID rather than the class ID
    // "intl-retirement"), fall back to ALL registered scenario classes so that
    // node-linked params still cascade correctly.
    const schemaNodeByKey = new Map();
    const schemasToSearch = cfg.scenarioClass
      ? [cfg.scenarioClass]
      : [...SCENARIO_CLASS_BY_ID.values()];
    for (const cls of schemasToSearch) {
      for (const s of (cls?.getParamSchema?.() ?? [])) {
        if (s.node && !schemaNodeByKey.has(s.key)) schemaNodeByKey.set(s.key, s.node);
      }
    }

    // Generic param→node cascade: each schema entry with a `node` declaration drives
    // a field update on cfg.persons, cfg.accounts, or cfg.realProperties before
    // compilation. Only explicitly declared fields are touched; all other fields
    // remain authoritative from their records.
    //
    // Values can arrive two ways and we honor both so node params apply regardless
    // of how the cfg was assembled:
    //   1. The typed cfg.params array (the UI / round-tripped path) — the node is
    //      schema-owned metadata (cascade declaration, built-in strategy maps,
    //      owner stride), never user-edited, so the live schema node is
    //      authoritative; the entry's persisted node is only a fallback for
    //      user scenarios whose class can't be resolved. Preferring the schema
    //      node here also heals schema drift on the FIRST load (before
    //      _mergeParamSchema re-syncs the persisted entry), e.g. a scenario saved
    //      before the accountPriority node gained `customStrategiesKey` — which
    //      otherwise silently drops every custom drawdown strategy.
    //   2. cfg.parameters only (the flat map) — e.g. templates from
    //      buildDefaultConfig() that never materialized a params array, as used by
    //      the optimizer's cfgTemplate fallback and library consumers. These are
    //      caught by a second pass over the schema's node list.
    const appliedKeys = new Set();
    for (const p of (Array.isArray(cfg.params) ? cfg.params : [])) {
      const node = schemaNodeByKey.get(p.name) ?? p.node;
      if (!node) continue;
      const val = cfg.parameters?.[p.name];
      if (val === undefined) continue;
      this._applyParamNode(cfg, node, val);
      appliedKeys.add(p.name);
    }

    // Second pass: schema-declared nodes whose value is present only in the flat
    // cfg.parameters map (no typed array entry). Skips keys already handled above.
    for (const [key, node] of schemaNodeByKey) {
      if (appliedKeys.has(key)) continue;
      const val = cfg.parameters?.[key];
      if (val === undefined) continue;
      this._applyParamNode(cfg, node, val);
    }

    // Third pass (design 55 §3): generated per-record keys in the flat map with no
    // typed-array entry yet — the first-load path for MC/Opt/import overrides and
    // aliased legacy keys, before _mergeParamSchema materializes the generated
    // schema post-compile. The node is decoded from the key itself.
    for (const key of Object.keys(cfg.parameters ?? {})) {
      if (appliedKeys.has(key) || !isGeneratedParamKey(key)) continue;
      const node = decodeGeneratedParamKey(key);
      const val  = cfg.parameters[key];
      if (!node || val === undefined) continue;
      this._applyParamNode(cfg, node, val);
    }

    // Design 99 P2 — accounts no longer carry equity rates. Runs AFTER the cascade, so a
    // per-record rate param has already landed on its account and is dropped with it.
    retireRateParams(cfg);
    // Design 115 §12 — a retired behavioral strategy would otherwise compile to nothing, silently.
    retireBehavioralStrategies(cfg);
    // Roth study F6 — the conversion always runs on 31 Dec, so its saved month/day are dropped.
    retireRothConversionDate(cfg);
    // Design 129 §3.3 — an authored stock–bond ρ that cannot move this plan says so. Once per
    // message per process, so a Monte Carlo batch that loads the plan per path prints it once.
    for (const msg of stockBondCorrelationWarnings(cfg.parameters)) {
      if (_warnedOnce.has(msg)) continue;
      _warnedOnce.add(msg);
      console.warn(msg);
    }
  }

  /**
   * Issue #802 — give every NODE-LESS scenario-class param that neither store sets its schema
   * default, in the flat bag, before the compile.
   *
   * `_mergeParamSchema` materializes those defaults into `cfg.params` AFTER the compile, so they
   * are saved — but the compile that just ran never saw them, and the reload of that save runs a
   * different plan (`drawdownSleeveWeights` null on one load, set on the next). That is a cfg
   * that names its class but was saved without its params: a headless cfg saved into the app,
   * an older file, a hand-written import.
   *
   * Node-backed params are left alone: their value lives on a record the cfg already carries, and
   * a schema default cascaded over it would overwrite the plan. An authored value — including an
   * explicit `null` — is never replaced.
   * @private
   */
  _seedScenarioSchemaDefaults(cfg) {
    const schema = cfg.scenarioClass?.getParamSchema?.() ?? [];
    if (schema.length === 0) return;
    cfg.parameters = cfg.parameters ?? {};
    for (const s of schema) {
      if (s.node || s.defaultValue === undefined || cfg.parameters[s.key] !== undefined) continue;
      const v = s.defaultValue;
      cfg.parameters[s.key] = (s.type === 'Date' && v) ? new Date(v) : v;
      const sib = s.type === 'Money' ? moneySiblingOf(s.key) : null;
      if (sib && cfg.parameters[sib] === undefined) cfg.parameters[sib] = s.defaultCurrency ?? 'USD';
    }
  }

  /**
   * Issue #798 — a `pool.` / `gate.` / `shape.` axis value persisted in `cfg.params` is baked
   * into the graph it overlays, and the key is dropped.
   *
   * Those axes are runner-only (design 110 §10.3): the plan's pool sizes, gate thresholds and
   * switch years live in `liquidityGraph` / `liquidityShapes` / `liquidityGraphSchedule`, and a
   * hidden key in `cfg.params` is a second authority nobody can see. Older study files carry one
   * (`buildVariant` wrote them as params before it baked), and `_mergeParamSchema` used to reset
   * it to the identity, so the arm ran the plan's value with nothing said. Baking keeps the run
   * the author asked for, and says so; the next save writes the baked graph.
   *
   * A flat-bag value that DIFFERS from the persisted one is a runner's injection (an MC path,
   * a grid cell): that is the run, the resolver applies it to the authored graph, and baking the
   * persisted value underneath it would compound the two. Only the typed entry goes.
   * @private
   */
  _bakePersistedLiquidityAxes(cfg) {
    if (!Array.isArray(cfg.params) || !cfg.params.some(p => isLiquidityAxisKey(p?.name))) return;
    const axes = {};
    for (const p of cfg.params) {
      if (!isLiquidityAxisKey(p?.name)) continue;
      const flat = cfg.parameters?.[p.name];
      if (flat !== undefined && flat !== p.value) continue;
      axes[p.name] = p.value;
      if (cfg.parameters) delete cfg.parameters[p.name];
    }
    cfg.params = cfg.params.filter(p => !isLiquidityAxisKey(p?.name));

    const entryOf = (k) => cfg.params.find(p => p?.name === k);
    const authored = {};
    for (const k of LIQUIDITY_AXIS_TARGET_PARAMS) {
      const e = entryOf(k);
      authored[k] = e ? e.value : cfg.parameters?.[k];
    }
    const { graphs, moved } = bakeLiquidityAxes(authored, axes);
    for (const k of LIQUIDITY_AXIS_TARGET_PARAMS) {
      if (graphs[k] === authored[k]) continue;
      const e = entryOf(k);
      if (e) e.value = graphs[k];
      cfg.parameters = cfg.parameters ?? {};
      cfg.parameters[k] = graphs[k];
    }
    if (moved.length === 0) return;
    const msg = `Scenario saved ${moved.map(k => `${k} = ${axes[k]}`).join(', ')} as a plan param. `
      + 'Pool, gate and shape axes are sweep levers only, so the value was baked into the '
      + 'liquidity graph instead; save the scenario to keep it (issue #798).';
    if (_warnedOnce.has(msg)) return;
    _warnedOnce.add(msg);
    console.warn(msg);
  }

  /**
   * Design 55 §11: rewrite retired flat per-record param keys to their generated
   * equivalents so saved scenarios and MC/Opt configs stay alive after the static
   * entries are removed from the schema. The alias map ({ legacyKey → generatedKey })
   * is scenario-class-owned; when cfg.scenarioClass is unresolved (user scenarios)
   * we union the maps of all registered classes, mirroring the schemaNode fallback.
   *
   * A `null` target marks a RETIRED key — one whose value nothing reads any more, so
   * there is no successor to carry it onto and the entry is simply dropped (see
   * design/inconsistencies §4.10). Everything else is a rename.
   *
   * A legacy key's value is carried onto the generated key. Because a renamed
   * persisted param keeps its old `node` — which is byte-identical to the generated
   * node — the param→record cascade is unaffected. Runs before the params→parameters
   * sync so both the typed array and the flat map are normalized in one pass.
   * @private
   */
  _applyParamAliases(cfg) {
    const aliases = ScenarioLoader.paramAliasesFor(cfg);
    if (aliases.size === 0) return;

    // Typed params: rename legacy → generated key. Drop a legacy entry when the
    // generated key is already present (avoid a duplicate key corrupting the
    // params→parameters sync); otherwise the generated entry wins.
    if (Array.isArray(cfg.params)) {
      const names = new Set(cfg.params.map(p => p.name));
      const kept = [];
      for (const p of cfg.params) {
        if (!aliases.has(p.name)) { kept.push(p); continue; }
        const target = aliases.get(p.name);
        if (target === null) continue;     // retired key → drop it
        if (names.has(target)) continue;   // generated entry already present → drop legacy dup
        p.name = target;
        names.add(target);
        kept.push(p);
      }
      cfg.params = kept;
    }

    // Flat map (MC/Opt overrides, raw imports): move the value to the generated key
    // unless one is already set, then drop the legacy key.
    if (cfg.parameters && typeof cfg.parameters === 'object') {
      for (const [legacy, target] of aliases) {
        if (!(legacy in cfg.parameters)) continue;
        if (target !== null && !(target in cfg.parameters)) cfg.parameters[target] = cfg.parameters[legacy];
        delete cfg.parameters[legacy];
      }
    }
  }

  /**
   * The `{ legacyKey → generatedKey }` alias map that applies to this cfg.
   *
   * Extracted from `_applyParamAliases` so callers OUTSIDE the loader can resolve the
   * same renames the loader will perform. `applyParamBagToConfig` needs it: a param bag
   * from Monte Carlo or the optimizer is keyed by the LEGACY names (`stockBalance`,
   * `primaryMonthlyWage`), while the typed `cfg.params` entries have already been renamed
   * to their generated successors — so matching a bag key against `p.name` alone silently
   * drops every aliased lever.
   *
   * When `cfg.scenarioClass` is unresolved (user scenarios, whose scenarioId is `u:N`)
   * the maps of all registered classes are unioned, mirroring the schemaNode fallback.
   * A `null` target is RETIRED and is kept in the map so callers can tell "absent" from
   * "present with no successor" via `has()`.
   *
   * @param {object} cfg
   * @returns {Map<string, string|null>}
   */
  static paramAliasesFor(cfg) {
    const aliases = new Map();
    const classes = cfg?.scenarioClass ? [cfg.scenarioClass] : [...SCENARIO_CLASS_BY_ID.values()];
    for (const cls of classes) {
      const map = cls?.getParamAliases?.() ?? null;
      if (!map) continue;
      for (const [legacy, target] of Object.entries(map)) {
        if (!aliases.has(legacy)) aliases.set(legacy, target);
      }
    }
    return aliases;
  }

  /**
   * Apply a single param value to the cfg record(s) named by its `node`.
   * Pure dispatch over node.type; shared by both cascade passes in _normalizeParams.
   * @private
   */
  _applyParamNode(cfg, node, val) {
    if (node.type === 'farm') {
      // Design 134 — a farm lever lands on its `cfg.farm` table row (`<kind>.<rowId>`).
      const dot = node.id.indexOf('.');
      const table = FARM_PARAM_TABLES[node.id.slice(0, dot)];
      const rec = table ? (cfg.farm?.[table] ?? []).find(r => r.id === node.id.slice(dot + 1)) : null;
      if (rec) rec[node.field] = val;
      return;
    }
    if (node.type === 'residencyMove') {
      // Design 143 phase 2 — `move.<id>.elect.<personId>` decodes to id `<id>.elect`: the
      // person joins or leaves the row's i1Electors (a move id holds no dot).
      if (node.id.endsWith('.elect')) {
        const row = (cfg.residencyMoves ?? []).find(r => r.id === node.id.slice(0, -'.elect'.length));
        if (row) {
          const on = val === true || val === 'true' || val === 1;
          const set = new Set(row.i1Electors ?? []);
          if (on) set.add(node.field); else set.delete(node.field);
          row.i1Electors = [...set];
        }
        return;
      }
      // Design 143 phase 1a — a move's date lands on its `cfg.residencyMoves` row.
      const rec = (cfg.residencyMoves ?? []).find(r => r.id === node.id);
      if (rec && node.field === 'date') {
        rec.date = val == null || val === '' ? null
          : String(val instanceof Date ? val.toISOString() : val).slice(0, 10);
      }
      return;
    }
    if (node.type === 'job') {
      // Design 116 phase 4 — a job lever lands on its `cfg.jobs` row.
      const rec = (cfg.jobs ?? []).find(r => r.id === node.id);
      if (rec) {
        if (JOB_DATE_PARAM_FIELDS.has(node.field)) {
          const day = val == null || val === '' ? null
            : String(val instanceof Date ? val.toISOString() : val).slice(0, 10);
          // Q2: a start OWNS the boundary it shares with the previous job's end, so moving
          // it moves that end too — one variable for one fact. Matched on the OLD start,
          // which makes a second pass of the cascade a no-op.
          if (node.field === 'startDate' && rec.startDate != null) {
            const prev = cfg.jobs.find(r => r !== rec && r.personId === rec.personId
              && r.endDate != null && String(r.endDate).slice(0, 10) === String(rec.startDate).slice(0, 10));
            if (prev) prev.endDate = day;
          }
          rec[node.field] = day;
        } else {
          rec[node.field] = val;
        }
      }
    } else if (node.type === 'person') {
      const rec = (cfg.persons ?? []).find(r => r.id === node.id);
      // Design 15: canonicalize Date values to full ISO strings so the
      // cascaded field matches the serialized representation everywhere.
      // A design-117 date field (the 401(k) rollover) lands as 'YYYY-MM-DD', like a sale.
      if (rec) {
        rec[node.field] = DATE_RECORD_FIELDS.has(node.field) ? roundRecordField(node.field, val)
          : (val instanceof Date ? val.toISOString() : val);
        // The dropdown's blank is the record's `null` — what the serializer, the people editor and
        // `residency-utils` all mean by "no state". Writing the '' through made a reopened plan's
        // person differ from the one it was saved from (issue #802).
        if (node.field === 'residencyState' && rec.residencyState === '') rec.residencyState = null;
      }
    } else if (node.type === 'account') {
      const rec = (cfg.accounts ?? []).find(r => r.stateKey === node.stateKey);
      if (rec) {
        // A holdings-bearing account's balance is DERIVED from Σ holdings.marketValue.
        // The holdings are authoritative (the editor disables the balance field and
        // refuses to param-link it when holdings exist), and holdings/basis are
        // explicitly out of the param surface (design 55 §13). So a `balance` param
        // must NOT drive them: re-derive the balance from the holdings and ignore the
        // (possibly stale) param value. Without this, editing any holding — including
        // an account's single default holding — is silently reverted on Rebuild when
        // the persisted balance param cascades/rescales over it. Accounts with no
        // holdings keep a plain scalar balance driven by the param.
        const holdings = Array.isArray(rec.holdings) ? rec.holdings : null;
        if (node.field === 'balance' && holdings && holdings.length > 0) {
          rec.balance = +holdings.reduce((s, h) => s + (Number(h?.marketValue) || 0), 0).toFixed(2);
        } else if (node.field === 'balanceTarget') {
          // Design 55 §13: the hidden, compile-only MC/Opt lever for a holdings-bearing
          // account's total balance. It is never persisted (see _mergeParamSchema), so its
          // presence here means the MC/Opt runner injected a sampled value into
          // cfg.parameters — realize it non-destructively. When holdings already exist
          // (a re-loaded/serialized graph), rescale them so Σ marketValue === target,
          // preserving the sleeve mix and gain ratio; otherwise (a fresh compile, before
          // the toolset bootstraps holdings) set the scalar balance the compiler seeds
          // holdings from. Either way re-derive `balance` so the §4.4 invariant holds.
          if (holdings && holdings.length > 0) {
            rec.holdings = rescaleHoldingsToBalance(rec.holdings, val);
            rec.balance = +rec.holdings.reduce((s, h) => s + (Number(h?.marketValue) || 0), 0).toFixed(2);
          } else {
            rec.balance = val;
          }
        } else {
          // A date field (the super draw date) lands as 'YYYY-MM-DD'.
          rec[node.field] = roundRecordField(node.field, val);
        }
      }
    } else if (node.type === 'realProperty') {
      const rec = (cfg.realProperties ?? []).find(r => r.stateKey === node.stateKey);
      // Round whole-number fields (dollar value) but NOT fractional
      // rates like appreciationRate (design 55 property template) — Math.round on a
      // 0.04 rate would zero it, corrupting appreciation on Rebuild. A date field (the
      // sale, purchase and move-in dates) lands as 'YYYY-MM-DD'.
      if (rec) rec[node.field] = roundRecordField(node.field, val);
    } else if (node.type === 'collectible') {
      // Same shape as realProperty: whole-number value, a sale date as 'YYYY-MM-DD',
      // fractional rates passed through. Without this branch the generated `coll.<sk>.plannedSaleDate`
      // param never reached its record, so the §6 harvest (which re-seeds a generated
      // param from its record) blanked the value on every Rebuild/reload — and the
      // collectible editor, whose sale-year field is param-owned, showed it empty.
      const rec = (cfg.collectibles ?? []).find(r => r.stateKey === node.stateKey);
      if (rec) rec[node.field] = roundRecordField(node.field, val);
    } else if (node.type === 'companyEquity') {
      const rec = (cfg.companyEquities ?? []).find(r => r.stateKey === node.stateKey);
      if (rec) rec[node.field] = roundRecordField(node.field, val);
    } else if (node.type === 'bequest') {
      // Design 63: the inheritanceDate param activates an inert bequest. Null keeps
      // it inert (no INHERIT event); a date lands as 'YYYY-MM-DD' (design 117).
      const rec = (cfg.bequests ?? []).find(r => r.stateKey === node.stateKey);
      if (rec) rec[node.field] = (val == null ? null : roundRecordField(node.field, val));
    } else if (node.type === 'bequestAsset') {
      // Design 63 §12.3: per-inherited-RA-asset drawdown knobs cascade onto the
      // matching asset nested in a bequest. distributionMode is a string enum (no
      // rounding); fillCeiling / lumpYear are numeric.
      const cast = (v) => (v == null || v === '')
        ? null
        : (typeof v === 'string' ? v : roundRecordField(node.field, v));
      let target = null;
      for (const b of (cfg.bequests ?? [])) {
        const asset = (b.assets ?? []).find(x => x.stateKey === node.stateKey);
        if (asset) { target = asset; break; }
      }
      // Design 63 §15 (P8): a PROMOTED inherited RA lives in `cfg.accounts`, not
      // `bequest.assets` — cascade its SECURE-drawdown knobs onto the promoted record
      // so `_inheritedRaAccounts` reads them there (the §14.4 de-gen guard also needs
      // an owning record for the regenerated `raAsset.*` param).
      if (!target) target = (cfg.accounts ?? []).find(r => r.inherited && r.stateKey === node.stateKey);
      if (target) target[node.field] = cast(val);
    } else if (node.type === 'accountPriority') {
      // Fan one categorical strategy value out to drawdownPriority across many
      // accounts by role. Per-owner ranking (ownerOrder/ownerStride) keeps each
      // owner's same-role buckets in a distinct band so the primary drains before
      // the spouse. All scenario-specific data rides on the node, keeping this generic.
      //
      // User-authored strategies (stored in cfg.parameters[customStrategiesKey] as
      // [{ name, roles }]) are merged over the built-in `strategies` map so a custom
      // name resolves identically to a built-in one.
      let strategies = node.strategies ?? {};
      const custom = node.customStrategiesKey
        ? cfg.parameters?.[node.customStrategiesKey] : null;
      if (Array.isArray(custom) && custom.length > 0) {
        strategies = { ...strategies };
        for (const s of custom) {
          if (s?.name) strategies[s.name] = s.roles ?? {};
        }
      }
      // Lever B (design 58 §4-B): the WEIGHTED sentinel synthesizes the role→rank
      // map from the per-role `<weightKeyPrefix>.<role>` params — the drawdown
      // order is the ascending sort of the weights (lowest drawn first). This is
      // the optimizer's "search the order" mode: a smooth, role-stable encoding
      // the solver tunes directly. Same-role siblings share a weight → one tier
      // (Lever C splits it). Cash roles always rank 0 (drawn first). Reuses the
      // rest of this cascade (eligibility set, owner banding) unchanged.
      let priorities;
      if (node.weightMode && val === node.weightMode) {
        // Only rank roles an account actually backs (design 58 build-time filter):
        // phantom roles are inert on consumption but would otherwise litter the
        // synthesized order and inflate the solver's search space.
        const presentRoles = new Set(
          (cfg.accounts ?? []).map(a => a?.role).filter(Boolean));
        priorities = synthesizeWeightedPriorities(node, cfg.parameters, presentRoles);
      } else {
        priorities = strategies[val];
      }
      if (priorities) {
        // A selected strategy is authoritative over drawdown-eligible accounts:
        // each gets its mapped rank (+ owner band) or is cleared to null when the
        // strategy doesn't rank its role (excluded from drawdown). "Eligible" is
        // any role that appears in some strategy; savings/target roles never do,
        // so they keep their authored null. This keeps partial user-authored
        // strategies predictable (unranked roles drop out) and is a no-op for the
        // complete built-ins (which rank every eligible role).
        // Per-owner banding (design 35): the selected drawdownOwnerOrdering mode
        // overrides the node's default ownerOrder/ownerStride. POOLED uses stride 0
        // so same-role accounts across owners share a priority tier.
        // Design 81 phase 7a (D7): ONE resolver, shared with the online commit and the
        // recorded-run replay. The mode table used to be written out on the node here and
        // hard-coded again in `cockpit-controller.js`; they agreed by coincidence.
        const mode = node.ownerModeKey ? cfg.parameters?.[node.ownerModeKey] : null;
        const { ownerOrder, ownerStride } = resolveOwnerBanding(mode, node);
        const eligible = new Set(
          Object.values(strategies).flatMap(m => (m ? Object.keys(m) : [])));
        for (const rec of (cfg.accounts ?? [])) {
          if (!eligible.has(rec.role)) continue;
          const base = priorities[rec.role];
          if (base == null) { rec.drawdownPriority = null; continue; }
          const rank = Math.max(0, ownerOrder.indexOf(rec.ownerId));
          rec.drawdownPriority = base + rank * ownerStride;
        }
      } else if (val != null && !(val in strategies)) {
        // Fail loud: the selected strategy name resolves to neither a built-in
        // nor a custom strategy (typo, or a custom strategy renamed after it was
        // selected — the selection didn't follow the rename). Without this the
        // cascade is a silent no-op and accounts keep stale/authored priorities,
        // which looks like the drawdown order is simply being ignored. (A present
        // key with a null value — e.g. the built-in CUSTOM — is an intentional
        // hand-tune no-op and is not warned.)
        console.warn(
          `[ScenarioLoader] Drawdown strategy "${val}" is not defined ` +
          `(no built-in or custom strategy by that name). Account drawdown ` +
          `priorities left unchanged. Available: ${Object.keys(strategies).join(', ')}`);
      }
    }
  }

  /**
   * State keys that are DERIVED by the toolset state projection every load and are never
   * authored by hand. `buildSim()` seeds `sim.state` from the saved `cfg.initialState`
   * BEFORE the compiler runs, and the compiler merges its patches with `Object.assign` —
   * which can add a key but never remove one. So a key the projection deliberately stopped
   * emitting survives from the previous save and silently keeps driving the run.
   *
   * That is not hypothetical: design 97 §23's `liquidityGraphEnabled: false` makes
   * `resolveLiquidityGraph` return null, so the projection emits neither key — and on a
   * saved scenario the pool spend order came straight back off the stale snapshot. The
   * switch turned off the flow reducers and the rebalancer (both read params) while the
   * draw order stayed pooled: a half-off run, which is worse than either state.
   *
   * The rule is narrow on purpose: only keys the projection OWNS outright. An authored
   * value that happens to live in state is not eligible.
   * @private
   */
  _evictStaleDerivedState(services, statePatches) {
    const sim = services.simulationRegistry?.getPrimary?.();
    if (!sim?.state) return;
    for (const key of TOOLSET_DERIVED_STATE_KEYS) {
      if (!(key in statePatches) && (key in sim.state)) delete sim.state[key];
    }
  }

  /**
   * Compile the toolset declarations into the services, then snapshot the
   * resulting graph back onto cfg and normalize cfg.params against the combined
   * scenario + toolset param schema.
   * @private
   */
  _compileFromToolsets(cfg, services) {
    const { paramSchema: toolsetParamSchema, statePatches } =
      new ScenarioCompiler(this._toolsetRegistry).compile(cfg, services);
    cfg.initialState = statePatches;
    this._evictStaleDerivedState(services, statePatches);

    // Snapshot the compiled graph back to cfg so the config is a complete
    // serialized representation usable by newScenario() and import/export.
    const { eventService, handlerService, reducerService,
            personService, accountService, realPropertyService, collectibleService, companyEquityService } = services;
    cfg.events         = (eventService?.getAll()         ?? []).map(n => ScenarioSerializer._serializeEvent(n));
    cfg.handlers       = (handlerService?.getAll()       ?? []).map(n => ScenarioSerializer._serializeHandler(n));
    cfg.actions        = []; // action stubs are re-derived from handler generatedActionTypes at load time
    cfg.reducers       = (reducerService?.getAll()       ?? []).map(n => ScenarioSerializer._serializeReducer(n));
    cfg.persons        = (personService?.getAll()        ?? []).map(n => ScenarioSerializer._serializePerson(n));
    cfg.accounts       = (accountService?.getAll()       ?? []).map(n => ScenarioSerializer._serializeAccount(n));
    cfg.realProperties = (realPropertyService?.getAll()  ?? []).map(n => ScenarioSerializer._serializeRealProperty(n));
    cfg.collectibles   = (collectibleService?.getAll()   ?? []).map(n => ScenarioSerializer._serializeCollectible(n));
    cfg.companyEquities = (companyEquityService?.getAll() ?? []).map(n => ScenarioSerializer._serializeCompanyEquity(n));

    // Design 55 §7.3: warn when a country carries more than one transaction account
    // (ambiguous debit target). Zero flagged is fine — the SAVINGS-role fallback covers it.
    StateRegistry.validateTransactionAccounts(cfg.accounts);

    // Design 55: derive one param per (record × template-field) from the live,
    // just-re-snapshotted records and merge them into the schema. Ranked after
    // scenario-class + toolset entries; generated keys are namespaced so they
    // never collide with the retained static/global keys. `defaultValue` is the
    // current record value, which is also the §6 harvest for changed records.
    const generatedSchema = ScenarioParamGenerator.generate(cfg);
    this._mergeParamSchema(cfg, [...(toolsetParamSchema ?? []), ...generatedSchema]);
  }

  /**
   * Issue #804 — the scenario-class params a cfg with no resolvable class actually ran.
   *
   * A headless `buildDefaultConfig()` cfg carries no class id, so its scenario params live only
   * in the flat bag, which the save does not write. The first open that names the class then
   * materialized them from the schema DEFAULT, and the next open cascaded that default over the
   * records (ROTH_FIRST came back TAXABLE_FIRST). So: every key a registered scenario schema
   * declares and the bag holds a value for is materialized, with that value. A key the bag
   * does not hold is not, so no default is ever invented. The first class that declares a key
   * supplies its metadata, as the node fallback in `_normalizeParams` does; a load that names
   * the class re-syncs it.
   * @private
   */
  _unresolvedScenarioSchema(cfg) {
    const out = [];
    const seen = new Set();
    for (const cls of SCENARIO_CLASS_BY_ID.values()) {
      for (const s of (cls?.getParamSchema?.() ?? [])) {
        if (seen.has(s.key) || cfg.parameters?.[s.key] === undefined) continue;
        seen.add(s.key);
        out.push(s);
      }
    }
    return out;
  }

  /**
   * Merge the combined scenario + toolset param schema into cfg.params.
   *
   * Three cases:
   *   - cfg.params absent → build from scratch using schema defaults.
   *   - cfg.params present → backfill missing metadata fields (schema drift) and
   *     append any schema keys not yet in cfg.params.
   *   - No schema entries → no-op.
   *
   * Scenario-class entries win on key collisions (richer labels/groups, node
   * declarations). Within toolset entries the first occurrence wins so that
   * shared keys (e.g. monthlyExpenses in both US_RETIREMENT and AU_RETIREMENT)
   * don't create duplicates that would corrupt the params→parameters sync loop.
   * @private
   */
  _mergeParamSchema(cfg, toolsetParamSchema) {
    const scenarioSchema = cfg.scenarioClass?.getParamSchema?.() ?? this._unresolvedScenarioSchema(cfg);
    const scenarioKeys   = new Set(scenarioSchema.map(s => s.key));
    const toolsetEntries = [];
    const seenToolsetKeys = new Set();
    for (const t of (toolsetParamSchema ?? [])) {
      if (scenarioKeys.has(t.key) || seenToolsetKeys.has(t.key)) continue;
      seenToolsetKeys.add(t.key);
      toolsetEntries.push(t);
    }
    const combinedSchema = [...scenarioSchema, ...toolsetEntries];
    if (combinedSchema.length === 0) return;

    // Design 55 §13: a hidden generated per-record param (e.g. `balanceTarget`) is a
    // compile-only MC/Opt lever. It must NOT be materialized into cfg.params, because a
    // persisted value would sync into cfg.parameters and rescale the holdings on the next
    // Rebuild — reverting direct holding edits (the exact bug the derived-balance fix
    // avoids). Keeping it out of cfg.params leaves it present ONLY when the MC/Opt runner
    // transiently injects it into cfg.parameters. It stays in the generated schema (via
    // ScenarioParamGenerator.generate) so the MC/Opt eligibility index still discovers it.
    const isCompileOnly = s => s.hidden && isGeneratedParamKey(s.key);
    const persistableSchema = combinedSchema.filter(s => !isCompileOnly(s));

    // Seed entry.value from cfg.parameters when it carries an explicit value
    // (e.g. set by buildDefaultConfig or a JSON import). Otherwise fall back
    // to the schema's defaultValue. This keeps the UI representation aligned
    // with the value the compiler actually used.
    //
    // Omit the `value` key entirely when both sources are undefined — some
    // structured-clone implementations (notably jsdom's) drop undefined props,
    // which would otherwise make active.params and structuredClone(active.params)
    // unequal.
    const _toEntry = s => {
      const v = cfg.parameters?.[s.key];
      const value = v !== undefined ? v : s.defaultValue;
      const entry = { name: s.key, label: s.label, type: s.type, group: s.group };
      if (value !== undefined) entry.value = value;
      if (s.description) entry.description = s.description;
      if (s.node)        entry.node        = s.node;
      if (s.options)     entry.options     = s.options;
      if (s.optionLabels) entry.optionLabels = s.optionLabels;
      if (s.optionDefaults) entry.optionDefaults = s.optionDefaults;
      if (s.dynamicOptionsFrom) entry.dynamicOptionsFrom = s.dynamicOptionsFrom;
      // `optionsFrom` names a SCENARIO COLLECTION the choices are read from at render
      // time (design 94 §10.2c: the securities registry). Without it here the flag never
      // reached the entry the params panel renders, and the picker resolved an empty
      // list on every path — a control that draws nothing, which reads as "this scenario
      // has no securities" rather than as a lost field.
      if (s.optionsFrom) entry.optionsFrom = s.optionsFrom;
      // `ordered` promotes a multi-select from a SET to a SEQUENCE (design 94 step 10).
      if (s.ordered)     entry.ordered     = s.ordered;
      if (s.visibleWhen) entry.visibleWhen = s.visibleWhen;
      if (s.inertWhen)   entry.inertWhen   = s.inertWhen;
      if (s.inertReason) entry.inertReason = s.inertReason;
      if (s.hidden)      entry.hidden      = s.hidden;
      // A date pinned to one day of the year (design 117 D5): the editor offers the year.
      if (s.dateAnchor)  entry.dateAnchor  = s.dateAnchor;
      // Money param metadata (design 10 §Phase 5): seed the chosen currency from
      // cfg.parameters' sibling override or the schema default; carry the state
      // paths this param stamps and its default for re-seeding.
      if (s.type === 'Money') {
        const sib = moneySiblingOf(s.key);
        entry.currency        = (sib && cfg.parameters?.[sib]) ?? s.defaultCurrency ?? 'USD';
        if (s.defaultCurrency)    entry.defaultCurrency    = s.defaultCurrency;
        if (s.currencyStateKeys)  entry.currencyStateKeys  = s.currencyStateKeys;
      }
      return entry;
    };

    // Issue #802 — a generated record param materialized HERE is cascaded onto its record now,
    // as the reload's param→record pass would do with it. Otherwise a record that omits a
    // templated field (a farm row with no `yieldShock`) gains the template default one save
    // later, and the first save is not what the reload writes. The value is the record's own,
    // or the default the compile already used for the missing field, so the run is unchanged.
    const cascadeMaterialized = (entries) => {
      for (const e of entries) {
        if (e.node && e.value !== undefined && isGeneratedParamKey(e.name)) {
          this._applyParamNode(cfg, e.node, e.value);
        }
      }
    };

    if (!Array.isArray(cfg.params)) {
      cfg.params = persistableSchema.map(_toEntry);
      cascadeMaterialized(cfg.params);
      return;
    }

    // Schema-drift guard:
    //   - Backfill any metadata fields (label, group, type, description, node)
    //     that are missing on existing cfg.params entries. This lets scenarios
    //     saved before a metadata field was introduced (e.g. description for
    //     UI tooltips) pick it up on the next load without losing user values.
    //   - Append schema entries whose key isn't yet in cfg.params with the
    //     schema's defaults.
    const schemaByKey = new Map(combinedSchema.map(s => [s.key, s]));
    for (const p of cfg.params) {
      const s = schemaByKey.get(p.name);
      if (!s) continue;
      // Generated per-record params derive their label/group from the record
      // (design 55 §4), so they are schema-owned — re-sync them rather than only
      // backfilling. This keeps a migrated legacy entry (aliased from e.g.
      // rothBalance, which kept the old "US Account Balances" group) consistent
      // with freshly-generated siblings under the per-record group.
      if (isGeneratedParamKey(p.name)) {
        if (s.label)       p.label       = s.label;
        if (s.group)       p.group       = s.group;
        // Description is field-level template metadata (design 55 §4), not user data,
        // so re-sync it (drives the hover tooltip) rather than only backfilling — this
        // propagates a template description edit onto already-persisted generated params.
        if (s.description) p.description = s.description;
      } else {
        if (p.label === undefined && s.label)                p.label       = s.label;
        // The GROUP is schema-owned for a schema param, like `type` below: it is an arrangement
        // of the Parameters panel, nothing in the UI writes it, and a regrouping (design 114
        // §7.1 moved the pool params out of Spending) has to reach already-saved scenarios or
        // they keep the old arrangement forever.
        if (s.group)                                         p.group       = s.group;
      }
      // Type is schema-owned metadata (the UI type selector is disabled for
      // schema params), so a schema type change (e.g. Array→AgeBandList,
      // Text→Enum) must propagate onto already-persisted entries — not just be
      // backfilled when absent.
      if (s.type        && p.type !== s.type)                p.type        = s.type;
      // The anchor is schema-owned too (design 117 D5): it is what a pinned date means.
      if (s.dateAnchor)  p.dateAnchor = s.dateAnchor;
      else if (p.dateAnchor) delete p.dateAnchor;
      if (p.description === undefined && s.description)     p.description = s.description;
      // The node is schema-owned metadata (the param→record cascade declaration),
      // not user data — so re-sync it from the schema rather than only backfilling
      // when absent. This propagates node-shape changes onto already-persisted
      // entries (e.g. the accountPriority node gaining `customStrategiesKey`),
      // which a stale persisted node would otherwise shadow, silently breaking
      // custom drawdown strategies. Mirrors the type/options/dynamicOptionsFrom drift handling.
      if (s.node)                                            p.node        = s.node;
      // Options are schema-owned (the available choices; the user's selection
      // lives in `value`), so adopt schema option-list changes onto persisted
      // entries — not just backfill when absent. E.g. a new AGE_BANDED choice
      // added to spendingStrategy must surface on already-saved scenarios.
      if (s.options)                                         p.options     = s.options;
      // optionLabels ride with `options`: what the dropdown SHOWS for each stored id
      // (design 102 §3). Schema-owned, so a relabel reaches already-saved scenarios.
      if (s.optionLabels)        p.optionLabels = s.optionLabels;
      else if (p.optionLabels)   delete p.optionLabels;
      // optionDefaults rides with `options` for the RateKeyMap editors: `options` is the
      // closed key list, `optionDefaults` the built-in fallback each blank cell resolves
      // to. Both are schema-owned, so a re-calibrated default (say a property beta) must
      // reach an already-persisted scenario — a stale table would quietly tell the user
      // a blank cell means something it no longer means.
      if (s.optionDefaults)      p.optionDefaults = s.optionDefaults;
      else if (p.optionDefaults) delete p.optionDefaults;
      // dynamicOptionsFrom is schema-owned (names the sibling list param whose
      // entries extend this param's selectable options live in the UI).
      if (s.dynamicOptionsFrom)  p.dynamicOptionsFrom = s.dynamicOptionsFrom;
      else if (p.dynamicOptionsFrom) delete p.dynamicOptionsFrom;
      // optionsFrom / ordered are schema-owned for the same reason `options` is: they
      // describe the CONTROL, not the user's selection (which lives in `value`). Both
      // arrived after scenarios were already saved, so backfilling only when absent would
      // leave every existing scenario rendering the old control — which for `optionsFrom`
      // means an empty picker and for `ordered` means an order the user cannot reorder.
      if (s.optionsFrom)         p.optionsFrom = s.optionsFrom;
      else if (p.optionsFrom)    delete p.optionsFrom;
      if (s.ordered)             p.ordered     = s.ordered;
      else if (p.ordered)        delete p.ordered;
      // visibleWhen is schema-owned UI metadata (conditional param visibility),
      // so re-sync it too — adopt new conditions and clear ones the schema dropped.
      if (s.visibleWhen)         p.visibleWhen = s.visibleWhen;
      else if (p.visibleWhen)    delete p.visibleWhen;
      // inertWhen / inertReason (#767): the same kind of schema-owned UI metadata — when
      // sibling params make the run ignore this one, and the sentence that says why.
      if (s.inertWhen)           p.inertWhen   = s.inertWhen;
      else if (p.inertWhen)      delete p.inertWhen;
      if (s.inertReason)         p.inertReason = s.inertReason;
      else if (p.inertReason)    delete p.inertReason;
      // Design 55 §6 harvest: a generated per-record param is a linked field whose
      // record is authoritative after the param→record cascade + compile
      // re-snapshot. `s.defaultValue` is the current record value, so refresh
      // p.value from it rather than leaving a stale persisted value — otherwise a
      // direct domain edit (harvested into the record) would be shadowed by the
      // old param value on the next Rebuild. A targeted exception to the
      // "backfill only when undefined" rule below, scoped to generated keys.
      // Gated on `s.node`, not the namespace (issue #798): the leg-C axes (`pool.`, `gate.`,
      // `shape.`) are generated but RECORD-LESS, and their defaultValue is an identity, so this
      // refresh would silently reset an authored value. (They are baked out of cfg.params in
      // `_bakePersistedLiquidityAxes`; this keeps the next node-less family from re-opening it.)
      if (isGeneratedParamKey(p.name) && s.node) {
        if (s.defaultValue !== undefined) p.value = s.defaultValue;
      } else if (p.value === undefined && s.defaultValue !== undefined) {
        p.value = s.defaultValue;
      }
      // Money metadata drift: a schema param that became Money (e.g. a config
      // saved when monthlyExpenses was a Number) upgrades in place. The value is
      // already numeric, so forcing the type is safe and is required for the
      // editor to render the currency selector.
      if (s.type === 'Money') {
        p.type = 'Money';
        if (p.currencyStateKeys === undefined && s.currencyStateKeys) p.currencyStateKeys = s.currencyStateKeys;
        if (p.defaultCurrency  === undefined && s.defaultCurrency)    p.defaultCurrency   = s.defaultCurrency;
        if (p.currency         === undefined)                  p.currency         = s.defaultCurrency ?? 'USD';
      }
    }
    const existing = new Set(cfg.params.map(p => p.name));
    const appended = [];
    for (const s of persistableSchema) {
      if (!existing.has(s.key)) appended.push(_toEntry(s));
    }
    cfg.params.push(...appended);
    cascadeMaterialized(appended);

    // Design 55 §14: de-generate orphaned generated params. `ScenarioParamGenerator.
    // generate(cfg)` only emits entries for LIVE records, so `schemaByKey` is the
    // authoritative set of currently valid generated keys. A persisted generated-key
    // param absent from it belongs to a since-deleted record (tombstoned in
    // cfg.deletedDefaults) or a field its record's type no longer templates — so drop
    // it from both cfg.params and the flat cfg.parameters map (plus the Money sibling
    // `<key>Currency`). Scoped to generated keys only: static/global/toolset params are
    // never namespaced this way, and the compile-only `balanceTarget` lever stays in
    // schemaByKey, so neither is ever pruned. Keeps the param surface a function of the
    // live record set in BOTH directions (delete a record + Rebuild → its params vanish).
    cfg.params = cfg.params.filter(p => {
      // Design 63 §12.3: retire the legacy static `inheritanceYear` param. Its
      // per-record replacement is the generated `bequest.<sk>.inheritanceYear`, so a
      // NON-generated param carrying a bequest / bequestAsset node is the superseded
      // static key — drop it (value already lives on the bequest record).
      if (!isGeneratedParamKey(p.name) && (p.node?.type === 'bequest' || p.node?.type === 'bequestAsset')) {
        if (cfg.parameters) delete cfg.parameters[p.name];
        return false;
      }
      if (!isGeneratedParamKey(p.name) || schemaByKey.has(p.name)) return true;
      if (cfg.parameters) {
        delete cfg.parameters[p.name];
        delete cfg.parameters[`${p.name}Currency`];
      }
      return false;
    });
  }

  /**
   * Restore a manually-built or previously-compiled scenario from its serialized
   * graph snapshot, then rehydrate sim.state from cfg.initialState.
   * @private
   */
  _restoreFromGraph(cfg, services) {
    ScenarioSerializer.deserializeGraph(cfg, services);
    const sim = services.simulationRegistry?.getPrimary?.();
    if (sim && cfg.initialState && Object.keys(cfg.initialState).length > 0) {
      Object.assign(sim.state, _cloneState(cfg.initialState));
    }
  }

  /**
   * Drift-merge domain records (persons / accounts / realProperties / collectibles)
   * from cfg.scenarioClass.buildDefaultConfig() into cfg. Append-only: a default
   * entry is added when its key (id for persons, stateKey for the others) is
   * absent from cfg. Never replaces, removes, or reorders existing entries.
   *
   * Deleted-default tombstones (`cfg.deletedDefaults`, keyed the same way) suppress
   * re-adds: a default whose key is tombstoned is skipped even though it is absent.
   * This is how a deliberately-deleted default account stays deleted across Rebuild,
   * while genuinely-new defaults (added to the scenario class after the user saved,
   * and therefore never tombstoned) still get filled in. The tombstone is recorded
   * at harvest time by {@link ScenarioLoader.recordDeletedDefaults}, so it always
   * reflects the user's latest live account set before this merge runs.
   *
   * Toolsets merge too, without tombstones (#461): see {@link ScenarioLoader._mergeToolsets}.
   *
   * No-op when cfg has no scenarioClass (raw JSON imports without class metadata).
   * @private
   */
  _driftMergeDomainRecords(cfg) {
    const ScenarioCls = cfg.scenarioClass;
    if (typeof ScenarioCls?.buildDefaultConfig !== 'function') return;

    const schema = ScenarioCls.getParamSchema?.() ?? [];
    const defaultParams = Object.fromEntries(schema.map(s => [s.key, s.defaultValue]));
    let defaults;
    try {
      defaults = ScenarioCls.buildDefaultConfig(defaultParams, cfg.simStart, cfg.simEnd);
    } catch {
      return;
    }
    if (!defaults) return;

    const tombstones = cfg.deletedDefaults ?? {};
    const append = (cfgList, defaultList, keyFn, deletedKeys) => {
      if (!Array.isArray(defaultList) || defaultList.length === 0) return cfgList;
      const out = Array.isArray(cfgList) ? cfgList : [];
      const present = new Set(out.map(keyFn).filter(k => k != null));
      const deleted = new Set(deletedKeys ?? []);
      for (const def of defaultList) {
        const k = keyFn(def);
        if (k == null || present.has(k) || deleted.has(k)) continue;
        out.push(structuredClone(def));
        present.add(k);
      }
      return out;
    };

    cfg.persons        = append(cfg.persons,        defaults.persons,        r => r.id,       tombstones.persons);
    cfg.accounts       = append(cfg.accounts,       defaults.accounts,       r => r.stateKey, tombstones.accounts);
    cfg.realProperties = append(cfg.realProperties, defaults.realProperties, r => r.stateKey, tombstones.realProperties);
    cfg.collectibles   = append(cfg.collectibles,   defaults.collectibles,   r => r.stateKey, tombstones.collectibles);
    cfg.companyEquities = append(cfg.companyEquities, defaults.companyEquities, r => r.stateKey, tombstones.companyEquities);
    cfg.toolsets        = ScenarioLoader._mergeToolsets(cfg.toolsets, defaults.toolsets);
  }

  /**
   * A toolset the scenario class gained after this scenario was saved (#461). The saved
   * list froze at save time, so a newer toolset's params showed in the editor (the schema is
   * live) while nothing compiled them. The class's toolsets are its wiring, not user data:
   * no editor removes one, so there is no tombstone. Only when one is missing does the list
   * change, to the class's order with any of the scenario's own appended, so a scenario that
   * already has them all compiles exactly as before.
   * @param {string[]} saved
   * @param {string[]} classDefaults
   * @returns {string[]}
   */
  static _mergeToolsets(saved, classDefaults) {
    if (!Array.isArray(saved) || !Array.isArray(classDefaults)) return saved;
    const have = new Set(saved);
    if (classDefaults.every(t => have.has(t))) return saved;
    const ordered = new Set(classDefaults);
    return [...classDefaults, ...saved.filter(t => !ordered.has(t))];
  }

  /**
   * Record which of the scenario class's default domain records are absent from
   * `cfg` — i.e. the user deleted them — into `cfg.deletedDefaults`, so the next
   * {@link ScenarioLoader#_driftMergeDomainRecords} does not re-add them.
   *
   * Recomputed (not unioned) from `defaults − present` each call, so it is
   * self-correcting: re-adding a previously-deleted default drops it from the
   * tombstone automatically. MUST be called from a harvest point (after the live
   * services are snapshotted back into `cfg`) so "absent" reflects a real user
   * deletion rather than a genuinely-new default that drift-merge has not yet
   * filled in. No-op when cfg has no resolvable scenario class.
   *
   * @param {object} cfg — scenario config whose domain lists reflect live state
   */
  static recordDeletedDefaults(cfg) {
    if (!cfg) return;
    let ScenarioCls = cfg.scenarioClass;
    if (!ScenarioCls && cfg.scenarioId) {
      const rawId = cfg.scenarioId.startsWith('p:') ? cfg.scenarioId.slice(2) : cfg.scenarioId;
      ScenarioCls = SCENARIO_CLASS_BY_ID.get(rawId) ?? SCENARIO_CLASS_BY_ID.get(cfg.scenarioId) ?? null;
    }
    if (typeof ScenarioCls?.buildDefaultConfig !== 'function') return;

    const schema = ScenarioCls.getParamSchema?.() ?? [];
    const defaultParams = Object.fromEntries(schema.map(s => [s.key, s.defaultValue]));
    let defaults;
    try {
      defaults = ScenarioCls.buildDefaultConfig(defaultParams, cfg.simStart, cfg.simEnd);
    } catch {
      return;
    }
    if (!defaults) return;

    const missing = (defaultList, cfgList, keyFn) => {
      if (!Array.isArray(defaultList) || defaultList.length === 0) return [];
      const present = new Set((cfgList ?? []).map(keyFn).filter(k => k != null));
      return defaultList.map(keyFn).filter(k => k != null && !present.has(k));
    };

    cfg.deletedDefaults = {
      persons:         missing(defaults.persons,          cfg.persons,         r => r.id),
      accounts:        missing(defaults.accounts,         cfg.accounts,        r => r.stateKey),
      realProperties:  missing(defaults.realProperties,   cfg.realProperties,  r => r.stateKey),
      collectibles:    missing(defaults.collectibles,     cfg.collectibles,    r => r.stateKey),
      companyEquities: missing(defaults.companyEquities,  cfg.companyEquities, r => r.stateKey),
    };
  }
}

/**
 * Deep-clone the simulation state. structuredClone preserves Date objects
 * (which the people map carries) but falls back to JSON-clone for any state
 * that contains class instances structuredClone can't handle.
 */
function _cloneState(state) {
  try {
    return structuredClone(state);
  } catch {
    return JSON.parse(JSON.stringify(state));
  }
}

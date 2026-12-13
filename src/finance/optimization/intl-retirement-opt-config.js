/*
 * Copyright (c) 2026 Terry Packer.
 *
 * Licensed under the Apache License, Version 2.0 (the "License");
 * you may not use this file except in compliance with the License.
 * You may obtain a copy of the License at
 *
 *     http://www.apache.org/licenses/LICENSE-2.0
 */

import { OPT_PARAM_TYPES }            from './optimization-objectives.js';
import { parseDateAnchor, toUtcDate }  from './opt-date.js';
import { DATE_ANCHORS }               from '../../scenarios/year-date-migration.js';
import { INTL_RETIREMENT_DEFAULTS, DRAWDOWN_STRATEGIES, buildDrawdownWeightSchema, IntlRetirementScenario,
         presentDrawdownWeightRoles, drawdownWeightKey, DRAWDOWN_WEIGHT_PREFIX, DRAWDOWN_WEIGHT_SEP,
         buildAllocWeightSchema, presentAllocations, allocWeightKey,
         ALLOC_WEIGHT_PREFIX, ALLOC_WEIGHT_SEP, buildSleeveWeightSchema } from '../../scenarios/intl-retirement-scenario.js';
import { SLEEVE_ORDER_MODES, LOT_STRATEGIES } from '../holdings/holdings-selection.js';
import { REBALANCE_LOT_STRATEGIES } from '../behavioral/rebalance-to-target-apply-reducer.js';
import { SHOCK_LIBRARY }              from '../economic-shocks/shock-library.js';
import { US_STATE_CODES }             from '../tax/state/us-states.js';
import { indexParamSchema, resolveSweepVariables, harvestSweepVariables,
         groupWithAliasSuccessor } from '../param-schema-utils.js';
import { INTL_RETIREMENT_PARAM_ALIASES } from '../../scenarios/intl-retirement-scenario.js';
import { ScenarioParamGenerator } from '../../scenarios/params/scenario-param-generator.js';
import { mpcRunOptions } from '../mpc/run-schedule.js';
import { scalablePoolTargets, poolTargetScaleKey, poolTargetScaleLabel, POOL_TARGET_SCALE_RANGE }
                                     from '../pools/pool-target-scale.js';
import { gateClauseAxes, gateAxisKey, gateAxisLabel, GATE_AXIS_FIELD,
  GATE_THRESHOLD_RANGES, GATE_DWELL_RANGE } from '../pools/pool-gate-axis.js';
import { scheduledShapeAxes, shapeYearShiftKey, shapeYearShiftLabel, SHAPE_YEAR_SHIFT_RANGE }
                                     from '../pools/pool-shape-year-axis.js';

// Lazily index the full param schema by key so Opt variables can inherit identity
// (label / options / visibleWhen) from it rather than duplicating it here.
let _schemaByKey = null;
function schemaByKey() {
  if (!_schemaByKey) _schemaByKey = indexParamSchema(IntlRetirementScenario.buildFullParamSchema());
  return _schemaByKey;
}

const _round6 = x => Math.round(x * 1e6) / 1e6;

/**
 * Default Opt range for a harvested row, by sweep kind (design 98 W3.4). Every
 * harvested row ships disabled; these are starting ranges for the user to narrow.
 */
export function optRowFor(kind, center, entry, window = null) {
  switch (kind) {
    case 'year': {
      // An UNSET year (a sale that does not happen, `sweepUnset`) has no center to range
      // around, so it searches the plan window — every year the sale could land in. The
      // window comes from the cfg, so without one there is no row.
      // A year that is not on the plan's calendar (design 133: a HISTORICAL year) declares its
      // own `sweepRange`, which wins over the plan window and bounds a ±5 range.
      const range = entry?.sweepRange ?? null;
      if (center === null) {
        if (range) return { type: OPT_PARAM_TYPES.INTEGER, min: range.min, max: range.max, step: 1 };
        return window ? { type: OPT_PARAM_TYPES.INTEGER, min: window.from, max: window.to, step: 1 }
          : null;
      }
      const c = Math.round(center);
      return { type: OPT_PARAM_TYPES.INTEGER,
        min: range ? Math.max(range.min, c - 5) : c - 5,
        max: range ? Math.min(range.max, c + 5) : c + 5, step: 1 };
    }
    case 'rate':
      return { type: OPT_PARAM_TYPES.CONTINUOUS,
        min: _round6(center >= 0 ? Math.max(0, center - 0.02) : center - 0.02),
        max: _round6(center + 0.02), step: 0.005 };
    case 'amount': {
      if (center === 0) return null;
      const [lo, hi] = [center * 0.5, center * 1.5].sort((a, b) => a - b);
      return { type: OPT_PARAM_TYPES.CONTINUOUS, min: _round6(lo), max: _round6(hi),
        step: _round6(Math.abs(center) / 10) };
    }
    case 'enum': {
      const values = entry.type === 'Boolean' ? [false, true]
        : (entry.options ?? []).map(o => (o && typeof o === 'object') ? o.value : o);
      return values.length > 1 ? { type: OPT_PARAM_TYPES.ENUM, values } : null;
    }
    case 'date':
      return optDateRowFor(center, entry, window);
    default:
      return null;
  }
}

/**
 * Default Opt range for a `date` row (design 117 §5.1): ±2 years around the center in
 * 1-month steps, or in 1-year steps on the entry's `dateAnchor` day. An UNSET date (a
 * `sweepUnset` event that does not happen) searches the plan window, as an unset year does.
 */
function optDateRowFor(center, entry, window) {
  const anchor = entry?.dateAnchor ?? null;
  const a      = parseDateAnchor(anchor);
  const iso    = (y, m0, d) => new Date(Date.UTC(y, m0, d)).toISOString().slice(0, 10);
  let min, max;
  if (center === null) {
    if (!window) return null;
    min = iso(window.from, a?.month0 ?? 0, a?.day ?? 1);
    max = iso(window.to,   a?.month0 ?? 0, a?.day ?? 1);
  } else {
    const d = toUtcDate(center);
    if (!d) return null;
    const y = d.getUTCFullYear(), m0 = a ? a.month0 : d.getUTCMonth(), day = a ? a.day : d.getUTCDate();
    min = iso(y - 2, m0, day);
    max = iso(y + 2, m0, day);
    // A job date (design 116 Q2) may move only as far as its neighbours leave room for, in
    // whole months, so every combination of in-range values is a valid job sequence.
    // `Date.UTC` rolls a month past 11 into the next year, so the offsets need no carry.
    const reach = entry?.dateReach;
    if (reach && a) {
      // An anchored date (a residency move, design 143) steps whole years, so its reach is
      // whole years either side of the anchor day.
      min = iso(y - Math.min(2, Math.floor(reach.down / 12)), m0, day);
      max = iso(y + Math.min(2, Math.floor(reach.up / 12)), m0, day);
    } else if (reach) {
      // The day clamped to the target month, so the 31st does not roll into the next one.
      const shift = n => iso(y, m0 + n, Math.min(day, new Date(Date.UTC(y, m0 + n + 1, 0)).getUTCDate()));
      min = shift(-reach.down);
      max = shift(reach.up);
    }
  }
  return { type: OPT_PARAM_TYPES.DATE, min, max, step: 1, ...(anchor ? { anchor } : {}) };
}

/**
 * The calendar years a plan runs over, for an unset year's search range: the start year
 * through the end year. Null without a cfg or its dates.
 */
function planWindow(cfg) {
  const year = d => (d == null ? NaN : new Date(d).getUTCFullYear());
  const from = year(cfg?.simStart), to = year(cfg?.simEnd);
  return Number.isFinite(from) && Number.isFinite(to) && to >= from ? { from, to } : null;
}

const D = INTL_RETIREMENT_DEFAULTS;

// Valid US MFJ ordinary-income bracket marginal rates
const US_MFJ_BRACKET_RATES = [0.10, 0.12, 0.22, 0.24, 0.32, 0.35];

/**
 * Static optimization variable configurations for the IntlRetirementScenario.
 *
 * Economic shock variables are NOT listed here — they are generated dynamically
 * by buildOptVariables() based on the scenario's configured shocks array.
 *
 * enabled:true  → included in the search grid by default.
 * enabled:false → available in the UI for the user to toggle on.
 *
 * Config shapes by type:
 *   ENUM       — { values: [...] }
 *   INTEGER    — { min, max, step }
 *   CONTINUOUS — { min, max, step }   (discretised for grid search)
 *
 * Identity is the param schema's job: `visibleWhen` is always inherited from the
 * schema by paramKey (buildOptVariables → resolveSweepVariables), and `label` is
 * inherited when omitted here. A new entry needs only `paramKey` + sweep
 * metadata (type/range/group/enabled); add `label` only to override the schema's
 * or for orphan keys that have no schema entry.
 */
export const DEFAULT_OPTIMIZATION_CONFIGS = [

  // ── Roth Conversion (primary optimization levers) ─────────────────────────
  {
    paramKey: 'rothConversionMaxBracket',
    label:    'Roth Conversion Max Bracket Rate',
    type:     OPT_PARAM_TYPES.ENUM,
    values:   US_MFJ_BRACKET_RATES,
    group:    'Roth Conversion',
    enabled:  true,
    // The bracket ceiling is forward-adjustable each year (design 38 §6.0/§6.3),
    // so design 39's MPC can re-decide it from realized state.
    controllable: true,
  },
  {
    paramKey: 'rothConversionStartYear',
    label:    'Roth Conversion Start Year',
    type:     OPT_PARAM_TYPES.INTEGER,
    min: 2026, max: 2036, step: 1,
    group:    'Roth Conversion',
    enabled:  false,
  },
  {
    paramKey: 'rothConversionEndYear',
    label:    'Roth Conversion End Year',
    type:     OPT_PARAM_TYPES.INTEGER,
    min: 2032, max: 2046, step: 1,
    group:    'Roth Conversion',
    enabled:  false,
  },

  // ── Monthly expenses (sensitivity / what-if) ──────────────────────────────
  {
    paramKey: 'monthlyExpenses',
    label:    'Monthly Expenses',
    type:     OPT_PARAM_TYPES.INTEGER,
    min: 3_000, max: 8_000, step: 500,
    group:    'Transfer & Expenses',
    enabled:  false,
  },

  // ── Cash buffer thresholds ────────────────────────────────────────────────
  {
    paramKey: 'acct.usSavingsAccount.minimumBalance',
    label:    'US Savings Min Balance (USD)',
    type:     OPT_PARAM_TYPES.INTEGER,
    min: 10_000, max: 100_000, step: 10_000,
    group:    'Min Balances',
    enabled:  false,
  },
  {
    paramKey: 'acct.auSavingsAccount.minimumBalance',
    label:    'AU Savings Min Balance (AUD)',
    type:     OPT_PARAM_TYPES.INTEGER,
    min: 10_000, max: 100_000, step: 10_000,
    group:    'Min Balances',
    enabled:  false,
  },

  // Central-bank Prime rates are NOT optimization axes (design 98 W2 follow-up,
  // amending design 56 Decision 6). The household does not choose the policy rate, so
  // "optimising" it only picks whichever end of the range suits the plan. Prime stays
  // the systemic rate sweep for Monte Carlo; `primeSpread` (the bank's markup, which
  // the household does choose by choosing a bank) remains an Opt lever.

  // ── Migration timing ──────────────────────────────────────────────────────
  {
    // A DATE pinned to 1 Jul (design 117 D5): the search steps whole years on that day.
    paramKey: 'moveDate',
    label:    'US→AU Move Date',
    type:     OPT_PARAM_TYPES.DATE,
    min: '2026-07-01', max: '2035-07-01', step: 1, anchor: DATE_ANCHORS.moveDate,
    // The schema's group, so the grid and Opt lists file it where the MC batch list
    // does — beside the move-in-date levers it is swept against.
    group:    'Cross Border',
    enabled:  false,
  },

  // ── State move (design 34 §9 — establish residency in a destination state) ─
  {
    paramKey: 'stateMoveDate',
    label:    'State Move Date',
    type:     OPT_PARAM_TYPES.DATE,
    // Any day since design 145 phase 2; unanchored, so the solver steps in months.
    min: '2026-01-01', max: '2035-01-01', step: 1,
    group:    'US Tax',
    enabled:  false,
  },
  {
    // Categorical axis — the destination state. SD (no income tax) is a valid
    // choice, so the optimizer can land on "establish SD residency".
    paramKey: 'stateMoveDestination',
    label:    'State Move Destination',
    type:     OPT_PARAM_TYPES.ENUM,
    values:   [...US_STATE_CODES],
    group:    'US Tax',
    enabled:  false,
  },

  // ── Real Property sale timing ─────────────────────────────────────────────
  // Harvested per property, as a DATE row on `prop.<sk>.plannedSaleDate` (design 117) —
  // including a property with no planned sale, as an UNSET row searched over the plan
  // window (`sweepUnset`). The legacy rows (`usHouseSaleYear` / `auHouseSaleYear`) named
  // the reference plan's houses.

  // ── Drawdown order (decision lever) ───────────────────────────────────────
  {
    paramKey: 'drawdownStrategy',
    label:    'Drawdown Strategy',
    type:     OPT_PARAM_TYPES.ENUM,
    values:   Object.keys(DRAWDOWN_STRATEGIES),
    group:    'Spending',
    enabled:  false,
  },
  // Cross-border drawdown mode (design 58 Lever A). Sweep LOCAL_FIRST vs GLOBAL —
  // AUTO is omitted as a sweep value since it just resolves to one of the two via
  // the strategy; the optimizer should search the actual behaviors.
  {
    paramKey: 'crossBorderDrawdown',
    label:    'Cross-Border Drawdown',
    type:     OPT_PARAM_TYPES.ENUM,
    values:   ['LOCAL_FIRST', 'GLOBAL'],
    group:    'Spending',
    enabled:  false,
  },
  // Within-tier draw policy (design 58 Lever C). Categorical sweep over how a
  // shared drawdown tier is split; SEQUENTIAL is the byte-identical default.
  {
    paramKey: 'withinTierDraw',
    label:    'Within-Tier Draw',
    type:     OPT_PARAM_TYPES.ENUM,
    values:   ['SEQUENTIAL', 'EQUAL', 'PROPORTIONAL'],
    group:    'Spending',
    enabled:  false,
  },
  // Drawdown weights (design 58 Lever B — optimize-the-order mode). One CONTINUOUS
  // axis per investment role; the draw order is the ascending sort of the weights,
  // so the solver *searches* the order rather than picking a preset. These are
  // gated by the schema's visibleWhen (drawdownStrategy=WEIGHTED), so they drop out
  // of the sweep unless WEIGHTED is the selected strategy. The named strategies are
  // warm-starts (drawdownWeightsFromStrategy); each is one setting of these weights.
  ...buildDrawdownWeightSchema().map(s => ({
    paramKey: s.key,
    label:    s.label,
    type:     OPT_PARAM_TYPES.CONTINUOUS,
    min:      s.min, max: s.max, step: s.step,
    group:    'Spending',
    enabled:  false,
  })),

  // Allocation-aware drawdown (design 65). Lever A: which sleeve to sell first for a
  // spending debit (FIFO is the byte-identical default). Lever B: which lots within
  // the sleeve. Both categorical; WEIGHTED unlocks the per-class sleeveWeight axes.
  {
    paramKey: 'drawdownSleeveOrder',
    label:    'Drawdown Sleeve Order',
    type:     OPT_PARAM_TYPES.ENUM,
    values:   SLEEVE_ORDER_MODES,
    group:    'Spending',
    enabled:  false,
  },
  {
    paramKey: 'drawdownLotStrategy',
    label:    'Drawdown Lot Strategy',
    type:     OPT_PARAM_TYPES.ENUM,
    values:   LOT_STRATEGIES,
    group:    'Spending',
    enabled:  false,
  },
  // Sleeve weights (design 65 Lever A — optimize-the-sell-order mode). One CONTINUOUS
  // axis per asset class; the sell order is the ascending sort of the weights. Gated
  // by the schema's visibleWhen (drawdownSleeveOrder=WEIGHTED), so they drop out of
  // the sweep unless WEIGHTED is selected.
  ...buildSleeveWeightSchema().map(s => ({
    paramKey: s.key,
    label:    s.label,
    type:     OPT_PARAM_TYPES.CONTINUOUS,
    min:      s.min, max: s.max, step: s.step,
    group:    'Spending',
    enabled:  false,
  })),
  // Rebalance coupling weight (design 65 Lever C). Continuous w_mix; 0 = off. Search
  // how aggressively a drawdown doubles as a rebalance (over-weight sleeve sold first).
  {
    paramKey: 'drawdownRebalanceWeight',
    label:    'Drawdown Rebalance Coupling',
    type:     OPT_PARAM_TYPES.CONTINUOUS,
    min:      0, max: 3, step: 0.25,
    group:    'Spending',
    enabled:  false,
  },

  // Allocation weights (design 61 Lever A — searchable static mix). One CONTINUOUS
  // axis per non-residual allocation class; the applied target mix is synthesized
  // from these via stick-breaking (always on the simplex, no scale-degenerate ray).
  // Gated by the schema's visibleWhen (allocationStrategy=OPTIMIZED), so they drop
  // out of the sweep unless OPTIMIZED is selected. Named presets are warm-starts.
  ...buildAllocWeightSchema().map(s => ({
    paramKey: s.key,
    label:    s.label,
    type:     OPT_PARAM_TYPES.CONTINUOUS,
    min:      s.min, max: s.max, step: s.step,
    group:    'Allocation',
    enabled:  false,
  })),

  // Split rebalance drift bands (design 61 Lever C — §OQ3). Taxable defaults wide,
  // sheltered tight; both are opt/MPC knobs, gated on the TARGET_ALLOCATION strategy.
  {
    paramKey: 'rebalanceDriftBandTaxable',
    label:    'Rebalance Drift Band — Taxable',
    type:     OPT_PARAM_TYPES.CONTINUOUS,
    min: 0.02, max: 0.20, step: 0.01,
    group:    'Allocation',
    enabled:  false,
  },
  // Which lots a taxable rebalance sells (flag 22 of the macro-regimes study). Categorical;
  // FIFO is the byte-identical default.
  {
    paramKey: 'rebalanceLotStrategy',
    label:    'Rebalance Lot Strategy',
    type:     OPT_PARAM_TYPES.ENUM,
    values:   REBALANCE_LOT_STRATEGIES,
    group:    'Allocation',
    enabled:  false,
  },
  // The equity market target (flag 28 option 2): international share per country.
  {
    paramKey: 'rebalanceIntlShareUs',
    label:    'International Share — US Accounts',
    type:     OPT_PARAM_TYPES.CONTINUOUS,
    min: 0, max: 1, step: 0.05,
    group:    'Allocation',
    enabled:  false,
  },
  {
    paramKey: 'rebalanceIntlShareAu',
    label:    'International Share — AU Accounts',
    type:     OPT_PARAM_TYPES.CONTINUOUS,
    min: 0, max: 1, step: 0.05,
    group:    'Allocation',
    enabled:  false,
  },
  {
    paramKey: 'rebalanceDriftBandSheltered',
    label:    'Rebalance Drift Band — Sheltered',
    type:     OPT_PARAM_TYPES.CONTINUOUS,
    min: 0.01, max: 0.20, step: 0.01,
    group:    'Allocation',
    enabled:  false,
  },
  // Bond-ladder length (design 66 §G8 Phase C). Integer rung count; the BondLadderReducer
  // reads it (compile branch) / the MPC cockpit re-wires it live. Gated on the BOND_LADDER
  // strategy by the schema's visibleWhen. Longer = more duration/yield/rate-risk.
  {
    paramKey: 'bondLadderRungs',
    label:    'Bond Ladder Length (rungs)',
    type:     OPT_PARAM_TYPES.INTEGER,
    min: 2, max: 15, step: 1,
    group:    'Allocation',
    enabled:  false,
  },

  // Inheritance — the inherited-RA drawdown knobs (design 63 §6.2) are now GENERATED
  // per inherited-RA asset (`raAsset.<stateKey>.fillCeiling` opt:true, design 63
  // §12.3), so they are opt-able via the generated schema rather than hand-listed
  // here as global keys.

  // ── Spending Strategies ────────────────────────────────────────────────────
  // Each ENUM value is an array — matches the EnumMulti param type.
  {
    paramKey: 'spendingStrategy',
    label:    'Spending Strategy',
    type:     OPT_PARAM_TYPES.ENUM,
    values:   [['FIXED'], ['REGIME_AWARE'], ['GUARDRAIL'], ['FIXED', 'REGIME_AWARE'], ['GUARDRAIL', 'REGIME_AWARE']],
    group:    'Spending Strategies',
    enabled:  false,
  },
  {
    paramKey: 'regimeAwareCutPct',
    label:    'Regime-Aware Spending Cut',
    type:     OPT_PARAM_TYPES.CONTINUOUS,
    min: 0.05, max: 0.40, step: 0.05,
    group:    'Spending Strategies',
    enabled:  false,
  },
  {
    paramKey: 'guardrailCutThreshold',
    label:    'Guardrail Cut Threshold',
    type:     OPT_PARAM_TYPES.CONTINUOUS,
    min: 0.10, max: 0.40, step: 0.05,
    group:    'Spending Strategies',
    enabled:  false,
  },
  {
    paramKey: 'guardrailRaiseThreshold',
    label:    'Guardrail Raise Threshold',
    type:     OPT_PARAM_TYPES.CONTINUOUS,
    min: 0.10, max: 0.40, step: 0.05,
    group:    'Spending Strategies',
    enabled:  false,
  },
  {
    paramKey: 'guardrailCutPct',
    label:    'Guardrail Cut %',
    type:     OPT_PARAM_TYPES.CONTINUOUS,
    min: 0.05, max: 0.25, step: 0.05,
    group:    'Spending Strategies',
    enabled:  false,
  },
  {
    paramKey: 'guardrailRaisePct',
    label:    'Guardrail Raise %',
    type:     OPT_PARAM_TYPES.CONTINUOUS,
    min: 0.05, max: 0.25, step: 0.05,
    group:    'Spending Strategies',
    enabled:  false,
  },

  // ── Behavioral Strategies ─────────────────────────────────────────────────
  {
    paramKey: 'behavioralStrategies',
    label:    'Behavioral Strategies',
    type:     OPT_PARAM_TYPES.ENUM,
    values:   [
      [],
      ['PANIC_SELL'],
      ['TAX_LOSS_HARVEST'],
      ['CONTRIBUTION_SUSPENSION'],
      ['OPPORTUNISTIC_REBALANCE'],
      ['DOWNTURN_ROTH_CONVERSION'],
      ['TAX_GAIN_HARVEST'],
      ['PANIC_SELL', 'TAX_LOSS_HARVEST'],
      ['PANIC_SELL', 'TAX_LOSS_HARVEST', 'CONTRIBUTION_SUSPENSION'],
    ],
    group:    'Behavioral Strategies',
    enabled:  false,
  },
  {
    paramKey: 'panicFraction',
    label:    'Panic Sell Fraction',
    type:     OPT_PARAM_TYPES.CONTINUOUS,
    min: 0.10, max: 0.60, step: 0.05,
    group:    'Behavioral Strategies',
    enabled:  false,
  },
  {
    paramKey: 'taxLossHarvestCap',
    label:    'TLH Cap ($/yr)',
    type:     OPT_PARAM_TYPES.INTEGER,
    min: 1_000, max: 10_000, step: 1_000,
    group:    'Behavioral Strategies',
    enabled:  false,
  },
  {
    paramKey: 'rebalanceDriftBand',
    label:    'Rebalance Drift Band',
    type:     OPT_PARAM_TYPES.CONTINUOUS,
    min: 0.02, max: 0.15, step: 0.01,
    group:    'Behavioral Strategies',
    enabled:  false,
  },
  {
    paramKey: 'downturnConversionAmount',
    label:    'Downturn Roth Conversion ($)',
    type:     OPT_PARAM_TYPES.INTEGER,
    min: 5_000, max: 50_000, step: 5_000,
    group:    'Behavioral Strategies',
    enabled:  false,
  },
  {
    paramKey: 'taxGainHarvestBracketCeiling',
    label:    'Tax-Gain Harvest Ceiling ($)',
    type:     OPT_PARAM_TYPES.INTEGER,
    min: 0, max: 100_000, step: 10_000,
    group:    'Behavioral Strategies',
    enabled:  false,
  },
];

/**
 * Build one optimization severity variable per configured shock.
 * The search range is centred on the shock's configured severity.
 */
function buildShockOptConfigs(params) {
  const shocks = params.shocks ?? [];
  return shocks.flatMap((entry, i) => {
    if (!entry) return [];
    const label         = entry.preset ?? entry.shockId ?? `Shock ${i + 1}`;
    const libraryShock  = entry.preset ? (SHOCK_LIBRARY[entry.preset] ?? {}) : {};
    const severityBase  = entry.severity ?? libraryShock.severity ?? 0.4;
    return [
      {
        paramKey: `shocks[${i}].severity`,
        label:    `${label}: severity`,
        type:     OPT_PARAM_TYPES.CONTINUOUS,
        min:      Math.max(0.05, parseFloat((severityBase - 0.30).toFixed(2))),
        max:      Math.min(0.95, parseFloat((severityBase + 0.30).toFixed(2))),
        step:     0.05,
        group:    'Economic Shocks',
        enabled:  false,
        synthetic: true,   // array sub-path: legitimately schema-less (design 98 W3.5)
      },
    ];
  });
}

/**
 * Build one optimization variable per EXPLICIT_BANDS expense band (design 38
 * §6.2), sibling of buildShockOptConfigs. Each emits a nested-path variable
 * `spendingExpenseBands[i].monthlyAmount` that _applyCandidate's set() routes
 * correctly — no engine change. The search range is centred on the band's
 * configured amount. Marked `controllable` (design 38 §6.0): a band's monthly
 * amount is forward-adjustable mid-run, so design 39's MPC can actuate it.
 */
function buildExpenseBandOptConfigs(params) {
  // Array.isArray guard (not `?? []`): a stale non-array value can't reach
  // .flatMap and abort the sim build — degrade to "no bands" instead.
  const bands = Array.isArray(params.spendingExpenseBands) ? params.spendingExpenseBands : [];
  return bands.flatMap((band, i) => {
    if (!band) return [];
    const base = band.monthlyAmount ?? 5000;
    return [
      {
        paramKey:     `spendingExpenseBands[${i}].monthlyAmount`,
        label:        `Band ${i + 1} (age ${band.startAge ?? '?'}+): monthly amount`,
        type:         OPT_PARAM_TYPES.INTEGER,
        min:          Math.max(0, Math.round((base * 0.5) / 500) * 500),
        max:          Math.round((base * 1.5) / 500) * 500,
        step:         500,
        group:        'Spending Bands',
        enabled:      false,
        synthetic:    true,
        controllable: true,
        visibleWhen:  { param: 'spendingStrategy', includes: 'EXPLICIT_BANDS' },
      },
    ];
  });
}

/**
 * Build one optimization variable per `rothConversionSchedule` entry (design 39
 * §12 / Step 9), sibling of buildExpenseBandOptConfigs. Each emits a continuous
 * `rothConversionSchedule[i].incomeTarget` variable (real base-year USD income
 * fill level) that the batch optimizer (design 38) can sweep alongside — or
 * instead of — the legacy single `rothConversionMaxBracket` ENUM. `min: 0`
 * encodes "no conversion that year" (OFF). Marked `controllable` so design 39's
 * MPC can actuate it; `enabled: false` so it only appears when the scenario
 * carries a per-year schedule.
 */
/**
 * DESIGN 81 §9 / 8a — `mpcActiveRun` as an ENUM over the recorded runs a plan carries.
 *
 * "Search over recorded plans", which is the thing the bag-plus-scalar indirection was chosen
 * for (§4.1): a scalar run id is a perfect ENUM value, a four-hundred-row array is not.
 *
 * ─── why the SCHEMA entry stays `opt: false`, and this row is `synthetic` ────────
 *
 * This is the one param in the plan whose sweepability is a property of the SCENARIO, not of
 * the schema. `mpcActiveRun` is searchable on a plan that carries recorded runs and is
 * searchable on no other, and the schema is plan-independent — so the honest schema answer is
 * `opt: false`, and SWEEP-18 is right to refuse the flag: on a plan with an empty bag, `opt:
 * true` would be "a promise no panel can keep".
 *
 * The row is therefore `synthetic: true` in exactly the sense that gate means — it is not
 * DERIVED from the schema entry. Two different things share the key `mpcActiveRun`: a schema
 * entry describing a selector, and this row, whose candidate values come from the bag. The
 * generic design-98 harvest cannot build the second from the first and never will, because the
 * values are scenario data.
 *
 * Phase 1 deferred the whole question for the same reason in its other half: there was no bag
 * worth reading until phase 4 built the recorder.
 *
 * The base plan rides the same axis as a `null` selection, so the control differs from each arm
 * in exactly one value. Below two options there is nothing to search and the row is dropped —
 * a one-value ENUM is a flat dimension that only wastes solver budget, and a zero-value one is
 * the dead-axis failure this repo has shipped twice.
 */
function buildMpcRunOptConfigs(params) {
  const options = mpcRunOptions(params);
  if (options.length < 2) return [];
  return [{
    paramKey: 'mpcActiveRun',
    label:    'Recorded MPC run',
    type:     OPT_PARAM_TYPES.ENUM,
    values:   options.map(o => o.value),
    labels:   options.map(o => o.label),
    group:    'MPC Runs',
    enabled:  false,
    synthetic: true,
  }];
}

function buildRothScheduleOptConfigs(params) {
  // Guard with Array.isArray, not `?? []`: a stale non-array value (e.g. the
  // "[object Object],…" string a pre-RothScheduleList free-text editor could
  // write) would otherwise throw `flatMap is not a function` and abort the whole
  // sim build. A malformed schedule means "no schedule", not a crash. (The
  // toolset's schedules() and the cockpit controller already guard the same way.)
  const schedule = Array.isArray(params.rothConversionSchedule) ? params.rothConversionSchedule : [];
  return schedule.flatMap((entry, i) => {
    if (!entry) return [];
    return [
      {
        paramKey:     `rothConversionSchedule[${i}].incomeTarget`,
        label:        `Roth ${entry.year ?? '?'}: income fill target (real $)`,
        type:         OPT_PARAM_TYPES.CONTINUOUS,
        min:          0,
        max:          500_000,
        step:         5_000,
        group:        'Roth Conversion Schedule',
        enabled:      false,
        synthetic:    true,
        controllable: true,
      },
    ];
  });
}

/**
 * Build one optimization variable per inherited retirement account (design 63
 * §6.2 / §12.3), sibling of buildRothScheduleOptConfigs. The inherited-RA
 * distribution knobs are GENERATED per asset (`raAsset.<stateKey>.<field>`), so —
 * like the drawdown-weight axes — they aren't in DEFAULT_OPTIMIZATION_CONFIGS.
 * Discover each inherited RA from its always-present `distributionMode` param and
 * emit a CONTINUOUS `fillCeiling` (the primary bracketFill scalar) + an INTEGER
 * `lumpYear` axis. `enabled: false` so they surface only when the scenario carries
 * an inherited retirement account; the ceiling is REAL base-year USD.
 */
function buildInheritedRaOptConfigs(params) {
  const stateKeys = new Set();
  for (const k of Object.keys(params ?? {})) {
    const m = /^raAsset\.(.+)\.distributionMode$/.exec(k);
    if (m) stateKeys.add(m[1]);
  }
  return [...stateKeys].flatMap(sk => [
    {
      paramKey:     `raAsset.${sk}.fillCeiling`,
      label:        `Inherited RA (${sk}): bracketFill ceiling (real $)`,
      type:         OPT_PARAM_TYPES.CONTINUOUS,
      min: 40_000, max: 400_000, step: 20_000,
      group:        'Inheritance',
      enabled:      false,
      controllable: true,
    },
    {
      paramKey:     `raAsset.${sk}.lumpYear`,
      label:        `Inherited RA (${sk}): lump year`,
      type:         OPT_PARAM_TYPES.INTEGER,
      min: 0, max: 9, step: 1,
      group:        'Inheritance',
      enabled:      false,
      controllable: true,
    },
  ]);
}

/**
 * The liquidity-pool size axes (design 110 §6.2 / §10.3), one per pool the plan gives a
 * numeric target. `enabled: false`, so they surface only on a plan that authors pools.
 *
 * A CURATED contributor rather than a schema harvest, for two reasons and the second is the
 * one that matters:
 *
 *   - the schema entry is `hidden` (the `BALANCE_TARGET` pattern — see
 *     `ScenarioParamGenerator._expandPoolTargetScales`), and `harvestSweepVariables`
 *     deliberately skips hidden entries;
 *   - a factor CENTRED ON 1.0 has no sensible harvested range. `optRowFor`'s `rate` kind
 *     would offer 0.98 … 1.02 — an axis that reads as a lever, sweeps as a lever and returns
 *     three near-identical rollouts. The range below is in units of the authored target:
 *     half it, double it, in quarter steps.
 *
 * The label names the authored values the factor multiplies (§10.3) and says how many shapes
 * one factor moves (§6.4); `poolTargetScaleLabel` owns both sentences so the Opt list, the
 * grid axis list and the generated schema entry cannot disagree about them.
 *
 * NOT `controllable`: the graph is resolved once, when the reducers are built, so an MPC
 * controller re-deciding this between periods would change nothing. A control that cannot
 * actuate is worse than a missing one.
 */
function buildPoolOptConfigs(params) {
  return scalablePoolTargets(params).map(row => ({
    paramKey: poolTargetScaleKey(row.poolId),
    label:    poolTargetScaleLabel(row),
    type:     OPT_PARAM_TYPES.CONTINUOUS,
    ...POOL_TARGET_SCALE_RANGE,
    group:    'Liquidity Pools',
    enabled:  false,
  }));
}

/**
 * The gate-clause axes (design 110 §6.3), one or two per id'd clause. `enabled: false`.
 *
 * A curated contributor for the same two reasons the pool axis is, and a third of its own: the
 * ranges are per CLAUSE KIND and absolute (`GATE_THRESHOLD_RANGES`). §20.13's measurement swept
 * 1 %, 5 % and 10 % — a factor of ten — and `optRowFor`'s `rate` kind would offer ±0.02 around
 * the authored value, which reaches neither end of the thing that motivated the axis.
 *
 * The dwell is an INTEGER axis, in years and never periods: this reducer fires on both
 * US_ and AU_PERIOD_ADVANCE, so a dwell counted in evaluations would mean one year in a US-only
 * plan and half a year in a cross-border one (§20.15).
 */
function buildGateOptConfigs(params) {
  const out = [];
  for (const row of gateClauseAxes(params)) {
    const range = GATE_THRESHOLD_RANGES[row.kind];
    if (range) {
      out.push({
        paramKey: gateAxisKey(row.clauseId, GATE_AXIS_FIELD.THRESHOLD),
        label:    gateAxisLabel(row, GATE_AXIS_FIELD.THRESHOLD),
        type:     OPT_PARAM_TYPES.CONTINUOUS,
        ...range, group: 'Liquidity Pools', enabled: false,
      });
    }
    out.push({
      paramKey: gateAxisKey(row.clauseId, GATE_AXIS_FIELD.DWELL),
      label:    gateAxisLabel(row, GATE_AXIS_FIELD.DWELL),
      type:     OPT_PARAM_TYPES.INTEGER,
      ...GATE_DWELL_RANGE, group: 'Liquidity Pools', enabled: false,
    });
  }
  return out;
}

/**
 * The shape-switch year axes (design 110 §6.4, design 109 Q1), one per SCHEDULED shape.
 *
 * An INTEGER axis in years, centred on 0: the key is a SHIFT, so ±5 years either way is the
 * span, and a grid of -2 / 0 / +2 reads as the question the author asked ("what does moving the
 * bridge two years earlier do") rather than as three calendar years whose distance apart depends
 * on the plan.
 *
 * A shift that lands one switch on another's year is refused by `_normalizeSchedule`'s own
 * duplicate-year rule, not clamped here (§17.2 — no second validator). `poolAxisProblems` warns
 * when switches sit close enough for that to bite.
 */
function buildShapeYearOptConfigs(params) {
  return scheduledShapeAxes(params).map(row => ({
    paramKey: shapeYearShiftKey(row.shapeId),
    label:    shapeYearShiftLabel(row),
    type:     OPT_PARAM_TYPES.INTEGER,
    ...SHAPE_YEAR_SHIFT_RANGE,
    group:    'Liquidity Pools',
    enabled:  false,
  }));
}

/**
 * Build the full optimization variable list for a given param snapshot.
 *
 * Returns DEFAULT_OPTIMIZATION_CONFIGS plus one severity entry per configured
 * shock, one monthly-amount entry per configured expense band, and the inherited-RA
 * drawdown axes per inherited retirement account.  Dynamic entries only appear
 * when the scenario actually has them.
 *
 * Then HARVESTS (design 98 W3) every `opt`-flagged schema entry the list above does
 * not already offer, as a disabled row. `cfg` (the loaded scenario) adds its
 * generated per-record params to the schema harvested from; a null `cfg` (library
 * callers) harvests the static schema only.
 */
export function buildOptVariables(params, accounts = null, { cfg = null } = {}) {
  // User-authored drawdown strategies (intl-retirement-scenario customDrawdownStrategies)
  // become additional sweep values for the drawdownStrategy ENUM, alongside the
  // built-ins. Non-mutating: clone the one affected config entry.
  const customDrawdownNames = (params?.customDrawdownStrategies ?? [])
    .map(s => s?.name).filter(Boolean);
  let list = [
    ...DEFAULT_OPTIMIZATION_CONFIGS.map(cfg =>
      cfg.paramKey === 'drawdownStrategy' && customDrawdownNames.length > 0
        ? { ...cfg, values: [...Object.keys(DRAWDOWN_STRATEGIES), ...customDrawdownNames] }
        : cfg),
    ...buildShockOptConfigs(params),
    ...buildExpenseBandOptConfigs(params),
    ...buildRothScheduleOptConfigs(params),
    ...buildMpcRunOptConfigs(params),
    ...buildInheritedRaOptConfigs(params),
    ...buildPoolOptConfigs(params),
    ...buildGateOptConfigs(params),
    ...buildShapeYearOptConfigs(params),
  ];
  const schema = [
    ...IntlRetirementScenario.buildFullParamSchema(),
    ...(cfg ? ScenarioParamGenerator.generate(cfg) : []),
  ];
  const window = planWindow(cfg);
  list = [...list, ...harvestSweepVariables(list, schema, params,
    { flag: 'opt', aliases: INTL_RETIREMENT_PARAM_ALIASES,
      rowFor: (kind, center, entry) => optRowFor(kind, center, entry, window) })];
  list = groupWithAliasSuccessor(list, schema, INTL_RETIREMENT_PARAM_ALIASES);
  // Build-time filter (design 58): when the caller supplies the scenario's accounts,
  // drop the Lever-B weight axes for roles no account backs. Those dimensions are
  // flat in the objective (nothing consumes their rank), so sweeping them only
  // wastes CEM budget and reports non-identifiable weights. A null `accounts`
  // (programmatic callers that can't reach them) keeps the full role set.
  if (accounts) {
    const present    = new Set((accounts ?? []).map(a => a?.role).filter(Boolean));
    const allowedKeys = new Set(presentDrawdownWeightRoles(present).map(drawdownWeightKey));
    const weightPrefix = `${DRAWDOWN_WEIGHT_PREFIX}${DRAWDOWN_WEIGHT_SEP}`;
    list = list.filter(cfg =>
      !String(cfg.paramKey ?? '').startsWith(weightPrefix) || allowedKeys.has(cfg.paramKey));

    // Allocation-weight filter (design 61 §G4): drop `allocWeight::<CLASS>` axes for
    // classes no account can hold — phantom dims, flat in the objective. Mirrors the
    // drawdown-weight filter above.
    const allowedAlloc = new Set([...presentAllocations(accounts)].map(allocWeightKey));
    const allocPrefix  = `${ALLOC_WEIGHT_PREFIX}${ALLOC_WEIGHT_SEP}`;
    list = list.filter(cfg =>
      !String(cfg.paramKey ?? '').startsWith(allocPrefix) || allowedAlloc.has(cfg.paramKey));
  }
  // Inherit identity (label / options / visibleWhen) from the param schema and
  // drop variables hidden by an unsatisfied visibleWhen (e.g. a strategy knob
  // whose strategy isn't selected). Identity is maintained once, in the schema.
  return resolveSweepVariables(list, schemaByKey(), params);
}

/**
 * The levers an MC grid axis can be (design 100 §7.2, amended 13 Sep 2026): the Opt
 * list above, PLUS every `mc`-flagged scalar it does not already offer, shaped as a
 * value list by the same `optRowFor` ranges.
 *
 * A grid scans "what if this were X", which is as meaningful for an uncertain quantity
 * (a property's value, an inflation rate) as for a household choice. Those rows stay
 * OUT of `buildOptVariables`: `opt: true` means "the household chooses this", and an
 * optimizer handed a house's value would just pick the highest one.
 */
export function buildGridAxes(params, accounts = null, { cfg = null } = {}) {
  const list = buildOptVariables(params, accounts, { cfg });
  const schema = [
    ...IntlRetirementScenario.buildFullParamSchema(),
    ...(cfg ? ScenarioParamGenerator.generate(cfg) : []),
  ];
  const window = planWindow(cfg);
  const uncertain = harvestSweepVariables(list, schema, params,
    { flag: 'mc', aliases: INTL_RETIREMENT_PARAM_ALIASES,
      rowFor: (kind, center, entry) => optRowFor(kind, center, entry, window) });
  return [...list, ...resolveSweepVariables(uncertain, schemaByKey(), params)];
}

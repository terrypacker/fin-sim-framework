/*
 * Copyright (c) 2026 Terry Packer.
 *
 * Licensed under the Apache License, Version 2.0 (the "License");
 * you may not use this file except in compliance with the License.
 * You may obtain a copy of the License at
 *
 *     http://www.apache.org/licenses/LICENSE-2.0
 */

import { TaxLossHarvestHandler, tlhNoSubstituteRecordReducer } from './tax-loss-harvest-handler.js';
import { TaxGainHarvestHandler }               from './tax-gain-harvest-handler.js';
import { StockHarvestApplyReducer }            from './stock-harvest-apply-reducer.js';
import { DownturnRothConversionReducer }       from './downturn-roth-conversion-reducer.js';
import { OpportunisticRebalanceReducer }       from './opportunistic-rebalance-reducer.js';
import { OpportunisticRebalanceApplyReducer }  from './opportunistic-rebalance-apply-reducer.js';
import { PanicSellReducer }                    from './panic-sell-reducer.js';
import { BehavioralPanicSellApplyReducer }     from './behavioral-panic-sell-apply-reducer.js';
import { ContributionSuspensionToggleReducer } from './contribution-suspension-toggle-reducer.js';
import { CashBucketDrawdownReducer }           from './cash-bucket-drawdown-reducer.js';
import { RebalanceToTargetReducer, TAX_ADVANTAGED_ROLES, TAXABLE_ROLES, ALLOCATION_SCHEDULE, ALLOCATION_LOCATION, countryForRole, assertAuthoredMixes } from './rebalance-to-target-reducer.js';
import { RebalanceToTargetApplyReducer, REBALANCE_LOT_STRATEGIES } from './rebalance-to-target-apply-reducer.js';
import { normalizeClassRestrictions, collectClassRestrictionProblems, RESTRICTABLE_CLASSES } from './allocation-location.js';
import { BondLadderReducer, DEFAULT_MIN_SLOT_BUY } from './bond-ladder-reducer.js';
import { tipsExpectationSpec, TIPS_EXPECTED_INFLATION_MODES } from '../economic-regimes/yield-curve.js';
import { ACCOUNT_ROLES }                       from '../state/account-roles.js';
import { PoolFlowReducer }                     from '../pools/pool-flow-reducer.js';
import { SpendingRefillHandler }               from '../handlers/spending-refill-handler.js';
import { PoolFlowApplyReducer }                from '../pools/pool-flow-apply-reducer.js';
import { resolveLiquidityGraph, resolveLiquidityGraphSchedule, graphUsesRealYield, graphUsesAmortizedTarget } from '../pools/liquidity-graph.js';
import {
  ALLOCATION_OPTIMIZED_MODE, synthesizeTargetAllocation, presentAllocations,
  buildAllocWeightSchema, DEFAULT_ALLOC_WEIGHTS,
} from '../../scenarios/intl-retirement-scenario.js';

/**
 * The shared half of every severity-threshold param's description (design 21 §24). The
 * strategy-specific sentence goes in front of it; this part is the same wherever a
 * threshold appears, and saying it once is what stops the two copies drifting apart.
 */
const SEVERITY_THRESHOLD_DESCRIPTION =
  'The shock preset\'s `severity` is its measured trough depth (0-1) and is the MC/optimizer '
  + 'knob, so a threshold stated here tracks a severity sweep instead of being frozen into the '
  + 'regime tag. At the 0.25 default a mild correction (0.115) and COVID (0.19) pass through '
  + 'untouched, while a GFC (0.51), a lost decade (0.51) or a dot-com bust (0.35) trips it. A '
  + 'shock carrying no severity (a custom or curve shock) always qualifies — an absent number '
  + 'is missing information, not evidence of mildness. Set 0 to react to every tagged shock.';

/** Messages already printed — a compile runs per MC iteration and per optimizer rollout. */
const _warnedClassRestrictionProblems = new Set();

/**
 * Design 115 — `allocationClassRestrictions` as reducer config, plus its advisories.
 *
 * TARGET_ALLOCATION is the one placement strategy (STRATEGIC_ASSET_LOCATION, the other
 * reader, was retired — design 115 §12). Nothing here throws: every problem describes what
 * the compiled run does anyway (see `collectClassRestrictionProblems`).
 */
/**
 * Design 151 §14 (F1) — the pool a POOL-basis PERCENT_OF_WEALTH spending rule reads, as a
 * one-element list, or null. Read from the params bag the spending registry reads.
 */
function spendingPoolOf(p) {
  const strat = p?.spendingStrategy;
  const pow = Array.isArray(strat) ? strat.includes('PERCENT_OF_WEALTH') : strat === 'PERCENT_OF_WEALTH';
  return pow && p.wealthSpendBasis === 'POOL' && p.wealthSpendPool ? [p.wealthSpendPool] : null;
}

function _classRestrictionsFor(context) {
  const p = context.parameters ?? {};
  for (const { message } of collectClassRestrictionProblems(
    p.allocationClassRestrictions, context.accounts ?? [], context.people ?? [])) {
    if (_warnedClassRestrictionProblems.has(message)) continue;
    _warnedClassRestrictionProblems.add(message);
    console.warn(`[design 115] ${message}`);
  }
  return normalizeClassRestrictions(p.allocationClassRestrictions,
    (context.accounts ?? []).map(a => a?.stateKey).filter(Boolean));
}

/**
 * Registry of pluggable behavioral strategies (design/29).
 *
 * Each entry exposes:
 *   handlers(context)   → HandlerEntry[] to add to the simulation
 *   reducers(context)   → Reducer[] to add to the simulation
 *   paramSchema()       → paramSchema entries contributed by this strategy
 *
 * Selected via parameters.behavioralStrategies: string[] (EnumMulti).
 * Strategies are mutually independent — no cross-strategy registry coordination.
 * The toolset flatMaps the selected strategies, exactly like design-26 pattern.
 */
export const BEHAVIORAL_STRATEGY_REGISTRY = {

  PANIC_SELL: {
    handlers: (_context) => [],
    reducers: (context) => {
      const p = context.parameters;
      const allAccounts = (context.accounts ?? []).map(a => ({ stateKey: a.stateKey, role: a.role }));
      return [
        new PanicSellReducer({ allAccounts, panicFraction: p.panicFraction ?? 0.30 }),
        new BehavioralPanicSellApplyReducer(),
      ];
    },
    paramSchema: () => [
      {
        key: 'panicFraction', label: 'Panic Sell Fraction',
        type: 'Number', group: 'Behavioral', mc: false, opt: true,
        defaultValue: 0.30,
        description: 'Fraction of EQUITY holdings rotated to CASH on PANIC_SELL_TRIGGER regime entry (design/29 §3.1). Multiplied by regime severity.',
        visibleWhen: { param: 'behavioralStrategies', includes: 'PANIC_SELL' },
      },
    ],
  },

  CONTRIBUTION_SUSPENSION: {
    handlers: (_context) => [],
    reducers: (context) => [new ContributionSuspensionToggleReducer({
      minSeverity: context.parameters.contributionSuspensionMinSeverity ?? 0.25,
    })],
    paramSchema: () => [
      {
        key: 'contributionSuspensionMinSeverity', label: 'Suspend Contributions Above Severity',
        type: 'Number', group: 'Behavioral', mc: false, opt: true,
        defaultValue: 0.25,
        description: 'Halting contributions is not what a household does over every dip. '
          + SEVERITY_THRESHOLD_DESCRIPTION,
        visibleWhen: { param: 'behavioralStrategies', includes: 'CONTRIBUTION_SUSPENSION' },
      },
    ],
  },

  TAX_LOSS_HARVEST: {
    handlers: (context) => {
      const p = context.parameters;
      const taxableStateKeys = _taxableStateKeys(context);
      const handler = new TaxLossHarvestHandler({
        taxableStateKeys,
        // Null, not 3000 — design 94 §8.1h. The \$3,000 was a "US deduction cap proxy",
        // but §1211(b) is enforced downstream and correctly: `_computeCapitalLossLimitation`
        // nets by character, allows ORDINARY_CAPITAL_LOSS_CAP against ordinary income and
        // carries the rest forward under §1212(b). Capping the HARVEST at the same figure
        // limited it twice, in the wrong place — the strategy could never build the
        // carryforward that is most of its value. The param survives as a POLICY cap for a
        // household that does not want to sell more than \$X; it is no longer a
        // statutory-looking default that silently duplicates the statute.
        taxLossHarvestCap: p.taxLossHarvestCap ?? null,
      });
      // Wire to the TAX_LOSS_HARVEST scheduled event
      const evt = context.schedulesById?.['TAX_LOSS_HARVEST'];
      if (evt) handler.handledEvents.push(evt);
      return [handler];
    },
    reducers: (_context) => [new StockHarvestApplyReducer(), tlhNoSubstituteRecordReducer()],
    paramSchema: () => [
      {
        key: 'taxLossHarvestCap', label: 'TLH Cap ($/yr)',
        type: 'Number', group: 'Behavioral', mc: false, opt: true,
        defaultValue: null,
        description: 'Optional POLICY cap on how much loss to realize per year — blank (the default) = no cap. '
          + 'It is deliberately NOT the $3,000 figure any more (design 94 §8.1h): that is §1211(b)\'s limit on '
          + 'capital loss deductible against ORDINARY income, it is already applied on the return along with the '
          + '§1212(b) carryforward, and capping the harvest at it limited the same loss twice — so the strategy '
          + 'could never accumulate the carryforward that is most of what it is for. Set it only if the household '
          + 'genuinely will not sell more than this in a year.',
        visibleWhen: { param: 'behavioralStrategies', includes: 'TAX_LOSS_HARVEST' },
      },
      {
        key: 'taxLossHarvestOnRegimeEntry', label: 'TLH on Regime Entry',
        type: 'Boolean', group: 'Behavioral', mc: false, opt: true,
        defaultValue: true,
        description: 'Also trigger tax-loss harvesting on PANIC_SELL_TRIGGER regime entry, not just at year-end',
        visibleWhen: { param: 'behavioralStrategies', includes: 'TAX_LOSS_HARVEST' },
      },
    ],
  },

  OPPORTUNISTIC_REBALANCE: {
    handlers: (_context) => [],
    reducers: (context) => {
      const p = context.parameters;
      const TAX_ADV_ROLES = new Set([
        ACCOUNT_ROLES.K401, ACCOUNT_ROLES.IRA, ACCOUNT_ROLES.ROTH, ACCOUNT_ROLES.SUPER,
      ]);
      const taxAdvantaged = (context.accounts ?? [])
        .filter(a => TAX_ADV_ROLES.has(a.role))
        .map(a => ({ stateKey: a.stateKey, role: a.role }));
      return [
        new OpportunisticRebalanceReducer({
          taxAdvantaged,
          targetAllocation:  p.rebalanceTargetAllocation ?? { EQUITY: 0.60, BOND: 0.40 },
          rebalanceDriftBand: p.rebalanceDriftBand ?? 0.05,
        }),
        new OpportunisticRebalanceApplyReducer(),
      ];
    },
    paramSchema: () => [
      {
        key: 'rebalanceTargetAllocation', label: 'Rebalance Target Allocation',
        type: 'MixList', group: 'Behavioral', mc: false, opt: false,
        defaultValue: null,
        description: 'Target allocation fractions for opportunistic rebalance. E.g. {"EQUITY":0.60,"BOND":0.40}. Null = 60/40 default.',
        visibleWhen: { param: 'behavioralStrategies', includes: 'OPPORTUNISTIC_REBALANCE' },
      },
      {
        key: 'rebalanceDriftBand', label: 'Rebalance Drift Band',
        type: 'Number', group: 'Behavioral', mc: false, opt: true,
        defaultValue: 0.05,
        description: 'Allocation drift threshold that triggers a rebalance (default 0.05 = 5 percentage points)',
        visibleWhen: { param: 'behavioralStrategies', includes: 'OPPORTUNISTIC_REBALANCE' },
      },
    ],
  },

  // Design 61 — holding-allocation lever. A NEW strategy beside OPPORTUNISTIC_REBALANCE
  // (they coexist, §OQ5): to study the allocation lever alone, select TARGET_ALLOCATION
  // and leave the legacy reactive strategies unselected. Byte-identical golden when
  // unselected (no reducer added). When selected with allocationStrategy=OPTIMIZED, the
  // target mix is synthesized from the continuous `allocWeight::<CLASS>` params
  // (stick-breaking) the solver searches; STATIC falls back to the Object param.
  //
  // Phase 2 (Lever C): the RebalanceToTargetReducer/ApplyReducer pair rebalances BOTH
  // tax-advantaged (free) AND taxable (CGT-realizing) accounts, establishes new sleeves
  // (the §6 buy primitive), honors the author's class restrictions (design 115; the old
  // US-IRA gold guard was reversed, design 61 §OQ4a), and uses split drift
  // bands (taxable wide / sheltered tight, §OQ3).
  TARGET_ALLOCATION: {
    handlers: (_context) => [],
    reducers: (context) => {
      const p = context.parameters;
      // Design 61 §12.2 Q3 — validate every AUTHORED mix here, at the boundary where
      // scenario params become reducer config. Throws (no shim) on a partial mix or a
      // non-unit sum: an absent key is indistinguishable from a deliberate 0, and that
      // difference decides whether a class is held or liquidated.
      assertAuthoredMixes(p);
      const accounts = (context.accounts ?? [])
        .filter(a => TAX_ADVANTAGED_ROLES.has(a.role) || TAXABLE_ROLES.has(a.role))
        .map(a => ({ stateKey: a.stateKey, role: a.role }));
      const target = (p.allocationStrategy === ALLOCATION_OPTIMIZED_MODE)
        ? synthesizeTargetAllocation(p, presentAllocations(context.accounts))
        : (p.rebalanceTargetAllocation ?? DEFAULT_ALLOC_WEIGHTS);
      return [
        new RebalanceToTargetReducer({
          accounts,
          targetAllocation:   target,
          driftBandTaxable:   p.rebalanceDriftBandTaxable   ?? 0.10,
          driftBandSheltered: p.rebalanceDriftBandSheltered ?? 0.02,
          // Lever B time variation (design 61 §4-B). STATIC default ⇒ target unchanged.
          scheduleMode:  p.allocationSchedule ?? ALLOCATION_SCHEDULE.STATIC,
          glidepath:     p.allocationGlidepath ?? null,
          regimeTargets: p.allocationRegimeTargets ?? null,
          // Lever D location (design 61 §4-D). LOCATED (default) places each class in
          // its tax-favored account; PER_ACCOUNT drives every account to the uniform mix.
          locationMode:   p.allocationLocation ?? ALLOCATION_LOCATION.LOCATED,
          locationPolicy: p.allocationLocationPolicy ?? null,
          // Design 115 — HARD per-role class bans, in both location modes. Null ⇒ inert.
          classRestrictions: _classRestrictionsFor(context),
          // Design 97 §9 — YEARS_OF_SPEND pools. Absent ⇒ null ⇒ the mode falls back to the
          // authored target, so selecting the mode without sizing a pool is inert rather
          // than a zero-reserve plan.
          poolYears: (Number.isFinite(p.poolCashYears) || Number.isFinite(p.poolBondYears))
            ? { CASH: p.poolCashYears ?? 0, BOND: p.poolBondYears ?? 0 }
            : null,
          poolYearsMaxFraction: Number.isFinite(p.poolYearsMaxFraction) ? p.poolYearsMaxFraction : null,
          // What `state.monthlyExpenses` is a price IN — the same param the expense handler
          // reads. Passed rather than re-derived so the target and the debit cannot disagree
          // about the currency of the spend line.
          expensesCurrency: p.monthlyExpensesCurrency ?? 'RESIDENCE',
          // Design 97 Part II §12.4 — EXECUTOR 1. When a liquidity graph is authored, this
          // reducer both SIZES the classes its pools claim (one authority; combining a pool
          // target with poolCashYears/poolBondYears throws) and honours its gates as a veto
          // on the sale that would refill them. Null ⇒ every design-97 line is inert.
          poolGraph: resolveLiquidityGraph(p, context.accounts ?? []),
          // The equity market target (flag 28 of the macro-regimes study). Null per country
          // ⇒ no target there, and the actions are the same as before.
          intlShare: (Number.isFinite(p.rebalanceIntlShareUs) || Number.isFinite(p.rebalanceIntlShareAu))
            ? { US: p.rebalanceIntlShareUs ?? null, AU: p.rebalanceIntlShareAu ?? null }
            : null,
        }),
        new RebalanceToTargetApplyReducer({ lotStrategy: p.rebalanceLotStrategy ?? 'FIFO' }),
      ];
    },
    paramSchema: () => [
      {
        key: 'poolCashYears', label: 'Cash Pool (years of spend)',
        type: 'Number', group: 'Behavioral', mc: false, opt: true,
        defaultValue: null,
        description: 'YEARS_OF_SPEND only (design 97 §9). Size of the CASH pool as a number of '
          + 'years of CURRENT annual spending, resolved every period against the live, inflated '
          + 'spend line rather than authored as a percentage. A percentage cannot hold a number '
          + 'of years: measured on the reference plan a fixed BOND percentage ran 3.5 years of '
          + 'cover in 2027 to 13.6 by 2042 with no crash, and fell to 4.5 with one — it '
          + 'over-provisions as the book grows and under-provisions after a crash, which is '
          + 'inverted from what a reserve is for. Blank ⇒ the mode falls back to the authored mix.',
        visibleWhen: { param: 'allocationSchedule', equals: 'YEARS_OF_SPEND' },
      },
      {
        key: 'poolBondYears', label: 'Bond Pool (years of spend)',
        type: 'Number', group: 'Behavioral', mc: false, opt: true,
        defaultValue: null,
        description: 'YEARS_OF_SPEND only (design 97 §9). Size of the BOND pool in years of current '
          + 'annual spending. Filled after the cash pool and before gold, with EQUITY taking whatever '
          + 'is left — so a book too small for both pools ends up all cash and no equity rather than a '
          + 'shrunken copy of a mix it cannot afford. NOTE this sizes the MIX, not where it sits: with '
          + 'the default LOCATED policy bonds go to the tax-favoured wrappers, which for a pre-60 '
          + 'household are age-gated and are not cover for anyone. For accessible cover, also author '
          + 'allocationLocationPolicy with the taxable roles first for BOND and CASH.',
        visibleWhen: { param: 'allocationSchedule', equals: 'YEARS_OF_SPEND' },
      },
      {
        key: 'poolYearsMaxFraction', label: 'Pools: Max of Book',
        type: 'Number', group: 'Behavioral', mc: false, opt: true,
        min: 0, max: 1, step: 0.05, defaultValue: null,
        description: 'YEARS_OF_SPEND only. A cap on the cash and bond pools together, as a share of '
          + 'the book: "N years of spending, but at most this much of what we hold". Cash fills first '
          + 'under the cap, then bonds; gold and equity share what is left. Without it a years target '
          + 'is a fixed dollar figure, so as the book shrinks after a crash or late in life the pools '
          + 'take a rising share of it and the rebalancer sells equity into bonds until the book is '
          + 'almost all bonds (measured: 93 % on a reference plan). Blank = uncapped. The liquidity '
          + 'graph\'s pool targets have the same cap per pool (Max of book).',
        visibleWhen: { param: 'allocationSchedule', equals: 'YEARS_OF_SPEND' },
      },
      {
        key: 'allocationStrategy', label: 'Allocation Strategy',
        type: 'Enum', group: 'Allocation', mc: false, opt: false,
        options: ['STATIC', ALLOCATION_OPTIMIZED_MODE], defaultValue: 'STATIC',
        description: 'STATIC uses the fixed Rebalance Target Allocation object; OPTIMIZED synthesizes ' +
          'the target mix from the continuous Allocation Weight params the solver can search (design 61 §4-A).',
        visibleWhen: { param: 'behavioralStrategies', includes: 'TARGET_ALLOCATION' },
      },
      {
        key: 'rebalanceDriftBandTaxable', label: 'Rebalance Drift Band — Taxable',
        type: 'Number', group: 'Allocation', mc: false, opt: true,
        min: 0.02, max: 0.20, step: 0.01, defaultValue: 0.10,
        description: 'Allocation drift (fraction) that triggers a rebalance in a TAXABLE brokerage ' +
          'account. Defaults WIDE (0.10) — a wide band beats annual/tight by realizing far less CGT ' +
          'for marginal tracking gain (design 61 §OQ3).',
        visibleWhen: { param: 'behavioralStrategies', includes: 'TARGET_ALLOCATION' },
      },
      {
        key: 'rebalanceLotStrategy', label: 'Rebalance Lot Strategy',
        type: 'Enum', group: 'Allocation', mc: false, opt: true,
        options: REBALANCE_LOT_STRATEGIES, defaultValue: 'FIFO',
        description: 'Which lots a rebalance sells in a TAXABLE account, and so how much gain it ' +
          'realizes. FIFO (default) sells oldest first, which is usually the largest gain. HIFO sells the ' +
          'highest cost basis first. SPECIFIC sells the least taxed gain: a long-term gain counts half a ' +
          'short-term one, so recent lots are kept unless their gain is far smaller, and losses go first. ' +
          'LOSS_FIRST sells losing lots first; LADDER sells ' +
          'the nearest-maturity bond rung first. DRAWDOWN follows Drawdown Lot Strategy. Under any ' +
          'strategy but FIFO an equity sale is split across markets (US, international) by value and ' +
          'lots are picked within each, so the account keeps its market split. Sheltered ' +
          'accounts and cash legs sell pro rata, so this does not affect them.',
        visibleWhen: { param: 'behavioralStrategies', includes: 'TARGET_ALLOCATION' },
      },
      {
        key: 'rebalanceIntlShareUs', label: 'International Share — US Accounts',
        type: 'Number', group: 'Allocation', mc: false, opt: true,
        min: 0, max: 1, step: 0.05, defaultValue: null,
        description: 'Target share of international (ex-US) equity inside each US account\'s equity. ' +
          'Sheltered accounts (401k, IRA, Roth) rebalance to it whenever it drifts past the sheltered ' +
          'band. Taxable accounts never sell only to fix it: each rebalance sale comes out of the ' +
          'over-weight market first and each buy goes into the under-weight one. Spending sales and ' +
          'deposits do not steer it. Blank = no target, and the split is whatever the holdings are.',
        visibleWhen: { param: 'behavioralStrategies', includes: 'TARGET_ALLOCATION' },
      },
      {
        key: 'rebalanceIntlShareAu', label: 'International Share — AU Accounts',
        type: 'Number', group: 'Allocation', mc: false, opt: true,
        min: 0, max: 1, step: 0.05, defaultValue: null,
        description: 'The same target for Australian accounts: the share of ex-Australia equity inside ' +
          'each AU account\'s equity, super included. Super otherwise keeps the APRA default split it ' +
          'was opened with. Blank = no target.',
        visibleWhen: { param: 'behavioralStrategies', includes: 'TARGET_ALLOCATION' },
      },
      {
        key: 'rebalanceDriftBandSheltered', label: 'Rebalance Drift Band — Sheltered',
        type: 'Number', group: 'Allocation', mc: false, opt: true,
        min: 0.01, max: 0.20, step: 0.01, defaultValue: 0.02,
        description: 'Allocation drift (fraction) that triggers a rebalance in a tax-advantaged ' +
          '(401k/IRA/Roth/Super) account. Defaults TIGHT (0.02) — rebalancing there is ~free, so ' +
          'tight banding buys the best risk control at no tax cost (design 61 §OQ3).',
        visibleWhen: { param: 'behavioralStrategies', includes: 'TARGET_ALLOCATION' },
      },
      // Lever B — how the target mix varies over time (design 61 §4-B / Phase 3).
      {
        key: 'allocationSchedule', label: 'Allocation Schedule',
        type: 'Enum', group: 'Allocation', mc: false, opt: false,
        options: [ALLOCATION_SCHEDULE.STATIC, ALLOCATION_SCHEDULE.GLIDEPATH,
                  ALLOCATION_SCHEDULE.REGIME_CONDITIONED, ALLOCATION_SCHEDULE.YEARS_OF_SPEND],
        defaultValue: ALLOCATION_SCHEDULE.STATIC,
        description: 'How the target mix changes over the plan. STATIC = one mix for the whole run ' +
          '(default). GLIDEPATH = interpolate between {age, weights} anchors by age (e.g. equity ' +
          '80%→40% from 50→75). REGIME_CONDITIONED = a distinct mix per active economic-regime tag ' +
          '(the "shift to bonds/gold in a downturn" lever). YEARS_OF_SPEND = size the CASH and BOND ' +
          'pools as N years of CURRENT spending and let EQUITY take the residual (design 97 §9) — ' +
          'the only mode in which a plan authored as "2 years of cash, 4 years of bonds" still is ' +
          'that in twenty years; every other mode states a percentage, and a percentage drifts to ' +
          'roughly 4x its authored cover over a long horizon.',
        visibleWhen: { param: 'behavioralStrategies', includes: 'TARGET_ALLOCATION' },
      },
      {
        key: 'allocationGlidepath', label: 'Allocation Glidepath',
        type: 'AllocationGlidepath', group: 'Allocation', mc: false, opt: false,
        defaultValue: null,
        description: 'GLIDEPATH anchors: an array of { age, weights } where weights is a mix map, e.g. ' +
          '[{"age":50,"weights":{"EQUITY":0.8,"BOND":0.2}},{"age":75,"weights":{"EQUITY":0.4,"BOND":0.6}}]. ' +
          'The target is linearly interpolated by the primary\'s age. Null ⇒ falls back to the static mix.',
        visibleWhen: [
          { param: 'behavioralStrategies', includes: 'TARGET_ALLOCATION' },
          { param: 'allocationSchedule',   equals:   ALLOCATION_SCHEDULE.GLIDEPATH },
        ],
      },
      {
        key: 'allocationRegimeTargets', label: 'Allocation Regime Targets',
        type: 'AllocationRegimeTargets', group: 'Allocation', mc: false, opt: false,
        defaultValue: null,
        description: 'REGIME_CONDITIONED targets: a map of regime tag → mix, e.g. ' +
          '{"NORMAL":{"EQUITY":0.6,"BOND":0.4},"ECONOMIC_STRESS":{"EQUITY":0.3,"BOND":0.3,"CASH":0.2,"GOLD":0.2}}. ' +
          'The active regime\'s mix applies (NORMAL when no stress). Null ⇒ falls back to the static mix.',
        visibleWhen: [
          { param: 'behavioralStrategies', includes: 'TARGET_ALLOCATION' },
          { param: 'allocationSchedule',   equals:   ALLOCATION_SCHEDULE.REGIME_CONDITIONED },
        ],
      },
      // Lever D — how the portfolio target is placed across accounts (design 61 §4-D).
      {
        key: 'allocationLocation', label: 'Allocation Location',
        type: 'Enum', group: 'Allocation', mc: false, opt: false,
        options: [ALLOCATION_LOCATION.LOCATED, ALLOCATION_LOCATION.PER_ACCOUNT],
        defaultValue: ALLOCATION_LOCATION.LOCATED,
        description: 'How the whole-portfolio target mix is placed across accounts. LOCATED (default) ' +
          'concentrates each class in its tax-favored account — bonds in tax-deferred (IRA/401k), equity ' +
          'in Roth/taxable, gold by residency (a US resident: IRA/401k, then taxable; an AU resident: ' +
          'super first) — so the aggregate book hits the mix while accounts specialize. PER_ACCOUNT ' +
          'drives every account to the same uniform mix (simpler; a manual escape hatch). Either mode ' +
          'honours Allocation Class Restrictions.',
        visibleWhen: { param: 'behavioralStrategies', includes: 'TARGET_ALLOCATION' },
      },
      {
        key: 'allocationLocationPolicy', label: 'Allocation Location Policy',
        type: 'LocationPolicy', group: 'Allocation', mc: false, opt: false,
        defaultValue: null,
        description: 'LOCATED placement policy: a map of allocation → preferred account roles (in order), ' +
          'e.g. {"BOND":["ira","k401"],"EQUITY":["roth-ira","us-stock"]}. Preference is soft (spills when ' +
          'full); for a hard "never here", use Allocation Class Restrictions. Null ⇒ the jurisdiction-aware default.',
        // Gate on the lever being selected AND LOCATED — without the first clause this
        // leaked into every scenario because allocationLocation defaults to LOCATED.
        visibleWhen: [
          { param: 'behavioralStrategies', includes: 'TARGET_ALLOCATION' },
          { param: 'allocationLocation',   equals:   ALLOCATION_LOCATION.LOCATED },
        ],
      },
      // Design 115.
      {
        key: 'allocationClassRestrictions', label: 'Allocation Class Restrictions',
        type: 'ClassRestrictions', group: 'Allocation', mc: false, opt: false,
        defaultValue: null,
        description: 'Account roles, or single accounts by state key, an allocation class may NEVER be placed in, '
          + 'as a map of class → roles/accounts, e.g. {"GOLD":["super"]} or {"EQUITY":["treasuryDirectAccount"]} '
          + `(an account cannot hold what its role can). Classes: ${RESTRICTABLE_CLASSES.join(', ')}. Unlike the `
          + 'location policy this is hard: a class weight no permitted account can hold is spread over '
          + 'the other classes, and a barred holding is sold at the next rebalance even inside the drift '
          + 'band. Applies to TARGET_ALLOCATION in both location modes. '
          + 'An empty list ({"GOLD":[]}) restricts nothing but records that the placement was '
          + 'considered, which silences the US-citizen super warning. Null ⇒ no restrictions.',
        visibleWhen: { param: 'behavioralStrategies', includes: 'TARGET_ALLOCATION' },
      },
      ...buildAllocWeightSchema(),
    ],
  },

  // Design 66 §G8 (Phase C) — bond-ladder length lever. A NEW opt-in strategy: when
  // selected it materializes a self-perpetuating N-rung ladder in a designated account
  // (default the taxable brokerage) from that account's BOND value, and re-shapes it
  // when the searchable `bondLadderRungs` changes. The rung count is held on the
  // reducer instance, so the optimizer searches it (compile branch) and the MPC cockpit
  // re-wires it live (design 66 §10.6). Byte-identical golden when unselected (no
  // reducer constructed). Sibling of TARGET_ALLOCATION.
  BOND_LADDER: {
    handlers: (_context) => [],
    reducers: (context) => {
      const p = context.parameters;
      // `bondLadderRole` is a role, a LIST of roles, or 'ALL'. Every account whose role
      // matches gets its own ladder — not just the first. A household routinely holds
      // several accounts in one role (five `us-stock` accounts is ordinary), and a
      // single `.find` laddered exactly one of them while every other bond sleeve
      // stayed a perpetual fund. Same class of defect as the earnings handlers that
      // resolved a role to one account (design 55 §13).
      // `bondLadderRole` is 'ALL', one role, or a LIST of roles (the UI writes a list).
      // 'ALL' anywhere in the list means all — a list is how the multi-select expresses
      // itself, so `['ALL']` has to mean what the bare string 'ALL' means; reading it as
      // a role named "ALL" matched nothing and silently laddered the default account
      // instead. An EMPTY selection is the same as absent: the documented default role.
      const want   = p.bondLadderRole ?? ACCOUNT_ROLES.US_STOCK;
      const wanted = (Array.isArray(want) ? want : [want]).filter(r => r != null && r !== '');
      const roles  = wanted.includes('ALL') ? null
        : new Set(wanted.length ? wanted : [ACCOUNT_ROLES.US_STOCK]);
      let accts = (context.accounts ?? []).filter(a => roles == null || roles.has(a.role));
      // Back-compat: a role that matches nothing falls back to the taxable brokerage,
      // exactly as before, so an existing scenario naming an absent role is unchanged.
      if (!accts.length && roles != null) {
        accts = (context.accounts ?? []).filter(a => a.role === ACCOUNT_ROLES.US_STOCK);
      }
      // A hold-only account (`rebalanceExcluded`) is never re-laddered, for the reason the
      // rebalancer skips it: its bonds are held as bought. Re-materializing would replace an
      // authored held-to-maturity ladder with N equal rungs of this ladder's spacing — found
      // when a study's Hold-only account of eight proposed TIPS could not coexist with the
      // plan's own rolling ladder. Filtered AFTER the back-compat fallback, so a hold-only
      // account can never be laddered by falling back to it either.
      accts = accts.filter(a => a.rebalanceExcluded !== true);
      if (!accts.length) return []; // no account to ladder ⇒ inert
      return accts.map(acct => new BondLadderReducer({
        stateKey:        acct.stateKey,
        country:         countryForRole(acct.role),
        targetRungs:     p.bondLadderRungs        ?? 5,
        spacingYears:    p.bondLadderSpacingYears ?? 1,
        roll:            p.bondLadderRoll         ?? true,
        taxExemption:    p.bondLadderTaxTreatment ?? 'state',
        inflationLinked: p.bondLadderInflationLinked ?? false,
        couponRate:      p.bondLadderCouponRate ?? null,
        tipsCouponMode:  p.bondLadderTipsCouponMode ?? 'AUTO',
        // Design 125 — the toolset hands BondMaturityReducer the same spec for the roll.
        inflationExpectation: tipsExpectationSpec(p),
        minSlotBuy:      p.bondLadderMinSlotBuy ?? DEFAULT_MIN_SLOT_BUY,
      }));
    },
    paramSchema: () => [
      {
        key: 'bondLadderRungs', label: 'Bond Ladder Length (rungs)',
        type: 'Number', group: 'Allocation', mc: false, opt: true,
        min: 2, max: 15, step: 1, defaultValue: 5,
        description: 'Number of rungs in the bond ladder the strategy maintains (design 66 §G8). ' +
          'Longer ladder = more duration/yield + rate risk; shorter = more liquidity + reinvestment drag. ' +
          'Searchable by the optimizer and tunable online in the MPC cockpit.',
        visibleWhen: { param: 'behavioralStrategies', includes: 'BOND_LADDER' },
      },
      {
        key: 'bondLadderRole', label: 'Bond Ladder — Account Role(s)',
        type: 'EnumMulti', group: 'Allocation', mc: false, opt: false,
        options: ['ALL', ...Object.values(ACCOUNT_ROLES)],
        defaultValue: [ACCOUNT_ROLES.US_STOCK],
        description: 'WHERE the ladder lives: tick the account roles to ladder, or ALL for every account ' +
          'that holds bonds. EVERY account matching a ticked role is laddered, not just the first — a ' +
          'household commonly holds several accounts in one role. Nothing ticked = the default (us-stock). ' +
          'Note there is no SIZE lever here: a ladder is the account\'s whole BOND sleeve, restruck as N ' +
          'individual bonds, so how much is in it is set by the allocation target (TARGET_ALLOCATION), not ' +
          'by this strategy — this strategy only decides the SHAPE (rungs × spacing) and the LOCATION.',
        visibleWhen: { param: 'behavioralStrategies', includes: 'BOND_LADDER' },
      },
      {
        key: 'bondLadderInflationLinked', label: 'Bond Ladder — TIPS (inflation-linked)',
        type: 'Boolean', group: 'Allocation', mc: false, opt: false,
        defaultValue: false,
        description: 'ON = every rung is a TIPS / inflation-linked bond (design 66 §G5): principal indexes ' +
          'to CPI, the accretion is imputed ordinary income, the coupon pays on the adjusted principal and ' +
          'redemption carries the deflation floor. With no coupon set, each rung takes the market REAL ' +
          'yield (design 121 §8): the nominal curve yield at its tenor less the inflation expected over ' +
          'that tenor (see TIPS Expected Inflation), which can be negative.',
        visibleWhen: { param: 'behavioralStrategies', includes: 'BOND_LADDER' },
      },
      {
        key: 'bondLadderCouponRate', label: 'Bond Ladder — Coupon Rate (blank = market)',
        type: 'Number', group: 'Allocation', mc: false, opt: false,
        min: 0, max: 0.15, step: 0.0005, defaultValue: null,
        description: 'Fixed coupon stamped on every rung at build. Blank (default) = the prevailing ' +
          'curve yield at each rung\'s own tenor. For a TIPS ladder this is the REAL yield.',
        visibleWhen: { param: 'behavioralStrategies', includes: 'BOND_LADDER' },
      },
      {
        key: 'bondLadderTipsCouponMode', label: 'Bond Ladder — TIPS Coupon at Roll',
        type: 'Enum', group: 'Allocation', mc: false, opt: false,
        options: ['AUTO', 'MARKET', 'PINNED'],
        optionLabels: {
          AUTO:   'Automatic — market with no coupon set, pinned with one (default)',
          MARKET: 'Market — re-lock at the market real yield',
          PINNED: 'Pinned — keep the coupon the rung was built with',
        },
        defaultValue: 'AUTO',
        description: 'TIPS ladders only: the real yield a rung takes when it rolls (design 121 §8). ' +
          'Market re-locks at the nominal curve yield for the roll term less the inflation expected ' +
          'over it, so the ladder reprices as real rates move. Pinned keeps the rung\'s coupon for ' +
          'good. Automatic is Market when Coupon Rate is blank and Pinned when it is set.',
        visibleWhen: { param: 'bondLadderInflationLinked', truthy: true },
      },
      {
        key: 'bondLadderTipsExpectedInflation', label: 'Bond Ladder — TIPS Expected Inflation',
        type: 'Enum', group: 'Allocation', mc: false, opt: false,
        options: TIPS_EXPECTED_INFLATION_MODES,
        optionLabels: {
          TENOR:    'Over the tenor — today\'s rate fading to the anchor (default)',
          TRAILING: 'Trailing — the rate at the last period advance (before design 125)',
          CURRENT:  'Current — today\'s rate for the whole tenor',
        },
        defaultValue: 'TENOR',
        description: 'TIPS ladders at the market real yield only: the inflation subtracted from the nominal ' +
          'yield, at build and at each roll (design 125). Over the tenor is a breakeven: today\'s rate ' +
          'fading to the Inflation Rate anchor at the inflation path\'s own reversion speeds, so a short ' +
          'rung expects about today\'s rate and a long one about the anchor. With the stochastic path on ' +
          'it forecasts from the year just ended, not from the draw for the year under way. Trailing reproduces runs made before design 125; ' +
          'it lags a regime\'s onset and assumes one hot year lasts the whole tenor.',
        visibleWhen: { param: 'bondLadderInflationLinked', truthy: true },
      },
      {
        key: 'bondLadderSpacingYears', label: 'Bond Ladder Spacing (years)',
        type: 'Number', group: 'Allocation', mc: false, opt: false,
        min: 0.25, max: 5, step: 0.25, defaultValue: 1,
        description: 'Years between adjacent rung maturities. Ladder term = rungs × spacing. '
          + '0.25 is a quarterly ladder — four rungs of it cover a year of spending in three-month '
          + 'steps, which is the shape a liquidity pool wants; the reducer has always accepted it, '
          + 'the control just could not express it.',
        visibleWhen: { param: 'behavioralStrategies', includes: 'BOND_LADDER' },
      },
      {
        key: 'bondLadderRoll', label: 'Bond Ladder — Roll Maturing Rungs',
        type: 'Boolean', group: 'Allocation', mc: false, opt: false,
        defaultValue: true,
        description: 'ON (default) = each maturing rung rolls into a fresh rung at the ladder tail, so the ' +
          'ladder self-perpetuates (accumulation). OFF = maturing rungs fall to cash (spend-down).',
        visibleWhen: { param: 'behavioralStrategies', includes: 'BOND_LADDER' },
      },
      {
        key: 'bondLadderMinSlotBuy', label: 'Bond Ladder — Minimum Buy per Rung',
        type: 'Number', group: 'Allocation', mc: false, opt: false,
        min: 0, max: 100000, step: 100, defaultValue: DEFAULT_MIN_SLOT_BUY,
        description: 'New money joining the ladder (a rebalance bond buy, or reinvested coupons and ' +
          'deposits picked up at the next ladder pass) is spread equally across the ladder\'s next ' +
          'maturities, one new lot per rung (design 128). When the share per rung would be below this ' +
          'amount, in the account\'s currency, the whole amount buys the longest rung instead, so small ' +
          'sums do not open a lot on every rung. 0 always spreads.',
        visibleWhen: { param: 'behavioralStrategies', includes: 'BOND_LADDER' },
      },
      {
        key: 'bondLadderTaxTreatment', label: 'Bond Ladder — Tax Treatment',
        type: 'Enum', group: 'Allocation', mc: false, opt: false,
        options: ['none', 'state', 'federal', 'both'], defaultValue: 'state',
        description: 'Holding tax treatment for every rung of a US ladder (design 66 §G2): none = fully taxable, ' +
          'state = US Treasury (state-exempt, default), federal = municipal, both = muni all-state. ' +
          'A ladder in an AU account buys AU bonds, so its rungs are always fully taxable whatever this says.',
        visibleWhen: { param: 'behavioralStrategies', includes: 'BOND_LADDER' },
      },
    ],
  },

  DOWNTURN_ROTH_CONVERSION: {
    handlers:    (_context) => [],
    reducers: (context) => {
      const p = context.parameters;
      // Resolve IRA/Roth state keys from context.accounts (primary by default)
      const iraAcct  = (context.accounts ?? []).find(a => a.role === ACCOUNT_ROLES.IRA);
      const rothAcct = (context.accounts ?? []).find(a => a.role === ACCOUNT_ROLES.ROTH);
      return [new DownturnRothConversionReducer({
        iraKey:                   iraAcct?.stateKey  ?? 'iraAccount',
        rothKey:                  rothAcct?.stateKey ?? 'rothAccount',
        downturnConversionAmount: p.downturnConversionAmount ?? 20000,
      })];
    },
    paramSchema: () => [
      {
        key: 'downturnConversionAmount', label: 'Downturn Roth Conversion ($)',
        type: 'Number', group: 'Behavioral', mc: false, opt: true,
        defaultValue: 20000,
        description: 'Fixed dollar amount to convert from IRA → Roth on each qualifying regime entry (design/29 §3.6)',
        visibleWhen: { param: 'behavioralStrategies', includes: 'DOWNTURN_ROTH_CONVERSION' },
      },
    ],
  },

  CASH_BUCKET_DRAWDOWN: {
    handlers: (_context) => [],
    reducers: (context) => [new CashBucketDrawdownReducer({
      minSeverity: context.parameters.cashBucketDrawdownMinSeverity ?? 0.25,
    })],
    paramSchema: () => [
      {
        key: 'cashBucketDrawdownMinSeverity', label: 'Defend Bucket Above Severity',
        type: 'Number', group: 'Behavioral', mc: false, opt: true,
        defaultValue: 0.25,
        description: 'The bucket earns its keep in a deep, long drawdown, not by re-sequencing '
          + 'every withdrawal over an ordinary dip. ' + SEVERITY_THRESHOLD_DESCRIPTION,
        visibleWhen: { param: 'behavioralStrategies', includes: 'CASH_BUCKET_DRAWDOWN' },
      },
    ],
  },

  TAX_GAIN_HARVEST: {
    handlers: (context) => {
      const p = context.parameters;
      const taxableStateKeys = _taxableStateKeys(context);
      const handler = new TaxGainHarvestHandler({
        taxableStateKeys,
        taxGainHarvestBracketCeiling: p.taxGainHarvestBracketCeiling ?? 0,
      });
      const evt = context.schedulesById?.['TAX_GAIN_HARVEST'];
      if (evt) handler.handledEvents.push(evt);
      return [handler];
    },
    reducers: (_context) => [new StockHarvestApplyReducer()],
    paramSchema: () => [
      {
        key: 'taxGainHarvestBracketCeiling', label: 'Tax-Gain Harvest Ceiling',
        type: 'Number', group: 'Behavioral', mc: false, opt: true,
        defaultValue: 0,
        description: '0% LTCG bracket ceiling (USD). Gains realized up to this threshold in low-income years at zero tax cost (design/29 §3.8). Set to 0 to disable.',
        visibleWhen: { param: 'behavioralStrategies', includes: 'TAX_GAIN_HARVEST' },
      },
    ],
  },


  /**
   * LIQUIDITY_POOLS (design 97 Part II) — the refill side of the pool graph.
   *
   * The SPEND side needs no strategy: the graph compiles to `state.drawdownSequence` in the
   * toolset's state projection, so the draw order is live whether or not this is selected.
   * What this adds is the flow evaluation — the (s, S) triggers, the market-state gates, the
   * per-pool cube, and the cross-account transfers.
   *
   * Executor 1 (in-portfolio edges) lives in TARGET_ALLOCATION's rebalancer, so a graph whose
   * flows are all in-portfolio still needs that strategy selected. Stated in the param
   * description rather than enforced, because a graph with only cross-account flows is a
   * perfectly good configuration and forcing a rebalancer on it would change its behaviour.
   */
  LIQUIDITY_POOLS: {
    // Design 107 §5 — the paycheck. It belongs to this strategy rather than to a toolset
    // because it is a pools feature end to end: the handler emits `SPENDING_REFILL`, and the
    // only thing that answers it is `PoolFlowReducer` evaluating the graph's `PAYCHECK` edges.
    // Wired only when the event was scheduled (`paycheckEnabled`), so a plan that has not
    // opted in gains no handler and no event.
    handlers: (context) => {
      // One handler per calendar (design 107 §15.3). Both are wired whenever the events were
      // scheduled; each declines to act unless the household is currently resident in its own
      // country, so exactly one is live at any point in the run and the pair hands over by
      // itself at the move.
      const out = [];
      for (const cc of ['US', 'AU']) {
        const evt = context.schedulesById?.[`PAYCHECK_${cc}`];
        if (!evt) continue;
        const handler = new SpendingRefillHandler({ country: cc });
        handler.handledEvents.push(evt);
        out.push(handler);
      }
      return out;
    },
    reducers: (context) => {
      const p     = context.parameters;
      const graph    = resolveLiquidityGraph(p, context.accounts ?? []);
      // Design 109 §6.1 — the shape schedule, when the plan has one. Both flow reducers take
      // it; `graph` stays the fallback and is the only thing an unscheduled plan ever reads.
      const schedule = resolveLiquidityGraphSchedule(p, context.accounts ?? []);
      // A plan can have a schedule whose OPENING entry is empty — shapes authored with no
      // base `liquidityGraph`, so the pools only begin at the first row. `graph` is null
      // there and the flows still have to be registered, or the shape would take over a run
      // that has no reducer to notice.
      if (!graph && !schedule) return [];      // no graph authored ⇒ contribute nothing at all
      const accounts = (context.accounts ?? []).map(a => ({ stateKey: a.stateKey, type: a.type }));
      return [
        new PoolFlowReducer({
          graph, schedule,
          flowsEnabled:     p.poolFlowsEnabled !== false,
          expensesCurrency: p.monthlyExpensesCurrency ?? 'RESIDENCE',
          // Design 135 §3.2 — only when a `realYieldOver` clause reads it, so a graph
          // without one serializes exactly as before.
          inflationExpectation: graphUsesRealYield(graph, schedule) ? tipsExpectationSpec(p) : null,
          // Design 151 §4.2 — only when a pool is sized AMORTIZED_YEARS, for the same reason.
          horizonEnd: graphUsesAmortizedTarget(graph, schedule) ? (context.endDate ?? null) : null,
          // Design 151 §14 (F1) — the pool a POOL-basis spending rule reads, so the plan can
          // tell it what this period's refill will add before the money moves.
          pendingPools: spendingPoolOf(p),
        }),
        new PoolFlowApplyReducer({ accountService: context.accountService, graph, schedule, accounts,
          // Design 135 §3.3 — only when some account is a forward ladder, so every other
          // plan serializes exactly as before.
          inflationExpectation: (context.accounts ?? []).some(a => a.forwardLadder != null) ? tipsExpectationSpec(p) : null }),
      ];
    },
    paramSchema: () => [
      {
        // `LiquidityGraph` — three flat tables (pools, claims, flows) over the shared
        // row-list component, rather than a JSON textarea. Claims get their own table so
        // all three are flat and a multi-account pool is as easy to author as a
        // single-account one; see `buildLiquidityGraphEditor`.
        key: 'liquidityGraph', label: 'Liquidity Pools (graph)',
        type: 'LiquidityGraph', group: 'Liquidity Pools', mc: false, opt: false,
        defaultValue: null,
        description: 'The pool GRAPH: { pools: [...], flows: [...] } (design 97 Part II). A pool is '
          + 'a named node with `claims` of (account, sleeves), an optional `spendOrder` (its position '
          + 'on the draw walk), a `target` ({mode: YEARS_OF_SPEND|PERCENT|AMOUNT|REAL_AMOUNT, value}; '
          + 'REAL_AMOUNT is value in start-of-run money grown with the CPI of `priceIndex`, and with '
          + '`after: [pools]` it holds whatever those pools do not, design 135), an optional '
          + '`floor`, and a `capacity` rule (BALANCE, or OFFSET_CAP for an offset, whose ceiling is '
          + 'min(cash parked, loan owed) and falls on a schedule nobody authored). A flow is a directed '
          + 'edge {from, to} with a `trigger` (when the destination wants money), an `amount` (how far '
          + 'to fill it) and a `gate` (whether the SOURCE may be sold at all). `sourceDrawdownUnder` '
          + 'with `drawdownBasis: INDEX` — "only harvest while the source is within x of its peak, '
          + 'measured on its compounded RETURN so the household\'s own spending does not count as '
          + 'drawdown" — is the gate that measured best in decumulation (design 97 §20.14). On the '
          + 'default `BALANCE` basis the same clause cannot tell a falling market from the pool being '
          + 'spent down and latches shut after the first crash, so use BALANCE only for a pool that is '
          + 'accumulating. `highHalfLifeYears: h` on an INDEX drawdown clause measures against a high '
          + 'that halves every h completed years and is lifted back to the index whenever the index '
          + 'passes it, so a deep bust stops holding the gate shut after a few half-lives; blank is '
          + 'the all-time high. `sourceReturnOver: 0` is "only harvest after an up year" and '
          + '`targetReturnUnder` is the same machinery pointing the other way, i.e. buy the dip. '
          + '`targetCoverUnder: n` opens while the destination holds under n years of spending; put it '
          + 'on its own `anyOf` branch beside a drawdown clause so a deep bust cannot hold the gate shut '
          + 'while the reserve runs dry. When only that branch is open, the refill stops at n years, not '
          + 'the full target, and the source stays otherwise unsold. Measure it before relying on it: '
          + 'opening while the source is still deep below its high sells growth into the recovery the '
          + 'drawdown clause was waiting for, which can cost more than the empty reserve. '
          + '`realYieldOver: r` opens while the market real yield (the nominal curve at '
          + '`realYieldTenorYears` on `realYieldRateKey`, less expected inflation) is at least r; with '
          + '`reopenBand: b`, once shut it reopens only at r + b (design 135). '
          + 'Clauses can be composed — `anyOf` / `allOf` / `not`, an array is an AND — and any of them '
          + 'can carry `sustainedYears: n`, which holds the gate shut until its condition has held n '
          + 'consecutive years; §20.13 measured that DURATION, not the threshold, as the lever. '
          + 'A clause can also carry an `id` (letters, digits, `_`, `-`), which is its ADDRESS: it '
          + 'changes nothing about the run and makes that one clause SEARCHABLE, generating the '
          + '`gate.<id>.threshold` and `gate.<id>.dwell` levers the optimizer and the MC grid can '
          + 'sweep. Without one a clause is positional — the OR # renumbers on every edit — so it '
          + 'cannot be addressed and no axis for it exists. Ids are unique within a graph; the same '
          + 'id in two shapes is the same clause, and one sweep moves both. '
          + 'A CASH pool\'s target is only placed in accounts the pool claims; what they cannot hold is '
          + 'reported as unmet, never moved into a wrapper. By default the rebalancer tops a pool up to '
          + 'its target whether or not a flow says so; `refill: FLOWS` on the pool makes the graph\'s '
          + 'flows the only way in (issue #893). '
          + 'Trigger and amount are '
          + 'deliberately two numbers — an (s, S) band — so a refill does not fire every period. '
          + 'The graph COMPILES to the drawdown sequence, so it replaces `drawdownSequence` rather than '
          + 'sitting beside it (authoring both throws). Blank (the default) = no pools, byte-identical '
          + 'to before. In-portfolio refills are executed by the TARGET_ALLOCATION rebalancer, so select '
          + 'that strategy too unless every flow is cross-account.',
        // Visible when the strategy is selected OR a graph is already authored. The second
        // arm matters: an authored graph keeps compiling the spend order and sizing the
        // rebalancer with LIQUIDITY_POOLS deselected, and hiding the editor in exactly that
        // state left the run being driven by a thing the panel would not show. Use
        // `liquidityGraphEnabled: false` to switch it off; that is what deselecting the
        // strategy looks like it does.
        visibleWhen: { anyOf: [
          { param: 'behavioralStrategies', includes: 'LIQUIDITY_POOLS' },
          { param: 'liquidityGraph', exists: true },
        ] },
      },
      {
        // ── design 109 — named shapes ────────────────────────────────────────────────
        key: 'liquidityShapes', label: 'Liquidity Pool Shapes',
        type: 'LiquidityShapes', group: 'Liquidity Pools', mc: false, opt: false,
        defaultValue: null,
        description: 'Named alternative pool GRAPHS, as { <shapeId>: { pools, flows } } — each one '
          + 'exactly the value Liquidity Pools (graph) takes, so a shape is not a new vocabulary, it '
          + 'is the existing one given a name (design 109). A shape is the WHOLE graph, not one '
          + 'pool\'s settings: flows name pools, remainder targets name pools and cycle detection is '
          + 'a property of the whole edge set, so a per-pool timeline would let a composition that '
          + 'validates in 2030 and 2040 be invalid in 2035. Every shape is compiled and validated at '
          + 'LOAD, beside the base graph, so a shape that takes effect in twenty years fails now '
          + 'rather than mid-run. Selected by Liquidity Pool Schedule; a shape no row selects warns '
          + 'and governs nothing. A shape may instead INHERIT (design 114): { extends: \'base\' | '
          + '\'<shapeId>\', pools, flows, remove: { pools: [ids], flows: [ids] } } stores only what '
          + 'differs — a pool or flow whose id the parent has REPLACES that item whole, a new id is '
          + 'added, and remove drops the parent\'s. Parents may chain; a cycle is refused. Every '
          + 'inheriting shape is expanded into the whole graph it means before anything validates, '
          + 'scales or searches it, so the whole-graph rule still holds and an edit to the parent '
          + 'reaches every shape that did not override it. \'base\' is reserved as a shape id. '
          + 'Blank (the default) = one graph for the whole run, byte-identical to before.',
        visibleWhen: { anyOf: [
          { param: 'behavioralStrategies', includes: 'LIQUIDITY_POOLS' },
          { param: 'liquidityGraph', exists: true },
        ] },
      },
      {
        key: 'liquidityGraphSchedule', label: 'Liquidity Pool Schedule',
        type: 'LiquidityGraphSchedule', group: 'Liquidity Pools', mc: false, opt: false,
        defaultValue: null,
        description: 'When each pool shape takes over: [{ year, shape }], the shape naming a key of '
          + 'Liquidity Pool Shapes (design 109), or null for the base Liquidity Pools (graph) — how a '
          + 'plan returns to it, and how the MPC Pool Shape lever saves a decision to stay on it. A step function — the row with the greatest year '
          + 'not after the current one governs, and BEFORE the first row the base Liquidity Pools '
          + '(graph) governs, so adding a schedule never requires copying the existing graph into a '
          + 'shape. One row per year (two rows for one year is refused; only one shape can be active '
          + 'at a time). A row takes effect at the first period advance on or after 1 January of its '
          + 'year, which on a semi-annual cadence can be up to six months later — shapes govern '
          + 'DECISIONS, and decisions are taken at advances. A change moves no money by itself: the '
          + 'new shape\'s targets are honoured by the rebalancer and the flows at their own cadence, '
          + 'through their own gates. Pool identity across a change is the pool `id` — the same id '
          + 'continues and keeps its trailing high, a new id starts cold, a dropped id is retired. '
          + 'Blank (the default) = one graph for the whole run.',
        // Shown on the SAME condition as Liquidity Pool Shapes, not gated on a shape already
        // existing. Gating it meant the table appeared only once a shape had been both added
        // AND named — a shape with a blank id syncs the param to null — so an author who had
        // just clicked "+ Add Shape" saw no way to schedule anything and concluded there was
        // none. That is design 97 §22.5's trap exactly, and it also made this editor's own
        // "add one under Liquidity Pool Shapes, then schedule it here" empty state
        // unreachable: the copy that explains the precondition was hidden BY the precondition.
        visibleWhen: { anyOf: [
          { param: 'behavioralStrategies', includes: 'LIQUIDITY_POOLS' },
          { param: 'liquidityGraph', exists: true },
        ] },
      },
      {
        // ── design 112 — dated pool targets ──────────────────────────────────────────
        key: 'liquidityTargetSchedule', label: 'Liquidity Pool Target Schedule',
        type: 'LiquidityTargetSchedule', group: 'Liquidity Pools', mc: false, opt: false,
        defaultValue: null,
        description: 'Dated changes to a pool\'s SIZE: [{ year, pool, scale }]. From 1 January of '
          + '`year` the pool holds `scale` × the target its graph authors, until the next row for '
          + 'that pool. The factor is always relative to the authored target, never to an earlier '
          + 'row: 1.5 then 1.2 means 1.2 × authored. It is a factor rather than a figure so it works '
          + 'for every target mode and keeps the difference between shapes: a pool authored at 2 '
          + 'years in one shape and 4 in another holds 3 and 6 at 1.5. A row is about the POOL, not '
          + 'a shape, so it carries across a later shape switch; while the shape in force has no '
          + 'pool of that id the row does nothing, and it applies again if a later shape brings the '
          + 'id back. A factor that takes a PERCENT target past 1.0 is refused when the plan loads, '
          + 'naming the row. Rows the MPC cockpit writes carry `by` (the session), which changes '
          + 'nothing about the run. Multiplies with the searchable pool.<id>.targetScale axis. '
          + 'Blank (the default) = the authored targets for the whole run.',
        visibleWhen: { anyOf: [
          { param: 'behavioralStrategies', includes: 'LIQUIDITY_POOLS' },
          { param: 'liquidityGraph', exists: true },
        ] },
      },
      {
        // The MASTER switch (design 97 §12.5). Gated on the GRAPH existing, never on the
        // LIQUIDITY_POOLS selection: the whole point is that it governs the two consumers
        // that strategy never reached, so hiding it behind that checkbox would reproduce
        // the exact trap it exists to close — you would deselect the strategy, lose the
        // switch from the panel, and the pools would still be driving the run.
        key: 'liquidityGraphEnabled', label: 'Liquidity Pools Enabled',
        type: 'Boolean', group: 'Liquidity Pools', mc: false, opt: false,
        defaultValue: true,
        description: 'The whole-graph OFF switch. Deselecting the LIQUIDITY_POOLS strategy stops '
          + 'only the refill flows — the graph still compiles to the drawdown sequence and still '
          + 'sizes the rebalancer, because those two read the graph directly and never look at the '
          + 'strategy list. Setting this false makes all three go dark at once: `resolveLiquidityGraph` '
          + 'returns null, so the spend order falls back to `drawdownPriority` (or to an authored '
          + '`drawdownSequence`, which stops being a second authority once the graph is off) and every '
          + 'pool target, gate and capacity rule is inert. The graph is KEPT — this is how you run a '
          + 'pools-off control without deleting the structure and losing it. It still has to compile: '
          + 'the authoring UI reports a bad pool while the switch is off, so flipping it back on cannot '
          + 'surface an error you were never shown. Contrast `poolFlowsEnabled`, which turns off only '
          + 'the refill edges and leaves the pools, their sizing and the spend order live.',
        visibleWhen: { param: 'liquidityGraph', exists: true },
      },
      {
        // ── design 107 §5 — the paycheck ──────────────────────────────────────────────
        key: 'paycheckEnabled', label: 'Spending Paycheck Enabled',
        type: 'Boolean', group: 'Spending', mc: false, opt: false,
        defaultValue: false,
        description: 'Fund living costs by a scheduled transfer into the spending float, instead '
          + 'of the just-in-time top-up that fires whenever a debit would breach the transaction '
          + 'account\'s minimum balance. Off (the default) is today\'s behaviour: a floor plus one '
          + 'liquidation per month, in the exact amount of that month\'s shortfall. On, a '
          + 'SPENDING_REFILL event fires the graph\'s `cadence: PAYCHECK` edges, which fill the '
          + 'destination pool to its own `target` — so the float is sized by the pool and is '
          + 'automatically net of any dividend cash that already landed in it. This changes WHEN '
          + 'assets are sold, not how much is spent: an annual paycheck raises a year of spending in '
          + 'one transaction instead of averaging across twelve, which is a real change in exposure '
          + 'and the reason the reserve-sourced edge usually wants a gate (design 107 §15.1). '
          + 'Requires at least one flow with `cadence: PAYCHECK` and a destination pool with a '
          + '`target`, or the event fires and nothing moves.',
        visibleWhen: { param: 'liquidityGraph', exists: true },
      },
      {
        key: 'paycheckCadence', label: 'Paycheck Cadence',
        type: 'Enum', group: 'Spending', mc: false, opt: false,
        options: ['ANNUAL', 'QUARTERLY'],
        optionLabels: { ANNUAL: 'Annual', QUARTERLY: 'Quarterly' },
        defaultValue: 'ANNUAL',
        description: 'How often the paycheck fires. ANNUAL is what advisers actually run and it '
          + 'maximises the value of a skip rule — a year\'s funding is one decision, so "take this '
          + 'year from the reserve instead of selling growth" is a decision there is somewhere to '
          + 'make. QUARTERLY holds a quarter of the cash idle instead of a year and spreads the '
          + 'liquidation over four dates, which is closer to what most households tolerate. The two '
          + 'are the natural A/B: expect the mean to move very little and the trough to move. '
          + 'The CALENDAR is not a setting: both income-year starts are scheduled (1 January and '
          + '1 July) and each firing is answered only while the household is resident in that '
          + 'country, so the paycheck follows a move by itself (design 107 §15.3).',
        visibleWhen: { param: 'paycheckEnabled', equals: true },
      },
      {
        key: 'poolFlowsEnabled', label: 'Pool Refill Flows Enabled',
        type: 'Boolean', group: 'Liquidity Pools', mc: false, opt: false,
        defaultValue: true,
        description: 'Authors the graph\'s TOPOLOGY without its BEHAVIOUR: pools, targets, capacity '
          + 'and the spend order stay live, refill flows do not fire. This is the arm-vs-control switch '
          + 'a study of the refill rule needs — the alternative is deleting the flows in one arm, which '
          + 'also changes the pool sizing and makes the two arms differ in two ways at once.',
        // AND — the refill switch says nothing once the whole graph is off.
        visibleWhen: [
          { param: 'behavioralStrategies', includes: 'LIQUIDITY_POOLS' },
          { param: 'liquidityGraphEnabled', notEquals: false },
        ],
      },
    ],
  },

};

/**
 * Resolve state keys for taxable brokerage accounts (US_STOCK, AU_STOCK roles).
 * Called by TAX_LOSS_HARVEST and TAX_GAIN_HARVEST registry entries.
 */
function _taxableStateKeys(context) {
  return (context.accounts ?? [])
    .filter(a => a.role === ACCOUNT_ROLES.US_STOCK || a.role === ACCOUNT_ROLES.AU_STOCK)
    .map(a => a.stateKey);
}

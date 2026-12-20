/*
 * Copyright (c) 2026 Terry Packer.
 *
 * Licensed under the Apache License, Version 2.0 (the "License");
 * you may not use this file except in compliance with the License.
 * You may obtain a copy of the License at
 *
 *     http://www.apache.org/licenses/LICENSE-2.0
 */

import { RegimeAwareSpendingReducer }       from './strategies/regime-aware-spending-reducer.js';
import { GuardrailBaselineApplyReducer }   from './strategies/guardrail-baseline-apply-reducer.js';
import { GuardrailAdjustApplyReducer }     from './strategies/guardrail-adjust-apply-reducer.js';
import { GuardrailAnnualCheckReducer }     from './strategies/guardrail-annual-check-reducer.js';
import { ExpenseEventApplyReducer }        from './strategies/expense-event-apply-reducer.js';
import { AgeBandedSpendingReducer, DEFAULT_AGE_BANDS } from './strategies/age-banded-spending-reducer.js';
import { ExplicitBandsSpendingReducer, DEFAULT_EXPENSE_BANDS } from './strategies/explicit-bands-spending-reducer.js';
import { AmortizedSpendingReducer } from './strategies/amortized-spending-reducer.js';
import { PercentOfWealthSpendingReducer, WEALTH_RATE_MODE } from './strategies/percent-of-wealth-spending-reducer.js';
import { WEALTH_BASIS, WEALTH_CLASS_CHOICES } from './wealth-basis.js';
import { lastWorkDate } from '../payroll/employment.js';
import { resolveLiquidityGraph } from '../pools/liquidity-graph.js';

/**
 * Whole years of age as of asOfDate (matches the RMD handlers' _getAge).
 * Used to anchor the convenience `ageBandDeclineRate` knob to the primary
 * person's retirement age (design/33 §10 Q4).
 */
function _ageAt(birthDate, asOfDate) {
  const b = new Date(birthDate);
  const d = new Date(asOfDate);
  const years = d.getUTCFullYear() - b.getUTCFullYear();
  const hadBirthday =
    d.getUTCMonth() > b.getUTCMonth() ||
    (d.getUTCMonth() === b.getUTCMonth() && d.getUTCDate() >= b.getUTCDate());
  return hadBirthday ? years : years - 1;
}

/**
 * Build the band table for the AGE_BANDED strategy. When the convenience
 * `ageBandDeclineRate` scalar is set, synthesize a one-band table anchored at
 * the primary person's retirement age (Blanchett's smooth glide from one
 * number — MC/opt-able without design 25a). Otherwise use the full
 * `spendingAgeBands` array (default DEFAULT_AGE_BANDS).
 */
function _ageBands(context) {
  const p = context.parameters;
  if (p.ageBandDeclineRate != null) {
    const primary = context.people?.[0];
    let anchor = 65;
    const workEnd = primary ? lastWorkDate(primary, context.spellsByPerson) : null;
    if (primary?.birthDate && workEnd) {
      anchor = _ageAt(primary.birthDate, workEnd);
    }
    return [
      { startAge: 0,      multiplier: 1.0, annualRealDrift: 0 },
      { startAge: anchor, multiplier: 1.0, annualRealDrift: p.ageBandDeclineRate },
    ];
  }
  return p.spendingAgeBands ?? DEFAULT_AGE_BANDS;
}

/**
 * PERCENT_OF_WEALTH's start (design 96 D7): the authored date, else the primary person's
 * last day of work, else no gate (a plan with no job is already retired).
 */
function _wealthSpendStart(context) {
  const authored = context.parameters.wealthSpendStart;
  if (authored) return authored;
  const primary = context.people?.[0];
  return primary ? lastWorkDate(primary, context.spellsByPerson) ?? null : null;
}

/**
 * Strategies that each SET the spending level and so cannot share a plan (design 96 §8). Last
 * writer wins is not a policy, so the loader rejects the pair.
 */
const LEVEL_SETTERS = ['PERCENT_OF_WEALTH', 'GUARDRAIL', 'EXPLICIT_BANDS', 'AMORTIZED'];

/**
 * Design 151 §4.1 — a POOL basis must name a pool the plan's liquidity graph has, and takes no
 * class filter. Checked where params become reducer config, because a missing pool would
 * otherwise read as an empty one and quietly hold spending at the essential slice for the run.
 */
function _assertWealthSpendPool(p, accounts) {
  const years = p.wealthSpendYears ?? 3;
  if ((p.wealthSpendRateMode ?? 'FIXED_RATE') === WEALTH_RATE_MODE.YEARS && !(Number(years) >= 1)) {
    throw new Error(`Wealth Spend Years must be at least 1, got ${JSON.stringify(years)}.`);
  }
  if ((p.wealthSpendBasis ?? WEALTH_BASIS.NET_LIQUIDITY) !== WEALTH_BASIS.POOL) return;
  const id = p.wealthSpendPool;
  if (typeof id !== 'string' || !id) {
    throw new Error('Wealth Spend Basis is POOL but Wealth Spend Pool names no pool (design 151 §4.1).');
  }
  if ((p.wealthSpendSlice ?? 'discretionary') !== 'additional') {
    throw new Error('Wealth Spend Basis POOL needs Wealth Spend Slice \'additional\': the pool pays the discretionary '
      + 'slice on top of the essential one, and any other slice would net the essential slice out of it (design 151 §4.1).');
  }
  if (Array.isArray(p.wealthSpendClasses) && p.wealthSpendClasses.length > 0) {
    throw new Error('Wealth Spend Basis POOL takes no Wealth Spend Classes: the pool\'s claims already say what it holds (design 151 §4.1).');
  }
  const graph = resolveLiquidityGraph(p, accounts);
  const ids = (graph?.pools ?? []).map(x => x.id);
  if (!ids.includes(id)) {
    throw new Error(`Wealth Spend Pool '${id}' is not a pool in the liquidity graph`
      + (ids.length ? ` (pools: ${ids.join(', ')})` : ' (the plan has no liquidity graph)') + '.');
  }
}

/**
 * The conflicts in a `spendingStrategy` list, one message each; empty when it is valid.
 * @param {string[]|string|null} spendingStrategy
 * @returns {string[]}
 */
export function spendingStrategyConflicts(spendingStrategy) {
  const list = Array.isArray(spendingStrategy) ? spendingStrategy : [spendingStrategy];
  if (!list.includes('PERCENT_OF_WEALTH')) return [];
  return LEVEL_SETTERS.filter(k => k !== 'PERCENT_OF_WEALTH' && list.includes(k)).map(k =>
    `Spending strategies PERCENT_OF_WEALTH and ${k} both set the spending level; choose one (design 96 §8).`);
}

/**
 * Registry of pluggable spending strategies (design/26).
 *
 * Each entry exposes:
 *   reducers(context)   → Reducer[] to add to the simulation
 *   paramSchema()       → paramSchema entries contributed by this strategy
 *
 * The FIXED entry returns no reducers — InflationAdjustReducer is always
 * registered directly by the toolset and handles the fixed-inflation-adjusted
 * behavior (design/26 §12 decision 3).
 *
 * Handlers (RetirementDateHandler, ExpenseEventHandler) are wired in the
 * toolset's handlers() method since they need account + stateRegistry context.
 */
export const SPENDING_STRATEGY_REGISTRY = {

  FIXED: {
    reducers:    ()        => [],
    paramSchema: ()        => [],
  },

  REGIME_AWARE: {
    reducers: (context) => [
      new RegimeAwareSpendingReducer({
        regimeAwareCutPct: context.parameters.regimeAwareCutPct ?? 0.15,
      }),
    ],
    paramSchema: () => [
      {
        key: 'regimeAwareCutPct', label: 'Regime-Aware Spending Cut',
        type: 'Number', group: 'Spending', mc: false, opt: true,
        defaultValue: 0.15,
        description: 'Fraction of discretionary spending cut while any ECONOMIC_STRESS-tagged regime is active (0.15 = 15% cut)',
        visibleWhen: { param: 'spendingStrategy', includes: 'REGIME_AWARE' },
      },
    ],
  },

  GUARDRAIL: {
    reducers: (context) => [
      new GuardrailBaselineApplyReducer(),
      new GuardrailAdjustApplyReducer(),
      new GuardrailAnnualCheckReducer({
        cutThreshold:   context.parameters.guardrailCutThreshold   ?? 0.20,
        raiseThreshold: context.parameters.guardrailRaiseThreshold ?? 0.20,
        cutPct:         context.parameters.guardrailCutPct         ?? 0.10,
        raisePct:       context.parameters.guardrailRaisePct       ?? 0.10,
        baseCurrency:   context.parameters.guardrailBaseCurrency   ?? 'USD',
        expensesCurrency: context.parameters.monthlyExpensesCurrency ?? 'RESIDENCE',
      }),
    ],
    paramSchema: () => [
      {
        key: 'guardrailCutThreshold', label: 'Guardrail Cut Threshold',
        type: 'Number', group: 'Spending', mc: false, opt: true,
        defaultValue: 0.20,
        description: 'Withdrawal rate fraction above initial that triggers a spending cut (0.20 = 20%)',
        visibleWhen: { param: 'spendingStrategy', includes: 'GUARDRAIL' },
      },
      {
        key: 'guardrailRaiseThreshold', label: 'Guardrail Raise Threshold',
        type: 'Number', group: 'Spending', mc: false, opt: true,
        defaultValue: 0.20,
        description: 'Withdrawal rate fraction below initial that triggers a spending raise (0.20 = 20%)',
        visibleWhen: { param: 'spendingStrategy', includes: 'GUARDRAIL' },
      },
      {
        key: 'guardrailCutPct', label: 'Guardrail Cut %',
        type: 'Number', group: 'Spending', mc: false, opt: true,
        defaultValue: 0.10,
        description: 'Fraction of discretionary spending to cut when the cut threshold is breached (0.10 = 10%)',
        visibleWhen: { param: 'spendingStrategy', includes: 'GUARDRAIL' },
      },
      {
        key: 'guardrailRaisePct', label: 'Guardrail Raise %',
        type: 'Number', group: 'Spending', mc: false, opt: true,
        defaultValue: 0.10,
        description: 'Fraction to raise discretionary spending when the raise threshold is breached (0.10 = 10%)',
        visibleWhen: { param: 'spendingStrategy', includes: 'GUARDRAIL' },
      },
      {
        key: 'guardrailBaseCurrency', label: 'Guardrail Base Currency',
        type: 'Text', group: 'Spending', mc: false, opt: false,
        defaultValue: 'USD',
        description: 'Currency the Guardrail reports its baseline portfolio value in. The withdrawal rate itself does not depend on it: the portfolio is converted into the units the monthly expense figure is paid in',
        visibleWhen: { param: 'spendingStrategy', includes: 'GUARDRAIL' },
      },
    ],
  },

  // Spend-it-down rule: re-solves each period for the spend that runs the portfolio plus
  // remaining Social Security to zero at the plan end, floored at the essential slice.
  // The horizon is the sim end (`context.endDate`; `simEnd` is not a context field).
  AMORTIZED: {
    reducers: (context) => [
      new AmortizedSpendingReducer({
        horizonEnd:       context.endDate ?? null,
        realRate:         context.parameters.amortizeRealRate  ?? 0.03,
        smoothing:        context.parameters.amortizeSmoothing ?? 0,
        expensesCurrency: context.parameters.monthlyExpensesCurrency ?? 'RESIDENCE',
        baseCurrency:     context.parameters.guardrailBaseCurrency   ?? 'USD',
      }),
    ],
    paramSchema: () => [
      {
        key: 'amortizeRealRate', label: 'Amortized Real Return',
        type: 'Number', group: 'Spending', mc: false, opt: true,
        defaultValue: 0.03,
        description: 'Real return the AMORTIZED rule assumes when it sizes each year\'s spend to run the portfolio plus remaining Social Security to zero at the plan end (0.03 = 3%). Higher spends more early.',
        visibleWhen: { param: 'spendingStrategy', includes: 'AMORTIZED' },
      },
      {
        key: 'amortizeSmoothing', label: 'Amortized Smoothing',
        type: 'Number', group: 'Spending', mc: false, opt: true,
        defaultValue: 0,
        description: 'Weight the AMORTIZED rule keeps on last period\'s spend, 0 to 0.99 (0 = follow the portfolio fully; 0.5 = move halfway to the new level each check). Never takes spending below the essential slice.',
        visibleWhen: { param: 'spendingStrategy', includes: 'AMORTIZED' },
      },
    ],
  },

  // Design 96: each year set spending to a percentage of a wealth measure. The rate is fixed,
  // or VPW (an annuity to an end age, so it rises with age). Every limiter defaults off (D6).
  PERCENT_OF_WEALTH: {
    reducers: (context) => {
      const p = context.parameters;
      _assertWealthSpendPool(p, context.accounts ?? []);
      return [new PercentOfWealthSpendingReducer({
        rateMode:           p.wealthSpendRateMode ?? WEALTH_RATE_MODE.FIXED_RATE,
        rate:               p.wealthSpendRate ?? 0.04,
        vpwRealReturn:      p.wealthSpendVpwRealReturn ?? 0.04,
        vpwEndAge:          p.wealthSpendVpwEndAge ?? 100,
        basis:              p.wealthSpendBasis ?? WEALTH_BASIS.NET_LIQUIDITY,
        classes:            p.wealthSpendClasses ?? null,
        slice:              p.wealthSpendSlice ?? 'discretionary',
        discretionaryShare: p.discretionarySharePct ?? 0.30,
        startDate:          _wealthSpendStart(context),
        smoothing:          p.wealthSpendSmoothing ?? 0,
        ceilingPct:         p.wealthSpendCeilingPct ?? null,
        floorPct:           p.wealthSpendFloorPct ?? null,
        realFloor:          p.wealthSpendRealFloor ?? null,
        expensesCurrency:   p.monthlyExpensesCurrency ?? 'RESIDENCE',
        baseCurrency:       p.guardrailBaseCurrency ?? 'USD',
        // Design 151 §4.1.
        poolId:             p.wealthSpendPool ?? null,
        years:              p.wealthSpendYears ?? 3,
        horizonEnd:         context.endDate ?? null,
      })];
    },
    paramSchema: () => {
      const when = { param: 'spendingStrategy', includes: 'PERCENT_OF_WEALTH' };
      return [
        {
          key: 'wealthSpendRateMode', label: 'Wealth Spend Rate Mode',
          type: 'Enum', group: 'Spending', mc: false, opt: true,
          options: Object.values(WEALTH_RATE_MODE), defaultValue: WEALTH_RATE_MODE.FIXED_RATE,
          description: 'How the PERCENT_OF_WEALTH rate is chosen each year: FIXED_RATE uses Wealth Spend Rate; VPW (variable percentage withdrawal) uses the payment that would run the wealth to zero at the VPW end age at the VPW real return, so the rate rises with the primary person\'s age; YEARS spends the basis over Wealth Spend Years, or over the years left to the plan end when fewer remain, so it runs to zero at the end',
          visibleWhen: when,
        },
        {
          key: 'wealthSpendRate', label: 'Wealth Spend Rate',
          type: 'Number', group: 'Spending', mc: true, opt: true,
          defaultValue: 0.04,
          description: 'Fraction of the wealth basis spent each year under FIXED_RATE (0.04 = 4%), re-derived yearly from current wealth, so spending follows the portfolio and the plan does not run out unless an essential floor holds spending up',
          visibleWhen: when,
        },
        {
          key: 'wealthSpendVpwRealReturn', label: 'VPW Real Return',
          type: 'Number', group: 'Spending', mc: false, opt: true,
          defaultValue: 0.04,
          description: 'Real return the VPW rate assumes (0.04 = 4%). Higher gives a higher rate at every age',
          visibleWhen: when,
        },
        {
          key: 'wealthSpendVpwEndAge', label: 'VPW End Age',
          type: 'Number', group: 'Spending', mc: false, opt: true,
          defaultValue: 100,
          description: 'Age of the primary person at which the VPW rate would have spent the wealth to zero. The rate is never above 100%',
          visibleWhen: when,
        },
        {
          key: 'wealthSpendBasis', label: 'Wealth Spend Basis',
          type: 'Enum', group: 'Spending', mc: false, opt: true,
          options: Object.values(WEALTH_BASIS), defaultValue: WEALTH_BASIS.NET_LIQUIDITY,
          description: 'What the rate is a percentage of. NET_LIQUIDITY = drawdown accounts the owner can reach now; DRAWDOWN_POOL = every drawdown account, age-locked ones included; NET_WORTH = everything, loans subtracted and speculative assets at zero, so a house sale that is spent can cut spending; POOL = what one liquidity pool holds (Wealth Spend Pool), such as a bucket that gains are harvested into. Valued at spot, so under this strategy an exchange-rate move changes spending',
          visibleWhen: when,
        },
        {
          key: 'wealthSpendPool', label: 'Wealth Spend Pool',
          type: 'Text', group: 'Spending', mc: false, opt: false,
          defaultValue: null,
          description: 'Under the POOL basis, the id of the liquidity pool whose holdings spending is paid from. It must be a pool in the liquidity graph',
          visibleWhen: { param: 'wealthSpendBasis', equals: 'POOL' },
        },
        {
          key: 'wealthSpendYears', label: 'Wealth Spend Years',
          type: 'Number', group: 'Spending', mc: false, opt: true,
          defaultValue: 3,
          description: 'Under the YEARS rate, how many years the basis is spread over (3 = a third of it each year). Longer is smoother and slower to follow the basis',
          visibleWhen: { param: 'wealthSpendRateMode', equals: 'YEARS' },
        },
        {
          key: 'wealthSpendClasses', label: 'Wealth Spend Classes',
          type: 'EnumMulti', group: 'Spending', mc: false, opt: false,
          options: WEALTH_CLASS_CHOICES, defaultValue: null,
          description: 'Asset classes the basis counts; empty counts all. With a filter set, a basis holding value the model cannot classify stops the run with an error rather than guess. Under NET_WORTH, loans are always subtracted',
          visibleWhen: when,
        },
        {
          key: 'wealthSpendSlice', label: 'Wealth Spend Slice',
          type: 'Enum', group: 'Spending', mc: false, opt: true,
          options: ['discretionary', 'both', 'additional'], defaultValue: 'discretionary',
          description: "Which expense slice the level sets: 'discretionary' keeps the essential slice where inflation left it, so spending never falls below it; 'both' splits the level by Discretionary Share; 'additional' makes the level the discretionary slice on top of the essential one, for when different money pays each (the POOL basis requires it)",
          visibleWhen: when,
        },
        {
          key: 'wealthSpendStart', label: 'Wealth Spend Start',
          type: 'Date', group: 'Spending', mc: false, opt: false,
          defaultValue: null,
          description: 'First date the rule sets spending; empty = the primary person\'s last day of work',
          visibleWhen: when,
        },
        {
          key: 'wealthSpendSmoothing', label: 'Wealth Spend Smoothing',
          type: 'Number', group: 'Spending', mc: false, opt: true,
          defaultValue: 0,
          description: 'Weight kept on last year\'s level, re-priced for inflation, 0 to 0.99 (0 = follow wealth fully; about 0.7 is the endowment convention)',
          visibleWhen: when,
        },
        {
          key: 'wealthSpendCeilingPct', label: 'Wealth Spend Ceiling %',
          type: 'Number', group: 'Spending', mc: false, opt: true,
          defaultValue: null,
          description: 'Largest real rise in a year (0.05 = 5%); empty = no cap',
          visibleWhen: when,
        },
        {
          key: 'wealthSpendFloorPct', label: 'Wealth Spend Floor %',
          type: 'Number', group: 'Spending', mc: false, opt: true,
          defaultValue: null,
          description: 'Largest real cut in a year (0.025 = 2.5%); empty = no limit',
          visibleWhen: when,
        },
        {
          key: 'wealthSpendRealFloor', label: 'Wealth Spend Real Floor',
          type: 'Number', group: 'Spending', mc: false, opt: true,
          defaultValue: null,
          description: 'Monthly spending never set below this, in today\'s money in the expense currency; empty = none',
          visibleWhen: when,
        },
      ];
    },
  },

  // Generalized from HEALTHCARE by design 86 G8. Healthcare is now a `category`
  // VALUE rather than a strategy, which is the correct relationship between the two:
  // a medical bill and a roof replacement are the same kind of thing to the engine —
  // a dated amount debited from savings — and differ only in what you call them and
  // where the money comes from.
  EXPENSE_EVENTS: {
    reducers: () => [
      new ExpenseEventApplyReducer(),
    ],
    paramSchema: () => [
      {
        key: 'expenseEvents', label: 'One-Off Expense Events',
        type: 'ExpenseEventList', group: 'Spending', mc: false, opt: false,
        defaultValue: [],
        description: 'List of dated one-off expenses: [{ date, amount, currency, category, fundFrom, personId, propertyKey, capitalize }]. '
          + '`currency` defaults to the linked property\'s, else the household expense currency — set it explicitly for a cost that is genuinely denominated in one currency (design 86 §8). '
          + '`fundFrom` is a state key debited DIRECTLY, taking only what is above that account\'s minimumBalance, with any remainder falling through to the residence-appropriate savings account; omit it for the residency default. '
          + 'It is the way to draw an out-of-queue account such as an offset WITHOUT giving that account a drawdownPriority, which would drain it against all spending. '
          + 'An investment account (brokerage, IRA, 401(k), Roth, super) is SOLD rather than debited: its lots are sold into the residence-appropriate savings account (else the other country\'s), realising and taxing any gain as a spending draw would, and the expense is paid from there. '
          + '`propertyKey` + `capitalize` (0-1) add that fraction of the cost to the property\'s capitalizedImprovements, reducing the eventual capital gain the way capitalizeRepairs does.',
        visibleWhen: { param: 'spendingStrategy', includes: 'EXPENSE_EVENTS' },
      },
    ],
  },

  EXPLICIT_BANDS: {
    reducers: (context) => [
      new ExplicitBandsSpendingReducer({
        bands:              context.parameters.spendingExpenseBands ?? DEFAULT_EXPENSE_BANDS,
        discretionaryShare: context.parameters.discretionarySharePct ?? 0.30,
      }),
    ],
    paramSchema: () => [
      {
        key: 'spendingExpenseBands', label: 'Spending Expense Bands',
        type: 'ExpenseBandList', group: 'Spending', mc: false, opt: false,
        defaultValue: DEFAULT_EXPENSE_BANDS,
        description: 'Absolute monthly spend per age band: each band is { startAge, monthlyAmount } in base-year currency; compounded to nominal by the residence price level at band transitions. The lever for "optimal monthly expense amount per age band" (design 38 §6.1).',
        visibleWhen: { param: 'spendingStrategy', includes: 'EXPLICIT_BANDS' },
      },
    ],
  },

  AGE_BANDED: {
    reducers: (context) => [
      new AgeBandedSpendingReducer({
        bands: _ageBands(context),
        slice: context.parameters.ageBandSpendingSlice ?? 'discretionary',
      }),
    ],
    paramSchema: () => [
      {
        key: 'spendingAgeBands', label: 'Spending Age Bands',
        type: 'AgeBandList', group: 'Spending', mc: false, opt: false,
        defaultValue: DEFAULT_AGE_BANDS,
        description: 'Age-band table for the retirement spending smile: each band is { startAge, multiplier, annualRealDrift }; multiplier is the relative step entering the band, annualRealDrift the within-band real glide',
        visibleWhen: { param: 'spendingStrategy', includes: 'AGE_BANDED' },
      },
      {
        key: 'ageBandSpendingSlice', label: 'Age-Band Spending Slice',
        type: 'Enum', group: 'Spending', mc: false, opt: true,
        options: ['discretionary', 'both'],
        defaultValue: 'discretionary',
        description: "Which expense slice the age factor bends: 'discretionary' (default) or 'both'",
        visibleWhen: { param: 'spendingStrategy', includes: 'AGE_BANDED' },
      },
      {
        key: 'ageBandDeclineRate', label: 'Age-Band Decline Rate',
        type: 'Number', group: 'Spending', mc: true, opt: true,
        defaultValue: null,
        description: 'Convenience: a single real %/yr decline anchored at the primary person\'s retirement age. When set, overrides Spending Age Bands with a synthesized one-band glide (e.g. -0.01 = Blanchett\'s ~1%/yr smile)',
        visibleWhen: { param: 'spendingStrategy', includes: 'AGE_BANDED' },
      },
    ],
  },

};

/*
 * Copyright (c) 2026 Terry Packer.
 *
 * Licensed under the Apache License, Version 2.0 (the "License");
 * you may not use this file except in compliance with the License.
 * You may obtain a copy of the License at
 *
 *     http://www.apache.org/licenses/LICENSE-2.0
 */

import { declaresPficMtm, PFIC_MTM_INCLUSION } from '../../finance/tax/us/pfic-mtm.js';
import { StateTaxService } from '../../finance/state-tax-service.js';
import {
  StateTaxSettleHandler, StateTaxSettleApplyReducer, StateTaxPaymentDebitReducer,
  StateTaxRefundCreditReducer,
} from '../../finance/tax/state/state-tax-settle-classes.js';
import { StateIncomeClassificationReducer } from '../../finance/tax/state/state-income-classification.js';
import { ChangeStateResidencyHandler }
  from '../../finance/handlers/change-state-residency-handler.js';
import { ChangeStateResidencyApplyReducer }
  from '../../finance/reducers/change-state-residency-apply-reducer.js';
import { US_STATE_CODES } from '../../finance/tax/state/us-states.js';
import { OneOffEvent } from '../../simulation-framework/events/one-off-event.js';
import { ValueType } from '../../simulation-framework/type-registry.js';
import { assertOnAnchor, saleDateToUtc } from '../year-date-migration.js';
import { resolveResidencyMoves } from '../../finance/residency-moves.js';
import {
  STATE_YEAR_YTD_FIELDS, STATE_YEAR_BUCKET, STATE_BUSINESS_NET, STATE_YEAR_BUSINESS_NET,
} from '../../finance/tax/state/state-part-year.js';
import { stateIncomeToDatePatches } from '../../finance/tax/income-to-date.js';
import { priorStateReturnRows } from '../../finance/tax/state/state-nol.js';
import { StateTaxSettleService } from '../../finance/tax/state/state-tax-settle-service.js';

/**
 * US_STATE_TAX toolset — declarative shell around StateTaxService (design 34).
 *
 * Capabilities: state-taxation
 * Depends on: US_TAX (needs the US calendar-year periods + the income *_TAX
 *             events the state classification reduces).
 *
 * State ownership:
 *   Initializes: stateOrdinaryIncomeYTD, statePensionIncomeYTD, stateSsIncomeYTD,
 *                stateCapitalGainsYTD; and, in a plan with a residency move and a
 *                state, stateMoveYears and (in a move year) the whole-year twins
 *                stateYear*YTD (design 145)
 *   Reads: currentPeriods.US (from US_TAX), people[*].residencyState (the active
 *          state is the primary person's — set by the scenario's residencyState param)
 *
 * The residency state itself is a Person field, owned by the scenario (like
 * `residency`/`birthDate`), not by this toolset.
 *
 * State move (design 34 §9, Phase 3): when `stateMoveDate` is set, schedules a
 * CHANGE_STATE_RESIDENCY one-off on that day that flips every person's residencyState
 * to `stateMoveDestination`. On 1 January the destination taxes the whole calendar year;
 * on any other day the old state's part closes at the move and each state files a
 * part-year return (design 145 phase 2).
 */
export const US_STATE_TAX = {
  id: 'US_STATE_TAX',
  capabilities: ['state-taxation'],
  dependencies: ['US_TAX'],

  types: {
    handlers: [StateTaxSettleHandler, ChangeStateResidencyHandler],
    reducers: [
      StateTaxSettleApplyReducer, StateTaxPaymentDebitReducer, StateTaxRefundCreditReducer,
      StateIncomeClassificationReducer, ChangeStateResidencyApplyReducer,
    ],
    actions: [
      { type: 'STATE_TAX_SETTLE_APPLY', family: 'TAX_SETTLE_APPLY', cc: 'US',
        fields: { tax: ValueType.number(), taxDetail: ValueType.any(), fxRate: ValueType.number() } },
      { type: 'STATE_TAX_PAYMENT_DEBIT', family: 'TAX_PAYMENT_DEBIT', cc: 'US',
        // `escalated` — see AU_TAX_PAYMENT_DEBIT: the cross-border re-issue of the
        // unfunded part of this same bill. Declared so "US State Tax by Year" and
        // "Tax Paid by Year" can exclude it rather than double-count.
        fields: { amount: ValueType.currency('USD'), escalated: ValueType.boolean() } },
      // Design 134 step 4f: a refundable state credit above the year's tax. A credit, so in
      // no debit family (see US_TAX_REFUND_CREDIT). `carryback` (#795): the refund of past
      // years' state tax when a Nebraska NOL is carried back.
      { type: 'STATE_TAX_REFUND_CREDIT', cc: 'US',
        fields: { amount: ValueType.currency('USD'), carryback: ValueType.boolean() } },
      { type: 'CHANGE_STATE_RESIDENCY_APPLY', cc: 'US',
        fields: { destination: ValueType.text() } },
    ],
  },

  paramSchema() {
    return [
      {
        // Any day since design 145 phase 2 (it was pinned to 1 Jan by design 117 D5).
        key: 'stateMoveDate', label: 'State Move Date',
        type: 'Date', group: 'US Tax', mc: true, opt: true,
        defaultValue: undefined,
        description: 'The day residency moves to the destination state. A move on 1 January '
          + 'leaves the destination taxing the whole year; on any other day each state files a '
          + 'part-year return for its own months (design 145). Leave unset for no state move.',
      },
      {
        key: 'stateMoveDestination', label: 'State Move Destination',
        type: 'Enum', options: [...US_STATE_CODES], group: 'US Tax', mc: false, opt: true,
        defaultValue: null,
        description: 'Destination US state for the Jan-1 state move (design 34 §9).',
      },
      {
        // Its own series, not the federal one: states file on the US calendar year but
        // index on their own legislatures' schedules — and NEITHER modeled state
        // indexes at all. Hawaii's Act 46 schedule and Nebraska's LB 754 glide are
        // fixed nominal figures that stop, so 0 (track CPI) is a projection this model
        // chooses, not law. Set it negative to model the real statutory outcome, where
        // bracket creep raises the effective rate every year with no policy change.
        // `opt: false` — see usFederalBracketIndexSpread.
        key: 'usStateBracketIndexSpread', label: 'US State Bracket Indexation Spread',
        type: 'Number', group: 'US Tax', mc: true, opt: false,
        defaultValue: 0,
        description: 'Annual rate at which US STATE tax brackets and standard deductions are '
          + 'projected to rise past each state\'s last published table, expressed as a spread '
          + 'ADDED TO inflation (0 = track CPI, -0.03 against 3% inflation = frozen brackets, '
          + 'which is what HI and NE law actually says). Published years are always used as '
          + 'legislated.',
      },
    ];
  },

  state(context) {
    return {
      ..._getStateContributions(context).statePatches,
      ..._partYearPatches(context),
      ..._priorReturnPatches(context),
      ..._incomeToDatePatches(context),
      // The US_STATE bracket-index series — see InflationAdjustReducer. Shallow-merged
      // with US_TAX's US entry and AU_TAX's AU entry by the compiler.
      bracketIndexSpreads:     { US_STATE: context.parameters.usStateBracketIndexSpread ?? 0 },
      bracketIndexAccumulator: { US_STATE: 1.0 },
    };
  },

  schedules(context) {
    const events    = [..._getStateContributions(context).events];
    const moveEvent = _buildStateMoveEvent(context.parameters);
    if (moveEvent) events.push(moveEvent);
    return events;
  },

  handlers(context) {
    const handlers = [..._getStateContributions(context).handlers];
    if (context.parameters.stateMoveDate) {
      const moveEvent = context.schedulesById['CHANGE_STATE_RESIDENCY'];
      const moveHandler = new ChangeStateResidencyHandler();
      if (moveEvent) moveHandler.handledEvents.push(moveEvent);
      handlers.push(moveHandler);
    }
    return handlers;
  },

  reducers(context) {
    return [
      ..._getStateContributions(context).reducers,
      new ChangeStateResidencyApplyReducer(),
      // Design 150 — the §1296 mark reaches a conforming state's income, only in a plan
      // that declares a PFIC_MTM security, so no other plan's graph changes.
      ...(declaresPficMtm(context.securities) ? [new StateIncomeClassificationReducer(PFIC_MTM_INCLUSION)] : []),
    ];
  },
};

/**
 * Design 145 D1 — the whole-year column, kept only when the plan moves country AND names a
 * US state somewhere, so a plan with no move, or no state to be part-year resident in, carries
 * no new field and runs no new code. `stateMoveYears` lists the calendar years with a move;
 * the column itself exists only during those years, and its presence is what the
 * classification reducers and the residency-change reducers test.
 */
/**
 * #860 — the state returns of the years before the run, from `usPriorReturns`' state
 * columns, so a state NOL in the run's first two years is carried back into them as the
 * federal one is. Only a plan with business-income rows can make an NOL (the plans that keep
 * `usReturnHistory`), and only a state that follows the federal NOL keeps a history, so no
 * other plan gains the key. The filing table is the one the federal rows use.
 */
function _priorReturnPatches(context) {
  if (!(context?.businessIncome?.length > 0) || !(context.usPriorReturns?.length > 0)) return {};
  const p = context.parameters ?? {};
  const single = p.usFilingSingle !== undefined ? Boolean(p.usFilingSingle) : (context.people?.length ?? 1) <= 1;
  const rows = priorStateReturnRows(context.usPriorReturns, { single, rates: new StateTaxSettleService() });
  return Object.keys(rows).length ? { stateReturnHistory: rows } : {};
}

/**
 * Issue #891 — the state return's income and tax paid before the run began, for a household that
 * is US-resident in a state on day one. The whole-year columns of a move year (design 145) take
 * the same amounts, since they hold the calendar year's.
 */
function _incomeToDatePatches(context) {
  if (!(context.usIncomeToDate?.length > 0)) return {};
  const p = context.parameters ?? {};
  const primary = (context.people ?? [])[0];
  const residency = p.startingResidency ?? primary?.residency ?? 'US';
  const inState = residency === 'US' && !!(p.residencyState || primary?.residencyState);
  const all = stateIncomeToDatePatches(context.usIncomeToDate);
  const out = inState ? { ...all } : {};
  if (_partYearPatches(context)[STATE_YEAR_YTD_FIELDS[0]] === 0) {
    for (const [bucket, year] of Object.entries(STATE_YEAR_BUCKET)) out[year] = all[bucket];
  }
  return out;
}

function _partYearPatches(context) {
  const p = context.parameters ?? {};
  // Country moves only schedule with the cross-border toolset; a state move schedules here.
  const moves = context.toolsetIds?.includes('US_AU_CROSS_BORDER')
    ? resolveResidencyMoves(context.residencyMoves, p) : [];
  const stateMoveDay = assertOnAnchor('stateMoveDate', p.stateMoveDate);
  const moveDays = [...moves.map(m => m.date), ...(stateMoveDay ? [stateMoveDay] : [])];
  if (moveDays.length === 0) return {};
  const namesState = !!(p.residencyState || p.stateMoveDestination
    || moves.some(m => m.usState)
    || (context.people ?? []).some(person => person?.residencyState));
  if (!namesState) return {};
  // Only a calendar year with a move needs the column: the settle before each one opens it
  // and every other settle drops it, so the years between moves run the untracked path.
  // A 1 January state move counts too; it closes nothing, and the year's one return is
  // the full-year return it always was.
  const stateMoveYears = [...new Set(moveDays.map(d => Number(d.slice(0, 4))))].sort((a, b) => a - b);
  const out = { stateMoveYears };
  if (stateMoveYears.includes(new Date(context.startDate).getUTCFullYear())) {
    for (const f of STATE_YEAR_YTD_FIELDS) out[f] = 0;
    // #861 — the business net per part, in a plan that can make a §461(l) excess.
    if (context.businessIncome?.length > 0) {
      out[STATE_BUSINESS_NET] = 0;
      out[STATE_YEAR_BUSINESS_NET] = 0;
    }
  }
  return out;
}

function _getStateContributions(context) {
  if (context._usStateTaxCapture) return context._usStateTaxCapture;
  context._usStateTaxCapture = new StateTaxService().getContributions(
    context.accountService, context.stateRegistry,
  );
  return context._usStateTaxCapture;
}

/**
 * Build the CHANGE_STATE_RESIDENCY one-off event for a state move, or null
 * when no `stateMoveDate` is configured. Mirrors how US_AU_CROSS_BORDER builds
 * CHANGE_RESIDENCY from `moveDate`.
 */
function _buildStateMoveEvent(parameters) {
  const day = assertOnAnchor('stateMoveDate', parameters.stateMoveDate);
  if (!day) return null;
  const destination = parameters.stateMoveDestination || null;
  return new OneOffEvent({
    name:    'Change State Residency',
    type:    'CHANGE_STATE_RESIDENCY',
    date:    saleDateToUtc(day),   // any day: off 1 Jan, each state taxes its part (design 145)
    data:    { destination },
    enabled: true,
    color:   '#FF8A65',
  });
}

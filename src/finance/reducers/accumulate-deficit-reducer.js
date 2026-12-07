/*
 * Copyright (c) 2026 Terry Packer.
 *
 * Licensed under the Apache License, Version 2.0 (the "License");
 * you may not use this file except in compliance with the License.
 * You may obtain a copy of the License at
 *
 *     http://www.apache.org/licenses/LICENSE-2.0
 */

import { Reducer, PRIORITY } from '../../simulation-framework/reducers.js';
import { isExcusedShortfall } from '../spending/terminal-shortfall.js';

/**
 * Handles ACCUMULATE_DEFICIT actions emitted by OutOfFundsHandler.
 *
 * Increments state.cumulativeDeficit by the deficit amount and increments
 * state.deficitMonths by 1, building a running total of how much money
 * was missing and for how many months.  These fields power Monte Carlo
 * failure-severity reporting via ScenarioRunner.summarize().
 */
export class AccumulateDeficitReducer extends Reducer {
  static description = 'Accumulates cumulativeDeficit and deficitMonths in state on each out-of-funds occurrence.';
  static type        = 'AccumulateDeficitReducer';
  static actionType  = 'ACCUMULATE_DEFICIT';

  constructor() {
    super('Accumulate Deficit', PRIORITY.PRE_PROCESS);
    this.reducedActionTypes = ['ACCUMULATE_DEFICIT'];
  }

  reduce(state, action, date) {
    // #819: the excused part is ALSO in cumulativeDeficit (a fact); `excusedDeficit` lets the
    // solvency test leave it out. Written only when something is excused, so a plan that
    // never excuses anything carries no new field.
    const excused = isExcusedShortfall(state, date) ? (action.amount ?? 0) : 0;
    return this.newState({
      ...state,
      cumulativeDeficit: (state.cumulativeDeficit ?? 0) + (action.amount ?? 0),
      deficitMonths:     (state.deficitMonths     ?? 0) + 1,
      ...(excused > 0 ? { excusedDeficit: (state.excusedDeficit ?? 0) + excused } : {}),
    });
  }
}

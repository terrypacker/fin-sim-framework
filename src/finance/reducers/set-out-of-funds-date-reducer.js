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
 * Handles SET_OUT_OF_FUNDS_DATE actions.
 *
 * Stamps `state.outOfFundsDate` with the date from the action.  Because
 * OutOfFundsHandler only emits this action when `state.outOfFundsDate` is
 * falsy, this reducer effectively records the first occurrence only.
 *
 * Runs at PRIORITY.PRE_PROCESS so the date is visible to any later reducers
 * in the same event cycle.
 *
 * `scenarioFailed` follows unless the shortfall is excused (#819, terminal-shortfall.js): an
 * AMORTIZED plan's first shortfall in its last full year is the rule reaching its target.
 * The date is stamped either way — it is a fact, and it is the first occurrence, so any
 * later shortfall is later still and excused too.
 */
export class SetOutOfFundsDateReducer extends Reducer {
  static description = 'Stamps outOfFundsDate in state on the first out-of-funds occurrence.';
  static type        = 'SetOutOfFundsDateReducer';
  static actionType  = 'SET_OUT_OF_FUNDS_DATE';

  constructor() {
    super('Set Out of Funds Date', PRIORITY.PRE_PROCESS);
    this.reducedActionTypes = ['SET_OUT_OF_FUNDS_DATE'];
  }

  reduce(state, action) {
    return this.newState({
      ...state,
      outOfFundsDate: action.date,
      scenarioFailed: !isExcusedShortfall(state, action.date),
    });
  }
}

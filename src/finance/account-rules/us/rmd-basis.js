/*
 * Copyright (c) 2026 Terry Packer.
 *
 * Licensed under the Apache License, Version 2.0 (the "License");
 * you may not use this file except in compliance with the License.
 * You may obtain a copy of the License at
 *
 *     http://www.apache.org/licenses/LICENSE-2.0
 */

import { Reducer, PRIORITY } from '../../../simulation-framework/reducers.js';

/**
 * The prior-December-31 balance an RMD is figured on (issue #304).
 *
 * Treas. Reg. §1.401(a)(9)-5(b)(1): a year's required minimum distribution is the account
 * balance as of the last valuation date of the PRIOR calendar year, divided by the
 * distribution period for the owner's age in the distribution year; (a)(1) caps it at the
 * whole balance on the day it is paid
 * (docs/us-tax/CFR-26-1.401(a)(9)-5-Required-Minimum-Distributions-DC-Plans.txt). The annual RMD
 * handlers fire at year-end, so the balance they see is THIS year's close, a year of
 * growth too late. Each firing from the year before RMD age onward therefore stamps the
 * balance it leaves behind on the account as `rmdBasis: { year, balance }`, and the next
 * year's firing divides that.
 *
 * The stamp is the balance as the RMD event sees it on Dec 31, less that year's RMD.
 * Anything else the engine books into the account later on the same Dec 31 is missed.
 *
 * With no stamp for the prior year (the plan's first year, or a plan that starts
 * after RMD age), the current balance stands in: the pre-#304 behaviour.
 */
export function rmdBasisBalance(account, year) {
  const basis = account?.rmdBasis;
  return basis && basis.year === year - 1 ? basis.balance : account.balance;
}

/** The action that stamps `rmdBasis` on one account. */
export function rmdBasisAction(stateKey, year, balance) {
  return { type: 'RMD_BASIS_RECORD', stateKey, year, balance: Math.round(balance * 100) / 100 };
}

/**
 * Stamps `state[stateKey].rmdBasis = { year, balance }`: the year-end balance next year's
 * RMD is figured on. Shared by the IRA and 401(k) annual RMD handlers.
 */
export class RmdBasisRecordReducer extends Reducer {
  static description = 'Stamps the year-end balance that next year\'s required minimum distribution is figured on.';
  static type        = 'RmdBasisRecordReducer';
  static actionType  = 'RMD_BASIS_RECORD';

  constructor() {
    super('RMD Basis Record', PRIORITY.CASH_FLOW);
    this.reducedActionTypes = ['RMD_BASIS_RECORD'];
  }

  reduce(state, action) {
    const { stateKey, year, balance } = action;
    const account = state[stateKey];
    if (!account) return this.newState(state);
    return this.newState({ ...state, [stateKey]: { ...account, rmdBasis: { year, balance } } });
  }
}

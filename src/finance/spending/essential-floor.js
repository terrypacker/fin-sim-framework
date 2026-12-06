/*
 * Copyright (c) 2026 Terry Packer.
 *
 * Licensed under the Apache License, Version 2.0 (the "License");
 * you may not use this file except in compliance with the License.
 * You may obtain a copy of the License at
 *
 *     http://www.apache.org/licenses/LICENSE-2.0
 */

import { convertExpenseToAccount, rebaseAtAnchor } from '../fx/expense-fx.js';
import { realBaseYearUsd } from '../reducers/accumulate-consumption-reducer.js';
import { residencePriceLevel, livingExpenseDeflator } from './expense-price-level.js';

/**
 * The essential floor at this instant, in the same unit as `cumulativeConsumption`: real
 * base-year USD per month (design 140 §3, §5).
 *
 * `state.expenses.essential` is the essential slice of the household's monthly expense line,
 * in the line's own denomination (`monthlyExpensesCurrency`). It is already inflated, and it is
 * already trimmed for a survivor by the mortality handler. To compare it with what was spent,
 * it goes through the same steps as the living debit:
 * 1. `MonthlyExpensesHandler` re-bases a RESIDENCE line at the anchor, then converts it into
 *    the residence account's currency.
 * 2. `AccumulateConsumptionReducer` restates the debit in base-year USD at the residence price
 *    level.
 *
 * Every step is the handler's and the reducer's own exported function, so the floor cannot
 * drift onto another axis. A test pins it to a real month's living debit.
 *
 * It reads state only, so a sampler that calls it cannot change a run.
 *
 * @param {object} state
 * @param {object} [opts]
 * @param {string} [opts.expensesCurrency='RESIDENCE']  the scenario's `monthlyExpensesCurrency`
 * @param {string} [opts.baseCurrency='USD']
 * @param {?string} [opts.primaryPersonKey]
 * @returns {number|null}  null when the state has no expense split
 */
export function essentialRealMonthly(state, { expensesCurrency = 'RESIDENCE', baseCurrency = 'USD', primaryPersonKey = null } = {}) {
  const native = state?.expenses?.essential;
  if (typeof native !== 'number' || !Number.isFinite(native)) return null;
  const personKey = primaryPersonKey ?? Object.keys(state.people ?? {})[0];
  const residenceCurrency = state.people?.[personKey]?.residency === 'AU' ? 'AUD' : 'USD';
  const expenseCurrency = expensesCurrency === 'RESIDENCE' ? residenceCurrency : expensesCurrency;
  const expenseAmount = expensesCurrency === 'RESIDENCE'
    ? rebaseAtAnchor(native, baseCurrency, residenceCurrency, state)
    : native;
  // The handler debits the residence country's transaction account.
  const debit = convertExpenseToAccount(expenseAmount, expenseCurrency, { currency: residenceCurrency }, state);
  // The SAME deflator pair the living debit is stamped with, so the floor cannot drift onto
  // another axis (see livingExpenseDeflator for why RESIDENCE mode differs).
  if (expensesCurrency === 'RESIDENCE') {
    const { priceLevel, fxRate } = livingExpenseDeflator(state, personKey);
    return realBaseYearUsd(debit, residenceCurrency, priceLevel, state, fxRate);
  }
  return realBaseYearUsd(debit, residenceCurrency, residencePriceLevel(state, personKey), state);
}

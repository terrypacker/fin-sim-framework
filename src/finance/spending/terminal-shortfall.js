/*
 * Copyright (c) 2026 Terry Packer.
 *
 * Licensed under the Apache License, Version 2.0 (the "License");
 * you may not use this file except in compliance with the License.
 * You may obtain a copy of the License at
 *
 *     http://www.apache.org/licenses/LICENSE-2.0
 */

/**
 * terminal-shortfall.js — #819: when running short is not a failure.
 *
 * The AMORTIZED rule aims the liquid book at zero at the horizon, and never spends below the
 * essential slice while money lasts. So a shortfall in the plan's last year is the rule
 * landing on its target, not a plan that failed: about nine in ten AMORTIZED "failures" were
 * a single short month at the very end, with the house still owned.
 *
 * Under AMORTIZED (and only it — a GUARDRAIL or REGIME_AWARE plan that runs out in its last
 * year has still run out), a shortfall on or after 1 January of the plan's last full year is
 * EXCUSED: `outOfFundsDate`, `cumulativeDeficit` and `deficitMonths` still record it, as
 * facts, but it does not set `scenarioFailed`, and the excused part of the deficit is kept in
 * `excusedDeficit` so the optimizer's and MPC's solvency test (`windowedDeficit`) leaves it
 * out. The cut is the one design 140's "Short Before Final Year" badge uses, from the same
 * function, so the success rate and the badge cannot disagree.
 */

/** The plan's last FULL calendar year: the year before simEnd's. Null without a date. */
export function lastFullYear(simEnd) {
  if (simEnd == null) return null;
  const d = new Date(simEnd);
  return Number.isNaN(d.getTime()) ? null : d.getUTCFullYear() - 1;
}

/** 1 January (UTC) of the last full year, in ms. Null without a date. */
export function finalYearStartMs(simEnd) {
  const y = lastFullYear(simEnd);
  return y == null ? null : Date.UTC(y, 0, 1);
}

/** True when the plan's spending strategies include AMORTIZED (a list, or one name). */
export function usesAmortized(spendingStrategy) {
  return Array.isArray(spendingStrategy)
    ? spendingStrategy.includes('AMORTIZED')
    : spendingStrategy === 'AMORTIZED';
}

/**
 * The `failureExcusedFrom` state seed: the ISO date from which a shortfall is excused, or
 * null when none is (not AMORTIZED, or no end date).
 */
export function failureExcusedFrom(parameters, simEnd) {
  if (!usesAmortized(parameters?.spendingStrategy)) return null;
  const ms = finalYearStartMs(simEnd);
  return ms == null ? null : new Date(ms).toISOString();
}

/** True when a shortfall on `date` is excused under `state.failureExcusedFrom`. */
export function isExcusedShortfall(state, date) {
  const from = state?.failureExcusedFrom;
  if (!from || date == null) return false;
  return new Date(date).getTime() >= new Date(from).getTime();
}

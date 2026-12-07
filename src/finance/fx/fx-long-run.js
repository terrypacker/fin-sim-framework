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
 * fx-long-run.js — USD/AUD starts at today's rate and settles at a long-run rate (design 141
 * §7, phase 4; the owner's decisions of 7 Dec 2026).
 *
 * `exchangeRateUsdToAud` stays TODAY's rate S. It is the rate the plan starts at and the
 * base-year unit every real conversion uses (expense rebasing on a move, consumption and
 * utility, guardrails, taxes paid), so a household's budget is set at the rate it budgets at.
 * `fxLongRunRateUsdAud` is L, the rate the pair settles at, in the plan's base-year prices.
 * The rate's expected path is
 *
 *   rate(t) = S · PPP(t) · exp(ln(L/S) · (1 − e^(−k·t)))          t = years since the start
 *
 * where PPP(t) is design 122's AU/US price ratio and k is `fxReversionSpeed`, the FX process's
 * own pull-back speed. An Ornstein-Uhlenbeck walk started at x₀ = ln(S/L) is x₀·e^(−kt) plus
 * the same mean-0 walk started at 0, so this deterministic shift and the stochastic
 * deviation simply add in log space: the walk, its equity correlation and the regime FX legs
 * are untouched. The shift applies under every process model, NONE included, which is how a
 * deterministic run goes.
 *
 * L is backed out of the forecasters under this same path (SOURCES.md, "USD/AUD"), so the
 * model's own PPP drift is already allowed for and is not counted twice.
 *
 * A plan whose long run is null (or equal to its start) has no `fxLongRun` state, and its rate
 * is byte-identical to before phase 4.
 */

/** Today's USD/AUD: AUD/USD 0.6578 on 7 Dec 2026 (RBA F11.1). The default start everywhere. */
export const DEFAULT_USD_AUD_RATE = 1.52;

/**
 * The long-run USD/AUD in base-year (2027) prices: the mean of J.P. Morgan 1.33 and
 * BlackRock 1.43, each backed out under the model's own decay and PPP drift (SOURCES.md).
 */
export const DEFAULT_FX_LONG_RUN_USD_AUD = 1.38;

/**
 * The two sourced views the default is backed out of (docs/market-returns/SOURCES.md, "USD/AUD").
 * Each is a nominal USD/AUD the forecaster expects `years` after a 1 Jan 2027 start.
 *
 *  - J.P. Morgan 2026 LTCMA, Exhibit 4B: AUD terminal spot 0.70 US cents "10–15 years out",
 *    as of 30 Sep 2025, so 1/0.70 at the horizon's middle, 31 Mar 2038.
 *  - BlackRock CMA, August 2026 ("Starting point", data as of 30 Jun 2026): US large cap
 *    (MSCI USA) at 30 years is 8.7364% in AUD and 8.4352% in USD, so USD/AUD drifts
 *    1.087364 / 1.084352 a year from the 30 Jun 2026 spot, A$1 = US$0.6869 (RBA F11.1).
 */
export const FX_LONG_RUN_SOURCES = Object.freeze([
  Object.freeze({ source: 'J.P. Morgan', target: 1 / 0.70, years: 11.25 }),
  Object.freeze({ source: 'BlackRock',   target: (1 / 0.6869) * Math.pow(1.0873637014152328 / 1.0843517967743092, 30), years: 29.5 }),
]);

/**
 * The long run L whose expected path meets a forecaster's nominal `target` after `years`:
 * target = L · ppp · (S/L)^(e^(−k·years)), so L = (target / (ppp · S^w))^(1/(1 − w)), w = e^(−k·years).
 * `ppp` is the model's own AU/US price ratio at that horizon, so the parity drift the model
 * adds is not counted a second time.
 */
export function backOutFxLongRun({ target, years, start, ppp, speed = DEFAULT_SPEED }) {
  const w = Math.exp(-speed * years);
  return Math.pow(target / (ppp * Math.pow(start, w)), 1 / (1 - w));
}

/** The FX process's default reversion speed (FxService's DEFAULT_FX_REVERSION). */
const DEFAULT_SPEED = 0.114;

const YEAR_MS = 365.25 * 24 * 3600 * 1000;

/** The long-run param: an explicit null means no long run, so the key-present check matters. */
export function fxLongRunOf(p = {}) {
  return 'fxLongRunRateUsdAud' in (p ?? {}) ? p.fxLongRunRateUsdAud : DEFAULT_FX_LONG_RUN_USD_AUD;
}

/**
 * The plan's long-run shift, or null when there is none.
 *
 * @param {object} p           - scenario parameters
 * @param {object} baseRates   - the seeded `baseExchangeRates` (the start, per pair)
 * @param {Date|number|null} start - the plan's start date
 * @returns {{ startMs: number, speed: number, gap: object }|null}
 */
export function fxLongRunPlan(p, baseRates, start) {
  const L = fxLongRunOf(p);
  const S = baseRates?.USD_AUD;
  if (start == null || L == null || S == null || L === S) return null;
  if (!(L > 0)) throw new Error(`fxLongRunRateUsdAud must be a positive rate, got ${L}.`);
  return {
    startMs: new Date(start).getTime(),
    speed:   p?.fxReversionSpeed ?? DEFAULT_SPEED,
    gap:     { USD_AUD: Math.log(L / S) },
  };
}

/**
 * Each pair's log shift at `atMs`: ln(L/S)·(1 − e^(−k·t)), 0 at the start.
 *
 * @param {object} plan  fxLongRunPlan's result
 * @param {number} atMs
 * @returns {object} pair → log shift
 */
export function fxLongRunShiftAt(plan, atMs) {
  const t = Math.max(0, (atMs - plan.startMs) / YEAR_MS);
  const f = 1 - Math.exp(-plan.speed * t);
  const out = {};
  for (const [pair, g] of Object.entries(plan.gap)) out[pair] = g * f;
  return out;
}

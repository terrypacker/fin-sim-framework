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
 * The inflation ledger — the regime inflation rate actually in force over each period.
 *
 * **The defect it closes.** `InflationAdjustReducer` compounds the price accumulators once a
 * period, at the period ADVANCE, for the period that just ended. It used to read the rate in
 * force at that instant. `RegimeApplyReducer` runs first in the same tick (PRE_PROCESS + 1
 * against + 2) and drops any regime leg whose life ends on that date. So a regime ending on
 * an advance date had its whole last year credited at the post-regime rate:
 * `STAGFLATION_1970S_LITE` landed on 1 Jan 2027 credited 2036 at the 3 % base instead of
 * 8 % US / 11.6 % AU. Expenses, wages, Social Security and the price indices ended
 * permanently 5–8 % low, and moving the same shock one day later moved a plan's
 * out-of-funds date by eleven years. A regime that started or faded mid-year was credited
 * whatever its factor happened to be on the advance date.
 *
 * **What it records.** The REGIME component of each country's inflation rate: base plus
 * every active regime's scaled adjustment, which is what `RegimeApplyReducer` writes before
 * `InflationPathReducer` folds the stochastic deviation on top. It is integrated over time,
 * once per advance window (`US`: the calendar-year advance; `AU`: the financial-year one).
 * At an advance the window's time-weighted mean replaces the regime component, and the
 * stochastic deviation in force is added back unchanged. That leaves the stochastic path's
 * own timing convention exactly as it was (design 103), and fixes only the regime part.
 *
 * **Byte-identical where nothing was wrong.** The ledger exists only once a regime has. A
 * window whose regime rate never changed credits the current effective rate exactly as
 * before, not a re-derived mean that could differ in the last bit.
 *
 * **The random path has its own ledger** (design 154 D1, #901), `state.inflationPathLedger`,
 * with the same shape and the same functions. Its rate is the path's deviation, which goes
 * live at the period advance that opens its year. Read at that instant it is the COMING
 * year's draw, so the step used to credit a year nobody had lived yet. The ledger's mean over
 * the window is the finished year's draw on 1 January, and half of each of two draws on
 * 1 July. It exists only while the path is on.
 */

import { startingInflationAt } from './starting-rates.js';

/** The advance windows: one per period-advance country. */
export const INFLATION_LEDGER_WINDOWS = Object.freeze(['US', 'AU']);

/**
 * Design 154 D2 — where each country's FIRST price window opens, for a run that starts
 * part-way through one: `{ [country]: runStartMs }`, or null when the run starts on every
 * step date. Seeded by the compiler as `state.priceStepFrom` and cleared by the first step,
 * so a run that starts on the step date never carries it.
 *
 * @param {object|null} currentPeriods  country → the period the run starts in
 * @param {number} startMs              the run's start
 */
export function openingPriceWindows(currentPeriods, startMs) {
  if (!Number.isFinite(startMs)) return null;
  const out = {};
  for (const cc of INFLATION_LEDGER_WINDOWS) {
    const ps = currentPeriods?.[cc]?.startMs;
    if (Number.isFinite(ps) && ps < startMs) out[cc] = startMs;
  }
  return Object.keys(out).length ? out : null;
}

/**
 * The share of a full year that country `w`'s price step at `nowMs` credits: 1 except for the
 * first step after a mid-window start (design 154 D2).
 */
export function priceStepShare(state, w, nowMs) {
  const from = state?.priceStepFrom?.[w];
  if (!Number.isFinite(from) || !Number.isFinite(nowMs)) return 1;
  return Math.min(1, Math.max(0, calendarYears(from, nowMs)));
}

/**
 * Years between two instants, counted in calendar months (a part month by its days). 1 January
 * to 1 July is then exactly half a year, leap year or not, so two countries that step on
 * different dates have credited the same time whenever they are brought to the same date.
 */
export function calendarYears(fromMs, toMs) {
  const at = (ms) => {
    const d = new Date(ms), y = d.getUTCFullYear(), m = d.getUTCMonth();
    const m0 = Date.UTC(y, m, 1);
    return y * 12 + m + (ms - m0) / (Date.UTC(y, m + 1, 1) - m0);
  };
  return (at(toMs) - at(fromMs)) / 12;
}

/**
 * Country `cc`'s price level at `nowMs`: its index at the last step, carried on from there at
 * the rate in force since. Two countries' indices step six months apart, so a ratio of them
 * means something only at one date (design 154; the exchange rate's PPP drift). Null without
 * an index.
 */
export function priceLevelAt(state, cc, nowMs) {
  const level = state?.inflationAccumulator?.[cc];
  if (!(level > 0)) return null;
  const from = state?.priceStepFrom?.[cc] ?? state?.currentPeriods?.[cc]?.startMs;
  if (!Number.isFinite(from) || !(nowMs > from)) return level;
  const eff  = state.effectiveInflationRates?.[cc] ?? state.inflationRates?.[cc] ?? 0;
  const rate = creditedInflationRate(state, cc, cc, nowMs, eff);
  return level * (1 + rate) ** calendarYears(from, nowMs);
}

function freshWindow(startMs, rates) {
  return { startMs, sum: {}, rate0: { ...rates }, varied: {} };
}

/**
 * A ledger opened mid-period. Everything before `nowMs` in each window ran at `prevRates`
 * (the regime component before the first regime existed: the base rates), so each window is
 * seeded with that rate over [its period start, now].
 *
 * @param {object} state
 * @param {number} nowMs
 * @param {object} prevRates  country → rate in force up to now
 */
export function openInflationLedger(state, nowMs, prevRates) {
  const windows = {};
  for (const w of INFLATION_LEDGER_WINDOWS) {
    const ps = state?.currentPeriods?.[w]?.startMs;
    // Not before the run began (design 154 D2): the mean is over time that happened.
    const from = Math.max(ps, state?.priceStepFrom?.[w] ?? -Infinity);
    const startMs = Number.isFinite(from) && from <= nowMs ? from : nowMs;
    const win = freshWindow(startMs, prevRates);
    for (const [cc, r] of Object.entries(prevRates)) win.sum[cc] = r * (nowMs - startMs);
    windows[w] = win;
  }
  return { atMs: nowMs, rates: { ...prevRates }, windows };
}

/**
 * Integrate the rates in force since the last accrual up to `nowMs`, in every window.
 * Pure: returns a new ledger.
 */
export function accrueInflationLedger(ledger, nowMs) {
  const dt = nowMs - ledger.atMs;
  if (!(dt > 0)) return ledger;
  const windows = {};
  for (const [w, win] of Object.entries(ledger.windows)) {
    const sum = { ...win.sum };
    const varied = { ...win.varied };
    for (const [cc, r] of Object.entries(ledger.rates)) {
      sum[cc] = (sum[cc] ?? 0) + r * dt;
      if (r !== win.rate0[cc]) varied[cc] = true;
    }
    windows[w] = { ...win, sum, varied };
  }
  return { ...ledger, atMs: nowMs, windows };
}

/**
 * The rate to credit country `cc` with for the period that ends at `nowMs` in window `w`.
 * The ledger must already be accrued to `nowMs` (RegimeApplyReducer does it in the same
 * tick, before the advance compounds).
 *
 * @param {object} state
 * @param {string} w        window (advance country)
 * @param {string} cc       country whose rate is wanted
 * @param {number} nowMs
 * @param {number} effNow   the effective rate in force now (regime + stochastic deviation)
 * @returns {number}
 */
export function creditedInflationRate(state, w, cc, nowMs, effNow) {
  const pathMean = windowMean(state?.inflationPathLedger, w, cc, nowMs);
  if (pathMean != null) {
    // Every part over the same window: the regimes, the starting gap (already its mean over
    // the year just ended, design 154 D3), and the path. Rebuilt from its parts rather than
    // by differencing the effective rate, which the floor may have clamped.
    const regime = windowMean(state.inflationLedger, w, cc, nowMs)
      ?? state.baseInflationRates?.[cc] ?? state.inflationRates?.[cc] ?? 0;
    const gap    = startingInflationAt(state.startingRates, nowMs)[cc] ?? 0;
    return Math.max(state.inflationFloor ?? -Infinity, regime + gap + pathMean);
  }
  const ledger = state?.inflationLedger;
  const win = ledger?.windows?.[w];
  const regimeNow = ledger?.rates?.[cc];
  if (!win || regimeNow == null) return effNow;
  // Unchanged all period, and still the same now: exactly the old behaviour.
  if (!win.varied[cc] && win.rate0[cc] === regimeNow) return effNow;
  const elapsed = nowMs - win.startMs;
  const mean = win.varied[cc] && elapsed > 0
    ? win.sum[cc] / elapsed
    : (win.rate0[cc] ?? regimeNow);
  // Keep the stochastic deviation (effNow − regimeNow) as it is folded today.
  const credited = mean + (effNow - regimeNow);
  return Math.max(state?.inflationFloor ?? -Infinity, credited);
}

/**
 * The time-weighted mean a ledger holds for country `cc` over window `w` up to `nowMs`, or
 * null when it holds none. A rate that never changed is returned as is, not re-derived.
 */
function windowMean(ledger, w, cc, nowMs) {
  const win  = ledger?.windows?.[w];
  const live = ledger?.rates?.[cc];
  if (!win || live == null) return null;
  // Time since the last accrual ran at the live rate.
  const tail    = Math.max(0, nowMs - ledger.atMs);
  const elapsed = nowMs - win.startMs;
  if (!(elapsed > 0)) return live;
  const varied = win.varied[cc] || (tail > 0 && live !== win.rate0[cc]);
  return varied ? ((win.sum[cc] ?? 0) + live * tail) / elapsed : (win.rate0[cc] ?? live);
}

/**
 * The path ledger at the moment the fold puts `dev` in force: the time up to now is credited to
 * the deviation that ran over it, and `dev` runs from here. Opened at the first fold.
 */
export function advancePathLedger(state, dev, nowMs) {
  const ledger = state.inflationPathLedger
    ? accrueInflationLedger(state.inflationPathLedger, nowMs)
    : openInflationLedger(state, nowMs, { ...dev });
  return { ...ledger, rates: { ...dev } };
}

/** The ledger after window `w` has been credited at `nowMs`: that window starts again. */
export function resetInflationLedgerWindow(ledger, w, nowMs) {
  if (!ledger?.windows?.[w]) return ledger;
  return { ...ledger, windows: { ...ledger.windows, [w]: freshWindow(nowMs, ledger.rates) } };
}

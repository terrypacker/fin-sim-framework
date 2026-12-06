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
 */

/** The advance windows: one per period-advance country. */
export const INFLATION_LEDGER_WINDOWS = Object.freeze(['US', 'AU']);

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
    const startMs = Number.isFinite(ps) && ps <= nowMs ? ps : nowMs;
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

/** The ledger after window `w` has been credited at `nowMs`: that window starts again. */
export function resetInflationLedgerWindow(ledger, w, nowMs) {
  if (!ledger?.windows?.[w]) return ledger;
  return { ...ledger, windows: { ...ledger.windows, [w]: freshWindow(nowMs, ledger.rates) } };
}

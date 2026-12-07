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
 * starting-shock-note.js — design 141 §9's note, read at compile time and by the Parameters
 * list. It reads the AUTHORED shock list, so it lives here and not under src/finance, where
 * run-time code may only react to shocks once they are active (evt-shock-arrival ARR-10).
 */

import { MARKET_GROWTH_PARAMS }            from '../finance/economic-regimes/market-returns.js';
import { DEFAULT_EQUITY_NEAR_TERM_YEARS }  from '../finance/economic-regimes/equity-anchor.js';
import { SHOCK_LIBRARY }                   from '../finance/economic-shocks/shock-library.js';
import { isRandomArrival }                 from '../finance/economic-shocks/shock-arrival.js';

/**
 * Design 141 §9 — the note for a plan that both starts equity below its long-run value (an
 * authored long-run return above the near term, or the Valuation basis) and dates an equity shock inside the near term.
 * Both express the same overvaluation, so the plan counts it twice. A note, not a warning:
 * a stress study places an early shock on purpose. Random-arrival entries are not dated, so
 * they are not counted. Null when there is nothing to say.
 *
 * @param {object} p                  - scenario parameters
 * @param {Date|number|string} start  - the plan's start date (null ⇒ no note)
 * @returns {string|null}
 */
export function startingShockNote(p, start) {
  if (start == null || !p) return null;
  const valuation = (p.equityNearTermBasis ?? 'FORECAST') === 'VALUATION';
  // An AUTHORED long-run above the near term: the plan says equity starts low. The library's
  // own term structure (phase 1b) is the forecasters' view, not a starting overvaluation, so
  // it alone draws no note.
  const longRun   = MARKET_GROWTH_PARAMS.some(m => p[m.longRunKey] != null
    && p[m.longRunKey] > (p[m.key] ?? m.defaultValue));
  if (!valuation && !longRun) return null;
  const startMs = new Date(start).getTime();
  const years   = p.equityNearTermYears ?? DEFAULT_EQUITY_NEAR_TERM_YEARS;
  const endMs   = Date.UTC(new Date(start).getUTCFullYear() + years, 0, 1);
  const early = (p.shocks ?? []).filter((e) => {
    if (!e || isRandomArrival(e) || !e.startDate) return false;
    const at = new Date(e.startDate).getTime();
    if (!(at >= startMs && at < endMs)) return false;
    const shape = e.preset ? SHOCK_LIBRARY[e.preset] : e;
    return !!shape && JSON.stringify(shape).includes('EQUITY');
  });
  if (early.length === 0) return null;
  const names = early.map(e => `${e.preset ?? e.shockId ?? 'custom shock'} (${String(e.startDate).slice(0, 10)})`);
  return `Equity starts below its long-run value (${valuation ? 'the Valuation basis' : 'a long-run return is set'}) `
    + `and the plan also has an equity shock in its first ${years} years: ${names.join(', ')}. Both express the same `
    + 'overvaluation, so together they count it twice. Keep the shock only if it is a deliberate stress test '
    + '(design 141 §9).';
}

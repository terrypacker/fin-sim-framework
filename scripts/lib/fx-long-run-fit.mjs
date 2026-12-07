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
 * fx-long-run-fit.mjs — backs the long-run USD/AUD out of each forecaster's view under the
 * model's own path (design 141 §7): the rate's decay at the FX reversion speed and the
 * model's purchasing-power-parity drift at its default inflation anchors and starts.
 * Shared by `scripts/lab/fx-long-run.mjs` and the test that pins the default.
 */

import { startingRatesPlan, expectedPriceFactor, inflationAnchorsFor }
  from '../../src/finance/economic-regimes/starting-rates.js';
import { FX_LONG_RUN_SOURCES, backOutFxLongRun, DEFAULT_USD_AUD_RATE }
  from '../../src/finance/fx/fx-long-run.js';

/**
 * The model's expected AU/US price ratio `years` after 1 Jan of `startYear`, at the default
 * anchors and inflation starts, interpolated geometrically inside a year.
 */
export function modelPppAt(years, { params = {}, startYear = 2027 } = {}) {
  const anchors = inflationAnchorsFor(params);
  const plan    = startingRatesPlan(params, {}, Date.UTC(startYear, 0, 1), anchors);
  const whole   = (n) => expectedPriceFactor(plan, anchors.AU, 'AU', startYear - 1, startYear - 1 + n)
                       / expectedPriceFactor(plan, anchors.US, 'US', startYear - 1, startYear - 1 + n);
  const n = Math.floor(years), f = years - n;
  return whole(n) * Math.pow(whole(n + 1) / whole(n), f);
}

/** Each source's long run, and their mean. */
export function fxLongRunFit({ start = DEFAULT_USD_AUD_RATE, speed = 0.114, params = {} } = {}) {
  const rows = FX_LONG_RUN_SOURCES.map((s) => {
    const ppp = modelPppAt(s.years, { params });
    return { ...s, ppp, longRun: backOutFxLongRun({ target: s.target, years: s.years, start, ppp, speed }) };
  });
  return { rows, mean: rows.reduce((a, r) => a + r.longRun, 0) / rows.length };
}

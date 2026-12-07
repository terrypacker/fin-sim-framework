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
 * fx-long-run.mjs — the long-run USD/AUD each forecaster implies under the model's own path
 * (design 141 §7), and their mean, the `fxLongRunRateUsdAud` default.
 *
 * For each source (J.P. Morgan's terminal spot, BlackRock's US equity in AUD against USD) it
 * prints the forecaster's nominal rate, the horizon, the model's AU/US price ratio there, and
 * the long run L whose expected path, L · PPP(t) · (S/L)^(e^(−k·t)), meets it. The inputs are
 * recorded in docs/market-returns/SOURCES.md ("USD/AUD") and in FX_LONG_RUN_SOURCES.
 *
 * Usage:
 *   node scripts/lab/fx-long-run.mjs
 *   node scripts/lab/fx-long-run.mjs --start 1.55 --speed 0.072
 */

import { parseFlags }   from '../lib/cli.mjs';
import { fxLongRunFit } from '../lib/fx-long-run-fit.mjs';
import { DEFAULT_USD_AUD_RATE, DEFAULT_FX_LONG_RUN_USD_AUD } from '../../src/finance/fx/fx-long-run.js';

const opts = parseFlags(process.argv.slice(2), {
  usage: 'node scripts/lab/fx-long-run.mjs [options]',
  start: { type: 'number', default: DEFAULT_USD_AUD_RATE, help: "today's USD/AUD (the plan's start)" },
  speed: { type: 'number', default: 0.114, help: 'FX reversion speed k, per year' },
});

const { rows, mean } = fxLongRunFit({ start: opts.start, speed: opts.speed });
console.log(`start ${opts.start}, k ${opts.speed}`);
for (const r of rows) {
  console.log(`  ${r.source.padEnd(12)} target ${r.target.toFixed(4)} at ${r.years} y   PPP ${r.ppp.toFixed(4)}   long run ${r.longRun.toFixed(4)}`);
}
console.log(`  mean ${mean.toFixed(4)}  (default ${DEFAULT_FX_LONG_RUN_USD_AUD})`);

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
 * cape-horizon.mjs — the S&P 500's real return over the next 10–40 years against its
 * starting Shiller CAPE (design 141 §4.3).
 *
 * The `VALUATION` basis for the first decade of equity takes its near-term real return
 * from this fit, at the plan's starting CAPE. The tool reads the Shiller file on disk
 * (`docs/economic-shocks/data/Shiller-SP500-monthly.csv`, refreshed by fetch-sources.sh).
 * It prints:
 *
 *   - the starting CAPE: the latest month Shiller publishes a CAPE for behind it;
 *   - CAPE at historical peaks, as a reference;
 *   - the median subsequent real total return by starting-CAPE band, with the number of
 *     start months and of distinct decades behind each cell. The starts overlap, so the
 *     decades say more about how much evidence is behind a cell than the months do;
 *   - per horizon, an OLS of the real return on ln CAPE (intercept, slope, R², sample) and
 *     its value at the starting CAPE and at --cape.
 *
 * The coefficients, the sample and the starting CAPE are recorded in
 * docs/market-returns/SOURCES.md. When the file is refreshed, re-run this and update both.
 *
 * Usage:
 *   node scripts/lab/cape-horizon.mjs
 *   node scripts/lab/cape-horizon.mjs --cape 30,35,40,45 --json
 */

import { readFileSync }  from 'node:fs';
import { resolve }       from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseFlags }    from '../lib/cli.mjs';
import { parseShillerCsv, capeSeries, fitHorizon, bandTable, latestCape } from '../lib/cape-fit.mjs';

const ROOT    = fileURLToPath(new URL('../../', import.meta.url));
const SHILLER = 'docs/economic-shocks/data/Shiller-SP500-monthly.csv';

const opts = parseFlags(process.argv.slice(2), {
  usage: 'node scripts/lab/cape-horizon.mjs [--horizons 10,20,30,40] [--cape 25,35,40,45] [--json]\n\n'
       + 'cape-horizon — subsequent real S&P 500 return by starting Shiller CAPE, and its OLS fit on ln CAPE.',
  csv:      { type: 'string', default: SHILLER,              help: 'the Shiller monthly CSV (relative to the repo root)' },
  horizons: { type: 'list',   default: ['10', '20', '30', '40'], help: 'horizons in years' },
  cape:     { type: 'list',   default: ['25', '35', '40', '45'], help: 'CAPE values to evaluate each fit at' },
  json:     { type: 'flag',                                    help: 'machine-readable output' },
});

const H     = opts.horizons.map(Number);
const AT    = opts.cape.map(Number);
const BANDS = [[0, 10], [10, 15], [15, 20], [20, 25], [25, 30], [30, Infinity], [0, Infinity]];
const PEAKS = ['1929-09', '1966-01', '1999-12', '2007-10', '2021-12'];

const rows  = parseShillerCsv(readFileSync(resolve(ROOT, opts.csv), 'utf8'));
const cape  = capeSeries(rows);
const start = latestCape(rows, cape);
const fits  = H.map((h) => fitHorizon(rows, cape, h));
const bands = bandTable(rows, cape, BANDS, H);
const peaks = PEAKS.map((m) => ({ month: m, cape: cape[rows.findIndex((r) => r.month === m)] ?? null }));

if (opts.json) {
  console.log(JSON.stringify({
    file: { first: rows[0].month, last: rows[rows.length - 1].month },
    start, peaks,
    bands: bands.map((b) => ({ ...b, hi: Number.isFinite(b.hi) ? b.hi : null })),
    fits: fits.map(({ predict, ...f }) => ({
      ...f, atStart: predict(start.cape), at: Object.fromEntries(AT.map((c) => [c, predict(c)])),
    })),
  }, null, 2));
  process.exit(0);
}

const pct = (x) => (x === null ? '    —' : (100 * x).toFixed(1).padStart(5));
console.log(`Shiller file ${rows[0].month} .. ${rows[rows.length - 1].month}`);
console.log(`starting CAPE ${start.cape.toFixed(1)} (${start.month}, the latest month Shiller publishes a CAPE for)`);
console.log('peaks: ' + peaks.map((p) => `${p.month} ${p.cape === null ? '—' : p.cape.toFixed(1)}`).join('   '));

console.log('\nmedian subsequent REAL total return, % a year, by starting CAPE [start months, distinct decades]');
console.log('CAPE    ' + H.map((h) => `${String(h).padStart(3)}y             `).join(''));
for (const b of bands) {
  const label = `${b.lo}–${Number.isFinite(b.hi) ? b.hi : '∞'}`.padEnd(8);
  console.log(label + b.cells.map((c) => `${pct(c.median)} [${String(c.n).padStart(4)},${String(c.decades).padStart(2)}]  `).join(''));
}

console.log('\nOLS: real return over h years = a + b · ln CAPE (monthly, overlapping starts)');
for (const f of fits) {
  const at = AT.map((c) => `${c}: ${pct(f.predict(c))}`).join('  ');
  console.log(`${String(f.horizon).padStart(3)}y  n ${f.n} (${f.firstStart}..${f.lastStart})  a ${f.intercept.toFixed(4)}  b ${f.slope.toFixed(4)}`
            + `  R² ${f.r2.toFixed(2)}  mean ${pct(f.mean)}  at start ${pct(f.predict(start.cape))}  |  ${at}`);
}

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
 * cape-fit.test.mjs — design 141 phase 0: the CAPE fit behind the `VALUATION` basis.
 *
 *   - CAPE and the forward return are what their definitions say, on a synthetic series;
 *   - on the Shiller file, the starting CAPE and the 10-year coefficients are the ones
 *     recorded in docs/market-returns/SOURCES.md. If the file is refreshed, this fails until
 *     `scripts/lab/cape-horizon.mjs` is re-run and SOURCES.md is updated to match.
 */

import { test, describe } from 'node:test';
import assert             from 'node:assert/strict';
import { readFileSync }   from 'node:fs';

import { parseShillerCsv, capeSeries, forwardReturn, fitHorizon, latestCape } from '../../scripts/lib/cape-fit.mjs';

const read = (rel) => readFileSync(new URL(`../../${rel}`, import.meta.url), 'utf8');

describe('cape-fit — definitions', () => {
  // 30 years of months: flat CPI, earnings 10 a year, price 200, total-return index growing 5 %.
  const rows = Array.from({ length: 360 }, (_, i) => ({
    month: `${2000 + Math.floor(i / 12)}-${String(i % 12 + 1).padStart(2, '0')}`,
    cpi: 100, realPrice: 200, earnings: i === 300 ? null : 10, realTr: 1.05 ** (i / 12),
  }));

  test('CAPE is price over the 120-month mean of earnings, and null without a full window', () => {
    const cape = capeSeries(rows);
    assert.equal(cape[118], null);
    assert.equal(cape[119], 20);
    assert.equal(cape[300], null, 'a missing month in the window leaves no CAPE');
    assert.equal(cape[299], 20, 'the last full window before the gap');
    assert.deepEqual(latestCape(rows, cape), { month: rows[299].month, cape: 20 });
  });

  test('the forward return is annualised, and null past the data', () => {
    assert.ok(Math.abs(forwardReturn(rows, 0, 10) - 0.05) < 1e-12);
    assert.equal(forwardReturn(rows, 300, 10), null);
  });
});

describe('cape-fit — the Shiller file matches SOURCES.md', () => {
  const rows  = parseShillerCsv(read('docs/economic-shocks/data/Shiller-SP500-monthly.csv'));
  const cape  = capeSeries(rows);
  const start = latestCape(rows, cape);
  const ten   = fitHorizon(rows, cape, 10);
  const src   = read('docs/market-returns/SOURCES.md');

  test('the starting CAPE', () => {
    assert.match(src, new RegExp(`\\*\\*${start.cape.toFixed(1)} at ${start.month}\\*\\*`),
      `SOURCES.md should record CAPE ${start.cape.toFixed(1)} at ${start.month}: re-run scripts/lab/cape-horizon.mjs`);
  });

  test('the 10-year fit', () => {
    const row = `| 10 y | ${ten.firstStart} .. ${ten.lastStart} | ${ten.n} | ${ten.intercept.toFixed(4)} | `
              + `${ten.slope.toFixed(4).replace('-', '−')} | ${ten.r2.toFixed(2)} | ${(100 * ten.predict(start.cape)).toFixed(1)}% |`;
    assert.ok(src.includes(row), `SOURCES.md should carry\n${row}\nre-run scripts/lab/cape-horizon.mjs`);
    assert.ok(ten.slope < 0, 'a higher starting CAPE is followed by a lower 10-year return');
  });
});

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
 *   - the starting CAPE and the forward return are what their definitions say, on a synthetic series;
 *   - on the Shiller file, the starting CAPE and the 10-year coefficients are the ones
 *     recorded in docs/market-returns/SOURCES.md and carried by `CAPE_FIT` in market-returns.js.
 *     If the file is refreshed, this fails until `scripts/lab/cape-horizon.mjs` is re-run and
 *     both are updated to match.
 */

import { test, describe } from 'node:test';
import assert             from 'node:assert/strict';
import { readFileSync }   from 'node:fs';

import { parseShillerCsv, capeSeries, forwardReturn, fitHorizon, latestCape } from '../../scripts/lib/cape-fit.mjs';
import { CAPE_FIT } from '../../src/finance/economic-regimes/market-returns.js';

const read = (rel) => readFileSync(new URL(`../../${rel}`, import.meta.url), 'utf8');

describe('cape-fit — definitions', () => {
  // 30 years of months: Shiller's CAPE from month 120 (none at month 300), total-return index +5 %.
  const rows = Array.from({ length: 360 }, (_, i) => ({
    month: `${2000 + Math.floor(i / 12)}-${String(i % 12 + 1).padStart(2, '0')}`,
    cape: i < 120 || i > 300 ? null : 20, realTr: 1.05 ** (i / 12),
  }));

  test('the starting CAPE is the latest month with one', () => {
    assert.deepEqual(latestCape(rows, capeSeries(rows)), { month: rows[300].month, cape: 20 });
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
    assert.match(src, new RegExp(`\\*\\*Starting CAPE: ${start.cape.toFixed(1)} at ${start.month}\\*\\*`),
      `SOURCES.md should record CAPE ${start.cape.toFixed(1)} at ${start.month}: re-run scripts/lab/cape-horizon.mjs`);
  });

  test('the 10-year fit', () => {
    const row = `| 10 y | ${ten.firstStart} .. ${ten.lastStart} | ${ten.n} | ${ten.intercept.toFixed(4)} | `
              + `${ten.slope.toFixed(4).replace('-', '−')} | ${ten.r2.toFixed(2)} | ${(100 * ten.predict(start.cape)).toFixed(1)}% |`;
    assert.ok(src.includes(row), `SOURCES.md should carry\n${row}\nre-run scripts/lab/cape-horizon.mjs`);
    assert.ok(ten.slope < 0, 'a higher starting CAPE is followed by a lower 10-year return');
  });

  test('CAPE_FIT carries the fit and the starting CAPE', () => {
    const msg = 'CAPE_FIT in market-returns.js is stale: re-run scripts/lab/cape-horizon.mjs';
    assert.equal(CAPE_FIT.horizonYears, 10);
    assert.ok(Math.abs(CAPE_FIT.intercept - ten.intercept) < 5e-5, msg);
    assert.ok(Math.abs(CAPE_FIT.slope - ten.slope) < 5e-5, msg);
    assert.equal(CAPE_FIT.r2, Number(ten.r2.toFixed(2)), msg);
    assert.equal(CAPE_FIT.firstStart, ten.firstStart, msg);
    assert.equal(CAPE_FIT.lastStart, ten.lastStart, msg);
    assert.equal(CAPE_FIT.startingCape, Number(start.cape.toFixed(1)), msg);
    assert.equal(CAPE_FIT.startingCapeMonth, start.month, msg);
  });
});

/**
 * au-cpi-q4.js — Australian CPI, year-on-year at Q4, read straight from the CSVs on disk.
 *
 * The OECD series (FRED CPALTT01AUQ659N) ends at 2025 Q1, so years it lacks come from the
 * RBA's G1 all-groups index (GCPIAG), December quarter over December quarter — the same
 * splice scripts/dev/build-historical-equity-returns.mjs makes (design 141 phase 0b).
 * Tests that check the bundled AU series against its sources compare against this map,
 * computed independently of the build script.
 */
import { readFileSync } from 'node:fs';

const DATA = new URL('../../docs/economic-shocks/data/', import.meta.url);

/** @returns {Map<number, number>} calendar year → Q4 year-on-year change (simple rate). */
export function auCpiQ4() {
  const [hdr, ...lines] = readFileSync(new URL('FRED-CPALTT01AUQ659N.csv', DATA), 'utf8').trim().split(/\r?\n/);
  const cols = hdr.split(',');
  const di = cols.indexOf('observation_date'), vi = cols.indexOf('CPALTT01AUQ659N');
  const q4 = new Map();
  for (const l of lines) {
    const c = l.split(',');
    if (c[di].slice(5, 7) === '10' && c[vi] !== '') q4.set(Number(c[di].slice(0, 4)), Number(c[vi]) / 100);
  }

  const g1  = readFileSync(new URL('RBA-G1-consumer-price-inflation.csv', DATA), 'utf8').replace(/^﻿/, '').split(/\r?\n/);
  const col = g1.find(l => l.startsWith('Series ID,')).split(',').indexOf('GCPIAG');
  if (col < 0) throw new Error('RBA G1: no GCPIAG column');
  const dec = new Map();
  for (const l of g1) {
    const m = /^(\d{2})\/12\/(\d{4}),/.exec(l);
    const v = m ? Number(l.split(',')[col]) : NaN;
    if (m && v > 0) dec.set(Number(m[2]), v);
  }
  for (const [y, v] of dec) {
    if (!q4.has(y) && dec.has(y - 1)) q4.set(y, v / dec.get(y - 1) - 1);
  }
  return q4;
}

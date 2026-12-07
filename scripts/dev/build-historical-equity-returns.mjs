#!/usr/bin/env node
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
 * build-historical-equity-returns.mjs — designs 102 §4.1 / §6 and 103 §5.3.
 *
 * Generates the bundled annual series the historical models resample:
 *
 *   - `src/finance/economic-regimes/historical-equity-returns.js` — S&P 500 real total
 *     return, January to January, 1871– (the HISTORICAL_BOOTSTRAP equity model), plus the
 *     AU market's real price return, 1958– (the AU replay, design 102 §6);
 *   - `src/finance/economic-regimes/historical-macro.js` — US inflation, AU inflation and
 *     the US 10-year yield change, 1950– (the joint inflation and yield models, design 103);
 *   - `src/finance/economic-regimes/historical-gold.js` — gold's real return, 1969– (the gold
 *     replay, design 131 §3.2).
 *
 * The engine runs in the browser with no runtime dependencies, so it cannot read `docs/`
 * at run time. This script is the one place the CSVs are parsed, and the generated modules
 * are committed.
 *
 * Every series is keyed by the calendar year the change happens in, so year y of one lines
 * up with year y of another:
 *   - Shiller series (equity, US CPI, GS10) run January y → January y+1. Shiller's prices
 *     are monthly AVERAGES, so each return is slightly smoothed.
 *   - The OECD AU share price index also runs January y → January y+1 (monthly averages).
 *   - AU CPI is the OECD year-on-year change at Q4 of year y.
 *
 * Design 127 §4.7 adds each year's twelve MONTHLY log returns (`months`, flat, entry
 * 12·i + m is month m of year `firstYear + i`): the shape the months of a replayed year take
 * under MONTHLY equity earnings. US: real total return. AU: the nominal price index (a
 * year's months are only ever used as deviations from that year's mean month, so a steady
 * monthly inflation cancels).
 *
 * Usage: node scripts/dev/build-historical-equity-returns.mjs
 */

import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath }               from 'node:url';

const root     = fileURLToPath(new URL('../../', import.meta.url));
const DATA     = 'docs/economic-shocks/data/';
const SHILLER  = DATA + 'Shiller-SP500-monthly.csv';
const AU_CPI   = DATA + 'FRED-CPALTT01AUQ659N.csv';
const AU_PRICE = DATA + 'FRED-SPASTT01AUM661N.csv';
const AU_CPI_RBA = DATA + 'RBA-G1-consumer-price-inflation.csv';
const LICENSE  = `/*
 * Copyright (c) 2026 Terry Packer.
 *
 * Licensed under the Apache License, Version 2.0 (the "License");
 * you may not use this file except in compliance with the License.
 * You may obtain a copy of the License at
 *
 *     http://www.apache.org/licenses/LICENSE-2.0
 */`;

function readCsv(file) {
  const [header, ...lines] = readFileSync(root + file, 'utf8').trim().split(/\r?\n/);
  const cols = header.split(',');
  return lines.map(l => { const c = l.split(','); return Object.fromEntries(cols.map((k, i) => [k, c[i]])); });
}
const rows6 = (xs, indent = '    ') => {
  const out = [];
  for (let i = 0; i < xs.length; i += 8) out.push(indent + xs.slice(i, i + 8).map(r => r.toFixed(6).padStart(9)).join(','));
  return out.join(',\n');
};

// ── Shiller, one row per January ─────────────────────────────────────────────────
const january = new Map(readCsv(SHILLER)
  .filter(r => r.observation_date.slice(5, 7) === '01')
  .map(r => [Number(r.observation_date.slice(0, 4)), r]));
const years = [...january.keys()].sort((a, b) => a - b);

// AU CPI, year-on-year at Q4 of each calendar year.
const auQ4 = new Map(readCsv(AU_CPI)
  .filter(r => r.observation_date.slice(5, 7) === '10')
  .map(r => [Number(r.observation_date.slice(0, 4)), Number(r.CPALTT01AUQ659N) / 100]));

// The OECD series (OECD MEI) ends at 2025 Q1. Later years come from the RBA's G1, the ABS
// all-groups index the OECD's change is computed from: December quarter over December quarter.
// Since 2000 the two agree within 0.12 points (the RBA index is rounded and rebased), and
// only years the OECD lacks are taken from it (design 141 phase 0b).
{
  const lines = readFileSync(root + AU_CPI_RBA, 'utf8').replace(/^\uFEFF/, '').split(/\r?\n/);
  const ids   = lines.find(l => l.startsWith('Series ID,')).split(',');
  const col   = ids.indexOf('GCPIAG');
  if (col < 0) throw new Error('RBA G1: no GCPIAG column');
  const dec = new Map();
  for (const l of lines) {
    const m = /^(\d{2})\/12\/(\d{4}),/.exec(l);
    const v = m ? Number(l.split(',')[col]) : NaN;
    if (m && v > 0) dec.set(Number(m[2]), v);
  }
  for (const [y, v] of dec) {
    if (!auQ4.has(y) && dec.has(y - 1)) auQ4.set(y, v / dec.get(y - 1) - 1);
  }
}

// ── 1. US equity real total return, 1871– ────────────────────────────────────────
const trYears = years.filter(y => january.get(y).real_total_return_price !== '');
const returns = [];
for (let i = 1; i < trYears.length; i++) {
  if (trYears[i] !== trYears[i - 1] + 1) throw new Error(`gap before ${trYears[i]}`);
  const tr = (y) => Number(january.get(y).real_total_return_price);
  returns.push(Number((tr(trYears[i]) / tr(trYears[i - 1]) - 1).toFixed(6)));
}
const firstYear = trYears[0];
const lastYear  = firstYear + returns.length - 1;

/** The 12 monthly log returns of year y (January y → January y + 1) of a monthly series. */
function monthsOf(byMonth, y, label) {
  const lv = [];
  for (let m = 0; m <= 12; m++) {
    const k = `${y + Math.floor(m / 12)}-${String(m % 12 + 1).padStart(2, '0')}`;
    const v = byMonth.get(k);
    if (!(v > 0)) throw new Error(`${label}: month ${k} missing`);
    lv.push(v);
  }
  return lv.slice(1).map((v, i) => Number(Math.log(v / lv[i]).toFixed(6)));
}
const usByMonth = new Map(readCsv(SHILLER).filter(r => r.real_total_return_price !== '')
  .map(r => [r.observation_date.slice(0, 7), Number(r.real_total_return_price)]));
const usMonths = [];
for (let y = firstYear; y <= lastYear; y++) usMonths.push(...monthsOf(usByMonth, y, 'Shiller real TR'));

// ── 2. AU equity real price return, 1958– (design 102 §6) ────────────────────────
// Nominal price return January to January, deflated by that year's AU CPI. PRICE only:
// the OECD index carries no dividends. The replay uses deviations from the mean, so a
// steady dividend yield cancels out; only its year-to-year variation is lost.
const auJan = new Map(readCsv(AU_PRICE)
  .filter(r => r.observation_date.slice(5, 7) === '01')
  .map(r => [Number(r.observation_date.slice(0, 4)), Number(r.SPASTT01AUM661N)]));
const AU_FIRST = Math.min(...auJan.keys());
const auByMonth = new Map(readCsv(AU_PRICE).map(r => [r.observation_date.slice(0, 7), Number(r.SPASTT01AUM661N)]));
const auMonths = [];
for (let y = AU_FIRST; y <= lastYear; y++) auMonths.push(...monthsOf(auByMonth, y, 'OECD AU share price'));
const auReturns = [];
for (let y = AU_FIRST; y <= lastYear; y++) {
  if (!auJan.has(y) || !auJan.has(y + 1)) throw new Error(`AU share price missing for ${y}`);
  if (!auQ4.has(y)) throw new Error(`AU CPI missing for ${y}`);
  const nominal = auJan.get(y + 1) / auJan.get(y) - 1;
  auReturns.push(Number(((1 + nominal) / (1 + auQ4.get(y)) - 1).toFixed(6)));
}

const EQUITY_OUT = 'src/finance/economic-regimes/historical-equity-returns.js';
writeFileSync(root + EQUITY_OUT, `${LICENSE}

// GENERATED by scripts/dev/build-historical-equity-returns.mjs from
// ${SHILLER}, ${AU_PRICE},
// ${AU_CPI} and ${AU_CPI_RBA}.
// Do not hand-edit — re-run the script.

/**
 * Annual REAL total returns of the S&P 500, ${firstYear}–${lastYear} (design 102 §4.1). Entry i is the
 * simple return from January of \`firstYear + i\` to the following January, dividends
 * reinvested, deflated by CPI. Source: Robert Shiller's monthly S&P data (monthly-average
 * prices, so each return is slightly smoothed relative to month-end prices).
 *
 * \`au\` is the Australian market, ${AU_FIRST}–${lastYear} (design 102 §6): the OECD share price
 * index for Australia, January to January, deflated by AU CPI (OECD, Q4 year-on-year; the RBA's
 * G1 index for years after the OECD series ends).
 * PRICE only — no dividends — and in AUD. Entry i is the year \`au.firstYear + i\`, the
 * same calendar year as the US entry for that year.
 *
 * \`months\` (design 127 §4.7): each year's twelve monthly log returns, flat, entry 12·i + m
 * being month m (0 = January → February) of year \`firstYear + i\`. US real total return;
 * AU nominal price. Monthly averages, like the annual series.
 */
export const HISTORICAL_EQUITY_RETURNS = Object.freeze({
  source:    'Shiller S&P 500 real total return, January to January',
  basis:     'real',
  firstYear: ${firstYear},
  returns:   Object.freeze([
${rows6(returns)},
  ]),
  months:    Object.freeze([
${rows6(usMonths)},
  ]),
  au: Object.freeze({
    source:    'OECD share prices, Australia (SPASTT01AUM661N), January to January, deflated by OECD AU CPI',
    basis:     'real price (no dividends), AUD',
    firstYear: ${AU_FIRST},
    returns:   Object.freeze([
${rows6(auReturns, '      ')},
    ]),
    months:    Object.freeze([
${rows6(auMonths, '      ')},
    ]),
  }),
});
`);
console.log(`wrote ${EQUITY_OUT}: ${returns.length} US returns ${firstYear}–${lastYear}; ${auReturns.length} AU returns ${AU_FIRST}–${lastYear}`);

// ── 3. macro series, 1950– (design 103 §5.3) ─────────────────────────────────────
// 1950 is one year before the joint window (1951–) so the AR(1) fit has its first lag.
const MACRO_FIRST = 1950;
const us = [], au = [], gs10 = [];
for (let y = MACRO_FIRST; y <= lastYear; y++) {
  const a = january.get(y), b = january.get(y + 1);
  if (!a || !b || a.CPI === '' || b.CPI === '' || a.GS10 === '' || b.GS10 === '') throw new Error(`Shiller CPI/GS10 missing for ${y}`);
  if (!auQ4.has(y)) throw new Error(`AU CPI missing for ${y}`);
  us.push(Number((Number(b.CPI) / Number(a.CPI) - 1).toFixed(6)));
  au.push(Number(auQ4.get(y).toFixed(6)));
  gs10.push(Number(((Number(b.GS10) - Number(a.GS10)) / 100).toFixed(6)));
}
const MACRO_OUT = 'src/finance/economic-regimes/historical-macro.js';

writeFileSync(root + MACRO_OUT, `${LICENSE}

// GENERATED by scripts/dev/build-historical-equity-returns.mjs from
// ${SHILLER}, ${AU_CPI}
// and ${AU_CPI_RBA}. Do not hand-edit — re-run the script.

/**
 * Annual macro series, ${MACRO_FIRST}–${lastYear} (design 103 §5.3), keyed by the calendar year the
 * change happens in, so entry i of each series is the same year as entry i of the others
 * and as HISTORICAL_EQUITY_RETURNS' year \`firstYear + i\`.
 *   - usInflation: Shiller CPI, January to January (simple rate).
 *   - auInflation: OECD CPI Australia, year-on-year at Q4 (simple rate); after the OECD series
 *     ends, the RBA's G1 all-groups index, December quarter on December quarter.
 *   - gs10Change:  change in Shiller's US 10-year yield, January to January (rate units).
 */
export const HISTORICAL_MACRO = Object.freeze({
  source:      'Shiller CPI and GS10 (January to January); OECD CPI Australia, then RBA G1 (Q4 year-on-year)',
  firstYear:   ${MACRO_FIRST},
  usInflation: Object.freeze([
${rows6(us)},
  ]),
  auInflation: Object.freeze([
${rows6(au)},
  ]),
  gs10Change:  Object.freeze([
${rows6(gs10)},
  ]),
});
`);
console.log(`wrote ${MACRO_OUT}: ${us.length} years, ${MACRO_FIRST}–${lastYear}`);

// ── 4. gold real return, 1969– (design 131 §3.2) ─────────────────────────────────
// World Bank CMO monthly gold (US$/oz, monthly AVERAGE), January y → January y+1, deflated
// by Shiller's CPI for the same months — the CPI joint mode replays (`usInflation` above),
// so a replayed gold year and its inflation are one year. 1969 is the first full year of
// the free market (the two-tier market opened March 1968; $35 was a peg, not a price).
const GOLD     = DATA + 'WorldBank-CMO-gold-monthly.csv';
const GOLD_FIRST = 1969;
const goldByMonth = new Map(readCsv(GOLD).map(r => [r.month, Number(r.gold_usd_per_troy_oz)]));
const goldReturns = [];
for (let y = GOLD_FIRST; y <= lastYear; y++) {
  const g0 = goldByMonth.get(`${y}-01`), g1 = goldByMonth.get(`${y + 1}-01`);
  const a = january.get(y), b = january.get(y + 1);
  if (!(g0 > 0) || !(g1 > 0)) throw new Error(`gold missing for ${y}`);
  if (!a || !b || a.CPI === '' || b.CPI === '') throw new Error(`Shiller CPI missing for ${y}`);
  const cpi = Number(b.CPI) / Number(a.CPI);
  goldReturns.push(Number(((g1 / g0) / cpi - 1).toFixed(6)));
}
const GOLD_OUT = 'src/finance/economic-regimes/historical-gold.js';
writeFileSync(root + GOLD_OUT, `${LICENSE}

// GENERATED by scripts/dev/build-historical-equity-returns.mjs from
// ${GOLD} and ${SHILLER}.
// Do not hand-edit — re-run the script.

/**
 * Gold's annual REAL return, ${GOLD_FIRST}–${lastYear} (design 131 §3.2). Entry i is the year
 * \`firstYear + i\`, January to January on the World Bank's monthly-average London price, deflated
 * by Shiller's CPI over the same months, so it lines up with HISTORICAL_EQUITY_RETURNS and
 * HISTORICAL_MACRO year for year. The gold replay hands the engine the bootstrap year's entry.
 */
export const HISTORICAL_GOLD_RETURNS = Object.freeze({
  source:    'World Bank CMO gold (monthly average), deflated by Shiller CPI, January to January',
  basis:     'real',
  firstYear: ${GOLD_FIRST},
  returns:   Object.freeze([
${rows6(goldReturns)},
  ]),
});
`);
console.log(`wrote ${GOLD_OUT}: ${goldReturns.length} years, ${GOLD_FIRST}–${lastYear}`);

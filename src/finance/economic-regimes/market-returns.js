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
 * market-returns.js — the four equity markets' TOTAL returns and the dividend yield inside
 * each (design 99 §2).
 *
 * The ONE table every reader shares: ECONOMIC_REGIMES seeds its rate maps and declares its
 * params from it, the retirement toolsets take their handlers' last-resort rate from it,
 * the loader measures a retired rate against it, and the account editor derives its
 * expected return from it. A module of its own, with no dependency beyond the rate keys,
 * so a UI editor can read it without importing the regimes toolset and its reducers.
 *
 * The ORDER is load-bearing: it is the key order of `baseGrowthRates`, and whole-state
 * fixtures compare that JSON exactly. The keys keep their design 98 W1 names
 * (`*GrowthRate`) so saved values carry over.
 */

import { RATE_KEYS } from './rate-keys.js';

//
// The DEFAULTS are sourced (design 99 P5b): each total is the mean of three forward-looking
// capital-market-assumption providers (Vanguard, BlackRock, J.P. Morgan; 10-year,
// geometric, nominal), each yield is MSCI's for the matching index. The files, the figures
// taken from them and the arithmetic are in docs/market-returns/SOURCES.md — change a
// default there first. "International ex-US" is DEVELOPED ex-US (MSCI World ex USA).
//
// Design 141 §4: the total is the NEAR-TERM value (the forecasts' 10 years). `longRunKey` names
// the value after it. Unset, the long run is the near-term value plus `longRunChange`: the
// mean, across the providers that publish a 30-year figure, of each one's years-11–30 forward
// less its own 10-year figure (design 141 phase 1b, owner's rule, 7 Dec 2026). Adding a CHANGE
// keeps one provider mix in both values, and keeps a plan's own near-term level. Design 141
// Q6 refreshed the Vanguard part of the US and developed ex-US totals from its September 2026
// run, and phase 0b the AUD markets' from Vanguard Australia's September 2026 quarter report.
// The arithmetic is in SOURCES.md.
export const MARKET_GROWTH_PARAMS = Object.freeze([
  { key: 'usEquityGrowthRate',       rateKey: RATE_KEYS.EQUITY_US,         defaultValue: 0.072, longRunChange: -0.004,
    label: 'US Equity Total Return (near term)', name: 'US Equity',
    longRunKey: 'usEquityLongRunReturn', longRunLabel: 'US Equity Total Return (long run)',
    yieldKey: 'usEquityDividendYield',       yieldDefault: 0.0110, yieldLabel: 'US Equity Dividend Yield' },
  { key: 'auEquityGrowthRate',       rateKey: RATE_KEYS.EQUITY_AU,         defaultValue: 0.067, longRunChange: 0,
    label: 'AU Equity Total Return (near term)', name: 'AU Equity',
    longRunKey: 'auEquityLongRunReturn', longRunLabel: 'AU Equity Total Return (long run)',
    yieldKey: 'auEquityDividendYield',       yieldDefault: 0.0343, yieldLabel: 'AU Equity Dividend Yield' },
  { key: 'intlExUsEquityGrowthRate', rateKey: RATE_KEYS.EQUITY_INTL_EX_US, defaultValue: 0.072, longRunChange: 0.013,
    label: 'International ex-US Equity Total Return (near term)', name: 'International ex-US Equity',
    longRunKey: 'intlExUsEquityLongRunReturn', longRunLabel: 'International ex-US Equity Total Return (long run)',
    yieldKey: 'intlExUsEquityDividendYield', yieldDefault: 0.0253, yieldLabel: 'International ex-US Equity Dividend Yield' },
  { key: 'intlExAuEquityGrowthRate', rateKey: RATE_KEYS.EQUITY_INTL_EX_AU, defaultValue: 0.079, longRunChange: -0.003,
    label: 'International ex-AU Equity Total Return (near term)', name: 'International ex-AU Equity',
    longRunKey: 'intlExAuEquityLongRunReturn', longRunLabel: 'International ex-AU Equity Total Return (long run)',
    yieldKey: 'intlExAuEquityDividendYield', yieldDefault: 0.0147, yieldLabel: 'International ex-AU Equity Dividend Yield' },
].map(Object.freeze));

/**
 * One market's `{ total, yield }` from scenario params, falling back to the table's
 * defaults.
 *
 * @param {object} p        - scenario parameters (a flat `key → value` bag)
 * @param {string} rateKey  - an equity market key (RATE_KEYS.EQUITY_*)
 * @returns {{ total: number, yield: number }}
 */
export function marketReturnFor(p, rateKey) {
  const m = MARKET_GROWTH_PARAMS.find(x => x.rateKey === rateKey);
  if (!m) throw new Error(`marketReturnFor: '${rateKey}' is not an equity market`);
  return { total: p?.[m.key] ?? m.defaultValue, yield: p?.[m.yieldKey] ?? m.yieldDefault };
}

/**
 * The Shiller CAPE fit behind design 141's `VALUATION` basis (§4.3): the S&P 500's real total
 * return over the next 10 years = intercept + slope · ln CAPE, and the starting CAPE. A
 * sourced constant, like the yields above: computed by `scripts/lab/cape-horizon.mjs` from
 * `docs/economic-shocks/data/Shiller-SP500-monthly.csv`, recorded with its sample in
 * docs/market-returns/SOURCES.md. `tests/unit/cape-fit.test.mjs` fails if this, the file and
 * SOURCES.md disagree.
 *
 * The starting CAPE is Shiller's published figure for his latest month (owner's choice,
 * 7 Dec 2026): it divides the latest price by the latest earnings available.
 */
export const CAPE_FIT = Object.freeze({
  horizonYears:      10,
  intercept:         0.2458,
  slope:             -0.0651,
  r2:                0.25,
  firstStart:        '1881-01',
  lastStart:         '2016-12',
  startingCape:      38.3,
  startingCapeMonth: '2026-12',
});

/**
 * The long-run inflation anchor per country (design 141 §6, phase 3): where each country's
 * inflation settles, and the library default of the inflation-rate params that hold it.
 * Sourced from the same forecasters as the equity totals, so the nominal equity forecasts and
 * the rate that deflates them agree. US: the mean of Vanguard's 30-year 2.0% and J.P. Morgan's
 * 2.5%. AU: 2.7%, both Vanguard Australia's 10-year median and J.P. Morgan's figure (owner's
 * decision, 7 Dec 2026; docs/market-returns/SOURCES.md, "Inflation"). Before design 141 it
 * was 3% in both countries. Every `?? 0.03` inflation fallback reads this table instead.
 */
export const DEFAULT_INFLATION_ANCHOR = Object.freeze({ US: 0.023, AU: 0.027 });

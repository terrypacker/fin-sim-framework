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
 * cape-fit.mjs — Shiller CAPE and how the subsequent real return depends on it (design 141 §4.3).
 *
 * Pure functions over the rows of `docs/economic-shocks/data/Shiller-SP500-monthly.csv`.
 * `scripts/lab/cape-horizon.mjs` prints them. A test pins them on the file.
 *
 *   - CAPE at month i = real price / the mean real 12-month earnings over months i−119..i
 *     (120 months, all present). Real earnings are re-based to the CPI of the file's last
 *     row, the same base as Shiller's `real_price`, so the ratio is base-free.
 *   - The subsequent h-year real return from month i is the annualised change of
 *     `real_total_return_price` (dividends reinvested) from month i to month i + 12h.
 *   - The fit is OLS of that return on ln CAPE over every month where both exist. The starts
 *     are monthly and overlap, so n overstates the independent evidence by about 12h.
 */

/** Parse the Shiller CSV text into rows of numbers (null where a cell is empty). */
export function parseShillerCsv(text) {
  const [hdr, ...lines] = text.trim().split(/\r?\n/);
  const cols = hdr.split(',');
  const at = (name) => {
    const i = cols.indexOf(name);
    if (i < 0) throw new Error(`Shiller CSV has no column ${name}`);
    return i;
  };
  const iD = at('observation_date'), iC = at('CPI'), iP = at('real_price'),
        iE = at('SP500_earnings_12m'), iT = at('real_total_return_price');
  const num = (s) => (s === undefined || s === '' ? null : Number(s));
  return lines.map((l) => {
    const c = l.split(',');
    return { month: c[iD].slice(0, 7), cpi: num(c[iC]), realPrice: num(c[iP]),
             earnings: num(c[iE]), realTr: num(c[iT]) };
  });
}

/** CAPE for every month (null until 120 months of earnings are available). */
export function capeSeries(rows) {
  const base = rows[rows.length - 1].cpi;
  const realE = rows.map((r) => (r.earnings === null ? null : r.earnings * base / r.cpi));
  return rows.map((r, i) => {
    if (i < 119 || r.realPrice === null) return null;
    let sum = 0;
    for (let k = i - 119; k <= i; k++) {
      if (realE[k] === null) return null;
      sum += realE[k];
    }
    return r.realPrice / (sum / 120);
  });
}

/** Annualised real total return over h years from month i, or null past the data. */
export function forwardReturn(rows, i, h) {
  const j = i + 12 * h;
  if (j >= rows.length || !rows[i].realTr || !rows[j].realTr) return null;
  return (rows[j].realTr / rows[i].realTr) ** (1 / h) - 1;
}

/** OLS of the h-year forward real return on ln CAPE: r = a + b · ln CAPE. */
export function fitHorizon(rows, cape, h) {
  const pts = [];
  cape.forEach((c, i) => {
    if (c === null) return;
    const r = forwardReturn(rows, i, h);
    if (r !== null) pts.push([Math.log(c), r, i]);
  });
  const n = pts.length;
  const mx = pts.reduce((s, p) => s + p[0], 0) / n;
  const my = pts.reduce((s, p) => s + p[1], 0) / n;
  let sxx = 0, sxy = 0, syy = 0;
  for (const [x, y] of pts) { sxx += (x - mx) ** 2; sxy += (x - mx) * (y - my); syy += (y - my) ** 2; }
  const b = sxy / sxx;
  const a = my - b * mx;
  return {
    horizon: h, n, intercept: a, slope: b, r2: (sxy * sxy) / (sxx * syy), mean: my,
    firstStart: rows[pts[0][2]].month, lastStart: rows[pts[n - 1][2]].month,
    predict: (c) => a + b * Math.log(c),
  };
}

/** Median forward return by starting-CAPE band, with the count of months and of distinct decades. */
export function bandTable(rows, cape, bands, horizons) {
  return bands.map(([lo, hi]) => ({
    lo, hi,
    cells: horizons.map((h) => {
      const v = [], decades = new Set();
      cape.forEach((c, i) => {
        if (c === null || c < lo || c >= hi) return;
        const r = forwardReturn(rows, i, h);
        if (r === null) return;
        v.push(r);
        decades.add(rows[i].month.slice(0, 3));
      });
      v.sort((x, y) => x - y);
      return { horizon: h, n: v.length, decades: decades.size, median: v.length ? v[v.length >> 1] : null };
    }),
  }));
}

/** The latest month with a CAPE: the starting CAPE a plan dated after it uses. */
export function latestCape(rows, cape) {
  for (let i = cape.length - 1; i >= 0; i--) if (cape[i] !== null) return { month: rows[i].month, cape: cape[i] };
  return null;
}

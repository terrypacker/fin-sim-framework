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
 * au-part-year.js — a part-year resident's AU income year (design 143 phase 1b, #440).
 *
 * Read off a person's `residencyHistory` ([{ fromMs, country }], design 143 §6) for one AU
 * income year [startMs, endMs). The law, all on disk:
 *
 * - **ITRA 1986 s3** — a *resident taxpayer* is anyone who is not a non-resident "at all
 *   times during the year". So one resident day makes the whole year a resident year:
 *   resident rates on the year's whole taxable income.
 * - **ITRA s18** — a part-year residency period runs from the START of the month residency
 *   begins to the END of the month it ends; a year can hold more than one. **s18(2)(b)** — a
 *   whole year is not one.
 * - **ITRA s20(1)** — with one or more such periods the tax-free threshold becomes
 *   (threshold − \$4,736) + \$4,736 × months ÷ 12.
 * - **MLA 1986 s9(1)** with **ITAA 1936 s251U(1)(d)** — the Medicare levy is reduced by the
 *   share of the year's days on which the person was a non-resident.
 *
 * Returns null for a year spent wholly in one country, so every such year — every year of a
 * plan whose moves fall on 1 July — keeps exactly the arithmetic it had.
 */

const DAY_MS = 86_400_000;

/** The fixed slice of the tax-free threshold ITRA s20(1) pro-rates, in its statutory dollars. */
export const ITRA_S20_PRORATED_SLICE = 4_736;

/**
 * @param {Array<{fromMs: ?number, country: string}>} history  sorted, first `fromMs` null
 * @param {number} startMs  first ms of the income year (1 July)
 * @param {number} endMs    first ms of the next one (exclusive)
 * @returns {null | { months: number, nonResidentDays: number, daysInYear: number }}
 *          null when the person lived in one country all year (or has no history)
 */
export function auPartYear(history, startMs, endMs) {
  if (!Array.isArray(history) || history.length === 0) return null;
  if (!Number.isFinite(startMs) || !Number.isFinite(endMs) || endMs <= startMs) return null;

  // The AU-resident stretches, clipped to the year.
  const stretches = [];
  history.forEach((h, i) => {
    if (h?.country !== 'AU') return;
    const from = Math.max(h.fromMs ?? -Infinity, startMs);
    const to   = Math.min(history[i + 1]?.fromMs ?? Infinity, endMs);
    if (to > from) stretches.push([from, to]);
  });
  const daysInYear  = Math.round((endMs - startMs) / DAY_MS);
  const residentDays = stretches.reduce((n, [a, b]) => n + Math.round((b - a) / DAY_MS), 0);
  if (residentDays === 0 || residentDays >= daysInYear) return null;

  // s18: each stretch covers every month from the one it starts in to the one its last
  // day falls in. A Set, so two stretches in one month count it once.
  const months = new Set();
  const monthIndex = (ms) => { const d = new Date(ms); return d.getUTCFullYear() * 12 + d.getUTCMonth(); };
  for (const [a, b] of stretches) {
    for (let m = monthIndex(a); m <= monthIndex(b - 1); m++) months.add(m);
  }
  return { months: months.size, nonResidentDays: daysInYear - residentDays, daysInYear };
}

/**
 * The ITRA s20(1) tax-free threshold for `months` of part-year residency.
 * @param {number} threshold  the year's full tax-free threshold
 * @param {number} slice      the pro-rated slice in the same year's dollars
 * @param {number} months     1–12
 */
export function proRatedThreshold(threshold, slice, months) {
  return (threshold - slice) + slice * Math.min(12, Math.max(0, months)) / 12;
}

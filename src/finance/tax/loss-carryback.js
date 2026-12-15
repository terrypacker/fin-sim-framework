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
 * Carrying a loss back into past returns, for any jurisdiction (#795).
 *
 * The US §172(b)(1)(B) farming-loss carryback and Nebraska's carryback of the same loss
 * (Form NOL instructions: "If the federal loss is carried back to past years, the Nebraska
 * loss must also be carried back") work the same way. The loss goes to the oldest year
 * first. Each year takes at most a share of its income figured before NOL deductions, less
 * the NOL deductions it already took, and refunds the tax that income no longer bears. Only
 * the refund differs by jurisdiction, so the caller supplies it.
 *
 * A past year is a row the jurisdiction's settle recorded: `{ year, nolBase, nolUsed, … }`.
 * `nolBase` is the year's income before NOL deductions (taxable income, for the US). A row
 * without `nolBase` falls back to `ordinary`. A row is skipped unless `usable(row)` says it
 * holds what the refund needs.
 *
 * @param {object} p
 * @param {number}   p.loss       the loss to carry back (≤ 0 carries nothing)
 * @param {object[]} p.history    past rows
 * @param {number[]} p.years      the years to try, in order (oldest first)
 * @param {number}   [p.limitShare=0.80]  the share of a year's base it may absorb
 * @param {(row: object, absorbed: number) => number} p.refundOf  the tax refunded for
 *        `absorbed` of loss in `row`
 * @param {(row: object) => boolean} [p.usable]  whether a row can be recomputed
 * @returns {{ carriedBack: number, refund: number, years: Array<{year, absorbed, refund}> }}
 */
export function carryLossBack({ loss, history, years, limitShare = 0.80, refundOf, usable = (r) => Array.isArray(r.brackets) }) {
  let left = loss;
  let refund = 0;
  const out = [];
  for (const year of years) {
    const row = history.find(r => r?.year === year);
    if (!row || !usable(row) || left <= 0) continue;
    const room = Math.max(0, limitShare * Math.max(0, row.nolBase ?? row.ordinary) - Math.max(0, row.nolUsed ?? 0));
    const absorbed = Math.min(left, room);
    if (!(absorbed > 0)) continue;
    const yearRefund = refundOf(row, absorbed);
    out.push({ year, absorbed, refund: yearRefund });
    refund += yearRefund;
    left -= absorbed;
  }
  return { carriedBack: loss - left, refund, years: out };
}

/**
 * The NOL deduction for a year: the carry-in, up to a share of the year's income figured
 * without it (§172(a)(2)(B) for a loss arising after 2017, which every loss in a run does).
 */
export function nolDeductionFor(opening, base, limitShare = 0.80) {
  return Math.min(Math.max(0, opening), limitShare * Math.max(0, base));
}

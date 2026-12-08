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
 * "What changed here?" for a chart point (issue #692).
 *
 * Reads the run's journal between two chart samples and totals the numeric changes the
 * reducers made, per (event, action, field), largest first. The question it answers is the
 * one behind a sudden jump: which events moved this number, and by how much.
 *
 * A charted path that reducers write directly (an account balance) is matched by its own
 * field and anything under it. A derived figure (anything under `metrics.`, such as net worth
 * or net liquidity) is written by no reducer, so for it the explainer falls back to what
 * such figures are made of: the top-level balances and values of state records. Those deltas
 * are in each record's own currency, so a mixed-currency list is a ranking, not a sum.
 *
 * Only reducer changes are in the journal (#823): a handler's in-place write is not listed.
 */

/** A record's own money leaf: `usStockAccount.balance`, `house.value`, `house.mortgageBalance`. */
const RECORD_MONEY_FIELD = /^[^.]+\.(balance|value|mortgageBalance)$/;

const isDerived = (path) => path.startsWith('metrics.');

/**
 * @param {Array<object>} entries  journal entries ({date, event, action, stateDiff})
 * @param {object} opts
 * @param {number} opts.fromMs     exclusive lower bound (the previous sample)
 * @param {number} opts.toMs       inclusive upper bound (the clicked sample)
 * @param {string[]} [opts.paths]  the charted paths; empty = record money fields only
 * @param {number} [opts.limit=12]
 * @returns {{rows: Array<{event: string, action: string, field: string, delta: number,
 *   count: number, firstMs: number, lastMs: number}>, more: number, entryCount: number,
 *   byRecordFields: boolean}}
 */
export function explainChanges(entries, { fromMs, toMs, paths = [], limit = 12 } = {}) {
  const direct  = paths.filter(p => !isDerived(p));
  const byRecordFields = direct.length === 0 || paths.some(isDerived);
  const matches = (field) =>
    direct.some(p => field === p || field.startsWith(`${p}.`))
    || (byRecordFields && RECORD_MONEY_FIELD.test(field));

  const groups = new Map();
  let entryCount = 0;
  for (const e of entries ?? []) {
    const t = new Date(e?.date).getTime();
    if (!(t > fromMs && t <= toMs) || !Array.isArray(e.stateDiff)) continue;
    let hit = false;
    for (const d of e.stateDiff) {
      if (!matches(d.field)) continue;
      const delta = Number.isFinite(d.delta) ? d.delta
        : (typeof d.after === 'number' && typeof d.before === 'number' ? d.after - d.before : null);
      if (!Number.isFinite(delta) || delta === 0) continue;
      hit = true;
      const event  = e.event?.name ?? e.event?.type ?? '?';
      const action = e.action?.name ?? e.action?.type ?? '?';
      const key = `${event}\u0000${action}\u0000${d.field}`;
      const g = groups.get(key) ?? { event, action, field: d.field, delta: 0, count: 0, firstMs: t, lastMs: t };
      g.delta += delta;
      g.count += 1;
      g.firstMs = Math.min(g.firstMs, t);
      g.lastMs  = Math.max(g.lastMs, t);
      groups.set(key, g);
    }
    if (hit) entryCount++;
  }
  const all = [...groups.values()].filter(g => Math.abs(g.delta) > 1e-9)
    .sort((a, b) => Math.abs(b.delta) - Math.abs(a.delta) || a.field.localeCompare(b.field));
  return { rows: all.slice(0, limit), more: Math.max(0, all.length - limit), entryCount, byRecordFields };
}

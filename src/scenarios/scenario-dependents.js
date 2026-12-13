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
 * Authoring `cfg.dependents` — design 144 phase 1, the write half of the dependents table.
 * One store, like `cfg.residencyMoves` (`scenario-residency-moves.js`): `serializeScenario`
 * reads `scenario.dependents` off the active record, and the loader validates it on Rebuild.
 */

import { validateDependents, dependentDay } from '../finance/dependents.js';

/** The scenario's dependents, in authored order, never null. */
export function listScenarioDependents(scenario) {
  return Array.isArray(scenario?.dependents) ? scenario.dependents : [];
}

/** An id not already in `rows`: `dep1`, `dep2`, … (no dot, like every record id). */
export function nextDependentId(rows) {
  const used = new Set((rows ?? []).map(r => r?.id));
  let n = 1;
  while (used.has(`dep${n}`)) n++;
  return `dep${n}`;
}

/**
 * One row as it is stored: dates as 'YYYY-MM-DD', and an optional field only when it says
 * something, so a plain child is `{ id, name, birthDate, relationship }` plus what differs
 * from the defaults (a US citizen, an SSN when a citizen, no student years, not disabled, no
 * care cost).
 */
function storedRow(r, id) {
  const usCitizen = r.usCitizen !== false;
  const ssnDefault = usCitizen;
  const from  = dependentDay(r.fromDate);
  const until = dependentDay(r.untilDate);
  const student = r.studentThroughYear === '' || r.studentThroughYear == null
    ? null : Number(r.studentThroughYear);
  const care = r.careExpenseAnnual === '' || r.careExpenseAnnual == null
    ? null : Number(r.careExpenseAnnual);
  return {
    id,
    ...(r.name ? { name: String(r.name) } : {}),
    birthDate:    dependentDay(r.birthDate) ?? r.birthDate ?? null,
    relationship: r.relationship,
    ...(usCitizen ? {} : { usCitizen: false }),
    ...(r.hasSsn == null || r.hasSsn === ssnDefault ? {} : { hasSsn: r.hasSsn === true }),
    ...(student == null ? {} : { studentThroughYear: student }),
    ...(r.disabled === true ? { disabled: true } : {}),
    ...(from  ? { fromDate: from } : {}),
    ...(until ? { untilDate: until } : {}),
    ...(care ? { careExpenseAnnual: care } : {}),
  };
}

/**
 * Replace the scenario's dependents with `rows`, after the loader's own checks — a table the
 * loader would refuse is refused here, where it can still be fixed. Rows are written sorted
 * by birth date. An empty table removes the key, so a plan without dependents carries
 * nothing and round-trips unchanged (design 144 §6.3).
 *
 * @param {object}        scenario  the active scenario record; its `dependents` is replaced
 * @param {Array<object>} rows
 * @returns {string[]} the problems; empty when the rows were written
 */
export function replaceScenarioDependents(scenario, rows) {
  const taken = (rows ?? []).filter(r => r?.id).map(r => ({ id: r.id }));
  const next = (rows ?? []).map(r => {
    const id = r.id || nextDependentId(taken);
    if (!r.id) taken.push({ id });
    return storedRow(r, id);
  }).sort((a, b) => String(a.birthDate ?? '').localeCompare(String(b.birthDate ?? '')));
  const errors = validateDependents(next);
  if (errors.length > 0) return errors;
  if (next.length > 0) scenario.dependents = next;
  else delete scenario.dependents;
  return [];
}

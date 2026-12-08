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
 * Authoring `cfg.residencyMoves` — design 143 phase 1a, the write half of the residency-moves
 * table. One store, like `cfg.jobs` (`scenario-jobs.js`): `serializeScenario` reads
 * `scenario.residencyMoves` off the active record, and the loader validates it on Rebuild.
 */

import { validateResidencyMoves, moveDay } from '../finance/residency-moves.js';
import { scenarioParamValues } from '../finance/param-schema-utils.js';

/** The scenario's moves, in authored order, never null. */
export function listScenarioResidencyMoves(scenario) {
  return Array.isArray(scenario?.residencyMoves) ? scenario.residencyMoves : [];
}

/** An id not already in `rows`: `move1`, `move2`, … (no dot: it is a param-key segment). */
export function nextResidencyMoveId(rows) {
  const used = new Set((rows ?? []).map(r => r?.id));
  let n = 1;
  while (used.has(`move${n}`)) n++;
  return `move${n}`;
}

/**
 * Replace the scenario's moves with `rows`, after the loader's own checks — a table the
 * loader would refuse is refused here, where it can still be fixed. Rows are written sorted by
 * date, with the date as 'YYYY-MM-DD' and `usState` kept only on a move to the US. An empty
 * table removes the key, so a plan without moves carries nothing.
 *
 * @param {object}        scenario  the active scenario record; its `residencyMoves` is replaced
 * @param {Array<object>} rows
 * @returns {string[]} the problems; empty when the rows were written
 */
export function replaceScenarioResidencyMoves(scenario, rows) {
  const ids = [];
  const next = (rows ?? []).map(r => {
    const id = r.id || nextResidencyMoveId([...ids.map(i => ({ id: i })), ...(rows ?? [])]);
    ids.push(id);
    return {
      id,
      date:    moveDay(r.date),
      country: r.country,
      ...(r.country === 'US' && r.usState ? { usState: r.usState } : {}),
      // Design 143 phase 2 — the s104-165 electors, on a departure only.
      ...(r.country === 'US' && Array.isArray(r.i1Electors) && r.i1Electors.length > 0
        ? { i1Electors: [...r.i1Electors] } : {}),
    };
  }).sort((a, b) => (a.date ?? '').localeCompare(b.date ?? ''));
  const params = scenarioParamValues(scenario);
  const errors = validateResidencyMoves(next, {
    startingResidency: params.startingResidency ?? 'US',
    legacyMoveDate:    params.moveDate ?? null,
    simStart:          scenario?.simStart ?? null,
    personIds:         Array.isArray(scenario?.persons) ? scenario.persons.map(p => p.id) : null,
  });
  if (errors.length > 0) return errors;
  if (next.length > 0) scenario.residencyMoves = next;
  else delete scenario.residencyMoves;
  return [];
}

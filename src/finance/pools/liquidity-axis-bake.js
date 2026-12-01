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
 * BAKING a leg-C axis value into the authored graph (issue #798).
 *
 * The three leg-C families — `pool.<id>.targetScale`, `gate.<id>.threshold|dwell` and
 * `shape.<id>.yearShift` — are RUNNER-ONLY. They live in the flat bag while an MC path, an
 * optimizer rollout or a grid cell injects them, and the resolver overlays them on a copy of
 * the graph. The plan's own pool sizes, gate thresholds and switch years have ONE authority:
 * `liquidityGraph`, `liquidityShapes` and `liquidityGraphSchedule` (design 110 §10.3).
 *
 * So a value that has to OUTLIVE a run — a study arm handed over as a plan (`buildVariant`), or
 * an old file saved with one of these keys in `cfg.params` — is folded into those three params
 * with the resolver's own overlay functions, in the resolver's own order, and the key goes. Before
 * this, the loader kept the key and reset it to its identity default, so the arm ran the plan's
 * value in the app and after any reload with nothing saying so.
 *
 * Equivalence with the lever is by construction: the same scaler, the same gate overlay and the
 * same shift, applied to the same raw objects the resolver would have applied them to. The one
 * place two products are taken is a pool that a dated `liquidityTargetSchedule` row also scales:
 * the resolver multiplies the two factors and then the target, a baked graph multiplies the
 * target twice. Each product is trimmed to 12 significant figures, so the two can differ in the
 * last of those digits.
 */
import { poolTargetScalesFrom, scaleRawPoolGraph, scaleRawPoolShapes, parsePoolTargetScaleKey }
  from './pool-target-scale.js';
import { gateOverridesFrom, applyGateOverridesToGraph, applyGateOverridesToShapes, parseGateAxisKey }
  from './pool-gate-axis.js';
import { shapeYearShiftsFrom, applyShapeYearShifts, parseShapeYearShiftKey }
  from './pool-shape-year-axis.js';

/** The three params a leg-C value bakes into. */
export const LIQUIDITY_AXIS_TARGET_PARAMS = Object.freeze(
  ['liquidityGraph', 'liquidityShapes', 'liquidityGraphSchedule']);

/** True for a `pool.` / `gate.` / `shape.` axis key the resolver would read. */
export function isLiquidityAxisKey(key) {
  return parsePoolTargetScaleKey(key) != null
      || parseGateAxisKey(key) != null
      || parseShapeYearShiftKey(key) != null;
}

/** The overlay the resolver applies, over all three params at once. */
function overlay(graphs, bag) {
  const scales = poolTargetScalesFrom(bag);
  const gates  = gateOverridesFrom(bag);
  return {
    // Scale first, then gates — `_overlayRawGraph`'s order.
    liquidityGraph:  applyGateOverridesToGraph(scaleRawPoolGraph(graphs.liquidityGraph, scales), gates),
    // Baked RAW, deltas and all: this writes the authored param, and the overlay is per pool /
    // per flow by id while a delta replaces a pool or flow WHOLE by id, so baking a delta and
    // expanding it is expanding then overlaying (BAKE-1b pins it).
    liquidityShapes: applyGateOverridesToShapes(scaleRawPoolShapes(graphs.liquidityShapes, scales), gates),   // shapes: raw-ok (authored value; overlay commutes with expansion)
    liquidityGraphSchedule: applyShapeYearShifts(graphs.liquidityGraphSchedule, shapeYearShiftsFrom(bag)),
  };
}

const changedAny = (before, after) =>
  LIQUIDITY_AXIS_TARGET_PARAMS.some(k => after[k] !== before[k]);

/**
 * Fold leg-C axis values into the authored graph params.
 *
 * Pure: neither argument is written to, and every overlay returns the caller's own object for a
 * value that changes nothing, so an identity value bakes to the very same objects.
 *
 * @param {{liquidityGraph?:object, liquidityShapes?:object, liquidityGraphSchedule?:Array}} graphs
 *        the three params as authored
 * @param {Object<string, *>} axes  axis key → value; keys that are not leg-C axes are ignored
 * @returns {{ graphs: object, moved: string[], ignored: string[] }}
 *          `graphs` — the three params after baking (unchanged ones are the same objects);
 *          `moved` — the keys whose value changed the plan (the ones worth telling the author
 *          about); `ignored` — leg-C keys that changed nothing (identity, or an id the graph
 *          does not carry)
 */
export function bakeLiquidityAxes(graphs, axes) {
  const bag = {};
  for (const [k, v] of Object.entries(axes ?? {})) if (isLiquidityAxisKey(k)) bag[k] = v;
  const before = {
    liquidityGraph:         graphs?.liquidityGraph,
    liquidityShapes:        graphs?.liquidityShapes,
    liquidityGraphSchedule: graphs?.liquidityGraphSchedule,
  };
  const moved = [];
  const ignored = [];
  for (const [k, v] of Object.entries(bag)) {
    (changedAny(before, overlay(before, { [k]: v })) ? moved : ignored).push(k);
  }
  return { graphs: overlay(before, bag), moved, ignored };
}

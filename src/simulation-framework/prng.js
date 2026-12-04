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
 * The project's one pseudo-random generator: canonical Mulberry32 (#825).
 *
 * Every seeded draw goes through here: the in-run cursor (`Simulation.createRNG`), the
 * (seed, label, year) substreams (`keyedRng`), and the solvers (`makeSeededRng`). Changing
 * generator is a one-file change, but it would move every stochastic path and every golden.
 *
 * The step is written ONCE, in `mulberry32Cursor`, and it keeps its state on a host object
 * rather than in a closure. `Simulation` passes itself: snapshot/restore, the undo log,
 * `clone()`, the optimizer and the MPC cockpit read and write `sim.rngState`, which is how
 * rewind and replay redraw the same numbers. `mulberry32` gives the cursor a private host.
 *
 * Two measured constraints shape the step (#825, ns per draw, best of 5 × 20M):
 *
 * - The state is a SIGNED int32 (`| 0`). The old copies did `Math.trunc(s + 0x6D2B79F5)`, so
 *   the state grew as a double: same output until draw 4,917,759 (2^53 / 0x6D2B79F5), after
 *   which the addition was no longer exact. Unsigned (`>>> 0`) would also bound it, but half
 *   its values exceed int32, so V8 boxes a heap number on every store: 6.6 ns against 1.6 ns
 *   for the old code. Signed int32 measures 1.0 ns. The output is identical either way,
 *   because the mixing below reads its input mod 2^32.
 * - The step is inline, not a helper called per draw: calling small imported functions
 *   measured 2.3–3.3 ns.
 *
 * A state saved by the old code (a large double, below 2^53) is reduced mod 2^32 on its next
 * advance, so it continues the same sequence.
 */

/**
 * A generator whose state lives at `host.rngState`, read and written on every draw.
 *
 * @param {{ rngState: number }} host  the seed is the host's current `rngState`
 * @returns {() => number} a uniform [0,1) generator
 */
export function mulberry32Cursor(host) {
  return () => {
    const s = host.rngState + 0x6D2B79F5 | 0;
    host.rngState = s;
    let t = Math.imul(s ^ s >>> 15, 1 | s);
    t ^= t + Math.imul(t ^ t >>> 7, 61 | t);
    return ((t ^ t >>> 14) >>> 0) / 4294967296;
  };
}

/**
 * A generator that keeps its own state.
 *
 * @param {number} seed
 * @returns {() => number} a uniform [0,1) generator
 */
export function mulberry32(seed) {
  return mulberry32Cursor({ rngState: seed });
}

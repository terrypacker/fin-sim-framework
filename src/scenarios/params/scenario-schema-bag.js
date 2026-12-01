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
 * Fill a `buildDefaultConfig()` bag with every scenario-class param it leaves unset (issue #802).
 *
 * The app's prebuilt carries the scenario schema in `cfg.params` from registration, so its first
 * load cascades every schema param (e.g. `drawdownStrategy` → owner-banded account priorities).
 * A headless `buildDefaultConfig()` cfg carried only the keys the enumerated block named, so the
 * cascade never ran: every headless run (MC/Opt fallback, the labs, the test harness) drew
 * accounts in a different order from the app's default, and a save of it reloaded differently
 * once `_mergeParamSchema` had materialized the missing schema defaults.
 *
 * The value is the one the config was BUILT with — the caller's (already merged into `p`) when it
 * passed one, else the schema default — never a bare schema default over a value the records were
 * built from, which the cascade would then write back over them.
 *
 * @param {object} parameters  the bag being built (mutated and returned)
 * @param {Array}  schema      the scenario class's `getParamSchema()`
 * @param {object} p           the merged defaults + caller params the records were built from
 */
export function fillScenarioSchemaBag(parameters, schema, p = {}) {
  for (const s of schema ?? []) {
    if (parameters[s.key] !== undefined) continue;
    const v = p[s.key] !== undefined ? p[s.key] : s.defaultValue;
    if (v === undefined) continue;
    // The params→parameters sync hands Date params over as Dates; match it.
    parameters[s.key] = (s.type === 'Date' && v && !(v instanceof Date)) ? new Date(v) : v;
  }
  return parameters;
}

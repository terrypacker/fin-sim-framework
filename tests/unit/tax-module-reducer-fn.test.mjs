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
 * #857 — the tax dispatchers resolve a handler through BaseTaxModule.reducerFn(), which builds
 * the module's handler Map once. getReducerFns() still builds a fresh Map on every call.
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { UsTaxModule2026 } from '../../src/finance/tax/us/us-tax-module-2026.js';
import { AuTaxModule2027 } from '../../src/finance/tax/au/au-tax-module-2027.js';

for (const Module of [UsTaxModule2026, AuTaxModule2027]) {
  test(`${Module.name}.reducerFn: one Map per instance, the same action types as getReducerFns()`, () => {
    const m = new Module();
    const types = [...m.getReducerFns().keys()];
    assert.ok(types.length > 0);
    for (const t of types) {
      assert.equal(typeof m.reducerFn(t), 'function', t);
      assert.equal(m.reducerFn(t), m.reducerFn(t), `${t}: the same closure on every call`);
    }
    assert.equal(m.reducerFn('NOT_A_TAX_ACTION'), undefined);
    // A second instance builds its own handlers.
    assert.notEqual(new Module().reducerFn(types[0]), m.reducerFn(types[0]));
  });
}

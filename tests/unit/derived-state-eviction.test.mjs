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
 * derived-state-eviction.test.mjs — issue #900: a setting switched off stays off in a run
 * booted from a plan saved while it was on.
 *
 *   - save with the setting on, switch it off, reload: the compiled key is gone;
 *   - every listed key, left stale in a saved plan, is evicted or recompiled;
 *   - a param that makes a state key come or go must have that key on the list.
 */

import { test, describe } from 'node:test';
import assert             from 'node:assert/strict';

import { TOOLSET_DERIVED_STATE_KEYS } from '../../src/scenarios/scenario-loader.js';
import { loadScenarioSim }            from '../helpers/scenario-harness.js';

const SPAN = { simStart: '2026-01-01', simEnd: '2027-01-01' };

/** Load, and capture what a save would write as `initialState`. */
function load(params = {}, savedState = null) {
  let cfg;
  const { sim } = loadScenarioSim({
    params, ...SPAN, telemetry: 'off',
    mutateCfg: (c) => { cfg = c; if (savedState) c.initialState = structuredClone(savedState); },
  });
  return { sim, cfg, saved: cfg.initialState };
}

describe('a setting switched off after a save', () => {
  const CASES = [
    ['auForexBalanceElection', true, false, 'auForexElectionAccounts'],
    ['auRmdTreatment', 'ART18_EARNINGS_ONLY', 'ART18_FULL', 'auRmdTreatment'],
    ['auI1RetirementAccounts', false, true, 'auI1RetirementAccounts'],
    ['drawdownSecurityOrder', ['any-security'], [], 'drawdownSecurityOrder'],
  ];
  for (const [param, on, off, key] of CASES) {
    test(param, () => {
      const { saved } = load({ [param]: on });
      assert.ok(key in saved, `the control: on compiles ${key}`);
      assert.ok(key in load({ [param]: on }, saved).sim.state, 'still on after a reload');
      assert.equal(key in load({ [param]: off }, saved).sim.state, false);
    });
  }
});

test('a stale copy of any listed key never reaches the run', () => {
  const clean = load();
  const stale = Object.fromEntries(TOOLSET_DERIVED_STATE_KEYS.map(k => [k, { stale: true }]));
  const { sim } = load({}, { ...clean.saved, ...stale });
  for (const k of TOOLSET_DERIVED_STATE_KEYS) {
    assert.deepEqual(sim.state[k], clean.sim.state[k], k);
    assert.equal(k in sim.state, k in clean.sim.state, k);
  }
});

test('every state key that a param switches on or off is on the list', () => {
  const { cfg, saved } = load();
  const base = new Set(Object.keys(saved));
  const seen = new Set();
  const missing = new Set();
  let variants = 0;
  for (const p of cfg.params) {
    const options = (p.options ?? []).map(o => o?.value ?? o);
    const alternatives = typeof p.value === 'boolean' ? [!p.value]
      : (typeof p.value === 'string' ? options.filter(o => o !== p.value) : []);
    for (const value of alternatives) {
      let keys;
      // A choice that needs another setting beside it is refused by the compiler; skip it.
      try { keys = new Set(Object.keys(load({ [p.name]: value }).saved)); } catch { continue; }
      variants++;
      for (const k of new Set([...base, ...keys])) {
        if (base.has(k) === keys.has(k)) continue;
        seen.add(k);
        if (!TOOLSET_DERIVED_STATE_KEYS.includes(k)) missing.add(`${k} (${p.name})`);
      }
    }
  }
  assert.ok(variants > 30, `the survey ran: ${variants} variants`);
  assert.ok(seen.has('auForexElectionAccounts'), 'the control: it sees a known conditional key');
  assert.deepEqual([...missing], []);
});

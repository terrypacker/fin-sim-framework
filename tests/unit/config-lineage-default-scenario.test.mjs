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
 * config-lineage-default-scenario.test.mjs — #845.
 *
 * Highlight Lineage (#225) draws a reducer's causal chain on the config graph, which is only
 * a connected path when every step the run took has a config edge: an event HANDLED_BY its
 * handler, a handler or reducer GENERATES_ACTION for what it emits. An emission nobody
 * declared breaks the path silently, so this runs the default scenario to its end and checks
 * the latest run of every reducer. A failure names the missing edge; declare the type in that
 * handler's or reducer's `generatedActionTypes` (or link the handler to its event).
 */

import { test } from 'node:test';
import assert   from 'node:assert/strict';

import { IntlRetirementScenario } from '../../src/scenarios/intl-retirement-scenario.js';
import { ServiceRegistry }        from '../../src/services/service-registry.js';
import { BaseScenario }           from '../../src/scenarios/base-scenario.js';
import { ScenarioLoader }         from '../../src/scenarios/scenario-loader.js';

test('every reducer the default scenario runs has a connected config lineage', () => {
  ServiceRegistry.resetAll();
  const services = ServiceRegistry.getInstance();
  const cfg = IntlRetirementScenario.buildDefaultConfig();
  const scenario = new BaseScenario({
    context: services.simulationContext, initialState: cfg.initialState ?? {},
    simStart: new Date(cfg.simStart), simEnd: new Date(cfg.simEnd),
  });
  scenario.buildSim({ telemetry: 'full' });
  new ScenarioLoader().load(cfg, services);
  const { log, warn } = console;
  console.log = () => {}; console.warn = () => {};
  try { scenario.sim.stepTo(new Date(cfg.simEnd)); }
  finally { console.log = log; console.warn = warn; }

  const q = services.graphQueryApi, g = services.graph;
  const latest = new Map();
  for (const n of q.getByLayer('execution')) if (n.kind === 'reducer') latest.set(n.definitionId, n);
  assert.ok(latest.size > 50, `the default scenario should run most reducers, ran ${latest.size}`);

  const gaps = [];
  for (const inst of latest.values()) {
    const ids = q.configLineage(inst.id);
    for (let i = 1; i < ids.length; i++) {
      if (!g.getOutgoing(ids[i - 1]).some(e => e.to === ids[i])) {
        gaps.push(`${g.getNode(inst.definitionId)?.name}: ${g.getNode(ids[i - 1])?.name} → ${g.getNode(ids[i])?.name}`);
      }
    }
  }
  assert.deepStrictEqual(gaps, []);
});

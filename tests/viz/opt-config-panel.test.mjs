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
 * opt-config-panel.test.mjs
 *
 * Covers the design-38 Solver selector + per-solver option block on the
 * Optimization panel: solver list, dynamic option rendering from optionSchema,
 * getConfig() returning solverKey/solverOptions, and the candidate badge that
 * reads "exhaustive" for GRID and "≤ N evaluations" for budgeted solvers.
 *
 * Run with: npm run test:viz
 */

import { OptConfigPanel } from '../../src/visualization/optimization/opt-config-panel.js';

function makePanel() {
  const container = document.createElement('div');
  document.body.appendChild(container);
  return { container, panel: new OptConfigPanel(container) };
}

function selectSolver(container, key) {
  const sel = container.querySelector('.opt-solver-select');
  sel.value = key;
  sel.dispatchEvent(new Event('change'));
  return sel;
}

describe('OptConfigPanel — Objective grouping (Die-With-Target family)', () => {
  test('collapses the family into one option with Basis/Terminal sub-selects', () => {
    const { container, panel } = makePanel();
    const objSel = container.querySelector('.opt-objective-select');
    const keys = [...objSel.options].map(o => o.value);
    expect(keys).toEqual(expect.arrayContaining(['family:DIE_WITH_TARGET', 'MAX_NET_WORTH']));
    expect(keys).not.toContain('CRRA_DIE_WITH_TARGET');     // grouped, not flat
    panel.destroy();
  });

  test('getConfig resolves the family + axes to the concrete objective key', () => {
    const { container, panel } = makePanel();
    const objSel = container.querySelector('.opt-objective-select');
    objSel.value = 'family:DIE_WITH_TARGET';
    objSel.dispatchEvent(new Event('change'));

    const axes = container.querySelector('.opt-objective-axes');
    expect(axes.style.display).not.toBe('none');           // shown for a family goal
    container.querySelector('.opt-axis-running').value = 'crra';
    container.querySelector('.opt-axis-scope').value   = 'liquid';
    container.querySelector('.opt-axis-basis').value   = 'nominal';

    expect(panel.getConfig().objectiveKey).toBe('CRRA_DIE_WITH_TARGET_LIQUID');

    // Tax-basis → after-tax resolves to the after-tax variant.
    container.querySelector('.opt-axis-basis').value = 'afterTax';
    expect(panel.getConfig().objectiveKey).toBe('CRRA_DIE_WITH_TARGET_AFTERTAX_LIQUID');

    // A standalone goal hides the axes and resolves directly.
    objSel.value = 'MAX_NET_WORTH';
    objSel.dispatchEvent(new Event('change'));
    expect(axes.style.display).toBe('none');
    expect(panel.getConfig().objectiveKey).toBe('MAX_NET_WORTH');
    panel.destroy();
  });
});

describe('OptConfigPanel — Solver selector', () => {
  test('renders a Solver select populated from SOLVER_REGISTRY', () => {
    const { container, panel } = makePanel();
    const sel = container.querySelector('.opt-solver-select');
    expect(sel).toBeTruthy();
    const keys = [...sel.options].map(o => o.value);
    expect(keys).toEqual(expect.arrayContaining(['GRID', 'PATTERN_SEARCH', 'RANDOM', 'SIMULATED_ANNEALING']));
    panel.destroy();
  });

  test('GRID has no option knobs and an exhaustive candidate badge', () => {
    const { container, panel } = makePanel();
    expect(container.querySelectorAll('.opt-solver-options .node-field').length).toBe(0);
    expect(container.querySelector('.opt-count-label').textContent).toMatch(/exhaustive/);
    expect(panel.getConfig().solverKey).toBe('GRID');
    panel.destroy();
  });

  test('selecting a budgeted solver renders its option knobs and a budget badge', () => {
    const { container, panel } = makePanel();
    selectSolver(container, 'RANDOM');

    const fields = container.querySelectorAll('.opt-solver-options .node-field');
    expect(fields.length).toBeGreaterThan(0);

    const cfg = panel.getConfig();
    expect(cfg.solverKey).toBe('RANDOM');
    expect(cfg.solverOptions.budget).toBe(64);     // schema default, coerced to Number
    expect(cfg.solverOptions.seed).toBe(1);
    expect(cfg.solverOptions.sampling).toBe('lhs'); // Enum default
    expect(container.querySelector('.opt-count-label').textContent).toMatch(/evaluation/);
    panel.destroy();
  });

  test('editing a numeric option updates the budget badge', () => {
    const { container, panel } = makePanel();
    selectSolver(container, 'SIMULATED_ANNEALING');

    // Enable a wide variable (unique paramKey so no saved-state collision with a
    // default config) so the exhaustive grid exceeds the budget.
    panel.setVariables([
      { paramKey: 'zzzWideVar', label: 'Wide Var', group: 'Test',
        type: 'integer', min: 0, max: 199, step: 1, enabled: true },
    ]);

    // Find the budget input and set it small.
    const budgetField = [...container.querySelectorAll('.opt-solver-options .node-field')]
      .find(f => /Max Evaluations/.test(f.querySelector('label').textContent));
    const input = budgetField.querySelector('input');
    input.value = '25';
    input.dispatchEvent(new Event('input'));

    expect(panel.getConfig().solverOptions.budget).toBe(25);
    expect(container.querySelector('.opt-count-label').textContent).toMatch(/≤ 25 evaluations/);
    panel.destroy();
  });

  test('getConfig still returns the objective and search-space configs', () => {
    const { panel } = makePanel();
    const cfg = panel.getConfig();
    expect(cfg.objectiveKey).toBeTruthy();
    expect(Array.isArray(cfg.optimizationConfigs)).toBe(true);
    expect(cfg).toHaveProperty('candidateCount');
    panel.destroy();
  });
});

describe('OptConfigPanel — design 114 §16: INERT levers and the Liquidity Pools note', () => {
  const INERT = { param: 'drawdownWeight::ira', kind: 'inert', severity: 'warn',
                  message: 'A liquidity graph compiles the drawdown order (design 97 §12), so …' };

  test('a lever the cockpit calls INERT is tagged, with the gate’s sentence, and stays selectable', () => {
    const { container, panel } = makePanel();
    panel.setVariables([
      { paramKey: 'drawdownWeight::ira', label: 'Drawdown Weight — IRA', group: 'Spending',
        type: 'integer', min: 0, max: 4, step: 1, enabled: false, problems: [INERT] },
      { paramKey: 'zzzOther', label: 'Other', group: 'Spending', type: 'integer', min: 0, max: 1, step: 1 },
    ]);
    const tags = container.querySelectorAll('[data-id="opt-var-inert"]');
    expect(tags.length).toBe(1);
    expect(tags[0].title).toBe(INERT.message);
    expect(tags[0].closest('.opt-var-row').querySelector('input[type="checkbox"]').disabled).toBe(false);
    panel.destroy();
  });

  test('the run warning is set, shown, and cleared', () => {
    const { container, panel } = makePanel();
    panel.setRunWarning('1 lever is INERT on this plan');
    const w = container.querySelector('.opt-warning');
    expect(w.hidden).toBe(false);
    expect(w.textContent).toMatch(/INERT/);
    panel.setRunWarning(null);
    expect(w.hidden).toBe(true);
    panel.destroy();
  });

  test('the Liquidity Pools group says where gate levers come from — until it has one', () => {
    const { container, panel } = makePanel();
    const pool = { paramKey: 'pool.cash.targetScale', label: "Pool 'cash' target ×", group: 'Liquidity Pools',
                   type: 'float', min: 0.5, max: 2, step: 0.25 };
    panel.setVariables([pool]);
    expect(container.querySelector('[data-id="sweep-group-note"]').textContent).toMatch(/Search id/);
    panel.setVariables([pool, { paramKey: 'gate.harvest.threshold', label: 'Gate harvest', group: 'Liquidity Pools',
                                type: 'float', min: 0, max: 0.2, step: 0.05 }]);
    expect(container.querySelector('[data-id="sweep-group-note"]')).toBeNull();
    panel.destroy();
  });
});

describe('OptConfigPanel — enum values can be left out (#537)', () => {
  const lever = () => ({ paramKey: 'testEnumLever', label: 'Test Enum Lever', type: 'enum',
    enabled: true, values: ['TAX_EFFICIENT', 'PRO_RATA', 'PRIORITY'] });

  test('clicking a pill drops its value from getConfig and the candidate count', () => {
    const { container, panel } = makePanel();
    panel.setVariables([lever()]);
    const pills = [...container.querySelectorAll('[data-id="opt-enum-pill"]')];
    expect(pills.map(p => p.textContent)).toEqual(['TAX_EFFICIENT', 'PRO_RATA', 'PRIORITY']);
    pills[1].click();
    expect(pills[1].classList.contains('opt-enum-pill--off')).toBe(true);
    const cfg = panel.getConfig();
    expect(cfg.optimizationConfigs[0].values).toEqual(['TAX_EFFICIENT', 'PRIORITY']);
    expect(cfg.optimizationConfigs[0].enabled).toBe(true);
    expect(cfg.candidateCount).toBe(2);
    expect(container.querySelector('.opt-var-count').textContent).toBe('2v');
    pills[1].click();                                             // back in
    expect(panel.getConfig().optimizationConfigs[0].values).toEqual(['TAX_EFFICIENT', 'PRO_RATA', 'PRIORITY']);
    panel.destroy();
  });

  test('the last value cannot be left out, and the choice survives a variable refresh', () => {
    const { container, panel } = makePanel();
    panel.setVariables([lever()]);
    let pills = [...container.querySelectorAll('[data-id="opt-enum-pill"]')];
    pills.forEach(p => p.click());
    expect(panel.getConfig().optimizationConfigs[0].values).toEqual(['PRIORITY']);
    panel.setVariables([lever()]);
    pills = [...container.querySelectorAll('[data-id="opt-enum-pill"]')];
    expect(pills.map(p => p.classList.contains('opt-enum-pill--off'))).toEqual([true, true, false]);
    expect(panel.getConfig().optimizationConfigs[0].values).toEqual(['PRIORITY']);
    panel.destroy();
  });
});

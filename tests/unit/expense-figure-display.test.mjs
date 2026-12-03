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
 * expense-figure-display.test.mjs — the household expense figure in a real or converted
 * display.
 *
 * `monthlyExpenses` is indexed at the RESIDENCE country's rate (InflationAdjustReducer)
 * and, under RESIDENCE denomination, re-based at the anchor rather than spot. Tagged as
 * plain USD it was deflated by US CPI and converted at spot: an AU resident's real spend
 * read ~45% low on a path where US prices outran AU prices. These pin the fix.
 *
 * EF-1  the residence index chains the rate applied to expenses, across a move.
 * EF-2  expense-figure paths carry priceIndex RESIDENCE + anchor FX; other money does not.
 * EF-3  a real USD display divides an expense figure by RESIDENCE, not the US level.
 * EF-4  an AUD display converts at the anchor (the frozen rebase rate first), not spot.
 * EF-5  a level map without RESIDENCE is a pre-first-advance state: level 1; no map, nominal.
 * EF-6  restateSeries and FieldFormatter carry the type's options through.
 * EF-7  stampExpenseFigure: fixed USD/AUD denomination converts at spot; code follows the handler.
 * EF-8  the loader stamps the code the handler keeps the figure in (AUD for an AU-only plan).
 */

import { test }  from 'node:test';
import assert    from 'node:assert/strict';

import { StateSchemaRegistry, ParameterValueType, EXPENSE_FIGURE_PATHS }
  from '../../src/finance/services/state-schema-registry.js';
import { CurrencyConverter }      from '../../src/finance/fx/currency-converter.js';
import { FieldFormatter }         from '../../src/visualization/state/field-format.js';
import { InflationAdjustReducer } from '../../src/finance/reducers/inflation-adjust-reducer.js';
import { MonthlyExpensesHandler } from '../../src/finance/handlers/monthly-expenses-handler.js';
import { ServiceRegistry }        from '../../src/services/service-registry.js';
import { BaseScenario }           from '../../src/scenarios/base-scenario.js';
import { ScenarioLoader }         from '../../src/scenarios/scenario-loader.js';
import { GOLDEN_SPECS }           from '../helpers/golden-specs.js';
import { buildGoldenCfg }         from '../helpers/golden-harness.js';

const close = (a, b, tol = 1e-9) => assert.ok(Math.abs(a - b) <= tol * Math.max(1, Math.abs(b)), `${a} vs ${b}`);

// US prices doubled, AU prices ×1.25, the expense index ×1.6; spot 0.9 AUD/USD, anchor 1.4.
const LIVE = {
  effectiveExchangeRates: { USD_AUD: 0.9 },
  baseExchangeRates:      { USD_AUD: 1.5 },
  expenseRebaseRates:     { USD_AUD: 1.4 },
  inflationAccumulator:   { US: 2, AU: 1.25, RESIDENCE: 1.6 },
};

function makeReg({ display = 'USD', basis = 'real', state = LIVE } = {}) {
  const reg = new StateSchemaRegistry();
  reg.currencyConverter = new CurrencyConverter();
  reg.displaySettings   = { displayCurrency: display, valueBasis: basis };
  reg.rateStateProvider = () => state;
  return reg;
}

test('EF-1: the residence index chains the rate applied to expenses, across a move', () => {
  const r = new InflationAdjustReducer();
  const ADV = { type: 'US_PERIOD_ADVANCE' };
  let s = {
    expenses: { essential: 6000, discretionary: 4000 }, monthlyExpenses: 10_000,
    people: { primary: { residency: 'US' } },
    inflationRates: { US: 0.05, AU: 0.01 },
    inflationAccumulator: { US: 1, AU: 1, RESIDENCE: 1 },
  };
  s = r.reduce(s, ADV); s = r.reduce(s, ADV);
  s = { ...s, people: { primary: { residency: 'AU' } } };     // the move
  s = r.reduce(s, ADV); s = r.reduce(s, ADV);
  close(s.inflationAccumulator.RESIDENCE, 1.05 ** 2 * 1.01 ** 2);
  // The figure the spending rule never touched is flat in its own index's terms ...
  close(s.monthlyExpenses / s.inflationAccumulator.RESIDENCE, 10_000);
  // ... and in neither country's (the US level kept compounding at 5% after the move).
  assert.ok(Math.abs(s.monthlyExpenses / s.inflationAccumulator.US - 10_000) > 100);
});

test('EF-1b: a state saved before the index existed starts it at 1', () => {
  const s = new InflationAdjustReducer().reduce({
    monthlyExpenses: 100, people: { p: { residency: 'US' } },
    inflationRates: { US: 0.03 }, inflationAccumulator: { US: 1 },
  }, { type: 'US_PERIOD_ADVANCE' });
  close(s.inflationAccumulator.RESIDENCE, 1.03);
});

test('EF-2: expense-figure paths carry the residence index and anchor FX; other money does not', () => {
  const reg = new StateSchemaRegistry();
  for (const p of EXPENSE_FIGURE_PATHS) {
    const vt = reg.resolve(p);
    assert.equal(vt.kind, 'currency', p);
    assert.deepEqual(vt.displayOpts(), { priceIndex: 'RESIDENCE', fxAt: 'anchor' }, p);
  }
  assert.deepEqual(reg.resolve('amortizedSpending.portfolio').displayOpts(), {});
  assert.deepEqual(reg.resolve('metrics.netWorth').displayOpts(), {});
});

test('EF-3: a real USD display divides an expense figure by RESIDENCE, not the US level', () => {
  const reg = makeReg();
  const o = reg.resolve('monthlyExpenses').displayOpts();
  assert.equal(reg.presentForDisplay(16_000, 'USD', { ...o, at: 'live' }).value, 10_000);
  assert.equal(reg.presentForDisplay(16_000, 'USD', { at: 'live' }).value, 8_000);   // plain USD: US level
  assert.equal(reg.format('monthlyExpenses', 16_000, { at: 'live' }), reg.format('monthlyExpenses', 10_000));
  // A dated instant asks the price-level source for RESIDENCE.
  const asked = [];
  reg.priceLevelSource = { levelAt: (ts, cc) => { asked.push(cc); return 1.6; } };
  assert.equal(reg.presentForDisplay(16_000, 'USD', { ...o, at: Date.UTC(2050, 0, 1) }).value, 10_000);
  assert.deepEqual(asked, ['RESIDENCE']);
});

test('EF-4: an AUD display converts an expense figure at the anchor, not spot', () => {
  const nominal = makeReg({ display: 'AUD', basis: 'nominal' });
  const o = nominal.resolve('monthlyExpenses').displayOpts();
  // The frozen rebase rate (1.4) wins over the authored anchor (1.5); spot (0.9) is not used.
  close(nominal.presentForDisplay(1000, 'USD', o).value, 1400);
  close(nominal.presentForDisplay(1000, 'USD').value, 900);                    // other money: spot
  const noRebase = makeReg({ display: 'AUD', basis: 'nominal', state: { ...LIVE, expenseRebaseRates: undefined } });
  close(noRebase.presentForDisplay(1000, 'USD', o).value, 1500);
  // Real AUD: convert at the anchor, then the residence index (not the AU level).
  const real = makeReg({ display: 'AUD' });
  close(real.presentForDisplay(1600, 'USD', { ...o, at: 'live' }).value, 1400);
  // The state-path hop agrees, and a dated sample that records only spot still uses the anchor.
  assert.equal(nominal.format('monthlyExpenses', 1000), nominal.formatAmount(1400, 'AUD'));
  close(real.presentForDisplay(1600, 'USD', { ...o, state: { effectiveExchangeRates: { USD_AUD: 0.9 } },
    priceLevel: { RESIDENCE: 1.6 } }).value, 1400);
  // No anchor anywhere (a single-country plan): falls back to spot.
  const single = makeReg({ display: 'AUD', basis: 'nominal', state: { effectiveExchangeRates: { USD_AUD: 0.9 } } });
  close(single.presentForDisplay(1000, 'USD', o).value, 900);
});

test('EF-5: no RESIDENCE in a recorded level map is level 1; no map at all stays nominal', () => {
  const reg = makeReg({ state: { inflationAccumulator: { US: 1.03 } } });
  const o = { priceIndex: 'RESIDENCE' };
  const p = reg.presentForDisplay(500, 'USD', { ...o, at: 'live' });
  assert.deepEqual([p.value, p.basis], [500, 'real']);
  assert.equal(reg.presentForDisplay(500, 'USD', { ...o, priceLevel: { US: 1.03 } }).basis, 'real');
  assert.equal(makeReg({ state: { inflationAccumulator: {} } }).presentForDisplay(500, 'USD', { ...o, at: 'live' }).basis, 'nominal');
  assert.equal(makeReg({ state: {} }).presentForDisplay(500, 'USD', { ...o, at: 'live' }).basis, 'nominal');
});

test('EF-6: restateSeries and FieldFormatter carry the type\'s options through', () => {
  const reg = makeReg();
  const levels = { [Date.UTC(2030, 0, 1)]: 1.25, [Date.UTC(2040, 0, 1)]: 2.5 };
  reg.priceLevelSource = { levelAt: (ts, cc) => (cc === 'RESIDENCE' ? levels[ts] : 99) };
  const r = reg.restateSeries([1250, 2500], Object.keys(levels).map(Number), 'USD',
    reg.resolve('monthlyExpenses').displayOpts());
  assert.deepEqual([r.basis, r.values], ['real', [1000, 1000]]);

  const f = new FieldFormatter({ registry: reg });
  assert.equal(f.format('monthlyExpenses', 1600, { priceLevel: LIVE.inflationAccumulator }),
    reg.format('monthlyExpenses', 1000));
  assert.equal(f.format('monthlyExpenses', 1600, { compact: true, priceLevel: LIVE.inflationAccumulator }), '$1k');
  assert.match(f.valueTitle('monthlyExpenses', 1600, { priceLevel: LIVE.inflationAccumulator }), /÷ 1\.6000 price level/);
  const aud = new FieldFormatter({ registry: makeReg({ display: 'AUD' }) });
  assert.match(aud.valueTitle('monthlyExpenses', 1000, {}), /@ 1\.4000 USD→AUD \(anchor\)/);
});

test('EF-7: stampExpenseFigure — fixed USD/AUD converts at spot; RESIDENCE at the anchor in the handler code', () => {
  const reg = new StateSchemaRegistry();
  reg.stampExpenseFigure('AUD', 'RESIDENCE');
  assert.equal(reg.resolve('monthlyExpenses').currencyCode, 'AUD');
  assert.equal(reg.resolve('monthlyExpenses').fxAt, 'anchor');
  reg.stampExpenseFigure('USD', 'AUD');
  assert.equal(reg.resolve('expenses.essential').currencyCode, 'AUD');
  assert.deepEqual(reg.resolve('expenses.essential').displayOpts(), { priceIndex: 'RESIDENCE' });
  // A param's currency stamp keeps the index and FX rule.
  reg.stampExpenseFigure('USD', 'RESIDENCE');
  reg.registerCurrencyPaths(['monthlyExpenses'], 'AUD');
  assert.deepEqual(reg.resolve('monthlyExpenses').displayOpts(), { priceIndex: 'RESIDENCE', fxAt: 'anchor' });
  assert.deepEqual(ParameterValueType.currency('USD').displayOpts(), {});
});

function loadedRegistry(name) {
  ServiceRegistry.resetAll();
  const services = ServiceRegistry.getInstance();
  const cfg = buildGoldenCfg(GOLDEN_SPECS.find(s => s.name === name));
  const scenario = new BaseScenario({
    context: services.simulationContext, initialState: cfg.initialState ?? {},
    simStart: new Date(cfg.simStart), simEnd: new Date(cfg.simEnd),
  });
  const { log, warn } = console;
  console.log = () => {}; console.warn = () => {};
  try { scenario.buildSim(); new ScenarioLoader().load(cfg, services); }
  finally { console.log = log; console.warn = warn; }
  const handler = services.handlerService.getAll().find(h => h instanceof MonthlyExpensesHandler);
  return { reg: services.schemaRegistry, handler };
}

test('EF-8: the loader stamps the code the handler keeps the figure in', () => {
  for (const [name, code] of [['au-single-homeowner', 'AUD'], ['cross-border-reference', 'USD']]) {
    const { reg, handler } = loadedRegistry(name);
    assert.ok(handler, `${name}: has a MonthlyExpensesHandler`);
    assert.equal(handler.baseCurrency, code, `${name}: handler base`);
    for (const p of EXPENSE_FIGURE_PATHS) {
      assert.equal(reg.resolve(p).currencyCode, code, `${name}: ${p}`);
      assert.equal(reg.resolve(p).priceIndex, 'RESIDENCE', `${name}: ${p}`);
    }
  }
});

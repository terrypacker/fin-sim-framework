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
 * se-job-qbi.test.mjs — #796. A self-employed job's `qbiEligible` reaches the §199A deduction:
 * payroll stamps it on SE_INCOME_US_APPLY, the reducer chains QBI_US_TAX with its source, and
 * the year's return deducts it. Unmarked, a self-employed job is not QBI, as before.
 */

import { test } from 'node:test';
import assert   from 'node:assert/strict';

import { IntlRetirementScenario } from '../../src/scenarios/intl-retirement-scenario.js';
import { ScenarioSerializer }     from '../../src/scenarios/scenario-serializer.js';
import { ScenarioLoader }         from '../../src/scenarios/scenario-loader.js';
import { ServiceRegistry }        from '../../src/services/service-registry.js';
import { validateJobs }           from '../../src/finance/payroll/employment.js';

const D  = (y, m, d) => new Date(Date.UTC(y, m - 1, d));
const SS = D(2026, 1, 1);
const payload = e => e.action?.data ?? e.action ?? {};

/** The 2026 US return's §199A breakdown, with the spouse a self-employed USD earner. */
function return2026(qbiEligible) {
  ServiceRegistry.resetAll();
  const reg = ServiceRegistry.getInstance();
  const simEnd = D(2027, 3, 1);
  const sc  = new IntlRetirementScenario({ context: reg.simulationContext, simStart: SS, simEnd });
  sc.buildSim();
  const cfg = ScenarioSerializer.serializeScenario(
    IntlRetirementScenario.buildDefaultConfig({ fxProcessModel: 'NONE' }, SS, simEnd));
  cfg.jobs = [{ id: 'consult', personId: 'spouse', monthlyWage: 5_000, wageCurrency: 'USD',
                selfEmployed: true, ...(qbiEligible ? { qbiEligible } : {}) }];
  new ScenarioLoader().load(cfg, reg);
  sc.sim.silent = true;
  sc.sim.stepTo(simEnd);
  const settle = sc.sim.journal.journal.find(e => e.action?.type === 'US_TAX_SETTLE_APPLY'
    && e.reducer?.name === 'US Tax Settle Apply' && new Date(e.date).getUTCFullYear() === 2026);
  const chained = sc.sim.journal.journal.filter(e => e.action?.type === 'QBI_US_TAX').map(payload);
  return { qbi: payload(settle).taxDetail.qbi, chained };
}

test('a qualified self-employed job is QBI, and the return deducts 20% of it', () => {
  const { qbi, chained } = return2026('QBI');
  assert.ok(chained.length > 0 && chained.every(a => a.source === 'JOB'));
  assert.equal(qbi.jobIncome, 60_000);
  assert.equal(qbi.qbiIncome, 0, 'the business-income rows are untouched');
  assert.ok(qbi.deduction > 0);
  assert.ok(Math.abs(qbi.deduction - Math.min(qbi.component, qbi.incomeCap)) < 1e-6
    || qbi.minimum);
});

test('a specified-service job is accumulated as SSTB', () => {
  const { qbi, chained } = return2026('SSTB');
  assert.ok(chained.every(a => a.source === 'SSTB'));
  assert.equal(qbi.sstbIncome, 60_000);
  assert.equal(qbi.jobIncome, 0);
});

test('an unmarked self-employed job takes no deduction, as before #796', () => {
  const { qbi, chained } = return2026(null);
  assert.equal(chained.length, 0);
  assert.equal(qbi.deduction, 0);
});

test('qbiEligible is validated: a known value, and only on a self-employed job', () => {
  const persons = [{ id: 'p' }];
  assert.deepEqual(validateJobs([{ id: 'a', personId: 'p', selfEmployed: true, qbiEligible: 'SSTB' }], persons), []);
  assert.match(validateJobs([{ id: 'a', personId: 'p', selfEmployed: true, qbiEligible: 'yes' }], persons)[0],
    /must be NONE, QBI or SSTB/);
  assert.match(validateJobs([{ id: 'a', personId: 'p', qbiEligible: 'QBI' }], persons)[0],
    /only to a self-employed job/);
});

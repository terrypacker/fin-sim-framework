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
 * evt-dependents.test.mjs — design 144 phase 1: the dependents table.
 *
 * `cfg.dependents` is one flat household table of tax facts. `dependentsInYear` sorts a year's
 * rows into what §24, §2 and §21 each need; every later phase reads it and nothing else.
 */

import { test } from 'node:test';
import assert   from 'node:assert/strict';

import { validateDependents, dependentsInYear, hasSsn } from '../../src/finance/dependents.js';
import { replaceScenarioDependents, nextDependentId } from '../../src/scenarios/scenario-dependents.js';
import { ScenarioSerializer }     from '../../src/scenarios/scenario-serializer.js';
import { mergeRecordEdits }       from '../../src/scenarios/record-edits.js';
import { ScenarioLoader }         from '../../src/scenarios/scenario-loader.js';
import { BaseScenario }           from '../../src/scenarios/base-scenario.js';
import { ServiceRegistry }        from '../../src/services/service-registry.js';
import { IntlRetirementScenario } from '../../src/scenarios/intl-retirement-scenario.js';

const quiet = (fn) => { const w = console.warn; console.warn = () => {}; try { return fn(); } finally { console.warn = w; } };
const child = (o = {}) => ({ id: 'c', birthDate: '2015-06-01', relationship: 'CHILD', ...o });
const year = (rows, y, o) => dependentsInYear(rows, y, o);

// ── the rows ────────────────────────────────────────────────────────────────

test('EVT-DEP-1: a valid table has no errors; none and empty are valid', () => {
  assert.deepEqual(validateDependents(undefined), []);
  assert.deepEqual(validateDependents([]), []);
  assert.deepEqual(validateDependents([child(), { id: 'mum', birthDate: '1950-01-01', relationship: 'PARENT',
    usCitizen: false, hasSsn: false, fromDate: '2030-01-01', untilDate: '2040-01-01' }]), []);
});

test('EVT-DEP-2: every loader check fires', () => {
  const errs = (rows) => validateDependents(rows).join('\n');
  assert.match(errs({}), /must be a list/);
  assert.match(errs([child({ id: '' })]), /needs an id/);
  assert.match(errs([child({ id: 'a.b' })]), /may not contain a dot/);
  assert.match(errs([child(), child()]), /id is used twice/);
  assert.match(errs([child({ birthDate: '2015-13-01' })]), /not a birth date/);
  assert.match(errs([child({ relationship: 'COUSIN' })]), /relationship must be one of/);
  assert.match(errs([child({ usCitizen: 'yes' })]), /usCitizen must be true or false/);
  assert.match(errs([child({ fromDate: '2014-01-01' })]), /before being born/);
  assert.match(errs([child({ untilDate: '2015-06-01' })]), /leaves the household \(2015-06-01\) before joining/);
  assert.match(errs([child({ studentThroughYear: 2010 })]), /student through 2010, before being born/);
  assert.match(errs([child({ studentThroughYear: 2030.5 })]), /must be a year/);
});

test('EVT-DEP-3: the SSN default follows citizenship (Q10) and an explicit value wins', () => {
  assert.equal(hasSsn(child()), true);
  assert.equal(hasSsn(child({ usCitizen: false })), false);
  assert.equal(hasSsn(child({ usCitizen: false, hasSsn: true })), true);
  assert.equal(hasSsn(child({ hasSsn: false })), false);
});

// ── a year ──────────────────────────────────────────────────────────────────

test('EVT-DEP-4: age is counted at 31 Dec — turning 17 on 31 Dec ends the §24 credit that year, on 1 Jan the next', () => {
  const dec31 = child({ birthDate: '2009-12-31' });
  assert.deepEqual(year([dec31], 2026).ctcChildren, [], '17 at the close of 2026');
  assert.deepEqual(year([dec31], 2026).otherDependents, ['c'], 'still a qualifying child: the $500 credit');
  assert.deepEqual(year([dec31], 2025).ctcChildren, ['c']);
  const jan1 = child({ birthDate: '2011-01-01' });
  assert.deepEqual(year([jan1], 2027).ctcChildren, ['c'], '16 at the close of 2027, 17 the next day');
  assert.deepEqual(year([jan1], 2028).ctcChildren, []);
});

test('EVT-DEP-5: a qualifying child ages out at 19, or 24 as a student; disabled has no limit', () => {
  const kid = child({ birthDate: '2008-03-01' });
  assert.equal(year([kid], 2026).detail[0].qualifyingChild, true,  '18');
  assert.equal(year([kid], 2027).detail[0].qualifyingChild, false, '19, not a student');
  assert.equal(year([kid], 2027).detail[0].dependent, true, 'a qualifying relative instead (support assumed)');
  const student = child({ birthDate: '2008-03-01', studentThroughYear: 2031 });
  assert.equal(year([student], 2031).detail[0].qualifyingChild, true,  '23, a student');
  assert.equal(year([student], 2032).detail[0].qualifyingChild, false, 'no longer a student');
  const older = child({ birthDate: '2000-03-01', studentThroughYear: 2030 });
  assert.equal(year([older], 2024).detail[0].qualifyingChild, false, '24, a student, too old');
  assert.equal(year([child({ birthDate: '1990-01-01', disabled: true })], 2026).detail[0].qualifyingChild, true);
});

test('EVT-DEP-6: a child born during the year counts that year, as at home all year', () => {
  const baby = child({ birthDate: '2026-11-20' });
  const y = year([baby], 2026);
  assert.deepEqual(y.ctcChildren, ['c']);
  assert.equal(y.qssQualifyingChild, true, 'at home the entire time since birth');
  assert.deepEqual(year([baby], 2025).detail, [], 'not born yet');
});

test('EVT-DEP-7: joining or leaving mid-year needs over half the year; adoption counts from placement', () => {
  const late = child({ relationship: 'STEPCHILD', fromDate: '2026-08-01' });
  assert.deepEqual(year([late], 2026).detail, [], 'a stepchild moving in on 1 Aug: under half of 2026');
  assert.deepEqual(year([late], 2027).ctcChildren, ['c']);
  const adopted = child({ relationship: 'ADOPTED_CHILD', fromDate: '2026-08-01' });
  assert.deepEqual(year([adopted], 2026).ctcChildren, ['c'], 'placed for adoption: time since placement');
  const leaves = child({ untilDate: '2026-07-03' });
  assert.deepEqual(year([leaves], 2026).ctcChildren, ['c'], '183 of 365 days');
  assert.equal(year([leaves], 2026).qssQualifyingChild, false, 'not at home all year');
  assert.deepEqual(year([child({ untilDate: '2026-07-02' })], 2026).detail, [], '182 days: not over half');
  assert.deepEqual(year([leaves], 2027).detail, []);
});

test('EVT-DEP-8: a non-citizen child in Australia is no dependent, but still makes a single parent HOH', () => {
  const kid = child({ usCitizen: false });
  const y = year([kid], 2026);
  assert.deepEqual(y.ctcChildren, []);
  assert.deepEqual(y.otherDependents, [], 'no credit of either kind (§152(b)(3))');
  assert.equal(y.hohQualifyingPerson, true, '§2(b)(1)(A)(i): an unmarried qualifying child');
  assert.equal(y.qssQualifyingChild, false, '§2(a) wants a dependent');
  assert.deepEqual(year([kid], 2026, { usResident: true }).otherDependents, ['c'],
    'living in the US: a resident, so a dependent; no SSN, so the $500 credit');
  assert.deepEqual(year([child({ usCitizen: false, relationship: 'ADOPTED_CHILD' })], 2026).otherDependents, ['c'],
    '§152(b)(3)(B): an adopted child at home all year');
});

test('EVT-DEP-9: a child without an SSN falls back to the other-dependent credit (§24(h)(4)(C))', () => {
  const y = year([child({ hasSsn: false })], 2026);
  assert.deepEqual(y.ctcChildren, []);
  assert.deepEqual(y.otherDependents, ['c']);
});

test('EVT-DEP-10: a parent is another dependent and a HOH qualifying person, never a QSS child', () => {
  const mum = { id: 'mum', birthDate: '1950-01-01', relationship: 'PARENT' };
  const y = year([mum], 2026);
  assert.deepEqual(y.otherDependents, ['mum']);
  assert.equal(y.hohQualifyingPerson, true);
  assert.equal(y.qssQualifyingChild, false);
  assert.equal(year([child({ relationship: 'FOSTER_CHILD' })], 2026).qssQualifyingChild, false,
    '§2(a): a son, daughter or step-, not a foster child');
});

test('EVT-DEP-11: the §21 list is dependent qualifying children under 13 at the start of the year', () => {
  assert.deepEqual(year([child({ birthDate: '2013-12-31' })], 2026).careUnder13, ['c'], '12 on 1 Jan 2026');
  assert.deepEqual(year([child({ birthDate: '2013-01-01' })], 2027).careUnder13, []);
});

// ── authoring and persistence ───────────────────────────────────────────────

test('EVT-DEP-12: saving writes ids, sorts by birth, and keeps only what differs from a default', () => {
  const scenario = {};
  const problems = replaceScenarioDependents(scenario, [
    { name: 'B', birthDate: '2018-05-05', relationship: 'CHILD', usCitizen: true, hasSsn: true,
      studentThroughYear: null, disabled: false, fromDate: null, untilDate: null },
    { name: 'A', birthDate: '2014-02-02', relationship: 'STEPCHILD', usCitizen: false, hasSsn: false,
      studentThroughYear: 2036, disabled: false, fromDate: '2020-01-01', untilDate: '' },
  ]);
  assert.deepEqual(problems, []);
  assert.deepEqual(scenario.dependents, [
    { id: 'dep2', name: 'A', birthDate: '2014-02-02', relationship: 'STEPCHILD', usCitizen: false,
      studentThroughYear: 2036, fromDate: '2020-01-01' },
    { id: 'dep1', name: 'B', birthDate: '2018-05-05', relationship: 'CHILD' },
  ]);
  assert.equal(nextDependentId(scenario.dependents), 'dep3');
});

test('EVT-DEP-13: a table the loader would refuse is not written; an empty one removes the key', () => {
  const scenario = { dependents: [child()] };
  assert.match(replaceScenarioDependents(scenario, [{ name: 'x', birthDate: null, relationship: 'CHILD' }]).join(),
    /not a birth date/);
  assert.deepEqual(scenario.dependents, [child()], 'unchanged');
  assert.deepEqual(replaceScenarioDependents(scenario, []), []);
  assert.equal('dependents' in scenario, false);
});

test('EVT-DEP-14: the serializer emits dependents only when present; a node Save carries them', () => {
  const base = { simStart: '2026-01-01', simEnd: '2030-01-01' };
  assert.equal('dependents' in ScenarioSerializer.serializeScenario({ ...base }), false);
  const out = ScenarioSerializer.serializeScenario({ ...base, dependents: [child()] });
  assert.deepEqual(out.dependents, [child()]);
  const merged = mergeRecordEdits({ params: [], dependents: [child({ id: 'old' })] }, { dependents: [child()] });
  assert.deepEqual(merged.dependents, [child()]);
  assert.equal('dependents' in mergeRecordEdits({ params: [], dependents: [child()] }, {}), false);
});

// ── end to end ──────────────────────────────────────────────────────────────

function build(mutate = () => {}) {
  ServiceRegistry.resetAll();
  const services = ServiceRegistry.getInstance();
  const cfg = IntlRetirementScenario.buildDefaultConfig({},
    '2026-01-01T00:00:00.000Z', '2028-01-01T00:00:00.000Z');
  mutate(cfg);
  const scenario = new BaseScenario({
    context: services.simulationContext, initialState: cfg.initialState ?? {},
    simStart: new Date(cfg.simStart), simEnd: new Date(cfg.simEnd),
  });
  scenario.buildSim({ telemetry: 'off' });
  new ScenarioLoader().load(cfg, services);
  return { cfg, sim: scenario.sim };
}

test('EVT-DEP-15: the loader rejects a table it cannot read, and loads a good one', () => quiet(() => {
  assert.throws(() => build((c) => { c.dependents = [child({ relationship: 'PET' })]; }),
    /dependents are invalid[\s\S]*relationship must be one of/);
  const { sim } = build((c) => { c.dependents = [child()]; });
  assert.ok(sim);
}));

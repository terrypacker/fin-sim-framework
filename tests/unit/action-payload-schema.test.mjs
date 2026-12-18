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
 * action-payload-schema.test.mjs — drift detector for the TypeRegistry.
 *
 * A toolset's `types.actions` `fields:` block gates ONLY the journal payload
 * (`TypeRegistry.pickPayload`). Reducers receive the whole dispatched action, so
 * an undeclared field costs no arithmetic — it is invisible in the journal and in
 * the design 71 reports while the number it carries is perfectly correct. That is
 * precisely the kind of gap nobody trips over until a report is silently blank.
 *
 * Two passes, because neither alone is sufficient:
 *
 *   1. DYNAMIC — run IntlRetirementScenario and intercept every pickPayload()
 *      call. Sees actions however they were built (spreads, conditional keys,
 *      post-hoc assignment), but only for code paths the run reaches. It counts
 *      a key even when its value is null: pickPayload drops nulls, but the key is
 *      part of the action's shape and carries data in another run.
 *
 *   2. STATIC — parse every object literal under `src/` whose `type:` names a
 *      registered action type and compare its keys to that type's manifest.
 *      Blind to spread-built payloads, but run-independent.
 *
 * Pass 1 was once vacuous OUTRIGHT, and the reason mattered more than the test:
 * Simulation._pickPayload resolved the registry only through `sim.bus.serviceRegistry`,
 * and BaseScenario builds every sim with a private EventBus that nobody stamps. So the
 * detector was never called here — and, in the product, the manifest gated nothing at
 * all: every journal payload came from Simulation's heuristic. Design 91 §7 wired the
 * registry through `opts.typeRegistry`; this test now runs on that same path, and the
 * interception-count guard below fails loudly if it ever goes quiet again.
 *
 * Pass 2 exists because pass 1 was passing vacuously over whole families. The
 * 2-year window sells nothing, so no disposal action ever reached the detector
 * and the entire CAPITAL_GAINS family went unchecked — five of its six types had
 * undeclared fields (`auDiscountableGain` on the AU brokerage disposal, the whole
 * design 83 G7 main-residence working on `AU_HOUSE_SALE_TAX`). Lengthening the
 * run would have bought coverage by luck; the static pass buys it by construction.
 *
 * Run with: node --test tests/unit/action-payload-schema.test.mjs
 */

import { test } from 'node:test';
import assert   from 'node:assert/strict';
import fs       from 'node:fs';
import path     from 'node:path';
import { fileURLToPath } from 'node:url';
import { parse } from '@babel/parser';

import { TypeRegistry }           from '../../src/simulation-framework/type-registry.js';
import { ServiceRegistry }        from '../../src/services/service-registry.js';
import { IntlRetirementScenario } from '../../src/scenarios/intl-retirement-scenario.js';
import { ScenarioLoader }         from '../../src/scenarios/scenario-loader.js';
import { ScenarioSerializer }     from '../../src/scenarios/scenario-serializer.js';

// ─── DriftDetectorRegistry ────────────────────────────────────────────────────

// Must mirror FRAMEWORK_FIELDS in type-registry.js, plus the two instance fields
// every SimGraphNode-derived action class carries (`definitionId`, `timestamp`).
// Those are execution-graph plumbing, not payload: type-registry.js does not list
// them because they are always null on the heuristic path and so drop out anyway,
// but the null-aware detector below would otherwise report them for every action
// class in the model.
const FRAMEWORK_FIELDS = new Set(['id', 'type', 'name', 'kind', 'layer', 'siblingIndex', 'data', 'meta',
                                  'definitionId', 'timestamp']);

/**
 * TypeRegistry subclass that intercepts pickPayload() to detect two drift classes:
 *
 *   1. Registered types with live fields not declared in `entry.fields`.
 *      These fields are silently dropped from journal payloads.
 *
 *   2. Unregistered action types encountered during the run.
 *      These fall through to the heuristic fallback — fine today, but
 *      each one is a missing toolset declaration.
 */
class DriftDetectorRegistry extends TypeRegistry {
  constructor() {
    super();
    this._undeclaredFields  = new Map(); // actionType → Set<fieldName>
    this._unregisteredTypes = new Set(); // actionType strings with no registry entry
    this._seenTypes         = new Set(); // every action type that reached pickPayload
  }

  pickPayload(action) {
    this._seenTypes.add(action.type);
    const entry = this._actionTypes.get(action.type);
    if (entry) {
      const declared = new Set(Object.keys(entry.fields ?? {}));
      for (const k of Object.keys(action)) {
        if (FRAMEWORK_FIELDS.has(k)) continue;
        if (k.startsWith('_'))       continue;
        // Null values are NOT skipped. pickPayload drops them either way, so a null
        // costs nothing today — but the KEY is part of the action's shape, and the
        // same key carries data in a run where the source field is set. Skipping
        // nulls is how `workCountry` stayed invisible on the wage actions: it falls
        // back to an unset residency in the reference plan, and its emitter picks the
        // action type through a variable, so the static pass could not see it either.
        if (!declared.has(k)) {
          if (!this._undeclaredFields.has(action.type)) {
            this._undeclaredFields.set(action.type, new Set());
          }
          this._undeclaredFields.get(action.type).add(k);
        }
      }
    }
    return super.pickPayload(action);
  }

  // Override fallback to track unregistered types without console warnings.
  _fallbackPayload(action) {
    this._seenTypes.add(action.type);
    this._unregisteredTypes.add(action.type);
    const out = {};
    for (const k of Object.keys(action)) {
      if (FRAMEWORK_FIELDS.has(k)) continue;
      if (k.startsWith('_'))       continue;
      if (action[k] != null)       out[k] = action[k];
    }
    return out;
  }

  /** { actionType: [fieldName, ...] } for all registered types with undeclared fields. */
  get fieldMismatches() {
    const out = {};
    for (const [type, fields] of this._undeclaredFields) {
      out[type] = [...fields].sort();
    }
    return out;
  }

  /** Sorted array of action type strings encountered but not registered. */
  get unregisteredTypes() {
    return [...this._unregisteredTypes].sort();
  }

  /** How many distinct action types actually reached the detector. */
  get seenTypeCount() { return this._seenTypes.size; }
}

// ─── Scenario setup ──────────────────────────────────────────────────────────

const SIM_START = new Date(Date.UTC(2026, 0, 1));
// 2 years covers all periodic action types: monthly wages/expenses/interest,
// quarterly dividends, annual period-advance/tax-settle, and RMD triggers.
const SIM_END   = new Date(Date.UTC(2028, 1, 1));

/**
 * Build and run the full IntlRetirementScenario with a DriftDetectorRegistry
 * wired in place of the normal TypeRegistry.  Journal entries are discarded
 * (we only need the detector's pickPayload interceptions).
 *
 * Returns the detector after the run completes.
 */
let _detector = null;
/** The sim the detector ran against — read by the wiring test below. */
let _simUnderTest = null;
function getDetector() {
  if (_detector) return _detector;

  const registry = new ServiceRegistry();

  // Replace before loading so ScenarioCompiler registers toolsets on the detector.
  const detector = new DriftDetectorRegistry();
  registry.typeRegistry                  = detector;
  registry.simulationContext.typeRegistry = detector;

  // Build the Simulation object (registers it as 'primary' in simulationRegistry).
  const scenario = new IntlRetirementScenario({
    context:  registry.simulationContext,
    params:   {},
    simStart: SIM_START,
    simEnd:   SIM_END,
  });
  scenario.buildSim();

  // Compile: registers all toolset declarations on the detector then wires
  // handlers / reducers / schedules into the simulation.
  const rawCfg = IntlRetirementScenario.buildDefaultConfig({}, SIM_START, SIM_END);
  const cfg    = ScenarioSerializer.serializeScenario(rawCfg);
  new ScenarioLoader().load(cfg, registry);

  const sim = registry.simulationRegistry.get('primary');

  // No wiring needed here any more, and that is the point: BaseScenario hands the sim
  // its TypeRegistry through `opts.typeRegistry` (design 91 §7), so the detector — which
  // IS this registry's typeRegistry — gates payloads by exactly the path the product
  // uses. It did not always: _pickPayload used to resolve only through
  // `sim.bus.serviceRegistry`, which BaseScenario's private per-run bus never carried,
  // so the detector was never called and every dynamic assertion below passed over an
  // empty set. The interception-count guard is what keeps that from returning.

  // Enable journal so _pickPayload is called for every reducer execution;
  // discard the entries themselves — we only care about the detector's findings.
  sim.journal.enabled  = true;
  sim.journal.addEntry = () => {};

  sim.stepTo(SIM_END);

  _detector     = detector;
  _simUnderTest = sim;
  return detector;
}

// ─── Static emitter scan ─────────────────────────────────────────────────────

const ROOT        = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const SRC_DIR     = path.join(ROOT, 'src');
const TOOLSET_DIR = path.join(SRC_DIR, 'scenarios/toolsets');

/**
 * type → Set(declared field names), read from every `*-toolset.js` in the toolset
 * directory rather than a hard-coded list, so a new toolset file is covered the
 * moment it lands. Types declared by two toolsets (the idempotent shared actions,
 * e.g. LOAN_PAYMENT_APPLY) union their field sets. That union is safe only while
 * the duplicate declarations agree — registerActionType is last-writer-wins, so a
 * field declared in one toolset and omitted in the other survives or vanishes
 * depending on registration order. The agreement test below enforces that.
 */
async function declaredFieldsByType() {
  const out    = new Map();  // type → Set(field)
  const byFile = new Map();  // type → Map(toolset file → Set(field))
  for (const file of fs.readdirSync(TOOLSET_DIR)) {
    if (!file.endsWith('-toolset.js')) continue;
    const mod = await import(path.join(TOOLSET_DIR, file));
    for (const exported of Object.values(mod)) {
      for (const entry of exported?.types?.actions ?? []) {
        if (!out.has(entry.type))    out.set(entry.type, new Set());
        if (!byFile.has(entry.type)) byFile.set(entry.type, new Map());
        byFile.get(entry.type).set(file, new Set(Object.keys(entry.fields ?? {})));
        for (const field of Object.keys(entry.fields ?? {})) out.get(entry.type).add(field);
      }
    }
  }
  return { byType: out, byFile };
}

function jsFilesUnder(dir, out = []) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory())          jsFilesUnder(p, out);
    else if (e.name.endsWith('.js')) out.push(p);
  }
  return out;
}

/** Depth-first walk over a Babel AST, invoking cb on every node. */
function walkAst(node, cb) {
  if (!node || typeof node !== 'object') return;
  if (Array.isArray(node)) { for (const n of node) walkAst(n, cb); return; }
  if (typeof node.type === 'string') cb(node);
  for (const key of Object.keys(node)) {
    if (key === 'loc' || key === 'leadingComments' || key === 'trailingComments') continue;
    const v = node[key];
    if (v && typeof v === 'object') walkAst(v, cb);
  }
}

/**
 * Scan `src/` for action-shaped object literals and report keys the owning
 * toolset never declared.
 *
 * An object literal counts as an emission when its `type` is a string literal
 * naming a REGISTERED action type — that test alone rules out the false positives
 * (`{ type: 'CASH', … }` and friends never match). Manifest entries are excluded
 * by their own `fields:` key, which no emitted action carries.
 *
 * @returns {Map<string, Map<string, string[]>>} type → field → ['file:line', …]
 */
function scanEmitters(declared) {
  const found = new Map();
  for (const file of jsFilesUnder(SRC_DIR)) {
    const ast = parse(fs.readFileSync(file, 'utf8'), { sourceType: 'module', plugins: ['classProperties'] });
    walkAst(ast.program, (node) => {
      if (node.type !== 'ObjectExpression') return;
      const props = node.properties.filter(p => p.type === 'ObjectProperty' && !p.computed);
      const keyOf = (p) => p.key?.name ?? p.key?.value;
      const typeProp = props.find(p => keyOf(p) === 'type' && p.value?.type === 'StringLiteral');
      if (!typeProp) return;
      const type = typeProp.value.value;
      if (!declared.has(type)) return;
      if (props.some(p => keyOf(p) === 'fields')) return;  // a manifest entry, not an emission

      // A conditional field is written as a spread, `...(cond ? { f } : {})` or
      // `...(cond && { f })`: its keys are emitted exactly as a plain property's are. Read
      // without these, design 149's `usCostBasis` went undeclared on four disposal types
      // and the scan below passed (the field never reached Form 8949). A spread of a call
      // (`...fieldsFor(x)`) is still unread: its keys are not in this literal.
      const spreadProps = (e) =>
          e == null ? []
        : e.type === 'ObjectExpression'      ? e.properties.flatMap(q =>
            q.type === 'SpreadElement' ? spreadProps(q.argument)
            : (q.type === 'ObjectProperty' && !q.computed ? [q] : []))
        : e.type === 'ConditionalExpression' ? [...spreadProps(e.consequent), ...spreadProps(e.alternate)]
        : e.type === 'LogicalExpression'     ? [...spreadProps(e.left), ...spreadProps(e.right)]
        : e.type === 'ParenthesizedExpression' ? spreadProps(e.expression)
        : [];
      for (const sp of node.properties) if (sp.type === 'SpreadElement') props.push(...spreadProps(sp.argument));

      for (const p of props) {
        const field = keyOf(p);
        if (field == null || FRAMEWORK_FIELDS.has(field) || String(field).startsWith('_')) continue;
        if (declared.get(type).has(field)) continue;
        if (!found.has(type)) found.set(type, new Map());
        if (!found.get(type).has(field)) found.get(type).set(field, []);
        found.get(type).get(field).push(`${path.relative(ROOT, file)}:${p.loc.start.line}`);
      }
    });
  }
  return found;
}

/**
 * What remains undeclared, pinned exactly so the set can only shrink.
 *
 * It started at 31 action types / ~60 fields — a mix of real reporting gaps and
 * plumbing. Design 91 §5 triaged it and the facts that a report could want are now
 * declared; **everything left is a routing key**: `cashKey`, `dstKey`, `srcKey`,
 * `iraKey`, `rothKey`, `k401Key`, `destinationKey`, and the `fx` rate used to reach
 * them. Each names the state path a reducer should touch, and every one of them is
 * recoverable from the state diffs on the same journal entry — which is where a
 * report should read it from. Declaring them would list the plumbing in the payload
 * without adding a fact.
 *
 * That makes the pin stronger than it was: a NEW entry here is no longer "probably
 * plumbing", it is an exception that has to argue for itself.
 *
 * To burn one down: declare the field in the owning toolset and delete the entry
 * here (an entry that no longer drifts fails this test too, so the list cannot go
 * stale). CAPITAL_GAINS is deliberately absent — see the family test below.
 */
const KNOWN_GAPS = {
  AU_HOUSE_SALE_APPLY:                     ['destinationKey'],
  AU_RENTAL_INCOME_APPLY:                  ['cashKey'],
  COLLECTIBLE_SALE_APPLY:                  ['destinationKey'],
  FX_TRANSFER_APPLY:                       ['dstKey', 'srcKey'],
  INTL_TRANSFER_APPLY:                     ['dstKey'],
  K401_TO_IRA_CONVERSION_APPLY:            ['iraKey', 'k401Key'],
  LOAN_PAYMENT_APPLY:                      ['cashKey', 'fx'],
  PROPERTY_PURCHASE_APPLY:                 ['cashKey', 'fx'],
  ROTH_CONVERSION_APPLY:                   ['iraKey', 'rothKey'],
  SCHEDULED_EARLY_WITHDRAWAL_APPLY:        ['destinationKey', 'iraKey', 'k401Key', 'rothKey'],
  US_HOUSE_SALE_APPLY:                     ['destinationKey'],
  US_RENTAL_INCOME_APPLY:                  ['cashKey'],
};

let _staticScan = null;
async function getStaticScan() {
  if (!_staticScan) {
    const { byType, byFile } = await declaredFieldsByType();
    _staticScan = { declared: byType, declaredByFile: byFile, found: scanEmitters(byType) };
  }
  return _staticScan;
}

// ─── Tests ───────────────────────────────────────────────────────────────────

// The 2-year reference run exercises ~35 distinct action types. A floor well under
// that catches the failure this test was blind to for its whole life: the detector
// wired in but never CALLED, so every assertion below passed over an empty set. Kept
// loose enough that trimming a scenario feature does not trip it.
const MIN_TYPES_EXERCISED = 25;

test('the dynamic detector actually intercepted the run (guards against vacuous passes)', () => {
  const detector = getDetector();
  assert.ok(detector.seenTypeCount >= MIN_TYPES_EXERCISED,
    `Only ${detector.seenTypeCount} action type(s) reached the detector (expected ≥ ${MIN_TYPES_EXERCISED}).\n` +
    'Every dynamic assertion in this file is vacuous when this is 0. Check that\n' +
    '`sim.bus.serviceRegistry` still points at the test registry — Simulation._pickPayload\n' +
    'resolves the TypeRegistry through the SIM\'s bus, and BaseScenario gives each sim its own.');
});

test('no undeclared fields on registered action types (2-year IntlRetirementScenario)', () => {
  const detector   = getDetector();
  const mismatches = detector.fieldMismatches;

  // Subtract the pinned static baseline: those are documented decisions, and the
  // dynamic pass should report only what the static pass could not see (fields on
  // actions whose `type` is chosen through a variable, or built by spread).
  const types = Object.keys(mismatches)
    .map(t => [t, mismatches[t].filter(f => !(KNOWN_GAPS[t] ?? []).includes(f))])
    .filter(([, fields]) => fields.length > 0)
    .map(([t]) => t);

  if (types.length === 0) return;

  const lines = types.map(t =>
    `  ${t}: undeclared fields [${mismatches[t].filter(f => !(KNOWN_GAPS[t] ?? []).includes(f)).join(', ')}]`
  ).join('\n');
  assert.fail(
    `${types.length} action type(s) have live fields not declared in their toolset manifest:\n` +
    `${lines}\n\n` +
    `Fix: add each missing field to the types.actions entry in the owning toolset's types block.`
  );
});

test('every action type a wired handler or reducer names is registered', () => {
  // The dynamic test below only sees types the RUN reaches, and that is not enough:
  // the whole mortality family (PERSON_DIED_APPLY, ACCOUNT_RETITLE_APPLY,
  // SOCIAL_SECURITY_SURVIVOR_APPLY, SPENDING_STRATEGY_APPLY, SUPER_DEATH_BENEFIT_APPLY,
  // SCENARIO_COMPLETE_CHECK) was registered in no toolset at all and nothing caught it,
  // because a 2-year run has no deaths and the static scan only inspects types some
  // toolset already declares. An unregistered type is worse than an undeclared field:
  // TypeRegistry._fallbackPayload THROWS under setStrict(true).
  //
  // Handlers and reducers already declare their own action types
  // (`generatedActionTypes` / `reducedActionTypes`), so this reads the wiring rather
  // than the run — no scenario can be short enough to hide a gap from it.
  const detector = getDetector();
  const sim      = _simUnderTest;

  // `RECORD_FIELD_VALUE` is a LABEL, not an action type. FieldValueAction's first
  // constructor argument IS the type, and every caller passes a per-metric string —
  // `wages_p1`, `us_rental_income`, `k401_annual_rmd_<owner>` — so the emitted set is
  // unbounded and no manifest can enumerate it. Two dozen handlers name it in
  // `generatedActionTypes` anyway, describing the family they emit rather than the
  // type. Excluded knowingly: a 44-year probe confirms none of these ever reach
  // pickPayload (see scripts/probes/probe-payload-gate-diff.mjs), so they cannot trip
  // the strict-mode throw the rest of this test guards against.
  const LABEL_NOT_A_TYPE = new Set(['RECORD_FIELD_VALUE']);

  const claimed = new Map();   // actionType → Set(source description)
  const claim = (type, src) => {
    if (!type || LABEL_NOT_A_TYPE.has(type)) return;
    if (!claimed.has(type)) claimed.set(type, new Set());
    claimed.get(type).add(src);
  };
  for (const entries of sim.handlers.map.values()) {
    for (const h of entries) {
      for (const t of h.generatedActionTypes ?? []) claim(t, h.constructor?.name ?? h.name ?? 'handler');
    }
  }
  for (const [actionType, list] of sim.reducers.map) {
    claim(actionType, 'reducer pipeline');
    for (const item of list) {
      for (const t of item.reducer?.generatedActionTypes ?? []) {
        claim(t, item.reducer?.constructor?.name ?? item.name ?? 'reducer');
      }
    }
  }

  const missing = [...claimed]
    .filter(([type]) => !detector._actionTypes.has(type))
    .map(([type, srcs]) => `  ${type}  ← ${[...srcs].sort().join(', ')}`)
    .sort();

  assert.equal(missing.length, 0,
    `${missing.length} action type(s) are wired into the run but registered in no toolset manifest:\n` +
    missing.join('\n') + '\n\n' +
    'Fix: add each to the types.actions block of the toolset that wires its handler/reducer.');
});

test('all emitted action types are registered in a toolset manifest (2-year IntlRetirementScenario)', () => {
  const detector    = getDetector();
  const unregistered = detector.unregisteredTypes;

  if (unregistered.length === 0) return;

  assert.fail(
    `${unregistered.length} action type(s) were emitted but not registered in any toolset manifest:\n` +
    unregistered.map(t => `  ${t}`).join('\n') + '\n\n' +
    `Fix: add each type to the types.actions block of the owning toolset.`
  );
});

test('static scan: manifest drift matches the pinned baseline exactly', async () => {
  const { found } = await getStaticScan();

  const actual = {};
  for (const [type, fields] of found) actual[type] = [...fields.keys()].sort();

  const types = new Set([...Object.keys(actual), ...Object.keys(KNOWN_GAPS)]);
  const newDrift = [], staleBaseline = [];
  for (const type of [...types].sort()) {
    const now  = new Set(actual[type]     ?? []);
    const then = new Set(KNOWN_GAPS[type] ?? []);
    for (const f of now)  if (!then.has(f)) newDrift.push(`  ${type}.${f}  ← ${found.get(type).get(f).join(', ')}`);
    for (const f of then) if (!now.has(f))  staleBaseline.push(`  ${type}.${f}`);
  }

  const problems = [];
  if (newDrift.length) {
    problems.push(
      `${newDrift.length} action field(s) are emitted but not declared in the owning toolset:\n` +
      newDrift.join('\n') + '\n\n' +
      `A field missing from types.actions is dropped from the journal payload, so it is\n` +
      `invisible to every design 71 report even though reducers still receive it.\n` +
      `Fix: declare the field (preferred), or add it to KNOWN_GAPS with a reason if it is\n` +
      `reducer plumbing no report should carry.`
    );
  }
  if (staleBaseline.length) {
    problems.push(
      `${staleBaseline.length} KNOWN_GAPS entr(ies) no longer drift — delete them so the\n` +
      `baseline keeps ratcheting down:\n` + staleBaseline.join('\n')
    );
  }
  if (problems.length) assert.fail(problems.join('\n\n'));
});

test('static scan: shared action types declare identical fields in every toolset', async () => {
  const { declaredByFile } = await getStaticScan();

  // registerActionType is idempotent by design (LOAN_PAYMENT_APPLY, PROPERTY_PURCHASE_APPLY
  // and SECTION_988_GAIN are each declared by both real-property toolsets), but it is
  // last-writer-wins over the whole entry. Two declarations that disagree therefore make
  // a field's visibility depend on toolset registration order — a bug that would surface
  // as "the report works in one scenario and not another".
  const conflicts = [];
  for (const [type, byFile] of declaredByFile) {
    if (byFile.size < 2) continue;
    const [[firstFile, firstFields], ...rest] = [...byFile];
    for (const [file, fields] of rest) {
      const missing = [...firstFields].filter(f => !fields.has(f));
      const extra   = [...fields].filter(f => !firstFields.has(f));
      if (missing.length || extra.length) {
        conflicts.push(`  ${type}: ${file} vs ${firstFile} — ` +
          `${extra.length ? `only in ${file}: [${extra.join(', ')}] ` : ''}` +
          `${missing.length ? `only in ${firstFile}: [${missing.join(', ')}]` : ''}`);
      }
    }
  }

  assert.equal(conflicts.length, 0,
    `Action types declared by more than one toolset must declare the same fields:\n${conflicts.join('\n')}`);
});

test('static scan: the CAPITAL_GAINS family declares every field it emits', async () => {
  const { declared, found } = await getStaticScan();

  // Every disposal in the model lands here, and this family is exactly where the
  // dynamic pass is weakest: a 2-year run sells nothing. Zero tolerance, no
  // baseline — a disposal field that cannot be reported is a defect by definition.
  const familyTypes = ['STOCK_WITHDRAWAL_TAX', 'AU_STOCK_WITHDRAWAL_TAX', 'COLLECTIBLE_SALE_TAX',
                       'US_HOUSE_SALE_TAX', 'AU_HOUSE_SALE_TAX', 'COMPANY_SALE_TAX'];

  for (const type of familyTypes) {
    assert.ok(declared.has(type), `${type} must be declared in a toolset manifest`);
  }
  const offenders = familyTypes
    .filter(t => found.has(t))
    .map(t => `  ${t}: [${[...found.get(t).keys()].sort().join(', ')}]`);

  assert.equal(offenders.length, 0,
    `CAPITAL_GAINS types emitting undeclared fields:\n${offenders.join('\n')}`);
});

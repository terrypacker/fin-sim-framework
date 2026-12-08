/**
 * ScenarioParamGenerator (design 55 §5).
 *
 * Derives per-record schema entries from a cfg's live domain records, so the
 * exposed parameter surface is a *function of the configuration* rather than a
 * hand-maintained static list. One typed param is emitted per (record ×
 * template-field); the entries are concatenated into the combined schema handed
 * to `ScenarioLoader._mergeParamSchema` exactly like toolset param entries.
 *
 * Each generated entry carries a per-record `node`, so all existing cascade
 * machinery works unchanged: `_applyParamNode` fans the value onto the matching
 * cfg.accounts / cfg.persons / cfg.realProperties record by stateKey/id. Value
 * seeding = the record (`defaultValue = record[field]`), so a generated param
 * starts equal to its record and the cascade is a no-op until the user (or
 * MC/Opt) changes it — the round-trip-stable invariant.
 *
 * Key scheme (design 55 §3):
 *   acct.<stateKey>.<field>    person.<id>.<field>    prop.<stateKey>.<field>
 *   coll.<stateKey>.<field>    equity.<stateKey>.<field>
 */
import {
  FARM_PARAM_TEMPLATES, FARM_PARAM_TABLES,
  ACCOUNT_PARAM_TEMPLATES,
  PERSON_PARAM_TEMPLATE,
  REAL_PROPERTY_PARAM_TEMPLATE,
  COLLECTIBLE_PARAM_TEMPLATE,
  COMPANY_EQUITY_PARAM_TEMPLATE,
  BEQUEST_PARAM_TEMPLATE,
  INHERITED_RA_PARAM_TEMPLATE,
  BALANCE_TARGET,
  JOB_PARAM_TEMPLATE,
  JOB_DATE_PARAM_FIELDS,
  RESIDENCY_MOVE_PARAM_TEMPLATE,
} from './record-param-templates.js';
import { jobDateLevers } from '../../finance/payroll/employment.js';
import { moveDateReach } from '../../finance/residency-moves.js';
import { INHERITED_RETIREMENT_ROLES } from '../../finance/state/account-roles.js';
// Design 110 §6.2 — the liquidity-pool size axis. Its owner is a pool inside the
// `liquidityGraph` PARAM rather than a cfg record, which is why it is the one generated
// namespace with no cascade `node`; see `_expandPoolTargetScales`.
import {
  scalablePoolTargets, authoredPoolGraphs, authoredParamValue,
  poolTargetScaleKey, poolTargetScaleLabel,
  POOL_TARGET_SCALE_DEFAULT,
} from '../../finance/pools/pool-target-scale.js';
import {
  gateClauseAxes, gateAxisKey, gateAxisLabel, GATE_AXIS_FIELD, GATE_DWELL_DEFAULT,
} from '../../finance/pools/pool-gate-axis.js';
import {
  scheduledShapeAxes, shapeYearShiftKey, shapeYearShiftLabel, SHAPE_YEAR_SHIFT_DEFAULT,
} from '../../finance/pools/pool-shape-year-axis.js';
// The namespace list lives in a dependency-free module so mc-param-paths can use it
// without loading the templates (design 98 W0); re-exported so importers are unchanged.
import { GENERATED_KEY_PREFIXES, isGeneratedParamKey } from './generated-param-keys.js';
export { GENERATED_KEY_PREFIXES, isGeneratedParamKey };

/** Inherited-asset `__type`s that grow per-account SECURE-drawdown params (design
 *  63 §6.2). Super is excluded — it is a forced lump-sum, not an ongoing account.
 *  Retirement is the only asset class still inline in `bequest.assets`; brokerage /
 *  property / collectible are promoted to real records (design 63 §14) and generate
 *  their params via the standard acct./prop./coll. templates. */
const INHERITED_RA_TYPES = new Set(['TraditionalIRAAccount', 'FourOhOneKAccount', 'RothAccount']);

// Template lookup keys off `account.type` (ACCOUNT_TYPE). Records that never went
// through the account service — raw buildDefaultConfig output, legacy saves — carry
// the serialization class name (`__type`) and/or a semantic `role` but no `type`.
// Fall back to those so params still generate (design 55 §4 "role→type map").
const CLASS_TO_ACCOUNT_TYPE = {
  CheckingAccount: 'checking', SavingsAccount: 'savings', BrokerageAccount: 'brokerage',
  FourOhOneKAccount: '401k', RothAccount: 'roth', TraditionalIRAAccount: 'ira',
  SuperannuationAccount: 'super', MsbsAccount: 'super', LoanAccount: 'loan', OffsetAccount: 'offset',
};
const ROLE_TO_ACCOUNT_TYPE = {
  'us-savings': 'savings', 'au-savings': 'savings',
  'us-stock': 'brokerage', 'au-stock': 'brokerage',
  'fixed-income': 'brokerage', 'au-fixed-income': 'brokerage',
  'ira': 'ira', 'k401': '401k', 'roth-ira': 'roth', 'super': 'super',
};
function resolveAccountType(a) {
  return a.type ?? CLASS_TO_ACCOUNT_TYPE[a.__type] ?? ROLE_TO_ACCOUNT_TYPE[a.role] ?? null;
}

// `pool` is deliberately ABSENT (design 110 §6.2): a pool is not a cfg record, so a
// `pool.<id>.targetScale` key has no node to decode to and `decodeGeneratedParamKey` returns
// null for it — which is what keeps the loader's generated-key cascade from trying to fan it
// onto a record that does not exist. The overlay is applied where the graph is RESOLVED
// instead (`pool-target-scale.js`); adding a `pool` entry here would give the value a second
// authority, and a multiplier applied twice compounds.
const PREFIX_TO_NODE_TYPE = {
  acct: 'account', person: 'person', prop: 'realProperty',
  coll: 'collectible', equity: 'companyEquity',
  bequest: 'bequest', raAsset: 'bequestAsset',
  job: 'job',
  farm: 'farm',
  move: 'residencyMove',
};

/** Node types whose records are keyed by `id` rather than `stateKey`. */
// A farm node's `id` is `<kind>.<rowId>` (design 134): the owner between the key's first and
// last dots, which is why farm row ids may not contain a dot (`validateFarm`).
const ID_KEYED_NODE_TYPES = new Set(['person', 'job', 'farm', 'residencyMove']);

/**
 * Decode a generated key back into its cascade `node` (design 55 §3 "Decodable").
 * `acct.<stateKey>.<field>` → { type:'account', stateKey, field }; person keys use
 * `id`. stateKeys/ids are camelCase (no dots), so the field is the last segment and
 * the owner is everything between the prefix and it. Returns null for non-generated
 * or malformed keys.
 */
export function decodeGeneratedParamKey(key) {
  if (!isGeneratedParamKey(key)) return null;
  const firstDot = key.indexOf('.');
  const lastDot  = key.lastIndexOf('.');
  if (lastDot <= firstDot) return null;
  const type  = PREFIX_TO_NODE_TYPE[key.slice(0, firstDot)];
  const owner = key.slice(firstDot + 1, lastDot);
  const field = key.slice(lastDot + 1);
  if (!type || !owner || !field) return null;
  return ID_KEYED_NODE_TYPES.has(type)
    ? { type, id: owner, field }
    : { type, stateKey: owner, field };
}

/** Person fields a job record supersedes (design 116 §4.5), and so not generated for one. */
const JOB_OWNED_PERSON_FIELDS = new Set(['monthlyWage', 'retirementDate']);

export class ScenarioParamGenerator {
  /**
   * Derive per-record schema entries from a cfg's domain records.
   * @param {object} cfg - the scenario config (accounts/persons/realProperties/…)
   * @returns {Array<object>} schema entries ({ key, label, type, group, defaultValue, node, … })
   */
  static generate(cfg) {
    const out = [];
    const seen = new Set();
    const add = (entries) => {
      for (const e of entries) {
        if (seen.has(e.key)) {
          // Two records sharing an identity (stateKey/id) collide on key — a latent
          // uniqueness bug (design 55 §13). Warn and skip rather than silently
          // overwrite the first record's param.
          console.warn(
            `[ScenarioParamGenerator] Duplicate param key "${e.key}" — two records ` +
            `share the same stateKey/id. Skipping the duplicate; stateKeys must be unique.`);
          continue;
        }
        seen.add(e.key);
        out.push(e);
      }
    };
    for (const a of cfg.accounts ?? [])
      add(this._expand('acct', 'account', a, a.stateKey, ACCOUNT_PARAM_TEMPLATES[resolveAccountType(a)] ?? []));
    // Design 116: a person with jobs is paid from them, and the flat wage and retire date
    // are read by nothing — so they generate no lever. Left in, `person.<id>.monthlyWage`
    // would sweep a field the engine ignores: a dead axis that passes every flat-bag test.
    // The loader prunes the now-ungenerated param from a saved scenario.
    const withJobs = new Set((cfg.jobs ?? []).map(j => j?.personId));
    for (const p of cfg.persons ?? []) {
      const template = withJobs.has(p.id)
        ? PERSON_PARAM_TEMPLATE.filter(t => !JOB_OWNED_PERSON_FIELDS.has(t.field))
        : PERSON_PARAM_TEMPLATE;
      add(this._expand('person', 'person', p, p.id, template));
    }
    // Design 116 phase 4 — per-job levers, labelled by whose job and when it runs.
    // A date field is generated only where it is a lever (design 116 Q2: one variable per
    // fact), and carries `dateReach` — the months it may move before it could meet a
    // neighbour — which the optimizer's date row clips its range to.
    const personName = new Map((cfg.persons ?? []).map(p => [p.id, p.name || p.id]));
    const levers = new Map();
    for (const list of jobDateLevers(cfg.jobs).values()) {
      for (const l of list) levers.set(`${l.jobId}.${l.field}`, l);
    }
    for (const j of cfg.jobs ?? []) {
      const name = `${personName.get(j.personId) ?? j.personId} · job `
        + `${j.startDate ?? 'start'}–${j.endDate ?? 'open'}`;
      const template = JOB_PARAM_TEMPLATE.filter(t =>
        !JOB_DATE_PARAM_FIELDS.has(t.field) || levers.has(`${j.id}.${t.field}`));
      add(this._expand('job', 'job', { ...j, name }, j.id, template).map(e => {
        const l = levers.get(`${j.id}.${e.node.field}`);
        return l ? { ...e, dateReach: { down: l.down, up: l.up } } : e;
      }));
    }
    // Design 143 phase 1a — one date lever per residency move, labelled by where it goes,
    // with the reach that keeps a sweep from reordering two moves (as a job's dates have).
    const moveReach = moveDateReach(cfg.residencyMoves);
    for (const m of cfg.residencyMoves ?? []) {
      if (m?.id == null) continue;
      const name = `Move to ${m.country ?? '?'}`;
      add(this._expand('move', 'residencyMove', { ...m, name }, m.id, RESIDENCY_MOVE_PARAM_TEMPLATE).map(e => {
        const r = moveReach.get(m.id);
        return r ? { ...e, dateReach: r } : e;
      }));
      // Design 143 phase 2 (Q10) — on leaving Australia, each person's s104-165 election is
      // its own lever, `move.<id>.elect.<personId>`.
      if (m.country === 'US') {
        const persons = (cfg.persons ?? []).filter(p => p?.id != null);
        const electors = new Set(m.i1Electors ?? []);
        const record = { name, ...Object.fromEntries(persons.map(p => [p.id, electors.has(p.id)])) };
        add(this._expand('move', 'residencyMove', record, `${m.id}.elect`, persons.map(p => ({
          field: p.id, label: `${p.name || p.id} defers CGT event I1`, type: 'Boolean',
          mc: false, opt: true, group: 'Cross Border',
          description: 'On this move out of Australia, this person makes the s104-165 election: '
            + 'CGT event I1 books nothing for them, and their assets stay inside Australian CGT '
            + 'until sold or until they return.',
        }))));
      }
    }
    // Design 134 — the farm records' levers, `farm.<kind>.<id>.<field>`, grouped per table.
    for (const [kind, template] of Object.entries(FARM_PARAM_TEMPLATES)) {
      for (const r of cfg.farm?.[FARM_PARAM_TABLES[kind]] ?? []) {
        if (r?.id == null) continue;
        const name = r.name ? `${r.name}` : r.id;
        // A season's multiplier levers exist only for what the farm has (design 134 §13.6):
        // the product categories it buys, and a variable-rate interest row.
        const facts = kind === 'season' ? {
          _productCategories: [...new Set((cfg.farm.products ?? []).map(p => p.category))],
          _hasVariableRate:   (cfg.farm.overhead ?? []).some(o => o.variableRate === true),
          _hasIrrigated:      (cfg.farm.fields ?? []).some(f => f.irrigated === true),
          _hasComputedFuel:   (cfg.farm.operations ?? []).some(o => o.fuelPerAcre > 0),
          _hasComputedLabor:  (cfg.farm.operations ?? []).some(o => o.acresPerHour > 0 && o.crew !== 0),
        } : {};
        add(this._expand('farm', 'farm', { ...r, name, ...facts }, `${kind}.${r.id}`,
          template.map(t => ({ ...t, group: t.group ?? `Farm · ${FARM_PARAM_TABLES[kind]}` }))));
      }
    }
    for (const r of cfg.realProperties ?? [])
      add(this._expand('prop', 'realProperty', r, r.stateKey, REAL_PROPERTY_PARAM_TEMPLATE));
    for (const c of cfg.collectibles ?? [])
      add(this._expand('coll', 'collectible', c, c.stateKey, COLLECTIBLE_PARAM_TEMPLATE));
    for (const e of cfg.companyEquities ?? [])
      add(this._expand('equity', 'companyEquity', e, e.stateKey, COMPANY_EQUITY_PARAM_TEMPLATE));
    // Design 63: per-Bequest activation year + per-inherited-RA-asset drawdown knobs.
    // Only retirement assets remain inline in `bequest.assets` (design 63 §14);
    // promoted brokerage/property/collectible generate acct./prop./coll. params via
    // the loops above, keyed by their real record.
    for (const b of cfg.bequests ?? []) {
      add(this._expand('bequest', 'bequest', b, b.stateKey, BEQUEST_PARAM_TEMPLATE));
      for (const a of (b.assets ?? [])) {
        if (INHERITED_RA_TYPES.has(a.__type))
          add(this._expand('raAsset', 'bequestAsset', a, a.stateKey, INHERITED_RA_PARAM_TEMPLATE));
      }
    }
    // Design 63 §15 (P8): a PROMOTED inherited RA lives in cfg.accounts under a
    // dedicated inherited-* role — still generate its `raAsset.*` SECURE-drawdown knobs
    // (node `bequestAsset`, keyed by stateKey). These are disjoint from the `acct.*`
    // earnings/priority knobs the accounts loop above already generates for it (§14.5),
    // and keeping them here means promotion doesn't strand a user's tuned strategy.
    for (const a of cfg.accounts ?? []) {
      if (a.inherited && INHERITED_RETIREMENT_ROLES.has(a.role))
        add(this._expand('raAsset', 'bequestAsset', a, a.stateKey, INHERITED_RA_PARAM_TEMPLATE));
    }
    // Design 110 §6.2 — one hidden `pool.<poolId>.targetScale` per pool the plan gives a
    // target. Generated, not hand-declared, for the reason the namespace was chosen over
    // §12.8's `poolTarget::<id>`: it regenerates from the config at Build/Rebuild, so
    // renaming a pool moves its axis with it (CTRL-10) and a deleted pool cannot leave an
    // axis pointing at nothing.
    add(this._expandPoolTargetScales(cfg));
    // Design 110 §6.3 — the threshold / dwell of every id'd gate clause. Only an id'd clause
    // generates one, so an axis that cannot be addressed fails to exist rather than addressing
    // the wrong clause after an unrelated edit renumbered a branch above it (§2.1).
    add(this._expandGateClauseAxes(cfg));
    // Design 110 §6.4 — one switch-year shift per SCHEDULED shape. Only scheduled shapes: a
    // shape no row selects governs nothing, so an axis on it would move nothing at every value.
    add(this._expandShapeYearShifts(cfg));
    return out;
  }

  /**
   * The shape-switch year axes (design 110 §6.4, design 109 Q1). Hidden and node-less on the
   * same terms as the other two leg-C families, and a SHIFT rather than an absolute year for
   * §10.3's reason: one shape can be scheduled more than once, and an absolute key would set
   * every one of its rows to the same year — which `_normalizeSchedule` refuses outright, so the
   * axis would turn a legal plan into a failing one at every cell but its own.
   * @private
   */
  static _expandShapeYearShifts(cfg) {
    const params = {
      liquidityShapes:        authoredParamValue(cfg, 'liquidityShapes'),
      liquidityGraphSchedule: authoredParamValue(cfg, 'liquidityGraphSchedule'),
    };
    return scheduledShapeAxes(params).map(row => ({
      key:          shapeYearShiftKey(row.shapeId),
      label:        shapeYearShiftLabel(row),
      type:         'Integer',
      group:        'Liquidity Pools',
      defaultValue: SHAPE_YEAR_SHIFT_DEFAULT,
      // When a plan re-plumbs itself is a household CHOICE, and a whole number of years, so
      // `opt: 'year'` / `mc: false` (design 98 W2).
      mc:           false,
      opt:          'year',
      hidden:       true,
    }));
  }

  /**
   * The gate-clause axes (design 110 §6.3 option A). Hidden and node-less on exactly the same
   * terms as `_expandPoolTargetScales` — a gate clause is not a record either — with one
   * difference worth naming: the threshold's `defaultValue` is the AUTHORED number rather than a
   * fixed identity. A pool factor has a natural 1.0; a threshold's plan value is whatever the
   * clause says, so it is re-seeded from the graph on every Rebuild.
   * @private
   */
  static _expandGateClauseAxes(cfg) {
    const entries = [];
    for (const row of gateClauseAxes(authoredPoolGraphs(cfg))) {
      const common = { type: 'Number', group: 'Liquidity Pools', mc: false, hidden: true };
      // No threshold axis when the node has no single numeric clause: two numeric clauses on one
      // node have no unique threshold, and inventing a winner would make the axis mean something
      // the author never wrote (the same rule a multi-class pool `target` follows).
      if (row.kind) {
        entries.push({
          ...common, opt: 'rate',
          key:          gateAxisKey(row.clauseId, GATE_AXIS_FIELD.THRESHOLD),
          label:        gateAxisLabel(row, GATE_AXIS_FIELD.THRESHOLD),
          defaultValue: row.threshold,
        });
      }
      entries.push({
        ...common, opt: 'year', type: 'Integer',
        key:          gateAxisKey(row.clauseId, GATE_AXIS_FIELD.DWELL),
        label:        gateAxisLabel(row, GATE_AXIS_FIELD.DWELL),
        defaultValue: row.dwell ?? GATE_DWELL_DEFAULT,
      });
    }
    return entries;
  }

  /**
   * The liquidity-pool size axes (design 110 §6.2), one per pool with a numeric target.
   *
   * Three things make these unlike every other generated entry, and all three are the same
   * fact — the owner is a pool inside the `liquidityGraph` param, not a domain record:
   *
   *   - **no `node`.** There is no record for the cascade to fan a value onto. The overlay is
   *     applied in `resolveLiquidityGraph` / `resolveLiquidityGraphSchedule`, on a copy of the
   *     authored graph, so the param the author wrote is never written to.
   *   - **the authored value is read from the typed `cfg.params` entry first.** That entry is
   *     the author's own graph; `cfg.parameters` is the flat bag an MC/Opt runner injects into
   *     (`two-param-stores-trap`). Seeding from the authored side is what makes the axis list
   *     stable across a sweep.
   *   - **`hidden: true`**, on the `BALANCE_TARGET` pattern: kept out of the param editor AND
   *     out of the persisted `cfg.params` (see `ScenarioLoader._mergeParamSchema`), so it is
   *     present only while a runner injects it and can never round-trip as a stale value
   *     (CTRL-9). An author who wants a different target edits the graph; the axis only ever
   *     scales what is written there.
   * @private
   */
  static _expandPoolTargetScales(cfg) {
    return scalablePoolTargets(authoredPoolGraphs(cfg)).map(row => ({
      key:          poolTargetScaleKey(row.poolId),
      label:        poolTargetScaleLabel(row),
      type:         'Number',
      group:        'Liquidity Pools',
      defaultValue: POOL_TARGET_SCALE_DEFAULT,
      // A household CHOICE and a scalar, so `opt: true` / `mc: false` (design 98 W2): how
      // many years of spending to hold in reserve is decided, not uncertain. `opt: 'rate'`
      // names the sweep kind explicitly because inference would read a center of 1.0 as a
      // rate by accident rather than on purpose.
      mc:           false,
      opt:          'rate',
      hidden:       true,
    }));
  }

  /**
   * Build the schema entries for one record from its template.
   * @private
   */
  static _expand(prefix, nodeType, record, identity, template) {
    if (!template || template.length === 0) return [];
    if (identity == null) {
      // No stateKey/id → the param can't be keyed and the cascade can't find the
      // record. Phase-1 prebuilt records always carry one; editor/Config-List
      // records without one are covered by the design 55 §3.1 stateKey-assignment
      // prerequisite (a later phase). Warn so the gap is visible, then skip.
      console.warn(
        `[ScenarioParamGenerator] ${nodeType} record "${record?.name ?? '?'}" has no ` +
        `${ID_KEYED_NODE_TYPES.has(nodeType) ? 'id' : 'stateKey'}; skipping ${template.length} generated param(s).`);
      return [];
    }
    const recordName = record.name || identity;
    const group = record.country ? `${record.country} · ${recordName}` : recordName;
    // A holdings-bearing account's balance is DERIVED from Σ holdings.marketValue (the
    // account editor disables the balance field and refuses to param-link it), and
    // holdings/basis are explicitly out of the param surface (design 55 §13). So a plain
    // scalar `balance` param would let a stale value rescale the holdings on Rebuild.
    // When the account has holdings we therefore SWAP the `balance` template field for a
    // hidden, compile-only `balanceTarget` MC/Opt lever (BALANCE_TARGET) that the loader
    // cascade honors non-destructively; a holdings-free account keeps its scalar `balance`.
    const hasHoldings = Array.isArray(record.holdings) && record.holdings.length > 0;
    return template
      .map((t) => (t.field === 'balance' && hasHoldings) ? BALANCE_TARGET : t)
      // A template field may be live for only SOME records of its type (design 106 §4):
      // `appliesTo(record)` is the per-record gate the type key cannot express. Absent ⇒
      // the field applies to every record of the type, which is every existing entry.
      .filter((t) => (typeof t.appliesTo !== 'function') || t.appliesTo(record))
      .map((t) => {
        const node = ID_KEYED_NODE_TYPES.has(nodeType)
          ? { type: nodeType, id: identity, field: t.field }
          : { type: nodeType, stateKey: identity, field: t.field };
        const entry = {
          key:          `${prefix}.${identity}.${t.field}`,
          label:        `${recordName} — ${t.label}`,
          type:         t.money ? 'Money' : t.type,
          // A template field may file itself outside its record's group — the move-in
          // date sits in "Cross Border" beside moveDate, the lever it is swept against.
          group:        t.group ?? group,
          // `blankValue`: what the model reads for a field the record leaves out (a farm
          // yield shock is 0), so a lever on it still has a centre (design 134 §13.3).
          // An explicit null stays null (a blank sale date means something).
          defaultValue: record?.[t.deriveDefaultFrom ?? t.field] === undefined
            ? t.blankValue : record[t.deriveDefaultFrom ?? t.field],
          node,
          mc:           t.mc  ?? false,
          opt:          t.opt ?? false,
        };
        if (t.hidden)  entry.hidden  = t.hidden;
        if (t.sweepUnset) entry.sweepUnset = true;
        // A date pinned to one day of the year (design 117 D5) — the editor, MC and Opt honour it.
        if (t.dateAnchor) entry.dateAnchor = t.dateAnchor;
        if (t.options) entry.options = t.options;
        // Field-level description (design 55 §4) → the param's hover tooltip in the
        // Scenario panel. Without it the tooltip falls back to the generated key
        // (`acct.<stateKey>.<field>`), which surfaced the raw stateKey on hover.
        if (t.description) entry.description = t.description;
        // design-10 Money seeding (§4). Deferred in Phase 1 (all templates Number),
        // but supported so a later phase flips `money: true` on a template field.
        if (t.money) {
          entry.defaultCurrency   = record.currency?.code ?? record.currency ?? 'USD';
          entry.currencyStateKeys = [`${identity}.${t.field}`];
        }
        return entry;
      });
  }
}

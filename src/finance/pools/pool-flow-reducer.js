/*
 * Copyright (c) 2026 Terry Packer.
 *
 * Licensed under the Apache License, Version 2.0 (the "License");
 * you may not use this file except in compliance with the License.
 * You may obtain a copy of the License at
 *
 *     http://www.apache.org/licenses/LICENSE-2.0
 */

import { Reducer, PRIORITY } from '../../simulation-framework/reducers.js';
import { ageAsOf }           from '../behavioral/rebalance-to-target-reducer.js';
import { toBaseCurrency, currencyOf } from '../fx/to-base-currency.js';
import { FLOW_EXECUTOR, FLOW_CADENCE, POOL_TARGET_MODE, POOL_SPEND_BASIS, POOL_DRAWDOWN_BASIS, POOL_GATE_SCOPE, POOL_REFILL, activeGraphAt } from './liquidity-graph.js';
import { poolContext, allPoolMetrics, householdReserve, priceLevelFor } from './pool-metrics.js';
import { tipsRealYield }     from '../economic-regimes/yield-curve.js';
import { RATE_KEYS }         from '../economic-regimes/rate-keys.js';
import { BOND_REDEEMED_TO_CASH } from '../economic-regimes/bond-maturity-reducer.js';

/**
 * DESIGN 97 §12.3/§12.6 — the REFILL RULE, which `FINDINGS.md` §6.4 called "probably 80 % of
 * the pools concept, and the one thing none of the current levers approximates".
 *
 * What actually governs a bucket strategy is not the draw order — §7 measured that and the
 * draw order alone already separates the arms — it is **whether the plan refills a drained
 * pool by selling the growth pool, and when**. Today that decision is implicit in the
 * design-61 drift band: spending drains BOND, the next rebalance restores the BOND target by
 * selling EQUITY, and net of the round trip the plan sold equity to fund spending, laundered
 * through the bond sleeve — invisible to a cover schedule, because bucket 2 looks refilled.
 *
 * This reducer makes that decision explicit and conditional:
 *
 *   - a **trigger** says when the destination wants money (`s` of an (s, S) band);
 *   - `amount.toTarget` says how far to fill it (`S`);
 *   - a **gate** says whether the SOURCE may be sold at all this period.
 *
 * `gate.sourceDrawdownUnder: 0` is §6.4's own proposal — "do not refill bucket 2 from bucket
 * 3 while bucket 3 is below its trailing high" — and `0.05` is the softer "harvest in up
 * markets" the bucket literature states. `gate.targetDrawdownOver` is the same machinery
 * pointing the other way and is how "buy the dip" is finally said (§7.0 recorded it as a
 * behaviour the engine did not have; it is a reverse edge).
 *
 * ── Ordering (§12.6) ────────────────────────────────────────────────────────────────
 * Runs at PRE_PROCESS on a period advance: AFTER inflation has moved `state.monthlyExpenses`
 * (a years-based trigger reads the live spend line) and the regime reducers have stamped
 * `state.activeRegimes` (gates read them), and BEFORE `RebalanceToTargetReducer`
 * (PRE_PROCESS + 4), which is executor 1. A period therefore reads:
 * **observe → refill → rebalance → spend.**
 *
 * ── What it writes ──────────────────────────────────────────────────────────────────
 *  - `state.liquidityPools[id]` — the per-pool cube: balance, capacity, target, cover, the
 *    persisted trailing `high`, the period's `marketReturn` (which the NEXT period's market
 *    gates read — see `_gateOpen`) and (for a TRAILING spend basis) `spendHistory`;
 *  - `state.poolRefillPlan` — what executor 1 must know: per-pool shortfall, and the set of
 *    source pools whose sale is VETOED this period;
 *  - one `POOL_FLOW_APPLY` per firing TRANSFER edge.
 *
 * `gatedFlows` on the cube is the field that makes the feature debuggable: the interesting
 * event is nearly always a flow that did NOT fire, and nothing else in the journal records
 * a non-event. `firedFlows` is its counterpart and is not redundant with the journal: only
 * a cross-account edge emits an action, so without it the ledger's visible half is the
 * TRANSFER edges alone and an in-portfolio edge reads as one that never fired.
 *
 * ── The opening cube (issue #894) ───────────────────────────────────────────────────
 * The cube is first stamped at the first period advance, but a bond can mature before it, and
 * the maturity-day rebalance (#889) needs the pool targets. So a BOND_REDEEMED_TO_CASH that
 * finds no cube resolves one, one step ahead of the rebalancer: balances, targets, cover, and
 * the gates' vetoes, with NO flow fired. Every later maturity uses the cube that is there.
 *
 *  - Its targets read the same spend line the first advance's do: a spending strategy solves
 *    at PRE_PROCESS + 4 or + 5, after this reducer, so neither has seen its level yet.
 *  - It is not an observed period. It carries no market reading, high or index, is marked
 *    `opening`, and the next evaluation reads it as no prior cube at all (`_priorCube`), so no
 *    gate sees a "prior year" that never happened.
 */
export class PoolFlowReducer extends Reducer {
  static type        = 'PoolFlowReducer';
  static description = 'Design 97 Part II: evaluates the liquidity graph\'s refill edges — (s,S) triggers and market-state gates — stamping per-pool metrics and emitting POOL_FLOW_APPLY for cross-account transfers.';

  /**
   * @param {object}  opts
   * @param {{pools:Array, flows:Array}} opts.graph       - a normalized liquidity graph
   * @param {boolean} [opts.flowsEnabled=true]            - false ⇒ topology + metrics, no firing
   * @param {string}  [opts.baseCurrency='USD']
   * @param {string}  [opts.expensesCurrency='RESIDENCE']
   */
  constructor({ graph, schedule = null, flowsEnabled = true, baseCurrency = 'USD',
                expensesCurrency = 'RESIDENCE', inflationExpectation = null, horizonEnd = null,
                pendingPools = null } = {}) {
    super('Pool Flows', PRIORITY.PRE_PROCESS + 3);   // before RebalanceToTarget (+4)
    this.graph              = graph;
    // Design 109 §6.1 — the shape SCHEDULE, when the plan has one. `graph` stays the fallback
    // and is what every unscheduled scenario uses, so the field below is the only thing a
    // plan without a schedule ever touches.
    this.schedule           = schedule;
    this.flowsEnabled       = flowsEnabled !== false;
    this.baseCurrency       = baseCurrency;
    this.expensesCurrency   = expensesCurrency;
    // Design 135 §3.2 — the expected-inflation spec a `realYieldOver` clause subtracts, the
    // same one a TIPS ladder's rungs are priced with (design 125), so the gate and the purchase
    // read one real yield. Null = trailing (design 121), as for the ladder.
    this.inflationExpectation = inflationExpectation;
    // Design 151 §4.2 — the plan end an AMORTIZED_YEARS target runs its pools to zero at. Set
    // only when some pool uses that mode, so every other graph serializes as before.
    this.horizonEnd = horizonEnd == null ? null : new Date(horizonEnd).toISOString();
    // Design 151 §14 (F1) — pools whose spending rule reads their balance (`wealthSpendBasis:
    // POOL`). For these the plan publishes this evaluation's net cross-account transfer, which
    // the apply reducer moves only after the spending rule (+5) has run. Null for every other
    // plan, so no state key appears.
    this.pendingPools = Array.isArray(pendingPools) && pendingPools.length ? [...pendingPools] : null;
    // `SPENDING_REFILL` is design 107 §5.1's paycheck. It runs THIS evaluator rather than a
    // second one: the demand, the gates, the shortfall sharing and the scoped draw are all
    // decisions, and two derivations of one decision is how they come to disagree. What it
    // does NOT run is the annual bookkeeping — see `isPaycheck` in `reduce`, and the narrowed
    // cube write-back at the end of it.
    this.reducedActionTypes   = ['US_PERIOD_ADVANCE', 'AU_PERIOD_ADVANCE', 'SPENDING_REFILL', BOND_REDEEMED_TO_CASH];
    this.generatedActionTypes = ['POOL_FLOW_APPLY'];
    // The pools a rebalance veto can actually bind on: `RebalanceToTargetReducer#_applyVeto`
    // pins the target of a vetoed pool's ALLOCATION classes, so a pool that narrows no
    // sleeves names no class and cannot be vetoed. See where it is read, below.
    // Memoized PER GRAPH rather than computed once, because design 109 lets the live graph
    // change mid-run and a veto set derived from the opening shape would keep vetoing pools a
    // later shape does not have. Keyed on the normalized graph object, which is built once at
    // load and never replaced, so this is one computation per shape for the whole run.
    this._vetoableByGraph = new WeakMap();
  }

  /**
   * The pools a rebalance veto can actually bind on, for `graph`: a pool that narrows no
   * sleeves names no ALLOCATION class and cannot be vetoed. §12.4c applies the same test on
   * the DESTINATION side — an EDGE-scoped gate into a pool that claims no class (an offset, a
   * savings facility) caps nothing, which is the scope's honest limit and must not be logged
   * as a decision — so the two sets are deliberately the same set.
   */
  _vetoableOf(graph) {
    if (!graph) return new Set();
    let set = this._vetoableByGraph.get(graph);
    if (!set) {
      set = new Set((graph.pools ?? [])
        .filter(p => (p.claims ?? []).some(c => c.sleeves?.length))
        .map(p => p.id));
      this._vetoableByGraph.set(graph, set);
    }
    return set;
  }

  /**
   * Design 109 §6.1 — the graph that governs `asOfMs`.
   *
   * Resolved once per evaluation, off the instant this reduce is already deciding at, and
   * then threaded as a parameter rather than re-read: a second resolution inside a helper
   * could see a different answer and the period would evaluate half its edges on each shape.
   */
  _graphAt(asOfMs) {
    if (!this.schedule) return this.graph;
    return activeGraphAt(this.schedule, asOfMs)?.graph ?? null;
  }

  /**
   * The book the PERCENT target modes read: Σ market value of every claimed account,
   * FX-normalised. Deliberately the pools' own book rather than the rebalancer's account
   * list — a percentage of "the book" has to mean a percentage of something the graph names.
   */
  _bookBase(state, graph) {
    const seen = new Set();
    let total  = 0;
    for (const pool of (graph?.pools ?? [])) {
      for (const { key } of pool.claims) {
        if (seen.has(key)) continue;
        seen.add(key);
        const a = state?.[key];
        if (!a || typeof a !== 'object') continue;
        const native = Array.isArray(a.holdings) && a.holdings.length
          ? a.holdings.reduce((s, h) => s + (h?.marketValue ?? 0), 0)
          : Math.max(0, a.balance ?? 0);
        total += toBaseCurrency(native, currencyOf(a, this.baseCurrency), this.baseCurrency, state);
      }
    }
    return total;
  }

  /**
   * What a flow's closed gate vetoes (§12.4c). Read off the gate ROOT, where `normalizeGate`
   * is the only place it may be written; absent ⇒ SOURCE, which is what every graph authored
   * before §12.4c means and why they are byte-identical.
   */
  _scopeOf(flow) {
    return flow?.gate?.scope ?? POOL_GATE_SCOPE.SOURCE;
  }

  /** Is a flow's gate open this period? The root of the composed evaluation (§20.15). */
  _gateOpen(flow, ctx) {
    if (!flow.gate) return { open: true, reason: null };
    return this._evalNode(flow.gate, flow, ctx, 'gate');
  }

  /**
   * One node of a composed gate (design 97 §20.15), and the dwell that makes it stateful.
   *
   * Evaluated in two steps, because they are two different questions:
   *
   *   1. the RAW condition — this node's own clauses, plus its children, right now;
   *   2. the DWELL — has that raw condition held for `sustainedYears` consecutive years?
   *
   * The streak advances at most once per year (`lastYear`), for the same reason the market
   * reading is annual: this reducer fires on both US_ and AU_PERIOD_ADVANCE, and a streak
   * that counted evaluations would reach `2` in one calendar year in a cross-border plan and
   * in two years in a US-only one, from the same authored number.
   *
   * The streak is updated on EVERY evaluation, including ones whose flow then moves nothing —
   * a dwell that only counted the periods somebody asked about would count the household's
   * demand rather than the market's behaviour.
   */
  _evalNode(node, flow, ctx, path) {
    const prev = ctx.streaksIn?.[flow.id]?.[path];
    // Design 135 §3.2 — the real-yield latch is decided HERE, beside the dwell, because both
    // are this node's memory of earlier years and both persist in the same streak record.
    const yieldGate = node.realYieldOver != null ? this._realYieldGate(node, ctx, prev) : null;
    const raw = this._rawNode(node, flow, yieldGate ? { ...ctx, yieldGate } : ctx, path);

    const want = node.sustainedYears ?? 1;
    const yearOf = ctx.yearOf;
    let n;
    if (!raw.open)                        n = 0;
    else if (prev?.lastYear === yearOf)   n = prev.n;                    // same year, no advance
    else if (prev?.lastYear === yearOf - 1) n = (prev.n ?? 0) + 1;
    else                                  n = 1;                         // first, or a gap
    if (ctx.streaksOut) {
      (ctx.streaksOut[flow.id] ??= {})[path] = { n, lastYear: yearOf,
        ...(yieldGate ? { yieldShut: yieldGate.shut } : {}) };
    }

    if (!raw.open) return raw;
    if (n >= want) return { open: true, reason: null };
    return { open: false, reason: `${path === 'gate' ? 'the gate' : path} has held ${n} of ${want} years` };
  }

  /**
   * Design 135 §3.2 — is a `realYieldOver` clause shut this period?
   *
   * Shut when the reading is under the threshold; with `reopenBand`, a clause that was shut
   * last time stays shut until the reading reaches threshold + band. No reading (no curve for
   * the rate key) is OPEN, `sourceReturnOver`'s absent-reading default: a plan with no yield
   * model must not quietly stop buying. `prev.yieldShut` is read from the streak record of the
   * PRIOR evaluation, so evaluating the same gate twice in one period cannot move the latch.
   */
  _realYieldGate(node, ctx, prev) {
    const rateKey = node.realYieldRateKey ?? RATE_KEYS.FIXED_INCOME_US;
    const reading = tipsRealYield(ctx.state, {
      rateKey, tenorYears: node.realYieldTenorYears ?? null, expectation: this.inflationExpectation,
    });
    if (reading == null || !Number.isFinite(reading)) return { shut: false, reading: null };
    const wasShut = prev?.yieldShut === true;
    const bar = node.realYieldOver + (wasShut ? (node.reopenBand ?? 0) : 0);
    return { shut: reading < bar - 1e-12, reading, bar };
  }

  /** This node's own clauses and its children — everything but the dwell. */
  _rawNode(node, flow, ctx, path) {
    const leaf = this._leafClauses(node, flow, ctx);
    if (!leaf.open) return leaf;

    for (const [i, kid] of (node.allOf ?? []).entries()) {
      const r = this._evalNode(kid, flow, ctx, `${path}.allOf[${i}]`);
      if (!r.open) return r;
    }
    if (node.anyOf?.length) {
      const reasons = [];
      let open = false;
      // Every branch is evaluated, never short-circuited: each carries its own dwell streak,
      // and a streak that only advanced until the first branch opened would count something
      // other than the years its own condition held.
      for (const [i, kid] of node.anyOf.entries()) {
        const r = this._evalNode(kid, flow, ctx, `${path}.anyOf[${i}]`);
        if (r.open) open = true;
        else reasons.push(r.reason);
      }
      if (!open) return { open: false, reason: `no branch open (${reasons.join('; ')})` };
    }
    if (node.not) {
      const r = this._evalNode(node.not, flow, ctx, `${path}.not`);
      if (r.open) return { open: false, reason: `${path}.not is satisfied` };
    }
    return { open: true, reason: null };
  }

  /**
   * The leaf clauses of ONE node — the gate vocabulary itself, unchanged by §20.15.
   *
   * Returns `{ open, reason }` — the reason is carried into the cube so a closed gate is a
   * recorded event rather than an absence.
   */
  _leafClauses(g, flow, { metrics, highs, indices, indexHighs, decayHighs, state, asOfMs, priorYearReturns, ignoreCover = false, yieldGate = null,
                          annualEssential = 0 }) {

    // Design 135 §3.2 — decided in `_evalNode` (it carries a latch); applied here.
    if (g.realYieldOver != null && yieldGate?.shut) {
      return { open: false, reason: `real yield ${(yieldGate.reading * 100).toFixed(2)}% is under ${(yieldGate.bar * 100).toFixed(2)}%` };
    }

    // Drawdown from the trailing high, on whichever series the gate names (§20.14). Both are
    // persisted pool state, not a journal window: a peak set before the run's start date is
    // not knowable from the journal, and the value has to survive serialization identically
    // or a replay diverges.
    //
    // INDEX is the flow-neutral series and answers the question the gate's NAME asks — "is
    // the market down?" — where BALANCE cannot separate that from "has this pool been spent".
    // Neither reads anything later than the last COMPLETED year: `_returnIndices` compounds
    // the prior year's stamp for the same reason `_priorYearReturns` reads it (§20.2).
    const onIndex = g.drawdownBasis === POOL_DRAWDOWN_BASIS.INDEX;
    // `highHalfLifeYears` swaps the all-time index high for a decaying one (`_returnIndices`).
    const halfLife = onIndex ? g.highHalfLifeYears : null;
    const drawdownOf = (poolId) => {
      const high = (halfLife != null ? decayHighs?.[poolId]?.[String(halfLife)]
                  : onIndex ? indexHighs?.[poolId] : highs[poolId]) ?? 0;
      const now  = onIndex ? (indices?.[poolId] ?? 0) : (metrics[poolId]?.balance ?? 0);
      // Design 124 — an EMPTY pool's balance drawdown is no signal, not 100%. Read literally it
      // shut a BALANCE gate for good the period the pool emptied, and the shut SOURCE gate kept
      // its household-wide veto for the rest of the run. A balance high has no household
      // analogue (the INDEX basis does — see `householdSleeveReturn`), so "no signal" it is:
      // 0, open, `sourceDrawdownUnder`'s absent-reading default.
      if (!onIndex && !(now > 0.005)) return 0;
      if (!(high > 0)) return 0;
      return Math.max(0, 1 - now / high);
    };
    const highWord = halfLife != null ? `its return index's ${halfLife}-year-half-life high`
                   : onIndex ? 'its return index\'s high' : 'its high';

    if (g.sourceDrawdownUnder != null && drawdownOf(flow.from) > g.sourceDrawdownUnder + 1e-12) {
      return { open: false, reason: `source ${flow.from} is ${(drawdownOf(flow.from) * 100).toFixed(1)}% below ${highWord}` };
    }
    if (g.targetDrawdownOver != null && drawdownOf(flow.to) < g.targetDrawdownOver - 1e-12) {
      return { open: false, reason: `destination ${flow.to} is not ${(g.targetDrawdownOver * 100).toFixed(0)}% below ${highWord}` };
    }
    // Market state — the last COMPLETED calendar year's reading, never this period's.
    //
    // `metrics[poolId].marketReturn` reads `state.effectiveGrowthRates`, and design 97 §20
    // measured what that means at this point in the period: `EquityReturnReducer` folds the
    // year's draw on at PRE_PROCESS + 1.5, this reducer runs at PRE_PROCESS + 3, and the
    // holdings grow later in the same period. A gate reading it live therefore knows the
    // return of the year it is deciding in — corr(reading_t, realized_t) = 1.0000 over 15
    // years, against 0.07 for the prior year (`probe-pool-gate-foresight.mjs`).
    //
    // That is clairvoyance, and it is worth a fortune for reasons that have nothing to do
    // with liquidity: a gate that pauses equity sales in the year the market is ABOUT to
    // fall makes every bucket arm look brilliant, believably, and silently. No household can
    // do it, so no gate may. Reading the previous period's stamped value makes the rule
    // implementable — "do not sell after a down year" — and turns the gate into a bet on
    // year-to-year predictability, which is a property of the RETURN PROCESS
    // (`equityReturnModel`) and therefore something a study can vary rather than assume.
    //
    // The unit is the calendar YEAR, not the period, and that is not a simplification. This
    // reducer fires on BOTH `US_PERIOD_ADVANCE` and `AU_PERIOD_ADVANCE`, six months apart, so
    // "the previous period's stamp" means last December on the January advance and THIS
    // JANUARY on the July one — half a year of foresight, surviving in exactly half the
    // evaluations. `_priorYearReturns` carries the last stamp from an EARLIER year across
    // every advance within a year, which is also the right unit on its own terms: the equity
    // tick is annual (`dt = 1`), so a year is the finest grain at which the signal changes.
    //
    // Null on the first year, and when neither the pool nor the household holds any of its
    // sleeves (POOL-12b): "no signal" is not "bad signal", so `sourceReturnOver` stays OPEN and
    // `targetReturnUnder` stays SHUT, matching each gate's own absent-reading default. An EMPTY
    // sleeve pool reads the household's return of its sleeves instead (design 124).
    const ret = (poolId) => priorYearReturns?.[poolId] ?? null;
    if (g.sourceReturnOver != null) {
      const r = ret(flow.from);
      if (r != null && r < g.sourceReturnOver) {
        return { open: false, reason: `source ${flow.from} is returning ${(r * 100).toFixed(1)}%` };
      }
    }
    if (g.targetReturnUnder != null) {
      const r = ret(flow.to);
      if (r == null || r >= g.targetReturnUnder) {
        return { open: false, reason: `destination ${flow.to} is not returning below ${(g.targetReturnUnder * 100).toFixed(0)}%` };
      }
    }
    // The cover floor: SHUT while the destination already holds `targetCoverUnder` years of
    // spending, OPEN below it. No spend line (yearsOfCover null) reads as covered, so the
    // clause cannot force a refill in a plan that states no spending.
    if (g.targetCoverUnder != null) {
      // `ignoreCover` asks "would the gate be open WITHOUT its cover floor?" (see `release`).
      if (ignoreCover) return { open: false, reason: 'cover floor ignored' };
      // Design 151 §4.3 — in floor-years when the clause says so: what the destination can
      // spend (ACCESSIBLE, as `yearsOfCover`) over the essential slice alone.
      const essential = g.spendBasis === POOL_SPEND_BASIS.ESSENTIAL;
      const cover = essential
        ? (annualEssential > 0 && metrics[flow.to] ? metrics[flow.to].accessible / annualEssential : null)
        : metrics[flow.to]?.yearsOfCover;
      if (cover == null || cover >= g.targetCoverUnder) {
        return { open: false, reason: `destination ${flow.to} holds ${cover == null ? 'no spend line' : cover.toFixed(1) + (essential ? ' floor-years' : ' years')}, not under ${g.targetCoverUnder}` };
      }
    }
    if (g.notInRegime) {
      const tags = new Set((state.activeRegimes ?? []).flatMap(r => r?.tags ?? []));
      const hit  = g.notInRegime.find(t => tags.has(t));
      if (hit) return { open: false, reason: `regime ${hit} is active` };
    }
    if (g.notBefore && asOfMs < Date.parse(g.notBefore)) return { open: false, reason: `before ${g.notBefore}` };
    if (g.notAfter  && asOfMs > Date.parse(g.notAfter))  return { open: false, reason: `after ${g.notAfter}` };
    if (g.ageOver != null || g.ageUnder != null) {
      const primaryKey = Object.keys(state.people ?? {})[0];
      const age = ageAsOf(state.people?.[primaryKey]?.birthDate, asOfMs);
      if (age == null) return { open: true, reason: null };   // no birth date ⇒ the age gate cannot bind
      if (g.ageOver  != null && age < g.ageOver)  return { open: false, reason: `age ${age.toFixed(1)} < ${g.ageOver}` };
      if (g.ageUnder != null && age > g.ageUnder) return { open: false, reason: `age ${age.toFixed(1)} > ${g.ageUnder}` };
    }
    return { open: true, reason: null };
  }

  /**
   * Per pool, the market return of the last COMPLETED calendar year — what the gates act on.
   *
   * `marketReturnYear` is the year a cube entry's `marketReturn` was observed in. On the first
   * advance of a year the prior entry is necessarily from an earlier year, so its
   * `marketReturn` IS last year's; on any later advance within the same year the earlier
   * advance has already overwritten it with this year's, so the value it resolved is carried
   * forward instead. A year with no advance at all simply leaves the most recent completed
   * year standing, which is what "the last thing that finished" means.
   */
  _priorYearReturns(prior, yearOf, graph) {
    const out = {};
    for (const pool of (graph?.pools ?? [])) {
      const p = prior?.[pool.id] ?? {};
      out[pool.id] = (p.marketReturnYear != null && p.marketReturnYear >= yearOf)
        ? (p.priorYearReturn ?? null)
        : (p.marketReturn ?? null);
    }
    return out;
  }

  /**
   * Per pool, the flow-neutral RETURN INDEX and its running peak (§20.14) — the series a
   * `drawdownBasis: INDEX` gate measures against.
   *
   * A unit-value series: it starts at 1.0 and compounds one factor per COMPLETED calendar
   * year. Nothing a household does moves it — a withdrawal, a refill and a rebalance all
   * leave it alone — which is the entire point, and the property a peak BALANCE cannot have
   * in a plan being spent down (`poolMarketReturn`'s docstring is the measurement).
   *
   * The year test is `_priorYearReturns`' test, and for the same reason: a cube entry stamped
   * in an EARLIER year carries a year that has now finished, so its `marketReturn` is a
   * completed factor; an entry stamped in THIS year is the year in progress and compounding
   * it would hand the gate the return of the year it is deciding in (§20.2). A second advance
   * within one year therefore compounds nothing and reads the same index as the first, which
   * is also what makes the two advances agree.
   *
   * A null `marketReturn` (no signal) does not compound: the index, its high and every
   * decaying high stay exactly where they are. That FREEZES the drawdown at its last value —
   * it does not read 0 — which is why design 124 gave an empty sleeve pool the household's
   * return of its sleeves (`householdSleeveReturn`): before it, a pool that emptied during a
   * crash kept its gate shut, and its household-wide veto, for the rest of the run. Null now
   * means the household holds none of the pool's sleeves either, or a whole-account pool.
   */
  _returnIndices(prior, yearOf, graph) {
    const indices = {};
    const highs   = {};
    // The DECAYING highs (`highHalfLifeYears`), one per half-life the graph's gates name, and
    // none at all when no gate names one — so a graph without the field carries no new state
    // and its runs are byte-identical. Each decays by 2^(−1/h) per COMPLETED year, on the same
    // `done` test as the index, so a second advance within a year reads what the first did,
    // and is then lifted to the index if the index is higher. Seeded from the all-time high: a
    // half-life that first appears mid-run (a shape switch) starts from the peak the pool has
    // actually had, not from wherever the index happens to be.
    const halfLives = _gateHalfLives(graph);
    const decay = halfLives.length ? {} : null;
    for (const pool of (graph?.pools ?? [])) {
      const p     = prior?.[pool.id] ?? {};
      const start = p.returnIndex ?? 1;
      const done  = p.marketReturnYear != null && p.marketReturnYear < yearOf && p.marketReturn != null;
      const idx   = done ? start * (1 + p.marketReturn) : start;
      indices[pool.id] = idx;
      highs[pool.id]   = Math.max(p.returnIndexHigh ?? idx, idx);
      if (decay) {
        decay[pool.id] = {};
        for (const h of halfLives) {
          const key  = String(h);
          const prev = p.returnIndexDecayHighs?.[key] ?? p.returnIndexHigh ?? start;
          decay[pool.id][key] = Math.max(idx, done ? prev * Math.pow(2, -1 / h) : prev);
        }
      }
    }
    return { indices, indexHighs: highs, decayHighs: decay };
  }

  /** How much the destination is asking for, or 0 when the trigger has not tripped. */
  _demand(flow, pool, m, ctx, poolState) {
    const t = flow.trigger;
    if (t?.below) {
      const level = t.below.mode === POOL_TARGET_MODE.YEARS_OF_SPEND
        ? t.below.value * (t.below.spendBasis === POOL_SPEND_BASIS.TRAILING ? (ctx.trailingSpend ?? ctx.annualSpend)
          : t.below.spendBasis === POOL_SPEND_BASIS.ESSENTIAL ? (ctx.annualEssential ?? 0) : ctx.annualSpend)
        : t.below.mode === POOL_TARGET_MODE.PERCENT ? t.below.value * ctx.bookBase
        : t.below.mode === POOL_TARGET_MODE.REAL_AMOUNT ? t.below.value * priceLevelFor(t.below, ctx)
        : t.below.value;
      if (m.balance >= level) return 0;                     // still inside the band — do nothing
    } else if (t?.belowTargetFraction != null) {
      if (m.target == null || m.balance >= m.target * t.belowTargetFraction) return 0;
    }
    // The band's UPPER edge: `toTarget` fills to S, not back to s. That separation is the
    // whole point — refilling only to the trigger level makes the edge fire every period.
    return flow.amount.toTarget ? m.shortfall : Infinity;
  }

  reduce(state, action, date) {
    // Design 107 §5.1 — a PAYCHECK evaluation. It shares every DECISION with a period
    // advance and none of the annual BOOKKEEPING, and the split is not cosmetic: the cube
    // carries four series that are defined per calendar year — the market observation
    // (`marketReturn` / `marketReturnYear`), the compounded return index and its peak, the
    // trailing balance high, and the gate dwell streaks. Re-stamping any of them on a
    // paycheck date would hand a later year's gate a mid-year reading of the year it is
    // deciding in, which is the §20.2 clairvoyance defect arriving by a new road.
    const isPaycheck = action?.type === 'SPENDING_REFILL';
    // Issue #894 — a maturity resolves the OPENING cube when there is none, and is otherwise
    // not this reducer's business. See the class header.
    const isOpening  = action?.type === BOND_REDEEMED_TO_CASH;
    if (isOpening && state.liquidityPools) return this.newState(state);
    const asOfMs = action?.date != null ? new Date(action.date).getTime()
                 : ((isPaycheck || isOpening) && date) ? new Date(date).getTime()
                 : (state.currentPeriods?.[action?.type === 'AU_PERIOD_ADVANCE' ? 'AU' : 'US']?.startMs
                    ?? (date ? new Date(date).getTime() : Date.now()));

    // Design 109 §6.1 — the shape that governs this instant. Resolved ONCE, here, and passed
    // down; every `this.graph` below became `graph` so a period cannot evaluate half its
    // edges on one shape and half on another.
    // The opening cube takes the graph in STATE, which is the one the rebalancer reads: a
    // scheduled shape switches on an advance, so one dated since the start is not live yet.
    const graph = isOpening ? (state.liquidityGraph ?? this._graphAt(asOfMs)) : this._graphAt(asOfMs);
    if (!graph) return this.newState(state);

    const vetoable = this._vetoableOf(graph);

    const ctx = poolContext(state, {
      expensesCurrency: this.expensesCurrency,
      baseCurrency:     this.baseCurrency,
      bookBase:         this._bookBase(state, graph),
      // §24.3 — the instant the pools' age gates are asked about. THIS value, the one the
      // gates and the telemetry below already run on, so a period cannot report a wrapper as
      // locked while deciding on a date that says it is open.
      asOf:             asOfMs,
      horizonMs:        this.horizonEnd != null ? Date.parse(this.horizonEnd) : null,
    });

    const prior   = _priorCube(state);
    const metrics = allPoolMetrics(state, graph, ctx);
    const yearOf  = new Date(asOfMs).getUTCFullYear();
    const priorYearReturns = this._priorYearReturns(prior, yearOf, graph);
    const { indices, indexHighs, decayHighs } = this._returnIndices(prior, yearOf, graph);

    // The trailing high, monotone, updated BEFORE the gates read it so a pool at a fresh peak
    // this period reads as 0% below its high rather than as one period stale.
    //
    // A PAYCHECK evaluation does NOT advance it. The high is a per-year observation like the
    // rest of the series below, and a quarterly paycheck would otherwise sample the balance
    // four extra times a year — ratcheting the peak of a pool that is merely being refilled,
    // and so widening every `drawdownBasis: BALANCE` gate's measured drawdown for reasons
    // that have nothing to do with the market.
    const highs = {};
    for (const pool of graph.pools) {
      highs[pool.id] = isPaycheck
        ? (prior[pool.id]?.high ?? metrics[pool.id].balance)
        : Math.max(prior[pool.id]?.high ?? 0, metrics[pool.id].balance);
    }

    // The dwell streaks (§20.15). Persisted on the DESTINATION pool's cube entry — a flow has
    // exactly one `to`, so no new state key is needed and the counters travel with the rest of
    // the pool state through serialization and replay. Merged into one map here because the
    // evaluator asks by flow id, not by pool.
    const streaksIn = {};
    for (const pool of graph.pools) {
      for (const [flowId, paths] of Object.entries(prior[pool.id]?.gateStreaks ?? {})) {
        streaksIn[flowId] = { ...(streaksIn[flowId] ?? {}), ...paths };
      }
    }
    const streaksOut = {};

    const gatedFlows = [];
    const inflow     = {};
    const outflow    = {};
    const vetoed     = new Set();
    const capped     = new Set();   // §12.4c — EDGE-scoped: destinations the rebalancer may not grow
    const release    = [];          // cover-floor partial refills through a still-vetoed source
    const transfers  = [];
    const fired      = [];
    const adjust     = {};
    // Issue #892 — TRANSFER edges that share a destination with an earlier one, and how much
    // more each could give if that earlier one delivers less than it promised here.
    const standby           = [];
    const promisedTransfers = {};
    const madeUp            = state.poolRefillPlan?.madeUp ?? [];
    // Issue #893 — pools an in-portfolio edge is filling now, so the rebalancer may grow them.
    const growing           = new Set();

    if (this.flowsEnabled) {
      // Deterministic evaluation order (§12.5): destination spend order, then edge priority,
      // then id. A period must be replayable, and two edges into one pool must not race.
      const orderOf = new Map(graph.pools.map(p => [p.id, p.spendOrder ?? Number.MAX_SAFE_INTEGER]));
      const flows = [...graph.flows].sort((a, b) =>
        (orderOf.get(a.to) - orderOf.get(b.to)) || (a.priority - b.priority) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));

      for (const flow of flows) {
        // Design 107 §5.1 — the two trigger sets are DISJOINT. A period advance never
        // evaluates a PAYCHECK edge, and a paycheck evaluates nothing else. Without the
        // second half a paycheck would re-decide every ordinary refill on a mid-year
        // reading; without the first, a PAYCHECK edge authored on the AU calendar would
        // still fire on the 1 January advance, which is the defect the cadence exists to fix.
        const isPaycheckFlow = flow.cadence === FLOW_CADENCE.PAYCHECK;
        if (isPaycheck !== isPaycheckFlow) continue;
        if (flow.cadence === 'ANNUAL' && (prior[flow.to]?.lastFired?.[flow.id] === yearOf
            || madeUp.some(m => m.id === flow.id && m.year === yearOf))) continue;

        const gateCtx = { metrics, highs, indices, indexHighs, decayHighs, state, asOfMs,
                          priorYearReturns, streaksIn, streaksOut, yearOf, annualEssential: ctx.annualEssential ?? 0 };
        let gate = this._gateOpen(flow, gateCtx);
        // A gate opened ONLY by its cover floor (`targetCoverUnder`) refills the destination up
        // to that floor, not to its full target: the market clause is still saying "do not sell
        // the source", and the floor is a minimum, not a licence to rebuild the whole reserve at
        // the bottom (macro-regimes §16: a full refill sold equity into a recovery). So the edge
        // is treated as SHUT — its source stays vetoed — with a `release` the rebalancer may
        // sell through the veto. Re-evaluated without streak writes, so dwells count once.
        // A cross-account TRANSFER has no veto to keep, so it simply stays open with its
        // amount capped at the floor (`coverCap`).
        let coverFloor = null, coverLevel = null, coverCap = Infinity, coverWant = Infinity;
        if (gate.open) {
          // Design 151 §4.3 — the floor in MONEY, each clause in its own spend line.
          const floorMoney = _maxCoverLevel(flow.gate, ctx);
          if (floorMoney != null && !this._gateOpen(flow, { ...gateCtx, streaksOut: null, ignoreCover: true }).open) {
            const level = floorMoney - (metrics[flow.to].balance + (inflow[flow.to] ?? 0));
            if (flow.executor === FLOW_EXECUTOR.TRANSFER) {
              coverCap  = Math.max(0, level);
              coverWant = Math.max(0, floorMoney - metrics[flow.to].balance);
            }
            else {
              coverFloor = _maxCoverFloor(flow.gate);
              coverLevel = floorMoney;
              gate = { open: false, reason: `only the ${coverFloor}-year cover floor is open` };
            }
          }
        }
        const dest = metrics[flow.to];
        const src  = metrics[flow.from];
        // Recompute the destination's shortfall against what earlier edges already promised
        // it: two sources into one pool must SHARE the shortfall, not each fill it.
        const promised = inflow[flow.to] ?? 0;
        const destNow  = { ...dest, balance: dest.balance + promised, shortfall: Math.max(0, dest.shortfall - promised) };
        // Design 151 §16 — an excess flow is sized by its SOURCE: what it holds above its own
        // target, less what earlier edges already promised out of it this period.
        // With `toTarget` as well (§17), capped at what the destination is short.
        const demandOf = (m) => this._demand(flow, graph.pools.find(p => p.id === flow.to), m, ctx, prior[flow.to]);
        const demand   = () => demandOf(destNow);
        const excess   = flow.amount.excessOverTarget
          ? (Number.isFinite(src.target) ? Math.max(0, src.balance - (outflow[flow.from] ?? 0) - src.target) : 0)
          : null;
        const want     = excess == null ? demand()
          : flow.amount.toTarget ? Math.min(excess, demand()) : excess;

        if (coverFloor != null) {
          const level = coverLevel - (dest.balance + (inflow[flow.to] ?? 0));
          if (level > 0.01) {
            growing.add(flow.to);
            release.push({ from: flow.from, to: flow.to, amountBase: +level.toFixed(2) });
            inflow[flow.to] = (inflow[flow.to] ?? 0) + level;
            if (!isOpening) fired.push({ id: flow.id, from: flow.from, to: flow.to, amount: +level.toFixed(2), executor: flow.executor, coverFloor });
          }
        }
        if (!gate.open) {
          // Record the non-event, and veto the SOURCE's rebalance sale: a gate that stops the
          // explicit refill but leaves the drift band selling the same sleeve for the same
          // reason has changed nothing (`FINDINGS.md` §6.4's laundering, exactly).
          //
          // The veto is recorded only for a source the rebalancer could actually sell.
          // `_applyVeto` pins the target of the vetoed pool's ALLOCATION classes, so a pool
          // that names none — a cash, savings or offset pool — cannot be vetoed by it, and
          // logging one anyway put hundreds of phantom "rebalance veto" rows in the panel for
          // a decision that was never taken. Measured on a real plan: a permanently shut edge
          // out of an offset pool logged a veto in every period of a 35-year run, and it was
          // the first thing the author went looking at (§20.18).
          if (want > 0) {
            gatedFlows.push({ id: flow.id, from: flow.from, to: flow.to, reason: gate.reason, wanted: +want.toFixed(2) });
            // §12.4c — `vetoed` is the SOURCE-scoped list and keeps its exact meaning. An
            // EDGE-scoped gate vetoes too, but at its DESTINATION, and `_applyVeto` reads
            // that off `gated` (which already carries the edge's `to`) rather than from a
            // second list here. Adding an EDGE-scoped source to BOTH would floor the source
            // and cap the destination — twice the constraint the author asked for.
            if (this._scopeOf(flow) === POOL_GATE_SCOPE.SOURCE) {
              if (vetoable.has(flow.from)) vetoed.add(flow.from);
            } else if (vetoable.has(flow.to)) {
              // The EDGE half of the same decision. Recorded HERE rather than re-derived by
              // the rebalancer from `gated` + a flow lookup, because the panel needs it too
              // and two derivations of one decision is how they come to disagree — the same
              // reason `vetoed` is a list and not a predicate. `_cappable` mirrors
              // `_vetoable`: a destination that narrows no sleeve names no class, so capping
              // it would log a decision that was never taken (§20.18's phantom-veto rows).
              capped.add(flow.to);
            }
          }
          continue;
        }
        if (want > 0 && flow.executor !== FLOW_EXECUTOR.TRANSFER) growing.add(flow.to);
        if (isOpening) continue;   // targets and vetoes only: no flow runs before an advance

        const givable = Math.max(0, (src.available ?? 0) - (outflow[flow.from] ?? 0));
        // Everything that limits this edge apart from what its destination still wants.
        const limit = Math.min(
          givable,
          flow.amount.fractionOfSource != null ? src.balance * flow.amount.fractionOfSource : Infinity,
          // Never past the destination's ceiling — the offset's amortising cap is the reason
          // capacity exists at all (§12.1), and pushing cash past it buys nothing.
          Math.max(0, destNow.headroom),
          flow.amount.max ?? Infinity,
          excess ?? Infinity,
        );
        let amount = want > 0 ? Math.min(want, limit, coverCap) : 0;
        if (!Number.isFinite(amount) || amount <= 0
            || (flow.amount.min != null && amount < flow.amount.min)) amount = 0;

        // Issue #892 — this edge was sized against an earlier transfer's PROMISE. What its
        // destination would have asked it for with nothing promised says whether it would have
        // stepped in; `over` is how far the promises run past that ask.
        if (flow.executor === FLOW_EXECUTOR.TRANSFER && promisedTransfers[flow.to] > 0 && flow.amount.toTarget) {
          const alone = Math.min(demandOf(dest), coverWant);
          if (alone > 0 && limit > amount) {
            const over = Math.max(0, promised - alone);
            standby.push({ id: flow.id, from: flow.from, to: flow.to, spare: limit - amount,
              ...(over > 0.005 ? { over: +over.toFixed(2) } : {}),
              ...(amount === 0 && flow.amount.min != null ? { min: flow.amount.min } : {}) });
          }
        }
        if (!(amount > 0)) continue;

        inflow[flow.to]    = (inflow[flow.to] ?? 0) + amount;
        outflow[flow.from] = (outflow[flow.from] ?? 0) + amount;
        // The firing, recorded for BOTH executors and before the executor split below.
        // `gatedFlows` made the non-event visible; without its counterpart the visible half
        // of the ledger is only the cross-account edges, because those are the only ones that
        // emit an action. An in-portfolio edge is realized as a veto on a rebalance leg and
        // emits nothing per-edge, so a reader counting `POOL_FLOW_APPLY` sees "this edge never
        // fired" for an edge that fired every year its gate was open. Measured on a real plan:
        // an edge with 81 gated evaluations and 4 firings read as 81 and 0.
        fired.push({ id: flow.id, from: flow.from, to: flow.to,
                     amount: +amount.toFixed(2), executor: flow.executor });
        if (flow.executor === FLOW_EXECUTOR.TRANSFER) {
          promisedTransfers[flow.to] = (promisedTransfers[flow.to] ?? 0) + amount;
          // Design 109 §6.1 — the plan carries the SHAPE it was computed under. The apply
          // side resolves THAT shape rather than re-resolving its own: it has no date of its
          // own (it reads `from`/`to` off the action), and a reducer pair that disagreed
          // about which shape is live would be the `journal-entry-per-reducer` class of
          // defect with money in it. Stamped only when a schedule exists, so an unscheduled
          // run's action is byte-identical to today's.
          transfers.push({ type: 'POOL_FLOW_APPLY', flowId: flow.id, from: flow.from, to: flow.to,
            amountBase: +amount.toFixed(2), year: yearOf,
            ...(this.schedule ? { shapeId: activeGraphAt(this.schedule, asOfMs)?.shapeId ?? null } : {}) });
        } else if (flow.amount.fractionOfSource != null) {
          // An IN-PORTFOLIO edge is executed by the rebalancer, and the two `amount` forms
          // mean different things there:
          //   · `toTarget` — the destination's own target already says how big it should be,
          //     so the edge adds nothing but its GATE. Recording an adjustment too would
          //     fill the pool twice.
          //   · `fractionOfSource` — this is the case the target cannot express ("on a 20 %
          //     drawdown, rotate a quarter of the reserve into equity"), so it is stamped as
          //     a shift in the target mix. It lasts while the gate is open and unwinds when
          //     it closes, which is what a dip-buy is: a temporary overweight.
          adjust[flow.to]   = (adjust[flow.to]   ?? 0) + amount;
          adjust[flow.from] = (adjust[flow.from] ?? 0) - amount;
        }
      }
    }

    // Issue #893 — a pool only the graph's flows may fill, that no in-portfolio edge is filling:
    // the rebalancer may not grow it, by the same cap an EDGE-scoped gate puts on a destination.
    if (this.flowsEnabled) {
      for (const pool of graph.pools) {
        if (pool.refill === POOL_REFILL.FLOWS && metrics[pool.id].shortfall > 0
            && vetoable.has(pool.id) && !growing.has(pool.id)) capped.add(pool.id);
      }
    }

    // A later edge may have drawn on the same source since, so a spare is never more than what
    // the whole plan leaves there.
    const standbyOut = standby
      .map(e => ({ ...e, spare: +Math.min(e.spare, (metrics[e.from].available ?? 0) - (outflow[e.from] ?? 0)).toFixed(2) }))
      .filter(e => e.spare > 0.005);

    // ── the cube ────────────────────────────────────────────────────────────────────
    const liquidityPools = {};
    for (const pool of graph.pools) {
      const m = metrics[pool.id];
      const p = prior[pool.id] ?? {};
      const entry = {
        balance:      +m.balance.toFixed(2),
        // §24.3 — what a penalty-free draw could reach, and the remainder. Stamped beside
        // `balance` rather than derived in the panel, for the reason every other cube field
        // is: the panel must replay the number the RUN used, not recompute one that can drift
        // from it. Identical to `balance`/0 on a pool with no gated claim, which is every pool
        // in every scenario that does not claim a wrapper.
        accessible:   +m.accessible.toFixed(2),
        locked:       +m.locked.toFixed(2),
        // The earliest gate still shut, as an ISO instant, or null. Absent-as-null rather than
        // omitted, because the cube is reconstructed from journal DIFFS and carries the last
        // value forward: a field that vanished on the period a gate opened would keep showing
        // the old date forever (`pool-history.js`).
        unlocksAt:    m.unlocksAt,
        capacity:     +m.capacity.toFixed(2),
        utilised:     +m.utilised.toFixed(2),
        target:       m.target != null ? +m.target.toFixed(2) : null,
        // The reserve HELD and the reserve ASKED FOR, in the same unit (design 97 §23.4).
        // Both, because one number cannot distinguish a plan short of its own policy from a
        // policy that asked for little, and those call for opposite fixes. `asked` is null on
        // a pool with no target — it takes the residual and was never asked for a number,
        // which is not the same as being asked for zero.
        yearsOfCover:       m.yearsOfCover != null ? +m.yearsOfCover.toFixed(3) : null,
        yearsOfCoverTarget: m.yearsOfCoverTarget != null ? +m.yearsOfCoverTarget.toFixed(3) : null,
        high:         +highs[pool.id].toFixed(2),
        // This period's observation and the year it was taken in — read by a LATER year's
        // gates (see `_priorYearReturns`). Also the only record of what a pool's market was
        // doing in a period: the journal carries the rate table, not the pool's weighted view
        // of it.
        marketReturn:     m.marketReturn != null ? +m.marketReturn.toFixed(6) : null,
        marketReturnYear: yearOf,
        // Design 124 — present only while the pool is EMPTY and its market is the household's
        // holdings of its sleeves, with the year that began. Absent otherwise, so a pool that
        // never empties stamps exactly what it always did (a vanished field diffs to null).
        ...(m.marketBasis ? { marketBasis: m.marketBasis,
          marketBasisSince: p.marketBasis === m.marketBasis ? (p.marketBasisSince ?? yearOf) : yearOf } : {}),
        // What the gates ACTED on this period. Persisted rather than re-derived because a
        // second advance in the same year must reach the same conclusion as the first, and
        // because a closed gate is only debuggable next to the number that closed it.
        priorYearReturn:  priorYearReturns[pool.id] != null ? +priorYearReturns[pool.id].toFixed(6) : null,
        // The flow-neutral series and its peak (§20.14). Persisted rather than re-derived for
        // the reason `high` is: the index is a product over every completed year of the run,
        // and a replay that started later would compound a different number of factors.
        returnIndex:     +indices[pool.id].toFixed(8),
        returnIndexHigh: +indexHighs[pool.id].toFixed(8),
        // Only when a gate names a `highHalfLifeYears`, keyed by that half-life.
        ...(decayHighs ? { returnIndexDecayHighs: Object.fromEntries(Object.entries(decayHighs[pool.id])
          .map(([k, v]) => [k, +v.toFixed(8)])) } : {}),
        inflow:       +(inflow[pool.id] ?? 0).toFixed(2),
        outflow:      +(outflow[pool.id] ?? 0).toFixed(2),
        gatedFlows:   gatedFlows.filter(g => g.to === pool.id || g.from === pool.id),
        // The other half of the ledger, on the same terms as `gatedFlows`: recorded on both
        // endpoints, so a reader looking at one pool sees everything that touched it.
        firedFlows:   fired.filter(f => f.to === pool.id || f.from === pool.id),
        // An edge that fired only to make up another's gap (issue #892) counts as fired.
        lastFired:    { ...(p.lastFired ?? {}), ...Object.fromEntries(madeUp
          .filter(m => m.to === pool.id || m.from === pool.id).map(m => [m.id, m.year])) },
      };
      if (isOpening) {
        liquidityPools[pool.id] = _openingEntry(entry);
        continue;
      }
      // Dwell counters for every flow INTO this pool. Carried forward when a flow was not
      // evaluated this period — a `cadence: ANNUAL` edge that already fired skips the
      // evaluation, and dropping its streak would silently restart a multi-year dwell every
      // time the edge fired.
      const streaks = {};
      for (const flow of graph.flows) {
        if (flow.to !== pool.id) continue;
        const now = streaksOut[flow.id] ?? streaksIn[flow.id];
        if (now) streaks[flow.id] = now;
      }
      if (Object.keys(streaks).length) entry.gateStreaks = streaks;
      // Stamped from every firing, not just the transfers. `cadence: ANNUAL` reads this back
      // (`prior[flow.to]?.lastFired?.[flow.id]`), so stamping only the TRANSFER half left an
      // ANNUAL in-portfolio edge free to fire again on the second advance of the same year —
      // re-deciding on an equity reading that only changes annually.
      for (const f of fired) {
        if (f.to === pool.id || f.from === pool.id) entry.lastFired[f.id] = yearOf;
      }
      // ── design 107 §5.1 — a PAYCHECK evaluation writes a NARROWER entry ────────────────
      //
      // Everything above that is a per-calendar-year observation is taken back from the prior
      // entry rather than restamped: the market reading and the year it belongs to, the
      // compounded return index and its peak, the trailing balance high, the gate dwell
      // streaks, and (below) the trailing spend history. What a paycheck legitimately updates
      // is the LIVE metrics — balance, target, cover — and the record of what it itself moved.
      //
      // Written as "start from prior, keep the live fields" rather than a list of fields to
      // skip, because the failure modes are asymmetric: forgetting to carry a series silently
      // corrupts a multi-year accumulator, while carrying one field too many shows up as a
      // stale number in a panel. The safe default is to carry.
      //
      // `inflow`/`outflow`/`firedFlows`/`gatedFlows` ACCUMULATE instead of replacing. The two
      // evaluations describe disjoint edge sets inside one period, and a US paycheck shares
      // 1 January with the US advance — replacing would silently drop whichever ran first.
      if (isPaycheck && prior[pool.id]) {
        const q = prior[pool.id];
        liquidityPools[pool.id] = {
          ...q,
          balance:            entry.balance,
          // §24.3 — LIVE figures, like the balance and the cover beside them. A gate opens on
          // a date, not on an advance, so a paycheck evaluation that carried a stale
          // `accessible` forward would report a wrapper as locked for up to a year after it
          // opened — on the one figure whose whole job is to say when.
          accessible:         entry.accessible,
          locked:             entry.locked,
          unlocksAt:          entry.unlocksAt,
          capacity:           entry.capacity,
          utilised:           entry.utilised,
          target:             entry.target,
          yearsOfCover:       entry.yearsOfCover,
          yearsOfCoverTarget: entry.yearsOfCoverTarget,
          inflow:      +((q.inflow  ?? 0) + (inflow[pool.id]  ?? 0)).toFixed(2),
          outflow:     +((q.outflow ?? 0) + (outflow[pool.id] ?? 0)).toFixed(2),
          firedFlows:  [...(q.firedFlows ?? []), ...entry.firedFlows],
          gatedFlows:  [...(q.gatedFlows ?? []), ...entry.gatedFlows],
          lastFired:   entry.lastFired,
          // The rebalancer runs on an advance, not here (issue #893).
          ...('rebalancedIn' in q ? { rebalancedIn: null } : {}),
        };
        continue;
      }
      // The TRAILING spend basis needs a series, and it has to be state: a window that
      // predates the run's start date is not recoverable from the journal.
      if (pool.target?.spendBasis === POOL_SPEND_BASIS.TRAILING
          || pool.capacity?.spendBasis === POOL_SPEND_BASIS.TRAILING) {
        const hist = Array.isArray(p.spendHistory) ? p.spendHistory : [];
        const keep = Math.max(pool.target?.trailingYears ?? 0, pool.capacity?.trailingYears ?? 0, 1);
        entry.spendHistory = [...hist, +ctx.annualSpend.toFixed(2)].slice(-keep);
      }
      liquidityPools[pool.id] = entry;
    }

    // The household reserve, across the WHOLE book (design 97 §22.3 extended). Stamped here
    // rather than derived in the panel for the reason every other cube field is: it must
    // travel through serialization and the journal diff identically, so the panel replays
    // the number the run actually used instead of recomputing one that can drift from it.
    const reserve = householdReserve(state, ctx, new Date(asOfMs));

    return this.newState(state, {
      liquidityPools,
      liquidityReserve: {
        accessible:   +reserve.accessible.toFixed(2),
        locked:       +reserve.locked.toFixed(2),
        yearsOfCover: reserve.yearsOfCover != null ? +reserve.yearsOfCover.toFixed(3) : null,
      },
      // What executor 1 reads. `shortfall` is what the rebalancer should still try to fill;
      // `vetoed` is the set of source pools whose sale it must NOT make this period.
      poolRefillPlan: {
        shortfall: Object.fromEntries(graph.pools.map(p => [p.id, +(metrics[p.id].shortfall ?? 0).toFixed(2)])),
        vetoed:    [...vetoed],
        // Spread, not a bare `[]`: a graph with no EDGE-scoped gate must gain NO state key at
        // all, so no whole-state fixture grows a line to say nothing ("absent is absent").
        ...(capped.size ? { capped: [...capped] } : {}),
        gated:     gatedFlows,
        // Per-pool target shifts for executor 1 (in-portfolio `fractionOfSource` edges).
        adjust:    Object.fromEntries(Object.entries(adjust).map(([k, v]) => [k, +v.toFixed(2)])),
        // Cover-floor refills the rebalancer may sell through a veto; absent when none.
        ...(release.length ? { release } : {}),
        // Issue #892 — what PoolFlowApplyReducer may call on when a transfer under-delivers.
        ...(standbyOut.length ? { standby: standbyOut } : {}),
        ...(this.pendingPools ? { pending: _pendingFor(this.pendingPools, transfers, action?.type, asOfMs, this.baseCurrency) } : {}),
      },
    }, transfers);
  }

  toJSON() {
    return { ...super.toJSON(), graph: this.graph, flowsEnabled: this.flowsEnabled,
             baseCurrency: this.baseCurrency, expensesCurrency: this.expensesCurrency,
             ...(this.inflationExpectation != null ? { inflationExpectation: this.inflationExpectation } : {}),
             ...(this.horizonEnd != null ? { horizonEnd: this.horizonEnd } : {}),
             ...(this.pendingPools ? { pendingPools: this.pendingPools } : {}) };
  }

  static fromJSON(d) {
    const r = new this(d);
    r.id = d.id;
    return r;
  }
}

/** The cube the gates' memory is read from. An opening cube (issue #894) is not a prior one. */
function _priorCube(state) {
  const cube = state.liquidityPools ?? {};
  return Object.values(cube).some(e => e?.opening) ? {} : cube;
}

/**
 * Issue #894 — an entry with every per-year series removed: what the pool holds and is asked
 * to hold on that day, and which gates were shut. The series start at the first period advance.
 */
function _openingEntry(entry) {
  const { marketBasis: _b, marketBasisSince: _s, returnIndexDecayHighs: _d, ...rest } = entry;
  return { ...rest, inflow: 0, outflow: 0, high: null, marketReturn: null, marketReturnYear: null,
           priorYearReturn: null, returnIndex: null, returnIndexHigh: null, opening: true };
}

/** Every `highHalfLifeYears` named by any gate in the graph, sorted and distinct. */
function _gateHalfLives(graph) {
  const out = new Set();
  const walk = (node) => {
    if (!node || typeof node !== 'object') return;
    if (Array.isArray(node)) { node.forEach(walk); return; }
    if (Number.isFinite(node.highHalfLifeYears)) out.add(node.highHalfLifeYears);
    for (const kid of [...(node.allOf ?? []), ...(node.anyOf ?? []), ...(node.not ? [node.not] : [])]) walk(kid);
  };
  for (const flow of (graph?.flows ?? [])) walk(flow.gate);
  return [...out].sort((a, b) => a - b);
}

/**
 * Design 151 §14 (F1) — the net cross-account transfer this evaluation PLANS into each named
 * pool, in base currency. Stamped with the action and instant it was planned on: a reader
 * counts it only on that same action, because by any later one the apply reducer has moved it
 * into the balance and counting it again would be twice.
 */
function _pendingFor(poolIds, transfers, actionType, asOfMs, ccy) {
  const byPool = Object.fromEntries(poolIds.map(id => [id, 0]));
  for (const t of transfers) {
    if (t.to in byPool)   byPool[t.to]   += t.amountBase;
    if (t.from in byPool) byPool[t.from] -= t.amountBase;
  }
  for (const id of poolIds) byPool[id] = +byPool[id].toFixed(2);
  return { action: actionType ?? null, at: asOfMs, ccy, byPool };
}

/**
 * Design 151 §4.3 — the largest cover floor in a gate tree as MONEY (base currency): each
 * `targetCoverUnder` times the spend line its clause counts in. Null when there is none. With
 * every clause on the live line this is `_maxCoverFloor × annualSpend`, exactly.
 */
function _maxCoverLevel(node, ctx) {
  if (!node || typeof node !== 'object') return null;
  let best = null;
  if (Number.isFinite(node.targetCoverUnder)) {
    const spend = node.spendBasis === POOL_SPEND_BASIS.ESSENTIAL ? (ctx.annualEssential ?? 0) : (ctx.annualSpend ?? 0);
    best = node.targetCoverUnder * spend;
  }
  for (const kid of [...(node.allOf ?? []), ...(node.anyOf ?? []), ...(node.not ? [node.not] : [])]) {
    const k = _maxCoverLevel(kid, ctx);
    if (k != null && (best == null || k > best)) best = k;
  }
  return best;
}

/** The largest `targetCoverUnder` anywhere in a gate tree, or null when it has none. */
function _maxCoverFloor(node) {
  if (!node || typeof node !== 'object') return null;
  let best = Number.isFinite(node.targetCoverUnder) ? node.targetCoverUnder : null;
  for (const kid of [...(node.allOf ?? []), ...(node.anyOf ?? []), ...(node.not ? [node.not] : [])]) {
    const k = _maxCoverFloor(kid);
    if (k != null && (best == null || k > best)) best = k;
  }
  return best;
}

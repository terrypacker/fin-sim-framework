/*
 * Copyright (c) 2026 Terry Packer.
 *
 * Licensed under the Apache License, Version 2.0 (the "License");
 * you may not use this file except in compliance with the License.
 * You may obtain a copy of the License at
 *
 *     http://www.apache.org/licenses/LICENSE-2.0
 */

import { Reducer, PRIORITY }      from '../../simulation-framework/reducers.js';
import { RecordBalanceAction }    from '../../simulation-framework/actions.js';
import { InsufficientFundsError } from '../assets/account.js';
import { currencyOf }             from '../fx/to-base-currency.js';
import { depositKeyFor, purchaseTargetFor, FLOW_CADENCE } from './liquidity-graph.js';
import { forwardLadderCapacity }  from '../behavioral/forward-ladder.js';
import { DRAWDOWN_TAX_ACTION_TYPES } from '../tax/tax-settle-classes.js';

/**
 * DESIGN 97 §12.4 — EXECUTOR 2, the cross-account pool flow.
 *
 * An edge moves value between two pools. When both ends sit inside the rebalanceable book
 * the design-61 rebalancer moves it and this reducer never sees it (that is executor 1, and
 * it is free — no new disposal path, no new tax path). When either end is a cash-like
 * account the move is a real debit and credit, and it comes here.
 *
 * The whole design of this reducer is **that it does not move money itself**. It delegates
 * to `AccountService.replenishSavings` with a scoped source list, which is the seam every
 * spending draw already goes through: the sleeve-narrowed FIFO consume, the withdrawal-tax
 * actions, the §988 realization on a cross-currency leg, `INTL_TRANSFER_RECORD`. This repo
 * has three separate memories of the same bug — a new way to move money that skips the
 * taxing seam and produces a believable untaxed number — and a refill edge that draws a
 * brokerage would be the fourth.
 *
 * An under-filled flow is normal, not an error: a scoped draw returns its `shortfall`
 * instead of escalating, because a pool that could not be filled is the honest outcome and
 * paying a 10 % early-withdrawal penalty to hide it is not a refill policy.
 *
 * **An under-filled flow in a chain is made up by the next one (issue #892).** The plan sizes
 * every edge at once, a later edge into the same pool against what the earlier one PROMISED.
 * If the source lost money before this reducer ran, the earlier edge delivers less, and the
 * pool would end short although the later source could have filled it. So the plan lists the
 * later edges with room to spare (`poolRefillPlan.standby`), and a shortfall here emits them
 * again for the gap, in plan order, marked `makesUpFor`. A chain that delivers what it
 * promised emits nothing extra.
 */
export class PoolFlowApplyReducer extends Reducer {
  static mutatesInPlace = true;  // writes account records in place (design 136 §6.6)
  static type        = 'PoolFlowApplyReducer';
  static description = 'Executes a design-97 cross-account pool flow by delegating to AccountService.replenishSavings with a scoped source list, so withdrawal tax, §988 and INTL_TRANSFER_RECORD all fire as they do for spending.';

  /**
   * @param {object} opts
   * @param {import('../services/account-service.js').AccountService} opts.accountService
   * @param {{pools:Array}} opts.graph  - the normalized graph (claims + deposit resolution)
   * @param {Array<{stateKey:string,type:string}>} opts.accounts
   * @param {string} [opts.baseCurrency='USD']
   */
  constructor({ accountService, graph, schedule = null, accounts = [], baseCurrency = 'USD',
                inflationExpectation = null } = {}) {
    // POSITION_UPDATE, matching every other apply reducer. Note what the framework's
    // queueing then implies for the ORDER within a period: emitted actions are unshifted, so
    // the rebalancer (which decides at PRE_PROCESS + 4, one step after the flow reducer)
    // gets its APPLY processed first, and the cross-account transfer runs after it. That is
    // the right way round — rebalance to the (possibly vetoed) target, then raise the cash.
    super('Pool Flow Apply', PRIORITY.POSITION_UPDATE);
    this.accountService = accountService;
    this.graph          = graph;
    // Design 109 §6.1 — held so the PLAN's shape can be looked up, never so this reducer can
    // pick one. See `reduce`.
    this.schedule       = schedule;
    this.baseCurrency   = baseCurrency;
    // Design 135 §3.3 — prices a TIPS rung bought into a forward-ladder account with the same
    // expected inflation the real-yield gate subtracted (design 125). Null = trailing.
    this.inflationExpectation = inflationExpectation;
    this._byKey         = new Map((accounts ?? []).map(a => [a.stateKey, a]));
    this.reducedActionTypes   = ['POOL_FLOW_APPLY'];
    this.generatedActionTypes = ['RECORD_BALANCE', 'INTL_TRANSFER_RECORD', 'POOL_FLOW_APPLY',
      // #845: the draw's own tax actions, which this reducer forwards.
      ...DRAWDOWN_TAX_ACTION_TYPES];
  }

  reduce(state, action, date) {
    const { from, to, amountBase, flowId } = action;
    // Design 109 §6.1 — the ONE place this reducer is allowed to be opinionated about which
    // shape it is applying, and the answer is "the one the plan was computed under".
    //
    // This reducer has no date of its own — it reads `from` and `to` off the action, which the
    // flow reducer emitted under a specific shape — so re-resolving from a schedule here would
    // let the pair disagree across a switch boundary and move money between pools that were
    // never both live. When the action names a shape this cannot find, it does NOTHING rather
    // than falling back: a refill applied against the wrong pool's claims draws from accounts
    // the author never put in that pool.
    const graph = this._graphForPlan(action);
    if (!graph) return this.newState(state);
    const src = graph.pools?.find(p => p.id === from);
    const dst = graph.pools?.find(p => p.id === to);
    if (!src || !dst || !(amountBase > 0)) return this.newState(state);

    // Two shapes of destination (design 97 §12.4a). A pool with a cash-like claim is a
    // DEPOSIT; a pool that is one brokerage account narrowed to one sleeve is a PURCHASE of
    // that sleeve — the offset buying the dip, which has no cash-like account to land in and
    // is not reachable by executor 1 because the offset is not in the rebalanceable book.
    // Both raise the money the same way, through the scoped `replenishSavings` draw; they
    // differ only in what the credit becomes.
    const depositKey = depositKeyFor(dst, this._byKey);
    const purchase   = depositKey ? null : purchaseTargetFor(dst, this._byKey);
    const targetKey  = depositKey ?? purchase?.key ?? null;
    const target     = targetKey ? state[targetKey] : null;
    if (!target) return this.newState(state);

    // `amountBase` is in the valuation base currency (that is the only currency in which
    // the graph's targets and triggers mean anything); `replenishSavings` wants the deposit
    // in the TARGET account's own currency. Converting here rather than earlier keeps the
    // graph currency-agnostic and the draw currency-exact.
    const ccy  = currencyOf(target, this.baseCurrency);
    const rate = ccy === this.baseCurrency ? 1 : (state.effectiveExchangeRates?.[`${this.baseCurrency}_${ccy}`] ?? 1);
    let want = amountBase * rate;
    // Design 135 — a BOND purchase into a forward ladder buys only what the window's gaps can
    // hold. More would be sold out of the source only to sit in the ladder account as cash: the
    // pool's target counts this ladder's rungs, but the gaps also see another ladder's.
    if (purchase?.allocation === 'BOND' && target.forwardLadder) {
      want = Math.min(want, forwardLadderCapacity(state, targetKey, date.getTime()));
      if (!(want > 0.005)) return this.newState(state);
    }

    // The scope: this pool's claims, minus the deposit account itself. Drawing the target of
    // the transfer to fund the transfer is a no-op that still books a disposal.
    const scopedSources = src.claims
      .filter(c => c.key !== targetKey)
      .map(c => ({ key: c.key, sleeves: c.sleeves ?? null }));
    if (!scopedSources.length) {
      const { patch, next } = this._makeUp(state, action, graph, want / rate);
      return this.newState(state, patch, next);
    }

    let result;
    try {
      result = this.accountService.replenishSavings(state, targetKey, want, date,
        { scopedSources, depositAllocation: depositFor(purchase, target, this.inflationExpectation) });
    } catch (e) {
      // A scoped draw does not throw InsufficientFunds by construction, but if a future
      // change makes it, the accruals still have to reach the tax engine — an aborted refill
      // that swallows its own realized gains is the `tax-payment-funding-untaxed` shape.
      if (!(e instanceof InsufficientFundsError)) throw e;
      result = e.partial ?? {};
    }
    const { drawnKeys = [], pendingTaxActions = [], crossBorderTransfers = [] } = result;
    const balanceActions = [...new Set([...drawnKeys, targetKey])].map(k => new RecordBalanceAction(`${k}.balance`, k));
    const { patch, next } = this._makeUp(state, action, graph, (result.shortfall ?? 0) / rate);
    return this.newState(state, patch, [...balanceActions, ...crossBorderTransfers, ...pendingTaxActions, ...next]);
  }

  /**
   * Issue #892 — hand `gap` (base currency, what this flow failed to deliver) to the later
   * edges the plan put on standby for the same pool. Each gives at most its spare, and a source
   * that has just come up short is not asked again.
   */
  _makeUp(state, action, graph, gap) {
    const plan = state.poolRefillPlan;
    if (!(gap > 0.005) || !plan?.standby?.length) return { patch: {}, next: [] };
    const standby = plan.standby.map(e => (e.from === action.from ? { ...e, spare: 0 } : { ...e }));
    const next    = [];
    const madeUp  = [...(plan.madeUp ?? [])];
    let left = gap;
    for (const e of standby) {
      if (!(left > 0.005)) break;
      if (e.to !== action.to || !(e.spare > 0.005)) continue;
      const amount = +Math.min(e.spare, Math.max(0, left - (e.over ?? 0))).toFixed(2);
      if (e.over) e.over = +Math.max(0, e.over - left).toFixed(2);
      if (!(amount > 0.005) || (e.min != null && amount < e.min)) continue;
      delete e.min;
      // Another entry out of the same source draws on the same money.
      for (const other of standby) if (other.from === e.from) other.spare = +Math.max(0, other.spare - amount).toFixed(2);
      left -= amount;
      next.push({ type: 'POOL_FLOW_APPLY', flowId: e.id, from: e.from, to: e.to, amountBase: amount,
        year: action.year, ...('shapeId' in action ? { shapeId: action.shapeId } : {}), makesUpFor: action.flowId });
      // An ANNUAL edge that fires here has had its firing for the year (PoolFlowReducer reads it).
      if (graph.flows?.find(f => f.id === e.id)?.cadence === FLOW_CADENCE.ANNUAL) {
        madeUp.push({ id: e.id, from: e.from, to: e.to, year: action.year });
      }
    }
    return { patch: { poolRefillPlan: { ...plan, standby, ...(madeUp.length ? { madeUp } : {}) } }, next };
  }

  /**
   * The graph the PLAN was computed under (design 109 §6.1).
   *
   * No schedule ⇒ the one graph, as before. A schedule and a `shapeId` on the action ⇒ that
   * entry's graph. A schedule and NO `shapeId` ⇒ an action from before the plan carried one,
   * which can only have been emitted under the opening shape.
   */
  _graphForPlan(action) {
    if (!this.schedule) return this.graph;
    if (action?.shapeId === undefined) return this.schedule[0]?.graph ?? null;
    const hit = this.schedule.find(e => (e.shapeId ?? null) === (action.shapeId ?? null));
    return hit?.graph ?? null;
  }

  toJSON() {
    return { ...super.toJSON(), graph: this.graph, baseCurrency: this.baseCurrency,
             ...(this.inflationExpectation != null ? { inflationExpectation: this.inflationExpectation } : {}) };
  }

  static fromJSON(d, { accountService } = {}) {
    const r = new this({ ...d, accountService });
    r.id = d.id;
    return r;
  }
}

/**
 * What a purchase's credit becomes: the sleeve name, or — for a BOND purchase into a
 * forward-ladder account (design 135 §3.3) — the sleeve plus the expectation its rungs are
 * priced with. Every other purchase passes the bare name, so its path is unchanged.
 */
function depositFor(purchase, target, inflationExpectation) {
  const allocation = purchase?.allocation ?? null;
  if (allocation === 'BOND' && target?.forwardLadder) return { allocation, inflationExpectation };
  return allocation;
}

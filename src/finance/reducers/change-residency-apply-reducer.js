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
import { stepsUpCostBaseOnResidency } from '../tax/residency-cost-base-policy.js';
import { auSpotRate } from '../holdings/au-fx-basis.js';
import { EXPENSE_FIGURE_PATHS } from '../services/state-schema-registry.js';
import { endAuElection } from '../tax/au/au-cgt-event-i1.js';
import { closeStatePart } from '../tax/state/state-part-year.js';

/**
 * Handles CHANGE_RESIDENCY_APPLY actions: a household move, to the action's `to` (absent =
 * AU, the legacy US→AU `moveDate`). Design 143 phase 1a: moves go both ways, any number of
 * times.
 *
 * Into Australia:
 *   1. Snapshots balanceAtResidencyChange on each configured investment account via
 *      AccountService.recordResidencyChange, with the s855-45 cost-base step-up. An asset
 *      its owners elected to keep under AU CGT when they left (s104-165) loses its
 *      `auElected` stamp and keeps its pinned AU base: the step-up passes it by (design 143
 *      phase 4, s855-45(1)(a)).
 *   2. Sets residency = 'AU' on every person, and appends the move to their
 *      `residencyHistory`.
 *   3. Freezes expenseRebaseRates.USD_AUD at the PPP-scaled rate (design 122 §3.3).
 * Out of Australia (`_leaveAustralia`): flips residency, records it, optionally sets the
 * arrival US state, and re-bases the expense figure back out of AUD. No cost base moves.
 * Citizen arrays are never modified: moving countries does not change citizenship.
 *
 * Runs at PRIORITY.PRE_PROCESS — before any CASH_FLOW reducers that may
 * read person.residency or balanceAtResidencyChange in the same event cycle.
 *
 * @param {object} opts
 * @param {import('../../finance/services/account-service.js').AccountService} opts.accountService
 * @param {import('../../finance/services/state-registry.js').StateRegistry} opts.stateRegistry
 */
export class ChangeResidencyApplyReducer extends Reducer {
  static mutatesInPlace = true;  // writes account records in place (design 136 §6.6)
  static description = 'Moves every person to the action\'s country (default AU) and records it in residencyHistory; into AU it steps up AU cost bases (s855-45), out of AU it re-bases the expense figure; does NOT modify citizen arrays.';
  static type        = 'ChangeResidencyApplyReducer';
  static actionType  = 'CHANGE_RESIDENCY_APPLY';

  constructor({ accountService, stateRegistry, collectibleService, realPropertyService, companyEquityService,
    expensesCurrency = 'RESIDENCE' } = {}) {
    super('Change Residency Apply', PRIORITY.PRE_PROCESS);
    // The expense figure's denomination (`monthlyExpensesCurrency`). Only a RESIDENCE figure
    // is re-based on a move, so only it is re-based back on leaving Australia.
    this.expensesCurrency     = expensesCurrency;
    this.accountService       = accountService;
    this.stateRegistry        = stateRegistry;
    this.collectibleService   = collectibleService;
    this.realPropertyService  = realPropertyService;
    this.companyEquityService = companyEquityService;
    this.reducedActionTypes = ['CHANGE_RESIDENCY_APPLY'];
  }

  static fromJSON(d, { accountService, stateRegistry, collectibleService, realPropertyService, companyEquityService }) {
    const r = new this({ accountService, stateRegistry, collectibleService, realPropertyService, companyEquityService,
      expensesCurrency: d.expensesCurrency ?? 'RESIDENCE' });
    r.id = d.id;
    return r;
  }

  toJSON() {
    // The default is left out, so a saved graph from before design 143 reads back the same.
    return { ...super.toJSON(),
      ...(this.expensesCurrency !== 'RESIDENCE' ? { expensesCurrency: this.expensesCurrency } : {}) };
  }

  reduce(state, action, date) {
    // Design 143 phase 1a — the destination comes from the action. A legacy `moveDate`
    // action carries none: that move was always US→AU.
    const country = action?.to ?? 'AU';
    const moveMs  = date instanceof Date ? date.getTime() : (typeof date === 'number' ? date : null);

    // #776 — a household already living in the destination moves nowhere. Running the
    // s855-45 step-up again would reset every non-TAP AU cost base to market value: an
    // untaxed step-up with no exit. The loader rejects such a row; this guards any other
    // route to the action.
    const persons = Object.values(state.people ?? {});
    if (persons.length > 0 && persons.every(p => p?.residency === country)) return this.newState(state, {});

    // Design 145 D1 — the state residency in force ends here: close it into a part of the
    // year before the flip, so the 31 December settle taxes it under its own state.
    const statePart = closeStatePart(state, moveMs);
    if (statePart) state = { ...state, ...statePart };

    if (country !== 'AU') return this._leaveAustralia(state, action, country, moveMs);

    // Destination of the move (matches the residency flip below). When the
    // destination country steps up the cost base on becoming resident (AU
    // ITAA97 s855-45, design 36 §12.2), recordResidencyChange resets the AU
    // cost base for non-TAP CGT assets. Policy-driven — no hardcoded country.
    const stepUp  = stepsUpCostBaseOnResidency(country);
    // AU CGT-reform indexation base (design 57 §6.3): the destination country's
    // price level at the move is the deemed-acquisition level for stepped-up
    // cross-border lots. Reads the dedicated ATO CPI series (design 57 Part 2,
    // Item A), matching the sale-side read, so the indexation ratio is consistent.
    // 1.0 when no accumulator is present (sim start).
    const priceLevel = state.cpiAccumulator?.[country] ?? state.inflationAccumulator?.[country] ?? 1;
    // The move date (`moveMs`, above) is the CGT deemed-acquisition date (design 62 §4): the
    // ≥12-month discount / indexation clock for the destination country restarts here, so
    // the step-up stamps it per lot as acquisitionDateByCountry[country].
    // Design 142 — the move-date USD→AUD rate, stamped on every stepped-up foreign-currency lot.
    const auFxRate = auSpotRate(state, 'USD');

    // 1. Snapshot balanceAtResidencyChange on all registered accounts (and the
    //    residency cost-base step-up + indexation-base stamp where the destination
    //    country applies one).
    //    Design 143 phase 4 (#778): an elected lot is taxable Australian property only until
    //    its owners are residents again (s104-165(3)(b)), so the stamp ends here. Its AU base
    //    was pinned at the departure, so the step-up below passes it by (s855-45(1)(a)).
    for (const account of this.stateRegistry.getAccounts(state)) {
      if (Array.isArray(account.holdings) && account.holdings.some(h => h?.auElected != null)) {
        account.holdings = account.holdings.map(endAuElection);
      }
      // #840 — so does a US retirement interest's; its pinned base passes the step-up by.
      if (account.auInterest?.auElected != null) account.auInterest = endAuElection(account.auInterest);
      this.accountService.recordResidencyChange(account, { country, stepUp, priceLevel, asOfMs: moveMs, auFxRate });
    }

    // 1b. Gold collectibles get the same step-up (design 57 Part 2, Item C):
    //     stateRegistry.getAccounts only covers accounts, so iterate collectibles
    //     directly and stamp their AU cost base + indexation level in place on the
    //     live state entry (mirrors the account holdings step-up above).
    //     An elected collectible's stamp ends as a lot's does (above). That one is
    //     copy-on-write, into collectibleUpdates; an unstamped record is stepped up in
    //     place, as it always was.
    const collectibleUpdates = {};
    if (stepUp && this.collectibleService) {
      for (const col of this.collectibleService.getAll()) {
        let cs = col.stateKey ? state[col.stateKey] : null;
        if (cs == null) continue;
        const ended = endAuElection(cs);
        if (ended !== cs) collectibleUpdates[col.stateKey] = cs = ended;
        this.collectibleService.recordResidencyChange(cs, { country, stepUp, priceLevel, asOfMs: moveMs, auFxRate });
      }
    }

    // 1c. Foreign (non-TAP) real property gets the s855-45 deemed-acquisition
    //     step-up too (design 62 §5): its AU cost base resets to market value at the
    //     move and the deemed-acquisition date/level are stamped (the date drives the
    //     main-residence 6-year absence clock). Domestic (TAP) property is snapshotted
    //     but NOT stepped up. Copy-on-write into propertyUpdates so a property state
    //     entry already recorded in the journal is never mutated in place.
    const propertyUpdates = {};
    if (this.realPropertyService) {
      for (const prop of this.realPropertyService.getAll()) {
        const ps = prop.stateKey ? state[prop.stateKey] : null;
        if (ps == null) continue;
        const clone = endAuElection({ ...ps });   // phase 4: the election ends on return
        this.realPropertyService.recordResidencyChange(clone, { country, stepUp, priceLevel, asOfMs: moveMs, auFxRate });
        propertyUpdates[prop.stateKey] = clone;
      }
    }

    // 1d. Company equity gets the same s855-45 deemed-acquisition step-up (design
    //     72 §3): a vested stake in a foreign private company is not taxable
    //     Australian property, so its AU cost base resets to market value at the
    //     move while the US basis is left alone. Copy-on-write into equityUpdates —
    //     a company state entry already recorded in the journal must never be
    //     mutated in place.
    const equityUpdates = {};
    if (stepUp && this.companyEquityService) {
      for (const eq of this.companyEquityService.getAll()) {
        const es = eq.stateKey ? state[eq.stateKey] : null;
        if (es == null) continue;
        const clone = endAuElection({ ...es });   // phase 4: the election ends on return
        this.companyEquityService.recordResidencyChange(clone, { country, stepUp, priceLevel, asOfMs: moveMs, auFxRate });
        equityUpdates[eq.stateKey] = clone;
      }
    }

    // 2. Flip residency to 'AU' for every person; citizen arrays unchanged.
    //    Stamp residencySinceMs (the move date) so the FEIE full-qualifying-year
    //    gate can suppress the exclusion for the partial move-in year (design 52
    //    §4.2). Only stamp when not already resident, so a re-entry doesn't reset
    //    an existing qualifying period; leave prior stamps intact. (moveMs computed above.)
    const updatedPeople = {};
    if (state.people) {
      for (const [personKey, person] of Object.entries(state.people)) {
        const residencySinceMs = person.residency === 'AU'
          ? (person.residencySinceMs ?? moveMs)
          : moveMs;
        updatedPeople[personKey] = { ...person, residency: 'AU', residencySinceMs,
          residencyHistory: _appendHistory(person, moveMs, 'AU') };
      }
    }

    // 3. Design 122 §3.3 — freeze the rate the residence expense figure converts at. The
    //    figure was indexed at US CPI until today and is indexed at AU CPI from here, so the
    //    AU price rise RELATIVE to the US before the move has to enter once, now: authored
    //    rate × the AU/US price ratio FxPppReducer last sampled. Frozen, not live, or the
    //    post-move gap would count twice. Only stamped when PPP has moved the index, so a run
    //    with equal inflation (or PPP off) keeps converting at baseExchangeRates.
    const ppp  = state.fxPppIndex?.USD_AUD;
    const base = state.baseExchangeRates?.USD_AUD;
    const rebase = ppp != null && ppp !== 1 && base > 0
      ? { expenseRebaseRates: { ...(state.expenseRebaseRates ?? {}), USD_AUD: base * ppp } }
      : {};

    return this.newState({
      ...state,
      ...collectibleUpdates,
      ...propertyUpdates,
      ...equityUpdates,
      ...rebase,
      people: Object.keys(updatedPeople).length > 0 ? updatedPeople : state.people,
    });
  }

  /**
   * A move out of Australia (design 143 phase 1a). No cost base moves: the US basis of a
   * citizen never stepped up (treaty Art 13(5) is inside the savings clause), and the AU
   * deemed disposals of CGT event I1 and s230-490 book on the last resident day, in a
   * handler of their own (phases 2–3). So this only flips residency, records it, and
   * re-bases the household's living cost back out of AUD.
   * @private
   */
  _leaveAustralia(state, action, country, moveMs) {
    const usState = action?.usState || null;
    const people = {};
    for (const [personKey, person] of Object.entries(state.people ?? {})) {
      people[personKey] = {
        ...person,
        residency: country,
        // When the residency now in force began — the meaning every reader gives it, all
        // of which also test `residency` first.
        residencySinceMs: moveMs,
        residencyHistory: _appendHistory(person, moveMs, country),
        // The state lived in on arrival; absent keeps the person's `residencyState`.
        ...(usState ? { residencyState: usState } : {}),
      };
    }
    const next = { ...state, ...this._rebaseExpensesOut(state), people };
    // The frozen rate belongs to the stay that just ended; the next arrival sets its own.
    if (next.expenseRebaseRates?.USD_AUD != null) {
      const { USD_AUD: _dropped, ...rest } = next.expenseRebaseRates;
      if (Object.keys(rest).length > 0) next.expenseRebaseRates = rest;
      else delete next.expenseRebaseRates;
    }
    return this.newState(next);
  }

  /**
   * The inverse of the design 122 §3.3 freeze. On arrival a RESIDENCE expense figure F
   * (base-currency units) is spent as F × R AUD, R being the rate frozen then. On leaving,
   * that Australian basket costs F × R / (base × PPP now) USD, the authored rate scaled by
   * the AU/US price ratio today. So the figure is scaled by k = R / (base × PPP), with
   * `inflationAccumulator.RESIDENCE` scaled alike so its real reading does not jump. With
   * PPP off, k = 1 and
   * nothing changes. The caller drops the frozen rate.
   * @private
   */
  _rebaseExpensesOut(state) {
    if (this.expensesCurrency !== 'RESIDENCE') return {};
    const base = state.baseExchangeRates?.USD_AUD;
    const ppp  = state.fxPppIndex?.USD_AUD ?? 1;
    const frozen = state.expenseRebaseRates?.USD_AUD ?? base;
    if (!(base > 0) || !(ppp > 0) || !(frozen > 0)) return {};
    const k = frozen / (base * ppp);
    if (k === 1) return {};
    const out = {};
    for (const path of EXPENSE_FIGURE_PATHS) {
      const [head, leaf] = path.split('.');
      if (leaf == null) {
        if (typeof state[head] === 'number') out[head] = state[head] * k;
      } else if (typeof state[head]?.[leaf] === 'number') {
        out[head] = { ...(out[head] ?? state[head]), [leaf]: state[head][leaf] * k };
      }
    }
    if (state.inflationAccumulator?.RESIDENCE != null) {
      out.inflationAccumulator = { ...state.inflationAccumulator,
        RESIDENCE: state.inflationAccumulator.RESIDENCE * k };
    }
    return out;
  }
}

/**
 * A person's residency history with one more move on it (design 143 §6): an append-only
 * `[{ fromMs, country }]`, sorted, written only when someone moves, so a plan without a move
 * carries none. The first entry is the residency the run started in, from `null` (before
 * the run), so the list alone answers "where did they live on day d".
 */
function _appendHistory(person, moveMs, country) {
  const history = Array.isArray(person?.residencyHistory) && person.residencyHistory.length > 0
    ? person.residencyHistory
    : [{ fromMs: null, country: person?.residency ?? 'US' }];
  return [...history, { fromMs: moveMs, country }];
}

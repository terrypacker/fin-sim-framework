/*
 * Copyright (c) 2026 Terry Packer.
 *
 * Licensed under the Apache License, Version 2.0 (the "License");
 * you may not use this file except in compliance with the License.
 * You may obtain a copy of the License at
 *
 *     http://www.apache.org/licenses/LICENSE-2.0
 */

import { HandlerEntry } from '../../simulation-framework/handlers.js';
import { RecordBalanceAction } from '../../simulation-framework/actions.js';

/**
 * Handles CHANGE_RESIDENCY events.
 *
 * Triggered as a one-off event on the date the household moves country (design 143
 * phase 1a: one event per `cfg.residencyMoves` row, or the legacy US→AU `moveDate`).
 * Emits the residency-change sequence:
 *
 *   1. CHANGE_RESIDENCY_APPLY — carries the destination (`to`, absent = AU) and flips
 *      residency on all people (citizen arrays are NOT modified).
 *
 *   2. RecordBalanceAction — captures the post-change stateAfter snapshot.
 *
 * Deliberately does NOT settle US tax on the move date. The scenario models a
 * US *citizen*, who is taxed by the US on worldwide income for the full calendar
 * year regardless of residence — there is no mid-year US cutoff. The normal
 * end-of-year UsTaxSettleHandler (Dec 31) settles the full calendar year with
 * H1 income intact. Settling here would (a) reset usOrdinaryIncomeYTD /
 * usCapitalGainsYTD / ftcYTD mid-year, discarding income the Dec 31 return still
 * needs, and (b) is conceptually a dual-status/expatriation event that does not
 * apply to a citizen.
 *
 * The AU side likewise needs nothing on the move date: AU income accrual is
 * residency-gated and the AU fiscal-year settle (Jun 30) taxes only the resident
 * portion. This relies on the move being pinned to Jul 1 (the AU FY boundary).
 * Design 143 phase 1b lifts the pin and adds the part-year rules (ITRA s20, MLA s9)
 * to the AU settle — not here; Australia does not settle on the move date either.
 */
export class ChangeResidencyHandler extends HandlerEntry {
  static description = 'Emits CHANGE_RESIDENCY_APPLY (with the destination) + RECORD_BALANCE on a move date; does NOT settle US tax (citizen taxed on full calendar year by Dec 31 settle).';
  static type        = 'ChangeResidencyHandler';
  static eventType   = 'CHANGE_RESIDENCY';

  constructor() {
    super(null, 'Change Residency');
    this.generatedActionTypes = ['CHANGE_RESIDENCY_APPLY', 'RECORD_BALANCE'];
  }

  call({ data } = {}) {
    // Design 143 phase 1a — the destination travels on the event. A legacy `moveDate` event
    // carries none, and its action stays exactly as it was: the reducer reads that as AU.
    const to = data?.to ?? null;
    return [
      to ? { type: 'CHANGE_RESIDENCY_APPLY', to, ...(data.usState ? { usState: data.usState } : {}) }
         : { type: 'CHANGE_RESIDENCY_APPLY' },
      new RecordBalanceAction(),
    ];
  }
}

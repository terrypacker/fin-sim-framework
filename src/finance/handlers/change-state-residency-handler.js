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
 * Handles CHANGE_STATE_RESIDENCY events (design 34 §9 — Phase 3 state move).
 *
 * The US-sub-jurisdiction analog of ChangeResidencyHandler. Fires as a one-off
 * event on the state-move date and emits:
 *
 *   1. CHANGE_STATE_RESIDENCY_APPLY — sets `residencyState` to the destination on
 *      every person (carried as `destination` from the event's data).
 *   2. RecordBalanceAction — captures the post-change stateAfter snapshot.
 *
 * Like the country move, it deliberately does NOT settle state tax on the move
 * date. The apply reducer closes the old state's part of the year (design 145), and
 * the Dec-31 StateTaxSettleHandler files one part-year return per state. A move on
 * 1 January closes nothing, so the destination taxes the whole year.
 */
export class ChangeStateResidencyHandler extends HandlerEntry {
  static description = 'Emits CHANGE_STATE_RESIDENCY_APPLY + RECORD_BALANCE on the state-move date; does NOT settle state tax (the Dec-31 settle files a part-year return per state, design 145).';
  static type        = 'ChangeStateResidencyHandler';
  static eventType   = 'CHANGE_STATE_RESIDENCY';

  constructor() {
    super(null, 'Change State Residency');
    this.generatedActionTypes = ['CHANGE_STATE_RESIDENCY_APPLY', 'RECORD_BALANCE'];
  }

  call({ data } = {}) {
    const destination = data?.destination || null;
    return [
      { type: 'CHANGE_STATE_RESIDENCY_APPLY', destination },
      new RecordBalanceAction(),
    ];
  }
}

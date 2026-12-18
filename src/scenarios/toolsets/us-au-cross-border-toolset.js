/*
 * Copyright (c) 2026 Terry Packer.
 *
 * Licensed under the Apache License, Version 2.0 (the "License");
 * you may not use this file except in compliance with the License.
 * You may obtain a copy of the License at
 *
 *     http://www.apache.org/licenses/LICENSE-2.0
 */

import { DEFAULT_INFLATION_ANCHOR } from '../../finance/economic-regimes/market-returns.js';
import { ACCOUNT_ROLES }              from '../../finance/state/account-roles.js';
import { projectPeople } from '../../finance/state/person-projection.js';
import { OneOffEvent }                from '../../simulation-framework/events/one-off-event.js';
import { ChangeResidencyHandler }     from '../../finance/handlers/change-residency-handler.js';
import { ChangeResidencyApplyReducer }
  from '../../finance/reducers/change-residency-apply-reducer.js';
import { IntlTransferApplyReducer, IntlTransferRecordReducer }   from '../../finance/reducers/intl-transfer-apply-reducer.js';
import { ValueType }                  from '../../simulation-framework/type-registry.js';
import { FxService, crossBorderContributesFxProcess } from '../../finance/fx/fx-service.js';
import { FxTransferToHandler }        from '../../finance/fx/fx-transfer-handler.js';
import { FxTransferApplyReducer }     from '../../finance/fx/fx-transfer-apply-reducer.js';
import { FxRefreshReducer }           from '../../finance/fx/fx-refresh-reducer.js';
import { FxTickHandler }              from '../../finance/fx/fx-tick-handler.js';
import { FxStepApplyReducer }         from '../../finance/fx/fx-step-apply-reducer.js';
import { FxProcessReducer }           from '../../finance/fx/fx-process-reducer.js';
import { FxPppReducer }               from '../../finance/fx/fx-ppp-reducer.js';
import { DATE_ANCHORS, assertOnAnchor, saleDateToUtc } from '../year-date-migration.js';
import { resolveResidencyMoves }      from '../../finance/residency-moves.js';
import { AU_FOREX_REALISATION }       from '../../finance/account-rules/au/au-forex-observer.js';
import { AU_CGT_EVENT_I1, AU_CGT_EVENT_I1_ORDER, AU_CGT_I1, AU_CGT_I1_APPLY, AU_DIV230_DEPARTURE,
  AuCgtEventI1Handler, AuCgtI1ApplyReducer } from '../../finance/tax/au/au-cgt-event-i1.js';
import { DEFAULT_USD_AUD_RATE }       from '../../finance/fx/fx-long-run.js';

/**
 * Per-context FxService singleton (reused across state/handlers/reducers calls).
 * @param {object} context
 * @returns {FxService}
 */
function _getFxService(context) {
  if (!context._fxService) context._fxService = new FxService();
  return context._fxService;
}

/**
 * This toolset's FX contributions: always the transfer layer, and the process layer (the
 * rate, its walk and the FX tick) only when ECONOMIC_REGIMES is not loaded to own it
 * (design 120 §5.3).
 * @param {object} context
 */
function _fxContributions(context) {
  return _getFxService(context).getContributions(
    ['USD', 'AUD'], context.accountService, context.stateRegistry, context.parameters,
    { process: crossBorderContributesFxProcess(context), transfers: true, simStart: context.startDate });
}

/**
 * US_AU_CROSS_BORDER toolset — residency transition and bilateral transfer wiring.
 *
 * Capabilities: cross-border
 * Depends on: US_TAX, AU_TAX
 *
 * State ownership:
 *   Initializes: people[*].residency (overrides per-person default to startingResidency),
 *                ftcYTD (reset to 0), combined inflationRates and inflationAccumulator
 *                for both countries
 *   Reads: us* keys from US_TAX; au* keys from AU_TAX
 *
 * Typical usage: toolsets: ["US_RETIREMENT", "AU_RETIREMENT", "US_AU_CROSS_BORDER"]
 * A plan that starts in Australia sets startingResidency: 'AU'. The legacy `moveDate` models one
 * US→AU move only, so it is not scheduled for such a plan (#776). Moves in either direction, any
 * number of them, are `cfg.residencyMoves` rows (design 143 phase 1a).
 */
/** #776 — the legacy `moveDate` is US→AU only, so on a plan that starts in AU it is no move. */
function _movesOutOfAu(p) {
  return (p.startingResidency ?? 'US') === 'AU';
}

/**
 * The CHANGE_RESIDENCY one-offs, built once per compile and shared by `schedules()` and
 * `handlers()`. An authored row's event carries its destination; the legacy `moveDate`
 * event keeps its old name and empty data, so a plan that has only `moveDate` compiles to
 * the same graph as before (the reducer reads a missing `to` as AU).
 */
function _residencyMoveEvents(context) {
  if (context._residencyMoveEvents) return context._residencyMoveEvents;
  const p = context.parameters ?? {};
  const events = [];
  if (!(context.residencyMoves?.length > 0)) {
    // The legacy date: validated on its anchor here, as it always was (design 117 D5).
    const moveDay = assertOnAnchor('moveDate', p.moveDate);
    if (moveDay && _movesOutOfAu(p)) {
      _warnOnce('Move Date is set on a plan that starts AU-resident. Move Date models US→AU only, '
        + 'so it is not scheduled. Add a Residency Moves row to model a move out of Australia (#776).');
    }
  }
  for (const m of resolveResidencyMoves(context.residencyMoves, p)) {
    events.push(new OneOffEvent({
      name:    m.legacy ? 'Change Residency' : `Move to ${m.country}`,
      type:    'CHANGE_RESIDENCY',
      date:    saleDateToUtc(m.date),
      data:    m.legacy ? {} : { to: m.country, moveId: m.id, ...(m.usState ? { usState: m.usState } : {}) },
      enabled: true,
      color:   '#FF5722',
    }));
  }
  context._residencyMoveEvents = events;
  return events;
}

const DAY_MS = 86_400_000;

/**
 * Design 147 phase 3 — the accounts the $250,000 balance election covers: every
 * *qualifying forex account* (s995-1: (a) denominated in a foreign currency, (c)(i) its
 * primary purpose is to facilitate transactions). The model reads (c)(i) as a checking
 * account, or the account each country's spending debits: the one flagged Transaction
 * Account, or with none flagged, the savings fallback (design 55 §7). The observer still
 * requires a cash-only deposit (`isAuForexPool`).
 */
export function auForexElectionAccounts(accounts) {
  const ccy = (a) => a.currency?.code ?? a.currency ?? (a.country === 'AU' ? 'AUD' : 'USD');
  const flagged = new Set(accounts.filter(a => a.isTransactionAccount === true).map(a => a.country));
  return accounts
    .filter(a => ccy(a) !== 'AUD' && a.stateKey != null)
    .filter(a => a.type === 'checking' || a.isTransactionAccount === true
      || (!flagged.has(a.country) && a.role === ACCOUNT_ROLES.US_SAVINGS))
    .map(a => a.stateKey);
}

/**
 * Design 149 — whether the plan holds a brokerage in a currency other than USD.
 * @param {object[]} accounts
 * @returns {boolean}
 */
export function hasNonUsdBrokerage(accounts) {
  const ccy = (a) => a.currency?.code ?? a.currency ?? (a.country === 'AU' ? 'AUD' : 'USD');
  return accounts.some(a => a.type === 'brokerage' && ccy(a) !== 'USD');
}

/**
 * Design 149 phase 4 — whether the plan holds a dwelling or collectible priced in a currency
 * other than USD: the assets outside a brokerage whose US basis is also at the purchase-date
 * rate (§1.988-2(a)(2)(ii)(B)).
 * @param {object[]} assets - real properties, collectibles and company stakes (nodes or records)
 * @returns {boolean}
 */
export function hasNonUsdAsset(assets) {
  const ccy = (a) => a?.currency?.code ?? a?.currency ?? (a?.country === 'AU' ? 'AUD' : 'USD');
  return (assets ?? []).some(a => a != null && ccy(a) !== 'USD');
}

/** Design 147 Q3 — whether the plan starts in, or ever moves to, Australia. */
function _everAuResident(context) {
  const p = context.parameters ?? {};
  if ((p.startingResidency ?? 'US') === 'AU') return true;
  return resolveResidencyMoves(context.residencyMoves, p).some(m => m.country === 'AU');
}

/**
 * Design 143 phase 2 — one CGT event I1 per move out of Australia, on the departure's last
 * resident day (the day before the move), after that day's income and before any settle.
 */
function _i1Events(context) {
  if (context._i1Events) return context._i1Events;
  const p = context.parameters ?? {};
  const events = [];
  for (const m of resolveResidencyMoves(context.residencyMoves, p)) {
    if (m.legacy || m.country !== 'US') continue;
    events.push(new OneOffEvent({
      name:  `CGT Event I1 (leaving AU ${m.date})`,
      type:  AU_CGT_EVENT_I1,
      date:  new Date(saleDateToUtc(m.date).getTime() - DAY_MS),
      order: AU_CGT_EVENT_I1_ORDER,
      data:  { moveId: m.id, electors: m.electors },
      enabled: true,
      color: '#BF360C',
    }));
  }
  context._i1Events = events;
  return events;
}

const _warned = new Set();
function _warnOnce(msg) {
  if (_warned.has(msg)) return;
  _warned.add(msg);
  console.warn(msg);
}

export const US_AU_CROSS_BORDER = {
  id: 'US_AU_CROSS_BORDER',
  capabilities: ['cross-border'],
  dependencies: ['US_TAX', 'AU_TAX'],

  types: {
    handlers: [ChangeResidencyHandler, FxTransferToHandler, FxTickHandler, AuCgtEventI1Handler],
    reducers: [ChangeResidencyApplyReducer, AuCgtI1ApplyReducer, IntlTransferApplyReducer, IntlTransferRecordReducer, FxTransferApplyReducer, FxRefreshReducer, FxProcessReducer, FxStepApplyReducer, FxPppReducer],
    actions: [
      // Design 143 phase 1a — the destination (absent on a legacy US→AU move, read as AU)
      // and, for a move to the US, the state lived in on arrival.
      { type: 'CHANGE_RESIDENCY_APPLY', fields: { to: ValueType.text(), usState: ValueType.text() } },
      // INTL_TRANSFER_APPLY is kept for ReplenishSavingsReducer cross-border escalation.
      // `direction` ('US_TO_AU' / 'AU_TO_US') is the whole meaning of a cross-border
      // sweep; targetDeficit alone does not say which way the money went. Declared on
      // INTL_TRANSFER_RECORD already — this is the action twin of that marker.
      { type: 'INTL_TRANSFER_APPLY', fields: { targetDeficit: ValueType.number(), direction: ValueType.text(),
        // Declared for JOURNAL visibility; the observer reads the live action, which
        // pickPayload never filters. Undeclared, a §988 conversion computes correctly and
        // is then invisible in every report that reads the journal.
        section988: ValueType.any() } },
      // §988 on foreign-currency CASH (design 87 phases 1–2). Declared here as well as
      // in the two real-property toolsets — registerActionType is idempotent, and both
      // conversion paths (this toolset's IntlTransferApplyReducer and the inline sweep
      // in AccountService.replenishSavings) emit it, so a scenario with cross-border
      // banking but no real property must still have the type registered or every
      // currency disposition is dropped on the floor.
      // Third declaration of this shared type (the two real-property toolsets carry the
      // others); registerActionType is last-writer-wins over the WHOLE entry, so all
      // three must list the same fields or a gain's visibility depends on registration
      // order. holdingId identifies the position the gain came off — see the AU
      // real-property toolset for why accountKey is not enough.
      { type: 'SECTION_988_GAIN', cc: null,
        fields: { loanKey: ValueType.text(), accountKey: ValueType.text(), holdingId: ValueType.text(),
                  currency: ValueType.text(), amount: ValueType.number(),
                  gross: ValueType.number(), disallowedLoss: ValueType.number(),
                  deMinimis: ValueType.number(), capitalGain: ValueType.number(),
                  longTerm: ValueType.any(), residency: ValueType.text() } },
      // Design 142 phase 3 (#805) — Australia's s26BB result when an AU resident's
      // foreign-currency nominal bond matures (BondMaturityReducer), in the account's
      // currency; the US tax module converts and books it.
      { type: 'AU_TRADITIONAL_SECURITY_REDEMPTION', cc: null,
        fields: { stateKey: ValueType.text(), currency: ValueType.text(), residency: ValueType.text(),
                  auTraditionalGain: ValueType.number(), auDeferredGain: ValueType.number(),
                  auDeferredDiscountableGain: ValueType.number() } },
      // Design 147 phase 2 (#835) — forex realisation event 2 (s775-45) on an AU
      // resident's USD deposit, in AUD; the US tax module books it as AU ordinary income.
      { type: AU_FOREX_REALISATION, cc: null,
        fields: { stateKey: ValueType.text(), currency: ValueType.text(), residency: ValueType.text(),
                  units: ValueType.number(), amount: ValueType.number() } },
      // Design 143 phase 3 (#836) — s230-490 on an account's Div 230 bonds on leaving
      // Australia, in the account's currency; the US tax module books it as a redemption.
      { type: AU_DIV230_DEPARTURE, cc: null,
        fields: { stateKey: ValueType.text(), currency: ValueType.text(), residency: ValueType.text(),
                  moveId: ValueType.text(), auTraditionalGain: ValueType.number(),
                  auDeferredGain: ValueType.number(), auDeferredDiscountableGain: ValueType.number() } },
      // Design 143 phase 2 — one person's CGT event I1 on one account (in its currency),
      // booked by the AU tax module; and the lot restamp that follows it.
      { type: AU_CGT_I1, cc: 'AU',
        fields: { personKey: ValueType.text(), stateKey: ValueType.text(), currency: ValueType.text(),
                  residency: ValueType.text(), description: ValueType.text(), moveId: ValueType.text(),
                  proceeds: ValueType.number(), costBasis: ValueType.number(),
                  auGain: ValueType.number(), auIndexedGain: ValueType.number(),
                  auShortTermGain: ValueType.number(), auLongTermGain: ValueType.number(),
                  auDeferredGain: ValueType.number(), auDeferredDiscountableGain: ValueType.number(),
                  // Design 143 phase 5 — Case A's s115-115 discount.
                  auPost2027DiscountBase: ValueType.number(), auPost2027DiscountAllowance: ValueType.number(),
                  // Design 143 phase 2d — the asset, for the worksheet's NAT 4151 category.
                  assetKind: ValueType.text(), assetCountry: ValueType.text(), isGold: ValueType.any() } },
      { type: AU_CGT_I1_APPLY, cc: null,
        fields: { ms: ValueType.number(), accounts: ValueType.any(), div230Accounts: ValueType.any() } },
      // INTL_TRANSFER_RECORD: journal-only marker for inline cross-border cash
      // sweeps in replenishSavings (design 44 Gap A / A2).
      {
        type: 'INTL_TRANSFER_RECORD',
        fields: {
          direction:  ValueType.text(),
          srcKey:     ValueType.text(),
          dstKey:     ValueType.text(),
          from:       ValueType.text(),
          to:         ValueType.text(),
          fromAmount: ValueType.number(),
          toAmount:   ValueType.number(),
          fee:        ValueType.number(),
        },
      },
      {
        type: 'FX_TRANSFER_APPLY',
        fields: {
          from:       ValueType.text(),
          to:         ValueType.text(),
          fromAmount: ValueType.number(),
          toAmount:   ValueType.number(),
          rate:       ValueType.number(),
          fee:        ValueType.currency('USD'),
          // Design 87 phase 3 — the §988 character declaration the currency lot observer
          // reads. Declared for JOURNAL visibility rather than for the mechanism: the
          // observer runs inside the reducer bracket and sees the live action, which
          // `pickPayload` never touches (it filters only the journal `data:` payload at
          // simulation.js). Undeclared, a §988 conversion would compute correctly and then
          // be invisible in every report that reads the journal.
          section988: ValueType.any(),
        },
      },
      // Time-varying FX walk step (design 47). pair id + new log-deviation.
      {
        type: 'FX_STEP_APPLY',
        fields: {
          pair:      ValueType.text(),
          deviation: ValueType.number(),
        },
      },
    ],
  },

  paramSchema(context) {
    return [
      {
        // A date pinned to 1 Jul (design 117 D5): the AU settle taxes only the resident part
        // of a July–June year, which is right only for a move on its first day.
        key: 'moveDate', label: 'US→AU Move Date',
        type: 'Date', dateAnchor: DATE_ANCHORS.moveDate, group: 'Cross Border', mc: true, opt: true,
        defaultValue: undefined,
        description: 'The day of a single US→AU migration. Only 1 July is accepted, the first day '
          + 'of the AU financial year, until a part-year resident\'s tax is modelled; the year is the '
          + 'choice. Leave unset for no move. For a move out of Australia, or more than one move, '
          + 'leave this unset and use the Residency Moves table instead.',
        inertWhen: [{ param: 'startingResidency', equals: 'AU' }],
        inertReason: 'Not read: the plan starts AU-resident, and this date models a move INTO '
          + 'Australia only. Use the Residency Moves table for a move out of Australia.',
      },
      {
        key: 'startingResidency', label: 'Starting Residency',
        type: 'Enum', group: 'Cross Border', mc: false, opt: true,
        options: ['US', 'AU'],
        defaultValue: null,
        description: 'Starting country of tax residency for all persons (e.g. "US", "AU"). Defaults to "US" when unset.',
      },
      {
        key: 'usFeieElected', label: 'US FEIE Elected (Form 2555)',
        type: 'Boolean', group: 'Cross Border', mc: false, opt: true,
        defaultValue: false,
        description: 'Elect the US Foreign Earned Income Exclusion on AU-source '
          + 'earned income (design 52 §4.2). Off by default; a future lever bound '
          + 'by the 5-year revocation lock.',
      },
      {
        key: 'auInflationRate', label: 'AU Inflation Rate (cross-border)',
        type: 'Number', group: 'Cross Border', mc: true, opt: false,
        defaultValue: DEFAULT_INFLATION_ANCHOR.AU,
        description: 'The long-run AU inflation rate in a combined US+AU plan: where AU inflation settles. Today\'s is '
          + 'a separate start value that decays toward it (design 141 §6). The default is the forecasters\' 2.7%.',
      },
      {
        // Stays here rather than moving with the FX process to ECONOMIC_REGIMES (design 120
        // §5.3): a transfer converts at this level, while the process layer an AU-only plan
        // runs needs only the rate's MOVES (the hedge overlay reads R_end / R_start), which
        // do not depend on the anchor. Moving it would put a live-looking rate on every
        // AU-only plan that nothing there reads.
        key: 'exchangeRateUsdToAud', label: 'Exchange Rate USD→AUD',
        // Today's rate, so not a Monte Carlo axis: the draw sits on the long run (design 141 §7).
        type: 'Number', group: 'Cross Border', mc: false, opt: false,
        defaultValue: DEFAULT_USD_AUD_RATE,
        description: 'The AUD price of a US dollar when the plan starts: transfers convert at it, and it is '
          + 'the base-year rate every real conversion uses (an expense figure re-based on a move, '
          + 'consumption, guardrails). The default is today\'s rate, 1.52 (A$1 = US$0.6578, RBA, '
          + '7 Dec 2026). Where ECONOMIC_REGIMES is loaded the rate then moves toward the Long-Run '
          + 'Exchange Rate USD→AUD (design 141 §7).',
      },
      {
        key: 'intlTransferFeeUsd', label: 'International Transfer Fee (USD)',
        type: 'Number', group: 'Cross Border', mc: true, opt: false,
        defaultValue: 15,
        description: 'Fixed fee per international wire transfer in USD',
      },
      {
        key: 'fxBasisMethod', label: '§988 Lot Consumption Method',
        type: 'Enum', group: 'FX', mc: false, opt: false,
        options: ['pro-rata', 'fifo'],
        defaultValue: 'pro-rata',
        description: 'Reg. §1.988-2(a)(2)(iii)(B)(1) lets a taxpayer use "any reasonable method '
          + 'consistently applied … to all accounts" and names FIFO, LIFO and pro rata. Pro-rata '
          + 'is the default because it is exactly what a single fxBasisRate scalar implements. '
          + 'FIFO additionally supplies a HOLDING PERIOD, which the personal capital branch needs '
          + 'and pro-rata cannot supply — at the cost of publishing a lot array on every pool. '
          + 'The choice is locked at adoption and binds all future years (design 87 G6).',
      },
      {
        key: 'auForexMethod', label: 'AU Forex Method (USD cash)',
        type: 'Enum', group: 'FX', mc: false, opt: false,
        options: ['fifo', 'weighted-average'],
        defaultValue: 'fifo',
        description: 'The order in which an Australian resident\'s USD cash leaves its bank '
          + 'deposits for Div 775 ITAA 1997. Each withdrawal, conversion or payment out of a USD '
          + 'deposit is forex realisation event 2 (s775-45): the units withdrawn times the change '
          + 'in the AUD rate since they were deposited is ordinary income, or a deduction when '
          + 'the rate fell. FIFO is the Act\'s rule (s775-145(1)); weighted average is the '
          + 'written election ITAR 775-145.01 allows. Deposits are tracked from the plan start '
          + 'in any plan that is ever AU-resident (design 147).',
      },
      {
        key: 'auForexBalanceElection', label: 'AU $250k Forex Balance Election',
        type: 'Boolean', group: 'FX', mc: false, opt: true,
        defaultValue: false,
        description: 'The election in Subdiv 775-D ITAA 1997 for an Australian resident\'s '
          + 'foreign-currency transaction accounts. While their combined balance is at most the '
          + 'USD equivalent of A$250,000 (at April\'s average rate before each 1 July), money '
          + 'leaving them books no forex gain or loss. Up to A$500,000 is allowed for 15 days, '
          + 'twice a year. Going over the limit restarts the accounts\' AUD cost at that day\'s '
          + 'rate (s775-260). Coming back under books the gain or loss built up while over, then '
          + 'restarts the cost (s775-255). The test runs in non-resident years too, since it '
          + 'reads balances, not residency. Covers checking accounts and each '
          + 'country\'s transaction account (design 147 phase 3).',
      },
      {
        key: 'auRmdTreatment', label: 'AU Treatment of US RMDs',
        type: 'Enum', group: 'Cross Border', mc: false, opt: false,
        options: ['ART18_FULL', 'ART18_EARNINGS_ONLY', 'ART21', 'NO_RELIEF'],
        defaultValue: 'ART18_FULL',
        description: 'How an AU resident\'s US IRA or 401(k) required minimum distribution is '
          + 'taxed, a treaty question the model takes a position on rather than settles. '
          + 'ART18_FULL (default): an Art. 18(1) pension; the whole distribution is AU income and '
          + 'the US credits the Australian tax (design 83 §17). ART18_EARNINGS_ONLY: the same, '
          + 'but Australia assesses only the earnings share, split pro rata from the account\'s '
          + 'contribution and earnings ledger, which the draw then consumes pro rata. ART21: '
          + 'treated like a discretionary withdrawal, with the US taxing as source country and '
          + 'Australia crediting it (FITO). NO_RELIEF: a stress bound, taxed on both returns '
          + 'with no foreign-income room created on either; the treaty should not produce it.',
      },
      {
        key: 'auI1RetirementAccounts', label: 'Departure Tax on US Retirement Accounts',
        type: 'Boolean', group: 'Cross Border', mc: false, opt: false,
        defaultValue: true,
        description: 'Whether CGT event I1, on leaving Australia, deems a US IRA, 401(k) or Roth '
          + 'IRA sold as an interest in a foreign trust, on its growth since the owner became '
          + 'resident. On (default) is the Act\'s reading: an IRA is not a superannuation '
          + 'fund (Baker [2015] AATA 469), nor on the same reasoning a 401(k) or Roth, so the '
          + 's118-305 exemption does not reach them. No ruling decides I1 on these accounts; off '
          + 'leaves them out of I1 as the model did before (design 143 §10).',
      },
    ];
  },

  state(context) {
    const p = context.parameters;
    const startingResidency = p.startingResidency ?? 'US';

    // Build a full people map from PersonService so we can override residency.
    // context.state does not exist in the compiler — context.people is the source of truth.
    // Because _mergeStatePatches does a shallow (key-level) merge for 'people', we must
    // emit the complete person entries here; a partial { residency } object would discard
    // fields set by US_RETIREMENT / AU_RETIREMENT.
    const people = projectPeople(context.people, {
      residency: startingResidency, spellsByPerson: context.spellsByPerson,
    });

    // FX state patches: initialise base and effective rate/fee maps plus legacy flat fields.
    const fxPatches = _fxContributions(context).statePatches;

    const patches = {
      usFeieElected:        p.usFeieElected ?? false,
      inflationRates:       {
        US: p.inflationRate    ?? DEFAULT_INFLATION_ANCHOR.US,
        AU: p.auInflationRate  ?? DEFAULT_INFLATION_ANCHOR.AU,
      },
      inflationAccumulator: { US: 1.0, AU: 1.0, RESIDENCE: 1.0 },
      // Design 87 G6 — which of `§1.988-2(a)(2)(iii)(B)(1)`'s named methods the currency
      // lot ledger consumes by. Projected into STATE rather than read from the parameter
      // bag at the observer, because `base-scenario` builds the observer from the resolved
      // initial state and never sees the params; and because a saved scenario must carry
      // the choice with it — the regulation locks the method at adoption and binds every
      // later year, so a run that silently reverted to the default would be filing a
      // different method than the taxpayer elected.
      fxBasisMethod:        p.fxBasisMethod ?? 'pro-rata',
      // Projected into state for the same reason as `fxBasisMethod`: the RMD reducers
      // that read it are pure functions of (state, action) and never see the params.
      // Absent ⇒ ART18_FULL, so it is projected only when it differs: a default plan's
      // state, and every whole-state golden, stays exactly as it was.
      ...(p.auRmdTreatment && p.auRmdTreatment !== 'ART18_FULL'
        ? { auRmdTreatment: p.auRmdTreatment } : {}),
      // #840 — read per call by the I1 handler; projected only when off, so a default run's
      // state is unchanged.
      ...(p.auI1RetirementAccounts === false ? { auI1RetirementAccounts: false } : {}),
      ...fxPatches,
      // Design 147 — the Div 775 ledger on USD cash runs only in a plan that is ever
      // AU-resident (Q3: from the start, so a deposit made before arrival keeps its own
      // rate). Projected only then, so every other plan's state is unchanged.
      ...(_everAuResident(context) ? {
        auForexMethod:      p.auForexMethod ?? 'fifo',
        auForexOpeningRate: p.exchangeRateUsdToAud ?? DEFAULT_USD_AUD_RATE,
        // Phase 3 — the $250,000 balance election (Subdiv 775-D): its accounts, only when
        // the plan elects it.
        ...(p.auForexBalanceElection === true
          ? { auForexElectionAccounts: auForexElectionAccounts(context.accounts ?? []) } : {}),
      } : {}),
      // Design 142 Q1 — a plan that STARTS AU-resident opened with lots whose AU
      // acquisition rate is unknown; the plan's opening rate stands in for it. Absent for
      // a plan starting in the US, whose lots get the move-date rate at the step-up.
      ...(startingResidency === 'AU'
        ? { auFxOpeningRate: p.exchangeRateUsdToAud ?? DEFAULT_USD_AUD_RATE } : {}),
      // Design 149 — the US basis of a lot in a non-USD brokerage is at its purchase-date rate
      // (§1.988-2(a)(2)(iv)(B)). Its presence turns the measure on; its value is the rate of
      // a lot held at the start with no authored `fxBasisRate` (Q1). Projected only for a plan
      // with such a brokerage, so every other plan's state is unchanged. Phase 4: or with a
      // dwelling or collectible priced outside USD, whose single cost base has the same rule,
      // and (#875) a company stake priced outside USD.
      ...(hasNonUsdBrokerage(context.accounts ?? [])
          || hasNonUsdAsset([...(context.realProperties ?? []), ...(context.collectibles ?? []),
                             ...(context.companyEquities ?? [])])
        ? { usFxOpeningRate: p.exchangeRateUsdToAud ?? DEFAULT_USD_AUD_RATE } : {}),
    };

    if (Object.keys(people).length > 0) patches.people = people;
    return patches;
  },

  schedules(context) {
    const events = [];

    // FX tick series (design 47) — present only when a stochastic FX model is
    // selected and ECONOMIC_REGIMES is not here to schedule it (design 120 §5.3).
    events.push(..._fxContributions(context).events);

    // One CHANGE_RESIDENCY per residency move (design 143 phase 1a): the authored
    // `cfg.residencyMoves` rows, or the one move the legacy `moveDate` describes.
    events.push(..._residencyMoveEvents(context));
    events.push(..._i1Events(context));

    return events;
  },

  handlers(context) {
    const p        = context.parameters;
    const accounts = context.accounts;
    const people   = context.people;
    const sr       = context.stateRegistry;

    const usSavAccts = accounts.filter(a => a.role === ACCOUNT_ROLES.US_SAVINGS);
    const auSavAccts = accounts.filter(a => a.role === ACCOUNT_ROLES.AU_SAVINGS);
    const primaryId  = usSavAccts[0]?.ownerId ?? auSavAccts[0]?.ownerId
                     ?? (people[0]?.id ?? null);
    const handlers = [];

    if (usSavAccts.length > 0 && auSavAccts.length > 0) {
      // Register settlement accounts on the FxService so FxTransferToHandler
      // can resolve source/destination keys from the currency code alone.
      const fx = _getFxService(context);
      fx.registerSettlement('USD', sr.getStateKey(ACCOUNT_ROLES.US_SAVINGS, primaryId));
      fx.registerSettlement('AUD', sr.getStateKey(ACCOUNT_ROLES.AU_SAVINGS, primaryId));

      // Direction-agnostic FX_TRANSFER handler.
      const fxHandlers = _fxContributions(context).handlers;
      handlers.push(...fxHandlers);
    }

    // Residency change handler: one handler, every move's event (they share a type, so
    // `schedulesById` holds only the last; the list is kept on the context instead).
    const moveEvents = _residencyMoveEvents(context);
    if (moveEvents.length > 0) {
      const changeResHandler = new ChangeResidencyHandler();
      changeResHandler.handledEvents.push(...moveEvents);
      handlers.push(changeResHandler);
    }

    // Design 143 phase 2 — CGT event I1 on each departure.
    const i1Events = _i1Events(context);
    if (i1Events.length > 0) {
      const i1Handler = new AuCgtEventI1Handler();
      i1Handler.handledEvents.push(...i1Events);
      handlers.push(i1Handler);
    }

    return handlers;
  },

  reducers(context) {
    const accountSvc = context.accountService;
    const sr         = context.stateRegistry;

    // FX reducers from FxService: FxTransferApplyReducer, plus the process reducers when this
    // toolset owns the process layer (design 120 §5.3).
    const fxReducers = _fxContributions(context).reducers;

    return [
      new ChangeResidencyApplyReducer({ accountService: accountSvc, stateRegistry: sr, collectibleService: context.collectibleService, realPropertyService: context.realPropertyService, companyEquityService: context.companyEquityService,
        expensesCurrency: context.parameters?.monthlyExpensesCurrency ?? 'RESIDENCE' }),
      new AuCgtI1ApplyReducer(),
      new IntlTransferApplyReducer({ accountService: accountSvc, stateRegistry: sr }),
      new IntlTransferRecordReducer(),
      ...fxReducers,
    ];
  },
};

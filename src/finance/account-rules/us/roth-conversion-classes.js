/*
 * Copyright (c) 2026 Terry Packer.
 *
 * Licensed under the Apache License, Version 2.0 (the "License");
 * you may not use this file except in compliance with the License.
 * You may obtain a copy of the License at
 *
 *     http://www.apache.org/licenses/LICENSE-2.0
 */

import { Reducer, PRIORITY, AccountServiceReducer }  from '../../../simulation-framework/reducers.js';
import { HandlerEntry }                              from '../../../simulation-framework/handlers.js';
import { FieldValueAction, RecordBalanceAction }     from '../../../simulation-framework/actions.js';
import { debitIra, proRataIraSplit }                 from './ira-rollover-classes.js';
import { scaleHoldings, lotVintage } from '../../holdings/holding-utils.js';
import { TaxSettleService }                      from '../../tax-settle-service.js';
import { auInterestFlow } from '../../tax/au/au-retirement-interest.js';

/**
 * Roth Conversion — EVT-52
 *
 * Converts a given amount from a Traditional IRA directly into the Roth IRA
 * (rolloverContribBasis bucket).  No cash pool is touched — the full gross
 * amount moves IRA→Roth.  The resulting ordinary income is recorded via
 * ROTH_CONVERSION_TAX and handled by the US tax module.  Any tax owed must
 * be paid from a separate source outside this event.
 *
 * Supports primary and spouse account pairs via the `owner` field.
 */

// ─── Helpers ──────────────────────────────────────────────────────────────────

function resolveKeys(owner) {
  return owner === 'spouse'
    ? { iraKey: 'spouseIraAccount', rothKey: 'spouseRothAccount' }
    : { iraKey: 'iraAccount',       rothKey: 'rothAccount' };
}

function conversionActions(amount, iraKey, rothKey, residency) {
  return [
    { type: 'ROTH_CONVERSION_APPLY', amount, iraKey, rothKey, residency },
    new FieldValueAction('roth_conversion', 'Roth Conversion', amount),
    new RecordBalanceAction(`${iraKey}.balance`,  iraKey),
    new RecordBalanceAction(`${rothKey}.balance`, rothKey),
  ];
}

// ─── Reducers ─────────────────────────────────────────────────────────────────

/**
 * EVT-52: Roth Conversion Apply — debit IRA, credit Roth rolloverContribBasis.
 * Direct IRA→Roth transfer; no cash pool movement.
 * Chains ROTH_CONVERSION_TAX (ordinary income for US; also AU if resident).
 */
export class RothConversionApplyReducer extends AccountServiceReducer {
  static mutatesInPlace = true;  // writes account records in place (design 136 §6.6)
  static type        = 'RothConversionApplyReducer';
  static description = 'Debits the IRA and credits Roth rolloverContribBasis; no cash pool; chains ROTH_CONVERSION_TAX.';
  static actionType  = 'ROTH_CONVERSION_APPLY';

  constructor({ accountService }) { // accountService unused — no cash pool movement
    super('Roth Conversion Apply', PRIORITY.CASH_FLOW);
    this.reducedActionTypes   = ['ROTH_CONVERSION_APPLY'];
    this.generatedActionTypes = ['ROTH_CONVERSION_TAX'];
  }

  reduce(state, action, date) {
    const { amount, iraKey, rothKey, residency } = action;
    const roth = state[rothKey];
    const ira  = state[iraKey];

    // Stamp a dated conversion lot so EVT-43 can apply the IRC §408A(d)(3)(F)
    // 5-year recapture per conversion (each conversion runs its own clock from
    // Jan 1 of its conversion year). Lots are kept in chronological (FIFO) order.
    const conversionMs = date instanceof Date ? date.getTime() : (date ?? null);

    // ─── s99B provenance: the conversion CARRIES it (design 84, Option 2b) ─────
    //
    // A conversion does not launder the source IRA's earnings into corpus. ATO
    // private advice 1051558091470 (checked into `docs/au-tax/`) answers exactly
    // this question — "Is the whole amount rolled over from Fund A to the account
    // considered corpus?" — with **No**: "the whole amount that was rolled into the
    // account from the Fund A fund would not be corpus in the account. You would
    // need to pay tax on the interest amount from the Fund A fund when it was
    // withdrawn." Corpus is "the total amount received less any amounts deposited
    // to the fund by the taxpayer, or on their behalf".
    //
    // So the two components travel to their own homes: the IRA's contributions are
    // deposited money and land as Roth CORPUS; the IRA's earnings are trust income
    // and land as Roth EARNINGS, where the ledger already assesses them on
    // withdrawal (EVT-44). That is why this reducer no longer stamps an
    // `taxableAmount` on the lot: the AU character now lives in the buckets, which
    // every withdrawal path reads, rather than in a per-lot annotation only the
    // conversion-aware paths knew to look at.
    //
    // PRO-RATA, not contributions-first. Two reasons. IRC §408(d)(2) aggregates all
    // traditional IRAs and makes any distribution proportional — the taxpayer does
    // not get to send the basis out first. And contributions-first quietly collapses
    // this whole treatment back into "the rollover is all corpus" for any conversion
    // smaller than the IRA's contribution basis, which is the position the ruling
    // rejects.
    const { fromContrib, fromEarnings } = proRataIraSplit(ira, amount);

    // Maintain §4.4 invariant: scale Roth holdings up to absorb the incoming amount.
    const newRoth = {
      ...roth,
      balance:               roth.balance                       + amount,
      rolloverContribBasis:  (roth.rolloverContribBasis  ?? 0) + fromContrib,
      rolloverEarningsBasis: (roth.rolloverEarningsBasis ?? 0) + fromEarnings,
      // The lot tracks the CORPUS leg only, because that is the bucket
      // `computeConversionRecapture` FIFO-consumes; its `amount` must tie to
      // `rolloverContribBasis` or the two desync. `taxableAmount: 0` is now always
      // right — the assessable leg went to `rolloverEarningsBasis` instead.
      rolloverConversions:  [ ...(roth.rolloverConversions ?? []), { amount: fromContrib, conversionMs, taxableAmount: 0 } ],
    };
    // `scaleHoldings`, not a local copy of it. This WAS a hand-inlined duplicate of the
    // same factor scaling, which is how it missed the rule that par scales with the
    // position: a conversion into a Roth holding dated bonds added market value against
    // an unchanged `faceValue`, and BondPriceAdjustReducer then pulled the price toward
    // the pre-conversion par for the rest of the run.
    newRoth.holdings = scaleHoldings(roth.holdings, roth.balance, roth.balance + amount, lotVintage(state, roth));
    // Design 143 §10 (#840) — a conversion is assessed as a distribution (design 84), so for
    // the AU CGT base it is a part disposal of the IRA interest and a new acquisition in the Roth.
    Object.assign(newRoth, auInterestFlow(state, rothKey, roth, roth.balance + amount));

    return this.newState(
      state,
      // Debit the IRA on the SAME basis the Roth was credited on, or the two
      // ledgers describe different transactions and the IRA's remaining
      // composition no longer matches what was taken out of it.
      { [iraKey]: { ...debitIra(state[iraKey], amount, { proRata: true }),
        ...auInterestFlow(state, iraKey, state[iraKey], state[iraKey].balance - amount) }, [rothKey]: newRoth },
      [{ type: 'ROTH_CONVERSION_TAX', amount, residency }]
    );
  }
}

// ─── Handlers ─────────────────────────────────────────────────────────────────

/**
 * EVT-52: Roth Conversion — validates IRA balance then dispatches ROTH_CONVERSION_APPLY.
 * Supports owner: 'primary' (default) or 'spouse'.
 */
export class RothConversionHandler extends HandlerEntry {
  static type        = 'RothConversionHandler';
  static description = 'Validates IRA balance and dispatches ROTH_CONVERSION_APPLY; no cash-pool movement.';
  static eventType   = 'ROTH_CONVERSION';

  constructor() {
    super(null, 'Roth Conversion');
    this.generatedActionTypes = ['ROTH_CONVERSION_APPLY', 'RECORD_FIELD_VALUE', 'RECORD_BALANCE'];
  }

  call({ state, data }) {
    const { amount, owner = 'primary' } = data;
    const { iraKey, rothKey } = resolveKeys(owner);
    const iraBalance = state[iraKey]?.balance ?? 0;
    if (amount > iraBalance) {
      throw new Error(`RothConversion: requested ${amount} exceeds ${iraKey} balance ${iraBalance}`);
    }
    return conversionActions(amount, iraKey, rothKey, state.people?.[Object.keys(state.people ?? {})[0]]?.residency ?? null);
  }
}

let _settleService = null;
function _settle() { return (_settleService ??= new TaxSettleService()); }

/**
 * The year-to-date income stack the US settle will tax, in gross-income space (before the
 * standard deduction) — read from the settle's own `computeUsTax`, so a bracket-fill target
 * is measured against exactly the income the settle puts in the brackets.
 *
 *   ordinary     — the settle's AGI: ordinary income YTD, plus net short-term gain after
 *                  §1222/§1211 netting (and any short-term loss carryforward), less the
 *                  §1211(b) allowance and the above-the-line deductions (deductible IRA/401(k)
 *                  contributions, ½ SE tax, §988 loss, §163(d) interest), with the §469
 *                  passive adjustment applied.
 *   preferential — the post-netting gain layers stacked on top of it (§1250, 28%, 0/15/20),
 *                  each of which uses up 0%-band room.
 *
 * Counting `usOrdinaryIncomeYTD` alone (issue #768) missed net short-term gain, which the
 * settle taxes as ordinary: a fill sized to a bracket top spilled into the next bracket by
 * about the STCG amount.
 *
 * @param {object} state
 * @returns {{ ordinary: number, preferential: number }}
 */
export function usBracketFillIncome(state) {
  const r  = _settle().computeUsTax(state);
  const cl = r.capitalLoss ?? {};
  return {
    ordinary:     r.adjustedGrossIncome ?? 0,
    preferential: (cl.longTermGain ?? 0) + (cl.collectibleGain ?? 0) + (cl.unrecaptured1250Gain ?? 0),
  };
}

/**
 * Room left in the 0% long-term-gain band, in gross-income space: `ltcgCeiling` minus the
 * settle's ordinary income (AGI, which includes net short-term gain) and the preferential-rate
 * gains already realised (after netting). Zero when the year's gains already reach the band's top.
 * @param {object} state
 * @param {number} ltcgCeiling - gross ceiling from usLtcgZeroBandGrossCeiling
 * @param {{ ordinary: number, preferential: number }} [income] - precomputed usBracketFillIncome(state)
 * @returns {number}
 */
export function ltcgBandRoom(state, ltcgCeiling, income = usBracketFillIncome(state)) {
  return Math.max(0, ltcgCeiling - income.ordinary - income.preferential);
}

/**
 * The nominal ceilings a policy event fills to, resolved against `state` (issue #769).
 *
 * An event whose target IS a bracket top carries `bracketRate`; one that is gain-aware carries
 * `ltcgZeroBand: true`. Both are read here from the settle's own inflation-wrapped table for the
 * year in `state`, so the fill lands on the edge the settle applies even when the realised CPI
 * path (a regime, an MC path) has left the flat `inflationRate` the compile-time `targetIncome`
 * / `ltcgCeiling` were projected on. Those two stay on the event as the compile-time estimate
 * and are the fallback for an event without the markers (a re-targeted real income target, an
 * older saved queue).
 *
 * @param {object} state
 * @param {object} data - the ROTH_CONVERSION_POLICY_EVALUATE payload
 * @returns {{ targetIncome: number, ltcgCeiling: number|undefined }}
 */
export function resolveFillCeilings(state, data) {
  const targetIncome = Number.isFinite(data.bracketRate)
    ? _settle().usBracketGrossCeilingForState(state, data.bracketRate)
    : data.targetIncome;
  const ltcgCeiling = data.ltcgZeroBand
    ? _settle().usLtcgZeroBandGrossCeilingForState(state)
    : data.ltcgCeiling;
  return { targetIncome, ltcgCeiling };
}

/**
 * Bracket-fill policy handler — fires on ROTH_CONVERSION_POLICY_EVALUATE.
 * Measures the remaining bracket room against the income the settle will tax as
 * ordinary (usBracketFillIncome: AGI, so net short-term gain counts and above-the-line
 * deductions come off), then converts up to that amount (further capped by the IRA balance).
 * Emits nothing if room or IRA balance is zero.
 */
export class RothConversionPolicyHandler extends HandlerEntry {
  static type        = 'RothConversionPolicyHandler';
  static description = 'Bracket-fill policy: converts up to (targetIncome − the settle ordinary AGI, which counts net short-term gains and nets above-the-line deductions), capped at IRA balance and, when gain-aware, at the room left in the 0% long-term-gain band.';
  static eventType   = 'ROTH_CONVERSION_POLICY_EVALUATE';

  constructor() {
    super(null, 'Roth Conversion Policy');
    this.generatedActionTypes = ['ROTH_CONVERSION_APPLY', 'RECORD_FIELD_VALUE', 'RECORD_BALANCE'];
  }

  call({ state, data }) {
    const { iraKey, rothKey } = data;
    const { targetIncome, ltcgCeiling } = resolveFillCeilings(state, data);
    const income = usBracketFillIncome(state);
    let room = Math.max(0, targetIncome - income.ordinary);
    // Gain-aware fill (rothConversionLtcgAware, Roth study F3): ordinary income stacks under
    // long-term gains, so while the year's gains sit in the 0% band each converted dollar
    // pushes a gain dollar to 15% — a "10%" conversion costs 25%. Convert only the room left
    // above ordinary income + net short-term + long-term gains, measured in the same gross space
    // as the ceiling (same shape as the tax-gain harvest's band room).
    if (Number.isFinite(ltcgCeiling)) room = Math.min(room, ltcgBandRoom(state, ltcgCeiling, income));
    const iraBalance = state[iraKey]?.balance ?? 0;
    const amount     = Math.min(room, iraBalance);
    if (amount <= 0) return [];
    return conversionActions(amount, iraKey, rothKey, state.people?.[Object.keys(state.people ?? {})[0]]?.residency ?? null);
  }
}

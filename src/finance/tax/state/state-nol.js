/*
 * Copyright (c) 2026 Terry Packer.
 *
 * Licensed under the Apache License, Version 2.0 (the "License");
 * you may not use this file except in compliance with the License.
 * You may obtain a copy of the License at
 *
 *     http://www.apache.org/licenses/LICENSE-2.0
 */

import { applyBrackets } from '../bracket-schedule.js';
import { carryLossBack, nolDeductionFor } from '../loss-carryback.js';

/**
 * A state net operating loss that follows the federal one (#795).
 *
 * Nebraska starts from federal AGI, so in law its base sees the federal §461(l) add-back in
 * the loss year. Neb. Rev. Stat. 77-2716(2) (docs/ne-law/) gives it its own NOL: "the net
 * operating loss computed on the federal income tax return … adjusted by the modifications
 * contained in this section", limited for a nonresident or partial-year resident to the
 * Nebraska-source part. The 2025 Form NOL and its instructions (docs/us-tax/state/) give the
 * arithmetic:
 *
 * - **Line 1**, the federal NOL: Form 172's NOL plus the §461(l) excess business loss. With
 *   none there is no Nebraska NOL.
 * - **Lines 2-28** increase it by what Nebraska subtracts from federal AGI; **31-39** decrease
 *   it by what Nebraska adds. Only the items where this model's state base differs from
 *   federal AGI are counted: Social Security in federal AGI that the state does not tax
 *   (line 15), a pension exclusion, and interest (#859). The interest is Treasury interest,
 *   which federal AGI holds and the state exempts (line 3, an increase), less out-of-state
 *   municipal interest, which the state taxes and federal AGI leaves out (line 31, a
 *   decrease). The federal settle keeps it as one signed total for the year, so a year with
 *   both nets them before the cap below; only a positive net is an increase.
 *
 *   The form adds an item whole. The statute adjusts the federal NOL "by the modifications",
 *   and leaving an income out of the federal computation raises the NOL only by the loss that
 *   income absorbed. So in the loss year the increases are capped at the part of the year's
 *   allowed business loss that the federal return absorbed. Taken whole, $20,000 of Social
 *   Security beside a $100,000 loss and no other income would give a Nebraska NOL above the
 *   loss itself. A decrease is income the state taxes, so it comes off the NOL whole, to no
 *   less than zero.
 * - **Schedule I line 46**, a part-year resident: the lesser of that loss and the Nebraska
 *   part's own loss (line 44, the part's income after adjustments).
 * - **The deduction.** Schedule I adds back the federal NOL deduction (line 7) and subtracts
 *   the Nebraska NOL (line 27). This model's state base never held the federal deduction, so
 *   only the subtraction is made. "The Nebraska NOL must be applied in the same manner as the
 *   federal NOL", so it is the lesser of the carry-in and 80% of Nebraska modified taxable
 *   income: the federal NOL base less the increasing adjustments. A part-year resident's is
 *   further limited to the part's Nebraska-source income (the instructions' first method), and
 *   comes off both the whole-year column and the part ("three adjustments"). Nebraska modified
 *   taxable income is the federal NOL base less the increases plus the decreases.
 * - **The carryback.** "If the federal loss is carried back to past years, the Nebraska loss
 *   must also be carried back." It follows the federal election (`usFarmingLossCarryback`). Only
 *   the farming part goes back, which is the loss less the §461(l) part ((l)(2) makes that a
 *   carryover only). Each past Nebraska return refunds the tax on the absorbed income, at its
 *   own brackets, times its part-year ratio. A year before the run has a row only when the
 *   plan file gives its state return (`usPriorReturns` state columns, #860;
 *   `priorStateReturnRows`).
 *
 * A state opts in with `_nolFollowsFederal`. The federal settle leaves the year's figures in
 * `usNolForState`, since it has reset the US year-to-date fields by the time the state settle
 * runs.
 *
 * Gap: a year with two parts in the same state (a move out and back) would deduct the carry
 * in each. No plan does that.
 */

/** How many past returns a state keeps for its carryback: two, the federal farming period. */
export const STATE_RETURN_HISTORY_YEARS = 2;

/** The federal figures for `taxYear`, or null when the federal settle left none for it. */
export function federalNolRecord(state, taxYear) {
  const r = state?.usNolForState;
  return r && r.year === taxYear ? r : null;
}

/**
 * The year's state NOL figures, or null when the state does not follow the federal NOL or the
 * plan can make none (no business rows, no carry, no federal figures).
 *
 * @param {object} module  the state rates module (`_nolFollowsFederal`, `_agi`, its flags)
 * @param {object} state   the simulation state
 * @param {object} year    the whole-year buckets (the full-year return's own buckets)
 * @param {?object} part   the part's buckets on a part-year return, else null
 * @returns {?object}
 */
export function stateNolFor(module, state, year, part = null) {
  if (!module._nolFollowsFederal) return null;
  const code = module.stateCode;
  const taxYear = state.currentPeriods?.US ? new Date(state.currentPeriods.US.startMs).getUTCFullYear() : null;
  const rec = taxYear == null ? null : federalNolRecord(state, taxYear);
  const opening = Math.max(0, state.stateNolCarryforward?.[code] ?? 0);
  const records = Array.isArray(state.usReturnHistory);
  if (!rec && !(opening > 0) && !records) return null;

  const { increases, decreases } = stateAdjustments(module, year, rec);
  const adjustments = increases - decreases;
  // The part of the year's allowed business loss the federal return absorbed: all an
  // adjustment can give back to the NOL in the loss year.
  const lossAbsorbed = Math.max(0, (rec?.allowedLoss ?? 0) - (rec?.arising ?? 0));
  const ebl = rec?.excessBusinessLoss ?? 0;
  const addBackPart = part ? partAddBack(ebl, part, year) : ebl;
  const sourceIncome = part ? module._agi(part) + addBackPart : null;

  // The year's Nebraska NOL (Form NOL line 41; Schedule I line 46 for a part-year return).
  const federalNol = (rec?.arising ?? 0) + ebl;
  let arising = 0;
  if (federalNol > 0) {
    arising = Math.max(0, federalNol + Math.min(increases, lossAbsorbed) - decreases);
    if (part) arising = Math.min(arising, Math.max(0, -sourceIncome));
  }

  const modifiedTaxable = Math.max(0, (rec?.base ?? 0) - adjustments);
  let deduction = nolDeductionFor(opening, modifiedTaxable);
  if (part) deduction = Math.min(deduction, Math.max(0, sourceIncome));

  const back = arising > 0 && taxYear != null && state.usFarmingLossCarryback !== false
    ? carryLossBack({
      loss: Math.max(0, arising - ebl),
      history: state.stateReturnHistory?.[code] ?? [],
      years: [taxYear - 2, taxYear - 1],
      // The year's nonrefundable credits (design 144 phase 5: Nebraska's exemption and care
      // credits) come off its tax before the ratio, never below zero, so the refund is the
      // fall in the tax AFTER them.
      refundOf: (row, absorbed) => {
        const credits = row.credits ?? 0;
        return (Math.max(0, applyBrackets(row.taxable, row.brackets) - credits)
          - Math.max(0, applyBrackets(Math.max(0, row.taxable - absorbed), row.brackets) - credits))
          * (row.ratio ?? 1);
      },
    })
    : { carriedBack: 0, refund: 0, years: [] };

  return {
    stateCode: code,
    year: taxYear,
    opening,
    excessBusinessLoss: ebl,
    addBackPart,
    adjustments,
    modifiedTaxable,
    deduction,
    arising,
    carriedBack: back.carriedBack,
    carrybackRefund: back.refund,
    carryback: back.years,
    closing: opening - deduction + arising - back.carriedBack,
    keepsHistory: records,
  };
}

/**
 * A part's share of the year's §461(l) excess (#861): the excess times the part's share of the
 * year's business loss, never more than all of it. A part with a business profit, or none,
 * adds back nothing. The excess comes from the year's aggregate business net, so a part whose
 * loss exceeds the year's (the rest of the year made a business profit) takes all of it.
 * Nebraska's instructions give no rule for the split; this is the issue's.
 *
 * Without the business net per part (a state saved before #861) it falls back to the old
 * approximation: no more than the ordinary loss the part holds, which wages earned in the same
 * part hide.
 */
function partAddBack(ebl, part, year) {
  if (!(ebl > 0)) return 0;
  const partNet = part.stateBusinessNetYTD;
  const yearNet = year.stateBusinessNetYTD;
  if (partNet == null || yearNet == null) {
    return Math.min(ebl, Math.max(0, -(part.stateOrdinaryIncomeYTD ?? 0)));
  }
  const partLoss = Math.max(0, -partNet);
  const yearLoss = Math.max(0, -yearNet);
  if (!(partLoss > 0)) return 0;
  // A year column with no loss beside a federal excess cannot happen when both see every
  // business row; if it does, the part's own loss is the bound.
  return yearLoss > 0 ? ebl * Math.min(1, partLoss / yearLoss) : Math.min(ebl, partLoss);
}

/**
 * The Form NOL adjustments this model can see. Increases (lines 2-28): what federal AGI holds
 * and the state's base does not. Federal AGI takes 85% of Social Security (the model's
 * federal rule); the state takes its own share. A pension exclusion is a subtraction too, and
 * so is Treasury interest (line 3). The decrease (lines 31-39) is out-of-state municipal
 * interest (line 31). The interest is the federal settle's signed whole-year total
 * (`usNolForState.stateExemptInterest`, #859), so it is the same on a part-year return.
 */
function stateAdjustments(module, b, rec) {
  const ss = Math.max(0, b.stateSsIncomeYTD ?? 0);
  const ssState = module._taxesSocialSecurity ? ss * 0.85 : 0;
  const pension = Math.max(0, b.statePensionIncomeYTD ?? 0) * module._pensionExclusionFraction;
  const interest = rec?.stateExemptInterest ?? 0;
  return {
    increases: ss * 0.85 - ssState + pension + Math.max(0, interest),
    decreases: Math.max(0, -interest),
  };
}

/**
 * The state patches one return's NOL makes (StateTaxSettleApplyReducer): the pool, written
 * once there is a carry; and the return history a carryback reads, amended by this year's
 * carryback and extended by this year's row.
 *
 * @param {object} state
 * @param {object} nol   the `stateNol` of a return's taxDetail
 * @returns {object} fields to spread over the state
 */
export function stateNolPatches(state, nol) {
  const code = nol.stateCode;
  const round = (x) => +x.toFixed(2);
  const patches = {};
  if (nol.closing > 0.005 || state.stateNolCarryforward?.[code] != null) {
    patches.stateNolCarryforward = { ...(state.stateNolCarryforward ?? {}), [code]: round(nol.closing) };
  }
  if (nol.historyRow) {
    const rows = (state.stateReturnHistory?.[code] ?? []).map(r => ({ ...r }));
    for (const c of nol.carryback) {
      const r = rows.find(x => x.year === c.year);
      if (!r) continue;
      r.taxable = round(Math.max(0, r.taxable - c.absorbed));
      r.nolUsed = round((r.nolUsed ?? 0) + c.absorbed);
    }
    const next = [...rows.filter(r => r.year !== nol.historyRow.year), nol.historyRow]
      .sort((a, b) => a.year - b.year).slice(-STATE_RETURN_HISTORY_YEARS);
    patches.stateReturnHistory = { ...(state.stateReturnHistory ?? {}), [code]: next };
  }
  return patches;
}

/**
 * The return history a run starts with (#860): one row per year before the run whose
 * `usPriorReturns` row gives a state return, for each state whose NOL follows the federal one,
 * the last `STATE_RETURN_HISTORY_YEARS` of them. Each row is the one that state's settle would
 * have written, at that year's published brackets (`publishedModule`) and the filing table the
 * federal rows use. A row that leaves out `stateCredits` takes the filers' personal exemption
 * credit, which every such return claims; dependents' credits are not known, so that refund
 * can run a little high.
 *
 * @param {object[]} priorReturns  `cfg.usPriorReturns`, validated
 * @param {object}   opts
 * @param {boolean}  opts.single   the filing table: single, else joint
 * @param {{ publishedModule(code: string, year: number): ?object }} opts.rates
 * @returns {Record<string, object[]>} rows by state code; empty when there are none
 */
export function priorStateReturnRows(priorReturns, { single, rates }) {
  const out = {};
  for (const r of priorReturns ?? []) {
    if (!r?.stateCode) continue;
    const m = rates.publishedModule(r.stateCode, r.year);
    if (!m?._nolFollowsFederal) continue;
    const round = (x) => +Number(x).toFixed(2);
    const taxable = Math.max(0, Number(r.stateTaxableIncome));
    const credits = r.stateCredits != null && r.stateCredits !== ''
      ? Number(r.stateCredits) : (single ? 1 : 2) * (m._personalExemptionCredit ?? 0);
    const nolBase = r.stateNolBase != null && r.stateNolBase !== '' ? Number(r.stateNolBase) : taxable;
    const brackets = single ? m._brackets_single : m._brackets_mfj;
    (out[r.stateCode] ??= []).push({
      year: r.year, taxable: round(taxable), nolBase: round(Math.max(0, nolBase)), nolUsed: 0,
      ratio: r.stateRatio != null && r.stateRatio !== '' ? Number(r.stateRatio) : 1,
      brackets: brackets.map(([lo, x]) => [lo, x]),
      ...(credits > 0 ? { credits: round(credits) } : {}),
    });
  }
  for (const code of Object.keys(out)) {
    out[code] = out[code].sort((a, b) => a.year - b.year).slice(-STATE_RETURN_HISTORY_YEARS);
  }
  return out;
}

/** This year's row of the return history: what a later carryback recomputes. */
export function stateReturnRow(nol, { taxable, ratio, brackets, credits = 0 }) {
  const round = (x) => +x.toFixed(2);
  return {
    year: nol.year, taxable: round(taxable), nolBase: round(nol.modifiedTaxable), nolUsed: round(nol.deduction),
    ratio, brackets: brackets.map(([lo, r]) => [lo, r]),
    ...(credits > 0 ? { credits: round(credits) } : {}),
  };
}

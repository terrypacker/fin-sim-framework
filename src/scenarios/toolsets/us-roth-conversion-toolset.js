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
import { priceFactorForParams } from '../../finance/economic-regimes/starting-rates.js';
import { OneOffEvent }  from '../../simulation-framework/events/one-off-event.js';
import { ACCOUNT_ROLES } from '../../finance/state/account-roles.js';
import { usBracketGrossIncomeCeiling, usLtcgZeroBandGrossCeiling, US_BRACKET_BASE_YEAR } from '../../finance/tax-settle-service.js';
import {
  RothConversionApplyReducer,
  RothConversionHandler, RothConversionPolicyHandler,
} from '../../finance/account-rules/us/roth-conversion-classes.js';
import { ValueType } from '../../simulation-framework/type-registry.js';
import { lastWorkDate } from '../../finance/payroll/employment.js';
import { usRmdApplicableAge } from '../../finance/account-rules/us/us-rmd-uniform-table.js';

// Base year for the per-year income-target schedule (design 39 §12.3): real
// targets are quoted in this year's USD and compounded by inflation. Owned by
// TaxSettleService.usBracketBaseYear (pinned at 2026 — it must NOT move when a new
// tax year's table is registered, or every authored real target changes meaning).
export const BRACKET_BASE_YEAR = US_BRACKET_BASE_YEAR;

/** After 31 Dec's order-0 income, before tax-gain harvest / inherited-RA (50) and the settle (100). */
export const ROTH_CONVERSION_ORDER = 40;

/**
 * The UTC date the conversion policy fires in `year`: always 31 December. Year-end income (TIPS /
 * zero-coupon accretion, the last coupon and dividend) is booked on 31 Dec at order 0, so only a
 * 31 Dec evaluation at {@link ROTH_CONVERSION_ORDER} sizes the bracket fill on the whole year's
 * income. On 1 Dec a plan with a TIPS ladder in taxable missed up to ~90% of its US ordinary
 * income (Roth study F6), which is why the month/day inputs were retired
 * (`retired-roth-conversion-date.js`). Shared by the toolset and the MPC cockpit, so "has this
 * year's conversion fired yet" is answered on the same date.
 */
export function rothConversionDate(year) {
  return new Date(Date.UTC(year, 11, 31));
}

/**
 * Forward-effective re-target of queued Roth-conversion events from a per-year
 * income-target schedule (design 42). Roth conversions are scheduled
 * `ROTH_CONVERSION_POLICY_EVALUATE` events; in a snapshot-seeded rollout those
 * events are frozen in the injected queue, so editing `rothConversionSchedule`
 * params alone does nothing. This rewrites the **future** (`date > nowMs`) queued
 * events for each scheduled year to that year's nominal target — the same
 * real→nominal inflation path `schedules()` uses — so the income-target lever
 * actually moves the rollout. It is the rollout-side twin of the live
 * `COCKPIT_CONTROLS.ROTH.actuate`, and both now share this one implementation.
 *
 * Years absent from `schedule` keep their queued (window/default) target — the
 * controller overrides only the years it is deciding. A finite target of `0`
 * (or negative) is applied as-is, i.e. a genuine "skip this year" (the policy
 * handler converts `min(IRA, target − YTD)` ⇒ 0). Past/already-fired events and
 * other event types are untouched.
 *
 * @param {Array}  queue    - the heap's backing array (e.g. `sim.queue.data`).
 * @param {Array}  schedule - [{ year, incomeTarget }] in real base-year USD.
 * @param {object} [opts]
 * @param {number} [opts.inflationRate=0.03]
 * @param {function} [opts.priceFactor] - year ⇒ the base-year-to-year price factor (design 141 §6);
 *                                       default (1 + inflationRate)^(year − base year).
 * @param {number} [opts.nowMs=-Infinity] - only events strictly after this fire forward.
 * @returns {number} count of events re-targeted.
 */
export function retargetRothConversionEvents(queue, schedule, { inflationRate = 0.03, priceFactor = null, nowMs = -Infinity } = {}) {
  if (!Array.isArray(queue) || !Array.isArray(schedule) || schedule.length === 0) return 0;
  const byYear = new Map();
  for (const e of schedule) {
    if (e && Number.isFinite(e.year) && Number.isFinite(e.incomeTarget)) byYear.set(e.year, e.incomeTarget);
  }
  if (byYear.size === 0) return 0;

  let hits = 0;
  for (const item of queue) {
    if (item?.type !== 'ROTH_CONVERSION_POLICY_EVALUATE' || !item.data) continue;
    const d = new Date(item.date);
    if (d.getTime() <= nowMs) continue;                 // forward-effective only
    const year = d.getUTCFullYear();
    if (!byYear.has(year)) continue;                    // year not controlled → keep window
    item.data.targetIncome = byYear.get(year) * (priceFactor ? priceFactor(year) : Math.pow(1 + inflationRate, year - BRACKET_BASE_YEAR));
    delete item.data.bracketRate;                       // a real income target, not a bracket top
    hits++;
  }
  return hits;
}

/**
 * US_ROTH_CONVERSION toolset — bracket-fill Roth conversion policy scheduling.
 *
 * Capabilities: roth-conversion
 * Depends on: US_TAX
 *
 * This toolset generates one ROTH_CONVERSION_POLICY_EVALUATE one-off event
 * per (year, owner) pair within the conversion window.  Each event carries:
 *   - targetIncome: gross income ceiling for the chosen bracket
 *   - iraKey / rothKey: state keys of the IRA and Roth accounts to convert
 *
 * Parameters:
 *   rothConversionEnabled    — master switch; if false nothing is scheduled
 *   rothConversionStartYear  — null → primary person's retirement year
 *   rothConversionEndYear    — null → year before the primary's RMD age (73, or 75 if born 1960+)
 *   rothConversionMaxBracket — fill ordinary income to top of this marginal rate
 *   rothConversionOwner      — 'primary' | 'spouse' | 'both'
 */
export const US_ROTH_CONVERSION = {
  id: 'US_ROTH_CONVERSION',
  capabilities: ['roth-conversion'],
  dependencies: ['US_TAX'],

  // Design 39 §14.9.4 — `schedules()` is a pure function of params (it reads parameters,
  // people, accounts), so a rollout takes these events from the candidate's compile. That is
  // what lets a schedule decide WHICH years convert, not only how much.
  derivedEvents: ['ROTH_CONVERSION_POLICY_EVALUATE'],

  types: {
    handlers: [RothConversionHandler, RothConversionPolicyHandler],
    reducers: [RothConversionApplyReducer],
    actions: [
      // residency decides how the conversion is priced (design 84 G1) and is projected
      // onto report rows; the iraKey/rothKey routing pair stays undeclared by design.
      { type: 'ROTH_CONVERSION_APPLY', fields: { amount: ValueType.currency('USD'), residency: ValueType.text() } },
      { type: 'ROTH_CONVERSION_TAX',   fields: { amount: ValueType.currency('USD'), residency: ValueType.text() } },
    ],
  },

  paramSchema(context) {
    // A non-empty schedule in REPLACE mode is the whole plan: `schedules()` below returns
    // before it reads the window (#767). Mode is compared as `schedules()` does, so a bag
    // with no mode at all is REPLACE here too.
    const scheduleReplacesWindow = {
      inertWhen: [
        { param: 'rothConversionSchedule',     nonEmpty:  true },
        { param: 'rothConversionScheduleMode', notEquals: 'OVERLAY' },
      ],
      inertReason: 'Not read: the Roth Conversion Schedule is non-empty and in REPLACE mode, so it '
        + 'decides every year. Empty the schedule or switch its mode to OVERLAY to use this.',
    };
    return [
      {
        key: 'rothConversionEnabled', label: 'Roth Conversion Enabled',
        type: 'Boolean', group: 'Roth Conversion', mc: false, opt: false,
        defaultValue: false,
        description: 'Enable bracket-fill Roth conversion policy',
      },
      {
        key: 'rothConversionStartYear', label: 'Roth Conversion Start Year',
        type: 'Number', group: 'Roth Conversion', mc: false, opt: true,
        defaultValue: null,
        description: 'First year to convert; null = primary person\'s retirement year',
        ...scheduleReplacesWindow,
      },
      {
        key: 'rothConversionEndYear', label: 'Roth Conversion End Year',
        type: 'Number', group: 'Roth Conversion', mc: false, opt: true,
        defaultValue: null,
        description: 'Last year to convert; null = the year before the primary person\'s RMDs start (age 73, or 75 if born in 1960 or later)',
        ...scheduleReplacesWindow,
      },
      {
        key: 'rothConversionMaxBracket', label: 'Roth Conversion Max Bracket Rate',
        type: 'Number', group: 'Roth Conversion', mc: false, opt: true,
        controllable: true,
        defaultValue: 0.22,
        description: 'Fill ordinary income up to top of this marginal bracket',
        ...scheduleReplacesWindow,
      },
      {
        key: 'rothConversionOwner', label: 'Roth Conversion Owner',
        type: 'Enum', group: 'Roth Conversion', mc: false, opt: false,
        options: ['primary', 'spouse', 'both'],
        // 'primary', matching INTL_RETIREMENT_DEFAULTS. The two disagreed (design 39 §14.9.7):
        // a bag compiled without the scenario template converted BOTH owners' IRAs where the
        // template converted one, and a single-person scenario ships.
        defaultValue: 'primary',
        description: "Whose IRA to convert: 'primary', 'spouse', or 'both'",
      },
      {
        key: 'rothConversionLtcgAware', label: 'Roth Conversion Gain-Aware',
        type: 'Boolean', group: 'Roth Conversion', mc: false, opt: false,
        defaultValue: false,
        description: 'Also cap each year\'s conversion so ordinary income plus the year\'s realised long-term gains stays inside the 0% capital-gains band. Ordinary income stacks under gains, so converting while gains sit in that band pushes them to 15% and a 10% conversion costs about 25%. A year with large gains then converts less or nothing',
      },
      {
        // Design 39 control form (design 38 §6.3, Q6): a per-year bracket-ceiling
        // schedule — the EXPLICIT_BANDS analog for conversions — so the MPC
        // controller can re-decide each year's ceiling from realized state
        // instead of committing to one window. The batch optimizer keeps using
        // the cheap start/end/maxBracket triple above; this array is the
        // higher-resolution form the controller actuates. `controllable` and
        // round-tripped here; consumed by design 39 (inert in batch).
        key: 'rothConversionSchedule', label: 'Roth Conversion Schedule (per-year income targets)',
        type: 'RothScheduleList', group: 'Roth Conversion', mc: false, opt: false,
        controllable: true,
        defaultValue: [],
        description: 'Per-year income-fill schedule [{ year, incomeTarget }] for the closed-loop controller (design 39 §12). incomeTarget is real base-year (2025) USD, compounded by inflation to the year\'s nominal ordinary-income ceiling. Years absent = not converted (skip-years), unless Roth Conversion Schedule Mode is OVERLAY. Legacy { year, bracketCeiling } (statutory rate) entries are still accepted. Empty = use the start/end/maxBracket window.',
      },
      {
        // Design 39 §14.10 — how a non-empty schedule composes with the window. REPLACE (the
        // default, and the only behaviour before this param) reads the schedule as the whole
        // plan. OVERLAY is what an MPC session saves on a window-form plan: it decides one year
        // at a time, so every year it did not decide must keep the window's bracket-fill, and
        // under REPLACE a Rebuild or a design 81 replay of the session cancelled them all.
        key: 'rothConversionScheduleMode', label: 'Roth Conversion Schedule Mode',
        type: 'Enum', group: 'Roth Conversion', mc: false, opt: false,
        options: ['REPLACE', 'OVERLAY'],
        defaultValue: 'REPLACE',
        description: 'How a non-empty Roth Conversion Schedule combines with the start/end/maxBracket window. REPLACE: the schedule is the whole plan, and a year it does not list is not converted. OVERLAY: the window converts every year in it, a schedule row overrides its own year, and a row with incomeTarget 0 skips that year. The MPC cockpit switches a window-form plan to OVERLAY when it first saves a Roth decision, so the years it never decided keep converting.',
      },
    ];
  },

  state(context) {
    return {};
  },

  schedules(context) {
    const p = context.parameters;
    if (!p.rothConversionEnabled) return [];

    const people   = context.people   ?? [];
    const accounts = context.accounts ?? [];

    const primary = people[0];
    const spouse  = people[1];

    const ownersToConvert = p.rothConversionOwner === 'both'
      ? [primary, spouse].filter(Boolean)
      : p.rothConversionOwner === 'spouse'
        ? [spouse].filter(Boolean)
        : [primary].filter(Boolean);

    const inflationRate = p.inflationRate ?? DEFAULT_INFLATION_ANCHOR.US;
    // Real base-year dollars → each year's nominal along the expected price path: today's
    // inflation decaying to the anchor (design 141 §6), not the anchor alone.
    const priceFactor = priceFactorForParams(p, context.startDate, context.toolsetIds, 'US', BRACKET_BASE_YEAR);
    // The brackets' own projection spread (US_TAX's param; undefined ⇒ model default), so
    // a bracket-ceiling target lands on the edge the settle will use past the newest table.
    const bracketSpread = p.usFederalBracketIndexSpread;

    // Emit one ROTH_CONVERSION_POLICY_EVALUATE per (year, owner) at the given
    // gross-income ceiling. Shared by the legacy window path and the per-year
    // schedule path. A non-finite/negative target is skipped (no conversion);
    // the policy handler also no-ops when there is no bracket room left.
    const events = [];
    //
    // `bracketRate` (issue #769): when the target IS a bracket top, the event names the rate and
    // the handler reads that top from the settle's realised-CPI table on the day it fires.
    // `targetIncome` stays as the flat-rate compile-time estimate (cockpit caps, labels).
    const emitYear = (year, targetIncome, bracketRate = null) => {
      if (!(Number.isFinite(targetIncome) && targetIncome >= 0)) return;
      for (const person of ownersToConvert) {
        const iraAcct  = accounts.find(a => a.role === ACCOUNT_ROLES.IRA  && a.ownerId === person.id);
        const rothAcct = accounts.find(a => a.role === ACCOUNT_ROLES.ROTH && a.ownerId === person.id);
        if (!iraAcct || !rothAcct) continue;

        events.push(new OneOffEvent({
          name:    `Roth Conversion (${person.name}, ${year})`,
          type:    'ROTH_CONVERSION_POLICY_EVALUATE',
          date:    rothConversionDate(year),
          // Order 40: after every order-0 income event on the same date (31 Dec TIPS / OID
          // accretion, the last coupon and dividend), so usOrdinaryIncomeYTD is the year's
          // whole income, and before tax-gain harvest / inherited-RA distributions (50),
          // which read the bracket room a conversion uses, and the settle (100). At order 0
          // the 31 Dec accretion lost the tie and the "10%" fill landed in the 12% bracket.
          order:   ROTH_CONVERSION_ORDER,
          data:    { targetIncome, iraKey: iraAcct.stateKey, rothKey: rothAcct.stateKey,
                     ...(Number.isFinite(bracketRate) ? { bracketRate } : {}),
                     ...(p.rothConversionLtcgAware
                       ? { ltcgCeiling: usLtcgZeroBandGrossCeiling(year, inflationRate, bracketSpread), ltcgZeroBand: true }
                       : {}) },
          enabled: true,
          color:   '#7E57C2',
        }));
      }
    };

    // Per-year income-target form (design 39 §12) — the closed-loop controller's
    // higher-resolution control. Each entry is { year, incomeTarget } in REAL
    // base-year USD, compounded to the year's nominal ceiling by the same
    // inflation path the brackets use (usBracketGrossIncomeCeiling). A legacy
    // { year, bracketCeiling } entry (statutory marginal rate) is still accepted
    // and resolved through usBracketGrossIncomeCeiling. Years absent from the
    // schedule are simply not converted (skip-years), so the schedule expresses
    // both "which years" and "how much". Empty schedule ⇒ the legacy window below.
    const schedule = Array.isArray(p.rothConversionSchedule) ? p.rothConversionSchedule : [];
    const rowTarget = (entry) => (Number.isFinite(entry.incomeTarget)
      ? entry.incomeTarget * priceFactor(entry.year)
      : Number.isFinite(entry.bracketCeiling)
        ? usBracketGrossIncomeCeiling(entry.bracketCeiling, entry.year, inflationRate, bracketSpread)
        : NaN);
    const rowBracket = (entry) => (!Number.isFinite(entry.incomeTarget) && Number.isFinite(entry.bracketCeiling)
      ? entry.bracketCeiling : null);
    const overlay = p.rothConversionScheduleMode === 'OVERLAY';
    if (schedule.length > 0 && !overlay) {
      for (const entry of schedule) {
        if (!entry || !Number.isFinite(entry.year)) continue;
        emitYear(entry.year, rowTarget(entry), rowBracket(entry));
      }
      return events;
    }

    // Legacy window form: one bracket ceiling applied every year in [start, end].
    const toFiniteYear = (v, fallback) =>
      (typeof v === 'number' && Number.isFinite(v)) ? v : fallback;

    const primaryWorkEnd   = primary ? lastWorkDate(primary, context.spellsByPerson) : null;
    const defaultStartYear = primaryWorkEnd
      ? new Date(primaryWorkEnd).getUTCFullYear()
      : context.startDate.getUTCFullYear();
    // The year before the primary's first RMD year (73, or 75 if born 1960+).
    const defaultEndYear = new Date(primary?.birthDate ?? context.startDate).getUTCFullYear()
      + usRmdApplicableAge(primary?.birthDate) - 1;

    const convStartYear = toFiniteYear(p.rothConversionStartYear, defaultStartYear);
    const convEndYear   = toFiniteYear(p.rothConversionEndYear,   defaultEndYear);

    // OVERLAY: a row overrides its own year (0 skips it), in or out of the window; every other
    // window year keeps the window's fill. Emitted in YEAR order, so a schedule that overrides
    // nothing compiles the window's own events in the window's own order — no tie moves.
    const rows = new Map();
    if (overlay) {
      for (const entry of schedule) {
        if (entry && Number.isFinite(entry.year)) rows.set(entry.year, entry);
      }
    }
    const years = new Set();
    for (let year = convStartYear; year <= convEndYear; year++) years.add(year);
    for (const y of rows.keys()) years.add(y);
    for (const year of [...years].sort((a, b) => a - b)) {
      if (rows.has(year)) emitYear(year, rowTarget(rows.get(year)), rowBracket(rows.get(year)));
      else emitYear(year, usBracketGrossIncomeCeiling(p.rothConversionMaxBracket, year, inflationRate, bracketSpread),
                    p.rothConversionMaxBracket);
    }
    return events;
  },

  handlers(context) {
    return [new RothConversionHandler(), new RothConversionPolicyHandler()];
  },

  reducers(context) {
    return [new RothConversionApplyReducer({ accountService: context.accountService })];
  },
};

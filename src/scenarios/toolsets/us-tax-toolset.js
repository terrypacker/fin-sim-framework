/*
 * Copyright (c) 2026 Terry Packer.
 *
 * Licensed under the Apache License, Version 2.0 (the "License");
 * you may not use this file except in compliance with the License.
 * You may obtain a copy of the License at
 *
 *     http://www.apache.org/licenses/LICENSE-2.0
 */

import { TaxService }    from '../../finance/tax-service.js';
import { PeriodService } from '../../finance/period/period-service.js';
import { BalanceSnapshotReducer } from '../../simulation-framework/reducers.js';
import { buildUsCalendarYear, applyTo }
  from '../../finance/period/period-builder.js';
import { UsPeriodAdvanceHandler, UsPeriodAdvanceReducer }
  from '../../finance/tax/period-advance-classes.js';
import { UsTaxFileHandler, UsTaxFileApplyReducer } from '../../finance/tax/us/tax-file-classes.js';
import { UsTaxSettleHandler, UsTaxSettleApplyReducer, UsTaxPaymentDebitReducer }
  from '../../finance/tax/tax-settle-classes.js';
import { ValueType } from '../../simulation-framework/type-registry.js';
import { DEFAULT_BRACKET_INDEX_SPREADS } from '../../finance/tax/inflation-adjusted-tax-rates.js';
import { usFilingStatusPatch, usNraSpouseRecord, usNraSpouseInYear, US_NRA_SPOUSE_ELECTION } from '../../finance/tax/us/us-filing-status.js';
import { resolveResidencyMoves } from '../../finance/residency-moves.js';
import { usIncomeToDatePatches } from '../../finance/tax/income-to-date.js';
import { PficMtmYearEndHandler, PficMtmApplyReducer, PficMtmBookReducer, PficArrivalApplyReducer,
  buildPficMtmSeries, declaresPficMtm, usPficArrivalsRecord,
  PFIC_MTM_INCLUSION, PFIC_MTM_APPLY, PFIC_ARRIVAL_BASIS_APPLY } from '../../finance/tax/us/pfic-mtm.js';

/**
 * US_TAX toolset — declarative shell around TaxService.
 *
 * Capabilities: taxation
 * Depends on: US_BANKING
 *
 * State ownership:
 *   Initializes: currentPeriods (via TaxService), usOrdinaryIncomeYTD,
 *                usNegativeIncomeYTD, usCapitalGainsYTD, usPenaltyYTD,
 *                usFilingSingle
 *   Reads: (none from other toolsets)
 */
export const US_TAX = {
  id: 'US_TAX',
  capabilities: ['taxation'],
  dependencies: ['US_BANKING'],

  types: {
    handlers: [UsPeriodAdvanceHandler, UsTaxSettleHandler, UsTaxFileHandler, PficMtmYearEndHandler],
    reducers: [UsPeriodAdvanceReducer, UsTaxSettleApplyReducer, UsTaxPaymentDebitReducer, BalanceSnapshotReducer, UsTaxFileApplyReducer,
      PficMtmApplyReducer, PficMtmBookReducer, PficArrivalApplyReducer],
    actions: [
      // Design 150 — one account's §1296 year, in USD: the inclusion, the deduction, and
      // their net (what a conforming state reads). Declared because pickPayload keeps only
      // declared fields (design 149's fe4816e1 lesson).
      { type: PFIC_MTM_INCLUSION, cc: 'US',
        fields: { stateKey: ValueType.text(), currency: ValueType.text(), description: ValueType.text(),
                  inclusion: ValueType.currency('USD'), deduction: ValueType.currency('USD'),
                  net: ValueType.currency('USD'),
                  // Form 8621 Part IV lines 10a–12 per security (design 150 phase 3).
                  lines: ValueType.any() } },
      { type: PFIC_MTM_APPLY, cc: null, fields: { accounts: ValueType.any() } },
      // #882 — the §1296(l) step-ups stamped the 31 December before a non-citizen arrives.
      { type: PFIC_ARRIVAL_BASIS_APPLY, cc: null,
        fields: { accounts: ValueType.any(), year: ValueType.number(), lines: ValueType.any() } },
      { type: 'US_PERIOD_ADVANCE',  fields: { period: ValueType.any() } },
      { type: 'US_TAX_SETTLE_APPLY', family: 'TAX_SETTLE_APPLY', cc: 'US',
        // fxRate — USD/AUD in force at the settle, reported on the return
        // (design 71 §5.5). Must be declared: pickPayload keeps ONLY declared
        // fields, so an undeclared field never reaches the document modules.
        // usTaxPaidOnUsSourceAud — the AUD restatement of the US tax attributable to
        // US-source income (design 83 G5), the number AU credits as a FITO. It is a
        // treaty INPUT computed on the US settle and consumed a fiscal year later by
        // the AU settle; undeclared, an FTC/FITO reconciliation could not be drilled
        // from the journal even though the run used it. AUD, deliberately: it is
        // already converted at the settle-date rate, and the declaration keeps
        // report-currency normalisation from re-reading it as USD.
        fields: { withheld: ValueType.currency('USD'), tax: ValueType.number(), taxDetail: ValueType.any(), fxRate: ValueType.number(),
                  usTaxPaidOnUsSourceAud: ValueType.currency('AUD') } },
      // design 94 §8.1l — the April filing of the PRIOR year's return. `delta` is the balance
      // due on the amendment; `disallowed` is the §1091 loss that caused it. Declared because
      // pickPayload keeps only declared fields, and a tax correction nobody can drill from the
      // journal is the shape this repo has been bitten by.
      // `basisAdjustments` — §8.1p's §1091(d) transfers: which lot each disallowed dollar was
      // moved INTO, and the §1223(3) date it was tacked to. Undeclared it was dropped from
      // the journal while still being applied to state, which is the worst of both: the
      // deferral happened and nothing could be drilled to show where it went.
      // `capitalLossAsFiled` — the §1212(b) pools before the amendment, beside `capitalLoss`
      // after it. A filing that only shrinks a carryforward has `delta` 0, and this pair is
      // the only record of what it changed.
      { type: 'US_TAX_FILE_APPLY', cc: 'US',
        fields: { taxYear: ValueType.number(), delta: ValueType.currency('USD'),
                  disallowed: ValueType.currency('USD'), ledger: ValueType.any(),
                  remaining: ValueType.any(), capitalLoss: ValueType.any(),
                  capitalLossAsFiled: ValueType.any(), basisAdjustments: ValueType.any() } },
      // ── design 107 §6–§8 — instalments and the refund they make routine ─────────
      // The instalment is its OWN family, not TAX_PAYMENT_DEBIT: it chains one of those to
      // move the cash, so counting both would double every instalment in "Tax Paid by Year".
      { type: 'US_TAX_INSTALMENT_DEBIT', family: 'TAX_INSTALMENT', cc: 'US',
        fields: { amount: ValueType.currency('USD'), quarter: ValueType.number() } },
      // A refund is a CREDIT and belongs to no debit family — netting it into the paid line
      // would report a year that over-paid as one that paid less tax, which is not what
      // happened: the tax was the same and the timing was wrong.
      // `carryback` marks a farming-loss carryback refund (design 134 step 4g-3) from the
      // instalment over-payment refund.
      // Design 144 phase 4 — a month's dependent care, in USD, toward the §21 credit.
      { type: 'DEPENDENT_CARE_PAID', fields: { amount: ValueType.currency('USD') } },
      { type: 'US_TAX_REFUND_CREDIT', cc: 'US',
        fields: { amount: ValueType.currency('USD'), carryback: ValueType.boolean() } },
      { type: 'US_TAX_PAYMENT_DEBIT', family: 'TAX_PAYMENT_DEBIT', cc: 'US',
        // `escalated` — see AU_TAX_PAYMENT_DEBIT: the cross-border re-issue of the
        // unfunded part of this same bill. Declared so "Tax Paid by Year" can
        // exclude it; pickPayload would otherwise drop it and the filter would
        // silently pass everything.
        // `section988` — see AU_TAX_PAYMENT_DEBIT. Inert on this action as long as the US
        // savings pool is USD (the taxpayer's functional currency is never §988 property),
        // and declared anyway so the shared base's stamp stays visible if it is not.
        fields: { amount: ValueType.currency('USD'), escalated: ValueType.boolean(),
                  section988: ValueType.any() } },
      { type: 'RECORD_BALANCE',    fields: { fieldPath: ValueType.text(), metricKey: ValueType.text() } },
    ],
  },

  paramSchema(context) {
    return [
      {
        key: 'usFilingSingle', label: 'Filing Single',
        type: 'Boolean', group: 'US Tax', mc: false, opt: false,
        defaultValue: undefined,
        description: 'Override filing status auto-detection (true = no spouse in the plan, false = married filing jointly). A single filer with a dependent files as head of household.',
      },
      {
        // Design 146. A whole-plan choice because §6013(g)(6) makes it one: a couple can elect
        // once and revoke once, never yearly. `opt: false` until the optimizer takes a
        // categorical (design 146 Q6).
        key: 'usNraSpouseElection', label: 'Non-Citizen Spouse Election',
        type: 'Enum', group: 'US Tax', mc: false, opt: false,
        options: [US_NRA_SPOUSE_ELECTION.NONE, US_NRA_SPOUSE_ELECTION.ELECT],
        defaultValue: US_NRA_SPOUSE_ELECTION.NONE,
        description: 'For a US citizen married to someone who is not one: whether the couple make the §6013(g) election to treat the spouse as a US resident. ELECT files jointly every year, with both incomes on the US return. NONE, the law\'s default, files married filing separately (head of household with a qualifying person) in each year the spouse is a nonresident alien, which is any year the household lives outside the US for even a day, and keeps the spouse\'s income and Australian tax off the US return. Has no effect unless exactly one of two people is a US citizen.',
      },
      {
        // Past the newest published table this model has to ASSUME how the brackets
        // move. §1(f) indexes them to C-CPI-U, which runs below the CPI-U the model's
        // inflation stands for — measured 0.26 pp/yr (DEFAULT_BRACKET_INDEX_SPREADS has
        // the data trail), so the default is −0.0025, not 0. A bracket freeze is also a
        // live policy scenario: set it to −(inflation rate) to model one.
        //
        // `opt: false` deliberately. This is uncertainty about future POLICY, not a
        // lever the household pulls; an optimizer free to choose it would "solve"
        // any plan by legislating generous brackets.
        key: 'usFederalBracketIndexSpread', label: 'US Federal Bracket Indexation Spread',
        type: 'Number', group: 'US Tax', mc: true, opt: false,
        defaultValue: DEFAULT_BRACKET_INDEX_SPREADS.US,
        description: 'Annual rate at which US FEDERAL tax brackets, the long-term capital gains '
          + 'breakpoints and the standard deduction are projected to rise past the newest '
          + 'published table, expressed as a spread ADDED TO inflation. The default -0.0025 '
          + 'tracks chained CPI, the index the law uses, which has run about 0.25% a year '
          + 'below CPI; 0 = track CPI; -0.03 against 3% inflation = frozen brackets. '
          + 'Published years are always used as legislated. Does NOT move the FICA wage base '
          + 'or the FEIE cap, which have their own spreads.',
      },
      {
        // Its own series because §230 SSA indexes the base to the national AVERAGE
        // WAGE INDEX, not to prices — measured +1.01 pp/yr over CPI-U for 1992–2025,
        // so the default is +0.010 (DEFAULT_BRACKET_INDEX_SPREADS).
        // This drives BOTH the annual FICA charge and the monthly payroll withholding;
        // see computePayroll, where the two must agree or the gap becomes a phantom
        // balance due. `opt: false` — see usFederalBracketIndexSpread.
        key: 'usFicaWageBaseIndexSpread', label: 'US FICA Wage Base Indexation Spread',
        type: 'Number', group: 'US Tax', mc: true, opt: false,
        defaultValue: DEFAULT_BRACKET_INDEX_SPREADS.US_FICA,
        description: 'Annual rate at which the Social Security contribution and benefit base '
          + '(\u00a73121(a)(1)) is projected to rise past the last SSA announcement, as a spread '
          + 'ADDED TO inflation. The real base tracks the SSA average wage index, which has run '
          + 'about 1% a year above CPI since 1992, hence the default 0.010; 0 = track CPI.',
      },
      {
        // Same chained CPI as the brackets in law, but a separate act of Congress:
        // modelling a bracket freeze must not silently freeze the FEIE cap too.
        // `opt: false` — see usFederalBracketIndexSpread.
        key: 'usFeieCapIndexSpread', label: 'US FEIE Cap Indexation Spread',
        type: 'Number', group: 'US Tax', mc: true, opt: false,
        defaultValue: DEFAULT_BRACKET_INDEX_SPREADS.US_FEIE,
        description: 'Annual rate at which the \u00a7911 foreign earned income exclusion cap is '
          + 'projected to rise past the newest published table, as a spread ADDED TO inflation. '
          + 'The default -0.0025 tracks chained CPI, the index the brackets use, which has run '
          + 'about 0.25% a year below CPI; 0 = track CPI.',
      },
    ];
  },

  state(context) {
    const capture = _getContributions(context);
    const filingSingle = context.parameters.usFilingSingle !== undefined
      ? Boolean(context.parameters.usFilingSingle)
      : context.people.length <= 1;
    const params = context.parameters ?? {};
    const startingResidency = params.startingResidency ?? context.people.find(p => p?.residency)?.residency ?? 'US';
    const nraSpouse = filingSingle ? null : usNraSpouseRecord(context.people, params.usNraSpouseElection, {
      startingResidency,
      moves: resolveResidencyMoves(context.residencyMoves, params),
    });
    // #882 — when a non-citizen holding a PFIC may become a US person: the §1296(l) step-up.
    const pficArrivals = usPficArrivalsRecord(context.people, {
      securities: context.securities, startingResidency,
      moves: resolveResidencyMoves(context.residencyMoves, params),
    });
    return {
      ...capture.statePatches,
      // Tax-bracket projection series (see InflationAdjustReducer). Seeded here for
      // the federal series and in US_STATE_TAX / AU_TAX for theirs; the compiler
      // shallow-merges all three so each toolset contributes only its own key.
      bracketIndexSpreads: {
        US:       context.parameters.usFederalBracketIndexSpread ?? DEFAULT_BRACKET_INDEX_SPREADS.US,
        US_FICA:  context.parameters.usFicaWageBaseIndexSpread   ?? DEFAULT_BRACKET_INDEX_SPREADS.US_FICA,
        US_FEIE:  context.parameters.usFeieCapIndexSpread        ?? DEFAULT_BRACKET_INDEX_SPREADS.US_FEIE,
      },
      bracketIndexAccumulator: { US: 1.0, US_FICA: 1.0, US_FEIE: 1.0 },
      usOrdinaryIncomeYTD: 0,
      usNegativeIncomeYTD: 0,
      usCapitalGainsYTD:   0,
      usPenaltyYTD:        0,
      // Self-employment tax (SECA) accumulators — design 69. Net SE earnings and
      // SS-covered wages (the latter fills the SS wage base ahead of SE income).
      usSeEarningsYTD:     0,
      usSsWagesYTD:        0,
      usFilingSingle:      filingSingle,
      // Design 144 phase 2 — the household's dependents, plain authored rows the §24 credit
      // reads a year at a time. Only when there are any, so a plan without them gains no key.
      // Phase 3 — with them, the first year's filing status too (HOH for a single parent);
      // UsPeriodAdvanceReducer sets every later year's. Without them this adds nothing.
      ...(context.dependents?.length > 0 ? {
        dependents: context.dependents.map(d => ({ ...d })),
      } : {}),
      // Design 146 — a citizen married to a non-citizen, with no §6013(g) election. Only then,
      // so every other plan gains no key and pays nothing (us-return-share.js).
      ...(nraSpouse ? { usNraSpouse: nraSpouse } : {}),
      // Design 150 §14 (#882) — only with a PFIC, a non-citizen and a move to the US.
      ...(pficArrivals ? { usPficArrivals: pficArrivals } : {}),
      // Phase 3 of design 144 — with dependents (or design 146's spouse), the first year's
      // filing status too; UsPeriodAdvanceReducer sets every later year's.
      ...(context.dependents?.length > 0 || nraSpouse ? usFilingStatusPatch({
        usFilingSingleBase: filingSingle, deceased: {}, dependents: context.dependents,
        people: context.people, usNraSpouse: nraSpouse,
      }, context.startDate?.getUTCFullYear?.() ?? null) : {}),
      // Does anyone here file a US return at all? A US citizen (wherever resident)
      // or a US resident does. Stamped once, from the configured persons, so a death
      // mid-run cannot change the answer — see UsTaxSettleHandler for why that matters
      // and for the limitation this gate carries.
      usPersonHousehold:   context.people.some(
        pe => (pe.citizen ?? ['US']).includes('US') || (pe.residency ?? 'US') === 'US'),
      // The CONFIGURED filing status, which nothing but a config edit changes.
      // `usFilingSingle` above is the *effective* status for the current tax year,
      // and UsPeriodAdvanceReducer recomputes it every 1 Jan from the death rule
      // (a survivor files single from the following year). Before this field
      // existed that recomputation had nothing to fall back on, so it re-derived
      // the status as `deceased is non-empty` alone — silently flipping a genuinely
      // single filer to MFJ brackets, standard deduction, NIIT and §121 thresholds
      // from the second tax year of every single-person scenario onward.
      usFilingSingleBase:  filingSingle,
      // Cross-border relief accumulators (design 52) — initialised so the runtime
      // state (and the journal state-diff) always carries them, matching
      // IntlRetirementState. §904 numerators + FITO removal set + carryforward pools.
      foreignGeneralIncomeYTD: 0,
      foreignPassiveIncomeYTD: 0,
      usSourceOrdinaryUsdYTD:  0,
      usSourceCapGainsUsdYTD:  0,
      usSourceOrdinaryAudYTD:  0,
      usSourceCapGainsAudYTD:  0,
      // US-source *real* (indexed) AU cap gain (AUD) — funds the FY2027 FITO
      // "without" pass's CG slice (design 57 Part 2, Item D).
      usSourceRealCapGainsAudYTD: 0,
      // Design 83 G3 — US-source income re-sourced to foreign by Art. 27(1)(c),
      // split by the §904 category it lands in. Kept apart from foreign*IncomeYTD
      // so the FITO counterfactual can remove it from the baskets (design 83 G8).
      auCgtEffectiveRate:      null,
      usSourceDividendsUsdYTD: 0,
      usSourceInterestUsdYTD:  0,
      usSourceGeneralUsdYTD:   0,
      usSourcePassiveUsdYTD:   0,
      // Design 52 §4.4 — the AU liability staged for the next US settle, unapportioned;
      // the US settle splits it across the baskets on full-year basket income.
      ftcCurrentForeignTax:    0,
      // Pre-split per-basket staging. Legacy: nothing writes these now, but a saved
      // state can carry them and `_computeFtc` still reads them.
      ftcCurrentGeneral:       0,
      ftcCurrentPassive:       0,
      // Design 72 §1 — treaty re-sourced basket (Form 1116 category F).
      ftcCurrentResourced:     0,
      ftcPoolGeneral:          {},
      ftcPoolPassive:          {},
      ftcPoolResourced:        {},
      usTaxPaidOnUsSourceAud:  0,
      // Issue #891 — what the household earned and paid this year before the run began. Last, so
      // it replaces the zeros above; {} without the table.
      ...usIncomeToDatePatches(_onUsReturn(context.usIncomeToDate, nraSpouse, context.startDate),
        { dependents: context.dependents?.length > 0 }),
    };
  },

  schedules(context) {
    return [..._getContributions(context).events, ..._pficMtm(context).events];
  },

  handlers(context) {
    return [..._getContributions(context).handlers, ..._pficMtm(context).handlers];
  },

  reducers(context) {
    return [..._getContributions(context).reducers, ..._getBalanceSnapshotReducer(context),
      ..._pficMtm(context).reducers];
  },
};

/**
 * Issue #891 — the income-to-date rows. A nonresident spouse who is not on the US return
 * (design 146) cannot have one: their income would be taxed on a return they do not file.
 */
function _onUsReturn(rows, nraSpouse, startDate) {
  if (nraSpouse && rows?.some(r => r.personId === nraSpouse.personKey)
      && usNraSpouseInYear(nraSpouse, startDate.getUTCFullYear())) {
    throw new Error(`usIncomeToDate "${nraSpouse.personKey}": this person files no US return in the plan's first year. `
      + 'Remove the row, or elect to treat them as a US resident.');
  }
  return rows;
}

function _getContributions(context) {
  if (context._usTaxCapture) return context._usTaxCapture;
  // Use the shared context.periodService when available (ScenarioCompiler injects
  // one so US + AU periods end up in a single service for journal reporting).
  const periodService = context.periodService ?? new PeriodService();
  const startYear = context.startDate.getUTCFullYear();
  const endYear   = context.endDate.getUTCFullYear();
  for (let y = startYear; y <= endYear; y++) applyTo(periodService, buildUsCalendarYear(y));
  context._usTaxCapture = new TaxService().getContributions(
    ['US'], periodService, context.startDate,
    context.accountService, context.stateRegistry, context.parameters ?? {},
  );
  return context._usTaxCapture;
}

/**
 * Design 150 — the §1296 year end, only in a plan that declares a PFIC_MTM security, so
 * every other plan keeps its exact event queue and reducer graph.
 */
function _pficMtm(context) {
  if (context._pficMtm) return context._pficMtm;
  if (!declaresPficMtm(context.securities)) {
    context._pficMtm = { events: [], handlers: [], reducers: [] };
    return context._pficMtm;
  }
  const series  = buildPficMtmSeries();
  const handler = new PficMtmYearEndHandler();
  handler.handledEvents.push(series);
  context._pficMtm = { events: [series], handlers: [handler],
    reducers: [new PficMtmApplyReducer(), new PficMtmBookReducer(), new PficArrivalApplyReducer()] };
  return context._pficMtm;
}

function _getBalanceSnapshotReducer(context) {
  if (context._balanceSnapshotRegistered) return [];
  context._balanceSnapshotRegistered = true;
  const r = new BalanceSnapshotReducer('Balance Snapshot');
  r.reducedActionTypes = ['RECORD_BALANCE'];
  return [r];
}

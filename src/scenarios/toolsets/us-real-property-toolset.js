/*
 * Copyright (c) 2026 Terry Packer.
 *
 * Licensed under the Apache License, Version 2.0 (the "License");
 * you may not use this file except in compliance with the License.
 * You may obtain a copy of the License at
 *
 *     http://www.apache.org/licenses/LICENSE-2.0
 */

import { OneOffEvent }           from '../../simulation-framework/events/one-off-event.js';
import { UsPropertyPurchaseHandler, PropertyPurchaseApplyReducer,
         propertyNeedsPurchase, PROPERTY_PURCHASE_ORDER } from '../../finance/account-rules/property-purchase.js';
import { EventSeries }           from '../../simulation-framework/events/event-series.js';
import { UsHouseSaleHandler, UsHouseSaleApplyReducer } from '../../finance/account-rules/us/us-real-property-classes.js';
import { UsLoanPaymentHandler, LoanPaymentApplyReducer, synthesizeLoanForProperty,
         propertyNeedsLoanPayment, accountNeedsLoanPayment } from '../../finance/account-rules/loan-classes.js';
import { UsRentalIncomeHandler, UsRentalIncomeApplyReducer } from '../../finance/account-rules/rental-income-classes.js';
import { AssetAppreciationHandler } from '../../finance/handlers/asset-appreciation-handler.js';
import { ValueType } from '../../simulation-framework/type-registry.js';
import { USD, AUD } from '../../finance/assets/account.js';
import { saleDateToUtc, yearOfDate } from '../year-date-migration.js';

const US_REAL_PROPERTY_APPRECIATE_TYPE = 'US_REAL_PROPERTY_APPRECIATE';

/** Per-property rental param projection consumed by the rental handler. */
const _rentalParams = (p) => ({
  stateKey:                   p.stateKey,
  monthlyRent:                p.monthlyRent                ?? 0,
  occupancyRate:              p.occupancyRate              ?? 0.95,
  rentalExpenseRatio:         p.rentalExpenseRatio         ?? 0.25,
  mortgageInterestRate:       p.mortgageInterestRate       ?? 0,
  landValueRatio:             p.landValueRatio             ?? 0.2,
  annualDepreciationOverride: p.annualDepreciationOverride ?? null,
});

/**
 * US_REAL_PROPERTY toolset — wires US house sale machinery.
 *
 * Capabilities: real-property
 * Depends on: US_TAX (UsHouseSaleApplyReducer chains US_HOUSE_SALE_TAX)
 *
 * Schedules:
 *   One-off US_HOUSE_SALE event for each US real property whose
 *   plannedSaleDate is set.  The sale price is the property's value on the
 *   sale date (UsHouseSaleHandler reads state), so it carries the appreciation
 *   and return path from the authored starting value.
 *
 * Handlers:  UsHouseSaleHandler  (handles US_HOUSE_SALE events)
 * Reducers:  UsHouseSaleApplyReducer (handles US_HOUSE_SALE_APPLY)
 */
export const US_REAL_PROPERTY = {
  id: 'US_REAL_PROPERTY',
  capabilities: ['real-property'],
  dependencies: ['US_TAX'],

  types: {
    handlers: [UsHouseSaleHandler, UsLoanPaymentHandler, UsRentalIncomeHandler, AssetAppreciationHandler, UsPropertyPurchaseHandler],
    reducers: [UsHouseSaleApplyReducer, LoanPaymentApplyReducer, UsRentalIncomeApplyReducer, PropertyPurchaseApplyReducer],
    actions: [
      // Buying a dwelling mid-run (design 83 §10 follow-on). cc: null — one shared
      // action/reducer for both countries' purchase events, declared by both
      // toolsets because registerActionType is idempotent.
      // purchaseMs is the acquisition date the CGT clock runs from, and it is not
      // always the journal entry's date. Declared identically in both toolsets — this
      // shared type is last-writer-wins over the whole entry.
      { type: 'PROPERTY_PURCHASE_APPLY', family: 'REAL_PROPERTY_CASH', cc: null,
        fields: { stateKey: ValueType.text(), price: ValueType.number(), cashDue: ValueType.number(),
                  purchaseMs: ValueType.number(),
                  // Design 87 §14.4 item 3 — the §988 character declaration, for journal
                  // visibility. Must stay identical in both toolsets (last-writer-wins).
                  section988: ValueType.any() } },
      // mortgageBalance — the bridge from sale price to the cash that actually lands.
      // `number()` to match salePrice/costBasis; see the AU twin for why the disposal
      // money fields are deliberately native and unconverted.
      { type: 'US_HOUSE_SALE_APPLY', family: 'REAL_PROPERTY_CASH', cc: 'US',
        fields: { salePrice: ValueType.currency('USD'), costBasis: ValueType.currency('USD'), stateKey: ValueType.text(),
                  mortgageBalance: ValueType.currency('USD'), residency: ValueType.text(),
                  // Design 113 — every loan discharged (a split) and any fixed-rate break cost.
                  loanKeys: ValueType.any(), breakCost: ValueType.currency('USD'), loanPayoffs: ValueType.any(),
                  // Agent, legal and closing costs, paid from the proceeds.
                  sellingCost: ValueType.currency('USD') } },
      // depreciationGain is the unrecaptured §1250 slice, taxed at its own ceiling
      // and deliberately kept OUT of `gain`; auGain/auDiscountableGain are the AU
      // resident's assessment of the same sale, measured from the s855-45 basis after
      // the AU main-residence exemption.
      { type: 'US_HOUSE_SALE_TAX', family: 'CAPITAL_GAINS', cc: 'US',
        fields: { gain: ValueType.currency('USD'), depreciationGain: ValueType.currency('USD'), auGain: ValueType.currency('USD'), auIndexedGain: ValueType.currency('USD'), auDeferredGain: ValueType.currency('USD'), auDeferredDiscountableGain: ValueType.currency('USD'), auDeemedSaleReason: ValueType.text(), auDiscountableGain: ValueType.currency('USD'), usShortTermGain: ValueType.currency('USD'), usLongTermGain: ValueType.currency('USD'), auShortTermGain: ValueType.currency('USD'), auLongTermGain: ValueType.currency('USD'), residency: ValueType.text(), proceeds: ValueType.currency('USD'), sellingCost: ValueType.currency('USD'), costBasis: ValueType.currency('USD'), description: ValueType.text() , ownershipType: ValueType.text(), ownerId: ValueType.text(), owners: ValueType.any()} },
      // Country-agnostic loan payment (design 54 P2): one shared action/reducer for
      // US_LOAN_PAYMENT + AU_LOAN_PAYMENT, declared by both real-property toolsets
      // (registerActionType is idempotent). cc: null so it stays in REAL_PROPERTY_CASH
      // regardless of which country's loan it settles.
      // cashDue is NOT a duplicate of `payment`: `payment` is in the LOAN's currency,
      // cashDue in the paying account's. Must stay byte-identical to the AU toolset's
      // declaration of this shared type — registerActionType is last-writer-wins.
      { type: 'LOAN_PAYMENT_APPLY', family: 'REAL_PROPERTY_CASH', cc: null,
        fields: { loanKey: ValueType.text(), payment: ValueType.number(), interest: ValueType.number(),
                  cashDue: ValueType.number(),
                  // Design 87 G3 — the §988 character declaration, for journal visibility.
                  section988: ValueType.any(),
                  // Design 113 — fixed-rate stamps (Prime at fix, post-fixed anchor, capped extra).
                  fixedStamps: ValueType.any(),
                  // Design 113 — the amortisation schedule a re-fix wrote, when it changed.
                  paymentSchedule: ValueType.any() } },
      // §988 exchange gain/loss on foreign-currency debt (design 86 G7 / P8). Declared
      // by both real-property toolsets alongside LOAN_PAYMENT_APPLY, which emits it;
      // registerActionType is idempotent. cc: null — it is realized on a loan in any
      // country, and its US tax character is decided by the US classifier.
      // `residency` is the §988(a)(3)(B) tax-home test that decides SOURCE, and it must
      // be declared or pickPayload drops it and every gain reverts to US-source.
      // holdingId identifies the position the gain came off; `accountKey` cannot, because
      // a ladder holds many positions in one account, each with its own fxBasisRate.
      { type: 'SECTION_988_GAIN', cc: null,
        fields: { loanKey: ValueType.text(), accountKey: ValueType.text(), holdingId: ValueType.text(),
                  currency: ValueType.text(), amount: ValueType.number(),
                  gross: ValueType.number(), disallowedLoss: ValueType.number(), deMinimis: ValueType.number(),
                  capitalGain: ValueType.number(), longTerm: ValueType.any(),
                  residency: ValueType.text() } },
      { type: 'US_RENTAL_INCOME_APPLY', family: 'REAL_PROPERTY_CASH', cc: 'US',
        fields: { netCash: ValueType.currency('USD'), taxableRental: ValueType.number(), monthlyDepreciation: ValueType.number(), stateKey: ValueType.text(), residency: ValueType.text() } },
      { type: 'US_RENTAL_INCOME_TAX', cc: 'US',
        fields: { amount: ValueType.number(), residency: ValueType.text() , ownershipType: ValueType.text(), ownerId: ValueType.text(), owners: ValueType.any()} },
      // Investment-interest deduction on a non-property loan (design 86 G3): AU s8-1
      // (no quarantine) and US §163(d) (a pool) read these off the journal. Emitted by
      // LoanPaymentHandler beside LOAN_PAYMENT_APPLY, wired by both real-property
      // toolsets, and until design 91 §6 registered by neither — invisible because the
      // reference plan's loans set no `deductibleFraction`, so the emitter returns null
      // and the type never fires. `amount` is number(), not currency(): the payload
      // carries its own explicit `currency` field because an AU-country loan may be
      // USD-denominated, and a fixed code on the type could contradict it.
      { type: 'US_INVESTMENT_INTEREST_DEDUCTION', cc: 'US',
        fields: { loanKey: ValueType.text(), amount: ValueType.number(), residency: ValueType.text(),
                  currency: ValueType.text(), ownerId: ValueType.text(),
                  ownershipType: ValueType.text(), owners: ValueType.any() } },
      { type: 'AU_INVESTMENT_INTEREST_DEDUCTION', cc: 'AU',
        fields: { loanKey: ValueType.text(), amount: ValueType.number(), residency: ValueType.text(),
                  currency: ValueType.text(), ownerId: ValueType.text(),
                  ownershipType: ValueType.text(), owners: ValueType.any() } },
      { type: 'ASSET_APPRECIATE_APPLY', family: 'REAL_PROPERTY_CASH', cc: null,
        fields: { stateKey: ValueType.text(), delta: ValueType.number() } },
    ],
  },

  paramSchema(context) {
    return [];
  },

  state(context) {
    const patches = {};
    for (const prop of (context.realProperties ?? [])) {
      if (prop.stateKey && prop.country === 'US') {
        const plain = _propertyToStatePlain(prop, _startYear(context));
        patches[prop.stateKey] = plain;
        // Design 54 P2: the mortgage is a linked Loan liability, not a property
        // scalar. Synthesize it as a plain `type: 'loan'` state entry and stamp
        // the property's currency so net worth (value − 0) + loan (−balance)
        // equals the pre-migration equity (value − mortgageBalance) exactly.
        const loan = synthesizeLoanForProperty(prop);
        if (loan) {
          loan.currency = plain.currency;
          loan.name     = `${prop.name ?? prop.stateKey} Loan`;
          patches[loan.stateKey] = loan;
        }
      }
    }
    return patches;
  },

  schedules(context) {
    const usProps = (context.realProperties ?? []).filter(p => p.country === 'US');
    const schedules = usProps
      .filter(p => p.plannedSaleDate != null)
      .map(p => new OneOffEvent({
        name:    `Sell ${p.name}`,
        type:    'US_HOUSE_SALE',
        date:    saleDateToUtc(p.plannedSaleDate),
        // sellingCostRate only when set, so a plan without one queues the same event.
        data:    { costBasis: p.costBasis, stateKey: p.stateKey, saleDestinationAccount: p.saleDestinationAccount,
                   ...(p.sellingCostRate > 0 ? { sellingCostRate: p.sellingCostRate } : {}) },
        enabled: true,
        color:   '#795548',
      }));
    // A monthly payment event is needed for a mortgage OR for a standalone US
    // LoanAccount (design 54); the handler pays every `type: 'loan'` state entry in
    // the country, so one event covers both (design 86 G6 UI).
    // Buying a dwelling part-way through the run. `order` puts it AFTER the sale
    // events, which are authored at the default 0 — so selling and buying in the same
    // January settles in the only sequence that works: proceeds land, cheque clears.
    for (const p of usProps.filter(propertyNeedsPurchase)) {
      schedules.push(new OneOffEvent({
        name:    `Buy ${p.name}`,
        type:    'US_HOUSE_PURCHASE',
        date:    saleDateToUtc(p.purchaseDate),
        order:   PROPERTY_PURCHASE_ORDER,
        data:    { stateKey: p.stateKey, purchaseDate: p.purchaseDate,
                   startYear: yearOfDate(context.startDate ?? p.purchaseDate) },
        enabled: true,
        color:   '#6D4C41',
      }));
    }

    const needsLoanPayment = usProps.some(propertyNeedsLoanPayment)
      || (context.accounts ?? []).some(a => accountNeedsLoanPayment(a, 'US'));
    if (needsLoanPayment) {
      schedules.push(new EventSeries({
        name:     'US Loan Payment',
        type:     'US_LOAN_PAYMENT',
        interval: 'month-end',
        enabled:  true,
        color:    '#6D4C41',
      }));
    }
    const rentalProps = usProps.filter(p => p.stateKey && p.rentalEnabled && (p.monthlyRent ?? 0) > 0);
    if (rentalProps.length > 0) {
      schedules.push(new EventSeries({
        name:     'US Rental Income',
        type:     'US_RENTAL_INCOME',
        interval: 'month-end',
        enabled:  true,
        color:    '#2E7D32',
      }));
    }
    const appreciableProps = usProps.filter(p => p.stateKey && ((p.appreciationRate ?? 0) !== 0 || p.appreciationSchedule));
    if (appreciableProps.length > 0) {
      schedules.push(new EventSeries({
        name:     'US Real Property Appreciation',
        type:     US_REAL_PROPERTY_APPRECIATE_TYPE,
        interval: 'annually',
        enabled:  true,
        color:    '#558B2F',
      }));
    }
    return schedules;
  },

  handlers(context) {
    const props = (context.realProperties ?? []).filter(p => p.country === 'US');
    // A standalone LoanAccount needs the payment handler even with no US property at
    // all, so the loan gate is evaluated before the no-property early return.
    const needsLoanPayment = props.some(propertyNeedsLoanPayment)
      || (context.accounts ?? []).some(a => accountNeedsLoanPayment(a, 'US'));
    if (props.length === 0) {
      // Country-filtered so it pays only US loans; the shared LoanPaymentApplyReducer
      // is registered once by the compiler substrate (design 54 P2).
      return needsLoanPayment ? [new UsLoanPaymentHandler({ stateRegistry: context.stateRegistry })] : [];
    }
    const handlers = [new UsHouseSaleHandler()];
    if (props.some(propertyNeedsPurchase)) {
      handlers.push(new UsPropertyPurchaseHandler({ stateRegistry: context.stateRegistry }));
    }
    if (needsLoanPayment) {
      handlers.push(new UsLoanPaymentHandler({ stateRegistry: context.stateRegistry }));
    }
    const rentalProps = props.filter(p => p.stateKey && p.rentalEnabled && (p.monthlyRent ?? 0) > 0);
    if (rentalProps.length > 0) {
      handlers.push(new UsRentalIncomeHandler({ properties: rentalProps.map(_rentalParams), stateRegistry: context.stateRegistry }));
    }
    const appreciableProps = props.filter(p => p.stateKey && ((p.appreciationRate ?? 0) !== 0 || p.appreciationSchedule));
    const appreciateEvent  = context.schedulesById?.[US_REAL_PROPERTY_APPRECIATE_TYPE];
    if (appreciableProps.length > 0 && appreciateEvent) {
      const handler = new AssetAppreciationHandler({
        assets: appreciableProps.map(p => ({
          stateKey:            p.stateKey,
          appreciationRate:    p.appreciationRate ?? 0,
          appreciationSchedule: p.appreciationSchedule ?? null,
          // Real-estate sleeve for the stochastic property return path (design 75 §4.2).
          reKey:               'REAL_ESTATE_US',
        })),
      });
      handler.handledEvents = [appreciateEvent];
      handlers.push(handler);
    }
    return handlers;
  },

  reducers(context) {
    const props = (context.realProperties ?? []).filter(p => p.country === 'US');
    if (props.length === 0) return [];
    const reducers = [new UsHouseSaleApplyReducer({ accountService: context.accountService, stateRegistry: context.stateRegistry })];
    // Declared cc: null and shared by both countries' purchase events, so it is
    // registered by whichever toolset has a property to buy — and only when there is
    // one, which keeps a plan with no purchase byte-identical.
    if (props.some(propertyNeedsPurchase)) {
      reducers.push(new PropertyPurchaseApplyReducer({ accountService: context.accountService, stateRegistry: context.stateRegistry }));
    }
    // Loan payments apply via the shared LoanPaymentApplyReducer registered once
    // by the compiler substrate (design 54 P2) — not per toolset, which would
    // double-reduce every LOAN_PAYMENT_APPLY.
    const rentalProps = props.filter(p => p.stateKey && p.rentalEnabled && (p.monthlyRent ?? 0) > 0);
    if (rentalProps.length > 0) {
      reducers.push(new UsRentalIncomeApplyReducer({ accountService: context.accountService, stateRegistry: context.stateRegistry }));
    }
    return reducers;
  },
};

/** The simulation's start year, for deciding whether a purchase is still ahead. */
function _startYear(context) {
  const d = context?.startDate ? new Date(context.startDate) : null;
  return d && !Number.isNaN(d.getTime()) ? d.getUTCFullYear() : null;
}

/**
 * Is this dwelling not yet owned when the run begins? A purchase date in or after the
 * start year means the property is bought DURING the run and must project dormant; a
 * purchase date in the past describes a house already owned, whose event would never
 * fire, so it projects at its authored value as before.
 */
function _dormantAtStart(prop, startYear) {
  return prop?.purchaseDate != null && (prop?.purchasePrice ?? 0) > 0
      && (startYear == null || yearOfDate(prop.purchaseDate) >= startYear);
}

function _propertyToStatePlain(prop, startYear) {
  return {
    kind:                'real-property',
    stateKey:            prop.stateKey,
    value:               _dormantAtStart(prop, startYear) ? 0 : (prop.value              ?? 0),
    costBasis:           prop.costBasis          ?? 0,
    // Design 54 P2: the mortgage now lives on the linked Loan (see state()); the
    // property scalars are zeroed so net worth counts `value` alone and the loan's
    // `−balance` is the sole debt (no double-count, no §7 guard).
    mortgageBalance:     0,
    monthlyMortgage:     0,
    appreciationRate:    prop.appreciationRate   ?? 0,
    // Regular running cost — the deterministic, inflating cost of owning the home beyond
    // the mortgage (design 75 §5.1). Default 0 ⇒ no cost stream, byte-identical to before.
    annualRunningCost:   prop.annualRunningCost   ?? 0,
    runningCostValuePct: prop.runningCostValuePct ?? 0,
    runningCostGrowth:   prop.runningCostGrowth   ?? 0,
    // Stochastic repairs (design 75 §5.2). Default NONE ⇒ inert. capitalizedImprovements is a
    // runtime accumulator (starts 0) that HouseRepairApplyReducer lifts and the sale adds to basis.
    repairModel:         prop.repairModel         ?? 'NONE',
    repairProb:          prop.repairProb          ?? 0,
    repairLambda:        prop.repairLambda        ?? 0,
    repairMedian:        prop.repairMedian        ?? 0,
    repairSigma:         prop.repairSigma         ?? 0.6,
    repairValuePct:      prop.repairValuePct      ?? 0,
    capitalizeRepairs:   prop.capitalizeRepairs   ?? 0,
    capitalizedImprovements: prop.capitalizedImprovements ?? 0,
    isPrimaryResidence:  prop.isPrimaryResidence ?? false,
    // Main-residence history (design 83 G7). The sale reducers read the runtime STATE
    // entry, not the record, so a field missing here makes an authored history invisible
    // and silently reverts the dwelling to the boolean's coarse answer.
    // A dwelling with a FUTURE purchase year projects at value 0 — dormant. Forced
    // here rather than trusted to the author: a record that states both a purchase
    // year and a starting value would otherwise be counted in net worth for years
    // before it was bought AND bought again later, which reads as a windfall rather
    // than as the authoring slip it is.
    mainResidenceFrom:   prop.mainResidenceFrom  ?? null,
    mainResidenceUntil:  prop.mainResidenceUntil ?? null,
    acquisitionDate:     prop.acquisitionDate    ?? null,
    purchaseDate:        prop.purchaseDate       ?? null,
    purchasePrice:       prop.purchasePrice      ?? null,
    purchaseFundFrom:    prop.purchaseFundFrom   ?? null,
    purchasePriceIsNominal: prop.purchasePriceIsNominal ?? false,
    claimDownsizerContribution: prop.claimDownsizerContribution ?? false,
    plannedSaleDate:     prop.plannedSaleDate    ?? null,
    ownershipType:       prop.ownershipType      ?? 'sole',
    ownerId:             prop.ownerId            ?? null,
    // Design 76 Gap A — see the AU sibling; owners[] outranks sole/joint.
    owners:              prop.owners             ?? [],
    country:             prop.country            ?? 'US',
    // Tag the FX currency so net-worth / net-liquidity / spending guardrails
    // convert a non-USD property instead of counting it 1:1 as USD.
    currency:            prop.currency           ?? (prop.country === 'AU' ? AUD : USD),
    appreciationSchedule: prop.appreciationSchedule ?? null,
    market:              prop.market             ?? null,
    // Rental income (design 48)
    rentalEnabled:              prop.rentalEnabled              ?? false,
    monthlyRent:                prop.monthlyRent                ?? 0,
    occupancyRate:              prop.occupancyRate              ?? 0.95,
    rentalExpenseRatio:         prop.rentalExpenseRatio         ?? 0.25,
    mortgageInterestRate:       prop.mortgageInterestRate       ?? 0,
    landValueRatio:             prop.landValueRatio             ?? 0.2,
    annualDepreciationOverride: prop.annualDepreciationOverride ?? null,
    accumulatedDepreciation:    prop.accumulatedDepreciation    ?? 0,
    // Cross-border CGT step-up (design 62 §5): stamped at the AU move by
    // RealPropertyService.recordResidencyChange (foreign/non-TAP property only),
    // read by US_HOUSE_SALE_APPLY to measure the AU gain + main-residence exemption.
    costBaseByCountry:          prop.costBaseByCountry          ?? null,
    acquisitionPriceLevel:      prop.acquisitionPriceLevel      ?? null,
    acquisitionDateByCountry:   prop.acquisitionDateByCountry   ?? null,
    // Design 88: the metrics read STATE, not the config record, so a field dropped
    // here makes the flag completely inert while the editor shows it set — exactly
    // how design 76 Gap A lost `ownershipType`. Projected only when TRUE so an
    // unflagged plan's state (and the golden fixture) is byte-identical (D2).
    ...(prop.speculative === true ? { speculative: true } : {}),
    // #788 — read by the late-start deemed sale; projected only when set.
    ...(prop.auValueJune2027 != null ? { auValueJune2027: prop.auValueJune2027 } : {}),
  };
}

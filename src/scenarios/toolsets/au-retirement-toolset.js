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
import { EventBuilder }               from '../../simulation-framework/builders/event-builder.js';
import { earningsSchedule, withEarningsCadence } from '../../finance/holdings/earnings-cadence.js';
import { ReducerBuilder }             from '../../simulation-framework/builders/reducer-builder.js';
import { OneOffEvent }                from '../../simulation-framework/events/one-off-event.js';
import { ACCOUNT_ROLES }              from '../../finance/state/account-roles.js';
import { RATE_KEYS }                  from '../../finance/economic-regimes/rate-keys.js';
import { CashSleeveInterestHandler }  from '../../finance/handlers/cash-sleeve-interest-handler.js';
import { BondSleeveCouponHandler }    from '../../finance/handlers/bond-sleeve-coupon-handler.js';
import { BondAccretionHandler }       from '../../finance/handlers/bond-accretion-handler.js';
import { MonthlyExpensesHandler }     from '../../finance/handlers/monthly-expenses-handler.js';
import { dependentCareRows } from '../../finance/dependents.js';
import { RetirementDateHandler }      from '../../finance/spending/strategies/retirement-date-handler.js';
import { ExpenseEventHandler, buildExpenseEventSchedule } from '../../finance/spending/strategies/expense-event-handler.js';
import { PayrollHandler, PAYROLL_STAGE, hasPayrollContributions, AU_CONTRIBUTION_FIELDS }
  from '../../finance/handlers/payroll-handler.js';
import { projectPeople }             from '../../finance/state/person-projection.js';
import { MonthlySocialSecurityHandler }
  from '../../finance/handlers/monthly-social-security-handler.js';
import {
  SuperEarningsHandler,
  IntlAuStockEarningsHandler,
  IntlAuStockDividendHandler,
} from '../../finance/handlers/earnings-handlers.js';
import { OutOfFundsHandler }          from '../../finance/handlers/out-of-funds-handler.js';
import { ExpenseDebitReducer }        from '../../finance/reducers/expense-debit-reducer.js';
import { ReplenishSavingsReducer }    from '../../finance/reducers/replenish-savings-reducer.js';
import { SetOutOfFundsDateReducer }   from '../../finance/reducers/set-out-of-funds-date-reducer.js';
import { AccumulateDeficitReducer }   from '../../finance/reducers/accumulate-deficit-reducer.js';
import { AccumulateTaxesPaidReducer } from '../../finance/reducers/accumulate-taxes-paid-reducer.js';
import { AccumulateConsumptionReducer } from '../../finance/reducers/accumulate-consumption-reducer.js';
import { AccumulateConsumptionUtilityReducer } from '../../finance/reducers/accumulate-consumption-utility-reducer.js';
import { OutOfFundsReducer }          from '../../finance/reducers/out-of-funds-reducer.js';
import { InflationAdjustReducer }         from '../../finance/reducers/inflation-adjust-reducer.js';
import { MsbsFundedEarningsHandler, MsbsFundedEarningsApplyReducer, MsbsUnfundedIndexReducer,
  MsbsPensionHandler, MsbsElectionApplyReducer, MsbsPensionApplyReducer, MsbsPensionRevertReducer }
  from '../../finance/account-rules/au/msbs-classes.js';
import { isMsbs } from '../../finance/account-rules/au/msbs.js';
import { SpendingStrategyApplyReducer }   from '../../finance/spending/spending-strategy-apply-reducer.js';
import { SPENDING_STRATEGY_REGISTRY }     from '../../finance/spending/spending-strategy-registry.js';
import { ValueType } from '../../simulation-framework/type-registry.js';
import {
  SuperContributionApplyReducer, SuperSacrificeApplyReducer,
  SuperNonConcessionalApplyReducer, AuSuperCapsAccumulateReducer,
  SuperWithdrawalContribApplyReducer,
  SuperWithdrawalEarningsApplyReducer, SuperEarningsApplyReducer, SuperCapitalGainApplyReducer,
  SuperContributionHandler, SuperWithdrawalContributionsHandler,
  SuperWithdrawalEarningsHandler, SuperEarningsDirectHandler,
} from '../../finance/account-rules/au/au-super-classes.js';
import { MortalityHandler }                      from '../../finance/handlers/mortality-handler.js';
import { PersonDiedApplyReducer }                from '../../finance/reducers/person-died-apply-reducer.js';
import { SocialSecuritySurvivorApplyReducer }    from '../../finance/reducers/social-security-survivor-apply-reducer.js';
import { SsEntitlementApplyReducer }             from '../../finance/reducers/ss-entitlement-apply-reducer.js';
import { AccountRetitleApplyReducer }            from '../../finance/reducers/account-retitle-apply-reducer.js';
import { SuperDeathBenefitApplyReducer }         from '../../finance/reducers/super-death-benefit-apply-reducer.js';
import { ScenarioCompleteReducer }               from '../../finance/reducers/scenario-complete-reducer.js';
import { LateLifeCareHandler }                  from '../../finance/spending/strategies/late-life-care-handler.js';
import { LateLifeCareApplyReducer }             from '../../finance/spending/strategies/late-life-care-apply-reducer.js';
import { accountToStatePlain }                from './account-state-projection.js';
import { marketReturnFor }                    from './economic-regimes-toolset.js';
import { lastWorkDate }              from '../../finance/payroll/employment.js';
import { failureExcusedFrom }               from '../../finance/spending/terminal-shortfall.js';

/**
 * AU_RETIREMENT toolset — AU retirement/superannuation scenario wiring.
 *
 * Capabilities: superannuation
 * Depends on: AU_TAX, AU_BANKING
 *
 * State ownership:
 *   Initializes: people (with residency='AU'), monthlyExpenses, inflationRates,
 *                inflationAccumulator, metrics, per-account state entries
 *   Reads: au* YTD keys from AU_TAX; INTL_AU_SAVINGS_INTEREST from AU_BANKING
 *
 * Note: MONTHLY_EXPENSES and MONTHLY_WAGES conflict with US_RETIREMENT in
 * cross-border scenarios.  US_AU_CROSS_BORDER is responsible for any
 * unified expense/wage handling in that case.
 */
export const AU_RETIREMENT = {
  id: 'AU_RETIREMENT',
  capabilities: ['superannuation'],
  dependencies: ['AU_TAX', 'AU_BANKING', 'AU_INCOME'],

  // Design 39 §14.9.4 — the per-account order the loader's cascade bakes from params. Also
  // declared by US_RETIREMENT; the manifest is a union, and an AU-only plan still needs it.
  // The super draw date (design 119 §6.1) is a param-driven account field the release gate
  // and the earnings tax read from state, so a rollout takes it from the candidate's plan.
  derivedState: ['*.drawdownPriority', '*.drawStartDate'],

  types: {
    handlers: [
      MonthlyExpensesHandler, MonthlySocialSecurityHandler,
      OutOfFundsHandler,
      SuperContributionHandler, SuperWithdrawalContributionsHandler,
      SuperWithdrawalEarningsHandler, SuperEarningsDirectHandler, SuperEarningsHandler,
      IntlAuStockEarningsHandler, IntlAuStockDividendHandler,
      PayrollHandler, MsbsFundedEarningsHandler, MsbsPensionHandler,
    ],
    reducers: [
      ExpenseDebitReducer, ReplenishSavingsReducer,
      SetOutOfFundsDateReducer, AccumulateDeficitReducer, OutOfFundsReducer, InflationAdjustReducer,
      SuperContributionApplyReducer, SuperSacrificeApplyReducer,
  SuperNonConcessionalApplyReducer, AuSuperCapsAccumulateReducer,
  SuperWithdrawalContribApplyReducer,
      SuperWithdrawalEarningsApplyReducer, SuperEarningsApplyReducer, SuperCapitalGainApplyReducer,
      SsEntitlementApplyReducer, MsbsFundedEarningsApplyReducer, MsbsUnfundedIndexReducer,
      MsbsElectionApplyReducer, MsbsPensionApplyReducer, MsbsPensionRevertReducer,
    ],
    actions: [
      // `section988` — design 87 §14.4 item 2, the §988 character declaration the currency
      // lot observer reads. Declared for JOURNAL visibility rather than for the mechanism
      // (the observer sees the live action, which pickPayload never filters): undeclared,
      // a currency disposition would compute correctly and then be invisible in every
      // report that reads the journal. Both retirement toolsets declare this shared type
      // and registerActionType is last-writer-wins, so they must stay identical.
      // `realizedAmount`: see the us-retirement-toolset declaration. Stamped by
      // ExpenseDebitReducer (design 89 §5.4), not by an emitter. Both toolsets declare
      // this shared type and registerActionType is last-writer-wins, so they must stay
      // identical — `action-payload-schema.test.mjs` fails if they drift.
      // `priceLevel`: see the us-retirement-toolset declaration (design 89 §5.6).
      // `spendCategory` + `capitalFraction`: see the us-retirement-toolset declaration
      // (design 89 §6.1 A, §8.1), including why it is not called `category`.
      { type: 'EXPENSE_DEBIT',         fields: { amount: ValueType.number(), realizedAmount: ValueType.number(),
                                                 priceLevel: ValueType.number(),
                                                 spendCategory: ValueType.text(),
                                                 capitalFraction: ValueType.number(),
                                                 targetKey: ValueType.text(),
                                                 section988: ValueType.any() } },
      { type: 'REPLENISH_SAVINGS',  fields: { deficit: ValueType.number(), targetKey: ValueType.text(),
        // #872 — an expense paid by selling the account it names.
        scopedSources: ValueType.any(), floorFor: ValueType.number() } },
      { type: 'SET_OUT_OF_FUNDS_DATE', fields: { date: ValueType.any() } },
      { type: 'ACCUMULATE_DEFICIT',    fields: { amount: ValueType.number() } },
      { type: 'OUT_OF_FUNDS',          fields: { deficit: ValueType.number(), currency: ValueType.text() } },
      // `section988` — design 87 §14.4 item 3. The AUD leaving the cash pool is disposed
      // of; the super account it funds is outside this design (§5), so there is no
      // carryover leg. Stamped by the reducer, which resolves the AU cash key.
      // stateKey names the member's fund; employerFunded marks a Super Guarantee
      // contribution, which skips the cash debit and the §988 disposal with it.
      // `deductible` + `personKey` — design 95 §9.1 phase 6b. `deductible` marks a
      // s290-150 personal contribution, which takes the same cash and Div 295 path as
      // any member contribution but ALSO chains SUPER_PERSONAL_DEDUCTION; `personKey`
      // says whose deduction it is. Undeclared, pickPayload strips both and the
      // journal cannot explain a return whose income dropped.
      { type: 'SUPER_CONTRIBUTION_APPLY',          fields: { amount: ValueType.currency('AUD'),
                                                             stateKey: ValueType.text(),
                                                             employerFunded: ValueType.boolean(),
                                                             deductible: ValueType.boolean(),
                                                             personKey: ValueType.text(),
                                                             clamps: ValueType.any(),
                                                             carriedForward: ValueType.currency('AUD'),
                                                             section988: ValueType.any() } },
      { type: 'SUPER_CONTRIBUTION_TAX',            fields: { amount: ValueType.currency('AUD'), stateKey: ValueType.text() } },
      // Design 95 §9.1 phase 6b — the two member streams that could not ride on
      // SUPER_CONTRIBUTION_APPLY. Sacrifice: no cash debit (PayrollHandler already
      // reduced the wage) and no §988 leg, but Div 295 applies. Non-concessional:
      // cash debit and a §988 disposal, and NO Div 295 at all.
      { type: 'SUPER_SACRIFICE_APPLY',             fields: { amount: ValueType.currency('AUD'),
                                                             stateKey: ValueType.text(),
                                                             personKey: ValueType.text(),
                                                             clamps: ValueType.any(),
                                                             carriedForward: ValueType.currency('AUD') } },
      { type: 'SUPER_NON_CONCESSIONAL_APPLY',      fields: { amount: ValueType.currency('AUD'),
                                                             stateKey: ValueType.text(),
                                                             personKey: ValueType.text(),
                                                             clamps: ValueType.any(),
                                                             carriedForward: ValueType.currency('AUD'),
                                                             section988: ValueType.any() } },
      // Design 95 §9.2 phase 7 — this month's qualifying earnings AFTER the s10A(5)
      // truncation. It carries no money: its only job is to advance the accumulator
      // the maximum contributions base is measured against, which has to keep running
      // even in a month where every contribution was clamped to nothing.
      { type: 'AU_QUALIFYING_EARNINGS_APPLY',      fields: { amount: ValueType.currency('AUD'),
                                                             personKey: ValueType.text(),
                                                             clamps: ValueType.any(),
                                                             carriedForward: ValueType.currency('AUD'),
                                                             // Design 116 §9 — the job whose
                                                             // s10A base this counts toward.
                                                             employerKey: ValueType.text() } },
      // The s290-150 deduction leg. Classified by AuTaxModule2026 into
      // auPersonDeductibleSuperYTD; carries no money of its own.
      { type: 'SUPER_PERSONAL_DEDUCTION',          fields: { amount: ValueType.currency('AUD'),
                                                             stateKey: ValueType.text(),
                                                             personKey: ValueType.text() } },
      // `blocked` marks a withdrawal the preservation rules refused. It is the only
      // record that the attempt happened at all — a refused withdrawal moves no state,
      // so it leaves no diff to infer it from.
      { type: 'SUPER_WITHDRAWAL_CONTRIB_APPLY',  family: 'WITHDRAWAL', cc: 'AU', fields: { amount: ValueType.currency('AUD'), blocked: ValueType.boolean() } },
      { type: 'SUPER_WITHDRAWAL_EARNINGS_APPLY', family: 'WITHDRAWAL', cc: 'AU', fields: { amount: ValueType.currency('AUD'), blocked: ValueType.boolean() } },
      { type: 'SUPER_WITHDRAWAL_EARNINGS_TAX',   fields: { amount: ValueType.currency('AUD') } },
      // design 77 §5.1 — `amount` is NET of the fund's Div 295 earnings tax, `grossAmount`
      // is the pre-tax base and `taxRate` the rate applied (0 in pension phase). All three
      // must be declared or pickPayload drops them and the journal cannot explain the split.
      // `frankingCredit` (design 90 §8.4) is the GROSS credit on the fund's AU dividends.
      { type: 'SUPER_EARNINGS_APPLY',              fields: { amount: ValueType.currency('AUD'), grossAmount: ValueType.currency('AUD'), frankingCredit: ValueType.currency('AUD'), stateKey: ValueType.text(), taxRate: ValueType.number(), flooredLots: ValueType.number() } },
      // design 119 §6.4 — a year's net Balanced return on a preserved MSBS funded benefit.
      { type: 'MSBS_FUNDED_EARNINGS_APPLY',       fields: { stateKey: ValueType.text(), amount: ValueType.currency('AUD'), rate: ValueType.number() } },
      // design 119 phase 5 — the election, each month's pension and its tax facts, and the
      // reversion to a surviving spouse.
      { type: 'MSBS_ELECTION_APPLY',              fields: { stateKey: ValueType.text(), personKey: ValueType.text(), electionMs: ValueType.any(), annual: ValueType.currency('AUD'), taxedShare: ValueType.number(), converted: ValueType.currency('AUD'), lumpTaxed: ValueType.currency('AUD'), lumpUntaxed: ValueType.currency('AUD'), lumpTo: ValueType.text(), cpiLevel: ValueType.number() } },
      { type: 'MSBS_PENSION_APPLY',               fields: { stateKey: ValueType.text(), personKey: ValueType.text(), amount: ValueType.currency('AUD'), taxedShare: ValueType.number(), age: ValueType.number(), preservationAge: ValueType.number(), fullRate: ValueType.boolean() } },
      { type: 'MSBS_PENSION_REVERT',              fields: { stateKey: ValueType.text(), toPersonKey: ValueType.text() } },
      { type: 'SUPER_EARNINGS_TAX',               fields: { amount: ValueType.currency('AUD'), frankingCredit: ValueType.currency('AUD'), stateKey: ValueType.text(), taxRate: ValueType.number() } },
      // design 105 — a super lot sold by the rebalancer: the realised gain split by the
      // 12-month discount test, and the loss, before the fund's netting.
      { type: 'SUPER_CAPITAL_GAIN',               fields: { stateKey: ValueType.text(), discountableGain: ValueType.currency('AUD'), otherGain: ValueType.currency('AUD'), capitalLoss: ValueType.currency('AUD'), revenueGain: ValueType.currency('AUD') } },
      { type: 'GUARDRAIL_BASELINE_APPLY',   fields: { initialWithdrawalRate: ValueType.number(), portfolioValue: ValueType.number(), annualSpending: ValueType.number(), date: ValueType.any() } },
      { type: 'GUARDRAIL_ADJUST_APPLY',     fields: { multiplier: ValueType.number(), cause: ValueType.text(), date: ValueType.any() } },
      // personId — see the US_RETIREMENT declaration of this shared type; the two must
      // stay identical, since registerActionType is last-writer-wins over the entry.
      { type: 'EXPENSE_EVENT_APPLY',        fields: { amount: ValueType.number(), category: ValueType.text(), currency: ValueType.text(), propertyKey: ValueType.text(), capitalizeAmount: ValueType.number(), personId: ValueType.text() } },
      { type: 'LATE_LIFE_CARE_APPLY',       fields: { active: ValueType.boolean(), factor: ValueType.number(), personId: ValueType.text() } },
      // ── Mortality family (design 27 step 7 / design 68) ──────────────────────
      // Every type MortalityHandler generates. These were registered NOWHERE until
      // design 91 §6: neither drift pass could see them (the static scan only checks
      // types some toolset already declares, and the 2-year detector run has no
      // deaths), and nothing failed because an unregistered type falls through to
      // Simulation's heuristic. That silence ends the moment the manifest gate is
      // wired — TypeRegistry._fallbackPayload THROWS under setStrict(true) — so a
      // strict run would have died on the first death rather than dropping a field.
      // Declared identically in US_RETIREMENT, which owns the same reducers.
      { type: 'PERSON_DIED_APPLY',          fields: { personId: ValueType.text(), personName: ValueType.text(), date: ValueType.any(), taxJurisdiction: ValueType.text(), deceasedSocialSecurityMonthly: ValueType.number(), incomeSupportRecipient: ValueType.boolean(), birthDate: ValueType.any() } },
      { type: 'ACCOUNT_RETITLE_APPLY',      fields: { deceasedId: ValueType.text(), survivorId: ValueType.text() } },
      // The deceased's record (design 118 phase 4): the reducer needs it after the
      // deceased has left state.people.
      { type: 'SOCIAL_SECURITY_SURVIVOR_APPLY', fields: { survivorId: ValueType.text(), deceasedSocialSecurityMonthly: ValueType.number(),
        deceasedBirthDate: ValueType.any(), deceasedEntitledMs: ValueType.number(), deathMs: ValueType.number() } },
      // The month a person's own Social Security entitlement began (design 118 D7).
      // Declared identically in both retirement toolsets, as the SS handler is.
      { type: 'SS_ENTITLEMENT_APPLY',       fields: { personKey: ValueType.text(), entitledMs: ValueType.number() } },
      // `slice` + `reason` are what make a spending change explainable: without them
      // a guardrail cut and a survivor adjustment are the same anonymous delta.
      { type: 'SPENDING_STRATEGY_APPLY',    fields: { slice: ValueType.text(), delta: ValueType.number(), reason: ValueType.text() } },
      // Last-survivor AU super death benefit — `paidViaEstate` decides whether the 2%
      // Medicare levy rides on top of the 15% (design 68 Gap 4).
      { type: 'SUPER_DEATH_BENEFIT_APPLY',  fields: { stateKey: ValueType.text(), taxable: ValueType.number(), paidViaEstate: ValueType.boolean() } },
      { type: 'SCENARIO_COMPLETE_CHECK',    fields: {} },
    ],
  },

  paramSchema(context) {
    return [
      // ── Superannuation Guarantee (the working years) ─────────────────────────
      // 0 default ⇒ no event is scheduled, so a scenario that does not opt in is
      // byte-identical to one built before the feature existed.
      {
        key: 'superGuaranteePct', label: 'Super Guarantee Rate',
        type: 'Number', group: 'Contributions', mc: false, opt: false,
        defaultValue: 0,
        description: 'HOUSEHOLD DEFAULT for the employer Superannuation Guarantee, as a fraction of annual pay (0.12 = 12%); a Person\'s own election overrides it. Employer-funded: it is on top of the quoted salary, never debits the member\'s cash and is outside their assessable income \u2014 only the fund\'s 15% Div 295 contributions tax applies. A scenario assumption, NOT a legislated schedule; this model carries no SG rate table.',
      },
      {
        key: 'superGuaranteeAnnualCap', label: 'Super Guarantee Annual Cap',
        type: 'Money', group: 'Contributions', mc: false, opt: false,
        defaultValue: null, defaultCurrency: 'AUD',
        description: 'HOUSEHOLD DEFAULT annual cap on the employer contribution, overridden by a Person\'s own cap; empty means uncapped. A scenario assumption, not the SGAA s10A(5) maximum contributions base — that arrives in design 95 phase 7.',
      },
      // ── The member's own three streams (design 95 §9.1, phase 6b) ───────────
      //
      // UNCAPPED in this phase. Div 291 (concessional), Div 292 (non-concessional)
      // and the s10A(5) contributions base all arrive in phase 7, so nothing here
      // stops a scenario contributing more than the law allows. That matters most
      // for an OPTIMIZER: a sweep over these keys will find that shovelling money
      // into super minimises tax, because in this phase it does.
      {
        key: 'superSalarySacrificePct', label: 'Salary Sacrifice Rate',
        type: 'Number', group: 'Contributions', mc: false, opt: true,
        defaultValue: 0,
        description: 'HOUSEHOLD DEFAULT salary sacrifice into super, as a fraction of annual pay (0.05 = 5%); a Person\'s own election overrides it. PRE-TAX: the employer diverts it before paying, so it reduces both the cash received and assessable income, and the fund takes the 15% Div 295 tax on the way in. It does NOT reduce the Super Guarantee — SGAA s10A(1)(h) counts a sacrificed reduction as qualifying earnings. Employees only; a self-employed person uses the personal deductible contribution instead. UNCAPPED until design 95 phase 7 adds Div 291.',
      },
      {
        key: 'superPersonalDeductibleContribution', label: 'Personal Deductible Super Contribution',
        type: 'Money', group: 'Contributions', mc: false, opt: true,
        defaultValue: 0, defaultCurrency: 'AUD',
        description: 'HOUSEHOLD DEFAULT annual personal super contribution claimed as a deduction under ITAA97 s290-150, spread evenly across the year; a Person\'s own election overrides it. Paid from AFTER-TAX AU cash, taxed 15% in the fund, and deducted on the member\'s return — so it reaches nearly the same place as salary sacrifice but up to a year later in cash-flow terms. The deduction is limited by s26-55 to assessable income before tax losses: it can reduce taxable income to zero but cannot create a loss, and any excess is lost rather than carried. UNCAPPED until design 95 phase 7 adds Div 291.',
      },
      {
        key: 'superNonConcessionalContribution', label: 'Non-Concessional Super Contribution',
        type: 'Money', group: 'Contributions', mc: false, opt: true,
        defaultValue: 0, defaultCurrency: 'AUD',
        description: 'HOUSEHOLD DEFAULT annual non-concessional super contribution, spread evenly across the year; a Person\'s own election overrides it. Paid from AFTER-TAX AU cash and arriving in the fund IN FULL — no 15% Div 295 tax and no deduction. Money already taxed at the member\'s marginal rate is not taxed again on the way in. UNCAPPED until design 95 phase 7 adds Div 292 and the transfer-balance-cap stop.',
      },
      // `superGrowthRate`, `auStockGrowthRate` and `auStockDividendRate` are RETIRED by
      // design 99 P2: super and AU stock earn their holdings' market returns (Market Rates).
      {
        // Design 90 §8.4. Default 1 matches the individual path (franking.js): no sourced
        // aggregate ASX franking level is on disk, and 0 reproduces the pre-§8.4 model.
        key: 'superFrankedPercent', label: 'Super Franked Percent',
        type: 'Number', group: 'AU Retirement', mc: false, opt: false,
        defaultValue: 1,
        description: 'Fraction of the dividends on super\'s Australian shares that are franked (1 = fully franked, 0 = no franking credits). The fund receives a credit of 30/70 of the franked dividend (ITAA97 s202-60(2)) and it is refundable (s67-25): it offsets the fund\'s 15% tax in accumulation, and is paid in full in pension phase. Only the AU equity part of super earns it; international shares carry no Australian credit. A security that states its own franked share uses that instead.',
      },
      {
        // Design 106 §4a — the AU household DEFAULT for franked dividends, overridable
        // per account. Defaults TRUE, unlike the US `dividendReinvest`, because that is
        // what the AU path has always done: before this there was no cash branch at all,
        // so every franked dividend was reinvested. Defaulting it to false to match the
        // US would silently re-route every existing AU scenario's dividend stream.
        key: 'auDividendReinvest', label: 'Reinvest AU Dividends (default)',
        type: 'Boolean', group: 'AU Retirement', mc: false, opt: true,
        defaultValue: true,
        description: 'Household DEFAULT for AU brokerage franked dividends: if true they are reinvested into the paying holdings, otherwise paid out as cash to the AU transaction account. The franking credit is assessable and the s207-20 offset applies either way — where the cash lands is not a tax fact. Any AU brokerage account can override this on its own record (design 106).',
      },
      {
        // Shared key with US_RETIREMENT (merge dedupes by key). Kept identical in
        // its Money metadata so the effective param is consistent regardless of
        // toolset merge order (design/10 §Phase 5, design/32). Household-base,
        // default USD; per-residency expense currency is a later phase.
        key: 'monthlyExpenses', label: 'Monthly Expenses',
        type: 'Money', group: 'Spending', mc: true, opt: true,
        defaultValue: 6_000,
        defaultCurrency: 'USD',
        currencyStateKeys: ['monthlyExpenses', 'expenses.essential', 'expenses.discretionary'],
        description: 'Monthly household expenses drawn from savings',
      },
      // Shared keys with US_RETIREMENT, which precedes this toolset, so its copy wins
      // in both buildFullParamSchema and the loader (first-wins, design 98 W2). Keep
      // label / description / flags identical to that copy; only `group` may differ.
      // In a cross-border plan `inflationRate` is the US rate (the AU one is
      // auInflationRate), so the old "AU Inflation Rate" label was wrong there.
      {
        key: 'inflationRate', label: 'Inflation Rate',
        // No defaultValue (design 141 §6): the compiler's defaults are last-wins, so a value here
        // would replace the US default in a cross-border plan, where this key is the US rate. An
        // AU-only plan reads the AU anchor when it is blank.
        type: 'Number', group: 'AU Retirement', mc: true, opt: false,
        description: 'The long-run annual inflation rate: where inflation settles, applied to expenses, wages and tax '
          + 'brackets. It is the US rate in a US or cross-border plan (the AU one is then AU Inflation Rate) and '
          + 'the AU rate in an AU-only plan. Today\'s inflation is a separate start value that decays toward it '
          + '(design 141 §6). Blank uses the sourced default: US 2.3%, AU 2.7% (the forecasters\' long-run figures).',
      },
      {
        key: 'inflationAdjust', label: 'Inflation-Adjust Expenses',
        type: 'Boolean', group: 'Spending', mc: false, opt: true,
        defaultValue: true,
        description: 'If true, monthly expenses grow with inflation each year',
      },
      {
        key: 'discretionarySharePct', label: 'Discretionary Share',
        type: 'Number', group: 'Spending', mc: false, opt: true,
        defaultValue: 0.30,
        description: 'Fraction of monthly expenses treated as discretionary (0.30 = 30%)',
      },
      {
        key: 'spendingStrategy', label: 'Spending Strategy',
        type: 'EnumMulti', group: 'Spending', mc: false, opt: true,
        options: ['FIXED', 'REGIME_AWARE', 'GUARDRAIL', 'EXPENSE_EVENTS', 'AGE_BANDED', 'EXPLICIT_BANDS', 'AMORTIZED', 'PERCENT_OF_WEALTH'],
        defaultValue: ['FIXED'],
        description: 'Active spending strategies; FIXED = inflation-adjusted scalar (default), REGIME_AWARE = cut discretionary under economic-stress regimes, GUARDRAIL = Guyton-Klinger withdrawal-rate bands, EXPENSE_EVENTS = dated one-off expenses in a chosen currency, optionally funded from a nominated account (design 86 G8/G9; supersedes HEALTHCARE, which is now the `healthcare` category), AGE_BANDED = age-driven real spending smile (go-go/slow-go/no-go), EXPLICIT_BANDS = absolute monthly amount per age band (design 38 §6.1), AMORTIZED = each year spend what runs the portfolio plus remaining Social Security to zero at the plan end, never below the essential slice, PERCENT_OF_WEALTH = each year spend a percentage (fixed, or VPW by age) of a chosen wealth measure (design 96)',
      },
      ...SPENDING_STRATEGY_REGISTRY.REGIME_AWARE.paramSchema(),
      ...SPENDING_STRATEGY_REGISTRY.GUARDRAIL.paramSchema(),
      ...SPENDING_STRATEGY_REGISTRY.EXPENSE_EVENTS.paramSchema(),
      ...SPENDING_STRATEGY_REGISTRY.AGE_BANDED.paramSchema(),
      ...SPENDING_STRATEGY_REGISTRY.EXPLICIT_BANDS.paramSchema(),
      ...SPENDING_STRATEGY_REGISTRY.AMORTIZED.paramSchema(),
      ...SPENDING_STRATEGY_REGISTRY.PERCENT_OF_WEALTH.paramSchema(),
      {
        key: 'mortalityEnabled', label: 'Mortality Enabled',
        type: 'Boolean', group: 'Mortality', mc: false, opt: false,
        defaultValue: true,
        description: 'If true, PERSON_DIED events are scheduled and processed; disable to run to simEnd regardless of lifespan',
      },
      {
        key: 'survivorEssentialMultiplier', label: 'Survivor Essential Multiplier',
        type: 'Number', group: 'Mortality', mc: false, opt: false,
        defaultValue: 0.85,
        description: 'Fraction of essential expenses retained after a spouse dies (default 0.85)',
      },
      {
        key: 'survivorDiscretionaryMultiplier', label: 'Survivor Discretionary Multiplier',
        type: 'Number', group: 'Mortality', mc: false, opt: false,
        defaultValue: 0.50,
        description: 'Fraction of discretionary expenses retained after a spouse dies (default 0.50)',
      },
      {
        key: 'lateLifeCareMonths', label: 'Late-Life Care Window (months)',
        type: 'Number', group: 'Mortality', mc: false, opt: false,
        defaultValue: 0,
        description: 'Number of months before death to apply the late-life care expense multiplier; 0 = disabled',
      },
      {
        key: 'lateLifeCareFactor', label: 'Late-Life Care Factor',
        type: 'Number', group: 'Mortality', mc: false, opt: false,
        defaultValue: 2.0,
        description: 'Multiplier applied to all monthly expenses during the late-life care window',
      },
    ];
  },

  state(context) {
    const p = context.parameters;
    // When US_RETIREMENT ran first it already set up shared state (MONTHLY_EXPENSES
    // was registered before AU_RETIREMENT.state() is called).  Don't override
    // the people/metrics/monthlyExpenses patches in that case —
    // US_AU_CROSS_BORDER will set the correct residency for cross-border scenarios.
    const sharedAlreadySetup = !!context.schedulesById['MONTHLY_EXPENSES'];
    context._auSharedDelegated = sharedAlreadySetup;

    const people = {};
    Object.assign(people, projectPeople(context.people, {
      spellsByPerson: context.spellsByPerson,
      residency: 'AU', defaultWageCurrency: 'AUD', defaultCitizen: 'AU',
    }));

    const patches = {
      inflationRates:          { AU: p.inflationRate ?? DEFAULT_INFLATION_ANCHOR.AU },
      inflationAccumulator:    { AU: 1.0, RESIDENCE: 1.0 },
      // design 95 §10 phase 9 — 1.0 until the run passes the last published
      // contribution-limit year, then compounds the same effective inflation rate.
      limitIndexAccumulator:   { AU: 1.0 },
      superWithdrawalBlocked:  false,
    };

    if (!sharedAlreadySetup) {
      const metrics               = {};
      const monthlyExpenses       = p.monthlyExpenses;
      const discretionarySharePct = p.discretionarySharePct ?? 0.30;
      patches.monthlyExpenses       = monthlyExpenses;
      patches.discretionarySharePct = discretionarySharePct;
      patches.expenses = {
        essential:     monthlyExpenses * (1 - discretionarySharePct),
        discretionary: monthlyExpenses * discretionarySharePct,
      };
      // No `metrics.<stateKey>` balance seed: retired with the copies (design 101 W-D10).
      patches.metrics = metrics;
      patches.people  = people;
      // The failure record OutOfFundsReducer and its chain write — seeded as the US
      // toolset does, so a solvent AU-only plan reads "not failed" rather than undefined.
      patches.outOfFundsDate    = null;
      patches.scenarioFailed    = false;
      const excusedFrom = failureExcusedFrom(p, context.endDate);   // #819, as the US toolset
      if (excusedFrom) patches.failureExcusedFrom = excusedFrom;
      patches.cumulativeDeficit = 0;
      patches.deficitMonths     = 0;
    }

    for (const account of context.accounts) {
      if (account.stateKey && patches[account.stateKey] === undefined) {
        patches[account.stateKey] = accountToStatePlain(account);
      }
    }

    return patches;
  },

  schedules(context) {
    const accounts     = context.accounts;
    const people       = context.people;
    const superAccts   = accounts.filter(a => a.role === ACCOUNT_ROLES.SUPER);
    const auStockAccts = accounts.filter(a => a.role === ACCOUNT_ROLES.AU_STOCK);
    const withSS       = people.filter(p => (p.socialSecurityMonthly ?? 0) > 0);
    // Design 127 — see the US toolset.
    const cadence      = earningsSchedule(context.parameters);

    const schedules = [];

    // Skip shared events if US_RETIREMENT already registered them.
    if (!context.schedulesById['MONTHLY_EXPENSES']) {
      schedules.push(
        EventBuilder.eventSeries()
          .name('Monthly Expenses').type('MONTHLY_EXPENSES')
          .interval('month-end').enabled(true).color('#F44336').build()
      );
    }
    // Design 95 §P0 — `PAYROLL` supersedes `MONTHLY_WAGES`. The US toolset attaches
    // the stage-INCOME handler for both countries, so this only ensures the event
    // exists when AU is the sole retirement toolset in play.
    if (!context.schedulesById['PAYROLL']) {
      schedules.push(
        EventBuilder.eventSeries()
          .name('Payroll').type('PAYROLL')
          .interval('month-end').enabled(true).color('#4CAF50').build()
      );
    }

    if (withSS.length > 0 && !context.schedulesById['MONTHLY_SS_INCOME']) {
      schedules.push(
        EventBuilder.eventSeries()
          .name('Monthly Social Security').type('MONTHLY_SS_INCOME')
          .interval('month-end').enabled(true).color('#3F51B5').build()
      );
    }

    if (superAccts.length > 0) {
      schedules.push(
        withEarningsCadence(EventBuilder.eventSeries()
          .name('Super Earnings').type('INTL_SUPER_EARNINGS'), cadence.growth)
          .startOffset(0).enabled(true).color('#9C27B0').build()
      );
    }
    // Design 119 phase 5 — an MSBS benefit's election and its monthly pension.
    if (superAccts.some(isMsbs)) {
      schedules.push(
        EventBuilder.eventSeries()
          .name('MSBS Pension').type('MSBS_PENSION')
          .interval('month-end').enabled(true).color('#7B1FA2').build()
      );
    }

    // Employer Super Guarantee. `order(1)`: after wages and expenses on the same
    // month-end, matching the US contribution stream so the two countries' payroll
    // contributions sit at the same point in a month.
    // Design 95 §7.1 phase 1 — household default OR any person's own SG election.
    if (superAccts.length > 0
        && hasPayrollContributions(people, context.parameters ?? {}, AU_CONTRIBUTION_FIELDS,
                                   context.spellsByPerson)) {
      if (!context.schedulesById['PAYROLL_CONTRIBUTIONS']) {
        schedules.push(
          EventBuilder.eventSeries()
            .name('Payroll Contributions').type('PAYROLL_CONTRIBUTIONS')
            .interval('month-end').order(1).enabled(true).color('#00897B').build()
        );
      }
    }

    if (auStockAccts.length > 0) {
      schedules.push(
        withEarningsCadence(EventBuilder.eventSeries()
          .name('AU Stock Earnings').type('INTL_AU_STOCK_EARNINGS'), cadence.growth)
          .startOffset(0).enabled(true).color('#66BB6A').build()
      );
      schedules.push(
        withEarningsCadence(EventBuilder.eventSeries()
          .name('AU Stock Dividend').type('INTL_AU_STOCK_DIVIDEND'), cadence.dividend)
          .startOffset(0).enabled(true).color('#FFA726').build()
      );
    }

    // Guardrail — RETIREMENT_DATE_REACHED (not delegated to US_RETIREMENT here).
    const p        = context.parameters;
    const strategies = p.spendingStrategy ?? ['FIXED'];
    if (strategies.includes('GUARDRAIL') && !context._auSharedDelegated) {
      const simStart = context.startDate;   // the plan start (not `simStart`: absent ⇒ wall clock)
      for (const person of people) {
        const workEnd = lastWorkDate(person, context.spellsByPerson);
        if (!workEnd) continue;
        const retDate = new Date(workEnd);
        if (retDate > simStart && !context.schedulesById['RETIREMENT_DATE_REACHED']) {
          schedules.push(new OneOffEvent({
            name:    `Retirement Date — ${person.name}`,
            type:    'RETIREMENT_DATE_REACHED',
            date:    retDate,
            data:    { personId: person.id },
            enabled: true,
            color:   '#FF9800',
          }));
        }
      }
    }

    // One-off expenses — EXPENSE_EVENT events (design 86 G8/G9). The
    // `_auSharedDelegated` guard is load-bearing: without it a cross-border scenario
    // schedules every event TWICE, once from each retirement toolset.
    if (strategies.includes('EXPENSE_EVENTS') && !context._auSharedDelegated) {
      for (const evt of p.expenseEvents ?? []) {
        if (!evt.date || !evt.amount) continue;
        schedules.push(buildExpenseEventSchedule(evt));
      }
    }

    // Mortality — PERSON_DIED one-off events (design/27).
    // Only schedule if not already registered by US_RETIREMENT in a cross-border scenario.
    const mortalityEnabled   = p.mortalityEnabled ?? true;
    const lateLifeCareMonths = p.lateLifeCareMonths ?? 0;
    const lateLifeCareFactor = p.lateLifeCareFactor ?? 2.0;

    if (mortalityEnabled && !context._auSharedDelegated) {
      const simEnd = context.endDate ?? null;   // `simEnd` is not a context field
      for (const person of people) {
        const lifeExpectancy = p.people?.[person.id]?.lifeExpectancy ?? person.lifeExpectancy;
        if (!person.birthDate || !lifeExpectancy) continue;
        const birth     = new Date(person.birthDate);
        const deathDate = new Date(Date.UTC(
          birth.getUTCFullYear() + Math.round(lifeExpectancy),
          birth.getUTCMonth(),
          birth.getUTCDate(),
        ));
        // Skip a person only when NOTHING of theirs lands inside the run: a late-life care
        // window can begin before the end even when the death falls after it.
        const firstEvent = new Date(deathDate);
        if (lateLifeCareMonths > 0) firstEvent.setUTCMonth(firstEvent.getUTCMonth() - lateLifeCareMonths);
        if (simEnd && firstEvent > simEnd) continue;
        schedules.push(new OneOffEvent({
          name:    `Death — ${person.name ?? person.id}`,
          type:    'PERSON_DIED',
          date:    deathDate,
          data:    { personId: person.id },
          enabled: true,
          color:   '#37474F',
        }));

        if (lateLifeCareMonths > 0) {
          const careBegin = new Date(deathDate);
          careBegin.setUTCMonth(careBegin.getUTCMonth() - lateLifeCareMonths);
          schedules.push(new OneOffEvent({
            name:    `Late-Life Care Begin — ${person.name ?? person.id}`,
            type:    'LATE_LIFE_CARE_BEGIN',
            date:    careBegin,
            data:    { personId: person.id, factor: lateLifeCareFactor, active: true },
            enabled: true,
            color:   '#BF360C',
          }));
          schedules.push(new OneOffEvent({
            name:    `Late-Life Care End — ${person.name ?? person.id}`,
            type:    'LATE_LIFE_CARE_END',
            date:    new Date(deathDate),
            data:    { personId: person.id, active: false },
            enabled: true,
            color:   '#BF360C',
          }));
        }
      }
    }

    return schedules;
  },

  handlers(context) {
    const p            = context.parameters;
    const accounts     = context.accounts;
    const people       = context.people;
    const sr           = context.stateRegistry;
    const superAccts   = accounts.filter(a => a.role === ACCOUNT_ROLES.SUPER);
    const auStockAccts = accounts.filter(a => a.role === ACCOUNT_ROLES.AU_STOCK);
    const auSavAccts   = accounts.filter(a => a.role === ACCOUNT_ROLES.AU_SAVINGS);
    const withSS       = people.filter(pe => (pe.socialSecurityMonthly ?? 0) > 0);

    const primaryId = auSavAccts[0]?.ownerId ?? (people[0]?.id ?? null);
    const handlers  = [];

    // Only register shared handlers if US_RETIREMENT did not already do so.
    if (!context._auSharedDelegated) {
      const expHandler = new MonthlyExpensesHandler({
        stateRegistry:    sr,
        monthlyExpenses:  p.monthlyExpenses,
        expensesCurrency: p.monthlyExpensesCurrency ?? 'RESIDENCE',
        // An AU-only household states its expenses in AUD. The handler's default base is
        // USD, re-based at the anchor rate; that was a silent 1:1 while an AU-only plan had
        // no anchor, but since the FX process can run here (design 120 §5.3) the anchor
        // exists and would multiply every month's spending by 1.55.
        baseCurrency:     'AUD',
        usRole:           ACCOUNT_ROLES.US_SAVINGS, usOwnerId: null,
        auRole:           ACCOUNT_ROLES.AU_SAVINGS,  auOwnerId: primaryId,
        // Design 144 phase 4 — the dependents' care costs, paid as essential spending.
        dependentCare:    dependentCareRows(context.dependents),
      });
      expHandler.handledEvents.push(context.schedulesById['MONTHLY_EXPENSES']);
      handlers.push(expHandler);

      // Payroll, stage INCOME (design 95 §P0). Attached here for an AU-only
      // household — a cross-border scenario has US_RETIREMENT do it, which is what
      // the `_auSharedDelegated` guard around this block is for.
      const wagesHandler = new PayrollHandler({
        stateRegistry: sr, stage: PAYROLL_STAGE.INCOME,
        // Design 95 §9.1 phase 6b — salary sacrifice is the ONE stream that spans
        // both stages: it reduces the wage here and lands in the fund at
        // CONTRIBUTIONS. So the income-stage instance needs the rate too, or the
        // member is paid in full AND the sacrifice arrives in super — the money
        // counted twice, with the assessable income never reduced.
        // Design 95 §9.1 — the FULL AU election set, not just the sacrifice rate.
        // Sacrifice is rationed against the Div 291 cap ALONGSIDE the SG and the
        // personal deductible contribution, so an instance that knows only the
        // sacrifice rate rations it against an empty pool and arrives at a different
        // figure from the one the contributions stage will actually credit. The wage
        // was then reduced by one number and the fund credited with another, and the
        // difference simply vanished. Both stages must ration from the same inputs.
        superGuaranteePct:              p.superGuaranteePct                   ?? 0,
        superAnnualCap:                 p.superGuaranteeAnnualCap             ?? null,
        salarySacrificePct:             p.superSalarySacrificePct             ?? 0,
        personalDeductibleContribution: p.superPersonalDeductibleContribution ?? 0,
        nonConcessionalContribution:    p.superNonConcessionalContribution    ?? 0,
      });
      wagesHandler.handledEvents.push(context.schedulesById['PAYROLL']);
      handlers.push(wagesHandler);

      handlers.push(new OutOfFundsHandler());
    }

    // Employer Super Guarantee — wired off the schedule, so it is absent unless the
    // rate is set. Not inside the `_auSharedDelegated` guard above: the SG stream is
    // AU-owned and has no US counterpart to have already registered it.
    // Design 95 §P0: a SECOND PayrollHandler instance on the SAME event as the US
    // stream, carrying only the AU election. Each instance computes the whole
    // pipeline and emits only its own non-zero slice — the AU instance's 401(k)
    // params are zero so it contributes nothing there, and vice versa. That keeps
    // each country's parameters owned by its own toolset, exactly as the two
    // separate events did, without either toolset knowing the other's params.
    const sgEvent = context.schedulesById['PAYROLL_CONTRIBUTIONS'];
    if (sgEvent && hasPayrollContributions(people, p, AU_CONTRIBUTION_FIELDS, context.spellsByPerson)) {
      const sgHandler = new PayrollHandler({
        stateRegistry:     sr,
        stage:             PAYROLL_STAGE.CONTRIBUTIONS,
        superGuaranteePct: p.superGuaranteePct        ?? 0,
        superAnnualCap:    p.superGuaranteeAnnualCap  ?? null,
        // Design 95 §9.1 phase 6b — the member's three streams as household
        // defaults, each overridable per Person. Phase 3's lesson applies here in
        // full: a field that reaches Person and the projection but has no
        // paramSchema entry is silently dropped, and the golden stays green.
        salarySacrificePct:              p.superSalarySacrificePct             ?? 0,
        personalDeductibleContribution:  p.superPersonalDeductibleContribution ?? 0,
        nonConcessionalContribution:     p.superNonConcessionalContribution    ?? 0,
      });
      sgHandler.handledEvents.push(sgEvent);
      handlers.push(sgHandler);
    }

    // Social Security / AU Age Pension
    if (withSS.length > 0 && !context._auSharedDelegated) {
      const ssHandler = new MonthlySocialSecurityHandler({ stateRegistry: sr });
      ssHandler.handledEvents.push(context.schedulesById['MONTHLY_SS_INCOME']);
      handlers.push(ssHandler);
    }

    // Super account mechanics
    if (superAccts.length > 0) handlers.push(
      new SuperContributionHandler(),
      new SuperWithdrawalContributionsHandler(),
      new SuperWithdrawalEarningsHandler(),
      new SuperEarningsDirectHandler(),
    );

    // Super Earnings (one handler per SUPER account)
    const superEvent = context.schedulesById['INTL_SUPER_EARNINGS'];
    if (superEvent) {
      for (const acct of superAccts) {
        const h = new SuperEarningsHandler({
          stateRegistry: sr,
          role:          ACCOUNT_ROLES.SUPER,
          ownerId:       acct.ownerId,
          stateKey:      acct.stateKey,
          // Design 99 P2 — the fund's holdings earn their markets' total return. This is
          // only the last resort, for a config without ECONOMIC_REGIMES' rate maps.
          defaultRate:   marketReturnFor(p, SuperEarningsHandler.rateKey).total,
          frankedPercent: p.superFrankedPercent ?? 1,
          defaultYield:   marketReturnFor(p, SuperEarningsHandler.rateKey).yield,
        });
        h.handledEvents.push(superEvent);
        handlers.push(h);
        // A preserved MSBS benefit's funded employer part (design 119 §6.4).
        if (isMsbs(acct)) {
          const f = new MsbsFundedEarningsHandler({ stateKey: acct.stateKey });
          f.handledEvents.push(superEvent);
          handlers.push(f);
          const pensionEvent = context.schedulesById['MSBS_PENSION'];
          if (pensionEvent) {
            const ph = new MsbsPensionHandler({ stateKey: acct.stateKey });
            ph.handledEvents.push(pensionEvent);
            handlers.push(ph);
          }
        }
      }
    }

    // AU Stock Earnings + Dividends
    const stockEvent = context.schedulesById['INTL_AU_STOCK_EARNINGS'];
    const divEvent   = context.schedulesById['INTL_AU_STOCK_DIVIDEND'];
    if (stockEvent) {
      for (const acct of auStockAccts) {
        const earningsH = new IntlAuStockEarningsHandler({
          stateRegistry: sr,
          role:          ACCOUNT_ROLES.AU_STOCK,
          ownerId:       acct.ownerId,
          // Pin the account: one handler is wired PER ACCOUNT, so without this every
          // handler resolves role+owner to the same first au-stock account — the one
          // that then earns twice while an inherited brokerage earns nothing.
          stateKey:      acct.stateKey,
          // Design 99 P2 — last resort only (no ECONOMIC_REGIMES rate maps in state).
          growthRate:    marketReturnFor(p, IntlAuStockEarningsHandler.rateKey).total,
          dividendYield: marketReturnFor(p, IntlAuStockEarningsHandler.rateKey).yield,
        });
        earningsH.handledEvents.push(stockEvent);
        handlers.push(earningsH);

        const divH = new IntlAuStockDividendHandler({
          stateRegistry: sr,
          role:          ACCOUNT_ROLES.AU_STOCK,
          ownerId:       acct.ownerId,
          stateKey:      acct.stateKey,
          // Design 99 P2 — the yield is each holding's market's (baseDividendYield);
          // this is only its last resort, matching the earnings handler's.
          dividendRate:  marketReturnFor(p, IntlAuStockDividendHandler.rateKey).yield,
          // Design 106 §4a — the household DEFAULT; the per-account election overrides
          // it at call time, read from state (see the US sibling for why not here).
          reinvest:      p.auDividendReinvest ?? true,
        });
        divH.handledEvents.push(divEvent);
        handlers.push(divH);
      }
    }

    // Money-market yield on CASH sleeves of AU equity-served accounts (design 60).
    // Shares the CASH_SLEEVE_INTEREST monthly event scheduled by US_RETIREMENT.
    // au-stock cash interest is AU ordinary income; super cash interest is
    // tax-deferred (super environment). Rate reuses the AU savings rate from
    // effectiveInterestRates, compounded monthly by reinvesting into the sleeve.
    const cashInterestEvent = context.schedulesById['CASH_SLEEVE_INTEREST'];
    if (cashInterestEvent) {
      const auCashSleeveAccounts = [
        ...auStockAccts.map(a => ({ acct: a, role: ACCOUNT_ROLES.AU_STOCK, taxMode: 'au' })),
        ...superAccts.map(a   => ({ acct: a, role: ACCOUNT_ROLES.SUPER,    taxMode: 'deferred' })),
      ];
      for (const { acct, role, taxMode } of auCashSleeveAccounts) {
        const h = new CashSleeveInterestHandler({
          stateRegistry: sr, role,
          ownerId: acct.ownerId, stateKey: acct.stateKey,
          // Design 99 P3b — the country's savings rate (a Prime spread, if any, is read
          // from state first).
          interestRate: p.auSavingsInterestRate,
          rateKey: RATE_KEYS.SAVINGS_AU,
          taxMode,
        });
        h.handledEvents.push(cashInterestEvent);
        handlers.push(h);
      }
    }

    // Coupon interest on BOND sleeves of AU equity-served accounts (super/au-stock).
    // Shares the semi-annual BOND_SLEEVE_COUPON event scheduled by US_RETIREMENT
    // (design 66 §G10a — the event carries `firingsPerYear`). These
    // accounts run off the equity-growth earnings handler (no BOND return), and had
    // no coupon stream, so a BOND sleeve here (design-61 allocation lever) earned
    // nothing. A super coupon is the FUND's income, taxed in the fund (design 105 §8);
    // an au-stock coupon is AU ordinary income. Fallback rate is the AU fixed-income rate.
    const bondCouponEvent = context.schedulesById['BOND_SLEEVE_COUPON'];
    if (bondCouponEvent) {
      const auBondSleeveAccounts = [
        ...auStockAccts.map(a => ({ acct: a, role: ACCOUNT_ROLES.AU_STOCK, taxMode: 'au' })),
        ...superAccts.map(a   => ({ acct: a, role: ACCOUNT_ROLES.SUPER,    taxMode: 'super' })),
      ];
      for (const { acct, role, taxMode } of auBondSleeveAccounts) {
        const h = new BondSleeveCouponHandler({
          stateRegistry: sr, role,
          ownerId: acct.ownerId, stateKey: acct.stateKey,
          // Design 99 P3b — a bond lot's own coupon wins; otherwise the AU fixed-income rate.
          couponRate: p.auFixedIncomeInterestRate,
          rateKey: RATE_KEYS.FIXED_INCOME_AU,
          taxMode,
        });
        h.handledEvents.push(bondCouponEvent);
        handlers.push(h);
      }
    }

    // Non-cash bond accretion — zero-coupon/OID + TIPS inflation indexation
    // (design 66 §G5/§G6) — on AU equity-served accounts. au-stock accretion is AU
    // ordinary income ('au'); super's is the fund's income, taxed in the fund ('super',
    // design 105 §8). TIPS index to AU CPI (country 'AU').
    // Shares the annual BOND_ACCRETION event scheduled by US_RETIREMENT; the apply
    // reducer is registered there too (taxMode-branching). No-ops without an
    // accreting bond.
    const bondAccretionEvent = context.schedulesById['BOND_ACCRETION'];
    if (bondAccretionEvent) {
      const auAccretionAccounts = [
        ...auStockAccts.map(a => ({ acct: a, role: ACCOUNT_ROLES.AU_STOCK, taxMode: 'au' })),
        ...superAccts.map(a   => ({ acct: a, role: ACCOUNT_ROLES.SUPER,    taxMode: 'super' })),
      ];
      for (const { acct, role, taxMode } of auAccretionAccounts) {
        const h = new BondAccretionHandler({
          stateRegistry: sr, role,
          ownerId: acct.ownerId, stateKey: acct.stateKey,
          country: 'AU', taxMode,
        });
        h.handledEvents.push(bondAccretionEvent);
        handlers.push(h);
      }
    }

    // Guardrail + Healthcare handlers (only if not delegated to US_RETIREMENT).
    if (!context._auSharedDelegated) {
      const strategiesH = p.spendingStrategy ?? ['FIXED'];
      if (strategiesH.includes('GUARDRAIL')) {
        const retDateEvents = Object.values(context.schedulesById).filter(e => e?.type === 'RETIREMENT_DATE_REACHED');
        if (retDateEvents.length > 0) {
          const retH = new RetirementDateHandler({
            baseCurrency: p.guardrailBaseCurrency ?? 'AUD',
            expensesCurrency: p.monthlyExpensesCurrency ?? 'RESIDENCE',
          });
          for (const evt of retDateEvents) retH.handledEvents.push(evt);
          handlers.push(retH);
        }
      }
      if (strategiesH.includes('EXPENSE_EVENTS')) {
        const expEvents = Object.values(context.schedulesById).filter(e => e?.type === 'EXPENSE_EVENT');
        if (expEvents.length > 0) {
          const expH = new ExpenseEventHandler({
            stateRegistry: sr,
            expensesCurrency: p.monthlyExpensesCurrency ?? 'RESIDENCE',
            usRole: ACCOUNT_ROLES.US_SAVINGS, usOwnerId: null,
            auRole: ACCOUNT_ROLES.AU_SAVINGS,  auOwnerId: primaryId,
          });
          for (const evt of expEvents) expH.handledEvents.push(evt);
          handlers.push(expH);
        }
      }

      // Mortality handler — only if not already registered by US_RETIREMENT.
      const mortalityEnabledH = p.mortalityEnabled ?? true;
      if (mortalityEnabledH) {
        const deathEvents = Object.values(context.schedulesById).filter(e => e?.type === 'PERSON_DIED');
        if (deathEvents.length > 0) {
          const mortalityH = new MortalityHandler({
            survivorEssentialMultiplier:     p.survivorEssentialMultiplier     ?? 0.85,
            survivorDiscretionaryMultiplier: p.survivorDiscretionaryMultiplier ?? 0.50,
          });
          for (const evt of deathEvents) mortalityH.handledEvents.push(evt);
          handlers.push(mortalityH);
        }

        // Late-life care handler (design/27 Increment 2).
        const llcBeginEvents = Object.values(context.schedulesById).filter(e => e?.type === 'LATE_LIFE_CARE_BEGIN');
        const llcEndEvents   = Object.values(context.schedulesById).filter(e => e?.type === 'LATE_LIFE_CARE_END');
        if (llcBeginEvents.length > 0 || llcEndEvents.length > 0) {
          const llcH = new LateLifeCareHandler();
          for (const evt of [...llcBeginEvents, ...llcEndEvents]) llcH.handledEvents.push(evt);
          handlers.push(llcH);
        }
      }
    }

    return handlers;
  },

  reducers(context) {
    const p          = context.parameters;
    const accountSvc = context.accountService;
    const sr         = context.stateRegistry;
    const reducers   = [];

    // Skip reducers already registered by US_RETIREMENT.
    if (!context._auSharedDelegated) {
      reducers.push(new ExpenseDebitReducer({ accountService: accountSvc, stateRegistry: sr }));
      reducers.push(new ReplenishSavingsReducer({ accountService: accountSvc, stateRegistry: sr }));
      reducers.push(new SetOutOfFundsDateReducer());
      reducers.push(new AccumulateDeficitReducer());
      reducers.push(new AccumulateTaxesPaidReducer());
      reducers.push(new AccumulateConsumptionReducer());
      reducers.push(new AccumulateConsumptionUtilityReducer({ gamma: p.crraGamma ?? 1.5 }));
      reducers.push(new OutOfFundsReducer());

      if (p.inflationAdjust) {
        reducers.push(new InflationAdjustReducer());
      }

      reducers.push(new SpendingStrategyApplyReducer());

      const strategies = p.spendingStrategy ?? ['FIXED'];
      for (const stratKey of strategies) {
        if (stratKey !== 'FIXED' && SPENDING_STRATEGY_REGISTRY[stratKey]) {
          reducers.push(...SPENDING_STRATEGY_REGISTRY[stratKey].reducers(context));
        }
      }
    }

    // Super account mechanics
    const superAccts = context.accounts.filter(a => a.role === ACCOUNT_ROLES.SUPER);
    if (superAccts.length > 0) reducers.push(
      new SuperContributionApplyReducer({ accountService: accountSvc, stateRegistry: sr }),
      new SuperSacrificeApplyReducer({ accountService: accountSvc, stateRegistry: sr }),
      new SuperNonConcessionalApplyReducer({ accountService: accountSvc, stateRegistry: sr }),
      new AuSuperCapsAccumulateReducer(),
      new SuperWithdrawalContribApplyReducer({ accountService: accountSvc, stateRegistry: sr }),
      new SuperWithdrawalEarningsApplyReducer({ accountService: accountSvc, stateRegistry: sr }),
      new SuperEarningsApplyReducer({ accountService: accountSvc, stateRegistry: sr }),
      new SuperCapitalGainApplyReducer(),
    );
    if (superAccts.some(isMsbs)) reducers.push(
      new MsbsFundedEarningsApplyReducer(),
      new MsbsUnfundedIndexReducer(),
      new MsbsElectionApplyReducer({ accountService: accountSvc, stateRegistry: sr }),
      new MsbsPensionApplyReducer({ accountService: accountSvc, stateRegistry: sr }),
      new MsbsPensionRevertReducer(),
    );

    // Social Security entitlement stamp (design 118 D7), under the same guard as the
    // handler that emits it: in a cross-border plan US_RETIREMENT registers both.
    if (!context._auSharedDelegated && context.people.some(pe => (pe.socialSecurityMonthly ?? 0) > 0)) {
      reducers.push(new SsEntitlementApplyReducer());
    }

    // Mortality reducers (only if not already registered by US_RETIREMENT).
    if (!context._auSharedDelegated) {
      const mortalityEnabledR = p.mortalityEnabled ?? true;
      if (mortalityEnabledR) {
        reducers.push(new PersonDiedApplyReducer());
        reducers.push(new SocialSecuritySurvivorApplyReducer());
        reducers.push(new AccountRetitleApplyReducer());
        reducers.push(new SuperDeathBenefitApplyReducer());
        reducers.push(new ScenarioCompleteReducer());
        if ((p.lateLifeCareMonths ?? 0) > 0) {
          reducers.push(new LateLifeCareApplyReducer());
        }
      }
    }

    return reducers;
  },
};


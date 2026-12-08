/*
 * Copyright (c) 2026 Terry Packer.
 *
 * Licensed under the Apache License, Version 2.0 (the "License");
 * you may not use this file except in compliance with the License.
 * You may obtain a copy of the License at
 *
 *     http://www.apache.org/licenses/LICENSE-2.0
 */

import { DEFAULT_INFLATION_ANCHOR } from '../finance/economic-regimes/market-returns.js';
import { BaseScenario }        from './base-scenario.js';
import { ScenarioSerializer }  from './scenario-serializer.js';
import { ServiceRegistry }     from '../services/service-registry.js';
import { AUD }                 from '../finance/assets/account.js';
import { ACCOUNT_ROLES }       from '../finance/state/account-roles.js';
import { Holding }             from '../finance/holdings/holding.js';
import { ALLOCATION }          from '../finance/holdings/allocation.js';
import { RATE_KEYS }           from '../finance/economic-regimes/rate-keys.js';
import { AU_BANKING }          from './toolsets/au-banking-toolset.js';
import { AU_TAX }              from './toolsets/au-tax-toolset.js';
import { AU_BROKERAGE }        from './toolsets/au-brokerage-toolset.js';
import { AU_INCOME }           from './toolsets/au-income-toolset.js';
import { AU_RETIREMENT }       from './toolsets/au-retirement-toolset.js';
import { AU_REAL_PROPERTY }    from './toolsets/au-real-property-toolset.js';
import { US_COLLECTIBLES }     from './toolsets/us-collectibles-toolset.js';
import { US_BROKERAGE }        from './toolsets/us-brokerage-toolset.js';
import { INHERITANCE }         from './toolsets/inheritance-toolset.js';
import { ECONOMIC_REGIMES }    from './toolsets/economic-regimes-toolset.js';
import { toolsetParamKeys, forwardToolsetOverrides } from './toolset-param-forwarding.js';
import { yearToIsoDate, loanTermDateFromYear } from './year-date-migration.js';

/**
 * AuSingleHomeownerScenario — the Australian sibling of UsSingleHomeownerScenario.
 *
 * Same person, same age, same salary, same house, same twenty working years — on
 * the other side of the world. Holding the shape fixed is the point: it makes the
 * two scenarios a comparison of the two tax systems rather than of two different
 * people, and it is why the numbers below mirror the US ones asset for asset.
 *
 * ─── every figure here is AUD ────────────────────────────────────────────────
 *
 * The salary, the house, the balances and the expenses are all Australian dollars,
 * not the US scenario's numbers converted. A \$120,000 Australian salary is a
 * different (lower) real income than a \$120,000 American one, which is the honest
 * reading of "an Australian earning 120k".
 *
 * ─── what it reaches that the US scenario cannot ─────────────────────────────
 *
 * The Superannuation Guarantee and the fund's Div 295 contributions tax; a
 * VARIABLE-rate mortgage tracking the RBA cash rate rather than a fixed coupon;
 * AU resident dividends and the AU CGT discount; and — the reason the car sells —
 * an AU-resident disposal of a true (non-gold) collectible, which is the branch
 * design 57 Part 2 Q3 describes and nothing else in the suite runs.
 *
 * ─── the Age Pension is NOT modelled ─────────────────────────────────────────
 *
 * `socialSecurityMonthly` is 0 deliberately. The handler behind it credits a US
 * Social Security benefit; the Age Pension is means-tested against both income and
 * assets and is a different instrument entirely. Modelling it as an unconditional
 * monthly credit would overstate this household's retirement income, so the
 * scenario states zero and leaves the gap visible rather than filling it wrongly.
 */

export const AU_SINGLE_HOMEOWNER_DEFAULTS = {
  // ── The person ─────────────────────────────────────────────────────────────
  primaryBirthDate:      new Date(Date.UTC(1981, 6, 1)),
  primaryRetirementDate: new Date(Date.UTC(2046, 6, 1)),
  // AUD 120,000/yr, earned in Australia. `workCountry` states the source rather
  // than letting it be inferred from residency (design 73 Gap 1).
  primaryMonthlyWage:    10_000,

  // ── Cash ───────────────────────────────────────────────────────────────────
  // Checking is the flagged transaction account, savings the interest-bearing
  // reserve — the same two-pool arrangement as the US scenario.
  checkingBalance:        15_000,
  checkingMinBalance:      5_000,
  savingsBalance:         45_000,
  savingsMinBalance:      10_000,
  auSavingsInterestRate:   0.045,
  // The RBA cash rate the variable mortgage and the savings account both track.
  auPrimeRate:             0.0365,

  // ── Investments ────────────────────────────────────────────────────────────
  // One super fund instead of the US scenario's three wrappers, which is the whole
  // structural difference between the two retirement systems in this model.
  brokerageBalance:      150_000,
  brokerageBasis:        110_000,
  // How the brokerage is invested: two Vanguard ETFs, VAS and VGS. This share goes to VGS
  // and the rest to VAS; basis splits in the same ratio.
  brokerageOverseasWeight:    0.50,
  superBalance:          320_000,
  superBasis:            320_000,
  // How the fund is invested (design 94): two REST indexed options rather than one
  // synthetic AU-equity lot. This share goes to REST OS Index and the rest to REST AU
  // Index; basis splits in the same ratio.
  superOverseasIndexWeight:   0.50,

  // ── Two jobs, two funds (design 119 §6.3) ──────────────────────────────────
  // The salary above is earned in two spells at the same pay: the current employer
  // until mid-2036, then a new one until the retirement date. Each pays SG into its own
  // fund — the second into a fund opened for it — so the plan exercises a job naming
  // its super account.
  jobChangeDate:          '2036-07-01',
  secondFundBalance:            0,

  // ── MSBS, preserved (design 119 §6.4) ──────────────────────────────────────
  // Fourteen years in the ADF (other ranks), left 30 Jun 2014 with a preserved benefit.
  // Figures as a CSC statement shows them; the draw date is the 60th birthday.
  msbsMemberBenefit:           60_000,
  msbsFundedEmployerBenefit:   25_000,
  msbsUnfundedEmployerBenefit: 140_000,
  msbsServiceEndDate:          '2014-06-30',
  msbsDrawStartDate:           '2041-07-01',

  // ── Superannuation Guarantee ───────────────────────────────────────────────
  // Employer-paid, on top of the quoted salary. A scenario assumption, NOT a
  // transcription of the legislated SG schedule — this model carries no rate table
  // and the percentage steps by financial year in real life.
  superGuaranteePct:       0.12,
  superGuaranteeAnnualCap: 30_000,

  // ── The member's own streams (design 95 §9.1, phase 6b) ────────────────────
  // All three default to zero, so a scenario that does not opt in behaves exactly
  // as it did before they existed. UNCAPPED until phase 7 brings Div 291/292.
  superSalarySacrificePct:             0,
  superPersonalDeductibleContribution: 0,
  superNonConcessionalContribution:    0,

  // ── The house ──────────────────────────────────────────────────────────────
  // VARIABLE rate, which is the Australian norm and the difference the user asked
  // for: `mortgagePrimeSpread` makes the loan track RBA cash + spread, so a Prime
  // sweep or an economic-regime shock moves the repayment. The effective rate starts at
  // today's cash rate + spread (4.85 + 2 = 6.85%) and moves toward auPrimeRate + spread
  // (5.65%) as the cash rate does (design 141 §5).
  houseValue:            500_000,
  houseCostBasis:        380_000,
  houseAppreciationRate:   0.035,
  mortgageBalance:       320_000,
  mortgagePrimeSpread:     0.0200,
  monthlyMortgage:        2_360.44,
  // The day the engine always ended a 2046 term on (1 Jul for an AU loan; design 117).
  mortgageMaturityDate:    '2046-07-01',

  // ── Collectible ────────────────────────────────────────────────────────────
  // A classic car, and it SELLS inside the run — the disposal is the point. Not
  // gold, so no cost-base indexation on the AU side (design 57 Part 2, Q3).
  carValue:               75_000,
  carCostBasis:           45_000,
  carAppreciationRate:      0.04,
  carSaleDate:              '2040-01-15',

  // ── Inheritance ────────────────────────────────────────────────────────────
  inheritanceDate:        '2036-01-15',
  inheritedPropertyValue: 250_000,
  inheritedPropertyBasis:  90_000,
  inheritedBrokerageValue: 150_000,
  inheritedBrokerageBasis:  70_000,

  // ── Spending and rates ─────────────────────────────────────────────────────
  // AUD 7,000/month of living costs, separate from the mortgage.
  monthlyExpenses:         7_000,
  auInflationRate:         DEFAULT_INFLATION_ANCHOR.AU,
};

/**
 * The instruments the super fund holds (design 94) — two of REST's indexed investment
 * options. Identity and the market each tracks only: beta, idiosyncratic vol and
 * dividend yield are left SILENT, so each option does exactly what its market does and
 * the scenario claims nothing about an option's fees, franking or tracking that it has
 * no source for.
 */
export const AU_SINGLE_HOMEOWNER_SECURITIES = Object.freeze([
  // REST Overseas Shares – Indexed tracks MSCI World ex-Australia ex-Tobacco "(unhedged in
  // AUD)" (Rest Investment Guide, 31 Aug 2026, p.17): hedge ratio 0, stated (design 120 §3.1).
  Object.freeze({ id: 'sec-rest-os-index', symbol: 'REST OS Index',
                  name: 'REST Overseas Shares – Indexed',
                  rateKey: RATE_KEYS.EQUITY_INTL_EX_AU, hedgeRatio: 0 }),
  Object.freeze({ id: 'sec-rest-au-index', symbol: 'REST AU Index',
                  name: 'REST Australian Shares – Indexed',
                  rateKey: RATE_KEYS.EQUITY_AU }),
  // The brokerage's ETFs, all AU-domiciled. Same rule as the REST options: identity and
  // market only. VGS is UNHEDGED, which is what EQUITY_INTL_EX_AU prices on its own — its
  // total is sourced on an unhedged AUD basis (docs/market-returns/SOURCES.md). It states
  // hedge ratio 0, so once the FX process is on its currency risk is modelled apart
  // (design 120). Its distribution is foreign income and is paid unfranked; VAS's is franked.
  Object.freeze({ id: 'sec-vas', symbol: 'VAS',
                  name: 'Vanguard Australian Shares Index ETF',
                  rateKey: RATE_KEYS.EQUITY_AU }),
  Object.freeze({ id: 'sec-vgs', symbol: 'VGS',
                  name: 'Vanguard MSCI Index International Shares ETF',
                  rateKey: RATE_KEYS.EQUITY_INTL_EX_AU, hedgeRatio: 0 }),
  // VGS's hedged twin, held by nothing: here so a VGS lot can be switched to it. Fully
  // hedged, and on the TOFA hedging election since 1 July 2024 (Vanguard's notice to
  // holders, 28 Jun 2024), so its hedge result stays in the price (design 120 §3.7).
  Object.freeze({ id: 'sec-vgad', symbol: 'VGAD',
                  name: 'Vanguard MSCI Index International Shares (Hedged) ETF',
                  rateKey: RATE_KEYS.EQUITY_INTL_EX_AU, hedgeRatio: 1, hedgeTaxTreatment: 'ALIGNED' }),
]);

/**
 * Scenario-level params — identity and the rates no single record owns. Balances,
 * the house, the car and the bequest are generated per-record by
 * `ScenarioParamGenerator` (design 55); listing them again here would create the
 * edit duality design 32 closed.
 */
// The salary and the retirement date are the two jobs' wage and last end date now, swept
// as their generated `job.<id>.*` levers (design 116): a person-level wage would be read by
// nothing once the person has jobs.
export const AU_SINGLE_HOMEOWNER_PARAM_SCHEMA = [];

export class AuSingleHomeownerScenario extends BaseScenario {
  static scenarioId()   { return 'au-single-homeowner'; }
  static scenarioName() { return 'AU Single Homeowner'; }

  static instantiate(params, simStart, simEnd) {
    return new AuSingleHomeownerScenario({
      context: ServiceRegistry.getInstance().simulationContext,
      params,
      simStart,
      simEnd,
    });
  }

  static getParamSchema() { return AU_SINGLE_HOMEOWNER_PARAM_SCHEMA; }

  /**
   * There is no AU_COLLECTIBLES toolset — `US_COLLECTIBLES` owns the Collectible
   * asset type for both countries, and it declares `US_TAX` as a dependency.
   * `INHERITANCE` pulls `US_TAX` and `US_INCOME` in as well. So a scenario with
   * nothing American in it still compiles the US tax machinery, which is why US
   * period advances appear in its journal.
   *
   * It does NOT lodge a US return: `US_TAX.state()` stamps `usPersonHousehold`
   * false here (no US citizen, no US resident) and `UsTaxSettleHandler` skips the
   * settle. That gate was added FOR this scenario — without it the US module taxed
   * this Australian's Australian salary, because every AU income classifier books
   * into `usOrdinaryIncomeYTD` on the assumption that the model's earners are US
   * citizens. The result was an unfundable US tax bill and OUT_OF_FUNDS from the
   * first year, in a plan that ends with \$8M.
   */
  static getToolsets() {
    return [
      'AU_BANKING', 'AU_TAX', 'AU_BROKERAGE', 'AU_INCOME', 'AU_RETIREMENT',
      'AU_REAL_PROPERTY', 'US_COLLECTIBLES',
      // US_BROKERAGE is here for its ACTION MANIFEST alone, and is otherwise inert:
      // with no US_STOCK or FIXED_INCOME account it contributes no state, no
      // schedules, no handlers. It is needed because the shared drawdown path in
      // AccountService emits `STOCK_WITHDRAWAL_TAX` for an AU-domiciled brokerage
      // too — the US-named action is what the AU tax module registers a consumer
      // for — and that type's payload fields are declared in this toolset. Without
      // it every one of this scenario's brokerage disposals reaches the journal
      // through the fallback extractor, which is a reporting hole, not a tax error.
      'US_BROKERAGE',
      'INHERITANCE', 'ECONOMIC_REGIMES',
    ];
  }

  /** getToolsets() as objects, same order — a test pins the two together. */
  static _paramToolsets() {
    return [
      AU_BANKING, AU_TAX, AU_BROKERAGE, AU_INCOME, AU_RETIREMENT,
      AU_REAL_PROPERTY, US_COLLECTIBLES, US_BROKERAGE,
      INHERITANCE, ECONOMIC_REGIMES,
    ];
  }

  /** Toolset-contributed param keys buildDefaultConfig() forwards. Memoized. */
  static _toolsetParamKeys() {
    return (AuSingleHomeownerScenario.__toolsetParamKeys ??= toolsetParamKeys(
      AuSingleHomeownerScenario._paramToolsets(), AU_SINGLE_HOMEOWNER_PARAM_SCHEMA));
  }

  static buildDefaultConfig(params = {}, simStart, simEnd) {
    const p = { ...AU_SINGLE_HOMEOWNER_DEFAULTS, ...params };
    const toDate = v => (v instanceof Date ? v : new Date(v));
    const isoDate = d => ScenarioSerializer.toDateStr(toDate(d));

    const parameters = {
      // AU_BANKING / ECONOMIC_REGIMES
      auSavingsInterestRate:   p.auSavingsInterestRate,
      auPrimeRate:             p.auPrimeRate,
      // AU_RETIREMENT. `inflationRate` is the AU toolset's own key for AU CPI —
      // it is not the US one; the two toolsets each name their own country's rate
      // `inflationRate` and never both appear without the cross-border toolset.
      inflationRate:           p.auInflationRate,
      auInflationRate:         p.auInflationRate,
      inflationAdjust:         true,
      monthlyExpenses:         p.monthlyExpenses,
      // Superannuation Guarantee
      superGuaranteePct:       p.superGuaranteePct,
      superGuaranteeAnnualCap: p.superGuaranteeAnnualCap,
      // The member's own three streams. Listed EXPLICITLY, not spread: a param that
      // reaches Person and the projection but never the compiled cfg is silently
      // inert, and phase 3 lost a whole golden's worth of clamps to exactly that.
      superSalarySacrificePct:             p.superSalarySacrificePct,
      superPersonalDeductibleContribution: p.superPersonalDeductibleContribution,
      superNonConcessionalContribution:    p.superNonConcessionalContribution,
      // Everyone here is Australian; nothing starts on the US side.
      startingResidency:       'AU',
      people: {
        primary: {
          name: 'Primary', residency: 'AU', sex: 'M',
          lifeExpectancy: 90,
        },
      },
    };
    // Market totals/yields, shocks, … — toolset keys the block above doesn't name.
    forwardToolsetOverrides(params, parameters, AuSingleHomeownerScenario._toolsetParamKeys());

    return {
      toolsets: AuSingleHomeownerScenario.getToolsets(),
      simStart: ScenarioSerializer.toDateStr(simStart ?? new Date(Date.UTC(2026, 0, 1))),
      simEnd:   ScenarioSerializer.toDateStr(simEnd   ?? new Date(Date.UTC(2066, 0, 1))),
      parameters,

      persons: [
        {
          __type: 'Person', id: 'primary', name: 'Primary',
          birthDate:      isoDate(p.primaryBirthDate),
          citizen:        ['AU'],
          residency:      'AU',
          wageCurrency:   'AUD',
          workCountry:    'AU',
          retirementDate: isoDate(p.primaryRetirementDate),
          lifeExpectancy: 90,
          // See the class comment: the Age Pension is means-tested and unmodelled.
          socialSecurityMonthly: 0,
        },
      ],

      jobs: [
        {
          id: 'job-current', personId: 'primary', startDate: null, endDate: p.jobChangeDate,
          monthlyWage: p.primaryMonthlyWage, wageCurrency: 'AUD', workCountry: 'AU',
          superAccountKey: 'superAccount',
        },
        {
          id: 'job-next', personId: 'primary', startDate: p.jobChangeDate,
          // A job date is a calendar day, which is what the job-date cascade writes (#802).
          endDate: isoDate(p.primaryRetirementDate).slice(0, 10),
          monthlyWage: p.primaryMonthlyWage, wageCurrency: 'AUD', workCountry: 'AU',
          superAccountKey: 'secondSuperAccount',
        },
      ],

      accounts: [
        {
          __type: 'SavingsAccount',        stateKey: 'checkingAccount',
          name: 'Checking',                role: ACCOUNT_ROLES.AU_SAVINGS,
          balance: p.checkingBalance,      ownershipType: 'sole', ownerId: 'primary',
          minimumBalance: p.checkingMinBalance,
          country: 'AU', currency: AUD,
          isTransactionAccount: true,
          primeSpread: -p.auPrimeRate,     // a transaction account pays nothing
          drawdownPriority: 0,
        },
        {
          __type: 'SavingsAccount',        stateKey: 'auSavingsAccount',
          name: 'Savings',                 role: ACCOUNT_ROLES.AU_SAVINGS,
          balance: p.savingsBalance,       ownershipType: 'sole', ownerId: 'primary',
          minimumBalance: p.savingsMinBalance,
          country: 'AU', currency: AUD,
          primeSpread: p.auSavingsInterestRate - p.auPrimeRate,
          drawdownPriority: 0,
        },
        {
          __type: 'BrokerageAccount',      stateKey: 'auStockAccount',
          name: 'Brokerage',               role: ACCOUNT_ROLES.AU_STOCK,
          balance: p.brokerageBalance,     contributionBasis: p.brokerageBasis,
          ownerId: 'primary',              drawdownPriority: 1,
          country: 'AU', currency: AUD,
          holdings: _brokerageHoldings(p),
        },
        {
          __type: 'SuperannuationAccount', stateKey: 'superAccount',
          name: 'Superannuation',          role: ACCOUNT_ROLES.SUPER,
          balance: p.superBalance,         contributionBasis: p.superBasis,
          ownerId: 'primary',              drawdownPriority: 2,
          // Preservation age: super cannot be drawn before 60.
          minimumAge: 60,
          country: 'AU', currency: AUD,
          holdings: _superHoldings(p),
        },
        {
          // The second job's fund (design 119 §6.3): opened empty, filled by its SG.
          __type: 'SuperannuationAccount', stateKey: 'secondSuperAccount',
          name: 'Second Employer Super',   role: ACCOUNT_ROLES.SUPER,
          balance: p.secondFundBalance,    contributionBasis: p.secondFundBalance,
          ownerId: 'primary',              drawdownPriority: 2,
          country: 'AU', currency: AUD,
        },
        {
          // A preserved MSBS benefit (design 119 §6.4). The balance is the member benefit;
          // the employer benefit is the statement's two figures beside it.
          __type: 'MsbsAccount',           stateKey: 'msbsAccount',
          name: 'MilitarySuper (MSBS)',    role: ACCOUNT_ROLES.SUPER,
          balance: p.msbsMemberBenefit,    contributionBasis: p.msbsMemberBenefit,
          ownerId: 'primary',              drawdownPriority: 3,
          country: 'AU', currency: AUD,
          fundedEmployerBenefit:   p.msbsFundedEmployerBenefit,
          unfundedEmployerBenefit: p.msbsUnfundedEmployerBenefit,
          serviceEndDate:          p.msbsServiceEndDate,
          officerOnExit:           false,
          drawStartDate:           p.msbsDrawStartDate,
        },
      ],

      // Plain copies, so no two configs this builder returns share one record.
      securities: AU_SINGLE_HOMEOWNER_SECURITIES.map(s => ({ ...s })),

      realProperties: [
        {
          __type: 'RealProperty', name: 'Home', stateKey: 'auHouseProperty',
          value: p.houseValue, costBasis: p.houseCostBasis,
          appreciationRate: p.houseAppreciationRate,
          isPrimaryResidence: true, ownershipType: 'sole', ownerId: 'primary',
          country: 'AU',
          mortgageBalance:      p.mortgageBalance,
          // Variable rate: no absolute `mortgageInterestRate`, so `resolveLoanRate`
          // reads RBA cash + spread every payment (design 56 Phase 3).
          mortgagePrimeSpread:  p.mortgagePrimeSpread,
          monthlyMortgage:      p.monthlyMortgage,
          // A legacy `mortgageMaturityYear` override is that year's term end (design 117).
          mortgageMaturityDate: Object.hasOwn(params, 'mortgageMaturityYear') && !Object.hasOwn(params, 'mortgageMaturityDate')
            ? (params.mortgageMaturityYear == null ? null : loanTermDateFromYear(params.mortgageMaturityYear, 'AU'))
            : p.mortgageMaturityDate,
        },
      ],

      collectibles: [
        {
          __type: 'Collectible', name: 'Classic Car', stateKey: 'carCollectible',
          value: p.carValue, costBasis: p.carCostBasis,
          appreciationRate: p.carAppreciationRate,
          ownershipType: 'sole', ownerId: 'primary',
          // AU-domiciled and AUD-denominated: the proceeds land in the AU cash pool
          // and the AU return assesses them without an FX leg.
          country: 'AU', currency: AUD,
          isGold: false,
          // #787 — a car: s118-5(a) disregards its AU gain.
          auCgtExemption: 'CAR',
          plannedSaleDate: p.carSaleDate,
        },
      ],

      bequests: [
        {
          __type: 'Bequest', name: "Parent's Estate", stateKey: 'estateBequest',
          decedentName: 'Parent', relationship: 'immediate',
          // Australia levies no inheritance or estate duty, so there is no
          // decedent state to name — the US scenario's Nebraska tax has no
          // counterpart here. What the heir takes on instead is the decedent's
          // cost base (no step-up), which is the AU side of design 63.
          decedentState: null,
          heirId: 'primary', paidViaEstate: false,
          // A legacy `inheritanceYear` override (null included: no inheritance) is 15 Jan
          // of that year (design 117), and beats the default date.
          inheritanceDate: Object.hasOwn(params, 'inheritanceYear') && !Object.hasOwn(params, 'inheritanceDate')
            ? yearToIsoDate(params.inheritanceYear) : p.inheritanceDate,
          assets: [
            { __type: 'RealProperty',     name: 'Inherited Home',      country: 'AU',
              stateKey: 'inheritedHomeProperty',
              inheritedValue: p.inheritedPropertyValue,
              deceasedCostBase: p.inheritedPropertyBasis },
            { __type: 'BrokerageAccount', name: 'Inherited Brokerage', country: 'AU',
              stateKey: 'inheritedBrokerageAccount',
              inheritedValue: p.inheritedBrokerageValue,
              deceasedCostBase: p.inheritedBrokerageBasis },
          ],
        },
      ],
    };
  }
}

/**
 * The super fund as two lots, one per REST option. The second lot takes the rounding
 * remainder so the lots sum to `superBalance` / `superBasis` exactly — the account
 * balance is derived from Σ marketValue, and a cent of drift would move it.
 */
function _superHoldings(p) {
  const total = p.superBalance ?? 0;
  const basis = p.superBasis   ?? 0;
  const osMv    = +((total * p.superOverseasIndexWeight).toFixed(2));
  const osBasis = +((basis * p.superOverseasIndexWeight).toFixed(2));
  return [
    new Holding({
      id: 'h-rest-os-index', label: 'REST OS Index', allocation: ALLOCATION.EQUITY,
      rateKey: RATE_KEYS.EQUITY_INTL_EX_AU, securityId: 'sec-rest-os-index',
      marketValue: osMv, costBasis: osBasis,
    }),
    new Holding({
      id: 'h-rest-au-index', label: 'REST AU Index', allocation: ALLOCATION.EQUITY,
      rateKey: RATE_KEYS.EQUITY_AU, securityId: 'sec-rest-au-index',
      marketValue: +((total - osMv).toFixed(2)), costBasis: +((basis - osBasis).toFixed(2)),
    }),
  ];
}

/**
 * The brokerage as two lots, VGS and VAS, split by `brokerageOverseasWeight`. The VAS lot
 * takes the rounding remainder, for the same reason as `_superHoldings`.
 */
function _brokerageHoldings(p) {
  const total = p.brokerageBalance ?? 0;
  const basis = p.brokerageBasis   ?? 0;
  const osMv    = +((total * p.brokerageOverseasWeight).toFixed(2));
  const osBasis = +((basis * p.brokerageOverseasWeight).toFixed(2));
  return [
    new Holding({
      id: 'h-vgs', label: 'VGS', allocation: ALLOCATION.EQUITY,
      rateKey: RATE_KEYS.EQUITY_INTL_EX_AU, securityId: 'sec-vgs',
      marketValue: osMv, costBasis: osBasis,
    }),
    new Holding({
      id: 'h-vas', label: 'VAS', allocation: ALLOCATION.EQUITY,
      rateKey: RATE_KEYS.EQUITY_AU, securityId: 'sec-vas',
      marketValue: +((total - osMv).toFixed(2)), costBasis: +((basis - osBasis).toFixed(2)),
    }),
  ];
}

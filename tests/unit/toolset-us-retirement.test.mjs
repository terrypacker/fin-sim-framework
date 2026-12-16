/*
 * Copyright (c) 2026 Terry Packer.
 *
 * Licensed under the Apache License, Version 2.0 (the "License");
 * you may not use this file except in compliance with the License.
 * You may obtain a copy of the License at
 *
 *     http://www.apache.org/licenses/LICENSE-2.0
 */

/**
 * toolset-us-retirement.test.mjs
 *
 * Integration tests for UsRetirementToolset — the Phase 3 toolset that wires
 * US-only retirement finance machinery from a custom JSON scenario.
 *
 * Tests call ScenarioSerializer.deserializePersonsAccounts() + UsRetirementToolset.setup()
 * directly (mirroring BaseApp.initScenario()'s toolset branch) to keep the test
 * self-contained and independent of the UI layer.
 *
 * Run with: node --test tests/unit/toolset-us-retirement.test.mjs
 */

import { test } from 'node:test';
import assert   from 'node:assert/strict';

import { Simulation }      from '../../src/simulation-framework/simulation.js';
import { HandlerEntry }    from '../../src/simulation-framework/handlers.js';
import {
  AmountAction, Action, FieldAction, FieldValueAction, ScriptedAction, RecordBalanceAction,
} from '../../src/simulation-framework/actions.js';
import {
  FieldReducer, NoOpReducer, ArrayReducer, NumericSumReducer, MultiplicativeReducer, ScriptedReducer,
} from '../../src/simulation-framework/reducers.js';
import { ReducerBuilder }  from '../../src/simulation-framework/builders/reducer-builder.js';
import { BaseEvent }       from '../../src/simulation-framework/events/base-event.js';
import { EventSeries }     from '../../src/simulation-framework/events/event-series.js';
import { OneOffEvent }     from '../../src/simulation-framework/events/one-off-event.js';

import { ServiceRegistry }    from '../../src/services/service-registry.js';
import { BaseScenario }       from '../../src/scenarios/base-scenario.js';
import { ScenarioSerializer } from '../../src/scenarios/scenario-serializer.js';
import { ScenarioLoader } from '../../src/scenarios/scenario-loader.js';

import { TaxService }           from '../../src/finance/tax-service.js';
import { DynamicTaxReducer }    from '../../src/finance/tax/dynamic-tax-reducer.js';
import { UsPeriodAdvanceReducer, AuPeriodAdvanceReducer, UsPeriodAdvanceHandler, AuPeriodAdvanceHandler }
  from '../../src/finance/tax/period-advance-classes.js';
import { UsTaxSettleHandler, AuTaxSettleHandler, UsTaxSettleApplyReducer, AuTaxSettleApplyReducer, UsTaxPaymentDebitReducer, AuTaxPaymentDebitReducer }
  from '../../src/finance/tax/tax-settle-classes.js';
import {
  RothContributionApplyReducer, RothWithdrawalContribApplyReducer,
  RothWithdrawalEarningsApplyReducer, RothEarningsApplyReducer,
  RothContributionHandler, RothWithdrawalContributionsHandler,
  RothWithdrawalEarningsHandler, RothEarningsHandler,
} from '../../src/finance/account-rules/us/roth-classes.js';
import {
  IraContributionApplyReducer, IraWithdrawalContribApplyReducer,
  IraWithdrawalEarningsApplyReducer, IraEarningsApplyReducer,
  IraContributionHandler, IraWithdrawalContributionsHandler,
  IraWithdrawalEarningsHandler, IraEarningsHandler,
} from '../../src/finance/account-rules/us/ira-classes.js';
import {
  K401ContributionApplyReducer, K401EarningsApplyReducer, K401WithdrawalApplyReducer,
  K401ContributionHandler, K401EarningsHandler, K401WithdrawalHandler,
  K401RmdApplyReducer, K401AnnualRmdHandler,
} from '../../src/finance/account-rules/us/k401-classes.js';
import {
  FixedIncomeContributionApplyReducer, FixedIncomeWithdrawalApplyReducer,
  FixedIncomeEarningsApplyReducer, StockContributionApplyReducer,
  StockDividendApplyReducer, StockEarningsApplyReducer, StockWithdrawalApplyReducer,
  FixedIncomeContributionHandler, FixedIncomeWithdrawalHandler, FixedIncomeEarningsHandler,
  StockContributionHandler, StockDividendHandler, StockEarningsHandler, StockWithdrawalHandler,
} from '../../src/finance/account-rules/us/us-brokerage-classes.js';
import { UsHouseSaleApplyReducer, UsHouseSaleHandler }
  from '../../src/finance/account-rules/us/us-real-property-classes.js';
import {
  SsIncomeApplyReducer, WagesIncomeApplyReducer, WagesWithheldApplyReducer,
  SeIncomeUsApplyReducer, BonusApplyReducer, CompanySaleApplyReducer,
  SsIncomeHandler, WagesIncomeHandler, WagesWithheldHandler,
  SeIncomeUsHandler, BonusHandler, CompanySaleHandler,
} from '../../src/finance/account-rules/us/us-income-classes.js';
import {
  CollectibleSaleApplyReducer, CollectibleValueChangeApplyReducer,
  CollectibleSaleHandler, CollectibleValueChangeHandler,
} from '../../src/finance/account-rules/us/us-collectible-classes.js';
import {
  IraRolloverWithdrawalApplyReducer, IraRmdApplyReducer,
  IraRolloverWithdrawalHandler, IraRmdHandler, IraAnnualRmdHandler,
} from '../../src/finance/account-rules/us/ira-rollover-classes.js';
import {
  RothRolloverContributionApplyReducer,
  RothRolloverWithdrawalContribApplyReducer, RothRolloverWithdrawalEarningsApplyReducer,
  RothRolloverContributionHandler,
  RothRolloverWithdrawalContributionsHandler, RothRolloverWithdrawalEarningsHandler,
} from '../../src/finance/account-rules/us/roth-rollover-classes.js';
import { RothConversionApplyReducer, RothConversionHandler, RothConversionPolicyHandler }
  from '../../src/finance/account-rules/us/roth-conversion-classes.js';
import { AuSeIncomeApplyReducer, AuSeIncomeHandler }
  from '../../src/finance/account-rules/au/au-income-classes.js';
import {
  AuSavingsContributionApplyReducer, AuSavingsWithdrawalApplyReducer,
  AuSavingsEarningsApplyReducer, AuSavingsContributionHandler,
  AuSavingsWithdrawalHandler, AuSavingsEarningsHandler,
} from '../../src/finance/account-rules/au/au-savings-classes.js';
import {
  SuperContributionApplyReducer, SuperWithdrawalContribApplyReducer,
  SuperWithdrawalEarningsApplyReducer, SuperEarningsApplyReducer,
  SuperContributionHandler, SuperWithdrawalContributionsHandler,
  SuperWithdrawalEarningsHandler, SuperEarningsDirectHandler,
} from '../../src/finance/account-rules/au/au-super-classes.js';
import {
  AuDividendFrankedResidentApplyReducer, AuDividendFrankedNonResidentApplyReducer,
  AuDividendUnfrankedResidentApplyReducer, AuDividendUnfrankedNonResidentApplyReducer,
  AuStockEarningsApplyReducer, AuStockWithdrawalApplyReducer,
  AuDividendFrankedResidentHandler, AuDividendFrankedNonResidentHandler,
  AuDividendUnfrankedResidentHandler, AuDividendUnfrankedNonResidentHandler,
  AuStockEarningsHandler, AuStockWithdrawalHandler,
} from '../../src/finance/account-rules/au/au-brokerage-classes.js';
import { AuHouseSaleApplyReducer, AuHouseSaleHandler }
  from '../../src/finance/account-rules/au/au-real-property-classes.js';
import { UsSavingsInterestMonthlyHandler }  from '../../src/finance/handlers/us-savings-interest-handler.js';
import { MonthlyExpensesHandler }           from '../../src/finance/handlers/monthly-expenses-handler.js';
import { MonthlySocialSecurityHandler }     from '../../src/finance/handlers/monthly-social-security-handler.js';
import {
  AuSavingsInterestHandler, FixedIncomeInterestHandler, SuperEarningsHandler,
  IntlRothEarningsHandler, IntlIraEarningsHandler, IntlK401EarningsHandler,
  IntlUsStockEarningsHandler, IntlAuStockEarningsHandler, IntlAuStockDividendHandler,
} from '../../src/finance/handlers/earnings-handlers.js';
import { DividendScheduledHandler }   from '../../src/finance/handlers/dividend-scheduled-handler.js';
import { ChangeResidencyHandler }     from '../../src/finance/handlers/change-residency-handler.js';
import { OutOfFundsHandler }          from '../../src/finance/handlers/out-of-funds-handler.js';
import { ChangeResidencyApplyReducer } from '../../src/finance/reducers/change-residency-apply-reducer.js';
import { ExpenseDebitReducer }         from '../../src/finance/reducers/expense-debit-reducer.js';
import { IntlTransferApplyReducer }    from '../../src/finance/reducers/intl-transfer-apply-reducer.js';
import { ReplenishSavingsReducer }     from '../../src/finance/reducers/replenish-savings-reducer.js';
import { SetOutOfFundsDateReducer }    from '../../src/finance/reducers/set-out-of-funds-date-reducer.js';
import { AccumulateDeficitReducer }    from '../../src/finance/reducers/accumulate-deficit-reducer.js';
import { OutOfFundsReducer }           from '../../src/finance/reducers/out-of-funds-reducer.js';
import { InflationAdjustReducer }      from '../../src/finance/reducers/inflation-adjust-reducer.js';
import { StockDividendCashApplyReducer }   from '../../src/finance/reducers/stock-dividend-cash-apply-reducer.js';
import { UsSavingsInterestCreditReducer }  from '../../src/finance/reducers/us-savings-interest-credit-reducer.js';
import { Account, CheckingAccount, SavingsAccount } from '../../src/finance/assets/account.js';
import {
  InvestmentAccount, BrokerageAccount, FourOhOneKAccount,
  RothAccount, TraditionalIRAAccount, SuperannuationAccount,
} from '../../src/finance/assets/investment-account.js';
import { Person } from '../../src/finance/person.js';

// ─── Helpers ──────────────────────────────────────────────────────────────────

/**
 * A minimal declarative scenario using the US_RETIREMENT toolset.
 * Person has wages so PayrollHandler produces income.
 * US Savings starts at $30k with $6k/month expenses → should drop by ~$18k after 3 months
 * (before wages come in — wages of $8k/month should largely offset expenses).
 */
const CUSTOM_JSON = {
  toolsets: ['US_RETIREMENT'],
  simStart: '2026-01-01',
  simEnd:   '2041-01-01',
  parameters: {
    inflationRate:          0.03,
    usSavingsInterestRate:  0.03,
    dividendReinvest:       false,
    monthlyExpenses:        6_000,
    inflationAdjust:        false,
  },
  persons: [
    {
      __type:                'Person',
      id:                    'primary',
      name:                  'Primary',
      birthDate:             '1978-04-15',
      citizen:               ['US'],
      lifeExpectancy:        90,
      socialSecurityMonthly: 2800,
      monthlyWage:           8_000,
      retirementDate:        '2040-01-01',
    },
  ],
  accounts: [
    {
      __type:       'SavingsAccount',
      id:           'acct-savings',
      name:         'US Savings',
      type:         'savings',
      role:         'us-savings',
      stateKey:     'usSavingsAccount',
      initialValue: 30_000,
      ownershipType: 'sole',
      ownerId:      'primary',
      minimumBalance: 3_000,
      country:      'US',
      currency:     { code: 'USD', symbol: '$' },
    },
    {
      __type:            'TraditionalIRAAccount',
      id:                'acct-ira',
      name:              'Traditional IRA',
      type:              'ira',
      role:              'ira',
      stateKey:          'iraAccount',
      initialValue:      200_000,
      ownershipType:     'sole',
      ownerId:           'primary',
      contributionBasis: 150_000,
      earningsBasis:     0,
      loanBalance:       0,
      country:           'US',
      currency:          { code: 'USD', symbol: '$' },
      drawdownPriority:  3,
    },
    {
      __type:            'FourOhOneKAccount',
      id:                'acct-k401',
      name:              '401(k)',
      type:              '401k',
      role:              'k401',
      stateKey:          'k401Account',
      initialValue:      300_000,
      ownershipType:     'sole',
      ownerId:           'primary',
      contributionBasis: 200_000,
      earningsBasis:     0,
      loanBalance:       0,
      country:           'US',
      currency:          { code: 'USD', symbol: '$' },
      drawdownPriority:  4,
    },
  ],
};

/**
 * Load and run a toolset scenario from a declarative JSON config.
 * Returns { scenario, sim } after running ScenarioLoader.load() (persons/accounts
 * are deserialized and US_RETIREMENT is compiled).
 */
function loadToolsetScenario(config) {
  ServiceRegistry.resetAll();
  const services = ServiceRegistry.getInstance();

  const scenario = new BaseScenario({
    context:  services.simulationContext,
    simStart: new Date(config.simStart),
    simEnd:   new Date(config.simEnd),
  });
  scenario.buildSim();

  new ScenarioLoader().load(structuredClone(config), services);

  return { scenario, sim: scenario.sim };
}

// End of first quarter 2026 — 3 month-end events (Jan 31, Feb 28, Mar 31).
const Q1_2026 = new Date(Date.UTC(2026, 2, 31));

// ─── Tests ────────────────────────────────────────────────────────────────────

test('toolset: us-retirement loads and runs 3 months without error', () => {
  const { sim } = loadToolsetScenario(CUSTOM_JSON);
  assert.doesNotThrow(() => sim.stepTo(Q1_2026), 'stepTo should not throw');
  assert.strictEqual(
    sim.currentDate.toISOString(),
    Q1_2026.toISOString(),
    'sim should advance to Mar 31 2026',
  );
});

test('toolset: US savings account exists and has a balance', () => {
  const { sim } = loadToolsetScenario(CUSTOM_JSON);
  sim.stepTo(Q1_2026);
  assert.ok(sim.state.usSavingsAccount != null, 'usSavingsAccount must be in state');
  assert.ok(typeof sim.state.usSavingsAccount.balance === 'number', 'balance must be a number');
});

test('toolset: monthly expenses reduce US savings over 3 months', () => {
  const { sim } = loadToolsetScenario(CUSTOM_JSON);
  const initialBalance = sim.state.usSavingsAccount?.balance ?? 0;
  assert.ok(initialBalance > 0, 'initial usSavingsAccount balance should be positive');

  sim.stepTo(Q1_2026);
  const finalBalance = sim.state.usSavingsAccount?.balance ?? 0;

  // 3 months × $6k expenses, partially offset by $8k wages → net should be near
  // 30000 + 3×(8000−6000) = 36000, but taxes reduce wages slightly.
  // Just check that balance is still positive and reasonable.
  assert.ok(finalBalance > 0, 'US savings should remain positive after 3 months');
  assert.ok(finalBalance < initialBalance + 10_000,
    `Balance ${finalBalance.toFixed(0)} should not grow more than wages allow`);
});

test('toolset: IRA account exists and retains initial balance before its first earnings', () => {
  const { sim } = loadToolsetScenario(CUSTOM_JSON);
  // Design 127: equity earns at every month-end, so an untouched balance is checked before the
  // first one (31 Jan), not at the end of the quarter.
  sim.stepTo(new Date(Date.UTC(2026, 0, 20)));
  assert.ok(sim.state.iraAccount != null, 'iraAccount must be in state');
  assert.strictEqual(sim.state.iraAccount.balance, 200_000,
    'IRA balance should remain unchanged before its first earnings fire');
});

test('toolset: 401k account exists in state', () => {
  const { sim } = loadToolsetScenario(CUSTOM_JSON);
  // Design 127: equity earns at every month-end, so an untouched balance is checked before the
  // first one (31 Jan), not at the end of the quarter.
  sim.stepTo(new Date(Date.UTC(2026, 0, 20)));
  assert.ok(sim.state.k401Account != null, 'k401Account must be in state');
  assert.strictEqual(sim.state.k401Account.balance, 300_000,
    '401k balance should remain unchanged before its first earnings fire');
});

test('toolset: deserializePersonsAccounts loads person into personService', () => {
  ServiceRegistry.resetAll();
  const services = ServiceRegistry.getInstance();

  const scenario = new BaseScenario({
    context:  services.simulationContext,
    simStart: new Date(CUSTOM_JSON.simStart),
    simEnd:   new Date(CUSTOM_JSON.simEnd),
  });
  scenario.buildSim();

  ScenarioSerializer.deserializePersonsAccounts(CUSTOM_JSON, services);

  const persons = services.personService.getAll();
  assert.strictEqual(persons.length, 1, 'exactly one person should be registered');
  assert.strictEqual(persons[0].id, 'primary');
  assert.strictEqual(persons[0].monthlyWage, 8_000);
});

test('toolset: deserializePersonsAccounts loads accounts into accountService', () => {
  ServiceRegistry.resetAll();
  const services = ServiceRegistry.getInstance();

  const scenario = new BaseScenario({
    context:  services.simulationContext,
    simStart: new Date(CUSTOM_JSON.simStart),
    simEnd:   new Date(CUSTOM_JSON.simEnd),
  });
  scenario.buildSim();

  ScenarioSerializer.deserializePersonsAccounts(CUSTOM_JSON, services);

  const accounts = services.accountService.getAll();
  assert.strictEqual(accounts.length, 3, 'three accounts should be registered');

  const savings = accounts.find(a => a.stateKey === 'usSavingsAccount');
  assert.ok(savings, 'usSavingsAccount should be registered');
  assert.strictEqual(savings.balance, 30_000);
});

// ─── Social Security tests ────────────────────────────────────────────────────

/**
 * Isolated SS config: zero savings interest, zero expenses, oversized savings
 * balance so no replenishment fires.  Only income source is Social Security,
 * making usOrdinaryIncomeYTD assertions exact.
 */
function makeSsConfig({ socialSecurityMonthly, retirementDate, monthlyWage = 0 }) {
  return {
    toolsets: ['US_RETIREMENT'],
    simStart: '2026-01-01',
    simEnd:   '2041-01-01',
    parameters: {
      inflationRate:         0.03,
      usSavingsInterestRate: 0,
      monthlyExpenses:       0,
      inflationAdjust:       false,
    },
    persons: [
      {
        __type:                'Person',
        id:                    'primary',
        name:                  'Primary',
        birthDate:             '1958-04-15',
        citizen:               ['US'],
        lifeExpectancy:        90,
        socialSecurityMonthly,
        monthlyWage,
        retirementDate,
      },
    ],
    accounts: [
      {
        __type:         'SavingsAccount',
        id:             'acct-savings',
        name:           'US Savings',
        type:           'savings',
        role:           'us-savings',
        stateKey:       'usSavingsAccount',
        initialValue:   1_000_000,
        ownershipType:  'sole',
        ownerId:        'primary',
        minimumBalance: 0,
        country:        'US',
        currency:       { code: 'USD', symbol: '$' },
      },
    ],
  };
}

test('EVT-37: SS income credited to savings when person has reached the claiming age', () => {
  const config = makeSsConfig({ socialSecurityMonthly: 2_800, retirementDate: '2025-01-01' });
  const { sim } = loadToolsetScenario(config);
  const before = sim.state.usSavingsAccount.balance;
  sim.stepTo(new Date(Date.UTC(2026, 0, 31))); // Jan 31 — first month-end
  const after = sim.state.usSavingsAccount.balance;
  assert.strictEqual(after, before + 2_800, 'savings should increase by exactly one SS payment');
});

test('EVT-37: SS income accumulates usOrdinaryIncomeYTD (85% taxable)', () => {
  const config = makeSsConfig({ socialSecurityMonthly: 2_800, retirementDate: '2025-01-01' });
  const { sim } = loadToolsetScenario(config);
  assert.strictEqual(sim.state.usOrdinaryIncomeYTD, 0, 'no income at start');
  sim.stepTo(new Date(Date.UTC(2026, 0, 31))); // Jan 31
  assert.strictEqual(sim.state.usOrdinaryIncomeYTD, 2_800 * 0.85,
    'usOrdinaryIncomeYTD should include 85% of SS payment');
});

test('EVT-37: SS income from 3 months accumulates correctly', () => {
  const config = makeSsConfig({ socialSecurityMonthly: 2_800, retirementDate: '2025-01-01' });
  const { sim } = loadToolsetScenario(config);
  sim.stepTo(Q1_2026); // Jan, Feb, Mar 31
  const expected = 3 * 2_800 * 0.85;
  assert.strictEqual(sim.state.usOrdinaryIncomeYTD, expected,
    `3 months of SS at 85% taxable should yield ${expected} in usOrdinaryIncomeYTD`);
});

test('EVT-37: SS payments fire past the claiming age while still working (design 118 §5.1)', () => {
  // Born 1958, so 67 throughout Q1 2026, and works until 2028-01-01. Work no longer gates
  // the benefit (was design 116 D6): three months of SS accrue at 85% taxable.
  const config = makeSsConfig({ socialSecurityMonthly: 2_800, retirementDate: '2028-01-01' });
  const { sim } = loadToolsetScenario(config);
  sim.stepTo(Q1_2026);
  assert.strictEqual(sim.state.usOrdinaryIncomeYTD, 3 * 2_800 * 0.85,
    'SS income should accrue from the claiming age, before retirementDate');
});

test('EVT-37: person with socialSecurityMonthly=0 emits no SS actions', () => {
  const config = makeSsConfig({ socialSecurityMonthly: 0, retirementDate: '2025-01-01' });
  const { sim } = loadToolsetScenario(config);
  sim.stepTo(Q1_2026);
  assert.strictEqual(sim.state.usOrdinaryIncomeYTD, 0,
    'no SS income when socialSecurityMonthly is 0');
});

// ─── Filing Status tests ──────────────────────────────────────────────────────

test('toolset: 1 person → usFilingSingle is true (auto-detect)', () => {
  const { sim } = loadToolsetScenario(CUSTOM_JSON);
  assert.strictEqual(sim.state.usFilingSingle, true,
    'single person in config should auto-detect as single filer');
});

test('toolset: 2 persons → usFilingSingle is false (auto-detect)', () => {
  const twoPersonConfig = {
    ...CUSTOM_JSON,
    persons: [
      ...CUSTOM_JSON.persons,
      {
        __type:                'Person',
        id:                    'spouse',
        name:                  'Spouse',
        birthDate:             '1980-06-01',
        citizen:               ['US'],
        lifeExpectancy:        88,
        socialSecurityMonthly: 1_500,
        monthlyWage:           0,
        retirementDate:        '2040-01-01',
      },
    ],
  };
  const { sim } = loadToolsetScenario(twoPersonConfig);
  assert.strictEqual(sim.state.usFilingSingle, false,
    'two persons in config should auto-detect as married filing jointly');
});

// A year boundary is the interesting moment: UsPeriodAdvanceReducer OWNS
// usFilingSingle from the first 1 Jan onward, so the configured status has to
// survive it. It did not — the reducer re-derived the status from the death rule
// alone, and a single filer silently moved to MFJ brackets, MFJ standard
// deduction, the MFJ NIIT threshold and the MFJ §121 exclusion for every tax year
// but the first. Two people are the control: their status must NOT become single.
test('filing status: a single filer stays single across a year boundary', () => {
  const { sim } = loadToolsetScenario(CUSTOM_JSON);
  assert.strictEqual(sim.state.usFilingSingle, true, 'precondition: starts single');
  sim.stepTo(new Date(Date.UTC(2027, 5, 30)));   // past the 2027-01-01 US period advance
  assert.strictEqual(sim.state.usFilingSingle, true,
    'the 1 Jan period advance must not discard the configured single filing status');
});

test('filing status: a two-person household stays MFJ across a year boundary', () => {
  const twoPersonConfig = {
    ...CUSTOM_JSON,
    persons: [
      ...CUSTOM_JSON.persons,
      {
        __type:                'Person',
        id:                    'spouse',
        name:                  'Spouse',
        birthDate:             '1980-06-01',
        citizen:               ['US'],
        lifeExpectancy:        88,
        socialSecurityMonthly: 1_500,
        monthlyWage:           0,
        retirementDate:        '2040-01-01',
      },
    ],
  };
  const { sim } = loadToolsetScenario(twoPersonConfig);
  sim.stepTo(new Date(Date.UTC(2027, 5, 30)));
  assert.strictEqual(sim.state.usFilingSingle, false,
    'nobody has died, so the household still files jointly');
});

test('toolset: parameters.usFilingSingle=false overrides auto-detect for 1 person', () => {
  const config = {
    ...CUSTOM_JSON,
    parameters: { ...CUSTOM_JSON.parameters, usFilingSingle: false },
  };
  const { sim } = loadToolsetScenario(config);
  assert.strictEqual(sim.state.usFilingSingle, false,
    'explicit usFilingSingle=false should override auto-detect');
});

test('toolset: single filer flag propagates to state (usFilingSingle=true for 1 person)', () => {
  // CUSTOM_JSON has 1 person → auto-detected as single; tax engine will use $15k std deduction
  const { sim } = loadToolsetScenario(CUSTOM_JSON);
  assert.strictEqual(sim.state.usFilingSingle, true,
    'state.usFilingSingle should be true so the tax engine uses single-filer brackets');
});

test('toolset: MFJ flag propagates to state (usFilingSingle=false for 2 persons)', () => {
  const twoPersonConfig = {
    ...CUSTOM_JSON,
    persons: [
      ...CUSTOM_JSON.persons,
      {
        __type:                'Person',
        id:                    'spouse',
        name:                  'Spouse',
        birthDate:             '1980-06-01',
        citizen:               ['US'],
        lifeExpectancy:        88,
        socialSecurityMonthly: 1_500,
        monthlyWage:           0,
        retirementDate:        '2040-01-01',
      },
    ],
  };
  const { sim } = loadToolsetScenario(twoPersonConfig);
  assert.strictEqual(sim.state.usFilingSingle, false,
    'state.usFilingSingle should be false so the tax engine uses MFJ brackets');
});

// ─── Deduplication guard ──────────────────────────────────────────────────────

/**
 * Config that covers income AND brokerage accounts so both conditional
 * reducer blocks in US_BROKERAGE are activated.  This makes the dedup
 * check meaningful for every reducer that was previously duplicated between
 * US_RETIREMENT and the sub-toolsets.
 */
const DEDUP_JSON = {
  toolsets: ['US_RETIREMENT', 'US_INCOME', 'US_BROKERAGE'],
  simStart: '2026-01-01',
  simEnd:   '2041-01-01',
  parameters: {
    inflationRate:         0.03,
    usSavingsInterestRate: 0.03,
    dividendReinvest:      false,
    fixedIncomeInterestRate: 0.04,
    monthlyExpenses:       4_000,
    inflationAdjust:       false,
  },
  persons: [
    {
      __type:                'Person',
      id:                    'primary',
      name:                  'Primary',
      birthDate:             '1965-01-01',
      citizen:               ['US'],
      lifeExpectancy:        90,
      socialSecurityMonthly: 2_000,
      monthlyWage:           5_000,
      retirementDate:        '2030-01-01',
    },
  ],
  accounts: [
    {
      __type: 'SavingsAccount', id: 'acct-savings', name: 'US Savings',
      type: 'savings', role: 'us-savings', stateKey: 'usSavingsAccount',
      initialValue: 50_000, ownershipType: 'sole', ownerId: 'primary',
      minimumBalance: 0, country: 'US', currency: { code: 'USD', symbol: '$' },
    },
    {
      __type: 'BrokerageAccount', id: 'acct-stock', name: 'US Stock',
      type: 'brokerage', role: 'us-stock', stateKey: 'usStockAccount',
      initialValue: 100_000, ownershipType: 'sole', ownerId: 'primary',
      contributionBasis: 60_000, earningsBasis: 0, loanBalance: 0,
      country: 'US', currency: { code: 'USD', symbol: '$' }, drawdownPriority: 2,
    },
    {
      __type: 'InvestmentAccount', id: 'acct-fi', name: 'Fixed Income',
      type: 'brokerage', role: 'fixed-income', stateKey: 'fixedIncomeAccount',
      initialValue: 80_000, ownershipType: 'sole', ownerId: 'primary',
      contributionBasis: 60_000, earningsBasis: 0, loanBalance: 0,
      country: 'US', currency: { code: 'USD', symbol: '$' }, drawdownPriority: 1,
    },
  ],
};

test('no duplicate reducers when US_RETIREMENT, US_INCOME, and US_BROKERAGE are all listed', () => {
  loadToolsetScenario(DEDUP_JSON);

  const reducers = ServiceRegistry.getInstance().reducerService.getAll();

  // Build a map from action type → list of reducer class names that handle it.
  const actionTypeMap = new Map();
  for (const r of reducers) {
    for (const actionType of (r.reducedActionTypes ?? [])) {
      if (!actionTypeMap.has(actionType)) actionTypeMap.set(actionType, []);
      actionTypeMap.get(actionType).push(r.constructor.name);
    }
  }

  // Intentional companion reducers (design 38 §5): lifetime accumulators that
  // deliberately piggyback on an existing action so they observe every emitter
  // (e.g. consumption must count healthcare EXPENSE_DEBITs too). These are
  // distinct, additive reducers — NOT the accidental toolset-overlap duplication
  // this guard exists to catch.
  const INTENTIONAL_COMPANIONS = new Set([
    'AccumulateTaxesPaidReducer',
    'AccumulateConsumptionReducer',
    'AccumulateConsumptionUtilityReducer',   // design 39 §4 — CRRA companion on EXPENSE_DEBIT
    // design 94 §8.1i — §1091 companion on US_TAX_SETTLE_APPLY. It runs at TAX_APPLY + 1
    // precisely BECAUSE UsTaxSettleApplyReducer runs first: the carryforward it corrects is
    // the one that reducer just wrote. Two reducers on one action by design, not by overlap.
    'WashSaleReducer',
  ]);

  const duplicates = [...actionTypeMap.entries()]
    .map(([type, names]) => [type, names.filter(n => !INTENTIONAL_COMPANIONS.has(n))])
    .filter(([, names]) => names.length > 1)
    .map(([type, names]) => `${type}: [${names.join(', ')}]`);

  assert.deepStrictEqual(duplicates, [],
    `Duplicate reducers found for action types:\n  ${duplicates.join('\n  ')}`);
});

// ─── IRA Annual RMD tests (EVT-40) ───────────────────────────────────────────

/**
 * RMD config helper.
 *
 * birthDate controls when RMDs begin (first year-end after person turns 73).
 * iraBalance is the starting balance used for the RMD calculation.
 * We zero out all growth rates and expenses so the only moving part is the RMD.
 */
function makeRmdConfig({ birthDate, iraBalance = 500_000, iraContribBasis = 500_000, growth = 0 }) {
  return {
    toolsets: ['US_RETIREMENT'],
    simStart: '2026-01-01',
    simEnd:   '2050-01-01',
    parameters: {
      inflationRate:          0,
      usSavingsInterestRate:  0,
      usEquityGrowthRate:     growth, usEquityDividendYield: 0,    // zero growth so RMD amount is predictable
      monthlyExpenses:        0,
      inflationAdjust:        false,
    },
    persons: [
      {
        __type:                'Person',
        id:                    'primary',
        name:                  'Primary',
        birthDate,
        citizen:               ['US'],
        lifeExpectancy:        90,
        socialSecurityMonthly: 0,
        monthlyWage:           0,
        retirementDate:        '2020-01-01',
      },
    ],
    accounts: [
      {
        __type:         'SavingsAccount',
        id:             'acct-savings',
        name:           'US Savings',
        type:           'savings',
        role:           'us-savings',
        stateKey:       'usSavingsAccount',
        initialValue:   1_000_000,
        ownershipType:  'sole',
        ownerId:        'primary',
        minimumBalance: 0,
        country:        'US',
        currency:       { code: 'USD', symbol: '$' },
      },
      {
        __type:            'TraditionalIRAAccount',
        id:                'acct-ira',
        name:              'Traditional IRA',
        type:              'ira',
        role:              'ira',
        stateKey:          'iraAccount',
        initialValue:      iraBalance,
        ownershipType:     'sole',
        ownerId:           'primary',
        contributionBasis: iraContribBasis,
        earningsBasis:     0,
        loanBalance:       0,
        country:           'US',
        currency:          { code: 'USD', symbol: '$' },
      },
    ],
  };
}

test('EVT-40: IRA RMD does not fire before person turns 73', () => {
  // Born 1959-01-01 → turns 73 in 2032; simulating only through end of 2031
  const config = makeRmdConfig({ birthDate: '1959-01-01', iraBalance: 500_000 });
  const { sim } = loadToolsetScenario(config);
  const endOf2031 = new Date(Date.UTC(2031, 11, 31));
  sim.stepTo(endOf2031);
  // IRA balance should be unchanged (zero growth, no RMD yet)
  assert.strictEqual(sim.state.iraAccount.balance, 500_000,
    'IRA balance should be untouched before RMD age');
  assert.strictEqual(sim.state.usOrdinaryIncomeYTD, 0,
    'no ordinary income should be recorded before RMD age');
});

test('EVT-40: IRA RMD fires at year-end when person turns 73', () => {
  // Born 1959-01-01 → turns 73 on Jan 1, 2032; first RMD due Dec 31, 2032
  const iraBalance = 500_000;
  const config = makeRmdConfig({ birthDate: '1959-01-01', iraBalance });
  const { sim } = loadToolsetScenario(config);
  const endOf2032 = new Date(Date.UTC(2032, 11, 31));
  sim.stepTo(endOf2032);

  // IRS Uniform Lifetime Table: age 73 → distribution period 26.5
  const expectedRmd = Math.round(iraBalance / 26.5 * 100) / 100;
  const expectedIraBalance = iraBalance - expectedRmd;

  assert.strictEqual(sim.state.iraAccount.balance, expectedIraBalance,
    `IRA should be reduced by first RMD of ${expectedRmd}`);
});

test('EVT-40: IRA RMD credits US savings account', () => {
  const iraBalance     = 500_000;
  const config = makeRmdConfig({ birthDate: '1959-01-01', iraBalance });
  const { sim } = loadToolsetScenario(config);
  const savingsBefore  = sim.state.usSavingsAccount.balance;
  const endOf2032      = new Date(Date.UTC(2032, 11, 31));
  sim.stepTo(endOf2032);

  const expectedRmd = Math.round(iraBalance / 26.5 * 100) / 100;
  // The year-end settle runs after the RMD in the same tick and debits the tax from
  // this same cash pool, so the gross credit is only recoverable net of tax paid.
  // Until the filing-status fix this config paid NO tax — the RMD sat under the MFJ
  // standard deduction because the 1 Jan period advance had quietly re-flagged this
  // one-person household as married. On single-filer brackets the same RMD clears
  // the smaller standard deduction and is taxed, which is the correct return.
  assert.ok(sim.state.cumulativeTaxesPaid > 0,
    'a single filer\'s RMD exceeds the single standard deduction, so tax is due');
  assert.strictEqual(
    sim.state.usSavingsAccount.balance,
    savingsBefore + expectedRmd - sim.state.cumulativeTaxesPaid,
    'RMD proceeds should be credited to US savings account, net of the tax settled on them');
});

test('EVT-40: IRA RMD amount is taxable as ordinary income', () => {
  const iraBalance = 500_000;
  const config = makeRmdConfig({ birthDate: '1959-01-01', iraBalance });
  const { sim } = loadToolsetScenario(config);
  // Period-advance resets YTD at start of 2032; step to Dec 31 2032
  const endOf2032 = new Date(Date.UTC(2032, 11, 31));
  sim.stepTo(endOf2032);

  // The year-end settle (order band, design 34 §13) now runs AFTER the RMD and
  // resets usOrdinaryIncomeYTD, so the RMD's taxability is asserted on the
  // settlement's captured gross ordinary income rather than the post-reset YTD.
  const expectedRmd = Math.round(iraBalance / 26.5 * 100) / 100;
  const settle = sim.journal.journal.find(e =>
    e.action?.type === 'US_TAX_SETTLE_APPLY' && new Date(e.date).getUTCFullYear() === 2032);
  assert.strictEqual(settle?.action?.data?.taxDetail?.inputs?.grossOrdinaryIncome, expectedRmd,
    'RMD should be fully taxed as US ordinary income in its year (no exclusions for traditional IRA)');
});

test('EVT-40: IRA RMD uses age-73 distribution period in first year and age-74 in second', () => {
  // Zero growth rate — each year the RMD depletes the balance, so next year's basis is lower
  const iraBalance = 500_000;
  const config = makeRmdConfig({ birthDate: '1959-01-01', iraBalance });
  const { sim } = loadToolsetScenario(config);

  // End of 2032 — person is 73 (distribution period 26.5)
  sim.stepTo(new Date(Date.UTC(2032, 11, 31)));
  const rmd73 = Math.round(iraBalance / 26.5 * 100) / 100;
  const balAfter73 = iraBalance - rmd73;
  assert.strictEqual(sim.state.iraAccount.balance, balAfter73);

  // End of 2033 — person is 74 (distribution period 25.5)
  sim.stepTo(new Date(Date.UTC(2033, 11, 31)));
  const rmd74 = Math.round(balAfter73 / 25.5 * 100) / 100;
  assert.strictEqual(sim.state.iraAccount.balance, balAfter73 - rmd74,
    'second RMD should use age-74 distribution period');
});

test('#304: IRA RMD is figured on the prior December 31 balance, not the current one', () => {
  // With growth, the year-end balance the RMD event sees is a year of growth past the
  // Dec 31 balance the IRS divides (Treas. Reg. §1.401(a)(9)-5(b)).
  const config = makeRmdConfig({ birthDate: '1959-01-01', iraBalance: 500_000, growth: 0.07 });
  const { sim } = loadToolsetScenario(config);

  sim.stepTo(new Date(Date.UTC(2030, 11, 31)));
  assert.strictEqual(sim.state.iraAccount.rmdBasis, undefined,
    'nothing is stamped before the year preceding RMD age');

  sim.stepTo(new Date(Date.UTC(2031, 11, 31)));
  const basis = sim.state.iraAccount.rmdBasis;
  assert.strictEqual(basis?.year, 2031, 'the year before RMD age stamps its year-end balance');
  assert.ok(basis.balance > 500_000, 'the stamp carries the growth to Dec 31 2031');

  sim.stepTo(new Date(Date.UTC(2032, 11, 31)));
  const rmds = sim.journal.journal.filter(e => e.action?.type === 'IRA_RMD_APPLY');
  assert.strictEqual(rmds.length, 1);
  assert.strictEqual(rmds[0].action.data.amount, Math.round(basis.balance / 26.5 * 100) / 100,
    'the age-73 RMD divides the Dec 31 2031 balance by 26.5');
  assert.strictEqual(sim.state.iraAccount.rmdBasis.year, 2032, 'each RMD year restamps');
});

// ─── 401(k) Annual RMD tests ──────────────────────────────────────────────────

/**
 * Config with only a 401(k) (no IRA) so only the K401 RMD fires.
 * Zero growth and zero expenses to keep math exact.
 */
function makeK401RmdConfig({ birthDate, k401Balance = 400_000, k401ContribBasis = 400_000 }) {
  return {
    toolsets: ['US_RETIREMENT'],
    simStart: '2026-01-01',
    simEnd:   '2050-01-01',
    parameters: {
      inflationRate:         0,
      usSavingsInterestRate: 0,
      usEquityGrowthRate:    0, usEquityDividendYield: 0,
      monthlyExpenses:       0,
      inflationAdjust:       false,
    },
    persons: [
      {
        __type:                'Person',
        id:                    'primary',
        name:                  'Primary',
        birthDate,
        citizen:               ['US'],
        lifeExpectancy:        90,
        socialSecurityMonthly: 0,
        monthlyWage:           0,
        retirementDate:        '2020-01-01',
      },
    ],
    accounts: [
      {
        __type:         'SavingsAccount',
        id:             'acct-savings',
        name:           'US Savings',
        type:           'savings',
        role:           'us-savings',
        stateKey:       'usSavingsAccount',
        initialValue:   1_000_000,
        ownershipType:  'sole',
        ownerId:        'primary',
        minimumBalance: 0,
        country:        'US',
        currency:       { code: 'USD', symbol: '$' },
      },
      {
        __type:            'FourOhOneKAccount',
        id:                'acct-k401',
        name:              '401(k)',
        type:              '401k',
        role:              'k401',
        stateKey:          'k401Account',
        initialValue:      k401Balance,
        ownershipType:     'sole',
        ownerId:           'primary',
        contributionBasis: k401ContribBasis,
        earningsBasis:     0,
        loanBalance:       0,
        country:           'US',
        currency:          { code: 'USD', symbol: '$' },
      },
    ],
  };
}

test('EVT-40 (401k): 401(k) RMD does not fire before person turns 73', () => {
  // Born 1959-01-01 → turns 73 in 2032; only run through end of 2031
  const config = makeK401RmdConfig({ birthDate: '1959-01-01', k401Balance: 400_000 });
  const { sim } = loadToolsetScenario(config);
  sim.stepTo(new Date(Date.UTC(2031, 11, 31)));
  assert.strictEqual(sim.state.k401Account.balance, 400_000,
    '401(k) balance should be untouched before RMD age');
  assert.strictEqual(sim.state.usOrdinaryIncomeYTD, 0,
    'no ordinary income should be recorded before RMD age');
});

test('EVT-40 (401k): 401(k) RMD fires at year-end when person turns 73', () => {
  const k401Balance = 400_000;
  const config = makeK401RmdConfig({ birthDate: '1959-01-01', k401Balance });
  const { sim } = loadToolsetScenario(config);
  sim.stepTo(new Date(Date.UTC(2032, 11, 31)));

  // IRS Uniform Lifetime Table: age 73 → distribution period 26.5
  const expectedRmd = Math.round(k401Balance / 26.5 * 100) / 100;
  assert.strictEqual(sim.state.k401Account.balance, k401Balance - expectedRmd,
    `401(k) should be reduced by first RMD of ${expectedRmd}`);
});

test('EVT-40 (401k): 401(k) RMD credits US savings account', () => {
  const k401Balance = 400_000;
  const config = makeK401RmdConfig({ birthDate: '1959-01-01', k401Balance });
  const { sim } = loadToolsetScenario(config);
  const savingsBefore = sim.state.usSavingsAccount.balance;
  sim.stepTo(new Date(Date.UTC(2032, 11, 31)));
  const expectedRmd = Math.round(k401Balance / 26.5 * 100) / 100;
  assert.strictEqual(sim.state.usSavingsAccount.balance, savingsBefore + expectedRmd,
    'RMD proceeds should be credited to US savings');
});

test('EVT-40 (401k): 401(k) RMD is fully taxable as ordinary income', () => {
  const k401Balance = 400_000;
  const config = makeK401RmdConfig({ birthDate: '1959-01-01', k401Balance });
  const { sim } = loadToolsetScenario(config);
  sim.stepTo(new Date(Date.UTC(2032, 11, 31)));
  const expectedRmd = Math.round(k401Balance / 26.5 * 100) / 100;
  // Settle runs after the RMD and resets YTD (design 34 §13) — assert taxability
  // on the settlement's captured gross ordinary income.
  const settle = sim.journal.journal.find(e =>
    e.action?.type === 'US_TAX_SETTLE_APPLY' && new Date(e.date).getUTCFullYear() === 2032);
  assert.strictEqual(settle?.action?.data?.taxDetail?.inputs?.grossOrdinaryIncome, expectedRmd,
    '401(k) RMD should be fully taxed as US ordinary income in its year');
});

test('EVT-40 (401k): 401(k) RMD uses age-73 period in first year and age-74 in second', () => {
  const k401Balance = 400_000;
  const config = makeK401RmdConfig({ birthDate: '1959-01-01', k401Balance });
  const { sim } = loadToolsetScenario(config);

  // End of 2032 — person is 73 (distribution period 26.5)
  sim.stepTo(new Date(Date.UTC(2032, 11, 31)));
  const rmd73      = Math.round(k401Balance / 26.5 * 100) / 100;
  const balAfter73 = k401Balance - rmd73;
  assert.strictEqual(sim.state.k401Account.balance, balAfter73);

  // End of 2033 — person is 74 (distribution period 25.5)
  sim.stepTo(new Date(Date.UTC(2033, 11, 31)));
  const rmd74 = Math.round(balAfter73 / 25.5 * 100) / 100;
  assert.strictEqual(sim.state.k401Account.balance, balAfter73 - rmd74,
    'second RMD should use age-74 distribution period');
});

// ─── RMD applicable age by birth year (SECURE 2.0, §401(a)(9)(C)(v)) ──────────

test('usRmdApplicableAge: 73 through the 1959 cohort, 75 from 1960, 73 when unknown', async () => {
  const { usRmdApplicableAge } = await import('../../src/finance/account-rules/us/us-rmd-uniform-table.js');
  assert.equal(usRmdApplicableAge('1951-03-01'), 73);
  assert.equal(usRmdApplicableAge('1959-12-31'), 73, '1959 meets both clauses on the text; the model uses 73');
  assert.equal(usRmdApplicableAge('1960-01-01'), 75);
  assert.equal(usRmdApplicableAge(new Date(Date.UTC(1978, 3, 15))), 75);
  assert.equal(usRmdApplicableAge(null), 73);
  assert.equal(usRmdApplicableAge('not a date'), 73);
});

test('EVT-40: an owner born 1960 takes no IRA RMD at 73 or 74; the first is at 75 (period 24.6)', () => {
  // Born 1960-01-01 → 73 in 2033, 74 in 2034, 75 in 2035.
  const iraBalance = 500_000;
  const { sim } = loadToolsetScenario(makeRmdConfig({ birthDate: '1960-01-01', iraBalance }));
  sim.stepTo(new Date(Date.UTC(2034, 11, 31)));
  assert.strictEqual(sim.state.iraAccount.balance, iraBalance, 'no RMD at 73 or 74');
  sim.stepTo(new Date(Date.UTC(2035, 11, 31)));
  assert.strictEqual(sim.state.iraAccount.balance, iraBalance - Math.round(iraBalance / 24.6 * 100) / 100,
    'first RMD at 75 uses the age-75 Uniform Lifetime period');
});

test('EVT-40 (401k): an owner born 1960 takes no 401(k) RMD at 73 or 74; the first is at 75', () => {
  const k401Balance = 400_000;
  const { sim } = loadToolsetScenario(makeK401RmdConfig({ birthDate: '1960-01-01', k401Balance }));
  sim.stepTo(new Date(Date.UTC(2034, 11, 31)));
  assert.strictEqual(sim.state.k401Account.balance, k401Balance, 'no RMD at 73 or 74');
  sim.stepTo(new Date(Date.UTC(2035, 11, 31)));
  assert.strictEqual(sim.state.k401Account.balance, k401Balance - Math.round(k401Balance / 24.6 * 100) / 100);
});

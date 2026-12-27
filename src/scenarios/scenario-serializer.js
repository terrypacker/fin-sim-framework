/*
 * Copyright (c) 2026 Terry Packer.
 *
 * Licensed under the Apache License, Version 2.0 (the "License");
 * you may not use this file except in compliance with the License.
 * You may obtain a copy of the License at
 *
 *     http://www.apache.org/licenses/LICENSE-2.0
 */



import { RETIRED_REDUCER_TYPES } from './retired-strategies.js';
import {
  ActionDefinition,
  Action, FieldAction, FieldValueAction, AmountAction, ScriptedAction,
} from '../simulation-framework/actions.js';
import { SECURITY_FIELDS } from '../finance/holdings/security.js';
import { ACCOUNT_ROLES }  from '../finance/state/account-roles.js';
import { Person, PAYROLL_ELECTION_FIELDS } from '../finance/person.js';
import { Account, CheckingAccount, SavingsAccount, LoanAccount, OffsetAccount } from '../finance/assets/account.js';
import {
  InvestmentAccount, BrokerageAccount, FourOhOneKAccount,
  RothAccount, TraditionalIRAAccount, SuperannuationAccount, MsbsAccount, MSBS_FIELDS,
  reconcileLedgerToBalance,
} from '../finance/assets/investment-account.js';
import { supportsEarlyWithdrawal } from '../finance/account-rules/us/us-early-withdrawal-rules.js';
import { Holding } from '../finance/holdings/holding.js';
import { rescaleHoldingsToBalance, holdingsOutOfSync } from '../finance/holdings/holding-utils.js';
import { RealProperty }  from '../finance/assets/real-property.js';
import { Collectible }   from '../finance/assets/collectible.js';
import { CompanyEquity } from '../finance/assets/company-equity.js';
import { Bequest }       from '../finance/assets/bequest.js';
import { serializeInheritanceMeta, applyInheritanceMeta } from '../finance/assets/inheritance-meta.js';

// ─── Framework classes ──────────────────────────────────────────────────────
import { HandlerEntry }   from '../simulation-framework/handlers.js';
import { OneOffEvent }    from '../simulation-framework/events/one-off-event.js';
import { EventSeries }    from '../simulation-framework/events/event-series.js';
import {
  NoOpReducer, FieldReducer, MetricReducer, BalanceSnapshotReducer,
  FieldValueReducer, ArrayReducer, NumericSumReducer, MultiplicativeReducer,
  ScriptedReducer, AccountTransactionReducer, AccountServiceReducer,
} from '../simulation-framework/reducers.js';

// ─── Finance handler classes ────────────────────────────────────────────────
import { UsSavingsInterestMonthlyHandler }              from '../finance/handlers/us-savings-interest-handler.js';
import { MonthlyExpensesHandler }                       from '../finance/handlers/monthly-expenses-handler.js';
import { SpendingRefillHandler }                        from '../finance/handlers/spending-refill-handler.js';
import { UsTaxInstalmentHandler, AuTaxInstalmentHandler,
         UsTaxInstalmentDebitReducer, AuTaxInstalmentDebitReducer,
         UsTaxRefundCreditReducer, AuTaxRefundCreditReducer }
  from '../finance/tax/tax-instalment-classes.js';
import { HouseRunningCostHandler }                      from '../finance/handlers/house-running-cost-handler.js';
import { RealPropertyRepairTickHandler }                from '../finance/handlers/real-property-repair-tick-handler.js';
import { HouseRepairApplyReducer }                      from '../finance/reducers/house-repair-apply-reducer.js';
import { PayrollHandler }                               from '../finance/handlers/payroll-handler.js';
// IntlTransferToUsHandler / IntlTransferToAuHandler kept for deserializing saved scenarios.
import { IntlTransferToUsHandler, IntlTransferToAuHandler } from '../finance/handlers/intl-transfer-handlers.js';
import { FxTransferToHandler }       from '../finance/fx/fx-transfer-handler.js';
import { FxTickHandler }             from '../finance/fx/fx-tick-handler.js';
import {
  AuSavingsInterestHandler, AuFixedIncomeInterestMonthlyHandler,
  FixedIncomeInterestHandler, SuperEarningsHandler,
  IntlRothEarningsHandler, IntlIraEarningsHandler, IntlK401EarningsHandler,
  IntlUsStockEarningsHandler, IntlAuStockEarningsHandler, IntlAuStockDividendHandler,
} from '../finance/handlers/earnings-handlers.js';
import { DividendScheduledHandler }       from '../finance/handlers/dividend-scheduled-handler.js';
import { BondCouponScheduledHandler }     from '../finance/handlers/bond-coupon-handler.js';
import { CashSleeveInterestHandler }       from '../finance/handlers/cash-sleeve-interest-handler.js';
import { BondSleeveCouponHandler }         from '../finance/handlers/bond-sleeve-coupon-handler.js';
import { BondAccretionHandler }            from '../finance/handlers/bond-accretion-handler.js';
import { ChangeResidencyHandler }         from '../finance/handlers/change-residency-handler.js';
import { ChangeStateResidencyHandler }    from '../finance/handlers/change-state-residency-handler.js';
import { OutOfFundsHandler }              from '../finance/handlers/out-of-funds-handler.js';
import { MonthlySocialSecurityHandler }   from '../finance/handlers/monthly-social-security-handler.js';
import { MortalityHandler }              from '../finance/handlers/mortality-handler.js';
import { LateLifeCareHandler }          from '../finance/spending/strategies/late-life-care-handler.js';
import { LateLifeCareApplyReducer }     from '../finance/spending/strategies/late-life-care-apply-reducer.js';

// ─── Finance reducer classes ────────────────────────────────────────────────
import { UsSavingsInterestCreditReducer } from '../finance/reducers/us-savings-interest-credit-reducer.js';
import { ExpenseDebitReducer }            from '../finance/reducers/expense-debit-reducer.js';
import { ReplenishSavingsReducer }        from '../finance/reducers/replenish-savings-reducer.js';
import { IntlTransferApplyReducer, IntlTransferRecordReducer }       from '../finance/reducers/intl-transfer-apply-reducer.js';
import { FxTransferApplyReducer }        from '../finance/fx/fx-transfer-apply-reducer.js';
import { FxRefreshReducer }              from '../finance/fx/fx-refresh-reducer.js';
import { FxProcessReducer }              from '../finance/fx/fx-process-reducer.js';
import { FxPppReducer }                  from '../finance/fx/fx-ppp-reducer.js';
import { AuCgtDeemedSale2027Reducer }    from '../finance/tax/au/au-cgt-deemed-sale-2027.js';
import { FxStepApplyReducer }            from '../finance/fx/fx-step-apply-reducer.js';
import { StockDividendCashApplyReducer }  from '../finance/reducers/stock-dividend-cash-apply-reducer.js';
import { BondCouponCashApplyReducer }     from '../finance/reducers/bond-coupon-cash-apply-reducer.js';
import { CashSleeveInterestApplyReducer } from '../finance/reducers/cash-sleeve-interest-apply-reducer.js';
import { BondSleeveCouponApplyReducer } from '../finance/reducers/bond-sleeve-coupon-apply-reducer.js';
import { BondAccretionApplyReducer }    from '../finance/reducers/bond-accretion-apply-reducer.js';
import { ChangeResidencyApplyReducer }    from '../finance/reducers/change-residency-apply-reducer.js';
import { AuCgtEventI1Handler, AuCgtI1ApplyReducer } from '../finance/tax/au/au-cgt-event-i1.js';
import { PficMtmYearEndHandler, PficMtmApplyReducer, PficMtmBookReducer, PficArrivalApplyReducer } from '../finance/tax/us/pfic-mtm.js';
import { ChangeStateResidencyApplyReducer } from '../finance/reducers/change-state-residency-apply-reducer.js';
import { PersonDiedApplyReducer }        from '../finance/reducers/person-died-apply-reducer.js';
import { SocialSecuritySurvivorApplyReducer } from '../finance/reducers/social-security-survivor-apply-reducer.js';
import { SsEntitlementApplyReducer } from '../finance/reducers/ss-entitlement-apply-reducer.js';
import { AccountRetitleApplyReducer }    from '../finance/reducers/account-retitle-apply-reducer.js';
import { SuperDeathBenefitApplyReducer } from '../finance/reducers/super-death-benefit-apply-reducer.js';
import { ScenarioCompleteReducer }       from '../finance/reducers/scenario-complete-reducer.js';
import { SetOutOfFundsDateReducer }       from '../finance/reducers/set-out-of-funds-date-reducer.js';
import { AccumulateDeficitReducer }       from '../finance/reducers/accumulate-deficit-reducer.js';
import { AccumulateTaxesPaidReducer }     from '../finance/reducers/accumulate-taxes-paid-reducer.js';
import { AccumulateConsumptionReducer }   from '../finance/reducers/accumulate-consumption-reducer.js';
import { AccumulateConsumptionUtilityReducer } from '../finance/reducers/accumulate-consumption-utility-reducer.js';
import { OutOfFundsReducer }             from '../finance/reducers/out-of-funds-reducer.js';
import { InflationAdjustReducer }        from '../finance/reducers/inflation-adjust-reducer.js';
import { SpendingStrategyApplyReducer }  from '../finance/spending/spending-strategy-apply-reducer.js';
import { RegimeAwareSpendingReducer }    from '../finance/spending/strategies/regime-aware-spending-reducer.js';
import { EconomicShockHandler }          from '../finance/economic-regimes/economic-shock-handler.js';
import { EconomicRecoveryTickHandler }   from '../finance/economic-regimes/economic-recovery-tick-handler.js';
import { RegimeApplyReducer }            from '../finance/economic-regimes/regime-apply-reducer.js';
import { PrimeRelinkReducer }            from '../finance/economic-regimes/prime-relink-reducer.js';
import { AddRegimeReducer }              from '../finance/economic-regimes/add-regime-reducer.js';
import { RemoveRegimeReducer }           from '../finance/economic-regimes/remove-regime-reducer.js';
import { RevalueAssetReducer }           from '../finance/economic-regimes/revalue-asset-reducer.js';
import { BondPriceAdjustReducer }        from '../finance/economic-regimes/bond-price-adjust-reducer.js';
import { BondMaturityReducer, BondMaturityHandler } from '../finance/economic-regimes/bond-maturity-reducer.js';
import { YieldCurveReducer }             from '../finance/economic-regimes/yield-curve-reducer.js';
import { YieldCurveStepReducer }         from '../finance/economic-regimes/yield-curve-step-reducer.js';
import { YieldCurveTickHandler }         from '../finance/economic-regimes/yield-curve-tick-handler.js';
import { EquityReturnReducer }           from '../finance/economic-regimes/equity-return-reducer.js';
import { EquityAnchorReducer }           from '../finance/economic-regimes/equity-anchor.js';
import { StartingRatesReducer }          from '../finance/economic-regimes/starting-rates.js';
import { EquityReturnStepReducer }       from '../finance/economic-regimes/equity-return-step-reducer.js';
import { MarketIndexReducer, MarketIndexStepHandler } from '../finance/economic-regimes/market-index.js';
import { EquityYearOpenHandler }         from '../finance/economic-regimes/equity-year-open.js';
import { HedgeYearEndHandler, HedgeYearEndReducer } from '../finance/fx/hedge-year-end.js';
import { EquityReturnTickHandler }       from '../finance/economic-regimes/equity-return-tick-handler.js';
import { PropertyReturnStepReducer }     from '../finance/economic-regimes/property-return-step-reducer.js';
import { PropertyReturnTickHandler }     from '../finance/economic-regimes/property-return-tick-handler.js';
import { InflationTickHandler }          from '../finance/economic-regimes/inflation-tick-handler.js';
import { InflationStepReducer }          from '../finance/economic-regimes/inflation-step-reducer.js';
import { InflationPathReducer }          from '../finance/economic-regimes/inflation-path-reducer.js';
import { AssetAppreciationHandler, AssetAppreciateReducer } from '../finance/handlers/asset-appreciation-handler.js';

// ─── Tax infrastructure ─────────────────────────────────────────────────────
import { UsPeriodAdvanceHandler, AuPeriodAdvanceHandler, UsPeriodAdvanceReducer, AuPeriodAdvanceReducer } from '../finance/tax/period-advance-classes.js';
import { UsTaxSettleHandler, AuTaxSettleHandler, UsTaxSettleApplyReducer, AuTaxSettleApplyReducer, UsTaxPaymentDebitReducer, AuTaxPaymentDebitReducer } from '../finance/tax/tax-settle-classes.js';
import { UsTaxFileHandler, UsTaxFileApplyReducer } from '../finance/tax/us/tax-file-classes.js';
import { DynamicTaxReducer }  from '../finance/tax/dynamic-tax-reducer.js';
import { StateTaxSettleHandler, StateTaxSettleApplyReducer, StateTaxPaymentDebitReducer, StateTaxRefundCreditReducer } from '../finance/tax/state/state-tax-settle-classes.js';
import { StateIncomeClassificationReducer } from '../finance/tax/state/state-income-classification.js';

// ─── US account-module handlers and reducers ────────────────────────────────
import {
  RothContributionHandler, RothWithdrawalContributionsHandler,
  RothWithdrawalEarningsHandler, RothEarningsHandler,
  RothContributionApplyReducer, RothWithdrawalContribApplyReducer,
  RothWithdrawalEarningsApplyReducer, RothEarningsApplyReducer,
} from '../finance/account-rules/us/roth-classes.js';
import {
  IraContributionHandler, IraWithdrawalContributionsHandler,
  IraWithdrawalEarningsHandler, IraEarningsHandler,
  IraContributionApplyReducer, IraWithdrawalContribApplyReducer,
  IraWithdrawalEarningsApplyReducer, IraEarningsApplyReducer,
} from '../finance/account-rules/us/ira-classes.js';
import {
  K401ContributionHandler, K401EarningsHandler, K401WithdrawalHandler, K401AnnualRmdHandler,
  K401ContributionApplyReducer, K401EarningsApplyReducer, K401WithdrawalApplyReducer,
  K401RmdApplyReducer,
  K401ToIraConversionHandler, K401ToIraConversionApplyReducer,
} from '../finance/account-rules/us/k401-classes.js';
import {
  FixedIncomeContributionHandler, FixedIncomeWithdrawalHandler, FixedIncomeEarningsHandler,
  StockContributionHandler, StockDividendHandler, StockEarningsHandler, StockWithdrawalHandler,
  FixedIncomeContributionApplyReducer, FixedIncomeWithdrawalApplyReducer, FixedIncomeEarningsApplyReducer,
  StockContributionApplyReducer, StockDividendApplyReducer, BondCouponApplyReducer, StockEarningsApplyReducer, StockWithdrawalApplyReducer,
} from '../finance/account-rules/us/us-brokerage-classes.js';
import { UsHouseSaleHandler, UsHouseSaleApplyReducer }     from '../finance/account-rules/us/us-real-property-classes.js';
import {
  SsIncomeHandler, WagesIncomeHandler, WagesWithheldHandler,
  SeIncomeUsHandler, BonusHandler, CompanySaleHandler, BusinessIncomeHandler,
  SsIncomeApplyReducer, WagesIncomeApplyReducer, WagesWithheldApplyReducer,
  SeIncomeUsApplyReducer, BonusApplyReducer, CompanySaleApplyReducer, BusinessIncomeApplyReducer,
} from '../finance/account-rules/us/us-income-classes.js';
import {
  CollectibleSaleHandler, CollectibleValueChangeHandler,
  CollectibleSaleApplyReducer, CollectibleValueChangeApplyReducer,
} from '../finance/account-rules/us/us-collectible-classes.js';
import {
  IraRolloverWithdrawalHandler, IraRmdHandler, IraAnnualRmdHandler,
  IraRolloverWithdrawalApplyReducer, IraRmdApplyReducer,
} from '../finance/account-rules/us/ira-rollover-classes.js';
import { RmdBasisRecordReducer } from '../finance/account-rules/us/rmd-basis.js';
import {
  RothRolloverContributionHandler,
  RothRolloverWithdrawalContributionsHandler, RothRolloverWithdrawalEarningsHandler,
  RothRolloverContributionApplyReducer,
  RothRolloverWithdrawalContribApplyReducer, RothRolloverWithdrawalEarningsApplyReducer,
} from '../finance/account-rules/us/roth-rollover-classes.js';
import {
  RothConversionHandler, RothConversionPolicyHandler,
  RothConversionApplyReducer,
} from '../finance/account-rules/us/roth-conversion-classes.js';
import {
  EarlyWithdrawalPolicyHandler, ScheduledEarlyWithdrawalApplyReducer,
} from '../finance/account-rules/us/early-withdrawal-classes.js';

// ─── AU account-module handlers and reducers ────────────────────────────────
import {
  AuSavingsContributionHandler, AuSavingsWithdrawalHandler, AuSavingsEarningsHandler,
  AuSavingsContributionApplyReducer, AuSavingsWithdrawalApplyReducer, AuSavingsEarningsApplyReducer,
} from '../finance/account-rules/au/au-savings-classes.js';
import {
  SuperContributionHandler, SuperWithdrawalContributionsHandler,
  SuperWithdrawalEarningsHandler, SuperEarningsDirectHandler,
  SuperContributionApplyReducer, SuperSacrificeApplyReducer,
  SuperNonConcessionalApplyReducer, AuSuperCapsAccumulateReducer,
  SuperWithdrawalContribApplyReducer,
  SuperWithdrawalEarningsApplyReducer, SuperEarningsApplyReducer, SuperCapitalGainApplyReducer,
} from '../finance/account-rules/au/au-super-classes.js';
import {
  AuDividendFrankedResidentHandler, AuDividendFrankedNonResidentHandler,
  AuDividendUnfrankedResidentHandler, AuDividendUnfrankedNonResidentHandler,
  AuStockEarningsHandler, AuStockWithdrawalHandler,
  AuDividendFrankedResidentApplyReducer, AuDividendFrankedNonResidentApplyReducer,
  AuDividendFrankedResidentCashApplyReducer, AuDividendFrankedNonResidentCashApplyReducer,
  AuDividendUnfrankedResidentCashApplyReducer, AuDividendUnfrankedNonResidentCashApplyReducer,
  AuDividendUnfrankedResidentApplyReducer, AuDividendUnfrankedNonResidentApplyReducer,
  AuStockEarningsApplyReducer, AuStockWithdrawalApplyReducer,
} from '../finance/account-rules/au/au-brokerage-classes.js';
import { AuHouseSaleHandler, AuHouseSaleApplyReducer } from '../finance/account-rules/au/au-real-property-classes.js';
import { AuSeIncomeHandler, AuSeIncomeApplyReducer, AuWagesIncomeApplyReducer }   from '../finance/account-rules/au/au-income-classes.js';
import { AuFixedIncomeEarningsApplyReducer }            from '../finance/account-rules/au/au-fixed-income-classes.js';
import {
  AuMortgagePaymentHandler, AuMortgagePaymentApplyReducer,
} from '../finance/account-rules/mortgage-payment-classes.js';
import { LoanPaymentHandler, UsLoanPaymentHandler, AuLoanPaymentHandler, LoanPaymentApplyReducer,
         LOAN_RATE_TERM_FIELDS, loanRateTerms } from '../finance/account-rules/loan-classes.js';

// ─── Holdings substrate (design 25) ─────────────────────────────────────────
import {
  HoldingTransactAction, HoldingRevalueAction, HoldingSetBasisAction,
  HoldingSplitAction, HoldingRetitleAction, HOLDING_ACTION_ENTRIES,
} from '../finance/holdings/holding-actions.js';
import {
  HoldingTransactReducer, HoldingRevalueReducer, HoldingSetBasisReducer,
  HoldingSplitReducer, HoldingRetitleReducer,
} from '../finance/holdings/holding-reducers.js';
import { toSaleDate, yearToIsoDate, migrateYearFieldsToDates } from './year-date-migration.js';

/**
 * All known handler / reducer / action classes.
 * Registered into the TypeRegistry before deserialization when the registry
 * has not already been populated by ScenarioCompiler (e.g. in legacy roundtrip
 * scenarios and unit tests that call deserializeGraph directly).
 */
const _ALL_CLASSES = [
  // Framework actions
  Action, FieldAction, FieldValueAction, AmountAction, ScriptedAction,
  // Holdings actions + reducers (design 25)
  HoldingTransactAction, HoldingRevalueAction, HoldingSetBasisAction,
  HoldingSplitAction, HoldingRetitleAction,
  HoldingTransactReducer, HoldingRevalueReducer, HoldingSetBasisReducer,
  HoldingSplitReducer, HoldingRetitleReducer,
  // Framework handlers
  HandlerEntry,
  // Framework reducers
  NoOpReducer, FieldReducer, MetricReducer, BalanceSnapshotReducer,
  FieldValueReducer, ArrayReducer, NumericSumReducer, MultiplicativeReducer,
  ScriptedReducer, AccountTransactionReducer, AccountServiceReducer,
  // Finance handlers
  UsSavingsInterestMonthlyHandler, MonthlyExpensesHandler, SpendingRefillHandler, HouseRunningCostHandler, RealPropertyRepairTickHandler, HouseRepairApplyReducer,
  PayrollHandler,
  IntlTransferToUsHandler, IntlTransferToAuHandler, FxTransferToHandler, FxTickHandler,
  AuSavingsInterestHandler, AuFixedIncomeInterestMonthlyHandler,
  FixedIncomeInterestHandler, SuperEarningsHandler,
  IntlRothEarningsHandler, IntlIraEarningsHandler, IntlK401EarningsHandler,
  IntlUsStockEarningsHandler, IntlAuStockEarningsHandler, IntlAuStockDividendHandler,
  DividendScheduledHandler, BondCouponScheduledHandler, CashSleeveInterestHandler, BondSleeveCouponHandler, BondAccretionHandler, ChangeResidencyHandler, AuCgtEventI1Handler, ChangeStateResidencyHandler, OutOfFundsHandler, MonthlySocialSecurityHandler,
  MortalityHandler, LateLifeCareHandler,
  AuMortgagePaymentHandler,
  UsPeriodAdvanceHandler, AuPeriodAdvanceHandler,
  UsTaxSettleHandler, AuTaxSettleHandler, StateTaxSettleHandler, UsTaxFileHandler,
  UsTaxInstalmentHandler, AuTaxInstalmentHandler,
  UsTaxInstalmentDebitReducer, AuTaxInstalmentDebitReducer,
  UsTaxRefundCreditReducer, AuTaxRefundCreditReducer,
  RothContributionHandler, RothWithdrawalContributionsHandler,
  RothWithdrawalEarningsHandler, RothEarningsHandler,
  IraContributionHandler, IraWithdrawalContributionsHandler,
  IraWithdrawalEarningsHandler, IraEarningsHandler,
  K401ContributionHandler, K401EarningsHandler, K401WithdrawalHandler, K401AnnualRmdHandler,
  K401ToIraConversionHandler,
  FixedIncomeContributionHandler, FixedIncomeWithdrawalHandler, FixedIncomeEarningsHandler,
  StockContributionHandler, StockDividendHandler, StockEarningsHandler, StockWithdrawalHandler,
  UsHouseSaleHandler,
  SsIncomeHandler, WagesIncomeHandler, WagesWithheldHandler,
  SeIncomeUsHandler, BonusHandler, CompanySaleHandler, BusinessIncomeHandler,
  CollectibleSaleHandler, CollectibleValueChangeHandler,
  IraRolloverWithdrawalHandler, IraRmdHandler, IraAnnualRmdHandler,
  RothRolloverContributionHandler,
  RothRolloverWithdrawalContributionsHandler, RothRolloverWithdrawalEarningsHandler,
  RothConversionHandler, RothConversionPolicyHandler,
  EarlyWithdrawalPolicyHandler,
  AuSavingsContributionHandler, AuSavingsWithdrawalHandler, AuSavingsEarningsHandler,
  SuperContributionHandler, SuperWithdrawalContributionsHandler,
  SuperWithdrawalEarningsHandler, SuperEarningsDirectHandler,
  AuDividendFrankedResidentHandler, AuDividendFrankedNonResidentHandler,
  AuDividendUnfrankedResidentHandler, AuDividendUnfrankedNonResidentHandler,
  AuStockEarningsHandler, AuStockWithdrawalHandler,
  AuHouseSaleHandler, AuSeIncomeHandler,
  // Finance reducers
  UsSavingsInterestCreditReducer, ExpenseDebitReducer, ReplenishSavingsReducer,
  IntlTransferApplyReducer, IntlTransferRecordReducer, FxTransferApplyReducer, FxRefreshReducer,
  FxProcessReducer, FxStepApplyReducer, FxPppReducer,
  StockDividendCashApplyReducer, BondCouponCashApplyReducer, CashSleeveInterestApplyReducer, BondSleeveCouponApplyReducer, BondAccretionApplyReducer, ChangeResidencyApplyReducer, AuCgtI1ApplyReducer, ChangeStateResidencyApplyReducer,
  PersonDiedApplyReducer, SocialSecuritySurvivorApplyReducer, SsEntitlementApplyReducer, AccountRetitleApplyReducer, SuperDeathBenefitApplyReducer, ScenarioCompleteReducer,
  LateLifeCareApplyReducer,
  SetOutOfFundsDateReducer, AccumulateDeficitReducer, AccumulateTaxesPaidReducer, AccumulateConsumptionReducer,
  AccumulateConsumptionUtilityReducer,
  OutOfFundsReducer, InflationAdjustReducer, AuCgtDeemedSale2027Reducer,
  SpendingStrategyApplyReducer, RegimeAwareSpendingReducer,
  UsPeriodAdvanceReducer, AuPeriodAdvanceReducer,
  UsTaxSettleApplyReducer, AuTaxSettleApplyReducer,
  UsTaxFileApplyReducer,
  UsTaxPaymentDebitReducer, AuTaxPaymentDebitReducer,
  DynamicTaxReducer,
  StateTaxSettleApplyReducer, StateTaxPaymentDebitReducer, StateTaxRefundCreditReducer, StateIncomeClassificationReducer,
  RothContributionApplyReducer, RothWithdrawalContribApplyReducer,
  RothWithdrawalEarningsApplyReducer, RothEarningsApplyReducer,
  IraContributionApplyReducer, IraWithdrawalContribApplyReducer,
  IraWithdrawalEarningsApplyReducer, IraEarningsApplyReducer,
  K401ContributionApplyReducer, K401EarningsApplyReducer, K401WithdrawalApplyReducer,
  K401RmdApplyReducer, K401ToIraConversionApplyReducer,
  FixedIncomeContributionApplyReducer, FixedIncomeWithdrawalApplyReducer, FixedIncomeEarningsApplyReducer,
  StockContributionApplyReducer, StockDividendApplyReducer, BondCouponApplyReducer, StockEarningsApplyReducer, StockWithdrawalApplyReducer,
  UsHouseSaleApplyReducer,
  SsIncomeApplyReducer, WagesIncomeApplyReducer, WagesWithheldApplyReducer,
  SeIncomeUsApplyReducer, BonusApplyReducer, CompanySaleApplyReducer, BusinessIncomeApplyReducer,
  CollectibleSaleApplyReducer, CollectibleValueChangeApplyReducer,
  IraRolloverWithdrawalApplyReducer, IraRmdApplyReducer, RmdBasisRecordReducer,
  RothRolloverContributionApplyReducer,
  RothRolloverWithdrawalContribApplyReducer, RothRolloverWithdrawalEarningsApplyReducer,
  RothConversionApplyReducer,
  ScheduledEarlyWithdrawalApplyReducer,
  AuSavingsContributionApplyReducer, AuSavingsWithdrawalApplyReducer, AuSavingsEarningsApplyReducer,
  AuFixedIncomeEarningsApplyReducer,
  SuperContributionApplyReducer, SuperSacrificeApplyReducer,
  SuperNonConcessionalApplyReducer, AuSuperCapsAccumulateReducer,
  SuperWithdrawalContribApplyReducer,
  SuperWithdrawalEarningsApplyReducer, SuperEarningsApplyReducer, SuperCapitalGainApplyReducer,
  AuDividendFrankedResidentApplyReducer, AuDividendFrankedNonResidentApplyReducer,
  AuDividendFrankedResidentCashApplyReducer, AuDividendFrankedNonResidentCashApplyReducer,
  AuDividendUnfrankedResidentCashApplyReducer, AuDividendUnfrankedNonResidentCashApplyReducer,
  AuDividendUnfrankedResidentApplyReducer, AuDividendUnfrankedNonResidentApplyReducer,
  AuStockEarningsApplyReducer, AuStockWithdrawalApplyReducer,
  AuHouseSaleApplyReducer, AuSeIncomeApplyReducer, AuWagesIncomeApplyReducer,
  AuMortgagePaymentApplyReducer,
  // Loan (liability) accounts (design 54)
  LoanPaymentHandler, UsLoanPaymentHandler, AuLoanPaymentHandler, LoanPaymentApplyReducer,
  // Economic regime handlers and reducers
  EconomicShockHandler, EconomicRecoveryTickHandler, YieldCurveTickHandler, EquityReturnTickHandler,
  PropertyReturnTickHandler, InflationTickHandler, InflationStepReducer, InflationPathReducer,
  RegimeApplyReducer, PrimeRelinkReducer, AddRegimeReducer, RemoveRegimeReducer, RevalueAssetReducer,
  BondPriceAdjustReducer, BondMaturityReducer, YieldCurveReducer, YieldCurveStepReducer,
  EquityReturnReducer, EquityReturnStepReducer, MarketIndexReducer, PropertyReturnStepReducer,
  EquityAnchorReducer, StartingRatesReducer,
  // Design 127 — a MONTHLY graph's month-end index step and 1 January carrier; design 120's
  // hedge stamp, which a monthly graph schedules every month-end.
  MarketIndexStepHandler, EquityYearOpenHandler, HedgeYearEndHandler, HedgeYearEndReducer, BondMaturityHandler,
  // Design 150 — the §1296 year end.
  PficMtmYearEndHandler, PficMtmApplyReducer, PficMtmBookReducer, PficArrivalApplyReducer,
  // Asset appreciation (design 28)
  AssetAppreciationHandler, AssetAppreciateReducer,
];

/**
 * Module-level fallback map: populated once on first use, covering all classes
 * known to this serializer. Used when no TypeRegistry is available (e.g. direct
 * unit-test calls to _makeHandler / _makeReducer / _makeAction).
 */
let _fallbackMap = null;
function _getFallbackMap() {
  if (!_fallbackMap) {
    _fallbackMap = new Map();
    for (const ctor of _ALL_CLASSES) {
      if (ctor.type) _fallbackMap.set(ctor.type, ctor);
    }
  }
  return _fallbackMap;
}

/**
 * Ensure every known handler / reducer / action class is registered in the
 * TypeRegistry. Idempotent — safe to call even when toolsets already
 * populated it via ScenarioCompiler.
 */
function _populateRegistry(typeRegistry) {
  if (!typeRegistry) return;
  for (const ctor of _ALL_CLASSES) {
    typeRegistry.registerClass(ctor);
  }
  // Framework-owned action type entries (holdings substrate).
  // Toolset-owned entries are registered separately by ScenarioCompiler via
  // typeRegistry.registerToolset().
  for (const entry of HOLDING_ACTION_ENTRIES) {
    typeRegistry.registerActionType(entry);
  }
}

function _lookupCtor(typeName, services) {
  return services?.typeRegistry?.get(typeName) ?? _getFallbackMap().get(typeName) ?? null;
}

/**
 * Classes that once existed, were persisted into saved scenarios, and have since
 * been deleted — with the reason and the way out. Design 95 phase 6 retired the
 * three payroll handlers `PayrollHandler` replaced.
 *
 * Only the GRAPH-RESTORE branch of ScenarioLoader can reach these: a scenario that
 * carries a `toolsets` array is recompiled from the toolsets and its persisted
 * handler nodes are never deserialized, which is why every export written since the
 * toolsets shipped keeps loading. A pre-toolsets export still names them, and the
 * honest outcome there is a loud failure that says what happened — NOT a silent
 * skip, which on this particular set of handlers would drop the household's wages
 * and read as a scenario that simply earns nothing.
 */
const _RETIRED_TYPES = new Map([
  ['MonthlyWagesHandler',            'PayrollHandler (stage INCOME)'],
  ['UsRetirementContributionHandler','PayrollHandler (stage CONTRIBUTIONS)'],
  ['AuSuperGuaranteeHandler',        'PayrollHandler (stage CONTRIBUTIONS)'],
]);

/**
 * Classes deleted because nothing ever ran them (#499): registered on every Roth plan or
 * kept for old graphs, but no event they handle was ever scheduled. A graph that still
 * names one loses nothing when it is skipped, so the restore warns and goes on, where
 * `_RETIRED_TYPES` (which did run) refuses.
 */
const _REMOVED_DORMANT_TYPES = new Set([
  'RothRolloverEarningsHandler', 'RothRolloverEarningsApplyReducer',
  'UsMortgagePaymentHandler',    'UsMortgagePaymentApplyReducer',
]);

function _retiredTypeError(kind, typeName) {
  const replacement = _RETIRED_TYPES.get(typeName);
  if (!replacement) return new Error(`Unknown ${kind} type: ${typeName}`);
  return new Error(
    `Retired ${kind} type: ${typeName} (design 95 phase 6 — replaced by ${replacement}). ` +
    `This scenario predates the toolset compiler; open it in the workbench and use Rebuild, ` +
    `or add its toolsets, so the graph is compiled rather than restored.`);
}

/**
 * True when `node` looks like a record previously emitted by one of the
 * _serialize* helpers: a plain object (own prototype is Object.prototype) that
 * already carries a `__type` discriminator. Used by the _serialize* helpers to
 * remain idempotent — `serializeScenario` is sometimes called on a scenario
 * whose graph arrays were pre-serialized by `onSave`, and the live-instance
 * fields those helpers read (handlerClass, reducerType, handledEvents, …) are
 * absent on plain records, which would silently clobber data otherwise.
 */
function _isAlreadySerialized(node) {
  return node && typeof node === 'object' && typeof node.__type === 'string'
      && Object.getPrototypeOf(node) === Object.prototype;
}


/** The named fields of `obj` that are set (non-null), for deviation-only allowlists. */
function pickSetFields(obj, fields) {
  const out = {};
  for (const f of fields) if (obj?.[f] != null) out[f] = obj[f];
  return out;
}

export class ScenarioSerializer {

  /**
   * Canonicalize a sim start/end date to a full ISO 8601 string
   * (`YYYY-MM-DDTHH:mm:ss.sssZ`). Used by the scenario registry + serializer to
   * guarantee a single representation across:
   *   - Prebuilt registry entries (originally `Date` objects)
   *   - User scenarios in localStorage (round-tripped via JSON)
   *   - Downloaded JSON exports
   *
   * Returns null for null/undefined inputs and for unparseable strings. UI
   * inputs (`<input type="date">`) slice the first 10 characters; scenario
   * construction calls `new Date(isoString)` to obtain a real `Date`.
   *
   * @param {Date|string|null|undefined} d
   * @returns {string|null}
   */
  static toDateStr(d) {
    if (d == null) return null;
    if (d instanceof Date) {
      if (Number.isNaN(d.getTime())) return null;
      return d.toISOString();
    }
    const parsed = new Date(d);
    if (Number.isNaN(parsed.getTime())) return null;
    return parsed.toISOString();
  }

  static serializeScenario(scenario) {
    return {
      id: scenario.id,
      name: scenario.name,
      order: scenario.order,
      active: scenario.active,
      prebuilt: scenario.prebuilt,
      scenarioId:   scenario?.scenarioId ?? null,
      simStart: this.toDateStr(scenario.simStart),
      simEnd:   this.toDateStr(scenario.simEnd),
      persons:        (scenario.persons  ?? []).map(n => ScenarioSerializer._serializePerson(n)),
      accounts:       (scenario.accounts ?? []).map(n => ScenarioSerializer._serializeAccount(n)),
      realProperties: (scenario.realProperties ?? []).map(n => ScenarioSerializer._serializeRealProperty(n)),
      collectibles:   (scenario.collectibles ?? []).map(n => ScenarioSerializer._serializeCollectible(n)),
      companyEquities: (scenario.companyEquities ?? []).map(n => ScenarioSerializer._serializeCompanyEquity(n)),
      // design 94 §4 — instrument definitions. Emitted only when the scenario has any, so
      // every scenario saved before securities existed round-trips byte-for-byte and no
      // fixture gains an empty key (design 93 §5a's discipline).
      ...(scenario.securities?.length ? { securities: scenario.securities.map(n => ScenarioSerializer._serializeSecurity(n)) } : {}),
      // design 94 §7 — dated corporate actions. Plain authored data (no class, no id
      // graph), so it round-trips as itself; emitted only when present, so no scenario
      // saved before step 8 gains a key.
      ...(scenario.corporateActions?.length ? { corporateActions: scenario.corporateActions.map(a => ({ ...a })) } : {}),
      // design 116 — job spells, one flat row per job joined to its person by
      // `personId`. Plain authored data like `corporateActions`; emitted only when present,
      // so a scenario without jobs round-trips byte-for-byte.
      ...(scenario.jobs?.length ? { jobs: scenario.jobs.map(j => ({ ...j })) } : {}),
      // Dated one-off bonuses, joined to their person by `personId`; the job in force on
      // the date is the one paying it. Emitted only when present, like `jobs`.
      ...(scenario.bonuses?.length ? { bonuses: scenario.bonuses.map(b => ({ ...b })) } : {}),
      // Design 143 phase 1a — the household's residency moves, one flat row per move.
      ...(scenario.residencyMoves?.length
        ? { residencyMoves: scenario.residencyMoves.map(m => ({ ...m })) } : {}),
      // Design 144 phase 1 — the household's dependents, one flat row each. Emitted only when
      // present, so a plan without dependents round-trips byte-for-byte.
      ...(scenario.dependents?.length
        ? { dependents: scenario.dependents.map(d => ({ ...d })) } : {}),
      // Design 134 step 4b — business income (a Schedule F per year), joined by `personId`.
      ...(scenario.businessIncome?.length ? { businessIncome: scenario.businessIncome.map(b => ({ ...b })) } : {}),
      // Its MC paths (one row per farm path), joined by `businessIncomeId`.
      ...(scenario.businessIncomePaths?.length ? { businessIncomePaths: scenario.businessIncomePaths.map(p => ({ ...p })) } : {}),
      // Design 134 step 4g-3 (Q31): taxable income of the years before the run.
      ...(scenario.usPriorReturns?.length ? { usPriorReturns: scenario.usPriorReturns.map(r => ({ ...r })) } : {}),
      // Issue #891 — the first tax year's income before the plan starts, a table per country.
      ...(scenario.usIncomeToDate?.length ? { usIncomeToDate: scenario.usIncomeToDate.map(r => ({ ...r })) } : {}),
      ...(scenario.auIncomeToDate?.length ? { auIncomeToDate: scenario.auIncomeToDate.map(r => ({ ...r })) } : {}),
      // Design 134 — the farm records, flat id-joined tables of plain authored data.
      // Emitted only when present, so no household scenario gains a key.
      ...(scenario.farm ? { farm: structuredClone(scenario.farm) } : {}),
      bequests:       (scenario.bequests ?? []).map(n => ScenarioSerializer._serializeBequest(n)),
      events:   (scenario.events ?? []).map(n => ScenarioSerializer._serializeEvent(n)),
      handlers: (scenario.handlers ?? []).map(n => ScenarioSerializer._serializeHandler(n)),
      actions:  (scenario.actions ?? []).map(n => ScenarioSerializer._serializeAction(n)),
      reducers: (scenario.reducers ?? []).map(n => ScenarioSerializer._serializeReducer(n)),
      initialState: scenario.initialState ? structuredClone(scenario.initialState) : {},
      params:     scenario.params ?? [],
      toolsets:   scenario?.toolsets ?? [],
      watchlists: structuredClone(scenario.watchlists ?? []),
      // design 101 §8.1 — the active watchlist, and the migration marker: a scenario the
      // WatchlistModel has written always carries the key (null once every list is
      // deleted), one saved before never does. Carried only when present, so an older
      // scenario gains no key and its empty list still reads as "seed Overview".
      ...(Object.hasOwn(scenario, 'activeWatchlistId') ? { activeWatchlistId: scenario.activeWatchlistId ?? null } : {}),
      // Tombstones of deleted default records (design 55 follow-up) — carried so a
      // downloaded/re-imported JSON keeps deletions sticky across Rebuild.
      ...(scenario.deletedDefaults ? { deletedDefaults: scenario.deletedDefaults } : {}),
    };
  }

  /**
   * Capture the current state of the live service maps as a partial cfg slice
   * — persons, accounts, realProperties, collectibles plus the full
   * events/handlers/actions/reducers graph.
   *
   * Compose with `serializeScenario` when you need a complete cfg:
   *
   * ```js
   * const cfg = ScenarioSerializer.serializeScenario({
   *   ...ScenarioSerializer.snapshotServices(services),
   *   id, name, order, simStart, simEnd, initialState, params,
   * });
   * ```
   *
   * Design 15: the active scenario record is the source of truth, not the
   * services. This helper is the bridge for callers (the Save handler, tests)
   * that need to harvest in-flight service-map state into that record.
   *
   * @param {{ eventService, handlerService, actionService, reducerService,
   *           personService, accountService, realPropertyService, collectibleService }} services
   * @returns {{ persons, accounts, realProperties, collectibles,
   *             events, handlers, actions, reducers }}
   */
  static snapshotServices(services) {
    const {
      eventService, handlerService, actionService, reducerService,
      personService, accountService, realPropertyService, collectibleService, companyEquityService, bequestService,
    } = services;
    return {
      persons:        (personService?.getAll()         ?? []).map(n => ScenarioSerializer._serializePerson(n)),
      accounts:       (accountService?.getAll()        ?? []).map(n => ScenarioSerializer._serializeAccount(n)),
      realProperties: (realPropertyService?.getAll()   ?? []).map(n => ScenarioSerializer._serializeRealProperty(n)),
      collectibles:   (collectibleService?.getAll()    ?? []).map(n => ScenarioSerializer._serializeCollectible(n)),
      companyEquities: (companyEquityService?.getAll() ?? []).map(n => ScenarioSerializer._serializeCompanyEquity(n)),
      bequests:       (bequestService?.getAll()        ?? []).map(n => ScenarioSerializer._serializeBequest(n)),
      events:         (eventService?.getAll()          ?? []).map(n => ScenarioSerializer._serializeEvent(n)),
      handlers:       (handlerService?.getAll()        ?? []).map(n => ScenarioSerializer._serializeHandler(n)),
      actions:        (actionService?.getAll()         ?? []).map(n => ScenarioSerializer._serializeAction(n)),
      reducers:       (reducerService?.getAll()        ?? []).map(n => ScenarioSerializer._serializeReducer(n)),
    };
  }

  /**
   * Snapshot only the domain records (persons / accounts / real-properties /
   * collectibles) from the services — NOT the events/handlers/actions/reducers
   * graph. Used by the Rebuild path to harvest in-flight free-field edits (e.g.
   * currency, holdings, names) into the active cfg before ServiceRegistry.reset()
   * (design/32), without freezing the graph: omitting the graph keeps
   * ScenarioLoader on the toolset-recompile branch (a full snapshotServices()
   * would flip it to deserialize). Node-linked fields are still re-applied from
   * params by the compile-time node cascade, so each field comes from its single
   * owner.
   *
   * @param {{ personService, accountService, realPropertyService, collectibleService }} services
   * @returns {{ persons, accounts, realProperties, collectibles }}
   */
  static snapshotDomainRecords(services) {
    const { personService, accountService, realPropertyService, collectibleService, companyEquityService, bequestService } = services;
    return {
      persons:        (personService?.getAll()         ?? []).map(n => ScenarioSerializer._serializePerson(n)),
      accounts:       (accountService?.getAll()        ?? []).map(n => ScenarioSerializer._serializeAccount(n)),
      realProperties: (realPropertyService?.getAll()   ?? []).map(n => ScenarioSerializer._serializeRealProperty(n)),
      collectibles:   (collectibleService?.getAll()    ?? []).map(n => ScenarioSerializer._serializeCollectible(n)),
      companyEquities: (companyEquityService?.getAll() ?? []).map(n => ScenarioSerializer._serializeCompanyEquity(n)),
      bequests:       (bequestService?.getAll()        ?? []).map(n => ScenarioSerializer._serializeBequest(n)),
    };
  }

  /**
   * Load only the persons and accounts from a config into the services.
   * Used by the toolset path in WorkbenchApp when a custom JSON has persons/accounts
   * but no serialized events/handlers/actions/reducers.
   *
   * @param {object} config   - serialized scenario config (only persons/accounts are read)
   * @param {object} services - ServiceRegistry instance
   */
  static deserializePersonsAccounts(config, services) {
    // Records saved with a year field (design 117) are converted here too, so a caller that
    // deserializes without the loader cannot drop a sale, a move or a loan term silently.
    migrateYearFieldsToDates(config);
    const { personService, accountService, realPropertyService, collectibleService, companyEquityService, bequestService } = services;
    if (personService) {
      for (const d of (config.persons ?? [])) {
        const person = ScenarioSerializer._makePerson(d);
        personService.register(person);
      }
    }
    if (accountService) {
      for (const d of (config.accounts ?? [])) {
        const account = ScenarioSerializer._makeAccount(d);
        accountService.register(account);
      }
    }
    if (realPropertyService) {
      for (const d of (config.realProperties ?? [])) {
        const prop = ScenarioSerializer._makeRealProperty(d);
        realPropertyService.createProperty(prop);
      }
    }
    if (collectibleService) {
      for (const d of (config.collectibles ?? [])) {
        const col = ScenarioSerializer._makeCollectible(d);
        collectibleService.createCollectible(col);
      }
    }
    if (companyEquityService) {
      for (const d of (config.companyEquities ?? [])) {
        const eq = ScenarioSerializer._makeCompanyEquity(d);
        companyEquityService.createCompanyEquity(eq);
      }
    }
    if (bequestService) {
      for (const d of (config.bequests ?? [])) {
        const bq = ScenarioSerializer._makeBequest(d);
        bequestService.createBequest(bq);
      }
    }
  }

  /**
   * Returns true when `config` carries a serialized graph snapshot
   * (events/handlers/actions/reducers populated by a prior save).
   * Persons / accounts / real-properties / collectibles do not count — those
   * may be present without a snapshot when the scenario was built declaratively.
   */
  static hasSerializedGraph(config) {
    return (config?.events?.length   > 0)
        || (config?.handlers?.length > 0)
        || (config?.actions?.length  > 0)
        || (config?.reducers?.length > 0);
  }

  /**
   * Restore a previously serialized graph (events / handlers / actions /
   * reducers) into the services. Persons / accounts / real-properties /
   * collectibles are also restored as a convenience, so this is the single
   * call that fully rebuilds the services from a snapshot.
   */
  static deserializeGraph(config, services) {
    const { eventService, handlerService, actionService, reducerService } = services;

    // Ensure all known classes are in the registry before dispatch.
    // Idempotent — safe when ScenarioCompiler already populated it.
    _populateRegistry(services?.typeRegistry);

    // 0. Persons + accounts — delegate to the dedicated helper.
    ScenarioSerializer.deserializePersonsAccounts(config, services);

    // 1. Actions first — handlers and reducers hold references to them.
    const actionMap = new Map();
    for (const d of (config.actions ?? [])) {
      const action = ScenarioSerializer._makeAction(d, services);
      actionService.register(action);   // publishes CREATE → graph node added
      actionMap.set(d.id, action);
    }

    // 2. Events
    const eventMap = new Map();
    for (const d of (config.events ?? [])) {
      const event = ScenarioSerializer._makeEvent(d);
      eventService.register(event);     // publishes CREATE → sim schedules (if enabled) + graph node added
      eventMap.set(d.id, event);
    }

    // 3. Handlers — resolve references before registering so the CREATE
    //    subscriber sees the fully-wired handler.
    for (const d of (config.handlers ?? [])) {
      if (_REMOVED_DORMANT_TYPES.has(d.__type)) {
        console.warn(`Skipping handler '${d.__type}': it was removed, and never ran (#499).`);
        continue;
      }
      const handler = ScenarioSerializer._makeHandler(d, services);
      for (const eid of (d.handledEventIds ?? [])) {
        const ev = eventMap.get(eid);
        if (ev) handler.handledEvents.push(ev);
      }
      handler.generatedActionTypes = [...(d.generatedActionTypes ?? [])];
      for (const defData of (d.generatedActionDefinitions ?? [])) {
        handler.generatedActionDefinitions.push(new ActionDefinition(defData));
      }
      handlerService.register(handler); // publishes CREATE → sim registers handlers + graph node added
    }

    // 4. Reducers — resolve references before registering.
    for (const d of (config.reducers ?? [])) {
      // A reducer class a retired strategy compiled (retired-strategies.js) no longer exists;
      // `_makeReducer` would throw and refuse the whole graph over a reducer nothing needs.
      if (_REMOVED_DORMANT_TYPES.has(d.__type)) {
        console.warn(`Skipping reducer '${d.__type}': it was removed, and never ran (#499).`);
        continue;
      }
      if (RETIRED_REDUCER_TYPES.has(d.__type)) {
        console.warn(`Skipping reducer '${d.__type}': it belonged to a retired behavioral strategy.`);
        continue;
      }
      const reducer = ScenarioSerializer._makeReducer(d, services);
      reducer.id = d.id;
      reducer.reducedActionTypes   = [...(d.reducedActionTypes ?? [])];
      reducer.generatedActionTypes = [...(d.generatedActionTypes ?? [])];
      for (const defData of (d.generatedActionDefinitions ?? [])) {
        reducer.generatedActionDefinitions.push(new ActionDefinition(defData));
      }
      reducerService.register(reducer); // publishes CREATE → sim wires reducers + graph node added
    }
  }

  // ─── Serializers ──────────────────────────────────────────────────────────────

  static _serializeAccount(account) {
    // Determine __type from type discriminator or class name
    const typeToClass = {
      'checking': 'CheckingAccount',
      'savings':  'SavingsAccount',
      'brokerage':'BrokerageAccount',
      '401k':     'FourOhOneKAccount',
      'roth':     'RothAccount',
      'ira':      'TraditionalIRAAccount',
      'super':    'SuperannuationAccount',
      'loan':     'LoanAccount',
      'offset':   'OffsetAccount',
    };
    // A plain record that already names its class (buildDefaultConfig, prebuilts, older
    // saves) carries `__type` but no `type`; its constructor is Object. Falling through to
    // `constructor.name` wrote 'Object', which deserializes as a generic Account — every MC
    // path then ran brokerage/retirement/super accounts without their class (design 89 §21.8.3).
    const ownType = _isAlreadySerialized(account) ? account.__type : null;
    // An MSBS benefit is type 'super' like any fund; its class is what tells them apart.
    const __type = account.scheme === 'MSBS' || ownType === 'MsbsAccount' ? 'MsbsAccount'
      : typeToClass[account.type] ?? ownType ?? account.constructor?.name ?? 'Account';
    const d = {
      __type,
      id:               account.id,
      name:             account.name             ?? '',
      type:             account.type             ?? null,
      role:             account.role             ?? null,
      stateKey:         account.stateKey         ?? null,
      balance:          account.balance,
      ownershipType:    account.ownershipType    ?? 'sole',
      ownerId:          account.ownerId          ?? null,
      minimumBalance:   account.minimumBalance   ?? 0,
      drawdownPriority: account.drawdownPriority ?? null,
      country:          account.country          ?? null,
      currency:         account.currency         ?? null,
    };
    // InvestmentAccount base fields (brokerage + retirement). Gated on loanBalance
    // presence, NOT contributionBasis — brokerage keeps these but no longer carries
    // the basis ledger (design 53 §2), so an earlier contributionBasis gate silently
    // dropped a brokerage's AU margin loanBalance / balanceAtResidencyChange.
    if ('loanBalance' in account) {
      d.loanBalance              = account.loanBalance              ?? 0;
      d.balanceAtResidencyChange = account.balanceAtResidencyChange ?? null;
      // Per-country residency cost-base step-up (design 36 §12.2) — only emitted
      // when present (set at a move) so pre-move configs round-trip unchanged.
      if (account.costBaseStepUpByCountry != null) {
        d.costBaseStepUpByCountry = { ...account.costBaseStepUpByCountry };
      }
    }
    // RetirementAccount ledger fields (design 53 §2).
    if ('contributionBasis' in account) {
      d.contributionBasis = account.contributionBasis;
      d.earningsBasis     = account.earningsBasis ?? 0;
      d.derivedIncomeBasis = account.derivedIncomeBasis ?? 0;
      // `minimumAge` is deliberately NOT written — design 97 §22.9. It is a statutory
      // constant supplied by the account class, not a per-account setting, and a persisted
      // copy is a stale-law trap: the day the age changes, every saved scenario keeps the
      // old gate and looks entirely correct. Measured before removing it: 341 scenario
      // files, 784 wrapper accounts, ZERO deviations from the class default.
      //
      // Design 97 §22.8 — the other half of the age gate, and the half that IS a household
      // decision. `minimumAge` says when the door opens by law; this says whether the
      // household will use the penalised door before then.
      //
      // DEVIATION-ONLY, and that is the whole point of the shape. For these four types the
      // class default IS `supportsEarlyWithdrawal(type)` — the law — so the only value with
      // anything to say is the household's opt-OUT ("ring-fence this account; never take the
      // 10 % hit on it"). Writing `true` would be persisting the REGULATION as config, which
      // is the same mistake as persisting `minimumAge`, one field over. Absent therefore
      // means "the law applies", which is what an unauthored account should say.
      if (supportsEarlyWithdrawal(account.type) && account.allowsEarlyWithdrawal === false) {
        d.allowsEarlyWithdrawal = false;
      }
      // Roth rollover (conversion) buckets — only emitted when present so
      // accounts without conversions round-trip unchanged.
      if (account.rolloverContribBasis  != null) d.rolloverContribBasis  = account.rolloverContribBasis;
      if (account.rolloverEarningsBasis != null) d.rolloverEarningsBasis = account.rolloverEarningsBasis;
      // Super's tax-free component (#690) — only when set.
      if (account.taxFreeComponent != null) d.taxFreeComponent = account.taxFreeComponent;
      if (Array.isArray(account.rolloverConversions) && account.rolloverConversions.length > 0) {
        d.rolloverConversions = account.rolloverConversions.map(l => ({ ...l }));
      }
    }
    // LoanAccount (liability) fields (design 54).
    if (account.type === 'loan') {
      d.interestRate      = account.interestRate      ?? 0;
      d.monthlyPayment    = account.monthlyPayment    ?? 0;
      d.linkedPropertyKey = account.linkedPropertyKey ?? null;
      d.paymentSourceKey  = account.paymentSourceKey  ?? null;
      d.interestOnly      = account.interestOnly      ?? false;
      d.deductibleFraction = account.deductibleFraction ?? null;
      d.interestOnlyUntil     = account.interestOnlyUntil     ?? null;
      d.maturityDate          = account.maturityDate          ?? null;
      // The anchor the post-IO payment amortises from. Omitting it would drop a saved
      // IO loan back onto the legacy self-damping schedule on the next load, which is
      // the exact failure this field exists to prevent.
      d.postIoPrincipal       = account.postIoPrincipal       ?? null;
      // design 86 G7 — the rate the debt was booked at, and so the basis every §988
      // gain is measured against. Omitting it made an authored booking rate silently
      // revert to "stamped at the first payment" on the next load, which understates
      // §988 rather than erroring.
      d.bookingFxRate         = account.bookingFxRate         ?? null;
      // Design 113 — rate type, fixed period and its rules. Written only when set, so a
      // loan saved before them round-trips byte-for-byte.
      Object.assign(d, loanRateTerms(account));
    }
    // OffsetAccount (cash-like, linked) field (design 53 §3 / 54 P3).
    if (account.type === 'offset') {
      d.offsetsPropertyKey = account.offsetsPropertyKey ?? null;
    }
    // Per-account earnings rates (design 55 §8) — only emitted when explicitly set
    // so legacy accounts (null → global fallback) round-trip byte-for-byte. The
    // loan branch above already owns `interestRate` for its loan rate, so the
    // generic earnings interestRate is skipped for loans.
    // §988 currency basis + income-producing share (design 87). Emitted only when set
    // so legacy accounts round-trip byte-for-byte. Same allowlist trap as
    // `bookingFxRate` above: omitted here, an authored basis rate is silently lost on
    // save/load and the pool reverts to "acquired at the first disposition".
    if (account.fxBasisRate != null) d.fxBasisRate = account.fxBasisRate;
    if (account.type !== 'loan' && account.deductibleFraction != null) {
      d.deductibleFraction = account.deductibleFraction;
    }
    if (account.type !== 'loan' && account.interestRate != null) d.interestRate = account.interestRate;
    // Prime-relative spread (design 56) — emitted only when set so non-Prime-linked
    // accounts (null) round-trip byte-for-byte.
    if (account.primeSpread != null) d.primeSpread = account.primeSpread;
    if (account.equityMarketMix != null) d.equityMarketMix = account.equityMarketMix;
    // Transaction-account flag (design 55 §7) — emitted only when true so legacy
    // accounts (default false) round-trip byte-for-byte.
    if (account.isTransactionAccount) d.isTransactionAccount = true;
    // Dividend-reinvestment election (design 106 §4). DEVIATION-ONLY, and the test is
    // `!= null` rather than truthiness: `false` is a real election ("this broker pays
    // me the cash") and has to survive the round trip, while null means the account
    // has no opinion and takes the household default. Writing the default out would
    // be the `minimumAge` mistake — persisting a value nobody chose, which then stops
    // tracking the thing it was copied from.
    if (account.reinvestDividends != null) d.reinvestDividends = account.reinvestDividends;
    // Hold only (never rebalanced). Emitted only when set, so other accounts round-trip unchanged.
    if (account.rebalanceExcluded === true) d.rebalanceExcluded = true;
    // Design 147 Q4 — personal spending, no AU forex. Emitted only when set.
    if (account.auForexPrivate === true) d.auForexPrivate = true;
    // Design 135 §3.3 — forward-fill ladder. Emitted only when set.
    if (account.forwardLadder != null) d.forwardLadder = structuredClone(account.forwardLadder);
    // Super draw date (design 119 §6.1) — a household choice, so it is saved, unlike
    // `minimumAge`. Emitted only when set: blank means "from the release date".
    if (account.drawStartDate != null) d.drawStartDate = account.drawStartDate;
    // A preserved MSBS benefit's statement figures (design 119 §6.4).
    if (__type === 'MsbsAccount') {
      for (const f of MSBS_FIELDS) if (account[f] != null) d[f] = account[f];
    }
    // Per-security DRIP overrides (design 106 §5). Emitted only when it actually holds an
    // entry: an empty map is the same statement as no map, and writing `{}` would be a
    // fixture-moving no-op on every account that has never been asked.
    if (account.reinvestDividendsBySecurity != null
        && Object.keys(account.reinvestDividendsBySecurity).length > 0) {
      d.reinvestDividendsBySecurity = { ...account.reinvestDividendsBySecurity };
    }
    // Holdings (design 25 §8). Round-trip via Holding.toJSON; null when
    // absent so legacy configs (no holdings field) round-trip unchanged
    // and AccountService.register() re-bootstraps a default holding.
    if (Array.isArray(account.holdings) && account.holdings.length > 0) {
      d.holdings = account.holdings.map(h => (
        h instanceof Holding ? h.toJSON() : new Holding(h).toJSON()
      ));
    }
    // Inheritance metadata (design 63 §14) — emitted only on promoted inherited
    // records so owned accounts round-trip byte-for-byte.
    Object.assign(d, serializeInheritanceMeta(account) ?? {});
    return d;
  }

  static _serializeRealProperty(p) {
    const d = {
      __type:               'RealProperty',
      id:                   p.id,
      name:                 p.name                 ?? '',
      value:                p.value                ?? 0,
      costBasis:            p.costBasis            ?? 0,
      mortgageBalance:      p.mortgageBalance      ?? 0,
      monthlyMortgage:      p.monthlyMortgage      ?? 0,
      appreciationRate:     p.appreciationRate     ?? 0.035,
      isPrimaryResidence:   p.isPrimaryResidence   ?? false,
      plannedSaleDate:      p.plannedSaleDate      ?? null,
      saleDestinationAccount: p.saleDestinationAccount ?? null,
      sellingCostRate:      p.sellingCostRate      ?? null,
      ownershipType:        p.ownershipType        ?? 'sole',
      ownerId:              p.ownerId              ?? null,
      drawdownPriority:     p.drawdownPriority     ?? null,
      owners:               p.owners               ?? [],
      country:              p.country              ?? 'US',
      currency:             p.currency             ?? null,
      stateKey:             p.stateKey             ?? null,
      appreciationSchedule: p.appreciationSchedule
        ? p.appreciationSchedule.map(e => ({
            date: e.date instanceof Date ? e.date.toISOString() : e.date,
            rate: e.rate,
          }))
        : null,
      market:               p.market               ?? null,
      // Regular running cost (design 75 §5.1)
      annualRunningCost:    p.annualRunningCost    ?? 0,
      runningCostValuePct:  p.runningCostValuePct  ?? 0,
      runningCostGrowth:    p.runningCostGrowth    ?? 0,
      // Stochastic repairs (design 75 §5.2)
      repairModel:          p.repairModel          ?? 'NONE',
      repairProb:           p.repairProb           ?? 0,
      repairLambda:         p.repairLambda         ?? 0,
      repairMedian:         p.repairMedian         ?? 0,
      repairSigma:          p.repairSigma          ?? 0.6,
      repairValuePct:       p.repairValuePct       ?? 0,
      capitalizeRepairs:    p.capitalizeRepairs    ?? 0,
      // Rental income (design 48)
      rentalEnabled:              p.rentalEnabled              ?? false,
      monthlyRent:                p.monthlyRent                ?? 0,
      occupancyRate:              p.occupancyRate              ?? 0.95,
      rentalExpenseRatio:         p.rentalExpenseRatio         ?? 0.25,
      mortgageInterestRate:       p.mortgageInterestRate       ?? 0,
      mortgagePrimeSpread:        p.mortgagePrimeSpread        ?? null,
      mortgageInterestOnly:       p.mortgageInterestOnly       ?? false,
      mortgageDeductibleFraction: p.mortgageDeductibleFraction ?? null,
      mortgageInterestOnlyUntil:     p.mortgageInterestOnlyUntil     ?? null,
      mortgageMaturityDate:          p.mortgageMaturityDate          ?? null,
      mortgageBookingFxRate:         p.mortgageBookingFxRate         ?? null,
      mortgagePaymentSourceKey:      p.mortgagePaymentSourceKey      ?? null,
      // Design 113 — the mortgage's rate type and fixed-period terms, only when set.
      ...pickSetFields(p, Object.values(LOAN_RATE_TERM_FIELDS)),
      landValueRatio:             p.landValueRatio             ?? 0.2,
      annualDepreciationOverride: p.annualDepreciationOverride ?? null,
      accumulatedDepreciation:    p.accumulatedDepreciation    ?? 0,
      // Main-residence history + acquisition (design 83 G7) and the purchase path.
      // These sit on an explicit per-field ALLOWLIST in BOTH directions — a field left
      // out here is silently dropped on save/load, which is how mortgageBookingFxRate
      // was quietly inert for a whole session.
      mainResidenceFrom:          p.mainResidenceFrom          ?? null,
      mainResidenceUntil:         p.mainResidenceUntil         ?? null,
      acquisitionDate:            p.acquisitionDate            ?? null,
      purchaseDate:               p.purchaseDate               ?? null,
      purchasePrice:              p.purchasePrice              ?? null,
      purchaseFundFrom:           p.purchaseFundFrom           ?? null,
      purchasePriceIsNominal:     p.purchasePriceIsNominal     ?? false,
      claimDownsizerContribution: p.claimDownsizerContribution ?? false,
      // Cross-border CGT step-up (design 62 §5)
      costBaseByCountry:          p.costBaseByCountry          ?? null,
      acquisitionPriceLevel:      p.acquisitionPriceLevel      ?? null,
      acquisitionDateByCountry:   p.acquisitionDateByCountry   ?? null,
      // Design 88 — emitted only when set, so pre-flag properties round-trip
      // byte-for-byte (D2). Note the allowlist warning above: BOTH directions.
      ...(p.speculative === true ? { speculative: true } : {}),
      // #788 — the 30 June 2027 value for a run starting after it; emitted only when set.
      ...(p.auValueJune2027 != null ? { auValueJune2027: p.auValueJune2027 } : {}),
      // #789 — emitted only when set, so an unflagged property round-trips unchanged.
      ...(p.auNewResidentialDwelling === true ? { auNewResidentialDwelling: true } : {}),
    };
    // Inheritance metadata (design 63 §14) — emitted only on promoted inherited
    // property so owned properties round-trip byte-for-byte.
    Object.assign(d, serializeInheritanceMeta(p) ?? {});
    return d;
  }

  static _makeRealProperty(d) {
    const prop = new RealProperty(d.value ?? 0, {
      id:                  d.id,
      name:                d.name                ?? '',
      costBasis:           d.costBasis           ?? 0,
      mortgageBalance:     d.mortgageBalance     ?? 0,
      monthlyMortgage:     d.monthlyMortgage     ?? 0,
      appreciationRate:    d.appreciationRate    ?? 0.035,
      isPrimaryResidence:  d.isPrimaryResidence  ?? false,
      plannedSaleDate:     d.plannedSaleDate     ?? toSaleDate(d.plannedSaleYear),
      saleDestinationAccount: d.saleDestinationAccount ?? null,
      sellingCostRate:     d.sellingCostRate     ?? null,
      ownershipType:       d.ownershipType       ?? 'sole',
      ownerId:             d.ownerId             ?? null,
      drawdownPriority:    d.drawdownPriority    ?? null,
      owners:              d.owners              ?? [],
      country:             d.country             ?? 'US',
      currency:            d.currency            ?? null,
      appreciationSchedule: d.appreciationSchedule
        ? d.appreciationSchedule.map(e => ({ date: new Date(e.date), rate: e.rate }))
        : null,
      market:              d.market              ?? null,
      // Regular running cost (design 75 §5.1)
      annualRunningCost:   d.annualRunningCost   ?? 0,
      runningCostValuePct: d.runningCostValuePct ?? 0,
      runningCostGrowth:   d.runningCostGrowth   ?? 0,
      // Stochastic repairs (design 75 §5.2)
      repairModel:         d.repairModel         ?? 'NONE',
      repairProb:          d.repairProb          ?? 0,
      repairLambda:        d.repairLambda        ?? 0,
      repairMedian:        d.repairMedian        ?? 0,
      repairSigma:         d.repairSigma         ?? 0.6,
      repairValuePct:      d.repairValuePct      ?? 0,
      capitalizeRepairs:   d.capitalizeRepairs   ?? 0,
      // Rental income (design 48)
      rentalEnabled:              d.rentalEnabled              ?? false,
      monthlyRent:                d.monthlyRent                ?? 0,
      occupancyRate:              d.occupancyRate              ?? 0.95,
      rentalExpenseRatio:         d.rentalExpenseRatio         ?? 0.25,
      mortgageInterestRate:       d.mortgageInterestRate       ?? 0,
      mortgagePrimeSpread:        d.mortgagePrimeSpread        ?? null,
      mortgageInterestOnly:       d.mortgageInterestOnly       ?? false,
      mortgageDeductibleFraction: d.mortgageDeductibleFraction ?? null,
      mortgageInterestOnlyUntil:     d.mortgageInterestOnlyUntil     ?? null,
      mortgageMaturityDate:          d.mortgageMaturityDate          ?? null,
      mortgageBookingFxRate:         d.mortgageBookingFxRate         ?? null,
      mortgagePaymentSourceKey:      d.mortgagePaymentSourceKey      ?? null,
      // Design 113 — the mortgage's rate type and fixed-period terms, only when set.
      ...pickSetFields(d, Object.values(LOAN_RATE_TERM_FIELDS)),
      landValueRatio:             d.landValueRatio             ?? 0.2,
      annualDepreciationOverride: d.annualDepreciationOverride ?? null,
      accumulatedDepreciation:    d.accumulatedDepreciation    ?? 0,
      // Main-residence history + acquisition (design 83 G7) and the purchase path.
      // These sit on an explicit per-field ALLOWLIST in BOTH directions — a field left
      // out here is silently dropped on save/load, which is how mortgageBookingFxRate
      // was quietly inert for a whole session.
      mainResidenceFrom:          d.mainResidenceFrom          ?? null,
      mainResidenceUntil:         d.mainResidenceUntil         ?? null,
      acquisitionDate:            d.acquisitionDate            ?? null,
      purchaseDate:               d.purchaseDate               ?? toSaleDate(d.purchaseYear),
      purchasePrice:              d.purchasePrice              ?? null,
      purchaseFundFrom:           d.purchaseFundFrom           ?? null,
      purchasePriceIsNominal:     d.purchasePriceIsNominal     ?? false,
      claimDownsizerContribution: d.claimDownsizerContribution ?? false,
      // Cross-border CGT step-up (design 62 §5)
      costBaseByCountry:          d.costBaseByCountry          ?? null,
      acquisitionPriceLevel:      d.acquisitionPriceLevel      ?? null,
      acquisitionDateByCountry:   d.acquisitionDateByCountry   ?? null,
      speculative:                d.speculative                === true,
      auValueJune2027: d.auValueJune2027 ?? null,
      auNewResidentialDwelling:   d.auNewResidentialDwelling   === true,
    });
    if (d.stateKey) prop.stateKey = d.stateKey;
    // Inheritance metadata (design 63 §14) — restored from the serialized record
    // (defaults keep owned properties unchanged).
    applyInheritanceMeta(prop, d);
    return prop;
  }

  /**
   * A Security serializes as exactly what it declares (design 94 §4, rule 2).
   *
   * No `?? default` normalisation, unlike every other `_serialize*` above, and that is the
   * point rather than an omission: `instrumentOf` merges `{ ...holding, ...security }`, so a
   * key PRESENT on a security overrides the lot — including a key holding a defaulted null.
   * Writing `couponRate: c.couponRate ?? null` here would turn every equity security into a
   * declaration that its lots pay no coupon, which is a different statement from silence.
   */
  static _serializeSecurity(c) {
    const d = { __type: 'Security', id: c.id };
    for (const f of SECURITY_FIELDS) if (f in c) d[f] = c[f];
    return d;
  }

  static _serializeCollectible(c) {
    const d = {
      __type:               'Collectible',
      id:                   c.id,
      name:                 c.name                 ?? '',
      value:                c.value                ?? 0,
      costBasis:            c.costBasis            ?? 0,
      appreciationRate:     c.appreciationRate     ?? 0.035,
      plannedSaleDate:      c.plannedSaleDate      ?? null,
      saleDestinationAccount: c.saleDestinationAccount ?? null,
      ownershipType:        c.ownershipType        ?? 'sole',
      ownerId:              c.ownerId              ?? null,
      drawdownPriority:     c.drawdownPriority     ?? null,
      owners:               c.owners               ?? [],
      country:              c.country              ?? 'US',
      currency:             c.currency             ?? null,
      stateKey:             c.stateKey             ?? null,
      // AU CGT reform (design 57 Part 2, Item C) — bullion marker + AU basis/level.
      isGold:               c.isGold               ?? false,
      costBaseByCountry:    c.costBaseByCountry    ?? null,
      acquisitionPriceLevel: c.acquisitionPriceLevel ?? null,
      acquisitionDateByCountry: c.acquisitionDateByCountry ?? null,
      appreciationSchedule: c.appreciationSchedule
        ? c.appreciationSchedule.map(e => ({
            date: e.date instanceof Date ? e.date.toISOString() : e.date,
            rate: e.rate,
          }))
        : null,
      // Design 88 — emitted only when set, so pre-flag collectibles round-trip
      // byte-for-byte (D2).
      ...(c.speculative === true ? { speculative: true } : {}),
      // #788 — the 30 June 2027 value for a run starting after it; emitted only when set.
      ...(c.auValueJune2027 != null ? { auValueJune2027: c.auValueJune2027 } : {}),
      // #787 — emitted only when set, so an unflagged collectible round-trips unchanged.
      ...(c.auCgtExemption ? { auCgtExemption: c.auCgtExemption } : {}),
    };
    // Inheritance metadata (design 63 §14) — emitted only on promoted inherited
    // collectibles so owned collectibles round-trip byte-for-byte.
    Object.assign(d, serializeInheritanceMeta(c) ?? {});
    return d;
  }

  static _makeCollectible(d) {
    const col = new Collectible(d.value ?? 0, {
      id:                  d.id,
      name:                d.name                ?? '',
      costBasis:           d.costBasis           ?? 0,
      appreciationRate:    d.appreciationRate    ?? 0.035,
      plannedSaleDate:     d.plannedSaleDate     ?? toSaleDate(d.plannedSaleYear),
      saleDestinationAccount: d.saleDestinationAccount ?? null,
      ownershipType:       d.ownershipType       ?? 'sole',
      ownerId:             d.ownerId             ?? null,
      drawdownPriority:    d.drawdownPriority    ?? null,
      owners:              d.owners              ?? [],
      country:             d.country             ?? 'US',
      currency:            d.currency            ?? null,
      // AU CGT reform (design 57 Part 2, Item C).
      isGold:              d.isGold              ?? false,
      costBaseByCountry:   d.costBaseByCountry   ?? null,
      acquisitionPriceLevel: d.acquisitionPriceLevel ?? null,
      acquisitionDateByCountry: d.acquisitionDateByCountry ?? null,
      appreciationSchedule: d.appreciationSchedule
        ? d.appreciationSchedule.map(e => ({ date: new Date(e.date), rate: e.rate }))
        : null,
      speculative:         d.speculative         === true,
      auValueJune2027: d.auValueJune2027 ?? null,
      auCgtExemption:      d.auCgtExemption      ?? null,
    });
    if (d.stateKey) col.stateKey = d.stateKey;
    // Inheritance metadata (design 63 §14) — restored from the serialized record.
    applyInheritanceMeta(col, d);
    return col;
  }

  static _serializeCompanyEquity(c) {
    return {
      __type:               'CompanyEquity',
      id:                   c.id,
      name:                 c.name                 ?? '',
      value:                c.value                ?? 0,
      costBasis:            c.costBasis            ?? 0,
      appreciationRate:     c.appreciationRate     ?? 0.08,
      plannedSaleDate:      c.plannedSaleDate      ?? null,
      saleDestinationAccount: c.saleDestinationAccount ?? null,
      ownershipType:        c.ownershipType        ?? 'sole',
      ownerId:              c.ownerId              ?? null,
      drawdownPriority:     c.drawdownPriority     ?? null,
      owners:               c.owners               ?? [],
      country:              c.country              ?? 'US',
      currency:             c.currency             ?? null,
      stateKey:             c.stateKey             ?? null,
      // s855-45 residency step-up stamps (design 72 §3) — must round-trip, or a
      // scenario saved after the AU move reloads with the AU basis lost and the
      // full gain re-assessed.
      costBaseByCountry:        c.costBaseByCountry        ?? null,
      acquisitionPriceLevel:    c.acquisitionPriceLevel    ?? null,
      acquisitionDateByCountry: c.acquisitionDateByCountry ?? null,
      appreciationSchedule: c.appreciationSchedule
        ? c.appreciationSchedule.map(e => ({
            date: e.date instanceof Date ? e.date.toISOString() : e.date,
            rate: e.rate,
          }))
        : null,
      // Design 88: emitted only when SET, following the inheritance-meta precedent
      // above, so a scenario authored before the flag existed round-trips
      // byte-for-byte (D2). Absent on reload ⇒ false ⇒ recognised, as before.
      ...(c.speculative === true ? { speculative: true } : {}),
      // #788 — the 30 June 2027 value for a run starting after it; emitted only when set.
      ...(c.auValueJune2027 != null ? { auValueJune2027: c.auValueJune2027 } : {}),
    };
  }

  static _makeCompanyEquity(d) {
    const eq = new CompanyEquity(d.value ?? 0, {
      id:                  d.id,
      name:                d.name                ?? '',
      costBasis:           d.costBasis           ?? 0,
      appreciationRate:    d.appreciationRate    ?? 0.08,
      plannedSaleDate:     d.plannedSaleDate     ?? toSaleDate(d.plannedSaleYear),
      saleDestinationAccount: d.saleDestinationAccount ?? null,
      ownershipType:       d.ownershipType       ?? 'sole',
      ownerId:             d.ownerId             ?? null,
      drawdownPriority:    d.drawdownPriority    ?? null,
      owners:              d.owners              ?? [],
      country:             d.country             ?? 'US',
      currency:            d.currency            ?? null,
      costBaseByCountry:        d.costBaseByCountry        ?? null,
      acquisitionPriceLevel:    d.acquisitionPriceLevel    ?? null,
      acquisitionDateByCountry: d.acquisitionDateByCountry ?? null,
      appreciationSchedule: d.appreciationSchedule
        ? d.appreciationSchedule.map(e => ({ date: new Date(e.date), rate: e.rate }))
        : null,
      speculative:         d.speculative         === true,
      auValueJune2027: d.auValueJune2027 ?? null,
    });
    if (d.stateKey) eq.stateKey = d.stateKey;
    return eq;
  }

  /**
   * Serialize a Bequest config container (design 63). The inherited-asset
   * descriptors are plain, structuredClone-safe objects, so they round-trip
   * verbatim (deep-cloned to detach from the live record).
   */
  static _serializeBequest(b) {
    return {
      __type:          'Bequest',
      id:              b.id,
      name:            b.name            ?? '',
      stateKey:        b.stateKey        ?? null,
      decedentName:    b.decedentName    ?? '',
      relationship:    b.relationship    ?? 'immediate',
      decedentState:   b.decedentState   ?? null,
      heirId:          b.heirId          ?? null,
      inheritanceDate: b.inheritanceDate ?? null,
      paidViaEstate:   b.paidViaEstate   ?? false,
      assets:          (b.assets ?? []).map(a => ({ ...a })),
    };
  }

  static _makeBequest(d) {
    const bq = new Bequest({
      id:               d.id,
      name:             d.name            ?? '',
      decedentName:     d.decedentName    ?? '',
      relationship:     d.relationship    ?? 'immediate',
      decedentState:    d.decedentState   ?? null,
      heirId:           d.heirId          ?? null,
      // A save from before design 117 carries the year with a hidden month (0-based) and day.
      inheritanceDate:  d.inheritanceDate ?? yearToIsoDate(d.inheritanceYear, d.inheritanceMonth ?? 0, d.inheritanceDay ?? 15),
      paidViaEstate:    d.paidViaEstate   ?? false,
      assets:           (d.assets ?? []).map(a => ({ ...a })),
    });
    if (d.stateKey) bq.stateKey = d.stateKey;
    return bq;
  }

  static _serializePerson(person) {
    return {
      __type:                'Person',
      id:                    person.id,
      name:                  person.name,
      // Design 15: all dates serialize as full ISO 8601 strings. Deserializers
      // (e.g. _makePerson) wrap with `new Date(...)` which accepts both full ISO
      // and YYYY-MM-DD, so existing payloads remain readable.
      birthDate:             ScenarioSerializer.toDateStr(person.birthDate),
      citizen:               person.citizen ?? ['US'],
      residencyState:        person.residencyState ?? null,
      lifeExpectancy:        person.lifeExpectancy ?? 90,
      socialSecurityMonthly: person.socialSecurityMonthly ?? 2800,
      ssClaimAge:            person.ssClaimAge ?? null,   // design 118; null = at FRA
      monthlyWage:           person.monthlyWage ?? 0,
      selfEmployed:          person.selfEmployed ?? false,
      retirementDate:        ScenarioSerializer.toDateStr(person.retirementDate)
                               ?? new Date(Date.UTC(2040, 0, 1)).toISOString(),
      wageCurrency:          person.wageCurrency ?? null,
      // design 73 Gap 1 — where the employment is exercised; null = follow residency
      workCountry:           person.workCountry  ?? null,
      ssCurrency:            person.ssCurrency   ?? null,
      incomeSupportRecipient: person.incomeSupportRecipient ?? false,
      k401ToIraConversionDate: person.k401ToIraConversionDate ?? null,   // design 117 D9
      // Design 95 §7.1 phase 1 — per-person payroll elections. Written from the
      // shared field list so this half cannot drift from _makePerson's. `null` is
      // meaningful here (inherit the household default) and is NOT the same as 0
      // (elect nothing), so it is preserved rather than defaulted away.
      ...Object.fromEntries(
        PAYROLL_ELECTION_FIELDS.map(f => [f, person[f] ?? null])),
    };
  }

  static _serializeEvent(node) {
    if (_isAlreadySerialized(node)) return node;
    const d = {
      __type:   node.eventType === 'OneOffEvent' ? 'OneOffEvent' : 'EventSeries',
      id:       node.id,
      name:     node.name,
      type:     node.type,
      enabled:  node.enabled ?? false,
      color:    node.color ?? '#888888',
    };
    if (node.order) d.order = node.order;   // same-date tiebreak; omit when default 0
    if (node.eventType === 'OneOffEvent') {
      d.date = node.date instanceof Date ? node.date.toISOString() : node.date;
      if (node.data && Object.keys(node.data).length > 0) {
        d.data = JSON.parse(JSON.stringify(node.data));
      }
    } else {
      d.interval    = node.interval;
      d.startOffset = node.startOffset ?? 0;
      if (node.month != null) d.month = node.month;
      if (node.day   != null) d.day   = node.day;
      if (node.data && Object.keys(node.data).length > 0) {
        d.data = JSON.parse(JSON.stringify(node.data));
      }
    }
    return d;
  }

  static _serializeHandler(node) {
    if (_isAlreadySerialized(node)) return node;
    return node.toJSON();
  }

  static _serializeAction(node) {
    if (_isAlreadySerialized(node)) return node;
    return node.toJSON();
  }

  static _serializeReducer(node) {
    if (_isAlreadySerialized(node)) return node;
    return node.toJSON();
  }

  // ─── Constructors ─────────────────────────────────────────────────────────────

  static _makeHandler(d, services) {
    const ctor = _lookupCtor(d.__type, services);
    if (!ctor) throw _retiredTypeError('handler', d.__type);
    return ctor.fromJSON(d, services);
  }

  static _makeAction(d, services) {
    const ctor = _lookupCtor(d.__type, services);
    if (!ctor) throw new Error(`Unknown action type: ${d.__type}`);
    return ctor.fromJSON(d, services);
  }

  static _makeAccount(d) {
    const opts = {
      id:               d.id,
      name:             d.name             ?? '',
      role:             d.role             ?? null,
      ownershipType:    d.ownershipType    ?? 'sole',
      ownerId:          d.ownerId          ?? null,
      minimumBalance:   d.minimumBalance   ?? 0,
      drawdownPriority: d.drawdownPriority ?? null,
      country:          d.country          ?? null,
      currency:         d.currency         ?? null,
    };
    // InvestmentAccount base opt (brokerage + retirement) — independent of the
    // basis ledger (design 53 §2).
    if (d.loanBalance !== undefined) opts.loanBalance = d.loanBalance;
    // RetirementAccount ledger opts.
    if (d.contributionBasis !== undefined) {
      opts.contributionBasis = d.contributionBasis;
      opts.earningsBasis     = d.earningsBasis ?? 0;
      opts.derivedIncomeBasis = d.derivedIncomeBasis ?? 0;
      // `minimumAge` is NOT read back — design 97 §22.9. The subclass constructor is the
      // authority (59.5 / 60), so a file carrying the age gets the law rather than its own
      // stale copy of it. Older files all carry the matching value (measured: 784 of 784),
      // so nothing on disk changes behaviour; a file that DISAGREES is warned about after
      // the account is built, below, rather than silently honoured or silently ignored.
      //
      // The constructor `opts.minimumAge` path is untouched: code may still build an
      // account at a non-standard age, which is what a genuine statutory exception would
      // need. What is gone is the free number surviving a save.
      // Design 97 §22.8 — read back only when PRESENT, so every scenario saved before the
      // write side existed keeps its class default and no existing plan moves by a cent.
      //
      // The guard is the write side's rule enforced against a file the write side did not
      // produce: a hand-edited export, or one from a future build. An authored `true` on a
      // type an early withdrawal cannot reach is dropped rather than honoured, because the
      // one thing it would otherwise change is `computeNetLiquidity` — the control metric.
      // Warned, not thrown: this runs at LOAD, and refusing to open a scenario over a flag
      // that decides nothing is a worse failure than ignoring it out loud.
      if (d.allowsEarlyWithdrawal !== undefined) {
        if (supportsEarlyWithdrawal(d.type) || d.allowsEarlyWithdrawal !== true) {
          opts.allowsEarlyWithdrawal = d.allowsEarlyWithdrawal;
        } else {
          console.warn(
            `ScenarioSerializer: account '${d.stateKey ?? d.name ?? d.id}' is type '${d.type}' and `
            + 'carries `allowsEarlyWithdrawal: true`, but no early-withdrawal rule exists for that '
            + 'type — `replenishSavings` Phase 2 could never draw it, while the liquidity metric '
            + 'would count it as reachable. Ignoring the flag. To model an early release, add a '
            + 'rules entry with its own rate (design 97 §22.8).');
        }
      }
    }
    // LoanAccount (liability) opts (design 54).
    if (d.__type === 'LoanAccount') {
      opts.interestRate      = d.interestRate      ?? 0;
      opts.monthlyPayment    = d.monthlyPayment    ?? 0;
      opts.linkedPropertyKey = d.linkedPropertyKey ?? null;
      opts.paymentSourceKey  = d.paymentSourceKey  ?? null;
      // design 86 G2 — absent on legacy saves ⇒ false ⇒ the P&I path unchanged.
      opts.interestOnly      = d.interestOnly      ?? false;
      // design 86 G3 — absent ⇒ null ⇒ the pre-86 "deductible iff it finances a
      // renting property" rule, unchanged.
      opts.deductibleFraction = d.deductibleFraction ?? null;
      // design 86 G6 — absent ⇒ null ⇒ no term, the pre-86 behaviour.
      opts.interestOnlyUntil     = d.interestOnlyUntil     ?? null;
      opts.maturityDate          = d.maturityDate          ?? null;
      // absent ⇒ the ctor defaults it from the opening balance for an IO loan.
      opts.postIoPrincipal       = d.postIoPrincipal       ?? null;
      // design 86 G7 — absent ⇒ null ⇒ stamped at the first payment, as before.
      opts.bookingFxRate         = d.bookingFxRate         ?? null;
      // design 113 — absent ⇒ unset ⇒ the loan resolves its rate exactly as before.
      Object.assign(opts, loanRateTerms(d));
    }
    // OffsetAccount (cash-like, linked) opts (design 53 §3 / 54 P3).
    if (d.__type === 'OffsetAccount') {
      opts.offsetsPropertyKey = d.offsetsPropertyKey ?? null;
    }
    // §988 currency basis + income-producing share (design 87), the read side.
    if (d.fxBasisRate        !== undefined) opts.fxBasisRate        = d.fxBasisRate;
    if (d.__type !== 'LoanAccount' && d.deductibleFraction !== undefined) {
      opts.deductibleFraction = d.deductibleFraction;
    }
    // Per-account interest rate (design 55 §8). Skip it for loans — the LoanAccount
    // branch above already set it from the loan rate. (Per-account growth/dividend rates
    // are retired by design 99 P2; the loader drops them before this runs.)
    if (d.__type !== 'LoanAccount' && d.interestRate !== undefined) opts.interestRate = d.interestRate;
    // Prime-relative spread (design 56) — absent on legacy saves → null (not linked).
    if (d.primeSpread !== undefined) opts.primeSpread = d.primeSpread;
    if (d.equityMarketMix !== undefined) opts.equityMarketMix = d.equityMarketMix;
    // Transaction-account flag (design 55 §7) — absent on legacy saves → false.
    if (d.isTransactionAccount !== undefined) opts.isTransactionAccount = d.isTransactionAccount;
    // Dividend-reinvestment election (design 106 §4) — absent on legacy saves → null,
    // i.e. inherit the household default, which is what every saved scenario did before
    // the field existed.
    if (d.reinvestDividends !== undefined) opts.reinvestDividends = d.reinvestDividends;
    if (d.rebalanceExcluded === true) opts.rebalanceExcluded = true;
    if (d.auForexPrivate === true) opts.auForexPrivate = true;
    if (d.forwardLadder != null) opts.forwardLadder = structuredClone(d.forwardLadder);
    if (d.drawStartDate !== undefined) opts.drawStartDate = d.drawStartDate;
    if (d.__type === 'MsbsAccount') {
      for (const f of MSBS_FIELDS) if (d[f] !== undefined) opts[f] = d[f];
    }
    if (d.reinvestDividendsBySecurity !== undefined) {
      opts.reinvestDividendsBySecurity = d.reinvestDividendsBySecurity;
    }
    let account;
    switch (d.__type) {
      case 'CheckingAccount':       account = new CheckingAccount       ((d.balance ?? d.initialValue) ?? 0, opts); break;
      case 'SavingsAccount':        account = new SavingsAccount        ((d.balance ?? d.initialValue) ?? 0, opts); break;
      case 'LoanAccount':           account = new LoanAccount           ((d.balance ?? d.initialValue) ?? 0, opts); break;
      case 'OffsetAccount':         account = new OffsetAccount         ((d.balance ?? d.initialValue) ?? 0, opts); break;
      case 'BrokerageAccount':      account = new BrokerageAccount      ((d.balance ?? d.initialValue) ?? 0, opts); break;
      case 'FourOhOneKAccount':     account = new FourOhOneKAccount     ((d.balance ?? d.initialValue) ?? 0, opts); break;
      case 'RothAccount':           account = new RothAccount           ((d.balance ?? d.initialValue) ?? 0, opts); break;
      case 'TraditionalIRAAccount': account = new TraditionalIRAAccount ((d.balance ?? d.initialValue) ?? 0, opts); break;
      case 'SuperannuationAccount': account = new SuperannuationAccount ((d.balance ?? d.initialValue) ?? 0, opts); break;
      case 'MsbsAccount':           account = new MsbsAccount           ((d.balance ?? d.initialValue) ?? 0, opts); break;
      default:
        account = new Account((d.balance ?? d.initialValue) ?? 0, opts);
    }
    if (d.stateKey) account.stateKey = d.stateKey;
    // Design 97 §22.9 — a file whose stored age gate DISAGREES with the law the class
    // supplies. The class wins (that is the point of no longer reading the field), but the
    // divergence is said out loud: it is either a file written before the age changed, or a
    // hand-edited one, and both are things the author needs to know rather than discover as
    // a wrapper that unlocked on a different date than they expected.
    if (d.minimumAge != null && account.minimumAge != null && d.minimumAge !== account.minimumAge) {
      console.warn(
        `ScenarioSerializer: account '${d.stateKey ?? d.name ?? d.id}' stores minimumAge `
        + `${d.minimumAge}, but a '${d.type}' has a statutory gate of ${account.minimumAge}. `
        + 'The statute wins — the age is no longer read from the file (design 97 §22.9). A real '
        + 'per-account exception belongs in the rules module as a named exception, not as a '
        + 'number on the account.');
    }
    if (d.costBaseStepUpByCountry != null) account.costBaseStepUpByCountry = { ...d.costBaseStepUpByCountry };
    if (d.rolloverContribBasis  != null) account.rolloverContribBasis  = d.rolloverContribBasis;
    if (d.rolloverEarningsBasis != null) account.rolloverEarningsBasis = d.rolloverEarningsBasis;
    if (d.taxFreeComponent      != null) account.taxFreeComponent      = d.taxFreeComponent;
    if (Array.isArray(d.rolloverConversions)) account.rolloverConversions = d.rolloverConversions.map(l => ({ ...l }));
    // Holdings (design 25 §8) — restored via Holding.fromJSON. When absent
    // the account's empty holdings array triggers AccountService.register()'s
    // default-holding bootstrap, preserving legacy single-sleeve behavior.
    // A holdings-only brokerage has no basis field, so the record's `contributionBasis`
    // would reach nothing. With no lots authored, hand it to the bootstrap as the lots'
    // opening cost basis; `_bootstrapBasis` consumes and deletes it.
    const hasHoldings = Array.isArray(d.holdings) && d.holdings.length > 0;
    if (!hasHoldings && account instanceof BrokerageAccount && Number.isFinite(d.contributionBasis)) {
      account._openingCostBasis = d.contributionBasis;
    }
    if (hasHoldings) {
      account.holdings = d.holdings.map(h => Holding.fromJSON(h));
      // Auto-heal the §4.4 invariant on load: scenarios saved before balance
      // edits kept holdings in sync (holdings-balance desync) can carry a
      // holdings sum that disagrees with account.balance. Treat the stored
      // balance as authoritative and rescale the holdings to match.
      if (holdingsOutOfSync(account)) {
        account.holdings = rescaleHoldingsToBalance(account.holdings, account.balance);
      }
    }
    // Auto-heal the basis ledger (design 43 §5 Phase 3): saved states drifted by
    // a pre-fix drawdown can carry contributionBasis/earningsBasis that over-state
    // balance (e.g. super contributionBasis 180k vs balance 39k). Clamp to balance
    // preserving the earnings fraction, before any consumer (scenario-compare,
    // after-tax metric) reads the ledger. No-op for cash and already-tied ledgers.
    reconcileLedgerToBalance(account);
    // Inheritance metadata (design 63 §14) — restored from the serialized record.
    applyInheritanceMeta(account, d);
    return account;
  }

  static _makePerson(d) {
    const person = new Person(d.id, new Date(d.birthDate), {
      name:                  d.name ?? '',
      citizen:               d.citizen ?? ['US'],
      residencyState:        d.residencyState ?? null,
      lifeExpectancy:        d.lifeExpectancy ?? 90,
      socialSecurityMonthly: d.socialSecurityMonthly ?? 2800,
      ssClaimAge:            d.ssClaimAge ?? null,
      monthlyWage:           d.monthlyWage ?? 0,
      selfEmployed:          d.selfEmployed ?? false,
      retirementDate:        d.retirementDate ? new Date(d.retirementDate) : new Date(Date.UTC(2040, 0, 1)),
      wageCurrency:          d.wageCurrency ?? undefined,
      workCountry:           d.workCountry  ?? null,
      ssCurrency:            d.ssCurrency   ?? undefined,
      incomeSupportRecipient: d.incomeSupportRecipient ?? false,
      k401ToIraConversionDate: d.k401ToIraConversionDate ?? null,
      // Design 95 §7.1 phase 1 — the other half of the election round-trip.
      ...Object.fromEntries(
        PAYROLL_ELECTION_FIELDS.map(f => [f, d[f] ?? null])),
    });
    return person;
  }

  static _makeEvent(d) {
    if (d.__type === 'OneOffEvent') {
      return new OneOffEvent({
        id:      d.id,
        name:    d.name,
        type:    d.type,
        date:    d.date ? new Date(d.date) : new Date(),
        enabled: d.enabled ?? false,
        color:   d.color ?? '#888888',
        order:   d.order ?? 0,
        data:    d.data ?? {},
      });
    } else if (d.__type == 'EventSeries') {
      return new EventSeries({
        id:          d.id,
        name:        d.name,
        type:        d.type,
        interval:    d.interval ?? 'month-end',
        startOffset: d.startOffset ?? 0,
        month:       d.month,
        day:         d.day,
        enabled:     d.enabled ?? false,
        color:       d.color ?? '#888888',
        order:       d.order ?? 0,
        data:        d.data ?? {},
      });
    } else {
      throw new Error(`Add support for deserialization of event type ${d.__type}.`);
    }
  }

  static _makeReducer(d, services) {
    const ctor = _lookupCtor(d.__type, services);
    if (!ctor) throw new Error(`Unknown reducer type: ${d.__type}`);
    return ctor.fromJSON(d, services);
  }
}

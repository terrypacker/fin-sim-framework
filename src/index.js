/**
 * AUTO-GENERATED FILE - DO NOT EDIT
 * Run: npm run build:index
 */

import { SimulationWorkbench } from './apps/simulation-workbench.js';
import { WorkbenchApp } from './apps/workbench-app.js';
import { AccountRulesEngine } from './finance/account-rules/account-rules-engine.js';
import { AuAccountModule2024 } from './finance/account-rules/au/au-account-module-2024.js';
import { AuAccountModule2025 } from './finance/account-rules/au/au-account-module-2025.js';
import { AuAccountModule2026 } from './finance/account-rules/au/au-account-module-2026.js';
import { AuDividendFrankedResidentApplyReducer, AuDividendFrankedNonResidentApplyReducer, AuDividendFrankedResidentCashApplyReducer, AuDividendFrankedNonResidentCashApplyReducer, AuDividendUnfrankedResidentCashApplyReducer, AuDividendUnfrankedNonResidentCashApplyReducer, AuDividendUnfrankedResidentApplyReducer, AuDividendUnfrankedNonResidentApplyReducer, AuStockEarningsApplyReducer, AuStockWithdrawalApplyReducer, AuDividendFrankedResidentHandler, AuDividendFrankedNonResidentHandler, AuDividendUnfrankedResidentHandler, AuDividendUnfrankedNonResidentHandler, AuStockEarningsHandler, AuStockWithdrawalHandler } from './finance/account-rules/au/au-brokerage-classes.js';
import { AuFixedIncomeEarningsApplyReducer } from './finance/account-rules/au/au-fixed-income-classes.js';
import { AU_FOREX_REALISATION, AU_FOREX_METHOD, isAuForexPool, auForexUnits, isWatchedAuForexPool, createAuForexObserver } from './finance/account-rules/au/au-forex-observer.js';
import { AuSeIncomeApplyReducer, AuWagesIncomeApplyReducer, AuSeIncomeHandler } from './finance/account-rules/au/au-income-classes.js';
import { AuHouseSaleApplyReducer, AuHouseSaleHandler } from './finance/account-rules/au/au-real-property-classes.js';
import { AuSavingsContributionApplyReducer, AuSavingsWithdrawalApplyReducer, AuSavingsEarningsApplyReducer, AuSavingsContributionHandler, AuSavingsWithdrawalHandler, AuSavingsEarningsHandler } from './finance/account-rules/au/au-savings-classes.js';
import { SuperContributionApplyReducer, SuperSacrificeApplyReducer, SuperNonConcessionalApplyReducer, AuSuperCapsAccumulateReducer, SuperWithdrawalContribApplyReducer, SuperWithdrawalEarningsApplyReducer, SuperEarningsApplyReducer, SUPER_CGT_DISCOUNT, superNetCapitalGain, superFundTaxRateOn, SuperCapitalGainApplyReducer, SuperContributionHandler, SuperWithdrawalContributionsHandler, SuperWithdrawalEarningsHandler, SuperEarningsDirectHandler } from './finance/account-rules/au/au-super-classes.js';
import { DOWNSIZER_MIN_AGE, DOWNSIZER_CAP_AUD, DOWNSIZER_MIN_OWNERSHIP_YEARS, downsizerContributions, SuperDownsizerContributionApplyReducer } from './finance/account-rules/au/downsizer-contribution.js';
import { MsbsFundedEarningsHandler, MsbsFundedEarningsApplyReducer, MsbsUnfundedIndexReducer, MsbsPensionHandler, MsbsElectionApplyReducer, MsbsPensionApplyReducer, MsbsPensionRevertReducer } from './finance/account-rules/au/msbs-classes.js';
import { MSBS_PRESERVED_FACTORS, MSBS_PENSION_FACTORS } from './finance/account-rules/au/msbs-valuation-factors.js';
import { MSBS_SCHEME, MSBS_DEFAULT_FUNDED_ALLOCATION, isMsbs, msbsDrawWindow, msbsElectionMs, indexUnfundedBenefit, fundedSleeveReturn, fundedSleeveParts, completedAge, msbsPreservedValue, msbsPensionFactor, msbsTotalSuperBalance, MSBS_PENSION_MINIMUM, MSBS_SPOUSE_SHARE, MSBS_FULL_RATE_PAYMENTS, isValidPensionShare, normalizePensionShare, validateMsbsAccounts, msbsConversionFactor, msbsElection, partYearIncrease, msbsPensionIncrease, pensionPaymentTax, superIncomeStreamTax, lumpSumTax } from './finance/account-rules/au/msbs.js';
import { hasSuperTaxFree, superTaxFreeOf, superTaxableOf, drawSuperTaxFree, taxFreeContributionFields, growSuperTaxFree } from './finance/account-rules/au/super-components.js';
import { auSuperKeyFor, auSuperKeysOf } from './finance/account-rules/au/super-fund-key.js';
import { preservationAge, auSuperReleaseMs, auSuperDrawStartMs, superMemberKey, superDrawStartIn } from './finance/account-rules/au/super-release.js';
import { BaseAccountModule } from './finance/account-rules/base-account-module.js';
import { bondPrincipalUnits, isForeignBondAccount, section988ForBondPrincipal, section988ForRedemption } from './finance/account-rules/bond-currency-basis.js';
import { hasCashFloor, cashFloorOf, floorTopUp, restoreFloorActions } from './finance/account-rules/cash-floor.js';
import { resolveCashKey, resolveDestinationCashKey, resolveSaleDestinationKey, resolvePresentCash, creditSaleProceeds } from './finance/account-rules/cash-routing.js';
import { cashOfMixed, cashUnitsOf, holdsCash, hasSleeves, nextMonthMs, RESCALE_ACTION_TYPES } from './finance/account-rules/cash-units.js';
import { accountCurrencyCode, isForeignCurrencyPool, computeCurrencyDisposition, blendCurrencyBasisRate, currencyPoolBusinessFraction, propertyExpenseBusinessFraction, blendExpenseBusinessFraction, realizeCurrencyDisposition, acquireCurrencyBasis } from './finance/account-rules/currency-basis.js';
import { isPeriodAdvance, isCurrencyLotPool, isWatchedCurrencyLotPool, createCurrencyLotObserver } from './finance/account-rules/currency-lot-observer.js';
import { LEDGER_METHOD, POOLING, LONG_TERM_DAYS, PERSONAL_DE_MINIMIS_USD, PERSONAL_CHARACTER, CurrencyLotPool, allocateGain } from './finance/account-rules/currency-lots.js';
import { InheritHandler, InheritApplyReducer, InheritanceNeTaxApplyReducer, InheritedRaDistributionHandler, InheritedRaDistributionApplyReducer } from './finance/account-rules/inheritance-classes.js';
import { INHERITED_RA_WINDOW, INHERITED_RA_DISTRIBUTION_STRATEGY, inheritedRaStrategy } from './finance/account-rules/inherited-ra-distribution-strategy.js';
import { loanKeyForProperty, findLoanForProperty, findLoansForProperty, LOAN_RATE_TYPE, boundaryMonth, loanClock, inFixedWindow, fixedWindowEndMonth, offsetApplies, LOAN_RATE_TERM_FIELDS, loanRateTerms, mortgageRateTerms, synthesizeLoanForProperty, propertyNeedsLoanPayment, accountNeedsLoanPayment, offsetBalanceForLoan, effectivePrincipal, resolveLoanRate, capFixedExtraRepayment, loanBreakCost, propertyLoanPayoffs, scheduledLoanPayment, postFixedReamortises, PAYMENT_SCHEDULE_PHASE, paymentSchedulePhase, resolvePaymentSchedule, SECTION_988_PERSONAL_DE_MINIMIS_USD, section988BusinessFraction, computeSection988Gain, blendSection988BookingRate, investmentInterestAction, LoanPaymentHandler, UsLoanPaymentHandler, AuLoanPaymentHandler, LoanPaymentApplyReducer, section988Residence } from './finance/account-rules/loan-classes.js';
import { US_PRIMARY_HOME_EXCLUSION_MFJ, US_PRIMARY_HOME_EXCLUSION_SINGLE, us121SurvivingSpouseWithinTwoYears, us121CeilingUsd, toMs, isMainResidenceThroughout, mainResidenceWindow, auMainResidenceExemption, us121Exclusion, unrecaptured1250Gain, cgtDiscountFraction } from './finance/account-rules/main-residence.js';
import { AuMortgagePaymentHandler, AuMortgagePaymentApplyReducer } from './finance/account-rules/mortgage-payment-classes.js';
import { decimalAgeAt, hasAgeGate, isAgeEligible, drawableBalance, penaltyFreeSliceOf, penaltyFreeAvailableFor, penaltyBearingSliceOf, penaltyFreeAvailable, unlocksAt } from './finance/account-rules/penalty-free-availability.js';
import { PROPERTY_PURCHASE_ORDER, resolvePurchasePrice, propertyNeedsPurchase, PropertyPurchaseHandler, UsPropertyPurchaseHandler, AuPropertyPurchaseHandler, PropertyPurchaseApplyReducer } from './finance/account-rules/property-purchase.js';
import { computeRentalMonth, UsRentalIncomeHandler, UsRentalIncomeApplyReducer, AuRentalIncomeHandler, AuRentalIncomeApplyReducer } from './finance/account-rules/rental-income-classes.js';
import { escalateShortfall, hasCounterpartAccount } from './finance/account-rules/shortfall-escalation.js';
import { ScheduledEarlyWithdrawalApplyReducer, EarlyWithdrawalPolicyHandler } from './finance/account-rules/us/early-withdrawal-classes.js';
import { IraContributionApplyReducer, IraWithdrawalContribApplyReducer, IraWithdrawalEarningsApplyReducer, IraEarningsApplyReducer, IraContributionHandler, IraWithdrawalContributionsHandler, IraWithdrawalEarningsHandler, IraEarningsHandler } from './finance/account-rules/us/ira-classes.js';
import { proRataIraSplit, debitIra, IraRolloverWithdrawalApplyReducer, IraRmdApplyReducer, IraRolloverWithdrawalHandler, IraRmdHandler, IraAnnualRmdHandler } from './finance/account-rules/us/ira-rollover-classes.js';
import { K401ContributionApplyReducer, K401EarningsApplyReducer, K401WithdrawalApplyReducer, K401ContributionHandler, K401EarningsHandler, K401WithdrawalHandler, K401RmdApplyReducer, K401AnnualRmdHandler, K401ToIraConversionApplyReducer, K401ToIraConversionHandler } from './finance/account-rules/us/k401-classes.js';
import { rmdBasisBalance, rmdBasisAction, RmdBasisRecordReducer } from './finance/account-rules/us/rmd-basis.js';
import { RothContributionApplyReducer, RothWithdrawalContribApplyReducer, RothWithdrawalEarningsApplyReducer, RothEarningsApplyReducer, RothContributionHandler, RothWithdrawalContributionsHandler, RothWithdrawalEarningsHandler, RothEarningsHandler } from './finance/account-rules/us/roth-classes.js';
import { RothConversionApplyReducer, RothConversionHandler, usBracketFillIncome, ltcgBandRoom, resolveFillCeilings, RothConversionPolicyHandler } from './finance/account-rules/us/roth-conversion-classes.js';
import { PENALTY_RATE, AGE_THRESHOLD, computeConversionRecapture } from './finance/account-rules/us/roth-conversion-lots.js';
import { RothRolloverContributionApplyReducer, RothRolloverWithdrawalContribApplyReducer, RothRolloverWithdrawalEarningsApplyReducer, RothRolloverContributionHandler, RothRolloverWithdrawalContributionsHandler, RothRolloverWithdrawalEarningsHandler } from './finance/account-rules/us/roth-rollover-classes.js';
import { UsAccountModule2024 } from './finance/account-rules/us/us-account-module-2024.js';
import { UsAccountModule2025 } from './finance/account-rules/us/us-account-module-2025.js';
import { UsAccountModule2026 } from './finance/account-rules/us/us-account-module-2026.js';
import { FixedIncomeContributionApplyReducer, FixedIncomeWithdrawalApplyReducer, FixedIncomeEarningsApplyReducer, StockContributionApplyReducer, StockDividendApplyReducer, BondCouponApplyReducer, StockEarningsApplyReducer, StockWithdrawalApplyReducer, FixedIncomeContributionHandler, FixedIncomeWithdrawalHandler, FixedIncomeEarningsHandler, StockContributionHandler, StockDividendHandler, StockEarningsHandler, StockWithdrawalHandler } from './finance/account-rules/us/us-brokerage-classes.js';
import { AU_COLLECTABLE_EXEMPT_COST_AUD, auCgtExemptionFor, CollectibleSaleApplyReducer, CollectibleValueChangeApplyReducer, CollectibleSaleHandler, CollectibleValueChangeHandler } from './finance/account-rules/us/us-collectible-classes.js';
import { getUsEarlyWithdrawalRules, supportsEarlyWithdrawal } from './finance/account-rules/us/us-early-withdrawal-rules.js';
import { SsIncomeApplyReducer, WagesIncomeApplyReducer, WagesWithheldApplyReducer, SeIncomeUsApplyReducer, BusinessIncomeApplyReducer, BonusApplyReducer, CompanySaleApplyReducer, SsIncomeHandler, WagesIncomeHandler, WagesWithheldHandler, SeIncomeUsHandler, BusinessIncomeHandler, resolveBonusEarner, BonusHandler, CompanySaleHandler } from './finance/account-rules/us/us-income-classes.js';
import { auMainResidenceExemptFraction, usPropertyAuMeasure, UsHouseSaleApplyReducer, UsHouseSaleHandler } from './finance/account-rules/us/us-real-property-classes.js';
import { usRmdApplicableAge, getUniformDistributionPeriod } from './finance/account-rules/us/us-rmd-uniform-table.js';
import { SS_MIN_CLAIM_AGE, SS_MAX_CLAIM_AGE, SS_CLAIM_AGES, FRA_OWN_TABLE, FRA_SURVIVOR_TABLE, DRC_TABLE, monthIndex, monthIndexToMs, attainDate, attainMonth, fullRetirementAge, fraMonth, normalizeClaimAge, entitlementMonth, drcMonthlyRate, earlyReduction, ownFactor, spousalReduction, spousalFactor, spousalPayable, SURVIVOR_RIB_LIM_FLOOR, claimMonthOf, survivorReduction, survivorFactor, survivorStartMonth, survivorBaseRatio, survivorBenefit } from './finance/account-rules/us/us-social-security-rules.js';
import { CUBE_SOURCE, isCubeAccount, buildAllocationCube } from './finance/allocation-reporting/allocation-cube.js';
import { buildAllocationSeries, mixAt } from './finance/allocation-reporting/allocation-grouping.js';
import { ASSET_CLASS_COLOR, ASSET_CLASS_COLOR_DARK, colorForSeriesKey } from './finance/allocation-reporting/allocation-palette.js';
import { createAllocationSampler, summarizeSamples, lastYearEndIndex, samplesToRows, samplesToTargetRows } from './finance/allocation-reporting/allocation-sampler.js';
import { ASSET_CLASS, ASSET_CLASS_VALUES, LIABILITY_CLASSES, assetClassForAllocation, exposureCountryForRateKey } from './finance/allocation-reporting/asset-class.js';
import { BOND_TYPE, BOND_TYPE_LABEL, bondTypeOf, rollupBonds, buildMaturityLadder } from './finance/allocation-reporting/bond-rollup.js';
import { MIX_CLASSES, ILLIQUID_CLASSES, mixPoint, buildMixSeries, mixSeriesFromRuns, mixBands, DEFAULT_MIX_THRESHOLDS, thresholdProbability, thresholdProbabilities, mixByOutcome, outcomeGapAt } from './finance/allocation-reporting/mix-distribution.js';
import { rollupBySecurity, totalSecurityRollup } from './finance/allocation-reporting/security-rollup.js';
import { buildTargetCube, targetedStateKeys, driftAgainstTarget } from './finance/allocation-reporting/target-cube.js';
import { USD, AUD, ACCOUNT_TYPE, InsufficientFundsError, Account, CheckingAccount, SavingsAccount, LoanAccount, OffsetAccount } from './finance/assets/account.js';
import { Asset, rejectRetiredYearFields, assertSpeculativeConsistency, isSpeculative } from './finance/assets/asset.js';
import { Bequest } from './finance/assets/bequest.js';
import { Collectible } from './finance/assets/collectible.js';
import { CompanyEquity } from './finance/assets/company-equity.js';
import { INHERITANCE_META_FIELDS, applyInheritanceMeta, serializeInheritanceMeta } from './finance/assets/inheritance-meta.js';
import { reconcileLedgerToBalance, debitLedgerForLoss, creditDerivedIncome, drawDerivedProRata, realiseDerivedGain, revalueLedger, deriveEarningsBasis, InvestmentAccount, BrokerageAccount, RetirementAccount, FourOhOneKAccount, RothAccount, TraditionalIRAAccount, SuperannuationAccount, MSBS_FIELDS, MsbsAccount } from './finance/assets/investment-account.js';
import { RealProperty } from './finance/assets/real-property.js';
import { roleCanHold, DEFAULT_LOCATION_POLICY, GOLD_PREFERENCE_BY_RESIDENCY, resolveLocationPolicy, RESTRICTABLE_CLASSES, normalizeClassRestrictions, collectClassRestrictionProblems, restrictMixForRole, planLocatedTargets } from './finance/behavioral/allocation-location.js';
import { BehavioralPanicSellApplyReducer } from './finance/behavioral/behavioral-panic-sell-apply-reducer.js';
import { BEHAVIORAL_STRATEGY_REGISTRY } from './finance/behavioral/behavioral-strategy-registry.js';
import { BondLadderReducer, DEFAULT_MIN_SLOT_BUY, ladderMarketYield, ladderSlotYield, ladderSlots, _slotLot, _freshLotId, buyIntoLadder, materializeLadder, ladderCarryover, absorbIntoLadder, _compactLadderLots } from './finance/behavioral/bond-ladder-reducer.js';
import { CashBucketDrawdownReducer } from './finance/behavioral/cash-bucket-drawdown-reducer.js';
import { ContributionSuspensionToggleReducer } from './finance/behavioral/contribution-suspension-toggle-reducer.js';
import { DownturnRothConversionReducer } from './finance/behavioral/downturn-roth-conversion-reducer.js';
import { DEFAULT_MIN_TOP_UP, normalizeForwardLadder, forwardLadderDates, forwardLadderGaps, socialSecurityRealAt, forwardLadderCapacity, buyForward } from './finance/behavioral/forward-ladder.js';
import { OpportunisticRebalanceApplyReducer } from './finance/behavioral/opportunistic-rebalance-apply-reducer.js';
import { OpportunisticRebalanceReducer } from './finance/behavioral/opportunistic-rebalance-reducer.js';
import { PanicSellReducer } from './finance/behavioral/panic-sell-reducer.js';
import { REBALANCE_LOT_INHERIT, REBALANCE_LOT_STRATEGIES, RebalanceToTargetApplyReducer, _sweepDust, _planEquityMarkets, _compactSeasonedLots } from './finance/behavioral/rebalance-to-target-apply-reducer.js';
import { ALLOCATION_LOCATION, TAX_ADVANTAGED_ROLES, TAXABLE_ROLES, US_TAX_ADVANTAGED_ROLES, countryForRole, roleCanHoldGold, ALLOCATION_SCHEDULE, REGIME_TARGET_PRIORITY, assertAuthoredMixes, collectAuthoredMixProblems, ageAsOf, interpolateGlidepath, resolveRegimeTarget, RebalanceToTargetReducer, _intlShareDrift } from './finance/behavioral/rebalance-to-target-reducer.js';
import { StockHarvestApplyReducer } from './finance/behavioral/stock-harvest-apply-reducer.js';
import { resolveSubstitute, resolveSubstituteSecurity } from './finance/behavioral/substitute-holding.js';
import { TaxGainHarvestHandler } from './finance/behavioral/tax-gain-harvest-handler.js';
import { tlhNoSubstituteRecordReducer, TaxLossHarvestHandler } from './finance/behavioral/tax-loss-harvest-handler.js';
import { AccountBuilder } from './finance/builders/account-builder.js';
import { PersonBuilder } from './finance/builders/person-builder.js';
import { US, AU, COUNTRY_CODES, currencyForCountry, defaultCurrencyForCountry, countryForCurrency, normalizeCountryCode } from './finance/country-codes.js';
import { buildDecisionGraphCsv } from './finance/decision-graph/decision-graph-csv.js';
import { DecisionPoint, DecisionGraph } from './finance/decision-graph/decision-graph-models.js';
import { DecisionGraphRegistry } from './finance/decision-graph/decision-graph-registry.js';
import { DecisionGraphResultStorage } from './finance/decision-graph/decision-graph-result-storage.js';
import { DecisionGraphRunner } from './finance/decision-graph/decision-graph-runner.js';
import { DecisionGraphStorage } from './finance/decision-graph/decision-graph-storage.js';
import { makeLeafEntry, resolveLeafEntry } from './finance/decision-graph/leaf-entry.js';
import { DEPENDENT_RELATIONSHIPS, dependentDay, authoredDependents, isUsCitizen, hasSsn, validateDependents, dependentsInYear, dependentCareRows, dependentCareThisMonth } from './finance/dependents.js';
import { TAX_CLASS, taxClassForRole, defaultRateProvider, afterTaxOptionsFromParams, afterTaxRateWarnings, warnAfterTaxRate, liquidationRateProvider, computeAfterTaxValue, computeAfterTaxNetWorth, computeAfterTaxNetLiquidity, deriveAfterTaxNetWorth, deriveAfterTaxNetLiquidity } from './finance/derived-metrics/after-tax.js';
import { metricRecords, deriveHouseholdMetrics } from './finance/derived-metrics/household-metrics.js';
import { isDrawdownAccessible, computeNetLiquidity, deriveNetLiquidity } from './finance/derived-metrics/net-liquidity.js';
import { computeNetWorth, computeNetWorthInclSpeculative, computeMsbsUnfundedBenefit, deriveNetWorth } from './finance/derived-metrics/net-worth.js';
import { computeOffsetCapacity, deriveOffsetCapacity } from './finance/derived-metrics/offset-capacity.js';
import { AddRegimeReducer } from './finance/economic-regimes/add-regime-reducer.js';
import { BOND_MATURITY_ORDER, BOND_MATURITY_EVENT, BOND_REDEEMED_TO_CASH, bondRedeemedToCashRecordReducer, BondMaturityReducer, nextBondMaturityWakeMs, buildBondMaturitySeed, BondMaturityHandler } from './finance/economic-regimes/bond-maturity-reducer.js';
import { BondPriceAdjustReducer } from './finance/economic-regimes/bond-price-adjust-reducer.js';
import { HISTORICAL_LAST_YEAR, HISTORICAL_FIRST_YEAR, MIN_BOOTSTRAP_WINDOW_YEARS, LATEST_BOOTSTRAP_FROM, JOINT_FIRST_YEAR, authoredBootstrapFrom, bootstrapActive, bootstrapWindowName, bootstrapWindowWarning, describeBootstrapWindow, authoredBootstrapStart, bootstrapPinnedRun, describeBootstrapStart, bootstrapStartWarning, ROLLING_SHADE_YEARS, rollingStartYears, applyRollingStart, pinnedHistorySpan } from './finance/economic-regimes/bootstrap-window.js';
import { BOND_YEAR_MS, yearsToMaturity, couponlessYield } from './finance/economic-regimes/couponless-yield.js';
import { drawYear, drawsCurrentYear } from './finance/economic-regimes/draw-year.js';
import { EconomicRecoveryTickHandler } from './finance/economic-regimes/economic-recovery-tick-handler.js';
import { EconomicShockHandler } from './finance/economic-regimes/economic-shock-handler.js';
import { EQUITY_NEAR_TERM_BASES, EQUITY_NEAR_TERM_BASIS_LABELS, DEFAULT_EQUITY_NEAR_TERM_YEARS, DEFAULT_EQUITY_ANCHOR_GLIDE_YEARS, DEFAULT_EQUITY_ANCHOR_NEAR_SHARE, anchorWeight, capeFitReal, valuationGap, equityAnchorPlan, anchorRatesFor, EquityAnchorReducer } from './finance/economic-regimes/equity-anchor.js';
import { EquityReturnReducer } from './finance/economic-regimes/equity-return-reducer.js';
import { EquityReturnStepReducer } from './finance/economic-regimes/equity-return-step-reducer.js';
import { EQUITY_RETURN_MODEL_IDS, EQUITY_RETURN_MODEL_LABELS, HISTORICAL_BOOTSTRAP_WINDOWS, bootstrapWindowFrom, HISTORICAL_BOOTSTRAP_SERIES, HISTORICAL_AU_SERIES, HISTORICAL_GOLD_SERIES, DEFAULT_GOLD_RETURN_VOL, MONTHLY_AVERAGE_SD_RATIO, EquityReturnTickHandler } from './finance/economic-regimes/equity-return-tick-handler.js';
import { EQUITY_YEAR_OPEN_ORDER, buildEquityYearOpenSeries, EquityYearOpenHandler } from './finance/economic-regimes/equity-year-open.js';
import { HISTORICAL_EQUITY_RETURNS } from './finance/economic-regimes/historical-equity-returns.js';
import { HISTORICAL_GOLD_RETURNS } from './finance/economic-regimes/historical-gold.js';
import { HISTORICAL_MACRO } from './finance/economic-regimes/historical-macro.js';
import { INFLATION_LEDGER_WINDOWS, openingPriceWindows, priceStepShare, calendarYears, priceLevelAt, openInflationLedger, accrueInflationLedger, creditedInflationRate, advancePathLedger, resetInflationLedgerWindow } from './finance/economic-regimes/inflation-ledger.js';
import { InflationPathReducer } from './finance/economic-regimes/inflation-path-reducer.js';
import { InflationStepReducer } from './finance/economic-regimes/inflation-step-reducer.js';
import { INFLATION_MODEL_IDS, INFLATION_MODEL_LABELS, HISTORICAL_JOINT_WINDOW, jointInflationActive, jointWindowIndex, skewedInflationDeviation, combineInflationLatent, expectedInflationDeviation, inflationProcessConfig, InflationTickHandler } from './finance/economic-regimes/inflation-tick-handler.js';
import { INDEX_BASE, indexMarkets, lastYearEndBefore, yearEndsBetween, seedIndexLevels, stepIndexLevels, markDownIndexLevels, MarketIndexReducer, MARKET_INDEX_STEP_ORDER, buildMarketIndexStepSeries, MarketIndexStepHandler } from './finance/economic-regimes/market-index.js';
import { MARKET_GROWTH_PARAMS, marketReturnFor, CAPE_FIT, DEFAULT_INFLATION_ANCHOR } from './finance/economic-regimes/market-returns.js';
import { PrimeRelinkReducer } from './finance/economic-regimes/prime-relink-reducer.js';
import { PropertyReturnStepReducer } from './finance/economic-regimes/property-return-step-reducer.js';
import { PropertyReturnTickHandler } from './finance/economic-regimes/property-return-tick-handler.js';
import { RATE_KEYS, RATE_KEY_META, RATE_KEY_CLASS_MEMBERS, EQUITY_SLEEVES, EQUITY_SLEEVE_COUNTRY, DEFAULT_EQUITY_BETA, DEFAULT_EQUITY_IDIO, DEFAULT_EQUITY_IDIO_LOCAL, PROPERTY_SLEEVES, DEFAULT_RE_BETA, DEFAULT_RE_IDIO, ROLE_TO_RATE_KEY, MEMBER_RATE_KEY_BY_ROLE, INTEREST_RATE_KEYS, CASH_PRIME_KEY_BY_RATE_KEY, SAVINGS_KEY_BY_COUNTRY, PRIME_KEY_BY_COUNTRY } from './finance/economic-regimes/rate-keys.js';
import { RecoveryCurves } from './finance/economic-regimes/recovery-curves.js';
import { RegimeApplyReducer } from './finance/economic-regimes/regime-apply-reducer.js';
import { STRESS_TAGS, regimeMeetsSeverity, stressRegimes, isStressed } from './finance/economic-regimes/regime-stress.js';
import { REGIME_TAG } from './finance/economic-regimes/regime-tag.js';
import { RemoveRegimeReducer } from './finance/economic-regimes/remove-regime-reducer.js';
import { RevalueAssetReducer } from './finance/economic-regimes/revalue-asset-reducer.js';
import { STARTING_RATE_PARAMS, STARTING_INFLATION_PARAMS, ALL_STARTING_PARAMS, anyStartingParam, DEFAULT_RATE_REVERSION_SPEED, startingRatesPlan, startingInflationAt, applyStartingInflation, inflationAnchorsFor, expectedMeanInflationFor, expectedPriceFactor, priceFactorForParams, expectedMeanInflation, startingDeviationsAt, applyStartingDeviations, openingInterestRates, StartingRatesReducer } from './finance/economic-regimes/starting-rates.js';
import { stockBondCorrelationOf, stockBondCorrelationActive, stockBondCorrelationWarnings } from './finance/economic-regimes/stock-bond-correlation.js';
import { YieldCurveReducer } from './finance/economic-regimes/yield-curve-reducer.js';
import { YieldCurveStepReducer } from './finance/economic-regimes/yield-curve-step-reducer.js';
import { YieldCurveTickHandler } from './finance/economic-regimes/yield-curve-tick-handler.js';
import { countryOfRateKey, interpolateSpread, resolveYield, trailingInflation, TIPS_EXPECTED_INFLATION_MODES, tipsExpectationSpec, expectedInflation, tipsRealYield, composeYieldCurve, shapeDelta } from './finance/economic-regimes/yield-curve.js';
import { ARRIVAL_MODES, shockArrivalKeys, isRandomArrival, validateArrival, drawWindowArrival, drawRateArrivals, drawShockArrivals, firstArrival, applyShockArrivals } from './finance/economic-shocks/shock-arrival.js';
import { SHOCK_LIBRARY, SHOCK_PRESET_OPTIONS } from './finance/economic-shocks/shock-library.js';
import { ols, skewness, sd, trendDeviations, sharedYears, countyYieldStats, plantingToHarvestLogChange, annualizedVol, priceYieldBeta, quartiles, calibrateFromNass, FARM_CALIBRATION } from './finance/farm/farm-calibration.js';
import { poolJob, FARM_ACTION_TYPES, FarmPostHandler, FarmGrainInHandler, FarmGrainOutHandler, FarmPaymentHandler, FarmLedgerReducer } from './finance/farm/farm-classes.js';
import { FARM_RESULT_VERSION, communityCollegeTaxPaid, exportYear, exportOperators, buildFarmExport, validateFarmExport, fullYearRow } from './finance/farm/farm-export.js';
import { FARM_MC_SCENARIO, FARM_BASES, farmPathMetrics } from './finance/farm/farm-mc-scenario.js';
import { FarmMcConfig, FARM_MC_SPREADS, buildYieldMcConfigs, buildPriceMcConfigs, buildMultiplierMcConfigs, calibratedPriceVolFor, withPriceVol, FarmMcRunner, isFarmIncomeMetric, summarizeFarmMetrics, farmPathBag, applyFarmPath, snapshotFarmPriceVol, restoreFarmPriceVol } from './finance/farm/farm-mc.js';
import { FARM_EVENT, operatorJob, fieldJob, poolKey, compileFarmEvents, contractedByPool } from './finance/farm/farm-postings.js';
import { FARM_PRICE_HISTORY } from './finance/farm/farm-price-history-data.js';
import { PRICE_HISTORY_CROPS, PRICE_HISTORY_LIMITS, parseNassMonthlyPrices, priceHistoryData, renderPriceHistoryModule, nextMonth, priceHistory, priceHistoryBetween, latestPriceMonth } from './finance/farm/farm-price-history.js';
import { harvestPrice, settleInsurance, REFERENCE_PRICES, LOAN_RATES, ARC_YEARS, ARC_PAYMENT_ACRES_SHARE, ARC_PLC_PAYMENT_LIMIT, arcTerms, loanRate, olympicAverage, arcBenchmarkPrice, arcCountyRate, nationalPrice, settleArc } from './finance/farm/farm-programs.js';
import { FARM_TABLES, TRUCKING_LEGS, SEASON_TABLES, TENURE, OVERHEAD_BASIS, SEASON_MULTIPLIERS, categoryMultiplierField, INTEREST_CATEGORIES, INSURANCE_PLANS, INSURANCE_UNITS, ARC_PRACTICES, ARC_CROPS, INSURABLE_CROPS, CROPS, DEFAULT_PREPAY_CATEGORIES, defaultCalendar, seasonWindow, normalizeFarm, validateFarm, realizedYield, farmAdvisories, harvestDateFor, priceOn, applyPricePath } from './finance/farm/farm-records.js';
import { farmLedger, farmGrainMoves, farmGrainSales, jobCostReport, breakevens, sumPlanRows, farmCashSeries, cashReport, section451f, section464 } from './finance/farm/farm-reports.js';
import { runFarm, planFarm, farmReports } from './finance/farm/farm-run.js';
import { WORKBOOK_SHEETS, PRO_RATA, parseCsv, cellNumber, importFarmWorkbook } from './finance/farm/farm-workbook.js';
import { FARM_YIELD_HISTORY } from './finance/farm/farm-yield-history-data.js';
import { OWN_COUNTY_MIN_YEARS, POOL_MIN_YEARS, parseNassCountyCornYields, yieldHistoryData, renderYieldHistoryModule, farmCounty, yieldYearPool, expandYieldYears } from './finance/farm/farm-yield-history.js';
import { SCHEDULE_F_LINES, SCHEDULE_F_LINE_ORDER, PRODUCT_CATEGORIES, COST_CATEGORIES, INCOME_CATEGORIES, COSTING_CATEGORIES, categoryLine, categoryLabel, isProductCategory } from './finance/farm/schedule-f.js';
import { CurrencyConverter } from './finance/fx/currency-converter.js';
import { USD_AUD_H10_MONTHLY } from './finance/fx/data/usd-aud-h10-monthly.js';
import { convertExpenseToAccount, rebaseAtAnchor } from './finance/fx/expense-fx.js';
import { fxRate, fxFeeIn, convertNetOfFee, grossUpForTarget } from './finance/fx/fx-conversion.js';
import { CurrencyPair, FxEngine } from './finance/fx/fx-engine.js';
import { DEFAULT_USD_AUD_RATE, DEFAULT_FX_LONG_RUN_USD_AUD, FX_LONG_RUN_SOURCES, backOutFxLongRun, fxLongRunOf, fxLongRunPlan, fxLongRunShiftAt } from './finance/fx/fx-long-run.js';
import { pppIndexUsdAud, pppSampleAdvance, FxPppReducer } from './finance/fx/fx-ppp-reducer.js';
import { FX_PROCESS_MODELS, FX_PROCESS_MODEL_IDS, gaussianFrom } from './finance/fx/fx-process-models.js';
import { FxProcessReducer } from './finance/fx/fx-process-reducer.js';
import { FxRefreshReducer } from './finance/fx/fx-refresh-reducer.js';
import { DEFAULT_FX_EQUITY_CORRELATION, regimesContributesFxProcess, crossBorderContributesFxProcess, FxService } from './finance/fx/fx-service.js';
import { FxStepApplyReducer } from './finance/fx/fx-step-apply-reducer.js';
import { FxTickHandler } from './finance/fx/fx-tick-handler.js';
import { FxTransferApplyReducer } from './finance/fx/fx-transfer-apply-reducer.js';
import { FxTransferToHandler } from './finance/fx/fx-transfer-handler.js';
import { HEDGE_YEAR_END_ORDER, buildHedgeYearEndSeries, HedgeYearEndHandler, HedgeYearEndReducer } from './finance/fx/hedge-year-end.js';
import { realRatesOf, realFromUsd } from './finance/fx/real-basis.js';
import { toBaseCurrency, currencyOf } from './finance/fx/to-base-currency.js';
import { UsdAudPair } from './finance/fx/usd-aud-pair.js';
import { AssetAppreciationHandler, AssetAppreciateReducer } from './finance/handlers/asset-appreciation-handler.js';
import { BondAccretionHandler } from './finance/handlers/bond-accretion-handler.js';
import { BondCouponScheduledHandler } from './finance/handlers/bond-coupon-handler.js';
import { BondSleeveCouponHandler } from './finance/handlers/bond-sleeve-coupon-handler.js';
import { CashSleeveInterestHandler } from './finance/handlers/cash-sleeve-interest-handler.js';
import { ChangeResidencyHandler } from './finance/handlers/change-residency-handler.js';
import { ChangeStateResidencyHandler } from './finance/handlers/change-state-residency-handler.js';
import { DividendScheduledHandler } from './finance/handlers/dividend-scheduled-handler.js';
import { IntlRothEarningsHandler, IntlIraEarningsHandler, IntlK401EarningsHandler, IntlUsStockEarningsHandler, IntlAuStockEarningsHandler, IntlAuStockDividendHandler, AuSavingsInterestHandler, AuFixedIncomeInterestMonthlyHandler, FixedIncomeInterestHandler, SuperEarningsHandler } from './finance/handlers/earnings-handlers.js';
import { HouseRunningCostHandler } from './finance/handlers/house-running-cost-handler.js';
import { IntlTransferToUsHandler, IntlTransferToAuHandler } from './finance/handlers/intl-transfer-handlers.js';
import { MonthlyExpensesHandler } from './finance/handlers/monthly-expenses-handler.js';
import { MonthlySocialSecurityHandler } from './finance/handlers/monthly-social-security-handler.js';
import { MortalityHandler } from './finance/handlers/mortality-handler.js';
import { OutOfFundsHandler } from './finance/handlers/out-of-funds-handler.js';
import { WITHHOLDING_METHOD, PAYROLL_STAGE, hasPayrollContributions, US_CONTRIBUTION_FIELDS, AU_CONTRIBUTION_FIELDS, computePayroll, PayrollHandler } from './finance/handlers/payroll-handler.js';
import { RealPropertyRepairTickHandler } from './finance/handlers/real-property-repair-tick-handler.js';
import { SpendingRefillHandler } from './finance/handlers/spending-refill-handler.js';
import { UsSavingsInterestMonthlyHandler } from './finance/handlers/us-savings-interest-handler.js';
import { ALLOCATION, ALLOCATION_VALUES, COLLECTIBLE_ALLOCATIONS, isCollectibleAllocation, MIX_SUM_EPSILON, totalizeMix, isTotalMix, assertTotalMix } from './finance/holdings/allocation.js';
import { resolveScheduledRate } from './finance/holdings/appreciation-schedule-utils.js';
import { AU_FX_BASIS_RATE, auFxStampRate, auSpotRate, auSpotFor, assetCurrency, auFxAssetStampRate, auFxContext, auBaseMul, withAuFxRate, blendedAuFxRate, mergedAuFxRate, auResidentFxContext, isDiv230Bond, isAuOrdinaryBond, auAccretionLeg } from './finance/holdings/au-fx-basis.js';
import { bootstrapHoldingSplit } from './finance/holdings/bootstrap-holding-split.js';
import { CorporateActionHandler, CorporateActionApplyReducer } from './finance/holdings/corporate-action-classes.js';
import { CORPORATE_ACTION_KIND, normalizeCorporateAction, applyCorporateAction, registryPatchFor } from './finance/holdings/corporate-action.js';
import { FX_EXPOSURE_BY_MARKET, DEFAULT_GOLD_HEDGE_RATIO, DEFAULT_HEDGE_RATIO_BY_ROLE, HEDGE_TAX_TREATMENTS, DEFAULT_HEDGE_TAX_TREATMENT, DEFAULT_HEDGE_FOREIGN_CASH_RATE, DEFAULT_HEDGE_COST, hedgeRatioOf, fxExposureOf, fxMoveFor, expectedFxMoveFor, hedgeCarryFor, currencyOverlay, incomeHedgeSplit, nextCarriedLoss } from './finance/holdings/currency-overlay.js';
import { DEFAULT_ALLOCATION_BY_ROLE, DEFAULT_ALLOCATION_BY_TYPE, resolveDefaultAllocation, CLASS_KEYS_BY_ALLOCATION, EQUITY_MARKETS_BY_COUNTRY, DEFAULT_EQUITY_MARKET_MIX_BY_ROLE, resolveEquityMarketMix, resolveRateKey, INTEREST_BEARING_ALLOCATIONS, assertInterestBearingHoldings } from './finance/holdings/default-allocations.js';
import { normalizeDrawdownSequence } from './finance/holdings/drawdown-sequence.js';
import { EQUITY_EARNINGS_CADENCES, DEFAULT_EQUITY_EARNINGS_CADENCE, MONTHLY_GROWTH_ORDER, MONTHLY_DIVIDEND_ORDER, MONTHLY_ACCRETION_ORDER, DIVIDENDS_PER_YEAR, equityEarningsCadence, isMonthlyEarnings, earningsSchedule, withEarningsCadence, periodRate, shapedPeriodRate, sleeveOfRateKey, multiplicativePrice, isQuarterEnd } from './finance/holdings/earnings-cadence.js';
import { effectiveEquityReturn } from './finance/holdings/effective-return.js';
import { HOLDING_ACTION_TYPES, VALUE_KIND, HOLDING_ACTION_ENTRIES, HoldingTransactAction, batchHoldingActions, HoldingRevalueAction, HoldingSetBasisAction, HoldingSplitAction, HoldingRetitleAction, HOLDING_ACTION_CLASSES, registerHoldingActionTypes } from './finance/holdings/holding-actions.js';
import { UNALLOCATED, HOLDING_ACTIVITY_KIND, snapshotHoldings, totalSnapshot, groupSnapshotByAllocation, buildHoldingActivity } from './finance/holdings/holding-activity.js';
import { YEAR_MS, LONG_TERM_TEST, isLongTerm, disposalTermFields, pficOrdinaryFields, singleAssetTermFields, auIndexedCostBase, auCpiRate, auCpiLevel } from './finance/holdings/holding-period.js';
import { HoldingTransactReducer, HoldingRevalueReducer, HoldingSetBasisReducer, HoldingSplitReducer, HoldingRetitleReducer, HOLDING_REDUCER_CLASSES, _syncBalance } from './finance/holdings/holding-reducers.js';
import { instrumentOf, isHeldToMaturity, bookHoldings, securityOf, instrumentFieldOf, isUnitised, PAR_PER_UNIT, unitiseBond, unitiseEquity, prevailingPrice, syncHolding, indexedRedemptionValue, redemptionValue, promoteToUnitised, projectHoldingsToState, resize, addValue, blendedPriceLevel, addToCountryBases, reprice, split, establish, scaleHoldings, rescaleHoldingsToBalance, lotVintage, openingMixOf, openingMixShares, vintageLotId, distributeHoldingsCredit, reinvestDividend, holdingsOutOfSync, LOT_POLICIES, compactLots } from './finance/holdings/holding-utils.js';
import { applyCashBasisInvariant, Holding } from './finance/holdings/holding.js';
import { couponFederalExempt, couponStateExempt, baseDividendYield, dividendYieldFor, priceOf, computeHoldingsGrowth, computeHoldingsDividends, computeFundIncome, computeHoldingsCoupons, couponFiringFraction, couponFiringIndex, resolvePrevailingCouponRate, couponBucketKey, mergeCouponReinvestLots, computeHoldingsAccretion, computeHoldingsCashInterest } from './finance/holdings/holdings-earnings.js';
import { consumeHoldings, consumeHoldingsFifo } from './finance/holdings/holdings-fifo.js';
import { SLEEVE_ORDER, LOT_STRATEGY, purchaseTs, SLEEVE_ORDER_MODES, LOT_STRATEGIES, DRAWDOWN_SLEEVE_CLASSES, SLEEVE_WEIGHT_PREFIX, SLEEVE_WEIGHT_SEP, SLEEVE_WEIGHT_MODE, sleeveWeightKey, sleeveWeightsFromParams, resolveDrawdownSelection, withSleeveInclude, withRebalanceCoupling, LONG_TERM_GAIN_WEIGHT, buildHoldingsComparator } from './finance/holdings/holdings-selection.js';
import { SECURITY_FIELDS, US_TAX_VEHICLE, US_TAX_VEHICLES, RESERVED_US_TAX_VEHICLES, makeSecurity, buildSecurityRegistry, assertAllocationMatch, identityGroupOf, SYNTHETIC_SECURITY_PREFIX, syntheticSecurityId, syntheticEquitySecurities, scenarioSecurityRegistry } from './finance/holdings/security.js';
import { US_FX_BASIS_RATE, isUsPficLot, isUsDebtLot, takesUsFxRate, takesUsFxStamp, usSpotRate, usFxStampRate, usFxStamp, usFxContext, usBaseMul, blendedUsFxRate, mergedUsFxRate, blendedBondFxRate, mergedBondFxRate, usFxAssetStampRate, usFxAssetContext, blendedAssetUsFxRate, usDisposalBases, usHarvestView } from './finance/holdings/us-fx-basis.js';
import { JournalDataSource } from './finance/journal-data-source.js';
import { JournalQueryApi } from './finance/journal-query-api.js';
import { exportDrillReports } from './finance/journal-reporting/drill-report-export.js';
import { PRICE_LEVEL_PATHS, JournalPriceLevels, PriceLevelPoints, liveJournalPriceLevels } from './finance/journal-reporting/journal-price-levels.js';
import { buildReportRows, rowsToCsv, generateReportCsv } from './finance/journal-reporting/report-csv.js';
import { USD_AUD_PATH, JournalFxRates, normalizeAggregateCurrency, realFieldName, deflateAggregateFields, FxRatePoints } from './finance/journal-reporting/report-currency.js';
import { ReportDefinition, ReportDefinitionRegistry } from './finance/journal-reporting/report-definition-registry.js';
import { createReportApis, apiFor, runReport } from './finance/journal-reporting/run-report.js';
import { JournalReportingService } from './finance/journal-reporting-service.js';
import { DEFAULT_ALPHA, BoundedMeanSequence, signedMeanSequence, pairedSequences } from './finance/monte-carlo/confidence-sequence.js';
import { DEFAULT_MC_VARIABLE_CONFIGS, IntlRetirementMcConfig } from './finance/monte-carlo/intl-retirement-mc-config.js';
import { mcInertWarnings, IntlRetirementMcRunner } from './finance/monte-carlo/intl-retirement-mc-runner.js';
import { CDC_2024, AU_2022, lookupLifeTable } from './finance/monte-carlo/life-tables.js';
import { RETURN_BAND_EDGES, runsToRows, startYearFields, byStartYear, pairedRescues, pairedMetric, sharedSeedCount, pairingMismatches, failureRate, failureByBand, failureDrivers } from './finance/monte-carlo/mc-analysis.js';
import { mcRowFor, CENTER_SOURCES, refineCenterSource, variablesMissingCenter, McConfig } from './finance/monte-carlo/mc-config.js';
import { GRID_STATS, GRID_READINGS, FAILURE_RATE, GRID_METRICS, gridMetric, normalizeGridReading, GRID_CONSTRAINT_OPS, DEFAULT_GRID_COLUMNS, betterOp, normalizeGridConstraints, activeConstraints, normalizeGridColumns, constraintThreshold, gridConstraintCheck, gridCellMetric, rankCells } from './finance/monte-carlo/mc-grid-metrics.js';
import { gridCellRuns, McGridRunner } from './finance/monte-carlo/mc-grid-runner.js';
import { GRID_MODES, MAX_AXIS_VALUES, nearestIndex, cellIndexOf, referenceCellOf, summarizeGridCell } from './finance/monte-carlo/mc-grid.js';
import { get, set } from './finance/monte-carlo/mc-param-paths.js';
import { McRunner, summarizeProvenance, median, percentile } from './finance/monte-carlo/mc-runner.js';
import { computeNetWorthUsd, computeHouseValueUsd, MC_SAMPLER_CADENCE, createMcSampler, extractYearlyTimeSeries, computePathShape } from './finance/monte-carlo/mc-sampling.js';
import { DEFAULT_MC_SCENARIO_KIND, MC_SCENARIOS, mcScenarioFor, MC_PARAM_STREAM, perturbParams, applyMcPaths, mcReturnPaths, mcEquityWindow, mcEquityStart, mcPrimeModel, mcInflationModel, mcEquityModel, samplingSignature, createIterationSimulation, buildIteration, buildIterationRunner, spendingCubeOf, initMcContext, runMcIteration, gridCellParams, runGridTask } from './finance/monte-carlo/parallel/mc-worker-core.js';
import { browserMcSpawn, McWorkerPool } from './finance/monte-carlo/parallel/mc-worker-pool.js';
import { adviceSignals } from './finance/mpc/advice-signals.js';
import { rollForwardWithControls, recordDecisionRecord, readDecisionRecords, readDecisionRuns } from './finance/mpc/apply-forward.js';
import { COCKPIT_CONTROLS, endPoolSession, CockpitController } from './finance/mpc/cockpit-controller.js';
import { DecisionRecordRegistry } from './finance/mpc/decision-record-registry.js';
import { DecisionRecordStorage } from './finance/mpc/decision-record-storage.js';
import { applyHarvestPlan, paramKeyOf, readParamValue, upsertParam, inferParamType, withIncluded } from './finance/mpc/harvest-apply.js';
import { foldHarvestPlan, feasibilityOfResult, checkHarvestFeasibility, describeFeasibility } from './finance/mpc/harvest-feasibility.js';
import { resolveStaticLevers, foldScheduleBakes, mergeResolved } from './finance/mpc/harvest-resolve.js';
import { HARVEST_FORMS, COLLAPSE_RULES, requiresIncludes, isIncludesRequirement, requirementSatisfied, harvestDecisions, pointHarvest, collapseConsecutive, ageAt, resolveBirthDate, _internals } from './finance/mpc/harvest.js';
import { LEVER_PROBLEM_KIND, leverHygieneProblems } from './finance/mpc/lever-hygiene.js';
import { INERT_LEVER_KIND, leverGateForParam, inertLeverProblems } from './finance/mpc/lever-inertness.js';
import { BAND_KEY_PREFIX, bandKey, bandKeyAge, SPENDING_SCHEDULE, DRAWDOWN_XBORDER_SCHEDULE, DRAWDOWN_WITHINTIER_SCHEDULE, DRAWDOWN_SLEEVE_SCHEDULE, presentRolesFromState, DRAWDOWN_WEIGHTS_SCHEDULE, drawdownPriorityPatch, ALLOCATION_MIX_SCHEDULE, BOND_LADDER_SCHEDULE, YEAR_KEY_PREFIX, YEAR_FIELD_SEP, yearKey, yearKeyParts, ROTH_SCHEDULE, EARLY_WITHDRAWAL_SCHEDULE, foldInForceDecisions, POOL_SHAPE_SCHEDULE, POOL_TARGET_SCHEDULE, poolTargetKeyParts, shapeIdsOf, poolGraphCompilesSpendOrder, LEVER_SCHEDULE, leverRequirement } from './finance/mpc/lever-schedule.js';
import { runMpc, makeInitialSnapshot } from './finance/mpc/mpc-controller.js';
import { MpcDecisionScheduleReducer } from './finance/mpc/mpc-decision-schedule-reducer.js';
import { replayDecisions } from './finance/mpc/replay.js';
import { RUN_AXIS_PROBLEM_KIND, pinnedParamsOf, runAxisProblems } from './finance/mpc/run-axis-hygiene.js';
import { assertRunIsPlayable, collectRunPlayability, foldQueueLeverRuns } from './finance/mpc/run-compile-fold.js';
import { decisionsFromRecords, buildRunEntry, checkRunFeasibility, saveRunToScenario } from './finance/mpc/run-record.js';
import { resolveActiveMpcRun, activeDecisionsAt, allDecisionsOf, truncateActiveRunAt, describeRunSource, makeRunKey, mpcRunOptions } from './finance/mpc/run-schedule.js';
import { optRowFor, DEFAULT_OPTIMIZATION_CONFIGS, buildOptVariables, buildGridAxes } from './finance/optimization/intl-retirement-opt-config.js';
import { IntlRetirementOptimizer } from './finance/optimization/intl-retirement-optimizer.js';
import { OPT_DATE_TYPE, parseDateAnchor, toUtcDate, isoDay, dateOrdinal, ordinalToIso, isDateVariable, dateSolverView, dateParamValue, dateSolverValue, paramCandidate, formatDateValue } from './finance/optimization/opt-date.js';
import { valuesForConfig, cartesianProduct } from './finance/optimization/opt-values.js';
import { OPT_PARAM_TYPES, isIntegralVariable, DEFAULT_TERMINAL_WEALTH_PENALTY, DEFAULT_DEFICIT_PENALTY, windowedDeficit, infeasibilityOf, isFeasibleResult, INFEASIBLE_OFFSET, DIE_WITH_TARGET_FAMILY, DIE_WITH_TARGET_AXES, resolveTerminalKey, terminalAxesFor, OPTIMIZATION_OBJECTIVES, OBJECTIVE_FAMILY_LABELS, objectivePrimaryMetric, objectiveIsWindowable, resolveDieWithTargetKey, groupedObjectiveOptions } from './finance/optimization/optimization-objectives.js';
import { OptimizationProblem } from './finance/optimization/optimization-problem.js';
import { initProblem, runTask, runSeriesTask } from './finance/optimization/parallel/rollout-worker-core.js';
import { rolloutContext, browserRolloutSpawn, RolloutWorkerPool } from './finance/optimization/parallel/rollout-worker-pool.js';
import { rolloutProfiler } from './finance/optimization/rollout-profiler.js';
import { CemSolver } from './finance/optimization/solvers/cem-solver.js';
import { GridSearchSolver } from './finance/optimization/solvers/grid-search-solver.js';
import { PatternSearchSolver } from './finance/optimization/solvers/pattern-search-solver.js';
import { qpPolish, QpPolishSolver } from './finance/optimization/solvers/qp-polish.js';
import { RandomSolver } from './finance/optimization/solvers/random-solver.js';
import { SimulatedAnnealingSolver } from './finance/optimization/solvers/simulated-annealing-solver.js';
import { SOLVER_REGISTRY, createSolver } from './finance/optimization/solvers/solver-registry.js';
import { makeSeededRng, presentEntries, EvalLedger } from './finance/optimization/solvers/solver-support.js';
import { ownershipFractions, splitByOwnership, resolveAttributionAsset, resolveAttributionFractions, accumulateByOwnership } from './finance/ownership-utils.js';
import { CANCELLED, workerError, defaultPoolSize, WorkerPool } from './finance/parallel/worker-pool.js';
import { isParamVisible, visibleWhenControllers, isParamInert, inertWhenControllers, controllableVariables, scenarioParamValues, primeRatesOf, marketRatesOf, paramSchemaDefaults, indexParamSchema, resolveSweepVariables, groupWithAliasSuccessor, SWEEP_KINDS, sweepKindOf, harvestSweepVariables } from './finance/param-schema-utils.js';
import { auFinancialYearOf, monthlyAuSuper } from './finance/payroll/au-super-caps.js';
import { BUSINESS_INCOME_KINDS, DEFAULT_PAYMENT_DAY, validateBusinessIncome, validateBusinessIncomePaths, validateUsPriorReturns, businessIncomeDates, businessIncomeAmounts } from './finance/payroll/business-income.js';
import { JOB_EMPLOYER_TERMS, JOB_DATE_FIELDS, wageIndexCountry, spellsOf, hasSpells, wholeYearsSince, spellAt, wageAt, earnerView, anySpellTerm, everEarns, lastWorkDate, buildSpells, buildSpellsByPerson, JOB_DATE_REACH_MONTHS, JOB_MIN_LENGTH_MONTHS, jobDateLevers, jobDateRangeConflicts, bonusJobProblem, validateBonuses, validateJobs } from './finance/payroll/employment.js';
import { DEFAULT_MATCH_TIERS, matchedFraction, resolveMatchTiers, monthlyK401 } from './finance/payroll/k401-limits.js';
import { WAGE_APPLY_TYPES, WITHHELD_TYPE, CONTRIBUTION_STREAMS, monthKeyOf, listPaycheques, buildPaycheque, buildContributionsByYear, buildSuperCapRows } from './finance/payroll/paycheque-report.js';
import { ELECTION_KIND, PAYROLL_ELECTION_META, PAYROLL_ELECTION_META_BY_FIELD, householdParamFor, inheritedValue } from './finance/payroll/payroll-election-meta.js';
import { SPLIT_MODE, DEPOSITABLE_ROLES, isDepositable, _resetSplitWarnings, splitWage, creditPay } from './finance/payroll/wage-splits.js';
import { buildMonthPeriod, buildUsCalendarYear, buildAuFiscalYear, applyTo } from './finance/period/period-builder.js';
import { Period, PeriodRelationship, PeriodService } from './finance/period/period-service.js';
import { Person, PAYROLL_ELECTION_FIELDS } from './finance/person.js';
import { LIQUIDITY_AXIS_TARGET_PARAMS, isLiquidityAxisKey, bakeLiquidityAxes } from './finance/pools/liquidity-axis-bake.js';
import { POOL_TARGET_MODE, AMORTIZED_BASIS, graphUsesRealYield, graphUsesAmortizedTarget, isRemainderTarget, POOL_SPEND_BASIS, POOL_ACCESS_MODE, POOL_REFILL, POOL_CAPACITY_MODE, FLOW_CADENCE, POOL_DRAWDOWN_BASIS, POOL_GATE_SCOPE, PROBLEM_SEVERITY, blockingProblems, FLOW_EXECUTOR, depositKeyFor, purchaseTargetFor, normalizeLiquidityGraph, compileToDrawdownSequence, poolsClaimingClass, resolveLiquidityGraph, collectAuthoredGraphProblems, resolveLiquidityGraphSchedule, activeGraphAt } from './finance/pools/liquidity-graph.js';
import { POOL_AXIS_PROBLEM_KIND, poolAxisProblems, targetVocabularyProblems } from './finance/pools/pool-axis-hygiene.js';
import { PoolFlowApplyReducer } from './finance/pools/pool-flow-apply-reducer.js';
import { PoolFlowReducer } from './finance/pools/pool-flow-reducer.js';
import { GATE_KEY_PREFIX, GATE_AXIS_FIELD, GATE_DWELL_DEFAULT, GATE_THRESHOLD_RANGES, GATE_DWELL_RANGE, GATE_CLAUSE_ID_RE, gateAxisKey, parseGateAxisKey, gateOverridesFrom, applyGateOverridesToGate, applyGateOverridesToGraph, applyGateOverridesToShapes, gateClauseAxes, gateAxisLabel, resolveGateAxisCenters } from './finance/pools/pool-gate-axis.js';
import { POOL_CUBE_FIELDS, POOL_EVENT_KIND, buildPoolHistory, poolHistoryRows, poolShapeSpans, poolTargetScaleSteps, poolTopology, poolSeries, reserveSeries, tiePoolHistory, latestPools } from './finance/pools/pool-history.js';
import { poolMarketReturn, householdSleeveReturn, graphAccountKeys, claimValueNative, loanForOffset, loansForOffset, annualSpendBase, annualEssentialBase, priceLevelFor, poolMetrics, allPoolMetrics, poolContext, RESERVE_CLASSES, householdReserve } from './finance/pools/pool-metrics.js';
import { SESSION_END, authoredFactorAt, authoredShapeAt, sessionTails, describeSessionTail, lastSessionYear, endSessionRows } from './finance/pools/pool-session-end.js';
import { BASE_SHAPE_ID, ShapeExpansionError, isDeltaShape, expandLiquidityShapes, applyShapeDelta, shapeLineage, liquidityShapeIds, expandedShapesOf, poolGraphEntries, poolGraphFor, sameGraphValue, shapeDeltaAgainst } from './finance/pools/pool-shape-expansion.js';
import { PoolShapeScheduleReducer, liquidityStateAt } from './finance/pools/pool-shape-schedule-reducer.js';
import { SHAPE_KEY_PREFIX, SHAPE_YEAR_SHIFT_FIELD, SHAPE_YEAR_SHIFT_DEFAULT, SHAPE_YEAR_SHIFT_RANGE, shapeYearShiftKey, parseShapeYearShiftKey, shapeYearShiftsFrom, applyShapeYearShifts, scheduledShapeAxes, shapeYearShiftLabel, resolveShapeYearShiftCenters } from './finance/pools/pool-shape-year-axis.js';
import { POOL_KEY_PREFIX, POOL_TARGET_SCALE_FIELD, POOL_TARGET_SCALE_DEFAULT, POOL_TARGET_SCALE_RANGE, poolTargetScaleKey, parsePoolTargetScaleKey, poolTargetScalesFrom, scaleRawPoolGraph, scaleRawPoolShapes, scalablePoolTargets, authoredParamValue, authoredPoolGraphs, resolvePoolTargetScaleCenters, resolveLiquidityAxisCenters, withLiquidityAxisCenters, poolTargetScaleLabel, describeScaledTarget, scaledTargetDescriptor, describeScaledDescriptor } from './finance/pools/pool-target-scale.js';
import { normalizeTargetSchedule, scalesInForceAt, appliedScales, stepKeyOf, composeScales, knownPoolIds, collapseTargetRuns } from './finance/pools/pool-target-schedule.js';
import { AccountRetitleApplyReducer } from './finance/reducers/account-retitle-apply-reducer.js';
import { realBaseYearUsd, AccumulateConsumptionReducer } from './finance/reducers/accumulate-consumption-reducer.js';
import { AccumulateConsumptionUtilityReducer } from './finance/reducers/accumulate-consumption-utility-reducer.js';
import { AccumulateDeficitReducer } from './finance/reducers/accumulate-deficit-reducer.js';
import { AccumulateTaxesPaidReducer } from './finance/reducers/accumulate-taxes-paid-reducer.js';
import { BondAccretionApplyReducer } from './finance/reducers/bond-accretion-apply-reducer.js';
import { BondCouponCashApplyReducer } from './finance/reducers/bond-coupon-cash-apply-reducer.js';
import { BondSleeveCouponApplyReducer } from './finance/reducers/bond-sleeve-coupon-apply-reducer.js';
import { CashSleeveInterestApplyReducer } from './finance/reducers/cash-sleeve-interest-apply-reducer.js';
import { ChangeResidencyApplyReducer } from './finance/reducers/change-residency-apply-reducer.js';
import { ChangeStateResidencyApplyReducer } from './finance/reducers/change-state-residency-apply-reducer.js';
import { ExpenseDebitReducer } from './finance/reducers/expense-debit-reducer.js';
import { HouseRepairApplyReducer } from './finance/reducers/house-repair-apply-reducer.js';
import { InflationAdjustReducer } from './finance/reducers/inflation-adjust-reducer.js';
import { IntlTransferApplyReducer, IntlTransferRecordReducer } from './finance/reducers/intl-transfer-apply-reducer.js';
import { OutOfFundsReducer } from './finance/reducers/out-of-funds-reducer.js';
import { PersonDiedApplyReducer } from './finance/reducers/person-died-apply-reducer.js';
import { ReplenishSavingsReducer } from './finance/reducers/replenish-savings-reducer.js';
import { ScenarioCompleteReducer } from './finance/reducers/scenario-complete-reducer.js';
import { SetOutOfFundsDateReducer } from './finance/reducers/set-out-of-funds-date-reducer.js';
import { SocialSecuritySurvivorApplyReducer } from './finance/reducers/social-security-survivor-apply-reducer.js';
import { SsEntitlementApplyReducer } from './finance/reducers/ss-entitlement-apply-reducer.js';
import { StockDividendCashApplyReducer } from './finance/reducers/stock-dividend-cash-apply-reducer.js';
import { SuperDeathBenefitApplyReducer } from './finance/reducers/super-death-benefit-apply-reducer.js';
import { UsSavingsInterestCreditReducer } from './finance/reducers/us-savings-interest-credit-reducer.js';
import { PALETTE_CYCLE, PALETTE_CYCLE_DARK, cycleColor } from './finance/reporting-common/palette-cycle.js';
import { NO_VALUE, KEY_SEP, groupKey, lastKeySegment } from './finance/reporting-common/series-keys.js';
import { MOVE_COUNTRIES, MOVE_DATE_REACH_MONTHS, MOVE_MIN_GAP_MONTHS, moveDay, authoredResidencyMoves, resolveResidencyMoves, validateResidencyMoves, moveDateReach } from './finance/residency-moves.js';
import { getResidency, isResident, residentsOf, primaryPersonKey, primaryResidencyState, getBirthDate } from './finance/residency-utils.js';
import { ScenarioCompareRunner } from './finance/scenario-compare/scenario-compare-runner.js';
import { flattenNumericState, computeStateDiff, journalPairKey, mergeEntryFieldRows, pairEntriesWithinDay, firstDivergenceDate, runningNetWorthSeries, buildJournalOverlay } from './finance/scenario-compare/scenario-compare-utils.js';
import { AccountService } from './finance/services/account-service.js';
import { AssetService } from './finance/services/asset-service.js';
import { promotedRetirementMeta, inheritedAssetMeta, BequestService } from './finance/services/bequest-service.js';
import { CollectibleService } from './finance/services/collectible-service.js';
import { CompanyEquityService } from './finance/services/company-equity-service.js';
import { DRAW_TAX_CLASS, drawTaxClassOf, rothAheadOfTaxed, drawdownOrderAdvisory } from './finance/services/drawdown-order-advisory.js';
import { PersonService } from './finance/services/person-service.js';
import { RealPropertyService } from './finance/services/real-property-service.js';
import { StateRegistry } from './finance/services/state-registry.js';
import { ParameterValueType, LOAN_MONEY_STAMPS, EXPENSE_FIGURE_PATHS, StateSchemaRegistry } from './finance/services/state-schema-registry.js';
import { ageBandStartAge, ageSpendingFactor } from './finance/spending/age-spending-factor.js';
import { essentialRealMonthly } from './finance/spending/essential-floor.js';
import { blendExpensePriceLevel, residencePriceLevel, livingExpenseDeflator } from './finance/spending/expense-price-level.js';
import { computeGuardrailPortfolioValue, usdToExpenseUnits, guardrailPortfolioInExpenseUnits } from './finance/spending/guardrail-portfolio-value.js';
import { SPEND_CATEGORY, SPEND_CATEGORIES, blendCapitalFraction } from './finance/spending/spend-category.js';
import { SpendingStrategyApplyReducer } from './finance/spending/spending-strategy-apply-reducer.js';
import { spendingStrategyConflicts, SPENDING_STRATEGY_REGISTRY } from './finance/spending/spending-strategy-registry.js';
import { DEFAULT_AGE_BANDS, AgeBandedSpendingReducer } from './finance/spending/strategies/age-banded-spending-reducer.js';
import { annuityDueFactor, socialSecurityPv, AmortizedSpendingReducer } from './finance/spending/strategies/amortized-spending-reducer.js';
import { ExpenseEventApplyReducer } from './finance/spending/strategies/expense-event-apply-reducer.js';
import { buildExpenseEventSchedule, ExpenseEventHandler } from './finance/spending/strategies/expense-event-handler.js';
import { DEFAULT_EXPENSE_BANDS, getAge, pinExpensesForBand, repinExpensesIfChanged, ExplicitBandsSpendingReducer } from './finance/spending/strategies/explicit-bands-spending-reducer.js';
import { GuardrailAdjustApplyReducer } from './finance/spending/strategies/guardrail-adjust-apply-reducer.js';
import { GUARDRAIL_MIN_CHECK_GAP_MS, GuardrailAnnualCheckReducer } from './finance/spending/strategies/guardrail-annual-check-reducer.js';
import { GuardrailBaselineApplyReducer } from './finance/spending/strategies/guardrail-baseline-apply-reducer.js';
import { LateLifeCareApplyReducer } from './finance/spending/strategies/late-life-care-apply-reducer.js';
import { LateLifeCareHandler } from './finance/spending/strategies/late-life-care-handler.js';
import { WEALTH_RATE_MODE, pendingInflowUsd, yearsRate, vpwRate, PercentOfWealthSpendingReducer } from './finance/spending/strategies/percent-of-wealth-spending-reducer.js';
import { RegimeAwareSpendingReducer } from './finance/spending/strategies/regime-aware-spending-reducer.js';
import { RetirementDateHandler } from './finance/spending/strategies/retirement-date-handler.js';
import { lastFullYear, finalYearStartMs, usesAmortized, failureExcusedFrom, isExcusedShortfall } from './finance/spending/terminal-shortfall.js';
import { WEALTH_BASIS, poolWealth, WEALTH_CLASS_CHOICES, computeWealthBasis } from './finance/spending/wealth-basis.js';
import { createBalanceSampler, withBalances, buildAccountFlows, checkJournalContinuity, checkFlowTiesToStock, checkFlowInvariant } from './finance/spending-reporting/account-flow-tie.js';
import { SPEND_TIER, REPORT_CATEGORY, CATEGORY_TIER, classifyDebit, classifiedActionTypes } from './finance/spending-reporting/spending-classification.js';
import { loanBalanceKeys, buildSpendingCube, SpendingCubeBuilder, checkClassificationTotal, spendingSummary, categoriesByValue } from './finance/spending-reporting/spending-cube.js';
import { TAX_CATEGORIES, summarizeSpendingForRun, spendingByYear, percentiles, aggregateSpendingRuns, exceedanceRate, describeSpendingDistribution } from './finance/spending-reporting/spending-distribution.js';
import { CATEGORY_ORDER, buildSpendingSeries, bySpendingTier, intentVsRealized } from './finance/spending-reporting/spending-grouping.js';
import { CE_SUBSISTENCE_ANNUAL, FLOOR_TOLERANCE, CE_GAMMA_CHOICES, DEFAULT_CRRA_GAMMA, ADAPTIVE_SPENDING_STRATEGIES, consumptionByYear, consumptionYears, fullYearWindow, spendingSeriesFromRuns, percentileOf, spendBands, floorLine, yearsBelowFloor, crraUtility, crraInverse, ceSpending, deepestCutOf, deepestCutAcrossDeaths, survivorStepOf, pathSpendingQuality, spendingQualitySummary, PAIRED_TIE, pairedSpendingDeltas, anchorUsdAudOf, isAdaptiveSpending, CUBE_MEASURE, cubeSeriesFromRuns, meanComposition } from './finance/spending-reporting/spending-over-time.js';
import { CATEGORY_COLOR, CATEGORY_COLOR_DARK, colorForCategory } from './finance/spending-reporting/spending-palette.js';
import { ACCOUNT_ROLES, INHERITED_RETIREMENT_ROLES, DIVIDEND_ELECTION_ROLES } from './finance/state/account-roles.js';
import { InternationalRetirementFinancialState } from './finance/state/intl-retirement-state.js';
import { projectPerson, projectPeople } from './finance/state/person-projection.js';
import { StateTaxService } from './finance/state-tax-service.js';
import { AU_TRADITIONAL_SECURITY_REDEMPTION, auRedemptionContext, isAuOrdinaryBondLot, auRedemptionResult, auRebaseRolledLot } from './finance/tax/au/au-bond-redemption.js';
import { AU_DEEMED_SALE_MS, AU_PRE2027_KEY, deferredGainFields, post2027DiscountFields, auAcquisitionMs, scalarDeferredGainFields } from './finance/tax/au/au-cgt-2027-constants.js';
import { propertyAuAcquisitionMs, ownerPassesS112_155d, isAuNewResidentialDwelling, isDeemedSaleProperty, deemedSaleExclusion, stampDeemedSaleProperty, deemedSaleHolds, pre2027BaseUnindexed, auDwellingTaxableFractions, usDwellingAuTaxableFractions } from './finance/tax/au/au-cgt-2027-property.js';
import { isDeemedSaleLot, stampDeemedSale, isDeemedSaleScalar, stampDeemedSaleScalar, AU_DEEMED_SALE_LATE, lateJune2027Value, lateJune2027PriceLevel, AuCgtDeemedSaleLateHandler, seedAuInterests, AuCgtDeemedSale2027Reducer } from './finance/tax/au/au-cgt-deemed-sale-2027.js';
import { AU_DIV230_DEPARTURE, AU_CGT_EVENT_I1, AU_CGT_I1, AU_CGT_I1_APPLY, AU_CGT_EVENT_I1_ORDER, isI1Lot, measureI1Account, isDiv230Lot, measureDiv230Departure, isI1Scalar, isI1Property, measureI1Scalar, measureI1Property, clearAuAcquisition, pinElected, endAuElection, AuCgtEventI1Handler, AuCgtI1ApplyReducer, bookAuCgtI1, I1_LEDGER_FIELDS, AU_PERSON_I1_YTD, withI1Ledger, withoutI1 } from './finance/tax/au/au-cgt-event-i1.js';
import { AU_DEFERRED_PERSON_FIELD, bookAuDeferredGain } from './finance/tax/au/au-deferred-gain-booking.js';
import { ITRA_S20_PRORATED_SLICE, auPartYear, proRatedThreshold } from './finance/tax/au/au-part-year.js';
import { S115_105_EPOCH_MS, residencySpells, hasForeignSpell, foreignMsIn, s115_115Fraction, auResidencyTest, auSpellsForDisposal, withoutDeemedSale, auScalarReform, scalarPost2027DiscountFields } from './finance/tax/au/au-residency-tests.js';
import { AU_INTEREST, RETIREMENT_INTEREST_KIND, AU_I1_RETIREMENT_ACCOUNTS, isUsRetirementAccount, i1ReachesRetirementAccounts, paidIn, newAuInterest, stepUpAuInterest, ownedByAuResident, currentAuInterest, auInterestFlow, applyFlow, auInterestCarry, interestAsAsset } from './finance/tax/au/au-retirement-interest.js';
import { AU_CONCESSIONAL_CAP_BY_FY, AU_TRANSFER_BALANCE_CAP_BY_FY, SG_CHARGE_PERCENTAGE, CARRY_FORWARD_TSB_THRESHOLD, CARRY_FORWARD_YEARS, CARRY_FORWARD_FIRST_ACCRUAL_FY, BRING_FORWARD_MAX_AGE, FIRST_PUBLISHED_FY, LAST_PUBLISHED_FY, concessionalCap, generalNonConcessionalCap, transferBalanceCap, maxContributionsBase, countableQualifyingEarnings, superGuaranteeAmount, concessionalCapWithCarryForward, rollUnusedConcessionalCap, nonConcessionalCap } from './finance/tax/au/au-super-limits.js';
import { AuTaxDocument2024 } from './finance/tax/au/au-tax-document-2024.js';
import { AuTaxDocument2025 } from './finance/tax/au/au-tax-document-2025.js';
import { AuTaxDocument2026 } from './finance/tax/au/au-tax-document-2026.js';
import { AuTaxDocument2027 } from './finance/tax/au/au-tax-document-2027.js';
import { AuTaxModule2024 } from './finance/tax/au/au-tax-module-2024.js';
import { AuTaxModule2025 } from './finance/tax/au/au-tax-module-2025.js';
import { AuTaxModule2026 } from './finance/tax/au/au-tax-module-2026.js';
import { AuTaxModule2027 } from './finance/tax/au/au-tax-module-2027.js';
import { AuTaxRates2024 } from './finance/tax/au/au-tax-rates-2024.js';
import { AuTaxRates2025 } from './finance/tax/au/au-tax-rates-2025.js';
import { AuTaxRates2026 } from './finance/tax/au/au-tax-rates-2026.js';
import { AuTaxRates2027 } from './finance/tax/au/au-tax-rates-2027.js';
import { AuTaxRatesBase } from './finance/tax/au/au-tax-rates-base.js';
import { withoutTraditionalSecurity } from './finance/tax/au/au-traditional-security.js';
import { DIV293_THRESHOLD_AUD, DIV293_RATE, div293 } from './finance/tax/au/div293.js';
import { CORPORATE_TAX_RATE, DEFAULT_CORPORATE_TAX_RATE, frankingCreditOn } from './finance/tax/au/franking.js';
import { SUPER_TAX_RATE, superEarningsTaxRate } from './finance/tax/au/super-tax-rate.js';
import { BaseTaxDocumentModule } from './finance/tax/base-tax-document-module.js';
import { BaseTaxModule } from './finance/tax/base-tax-module.js';
import { BaseTaxRatesModule } from './finance/tax/base-tax-rates-module.js';
import { applyBracketsDetailed, applyBrackets, marginalBracketRate, subtractBands, flatRateBand } from './finance/tax/bracket-schedule.js';
import { characterizeCapitalGain, characterizeAuCapitalGain, signedAuCapitalGain, auRealCapitalGain, basketCapGainPatch } from './finance/tax/capital-gain-character.js';
import { DynamicTaxReducer } from './finance/tax/dynamic-tax-reducer.js';
import { FxTimeline, convertAtRate } from './finance/tax/fx-timeline.js';
import { US_INCOME_TO_DATE_COLUMNS, AU_INCOME_TO_DATE_COLUMNS, INCOME_TO_DATE_STATE_KEYS, validateUsIncomeToDate, validateAuIncomeToDate, usIncomeToDatePatches, stateIncomeToDatePatches, applyAuIncomeToDate, applyForeignWagesToDate } from './finance/tax/income-to-date.js';
import { BRACKET_INDEX_SERIES, DEFAULT_BRACKET_INDEX_SPREADS, bracketIndexationFactor, InflationAdjustedUsTaxRates, InflationAdjustedAuTaxRates } from './finance/tax/inflation-adjusted-tax-rates.js';
import { carryLossBack, nolDeductionFor } from './finance/tax/loss-carryback.js';
import { UsPeriodAdvanceReducer, AuPeriodAdvanceReducer, UsPeriodAdvanceHandler, AuPeriodAdvanceHandler } from './finance/tax/period-advance-classes.js';
import { RESIDENCY_COST_BASE_STEP_UP, stepsUpCostBaseOnResidency } from './finance/tax/residency-cost-base-policy.js';
import { BaseStateTaxRatesModule, refundableCareCreditShare, federalDependentCareRecord, hawaiiRatio, nebraskaRatio } from './finance/tax/state/base-state-tax-rates-module.js';
import { HiStateTaxRates2024 } from './finance/tax/state/hi/hi-state-tax-rates-2024.js';
import { HiStateTaxRates2025 } from './finance/tax/state/hi/hi-state-tax-rates-2025.js';
import { HiStateTaxRates2026 } from './finance/tax/state/hi/hi-state-tax-rates-2026.js';
import { HiStateTaxRates2027 } from './finance/tax/state/hi/hi-state-tax-rates-2027.js';
import { HiStateTaxRates2028 } from './finance/tax/state/hi/hi-state-tax-rates-2028.js';
import { HiStateTaxRates2029 } from './finance/tax/state/hi/hi-state-tax-rates-2029.js';
import { HiStateTaxRates2030 } from './finance/tax/state/hi/hi-state-tax-rates-2030.js';
import { HiStateTaxRates2031 } from './finance/tax/state/hi/hi-state-tax-rates-2031.js';
import { InflationAdjustedStateTaxRates } from './finance/tax/state/inflation-adjusted-state-tax-rates.js';
import { NeStateTaxRates2024 } from './finance/tax/state/ne/ne-state-tax-rates-2024.js';
import { NeStateTaxRates2025 } from './finance/tax/state/ne/ne-state-tax-rates-2025.js';
import { NeStateTaxRates2026 } from './finance/tax/state/ne/ne-state-tax-rates-2026.js';
import { NeStateTaxRates2027 } from './finance/tax/state/ne/ne-state-tax-rates-2027.js';
import { SdStateTaxRates2024 } from './finance/tax/state/sd/sd-state-tax-rates-2024.js';
import { STATE_INCOME_ROUTING, STATE_YTD_FIELDS, STATE_CREDIT_YTD_FIELDS, StateIncomeClassificationReducer, OPTIONAL_STATE_INCOME_ROUTING, buildStateClassificationReducers } from './finance/tax/state/state-income-classification.js';
import { STATE_RETURN_HISTORY_YEARS, federalNolRecord, stateNolFor, stateNolPatches, priorStateReturnRows, stateReturnRow } from './finance/tax/state/state-nol.js';
import { STATE_YEAR_BUCKET, STATE_YEAR_YTD_FIELDS, STATE_BUSINESS_NET, STATE_YEAR_BUSINESS_NET, tracksBusinessNet, tracksPartYear, tracksYear, isPartYear, closeStatePart, statePartsOfYear, stateYearBuckets } from './finance/tax/state/state-part-year.js';
import { StateTaxDocumentReporter } from './finance/tax/state/state-tax-document.js';
import { StateTaxSettleHandler, StateTaxSettleApplyReducer, StateTaxPaymentDebitReducer, StateTaxRefundCreditReducer } from './finance/tax/state/state-tax-settle-classes.js';
import { StateTaxSettleService } from './finance/tax/state/state-tax-settle-service.js';
import { US_STATES, US_STATE_CODES, usStateName, usStateOptionPairs } from './finance/tax/state/us-states.js';
import { indexLimit, ROUNDING } from './finance/tax/statutory-indexation.js';
import { TaxDocumentRegistry } from './finance/tax/tax-document-registry.js';
import { TaxEngine } from './finance/tax/tax-engine.js';
import { toCcy, toUSD, toAUD, TAX_FX_PAIR, taxFxRate, disposalCurrency, isAuDomiciledDisposal } from './finance/tax/tax-fx.js';
import { US_DE_MINIMIS_TAX, instalmentIncrement, usRequiredAnnualPayment, auGdpAdjustedNotionalTax, TaxInstalmentHandlerBase, UsTaxInstalmentHandler, AuTaxInstalmentHandler, TaxInstalmentDebitReducerBase, UsTaxInstalmentDebitReducer, AuTaxInstalmentDebitReducer, TaxRefundCreditReducerBase, UsTaxRefundCreditReducer, AuTaxRefundCreditReducer } from './finance/tax/tax-instalment-classes.js';
import { withoutUsSourceIncome, UsTaxSettleHandler, AuTaxSettleHandler, PENDING_RETURN_KEY, filedReturnState, UsTaxSettleApplyReducer, AuTaxSettleApplyReducer, DRAWDOWN_TAX_ACTION_TYPES, UsTaxPaymentDebitReducer, AuTaxPaymentDebitReducer, nextReturnHistory } from './finance/tax/tax-settle-classes.js';
import { TAX_SETTLE_ACTION_TYPES, settleActionTypeFor, isTaxSettleEntry, primaryTaxSettleEntries } from './finance/tax/tax-settle-entries.js';
import { WORKSHEET_COLUMNS, buildTaxWorksheetRows, worksheetRowsFromDocuments, verifyWorksheetRows, toCsv, cellText, tableDocumentToCsv } from './finance/tax/tax-worksheet-export.js';
import { taxYearLabel, auFyLabel } from './finance/tax/tax-year-label.js';
import { FICA_SS_RATE, FICA_MEDICARE_RATE, FICA_WAGE_BASE_BY_YEAR, LAST_PUBLISHED_FICA_YEAR, ficaWageBase, ficaOnWage } from './finance/tax/us/fica-rates.js';
import { PFIC_MTM_YEAR_END, PFIC_MTM_INCLUSION, PFIC_MTM_APPLY, PFIC_MTM_ORDER, US_PFIC_UNREVERSED, US_PFIC_STEP_UP, PFIC_ARRIVAL_BASIS_APPLY, declaresPficMtm, isPficMtmLot, isUsPerson, hasUsPersonOwner, markPficLot, pficStepUp, measurePficAccount, usPficArrivalsRecord, householdInUsDuring, pficArrivalStepUp, measurePficArrival, buildPficMtmSeries, PficMtmYearEndHandler, PficMtmApplyReducer, PficArrivalApplyReducer, bookPficMtm, inheritPficLot, bookPficSaleOrdinary, PficMtmBookReducer } from './finance/tax/us/pfic-mtm.js';
import { UsTaxFileHandler, UsTaxFileApplyReducer } from './finance/tax/us/tax-file-classes.js';
import { reached65By, usAge65Count } from './finance/tax/us/us-age-65.js';
import { US_CONTRIBUTION_LIMITS_BY_YEAR, FIRST_PUBLISHED_YEAR, LAST_PUBLISHED_YEAR, usContributionLimits, catchUpAllowance } from './finance/tax/us/us-contribution-limits.js';
import { US_FILING_STATUS, US_FILING_STATUS_LABEL, US_NRA_SPOUSE_ELECTION, usNraSpouseRecord, usNraSpouseInYear, usFilingStatusOf, usJointRates, householdUsResident, usFilingStatusForYear, usFilingStatusPatch } from './finance/tax/us/us-filing-status.js';
import { US_YTD_FIELDS, PER_PERSON_US_FIELDS, PER_PERSON_US_SCALAR_FIELDS } from './finance/tax/us/us-return-fields.js';
import { usReturnShare, reduceOnUsReturn } from './finance/tax/us/us-return-share.js';
import { UsTaxDocument2024 } from './finance/tax/us/us-tax-document-2024.js';
import { UsTaxDocument2025 } from './finance/tax/us/us-tax-document-2025.js';
import { UsTaxDocument2026 } from './finance/tax/us/us-tax-document-2026.js';
import { UsTaxModule2024 } from './finance/tax/us/us-tax-module-2024.js';
import { UsTaxModule2025 } from './finance/tax/us/us-tax-module-2025.js';
import { isPersonalPropertyGainForeignSource, UsTaxModule2026 } from './finance/tax/us/us-tax-module-2026.js';
import { UsTaxRates2024 } from './finance/tax/us/us-tax-rates-2024.js';
import { UsTaxRates2025 } from './finance/tax/us/us-tax-rates-2025.js';
import { UsTaxRates2026 } from './finance/tax/us/us-tax-rates-2026.js';
import { UsTaxRates2027 } from './finance/tax/us/us-tax-rates-2027.js';
import { UsTaxRatesBase, _computeBusinessLossLimits, _regularTaxOn, _farmingLossCarryback, _computeFarmIncomeAveraging, _computeQbiDeduction, _computeInvestmentInterestLimitation, ORDINARY_CAPITAL_LOSS_CAP, MFS_ORDINARY_CAPITAL_LOSS_CAP, _computeCapitalLossLimitation, _computeCapitalLossBasketAdjustment, _computeRateDifferentialAdjustment, _computePassiveLossLimitation, _drawDownBasket, dependentCareRate } from './finance/tax/us/us-tax-rates-base.js';
import { resolveWashSales, washPendingEntriesForDisposal, pinAuBeforeUsAdjustment } from './finance/tax/us/wash-sale.js';
import { PERIOD_ADVANCE_ORDER, TaxService } from './finance/tax-service.js';
import { TaxSettleService, US_BRACKET_BASE_YEAR, usRatesForYear, usBracketGrossIncomeCeiling, usLtcgZeroBandGrossCeiling } from './finance/tax-settle-service.js';
import { EDGE_TYPES, createEdgeId, Edge } from './graph/edge.js';
import { GraphQueryApi } from './graph/graph-query-api.js';
import { Graph } from './graph/graph.js';
import { SimGraphNode } from './graph/sim-graph-node.js';
import { QueryApi } from './query/query-api.js';
import { AU_SINGLE_HOMEOWNER_DEFAULTS, AU_SINGLE_HOMEOWNER_SECURITIES, AU_SINGLE_HOMEOWNER_PARAM_SCHEMA, AuSingleHomeownerScenario } from './scenarios/au-single-homeowner-scenario.js';
import { BaseScenario } from './scenarios/base-scenario.js';
import { BlankScenario } from './scenarios/blank-scenario.js';
import { FarmScenario, demoFarm } from './scenarios/farm-scenario.js';
import { buildDrawdownWeightSchema, DEFAULT_DRAWDOWN_WEIGHT_PARAMS, DEFAULT_SLEEVE_WEIGHTS, buildSleeveWeightSchema, DEFAULT_SLEEVE_WEIGHT_PARAMS, buildAllocWeightSchema, DEFAULT_ALLOC_WEIGHT_PARAMS, INTL_RETIREMENT_DEFAULTS, INTL_RETIREMENT_PARAM_SCHEMA, INTL_RETIREMENT_PARAM_ALIASES, IntlRetirementScenario } from './scenarios/intl-retirement-scenario.js';
import { nraSpouseWarnings } from './scenarios/nra-spouse-advisory.js';
import { GENERATED_KEY_PREFIXES, isGeneratedParamKey } from './scenarios/params/generated-param-keys.js';
import { DRAWDOWN_STRATEGIES, DRAWDOWN_ROLES, DRAWDOWN_WEIGHT_MODE, DRAWDOWN_WEIGHT_PREFIX, DRAWDOWN_WEIGHT_SEP, drawdownWeightKey, DRAWDOWN_WEIGHT_ROLES, DRAWDOWN_CASH_ROLES, DRAWDOWN_ROLE_LABELS, presentDrawdownWeightRoles, drawdownWeightsFromStrategy, DEFAULT_DRAWDOWN_WEIGHTS, synthesizeWeightedPriorities, ALLOCATION_OPTIMIZED_MODE, ALLOC_WEIGHT_CLASSES, ALLOC_WEIGHT_PREFIX, ALLOC_WEIGHT_SEP, allocWeightKey, ALLOC_WEIGHT_CLASS_LABELS, ALLOCATION_PRESETS, DEFAULT_ALLOC_WEIGHTS, synthesizeTargetAllocation, allocWeightsFromMix, allocWeightsFromPreset, presentAllocations, DRAWDOWN_OWNER_MODES, DRAWDOWN_OWNER_DEFAULT, resolveOwnerBanding } from './scenarios/params/lever-weights.js';
import { WHOLE_NUMBER_RECORD_FIELDS, DATE_RECORD_FIELDS, roundRecordField } from './scenarios/params/record-field-rounding.js';
import { BALANCE_TARGET, ACCOUNT_PARAM_TEMPLATES, PERSON_PARAM_TEMPLATE, JOB_PARAM_TEMPLATE, RESIDENCY_MOVE_PARAM_TEMPLATE, JOB_DATE_PARAM_FIELDS, REAL_PROPERTY_PARAM_TEMPLATE, COLLECTIBLE_PARAM_TEMPLATE, COMPANY_EQUITY_PARAM_TEMPLATE, BEQUEST_PARAM_TEMPLATE, INHERITED_RA_PARAM_TEMPLATE, FARM_PARAM_TEMPLATES, FARM_PARAM_TABLES } from './scenarios/params/record-param-templates.js';
import { decodeGeneratedParamKey, ScenarioParamGenerator } from './scenarios/params/scenario-param-generator.js';
import { fillScenarioSchemaBag } from './scenarios/params/scenario-schema-bag.js';
import { pficExposureWarnings, pficArrivalWarnings } from './scenarios/pfic-advisory.js';
import { STATE_KEYED_RECORD_FIELDS, recordStateKeys, paramRecordStateKey, pruneRecordReferences, orphanRecordReferences } from './scenarios/prune-record-references.js';
import { RECORD_FIELDS, RECORD_PARAM_PREFIXES, isRecordParamKey, mergeRecordEdits } from './scenarios/record-edits.js';
import { RETIRED_RATE_PARAMS, INTEREST_DEFAULTS, retireRateParams } from './scenarios/retired-rate-params.js';
import { RETIRED_ROTH_CONVERSION_DATE_PARAMS, retireRothConversionDate } from './scenarios/retired-roth-conversion-date.js';
import { RETIRED_BEHAVIORAL_STRATEGIES, RETIRED_REDUCER_TYPES, retireBehavioralStrategies } from './scenarios/retired-strategies.js';
import { listScenarioDependents, nextDependentId, replaceScenarioDependents } from './scenarios/scenario-dependents.js';
import { listScenarioJobs, listPersonJobs, nextJobId, replacePersonJobs, deletePersonJobs, listScenarioBonuses, listPersonBonuses, replacePersonBonuses } from './scenarios/scenario-jobs.js';
import { TOOLSET_DERIVED_STATE_KEYS, ScenarioLoader } from './scenarios/scenario-loader.js';
import { resolveRecordCenters, resolveAliasCenters, applyParamBagToConfig, snapshotParamStores, restoreParamStores } from './scenarios/scenario-param-apply.js';
import { ScenarioRegistry } from './scenarios/scenario-registry.js';
import { listScenarioResidencyMoves, nextResidencyMoveId, replaceScenarioResidencyMoves } from './scenarios/scenario-residency-moves.js';
import { listScenarioSecurities, upsertScenarioSecurity, deleteScenarioSecurity, scenarioSecurityUsage } from './scenarios/scenario-securities.js';
import { ScenarioSerializer } from './scenarios/scenario-serializer.js';
import { ScenarioStorage } from './scenarios/scenario-storage.js';
import { PRIOR_RETURN_NUMBERS, listTaxHistory, incomeToDateTables, replaceScenarioTaxHistory, deletePersonTaxHistory } from './scenarios/scenario-tax-history.js';
import { startingShockNote } from './scenarios/starting-shock-note.js';
import { toolsetParamKeys, forwardToolsetOverrides } from './scenarios/toolset-param-forwarding.js';
import { accountToStatePlain } from './scenarios/toolsets/account-state-projection.js';
import { AU_BANKING } from './scenarios/toolsets/au-banking-toolset.js';
import { AU_BROKERAGE } from './scenarios/toolsets/au-brokerage-toolset.js';
import { AU_INCOME } from './scenarios/toolsets/au-income-toolset.js';
import { AU_REAL_PROPERTY } from './scenarios/toolsets/au-real-property-toolset.js';
import { AU_RETIREMENT } from './scenarios/toolsets/au-retirement-toolset.js';
import { AU_TAX } from './scenarios/toolsets/au-tax-toolset.js';
import { CORPORATE_ACTIONS } from './scenarios/toolsets/corporate-actions-toolset.js';
import { collectDerivedManifest, applyDerivedStateAt, captureDerivedState, applyDerivedState, captureDerivedEvents, spliceDerivedEvents } from './scenarios/toolsets/derived-manifest.js';
import { resolvePropertyRateKey, applySeverity, shockSpanMonths, ECONOMIC_REGIMES } from './scenarios/toolsets/economic-regimes-toolset.js';
import { INHERITANCE } from './scenarios/toolsets/inheritance-toolset.js';
import { ScenarioCompiler, resolveRunSeed } from './scenarios/toolsets/scenario-compiler.js';
import { ToolsetRegistry } from './scenarios/toolsets/toolset-registry.js';
import { auForexElectionAccounts, hasNonUsdBrokerage, hasNonUsdAsset, US_AU_CROSS_BORDER } from './scenarios/toolsets/us-au-cross-border-toolset.js';
import { US_BANKING } from './scenarios/toolsets/us-banking-toolset.js';
import { US_BROKERAGE } from './scenarios/toolsets/us-brokerage-toolset.js';
import { US_COLLECTIBLES } from './scenarios/toolsets/us-collectibles-toolset.js';
import { US_COMPANY_SALE } from './scenarios/toolsets/us-company-sale-toolset.js';
import { EARLY_WITHDRAWAL_ORDER, EARLY_WITHDRAWAL_DEFAULT_MONTH, EARLY_WITHDRAWAL_DEFAULT_DAY, earlyWithdrawalDate, resolveDecantDestination, retargetEarlyWithdrawalEvents, US_EARLY_WITHDRAWAL } from './scenarios/toolsets/us-early-withdrawal-toolset.js';
import { US_FARM_OPERATIONS } from './scenarios/toolsets/us-farm-operations-toolset.js';
import { US_INCOME } from './scenarios/toolsets/us-income-toolset.js';
import { US_REAL_PROPERTY } from './scenarios/toolsets/us-real-property-toolset.js';
import { US_RETIREMENT } from './scenarios/toolsets/us-retirement-toolset.js';
import { BRACKET_BASE_YEAR, ROTH_CONVERSION_ORDER, rothConversionDate, retargetRothConversionEvents, US_ROTH_CONVERSION } from './scenarios/toolsets/us-roth-conversion-toolset.js';
import { US_STATE_TAX } from './scenarios/toolsets/us-state-tax-toolset.js';
import { US_TAX } from './scenarios/toolsets/us-tax-toolset.js';
import { US_SINGLE_HOMEOWNER_DEFAULTS, US_SINGLE_HOMEOWNER_SECURITIES, US_SINGLE_HOMEOWNER_PARAM_SCHEMA, UsSingleHomeownerScenario } from './scenarios/us-single-homeowner-scenario.js';
import { SALE_MONTH0, SALE_DAY, RECORD_FIELD_RENAMES, RETIRED_ROLLOVER_KEYS, RETIRED_SALE_YEAR_KEYS, DATE_ANCHORS, RETIRED_MOVE_YEAR_KEYS, yearToIsoDate, saleDateFromYear, fractionalYearToIsoDate, dateFromYearFor, toDateFor, assertOnAnchor, toSaleDate, saleDateToUtc, yearOfDate, migratedParamKey, migrateParamBag, rolloverDatesFor, LOAN_TERM_RENAMES, MORTGAGE_TERM_RENAMES, loanTermDateFromYear, migrateYearFieldsToDates, migrateMcVariableConfig, migrateOptVariableConfig } from './scenarios/year-date-migration.js';
import { ActionService } from './services/action-service.js';
import { BaseService } from './services/base-service.js';
import { EVENT_CLASSES, EventService } from './services/event-service.js';
import { HandlerService } from './services/handler-service.js';
import { ReducerService } from './services/reducer-service.js';
import { ScenarioService } from './services/scenario-service.js';
import { ServiceRegistry } from './services/service-registry.js';
import { SimulationRegistry } from './services/simulation-registry.js';
import { SimulationSync } from './services/simulation-sync.js';
import { ACTION_TEMPLATES } from './simulation-framework/action-templates.js';
import { DEFAULT_ACTIONS, Action, FieldAction, FieldValueAction, AmountAction, RecordBalanceAction, RecordMetricAction, ScriptedAction, ACTION_CLASSES, generateActionId, ActionDefinition } from './simulation-framework/actions.js';
import { ActionBuilder } from './simulation-framework/builders/action-builder.js';
import { EventBuilder } from './simulation-framework/builders/event-builder.js';
import { HandlerBuilder } from './simulation-framework/builders/handler-builder.js';
import { ReducerBuilder } from './simulation-framework/builders/reducer-builder.js';
import { EXECUTION_KINDS, EXECUTION_PHASES, SIMULATION_BUS_MESSAGES, BusMessage, SimulationBusMessage, ExecutionBusMessage, BreakpointHitMessage, SimRewoundMessage, keptByRewind, onSimStateChange, ServiceActionEvent, ServiceBulkActionEvent, ServiceEdgeActionEvent } from './simulation-framework/bus-messages.js';
import { DateUtils } from './simulation-framework/date-utils.js';
import { DerivedMetricsRegistry } from './simulation-framework/derived-metrics-registry.js';
import { ConstantDistribution, UniformDistribution, NormalDistribution, SkewNormalDistribution, SKEW_NORMAL_MAX_SKEW, LogNormalDistribution, BernoulliDistribution, EmpiricalDistribution, UniformDateDistribution, NormalDateDistribution, ActuarialLifespanDistribution, DISTRIBUTION_TYPES, createDistribution } from './simulation-framework/distributions.js';
import { EventBus } from './simulation-framework/event-bus.js';
import { BaseEvent } from './simulation-framework/events/base-event.js';
import { EventSeries } from './simulation-framework/events/event-series.js';
import { OneOffEvent } from './simulation-framework/events/one-off-event.js';
import { EXECUTION_EDGE_TYPES, ExecutionGraph } from './simulation-framework/execution-graph.js';
import { buildExecutionId, parentIdOf, nodeIdOf, executionIndexOf } from './simulation-framework/execution-utils.js';
import { GraphRecorder } from './simulation-framework/graph-recorder.js';
import { HandlerEntry, HANDLER_CLASSES, HandlerRegistry, markQueueOnly, handlerMayWriteInPlace } from './simulation-framework/handlers.js';
import { IndexedMinHeap } from './simulation-framework/indexed-min-heap.js';
import { JournalEntry, Journal } from './simulation-framework/journal.js';
import { MinHeap } from './simulation-framework/min-heap.js';
import { mulberry32Cursor, mulberry32 } from './simulation-framework/prng.js';
import { ReducerObserverRegistry } from './simulation-framework/reducer-observer-registry.js';
import { swapEmitSink, ReducerPipeline, PRIORITY, NO_IN_PLACE, inPlacePredicateFor, Reducer, NoOpReducer, FieldReducer, MetricReducer, BalanceSnapshotReducer, FieldValueReducer, ArrayReducer, NumericSumReducer, MultiplicativeReducer, AccountTransactionReducer, REDUCER_CLASSES, RepeatingReducer, ScriptedReducer, AccountServiceReducer } from './simulation-framework/reducers.js';
import { ScenarioRunner } from './simulation-framework/scenario.js';
import { intervalFns, startSnapFns, SimulationAdapter } from './simulation-framework/simulation/simulation-adapter.js';
import { SimulationHistory } from './simulation-framework/simulation-history.js';
import { SimulationState } from './simulation-framework/simulation-state.js';
import { keyedRng, BreakpointSignal, SimulationHorizonError, SimulationClockError, TELEMETRY_LEVELS, Simulation } from './simulation-framework/simulation.js';
import { deepClone, cloneState, snapshotForDiff, MutationTracker, diffStates, captureForDiff, captureForEventDiff, diffCaptured } from './simulation-framework/state-utils.js';
import { ValueType, TypeRegistry } from './simulation-framework/type-registry.js';
import { UndoLog } from './simulation-framework/undo-log.js';
import { work, resetWork, workSnapshot, uncounted } from './simulation-framework/work-counters.js';
import { getAppStorage, hydrateAppStorage, clearMigratedLegacyKeys, requestPersistentStorage, _resetAppStorage } from './storage/create-storage.js';
import { InMemoryStorage } from './storage/in-memory-storage.js';
import { IndexedDbStorage } from './storage/indexed-db-storage.js';
import { LocalStorageAdapter } from './storage/local-storage-adapter.js';
import { StorageAdapter } from './storage/storage-adapter.js';
import { STORAGE_KEYS, ALL_STORAGE_KEYS } from './storage/storage-keys.js';
import { AccountEditor } from './visualization/accounts/account-editor.js';
import { AccountsController } from './visualization/accounts/accounts-controller.js';
import { RATE_KEY_GROUPS, KNOWN_RATE_KEYS, rateKeyOptionsHtml } from './visualization/accounts/rate-key-options.js';
import { APP_EVENTS, VALUE_BASES, AppDisplaySettings } from './visualization/app-display-settings.js';
import { BEQUEST_FORM_FIELDS, BequestEditor } from './visualization/assets/bequest-editor.js';
import { CollectibleEditor } from './visualization/assets/collectible-editor.js';
import { CompanyEquityEditor } from './visualization/assets/company-equity-editor.js';
import { _mainResidenceMode, _mainResidenceFields, RealPropertyEditor } from './visualization/assets/real-property-editor.js';
import { FIELD_SPECS, SECURITY_FORM_FIELDS, UNREAD_SECURITY_FIELDS, SecurityEditor } from './visualization/assets/security-editor.js';
import { explainChanges } from './visualization/chart/change-explainer.js';
import { ChartController } from './visualization/chart/chart-controller.js';
import { ChartPresenter } from './visualization/chart/chart-presenter.js';
import { ChartView } from './visualization/chart/chart-view.js';
import { LoanRateTermsForm } from './visualization/common/loan-rate-terms-form.js';
import { parseMoneyText, formatMoneyText, enhanceMoneyInput, enhanceMoneyInputs } from './visualization/common/money-input.js';
import { SweepVariableTable } from './visualization/common/sweep-variable-table.js';
import { ActionDefinitionList } from './visualization/components/action-definition-list.js';
import { ActionEditor } from './visualization/components/action-editor.js';
import { BaseComponent } from './visualization/components/base-component.js';
import { BaseNodeEditor } from './visualization/components/base-node-editor.js';
import { EChartsGraphRenderer } from './visualization/components/echarts-graph-renderer.js';
import { initEChartWhenReady } from './visualization/components/echarts-init.js';
import { EventEditor } from './visualization/components/event-editor.js';
import { AccountNodeRenderer } from './visualization/components/graph/rendering/account-node-renderer.js';
import { ActionNodeRenderer } from './visualization/components/graph/rendering/action-node-renderer.js';
import { BequestNodeRenderer } from './visualization/components/graph/rendering/bequest-node-renderer.js';
import { CollectibleNodeRenderer } from './visualization/components/graph/rendering/collectible-node-renderer.js';
import { CompanyEquityNodeRenderer } from './visualization/components/graph/rendering/company-equity-node-renderer.js';
import { DefaultNodeRenderer, NodeRenderGroup } from './visualization/components/graph/rendering/default-node-renderer.js';
import { EventNodeRenderer } from './visualization/components/graph/rendering/event-node-renderer.js';
import { HandlerNodeRenderer } from './visualization/components/graph/rendering/handler-node-renderer.js';
import { NodeRenderKit } from './visualization/components/graph/rendering/node-render-kit.js';
import { NodeRendererRegistry } from './visualization/components/graph/rendering/node-renderer-registry.js';
import { PersonNodeRenderer } from './visualization/components/graph/rendering/person-node-renderer.js';
import { RealPropertyNodeRenderer } from './visualization/components/graph/rendering/real-property-node-renderer.js';
import { ReducerNodeRenderer } from './visualization/components/graph/rendering/reducer-node-renderer.js';
import { GraphNodeFilterMultiSelect } from './visualization/components/graph-node-filter-multi-select.js';
import { HandlerEditor } from './visualization/components/handler-editor.js';
import { MapFilterMultiSelect } from './visualization/components/map-filter-multi-select.js';
import { NodeEditModal } from './visualization/components/node-edit-modal.js';
import { ReducerEditor } from './visualization/components/reducer-editor.js';
import { RenderScheduler } from './visualization/components/render-scheduler.js';
import { buildRowListEditor, readRowList } from './visualization/components/row-list-editor.js';
import { normalizeFilter, matchesFilter, FilteredFoldState } from './visualization/components/text-filter.js';
import { ConfigurationListComponent } from './visualization/configuration/configuration-list.js';
import { NODE_EDITORS, NODE_KIND_LABELS } from './visualization/configuration/node-editor-registry.js';
import { DecisionGraphPresenter } from './visualization/decision-graph/decision-graph-presenter.js';
import { DgConfigPanel } from './visualization/decision-graph/dg-config-panel.js';
import { DgResultsPanel } from './visualization/decision-graph/dg-results-panel.js';
import { BaseGraphView } from './visualization/graph-builder/base-graph-view.js';
import { detectMidXObstacles, chooseClearMidX } from './visualization/graph-builder/collision-detector.js';
import { ColumnLayout } from './visualization/graph-builder/column-layout.js';
import { ConfigGraphView } from './visualization/graph-builder/config-graph-view.js';
import { resetExecutionLayer, wireExecutionLayerReset } from './visualization/graph-builder/execution-layer-reset.js';
import { GraphBuilderController } from './visualization/graph-builder/graph-builder-controller.js';
import { GraphBuilderPresenter } from './visualization/graph-builder/graph-builder-presenter.js';
import { GraphBuilderView } from './visualization/graph-builder/graph-builder-view.js';
import { nodeBounds, nodeAnchors } from './visualization/graph-builder/graph-geometry.js';
import { NODE_WIDTH, NODE_HEIGHT, COLUMN_GAP, ROW_GAP, PADDING_X, PADDING_Y, BACKWARD_MARGIN, EDGE_SPACING, LANE_OFFSET, OBSTACLE_MARGIN, MERGE_OFFSET, ARROW_SIZE, ARROW_HALF, EDGE_COLOR, EDGE_COLOR_HIGHLIGHT, EDGE_WIDTH, EDGE_WIDTH_HIGHLIGHT, EDGE_OPACITY, EDGE_OPACITY_HIGHLIGHT } from './visualization/graph-builder/graph-metrics.js';
import { GraphNodeExecHistory } from './visualization/graph-builder/graph-node-exec-history.js';
import { GraphNodeInspectorPanel } from './visualization/graph-builder/graph-node-inspector-panel.js';
import { GraphNodeLineage } from './visualization/graph-builder/graph-node-lineage.js';
import { groupMergeTargets, routeEdge, computeFanOutOffsets, computeLaneOffsets } from './visualization/graph-builder/orthogonal-edge-router.js';
import { loadHelpIndex, peekHelpIndex, _resetHelpIndex } from './visualization/help/help-index-source.js';
import { decorateNodeFields } from './visualization/help/node-field-help.js';
import { matchRecordParam, sweepRowHelp, decorateSweepRows } from './visualization/help/sweep-row-help.js';
import { fmtCompact, fmtWhole, presentTerminalUsd, fmtTerminalWhole, fmtTerminalCompact } from './visualization/money-format.js';
import { formatReturnPaths, McConfigPanel } from './visualization/monte-carlo/mc-config-panel.js';
import { formatAxisValue, formatDuration } from './visualization/monte-carlo/mc-grid-format.js';
import { McResultsPanel } from './visualization/monte-carlo/mc-results-panel.js';
import { RETURN_SETTING_NAMES, visibleReturnSettings, renderReturnSettings } from './visualization/monte-carlo/mc-return-settings.js';
import { flattenParams, buildParamStats, paramRowsForRun, fmtParamValue, fmtParamDelta } from './visualization/monte-carlo/mc-run-params.js';
import { leanestSpendingRun, McRunsPanel } from './visualization/monte-carlo/mc-runs-panel.js';
import { MonteCarloController } from './visualization/monte-carlo/monte-carlo-controller.js';
import { PARTIAL_MIN_PATHS, PARTIAL_REDRAW_MS, MonteCarloPresenter } from './visualization/monte-carlo/monte-carlo-presenter.js';
import { MonteCarloView } from './visualization/monte-carlo/monte-carlo-view.js';
import { OptConfigPanel } from './visualization/optimization/opt-config-panel.js';
import { OptResultsPanel } from './visualization/optimization/opt-results-panel.js';
import { OptRunsPanel } from './visualization/optimization/opt-runs-panel.js';
import { OptimizationController } from './visualization/optimization/optimization-controller.js';
import { OptimizationPresenter } from './visualization/optimization/optimization-presenter.js';
import { OptimizationView } from './visualization/optimization/optimization-view.js';
import { BONUS_FORM_FIELDS, BONUS_ID_PREFIX, BonusesSection } from './visualization/people/bonuses-section.js';
import { DEPENDENT_FORM_FIELDS, DEPENDENT_ID_PREFIX, DependentsEditor } from './visualization/people/dependents-editor.js';
import { JOB_FORM_FIELDS, JOB_ID_PREFIX, superFundOptions, JobsSection } from './visualization/people/jobs-section.js';
import { PayrollSection, electionFieldId, nullableNum } from './visualization/people/payroll-section.js';
import { PeopleController } from './visualization/people/people-controller.js';
import { PersonEditor } from './visualization/people/person-editor.js';
import { PRIOR_RETURN_FORM_FIELDS, US_INCOME_FORM_FIELDS, AU_INCOME_FORM_FIELDS, TaxHistoryEditor } from './visualization/people/tax-history-editor.js';
import { RESIDENCY_MOVE_FORM_FIELDS, RESIDENCY_MOVE_ID_PREFIX, ResidencyMovesEditor } from './visualization/residency/residency-moves-editor.js';
import { PARAM_EDITED_EVENT, ADVISORY_INPUTS, hasAdvisory, paramAdvisory } from './visualization/scenario/param-advisories.js';
import { CSV_SCALAR_TYPES, paramsToCsv, csvToParamUpdates, coerceParamValue } from './visualization/scenario/param-csv.js';
import { ParamFieldLinks } from './visualization/scenario/param-field-links.js';
import { bindParamLinkedField } from './visualization/scenario/param-linked-field.js';
import { storedCopyProblems, persistThenReload, showScenarioLoadError } from './visualization/scenario/scenario-load-error-overlay.js';
import { ScenarioTabController } from './visualization/scenario/scenario-tab-controller.js';
import { ScenarioTabPresenter } from './visualization/scenario/scenario-tab-presenter.js';
import { ScenarioTabView } from './visualization/scenario/scenario-tab-view.js';
import { buildMixListEditor, buildAllocationGlidepathEditor, buildAllocationRegimeTargetsEditor, buildLocationPolicyEditor, buildClassRestrictionsEditor, buildYieldCurveShapeEditor, buildYieldCurveScheduleEditor, buildRateKeyMapEditor, buildDrawdownSequenceEditor, buildLiquidityGraphScheduleEditor, buildLiquidityTargetScheduleEditor, buildLiquidityShapesEditor, buildLiquidityGraphEditor, buildMpcRunSelect, buildMpcRunsEditor } from './visualization/scenario/structured-param-editors.js';
import { ScenarioComparePresenter } from './visualization/scenario-compare/scenario-compare-presenter.js';
import { DashCardsComponent } from './visualization/simulation/dash-cards-component.js';
import { PlaybackProgressComponent } from './visualization/simulation/playback-progress-component.js';
import { SimulationAnimator } from './visualization/simulation/simulation-animator.js';
import { StatePanelView } from './visualization/simulation/state-panel-view.js';
import { FieldFormatter } from './visualization/state/field-format.js';
import { renderSparkline, buildFieldRow, buildStaticRow } from './visualization/state/field-row.js';
import { FieldSeriesStore } from './visualization/state/field-series-store.js';
import { flattenStatePaths, typeForPath, toLabel, STATE_FIELD_GROUPS, groupFor } from './visualization/state/state-paths.js';
import { readThemeColor, CHART_PALETTE } from './visualization/theme.js';
import { TimeControls } from './visualization/time-controls.js';
import { TaxDocumentModal } from './visualization/timeline/tax-document-modal.js';
import { TimelineController } from './visualization/timeline/timeline-controller.js';
import { TimelinePresenter } from './visualization/timeline/timeline-presenter.js';
import { TimelineView } from './visualization/timeline/timeline-view.js';
import { $, fmt, fmtUTC, fmtLocal } from './visualization/ui-utils.js';
import { WatchCapture } from './visualization/watchlist/watch-capture.js';
import { WATCH_PATH_ATTR, watchStarHtml, isWatchStarClick, bindWatchStars } from './visualization/watchlist/watch-star.js';
import { WatchlistController } from './visualization/watchlist/watchlist-controller.js';
import { WATCHLIST_FORMAT, WATCHLIST_FORMAT_VERSION, toDefinition, parseDefinition, unresolvedPaths, buildSeriesCsv } from './visualization/watchlist/watchlist-io.js';
import { OVERVIEW_NAME, LEGACY_LIST_NAME, OVERVIEW_SEED_PATH, WATCH_AXES, balanceCopyKeys, aliasWatchPath, WatchlistModel } from './visualization/watchlist/watchlist-model.js';
import { WorkbenchComponent } from './visualization/workbench/component.js';
import { WorkbenchLayoutModel } from './visualization/workbench/layout-model.js';
import { PanelMenu } from './visualization/workbench/panel-menu.js';
import { PluginRegistry } from './visualization/workbench/plugin-registry.js';
import { PLUGIN_CATEGORIES, PLUGIN_CATEGORY_LABELS, PLUGIN_PANES, definePlugin } from './visualization/workbench/plugin-sdk.js';
import { ScenarioPlugin, ParametersPlugin, ConfigGraphPlugin, ConfigListPlugin, InspectorPlugin, TimelinePlugin, ChartPlugin, StatePanelPlugin, WatchlistPlugin, DashboardPlugin, McConfigPlugin, McResultsPlugin, McRunsPlugin, OptConfigPlugin, OptResultsPlugin, OptRunsPlugin, ExecHistoryPlugin, LineagePlugin, PerfPlugin, ActionDetailPlugin, JournalReportPlugin, ScenarioComparePlugin, DgConfigPlugin, DgResultsPlugin, CrossActionQueryPlugin, HoldingsPlugin, AllocationPlugin, SecuritiesPlugin, BondsPlugin, FieldPnlPlugin, FarmMcPlugin, FarmMcResultsPlugin, SpendingPlugin, LiquidityPoolsPlugin, PaychequePlugin, MpcCockpitPlugin, HelpPlugin, FINANCE_PLUGINS, FINANCE_DEFAULT_LAYOUT, FINANCE_VIEW_TEMPLATES, FINANCE_INITIAL_VIEW } from './visualization/workbench/plugins/finance/finance-plugin-package.js';
import { SplitPane } from './visualization/workbench/split-pane.js';
import { TabGroup } from './visualization/workbench/tab-group.js';
import { WB_EVENTS, WorkbenchRuntime } from './visualization/workbench/workbench-runtime.js';
import { WorkbenchShell } from './visualization/workbench/workbench-shell.js';

// =========================================================
// TOP-LEVEL EXPORTS
// =========================================================

export {
  Account,
  InvestmentAccount,
  Person,
  BaseScenario,
  Simulation
};

// =========================================================
// NAMESPACES
// =========================================================

export const Apps = {
  SimulationWorkbench,
  WorkbenchApp,
};

export const Finance = {
  AccountRulesEngine,
  AuAccountModule2024,
  AuAccountModule2025,
  AuAccountModule2026,
  AuDividendFrankedResidentApplyReducer,
  AuDividendFrankedNonResidentApplyReducer,
  AuDividendFrankedResidentCashApplyReducer,
  AuDividendFrankedNonResidentCashApplyReducer,
  AuDividendUnfrankedResidentCashApplyReducer,
  AuDividendUnfrankedNonResidentCashApplyReducer,
  AuDividendUnfrankedResidentApplyReducer,
  AuDividendUnfrankedNonResidentApplyReducer,
  AuStockEarningsApplyReducer,
  AuStockWithdrawalApplyReducer,
  AuDividendFrankedResidentHandler,
  AuDividendFrankedNonResidentHandler,
  AuDividendUnfrankedResidentHandler,
  AuDividendUnfrankedNonResidentHandler,
  AuStockEarningsHandler,
  AuStockWithdrawalHandler,
  AuFixedIncomeEarningsApplyReducer,
  AU_FOREX_REALISATION,
  AU_FOREX_METHOD,
  isAuForexPool,
  auForexUnits,
  isWatchedAuForexPool,
  createAuForexObserver,
  AuSeIncomeApplyReducer,
  AuWagesIncomeApplyReducer,
  AuSeIncomeHandler,
  AuHouseSaleApplyReducer,
  AuHouseSaleHandler,
  AuSavingsContributionApplyReducer,
  AuSavingsWithdrawalApplyReducer,
  AuSavingsEarningsApplyReducer,
  AuSavingsContributionHandler,
  AuSavingsWithdrawalHandler,
  AuSavingsEarningsHandler,
  SuperContributionApplyReducer,
  SuperSacrificeApplyReducer,
  SuperNonConcessionalApplyReducer,
  AuSuperCapsAccumulateReducer,
  SuperWithdrawalContribApplyReducer,
  SuperWithdrawalEarningsApplyReducer,
  SuperEarningsApplyReducer,
  SUPER_CGT_DISCOUNT,
  superNetCapitalGain,
  superFundTaxRateOn,
  SuperCapitalGainApplyReducer,
  SuperContributionHandler,
  SuperWithdrawalContributionsHandler,
  SuperWithdrawalEarningsHandler,
  SuperEarningsDirectHandler,
  DOWNSIZER_MIN_AGE,
  DOWNSIZER_CAP_AUD,
  DOWNSIZER_MIN_OWNERSHIP_YEARS,
  downsizerContributions,
  SuperDownsizerContributionApplyReducer,
  MsbsFundedEarningsHandler,
  MsbsFundedEarningsApplyReducer,
  MsbsUnfundedIndexReducer,
  MsbsPensionHandler,
  MsbsElectionApplyReducer,
  MsbsPensionApplyReducer,
  MsbsPensionRevertReducer,
  MSBS_PRESERVED_FACTORS,
  MSBS_PENSION_FACTORS,
  MSBS_SCHEME,
  MSBS_DEFAULT_FUNDED_ALLOCATION,
  isMsbs,
  msbsDrawWindow,
  msbsElectionMs,
  indexUnfundedBenefit,
  fundedSleeveReturn,
  fundedSleeveParts,
  completedAge,
  msbsPreservedValue,
  msbsPensionFactor,
  msbsTotalSuperBalance,
  MSBS_PENSION_MINIMUM,
  MSBS_SPOUSE_SHARE,
  MSBS_FULL_RATE_PAYMENTS,
  isValidPensionShare,
  normalizePensionShare,
  validateMsbsAccounts,
  msbsConversionFactor,
  msbsElection,
  partYearIncrease,
  msbsPensionIncrease,
  pensionPaymentTax,
  superIncomeStreamTax,
  lumpSumTax,
  hasSuperTaxFree,
  superTaxFreeOf,
  superTaxableOf,
  drawSuperTaxFree,
  taxFreeContributionFields,
  growSuperTaxFree,
  auSuperKeyFor,
  auSuperKeysOf,
  preservationAge,
  auSuperReleaseMs,
  auSuperDrawStartMs,
  superMemberKey,
  superDrawStartIn,
  BaseAccountModule,
  bondPrincipalUnits,
  isForeignBondAccount,
  section988ForBondPrincipal,
  section988ForRedemption,
  hasCashFloor,
  cashFloorOf,
  floorTopUp,
  restoreFloorActions,
  resolveCashKey,
  resolveDestinationCashKey,
  resolveSaleDestinationKey,
  resolvePresentCash,
  creditSaleProceeds,
  cashOfMixed,
  cashUnitsOf,
  holdsCash,
  hasSleeves,
  nextMonthMs,
  RESCALE_ACTION_TYPES,
  accountCurrencyCode,
  isForeignCurrencyPool,
  computeCurrencyDisposition,
  blendCurrencyBasisRate,
  currencyPoolBusinessFraction,
  propertyExpenseBusinessFraction,
  blendExpenseBusinessFraction,
  realizeCurrencyDisposition,
  acquireCurrencyBasis,
  isPeriodAdvance,
  isCurrencyLotPool,
  isWatchedCurrencyLotPool,
  createCurrencyLotObserver,
  LEDGER_METHOD,
  POOLING,
  LONG_TERM_DAYS,
  PERSONAL_DE_MINIMIS_USD,
  PERSONAL_CHARACTER,
  CurrencyLotPool,
  allocateGain,
  InheritHandler,
  InheritApplyReducer,
  InheritanceNeTaxApplyReducer,
  InheritedRaDistributionHandler,
  InheritedRaDistributionApplyReducer,
  INHERITED_RA_WINDOW,
  INHERITED_RA_DISTRIBUTION_STRATEGY,
  inheritedRaStrategy,
  loanKeyForProperty,
  findLoanForProperty,
  findLoansForProperty,
  LOAN_RATE_TYPE,
  boundaryMonth,
  loanClock,
  inFixedWindow,
  fixedWindowEndMonth,
  offsetApplies,
  LOAN_RATE_TERM_FIELDS,
  loanRateTerms,
  mortgageRateTerms,
  synthesizeLoanForProperty,
  propertyNeedsLoanPayment,
  accountNeedsLoanPayment,
  offsetBalanceForLoan,
  effectivePrincipal,
  resolveLoanRate,
  capFixedExtraRepayment,
  loanBreakCost,
  propertyLoanPayoffs,
  scheduledLoanPayment,
  postFixedReamortises,
  PAYMENT_SCHEDULE_PHASE,
  paymentSchedulePhase,
  resolvePaymentSchedule,
  SECTION_988_PERSONAL_DE_MINIMIS_USD,
  section988BusinessFraction,
  computeSection988Gain,
  blendSection988BookingRate,
  investmentInterestAction,
  LoanPaymentHandler,
  UsLoanPaymentHandler,
  AuLoanPaymentHandler,
  LoanPaymentApplyReducer,
  section988Residence,
  US_PRIMARY_HOME_EXCLUSION_MFJ,
  US_PRIMARY_HOME_EXCLUSION_SINGLE,
  us121SurvivingSpouseWithinTwoYears,
  us121CeilingUsd,
  toMs,
  isMainResidenceThroughout,
  mainResidenceWindow,
  auMainResidenceExemption,
  us121Exclusion,
  unrecaptured1250Gain,
  cgtDiscountFraction,
  AuMortgagePaymentHandler,
  AuMortgagePaymentApplyReducer,
  decimalAgeAt,
  hasAgeGate,
  isAgeEligible,
  drawableBalance,
  penaltyFreeSliceOf,
  penaltyFreeAvailableFor,
  penaltyBearingSliceOf,
  penaltyFreeAvailable,
  unlocksAt,
  PROPERTY_PURCHASE_ORDER,
  resolvePurchasePrice,
  propertyNeedsPurchase,
  PropertyPurchaseHandler,
  UsPropertyPurchaseHandler,
  AuPropertyPurchaseHandler,
  PropertyPurchaseApplyReducer,
  computeRentalMonth,
  UsRentalIncomeHandler,
  UsRentalIncomeApplyReducer,
  AuRentalIncomeHandler,
  AuRentalIncomeApplyReducer,
  escalateShortfall,
  hasCounterpartAccount,
  ScheduledEarlyWithdrawalApplyReducer,
  EarlyWithdrawalPolicyHandler,
  IraContributionApplyReducer,
  IraWithdrawalContribApplyReducer,
  IraWithdrawalEarningsApplyReducer,
  IraEarningsApplyReducer,
  IraContributionHandler,
  IraWithdrawalContributionsHandler,
  IraWithdrawalEarningsHandler,
  IraEarningsHandler,
  proRataIraSplit,
  debitIra,
  IraRolloverWithdrawalApplyReducer,
  IraRmdApplyReducer,
  IraRolloverWithdrawalHandler,
  IraRmdHandler,
  IraAnnualRmdHandler,
  K401ContributionApplyReducer,
  K401EarningsApplyReducer,
  K401WithdrawalApplyReducer,
  K401ContributionHandler,
  K401EarningsHandler,
  K401WithdrawalHandler,
  K401RmdApplyReducer,
  K401AnnualRmdHandler,
  K401ToIraConversionApplyReducer,
  K401ToIraConversionHandler,
  rmdBasisBalance,
  rmdBasisAction,
  RmdBasisRecordReducer,
  RothContributionApplyReducer,
  RothWithdrawalContribApplyReducer,
  RothWithdrawalEarningsApplyReducer,
  RothEarningsApplyReducer,
  RothContributionHandler,
  RothWithdrawalContributionsHandler,
  RothWithdrawalEarningsHandler,
  RothEarningsHandler,
  RothConversionApplyReducer,
  RothConversionHandler,
  usBracketFillIncome,
  ltcgBandRoom,
  resolveFillCeilings,
  RothConversionPolicyHandler,
  PENALTY_RATE,
  AGE_THRESHOLD,
  computeConversionRecapture,
  RothRolloverContributionApplyReducer,
  RothRolloverWithdrawalContribApplyReducer,
  RothRolloverWithdrawalEarningsApplyReducer,
  RothRolloverContributionHandler,
  RothRolloverWithdrawalContributionsHandler,
  RothRolloverWithdrawalEarningsHandler,
  UsAccountModule2024,
  UsAccountModule2025,
  UsAccountModule2026,
  FixedIncomeContributionApplyReducer,
  FixedIncomeWithdrawalApplyReducer,
  FixedIncomeEarningsApplyReducer,
  StockContributionApplyReducer,
  StockDividendApplyReducer,
  BondCouponApplyReducer,
  StockEarningsApplyReducer,
  StockWithdrawalApplyReducer,
  FixedIncomeContributionHandler,
  FixedIncomeWithdrawalHandler,
  FixedIncomeEarningsHandler,
  StockContributionHandler,
  StockDividendHandler,
  StockEarningsHandler,
  StockWithdrawalHandler,
  AU_COLLECTABLE_EXEMPT_COST_AUD,
  auCgtExemptionFor,
  CollectibleSaleApplyReducer,
  CollectibleValueChangeApplyReducer,
  CollectibleSaleHandler,
  CollectibleValueChangeHandler,
  getUsEarlyWithdrawalRules,
  supportsEarlyWithdrawal,
  SsIncomeApplyReducer,
  WagesIncomeApplyReducer,
  WagesWithheldApplyReducer,
  SeIncomeUsApplyReducer,
  BusinessIncomeApplyReducer,
  BonusApplyReducer,
  CompanySaleApplyReducer,
  SsIncomeHandler,
  WagesIncomeHandler,
  WagesWithheldHandler,
  SeIncomeUsHandler,
  BusinessIncomeHandler,
  resolveBonusEarner,
  BonusHandler,
  CompanySaleHandler,
  auMainResidenceExemptFraction,
  usPropertyAuMeasure,
  UsHouseSaleApplyReducer,
  UsHouseSaleHandler,
  usRmdApplicableAge,
  getUniformDistributionPeriod,
  SS_MIN_CLAIM_AGE,
  SS_MAX_CLAIM_AGE,
  SS_CLAIM_AGES,
  FRA_OWN_TABLE,
  FRA_SURVIVOR_TABLE,
  DRC_TABLE,
  monthIndex,
  monthIndexToMs,
  attainDate,
  attainMonth,
  fullRetirementAge,
  fraMonth,
  normalizeClaimAge,
  entitlementMonth,
  drcMonthlyRate,
  earlyReduction,
  ownFactor,
  spousalReduction,
  spousalFactor,
  spousalPayable,
  SURVIVOR_RIB_LIM_FLOOR,
  claimMonthOf,
  survivorReduction,
  survivorFactor,
  survivorStartMonth,
  survivorBaseRatio,
  survivorBenefit,
  CUBE_SOURCE,
  isCubeAccount,
  buildAllocationCube,
  buildAllocationSeries,
  mixAt,
  ASSET_CLASS_COLOR,
  ASSET_CLASS_COLOR_DARK,
  colorForSeriesKey,
  createAllocationSampler,
  summarizeSamples,
  lastYearEndIndex,
  samplesToRows,
  samplesToTargetRows,
  ASSET_CLASS,
  ASSET_CLASS_VALUES,
  LIABILITY_CLASSES,
  assetClassForAllocation,
  exposureCountryForRateKey,
  BOND_TYPE,
  BOND_TYPE_LABEL,
  bondTypeOf,
  rollupBonds,
  buildMaturityLadder,
  MIX_CLASSES,
  ILLIQUID_CLASSES,
  mixPoint,
  buildMixSeries,
  mixSeriesFromRuns,
  mixBands,
  DEFAULT_MIX_THRESHOLDS,
  thresholdProbability,
  thresholdProbabilities,
  mixByOutcome,
  outcomeGapAt,
  rollupBySecurity,
  totalSecurityRollup,
  buildTargetCube,
  targetedStateKeys,
  driftAgainstTarget,
  USD,
  AUD,
  ACCOUNT_TYPE,
  InsufficientFundsError,
  Account,
  CheckingAccount,
  SavingsAccount,
  LoanAccount,
  OffsetAccount,
  Asset,
  rejectRetiredYearFields,
  assertSpeculativeConsistency,
  isSpeculative,
  Bequest,
  Collectible,
  CompanyEquity,
  INHERITANCE_META_FIELDS,
  applyInheritanceMeta,
  serializeInheritanceMeta,
  reconcileLedgerToBalance,
  debitLedgerForLoss,
  creditDerivedIncome,
  drawDerivedProRata,
  realiseDerivedGain,
  revalueLedger,
  deriveEarningsBasis,
  InvestmentAccount,
  BrokerageAccount,
  RetirementAccount,
  FourOhOneKAccount,
  RothAccount,
  TraditionalIRAAccount,
  SuperannuationAccount,
  MSBS_FIELDS,
  MsbsAccount,
  RealProperty,
  roleCanHold,
  DEFAULT_LOCATION_POLICY,
  GOLD_PREFERENCE_BY_RESIDENCY,
  resolveLocationPolicy,
  RESTRICTABLE_CLASSES,
  normalizeClassRestrictions,
  collectClassRestrictionProblems,
  restrictMixForRole,
  planLocatedTargets,
  BehavioralPanicSellApplyReducer,
  BEHAVIORAL_STRATEGY_REGISTRY,
  BondLadderReducer,
  DEFAULT_MIN_SLOT_BUY,
  ladderMarketYield,
  ladderSlotYield,
  ladderSlots,
  _slotLot,
  _freshLotId,
  buyIntoLadder,
  materializeLadder,
  ladderCarryover,
  absorbIntoLadder,
  _compactLadderLots,
  CashBucketDrawdownReducer,
  ContributionSuspensionToggleReducer,
  DownturnRothConversionReducer,
  DEFAULT_MIN_TOP_UP,
  normalizeForwardLadder,
  forwardLadderDates,
  forwardLadderGaps,
  socialSecurityRealAt,
  forwardLadderCapacity,
  buyForward,
  OpportunisticRebalanceApplyReducer,
  OpportunisticRebalanceReducer,
  PanicSellReducer,
  REBALANCE_LOT_INHERIT,
  REBALANCE_LOT_STRATEGIES,
  RebalanceToTargetApplyReducer,
  _sweepDust,
  _planEquityMarkets,
  _compactSeasonedLots,
  ALLOCATION_LOCATION,
  TAX_ADVANTAGED_ROLES,
  TAXABLE_ROLES,
  US_TAX_ADVANTAGED_ROLES,
  countryForRole,
  roleCanHoldGold,
  ALLOCATION_SCHEDULE,
  REGIME_TARGET_PRIORITY,
  assertAuthoredMixes,
  collectAuthoredMixProblems,
  ageAsOf,
  interpolateGlidepath,
  resolveRegimeTarget,
  RebalanceToTargetReducer,
  _intlShareDrift,
  StockHarvestApplyReducer,
  resolveSubstitute,
  resolveSubstituteSecurity,
  TaxGainHarvestHandler,
  tlhNoSubstituteRecordReducer,
  TaxLossHarvestHandler,
  AccountBuilder,
  PersonBuilder,
  US,
  AU,
  COUNTRY_CODES,
  currencyForCountry,
  defaultCurrencyForCountry,
  countryForCurrency,
  normalizeCountryCode,
  buildDecisionGraphCsv,
  DecisionPoint,
  DecisionGraph,
  DecisionGraphRegistry,
  DecisionGraphResultStorage,
  DecisionGraphRunner,
  DecisionGraphStorage,
  makeLeafEntry,
  resolveLeafEntry,
  DEPENDENT_RELATIONSHIPS,
  dependentDay,
  authoredDependents,
  isUsCitizen,
  hasSsn,
  validateDependents,
  dependentsInYear,
  dependentCareRows,
  dependentCareThisMonth,
  TAX_CLASS,
  taxClassForRole,
  defaultRateProvider,
  afterTaxOptionsFromParams,
  afterTaxRateWarnings,
  warnAfterTaxRate,
  liquidationRateProvider,
  computeAfterTaxValue,
  computeAfterTaxNetWorth,
  computeAfterTaxNetLiquidity,
  deriveAfterTaxNetWorth,
  deriveAfterTaxNetLiquidity,
  metricRecords,
  deriveHouseholdMetrics,
  isDrawdownAccessible,
  computeNetLiquidity,
  deriveNetLiquidity,
  computeNetWorth,
  computeNetWorthInclSpeculative,
  computeMsbsUnfundedBenefit,
  deriveNetWorth,
  computeOffsetCapacity,
  deriveOffsetCapacity,
  AddRegimeReducer,
  BOND_MATURITY_ORDER,
  BOND_MATURITY_EVENT,
  BOND_REDEEMED_TO_CASH,
  bondRedeemedToCashRecordReducer,
  BondMaturityReducer,
  nextBondMaturityWakeMs,
  buildBondMaturitySeed,
  BondMaturityHandler,
  BondPriceAdjustReducer,
  HISTORICAL_LAST_YEAR,
  HISTORICAL_FIRST_YEAR,
  MIN_BOOTSTRAP_WINDOW_YEARS,
  LATEST_BOOTSTRAP_FROM,
  JOINT_FIRST_YEAR,
  authoredBootstrapFrom,
  bootstrapActive,
  bootstrapWindowName,
  bootstrapWindowWarning,
  describeBootstrapWindow,
  authoredBootstrapStart,
  bootstrapPinnedRun,
  describeBootstrapStart,
  bootstrapStartWarning,
  ROLLING_SHADE_YEARS,
  rollingStartYears,
  applyRollingStart,
  pinnedHistorySpan,
  BOND_YEAR_MS,
  yearsToMaturity,
  couponlessYield,
  drawYear,
  drawsCurrentYear,
  EconomicRecoveryTickHandler,
  EconomicShockHandler,
  EQUITY_NEAR_TERM_BASES,
  EQUITY_NEAR_TERM_BASIS_LABELS,
  DEFAULT_EQUITY_NEAR_TERM_YEARS,
  DEFAULT_EQUITY_ANCHOR_GLIDE_YEARS,
  DEFAULT_EQUITY_ANCHOR_NEAR_SHARE,
  anchorWeight,
  capeFitReal,
  valuationGap,
  equityAnchorPlan,
  anchorRatesFor,
  EquityAnchorReducer,
  EquityReturnReducer,
  EquityReturnStepReducer,
  EQUITY_RETURN_MODEL_IDS,
  EQUITY_RETURN_MODEL_LABELS,
  HISTORICAL_BOOTSTRAP_WINDOWS,
  bootstrapWindowFrom,
  HISTORICAL_BOOTSTRAP_SERIES,
  HISTORICAL_AU_SERIES,
  HISTORICAL_GOLD_SERIES,
  DEFAULT_GOLD_RETURN_VOL,
  MONTHLY_AVERAGE_SD_RATIO,
  EquityReturnTickHandler,
  EQUITY_YEAR_OPEN_ORDER,
  buildEquityYearOpenSeries,
  EquityYearOpenHandler,
  HISTORICAL_EQUITY_RETURNS,
  HISTORICAL_GOLD_RETURNS,
  HISTORICAL_MACRO,
  INFLATION_LEDGER_WINDOWS,
  openingPriceWindows,
  priceStepShare,
  calendarYears,
  priceLevelAt,
  openInflationLedger,
  accrueInflationLedger,
  creditedInflationRate,
  advancePathLedger,
  resetInflationLedgerWindow,
  InflationPathReducer,
  InflationStepReducer,
  INFLATION_MODEL_IDS,
  INFLATION_MODEL_LABELS,
  HISTORICAL_JOINT_WINDOW,
  jointInflationActive,
  jointWindowIndex,
  skewedInflationDeviation,
  combineInflationLatent,
  expectedInflationDeviation,
  inflationProcessConfig,
  InflationTickHandler,
  INDEX_BASE,
  indexMarkets,
  lastYearEndBefore,
  yearEndsBetween,
  seedIndexLevels,
  stepIndexLevels,
  markDownIndexLevels,
  MarketIndexReducer,
  MARKET_INDEX_STEP_ORDER,
  buildMarketIndexStepSeries,
  MarketIndexStepHandler,
  MARKET_GROWTH_PARAMS,
  marketReturnFor,
  CAPE_FIT,
  DEFAULT_INFLATION_ANCHOR,
  PrimeRelinkReducer,
  PropertyReturnStepReducer,
  PropertyReturnTickHandler,
  RATE_KEYS,
  RATE_KEY_META,
  RATE_KEY_CLASS_MEMBERS,
  EQUITY_SLEEVES,
  EQUITY_SLEEVE_COUNTRY,
  DEFAULT_EQUITY_BETA,
  DEFAULT_EQUITY_IDIO,
  DEFAULT_EQUITY_IDIO_LOCAL,
  PROPERTY_SLEEVES,
  DEFAULT_RE_BETA,
  DEFAULT_RE_IDIO,
  ROLE_TO_RATE_KEY,
  MEMBER_RATE_KEY_BY_ROLE,
  INTEREST_RATE_KEYS,
  CASH_PRIME_KEY_BY_RATE_KEY,
  SAVINGS_KEY_BY_COUNTRY,
  PRIME_KEY_BY_COUNTRY,
  RecoveryCurves,
  RegimeApplyReducer,
  STRESS_TAGS,
  regimeMeetsSeverity,
  stressRegimes,
  isStressed,
  REGIME_TAG,
  RemoveRegimeReducer,
  RevalueAssetReducer,
  STARTING_RATE_PARAMS,
  STARTING_INFLATION_PARAMS,
  ALL_STARTING_PARAMS,
  anyStartingParam,
  DEFAULT_RATE_REVERSION_SPEED,
  startingRatesPlan,
  startingInflationAt,
  applyStartingInflation,
  inflationAnchorsFor,
  expectedMeanInflationFor,
  expectedPriceFactor,
  priceFactorForParams,
  expectedMeanInflation,
  startingDeviationsAt,
  applyStartingDeviations,
  openingInterestRates,
  StartingRatesReducer,
  stockBondCorrelationOf,
  stockBondCorrelationActive,
  stockBondCorrelationWarnings,
  YieldCurveReducer,
  YieldCurveStepReducer,
  YieldCurveTickHandler,
  countryOfRateKey,
  interpolateSpread,
  resolveYield,
  trailingInflation,
  TIPS_EXPECTED_INFLATION_MODES,
  tipsExpectationSpec,
  expectedInflation,
  tipsRealYield,
  composeYieldCurve,
  shapeDelta,
  ARRIVAL_MODES,
  shockArrivalKeys,
  isRandomArrival,
  validateArrival,
  drawWindowArrival,
  drawRateArrivals,
  drawShockArrivals,
  firstArrival,
  applyShockArrivals,
  SHOCK_LIBRARY,
  SHOCK_PRESET_OPTIONS,
  ols,
  skewness,
  sd,
  trendDeviations,
  sharedYears,
  countyYieldStats,
  plantingToHarvestLogChange,
  annualizedVol,
  priceYieldBeta,
  quartiles,
  calibrateFromNass,
  FARM_CALIBRATION,
  poolJob,
  FARM_ACTION_TYPES,
  FarmPostHandler,
  FarmGrainInHandler,
  FarmGrainOutHandler,
  FarmPaymentHandler,
  FarmLedgerReducer,
  FARM_RESULT_VERSION,
  communityCollegeTaxPaid,
  exportYear,
  exportOperators,
  buildFarmExport,
  validateFarmExport,
  fullYearRow,
  FARM_MC_SCENARIO,
  FARM_BASES,
  farmPathMetrics,
  FarmMcConfig,
  FARM_MC_SPREADS,
  buildYieldMcConfigs,
  buildPriceMcConfigs,
  buildMultiplierMcConfigs,
  calibratedPriceVolFor,
  withPriceVol,
  FarmMcRunner,
  isFarmIncomeMetric,
  summarizeFarmMetrics,
  farmPathBag,
  applyFarmPath,
  snapshotFarmPriceVol,
  restoreFarmPriceVol,
  FARM_EVENT,
  operatorJob,
  fieldJob,
  poolKey,
  compileFarmEvents,
  contractedByPool,
  FARM_PRICE_HISTORY,
  PRICE_HISTORY_CROPS,
  PRICE_HISTORY_LIMITS,
  parseNassMonthlyPrices,
  priceHistoryData,
  renderPriceHistoryModule,
  nextMonth,
  priceHistory,
  priceHistoryBetween,
  latestPriceMonth,
  harvestPrice,
  settleInsurance,
  REFERENCE_PRICES,
  LOAN_RATES,
  ARC_YEARS,
  ARC_PAYMENT_ACRES_SHARE,
  ARC_PLC_PAYMENT_LIMIT,
  arcTerms,
  loanRate,
  olympicAverage,
  arcBenchmarkPrice,
  arcCountyRate,
  nationalPrice,
  settleArc,
  FARM_TABLES,
  TRUCKING_LEGS,
  SEASON_TABLES,
  TENURE,
  OVERHEAD_BASIS,
  SEASON_MULTIPLIERS,
  categoryMultiplierField,
  INTEREST_CATEGORIES,
  INSURANCE_PLANS,
  INSURANCE_UNITS,
  ARC_PRACTICES,
  ARC_CROPS,
  INSURABLE_CROPS,
  CROPS,
  DEFAULT_PREPAY_CATEGORIES,
  defaultCalendar,
  seasonWindow,
  normalizeFarm,
  validateFarm,
  realizedYield,
  farmAdvisories,
  harvestDateFor,
  priceOn,
  applyPricePath,
  farmLedger,
  farmGrainMoves,
  farmGrainSales,
  jobCostReport,
  breakevens,
  sumPlanRows,
  farmCashSeries,
  cashReport,
  section451f,
  section464,
  runFarm,
  planFarm,
  farmReports,
  WORKBOOK_SHEETS,
  PRO_RATA,
  parseCsv,
  cellNumber,
  importFarmWorkbook,
  FARM_YIELD_HISTORY,
  OWN_COUNTY_MIN_YEARS,
  POOL_MIN_YEARS,
  parseNassCountyCornYields,
  yieldHistoryData,
  renderYieldHistoryModule,
  farmCounty,
  yieldYearPool,
  expandYieldYears,
  SCHEDULE_F_LINES,
  SCHEDULE_F_LINE_ORDER,
  PRODUCT_CATEGORIES,
  COST_CATEGORIES,
  INCOME_CATEGORIES,
  COSTING_CATEGORIES,
  categoryLine,
  categoryLabel,
  isProductCategory,
  CurrencyConverter,
  USD_AUD_H10_MONTHLY,
  convertExpenseToAccount,
  rebaseAtAnchor,
  fxRate,
  fxFeeIn,
  convertNetOfFee,
  grossUpForTarget,
  CurrencyPair,
  FxEngine,
  DEFAULT_USD_AUD_RATE,
  DEFAULT_FX_LONG_RUN_USD_AUD,
  FX_LONG_RUN_SOURCES,
  backOutFxLongRun,
  fxLongRunOf,
  fxLongRunPlan,
  fxLongRunShiftAt,
  pppIndexUsdAud,
  pppSampleAdvance,
  FxPppReducer,
  FX_PROCESS_MODELS,
  FX_PROCESS_MODEL_IDS,
  gaussianFrom,
  FxProcessReducer,
  FxRefreshReducer,
  DEFAULT_FX_EQUITY_CORRELATION,
  regimesContributesFxProcess,
  crossBorderContributesFxProcess,
  FxService,
  FxStepApplyReducer,
  FxTickHandler,
  FxTransferApplyReducer,
  FxTransferToHandler,
  HEDGE_YEAR_END_ORDER,
  buildHedgeYearEndSeries,
  HedgeYearEndHandler,
  HedgeYearEndReducer,
  realRatesOf,
  realFromUsd,
  toBaseCurrency,
  currencyOf,
  UsdAudPair,
  AssetAppreciationHandler,
  AssetAppreciateReducer,
  BondAccretionHandler,
  BondCouponScheduledHandler,
  BondSleeveCouponHandler,
  CashSleeveInterestHandler,
  ChangeResidencyHandler,
  ChangeStateResidencyHandler,
  DividendScheduledHandler,
  IntlRothEarningsHandler,
  IntlIraEarningsHandler,
  IntlK401EarningsHandler,
  IntlUsStockEarningsHandler,
  IntlAuStockEarningsHandler,
  IntlAuStockDividendHandler,
  AuSavingsInterestHandler,
  AuFixedIncomeInterestMonthlyHandler,
  FixedIncomeInterestHandler,
  SuperEarningsHandler,
  HouseRunningCostHandler,
  IntlTransferToUsHandler,
  IntlTransferToAuHandler,
  MonthlyExpensesHandler,
  MonthlySocialSecurityHandler,
  MortalityHandler,
  OutOfFundsHandler,
  WITHHOLDING_METHOD,
  PAYROLL_STAGE,
  hasPayrollContributions,
  US_CONTRIBUTION_FIELDS,
  AU_CONTRIBUTION_FIELDS,
  computePayroll,
  PayrollHandler,
  RealPropertyRepairTickHandler,
  SpendingRefillHandler,
  UsSavingsInterestMonthlyHandler,
  ALLOCATION,
  ALLOCATION_VALUES,
  COLLECTIBLE_ALLOCATIONS,
  isCollectibleAllocation,
  MIX_SUM_EPSILON,
  totalizeMix,
  isTotalMix,
  assertTotalMix,
  resolveScheduledRate,
  AU_FX_BASIS_RATE,
  auFxStampRate,
  auSpotRate,
  auSpotFor,
  assetCurrency,
  auFxAssetStampRate,
  auFxContext,
  auBaseMul,
  withAuFxRate,
  blendedAuFxRate,
  mergedAuFxRate,
  auResidentFxContext,
  isDiv230Bond,
  isAuOrdinaryBond,
  auAccretionLeg,
  bootstrapHoldingSplit,
  CorporateActionHandler,
  CorporateActionApplyReducer,
  CORPORATE_ACTION_KIND,
  normalizeCorporateAction,
  applyCorporateAction,
  registryPatchFor,
  FX_EXPOSURE_BY_MARKET,
  DEFAULT_GOLD_HEDGE_RATIO,
  DEFAULT_HEDGE_RATIO_BY_ROLE,
  HEDGE_TAX_TREATMENTS,
  DEFAULT_HEDGE_TAX_TREATMENT,
  DEFAULT_HEDGE_FOREIGN_CASH_RATE,
  DEFAULT_HEDGE_COST,
  hedgeRatioOf,
  fxExposureOf,
  fxMoveFor,
  expectedFxMoveFor,
  hedgeCarryFor,
  currencyOverlay,
  incomeHedgeSplit,
  nextCarriedLoss,
  DEFAULT_ALLOCATION_BY_ROLE,
  DEFAULT_ALLOCATION_BY_TYPE,
  resolveDefaultAllocation,
  CLASS_KEYS_BY_ALLOCATION,
  EQUITY_MARKETS_BY_COUNTRY,
  DEFAULT_EQUITY_MARKET_MIX_BY_ROLE,
  resolveEquityMarketMix,
  resolveRateKey,
  INTEREST_BEARING_ALLOCATIONS,
  assertInterestBearingHoldings,
  normalizeDrawdownSequence,
  EQUITY_EARNINGS_CADENCES,
  DEFAULT_EQUITY_EARNINGS_CADENCE,
  MONTHLY_GROWTH_ORDER,
  MONTHLY_DIVIDEND_ORDER,
  MONTHLY_ACCRETION_ORDER,
  DIVIDENDS_PER_YEAR,
  equityEarningsCadence,
  isMonthlyEarnings,
  earningsSchedule,
  withEarningsCadence,
  periodRate,
  shapedPeriodRate,
  sleeveOfRateKey,
  multiplicativePrice,
  isQuarterEnd,
  effectiveEquityReturn,
  HOLDING_ACTION_TYPES,
  VALUE_KIND,
  HOLDING_ACTION_ENTRIES,
  HoldingTransactAction,
  batchHoldingActions,
  HoldingRevalueAction,
  HoldingSetBasisAction,
  HoldingSplitAction,
  HoldingRetitleAction,
  HOLDING_ACTION_CLASSES,
  registerHoldingActionTypes,
  UNALLOCATED,
  HOLDING_ACTIVITY_KIND,
  snapshotHoldings,
  totalSnapshot,
  groupSnapshotByAllocation,
  buildHoldingActivity,
  YEAR_MS,
  LONG_TERM_TEST,
  isLongTerm,
  disposalTermFields,
  pficOrdinaryFields,
  singleAssetTermFields,
  auIndexedCostBase,
  auCpiRate,
  auCpiLevel,
  HoldingTransactReducer,
  HoldingRevalueReducer,
  HoldingSetBasisReducer,
  HoldingSplitReducer,
  HoldingRetitleReducer,
  HOLDING_REDUCER_CLASSES,
  _syncBalance,
  instrumentOf,
  isHeldToMaturity,
  bookHoldings,
  securityOf,
  instrumentFieldOf,
  isUnitised,
  PAR_PER_UNIT,
  unitiseBond,
  unitiseEquity,
  prevailingPrice,
  syncHolding,
  indexedRedemptionValue,
  redemptionValue,
  promoteToUnitised,
  projectHoldingsToState,
  resize,
  addValue,
  blendedPriceLevel,
  addToCountryBases,
  reprice,
  split,
  establish,
  scaleHoldings,
  rescaleHoldingsToBalance,
  lotVintage,
  openingMixOf,
  openingMixShares,
  vintageLotId,
  distributeHoldingsCredit,
  reinvestDividend,
  holdingsOutOfSync,
  LOT_POLICIES,
  compactLots,
  applyCashBasisInvariant,
  Holding,
  couponFederalExempt,
  couponStateExempt,
  baseDividendYield,
  dividendYieldFor,
  priceOf,
  computeHoldingsGrowth,
  computeHoldingsDividends,
  computeFundIncome,
  computeHoldingsCoupons,
  couponFiringFraction,
  couponFiringIndex,
  resolvePrevailingCouponRate,
  couponBucketKey,
  mergeCouponReinvestLots,
  computeHoldingsAccretion,
  computeHoldingsCashInterest,
  consumeHoldings,
  consumeHoldingsFifo,
  SLEEVE_ORDER,
  LOT_STRATEGY,
  purchaseTs,
  SLEEVE_ORDER_MODES,
  LOT_STRATEGIES,
  DRAWDOWN_SLEEVE_CLASSES,
  SLEEVE_WEIGHT_PREFIX,
  SLEEVE_WEIGHT_SEP,
  SLEEVE_WEIGHT_MODE,
  sleeveWeightKey,
  sleeveWeightsFromParams,
  resolveDrawdownSelection,
  withSleeveInclude,
  withRebalanceCoupling,
  LONG_TERM_GAIN_WEIGHT,
  buildHoldingsComparator,
  SECURITY_FIELDS,
  US_TAX_VEHICLE,
  US_TAX_VEHICLES,
  RESERVED_US_TAX_VEHICLES,
  makeSecurity,
  buildSecurityRegistry,
  assertAllocationMatch,
  identityGroupOf,
  SYNTHETIC_SECURITY_PREFIX,
  syntheticSecurityId,
  syntheticEquitySecurities,
  scenarioSecurityRegistry,
  US_FX_BASIS_RATE,
  isUsPficLot,
  isUsDebtLot,
  takesUsFxRate,
  takesUsFxStamp,
  usSpotRate,
  usFxStampRate,
  usFxStamp,
  usFxContext,
  usBaseMul,
  blendedUsFxRate,
  mergedUsFxRate,
  blendedBondFxRate,
  mergedBondFxRate,
  usFxAssetStampRate,
  usFxAssetContext,
  blendedAssetUsFxRate,
  usDisposalBases,
  usHarvestView,
  JournalDataSource,
  JournalQueryApi,
  exportDrillReports,
  PRICE_LEVEL_PATHS,
  JournalPriceLevels,
  PriceLevelPoints,
  liveJournalPriceLevels,
  buildReportRows,
  rowsToCsv,
  generateReportCsv,
  USD_AUD_PATH,
  JournalFxRates,
  normalizeAggregateCurrency,
  realFieldName,
  deflateAggregateFields,
  FxRatePoints,
  ReportDefinition,
  ReportDefinitionRegistry,
  createReportApis,
  apiFor,
  runReport,
  JournalReportingService,
  DEFAULT_ALPHA,
  BoundedMeanSequence,
  signedMeanSequence,
  pairedSequences,
  mcRowFor,
  CENTER_SOURCES,
  refineCenterSource,
  variablesMissingCenter,
  DEFAULT_MC_VARIABLE_CONFIGS,
  IntlRetirementMcConfig,
  computeNetWorthUsd,
  computeHouseValueUsd,
  MC_SAMPLER_CADENCE,
  createMcSampler,
  extractYearlyTimeSeries,
  computePathShape,
  summarizeProvenance,
  mcInertWarnings,
  IntlRetirementMcRunner,
  CDC_2024,
  AU_2022,
  lookupLifeTable,
  RETURN_BAND_EDGES,
  runsToRows,
  startYearFields,
  byStartYear,
  pairedRescues,
  pairedMetric,
  sharedSeedCount,
  pairingMismatches,
  failureRate,
  failureByBand,
  failureDrivers,
  McConfig,
  GRID_STATS,
  GRID_READINGS,
  FAILURE_RATE,
  GRID_METRICS,
  gridMetric,
  normalizeGridReading,
  GRID_CONSTRAINT_OPS,
  DEFAULT_GRID_COLUMNS,
  betterOp,
  normalizeGridConstraints,
  activeConstraints,
  normalizeGridColumns,
  constraintThreshold,
  gridConstraintCheck,
  gridCellMetric,
  rankCells,
  gridCellRuns,
  McGridRunner,
  GRID_MODES,
  MAX_AXIS_VALUES,
  nearestIndex,
  cellIndexOf,
  referenceCellOf,
  percentile,
  summarizeGridCell,
  get,
  set,
  McRunner,
  median,
  DEFAULT_MC_SCENARIO_KIND,
  MC_SCENARIOS,
  mcScenarioFor,
  MC_PARAM_STREAM,
  perturbParams,
  applyMcPaths,
  mcReturnPaths,
  mcEquityWindow,
  mcEquityStart,
  mcPrimeModel,
  mcInflationModel,
  mcEquityModel,
  samplingSignature,
  createIterationSimulation,
  buildIteration,
  buildIterationRunner,
  spendingCubeOf,
  initMcContext,
  runMcIteration,
  gridCellParams,
  runGridTask,
  browserMcSpawn,
  McWorkerPool,
  adviceSignals,
  rollForwardWithControls,
  recordDecisionRecord,
  readDecisionRecords,
  readDecisionRuns,
  COCKPIT_CONTROLS,
  endPoolSession,
  CockpitController,
  DecisionRecordRegistry,
  DecisionRecordStorage,
  applyHarvestPlan,
  paramKeyOf,
  readParamValue,
  upsertParam,
  inferParamType,
  withIncluded,
  foldHarvestPlan,
  feasibilityOfResult,
  checkHarvestFeasibility,
  describeFeasibility,
  resolveStaticLevers,
  foldScheduleBakes,
  mergeResolved,
  HARVEST_FORMS,
  COLLAPSE_RULES,
  requiresIncludes,
  isIncludesRequirement,
  requirementSatisfied,
  harvestDecisions,
  pointHarvest,
  collapseConsecutive,
  ageAt,
  resolveBirthDate,
  _internals,
  LEVER_PROBLEM_KIND,
  leverHygieneProblems,
  INERT_LEVER_KIND,
  leverGateForParam,
  inertLeverProblems,
  BAND_KEY_PREFIX,
  bandKey,
  bandKeyAge,
  SPENDING_SCHEDULE,
  DRAWDOWN_XBORDER_SCHEDULE,
  DRAWDOWN_WITHINTIER_SCHEDULE,
  DRAWDOWN_SLEEVE_SCHEDULE,
  presentRolesFromState,
  DRAWDOWN_WEIGHTS_SCHEDULE,
  drawdownPriorityPatch,
  ALLOCATION_MIX_SCHEDULE,
  BOND_LADDER_SCHEDULE,
  YEAR_KEY_PREFIX,
  YEAR_FIELD_SEP,
  yearKey,
  yearKeyParts,
  ROTH_SCHEDULE,
  EARLY_WITHDRAWAL_SCHEDULE,
  foldInForceDecisions,
  POOL_SHAPE_SCHEDULE,
  POOL_TARGET_SCHEDULE,
  poolTargetKeyParts,
  shapeIdsOf,
  poolGraphCompilesSpendOrder,
  LEVER_SCHEDULE,
  leverRequirement,
  runMpc,
  makeInitialSnapshot,
  MpcDecisionScheduleReducer,
  replayDecisions,
  RUN_AXIS_PROBLEM_KIND,
  pinnedParamsOf,
  runAxisProblems,
  assertRunIsPlayable,
  collectRunPlayability,
  foldQueueLeverRuns,
  decisionsFromRecords,
  buildRunEntry,
  describeRunSource,
  makeRunKey,
  checkRunFeasibility,
  saveRunToScenario,
  resolveActiveMpcRun,
  activeDecisionsAt,
  allDecisionsOf,
  truncateActiveRunAt,
  mpcRunOptions,
  optRowFor,
  DEFAULT_OPTIMIZATION_CONFIGS,
  buildOptVariables,
  buildGridAxes,
  IntlRetirementOptimizer,
  OPT_DATE_TYPE,
  parseDateAnchor,
  toUtcDate,
  isoDay,
  dateOrdinal,
  ordinalToIso,
  isDateVariable,
  dateSolverView,
  dateParamValue,
  dateSolverValue,
  paramCandidate,
  formatDateValue,
  valuesForConfig,
  cartesianProduct,
  OPT_PARAM_TYPES,
  isIntegralVariable,
  DEFAULT_TERMINAL_WEALTH_PENALTY,
  DEFAULT_DEFICIT_PENALTY,
  windowedDeficit,
  infeasibilityOf,
  isFeasibleResult,
  INFEASIBLE_OFFSET,
  DIE_WITH_TARGET_FAMILY,
  DIE_WITH_TARGET_AXES,
  resolveTerminalKey,
  terminalAxesFor,
  OPTIMIZATION_OBJECTIVES,
  OBJECTIVE_FAMILY_LABELS,
  objectivePrimaryMetric,
  objectiveIsWindowable,
  resolveDieWithTargetKey,
  groupedObjectiveOptions,
  OptimizationProblem,
  initProblem,
  runTask,
  runSeriesTask,
  rolloutContext,
  browserRolloutSpawn,
  RolloutWorkerPool,
  rolloutProfiler,
  CemSolver,
  GridSearchSolver,
  PatternSearchSolver,
  qpPolish,
  QpPolishSolver,
  RandomSolver,
  SimulatedAnnealingSolver,
  SOLVER_REGISTRY,
  createSolver,
  makeSeededRng,
  presentEntries,
  EvalLedger,
  ownershipFractions,
  splitByOwnership,
  resolveAttributionAsset,
  resolveAttributionFractions,
  accumulateByOwnership,
  CANCELLED,
  workerError,
  defaultPoolSize,
  WorkerPool,
  isParamVisible,
  visibleWhenControllers,
  isParamInert,
  inertWhenControllers,
  controllableVariables,
  scenarioParamValues,
  primeRatesOf,
  marketRatesOf,
  paramSchemaDefaults,
  indexParamSchema,
  resolveSweepVariables,
  groupWithAliasSuccessor,
  SWEEP_KINDS,
  sweepKindOf,
  harvestSweepVariables,
  auFinancialYearOf,
  monthlyAuSuper,
  BUSINESS_INCOME_KINDS,
  DEFAULT_PAYMENT_DAY,
  validateBusinessIncome,
  validateBusinessIncomePaths,
  validateUsPriorReturns,
  businessIncomeDates,
  businessIncomeAmounts,
  JOB_EMPLOYER_TERMS,
  JOB_DATE_FIELDS,
  wageIndexCountry,
  spellsOf,
  hasSpells,
  wholeYearsSince,
  spellAt,
  wageAt,
  earnerView,
  anySpellTerm,
  everEarns,
  lastWorkDate,
  buildSpells,
  buildSpellsByPerson,
  JOB_DATE_REACH_MONTHS,
  JOB_MIN_LENGTH_MONTHS,
  jobDateLevers,
  jobDateRangeConflicts,
  bonusJobProblem,
  validateBonuses,
  validateJobs,
  DEFAULT_MATCH_TIERS,
  matchedFraction,
  resolveMatchTiers,
  monthlyK401,
  WAGE_APPLY_TYPES,
  WITHHELD_TYPE,
  CONTRIBUTION_STREAMS,
  monthKeyOf,
  listPaycheques,
  buildPaycheque,
  buildContributionsByYear,
  buildSuperCapRows,
  ELECTION_KIND,
  PAYROLL_ELECTION_META,
  PAYROLL_ELECTION_META_BY_FIELD,
  householdParamFor,
  inheritedValue,
  SPLIT_MODE,
  DEPOSITABLE_ROLES,
  isDepositable,
  _resetSplitWarnings,
  splitWage,
  creditPay,
  buildMonthPeriod,
  buildUsCalendarYear,
  buildAuFiscalYear,
  applyTo,
  Period,
  PeriodRelationship,
  PeriodService,
  Person,
  PAYROLL_ELECTION_FIELDS,
  LIQUIDITY_AXIS_TARGET_PARAMS,
  isLiquidityAxisKey,
  bakeLiquidityAxes,
  POOL_TARGET_MODE,
  AMORTIZED_BASIS,
  graphUsesRealYield,
  graphUsesAmortizedTarget,
  isRemainderTarget,
  POOL_SPEND_BASIS,
  POOL_ACCESS_MODE,
  POOL_REFILL,
  POOL_CAPACITY_MODE,
  FLOW_CADENCE,
  POOL_DRAWDOWN_BASIS,
  POOL_GATE_SCOPE,
  PROBLEM_SEVERITY,
  blockingProblems,
  FLOW_EXECUTOR,
  depositKeyFor,
  purchaseTargetFor,
  normalizeLiquidityGraph,
  compileToDrawdownSequence,
  poolsClaimingClass,
  resolveLiquidityGraph,
  collectAuthoredGraphProblems,
  resolveLiquidityGraphSchedule,
  activeGraphAt,
  POOL_AXIS_PROBLEM_KIND,
  poolAxisProblems,
  targetVocabularyProblems,
  PoolFlowApplyReducer,
  PoolFlowReducer,
  GATE_KEY_PREFIX,
  GATE_AXIS_FIELD,
  GATE_DWELL_DEFAULT,
  GATE_THRESHOLD_RANGES,
  GATE_DWELL_RANGE,
  GATE_CLAUSE_ID_RE,
  gateAxisKey,
  parseGateAxisKey,
  gateOverridesFrom,
  applyGateOverridesToGate,
  applyGateOverridesToGraph,
  applyGateOverridesToShapes,
  gateClauseAxes,
  gateAxisLabel,
  resolveGateAxisCenters,
  POOL_CUBE_FIELDS,
  POOL_EVENT_KIND,
  buildPoolHistory,
  poolHistoryRows,
  poolShapeSpans,
  poolTargetScaleSteps,
  poolTopology,
  poolSeries,
  reserveSeries,
  tiePoolHistory,
  latestPools,
  poolMarketReturn,
  householdSleeveReturn,
  graphAccountKeys,
  claimValueNative,
  loanForOffset,
  loansForOffset,
  annualSpendBase,
  annualEssentialBase,
  priceLevelFor,
  poolMetrics,
  allPoolMetrics,
  poolContext,
  RESERVE_CLASSES,
  householdReserve,
  SESSION_END,
  authoredFactorAt,
  authoredShapeAt,
  sessionTails,
  describeSessionTail,
  lastSessionYear,
  endSessionRows,
  BASE_SHAPE_ID,
  ShapeExpansionError,
  isDeltaShape,
  expandLiquidityShapes,
  applyShapeDelta,
  shapeLineage,
  liquidityShapeIds,
  expandedShapesOf,
  poolGraphEntries,
  poolGraphFor,
  sameGraphValue,
  shapeDeltaAgainst,
  PoolShapeScheduleReducer,
  liquidityStateAt,
  SHAPE_KEY_PREFIX,
  SHAPE_YEAR_SHIFT_FIELD,
  SHAPE_YEAR_SHIFT_DEFAULT,
  SHAPE_YEAR_SHIFT_RANGE,
  shapeYearShiftKey,
  parseShapeYearShiftKey,
  shapeYearShiftsFrom,
  applyShapeYearShifts,
  scheduledShapeAxes,
  shapeYearShiftLabel,
  resolveShapeYearShiftCenters,
  POOL_KEY_PREFIX,
  POOL_TARGET_SCALE_FIELD,
  POOL_TARGET_SCALE_DEFAULT,
  POOL_TARGET_SCALE_RANGE,
  poolTargetScaleKey,
  parsePoolTargetScaleKey,
  poolTargetScalesFrom,
  scaleRawPoolGraph,
  scaleRawPoolShapes,
  scalablePoolTargets,
  authoredParamValue,
  authoredPoolGraphs,
  resolvePoolTargetScaleCenters,
  resolveLiquidityAxisCenters,
  withLiquidityAxisCenters,
  poolTargetScaleLabel,
  describeScaledTarget,
  scaledTargetDescriptor,
  describeScaledDescriptor,
  normalizeTargetSchedule,
  scalesInForceAt,
  appliedScales,
  stepKeyOf,
  composeScales,
  knownPoolIds,
  collapseTargetRuns,
  AccountRetitleApplyReducer,
  realBaseYearUsd,
  AccumulateConsumptionReducer,
  AccumulateConsumptionUtilityReducer,
  AccumulateDeficitReducer,
  AccumulateTaxesPaidReducer,
  BondAccretionApplyReducer,
  BondCouponCashApplyReducer,
  BondSleeveCouponApplyReducer,
  CashSleeveInterestApplyReducer,
  ChangeResidencyApplyReducer,
  ChangeStateResidencyApplyReducer,
  ExpenseDebitReducer,
  HouseRepairApplyReducer,
  InflationAdjustReducer,
  IntlTransferApplyReducer,
  IntlTransferRecordReducer,
  OutOfFundsReducer,
  PersonDiedApplyReducer,
  ReplenishSavingsReducer,
  ScenarioCompleteReducer,
  SetOutOfFundsDateReducer,
  SocialSecuritySurvivorApplyReducer,
  SsEntitlementApplyReducer,
  StockDividendCashApplyReducer,
  SuperDeathBenefitApplyReducer,
  UsSavingsInterestCreditReducer,
  PALETTE_CYCLE,
  PALETTE_CYCLE_DARK,
  cycleColor,
  NO_VALUE,
  KEY_SEP,
  groupKey,
  lastKeySegment,
  MOVE_COUNTRIES,
  MOVE_DATE_REACH_MONTHS,
  MOVE_MIN_GAP_MONTHS,
  moveDay,
  authoredResidencyMoves,
  resolveResidencyMoves,
  validateResidencyMoves,
  moveDateReach,
  getResidency,
  isResident,
  residentsOf,
  primaryPersonKey,
  primaryResidencyState,
  getBirthDate,
  ScenarioCompareRunner,
  flattenNumericState,
  computeStateDiff,
  journalPairKey,
  mergeEntryFieldRows,
  pairEntriesWithinDay,
  firstDivergenceDate,
  runningNetWorthSeries,
  buildJournalOverlay,
  AccountService,
  AssetService,
  promotedRetirementMeta,
  inheritedAssetMeta,
  BequestService,
  CollectibleService,
  CompanyEquityService,
  DRAW_TAX_CLASS,
  drawTaxClassOf,
  rothAheadOfTaxed,
  drawdownOrderAdvisory,
  PersonService,
  RealPropertyService,
  StateRegistry,
  ParameterValueType,
  LOAN_MONEY_STAMPS,
  EXPENSE_FIGURE_PATHS,
  StateSchemaRegistry,
  ageBandStartAge,
  ageSpendingFactor,
  essentialRealMonthly,
  blendExpensePriceLevel,
  residencePriceLevel,
  livingExpenseDeflator,
  computeGuardrailPortfolioValue,
  usdToExpenseUnits,
  guardrailPortfolioInExpenseUnits,
  SPEND_CATEGORY,
  SPEND_CATEGORIES,
  blendCapitalFraction,
  SpendingStrategyApplyReducer,
  spendingStrategyConflicts,
  SPENDING_STRATEGY_REGISTRY,
  DEFAULT_AGE_BANDS,
  AgeBandedSpendingReducer,
  annuityDueFactor,
  socialSecurityPv,
  AmortizedSpendingReducer,
  ExpenseEventApplyReducer,
  buildExpenseEventSchedule,
  ExpenseEventHandler,
  DEFAULT_EXPENSE_BANDS,
  getAge,
  pinExpensesForBand,
  repinExpensesIfChanged,
  ExplicitBandsSpendingReducer,
  GuardrailAdjustApplyReducer,
  GUARDRAIL_MIN_CHECK_GAP_MS,
  GuardrailAnnualCheckReducer,
  GuardrailBaselineApplyReducer,
  LateLifeCareApplyReducer,
  LateLifeCareHandler,
  WEALTH_RATE_MODE,
  pendingInflowUsd,
  yearsRate,
  vpwRate,
  PercentOfWealthSpendingReducer,
  RegimeAwareSpendingReducer,
  RetirementDateHandler,
  lastFullYear,
  finalYearStartMs,
  usesAmortized,
  failureExcusedFrom,
  isExcusedShortfall,
  WEALTH_BASIS,
  poolWealth,
  WEALTH_CLASS_CHOICES,
  computeWealthBasis,
  createBalanceSampler,
  withBalances,
  buildAccountFlows,
  checkJournalContinuity,
  checkFlowTiesToStock,
  checkFlowInvariant,
  SPEND_TIER,
  REPORT_CATEGORY,
  CATEGORY_TIER,
  classifyDebit,
  classifiedActionTypes,
  loanBalanceKeys,
  buildSpendingCube,
  SpendingCubeBuilder,
  checkClassificationTotal,
  spendingSummary,
  categoriesByValue,
  TAX_CATEGORIES,
  summarizeSpendingForRun,
  spendingByYear,
  percentiles,
  aggregateSpendingRuns,
  exceedanceRate,
  describeSpendingDistribution,
  CATEGORY_ORDER,
  buildSpendingSeries,
  bySpendingTier,
  intentVsRealized,
  CE_SUBSISTENCE_ANNUAL,
  FLOOR_TOLERANCE,
  CE_GAMMA_CHOICES,
  DEFAULT_CRRA_GAMMA,
  ADAPTIVE_SPENDING_STRATEGIES,
  consumptionByYear,
  consumptionYears,
  fullYearWindow,
  spendingSeriesFromRuns,
  percentileOf,
  spendBands,
  floorLine,
  yearsBelowFloor,
  crraUtility,
  crraInverse,
  ceSpending,
  deepestCutOf,
  deepestCutAcrossDeaths,
  survivorStepOf,
  pathSpendingQuality,
  spendingQualitySummary,
  PAIRED_TIE,
  pairedSpendingDeltas,
  anchorUsdAudOf,
  isAdaptiveSpending,
  CUBE_MEASURE,
  cubeSeriesFromRuns,
  meanComposition,
  CATEGORY_COLOR,
  CATEGORY_COLOR_DARK,
  colorForCategory,
  ACCOUNT_ROLES,
  INHERITED_RETIREMENT_ROLES,
  DIVIDEND_ELECTION_ROLES,
  InternationalRetirementFinancialState,
  projectPerson,
  projectPeople,
  StateTaxService,
  AU_TRADITIONAL_SECURITY_REDEMPTION,
  auRedemptionContext,
  isAuOrdinaryBondLot,
  auRedemptionResult,
  auRebaseRolledLot,
  AU_DEEMED_SALE_MS,
  AU_PRE2027_KEY,
  deferredGainFields,
  post2027DiscountFields,
  auAcquisitionMs,
  scalarDeferredGainFields,
  S115_105_EPOCH_MS,
  propertyAuAcquisitionMs,
  ownerPassesS112_155d,
  isAuNewResidentialDwelling,
  isDeemedSaleProperty,
  deemedSaleExclusion,
  stampDeemedSaleProperty,
  deemedSaleHolds,
  pre2027BaseUnindexed,
  auDwellingTaxableFractions,
  usDwellingAuTaxableFractions,
  isDeemedSaleLot,
  stampDeemedSale,
  isDeemedSaleScalar,
  stampDeemedSaleScalar,
  AU_DEEMED_SALE_LATE,
  lateJune2027Value,
  lateJune2027PriceLevel,
  AuCgtDeemedSaleLateHandler,
  seedAuInterests,
  AuCgtDeemedSale2027Reducer,
  AU_DIV230_DEPARTURE,
  AU_CGT_EVENT_I1,
  AU_CGT_I1,
  AU_CGT_I1_APPLY,
  AU_CGT_EVENT_I1_ORDER,
  isI1Lot,
  measureI1Account,
  isDiv230Lot,
  measureDiv230Departure,
  isI1Scalar,
  isI1Property,
  measureI1Scalar,
  measureI1Property,
  clearAuAcquisition,
  pinElected,
  endAuElection,
  AuCgtEventI1Handler,
  AuCgtI1ApplyReducer,
  bookAuCgtI1,
  I1_LEDGER_FIELDS,
  AU_PERSON_I1_YTD,
  withI1Ledger,
  withoutI1,
  AU_DEFERRED_PERSON_FIELD,
  bookAuDeferredGain,
  ITRA_S20_PRORATED_SLICE,
  auPartYear,
  proRatedThreshold,
  residencySpells,
  hasForeignSpell,
  foreignMsIn,
  s115_115Fraction,
  auResidencyTest,
  auSpellsForDisposal,
  withoutDeemedSale,
  auScalarReform,
  scalarPost2027DiscountFields,
  AU_INTEREST,
  RETIREMENT_INTEREST_KIND,
  AU_I1_RETIREMENT_ACCOUNTS,
  isUsRetirementAccount,
  i1ReachesRetirementAccounts,
  paidIn,
  newAuInterest,
  stepUpAuInterest,
  ownedByAuResident,
  currentAuInterest,
  auInterestFlow,
  applyFlow,
  auInterestCarry,
  interestAsAsset,
  AU_CONCESSIONAL_CAP_BY_FY,
  AU_TRANSFER_BALANCE_CAP_BY_FY,
  SG_CHARGE_PERCENTAGE,
  CARRY_FORWARD_TSB_THRESHOLD,
  CARRY_FORWARD_YEARS,
  CARRY_FORWARD_FIRST_ACCRUAL_FY,
  BRING_FORWARD_MAX_AGE,
  FIRST_PUBLISHED_FY,
  LAST_PUBLISHED_FY,
  concessionalCap,
  generalNonConcessionalCap,
  transferBalanceCap,
  maxContributionsBase,
  countableQualifyingEarnings,
  superGuaranteeAmount,
  concessionalCapWithCarryForward,
  rollUnusedConcessionalCap,
  nonConcessionalCap,
  AuTaxDocument2024,
  AuTaxDocument2025,
  AuTaxDocument2026,
  AuTaxDocument2027,
  AuTaxModule2024,
  AuTaxModule2025,
  AuTaxModule2026,
  AuTaxModule2027,
  AuTaxRates2024,
  AuTaxRates2025,
  AuTaxRates2026,
  AuTaxRates2027,
  AuTaxRatesBase,
  withoutTraditionalSecurity,
  DIV293_THRESHOLD_AUD,
  DIV293_RATE,
  div293,
  CORPORATE_TAX_RATE,
  DEFAULT_CORPORATE_TAX_RATE,
  frankingCreditOn,
  SUPER_TAX_RATE,
  superEarningsTaxRate,
  BaseTaxDocumentModule,
  BaseTaxModule,
  BaseTaxRatesModule,
  applyBracketsDetailed,
  applyBrackets,
  marginalBracketRate,
  subtractBands,
  flatRateBand,
  characterizeCapitalGain,
  characterizeAuCapitalGain,
  signedAuCapitalGain,
  auRealCapitalGain,
  basketCapGainPatch,
  DynamicTaxReducer,
  FxTimeline,
  convertAtRate,
  US_INCOME_TO_DATE_COLUMNS,
  AU_INCOME_TO_DATE_COLUMNS,
  INCOME_TO_DATE_STATE_KEYS,
  validateUsIncomeToDate,
  validateAuIncomeToDate,
  usIncomeToDatePatches,
  stateIncomeToDatePatches,
  applyAuIncomeToDate,
  applyForeignWagesToDate,
  BRACKET_INDEX_SERIES,
  DEFAULT_BRACKET_INDEX_SPREADS,
  bracketIndexationFactor,
  InflationAdjustedUsTaxRates,
  InflationAdjustedAuTaxRates,
  carryLossBack,
  nolDeductionFor,
  UsPeriodAdvanceReducer,
  AuPeriodAdvanceReducer,
  UsPeriodAdvanceHandler,
  AuPeriodAdvanceHandler,
  RESIDENCY_COST_BASE_STEP_UP,
  stepsUpCostBaseOnResidency,
  BaseStateTaxRatesModule,
  refundableCareCreditShare,
  federalDependentCareRecord,
  hawaiiRatio,
  nebraskaRatio,
  HiStateTaxRates2024,
  HiStateTaxRates2025,
  HiStateTaxRates2026,
  HiStateTaxRates2027,
  HiStateTaxRates2028,
  HiStateTaxRates2029,
  HiStateTaxRates2030,
  HiStateTaxRates2031,
  InflationAdjustedStateTaxRates,
  NeStateTaxRates2024,
  NeStateTaxRates2025,
  NeStateTaxRates2026,
  NeStateTaxRates2027,
  SdStateTaxRates2024,
  STATE_INCOME_ROUTING,
  STATE_YTD_FIELDS,
  STATE_CREDIT_YTD_FIELDS,
  StateIncomeClassificationReducer,
  OPTIONAL_STATE_INCOME_ROUTING,
  buildStateClassificationReducers,
  STATE_RETURN_HISTORY_YEARS,
  federalNolRecord,
  stateNolFor,
  stateNolPatches,
  priorStateReturnRows,
  stateReturnRow,
  STATE_YEAR_BUCKET,
  STATE_YEAR_YTD_FIELDS,
  STATE_BUSINESS_NET,
  STATE_YEAR_BUSINESS_NET,
  tracksBusinessNet,
  tracksPartYear,
  tracksYear,
  isPartYear,
  closeStatePart,
  statePartsOfYear,
  stateYearBuckets,
  StateTaxDocumentReporter,
  StateTaxSettleHandler,
  StateTaxSettleApplyReducer,
  StateTaxPaymentDebitReducer,
  StateTaxRefundCreditReducer,
  StateTaxSettleService,
  US_STATES,
  US_STATE_CODES,
  usStateName,
  usStateOptionPairs,
  indexLimit,
  ROUNDING,
  TaxDocumentRegistry,
  TaxEngine,
  toCcy,
  toUSD,
  toAUD,
  TAX_FX_PAIR,
  taxFxRate,
  disposalCurrency,
  isAuDomiciledDisposal,
  US_DE_MINIMIS_TAX,
  instalmentIncrement,
  usRequiredAnnualPayment,
  auGdpAdjustedNotionalTax,
  TaxInstalmentHandlerBase,
  UsTaxInstalmentHandler,
  AuTaxInstalmentHandler,
  TaxInstalmentDebitReducerBase,
  UsTaxInstalmentDebitReducer,
  AuTaxInstalmentDebitReducer,
  TaxRefundCreditReducerBase,
  UsTaxRefundCreditReducer,
  AuTaxRefundCreditReducer,
  withoutUsSourceIncome,
  UsTaxSettleHandler,
  AuTaxSettleHandler,
  PENDING_RETURN_KEY,
  filedReturnState,
  UsTaxSettleApplyReducer,
  AuTaxSettleApplyReducer,
  DRAWDOWN_TAX_ACTION_TYPES,
  UsTaxPaymentDebitReducer,
  AuTaxPaymentDebitReducer,
  nextReturnHistory,
  TAX_SETTLE_ACTION_TYPES,
  settleActionTypeFor,
  isTaxSettleEntry,
  primaryTaxSettleEntries,
  WORKSHEET_COLUMNS,
  buildTaxWorksheetRows,
  worksheetRowsFromDocuments,
  verifyWorksheetRows,
  toCsv,
  cellText,
  tableDocumentToCsv,
  taxYearLabel,
  auFyLabel,
  FICA_SS_RATE,
  FICA_MEDICARE_RATE,
  FICA_WAGE_BASE_BY_YEAR,
  LAST_PUBLISHED_FICA_YEAR,
  ficaWageBase,
  ficaOnWage,
  PFIC_MTM_YEAR_END,
  PFIC_MTM_INCLUSION,
  PFIC_MTM_APPLY,
  PFIC_MTM_ORDER,
  US_PFIC_UNREVERSED,
  US_PFIC_STEP_UP,
  PFIC_ARRIVAL_BASIS_APPLY,
  declaresPficMtm,
  isPficMtmLot,
  isUsPerson,
  hasUsPersonOwner,
  markPficLot,
  pficStepUp,
  measurePficAccount,
  usPficArrivalsRecord,
  householdInUsDuring,
  pficArrivalStepUp,
  measurePficArrival,
  buildPficMtmSeries,
  PficMtmYearEndHandler,
  PficMtmApplyReducer,
  PficArrivalApplyReducer,
  bookPficMtm,
  inheritPficLot,
  bookPficSaleOrdinary,
  PficMtmBookReducer,
  UsTaxFileHandler,
  UsTaxFileApplyReducer,
  reached65By,
  usAge65Count,
  US_CONTRIBUTION_LIMITS_BY_YEAR,
  FIRST_PUBLISHED_YEAR,
  LAST_PUBLISHED_YEAR,
  usContributionLimits,
  catchUpAllowance,
  US_FILING_STATUS,
  US_FILING_STATUS_LABEL,
  US_NRA_SPOUSE_ELECTION,
  usNraSpouseRecord,
  usNraSpouseInYear,
  usFilingStatusOf,
  usJointRates,
  householdUsResident,
  usFilingStatusForYear,
  usFilingStatusPatch,
  US_YTD_FIELDS,
  PER_PERSON_US_FIELDS,
  PER_PERSON_US_SCALAR_FIELDS,
  usReturnShare,
  reduceOnUsReturn,
  UsTaxDocument2024,
  UsTaxDocument2025,
  UsTaxDocument2026,
  UsTaxModule2024,
  UsTaxModule2025,
  isPersonalPropertyGainForeignSource,
  UsTaxModule2026,
  UsTaxRates2024,
  UsTaxRates2025,
  UsTaxRates2026,
  UsTaxRates2027,
  UsTaxRatesBase,
  _computeBusinessLossLimits,
  _regularTaxOn,
  _farmingLossCarryback,
  _computeFarmIncomeAveraging,
  _computeQbiDeduction,
  _computeInvestmentInterestLimitation,
  ORDINARY_CAPITAL_LOSS_CAP,
  MFS_ORDINARY_CAPITAL_LOSS_CAP,
  _computeCapitalLossLimitation,
  _computeCapitalLossBasketAdjustment,
  _computeRateDifferentialAdjustment,
  _computePassiveLossLimitation,
  _drawDownBasket,
  dependentCareRate,
  resolveWashSales,
  washPendingEntriesForDisposal,
  pinAuBeforeUsAdjustment,
  PERIOD_ADVANCE_ORDER,
  TaxService,
  TaxSettleService,
  US_BRACKET_BASE_YEAR,
  usRatesForYear,
  usBracketGrossIncomeCeiling,
  usLtcgZeroBandGrossCeiling,
};

export const Engine = {
  EDGE_TYPES,
  createEdgeId,
  Edge,
  GraphQueryApi,
  Graph,
  SimGraphNode,
  QueryApi,
  ACTION_TEMPLATES,
  DEFAULT_ACTIONS,
  Action,
  FieldAction,
  FieldValueAction,
  AmountAction,
  RecordBalanceAction,
  RecordMetricAction,
  ScriptedAction,
  ACTION_CLASSES,
  generateActionId,
  ActionDefinition,
  ActionBuilder,
  EventBuilder,
  HandlerBuilder,
  ReducerBuilder,
  EXECUTION_KINDS,
  EXECUTION_PHASES,
  SIMULATION_BUS_MESSAGES,
  BusMessage,
  SimulationBusMessage,
  ExecutionBusMessage,
  BreakpointHitMessage,
  SimRewoundMessage,
  keptByRewind,
  onSimStateChange,
  ServiceActionEvent,
  ServiceBulkActionEvent,
  ServiceEdgeActionEvent,
  DateUtils,
  DerivedMetricsRegistry,
  ConstantDistribution,
  UniformDistribution,
  NormalDistribution,
  SkewNormalDistribution,
  SKEW_NORMAL_MAX_SKEW,
  LogNormalDistribution,
  BernoulliDistribution,
  EmpiricalDistribution,
  UniformDateDistribution,
  NormalDateDistribution,
  ActuarialLifespanDistribution,
  DISTRIBUTION_TYPES,
  createDistribution,
  EventBus,
  BaseEvent,
  EventSeries,
  OneOffEvent,
  EXECUTION_EDGE_TYPES,
  ExecutionGraph,
  buildExecutionId,
  parentIdOf,
  nodeIdOf,
  executionIndexOf,
  GraphRecorder,
  HandlerEntry,
  HANDLER_CLASSES,
  HandlerRegistry,
  markQueueOnly,
  handlerMayWriteInPlace,
  IndexedMinHeap,
  JournalEntry,
  Journal,
  MinHeap,
  mulberry32Cursor,
  mulberry32,
  ReducerObserverRegistry,
  swapEmitSink,
  ReducerPipeline,
  PRIORITY,
  NO_IN_PLACE,
  inPlacePredicateFor,
  Reducer,
  NoOpReducer,
  FieldReducer,
  MetricReducer,
  BalanceSnapshotReducer,
  FieldValueReducer,
  ArrayReducer,
  NumericSumReducer,
  MultiplicativeReducer,
  AccountTransactionReducer,
  REDUCER_CLASSES,
  RepeatingReducer,
  ScriptedReducer,
  AccountServiceReducer,
  ScenarioRunner,
  intervalFns,
  startSnapFns,
  SimulationAdapter,
  SimulationHistory,
  SimulationState,
  keyedRng,
  BreakpointSignal,
  SimulationHorizonError,
  SimulationClockError,
  TELEMETRY_LEVELS,
  Simulation,
  deepClone,
  cloneState,
  snapshotForDiff,
  MutationTracker,
  diffStates,
  captureForDiff,
  captureForEventDiff,
  diffCaptured,
  ValueType,
  TypeRegistry,
  UndoLog,
  work,
  resetWork,
  workSnapshot,
  uncounted,
  getAppStorage,
  hydrateAppStorage,
  clearMigratedLegacyKeys,
  requestPersistentStorage,
  _resetAppStorage,
  InMemoryStorage,
  IndexedDbStorage,
  LocalStorageAdapter,
  StorageAdapter,
  STORAGE_KEYS,
  ALL_STORAGE_KEYS,
};

export const Scenarios = {
  AU_SINGLE_HOMEOWNER_DEFAULTS,
  AU_SINGLE_HOMEOWNER_SECURITIES,
  AU_SINGLE_HOMEOWNER_PARAM_SCHEMA,
  AuSingleHomeownerScenario,
  BaseScenario,
  BlankScenario,
  FarmScenario,
  demoFarm,
  DRAWDOWN_STRATEGIES,
  DRAWDOWN_ROLES,
  DRAWDOWN_WEIGHT_MODE,
  DRAWDOWN_WEIGHT_PREFIX,
  DRAWDOWN_WEIGHT_SEP,
  drawdownWeightKey,
  DRAWDOWN_WEIGHT_ROLES,
  DRAWDOWN_CASH_ROLES,
  DRAWDOWN_ROLE_LABELS,
  presentDrawdownWeightRoles,
  drawdownWeightsFromStrategy,
  DEFAULT_DRAWDOWN_WEIGHTS,
  synthesizeWeightedPriorities,
  ALLOCATION_OPTIMIZED_MODE,
  ALLOC_WEIGHT_CLASSES,
  ALLOC_WEIGHT_PREFIX,
  ALLOC_WEIGHT_SEP,
  allocWeightKey,
  ALLOC_WEIGHT_CLASS_LABELS,
  ALLOCATION_PRESETS,
  DEFAULT_ALLOC_WEIGHTS,
  synthesizeTargetAllocation,
  allocWeightsFromMix,
  allocWeightsFromPreset,
  presentAllocations,
  DRAWDOWN_OWNER_MODES,
  DRAWDOWN_OWNER_DEFAULT,
  resolveOwnerBanding,
  buildDrawdownWeightSchema,
  DEFAULT_DRAWDOWN_WEIGHT_PARAMS,
  DEFAULT_SLEEVE_WEIGHTS,
  buildSleeveWeightSchema,
  DEFAULT_SLEEVE_WEIGHT_PARAMS,
  buildAllocWeightSchema,
  DEFAULT_ALLOC_WEIGHT_PARAMS,
  INTL_RETIREMENT_DEFAULTS,
  INTL_RETIREMENT_PARAM_SCHEMA,
  INTL_RETIREMENT_PARAM_ALIASES,
  IntlRetirementScenario,
  nraSpouseWarnings,
  GENERATED_KEY_PREFIXES,
  isGeneratedParamKey,
  WHOLE_NUMBER_RECORD_FIELDS,
  DATE_RECORD_FIELDS,
  roundRecordField,
  BALANCE_TARGET,
  ACCOUNT_PARAM_TEMPLATES,
  PERSON_PARAM_TEMPLATE,
  JOB_PARAM_TEMPLATE,
  RESIDENCY_MOVE_PARAM_TEMPLATE,
  JOB_DATE_PARAM_FIELDS,
  REAL_PROPERTY_PARAM_TEMPLATE,
  COLLECTIBLE_PARAM_TEMPLATE,
  COMPANY_EQUITY_PARAM_TEMPLATE,
  BEQUEST_PARAM_TEMPLATE,
  INHERITED_RA_PARAM_TEMPLATE,
  FARM_PARAM_TEMPLATES,
  FARM_PARAM_TABLES,
  decodeGeneratedParamKey,
  ScenarioParamGenerator,
  fillScenarioSchemaBag,
  pficExposureWarnings,
  pficArrivalWarnings,
  STATE_KEYED_RECORD_FIELDS,
  recordStateKeys,
  paramRecordStateKey,
  pruneRecordReferences,
  orphanRecordReferences,
  RECORD_FIELDS,
  RECORD_PARAM_PREFIXES,
  isRecordParamKey,
  mergeRecordEdits,
  RETIRED_RATE_PARAMS,
  INTEREST_DEFAULTS,
  retireRateParams,
  RETIRED_ROTH_CONVERSION_DATE_PARAMS,
  retireRothConversionDate,
  RETIRED_BEHAVIORAL_STRATEGIES,
  RETIRED_REDUCER_TYPES,
  retireBehavioralStrategies,
  listScenarioDependents,
  nextDependentId,
  replaceScenarioDependents,
  listScenarioJobs,
  listPersonJobs,
  nextJobId,
  replacePersonJobs,
  deletePersonJobs,
  listScenarioBonuses,
  listPersonBonuses,
  replacePersonBonuses,
  TOOLSET_DERIVED_STATE_KEYS,
  ScenarioLoader,
  resolveRecordCenters,
  resolveAliasCenters,
  applyParamBagToConfig,
  snapshotParamStores,
  restoreParamStores,
  ScenarioRegistry,
  listScenarioResidencyMoves,
  nextResidencyMoveId,
  replaceScenarioResidencyMoves,
  listScenarioSecurities,
  upsertScenarioSecurity,
  deleteScenarioSecurity,
  scenarioSecurityUsage,
  ScenarioSerializer,
  ScenarioStorage,
  PRIOR_RETURN_NUMBERS,
  listTaxHistory,
  incomeToDateTables,
  replaceScenarioTaxHistory,
  deletePersonTaxHistory,
  startingShockNote,
  toolsetParamKeys,
  forwardToolsetOverrides,
  accountToStatePlain,
  AU_BANKING,
  AU_BROKERAGE,
  AU_INCOME,
  AU_REAL_PROPERTY,
  AU_RETIREMENT,
  AU_TAX,
  CORPORATE_ACTIONS,
  collectDerivedManifest,
  applyDerivedStateAt,
  captureDerivedState,
  applyDerivedState,
  captureDerivedEvents,
  spliceDerivedEvents,
  resolvePropertyRateKey,
  MARKET_GROWTH_PARAMS,
  marketReturnFor,
  applySeverity,
  shockSpanMonths,
  ECONOMIC_REGIMES,
  INHERITANCE,
  ScenarioCompiler,
  resolveRunSeed,
  ToolsetRegistry,
  auForexElectionAccounts,
  hasNonUsdBrokerage,
  hasNonUsdAsset,
  US_AU_CROSS_BORDER,
  US_BANKING,
  US_BROKERAGE,
  US_COLLECTIBLES,
  US_COMPANY_SALE,
  EARLY_WITHDRAWAL_ORDER,
  EARLY_WITHDRAWAL_DEFAULT_MONTH,
  EARLY_WITHDRAWAL_DEFAULT_DAY,
  earlyWithdrawalDate,
  resolveDecantDestination,
  retargetEarlyWithdrawalEvents,
  US_EARLY_WITHDRAWAL,
  US_FARM_OPERATIONS,
  US_INCOME,
  US_REAL_PROPERTY,
  US_RETIREMENT,
  BRACKET_BASE_YEAR,
  ROTH_CONVERSION_ORDER,
  rothConversionDate,
  retargetRothConversionEvents,
  US_ROTH_CONVERSION,
  US_STATE_TAX,
  US_TAX,
  US_SINGLE_HOMEOWNER_DEFAULTS,
  US_SINGLE_HOMEOWNER_SECURITIES,
  US_SINGLE_HOMEOWNER_PARAM_SCHEMA,
  UsSingleHomeownerScenario,
  SALE_MONTH0,
  SALE_DAY,
  RECORD_FIELD_RENAMES,
  RETIRED_ROLLOVER_KEYS,
  RETIRED_SALE_YEAR_KEYS,
  DATE_ANCHORS,
  RETIRED_MOVE_YEAR_KEYS,
  yearToIsoDate,
  saleDateFromYear,
  fractionalYearToIsoDate,
  dateFromYearFor,
  toDateFor,
  assertOnAnchor,
  toSaleDate,
  saleDateToUtc,
  yearOfDate,
  migratedParamKey,
  migrateParamBag,
  rolloverDatesFor,
  LOAN_TERM_RENAMES,
  MORTGAGE_TERM_RENAMES,
  loanTermDateFromYear,
  migrateYearFieldsToDates,
  migrateMcVariableConfig,
  migrateOptVariableConfig,
};

export const Services = {
  ActionService,
  BaseService,
  EVENT_CLASSES,
  EventService,
  HandlerService,
  ReducerService,
  ScenarioService,
  ServiceRegistry,
  SimulationRegistry,
  SimulationSync,
};

export const Visualization = {
  AccountEditor,
  AccountsController,
  RATE_KEY_GROUPS,
  KNOWN_RATE_KEYS,
  rateKeyOptionsHtml,
  APP_EVENTS,
  VALUE_BASES,
  AppDisplaySettings,
  BEQUEST_FORM_FIELDS,
  BequestEditor,
  CollectibleEditor,
  CompanyEquityEditor,
  _mainResidenceMode,
  _mainResidenceFields,
  RealPropertyEditor,
  FIELD_SPECS,
  SECURITY_FORM_FIELDS,
  UNREAD_SECURITY_FIELDS,
  SecurityEditor,
  explainChanges,
  ChartController,
  ChartPresenter,
  ChartView,
  LoanRateTermsForm,
  parseMoneyText,
  formatMoneyText,
  enhanceMoneyInput,
  enhanceMoneyInputs,
  SweepVariableTable,
  ActionDefinitionList,
  ActionEditor,
  BaseComponent,
  BaseNodeEditor,
  EChartsGraphRenderer,
  initEChartWhenReady,
  EventEditor,
  AccountNodeRenderer,
  ActionNodeRenderer,
  BequestNodeRenderer,
  CollectibleNodeRenderer,
  CompanyEquityNodeRenderer,
  DefaultNodeRenderer,
  NodeRenderGroup,
  EventNodeRenderer,
  HandlerNodeRenderer,
  NodeRenderKit,
  NodeRendererRegistry,
  PersonNodeRenderer,
  RealPropertyNodeRenderer,
  ReducerNodeRenderer,
  GraphNodeFilterMultiSelect,
  HandlerEditor,
  MapFilterMultiSelect,
  NodeEditModal,
  ReducerEditor,
  RenderScheduler,
  buildRowListEditor,
  readRowList,
  normalizeFilter,
  matchesFilter,
  FilteredFoldState,
  ConfigurationListComponent,
  NODE_EDITORS,
  NODE_KIND_LABELS,
  DecisionGraphPresenter,
  DgConfigPanel,
  DgResultsPanel,
  BaseGraphView,
  detectMidXObstacles,
  chooseClearMidX,
  ColumnLayout,
  ConfigGraphView,
  resetExecutionLayer,
  wireExecutionLayerReset,
  GraphBuilderController,
  GraphBuilderPresenter,
  GraphBuilderView,
  nodeBounds,
  nodeAnchors,
  NODE_WIDTH,
  NODE_HEIGHT,
  COLUMN_GAP,
  ROW_GAP,
  PADDING_X,
  PADDING_Y,
  BACKWARD_MARGIN,
  EDGE_SPACING,
  LANE_OFFSET,
  OBSTACLE_MARGIN,
  MERGE_OFFSET,
  ARROW_SIZE,
  ARROW_HALF,
  EDGE_COLOR,
  EDGE_COLOR_HIGHLIGHT,
  EDGE_WIDTH,
  EDGE_WIDTH_HIGHLIGHT,
  EDGE_OPACITY,
  EDGE_OPACITY_HIGHLIGHT,
  GraphNodeExecHistory,
  GraphNodeInspectorPanel,
  GraphNodeLineage,
  groupMergeTargets,
  routeEdge,
  computeFanOutOffsets,
  computeLaneOffsets,
  loadHelpIndex,
  peekHelpIndex,
  _resetHelpIndex,
  decorateNodeFields,
  matchRecordParam,
  sweepRowHelp,
  decorateSweepRows,
  fmtCompact,
  fmtWhole,
  presentTerminalUsd,
  fmtTerminalWhole,
  fmtTerminalCompact,
  formatReturnPaths,
  McConfigPanel,
  formatAxisValue,
  formatDuration,
  McResultsPanel,
  RETURN_SETTING_NAMES,
  visibleReturnSettings,
  renderReturnSettings,
  flattenParams,
  buildParamStats,
  paramRowsForRun,
  fmtParamValue,
  fmtParamDelta,
  leanestSpendingRun,
  McRunsPanel,
  MonteCarloController,
  PARTIAL_MIN_PATHS,
  PARTIAL_REDRAW_MS,
  MonteCarloPresenter,
  MonteCarloView,
  OptConfigPanel,
  OptResultsPanel,
  OptRunsPanel,
  OptimizationController,
  OptimizationPresenter,
  OptimizationView,
  BONUS_FORM_FIELDS,
  BONUS_ID_PREFIX,
  BonusesSection,
  DEPENDENT_FORM_FIELDS,
  DEPENDENT_ID_PREFIX,
  DependentsEditor,
  JOB_FORM_FIELDS,
  JOB_ID_PREFIX,
  superFundOptions,
  JobsSection,
  PayrollSection,
  electionFieldId,
  nullableNum,
  PeopleController,
  PersonEditor,
  PRIOR_RETURN_FORM_FIELDS,
  US_INCOME_FORM_FIELDS,
  AU_INCOME_FORM_FIELDS,
  TaxHistoryEditor,
  RESIDENCY_MOVE_FORM_FIELDS,
  RESIDENCY_MOVE_ID_PREFIX,
  ResidencyMovesEditor,
  PARAM_EDITED_EVENT,
  ADVISORY_INPUTS,
  hasAdvisory,
  paramAdvisory,
  CSV_SCALAR_TYPES,
  paramsToCsv,
  csvToParamUpdates,
  coerceParamValue,
  ParamFieldLinks,
  bindParamLinkedField,
  storedCopyProblems,
  persistThenReload,
  showScenarioLoadError,
  ScenarioTabController,
  ScenarioTabPresenter,
  ScenarioTabView,
  buildMixListEditor,
  buildAllocationGlidepathEditor,
  buildAllocationRegimeTargetsEditor,
  buildLocationPolicyEditor,
  buildClassRestrictionsEditor,
  buildYieldCurveShapeEditor,
  buildYieldCurveScheduleEditor,
  buildRateKeyMapEditor,
  buildDrawdownSequenceEditor,
  buildLiquidityGraphScheduleEditor,
  buildLiquidityTargetScheduleEditor,
  buildLiquidityShapesEditor,
  buildLiquidityGraphEditor,
  buildMpcRunSelect,
  buildMpcRunsEditor,
  ScenarioComparePresenter,
  DashCardsComponent,
  PlaybackProgressComponent,
  SimulationAnimator,
  StatePanelView,
  FieldFormatter,
  renderSparkline,
  buildFieldRow,
  buildStaticRow,
  FieldSeriesStore,
  flattenStatePaths,
  typeForPath,
  toLabel,
  STATE_FIELD_GROUPS,
  groupFor,
  readThemeColor,
  CHART_PALETTE,
  TimeControls,
  TaxDocumentModal,
  TimelineController,
  TimelinePresenter,
  TimelineView,
  $,
  fmt,
  fmtUTC,
  fmtLocal,
  WatchCapture,
  WATCH_PATH_ATTR,
  watchStarHtml,
  isWatchStarClick,
  bindWatchStars,
  WatchlistController,
  WATCHLIST_FORMAT,
  WATCHLIST_FORMAT_VERSION,
  toDefinition,
  parseDefinition,
  unresolvedPaths,
  buildSeriesCsv,
  OVERVIEW_NAME,
  LEGACY_LIST_NAME,
  OVERVIEW_SEED_PATH,
  WATCH_AXES,
  balanceCopyKeys,
  aliasWatchPath,
  WatchlistModel,
};

export const Workbench = {
  WorkbenchComponent,
  WorkbenchLayoutModel,
  PanelMenu,
  PluginRegistry,
  PLUGIN_CATEGORIES,
  PLUGIN_CATEGORY_LABELS,
  PLUGIN_PANES,
  definePlugin,
  SplitPane,
  TabGroup,
  WB_EVENTS,
  WorkbenchRuntime,
  WorkbenchShell,
};

export const FinancePlugins = {
  ScenarioPlugin,
  ParametersPlugin,
  ConfigGraphPlugin,
  ConfigListPlugin,
  InspectorPlugin,
  TimelinePlugin,
  ChartPlugin,
  StatePanelPlugin,
  WatchlistPlugin,
  DashboardPlugin,
  McConfigPlugin,
  McResultsPlugin,
  McRunsPlugin,
  OptConfigPlugin,
  OptResultsPlugin,
  OptRunsPlugin,
  ExecHistoryPlugin,
  LineagePlugin,
  PerfPlugin,
  ActionDetailPlugin,
  JournalReportPlugin,
  ScenarioComparePlugin,
  DgConfigPlugin,
  DgResultsPlugin,
  CrossActionQueryPlugin,
  HoldingsPlugin,
  AllocationPlugin,
  SecuritiesPlugin,
  BondsPlugin,
  FieldPnlPlugin,
  FarmMcPlugin,
  FarmMcResultsPlugin,
  SpendingPlugin,
  LiquidityPoolsPlugin,
  PaychequePlugin,
  MpcCockpitPlugin,
  HelpPlugin,
  FINANCE_PLUGINS,
  FINANCE_DEFAULT_LAYOUT,
  FINANCE_VIEW_TEMPLATES,
  FINANCE_INITIAL_VIEW,
};

// =========================================================
// DEFAULT EXPORT
// =========================================================

export default {
  Account,
  InvestmentAccount,
  Person,
  BaseScenario,
  Simulation,
  Apps,
  Finance,
  Engine,
  Scenarios,
  Services,
  Visualization,
  Workbench,
  FinancePlugins,
};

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
 * Reducer coverage manifest — the machine-checkable mirror of the §6 checklist
 * in design/37-reducer-test-framework.md. `reducer-coverage-gate.test.mjs`
 * asserts this manifest is in exact 1:1 correspondence with the reducer classes
 * declared under `src/` (every `class *Reducer extends …`). If you add, rename,
 * or remove a reducer, that test fails until you update this file — so reducer
 * coverage can never silently regress (design 37 §8.5).
 *
 * Buckets:
 *  - ABSTRACT — base classes that are never instantiated as a reducer on their
 *               own; no behavioral postcondition test is required.
 *  - COVERED  — has a dedicated, isolated postcondition / unit test.
 *  - INDIRECT — exercised only through scenario (`evt-*`) suites; still needs an
 *               isolated postcondition test (the remaining §6 burn-down).
 *
 * When you add a reducer: put it in COVERED with a new test, or (only if you
 * must defer) in INDIRECT, and add the matching row to the §6 table.
 */

/** Base/abstract reducers — no behavioral test required. */
export const ABSTRACT = [
  'Reducer',
  'AccountServiceReducer',
];

/** Reducers with a dedicated isolated postcondition / unit test. */
export const COVERED = [
  // A — framework primitives (reducers.test.mjs, reducer-postconditions.test.mjs)
  'AccountTransactionReducer', 'FieldReducer', 'FieldValueReducer', 'ArrayReducer',
  'NumericSumReducer', 'MultiplicativeReducer', 'MetricReducer', 'NoOpReducer',

  // B — holdings (holdings-actions.test.mjs)
  'HoldingTransactReducer', 'HoldingRevalueReducer', 'HoldingSetBasisReducer',
  'HoldingSplitReducer', 'HoldingRetitleReducer',

  // C — US retirement (reducer-postconditions-us-retirement.test.mjs)
  'IraContributionApplyReducer', 'IraEarningsApplyReducer', 'IraWithdrawalContribApplyReducer',
  'IraWithdrawalEarningsApplyReducer', 'IraRmdApplyReducer', 'IraRolloverWithdrawalApplyReducer',
  'K401ContributionApplyReducer', 'K401EarningsApplyReducer', 'K401RmdApplyReducer',
  'K401WithdrawalApplyReducer', 'K401ToIraConversionApplyReducer',
  'RothContributionApplyReducer', 'RothEarningsApplyReducer', 'RothWithdrawalContribApplyReducer',
  'RothWithdrawalEarningsApplyReducer', 'RothConversionApplyReducer',
  'ScheduledEarlyWithdrawalApplyReducer',   // tests/unit/early-withdrawal-decant.test.mjs (design 45)
  'RothRolloverContributionApplyReducer',
  'RothRolloverWithdrawalContribApplyReducer', 'RothRolloverWithdrawalEarningsApplyReducer',
  'RmdBasisRecordReducer',                  // toolset-us-retirement.test.mjs (issue #304)

  // C — US brokerage + collectible (reducer-postconditions-us-brokerage.test.mjs)
  // Bond coupon reducers covered by evt-bond-coupon.test.mjs (design 59).
  'BondCouponApplyReducer', 'BondCouponCashApplyReducer',
  // Cash-sleeve money-market interest covered by evt-cash-sleeve-interest.test.mjs (design 60).
  'CashSleeveInterestApplyReducer',
  // Bond-sleeve coupon (equity-served non-US_STOCK accounts) covered by evt-bond-sleeve-coupon.test.mjs.
  'BondSleeveCouponApplyReducer',
  // Non-cash bond accretion (zero-coupon/OID + TIPS) covered by evt-bond-accretion.test.mjs (design 66 §G5/§G6).
  'BondAccretionApplyReducer',
  'StockContributionApplyReducer', 'StockEarningsApplyReducer', 'StockDividendApplyReducer',
  'StockWithdrawalApplyReducer', 'FixedIncomeContributionApplyReducer',
  'FixedIncomeEarningsApplyReducer', 'FixedIncomeWithdrawalApplyReducer',
  'CollectibleSaleApplyReducer', 'CollectibleValueChangeApplyReducer',

  // C — US income + real property (reducer-postconditions-us-income.test.mjs)
  'WagesIncomeApplyReducer', 'WagesWithheldApplyReducer', 'SsIncomeApplyReducer',
  'SeIncomeUsApplyReducer', 'BonusApplyReducer', 'CompanySaleApplyReducer',
  // design 134 step 4b — a year of business income (Schedule F net)
  'BusinessIncomeApplyReducer',
  // design 63 — INHERIT funding + basis stamping (evt-inheritance.test.mjs P2 cases)
  'InheritApplyReducer',
  // design 63 §6.2 — SECURE 10-year inherited-RA distribution (evt-inheritance.test.mjs P3 cases)
  'InheritedRaDistributionApplyReducer',
  // design 63 §6.5 — NE inheritance tax heir payment (evt-inheritance.test.mjs P4 cases)
  'InheritanceNeTaxApplyReducer',
  'UsHouseSaleApplyReducer',

  // C — AU (reducer-postconditions-au.test.mjs)
  'AuSavingsContributionApplyReducer', 'AuSavingsEarningsApplyReducer', 'AuSavingsWithdrawalApplyReducer',
  'SuperContributionApplyReducer', 'SuperEarningsApplyReducer', 'SuperWithdrawalContribApplyReducer',
  'SuperCapitalGainApplyReducer',
  // design 95 §9.1 phase 6b — the two member streams that could not share the
  // concessional reducer (no cash debit / no Div 295 respectively).
  'SuperSacrificeApplyReducer', 'SuperNonConcessionalApplyReducer',
  // design 95 phase 7 — the caps accumulator (au-super-caps.test.mjs holds it).
  'AuSuperCapsAccumulateReducer',
  'SuperWithdrawalEarningsApplyReducer',
  'AuDividendFrankedResidentApplyReducer', 'AuDividendFrankedNonResidentApplyReducer',
  // design 106 §4a — the CASH siblings. Same dividend, same tax, different destination;
  // the postconditions pin the conservation, the untouched holdings, and that the chained
  // tax names the PAYING account rather than the one the cash landed in.
  'AuDividendFrankedResidentCashApplyReducer', 'AuDividendFrankedNonResidentCashApplyReducer',
  'AuDividendUnfrankedResidentApplyReducer', 'AuDividendUnfrankedNonResidentApplyReducer',
  // The unfranked cash sibling — an ex-AU lot's dividend paid out
  // (au-brokerage-ex-au-unfranked.test.mjs EXAU-5).
  'AuDividendUnfrankedResidentCashApplyReducer', 'AuDividendUnfrankedNonResidentCashApplyReducer',
  'AuStockEarningsApplyReducer', 'AuStockWithdrawalApplyReducer',
  'AuFixedIncomeEarningsApplyReducer', 'AuSeIncomeApplyReducer', 'AuWagesIncomeApplyReducer', 'AuHouseSaleApplyReducer',
  // Buying a dwelling mid-run (design 83 §10 follow-on) — tests/unit/evt-property-purchase.test.mjs
  'PropertyPurchaseApplyReducer',
  // s292-102 downsizer contribution — tests/unit/evt-downsizer-contribution.test.mjs
  'SuperDownsizerContributionApplyReducer',

  // D — top-level finance (dedicated tests)
  'AccumulateDeficitReducer', 'OutOfFundsReducer', 'SetOutOfFundsDateReducer',
  // Lifetime running accumulators (design 38 §5) — accumulate-reducers.test.mjs
  'AccumulateTaxesPaidReducer', 'AccumulateConsumptionReducer',
  // CRRA consumption utility (design 39 §4) — crra-objective.test.mjs
  'AccumulateConsumptionUtilityReducer',
  // CGT event I1 on leaving Australia (design 143 phase 2) — evt-au-cgt-i1.test.mjs
  'AuCgtI1ApplyReducer',
  // §1296 mark-to-market (design 150 phase 1) — evt-pfic-mtm.test.mjs
  'PficMtmApplyReducer', 'PficMtmBookReducer',
  // §1296(l) arrival step-up (design 150 §14, #882) — evt-pfic-mtm.test.mjs PFIC-31, PFIC-34
  'PficArrivalApplyReducer',

  // D — top-level finance (reducer-postconditions-finance.test.mjs)
  'ExpenseDebitReducer', 'ReplenishSavingsReducer', 'InflationAdjustReducer',
  'ChangeResidencyApplyReducer', 'ChangeStateResidencyApplyReducer', 'IntlTransferApplyReducer',
  'IntlTransferRecordReducer',
  'AccountRetitleApplyReducer', 'PersonDiedApplyReducer', 'SocialSecuritySurvivorApplyReducer',
  'SsEntitlementApplyReducer',
  'StockDividendCashApplyReducer', 'UsSavingsInterestCreditReducer', 'ScenarioCompleteReducer',
  // design/68 Gap 4 — YOD-6 in mortality-year-of-death-tax.test.mjs
  'SuperDeathBenefitApplyReducer',
  // design 119 §6.4 — MSB-10 in msbs-preserved.test.mjs
  'MsbsFundedEarningsApplyReducer', 'MsbsUnfundedIndexReducer',
  // design 119 phase 5 — MSP-8 and MSP-10 in msbs-pension.test.mjs
  'MsbsElectionApplyReducer', 'MsbsPensionApplyReducer', 'MsbsPensionRevertReducer',

  // E — behavioral (reducer-postconditions-behavioral.test.mjs)
  'PanicSellReducer', 'BehavioralPanicSellApplyReducer', 'OpportunisticRebalanceReducer',
  'OpportunisticRebalanceApplyReducer',
  'DownturnRothConversionReducer', 'CashBucketDrawdownReducer', 'ContributionSuspensionToggleReducer',
  'StockHarvestApplyReducer',
  // Design 61 Lever C — taxable-aware target-allocation rebalance (reducer-postconditions-behavioral.test.mjs)
  'RebalanceToTargetReducer', 'RebalanceToTargetApplyReducer',
  // Design 66 §G8 Phase C — bond-ladder length lever (bond-ladder-reducer.test.mjs)
  'BondLadderReducer',
  // Design 97 Part II — the liquidity-pool graph (evt-liquidity-pools.test.mjs).
  // PoolFlowReducer: POOL-5/5b/5c/5d/6/6b/7 (triggers, gates, the veto, the cube).
  // PoolFlowApplyReducer: POOL-8/8b (the transfer goes through the taxing seam, and the
  // scoped draw does not reach past its source pool).
  'PoolFlowReducer', 'PoolFlowApplyReducer',
  // Design 109 §8 — the pool SHAPE switch (pool-shape-schedule.test.mjs).
  // PSS-9..12: a non-switching period emits no diff at all, the switch lands at the first
  // advance on or after its boundary, `drawdownSequence` is re-stamped (the half that moves
  // money), and pool identity across a switch — continued keeps its history, retired is
  // dropped from the cube, new is left to be seeded cold.
  'PoolShapeScheduleReducer',

  // MRS-6..8 / MRA-1..5: an undecided period adds NO field (so a scenario with no active run
  // is byte-identical), a crossed date stamps exactly once, a lever with no `applyAt` warns
  // rather than playing back short, and a played run reproduces the from-scratch date-keyed
  // plan state for state (design 81 §13's headline — `B ≡ A′` as a regression test).
  'MpcDecisionScheduleReducer',

  // F/G — economic regimes + FX (reducer-postconditions-regimes-fx.test.mjs)
  'RemoveRegimeReducer', 'RegimeApplyReducer', 'BondPriceAdjustReducer', 'FxRefreshReducer',
  // Design 66 §G4 — individual-bond maturity/redemption (bond-maturity.test.mjs)
  'BondMaturityReducer',
  // Time-varying Prime → linked cash (design 56 §5 Phase 2b) — evt-prime-timevarying.test.mjs
  'PrimeRelinkReducer',
  // Yield-curve dynamics (design 67 §6 Phase 3) — yield-curve.test.mjs / evt-yield-curve-dynamics.test.mjs
  'YieldCurveReducer', 'YieldCurveStepReducer',
  'EquityReturnReducer', 'EquityReturnStepReducer',
  // Stochastic inflation path + joint history (design 103) — inflation-path.test.mjs
  'InflationStepReducer', 'InflationPathReducer',
  // Market / security index levels (design 101 §6) — market-index.test.mjs
  'MarketIndexReducer',
  // Near-term / long-run equity anchor (design 141 §4) — equity-anchor.test.mjs
  'EquityAnchorReducer',
  // Bond yields and cash starting off their level (design 141 §5) — starting-rates.test.mjs
  'StartingRatesReducer',
  // Stochastic property return path (design 75 §4) — property-return-paths.test.mjs
  'PropertyReturnStepReducer',
  // House repairs — tracking + capitalize basis (design 75 §5.2) — house-repair.test.mjs
  'HouseRepairApplyReducer',
  // Time-varying FX (design 47) — evt-fx-process.test.mjs
  'FxProcessReducer', 'FxStepApplyReducer',
  // FX anchor follows the AU/US inflation gap (design 122) — evt-fx-ppp.test.mjs
  'FxPppReducer',
  // 1 July 2027 deemed sale stamp (design 132) — au-cgt-deemed-sale-2027.test.mjs
  'AuCgtDeemedSale2027Reducer',
  // Currency-hedge FX mark (design 120 §5.6) — evt-hedged-equity.test.mjs
  'HedgeYearEndReducer',

  // H — spending (reducer-postconditions-spending.test.mjs)
  'SpendingStrategyApplyReducer', 'AgeBandedSpendingReducer', 'GuardrailBaselineApplyReducer',
  'GuardrailAnnualCheckReducer', 'GuardrailAdjustApplyReducer', 'ExpenseEventApplyReducer',
  'LateLifeCareApplyReducer', 'RegimeAwareSpendingReducer',
  // EXPLICIT_BANDS strategy (design 38 §6.1) — spending-explicit-bands.test.mjs
  'ExplicitBandsSpendingReducer',
  // AMORTIZED strategy (spend down to zero at the plan end) — spending-amortized.test.mjs
  'AmortizedSpendingReducer',
  // PERCENT_OF_WEALTH strategy (design 96) — spending-percent-of-wealth.test.mjs
  'PercentOfWealthSpendingReducer',

  // I — tax / period (reducer-postconditions-tax.test.mjs)
  'DynamicTaxReducer', 'UsPeriodAdvanceReducer', 'AuPeriodAdvanceReducer',
  'UsTaxSettleApplyReducer', 'AuTaxSettleApplyReducer', 'UsTaxPaymentDebitReducer',
  'AuTaxPaymentDebitReducer',
  // design 107 §6–§8 — instalments, and the refund a prior-year safe harbour makes routine
  // (evt-tax-instalments.test.mjs)
  'UsTaxInstalmentDebitReducer', 'AuTaxInstalmentDebitReducer',
  'UsTaxRefundCreditReducer', 'AuTaxRefundCreditReducer',
  // design 94 §8.1l — the April filing of the prior US return (wash-sale.test.mjs)
  'UsTaxFileApplyReducer',
  // design 94 §7 / step 8 — splits, renames, spin-offs, mergers and returns of capital
  // (corporate-actions.test.mjs, which drives the reducer against the two Acts' own
  // worked examples rather than against this engine's first answer)
  'CorporateActionApplyReducer',

  // A — framework primitives (reducer-postconditions-framework-primitives.test.mjs)
  'BalanceSnapshotReducer', 'ScriptedReducer', 'RepeatingReducer',

  // F/G/I/J — backfill (reducer-postconditions-backfill.test.mjs)
  'AddRegimeReducer', 'RevalueAssetReducer', 'AssetAppreciateReducer', 'FxTransferApplyReducer',
  'StateIncomeClassificationReducer', 'StateTaxSettleApplyReducer', 'StateTaxPaymentDebitReducer',
  // design 134 step 4f — a refundable state credit paid out (state-community-college-credit.test.mjs)
  'StateTaxRefundCreditReducer',
  'AuMortgagePaymentApplyReducer',
  'LoanPaymentApplyReducer', // evt-loan.test.mjs — amortization split + negative-amort + cash debit

  // K — rental income (design 48; reducer-postconditions-backfill.test.mjs)
  'UsRentalIncomeApplyReducer', 'AuRentalIncomeApplyReducer',

  // design 134 — the farm ledger's pools, receivables and cash net (evt-farm-job-costing.test.mjs)
  'FarmLedgerReducer',
];

/**
 * Reducers covered only indirectly (scenario suites) — pending isolated tests.
 * EMPTY: the §6 burn-down is complete (design 37 §9). Every concrete reducer now
 * has a dedicated isolated postcondition test. Add a new reducer to COVERED with
 * its test (or, only if you must defer, re-open this bucket and add the §6 row).
 */
export const INDIRECT = [];

/** Every reducer class name the manifest accounts for. */
export const ALL_MANIFEST_REDUCERS = [...ABSTRACT, ...COVERED, ...INDIRECT];

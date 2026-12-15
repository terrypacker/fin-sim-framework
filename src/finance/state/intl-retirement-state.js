/*
 * Copyright (c) 2026 Terry Packer.
 *
 * This file is part of Terry Packer's Work.
 * See www.terrypacker.com for further info.
 *
 * Licensed under the Apache License, Version 2.0 (the "License");
 * you may not use this file except in compliance with the License.
 * You may obtain a copy of the License at
 *
 *     http://www.apache.org/licenses/LICENSE-2.0
 *
 * Unless required by applicable law or agreed to in writing, software
 * distributed under the License is distributed on an "AS IS" BASIS,
 * WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
 * See the License for the specific language governing permissions and
 * limitations under the License.
 */

import {SimulationState} from '../../simulation-framework/simulation-state.js';
import { DEFAULT_INFLATION_ANCHOR } from '../economic-regimes/market-returns.js';
import { DEFAULT_USD_AUD_RATE } from '../fx/fx-long-run.js';

export class InternationalRetirementFinancialState extends SimulationState {
  constructor({
      //People
    primary, spouse,
      //Accounts
    usSavingsAccount, fixedIncomeAccount, usStockAccount,
    iraAccount, k401Account, rothAccount,
    auSavingsAccount, auStockAccount, superAccount,
      // Spouse retirement accounts
    spouseRothAccount, spouseIraAccount, spouseK401Account, spouseSuperAccount,
      // Real property
    usHouseProperty, auHouseProperty,
      // Collectibles
    collectibleAccount,
    inflationRates,
    monthlyExpenses,
    discretionarySharePct,
    ...rest
  } = {}) {
    super(rest);
    this.people = {primary, spouse};

    //US Accounts
    this._assignAccount('usSavingsAccount', usSavingsAccount);
    this._assignAccount('fixedIncomeAccount', fixedIncomeAccount);
    this._assignAccount('usStockAccount', usStockAccount);
    this._assignAccount('iraAccount', iraAccount);
    this._assignAccount('k401Account', k401Account);
    this._assignAccount('rothAccount', rothAccount);

    //AU Accounts
    this._assignAccount('auSavingsAccount', auSavingsAccount);
    this._assignAccount('auStockAccount', auStockAccount);
    this._assignAccount('superAccount', superAccount);

    // Spouse retirement accounts
    this._assignAccount('spouseRothAccount', spouseRothAccount);
    this._assignAccount('spouseIraAccount', spouseIraAccount);
    this._assignAccount('spouseK401Account', spouseK401Account);
    this._assignAccount('spouseSuperAccount', spouseSuperAccount);

    // Real property and collectibles
    this._assignAsset('usHouseProperty', usHouseProperty ?? null);
    this._assignAsset('auHouseProperty', auHouseProperty ?? null);
    this._assignAsset('collectibleAccount', collectibleAccount ?? null);

    // FX state — base values set at scenario boot via toolset patches (US_AU_CROSS_BORDER).
    // Effective fields are regime-adjusted when the regime toolset is loaded; otherwise
    // FxRefreshReducer mirrors base → effective on each period advance.
    // Default values here ensure the state is valid even without the cross-border toolset.
    this.baseExchangeRates      = { USD_AUD: DEFAULT_USD_AUD_RATE };
    this.baseFxFees             = { USD_AUD: 15   };
    this.effectiveExchangeRates = { ...this.baseExchangeRates };
    this.effectiveFxFees        = { ...this.baseFxFees };

    // Time-varying FX stochastic layer (design 47). All O(1) scalar maps —
    // no path array. fxDeviation is a mean-0 log-space walk stepped by
    // FxTickHandler; effectiveExchangeRates = fxAnchorRates × exp(fxDeviation),
    // composed by FxProcessReducer. baseFxVol seeds the process volatility,
    // effectiveFxVol is regime-modulated. When fxProcessModel is NONE these
    // stay 0 and the rate is left at its anchor (bit-for-bit today).
    this.fxDeviation            = {};
    this.baseFxVol              = {};
    this.effectiveFxVol         = { ...this.baseFxVol };
    this.fxAnchorRates          = { ...this.baseExchangeRates };

    // Regime substrate (ECONOMIC_REGIMES toolset, design/21).
    // baseGrowthRates / base*Rates are seeded by the toolset's state() method
    // at compile time. effectiveGrowthRates / effective*Rates are written by
    // RegimeApplyReducer on every period boundary and regime mutation.
    // When ECONOMIC_REGIMES is not loaded, all effective*Rates fields are
    // absent from state and handlers fall back to their own default rates.
    this.activeRegimes          = [];
    this.baseGrowthRates        = {};
    this.marketDividendYields   = {};   // design 99 §2 — yield inside each market's total
    this.baseInterestRates      = {};
    this.baseAppreciationRates  = {};
    this.effectiveGrowthRates       = {};
    this.effectiveInterestRates     = {};
    this.effectiveInflationRates    = {};
    this.effectiveAppreciationRates = {};
    this.priorMarkRates         = {};

    this.inflationRates       = inflationRates ?? { ...DEFAULT_INFLATION_ANCHOR };
    this.inflationAccumulator = { US: 1.0, AU: 1.0 };
    // Dedicated ATO CPI indexation series (design 57 Part 2, Item A). cpiRates
    // decouples the CGT cost-base index from wage/expense inflation; when a
    // country's rate is unset the InflationAdjustReducer falls back to the
    // effective inflation rate, so cpiAccumulator tracks inflationAccumulator
    // byte-for-byte until a distinct CPI is chosen.
    this.cpiRates             = {};
    this.cpiAccumulator       = { US: 1.0, AU: 1.0 };
    // Tax-bracket projection series (InflationAdjustReducer): the rate each rides is
    // CPI plus its spread, and the spread is 0 — track CPI — until a scenario sets
    // one. US_STATE is separate from US because states file on the US calendar year
    // but index on their own legislatures' schedules.
    this.bracketIndexSpreads     = { US: 0, AU: 0, US_STATE: 0, US_FICA: 0, US_FEIE: 0 };
    this.bracketIndexAccumulator = { US: 1.0, AU: 1.0, US_STATE: 1.0,
                                     US_FICA: 1.0, US_FEIE: 1.0 };
    this.monthlyExpenses      = monthlyExpenses ?? 6_000;

    // Spending strategy substrate (design/26).
    // state.expenses is the source of truth; state.monthlyExpenses is kept in
    // sync as the sum so existing consumers continue to work unchanged.
    this.discretionarySharePct = discretionarySharePct ?? 0.30;
    this.expenses = {
      essential:     this.monthlyExpenses * (1 - this.discretionarySharePct),
      discretionary: this.monthlyExpenses * this.discretionarySharePct,
    };

    // General regime-effect tracking map shared by all regime-driven strategies.
    // Each strategy lazily initializes its own key; see design/26 §6 + §13.
    this.regimeActions = {};

    // Behavioral layer substrate (design/29 §6).
    // Set true by ContributionSuspensionToggleReducer while ECONOMIC_STRESS is active.
    this.contributionsSuspended = false;

    // YTD tax accumulators
    this.usOrdinaryIncomeYTD = 0;
    this.usNegativeIncomeYTD = 0;
    this.usCapitalGainsYTD = 0;
    // Net investment income slice of usOrdinaryIncomeYTD — the interest,
    // dividend, bond-coupon and net-rental dollars that are subject to the 3.8%
    // Net Investment Income Tax (IRC §1411). Tracked in parallel because
    // usOrdinaryIncomeYTD also holds non-investment income (wages, SS, retirement
    // distributions) which NIIT excludes. Capital/collectible gains are already
    // isolated and added to NII at computeTax time, not here.
    this.usNetInvestmentIncomeYTD = 0;
    // §469 passive activity accounting (design 86 G5), USD. The two YTD figures are
    // SIGNED net rental results — all activity, and the foreign-source subset that has
    // to leave the passive §904 basket with it. Both reset at the US settle.
    this.usPassiveActivityIncomeYTD        = 0;
    this.usForeignPassiveActivityIncomeYTD = 0;
    // The US-SOURCE slice of the two above: rent from a US property that Art. 27(1)(c)
    // re-sources into the foreign passive basket for an AU resident. Tracked apart for
    // the same reason `usSource*UsdYTD` is — `withoutUsSourceIncome` has to un-merge it,
    // and a merged accumulator cannot be un-merged there.
    this.usSourcePassiveActivityUsdYTD     = 0;
    // Suspended passive losses carried forward under §469(b). NOT a YTD field:
    // deliberately outside the settle reset, because surviving the year boundary is
    // the point. Released against later passive income.
    this.usPassiveLossCarryforward         = 0;
    // §1211/§1212 capital losses (design 90 §4). Three fields, and the split is the
    // statute's, not a convenience: `usCapitalGainsYTD` above is now the SIGNED
    // long-term result and this is its short-term twin (both reset at the US settle),
    // while the two POOLS must survive it — §1212(b)(1)(A) and (B) carry short and
    // long forward SEPARATELY, each netted against the other character's gain first,
    // so one merged pool cannot express the carryover. Stored positive.
    this.usShortTermCapitalGainsYTD        = 0;
    this.usShortTermCapitalLossCarryforward = 0;
    this.usLongTermCapitalLossCarryforward  = 0;
    // §163(d) investment interest (design 86 G3 error 1), USD, stored POSITIVE.
    // The year's deductible interest on standalone (non-rental) borrowing, and the
    // disallowed excess carried forward indefinitely under §163(d)(2). Two fields for
    // the same reason §469 needs two: the expense resets at the US settle, the pool
    // must survive it. This is deliberately NOT the §469 pool — investment interest
    // is limited by net investment income, released by later investment income, and
    // never suspended as a passive loss.
    this.usInvestmentInterestYTD          = 0;
    this.usInvestmentInterestCarryforward = 0;
    // §988 exchange gain/loss on foreign-currency DEBT (design 86 G7 / P8), USD.
    // Three fields rather than one signed scalar because the three have genuinely
    // different tax lives: the gain joins ordinary income, the loss is an ordinary
    // deduction taken separately so it cannot break the §904 partition (G5b), and
    // the §988(e) personal share is recognized for reporting but deductible NOWHERE.
    this.usSection988GainYTD           = 0;
    this.usSection988LossYTD           = 0;   // stored positive
    this.usSection988DisallowedLossYTD = 0;   // stored positive; reporting only
    // Unrecaptured section 1250 gain (design 83 G7 step 3b), USD. The depreciation
    // slice of a real-property gain: taxed at the §1(h)(1)(D) 25% ceiling rather than
    // the LTCG rates, and never excludable under §121. Its own bucket because there is
    // nowhere else to put a differently-rated slice.
    this.usUnrecaptured1250GainYTD = 0;
    this.usPenaltyYTD = 0;
    this.auOrdinaryIncomeYTD = 0;  // shared/passive income (dividends, savings interest, etc.)
    this.auCapitalGainsYTD = 0;
    this.auDiscountableGainsYTD = 0;  // CGT 50%-discount-eligible slice (design 62 §4)
    // s115-115 apportionment (design 83 G7 step 3), AUD. `...ApportionedBase` is the
    // slice of the discountable gain whose real testing period was known; `...Allowance`
    // is the relief that slice actually earned. Both 0 ⇒ every gain takes the flat 50%,
    // which is the pre-G7 answer exactly.
    this.auDiscountApportionedBaseYTD = 0;
    this.auDiscountAllowanceYTD       = 0;
    this.auRealCapitalGainsYTD = 0;  // FY2027 CGT reform: post-indexation gain (design 57)
    this.auNonResidentWithholdingYTD = 0;
    this.auSuperTaxYTD = 0;
    this.auFrankingCreditYTD = 0;

    // Cross-border relief — design 52. Replaces the single ftcYTD line.
    // US side (USD): §904 foreign-source numerators (post-FEIE) per basket, the
    // current-year AU foreign tax available to credit, and the 10-year
    // carryforward pools ({ [vintageCY]: remainingUSD }).
    this.foreignGeneralIncomeYTD = 0;
    this.foreignPassiveIncomeYTD = 0;
    // Design 90 §4.5 — the CAPITAL-GAIN component of each basket above, signed and
    // tracked separately because Pub 514's U.S. capital loss adjustment applies to
    // capital gain alone and must not touch the ordinary income sitting in the same
    // accumulator. `general` is structurally zero today: every disposal classifier
    // books to passive, and §988 gain — the only foreign general item of a capital
    // flavour — is ordinary. It exists so that a future general-basket gain cannot
    // reintroduce the partition failure by being untracked.
    this.foreignGeneralCapGainsYTD = 0;
    this.foreignPassiveCapGainsYTD = 0;
    // Design 52 §4.4 — the AU liability staged for the next US settle, unapportioned.
    // The US settle splits it across the baskets on full-year basket income, because
    // the 30 June AU settle cannot see the second half of the US calendar year.
    this.ftcCurrentForeignTax = 0;
    // Pre-split per-basket staging. Legacy: nothing writes these now.
    this.ftcCurrentGeneral = 0;
    this.ftcCurrentPassive = 0;
    // Design 72 §1 — treaty re-sourced basket (Form 1116 category F).
    this.ftcCurrentResourced = 0;
    this.ftcPoolGeneral = {};
    this.ftcPoolPassive = {};
    this.ftcPoolResourced = {};
    // US-source income booked while AU-resident (the FITO "without" removal set).
    this.usSourceOrdinaryUsdYTD = 0;   // USD, funds the §4.6 with/without US pass
    this.usSourceCapGainsUsdYTD = 0;
    // Design 83 G3 — US-source income re-sourced to foreign by Art. 27(1)(c),
    // split by the §904 category it lands in. Kept apart from foreign*IncomeYTD
    // so the FITO counterfactual can remove it from the baskets (design 83 G8).
    // Design 83 G10 — the realised AU effective rate on capital gains, carried from the
    // last AU settle that had gains. Feeds the IRC §865(g)(2) 10% test that decides
    // whether a personal-property gain is foreign source. Persists across settles by
    // design: it is a determination about the PRIOR year, not a YTD accumulator.
    this.auCgtEffectiveRate = null;
    // Design 83 G10 part 2 — subset tags on the US-source removal set, so the Art. 22(2)
    // figure can apply the Art. 10(2)(b) 15% dividend and Art. 11(2) 10% interest ceilings.
    // Both are SUBSETS of usSourceOrdinaryUsdYTD, never additional income.
    this.usSourceDividendsUsdYTD = 0;
    this.usSourceInterestUsdYTD = 0;
    this.usSourceGeneralUsdYTD = 0;
    this.usSourcePassiveUsdYTD = 0;
    // Design 90 §4.5 — the capital-gain component of the two re-sourced buckets above,
    // for the same reason and with the same "general is structurally zero" note. Kept
    // apart from foreign*CapGainsYTD so `withoutUsSourceIncome` can remove them, exactly
    // as it removes the buckets they slice.
    this.usSourceGeneralCapGainsUsdYTD = 0;
    this.usSourcePassiveCapGainsUsdYTD = 0;
    this.usSourceOrdinaryAudYTD = 0;   // AUD, funds the §4.5 FITO limit
    this.usSourceCapGainsAudYTD = 0;
    // US-source *real* (indexed) AU cap gain (AUD) — funds the FY2027 FITO
    // "without" pass's CG slice (design 57 Part 2, Item D).
    this.usSourceRealCapGainsAudYTD = 0;
    // US tax paid on US-source income (AUD) — the FITO input; single-year handoff.
    this.usTaxPaidOnUsSourceAud = 0;

    // Per-person AU YTD accumulators.  Keys mirror state.people.
    // At AU tax settlement each person's share = perPersonMap[key] + sharedPool / numResidents.
    // As each income type is migrated to ownership-aware attribution, its shared pool drains to 0.
    const _personKeys = Object.entries(this.people)
      .filter(([, p]) => p != null)
      .map(([k]) => k);
    const _zeroes = () => Object.fromEntries(_personKeys.map(k => [k, 0]));
    this.auPersonOrdinaryIncomeYTD          = _zeroes();
    this.auPersonCapitalGainsYTD            = _zeroes();
    this.auPersonDiscountableGainsYTD       = _zeroes();
    this.auPersonRealCapitalGainsYTD        = _zeroes();
    this.auPersonFrankingCreditYTD          = _zeroes();
    this.auPersonNonResidentWithholdingYTD  = _zeroes();
    // Non-resident final withholding, split by income type — each type has its own
    // treaty rate (design 73 Gap 2): interest 10%, unfranked dividends 15%. The
    // undifferentiated map above kept its remaining feeders at the pooled 15%.
    this.auPersonNrWithholdingInterestYTD          = _zeroes();
    this.auPersonNrWithholdingUnfrankedDividendYTD = _zeroes();
    this.auPersonSuperTaxYTD                = _zeroes();
    // Div 36 carried-forward tax losses, AUD (design 86 G1). NOT a YTD accumulator:
    // deliberately absent from the settle reset lists, because surviving the year
    // boundary is the entire point. Per-person because Australia has no joint
    // assessment — one spouse's loss cannot shelter the other's income, and design 76
    // exists precisely because splitting a household scalar by headcount mis-attributes.
    this.auPersonTaxLossPool                = _zeroes();
    // s102-5 / s102-15 net capital losses, per person (design 90 §5.1). A SEPARATE
    // pool from auPersonTaxLossPool above: s102-10(2) bars a net capital loss from ever
    // reducing assessable income, so a merged pool would let a capital loss shelter
    // wages. Per-person for the same reason the Div 36 pool is — a carried-forward loss
    // belongs to ONE taxpayer, and splitting it would let one spouse's loss shelter the
    // other's gains. Outside PER_PERSON_AU_FIELDS, so the settle reset leaves it alone.
    this.auPersonCapitalLossPool            = _zeroes();
    // AU-source *earned* income (wages/SE) per person — backs the per-person
    // FEIE cap (design 52 §4.2); disjoint from auPersonOrdinaryIncomeYTD.
    this.auPersonEarnedIncomeYTD            = _zeroes();
    // US-source slices of this person's AU-assessable income (design 76 Gap D), AUD.
    // These are the FITO "removal set": computeAuTaxPerPerson gives each person their
    // own share, and _assessResidentPreFito re-runs the without-US-source pass by
    // subtracting them. They MUST be attributed exactly like the income they are a
    // subset of — a mismatched removal set computes the FITO limit off the wrong base.
    this.auPersonUsSourceOrdinaryAudYTD         = _zeroes();
    this.auPersonUsSourceCapGainsAudYTD         = _zeroes();
    this.auPersonUsSourceRealCapGainsAudYTD     = _zeroes();

    // Guardrail strategy substrate (design/26 Increment 2).
    // initialWithdrawalRate is null until RETIREMENT_DATE_REACHED fires (or pre-populated
    // by the toolset when sim opens post-retirement).
    this.guardrail = {
      initialWithdrawalRate:        null,
      portfolioValue:               null,
      annualSpending:               null,
      baselineDate:                 null,
      lastAdjustmentDate:           null,
      lastAdjustmentCause:          null,
      currentAdjustmentMultiplier:  1.0,
    };

    // One-off expense-event tracking (design/26 Increment 2, generalized by design
    // 86 G8). Per-category because `category` now discriminates KINDS of event —
    // 'healthcare' is one value among many — so a single scalar could no longer tell
    // a medical bill from a capital improvement.
    //
    // Replaces healthcareSpendingYTD / healthcareSpendingTotal. The "YTD" field was
    // never reset by any settle path, so it was a duplicate of the total under a name
    // that said otherwise; it is deliberately not reproduced here. A third field,
    // healthcareEventsScheduled, was write-only and is likewise dropped.
    this.expenseEventSpendingByCategory = {};
    this.expenseEventSpendingTotal      = 0;

    // Age-banded spending substrate (design/33). appliedFactor is the real
    // age multiplier currently folded into the expense slice; the reducer
    // reconciles against it each year so the factor never compounds.
    this.ageBandSpending = { appliedFactor: 1.0, currentBandStartAge: null };

    this.superWithdrawalBlocked = false;
    this.outOfFundsDate = null;
    this.scenarioFailed = false;
    this.cumulativeDeficit = 0;
    this.deficitMonths = 0;

    // Mortality substrate (design/27).
    // deceased: { [personId]: { date, taxJurisdiction, name, incomeSupportRecipient, birthDate } } —
    // populated by PersonDiedApplyReducer.
    // scenarioComplete: true when no survivors remain — causes the run loop to halt.
    this.deceased         = {};
    this.scenarioComplete = false;
    this.lateLifeCare     = {};
  }
}


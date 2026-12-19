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
 * Golden coverage manifest — which action types the golden scenarios actually
 * EXERCISE, and which are still unguarded at scenario level.
 *
 * The companion gate (tests/unit/golden-coverage-gate.test.mjs) runs every spec in
 * golden-specs.js, collects the action types that fired, and asserts this file is
 * an exact partition of the action-type universe. Add a feature and its action
 * type appears in neither list, so the gate fails until you either cover it with a
 * golden or waive it here on purpose. That is the whole point: the previous single
 * golden fell from covering most of the engine to covering 31% of it purely by
 * accretion, because nothing ever forced the question.
 *
 * "Universe" = the union, across all goldens, of the action types WIRED into the
 * compiled config (`cfg.reducers[].reducedActionTypes`) and those observed firing.
 * Wired-but-never-fired is exactly the interesting set.
 *
 * ── COVERED means "a golden reaches it end to end" ───────────────────────────
 *
 * It does NOT mean "well tested" — most KNOWN_GAPS entries below have solid
 * isolated reducer tests (see reducer-coverage-manifest.js, which tracks that
 * separately). What a golden adds is the interaction: ordering against other
 * events, the tax settle it chains into, the FX conversion on the way to a
 * metric, and the state it leaves behind for the next 20 years. The NaN this
 * harness found on its first run — EVT-27 writing NaN into
 * auStockAccount.contributionBasis for 24 straight years — had a green isolated
 * reducer test the whole time, because that test seeded the basis fields the real
 * scenario leaves undefined.
 *
 * ── Working the list down ────────────────────────────────────────────────────
 *
 * Move an entry from KNOWN_GAPS to COVERED by adding (or extending) a golden that
 * reaches it, never by deleting the line. Each block below is annotated with what
 * a golden would have to do; they are grouped so that one new scenario typically
 * clears a whole block.
 */

/** Action types at least one golden scenario actually fires. */
export const COVERED = [
  // Design 134 step 4b — us-farm-operator: a business-income row, which chains SE_INCOME_US_TAX
  // (the Schedule F net as ordinary income and the SECA base).
  'BUSINESS_INCOME_APPLY',
  'SE_INCOME_US_TAX',
  // Design 134 step 4e — the row's §199A inputs.
  'QBI_US_TAX',
  // Design 134 step 4f — the Nebraska community-college tax inside the row.
  'STATE_COMMUNITY_COLLEGE_TAX_PAID',
  // MONTHLY equity earnings (design 127): the two wash-sale goldens run MONTHLY since phase 3,
  // because their crash preset is calibrated under it. The batched lot deltas and the
  // month-end index step fire there.
  'HOLDING_TRANSACT_BATCH',
  'MARKET_INDEX_STEP_APPLY',
  'ASSET_APPRECIATE_APPLY',
  'AU_DIVIDEND_FRANKED_NONRESIDENT_APPLY',
  // The cash siblings (design 106 §4a) — both reached by `au-dividend-cash`, which
  // crosses the move and so pays a franked dividend out on each side of it.
  'AU_DIVIDEND_FRANKED_NONRESIDENT_CASH_APPLY',
  'AU_DIVIDEND_FRANKED_NONRESIDENT_TAX',
  'AU_DIVIDEND_FRANKED_RESIDENT_APPLY',
  'AU_DIVIDEND_FRANKED_RESIDENT_CASH_APPLY',
  'AU_DIVIDEND_FRANKED_RESIDENT_TAX',
  // A resident's ex-AU dividend (VGS in au-single-homeowner's brokerage) is unfranked.
  'AU_DIVIDEND_UNFRANKED_RESIDENT_APPLY',
  'AU_DIVIDEND_UNFRANKED_RESIDENT_TAX',
  // The US REINVEST branches, closed by `dividend-drip-per-security` (design 106 §5).
  // Both sat in KNOWN_GAPS for as long as the list has existed, for one reason: every
  // golden took the `dividendReinvest: false` default, so the whole reinvestment half of
  // the US brokerage — the vintage-lot machinery included — was reachable only by unit
  // test. The golden that exercises the per-security election reaches it by construction.
  'STOCK_DIVIDEND_APPLY',
  'BOND_COUPON_APPLY',
  'AU_FIXED_INCOME_EARNINGS_APPLY',
  'AU_FIXED_INCOME_EARNINGS_TAX',
  'AU_HOUSE_SALE_APPLY',
  'AU_HOUSE_SALE_TAX',
  'AU_PERIOD_ADVANCE',
  'AU_SAVINGS_EARNINGS_APPLY',
  'AU_SAVINGS_EARNINGS_TAX',
  'AU_STOCK_EARNINGS_APPLY',
  'AU_TAX_PAYMENT_DEBIT',
  'AU_TAX_SETTLE_APPLY',
  'AU_WAGES_INCOME_APPLY',
  'AU_WAGES_INCOME_TAX',
  // design 93 §5.4 — closed by `tips-ladder-conservation`, which is the first golden to
  // hold an inflation-linked instrument at all.
  'BOND_ACCRETION_APPLY',
  'BOND_COUPON_CASH_APPLY',
  'BOND_COUPON_TAX',
  'BOND_MATURITY_APPLY',      // issue #799 — dated maturity wake (bond-par-conservation, tips-ladder-conservation)
  'DEPENDENT_CARE_PAID',      // design 144 phase 4 — single-parent-care
  // A deemed sale after 1 July 2027 (design 146's goldens start in 2030 with pre-2027 assets).
  'AU_CGT_DEEMED_SALE_LATE',
  'BOND_SLEEVE_COUPON_APPLY',
  'CASH_SLEEVE_INTEREST_APPLY',
  'CHANGE_RESIDENCY_APPLY',
  // Design 145 phase 2 — a mid-year state move (golden 'state-move-mid-year').
  'CHANGE_STATE_RESIDENCY_APPLY',
  // Design 143 phase 2 — CGT event I1 on leaving Australia (golden 'au-departure-i1').
  'AU_CGT_I1',
  'AU_DIV230_DEPARTURE', 'AU_CGT_I1_APPLY',
  'COLLECTIBLE_SALE_APPLY',
  'COLLECTIBLE_SALE_TAX',
  'COMPANY_SALE_APPLY',
  'COMPANY_SALE_TAX',
  'EQUITY_RETURN_STEP_APPLY',
  'EXPENSE_DEBIT',
  'FIXED_INCOME_EARNINGS_APPLY',
  'FIXED_INCOME_EARNINGS_TAX',
  'HOLDING_TRANSACT',
  'INHERIT_APPLY',
  'INTL_TRANSFER_RECORD',
  'IRA_CONTRIBUTION_APPLY',
  'IRA_CONTRIBUTION_TAX',
  'IRA_EARNINGS_APPLY',
  'IRA_RMD_APPLY',
  'IRA_RMD_TAX',
  // Issue #304 — the prior-Dec-31 balance stamp, from the year before RMD age.
  'RMD_BASIS_RECORD',
  'IRA_WITHDRAWAL_CONTRIB_TAX',
  'IRA_WITHDRAWAL_EARNINGS_TAX',
  // Design 95 phase 4 made this reachable: employee FICA drains the taxable
  // brokerage sooner, so the drawdown cascade now reaches the 401(k) inside
  // us-single-homeowner's run. Promoted from KNOWN_GAPS.
  'K401_WITHDRAWAL_TAX',
  'K401_CONTRIBUTION_APPLY',
  'K401_CONTRIBUTION_TAX',
  'K401_EARNINGS_APPLY',
  'K401_TO_IRA_CONVERSION_APPLY',
  'LOAN_PAYMENT_APPLY',
  'NE_INHERITANCE_TAX',
  'RECORD_BALANCE',
  'REPLENISH_SAVINGS',
  'ROTH_CONTRIBUTION_APPLY',
  'ROTH_EARNINGS_APPLY',
  'SS_ENTITLEMENT_APPLY',
  'SS_INCOME_APPLY',
  'SS_INCOME_TAX',
  'STATE_TAX_PAYMENT_DEBIT',
  'STATE_TAX_SETTLE_APPLY',
  'STOCK_DIVIDEND_CASH_APPLY',
  'STOCK_DIVIDEND_TAX',
  'STOCK_EARNINGS_APPLY',
  'STOCK_WITHDRAWAL_TAX',
  'SUPER_CONTRIBUTION_APPLY',
  'SUPER_CONTRIBUTION_TAX',
  // design 95 §9.1 phase 6b — covered by the `au-super-streams` golden, which runs
  // all four AU streams on one earner. `AU_QUALIFYING_EARNINGS_APPLY` is phase 7's
  // s10A(6) accumulator, which the same golden advances every month.
  'AU_QUALIFYING_EARNINGS_APPLY',
  'SUPER_NON_CONCESSIONAL_APPLY',
  'SUPER_PERSONAL_DEDUCTION',
  'SUPER_SACRIFICE_APPLY',
  'SUPER_EARNINGS_APPLY',
  'SUPER_EARNINGS_TAX',
  // design 105 — `wash-sale-harvest` rebalances super in accumulation phase.
  'SUPER_CAPITAL_GAIN',
  // design 119 §6.4 — `au-single-homeowner` holds a preserved MSBS benefit, elects a
  // full pension at 60 (phase 5) and is paid it for the rest of the run.
  'MSBS_FUNDED_EARNINGS_APPLY',
  'MSBS_ELECTION_APPLY',
  'MSBS_PENSION_APPLY',
  // design 94 §8.1o — the `wash-sale-harvest` golden. The §1091 family: the harvester's
  // sell-and-rebuy, and the April filing that resolves the windows the 31-December settle
  // could not see and assesses the balance due. Before it, `washPendingLosses` and
  // `washSaleLedger` appeared in NO fixture, so the whole path — two writing reducers, the
  // resolver and the filing — was guarded by unit tests alone.
  'STOCK_HARVEST_APPLY',
  'US_TAX_FILE_APPLY',
  // The same golden's dated crash, which is what puts a loss in the book to harvest. The
  // shock family came along with it: the regime is added and recomputed, and the level
  // break revalues the holdings.
  'ADD_REGIME_APPLY',
  'RECOMPUTE_REGIMES',
  'REVALUE_ASSET_APPLY',
  // And, from the same golden, the first currency gain any fixture reaches: once the plan
  // draws on the AU savings account, each withdrawal settles a §988 amount on the pool —
  // in this run a run of personal-use DISALLOWED losses under §988(e), then small gains as
  // the rate comes back. Its SIBLINGS remain gaps: an authored `fxBasisRate` is still what
  // FX_STEP / FX_TRANSFER / INTL_TRANSFER need.
  'SECTION_988_GAIN',
  // Design 142 phase 3 (#805): the same goldens hold USD nominal bonds that mature while the
  // household is AU-resident, so Australia's s26BB redemption result fires.
  'AU_TRADITIONAL_SECURITY_REDEMPTION',
  'AU_FOREX_REALISATION',          // design 147: Div 775 on an AU resident's USD cash
  // Design 150 (#844): the pfic-mark-to-market golden's two 31 December marks.
  'PFIC_MTM_INCLUSION',
  'PFIC_MTM_APPLY',
  'SUPER_WITHDRAWAL_EARNINGS_TAX',
  'US_HOUSE_SALE_APPLY',
  'US_HOUSE_SALE_TAX',
  'US_PERIOD_ADVANCE',
  'US_SAVINGS_INTEREST_CREDIT',
  'US_TAX_PAYMENT_DEBIT',
  // Design 141 phase 3: the settle refunds every over-collection, not only instalments.
  // au-single-homeowner settles a negative member liability (a refundable franking offset)
  // from 2047.
  'AU_TAX_REFUND_CREDIT',
  'US_TAX_SETTLE_APPLY',
  // Design 95 phase 5 made this reachable: FICA is now withheld from every US
  // paycheque, so the action fires in every golden with a working earner.
  // Promoted from KNOWN_GAPS, where it sat because nothing ever emitted it.
  'WAGES_WITHHELD_APPLY',
  'WAGES_INCOME_APPLY',
  'WAGES_INCOME_TAX',

  // ── Roth conversion (designs 45, 84) — cleared by `bond-par-conservation` (93 §7)
  'ROTH_CONVERSION_APPLY',
  'ROTH_CONVERSION_TAX',

  // ── Target-allocation rebalancing (design 61) — also cleared by
  // `bond-par-conservation`, which needs a rebalance running across dated bonds because
  // the sell leg is where par was silently left behind (design 93 §2.3).
  'REBALANCE_TO_TARGET_APPLY',
  // design 134 — the farm ledger (`farm-demo`: costs, grain pools, receivables paid later)
  'FARM_LEDGER_POST', 'FARM_GRAIN_MOVE', 'FARM_RECEIVABLE_OPEN',
];

/**
 * Wired into a golden's config but never reached by any golden run.
 *
 * Grouped by the scenario that would clear them. Do not delete a line to make the
 * gate pass — a deletion here is a silent coverage loss, which is the failure mode
 * this file exists to prevent.
 */
export const KNOWN_GAPS = [
  // ── #882 — the §1296(l) step-up. Fires only on the 31 December before a non-citizen
  // household holding a PFIC_MTM fund moves to the US. `pfic-mark-to-market` holds a US
  // citizen, who is a US person all run. A variant with a non-citizen owner starting in
  // Australia and a residency-move row to the US would clear it. Unit-tested in
  // evt-pfic-mtm.test.mjs PFIC-28 to PFIC-34 (PFIC-34 is a full run).
  'PFIC_ARRIVAL_BASIS_APPLY',

  // ── Design 134 step 4f — a state REFUND. Fires only when a refundable credit (Nebraska's
  // community-college credit) exceeds the year's state tax, which no golden household does:
  // us-farm-operator's W-2 wage keeps its Nebraska tax far above the credit. A farm
  // household with little other income would clear it. Unit-tested in
  // state-community-college-credit.test.mjs.
  'STATE_TAX_REFUND_CREDIT',

  // ── #772 — a US REFUND. The cross-border goldens reached it only through FICA-only
  // years, over-withheld by cents, and those years were FICA-only because the US credit
  // for Australian tax wiped out the income tax on US-source income that Australia had
  // already credited. With the Art. 22(4) floor that income tax stays, so no golden
  // over-collects. A US earner who stops work mid-year with withholding above the year's
  // liability would clear it. Unit-tested in evt-fica and us-carryback-averaging.
  'US_TAX_REFUND_CREDIT',

  // ── Harvest skipped for want of a substitute (design 101 §7.1)
  // `wash-sale-two-books` reached it only by accident. The located rebalance used to shuttle a
  // class between its two brokerage books every half-year, and on 31 Dec 2032 that left a
  // losing lot whose only partner was held in the other book. Since the same-role tie went to
  // the current holder, the books stop swapping and no lot is stranded. The skip itself is
  // pinned in behavioral-tax-loss-harvest.test.mjs. A golden clears it with a taxable book
  // holding both securities of one identity group, at a loss, on 31 December.
  'TLH_NO_SUBSTITUTE',

  // ── MSBS reversion (design 119 phase 5)
  // The only golden with an MSBS pension is a single person who outlives the run, so
  // nothing dies holding one. MSP-10 in msbs-pension.test.mjs covers it in isolation.
  // One golden clears it: a couple, the member dying while the pension is paid.
  'MSBS_PENSION_REVERT',

  // ── Loans, mortgages and leveraged property (designs 54, 86)
  // us-single-homeowner cleared LOAN_PAYMENT_APPLY: it holds a mortgaged primary
  // residence and amortises the linked Loan to discharge. What is left is what an
  // OWNER-OCCUPIER never reaches — a rental's income and the two interest-deduction
  // regimes (AU s8-1 unquarantined vs US §163(d) pooled, design 86 G3) — plus the
  // stochastic repair tick, which needs a property carrying a repair model.
  // One golden clears the rest: a plan holding a mortgaged INVESTMENT property.
  'AU_INVESTMENT_INTEREST_DEDUCTION',
  'AU_RENTAL_INCOME_TAX',
  'HOUSE_REPAIR_APPLY',
  'US_INVESTMENT_INTEREST_DEDUCTION',
  'US_RENTAL_INCOME_TAX',

  // ── Retirement contributions, withdrawals and RMDs (design 53)
  // us-single-homeowner cleared the CONTRIBUTION half (401k deferral + match, IRA,
  // Roth) and the IRA RMD, because it runs twenty working years and then to age 85.
  // The WITHDRAWAL half is still open, and for the original reason: no golden
  // decumulates. Both goldens end rich — the reference at \$12M, this one at \$7M — so
  // the drawdown ladder never reaches past cash and taxable brokerage into the
  // wrappers. Needs a golden with a smaller balance sheet spending into them.
  // K401_RMD_* has a second, structural reason: `k401ToIraConversionEnabled` defaults
  // ON, so a 401(k) is rolled into the owner's IRA at retirement and is empty by RMD
  // age. Reaching it means a golden that turns the rollover OFF.
  // au-single-homeowner then cleared the super CONTRIBUTION pair (employer Super
  // Guarantee) and SUPER_WITHDRAWAL_EARNINGS_TAX, since it decumulates its fund after
  // preservation age. SUPER_WITHDRAWAL_CONTRIB_APPLY is still open: that plan's super
  // is nearly all earnings, so the drawdown never reaches the contribution tranche.
  'IRA_ROLLOVER_WITHDRAWAL_APPLY',
  'IRA_ROLLOVER_WITHDRAWAL_TAX',
  'IRA_WITHDRAWAL_CONTRIB_APPLY',
  'IRA_WITHDRAWAL_EARNINGS_APPLY',
  'K401_RMD_APPLY',
  'K401_RMD_TAX',
  'K401_WITHDRAWAL_APPLY',
  'ROTH_ROLLOVER_CONTRIBUTION_APPLY',
  'ROTH_ROLLOVER_WITHDRAWAL_CONTRIB_APPLY',
  'ROTH_ROLLOVER_WITHDRAWAL_CONTRIB_TAX',
  'ROTH_ROLLOVER_WITHDRAWAL_EARNINGS_APPLY',
  'ROTH_ROLLOVER_WITHDRAWAL_EARNINGS_TAX',
  'ROTH_WITHDRAWAL_CONTRIB_APPLY',
  'ROTH_WITHDRAWAL_EARNINGS_APPLY',
  'ROTH_WITHDRAWAL_EARNINGS_TAX',
  'SUPER_WITHDRAWAL_CONTRIB_APPLY',
  'SUPER_WITHDRAWAL_EARNINGS_APPLY',

  // ── Roth conversion and early-withdrawal decant (designs 45, 84)
  // ROTH_CONVERSION_APPLY / _TAX were cleared by `bond-par-conservation` (design 93 §7),
  // which needed a conversion for its own reasons — it is the deposit path that froze par
  // against a doubled market value — and cleared these on the way past. The conversion
  // LADDER those two lines originally imagined (a ramp through the low-income years
  // between retirement and RMD age, priced across the residency change, 84 G1) is still
  // unbuilt; what is covered today is a 24%-bracket window over five years.
  'SCHEDULED_EARLY_WITHDRAWAL_APPLY',

  // ── Death, survivorship and bequest (designs 63, 68)
  // us-single-homeowner cleared INHERIT_APPLY and NE_INHERITANCE_TAX by taking a
  // Nebraska bequest at age 55. What is left is the DECEDENT side — this golden
  // inherits, nobody in it dies. One short golden ending in a death year guards the
  // terminal settle flush, the AU per-person key drop and the survivor SS step.
  // INHERITED_RA_DISTRIBUTION_TAX needs an inherited RETIREMENT account (the SECURE
  // 10-year stream); the bequest here is a property and a taxable brokerage.
  'INHERITED_RA_DISTRIBUTION_TAX',
  'PERSON_DIED_APPLY',
  'SOCIAL_SECURITY_SURVIVOR_APPLY',
  'SUPER_DEATH_BENEFIT_APPLY',
  'SUPER_DEATH_BENEFIT_TAX',

  // ── Foreign-currency basis pools and cross-border transfers (designs 51, 87)
  // §988 needs an authored fxBasisRate to come alive at all; until a golden does that,
  // every AUD account's currency-gain path is untested end to end.
  'FX_STEP_APPLY',
  'FX_TRANSFER_APPLY',
  'INTL_TRANSFER_APPLY',

  // ── Stochastic paths, economic regimes and shocks (designs 67, 74, 75)
  // Off by default, so nothing exercises them. A seeded golden is still deterministic
  // (one RNG, fixed seed) and would guard the shock-revaluation and regime-fan paths.
  // EQUITY_RETURN_STEP_APPLY left this list at design 94 step 5: `two-security-concentration`
  // runs with `equityReturnStochastic` on, which is what the note above asked for. The
  // SHOCK family left it at §8.1o: `wash-sale-harvest` authors a dated crash, because a
  // book that only ever appreciates gives a tax-loss harvester nothing to sell.
  // INFLATION_STEP_APPLY (design 103) is off by default in single runs, and no golden turns
  // it on. Its mechanics are pinned in inflation-path.test.mjs.
  'INFLATION_STEP_APPLY',
  'PROPERTY_RETURN_STEP_APPLY',
  'REMOVE_REGIME_APPLY',
  'YIELD_CURVE_STEP_APPLY',

  // ── Allocation, rebalancing, holdings surgery and bond mechanics (designs 61, 65, 66, 82)
  // The reference golden holds a static mix and never rebalances. A glidepath golden
  // would reach the drift bands, the ladder roll, accretion and the holding ops.
  'ACCOUNT_RETITLE_APPLY',
  'FIXED_INCOME_CONTRIBUTION_APPLY',
  'FIXED_INCOME_WITHDRAWAL_APPLY',
  'HOLDING_RETITLE',
  'HOLDING_REVALUE',
  'HOLDING_SET_BASIS',
  'HOLDING_SPLIT',
  'STOCK_CONTRIBUTION_APPLY',

  // ── Collectibles (design 57)
  // cross-border-disposals sells the gold; nothing revalues one mid-run, which needs an
  // authored COLLECTIBLE_VALUE_CHANGE event rather than a config flag.
  'COLLECTIBLE_VALUE_CHANGE_APPLY',

  // ── Taxable brokerage disposals and AU dividends
  // STOCK_WITHDRAWAL_TAX now fires in us-single-homeowner (its taxable brokerage is
  // drawn down to fund the working-years shortfall) while
  // STOCK_WITHDRAWAL_APPLY still never fires. That is NOT a dead parallel path: no
  // toolset schedules a STOCK_WITHDRAWAL event, because drawdown is demand-driven, so
  // nothing *plans* a stock sale. The handler/reducer pair is reachable by wiring one
  // in the ConfigBuilder (and is the deferred taxable branch of PanicSellReducer). A
  // golden needs an authored STOCK_WITHDRAWAL event, not an engine change.
  // AU_STOCK_WITHDRAWAL_* is absent for a third reason again: no AU-domiciled
  // brokerage account. See design/inconsistencies.md §4.11.
  'AU_DIVIDEND_UNFRANKED_NONRESIDENT_APPLY',
  'AU_DIVIDEND_UNFRANKED_NONRESIDENT_TAX',
  // The cash sibling of the unfranked reinvest branch: every golden that holds an ex-AU
  // lot in an AU brokerage reinvests its dividends.
  'AU_DIVIDEND_UNFRANKED_RESIDENT_CASH_APPLY',
  'AU_SAVINGS_CONTRIBUTION_APPLY',
  'AU_SAVINGS_WITHDRAWAL_APPLY',
  'AU_STOCK_WITHDRAWAL_APPLY',
  'AU_STOCK_WITHDRAWAL_TAX',
  'STOCK_WITHDRAWAL_APPLY',

  // ── Self-employment and bonus income (designs 69, 73, 76)
  // Employment income is covered now: us-single-homeowner and au-single-homeowner both
  // work twenty years with an explicit `workCountry`, which cleared the US and AU wage
  // paths. What is left needs a different EARNER, not a longer run — someone flagged
  // `selfEmployed` (SECA / AU SE income), someone paid a bonus, and a non-resident
  // whose wage is withheld at source.
  'AU_SE_INCOME_TAX',
  'BONUS_APPLY',
  'BONUS_TAX',
  'SE_INCOME_AU_APPLY',
  'SE_INCOME_US_APPLY',

  // ── Insolvency, spending strategy and run termination
  // No golden ever runs out of money, so the whole failure path is unguarded — including
  // the escalation ladder that design 44 and the tax-path work rebuilt. A deliberately
  // under-funded short golden is the cheapest way to cover this block.
  'ACCUMULATE_DEFICIT',
  'OUT_OF_FUNDS',
  'SCENARIO_COMPLETE_CHECK',
  'SET_OUT_OF_FUNDS_DATE',
  'SPENDING_STRATEGY_APPLY',
];

/** Every action type this manifest accounts for. */
export const ALL_MANIFEST_ACTION_TYPES = [...COVERED, ...KNOWN_GAPS];

/*
 * Copyright (c) 2026 Terry Packer.
 *
 * Licensed under the Apache License, Version 2.0 (the "License");
 * you may not use this file except in compliance with the License.
 * You may obtain a copy of the License at
 *
 *     http://www.apache.org/licenses/LICENSE-2.0
 */

import { Reducer, PRIORITY, AccountServiceReducer } from '../../../simulation-framework/reducers.js';
import { HandlerEntry }       from '../../../simulation-framework/handlers.js';
import { RecordBalanceAction } from '../../../simulation-framework/actions.js';
import { findLoanForProperty, findLoansForProperty, propertyLoanPayoffs } from '../loan-classes.js';
import { singleAssetTermFields, auIndexedCostBase, auCpiLevel, auCpiRate, YEAR_MS } from '../../holdings/holding-period.js';
import { deemedSaleHolds, pre2027BaseUnindexed, auDwellingTaxableFractions, isAuNewResidentialDwelling } from '../../tax/au/au-cgt-2027-property.js';
import { AU_DEEMED_SALE_MS } from '../../tax/au/au-cgt-2027-constants.js';
import { resolveDestinationCashKey, resolveSaleDestinationKey, creditSaleProceeds } from '../cash-routing.js';
import { auMainResidenceExemption, unrecaptured1250Gain, toMs } from '../main-residence.js';
import { downsizerContributions } from './downsizer-contribution.js';
import { ownershipFractions } from '../../ownership-utils.js';
import { usBaseMul, usFxAssetContext } from '../../holdings/us-fx-basis.js';

/** Default AU cash pool key when no saleDestinationAccount is provided. */
const defaultAuCashKey = (state) =>
  state.auSavingsAccount != null ? 'auSavingsAccount' : 'checkingAccount';

/**
 * Resolve the destination state key, falling back to the default AU cash pool.
 * Delegates to the shared resolver so a `saleDestinationAccount` persisted as an
 * account *id* rather than a state key still finds its account (design 72 §2).
 */
const resolveDestinationKey = (state, saleDestinationAccount) =>
  resolveSaleDestinationKey(state, saleDestinationAccount, defaultAuCashKey(state));

// ─── Reducer ──────────────────────────────────────────────────────────────────

/**
 * EVT-33: AU house sale — credit destination account with sale proceeds net of
 * mortgage payoff, compute capital gain (unaffected by mortgage), and chain
 * AU_HOUSE_SALE_TAX.
 */
export class AuHouseSaleApplyReducer extends AccountServiceReducer {
  static mutatesInPlace = true;  // writes account records in place (design 136 §6.6)
  static type        = 'AuHouseSaleApplyReducer';
  static description = 'Credits the destination account with net proceeds (salePrice − mortgage), zeroes mortgageBalance, and chains AU_HOUSE_SALE_TAX with the capital gain.';
  static actionType  = 'AU_HOUSE_SALE_APPLY';

  constructor({ accountService, stateRegistry }) {
    super('AU House Sale Apply', PRIORITY.CASH_FLOW);
    this.accountService = accountService;
    this.stateRegistry  = stateRegistry;
    this.reducedActionTypes   = ['AU_HOUSE_SALE_APPLY'];
    this.generatedActionTypes = ['AU_HOUSE_SALE_TAX', 'SUPER_DOWNSIZER_CONTRIBUTION_APPLY', 'INTL_TRANSFER_RECORD'];
  }

  reduce(state, action, date) {
    const { salePrice, costBasis, mortgageBalance, residency, ownershipType, ownerId, owners, stateKey, destinationKey } = action;
    const mortgage    = mortgageBalance ?? 0;
    // Selling costs (agent, legal, advertising) are paid from the proceeds. For CGT they
    // are incidental costs, the second element of the cost base (ITAA97 s110-25(3),
    // s110-35(2) and (5)), so they lift the basis and leave the capital proceeds whole —
    // which is what the downsizer cap is measured from. The US measures the same gain
    // from the amount realized, price less selling expenses (IRS Pub 523).
    const sellingCost = action.sellingCost ?? 0;
    // Design 113 §7.1 — a fixed-rate break fee is paid out of the proceeds with the loan.
    const netProceeds = Math.max(0, salePrice - sellingCost - mortgage - (action.breakCost ?? 0));
    // Div 43 capital-works deductions taken during the hold reduce the CGT cost
    // base, so the gain is larger (design 48 §4.5). accumulatedDepreciation is 0
    // for non-rental properties, so this is a no-op there.
    const propState      = stateKey ? state[stateKey] : null;
    const accumulatedDep = propState?.accumulatedDepreciation ?? 0;
    const depAdjustedBasis = Math.max(0, costBasis - accumulatedDep);
    const adjustedBasis    = depAdjustedBasis + sellingCost;
    const gain        = Math.max(0, salePrice - adjustedBasis);
    // Design 149 phase 4 — the US measures the dwelling from the dollars its AUD cost at the
    // purchase-date rate (§1.988-2(a)(2)(ii)(B)), not the AUD gain converted at the sale's.
    // The cost, improvements and depreciation are re-expressed at today's rate through the
    // dwelling's one `fxBasisRate` (spot ÷ rate, as for a lot), so converting at spot gives
    // proceeds ÷ spot − cost ÷ rate. Selling costs are paid today, at today's rate. `gain`
    // stays the AUD figure, because the AU module's s118-185 min() reads it; the US side
    // reads `usGain`, emitted only when the measure moves it.
    const usMul         = usBaseMul(propState, usFxAssetContext(state, propState));
    const usAdjBasis    = usMul === 1 ? adjustedBasis : depAdjustedBasis * usMul + sellingCost;
    const usGain        = usMul === 1 ? gain : Math.max(0, salePrice - usAdjBasis);

    // Design 83 G7 steps 1–2 + 3b. Three figures leave here instead of one, because
    // the two countries tax three different slices of the same disposal:
    //
    //   · `auTaxableFraction` — s118-185 after the s118-110(3) foreign-resident gate.
    //     AU-side only: the US grants no relief for an Australian main residence beyond
    //     its own §121, so this must NOT reduce the US gain.
    //   · `depreciationGain` — the Div 43 / §168 slice. Australia already handles it
    //     correctly by the basis reduction above (s110-45(2)), and it rides the
    //     exemption and the discount like any other gain. The United States taxes it as
    //     unrecaptured §1250 gain at a 25% ceiling and §121 can never exclude it, so it
    //     has to travel separately.
    //   · `gain` — the whole thing, which is what the US starts from.
    //
    // `saleMs` is the date of the CGT event, and it has to be the DISPOSAL date, not
    // the start of the tax period the disposal falls in. Both s118-185 and §121(b)(5)
    // are day counts that end at the sale, and §121(a)'s two-of-five test is a cliff
    // measured back from it — so a `saleMs` that lands on 1 July truncates the owner's
    // occupancy by up to a full year, and can deny relief outright. It did: a dwelling
    // occupied from 1 July 2031 and sold 15 January 2032 produced a zero-length
    // main-residence window and `auExemptionReason: 'never-a-main-residence'`, because
    // the truncated sale date was byte-identical to `mainResidenceFrom`.
    //
    // The simulation passes the event date as the reducer's third argument; the period
    // start is kept only as a fallback for a replayed action dispatched without one.
    const saleMs = toMs(date) ?? state.currentPeriods?.AU?.startMs ?? state.currentPeriods?.US?.startMs ?? null;
    const auExemption = auMainResidenceExemption(propState, {
      acquisitionMs:   toMs(propState?.acquisitionDate),
      saleMs,
      residencyAtSale: residency,
    });
    // ITAA97 s292-102 — the downsizer super contribution. Emitted from the sale rather
    // than scheduled separately because every one of its gates is a fact about THIS
    // disposal: the exemption fraction just computed, the ownership period, the sale
    // proceeds, and who owned it. The 90-day window the statute allows is collapsed to
    // the sale date, which is the right simplification here — nothing in the model can
    // use the float, and modelling it would only add a lag with no decision attached.
    const owners_ = ownershipFractions({ ownershipType, ownerId, owners }, state.people ?? {})
      .map(({ personKey, fraction }) => ({
        personKey, fraction,
        birthDate: state.people?.[personKey]?.birthDate ?? null,
      }));
    const downsizer = downsizerContributions({
      prop: propState, proceeds: salePrice, exemptFraction: auExemption.exemptFraction,
      acquisitionMs: toMs(propState?.acquisitionDate), saleMs, owners: owners_,
    });
    const downsizerActions = downsizer.contributions.map(c => ({
      type: 'SUPER_DOWNSIZER_CONTRIBUTION_APPLY',
      personKey: c.personKey, amount: c.amount, reason: downsizer.reason,
    }));

    // Design 90 §9 step 2 — the signed, §1222-charactered split. Same §165(c) gate as
    // the US dwelling: a loss on a personal residence is not deductible, and a
    // depreciation history is the tell that the property was held to produce income.
    // The AU side has no equivalent bar — s102-10 lets a capital loss offset capital
    // gains whatever the asset — but the main-residence EXEMPTION does the analogous
    // job, and a wholly-exempt dwelling's loss is disregarded with its gain.
    const deductibleLoss = propState?.isPrimaryResidence !== true || accumulatedDep > 0;

    // Design 132 §7.3 — the 1 July 2027 deemed sale (s112-155), when it still holds at
    // this realisation event. The AU side splits in two: the gain to 30 June 2027 is a
    // deferred gain (s112-160) on the pre-2027 base, taking the taxable fraction of the
    // pre-2027 days; the gain after it is measured from the market value at the date,
    // indexed from the July 2027 level, and takes the post-2027 days. Improvements and
    // depreciation after the date move the new base, those before it the old one. The US
    // side below is unchanged: the deemed sale is an Australian fiction.
    const deemed = deemedSaleHolds(state, propState);
    const acqMs  = toMs(propState?.acquisitionDate);
    let auBasisRaw = propState?.costBaseByCountry?.AU ?? depAdjustedBasis;
    let auTaxableFraction = auExemption.taxableFraction;
    let deferredFields = {};
    if (deemed) {
      const laterImprovements  = (propState?.capitalizedImprovements ?? 0) - (deemed.capitalizedImprovements ?? 0);
      const laterDepreciation  = accumulatedDep - (deemed.accumulatedDepreciation ?? 0);
      const preBase  = propState?.costBaseByCountry?.AU
                    ?? Math.max(0, costBasis - laterImprovements - (deemed.accumulatedDepreciation ?? 0));
      auBasisRaw     = Math.max(0, deemed.value + laterImprovements - laterDepreciation);
      const split    = auDwellingTaxableFractions(propState, { acquisitionMs: acqMs, saleMs });
      auTaxableFraction = split.post;
      // Signed: s118-185 scales a loss as it scales a gain. The 12-month test runs from
      // the ORIGINAL acquisition (s112-160(3)(c)); an undated dwelling counts as long held.
      const deferred = +((deemed.value - preBase) * split.pre).toFixed(2);
      const held12   = acqMs == null || saleMs == null || saleMs - acqMs >= YEAR_MS;
      deferredFields = { auDeferredGain: deferred, auDeferredDiscountableGain: deferred > 0 && held12 ? deferred : 0 };
    }
    const deemedReason = propState?.auDeemedSale2027 == null ? null
      : deemed ? 'applied'
      : (propState.auDeemedSale2027.reason ?? 'residency-broken-at-sale');

    const { usShortTermGain, usLongTermGain, auShortTermGain, auLongTermGain } =
      singleAssetTermFields({
        proceeds: salePrice, usBasis: usAdjBasis,
        auBasis: auBasisRaw + sellingCost,
        acquisitionMs:   toMs(propState?.acquisitionDate),
        auAcquisitionMs: propState?.acquisitionDateByCountry?.AU ?? toMs(propState?.acquisitionDate),
        saleMs, deductibleLoss,
      });

    // Design 57 §6.3 — the reform's cost-base indexation, for real property.
    //
    // The FY2027 regime is a trade: the Division 115 50% discount goes away and a 30%
    // minimum-tax floor arrives, and cost-base indexation is what pays for both. Every
    // other AU CGT asset in the model already gets the indexed half — brokerage lots via
    // `consumeHoldingsFifo`, bullion and company equity from their stamped step-up level
    // — but property was left booking its RAW gain, so a dwelling took the penalty and
    // none of the relief. Design 57 §10 described that as "property indexation deferred
    // to §6.4", meaning the Phase-4 deemed-reset work would deliver it; Part 2 Item B
    // then deleted the deemed reset outright and property was never revisited.
    //
    // `auIndexedGain` is the indexed analogue of `AuTaxModule2026.auAssessableHouseGain`
    // — same min-against-the-US-gain, same s118-185 fraction — because that is exactly
    // what `AuTaxRates2027._cgtRelief` assesses. Emitting the pre-exemption figure here
    // would re-open the phantom-assessable-income defect noted in `au-tax-module-2027.js`.
    // Selling costs are incurred at the sale, so they join the cost base after it is
    // indexed rather than being indexed from the acquisition.
    //
    // Design 132 §7.4: a dwelling the deemed sale examined and does not reach has no
    // indexation factor for its pre-2027 expenditure (s960-275(1B)), so it is not indexed.
    // #789 — a new residential dwelling sold from 1 July 2027 is never indexed: s114-25(2)(a)
    // keeps (1A) off an asset s115-102 applies to, which takes the 50% discount instead.
    const newDwelling = isAuNewResidentialDwelling(propState) && saleMs != null && saleMs >= AU_DEEMED_SALE_MS;
    const indexedAuBasis = newDwelling || pre2027BaseUnindexed(state, propState, saleMs)
      ? sellingCost + auBasisRaw
      : sellingCost + auIndexedCostBase({
      auBasis:               auBasisRaw,
      acquisitionPriceLevel: deemed ? deemed.priceLevel : (propState?.acquisitionPriceLevel ?? null),
      currentPriceLevel:     auCpiLevel(state),
      auAcquisitionMs:       propState?.acquisitionDateByCountry?.AU ?? toMs(propState?.acquisitionDate),
      saleMs,
      cpiRate:               auCpiRate(state),
    });
    const auSignedGain = auShortTermGain + auLongTermGain;
    // ITAA97 s960-275: indexation can neither create nor increase a capital loss, so a
    // disposal already under water keeps its un-indexed figure untouched.
    const auSignedIndexedGain = auSignedGain <= 0
      ? auSignedGain
      : Math.max(0, +(salePrice - indexedAuBasis).toFixed(2));
    const auIndexedGain = +(Math.min(gain, auSignedIndexedGain) * auTaxableFraction).toFixed(2);

    const destKey     = resolveDestinationCashKey(this.stateRegistry, 'AU', state, destinationKey);
    // The proceeds are AUD; the destination need not be. An AU property may name a US
    // brokerage account as its sale destination, and crediting the raw number there was
    // a 1.55x windfall — see `creditSaleProceeds`.
    const { transfer: fxLeg } = creditSaleProceeds(
      this.accountService, state, destKey, netProceeds,
      propState?.currency?.code ?? 'AUD', stateKey, date);
    const updates = {};
    if (stateKey && state[stateKey]) {
      updates[stateKey] = { ...state[stateKey], mortgageBalance: 0, value: 0 };
    }
    // Design 54 P2: the debt lives on the linked Loan — the sale pays it off, so
    // close the loan (balance 0) alongside zeroing the property value.
    // Every loan on the property (design 113 §8): the handler names them when there is
    // more than one; a replayed legacy action falls back to the single-loan lookup.
    const loans = action.loanKeys
      ? action.loanKeys.map(k => state[k]).filter(Boolean)
      : [stateKey ? findLoanForProperty(state, stateKey) : null].filter(Boolean);
    for (const loan of loans) {
      updates[loan.stateKey] = { ...loan, balance: 0 };
    }
    const description = stateKey && state[stateKey]?.name
      ? state[stateKey].name
      : (stateKey ?? 'AU Real Property');
    return this.newState(
      state,
      updates,
      [...downsizerActions,
       ...(fxLeg ? [fxLeg] : []),
       { type: 'AU_HOUSE_SALE_TAX', gain, residency, ownershipType, ownerId, owners,
         usShortTermGain, usLongTermGain, auShortTermGain, auLongTermGain,
         // The FY2027 reform's assessable (indexed, post-s118-185) AU gain. FY≤2026
         // modules ignore it and keep discounting `gain`.
         auIndexedGain,
         proceeds: salePrice, costBasis: adjustedBasis, description,
         ...(sellingCost > 0 ? { sellingCost } : {}),
         // G7: the AU-assessable slice after s118-185, and the §1250 slice the US
         // taxes at its own rate. Both default to the pre-G7 answer — taxableFraction
         // 1 and a 0 depreciation slice — for any property that states no history.
         auTaxableFraction,
         auExemptionReason: auExemption.reason,
         // Design 132 §7: present only for a dwelling held across 1 July 2027, so
         // every other sale's payload is unchanged.
         ...(deemedReason != null ? { auDeemedSaleReason: deemedReason } : {}),
         ...deferredFields,
         // #789 — s115-102 decides the AU module's treatment; present only when set.
         ...(newDwelling ? { auNewResidentialDwelling: true } : {}),
         depreciationGain:  unrecaptured1250Gain(gain, accumulatedDep),
         // Design 149 phase 4 — the US figures at the purchase-date rate, when they differ.
         ...(usMul === 1 ? {} : {
           usGain:             +usGain.toFixed(2),
           usCostBasis:        +usAdjBasis.toFixed(2),
           usDepreciationGain: unrecaptured1250Gain(usGain, accumulatedDep * usMul),
         }),
         acquisitionMs:     toMs(propState?.acquisitionDate),
         saleMs,
         mainResidenceFrom:  propState?.mainResidenceFrom  ?? null,
         mainResidenceUntil: propState?.mainResidenceUntil ?? null,
         isPrimaryResidence: propState?.isPrimaryResidence ?? false }]
    );
  }
}

// ─── Handler ─────────────────────────────────────────────────────────────────

export class AuHouseSaleHandler extends HandlerEntry {
  static type        = 'AuHouseSaleHandler';
  static description = 'Dispatches AU_HOUSE_SALE_APPLY with sale price, cost basis, current mortgage balance, and resolved destination account.';
  static eventType   = 'AU_HOUSE_SALE';

  constructor() {
    super(null, 'AU House Sale');
    this.generatedActionTypes = ['AU_HOUSE_SALE_APPLY', 'RECORD_BALANCE'];
  }

  call({ data, state, date }) {
    const propState       = data.stateKey ? state[data.stateKey] : null;
    // Design 54 P2: the payoff amount is the linked loans' balance, not the retired
    // property scalar (now always 0). Every loan secured on the property is discharged —
    // a split has two (design 113 §8) — and each inside a fixed window may cost a break
    // fee (§7.1), which comes out of the proceeds with the balance.
    const loans           = data.stateKey ? findLoansForProperty(state, data.stateKey) : [];
    const mortgageBalance = loans.length
      ? loans.reduce((s, l) => s + (l.balance ?? 0), 0)
      : (propState?.mortgageBalance ?? 0);
    const payoffs         = data.stateKey ? propertyLoanPayoffs(state, data.stateKey, date) : [];
    const breakCost       = +payoffs.reduce((s, p) => s + p.breakCost, 0).toFixed(2);
    // Stated only when they add something, so a single-loan sale's action is unchanged.
    const loanTerms       = {
      ...(loans.length > 1 ? { loanKeys: loans.map(l => l.stateKey) } : {}),
      ...(breakCost > 0 ? { breakCost, loanPayoffs: payoffs.filter(p => p.breakCost > 0) } : {}),
    };
    const destinationKey  = resolveDestinationKey(state, data.saleDestinationAccount);
    const salePrice       = data.salePrice ?? propState?.value ?? 0;
    const sellingCost     = data.sellingCostRate > 0 ? +(salePrice * data.sellingCostRate).toFixed(2) : 0;
    const actions = [
      {
        type:            'AU_HOUSE_SALE_APPLY',
        salePrice,
        // Stated only when set, so a sale without selling costs keeps its action.
        ...(sellingCost > 0 ? { sellingCost } : {}),
        // Capitalized repairs accrued during the sim (design 75 §8 Q6); 0 by default ⇒ inert.
        costBasis:       data.costBasis + (propState?.capitalizedImprovements ?? 0),
        mortgageBalance,
        ...loanTerms,
        residency:       state.people?.[Object.keys(state.people ?? {})[0]]?.residency ?? null,
        ownershipType:   data.ownershipType,
        ownerId:         data.ownerId,
        owners:          data.owners,
        stateKey:        data.stateKey ?? null,
        destinationKey,
      },
      new RecordBalanceAction(`${destinationKey}.balance`, destinationKey),
    ];
    // Design 54 P2: the sale pays off the linked loan (balance → 0). The loan's
    // metric series is otherwise only recorded by LOAN_PAYMENT, which skips a
    // zero-balance loan, so its chart would freeze at the pre-sale balance.
    // Snapshot the loan here (after AU_HOUSE_SALE_APPLY zeroes it) so the payoff
    // shows on the chart.
    for (const loan of loans) actions.push(new RecordBalanceAction(`${loan.stateKey}.balance`, loan.stateKey));
    return actions;
  }
}

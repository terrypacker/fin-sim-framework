/*
 * Copyright (c) 2026 Terry Packer.
 *
 * Licensed under the Apache License, Version 2.0 (the "License");
 * you may not use this file except in compliance with the License.
 * You may obtain a copy of the License at
 *
 *     http://www.apache.org/licenses/LICENSE-2.0
 */

import { AuTaxModule2026 } from './au-tax-module-2026.js';
import { accumulateByOwnership, resolveAttributionAsset, resolveAttributionFractions } from '../../ownership-utils.js';
import { toAUD, isAuDomiciledDisposal } from '../tax-fx.js';
import { signedAuCapitalGain, auRealCapitalGain } from '../capital-gain-character.js';
import { isPersonalPropertyGainForeignSource } from '../us/us-tax-module-2026.js';
import { toMs } from '../../account-rules/main-residence.js';
import { auResidencyTest, residencySpells } from './au-residency-tests.js';
import { AU_DEEMED_SALE_MS } from './au-cgt-2027-constants.js';
import { YEAR_MS } from '../../holdings/holding-period.js';
import { AU_CGT_I1, bookAuCgtI1, withI1Ledger } from './au-cgt-event-i1.js';
import { ownershipFractions } from '../../ownership-utils.js';

/**
 * AuTaxModule2027 — AU tax classification for FY starting July 2027.
 *
 * Identical to AuTaxModule2026 except that resident capital-gains events also
 * record the *real (post-indexation) gain* into a new bucket,
 * auRealCapitalGainsYTD (per-person: auPersonRealCapitalGainsYTD), which the
 * FY2027 rates module (AuTaxRates2027) taxes with no 50% discount and a 30%
 * minimum-tax floor (design 57 §6.3/§6.5).
 *
 * The parent's buckets are left intact — auCapitalGainsYTD keeps holding the
 * *gross* gain (used for gross-income / effective-rate display), while the new
 * bucket carries the indexed gain that is actually assessed. US capital gains
 * and FTC classification are unchanged (US does not index).
 *
 *   Stock: uses action.auIndexedGain (design 57 §6.3, computed per-lot in the AU
 *          brokerage sale reducer). A lot with no acquisition price level and no
 *          purchase date cannot be indexed, and auIndexedGain === auGain.
 *   House: also uses action.auIndexedGain — the indexed, post-s118-185 assessable
 *          gain, computed in the AU/US real-property sale reducers (design 57
 *          §6.3). Property used to book its RAW gain here, taking the reform's
 *          discount removal and 30% floor without the cost-base indexation that is
 *          supposed to pay for them; see the AU_HOUSE_SALE_TAX reducer below.
 *
 * Cross-border (US-source) resident capital gains matter just as much: an AU
 * resident's US-brokerage sales, company-equity sales, and gold/collectible sales
 * are assessed by AU on the worldwide basis (relieved by FITO). Those flow through
 * the *US* module's action types (STOCK_WITHDRAWAL_TAX / COMPANY_SALE_TAX /
 * COLLECTIBLE_SALE_TAX), which stamp the gross auCapitalGainsYTD but know nothing
 * of the reform's real bucket. We register ADDITIVE AU reducers for those same
 * action types — DynamicTaxReducer registers one reducer per (country, action-type),
 * so the US and AU reducers both run — recording the AUD real (indexed) gain into
 * auRealCapitalGainsYTD in lockstep. Without this, the real bucket stays a present
 * zero and AuTaxRates2027 would grant a spurious 100% CGT relief (design 57 Bug 2).
 * These gains are US-source and land in the shared bucket (no per-person split),
 * mirroring the US module's shared auCapitalGainsYTD stamping.
 */
export class AuTaxModule2027 extends AuTaxModule2026 {
  get year() { return 2027; }

  getReducerFns() {
    const fns = super.getReducerFns();

    const baseStock = fns.get('AU_STOCK_WITHDRAWAL_TAX');
    fns.set('AU_STOCK_WITHDRAWAL_TAX', (state, action) => {
      const next = baseStock(state, action);
      if (action.residency !== 'AU') return next;   // real bucket for residents only
      const realGain = this._realGain(action, action.auGain ?? action.gain ?? 0);
      // Design 76 Gap C: resolve the same account the parent's gross-bucket path
      // resolved, so the real bucket slices identically (see _recordRealGain).
      return this._bookCaseADiscount(
        this._recordRealGain(next, state, realGain, resolveAttributionAsset(state, action, 'auStockAccount')),
        state, action, 'auStockAccount', action.currency ?? 'AUD');
    });

    // Design 143 phase 2 — CGT event I1: the real (indexed) bucket beside the nominal one,
    // attributed to the person. Not US-source: the US recognises nothing on I1, so it has no
    // place in the FITO removal set.
    // Ledgered around the whole booking (phase 2c), so the real bucket is in it too; the
    // unwrapped base is used to keep the ledger from counting the nominal buckets twice.
    fns.set(AU_CGT_I1, withI1Ledger((state, action) => {
      const next = bookAuCgtI1(state, action);
      if (action.residency !== 'AU') return next;
      const realGainAud = toAUD(this._realGain(action, action.auGain ?? 0), action.currency ?? 'USD', state);
      return this._bookCaseADiscount(this._recordUsSourceReal(next, action, null, realGainAud, { usSource: false }),
        state, action, null, action.currency ?? 'USD');
    }));

    const baseHouse = fns.get('AU_HOUSE_SALE_TAX');
    fns.set('AU_HOUSE_SALE_TAX', (state, action) => {
      const next = baseHouse(state, action);
      if (action.residency !== 'AU') return next;
      // This bucket is what `AuTaxRates2027._cgtRelief` actually taxes, so it must take
      // the ASSESSABLE gain. Booking the raw `action.gain` here discarded the s118-185
      // main-residence exemption the parent reducer had just computed: the return printed
      // the exemption on its "Capital Gains" line and taxed 100% of the gain on the next.
      // Measured on a dwelling with an 11.77% exemption, that was A$116,508 of phantom
      // assessable income — ~A$54,759 of tax. The exemption was zero on every scenario in
      // the suite (the sale-date day-count bug was forcing `auTaxableFraction` to 1),
      // which is why nothing caught it.
      //
      // `auIndexedGain` is now that same assessable figure measured from the CPI-indexed
      // cost base (design 57 §6.3). It was absent for years — §10 said "property
      // indexation deferred to §6.4", meaning the Phase-4 deemed-reset work would deliver
      // it, and Part 2 Item B then deleted the deemed reset without revisiting property.
      // The fallback stays for a replayed action emitted before the field existed.
      const realGain = auRealCapitalGain(
        AuTaxModule2026.auAssessableHouseGain(action), action.auIndexedGain);
      const asset = { ownershipType: action.ownershipType, ownerId: action.ownerId, owners: action.owners };
      return this._bookPost2027Discount(this._bookNewDwelling(
        this._recordRealGain(next, state, realGain, asset), state, action, asset), state, action, asset);
    });

    // ── Cross-border (US-source) resident capital gains ──────────────────────
    // Besides the worldwide real bucket these feed usSourceRealCapGainsAudYTD — the
    // FY2027 FITO "without" pass reduces the real bucket by this to size the CG slice
    // of the FITO limit (design 57 Part 2, Item D). AU-native AU_STOCK/AU_HOUSE above
    // are AU-source ⇒ excluded.
    //
    // The slice is gated EXACTLY as its nominal sibling `usSourceCapGainsAudYTD` is in
    // the US module, or the "without" pass strips one bucket and not the other. A gain on
    // personal property (stock, company equity, a collectible) is US-source only when
    // §865(g)(2) re-sources it (`isPersonalPropertyGainForeignSource` false), and never
    // for an AU-domiciled asset (Art. 22(2)). Item D called all three "US-source"
    // unconditionally; the nominal side never was. The US house is real property and
    // stays US-source on both sides.
    //
    // US brokerage stock: indexed AU gain (deemed acquisition = residency date,
    // design 57 §6.3), stepped-up auGain, else the US gain — converted to AUD.
    fns.set('STOCK_WITHDRAWAL_TAX', (state, action) => {
      if (action.residency !== 'AU') return state;
      const realGainNative = this._realGain(action, action.auGain ?? action.gain ?? 0);
      // The drawn account's own currency. The service drawdown path emits this same
      // action type for an AU-DOMICILED brokerage, whose figures are already AUD;
      // converting those as USD overstated the gain by the exchange rate. `?? 'USD'`
      // leaves every US-domiciled disposal exactly as it was.
      const realGainAud = toAUD(realGainNative, action.currency ?? 'USD', state);
      return this._bookCaseADiscount(this._recordUsSourceReal(state, action, 'usStockAccount', realGainAud,
        { usSource: !(isPersonalPropertyGainForeignSource(state) || isAuDomiciledDisposal(state, action)) }),
        state, action, 'usStockAccount', action.currency ?? 'USD');
    });

    // Company equity: AU-assessable from the s855-45 stepped-up basis and indexed
    // from the move-date price level (design 72 §3), matching the equity/gold path.
    // Supersedes design 57 §6.4's "company → full gain", which pre-dated company
    // equity receiving a residency step-up at all. Falls back to the full US gain
    // when no step-up was stamped (pre-move sale, or no move in the scenario).
    fns.set('COMPANY_SALE_TAX', (state, action) => {
      if (action.residency !== 'AU') return state;
      // #875 — in the stake's own currency (AUD for an AU stake), as COLLECTIBLE_SALE_TAX.
      const ccy = action.currency ?? 'USD';
      const realGainNative = this._realGain(action, action.auGain ?? action.gain ?? 0);
      const realGainAud = toAUD(realGainNative, ccy, state);
      return this._bookCaseADiscount(this._recordUsSourceReal(state, action, null, realGainAud,
        { usSource: !(isPersonalPropertyGainForeignSource(state) || isAuDomiciledDisposal(state, action)) }),
        state, action, null, ccy);
    });

    // US house (foreign real property, design 62 §5): AU-assessable for a resident
    // from the stepped-up basis net of the main-residence exemption, and — like every
    // other AU CGT asset under the reform — indexed from the deemed-acquisition price
    // level stamped at the move (design 57 §6.3). Matches AU_HOUSE_SALE_TAX.
    fns.set('US_HOUSE_SALE_TAX', (state, action) => {
      if (action.residency !== 'AU') return state;
      const realGainAud = toAUD(this._realGain(action, action.auGain ?? 0), 'USD', state);
      return this._recordUsSourceReal(state, action, null, realGainAud);
    });

    // Collectibles: bullion (isGold) is an ordinary AU CGT asset → indexed like
    // equity; true collectibles are NOT indexed under the reform (design 57 Part 2, Q3).
    fns.set('COLLECTIBLE_SALE_TAX', (state, action) => {
      if (action.residency !== 'AU') return state;
      // A true collectible is not indexed under the reform (Part 2, Q3), so its real
      // amount is simply its nominal one — but it still has to travel through the same
      // s960-275 / slice rules, or a collectible LOSS reaches the two buckets differently.
      const auGainNative = action.auGain ?? action.gain ?? 0;
      const realGainNative = this._realGain(action, auGainNative, action.isGold === true);
      // In the collectible's OWN currency: a US-domiciled one states USD, an
      // AU-domiciled one AUD. Converting an AUD figure as though it were USD is how
      // an Australian's classic car would be assessed at the exchange rate times its
      // real gain. `?? 'USD'` keeps every pre-existing (US) disposal unchanged.
      const realGainAud = toAUD(realGainNative, action.currency ?? 'USD', state);
      // An AU-held gold sleeve or collectible is AU-source: real bucket only, as the
      // AU-native AU_STOCK path books it (Art. 22(2); see isAuDomiciledDisposal).
      return this._bookCaseADiscount(this._recordUsSourceReal(state, action, null, realGainAud,
        { usSource: !(isPersonalPropertyGainForeignSource(state) || isAuDomiciledDisposal(state, action)) }),
        state, action, null, action.currency ?? 'USD');
    });

    return fns;
  }

  /**
   * The signed amount this disposal contributes to `auRealCapitalGainsYTD`.
   *
   * The FY2027 real bucket and the nominal `auCapitalGainsYTD` are booked by two
   * different modules from the same action (§6.5), and they are only meaningful as a
   * pair: `_cgtRelief` assesses the real one and prints `nominal − real` as the
   * indexation relief. So the real amount is derived FROM the nominal amount its
   * sibling booked — `signedAuCapitalGain` returns exactly what
   * `characterizeAuCapitalGain`'s caller added — rather than recomputed from the
   * payload a second time. Recomputing is what let them come apart (au-house-sale F5),
   * and `auRealCapitalGain` then applies the two rules that keep them a partition:
   * s960-275 for a loss, and real ≤ nominal for a gain.
   *
   * `AU_HOUSE_SALE_TAX` is the exception that calls `auRealCapitalGain` directly: its
   * nominal side is the s118-185 exemption-applied `auAssessableHouseGain`, not the
   * character split, so it supplies its own nominal.
   *
   * @param {object} action
   * @param {number} auGain    the AU-measured gain, in the action's currency
   * @param {boolean} indexable  false for a true collectible (Part 2, Q3), which the
   *   reform does not index — its real amount is its nominal one
   */
  _realGain(action, auGain, indexable = true) {
    const nominal = signedAuCapitalGain(action, auGain);
    return auRealCapitalGain(nominal, indexable ? action.auIndexedGain : nominal);
  }

  /**
   * Book a US-source real (post-indexation) capital gain for an AU resident, into
   * BOTH the real bucket and its US-source slice, attributed per person.
   *
   * Design 76: these two must be attributed identically, and identically to the
   * gross bucket the parent US module already booked — the FY2027 FITO "without
   * US-source" pass subtracts `usSourceRealCapGainsAudYTD` from `auRealCapitalGainsYTD`
   * to size the CG slice of the limit (design 57 Part 2, Item D). A person holding
   * 100% of the gain but half the US-source slice gets a limit computed off a base
   * they do not have — the same defect measured at +32.8% on the ordinary buckets.
   *
   * These four action types are US-source, so they previously wrote the household
   * scalars unconditionally ("no per-person split", the original comment said). That
   * was left behind by the main Gap B migration and surfaced by design 76 P5's
   * unattributed-residue warning on a real scenario, not by the test suite — the
   * default scenarios have no FY2027+ US-source realisation.
   *
   * @param {object} state         state before this action
   * @param {object} action        the tax action (carries stateKey / owner fields)
   * @param {string|null} canonicalKey  fallback account key for the account-derived case
   * @param {number} realGainAud   the real gain, AUD
   * @param {{usSource?: boolean}} [opts]  `usSource: false` books the real bucket only —
   *   an AU-domiciled disposal arriving on one of these cross-border action types
   *   (an AU brokerage drawn by the service path, an AU-held gold sleeve) is AU-source
   *
   * A loss is also booked gross, with its US-source slice, so the FITO "without" pass
   * can strip it from the gross bucket too (see `_recordRealGain`).
   */
  _recordUsSourceReal(state, action, canonicalKey, realGainAud, { usSource = true } = {}) {
    const fractions = resolveAttributionFractions(state, action, canonicalKey);
    const loss = Math.max(0, -realGainAud);
    if (fractions == null) {
      return {
        ...state,
        auRealCapitalGainsYTD:      (state.auRealCapitalGainsYTD      ?? 0) + realGainAud,
        ...(usSource
          ? { usSourceRealCapGainsAudYTD: (state.usSourceRealCapGainsAudYTD ?? 0) + realGainAud }
          : {}),
        ...(loss > 0 ? {
          auGrossCapitalLossesYTD: (state.auGrossCapitalLossesYTD ?? 0) + loss,
          ...(usSource ? { usSourceGrossCapLossesAudYTD: (state.usSourceGrossCapLossesAudYTD ?? 0) + loss } : {}),
        } : {}),
      };
    }
    const spread = (map, amount = realGainAud) => {
      const out = { ...(map ?? {}) };
      for (const { personKey, fraction } of fractions) {
        out[personKey] = (out[personKey] ?? 0) + amount * fraction;
      }
      return out;
    };
    return {
      ...state,
      auPersonRealCapitalGainsYTD:        spread(state.auPersonRealCapitalGainsYTD),
      ...(usSource
        ? { auPersonUsSourceRealCapGainsAudYTD: spread(state.auPersonUsSourceRealCapGainsAudYTD) }
        : {}),
      ...(loss > 0 ? {
        auPersonGrossCapitalLossesYTD: spread(state.auPersonGrossCapitalLossesYTD, loss),
        ...(usSource
          ? { auPersonUsSourceGrossCapLossesAudYTD: spread(state.auPersonUsSourceGrossCapLossesAudYTD, loss) }
          : {}),
      } : {}),
    };
  }

  /**
   * Design 132 §7.5, Case A — a discount gain from an event after 1 July 2027.
   *
   * A dwelling the deemed sale examined and does not reach (s112-155(1)(d)) is not
   * indexed for its pre-2027 cost (s960-275(1B)). For an owner who was a foreign resident
   * at some time after the later of 1 July 2027 and the acquisition, s114-25 denies the
   * indexation altogether, so s115-20 is met and the gain is a discount capital gain at
   * the s115-115 percentage (s115-100(c), which has no date limit). An owner whose
   * foreign period ended before the date takes Case B: 0% (design 132 §7.1).
   *
   * Booked per person into buckets created on first use, so every other plan's state is
   * unchanged. `AuTaxRates2027` takes the allowance off the real gain.
   */
  _bookPost2027Discount(next, state, action, asset) {
    const reason = action.auDeemedSaleReason;
    if (reason == null || reason === 'applied' || state.people == null) return next;
    if (!((action.saleMs ?? 0) >= AU_DEEMED_SALE_MS)) return next;
    const gain = AuTaxModule2026.auAssessableHouseGain(action);
    if (!(gain > 0)) return next;
    let baseMap = next.auPersonPost2027DiscountBaseYTD, allowMap = next.auPersonPost2027DiscountAllowanceYTD;
    for (const { personKey, fraction } of ownershipFractions(asset, state.people)) {
      const person = state.people[personKey];
      if (person?.residency !== 'AU' || !(fraction > 0)) continue;
      // Design 143 phase 5 — read from the owner's residency spells, so a departure and a
      // return count, and the percentage counts every resident day, not only the last stay.
      const test = auResidencyTest(residencySpells(person), toMs(action.acquisitionMs), action.saleMs);
      if (!test?.caseA) continue;
      const share = gain * fraction;
      const pct   = test.fraction;
      baseMap  = { ...(baseMap  ?? {}), [personKey]: (baseMap?.[personKey]  ?? 0) + share };
      allowMap = { ...(allowMap ?? {}), [personKey]: (allowMap?.[personKey] ?? 0) + share * pct };
    }
    if (baseMap === next.auPersonPost2027DiscountBaseYTD) return next;
    return { ...next, auPersonPost2027DiscountBaseYTD: baseMap, auPersonPost2027DiscountAllowanceYTD: allowMap };
  }

  /**
   * #789 — s115-102: an individual's discount capital gain on a new residential dwelling
   * from an event on or after 1 July 2027 keeps the 50% discount (s115-100(a)), is not
   * indexed (s114-25(2)(a), the emitter's `auIndexedGain`), and is not a minimum tax
   * capital gain (s119-5(2)(b)). Only for an owner s115-105 does not reach
   * (s115-102(1)(b)); an owner it does reach takes Case A or B instead. A discount gain
   * needs 12 months from the acquisition (s115-25). It books into the Case A buckets at
   * 50%, plus `auPersonPost2027NewDwellingYTD`, which the rates take out of the minimum
   * tax's base. The s115-102(5) choice to index instead is not modelled.
   */
  _bookNewDwelling(next, state, action, asset) {
    if (action.auNewResidentialDwelling !== true || state.people == null) return next;
    if (!((action.saleMs ?? 0) >= AU_DEEMED_SALE_MS)) return next;
    const gain = AuTaxModule2026.auAssessableHouseGain(action);
    if (!(gain > 0)) return next;
    const acq = toMs(action.acquisitionMs);
    if (acq != null && action.saleMs - acq < YEAR_MS) return next;
    let baseMap = next.auPersonPost2027DiscountBaseYTD, allowMap = next.auPersonPost2027DiscountAllowanceYTD;
    let ndMap = next.auPersonPost2027NewDwellingYTD;
    for (const { personKey, fraction } of ownershipFractions(asset, state.people)) {
      const person = state.people[personKey];
      if (person?.residency !== 'AU' || !(fraction > 0)) continue;
      if (auResidencyTest(residencySpells(person), acq, action.saleMs) != null) continue;
      const share = gain * fraction;
      baseMap  = { ...(baseMap  ?? {}), [personKey]: (baseMap?.[personKey]  ?? 0) + share };
      allowMap = { ...(allowMap ?? {}), [personKey]: (allowMap?.[personKey] ?? 0) + share * 0.5 };
      ndMap    = { ...(ndMap    ?? {}), [personKey]: (ndMap?.[personKey]    ?? 0) + share };
    }
    if (ndMap === next.auPersonPost2027NewDwellingYTD) return next;
    return { ...next, auPersonPost2027DiscountBaseYTD: baseMap, auPersonPost2027DiscountAllowanceYTD: allowMap,
      auPersonPost2027NewDwellingYTD: ndMap };
  }

  /**
   * Design 143 phase 5 — Case A on a lot, a stake or a collectible: the disposal's gain
   * that is a discount gain at the s115-115 percentage (`auPost2027DiscountBase`) and the
   * discount it earns (`auPost2027DiscountAllowance`), into the per-person buckets the
   * dwelling's Case A uses (design 132 §7.5). Attributed as the real gain beside it was;
   * an unattributed disposal goes to the primary person. Nothing when the action has none.
   */
  _bookCaseADiscount(next, state, action, canonicalKey, currency) {
    const base = action.auPost2027DiscountBase;
    if (!(base > 0)) return next;
    const baseAud  = toAUD(base, currency, state);
    const allowAud = toAUD(action.auPost2027DiscountAllowance ?? 0, currency, state);
    let fractions = resolveAttributionFractions(state, action, canonicalKey);
    if (fractions == null || fractions.length === 0) {
      const primary = Object.keys(state.people ?? {})[0];
      if (primary == null) return next;
      fractions = [{ personKey: primary, fraction: 1 }];
    }
    let baseMap  = { ...(next.auPersonPost2027DiscountBaseYTD ?? {}) };
    let allowMap = { ...(next.auPersonPost2027DiscountAllowanceYTD ?? {}) };
    for (const { personKey, fraction } of fractions) {
      if (!(fraction > 0)) continue;
      baseMap[personKey]  = (baseMap[personKey]  ?? 0) + baseAud  * fraction;
      allowMap[personKey] = (allowMap[personKey] ?? 0) + allowAud * fraction;
    }
    return { ...next, auPersonPost2027DiscountBaseYTD: baseMap, auPersonPost2027DiscountAllowanceYTD: allowMap };
  }

  /**
   * A loss is also booked GROSS into `auGrossCapitalLossesYTD` (design 132 §4 step 4): the
   * real bucket is a net, and s102-5(1) Step 1 needs the year's losses before they
   * cancel a post-2027 gain, so they can reach the deferred gain first. A loss's real
   * amount is its nominal one (s960-275), so one gross figure serves both buckets.
   * See `AuTaxRates2027._applyCapitalLosses`.
   *
   * Add a real (post-indexation) capital gain into the real bucket, keyed per-person
   * by ownership when state.people is populated (mirrors the parent's
   * auCapitalGainsYTD handling so the two buckets slice identically). Used by the
   * AU-native paths, whose gains are AU-source and so feed no US-source slice.
   */
  _recordRealGain(next, refState, realGain, asset) {
    const perPerson = refState.people != null && asset != null;
    const loss = Math.max(0, -realGain);
    if (perPerson) {
      return {
        ...next,
        auPersonRealCapitalGainsYTD: accumulateByOwnership(
          next.auPersonRealCapitalGainsYTD ?? {}, asset, realGain, refState.people),
        ...(loss > 0 ? { auPersonGrossCapitalLossesYTD: accumulateByOwnership(
          next.auPersonGrossCapitalLossesYTD ?? {}, asset, loss, refState.people) } : {}),
      };
    }
    return {
      ...next,
      auRealCapitalGainsYTD: (next.auRealCapitalGainsYTD ?? 0) + realGain,
      ...(loss > 0 ? { auGrossCapitalLossesYTD: (next.auGrossCapitalLossesYTD ?? 0) + loss } : {}),
    };
  }
}

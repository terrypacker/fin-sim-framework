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
 * au-cgt-event-i1.js — CGT event I1 on leaving Australia, and the s104-165 election
 * (design 143 phase 2, #777).
 *
 * ITAA 1997 s104-160: when an individual stops being an Australian resident, every CGT asset
 * they own just before then that is not taxable Australian property is treated as sold at its
 * market value at that time (subs (2)–(4)); a gain AND a loss both count. s104-165(2): an
 * individual may choose to disregard every I1 gain and loss; each asset is then taxable
 * Australian property until it is disposed of or they become a resident again (s104-165(3)).
 *
 * The event runs on the departure's LAST RESIDENT DAY, after that day's income and before any
 * settle (`AU_CGT_EVENT_I1_ORDER`), so a departure dated 1 July books into the year that ends
 * the day before. It walks the household's brokerage accounts the way the 2027 deemed sale
 * does (`au-cgt-deemed-sale-2027.js`) and, for each owner of each account:
 *
 * - **not elected** — measures the account as if every lot were sold at market value, with
 *   the sale path's own FIFO (`consumeHoldings`: AU cost base, AUD rate, discount clock,
 *   indexation, the 2027 deferred gain), and emits one `AU_CGT_I1` per person with their
 *   ownership share. Only Australia books it: the US recognises nothing (the AU tax is
 *   credited in the passive basket, design 143 §3 Q1, a later slice of this phase).
 * - **elected** — books nothing and stamps each lot `auElected[personKey] = ms`.
 *
 * `AU_CGT_I1_APPLY` then restamps the lots. A lot I1 realised loses its AU acquisition
 * (cost base, date, price level, AUD rate and pre-2027 base): the gain is booked, and a later
 * return steps it up afresh under s855-45 instead of keeping the first arrival's base. A lot
 * an owner elected keeps its AU base, pinned, so the return's step-up skips it, as
 * s855-45(1)(a) requires of an asset that is taxable Australian property. The return ends
 * the election (`endAuElection`, phase 4); a sale while away books nothing Australian,
 * because every AU CGT booking is gated on residency on the day (Art 13(6) for an elected
 * asset, s855-10 for the rest).
 *
 * Phase 2b adds the household's other non-TAP assets, each measured by its own sale path's
 * arithmetic at market value: standalone collectibles (with the s118-5 / s118-10
 * exemptions), company equity, and US real property (the main-residence exemption and the
 * 2027 dwelling deferral, `usPropertyAuMeasure`). Australian real property is taxable
 * Australian property and I1 does not reach it (s104-160(3)).
 *
 * #840 (design 143 §10) — a US IRA, 401(k) or Roth is reached as the member's interest in a
 * foreign trust (not a super fund, so s118-305 does not shelter it), measured as a scalar
 * from the account's `auInterest` record. `auI1RetirementAccounts: false` leaves them out;
 * the record is cleared on the departure either way, so a return steps the interest up anew.
 *
 * **Not reached:** cash (#835).
 */

import { HandlerEntry }      from '../../../simulation-framework/handlers.js';
import { Reducer, PRIORITY } from '../../../simulation-framework/reducers.js';
import { ACCOUNT_TYPE }      from '../../assets/account.js';
import { ALLOCATION }        from '../../holdings/allocation.js';
import { consumeHoldings }   from '../../holdings/holdings-fifo.js';
import { disposalTermFields, auCpiRate, singleAssetTermFields } from '../../holdings/holding-period.js';
import { auFxContext, auBaseMul, assetCurrency, AU_FX_BASIS_RATE } from '../../holdings/au-fx-basis.js';
import { auCgtExemptionFor } from '../../account-rules/us/us-collectible-classes.js';
import { usPropertyAuMeasure } from '../../account-rules/us/us-real-property-classes.js';
import { toMs } from '../../account-rules/main-residence.js';
import { resolveAttributionFractions } from '../../ownership-utils.js';
import { primaryPersonKey }  from '../../residency-utils.js';
import { toAUD }             from '../tax-fx.js';
import { characterizeAuCapitalGain } from '../capital-gain-character.js';
import { bookAuDeferredGain } from './au-deferred-gain-booking.js';
import { AU_PRE2027_KEY, scalarDeferredGainFields } from './au-cgt-2027-constants.js';
import { instrumentOf }      from '../../holdings/holding-utils.js';
import { isDiv230Bond }      from '../../holdings/au-fx-basis.js';
import { auRedemptionContext, auRedemptionResult } from './au-bond-redemption.js';
import { auSpellsForDisposal, auScalarReform, scalarPost2027DiscountFields } from './au-residency-tests.js';
import { AU_INTEREST, RETIREMENT_INTEREST_KIND, isUsRetirementAccount, i1ReachesRetirementAccounts,
         currentAuInterest, interestAsAsset } from './au-retirement-interest.js';

/**
 * Design 143 phase 3 (#836) — the s230-490 deemed disposal of an AU resident's Div 230 bonds
 * on leaving, booked as `AU_TRADITIONAL_SECURITY_REDEMPTION` is: ordinary income or a
 * deduction, the AUD fair value less the AUD base, with any 2027 deferred gain beside it.
 */
export const AU_DIV230_DEPARTURE = 'AU_DIV230_DEPARTURE';

/** The departure event (one per move out of Australia), on the last resident day. */
export const AU_CGT_EVENT_I1 = 'AU_CGT_EVENT_I1';
/** One person's I1 result on one account, booked by the AU tax module. */
export const AU_CGT_I1 = 'AU_CGT_I1';
/** The lot restamp after I1 (cleared, or pinned and stamped elected). */
export const AU_CGT_I1_APPLY = 'AU_CGT_I1_APPLY';
/** After the day's income (0) and before instalments (90) and settles (100). */
export const AU_CGT_EVENT_I1_ORDER = 80;

/**
 * Whether I1 reaches this lot: a non-cash lot with a value that is not a Div 230 bond.
 *
 * #842 — a nominal (traditional-security) bond IS reached. It is a CGT asset and not taxable
 * Australian property, so s104-160(3) takes it in. s26BB(2) ITAA 1936 includes a gain only
 * on a "disposal or redemption", which I1 is not, so nothing else is assessable because of
 * the event and s118-20 does not reduce the capital gain. The departure result is therefore
 * an ordinary capital gain or loss, discountable after 12 months. Do NOT apply the #806
 * carve-out (`withoutTraditionalSecurity`) here: that carve-out exists because a disposal is
 * a s26BB event. The same holds for a TIPS that is not under Div 230 (12 months or less to run).
 * A Div 230 lot is left out: s230-20(4) keeps it out of I1, and s230-490 measures it instead
 * (`measureDiv230Departure`).
 *
 * @param {object} h
 * @param {object|null} [securities]  state.securities, to resolve the lot's instrument
 */
export function isI1Lot(h, securities = null) {
  if (!h || h.allocation === ALLOCATION.CASH) return false;
  if (!((h.marketValue ?? 0) > 0)) return false;
  return !(h.allocation === ALLOCATION.BOND && isDiv230Bond(h, instrumentOf(h, securities)));
}

/**
 * The account's I1 result, measured as a sale of every I1 lot at market value, in the
 * account's currency. Null when it has no I1 lot. Nothing is consumed: the FIFO's
 * `newHoldings` is discarded.
 *
 * @param {object} state
 * @param {object} account  a brokerage account
 * @param {number} asOfMs   the last resident day
 */
export function measureI1Account(state, account, asOfMs) {
  const lots = (account.holdings ?? []).filter(h => isI1Lot(h, state.securities ?? null));
  if (lots.length === 0) return null;
  const proceeds = lots.reduce((s, h) => s + h.marketValue, 0);
  const level = state.cpiAccumulator?.AU ?? state.inflationAccumulator?.AU ?? 1;
  const r = consumeHoldings(lots, proceeds, {
    // Phase 5 — an earlier stay abroad brings the residency tests (s115-105, s114-25).
    indexation: { level, asOfMs, country: 'AU', cpiRate: auCpiRate(state), auSpells: auSpellsForDisposal(state) },
    terms: { asOfMs, countries: ['US', 'AU'] },
    securities: state.securities ?? null,
    ...auFxContext(state, account),
  });
  const auBasis   = r.realizedBasisByCountry?.AU ?? r.realizedBasis;
  const auIdx     = r.realizedIndexedBasisByCountry?.AU ?? auBasis;
  const eq        = disposalTermFields(r.realizedGainByCountryAndTerm);
  const coll      = disposalTermFields(r.collectibleGainByCountryAndTerm);
  const deferred  = [r.deferredGainByCountry?.AU, r.collectibleDeferredGainByCountry?.AU]
    .filter(Boolean);
  const out = {
    proceeds:        +proceeds.toFixed(2),
    costBasis:       +auBasis.toFixed(2),
    auGain:          +Math.max(0, proceeds - auBasis).toFixed(2),
    auIndexedGain:   +Math.max(0, proceeds - auIdx).toFixed(2),
    auShortTermGain: +(eq.auShortTermGain + coll.auShortTermGain).toFixed(2),
    auLongTermGain:  +(eq.auLongTermGain + coll.auLongTermGain).toFixed(2),
  };
  const p27 = [r.post2027DiscountByCountry?.AU, r.collectiblePost2027DiscountByCountry?.AU].filter(Boolean);
  const p27Base = p27.reduce((s, t) => s + t.base, 0);
  if (p27Base > 0) {
    out.auPost2027DiscountBase      = +p27Base.toFixed(2);
    out.auPost2027DiscountAllowance = +p27.reduce((s, t) => s + t.allowance, 0).toFixed(2);
  }
  if (deferred.length > 0) {
    const gain = deferred.reduce((s, t) => s + t.gain, 0);
    const disc = deferred.reduce((s, t) => s + t.discountable, 0);
    if (gain !== 0 || disc !== 0) {
      out.auDeferredGain = +gain.toFixed(2);
      out.auDeferredDiscountableGain = +disc.toFixed(2);
    }
  }
  return out;
}

/** A Div 230 bond lot (a TIPS or zero with more than 12 months to run) with a value. */
export function isDiv230Lot(h, securities) {
  return (h?.marketValue ?? 0) > 0.005 && isDiv230Bond(h, instrumentOf(h, securities));
}

/**
 * The s230-490 result for an account's Div 230 lots on the last resident day, in the
 * account's currency: each lot disposed of "just before that time for its fair value"
 * (s230-490(2)(a)), measured exactly as a redemption at that value would be
 * (`auRedemptionResult`). Null when Australia has nothing to measure there: the same scope
 * as a redemption (an AU resident's foreign-currency account, `auRedemptionContext`), which
 * is also where s230-490(1)(c) holds plainly. A foreign bond's later gains are not
 * assessable to a non-resident.
 */
export function measureDiv230Departure(state, account, asOfMs) {
  const ctx = auRedemptionContext(state, account);
  if (ctx == null) return null;
  const securities = state.securities ?? null;
  const out = { trad: 0, deferred: 0, deferredDiscountable: 0, hasDeferred: false, any: false };
  for (const h of account.holdings ?? []) {
    if (!isDiv230Lot(h, securities)) continue;
    const r = auRedemptionResult(h, h.marketValue, ctx, asOfMs);
    out.any = true;
    out.trad += r.trad; out.deferred += r.deferred; out.deferredDiscountable += r.deferredDiscountable;
    out.hasDeferred ||= r.hasDeferred;
  }
  return out.any ? out : null;
}

/** A standalone collectible or company stake I1 reaches: one with a value. */
export function isI1Scalar(a) {
  return (a?.kind === 'collectible' || a?.kind === 'company') && (a.value ?? 0) > 0;
}

/** A foreign (non-TAP) real property I1 reaches: not Australian, with a value. */
export function isI1Property(a) {
  return a?.kind === 'real-property' && a.country != null && a.country !== 'AU' && (a.value ?? 0) > 0;
}

/**
 * A collectible's or company stake's I1 result, by the arithmetic of its sale reducer
 * (`CollectibleSaleApplyReducer`, `CompanySaleApplyReducer`) at market value.
 */
export function measureI1Scalar(state, a, asOfMs) {
  const currency = a.currency?.code ?? a.currency ?? (a.country === 'AU' ? 'AUD' : 'USD');
  const proceeds = a.value;
  const mul      = auBaseMul(a, auFxContext(state, a));
  // Phase 5 — measured with its deemed sale undone, unindexed, when s115-105 applies.
  const reform   = auScalarReform(state, a, asOfMs);
  const aAu      = reform?.asset ?? a;
  const auBasis  = (aAu.costBaseByCountry?.AU ?? a.costBasis ?? 0) * mul;
  // #787 — a car (s118-5) or a collectable costing A$500 or less (s118-10) has no AU result.
  if (a.kind === 'collectible' && auCgtExemptionFor(a, auBasis, currency, state) != null) return null;
  const auGain   = Math.max(0, proceeds - auBasis);
  // Bullion and company equity index under the reform; a true collectible does not.
  let auIndexedGain = auGain;
  const indexes = (a.kind === 'company' || a.kind === RETIREMENT_INTEREST_KIND || a.isGold === true) && reform == null;
  if (indexes && a.acquisitionPriceLevel != null) {
    const nowLevel = state.cpiAccumulator?.AU ?? state.inflationAccumulator?.AU ?? 1;
    auIndexedGain = Math.max(0, proceeds - auBasis * (nowLevel / a.acquisitionPriceLevel));
  }
  const terms = singleAssetTermFields({ proceeds, usBasis: a.costBasis ?? 0, auBasis,
    acquisitionMs: null, auAcquisitionMs: a.acquisitionDateByCountry?.AU ?? null, saleMs: asOfMs });
  return {
    currency,
    proceeds: +proceeds.toFixed(2), costBasis: +auBasis.toFixed(2),
    auGain: +auGain.toFixed(2), auIndexedGain: +auIndexedGain.toFixed(2),
    auShortTermGain: terms.auShortTermGain, auLongTermGain: terms.auLongTermGain,
    ...scalarDeferredGainFields(aAu, asOfMs, mul),
    ...scalarPost2027DiscountFields(reform, auGain, asOfMs),
  };
}

/** A US property's I1 result, measured exactly as its sale would be at market value. */
export function measureI1Property(state, a, asOfMs) {
  const m = usPropertyAuMeasure(state, a, a.value, asOfMs, 'AU');
  if (m.auBasis == null) return null;
  // As `UsHouseSaleApplyReducer` splits it: the depreciation-adjusted US basis, the
  // property's own acquisition date, and a loss only on a property held for income.
  const dep = a.accumulatedDepreciation ?? 0;
  const terms = singleAssetTermFields({ proceeds: a.value, usBasis: Math.max(0, (a.costBasis ?? 0) - dep),
    auBasis: m.auBasis, acquisitionMs: toMs(a.acquisitionDate),
    auAcquisitionMs: a.acquisitionDateByCountry?.AU ?? toMs(a.acquisitionDate), saleMs: asOfMs,
    deductibleLoss: a.isPrimaryResidence !== true || dep > 0 });
  return {
    currency: assetCurrency(a) ?? 'USD',
    proceeds: +a.value.toFixed(2), costBasis: +m.auBasis.toFixed(2),
    auGain: m.auGain, auIndexedGain: m.auIndexedGain,
    auShortTermGain: terms.auShortTermGain, auLongTermGain: terms.auLongTermGain,
    ...m.deferredFields,
  };
}

/** The lot with its AU acquisition removed (I1 realised it), so a return steps it up afresh. */
export function clearAuAcquisition(h) {
  const out = { ...h };
  const strip = (field, keys) => {
    if (h[field] == null) return;
    const rest = { ...h[field] };
    for (const k of keys) delete rest[k];
    if (Object.keys(rest).length > 0) out[field] = rest; else delete out[field];
  };
  strip('costBaseByCountry', ['AU', AU_PRE2027_KEY]);
  strip('acquisitionDateByCountry', ['AU']);
  delete out.acquisitionPriceLevel;
  delete out[AU_FX_BASIS_RATE];
  delete out.auElected;
  // A property's record of the 2027 deemed sale goes with it: I1 realised that deferral.
  delete out.auDeemedSale2027;
  return out;
}

/**
 * The lot with its AU base pinned (the FIFO's fallback made explicit) and the electors stamped.
 * In a foreign-currency account the FIFO's rate fallback is made explicit too: `auRate` is the
 * plan's AU opening rate, which `auBaseMul` already applies to a lot with no `auFxBasisRate`,
 * so a pinned base always carries its rate (the design 142 invariant). Nothing is re-measured.
 */
export function pinElected(h, electors, ms, auRate = null) {
  const out = { ...h, auElected: { ...(h.auElected ?? {}) } };
  if (h.costBaseByCountry?.AU == null) {
    out.costBaseByCountry = { ...(h.costBaseByCountry ?? {}), AU: h.costBasis ?? 0 };
  }
  if (auRate > 0 && !(h[AU_FX_BASIS_RATE] > 0) && h.allocation !== ALLOCATION.CASH) {
    out[AU_FX_BASIS_RATE] = auRate;
  }
  for (const k of electors) out.auElected[k] = ms;
  return out;
}

/**
 * Design 143 phase 4 (#778) — the record as it is once its owners are Australian residents
 * again. s104-165(3)(b): an elected asset is taxable Australian property only until they
 * become residents again, so the stamp goes. Nothing else changes: the pinned AU base, the
 * AU acquisition date, the price level and the AUD rate are the original acquisition's,
 * which the s855-45 step-up does not touch for taxable Australian property (s855-45(1)(a)).
 * The same reference when there is no stamp, so an unelected record shows no journal churn.
 */
export function endAuElection(h) {
  if (h?.auElected == null) return h;
  const { auElected: _ended, ...rest } = h;
  return rest;
}

/** The owners of a state entry, as `[{ personKey, fraction }]`; the primary when unowned. */
function _owners(state, key) {
  const f = resolveAttributionFractions(state, { stateKey: key }, key);
  if (f != null && f.length > 0) return f.filter(o => o.fraction > 0);
  const primary = primaryPersonKey(state);
  return primary != null ? [{ personKey: primary, fraction: 1 }] : [];
}

const _toMs = (d) => (d instanceof Date ? d.getTime() : (typeof d === 'number' ? d : Date.parse(d)));

/**
 * Handles `AU_CGT_EVENT_I1` (data `{ moveId, electors }`) for a household leaving Australia.
 */
export class AuCgtEventI1Handler extends HandlerEntry {
  static description = 'On the last day as an Australian resident, books CGT event I1 (s104-160) on each brokerage lot, US IRA / 401(k) / Roth interest (unless auI1RetirementAccounts is off), collectible, company stake and foreign property for every owner who did not make the s104-165 election, and stamps the electors\' assets instead.';
  static type        = 'AuCgtEventI1Handler';
  static eventType   = AU_CGT_EVENT_I1;

  constructor() {
    super(null, 'CGT Event I1');
    this.generatedActionTypes = [AU_CGT_I1, AU_DIV230_DEPARTURE, AU_CGT_I1_APPLY];
  }

  call({ data, state, date } = {}) {
    const ms = _toMs(date);
    const electors = new Set(data?.electors ?? []);
    const moveId = data?.moveId ?? null;
    const actions = [];
    const restamp = [];
    const div230Accounts = [];
    const reachesInterests = i1ReachesRetirementAccounts(state);
    for (const [key, a] of Object.entries(state ?? {})) {
      const isAccount = a?.type === ACCOUNT_TYPE.BROKERAGE && Array.isArray(a.holdings);
      const isInterest = isUsRetirementAccount(a);
      if (!isAccount && !isInterest && !isI1Scalar(a) && !isI1Property(a)) continue;
      // Only an owner resident on the day has an I1 event.
      const owners = _owners(state, key).filter(o => state.people?.[o.personKey]?.residency === 'AU');
      if (owners.length === 0) continue;
      let interest = null;
      if (isInterest) {
        interest = currentAuInterest(state, key, a);
        if (interest == null) continue;
        // The lever off: nothing is booked, but the record still goes, so a return steps it up.
        if (!reachesInterests) { restamp.push({ stateKey: key, electors: [], interest: null }); continue; }
      }
      // Phase 3 — s230-490 on the account's Div 230 bonds, for every resident owner: the
      // s104-165 election covers CGT assets only, so it does not reach them.
      const d230 = isAccount ? measureDiv230Departure(state, a, ms) : null;
      if (d230 != null) {
        actions.push({
          type: AU_DIV230_DEPARTURE, stateKey: key, residency: 'AU',
          currency: a.currency?.code ?? a.currency ?? 'USD', ...(moveId ? { moveId } : {}),
          auTraditionalGain: +d230.trad.toFixed(2),
          ...(d230.hasDeferred ? { auDeferredGain: +d230.deferred.toFixed(2),
            auDeferredDiscountableGain: +d230.deferredDiscountable.toFixed(2) } : {}),
        });
        div230Accounts.push(key);
      }
      const m = isAccount ? measureI1Account(state, a, ms)
        : interest != null ? measureI1Scalar(state, interestAsAsset(interest, a), ms)
        : isI1Scalar(a) ? measureI1Scalar(state, a, ms) : measureI1Property(state, a, ms);
      if (m == null) continue;
      const currency = m.currency ?? a.currency?.code ?? a.currency ?? 'USD';
      const accountElectors = owners.filter(o => electors.has(o.personKey)).map(o => o.personKey);
      for (const { personKey, fraction } of owners) {
        if (electors.has(personKey)) continue;
        const share = (v) => +(v * fraction).toFixed(2);
        actions.push({
          type: AU_CGT_I1, personKey, stateKey: key, currency, residency: 'AU',
          description: a.name || key, ...(moveId ? { moveId } : {}),
          // What the AU CGT worksheet needs to place the row in its NAT 4151 category.
          assetKind: isAccount ? 'account' : interest != null ? RETIREMENT_INTEREST_KIND : a.kind,
          assetCountry: a.country ?? null,
          ...(a.isGold === true ? { isGold: true } : {}),
          proceeds: share(m.proceeds), costBasis: share(m.costBasis),
          auGain: share(m.auGain), auIndexedGain: share(m.auIndexedGain),
          auShortTermGain: share(m.auShortTermGain), auLongTermGain: share(m.auLongTermGain),
          ...(m.auDeferredGain != null ? {
            auDeferredGain: share(m.auDeferredGain),
            auDeferredDiscountableGain: share(m.auDeferredDiscountableGain),
          } : {}),
          // Phase 5 — Case A's s115-115 discount, for an owner back from an earlier stay.
          ...(m.auPost2027DiscountBase != null ? {
            auPost2027DiscountBase: share(m.auPost2027DiscountBase),
            auPost2027DiscountAllowance: share(m.auPost2027DiscountAllowance),
          } : {}),
        });
      }
      // An interest seeded at the event (a plan that started AU-resident) travels with the
      // restamp, so an elector's base is pinned on a record the account did not yet carry.
      restamp.push({ stateKey: key, electors: accountElectors,
        ...(interest != null ? { interest: a[AU_INTEREST] == null ? interest : true } : {}) });
    }
    if (restamp.length > 0 || div230Accounts.length > 0) {
      actions.push({ type: AU_CGT_I1_APPLY, ms, accounts: restamp,
        ...(div230Accounts.length > 0 ? { div230Accounts } : {}) });
    }
    return actions;
  }
}

/**
 * Applies `AU_CGT_I1_APPLY`: each listed account's I1 lots are pinned and stamped when any
 * owner elected, else cleared of their AU acquisition. A joint account with one elector is
 * pinned for both: lots carry one AU base, not one per owner (design 143 phase 2 note).
 */
export class AuCgtI1ApplyReducer extends Reducer {
  static description = 'After CGT event I1: clears the AU acquisition of each lot (and each US retirement interest record) I1 realised, so a return steps it up afresh; pins the AU base and stamps the electors on each one whose owner made the s104-165 election.';
  static type        = 'AuCgtI1ApplyReducer';
  static actionType  = AU_CGT_I1_APPLY;

  constructor() {
    super('CGT Event I1 Apply', PRIORITY.PRE_PROCESS);
    this.reducedActionTypes = [AU_CGT_I1_APPLY];
  }

  static fromJSON(d) { const r = new AuCgtI1ApplyReducer(); r.id = d.id; return r; }

  reduce(state, action) {
    const patch = {};
    const restamp = (x, electors, auRate = null) => electors.length > 0
      ? pinElected(x, electors, action.ms, auRate) : clearAuAcquisition(x);
    for (const { stateKey, electors = [], interest } of action?.accounts ?? []) {
      const a = state[stateKey];
      if (!a) continue;
      // #840 — a US retirement interest: the record is cleared (realised, or the lever is
      // off) or pinned and stamped (elected). The account's own lots carry no AU base.
      if (interest !== undefined) {
        const rec = interest === true ? a[AU_INTEREST] : interest;
        patch[stateKey] = { ...a, [AU_INTEREST]: rec != null && electors.length > 0
          ? pinElected(rec, electors, action.ms) : null };
        continue;
      }
      // An account's lots, or a collectible, company stake or property as one asset.
      // A foreign-currency account's lots take the rate the FIFO would assume (pinElected).
      const ccy = assetCurrency(a);
      const auRate = ccy != null && ccy !== 'AUD' && state.auFxOpeningRate > 0 ? state.auFxOpeningRate : null;
      patch[stateKey] = Array.isArray(a.holdings)
        ? { ...a, holdings: a.holdings.map(h => isI1Lot(h, state.securities ?? null) ? restamp(h, electors, auRate) : h) }
        : restamp(a, electors);
    }
    // Phase 3 — s230-490(2)(b): each Div 230 lot is "acquired again ... for its fair value".
    // Its AU acquisition goes, as a realised I1 lot's does, so a return re-stamps it at the
    // return's fair value; while away Australia assesses nothing on it.
    const securities = state.securities ?? null;
    for (const key of action?.div230Accounts ?? []) {
      const a = patch[key] ?? state[key];
      if (!Array.isArray(a?.holdings)) continue;
      patch[key] = { ...a, holdings: a.holdings.map(h => isDiv230Lot(h, securities) ? clearAuAcquisition(h) : h) };
    }
    return this.newState(state, patch);
  }
}

/**
 * The AU tax module's booking of one `AU_CGT_I1`: the signed gain or loss into the person's
 * capital gains, the Div 115 eligible slice beside it, and the s112-160 deferred gain (I1 is a
 * realisation event, s977-5; design 143 §3 Q4b). No US booking and no FITO removal set: the
 * US recognises no income on I1.
 */
export function bookAuCgtI1(state, action) {
  if (action?.residency !== 'AU') return state;
  const ccy = action.currency ?? 'USD';
  const auChar = characterizeAuCapitalGain(action, action.auGain ?? 0);
  const fractions = resolveAttributionFractions(state, action, null);
  const total = toAUD(auChar.short + auChar.long, ccy, state);
  const disc  = toAUD(auChar.long, ccy, state);
  let next;
  if (fractions == null) {
    next = { ...state,
      auCapitalGainsYTD:      (state.auCapitalGainsYTD ?? 0) + total,
      auDiscountableGainsYTD: (state.auDiscountableGainsYTD ?? 0) + disc };
  } else {
    const spread = (map, amount) => {
      const out = { ...(map ?? {}) };
      for (const { personKey, fraction } of fractions) out[personKey] = (out[personKey] ?? 0) + amount * fraction;
      return out;
    };
    next = { ...state,
      auPersonCapitalGainsYTD:      spread(state.auPersonCapitalGainsYTD, total),
      auPersonDiscountableGainsYTD: spread(state.auPersonDiscountableGainsYTD, disc) };
  }
  return bookAuDeferredGain(state, next, action, null, ccy);
}

// ── Phase 2c — the I1 slice of the year's AU tax, for the US passive basket ────────────

/**
 * The per-person AU capital buckets an I1 booking can move. `withI1Ledger` records each
 * one's I1 delta in `auPersonI1YTD`, and `withoutI1` takes the deltas back out, so the
 * counterfactual removes exactly what I1 added whatever the year's modules book.
 */
export const I1_LEDGER_FIELDS = Object.freeze([
  // Phase 3 — the s230-490 balancing adjustment is ordinary income; it is ledgered too, so
  // its tax goes to the passive basket with I1's (a foreign law disposition either way).
  'auPersonOrdinaryIncomeYTD',
  'auPersonCapitalGainsYTD', 'auPersonDiscountableGainsYTD',
  'auPersonDeferredCapitalGainsYTD', 'auPersonDeferredDiscountableGainsYTD',
  'auPersonRealCapitalGainsYTD', 'auPersonGrossCapitalLossesYTD',
  // Phase 5 — Case A's s115-115 discount on an I1 gain.
  'auPersonPost2027DiscountBaseYTD', 'auPersonPost2027DiscountAllowanceYTD',
]);

/** The I1 ledger: `{ [personKey]: { [field]: AUD } }`, reset by the AU settle. */
export const AU_PERSON_I1_YTD = 'auPersonI1YTD';

/**
 * Wrap an `AU_CGT_I1` booking so it records, per person and field, what it added. The
 * diff is taken over `I1_LEDGER_FIELDS` before and after, so a module that books more
 * (2027's real bucket) is ledgered without restating its arithmetic.
 */
export function withI1Ledger(book) {
  return (state, action) => {
    const next = book(state, action);
    if (next === state) return next;
    const ledger = { ...(next[AU_PERSON_I1_YTD] ?? state[AU_PERSON_I1_YTD] ?? {}) };
    let moved = false;
    for (const field of I1_LEDGER_FIELDS) {
      const before = state[field] ?? {};
      const after  = next[field] ?? {};
      for (const pk of Object.keys(after)) {
        const d = (after[pk] ?? 0) - (before[pk] ?? 0);
        if (d === 0) continue;
        ledger[pk] = { ...(ledger[pk] ?? {}), [field]: (ledger[pk]?.[field] ?? 0) + d };
        moved = true;
      }
    }
    return moved ? { ...next, [AU_PERSON_I1_YTD]: ledger } : next;
  };
}

/** The state as though no I1 had booked this year: each ledgered delta taken back out. */
export function withoutI1(state) {
  const ledger = state?.[AU_PERSON_I1_YTD];
  if (!ledger || Object.keys(ledger).length === 0) return state;
  const out = { ...state };
  for (const [pk, fields] of Object.entries(ledger)) {
    for (const [field, d] of Object.entries(fields)) {
      out[field] = { ...(out[field] ?? {}), [pk]: (out[field]?.[pk] ?? 0) - d };
    }
  }
  delete out[AU_PERSON_I1_YTD];
  return out;
}

/*
 * Copyright (c) 2026 Terry Packer.
 *
 * Licensed under the Apache License, Version 2.0 (the "License");
 * you may not use this file except in compliance with the License.
 * You may obtain a copy of the License at
 *
 *     http://www.apache.org/licenses/LICENSE-2.0
 */

import { auBaseMul, isAuOrdinaryBond } from './au-fx-basis.js';
import { takesUsFxRate, usBaseMul, isUsDebtLot } from './us-fx-basis.js';
import { AU_PRE2027_KEY, AU_DEEMED_SALE_MS } from '../tax/au/au-cgt-2027-constants.js';
import { auResidencyTest, withoutDeemedSale } from '../tax/au/au-residency-tests.js';
import { ALLOCATION, isCollectibleAllocation } from './allocation.js';
import { buildHoldingsComparator } from './holdings-selection.js';
import { isLongTerm, YEAR_MS }     from './holding-period.js';
import { instrumentOf, instrumentFieldOf, securityOf, isHeldToMaturity } from './holding-utils.js';
import { US_TAX_VEHICLE } from './security.js';

/**
 * Consume an account's holdings to satisfy a sale of `amount` dollars at
 * marketValue. Returns the realized cost basis and the new holdings array (with
 * consumed positions removed or reduced).
 *
 * Sort order (design 65): a pluggable **selection policy** decides which lots to
 * consume. When `selection` is null the lots are walked in ascending purchaseDate
 * order (FIFO) — byte-identical to the historic behavior — so every caller that
 * omits `selection` (and the golden) is unaffected. When a `selection` is supplied
 * the primitive walks the sleeve order (Lever A/C) then the lot strategy (Lever B),
 * with a purchaseDate tie-break; see holdings-selection.js. Every tally below is
 * computed from *whichever* lots are consumed, so the tax chain downstream is
 * untouched — only *which* lots get sold changes.
 *
 * Holdings with null purchaseDate sort first under FIFO (treated as oldest —
 * "carried in from scenario boot").
 *
 * Each holding's basis share is computed pro-rata against its own
 * (consumed / marketValue) × costBasis. This matches the realized-gain
 * convention used by US/AU brokerage tax modules.
 *
 * Per-country cost bases (design 36 §12.2): when a lot carries a
 * `costBaseByCountry` map (a jurisdiction stepped up its basis on the resident's
 * move), the realized basis is also tallied per country into
 * `realizedBasisByCountry`. A lot with no entry for a country falls back to its
 * universal `costBasis`, so the per-country tally is complete across mixed lots.
 *
 * Collectible split (design 56 §7.2): the proceeds and realized basis attributable
 * to consumed **collectible** lots (`isCollectibleAllocation` — GOLD) are tallied
 * separately into `collectibleProceeds` / `collectibleBasis`, so the caller (the US
 * brokerage disposal reducer) can route the gold portion of the gain through the 28%
 * collectibles-CGT path while the rest keeps ordinary brokerage CGT. Both are 0 when
 * no consumed lot is collectible, so non-gold callers are unaffected.
 *
 * CGT cost-base indexation (design 57 §6.3): when `indexation = { level, asOfMs,
 * country, cpiRate }` is supplied, the realized cost base for that country is ALSO
 * tallied with each lot's basis scaled by a per-lot CPI index factor (`_indexFactor`),
 * but only for lots held at least 12 months (`asOfMs − purchaseDate`). The factor is
 * `max(1, level / lot.acquisitionPriceLevel)` for a lot carrying a stamped level, and
 * — when `cpiRate` is supplied — a back-cast `(1 + cpiRate) ^ years` for an authored
 * lot that has an acquisition DATE but no stamped level, matching what
 * `auIndexedCostBase` already does for scalar assets. A lot with NEITHER, and any lot
 * held <12 months, indexes at factor 1, so `realizedIndexedBasisByCountry[country]`
 * then equals the un-indexed `realizedBasisByCountry[country]`. The result is `{}`
 * when no indexation context is passed, so non-AU / pre-2027 callers are unaffected.
 *
 * @param {Array}  holdings - account.holdings (not mutated)
 * @param {number} amount   - market-value dollars to consume; must be > 0
 * Collectible per-country / indexed basis (design 57 §6.3, gold): when an
 * `indexation` context is supplied, the collectible (GOLD) slice's realized basis
 * is ALSO tallied for the reform country — both un-indexed (`collectibleBasisByCountry`)
 * and indexed (`collectibleIndexedBasisByCountry`) — so a cross-border caller can
 * measure the gold portion's AU gain from its stepped-up, CPI-indexed cost base
 * while true (non-gold) collectibles stay un-indexed. Both are `{}` when no
 * indexation context is passed.
 *
 * CGT 50%-discount split (design 62 §4): when an `indexation` (AU CGT) context is
 * supplied, `realizedDiscountableGainByCountry[country]` tallies the realized gain
 * from EQUITY/BOND lots held ≥12 months measured from the country's deemed-acquisition
 * date (`acquisitionDateByCountry[country]`, stamped at the resident's move) — falling
 * back to `purchaseDate` for lots never stepped up. The pre-2027 rates module discounts
 * only this portion; lots sold within 12 months of the move are excluded (the ATO clock
 * restarts at residency). `{}` when no indexation context is passed. `level` is optional
 * here: a caller that only needs the discount split (not indexation) may pass
 * `{ asOfMs, country }` with no `level` — the index factor then stays 1.
 *
 * Signed holding-period split (design 90 §3): when `terms = { asOfMs, countries }` is
 * supplied, `realizedGainByCountryAndTerm[country]` tallies the **signed** realized gain
 * of the consumed non-collectible lots into `{ short, long }`, and
 * `collectibleGainByCountryAndTerm` does the same for the GOLD slice. Both are `{}` when
 * `terms` is absent, so every existing caller is byte-identical.
 *
 * This is deliberately NOT the same thing as `realizedDiscountableGainByCountry`, which
 * stays exactly as it was:
 *
 *   - `realizedDiscountableGainByCountry` answers "how much of this gain earns the AU
 *     Div 115 discount" — floored at zero, non-collectible only, gated on `indexation`.
 *   - `realizedGainByCountryAndTerm` answers "what did this disposal realize, by
 *     jurisdiction and by §1222 character" — signed, so a sale below basis is a LOSS
 *     rather than a zero, and split short/long because §1212(b)(1)(A)/(B) carries the
 *     two characters forward as separate pools.
 *
 * The long-term test is per country (`LONG_TERM_TEST`): AU's Div 115 "at least 12 months"
 * is inclusive, the US §1222(3) "more than 1 year" is exclusive. Each country measures
 * from its own deemed-acquisition date where one was stamped, else `purchaseDate`.
 *
 * @param {Object}  [opts={}]
 * @param {{ level?: number, asOfMs: number, country: string, cpiRate?: number, auSpells?: Array|null }|null} [opts.indexation=null]
 *   `auSpells` (design 143 phase 5): the AU-resident owner's residency spells, given only when
 *   they hold a foreign spell. A lot whose testing period holds a foreign day after 8 May
 *   2012 (s115-105) is then measured with its 1 July 2027 deemed sale undone
 *   (s112-155(1)(d)), unindexed (s114-25 or s960-275(1B)), and, in Case A, adds to
 *   `post2027DiscountByCountry` at the s115-115 percentage. A disposal before 2027 is
 *   unchanged (its discount follows the term split; not modelled, design 143 phase 5).
 * @param {{ sleeveOrder?: string[], sleeveWeights?: Object<string,number>, sleeveScore?: Function, lotStrategy?: string, sleeveInclude?: Set<string> }|null} [opts.selection=null]
 *   The design-65 selection policy; null ⇒ FIFO (identical to the historic behavior).
 *   `sleeveInclude` (design 97) narrows the draw to those ALLOCATION classes: lots outside
 *   it are never consumed, so `consumed` can come back short of `amount` even when the
 *   account holds more. That shortfall is the pool boundary.
 * @param {{ asOfMs: number, countries: string[] }|null} [opts.terms=null]
 *   Disposal date + the countries to characterize for; absent ⇒ no term tally.
 * @param {number|null} [opts.auSpot=null]
 *   Design 142: today's AUD per unit of the account's currency. A lot carrying
 *   `auFxBasisRate` then has every AU figure measured from base × (rate ÷ spot), the
 *   s960-50(4) translation. Absent ⇒ every AU figure as before.
 * @param {number|null} [opts.usSpot=null]
 *   Design 149: today's units of the account's currency per USD, for a non-USD brokerage. A
 *   non-BOND, non-CASH lot then has its US basis (`realizedBasisByCountry.US`, the US term
 *   tally, `collectibleUsBasis`) measured as base × (spot ÷ `fxBasisRate`), so converting the
 *   gain at today's rate gives §1.988-2(a)(2)(iv)(A) less (iv)(B). Absent ⇒ as before.
 * @param {number|null} [opts.usOpeningRate=null]
 *   Design 149 Q1: the plan's opening rate, for lots with no rate of their own.
 * @param {number|null} [opts.auOpeningRate=null]
 *   Design 142 Q1: the opening rate of a plan that started AU-resident, for lots with no
 *   rate of their own (`auFxContext` supplies both).
 * §988 bond principal (design 87 G9): `section988` is `{ principal, usdBasis, weightedDays }`
 * when the disposal consumed any BOND lot in a foreign currency carrying an authored
 * `fxBasisRate`, and **null** otherwise. It reports the PRINCIPAL (par) share consumed and
 * what it cost in USD, never the proceeds — Reg. §1.988-2(b)(5) separates the exchange
 * component of principal from the instrument's own price movement. Callers hand it to
 * `section988ForBondPrincipal`; see `bond-currency-basis.js`.
 *
 * @returns {{ realizedBasis: number, realizedBasisByCountry: Object<string,number>, realizedIndexedBasisByCountry: Object<string,number>, realizedDiscountableGainByCountry: Object<string,number>, realizedGainByCountryAndTerm: Object<string,{short:number,long:number}>, collectibleGainByCountryAndTerm: Object<string,{short:number,long:number}>, collectibleProceeds: number, collectibleBasis: number, collectibleBasisByCountry: Object<string,number>, collectibleIndexedBasisByCountry: Object<string,number>, section988: {principal:number,usdBasis:number,weightedDays:number|null}|null, newHoldings: Array, consumed: number }}
 *   `consumed` may be less than `amount` if the holdings total less.
 */
const TWELVE_MONTHS_MS = YEAR_MS;

/**
 * The AU CGT cost-base indexation factor for ONE lot (design 57 §6.3), ≥ 1 always —
 * indexation ratchets a basis up and can never manufacture or deepen a capital loss.
 *
 * Two ways to know the price level the lot was acquired at, in the same order and for
 * the same reasons as `auIndexedCostBase` uses for a scalar asset (a house, a vested
 * equity stake, a bar of bullion):
 *
 *   1. **A stamped `acquisitionPriceLevel`** — written by an in-sim purchase, by a
 *      reinvestment vintage lot (`lotVintage`) and by the s855-45 residency step-up.
 *      The factor is the plain ratio `level(sale) / level(acquisition)`.
 *
 *   2. **A back-cast from the lot's acquisition DATE.** A lot the plan already owned when
 *      the run began has a real acquisition date but no stamped level: the accumulator is
 *      1.0 at sim start and knows nothing about the years before it. Compounding the run's
 *      CPI rate over the holding period recovers the missing factor.
 *
 * Branch 2 was added under design 57 Part 2 Item B, which taxed the WHOLE gain of an asset
 * held across 1 July 2027 under the new regime and relied on indexation over the whole
 * holding period to relieve it. Design 132 reversed Item B: a lot an AU resident holds on
 * 30 June 2027 is stamped by the deemed sale and takes branch 1 from the July 2027 level.
 * Branch 2 now reaches only a pre-2027 lot the stamp never saw, mainly a scenario that
 * starts after the date. For such a lot the back-cast has no footing in the Act, because
 * s960-275(1B) has no factor for expenditure before 1 July 2027. It is kept for now as a
 * proxy; issue #788 records the choice.
 *
 * **Silence still means no relief.** A lot with neither a stamped level nor an acquisition
 * date indexes at factor 1, exactly as before. §6.3 sketches an alternative (bootstrapped
 * lots get the sim-start level, 1.0) that would index such a lot from t0, but granting
 * relief off a MISSING field is the worse inconsistency, and it is not what the ATO asks
 * for. Relief follows a stated acquisition.
 *
 * @param {number|null|undefined} lotLevel - the lot's `acquisitionPriceLevel`
 * @param {number|null} acqMs              - its (deemed) acquisition date, or null if undated
 * @param {{ level?: number, cpiRate?: number, asOfMs: number }} indexation
 * @returns {number} the factor, ≥ 1
 */
function _indexFactor(lotLevel, acqMs, indexation) {
  if (lotLevel != null && lotLevel > 0 && indexation.level > 0) {
    return Math.max(1, indexation.level / lotLevel);
  }
  const cpiRate = indexation.cpiRate ?? 0;
  if (acqMs == null || cpiRate <= 0) return 1;
  const heldMs = indexation.asOfMs - acqMs;
  if (!(heldMs > 0)) return 1;
  return Math.max(1, (1 + cpiRate) ** (heldMs / YEAR_MS));
}

/** `{ short: 0, long: 0 }` for each requested country. */
function _emptyTermTally(countries) {
  const out = {};
  for (const c of countries) out[c] = { short: 0, long: 0 };
  return out;
}

export function consumeHoldings(holdings, amount, opts = {}) {
  // #886 — a lot held to maturity is never sold: it is set aside, the sale runs on the rest,
  // and the lot is handed back unchanged at the end of `newHoldings`. A caller that needs
  // more than the rest can give sees `consumed` short of `amount`, as for any other shortfall.
  if (Array.isArray(holdings) && holdings.some(h => isHeldToMaturity(h, opts.securities ?? null))) {
    const held = [], rest = [];
    for (const h of holdings) (isHeldToMaturity(h, opts.securities ?? null) ? held : rest).push(h);
    const r = consumeHoldings(rest, amount, opts);
    return { ...r, newHoldings: [...r.newHoldings, ...held] };
  }
  const { indexation = null, selection = null, terms = null, securities = null, auSpot = null, auOpeningRate = null, usSpot = null, usOpeningRate = null } = opts;
  if (!Array.isArray(holdings) || holdings.length === 0 || amount <= 0) {
    return { realizedBasis: 0, realizedBasisByCountry: {}, realizedIndexedBasisByCountry: {}, realizedDiscountableGainByCountry: {}, realizedGainByCountryAndTerm: {}, collectibleGainByCountryAndTerm: {}, collectibleProceeds: 0, collectibleBasis: 0, collectibleBasisByCountry: {}, collectibleIndexedBasisByCountry: {}, section988: null, newHoldings: holdings ?? [], consumed: 0 };
  }
  // Union of step-up countries present across the lots, so the per-country tally
  // covers every country even when only some lots were stepped up.
  const countries = new Set();
  for (const h of holdings) {
    if (h?.costBaseByCountry) for (const c of Object.keys(h.costBaseByCountry)) countries.add(c);
    // Design 142 — a lot bought after the move has a rate but no stepped-up AU base, and its
    // AU basis still differs from the US one once translated, so AU must be tallied.
    if (auSpot > 0 && (h?.auFxBasisRate > 0 || auOpeningRate > 0)) countries.add('AU');
    // Design 149 — a lot in a non-USD brokerage whose US basis is at its own rate.
    // #883 — a PFIC bond fund is stock, so it takes the rate too.
    if (usSpot > 0 && takesUsFxRate(h, securities) && (h.fxBasisRate > 0 || usOpeningRate > 0)) countries.add('US');
  }
  const usOn = countries.has('US') && usSpot > 0;
  let collectibleUsBasis = 0;
  // Design 132 — the pre-2027 AU base is a deferred-gain input, not a country: it gets its
  // own tally below rather than a `realizedBasisByCountry` entry that would fall back to
  // the US basis for every lot that does not carry it.
  countries.delete(AU_PRE2027_KEY);
  // The s112-160 deferred gain of lots stamped by the 1 July 2027 deemed sale, signed, and
  // its discount-eligible part (lots held ≥12 months from the ORIGINAL acquisition,
  // s112-160(3)(c)). Gold is tallied apart so the collectible emitters can carry its share.
  const deferred     = { gain: 0, discountable: 0 };
  const collDeferred = { gain: 0, discountable: 0 };
  let anyDeferred = false;
  const deferredAsOfMs = indexation?.asOfMs ?? terms?.asOfMs ?? null;
  // Design 143 phase 5 — the residency tests, only for an owner with a foreign spell.
  const auSpells = indexation?.country === 'AU' && indexation?.asOfMs != null ? (indexation.auSpells ?? null) : null;
  const post27     = { base: 0, allowance: 0 };
  const collPost27 = { base: 0, allowance: 0 };
  let anyPost27 = false;
  const sorted = [...holdings].sort(buildHoldingsComparator(selection, securities, terms));
  let remaining     = amount;
  let realizedBasis = 0;
  let consumed      = 0;
  let collectibleProceeds = 0;
  let collectibleBasis    = 0;
  const realizedBasisByCountry = {};
  for (const c of countries) realizedBasisByCountry[c] = 0;
  // Indexed cost base for the reform country (design 57): tallied only when an
  // indexation context is supplied. Seed the country key so it is present even if
  // no lot carries a per-country override.
  const idxCountry = indexation?.country ?? null;
  const realizedIndexedBasisByCountry = idxCountry ? { [idxCountry]: 0 } : {};
  // CGT 50%-discount eligibility (design 62 §4): the portion of the realized gain
  // from lots held ≥12 months measured from the country's deemed-acquisition date.
  const realizedDiscountableGainByCountry = idxCountry ? { [idxCountry]: 0 } : {};
  // Collectible (gold) slice tallies for the reform country — un-indexed and indexed.
  const collectibleBasisByCountry        = idxCountry ? { [idxCountry]: 0 } : {};
  const collectibleIndexedBasisByCountry = idxCountry ? { [idxCountry]: 0 } : {};
  // SIGNED realized gain split by holding period, per country (design 90 §3). Distinct
  // from `realizedDiscountableGainByCountry` above in three ways that all matter:
  //   - it is SIGNED, so a disposal below basis produces a recorded loss instead of a
  //     zero (the whole point — every consumer upstream floored at Math.max(0, …));
  //   - it is split short/long rather than eligible/not, because §1212(b)(1)(A)/(B)
  //     carries the two characters forward as SEPARATE pools;
  //   - it is not gated on an indexation context, so a caller that wants a holding
  //     period and no CPI indexation can ask for one.
  // Opt-in via `terms`; absent ⇒ `{}` and this path costs nothing.
  const termCountries = terms?.countries ?? [];
  const termAsOfMs    = terms?.asOfMs ?? null;
  const termsOn       = termCountries.length > 0 && termAsOfMs != null;
  const realizedGainByCountryAndTerm    = termsOn ? _emptyTermTally(termCountries) : {};
  const collectibleGainByCountryAndTerm = termsOn ? _emptyTermTally(termCountries) : {};
  // §988 on a foreign-currency BOND sold BEFORE maturity — design 87 G9's second (b)(5)
  // trigger, "or the instrument is disposed of". Tallied here rather than at each caller
  // because this is the one shared liquidation primitive: the drawdown, both brokerage
  // sale reducers and the rebalancer all pass through it, and per-site detection would
  // have to re-derive "which lots left" from a result that does not report them.
  //
  // UNCONDITIONAL and un-gated, unlike `indexation` / `terms` above. It costs one
  // allocation-free predicate per lot and stays null unless a lot is a BOND carrying an
  // authored `fxBasisRate`, so there is no context for a caller to forget to pass — which
  // is the failure mode design 87 §14.1 chose the observer seam to avoid. Turning the
  // tally into a tax action is still per-caller; an unwired caller UNDERSTATES §988,
  // matching every other default in the design.
  //
  // Principal, not proceeds: Reg. §1.988-2(b)(5) separates the exchange component of
  // PRINCIPAL from the instrument's own price movement, which stays capital under §1001.
  let s988Principal = 0;
  let s988UsdBasis  = 0;
  let s988Weighted  = 0;
  const s988AsOfMs  = termAsOfMs ?? indexation?.asOfMs ?? null;
  // #806 — the AU slice of a TRADITIONAL SECURITY disposal (s26BB / s70B ITAA 1936): a
  // nominal BOND lot. Its gain is ordinary income to an Australian resident, not a capital
  // gain, so the emitters take this slice back OUT of their AU CGT fields
  // (au-traditional-security.js). Each figure is exactly what this lot added to the
  // matching AU tally above, so the subtraction leaves the rest of the disposal as it was.
  // Unconditional, like §988: null unless a nominal bond lot was consumed. Inflation-linked
  // bonds are Div 16E qualifying securities, not traditional ones (#805), and stay on CGT.
  let trad = null;
  // Design 150 D6 — the ordinary part of a PFIC_MTM lot's US result (§1296(c)(1)): all of a
  // gain, and a loss up to the lot's share of its unreversed inclusions. Taken OUT of the US
  // term tally, so what is left there is the capital remainder (Reg. §1.1296-1(c)(4)(ii)),
  // and returned signed, in the account's currency. Gold is tallied apart so the
  // collectible emitter carries its own lots' part. Zero unless such a lot was consumed.
  let pficOrd = 0;
  let collPficOrd = 0;
  // ...and their "other" loss, Form 8621 line 14c: the §1296-measured loss beyond the
  // unreversed inclusions, never above zero. Without a §1296(l) step-up (#882) it is the
  // capital remainder; with one, the remainder can be a gain that line 14c never sees.
  let pficCap = 0;
  let collPficCap = 0;
  // A gold PFIC lot is stock, not a collectible, for the US (D6): its LONG-term capital
  // remainder rides on the gold action but is taken out of the 28% group at the booking.
  let collPficLongCap = 0;
  const pficTermsOn = termsOn && termCountries.includes('US');
  const newHoldings = [];

  // Design 97 §3.2 — the POOL filter. `selection.sleeveInclude` narrows a draw to a set
  // of ALLOCATION classes, so a caller can spend "the bond sleeve of this account" and
  // stop there rather than spilling into equity. Distinct from `sleeveOrder`, which only
  // says what to sell FIRST: an ordering can never express a pool boundary, because the
  // draw always continues into the next sleeve once the first is exhausted. Excluded lots
  // pass through untouched and `consumed` comes back short, which is exactly the signal
  // the drawdown walk needs to move on to the next pool in the sequence.
  const include = selection?.sleeveInclude ?? null;
  const excluded = include
    ? (h) => !include.has(h?.allocation)
    : () => false;

  for (const h of sorted) {
    if (!h) continue;
    const mv = h.marketValue ?? 0;
    if (remaining <= 0 || mv <= 0 || excluded(h)) {
      if (mv > 0) newHoldings.push(h);
      continue;
    }
    const take = Math.min(remaining, mv);
    const fraction   = take / mv;
    // Design 87 §11 — CASH realizes NO capital gain. A unit of currency is disposed of
    // for exactly its face, so its basis equals its proceeds by definition; there is no
    // price to have moved. `rebalance-to-target-apply-reducer` has always known this
    // (`taxable && allocation !== ALLOCATION.CASH`), but this path — the brokerage
    // DRAWDOWN path — did not, so the same sleeve booked a phantom gain when it was
    // drawn instead of rebalanced. Whatever `costBasis` a CASH lot happens to carry is
    // meaningless for gain purposes; the §988 currency basis is a RATE and lives in
    // `fxBasisRate`, which is the whole point of design 87.
    const isCash     = h.allocation === ALLOCATION.CASH;
    const basisShare = isCash ? take : (h.costBasis ?? 0) * fraction;
    // Design 142 phase 2 — s960-50(4): the AU cost base goes in at the rate of the lot's AU
    // acquisition and the proceeds at today's. Every AU figure below is in the account's
    // currency and converted at today's rate downstream, so the AU base is re-expressed at
    // today's rate: base × (lot rate ÷ spot). Exactly 1 for a lot with no rate, a caller
    // that passes no spot, or a rate equal to spot, so all three are today's arithmetic.
    const auMul = auBaseMul(h, { auSpot, auOpeningRate });
    // Design 149 — the US mirror: §1.988-2(a)(2)(iv)(B) puts the basis in at the purchase-date
    // rate, so it is re-expressed at today's: base × (spot ÷ lot rate). 1 unless `usOn`.
    const usMul = usOn ? usBaseMul(h, { usSpot, usOpeningRate, securities }) : 1;
    // Design 143 phase 5 (#779) — `reform` is non-null when s115-105 applies to this lot.
    // After 2027 the lot is then measured as `hm`, its deemed sale undone; the real lot
    // `h` still carries the remainder. A nominal or Div 230 bond is not a CGT asset.
    const reform = auSpells && !isCash
      && !(h.allocation === ALLOCATION.BOND && isAuOrdinaryBond(h, instrumentOf(h, securities)))
      ? auResidencyTest(auSpells, h.acquisitionDateByCountry?.AU ?? _purchaseMs(h), indexation.asOfMs)
      : null;
    const undo = reform != null && indexation.asOfMs >= AU_DEEMED_SALE_MS;
    const hm   = undo ? withoutDeemedSale(h) : h;
    realizedBasis += basisShare;
    if (isCollectibleAllocation(h.allocation)) {
      collectibleProceeds += take;
      collectibleBasis    += basisShare;
      if (usOn) collectibleUsBasis += basisShare * usMul;
    }
    for (const c of countries) {
      const cb = hm.costBaseByCountry?.[c] ?? (h.costBasis ?? 0);
      realizedBasisByCountry[c] += isCash ? take : cb * fraction * (c === 'AU' ? auMul : c === 'US' ? usMul : 1);
    }
    if (idxCountry) {
      const cb        = hm.costBaseByCountry?.[idxCountry] ?? (h.costBasis ?? 0);
      const lotLevel  = h.acquisitionPriceLevel;
      // The ≥12-month CGT clock runs from the country's DEEMED-acquisition date when
      // the lot was stepped up on the resident's move (design 62 §4) — the ATO restarts
      // the clock at the residency date, not the original purchase. Falls back to the
      // purchase date for lots never stepped up.
      const acqMs     = h.acquisitionDateByCountry?.[idxCountry] ?? _purchaseMs(h);
      const acqTs     = acqMs ?? 0;
      const held12mo  = (indexation.asOfMs - acqTs) >= TWELVE_MONTHS_MS;
      // CPI index factor ≥ 1 (indexation only ratchets the basis up; never a loss).
      // Phase 5 — none for a lot s115-105 reaches after 2027: s114-25 in Case A, and in
      // Case B s960-275(1B) has no factor for the pre-2027 cost.
      const factor    = held12mo && !undo ? _indexFactor(lotLevel, acqMs, indexation) : 1;
      // Cash is never indexed either: ratcheting a currency balance's basis up would
      // manufacture a capital LOSS out of inflation on money that cannot have one.
      const idxBasisShare = isCash ? take : cb * fraction * (idxCountry === 'AU' ? auMul : 1);
      realizedIndexedBasisByCountry[idxCountry] += isCash ? take : idxBasisShare * factor;
      // Discountable gain (design 62 §4): EQUITY/BOND (non-collectible) lots held
      // ≥12mo from the deemed-acquisition date are eligible for the pre-2027 Division
      // 115 50% discount. Sum each such lot's per-lot floored AU gain (proceeds share
      // − AU basis share). The rates module discounts only this portion. Collectibles/
      // gold are excluded (gold is indexed, not discounted, under the reform).
      if (held12mo && !isCollectibleAllocation(h.allocation)) {
        realizedDiscountableGainByCountry[idxCountry] += Math.max(0, take - idxBasisShare);
      }
      // Phase 5 — Case A: a discount gain at the s115-115 percentage (s115-100(c)), held
      // 12 months from the original acquisition (s112-160(5)).
      if (undo && reform.caseA && held12mo && !isCash) {
        const g = take - idxBasisShare;
        if (g > 0) {
          const t = isCollectibleAllocation(h.allocation) ? collPost27 : post27;
          t.base += g; t.allowance += g * reform.fraction; anyPost27 = true;
        }
      }
      // Split the gold (collectible) slice out so the caller can index gold while
      // leaving equity's own indexed basis intact (both already counted above).
      if (isCollectibleAllocation(h.allocation)) {
        collectibleBasisByCountry[idxCountry]        += idxBasisShare;
        collectibleIndexedBasisByCountry[idxCountry] += idxBasisShare * factor;
      }
    }
    // Design 132 — the deemed sale's deferred gain on the units leaving with this take.
    const preBase = hm.costBaseByCountry?.[AU_PRE2027_KEY];
    if (preBase != null && !isCash) {
      anyDeferred = true;
      const auBase = hm.costBaseByCountry?.AU ?? (h.costBasis ?? 0);
      // Design 142 (#790) — at the lot's rate, like every AU figure: the deemed sale set
      // that rate to 30 June 2027's, so this is the deferred gain fixed in AUD that day.
      const d      = (auBase - preBase) * fraction * auMul;
      const acqMs  = h.acquisitionDateByCountry?.AU ?? _purchaseMs(h);
      const held12 = deferredAsOfMs == null || acqMs == null
        || (deferredAsOfMs - acqMs) >= TWELVE_MONTHS_MS;
      const bucket = isCollectibleAllocation(h.allocation) ? collDeferred : deferred;
      bucket.gain += d;
      if (held12 && d > 0) bucket.discountable += d;
    }
    // Signed, per-country, per-character gain (design 90 §3.1). Independent of the
    // indexation block above — same per-country basis, no CPI factor, no floor.
    //
    // Per-LOT signing is load-bearing rather than incidental: character is a property
    // of the lot, not of the disposal. A draw that consumes one lot held 8 months at a
    // loss and one held 8 years at a gain is a short-term loss AND a long-term gain,
    // and §1212(b)(1) cannot be computed from their sum. Net later, never here.
    //
    // CASH contributes exactly 0 by construction — its basis share IS its proceeds
    // (design 87 §11) — so it needs no special case, only this note explaining why the
    // zero is correct rather than a missing branch.
    if (termsOn) {
      const isColl = isCollectibleAllocation(h.allocation);
      const bucket = isColl ? collectibleGainByCountryAndTerm : realizedGainByCountryAndTerm;
      for (const c of termCountries) {
        const cb       = hm.costBaseByCountry?.[c] ?? (h.costBasis ?? 0);
        const cbShare  = isCash ? take : cb * fraction * (c === 'AU' ? auMul : c === 'US' ? usMul : 1);
        // The country's own acquisition date: the deemed one where a residency step-up
        // stamped it (AU, s855-45), else the real purchase date. Only AU steps up
        // (`residency-cost-base-policy.js`), so the US arm of this reads the true
        // acquisition date today — and stays correct if another country ever does.
        const acqTs    = h.acquisitionDateByCountry?.[c] ?? _purchaseTs(h);
        const term     = isLongTerm(c, termAsOfMs - acqTs) ? 'long' : 'short';
        bucket[c][term] += take - cbShare;
        if (c === 'US' && pficTermsOn && _isPficLot(h, securities)) {
          // The unreversed sum is USD; this tally is in the account's currency.
          const g     = take - cbShare;
          const toCcy = fraction * (usOn ? usSpot : 1);
          const unrev = Math.max(0, h.usPficUnreversed ?? 0) * toCcy;
          // #882 — the character test uses the §1296 basis, the §1001 basis plus the
          // §1296(l) step-up (Reg. §1.1296-1(d)(5) Example); the rest of g stays capital.
          const g1296 = g - Math.max(0, h.usPficStepUp ?? 0) * toCcy;
          const ord   = g1296 >= 0 ? g1296 : -Math.min(-g1296, unrev);
          const other = g1296 < 0 ? g1296 - ord : 0;
          bucket[c][term] -= ord;
          if (isColl) {
            collPficOrd += ord; collPficCap += other;
            if (term === 'long') collPficLongCap += g - ord;
          } else {
            pficOrd += ord; pficCap += other;
          }
        }
      }
    }
    // #806 — a nominal bond (s26BB); design 142 phase 4 — or a Div 230 bond (s230-15).
    if (h.allocation === ALLOCATION.BOND && isAuOrdinaryBond(h, instrumentOf(h, securities))) {
      trad ??= { proceeds: 0, basis: 0, indexedBasis: 0, discountable: 0, short: 0, long: 0 };
      const cbAu    = (h.costBaseByCountry?.AU ?? (h.costBasis ?? 0)) * fraction * auMul;
      const acqAuTs = h.acquisitionDateByCountry?.AU ?? _purchaseTs(h);
      trad.proceeds += take;
      trad.basis    += cbAu;
      if (idxCountry === 'AU') {
        const acqMs   = h.acquisitionDateByCountry?.AU ?? _purchaseMs(h);
        const held12  = (indexation.asOfMs - (acqMs ?? 0)) >= TWELVE_MONTHS_MS;
        trad.indexedBasis += cbAu * (held12 ? _indexFactor(h.acquisitionPriceLevel, acqMs, indexation) : 1);
        if (held12) trad.discountable += Math.max(0, take - cbAu);
      } else {
        trad.indexedBasis += cbAu;
      }
      if (termsOn && termCountries.includes('AU')) {
        trad[isLongTerm('AU', termAsOfMs - acqAuTs) ? 'long' : 'short'] += take - cbAu;
      }
    }
    // Design 87 G9 — the §988 principal leaving with this lot. `faceValue ?? marketValue`
    // matches `bondPrincipalUnits`; the two must agree or the amount realized on a sale
    // and the amount realized at maturity would measure different things. A PFIC bond
    // fund's share is stock, not a debt instrument, and has no principal (#883).
    if (h.allocation === ALLOCATION.BOND && h.fxBasisRate > 0 && isUsDebtLot(h, securities)) {
      const par = instrumentOf(h, securities).inflationLinked
        ? Math.max(mv, h.faceValue ?? 0)
        : (h.faceValue ?? mv);
      const parShare = par * fraction;
      if (parShare > 0) {
        s988Principal += parShare;
        s988UsdBasis  += parShare / h.fxBasisRate;
        if (s988AsOfMs != null) {
          s988Weighted += parShare * Math.max(0, s988AsOfMs - _purchaseTs(h));
        }
      }
    }
    consumed      += take;
    remaining     -= take;
    const remainingMv = mv - take;
    if (remainingMv > 0.001) {
      // par-reviewed: the FIFO partial depletes each per-country cost base by the consumed
      // fraction and re-asserts the CASH basis invariant. Par IS scaled here (design 87 G9) -
      // this was the one path that always got it right.
      const partial = {
        ...h,
        marketValue: +remainingMv.toFixed(2),
        // A CASH remainder re-asserts the invariant rather than subtracting: a stale
        // basis minus full proceeds would otherwise leave a NEGATIVE basis behind.
        costBasis:   isCash ? +remainingMv.toFixed(2)
                            : +((h.costBasis ?? 0) - basisShare).toFixed(2),
      };
      // A partly-sold bond keeps only the part of its PRINCIPAL that was not sold.
      // Carrying the whole `faceValue` through the spread — which is what happened before
      // design 87 G9 went looking — would redeem the full original par at maturity after
      // half of it had already been sold, and would double-count the same units' §988.
      //
      // design 93 §5b — on a UNITISED lot the same sentence is "it keeps the units that
      // were not sold", and par follows because `parPerUnit` never moved. `units` is set
      // from the surviving market value at the lot's own price rather than scaled by a
      // ratio, so the remainder's stored `marketValue` stays EXACTLY the proceeds
      // arithmetic's remainder and the §4.4 balance invariant is untouched by rounding.
      if (h.units != null && (h.pricePerUnit ?? 0) > 0) {
        partial.units = +(remainingMv / h.pricePerUnit).toFixed(8);
        // Only an instrument that HAS a par gets one derived. Design 94 step 3 made this
        // reachable: equity is unitised now and carries no `parPerUnit`, and the old
        // `?? 0` stamped `faceValue: 0` on every partly-sold share position — a par of
        // zero is a redemption target, not the absence of one, so `_syncBalance`'s ghost-par
        // sweep and the maturity path would both have had an opinion about a share lot.
        const par = instrumentOf(h, securities).parPerUnit;
        if (par != null) partial.faceValue = +(partial.units * par).toFixed(2);
      } else if (h.faceValue != null && mv > 0) {
        partial.faceValue = +(h.faceValue * (remainingMv / mv)).toFixed(2);
      }
      // Deplete each per-country cost base by the same consumed fraction.
      if (h.costBaseByCountry) {
        partial.costBaseByCountry = {};
        for (const c of Object.keys(h.costBaseByCountry)) {
          partial.costBaseByCountry[c] = +(h.costBaseByCountry[c] * (remainingMv / mv)).toFixed(2);
        }
      }
      // Design 150 — the remainder keeps its share of the lot's unreversed inclusions and (#882) its §1296(l) step-up.
      if (h.usPficStepUp != null) {
        partial.usPficStepUp = +(h.usPficStepUp * (remainingMv / mv)).toFixed(2);
      }
      if (h.usPficUnreversed != null) {
        partial.usPficUnreversed = +(h.usPficUnreversed * (remainingMv / mv)).toFixed(2);
      }
      newHoldings.push(partial);
    }
    // If fully consumed (remainingMv ≈ 0), the holding is dropped.
  }
  for (const c of countries) realizedBasisByCountry[c] = +realizedBasisByCountry[c].toFixed(2);
  if (idxCountry) {
    realizedIndexedBasisByCountry[idxCountry]    = +realizedIndexedBasisByCountry[idxCountry].toFixed(2);
    realizedDiscountableGainByCountry[idxCountry] = +realizedDiscountableGainByCountry[idxCountry].toFixed(2);
    collectibleBasisByCountry[idxCountry]        = +collectibleBasisByCountry[idxCountry].toFixed(2);
    collectibleIndexedBasisByCountry[idxCountry] = +collectibleIndexedBasisByCountry[idxCountry].toFixed(2);
  }
  // `termsOn`, not `termCountries` — the two are not the same test. A caller that names
  // countries but has no as-of date (`terms: { countries: [...], asOfMs: null }`) leaves
  // both tallies as `{}`, and rounding a named country's bucket then dereferenced
  // `undefined.short`. Unreachable only while every caller passed a non-null date, which
  // in two reducers was a `Date.now()` wall clock standing in for the missing one.
  if (termsOn) {
    for (const c of termCountries) {
      for (const term of ['short', 'long']) {
        realizedGainByCountryAndTerm[c][term]    = +realizedGainByCountryAndTerm[c][term].toFixed(2);
        collectibleGainByCountryAndTerm[c][term] = +collectibleGainByCountryAndTerm[c][term].toFixed(2);
      }
    }
  }
  const round = b => ({ gain: +b.gain.toFixed(2), discountable: +b.discountable.toFixed(2) });
  const roundP = b => ({ base: +b.base.toFixed(2), allowance: +b.allowance.toFixed(2) });
  return {
    // Design 143 phase 5 — present only when a Case A lot was consumed.
    ...(anyPost27 ? { post2027DiscountByCountry: { AU: roundP(post27) },
                      collectiblePost2027DiscountByCountry: { AU: roundP(collPost27) } } : {}),
    // Design 132 — present only when a stamped lot was consumed, so every other disposal's
    // result (and the action built from it) is unchanged.
    ...(anyDeferred ? { deferredGainByCountry: { AU: round(deferred) },
                        collectibleDeferredGainByCountry: { AU: round(collDeferred) } } : {}),
    ...(trad ? { traditionalSecurityByCountry: { AU: Object.fromEntries(
      Object.entries(trad).map(([k, v]) => [k, +v.toFixed(2)])) } } : {}),
    ...(pficOrd !== 0 ? { usPficOrdinary: +pficOrd.toFixed(2) } : {}),
    ...(collPficOrd !== 0 ? { collectibleUsPficOrdinary: +collPficOrd.toFixed(2) } : {}),
    ...(pficCap !== 0 ? { usPficCapital: +pficCap.toFixed(2) } : {}),
    ...(collPficCap !== 0 ? { collectibleUsPficCapital: +collPficCap.toFixed(2) } : {}),
    ...(collPficLongCap !== 0 ? { collectibleUsPficLongTermCapital: +collPficLongCap.toFixed(2) } : {}),
    realizedBasis: +realizedBasis.toFixed(2),
    realizedBasisByCountry,
    realizedIndexedBasisByCountry,
    realizedDiscountableGainByCountry,
    realizedGainByCountryAndTerm,
    collectibleGainByCountryAndTerm,
    collectibleProceeds: +collectibleProceeds.toFixed(2),
    collectibleBasis:    +collectibleBasis.toFixed(2),
    // Design 149 — the gold slice's US basis at today's rate; present only when US was tallied.
    ...(usOn ? { collectibleUsBasis: +collectibleUsBasis.toFixed(2) } : {}),
    collectibleBasisByCountry,
    collectibleIndexedBasisByCountry,
    // Null — not a zeroed object — when nothing §988 was consumed, so a caller cannot
    // mistake "no foreign bond in this disposal" for "a foreign bond that gained zero".
    // Design 87's whole failure mode is a zero that reads like a correct answer.
    section988: s988Principal > 0
      ? {
          principal:    +s988Principal.toFixed(2),
          // NOT rounded. This is a transient tally, not a state field, and rounding it
          // would make the sale trigger and the maturity trigger value the same principal
          // slightly differently — which is exactly the drift CB-38 pins.
          usdBasis:     s988UsdBasis,
          weightedDays: s988AsOfMs != null
            ? Math.round(s988Weighted / s988Principal / 86400000)
            : null,
        }
      : null,
    newHoldings,
    consumed:      +consumed.toFixed(2),
  };
}

/**
 * Is this lot a PFIC under the §1296 election (design 150)? A named read, not
 * `instrumentOf`: this runs once per consumed lot. A cash lot never is. A bond fund is
 * (#883): its share is stock, so its `fxBasisRate` carries the §1296 basis as equity's does.
 */
function _isPficLot(h, securities) {
  if (h.allocation === ALLOCATION.CASH) return false;
  return instrumentFieldOf(h, securityOf(h, securities), 'usTaxVehicle') === US_TAX_VEHICLE.PFIC_MTM;
}

/**
 * FIFO consumption — the historic entry point, now a thin wrapper over
 * `consumeHoldings` with no selection policy (⇒ purchaseDate ascending). Kept so
 * every existing caller (engine drawdown, event withdrawals, design-61 rebalance,
 * inheritance, residency cost-base) is byte-identical until it opts into a policy.
 *
 * @param {Array}  holdings
 * @param {number} amount
 * @param {{ level?: number, asOfMs: number, country: string, cpiRate?: number }|null} [indexation=null]
 */
export function consumeHoldingsFifo(holdings, amount, indexation = null) {
  return consumeHoldings(holdings, amount, { indexation });
}

/**
 * Epoch ms of a lot's `purchaseDate`, or **null when it has none** — an authored lot
 * that was never given an acquisition date, which is every lot this codebase booted
 * before the account editor could set one.
 *
 * The null is the point. `_purchaseTs` collapses it to 0 so an undated lot sorts as the
 * oldest under FIFO and clears the ≥12-month gate, which is the behaviour every caller
 * has always had. But the design-57 §6.3 CPI back-cast must NOT fire on a missing field:
 * relief follows a STATED acquisition (see `auIndexedCostBase`, which draws the same
 * line for scalar assets), and back-casting from epoch 0 would index a 1970 cost base.
 */
function _purchaseMs(h) {
  if (!h?.purchaseDate) return null;
  const t = h.purchaseDate instanceof Date
    ? h.purchaseDate.getTime()
    : new Date(h.purchaseDate).getTime();
  return Number.isNaN(t) ? null : t;
}

function _purchaseTs(h) {
  return _purchaseMs(h) ?? 0;
}

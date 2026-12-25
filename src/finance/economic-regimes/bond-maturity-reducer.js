/*
 * Copyright (c) 2026 Terry Packer.
 *
 * Licensed under the Apache License, Version 2.0 (the "License");
 * you may not use this file except in compliance with the License.
 * You may obtain a copy of the License at
 *
 *     http://www.apache.org/licenses/LICENSE-2.0
 */

import { Reducer, PRIORITY } from '../../simulation-framework/reducers.js';
import { HandlerEntry }       from '../../simulation-framework/handlers.js';
import { ReducerBuilder }     from '../../simulation-framework/builders/reducer-builder.js';
import { OneOffEvent }        from '../../simulation-framework/events/one-off-event.js';
import { ALLOCATION }         from '../holdings/allocation.js';
import { resolveYield, tipsRealYield } from './yield-curve.js';
import { _syncBalance }       from '../holdings/holding-reducers.js';
import { section988ForRedemption } from '../account-rules/bond-currency-basis.js';
import { usFxStampRate }      from '../holdings/us-fx-basis.js';
import { unitiseBond, redemptionValue, instrumentOf } from '../holdings/holding-utils.js';
import { ACCOUNT_ROLES }      from '../state/account-roles.js';
import { AU_TRADITIONAL_SECURITY_REDEMPTION, auRebaseRolledLot, auRedemptionContext,
  auRedemptionResult, isAuOrdinaryBondLot } from '../tax/au/au-bond-redemption.js';

const YEAR_MS = 365.25 * 24 * 60 * 60 * 1000;
const DAY_MS  = 24 * 60 * 60 * 1000;

/**
 * Issue #799 — the same-date order of the `BOND_MATURITY` wake. After the period advance
 * (−1), the year-open draw (−0.9) and the month-end growth, dividend and accretion bands
 * (−0.5, −0.4, −0.3), so a bond maturing on a month-end takes that month's indexation first.
 * Before everything at order 0, so the redeemed cash is there for the same day's spending,
 * paycheck and rebalance.
 */
export const BOND_MATURITY_ORDER = -0.2;

/** The dated maturity wake (issue #799). */
export const BOND_MATURITY_EVENT = 'BOND_MATURITY';

/**
 * Issue #889 — emitted when a maturity pays out as CASH (not a roll), naming the accounts
 * the cash landed in (`stateKeys`). `RebalanceToTargetReducer` reduces it to reinvest that
 * cash on the day it arrives, instead of leaving it idle until the next period-start
 * rebalance. Plans without the rebalancer reduce it with `bondRedeemedToCashRecordReducer`,
 * a no-op: the action is then a journal record of the redemption.
 */
export const BOND_REDEEMED_TO_CASH = 'BOND_REDEEMED_TO_CASH';

/** The no-op reducer for BOND_REDEEMED_TO_CASH, so a plan without a rebalancer drops nothing. */
export function bondRedeemedToCashRecordReducer() {
  const r = ReducerBuilder.noOp().name('Bond Redeemed To Cash Record').build();
  r.reducedActionTypes = [BOND_REDEEMED_TO_CASH];
  return r;
}

/**
 * BondMaturityReducer — redeems individual bonds that have reached maturity
 * (design 66 §G4, the §3 fund-vs-individual identity decision made concrete).
 *
 * An *individual bond* is a BOND holding with a non-null `maturityDate`; a bond
 * *fund* (maturityDate null) is perpetual and is never touched here.
 *
 * **When (issue #799).** A bond redeems ON its maturity date. `BondMaturityHandler` keeps
 * one `BOND_MATURITY` wake in the queue, dated at the earliest maturity still ahead, and
 * this reducer redeems on its `BOND_MATURITY_APPLY` with asOf = that date. Before #799 the
 * only trigger was the period advance, so a 15 Jan maturity paid on 1 Jul in a two-country
 * plan, and up to a year late in a single-country one, accruing coupon and indexation all
 * the while. The period advances are still reduced, at PRE_PROCESS + 3 (after
 * BondPriceAdjustReducer's mark), as a backstop for a lot the wake has not seen yet (see
 * `nextBondMaturityWakeMs`); with the wake running they normally find nothing.
 *
 * For each BOND holding whose `maturityDate <= asOf`, one of two things happens:
 *
 *  - **Redeem to cash (default).** The bond is redeemed at par: the holding is
 *    converted *in place* (same id) to a CASH holding of `marketValue = costBasis
 *    = faceValue` (return of principal). Because Phase-3 bonds are par bonds
 *    (faceValue == acquisition basis), there is no realized capital gain, so no
 *    CGT chain is needed — premium/discount market-discount tax is design 66 §G9,
 *    out of scope. The cash then earns money-market yield (design 60) and is
 *    redeployed by the normal drawdown / rebalance machinery.
 *
 *  - **Roll (opt-in, `rollAtMaturity`).** Instead of redeeming, the bond ROLLS
 *    into a fresh par bond, re-issued at the then-current market yield
 *    (`effectiveInterestRates[rateKey]`, the G1 lock-in). The roll term is:
 *      - `rollTermYears` when set (design 66 §G8) — every rung of a ladder rolls to
 *        the SAME fixed term (the ladder length), so a maturing near rung becomes the
 *        new far rung and the {1,2,…,N} spacing self-perpetuates: a full ladder;
 *      - else `maturityDate − purchaseDate` (the rung's own term) — a self-sustaining
 *        single-rung constant-maturity bond (falling back to the modified `duration`,
 *        else 5y, when no purchaseDate is stamped).
 *    `rollAtMaturity` + `rollTermYears` are preserved on the rolled bond so it keeps
 *    rolling every term.
 *
 * **A ROLL CARRIES ITS COST BASIS.** The par-bond assumption above ("faceValue ==
 * acquisition basis") no longer holds for every bond that reaches here: a ladder rebuild
 * carries the replaced sleeve's basis onto its rungs (design 62 §9.5 follow-up,
 * `ladderCarryover`), so a rung can arrive at maturity with `costBasis != faceValue`.
 * Setting the rolled bond's basis to par would erase that difference — a silent step-up
 * with no disposal, exactly the defect the carryover closed. The roll therefore keeps
 * the maturing bond's basis (and, via the spread, its per-country base and indexation
 * level), which DEFERS the discount/premium to the eventual sale instead of erasing it.
 * The holding-period clock still restarts at the roll, because the rolled bond really is
 * a new instrument. Exact treatment — market discount recognized AT maturity — is design
 * 66 §G9, still out of scope.
 *
 * The redeem-to-cash branch cannot do the same: CASH must carry `costBasis ==
 * marketValue` (design 87 §11), so a below-par basis has nowhere to live and redemption
 * still steps it to par untaxed. Closing that needs an actual disposal event, which is
 * again §G9. A rolling ladder — the only path that can produce a non-par basis today —
 * never reaches it.
 *
 * `state` accounts are scanned generically, so a matured bond in ANY account (brokerage
 * / 401k / IRA / Roth / super / au-stock) is handled with zero per-account wiring —
 * mirroring BondPriceAdjustReducer.
 *
 * **Super is the exception to both deferrals above** (design 105 §8.6). A super fund's
 * bond is on revenue account (ITAA 1997 s295-85(3)(b)(i); TOFA s230-15 for a fund of 100
 * million or more), so its maturity is a disposal whose gain or loss (redemption value −
 * cost basis) is the fund's ordinary income in that year. It is emitted as
 * SUPER_CAPITAL_GAIN `{ revenueGain }` for SuperCapitalGainApplyReducer, which taxes it at
 * 15% or disregards it in pension phase. A super roll is a redemption and a fresh purchase:
 * once its gain is booked, the rolled bond is based at par rather than carrying the old
 * basis forward.
 */
export class BondMaturityReducer extends Reducer {
  static type        = 'BondMaturityReducer';
  static description = 'Redeems matured individual bonds (maturityDate reached) at par to cash, or rolls them into a fresh par bond at the current yield when rollAtMaturity is set.';

  /**
   * @param {object} [opts]
   * @param {{ mode: string, process: object }|null} [opts.inflationExpectation=null] - how a
   *   MARKET TIPS roll reads expected inflation (design 125, `tipsExpectationSpec`); null is
   *   design 121's trailing rule.
   */
  constructor({ inflationExpectation = null } = {}) {
    super('Bond Maturity', PRIORITY.PRE_PROCESS + 3);
    this.inflationExpectation = inflationExpectation;
    this.reducedActionTypes = ['US_PERIOD_ADVANCE', 'AU_PERIOD_ADVANCE', 'BOND_MATURITY_APPLY'];
    this.generatedActionTypes = ['SUPER_CAPITAL_GAIN', AU_TRADITIONAL_SECURITY_REDEMPTION, BOND_REDEEMED_TO_CASH];
  }

  reduce(state, action, currentDate) {
    const asOfMs = asOfFor(state, action, currentDate);
    if (asOfMs == null) return this.newState(state);

    const effectiveRates = state.effectiveInterestRates ?? {};
    const yieldCurve     = state.yieldCurve ?? {};
    const accountUpdates = {};
    const s988Actions    = [];
    const securities     = state.securities ?? null;
    // Issue #889 — the accounts a maturity paid cash into, in state-key order.
    const cashKeys       = [];

    for (const key of Object.keys(state)) {
      const account = state[key];
      if (!account || !Array.isArray(account.holdings) || account.holdings.length === 0) continue;

      const hasMatured = account.holdings.some(h => isMaturedBond(h, securities, asOfMs));
      if (!hasMatured) continue;

      // Design 87 G9 — a foreign-currency bond is a DEBT INSTRUMENT (§988(c)(1)(B)(i)),
      // and its holder realizes ordinary exchange gain or loss on principal when it is
      // redeemed (Reg. §1.988-2(b)(5), the mirror of the (b)(6) obligor rule the
      // mortgage leg uses). Collected before the map so the pre-redemption holding —
      // which still carries `fxBasisRate` — is the one measured.
      for (const h of account.holdings) {
        if (isMatured(h, instrumentOf(h, securities), asOfMs)) {
          s988Actions.push(...section988ForRedemption(state, key, account, h, asOfMs));
        }
      }

      // The spot the redeemed principal is translated at — and therefore the rate at
      // which a ROLL re-acquires. Passed in rather than read inside `redeem` so the
      // realization above and the re-stamp below cannot use different rates.
      const spot = state.effectiveExchangeRates?.USD_AUD ?? null;
      // Design 149 phase 3 — the rate a roll in a non-USD brokerage is stamped at when the plan
      // measures a US person's foreign lots, so an unstamped bond's roll (a purchase) turns
      // G9 on. Null everywhere else, which leaves the roll exactly as it was.
      const usRoll = usFxStampRate(state, account);
      const isSuper = account.role === ACCOUNT_ROLES.SUPER;
      let revenueGain = 0;
      // Design 142 phase 3 (#805) — Australia's s26BB result on an AU resident's
      // foreign-currency nominal bond, measured from the same pre-redemption lot and par.
      const auCtx = isSuper ? null : auRedemptionContext(state, account);
      const au = { trad: 0, deferred: 0, deferredDiscountable: 0, hasDeferred: false, any: false };
      const nextHoldings = account.holdings.map(h => {
        const inst = instrumentOf(h, securities);
        if (!isMatured(h, inst, asOfMs)) return h;
        const out = redeem(h, inst, asOfMs, effectiveRates, yieldCurve, spot, securities, state,
          this.inflationExpectation, usRoll);
        if (auCtx && (h.marketValue ?? 0) > 0.005 && isAuOrdinaryBondLot(h, securities)) {
          const par = redemptionValue(h, securities);
          const r = auRedemptionResult(h, par, auCtx, asOfMs);
          au.any = true;
          au.trad += r.trad; au.deferred += r.deferred; au.deferredDiscountable += r.deferredDiscountable;
          au.hasDeferred ||= r.hasDeferred;
          // A roll is a redemption and a fresh purchase for Australia too.
          return h.rollAtMaturity ? auRebaseRolledLot(out, par, auCtx, state, asOfMs) : out;
        }
        if (!isSuper || (h.marketValue ?? 0) <= 0.005) return out;
        // Design 105 §8.6 — the fund's revenue gain on the matured bond, measured against
        // the SAME redemption value `redeem` just paid.
        const par = redemptionValue(h, securities);
        revenueGain += par - (h.costBasis ?? par);
        return h.rollAtMaturity ? { ...out, costBasis: par } : out;
      });
      accountUpdates[key] = _syncBalance({ ...account, holdings: nextHoldings });
      if (account.holdings.some(h => !h.rollAtMaturity && (h.marketValue ?? 0) > 0.005
          && isMatured(h, instrumentOf(h, securities), asOfMs))) {
        cashKeys.push(key);
      }
      if (au.any) {
        const trad = +au.trad.toFixed(2);
        if (trad !== 0 || au.hasDeferred) {
          s988Actions.push({
            type: AU_TRADITIONAL_SECURITY_REDEMPTION, stateKey: key,
            currency: account.currency?.code ?? account.currency ?? 'USD',
            residency: 'AU', auTraditionalGain: trad,
            ...(au.hasDeferred ? { auDeferredGain: +au.deferred.toFixed(2),
              auDeferredDiscountableGain: +au.deferredDiscountable.toFixed(2) } : {}),
          });
        }
      }
      revenueGain = +revenueGain.toFixed(2);
      if (revenueGain !== 0) {
        s988Actions.push({
          type: 'SUPER_CAPITAL_GAIN', stateKey: key,
          discountableGain: 0, otherGain: 0, capitalLoss: 0, revenueGain,
        });
      }
    }

    if (cashKeys.length > 0) s988Actions.push({ type: BOND_REDEEMED_TO_CASH, stateKeys: cashKeys });
    return this.newState(state, accountUpdates, s988Actions);
  }
}

/**
 * The instant a maturity check is made as of: the wake's own date for
 * `BOND_MATURITY_APPLY`, else the advancing country's period start.
 */
function asOfFor(state, action, currentDate) {
  if (action?.type === 'BOND_MATURITY_APPLY') {
    const when = currentDate ?? action?.date ?? null;
    const ms   = when == null ? NaN : new Date(when).getTime();
    return Number.isFinite(ms) ? ms : null;
  }
  const cc = action?.type === 'AU_PERIOD_ADVANCE' ? 'AU' : 'US';
  return state.currentPeriods?.[cc]?.startMs ?? null;
}

function toMs(d) {
  if (d == null) return null;
  const ms = d instanceof Date ? d.getTime() : new Date(d).getTime();
  return Number.isFinite(ms) ? ms : null;
}

/**
 * A rolling rung's re-issue term in ms (design 66 §G8): `rollTermYears` when the ladder
 * stamped one, else the rung's own original term, else its `duration` (5y default).
 */
function rollTermMs(h, inst, matMs) {
  if (h.rollTermYears != null) return h.rollTermYears * YEAR_MS;
  const purchaseMs = toMs(h.purchaseDate);
  if (purchaseMs != null && matMs > purchaseMs) return matMs - purchaseMs;
  return (inst.duration ?? 5) * YEAR_MS;
}

/**
 * Issue #799 — when the next `BOND_MATURITY` wake should fire, given the state at `nowMs`.
 *
 * The earliest of:
 *  - the earliest maturity strictly after `nowMs` among the BOND lots held now;
 *  - the re-issued maturity of a rung that matures at `nowMs` and rolls (the handler runs
 *    before the roll, so the rolled lot is not in `state` yet);
 *  - the first of next month (UTC).
 *
 * The month fallback is DISCOVERY: a lot bought later — a rebalance buy, a ladder build —
 * is not in this state, and the wake would otherwise sleep past it. With it, such a lot
 * pays at most a month late, and only when it was bought in the month it matures. It also
 * keeps a plan that holds no bonds yet polling, so its first purchase is found.
 *
 * @returns {number} epoch ms, always > nowMs
 */
export function nextBondMaturityWakeMs(state, nowMs) {
  const now  = new Date(nowMs);
  let next   = Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1);
  const securities = state?.securities ?? null;
  for (const key of Object.keys(state ?? {})) {
    const account = state[key];
    if (!account || !Array.isArray(account.holdings)) continue;
    for (const h of account.holdings) {
      if (!h || h.allocation !== ALLOCATION.BOND) continue;
      const inst  = instrumentOf(h, securities);
      const matMs = toMs(inst?.maturityDate);
      if (matMs == null) continue;
      let at = matMs;
      if (matMs <= nowMs) {
        if (!h.rollAtMaturity || (h.marketValue ?? 0) <= 0.005) continue;
        at = matMs + rollTermMs(h, inst, matMs);
      }
      // The queue runs on UTC days (`sim.normalizeDate` floors a date to midnight), and a
      // rung's maturity is often not a midnight: ladder terms are 365.25-day years. Waking
      // on the floored day would find the bond not yet matured and re-arm the same day
      // forever, so wake on the first midnight at or after the maturity instant.
      at = Math.ceil(at / DAY_MS) * DAY_MS;
      if (at > nowMs && at < next) next = at;
    }
  }
  return next;
}

/**
 * The first `BOND_MATURITY` wake, at the run start (issue #799). Its handler redeems
 * anything already matured and schedules the next wake; every wake after it is scheduled
 * by the one before, from state, so the chain lives in the queue and survives a snapshot.
 */
export function buildBondMaturitySeed(startDate) {
  return new OneOffEvent({
    name:    'Bond Maturity',
    type:    BOND_MATURITY_EVENT,
    date:    new Date(startDate),
    order:   BOND_MATURITY_ORDER,
    enabled: true,
    color:   '#5C6BC0',
  });
}

/**
 * Fires on a `BOND_MATURITY` wake: schedules the next wake, then emits
 * `BOND_MATURITY_APPLY` so BondMaturityReducer redeems or rolls whatever matured today.
 */
export class BondMaturityHandler extends HandlerEntry {
  static type        = 'BondMaturityHandler';
  static eventType   = BOND_MATURITY_EVENT;
  static description = 'Redeems individual bonds on their maturity date (issue #799): emits BOND_MATURITY_APPLY and schedules the next wake at the earliest maturity ahead, or the first of next month.';

  constructor() {
    super(null, 'Bond Maturity');
    this.generatedActionTypes = ['BOND_MATURITY_APPLY'];
  }

  static fromJSON(d) {
    const h = new this();
    h.id = d.id;
    return h;
  }

  call({ sim, state, date }) {
    const nowMs = new Date(date).getTime();
    if (sim && Number.isFinite(nowMs)) {
      const nextMs = nextBondMaturityWakeMs(state, nowMs);
      const endMs  = sim.simEnd ? new Date(sim.simEnd).getTime() : Infinity;
      if (nextMs <= endMs) {
        sim.schedule({
          type:  BOND_MATURITY_EVENT,
          name:  'Bond Maturity',
          date:  new Date(nextMs),
          order: BOND_MATURITY_ORDER,
        });
      }
    }
    const securities = state?.securities ?? null;
    const anyMatured = Object.keys(state ?? {}).some(k => {
      const hs = state[k]?.holdings;
      return Array.isArray(hs) && hs.some(h => isMaturedBond(h, securities, nowMs));
    });
    return anyMatured ? [{ type: 'BOND_MATURITY_APPLY' }] : [];
  }
}

/**
 * True when a holding is an individual bond that has reached maturity.
 *
 * `allocation` is the POSITION's and `maturityDate` is the INSTRUMENT's (design 94 §5.1),
 * so both have to be passed — the split runs right through this two-line predicate.
 */
/**
 * `isMatured` for a scan over every lot in the state: the allocation test runs on the
 * holding BEFORE any instrument view is built, so a non-bond lot (most of them) costs a
 * field read instead of a `{ ...holding, ...security }` merge (design 137 §5). Same
 * answer as `isMatured(h, instrumentOf(h, securities), asOfMs)`: that tests the same
 * `h.allocation` first.
 */
function isMaturedBond(h, securities, asOfMs) {
  return h?.allocation === ALLOCATION.BOND && isMatured(h, instrumentOf(h, securities), asOfMs);
}

function isMatured(h, inst, asOfMs) {
  if (!h || h.allocation !== ALLOCATION.BOND || inst?.maturityDate == null) return false;
  const matMs = inst.maturityDate instanceof Date ? inst.maturityDate.getTime() : new Date(inst.maturityDate).getTime();
  return Number.isFinite(matMs) && matMs <= asOfMs;
}

/**
 * Transform a matured bond: roll into a fresh par bond (rollAtMaturity) or redeem
 * at par to a CASH holding (default). `faceValue ?? marketValue` is the par
 * proceeds.
 */
function redeem(h, inst, asOfMs, effectiveRates, yieldCurve = {}, spot = null, securities = null, state = null,
                expectation = null, usRoll = null) {
  // A TIPS redeems at the greater of its inflation-adjusted principal (its accreted
  // marketValue) and the original face — the Treasury deflation floor (design 66
  // §G5). A zero / plain bond redeems at par (faceValue). Falls back to marketValue
  // when no faceValue is stamped.
  // A position that holds NOTHING redeems for nothing, whatever par it still claims.
  // `faceValue` is a parallel field that not every value-move path maintains, so a rung
  // drained to zero market value (a cross-border transfer sweeping the account, say) can
  // reach maturity still carrying its original par. Redeeming that par — especially
  // through the TIPS deflation floor below, which takes the MAXIMUM — mints money from a
  // position with no units in it, and `rollAtMaturity` then compounds the invention:
  // measured at $556,636 conjured across 14 empty rungs, and gross income of 1e+66 by the
  // end of the run. The floor protects the original principal of units still held; it is
  // not a claim on units already spent.
  // par-reviewed: clears a drained lot. Sets BOTH marketValue and faceValue to 0, so par
  // cannot survive units that are gone - this IS the fix, not a bypass of it. Under the
  // unitised representation (design 93 §5b) the same statement is `units: 0`, and both
  // are written so the derived and stored views agree.
  if ((h.marketValue ?? 0) <= 0.005) {
    return { ...h, marketValue: 0, faceValue: 0, ...(h.units != null ? { units: 0 } : {}) };
  }

  // design 93 §5.3 — the live bug, fixed by the representation rather than by a patch.
  //
  // A TIPS used to redeem at `max(marketValue, faceValue)`. Its `marketValue` carries
  // accumulated rate marks, and TIPS are deliberately excluded from pull-to-par (design
  // 66 §G5), so those marks NEVER wash out: the instrument redeemed for its indexed
  // principal plus whatever rate noise happened to be sitting in its price. It also
  // overloaded `faceValue` — "redemption amount" for a nominal bond, "deflation floor"
  // for a TIPS — which is defect #8.
  //
  // Under units the principal is tracked explicitly (`parPerUnit x cpiIndexRatio`) and
  // the floor compares two quantities that are both par-like. Market price does not
  // appear. `indexedRedemptionValue` returns null for a scalar holding, which keeps the
  // old expression for a bond that was never promoted — a UI preview, a unit test —
  // rather than silently redeeming it at un-indexed par.
  const par = redemptionValue(h, securities);

  if (h.rollAtMaturity) {
    // A LONE inflation-linked bond re-issues as a plain par bond (`rollsAsTips` below), so
    // its index ratio has to go with the instrument it belonged to. Carrying it through the
    // spread would park a stale 1.2 on a nominal bond — inert today, because
    // `indexedRedemptionValue` reads it only when `inflationLinked`, and exactly the kind
    // of field that stops being inert when someone later reads it. Dropped rather than
    // nulled, so a bond that never had one does not gain a key (design 93 §5a).
    // #886 — a roll is a new purchase, so the hold-to-maturity flag ends with the old bond.
    const { cpiIndexRatio: _stale, holdToMaturity: _htm, ...rolling } = h;
    const matMs      = toMs(inst.maturityDate);
    // design 66 §G8 — roll target term. A ladder rung carries `rollTermYears` (the
    // ladder length): every rung rolls into a bond of that SAME fixed term, so a
    // maturing near rung becomes the new far rung and the {1,2,…,N} spacing self-
    // perpetuates. Without it (a lone bond) fall back to the rung's OWN original term
    // (`maturityDate − purchaseDate`) — the back-compatible constant-maturity roll.
    // Shared with `nextBondMaturityWakeMs`, which schedules the rolled rung's wake.
    const termMs   = rollTermMs(h, inst, matMs);
    // design 67 — re-lock at the yield for the ROLL TERM's tenor (not a flat 5y proxy),
    // so a rung rolling into an N-year ladder bond earns the curve's N-year term premium.
    // resolveYield returns null when the anchor is absent ⇒ keep the prior couponRate.
    const rollTenorYears = termMs / YEAR_MS;
    // A LADDER rung (design 66 §G8 — `rollTermYears` set) that is inflation-linked rolls
    // into another TIPS. A TIPS ladder whose rungs came back as nominal bonds would stop
    // being a TIPS ladder within one ladder length — the opposite of §10.3's "the ladder
    // self-perpetuates" — and it is not what the instrument means. A LONE inflation-linked
    // bond keeps the pre-existing behavior (roll into a plain par bond), which is what the
    // §G5 note below is about.
    const rollsAsTips = inst.inflationLinked === true && h.rollTermYears != null;
    // A rolling TIPS never takes the NOMINAL yield: `resolveYield` reads a nominal curve
    // (design 67), and paying it on a principal that also indexes to CPI compensates for
    // inflation twice. Which REAL yield it takes is the rung's `tipsCouponMode`, stamped by
    // the ladder that built it (design 121 §8):
    //   - MARKET re-locks at the market real yield for the roll tenor — the nominal curve
    //     less the inflation expected over it (design 125) — so a TIPS ladder reprices as
    //     real rates move.
    //     Held flat, a ladder pinned at a low real yield stayed there through a decade in
    //     which nominal bonds re-locked at +7 % real.
    //   - PINNED, or no mode (a rung built before design 121, or by the account editor),
    //     keeps the contracted real yield it already carries.
    const marketReal = rollsAsTips && h.tipsCouponMode === 'MARKET' && state != null
      ? tipsRealYield(state, { rateKey: inst.rateKey, tenorYears: rollTenorYears, expectation })
      : null;
    const newCoupon = rollsAsTips
      ? (marketReal ?? inst.couponRate ?? null)
      : (resolveYield(
          { effectiveInterestRates: effectiveRates, yieldCurve },
          { rateKey: inst.rateKey, tenorYears: rollTenorYears },
        ) ?? inst.couponRate ?? null);
    // par-reviewed: the ROLL issues a different instrument: new maturity, new purchase date,
    // re-locked coupon and (for a TIPS) a re-faced par. No ratio on the old position
    // describes that.
    return {
      ...rolling,
      marketValue:  par,
      // The new bond is issued at what was actually redeemed. For a nominal bond that is
      // `faceValue` already; for a TIPS it is the INDEXED principal, so the face has to
      // move with it or the next redemption's deflation floor would be measured against a
      // decades-stale original face.
      ...(rollsAsTips ? { faceValue: par } : {}),
      // design 93 §5b — the roll IS a purchase (the class doc says so, and design 87 G9
      // re-stamps the §988 basis on exactly that reasoning), so it re-issues at par: a
      // fresh unit count against a fresh `cpiIndexRatio` of 1. That is what retires the
      // TIPS ratchet at the source rather than repairing the face afterwards — the
      // indexation earned by the OLD units was realized at redemption and is now
      // principal, so the new units start un-indexed.
      ...(h.units != null
        ? unitiseBond({ faceValue: par, inflationLinked: rollsAsTips })
        : {}),
      // Carried, not re-based at par — see the class doc. `?? par` keeps the original
      // behavior for a bond that never carried a basis at all.
      costBasis:    h.costBasis ?? par,
      couponRate:   newCoupon,           // lock in the current yield at re-issue (G1)
      // Design 128 — a LADDER rung re-issues as a bond of the roll tenor, so its issue
      // duration is that tenor, as `materializeLadder` stamps a fresh rung's. Carrying the
      // old one left a 1-year rung rolled into a 5-year bond marking (`min(duration, ttm)`)
      // as a 1-year bond for life, and kept two rolled lots that are now the same bond from
      // ever compacting. A lone bond keeps its authored duration.
      ...(h.rollTermYears != null ? { duration: +rollTenorYears.toFixed(2) } : {}),
      purchaseDate: new Date(matMs),     // the roll date is the new acquisition date
      maturityDate: new Date(matMs + termMs),
      // Roll into a fresh plain (cash-coupon) par bond — a LONE accreting instrument is
      // not re-issued as one (design 66 §G5/§G6). A ladder rung is the exception: see
      // `rollsAsTips` above. Zeros are never re-issued as zeros either way, because a
      // fresh zero would have to be priced at a discount and the roll issues at par.
      zeroCoupon:      false,
      inflationLinked: rollsAsTips,
      // Design 87 G9 — RE-STAMP the §988 basis at the roll rate. `Reg. §1.988-2(b)(5)`
      // makes an instrument's principal amount "the holder's purchase price in units of
      // nonfunctional currency", and the roll IS a purchase: the matured principal was
      // just realized above, and these units buy a different instrument at today's spot.
      // Carrying the old rate through `...h` would measure the next redemption against a
      // rate that never applied to the new bond and recognize the same currency movement
      // twice — the exact defect `blendSection988BookingRate` exists to prevent on the
      // debt leg. `?? h.fxBasisRate` keeps an authored rate alive when no spot is
      // available rather than silently discarding basis.
      //
      // Design 149 phase 3 — in a plan that stamps the bonds a run buys (`usRoll`), the roll
      // is one of them, so it is stamped even when the matured bond was not.
      fxBasisRate:     usRoll > 0 ? usRoll
        : (h.fxBasisRate == null ? null : (spot > 0 ? spot : h.fxBasisRate)),
      // Design 142 — `auFxBasisRate` rides through `...h` UNCHANGED here, like `costBasis`.
      // For an AU resident's foreign-currency nominal bond the reducer then books the AU
      // redemption and re-bases both together (`auRebaseRolledLot`); anywhere else (a TIPS,
      // a non-resident) the carried pair stays consistent.
    };
  }

  // Redeem to cash (return of principal). Clear all bond-specific fields so the
  // sleeve is a plain CASH position going forward.
  //
  // design 93 §5b — the unit fields are DROPPED rather than nulled. CASH is a scalar
  // sleeve (§6.2 mode 2), and leaving a unit count behind would let `syncHolding`
  // re-derive a cash balance from a bond's units for the rest of the run. Dropping (not
  // `: null`) because §5a's fields are assigned only when present: writing explicit nulls
  // would put four new keys on every redeemed sleeve in every fixture.
  // Design 142 — `auFxBasisRate` goes too: a cash sleeve carries no per-lot AU basis (USD
  // cash under Div 775 is #835), and dropping it keeps an unstamped plan's bytes unchanged.
  // #886 — `holdToMaturity` goes too: it has done its job, and the cash is ordinary cash.
  const { units: _u, parPerUnit: _p, pricePerUnit: _pp, cpiIndexRatio: _cpi, auFxBasisRate: _afx, holdToMaturity: _htm, ...scalar } = h;
  // par-reviewed: redemption to CASH changes the allocation and clears every bond field
  // including faceValue, so there is no par left to desynchronise.
  return {
    ...scalar,
    // Issue #887 — the lot keeps its id, which other records point at, so the label has to say
    // it is no longer the bond: cash earning interest under "TIPS Jul 2027" was read as a bond
    // that never matured.
    ...(h.label ? { label: `${h.label} (matured)` } : {}),
    allocation:     ALLOCATION.CASH,
    marketValue:    par,
    costBasis:      par,
    // Issue #799 — the cash came back on the maturity date, which is the asOf whenever the
    // dated wake redeemed it; a period-advance backstop catch still dates it there.
    purchaseDate:   new Date(toMs(inst.maturityDate) ?? asOfMs),
    rateKey:        null,
    couponRate:     null,
    duration:       null,
    maturityDate:   null,
    faceValue:      null,
    rollAtMaturity: false,
    rollTermYears:  null,
    taxExemption:   'none',
    issuingState:   null,
    // Design 87 G9/§11 — the §988 position closed when the principal was realized above,
    // and a CASH sleeve has no per-holding currency basis at all: a cash pool's basis
    // lives on the ACCOUNT (`fxBasisRate` / `fxBasisUsd`, maintained by the lot observer).
    // Leaving a stale per-holding rate here would be a second, contradictory basis for the
    // same money — [[cash-sleeve-has-no-capital-gain]] one field over.
    fxBasisRate:     null,
    zeroCoupon:      false,
    inflationLinked: false,
  };
}

/**
 * Design 135 §3.3 — a FORWARD-FILL ladder: an account whose bond purchases become dated rungs
 * at the far end of a rolling window, each sized to a fixed REAL amount.
 *
 * Authored on the account as `forwardLadder`:
 *
 *   { years: N, annualReal: A, paymentDates: ['01-15', '07-15'], inflationLinked: true,
 *     priceIndex: 'US', rateKey: 'FIXED_INCOME_US', taxExemption: 'state', startDate?: 'YYYY-MM-DD',
 *     endDate?: 'YYYY-MM-DD',   // design 151 §17: no rung matures after it (the plan's horizon)
 *     coveredBy?: [stateKey],    // dates another ladder already holds a rung on are not gaps
 *     netOfSocialSecurity?: true } // design 151 §17: each date wants A less the SS paid then
 *
 * The window is the N calendar years AFTER the purchase year. Each payment date in it wants
 * A / (dates a year) in sim-start money × the CPI level of `priceIndex` now. A purchase lists
 * the dates whose rungs hold less than that, fills them NEAREST FIRST (after a pause the first
 * refill rebuilds the year the household spends soonest; in steady state the only gap is the
 * far year, so it buys exactly that), and leaves anything it cannot place as CASH in the
 * account, which the paycheck spends. It never over-buys a date and never piles money onto
 * the farthest one.
 *
 * The current calendar year is deliberately NOT in the window: its rungs were bought a year
 * earlier as the window's nearest year, and a plan that starts with no rung for it (funding
 * the first year from cash) must not have that year bought ahead of the far one.
 *
 * Rungs are par lots at the market yield for their own tenor (`_slotLot`, design 128), TIPS
 * at the market REAL yield, and they do not roll: a matured rung becomes cash and is spent.
 */
import { ALLOCATION } from '../holdings/allocation.js';
import { RATE_KEYS }  from '../economic-regimes/rate-keys.js';
import { RATE_KEY_META } from '../economic-regimes/rate-keys.js';
import { _slotLot, _freshLotId } from './bond-ladder-reducer.js';
import { instrumentOf, redemptionValue } from '../holdings/holding-utils.js';
import { monthIndex, claimMonthOf, ownFactor } from '../account-rules/us/us-social-security-rules.js';

const YEAR_MS = 365.25 * 24 * 60 * 60 * 1000;
const DAY_MS  = 24 * 60 * 60 * 1000;
const MMDD_RE = /^(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/;

/**
 * A date already holding a rung is topped up only when it is short by more than this share of
 * its want. A rung's indexation is credited in arrears (monthly accretion) while its want moves
 * with the CPI level at once, so without a floor every refill would buy a sliver of every date.
 */
export const DEFAULT_MIN_TOP_UP = 0.05;

const err = (msg) => { throw new Error(`forwardLadder: ${msg}`); };

/**
 * Validate and fill defaults. Throws on a bad spec, so a typo fails at compile time rather
 * than as a ladder that silently buys nothing.
 *
 * @param {object} raw
 * @param {{ country?: string }} [account] - the account's country, for the defaults
 * @returns {object|null} the normalized spec, or null when `raw` is null
 */
export function normalizeForwardLadder(raw, { country = 'US' } = {}) {
  if (raw == null) return null;
  if (typeof raw !== 'object' || Array.isArray(raw)) err('must be an object');
  const cc = String(raw.priceIndex ?? (country === 'AU' ? 'AU' : 'US')).toUpperCase();
  if (!['US', 'AU'].includes(cc)) err(`priceIndex must be US or AU, got ${JSON.stringify(raw.priceIndex)}`);
  const years = Number(raw.years);
  if (!Number.isInteger(years) || years < 1 || years > 30) err(`years must be a whole number 1–30, got ${JSON.stringify(raw.years)}`);
  const annualReal = Number(raw.annualReal);
  if (!Number.isFinite(annualReal) || annualReal <= 0) err(`annualReal must be a positive amount, got ${JSON.stringify(raw.annualReal)}`);
  const dates = raw.paymentDates ?? ['01-15', '07-15'];
  if (!Array.isArray(dates) || dates.length === 0 || dates.length > 12) err('paymentDates must list 1–12 MM-DD dates');
  for (const d of dates) if (typeof d !== 'string' || !MMDD_RE.test(d)) err(`paymentDates entry ${JSON.stringify(d)} is not MM-DD`);
  if (new Set(dates).size !== dates.length) err('paymentDates repeats a date');
  const rateKey = raw.rateKey ?? (country === 'AU' ? RATE_KEYS.FIXED_INCOME_AU : RATE_KEYS.FIXED_INCOME_US);
  if (!RATE_KEY_META[rateKey]) err(`rateKey '${rateKey}' is not a rate key`);
  const minTopUp = raw.minTopUp == null ? DEFAULT_MIN_TOP_UP : Number(raw.minTopUp);
  if (!Number.isFinite(minTopUp) || minTopUp < 0 || minTopUp >= 1) err(`minTopUp must be a fraction in [0, 1), got ${JSON.stringify(raw.minTopUp)}`);
  let startDate = null;
  if (raw.startDate != null) {
    const t = Date.parse(raw.startDate);
    if (!Number.isFinite(t)) err(`startDate is not a date: ${JSON.stringify(raw.startDate)}`);
    startDate = new Date(t).toISOString().slice(0, 10);
  }
  // Design 151 §17 — the mirror of `startDate`: no rung matures after it. For a die-with-zero
  // plan it is the horizon; a rung maturing after it is money the plan never spends.
  let endDate = null;
  if (raw.endDate != null) {
    const t = Date.parse(raw.endDate);
    if (!Number.isFinite(t)) err(`endDate is not a date: ${JSON.stringify(raw.endDate)}`);
    endDate = new Date(t).toISOString().slice(0, 10);
    if (startDate && endDate <= startDate) err(`endDate ${endDate} is not after startDate ${startDate}`);
  }
  let coveredBy = null;
  if (raw.coveredBy != null) {
    if (!Array.isArray(raw.coveredBy) || raw.coveredBy.some(k => typeof k !== 'string' || !k)) {
      err('coveredBy must list account state keys');
    }
    if (raw.coveredBy.length) coveredBy = [...new Set(raw.coveredBy)];
  }
  // Design 151 §17 — a floor ladder that does not buy the part of the floor Social Security
  // pays. US benefits, so a US-indexed ladder only. Written only when set.
  if (raw.netOfSocialSecurity != null && typeof raw.netOfSocialSecurity !== 'boolean') {
    err(`netOfSocialSecurity must be true or false, got ${JSON.stringify(raw.netOfSocialSecurity)}`);
  }
  const netOfSs = raw.netOfSocialSecurity === true;
  if (netOfSs && cc !== 'US') err('netOfSocialSecurity needs priceIndex US: the benefit is a US-indexed real amount');
  const out = {
    years, annualReal, paymentDates: [...dates].sort(), priceIndex: cc, minTopUp,
    ...(startDate ? { startDate } : {}),
    ...(endDate ? { endDate } : {}),
    ...(coveredBy ? { coveredBy } : {}),
    ...(netOfSs ? { netOfSocialSecurity: true } : {}),
    inflationLinked: raw.inflationLinked !== false,
    rateKey,
    taxExemption: raw.taxExemption ?? (country === 'AU' ? 'none' : 'state'),
  };
  if (!['state', 'none', 'federal', 'both'].includes(out.taxExemption)) {
    err(`taxExemption '${out.taxExemption}' is unknown`);
  }
  return out;
}

/**
 * The window's payment dates after `purchaseMs`: every authored MM-DD in calendar years
 * y+1 … y+N, as UTC midnight (a maturity is a date, and #799's wake runs at midnight).
 *
 * @returns {Array<number>} ascending ms
 */
export function forwardLadderDates(spec, purchaseMs) {
  const y = new Date(purchaseMs).getUTCFullYear();
  // `startDate`: no rung matures before it. The case it exists for is a ladder that takes over
  // from another one (a domestic linker ladder after a move): the years the old ladder already
  // covers must not be bought a second time, nearest-first.
  const from = spec.startDate ? Date.parse(spec.startDate) : -Infinity;
  const to   = spec.endDate   ? Date.parse(spec.endDate)   : Infinity;
  const out = [];
  for (let yr = y + 1; yr <= y + spec.years; yr++) {
    for (const md of spec.paymentDates) {
      const [mm, dd] = md.split('-').map(Number);
      const ms = Date.UTC(yr, mm - 1, dd);
      if (ms >= from && ms <= to) out.push(ms);
    }
  }
  return out;
}

const sameDay = (a, b) => Math.floor(a / DAY_MS) === Math.floor(b / DAY_MS);
const msOf = (d) => (d == null ? null : (d instanceof Date ? d.getTime() : new Date(d).getTime()));

/**
 * What each window date still wants, in the account's currency: its real share × the price
 * level now, less what the BOND lots already maturing that day will PAY then.
 *
 * Issue #895 — what a lot pays is its principal, not its price. A bond with a coupon below the
 * market yield trades under par and still returns its whole principal, so measured by price the
 * date looked short and was bought twice; a premium bond looked fuller than it is. For an
 * inflation-linked lot the principal is `redemptionValue`: par × its index ratio today, not below
 * par. That is in today's money, as the want is. A rung this ladder bought is a par bond, so its
 * principal is its price until rates move, and a rate move no longer makes a date look short.
 *
 * Coupons are not counted. They arrive on other dates, and the paycheck spends them as cash.
 */
export function forwardLadderGaps(holdings, spec, { purchaseMs, priceLevel, securities = null, coveredMs = null, state = null }) {
  // Design 151 §17 — per date, net of the Social Security in payment then (sim-start money).
  const shareAt = (ms) => (Math.max(0, spec.annualReal - (spec.netOfSocialSecurity ? socialSecurityRealAt(state, ms, priceLevel) : 0))
    / spec.paymentDates.length) * priceLevel;
  // A lot's maturity is an INSTRUMENT field (design 94 §5.2): read through `instrumentOf`, so a
  // lot that references a security takes the security's date.
  const bonds = (holdings ?? [])
    .filter(h => h?.allocation === ALLOCATION.BOND)
    .map(h => ({ h, maturityMs: msOf(instrumentOf(h, securities)?.maturityDate) }))
    .filter(x => x.maturityMs != null);
  return forwardLadderDates(spec, purchaseMs).map((ms) => {
    const share = shareAt(ms);
    // `coveredBy`: another ladder already holds a rung maturing that day, so the date is not
    // this ladder's to fill. Existence, not value, because the other ladder may hold another
    // currency or another price index; topping it up is its own ladder's job.
    if (coveredMs?.some(c => sameDay(c, ms))) return { maturityMs: ms, want: share, held: 0, gap: 0, coveredBy: true };
    const held = bonds.filter(x => sameDay(x.maturityMs, ms)).map(x => x.h)
      // A drained lot keeps its face; it pays nothing.
      .reduce((s, h) => s + ((h.marketValue ?? 0) > 0.005 ? redemptionValue(h, securities) : 0), 0);
    const short = Math.max(0, share - held);
    // An EMPTY date is always a gap; a held one only past the top-up floor.
    const gap = (held > 0 && short <= (spec.minTopUp ?? DEFAULT_MIN_TOP_UP) * share) ? 0 : short;
    return { maturityMs: ms, want: share, held, gap };
  });
}

/**
 * Design 151 §17 — the household's annual Social Security in payment on `ms`, in sim-start
 * (real) money: each living person's own benefit (PIA × the own-claim factor) from their claim
 * month on, as the AMORTIZED rule values it (`socialSecurityPv`). The spousal top-up and the
 * survivor benefit are not counted, so the ladder errs toward buying MORE floor, not less.
 * The PIA in state is indexed with US prices, so it is divided back by the ladder's US level.
 */
export function socialSecurityRealAt(state, ms, priceLevel) {
  if (!state?.people || !(priceLevel > 0)) return 0;
  const mi = monthIndex(ms);
  let annual = 0;
  for (const person of Object.values(state.people)) {
    const pia = person?.socialSecurityMonthly ?? 0;
    if (!(pia > 0) || !person.birthDate) continue;
    const entitledMi = claimMonthOf(person);
    if (mi < entitledMi) continue;
    annual += 12 * pia * ownFactor(person.birthDate, entitledMi);
  }
  return annual / priceLevel;
}

/** Dates another ladder (`spec.coveredBy`) holds a live rung on, as ms. */
function coveredDates(spec, state) {
  return (spec.coveredBy ?? []).flatMap(k => (state?.[k]?.holdings ?? [])
    .filter(h => h?.allocation === ALLOCATION.BOND && (h.marketValue ?? 0) > 0.005)
    .map(h => msOf(instrumentOf(h, state?.securities ?? null)?.maturityDate))
    .filter(ms => ms != null));
}

const levelFor = (spec, state) => state?.cpiAccumulator?.[spec.priceIndex] ?? state?.inflationAccumulator?.[spec.priceIndex] ?? 1;

/**
 * What a purchase at `purchaseMs` could place in `stateKey`'s forward ladder: the sum of its
 * window's gaps, in the account's currency. A refill is capped at this, so it never sells more
 * than the ladder can hold.
 */
export function forwardLadderCapacity(state, stateKey, purchaseMs) {
  const acct = state?.[stateKey];
  const spec = acct?.forwardLadder;
  if (!spec) return Infinity;
  return +forwardLadderGaps(acct.holdings ?? [], spec, { purchaseMs, priceLevel: levelFor(spec, state),
    securities: state?.securities ?? null, coveredMs: coveredDates(spec, state), state })
    .reduce((s, g) => s + g.gap, 0).toFixed(2);
}

/**
 * Spend `amount` on the window's gaps, nearest first. Returns the holdings with the new rungs
 * and the `leftover` it could not place, which the caller credits to the account's CASH sleeve
 * (the paycheck spends it) through its ordinary credit path.
 *
 * @param {Array<object>} holdings
 * @param {number} amount - cash spent, in the account's currency
 * @param {object} spec   - a normalized `forwardLadder`
 * @param {object} opts   - `{ state, stateKey, purchaseMs, acquisitionPriceLevel, inflationExpectation,
 *                          auFxRate, usFxRate }` (`auFxRate`: design 142, the AUD rate of this
 *                          purchase; `usFxRate`: design 149 phase 3, its USD rate for G9)
 * @returns {{ holdings: Array<object>, leftover: number }}
 */
export function buyForward(holdings, amount, spec, { state = null, stateKey = 'ladder', purchaseMs,
  acquisitionPriceLevel = null, inflationExpectation = null, auFxRate = null, usFxRate = null } = {}) {
  let left = +(+amount).toFixed(2);
  if (!(left > 0.005) || purchaseMs == null) return { holdings, leftover: Math.max(0, left) };
  const level = levelFor(spec, state);
  const intent = {
    rungs: 1, spacingYears: 1, roll: false,
    taxExemption: spec.taxExemption, inflationLinked: spec.inflationLinked,
    tipsCouponMode: spec.inflationLinked ? 'MARKET' : null,
    couponRate: null, rateKey: spec.rateKey, inflationExpectation,
  };
  const coveredMs = coveredDates(spec, state);
  let out = [...holdings];
  for (const g of forwardLadderGaps(holdings, spec, { purchaseMs, priceLevel: level, securities: state?.securities ?? null, coveredMs, state })) {
    if (!(left > 0.005)) break;
    const face = +Math.min(left, g.gap).toFixed(2);
    if (!(face > 0.005)) continue;
    const slot = { m: 0, maturityMs: g.maturityMs, tenorYears: (g.maturityMs - purchaseMs) / YEAR_MS };
    const iso = new Date(g.maturityMs).toISOString().slice(0, 10);
    out = [...out, _slotLot({
      id: _freshLotId(out, `fwd-${stateKey}-${iso}-${purchaseMs}`),
      face, slot, intent, state, purchaseMs,
      costBasis: face, acquisitionPriceLevel, auFxRate, usFxRate,
      label: 'Forward ladder',
    })];
    left = +(left - face).toFixed(2);
  }
  return { holdings: out, leftover: left > 0.005 ? left : 0 };
}

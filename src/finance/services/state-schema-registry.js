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

import {countryForCurrency, currencyForCountry} from "../country-codes.js";

/**
 * Descriptor for how a state field value should be interpreted and displayed.
 * Used by the display layer to format raw numbers with the right currency,
 * unit, or precision — without baking that context into raw journal data.
 */
export class ParameterValueType {
  constructor(kind, options = {}) {
    this.kind         = kind;
    this.currencyCode = options.currencyCode ?? null; // string|null — for kind 'currency'
    this.precision    = options.precision    ?? 2;    // number      — for kind 'decimal'
    // A non-numeric field whose value says what the plan is doing NOW (residency, the
    // current tax period). The State panel keeps these visible when it hides text rows
    // (design 101 §9.5); every other text leaf is identity or config.
    this.status       = options.status       ?? false;
    // Money only. `priceIndex` names the accumulator a real display divides by when it
    // is not the shown currency's country: 'RESIDENCE' for the household's expense
    // figure, which is indexed at the residence country's rate. `fxAt: 'anchor'`
    // converts at the expense re-basing (anchor) rate rather than spot, the rate a
    // RESIDENCE expense figure was re-based at. Both null/'spot' for every other field.
    this.priceIndex   = options.priceIndex   ?? null;
    this.fxAt         = options.fxAt         ?? 'spot';
  }

  /**
   * @param {?string} [code]
   * @param {{ priceIndex?: ?string, fxAt?: 'spot'|'anchor' }} [opts]  see the constructor
   */
  static currency(code = null, { priceIndex = null, fxAt = 'spot' } = {}) {
    return new ParameterValueType('currency', { currencyCode: code, priceIndex, fxAt });
  }

  /** The household expense figure in the units RESIDENCE mode keeps it in (base USD at the anchor). */
  static expenseFigure(code = 'USD', fxAt = 'anchor') {
    return ParameterValueType.currency(code, { priceIndex: 'RESIDENCE', fxAt });
  }

  /** The display-hop options this type asks for (spread into presentForDisplay's opts). */
  displayOpts() {
    const o = {};
    if (this.priceIndex)        o.priceIndex = this.priceIndex;
    if (this.fxAt === 'anchor') o.fxAt = 'anchor';
    return o;
  }
  /** An annual rate or return as a fraction (0.0715); shown as a percentage. */
  static rate()                { return new ParameterValueType('rate'); }
  /** An FX multiplier (1.55 AUD per USD). Never a percentage (design 101 R-2). */
  static fxRate()              { return new ParameterValueType('fxRate'); }
  static percentage()          { return new ParameterValueType('percentage'); }
  static integer()             { return new ParameterValueType('integer'); }
  /** A calendar or fiscal year: an integer shown without a thousands separator. */
  static year()                { return new ParameterValueType('year'); }
  static decimal(precision=2)  { return new ParameterValueType('decimal', { precision }); }
  static boolean()             { return new ParameterValueType('boolean', { status: true }); }
  /** A Date instance, or epoch milliseconds (the `…Ms` fields). Not chartable. */
  static date()                { return new ParameterValueType('date'); }
  static text({ status = false } = {}) { return new ParameterValueType('text', { status }); }
  static metric()              { return new ParameterValueType('metric'); }
  /** A 100-based index level (design 101 §6): unitless, shown as `142.7`. */
  static index()               { return new ParameterValueType('index'); }
  static unknown()             { return new ParameterValueType('unknown'); }
}

/** Kinds whose numbers are positions or labels, not quantities: a line over time means nothing. */
/**
 * Money a loan payment stamps on the loan's state entry (design 113), in the loan's
 * currency. Exported for the property-synthesized loan, which is never an Account.
 */
export const LOAN_MONEY_STAMPS = Object.freeze([
  'postIoPrincipal', 'postFixedPrincipal', 'fixedExtraYtd',
  'paymentSchedule.principal', 'paymentSchedule.payment', 'paymentSchedule.extra',
]);

const NON_CHARTABLE_KINDS = new Set(['date', 'year']);

/**
 * The household expense figure and every state field held in its units: indexed at the
 * residence country's rate (inflationAccumulator.RESIDENCE) and, under RESIDENCE
 * denomination, re-based at the anchor rather than converted at spot.
 * AmortizedSpendingReducer's `resources`, `targetMonthly` and `monthly` are converted
 * into these units by usdToExpenseUnits, so they belong here too.
 */
export const EXPENSE_FIGURE_PATHS = Object.freeze([
  'monthlyExpenses', 'expenses.essential', 'expenses.discretionary',
  'amortizedSpending.resources', 'amortizedSpending.targetMonthly', 'amortizedSpending.monthly',
  'percentOfWealth.rawMonthly', 'percentOfWealth.targetMonthly', 'percentOfWealth.monthly',
]);

/**
 * Canonicalise the State panel's id-addressed array segments (`holdings[id=h1]`,
 * design 31 R11.3) to plain dotted segments (`holdings.h1`), so a glob written
 * against the positional path (`*.holdings.*.marketValue`) matches both.
 */
function _canonicalPath(path) {
  return path.includes('[') ? path.replace(/\[[^=\]]+=([^\]]+)\]/g, '.$1') : path;
}

function _globToRegex(glob) {
  // Escape regex special chars (but not *)
  const escaped = glob.replace(/[.+^${}()|[\]\\]/g, '\\$&');
  // ** before * to avoid double-replace
  const pattern = escaped.replace(/\*\*/g, '.+').replace(/\*/g, '[^.]+');
  return new RegExp(`^${pattern}$`);
}

/**
 * Default income currency for a person — derived from residency, then first
 * citizenship, falling back to USD. Used when a person carries no explicit
 * wageCurrency / ssCurrency.
 */
function _personDefaultCurrency(person) {
  return currencyForCountry(person?.residency)
    ?? currencyForCountry(person?.citizen?.[0])
    ?? 'USD';
}

/**
 * The undisambiguated display label for a record (design 70) — the rule lifted
 * out of journal-report-plugin's private `_accountLabel` so the state panel, the
 * journal rows, and the facet dropdown all read a record identically:
 * `${country} ${name}`, e.g. 'US Marge IRA'. Falls back to the stateKey when the
 * record is nameless, which keeps the label non-empty (and unique).
 */
function _baseLabel(rec, stateKey) {
  const name    = rec.name || stateKey;
  // A name that already leads with its country ("AU Savings") keeps it once.
  const country = rec.country && !name.startsWith(`${rec.country} `) ? `${rec.country} ` : '';
  return `${country}${name}`.trim();
}

/**
 * Currency symbol for a code, e.g. 'USD' → '$', 'AUD' → 'A$'. Memoized: a real chart
 * calls the display hop once per plotted point per frame (design 79 §5), and building
 * an Intl formatter each time dominated that loop.
 */
const _SYMBOLS = new Map();
function _currencySymbol(code) {
  if (!code) return '$';
  let symbol = _SYMBOLS.get(code);
  if (symbol === undefined) {
    try {
      symbol = new Intl.NumberFormat('en-US', { style: 'currency', currency: code })
        .formatToParts(0).find(p => p.type === 'currency')?.value ?? '$';
    } catch { symbol = '$'; }
    _SYMBOLS.set(code, symbol);
  }
  return symbol;
}

function _fmt(vt, value) {
  if (value == null) return '—';
  switch (vt.kind) {
    case 'currency': {
      if (typeof value !== 'number') return String(value);
      if (vt.currencyCode) {
        return new Intl.NumberFormat('en-US', { style: 'currency', currency: vt.currencyCode }).format(value);
      }
      return value.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    }
    case 'rate':
      return typeof value === 'number'
        ? `${(value * 100).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 3 })}%`
        : String(value);
    case 'fxRate':
      return typeof value === 'number'
        ? value.toLocaleString('en-US', { minimumFractionDigits: 4, maximumFractionDigits: 4 })
        : String(value);
    case 'percentage':
      return typeof value === 'number' ? `${(value * 100).toFixed(2)}%` : String(value);
    case 'integer':
    case 'metric':
      return typeof value === 'number' ? Math.round(value).toLocaleString('en-US') : String(value);
    case 'year':
      return typeof value === 'number' ? String(Math.round(value)) : String(value);
    case 'index':
      return typeof value === 'number'
        ? value.toLocaleString('en-US', { minimumFractionDigits: 1, maximumFractionDigits: 2 })
        : String(value);
    case 'decimal':
      return typeof value === 'number'
        ? value.toLocaleString('en-US', { minimumFractionDigits: vt.precision, maximumFractionDigits: vt.precision })
        : String(value);
    case 'boolean':
      return String(value);
    case 'date':
      if (value instanceof Date) return value.toISOString().slice(0, 10);
      return typeof value === 'number' ? new Date(value).toISOString().slice(0, 10) : String(value);
    case 'text':
    case 'unknown':
    default:
      return typeof value === 'number'
        ? value.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
        : String(value);
  }
}

/**
 * Maps state field paths to ValueType descriptors so the display layer can
 * format raw journal values with correct currency, unit, and precision.
 *
 * Resolution order: exact path → first matching glob pattern → unknown.
 * registerAccount() stamps exact paths from a stamped Account, overriding
 * any glob pattern for that account's fields.
 *
 * Usage:
 *   registry.registerPattern('effectiveExchangeRates.*', ParameterValueType.rate());
 *   registry.registerPattern('*.balance', ParameterValueType.currency());
 *   registry.registerAccount('usSavingsAccount', account); // exact → currency('USD')
 *   registry.format('usSavingsAccount.balance', 50000);    // → '$50,000.00'
 */
export class StateSchemaRegistry {
  constructor() {
    this._exact    = new Map(); // path → ParameterValueType
    this._patterns = [];       // [{ glob, re, vt }] ordered by registration
    this._mirrors  = [];       // prefixes whose subtree copies top-level fields (registerMirrorPrefix)

    // Display-currency conversion wiring (design 10 §Phase 4). Injected by the
    // app layer; duck-typed so this finance-layer class needs no UI imports.
    this._displaySettings    = null; // { get displayCurrency }
    this._currencyConverter  = null; // CurrencyConverter
    this._rateStateProvider  = null; // () => state snapshot carrying effectiveExchangeRates
    this._priceLevelSource   = null; // { levelAt(ts, cc) } — dated price levels (design 79)
    this._warnedCodeless     = new Set(); // paths already warned about (dev)

    // Display-name resolution (design 70). Records are captured verbatim as they
    // register; the human labels are derived lazily (below) because
    // collision-only disambiguation can only be decided once every record —
    // including the persons whose names disambiguate them — has registered.
    this._displayRecords = new Map(); // stateKey → { name, kind, country, ownerId }
    this._personNames    = new Map(); // person id → name
    this._labels         = null;      // lazy stateKey → label; null = needs rebuild

    // ── Glob patterns ─────────────────────────────────────────────────────────
    this.registerPattern('*.balance',           ParameterValueType.currency());
    this.registerPattern('*.contributionBasis', ParameterValueType.currency());
    this.registerPattern('*.earningsBasis',     ParameterValueType.currency());
    this.registerPattern('*.derivedIncomeBasis', ParameterValueType.currency());
    // Issue #304 — the year-end balance next year's RMD is figured on (RmdBasisRecordReducer).
    this.registerPattern('*.rmdBasis.year',     ParameterValueType.year());
    this.registerPattern('*.rmdBasis.balance',  ParameterValueType.currency());
    // Design 105 — a super fund's income-year CGT tally (SuperCapitalGainApplyReducer).
    this.registerPattern('*.capitalGainsYTD.fy',               ParameterValueType.year());
    this.registerPattern('*.capitalGainsYTD.discountableGain', ParameterValueType.currency());
    this.registerPattern('*.capitalGainsYTD.otherGain',        ParameterValueType.currency());
    this.registerPattern('*.capitalGainsYTD.capitalLoss',      ParameterValueType.currency());
    this.registerPattern('*.capitalGainsYTD.carriedLoss',      ParameterValueType.currency());
    this.registerPattern('*.capitalGainsYTD.netGain',          ParameterValueType.currency());
    this.registerPattern('*.capitalGainsYTD.revenueGain',      ParameterValueType.currency());
    // A preserved MSBS employer benefit (design 119 §6.4): the two parts, the AU CPI level
    // r 61A last indexed to, and the funded part's mix weights.
    this.registerPattern('*.employerBenefit.funded',             ParameterValueType.currency());
    this.registerPattern('*.employerBenefit.unfunded',           ParameterValueType.currency());
    this.registerPattern('*.employerBenefit.cpiPeak',            ParameterValueType.decimal(4));
    this.registerPattern('*.employerBenefit.fundedAllocation.*', ParameterValueType.rate());
    this.registerPattern('*.employerBenefit.electedMs',          ParameterValueType.date());
    // …and its pension once elected (phase 5).
    this.registerPattern('*.pension.annual',               ParameterValueType.currency());
    this.registerPattern('*.pension.reversionAnnual',      ParameterValueType.currency());
    this.registerPattern('*.pension.taxedShare',           ParameterValueType.rate());
    this.registerPattern('*.pension.startMs',              ParameterValueType.date());
    this.registerPattern('*.pension.cpiPeak',              ParameterValueType.decimal(4));
    this.registerPattern('*.pension.fullRatePaymentsLeft', ParameterValueType.integer());
    this.registerPattern('*.pensionShare',                 ParameterValueType.rate());
    this.registerPattern('auPersonSuperStreamYTD.*.*',     ParameterValueType.currency('AUD'));
    this.register('auSuperLumpSumTaxYTD',                  ParameterValueType.currency('AUD'));
    // Per-country residency cost-base step-up / per-lot AU cost base (design 36 §12.2).
    this.registerPattern('*.costBaseStepUpByCountry.*',   ParameterValueType.currency());
    this.registerPattern('*.holdings.*.costBaseByCountry.*', ParameterValueType.currency());
    this.registerPattern('*.minimumBalance',    ParameterValueType.currency());
    this.registerPattern('metrics.*',           ParameterValueType.metric());
    // Money metrics are aggregates in the USD base currency (computeNetWorth /
    // computeNetLiquidity). Type them as currency so the display layer converts
    // them (design 10 §Phase 4); exact paths override the generic metrics.* glob.
    this.register('metrics.netWorth',     ParameterValueType.currency('USD'));
    this.register('metrics.netLiquidity', ParameterValueType.currency('USD'));
    // Design 88 D7: the disclosure twin of netWorth — published only on plans that
    // hold a speculative asset, but registered unconditionally so it formats as money
    // the moment it appears rather than rendering as a bare number.
    this.register('metrics.netWorthInclSpeculative', ParameterValueType.currency('USD'));
    // Design 119 §6.4 — the MSBS unfunded employer benefit, beside net worth, not in it.
    this.register('metrics.msbsUnfundedBenefit', ParameterValueType.currency('USD'));
    // After-tax re-priced aggregates (design/40) — USD-normalized like the above.
    this.register('metrics.afterTaxNetWorth',     ParameterValueType.currency('USD'));
    this.register('metrics.afterTaxNetLiquidity', ParameterValueType.currency('USD'));
    // Lifetime running accumulators, USD-normalized (design 38 §5). Exact paths
    // so the chart/state-panel format them as money.
    this.register('cumulativeTaxesPaid',   ParameterValueType.currency('USD'));
    this.register('cumulativeConsumption', ParameterValueType.currency('USD'));
    // CRRA running utility of consumption (design 39 §4) — a unitless utility sum.
    this.register('cumulativeConsumptionUtility', ParameterValueType.decimal(2));

    // Design 134 — the farm ledger's state (`farm-classes.js`). Bushels are counts, not money.
    this.register('farm.cropYear',                       ParameterValueType.year());
    this.registerPattern('farm.cash.*',                  ParameterValueType.currency());
    this.registerPattern('farm.contracted.*',            ParameterValueType.decimal(0));
    this.registerPattern('farm.pools.*.bushels',         ParameterValueType.decimal(0));
    this.registerPattern('farm.pools.*.harvested',       ParameterValueType.decimal(0));
    this.registerPattern('farm.pools.*.cropYear',        ParameterValueType.year());
    this.registerPattern('farm.pools.*.enteredMs',       ParameterValueType.date());
    this.registerPattern('farm.receivables.*.amount',    ParameterValueType.currency());
    this.registerPattern('farm.receivables.*.bushels',   ParameterValueType.decimal(0));
    this.registerPattern('farm.receivables.*.cropYear',  ParameterValueType.year());

    // Holdings (design 25 §5.6). Per-account exact paths take precedence
    // when an account stamps them with its specific currency; globs cover
    // anything the per-account stamp misses.
    this.registerPattern('*.holdings.*.marketValue', ParameterValueType.currency());
    this.registerPattern('*.holdings.*.costBasis',   ParameterValueType.currency());
    this.registerPattern('*.holdings.*.allocation',  ParameterValueType.text());
    this.registerPattern('*.holdings.*.rateKey',     ParameterValueType.text());
    this.registerPattern('*.holdings.*.label',       ParameterValueType.text());
    this.registerPattern('*.holdings.*.purchaseDate', ParameterValueType.date());
    this.registerPattern('*.holdings.*.dividendYield',       ParameterValueType.rate());
    this.registerPattern('*.holdings.*.couponRate',          ParameterValueType.rate());
    this.registerPattern('*.holdings.*.duration',            ParameterValueType.decimal(2));
    this.registerPattern('*.holdings.*.appreciationSchedule', ParameterValueType.unknown());

    // ── FX rate/fee maps ──────────────────────────────────────────────────────
    this.registerPattern('baseExchangeRates.*',      ParameterValueType.fxRate());
    this.registerPattern('effectiveExchangeRates.*', ParameterValueType.fxRate());
    // Time-varying FX stochastic layer (design 47) — unitless scalars.
    this.registerPattern('fxDeviation.*',    ParameterValueType.decimal(4));
    this.registerPattern('baseFxVol.*',      ParameterValueType.decimal(4));
    this.registerPattern('effectiveFxVol.*', ParameterValueType.decimal(4));
    this.registerPattern('fxAnchorRates.*',  ParameterValueType.fxRate());
    // Design 122 — the AU/US price ratio the anchor follows, and the rate the residence
    // expense figure was converted at on the move (frozen there).
    this.registerPattern('fxPppIndex.*',         ParameterValueType.decimal(6));
    this.registerPattern('expenseRebaseRates.*', ParameterValueType.fxRate());
    // Design 141 §7 — today's rate moving to the long run: the log gap ln(L/S) and its speed.
    this.register('fxLongRun.startMs',         ParameterValueType.date());
    this.register('fxLongRun.speed',           ParameterValueType.decimal(4));
    this.registerPattern('fxLongRun.gap.*',    ParameterValueType.decimal(6));
    this.registerPattern('fxLongRunShift.*',   ParameterValueType.decimal(6));

    // ── Economic regime effective/base rates (design 21) ─────────────────────
    // Growth rates are per MARKET (design 90 §7.2): a total return each, with the
    // dividend yield inside it in `marketDividendYields` (design 99 §2).
    this.registerPattern('effectiveGrowthRates.*',       ParameterValueType.rate());
    this.registerPattern('baseGrowthRates.*',            ParameterValueType.rate());
    this.registerPattern('marketDividendYields.*',       ParameterValueType.rate());
    this.registerPattern('effectiveInflationRates.*',    ParameterValueType.rate());
    this.registerPattern('effectiveAppreciationRates.*', ParameterValueType.rate());
    this.registerPattern('effectiveInterestRates.*',     ParameterValueType.rate());
    this.registerPattern('baseInflationRates.*',         ParameterValueType.rate());
    this.registerPattern('baseAppreciationRates.*',      ParameterValueType.rate());
    this.registerPattern('baseInterestRates.*',          ParameterValueType.rate());
    this.registerPattern('inflationRates.*',             ParameterValueType.rate());
    this.registerPattern('baseFxFees.*',             ParameterValueType.currency('USD'));
    this.registerPattern('effectiveFxFees.*',        ParameterValueType.currency('USD'));

    // ── Well-known exact fields ───────────────────────────────────────────────
    // Status text: these change during a run (measured, design 101 §9.5), so the State
    // panel keeps them visible when it hides identity/config text.
    this.registerPattern('people.*.residency',      ParameterValueType.text({ status: true }));
    this.registerPattern('people.*.residencyState', ParameterValueType.text({ status: true }));
    this.registerPattern('currentPeriods.*.name',   ParameterValueType.text({ status: true }));
    // Epoch-ms timestamps (design 101 R-3): dates, not quantities.
    this.registerPattern('currentPeriods.*.startMs', ParameterValueType.date());
    this.registerPattern('currentPeriods.*.endMs',   ParameterValueType.date());
    this.register('priorMarkMs',                     ParameterValueType.date());
    this.registerPattern('*.acquisitionDateByCountry.*',            ParameterValueType.date());
    this.registerPattern('*.holdings.*.acquisitionDateByCountry.*', ParameterValueType.date());
    // Design 143 — the day a person made the s104-165 election over the asset (CGT event I1).
    this.registerPattern('*.auElected.*',                           ParameterValueType.date());
    this.registerPattern('*.holdings.*.auElected.*',                ParameterValueType.date());
    // #840 — a US retirement interest's AU CGT record (design 143 §10).
    this.registerPattern('*.auInterest.acquisitionDateByCountry.*', ParameterValueType.date());
    this.registerPattern('*.auInterest.auElected.*',                ParameterValueType.date());
    this.registerPattern('*.auInterest.acquisitionPriceLevel',      ParameterValueType.decimal(4));
    this.registerPattern('*.auInterest.auFxBasisRate',              ParameterValueType.fxRate());
    this.registerPattern('*.rolloverConversions.*.conversionMs',    ParameterValueType.date());
    this.registerPattern('washPendingLosses.*.ms',         ParameterValueType.date());
    this.registerPattern('washPendingLosses.*.heldFromMs', ParameterValueType.date());
    this.registerPattern('washSaleLedger.*.ms',            ParameterValueType.date());
    // Move date (ms) stamped by ChangeResidencyApplyReducer — backs the FEIE
    // full-qualifying-year gate (design 52 §4.2).
    this.registerPattern('people.*.residencySinceMs', ParameterValueType.date());
    // Design 143 §6 — each person's residency moves, appended by ChangeResidencyApplyReducer.
    this.registerPattern('people.*.residencyHistory.*.fromMs',  ParameterValueType.date());
    this.registerPattern('people.*.residencyHistory.*.country', ParameterValueType.text());
    // Design 116 employment spells, stamped on the person by the compile.
    this.registerPattern('people.*.spells.*.startMs',         ParameterValueType.date());
    this.registerPattern('people.*.spells.*.endMs',           ParameterValueType.date());
    this.registerPattern('people.*.spells.*.baseMonthlyWage', ParameterValueType.currency());
    this.registerPattern('people.*.spells.*.realGrowth',      ParameterValueType.rate());
    // Design 116 — the wage index a job spell's sim-start base is scaled by.
    this.registerPattern('wageIndex.*', ParameterValueType.decimal(4));
    // Design 134 step 4b — the US CPI accumulator on each business-income row's first payment.
    this.registerPattern('businessIncomeIndexBase.*', ParameterValueType.decimal(6));
    // Person income (monthlyWage / socialSecurityMonthly) is stamped per-person and
    // per-field via registerPerson() (design 10 §Phase 5), keyed on each person's
    // wageCurrency / ssCurrency. No code-less glob remains so an unstamped person
    // surfaces as `unknown` (caught by the coverage guard) rather than a wrong code.
    this.register('scenarioFailed',              ParameterValueType.boolean());
    this.register('scenarioComplete',            ParameterValueType.boolean());
    this.register('superWithdrawalBlocked',      ParameterValueType.boolean());
    this.register('usFilingSingle',              ParameterValueType.boolean());
    this.register('usFilingSingleBase',          ParameterValueType.boolean());
    this.register('usFilingStatus',              ParameterValueType.text());   // design 144 phase 3, only with dependents (or design 146)
    // Design 146 — a citizen married to a nonresident alien, no §6013(g) election. Present only then.
    this.register('usNraSpouse.personKey',         ParameterValueType.text());
    this.register('usNraSpouse.citizenKey',        ParameterValueType.text());
    this.register('usNraSpouse.startingResidency', ParameterValueType.text());
    this.registerPattern('usNraSpouse.timeline.*.0', ParameterValueType.date());
    this.registerPattern('usNraSpouse.timeline.*.1', ParameterValueType.text());
    // Design 150 §14 (#882) — when the household lives in the US, for the §1296(l) step-up.
    this.register('usPficArrivals.startingResidency', ParameterValueType.text());
    this.registerPattern('usPficArrivals.timeline.*.0', ParameterValueType.date());
    this.registerPattern('usPficArrivals.timeline.*.1', ParameterValueType.text());
    this.registerPattern('usOffReturnPersons.*',     ParameterValueType.text());
    // Design 144 — the authored dependent rows, copied into state by US_TAX. `careExpenseAnnual`
    // is today's money in the expense figure's currency and is never indexed in place (the
    // handler grows it as it pays), so it is a plain amount, not an EXPENSE_FIGURE_PATHS figure
    // that the Real view would deflate a second time.
    this.registerPattern('dependents.*.careExpenseAnnual',  ParameterValueType.decimal(2));
    this.registerPattern('dependents.*.studentThroughYear', ParameterValueType.year());
    this.register('usPersonHousehold',           ParameterValueType.boolean());
    this.register('outOfFundsDate',              ParameterValueType.date());
    this.register('failureExcusedFrom',          ParameterValueType.date());   // #819, AMORTIZED only
    this.registerPattern('deceased.*.date',           ParameterValueType.date());
    this.registerPattern('deceased.*.taxJurisdiction', ParameterValueType.text());
    // The household expense figure and everything in its units. Indexed at the
    // residence rate (inflationAccumulator.RESIDENCE), re-based at the anchor, so a
    // real or converted display must use those, not the shown currency's CPI and spot.
    // The loader re-stamps the code and FX rule from the scenario (stampExpenseFigure).
    for (const path of EXPENSE_FIGURE_PATHS) this.register(path, ParameterValueType.expenseFigure());
    this.register('ageBandSpending.appliedFactor', ParameterValueType.decimal(4));
    // AmortizedSpendingReducer's snapshot of its last yearly solve. `portfolio` and
    // `socialSecurityPv` are spot USD; `resources`, `targetMonthly` and `monthly` are in
    // the expense figure's units (usdToExpenseUnits), so they are EXPENSE_FIGURE_PATHS.
    this.register('amortizedSpending.date',            ParameterValueType.date());
    this.register('amortizedSpending.horizonYears',    ParameterValueType.decimal(2));
    this.register('amortizedSpending.portfolio',       ParameterValueType.currency('USD'));
    this.register('amortizedSpending.socialSecurityPv', ParameterValueType.currency('USD'));
    // PercentOfWealthSpendingReducer's last yearly level (design 96). `wealth` is spot USD;
    // the monthly figures are in the expense figure's units (EXPENSE_FIGURE_PATHS above).
    this.register('percentOfWealth.date',       ParameterValueType.date());
    this.register('percentOfWealth.rate',       ParameterValueType.decimal(4));
    this.register('percentOfWealth.age',        ParameterValueType.integer());
    this.register('percentOfWealth.wealth',     ParameterValueType.currency('USD'));
    this.register('percentOfWealth.priceLevel', ParameterValueType.decimal(4));

    // ── design 81 §5 / §6 — the fields a recorded MPC run stamps ─────────────────
    //
    // Typing them is what makes a decision LEGIBLE where a user actually watches one land:
    // the journal diff and the state viewer. Untyped, `mpcDecisionApplied.date` renders as a
    // raw ISO string and `mpcSpendingBands.*.monthlyAmount` as a bare number, so the one
    // visible marker the design asks for arrives as noise. `mpcDecisionApplied.date` is the
    // date the decision became LIVE, not the date it was recorded (D6).
    this.register('mpcDecisionApplied.runId',     ParameterValueType.text());
    this.register('mpcDecisionApplied.date',      ParameterValueType.date());
    this.register('mpcDecisionApplied.throughMs', ParameterValueType.integer());
    this.registerPattern('mpcDecisionApplied.levers.*', ParameterValueType.text());
    this.registerPattern('mpcSpendingBands.*.startAge',      ParameterValueType.integer());
    this.registerPattern('mpcSpendingBands.*.monthlyAmount', ParameterValueType.currency('USD'));
    this.registerPattern('mpcTargetAllocation.*',  ParameterValueType.percentage());
    this.register('mpcBondLadderRungs',            ParameterValueType.integer());

    // US YTD
    this.register('usOrdinaryIncomeYTD',         ParameterValueType.currency('USD'));
    this.register('usNegativeIncomeYTD',         ParameterValueType.currency('USD'));
    this.register('usCapitalGainsYTD',           ParameterValueType.currency('USD'));
    this.register('usNetInvestmentIncomeYTD',    ParameterValueType.currency('USD'));
    this.register('usCollectibleGainsYTD',       ParameterValueType.currency('USD'));
    this.register('usPenaltyYTD',                ParameterValueType.currency('USD'));
    // Deprecated pre-52 field: retained only as a back-compat read shim so old
    // saves deserialize with the right currency typing. No live code writes it;
    // design 52 replaced it with the sourced/basketed relief fields below.
    this.register('ftcYTD',                      ParameterValueType.currency('USD'));
    this.register('cumulativeDeficit',           ParameterValueType.currency('USD'));
    this.register('excusedDeficit',              ParameterValueType.currency('USD'));   // #819

    // Cross-border relief — US side, canonical USD (design 52).
    // §904 foreign-source numerators (post-FEIE), per basket.
    this.register('foreignGeneralIncomeYTD',     ParameterValueType.currency('USD'));
    this.register('foreignPassiveIncomeYTD',     ParameterValueType.currency('USD'));
    // Design 90 §4.5 — the signed capital-gain component of each basket, for Pub 514's
    // U.S. capital loss adjustment. `general` is structurally zero today (see the state).
    this.register('foreignGeneralCapGainsYTD',   ParameterValueType.currency('USD'));
    this.register('foreignPassiveCapGainsYTD',   ParameterValueType.currency('USD'));
    // Current-year AU foreign tax available to credit this US settle (funded at the AU
    // settle §4.4, apportioned across the baskets + consumed + banked at the US settle
    // §4.3). Unapportioned: the split needs the full US calendar year, which does not
    // exist at the 30 June AU settle.
    this.register('ftcCurrentForeignTax',        ParameterValueType.currency('USD'));
    // Pre-split per-basket staging. Read-only legacy: nothing writes these now.
    this.register('ftcCurrentGeneral',           ParameterValueType.currency('USD'));
    this.register('ftcCurrentPassive',           ParameterValueType.currency('USD'));
    // Design 143 phase 2c — the year's CGT event I1 ledger, per person and bucket.
    this.registerPattern('auPersonI1YTD.*.*',    ParameterValueType.currency('AUD'));
    this.register('ftcCurrentResourced',         ParameterValueType.currency('USD'));
    // 10-year carryforward pools, per basket: { [vintageCY]: remainingUSD }.
    this.registerPattern('ftcPoolGeneral.*',     ParameterValueType.currency('USD'));
    this.registerPattern('ftcPoolPassive.*',     ParameterValueType.currency('USD'));
    this.registerPattern('ftcPoolResourced.*',   ParameterValueType.currency('USD'));
    // US-source income booked while AU-resident — the FITO "without" removal set,
    // captured in both currencies (USD funds §4.6, AUD funds §4.5).
    this.register('usSourceOrdinaryUsdYTD',      ParameterValueType.currency('USD'));
    // Design 83 G3 — US-source income re-sourced to foreign by Art. 27(1)(c),
    // split by the §904 category it lands in. Kept apart from foreign*IncomeYTD
    // so the FITO counterfactual can remove it from the baskets (design 83 G8).
    // Design 83 G10 — the realised AU effective rate on capital gains, carried from the
    // last AU settle that had gains. Feeds the IRC §865(g)(2) 10% test that decides
    // whether a personal-property gain is foreign source. Persists across settles by
    // design: it is a determination about the PRIOR year, not a YTD accumulator.
    this.register('auCgtEffectiveRate',          ParameterValueType.percentage());
    // Design 83 G10 part 2 — subset tags on the US-source removal set, so the Art. 22(2)
    // figure can apply the Art. 10(2)(b) 15% dividend and Art. 11(2) 10% interest ceilings.
    // Both are SUBSETS of usSourceOrdinaryUsdYTD, never additional income.
    this.register('usSourceDividendsUsdYTD',     ParameterValueType.currency('USD'));
    this.register('usSourceInterestUsdYTD',      ParameterValueType.currency('USD'));
    this.register('usSourceGeneralUsdYTD',       ParameterValueType.currency('USD'));
    this.register('usSourcePassiveUsdYTD',       ParameterValueType.currency('USD'));
    this.register('usSourceCapGainsUsdYTD',      ParameterValueType.currency('USD'));
    // Design 90 §4.5 — capital-gain component of the two re-sourced buckets.
    this.register('usSourceGeneralCapGainsUsdYTD', ParameterValueType.currency('USD'));
    this.register('usSourcePassiveCapGainsUsdYTD', ParameterValueType.currency('USD'));

    // Cross-border relief — AU side, canonical AUD (design 52).
    this.register('usSourceOrdinaryAudYTD',      ParameterValueType.currency('AUD'));
    this.register('usSourceCapGainsAudYTD',      ParameterValueType.currency('AUD'));
    // US-source *real* (indexed) AU cap gain (AUD) — FY2027 FITO "without" CG slice
    // (design 57 Part 2, Item D).
    this.register('usSourceRealCapGainsAudYTD',  ParameterValueType.currency('AUD'));
    // US tax paid on US-source income (AUD), the FITO input; single-year handoff.
    this.register('usTaxPaidOnUsSourceAud',      ParameterValueType.currency('AUD'));
    // FEIE election (param): whether the Foreign Earned Income Exclusion is elected.
    this.register('usFeieElected',               ParameterValueType.boolean());
    // Design 142 Q1 — the opening USD→AUD rate of a plan that starts AU-resident.
    this.register('auFxOpeningRate',             ParameterValueType.fxRate());
    // Design 149 — the AUD-per-USD opening rate of a plan with a non-USD brokerage: its
    // presence turns on the US basis measure, and lots held at the start stand at it.
    this.register('usFxOpeningRate',             ParameterValueType.fxRate());
    // Design 147 — the Div 775 ledger on USD cash: on in a plan that is ever AU-resident,
    // and the AUD-per-USD rate a balance with no history is seeded at.
    this.register('auForexMethod',               ParameterValueType.text());
    this.register('auForexOpeningRate',          ParameterValueType.fxRate());
    // Phase 3 — the $250,000 balance election: its accounts, and its running record.
    this.registerPattern('auForexElectionAccounts.*',  ParameterValueType.text());
    this.register('auForexElectionState.fy',        ParameterValueType.year());
    this.register('auForexElectionState.rate',      ParameterValueType.fxRate());
    this.register('auForexElectionState.aprY',      ParameterValueType.year());
    this.register('auForexElectionState.aprSum',    ParameterValueType.decimal(6));
    this.register('auForexElectionState.aprN',      ParameterValueType.integer());
    this.register('auForexElectionState.n',         ParameterValueType.integer());
    this.register('auForexElectionState.start',     ParameterValueType.date());
    this.register('auForexElectionState.from',      ParameterValueType.date());
    this.register('auForexElectionState.level',     ParameterValueType.integer());

    // US state income tax YTD (design 34) — USD
    this.register('stateOrdinaryIncomeYTD',      ParameterValueType.currency('USD'));
    this.register('stateCommunityCollegeTaxYTD', ParameterValueType.currency('USD'));   // design 134 step 4f
    this.register('statePensionIncomeYTD',       ParameterValueType.currency('USD'));
    this.register('stateSsIncomeYTD',            ParameterValueType.currency('USD'));
    this.register('stateCapitalGainsYTD',        ParameterValueType.currency('USD'));
    // Design 145 — part-year state residency, only in a plan with a residency move: the
    // whole-year column, the closed parts of the year, and when the open part began.
    this.register('stateYearOrdinaryIncomeYTD',  ParameterValueType.currency('USD'));
    this.register('stateYearPensionIncomeYTD',   ParameterValueType.currency('USD'));
    this.register('stateYearSsIncomeYTD',        ParameterValueType.currency('USD'));
    this.register('stateYearCapitalGainsYTD',    ParameterValueType.currency('USD'));
    this.register('stateBusinessNetYTD',         ParameterValueType.currency('USD'));   // #861
    this.register('stateYearBusinessNetYTD',     ParameterValueType.currency('USD'));   // #861
    this.register('statePartFromMs',             ParameterValueType.date());
    this.registerPattern('stateMoveYears.*',     ParameterValueType.year());
    this.registerPattern('stateClosedParts.*.stateCode', ParameterValueType.text());
    this.registerPattern('stateClosedParts.*.fromMs',    ParameterValueType.date());
    this.registerPattern('stateClosedParts.*.toMs',      ParameterValueType.date());
    this.registerPattern('stateClosedParts.*.buckets.*', ParameterValueType.currency('USD'));
    // #795 — a state NOL that follows the federal one (Neb. Rev. Stat. 77-2716(2)): the pool
    // and the last two returns a carryback amends, each keyed by state code.
    this.registerPattern('stateNolCarryforward.*',            ParameterValueType.currency('USD'));
    this.registerPattern('stateReturnHistory.*.*.year',       ParameterValueType.year());
    // `credits`: the year's nonrefundable credits, which the refund is figured after (design 144 ph5).
    for (const f of ['taxable', 'nolBase', 'nolUsed', 'credits']) {
      this.registerPattern(`stateReturnHistory.*.*.${f}`,     ParameterValueType.currency('USD'));
    }
    this.registerPattern('stateReturnHistory.*.*.ratio',      ParameterValueType.decimal(5));
    this.registerPattern('stateReturnHistory.*.*.brackets.*.*', ParameterValueType.decimal(4));

    // AU YTD
    this.register('auOrdinaryIncomeYTD',         ParameterValueType.currency('AUD'));
    this.register('auCapitalGainsYTD',           ParameterValueType.currency('AUD'));
    this.register('auDiscountableGainsYTD',      ParameterValueType.currency('AUD'));
    this.register('auRealCapitalGainsYTD',       ParameterValueType.currency('AUD'));
    // design 132 — the s112-160 deferred gain of lots held across 1 July 2027
    this.register('auDeferredCapitalGainsYTD',      ParameterValueType.currency('AUD'));
    this.register('auDeferredDiscountableGainsYTD', ParameterValueType.currency('AUD'));
    // design 132 §4 step 4 — the year's post-2027 capital losses, gross, and their US-source slice
    this.register('auGrossCapitalLossesYTD',        ParameterValueType.currency('AUD'));
    this.register('usSourceGrossCapLossesAudYTD',   ParameterValueType.currency('AUD'));
    this.register('auNonResidentWithholdingYTD', ParameterValueType.currency('AUD'));
    this.register('auNrWithholdingInterestYTD',          ParameterValueType.currency('AUD'));
    this.register('auNrWithholdingUnfrankedDividendYTD', ParameterValueType.currency('AUD'));
    this.register('auSuperTaxYTD',               ParameterValueType.currency('AUD'));
    this.register('auDeductibleSuperYTD',        ParameterValueType.currency('AUD'));
    this.register('auFrankingCreditYTD',         ParameterValueType.currency('AUD'));

    // AU per-person YTD (design 10 §Phase 3) — jurisdiction-fixed AUD
    this.registerPattern('auPersonOrdinaryIncomeYTD.*',         ParameterValueType.currency('AUD'));
    this.registerPattern('auPersonCapitalGainsYTD.*',           ParameterValueType.currency('AUD'));
    this.registerPattern('auPersonRealCapitalGainsYTD.*',       ParameterValueType.currency('AUD'));
    this.registerPattern('auPersonDeferredCapitalGainsYTD.*',      ParameterValueType.currency('AUD'));
    this.registerPattern('auPersonDeferredDiscountableGainsYTD.*', ParameterValueType.currency('AUD'));
    this.registerPattern('auPersonPost2027DiscountBaseYTD.*',      ParameterValueType.currency('AUD'));
    this.registerPattern('auPersonPost2027DiscountAllowanceYTD.*', ParameterValueType.currency('AUD'));
    this.registerPattern('auPersonPost2027NewDwellingYTD.*',       ParameterValueType.currency('AUD'));
    this.registerPattern('auPersonGrossCapitalLossesYTD.*',        ParameterValueType.currency('AUD'));
    this.registerPattern('auPersonUsSourceGrossCapLossesAudYTD.*', ParameterValueType.currency('AUD'));
    this.registerPattern('auPersonFrankingCreditYTD.*',         ParameterValueType.currency('AUD'));
    this.registerPattern('auPersonNonResidentWithholdingYTD.*', ParameterValueType.currency('AUD'));
    // design 73 Gap 2 — per-type non-resident final withholding
    this.registerPattern('auPersonNrWithholdingInterestYTD.*',          ParameterValueType.currency('AUD'));
    this.registerPattern('auPersonNrWithholdingUnfrankedDividendYTD.*', ParameterValueType.currency('AUD'));
    this.registerPattern('auPersonSuperTaxYTD.*',               ParameterValueType.currency('AUD'));
    this.registerPattern('auPersonDeductibleSuperYTD.*',        ParameterValueType.currency('AUD'));
    // design 95 phase 7 — the caps record. Money fields are AUD, including each
    // `unusedByFy.<fy>` amount and `bringForward.{cap,used}`. `**` reaches those nested
    // leaves (a lone `*` matched only the record itself, so they were untyped); the
    // bring-forward trigger year is registered first so it is not read as money.
    // ── design 107 §6 — the instalment basis ─────────────────────────────────────
    // `year` first: the ** patterns below would otherwise claim it as money, and a tax YEAR
    // rendered as $2,048.00 is the kind of wrong that reads as plausible.
    this.registerPattern('taxBasis.US.year',    ParameterValueType.year());
    this.registerPattern('taxBasis.AU.*.year',  ParameterValueType.year());
    // The US basis is one household record in USD; the AU one is per person in AUD, because
    // the Commissioner gives each person their own instalment rate.
    this.registerPattern('taxBasis.US.**',      ParameterValueType.currency('USD'));
    this.registerPattern('taxBasis.AU.**',      ParameterValueType.currency('AUD'));
    // Rates, not money: a decimal fraction each (s 45-405's uplift, and the flat rate the
    // base year's income is re-taxed at for s 45-325 notional tax).
    this.register('auGdpUplift',               ParameterValueType.decimal(4));
    this.register('auNotionalTaxRate',         ParameterValueType.decimal(4));
    this.register('taxInstalmentsPaid.US',     ParameterValueType.currency('USD'));
    this.register('taxInstalmentsPaid.AU',      ParameterValueType.currency('AUD'));
    this.registerPattern('auSuperCapsByPerson.*.bringForward.firstFy', ParameterValueType.year());
    this.registerPattern('auSuperCapsByPerson.**',              ParameterValueType.currency('AUD'));
    // design 86 G1 — Div 36 carried-forward tax losses, per person. Not a YTD field:
    // it deliberately survives the settle reset.
    this.registerPattern('auPersonTaxLossPool.*',               ParameterValueType.currency('AUD'));
    // design 90 §5 — s102-5 net capital loss pool, per person, AUD. Survives the settle.
    this.registerPattern('auPersonCapitalLossPool.*',           ParameterValueType.currency('AUD'));
    // design 86 G5 — §469 passive activity accounting, USD. The two YTD figures are
    // signed net rental results; the carryforward survives the settle reset.
    this.register('usPassiveActivityIncomeYTD',        ParameterValueType.currency('USD'));
    this.register('usForeignPassiveActivityIncomeYTD', ParameterValueType.currency('USD'));
    this.register('usSourcePassiveActivityUsdYTD',      ParameterValueType.currency('USD'));
    this.register('usPassiveLossCarryforward',         ParameterValueType.currency('USD'));
    // design 90 §4 — §1211/§1212 capital losses, USD. The YTD short-term bucket resets
    // at the US settle; the two carryforward pools do not (see YTD_FIELDS.US).
    this.register('usShortTermCapitalGainsYTD',        ParameterValueType.currency('USD'));
    this.register('usShortTermCapitalLossCarryforward', ParameterValueType.currency('USD'));
    this.register('usLongTermCapitalLossCarryforward',  ParameterValueType.currency('USD'));
    // design 86 G3 error 1 — §163(d) investment interest, USD. The YTD expense resets
    // at the US settle; the disallowed pool carries forward indefinitely.
    // design 83 G7 step 3b — unrecaptured §1250 gain, USD.
    this.register('usUnrecaptured1250GainYTD',         ParameterValueType.currency('USD'));
    // design 83 G7 step 3 — s115-115 discount apportionment, AUD.
    this.register('auDiscountApportionedBaseYTD',      ParameterValueType.currency('AUD'));
    this.register('auDiscountAllowanceYTD',            ParameterValueType.currency('AUD'));
    this.registerPattern('auPersonDiscountApportionedBaseYTD.*', ParameterValueType.currency('AUD'));
    this.registerPattern('auPersonDiscountAllowanceYTD.*',       ParameterValueType.currency('AUD'));
    this.register('usInvestmentInterestYTD',           ParameterValueType.currency('USD'));
    this.register('usInvestmentInterestCarryforward',  ParameterValueType.currency('USD'));
    // FEIE cap accumulator (design 52 §4.2): AU-source *earned* income only
    // (wages/SE), per person — distinct from auPersonOrdinaryIncomeYTD which mixes
    // wages with AU interest/rent and so cannot back the per-person FEIE cap.
    this.registerPattern('auPersonEarnedIncomeYTD.*',           ParameterValueType.currency('AUD'));
    // design 76 Gap D — per-person US-source slices (the FITO removal set), AUD
    this.registerPattern('auPersonUsSourceOrdinaryAudYTD.*', ParameterValueType.currency('AUD'));
    this.registerPattern('auPersonUsSourceCapGainsAudYTD.*', ParameterValueType.currency('AUD'));
    this.registerPattern('auPersonUsSourceRealCapGainsAudYTD.*', ParameterValueType.currency('AUD'));

    this.register('inflationAccumulator',        ParameterValueType.decimal(4));
    // Dedicated ATO CPI indexation series (design 57 Part 2, Item A) — unitless
    // price level + per-country rate for AU CGT cost-base indexation.
    this.register('cpiAccumulator',              ParameterValueType.decimal(4));
    // design 95 §10 phase 9 — cumulative inflation SINCE each country's last published
    // contribution-limit year. Unitless, like the two accumulators above.
    this.register('limitIndexAccumulator',       ParameterValueType.decimal(4));
    // Tax-bracket projection series (US / US_STATE / AU): the level now, and the level
    // at each period year — the anchor history the bracket wrap divides by so a
    // PUBLISHED table is not indexed for indexation it already contains. Unitless.
    this.register('bracketIndexAccumulator',       ParameterValueType.decimal(4));
    this.register('bracketIndexAccumulatorByYear', ParameterValueType.decimal(4));
    // The accumulators are keyed by country (and the by-year series by year too); the
    // exact registrations above name only the parent and never match those leaves.
    this.registerPattern('inflationAccumulator.*',             ParameterValueType.decimal(4));
    this.registerPattern('cpiAccumulator.*',                   ParameterValueType.decimal(4));
    this.registerPattern('limitIndexAccumulator.*',            ParameterValueType.decimal(4));
    this.registerPattern('bracketIndexAccumulator.*',          ParameterValueType.decimal(4));
    this.registerPattern('bracketIndexAccumulatorByYear.**',   ParameterValueType.decimal(4));
    this.registerPattern('bracketIndexSpreads.*',  ParameterValueType.rate());
    this.registerPattern('cpiRates.*',           ParameterValueType.rate());

    // Bond mark-to-market snapshot (design 28 §5)
    this.registerPattern('priorMarkRates.*',     ParameterValueType.rate());

    // Behavioral layer (design/29 §6)
    this.register('contributionsSuspended',      ParameterValueType.boolean());
    this.registerPattern('*.holdings.*.taxLossPartner', ParameterValueType.text());

    // ── Design 101 R1: fields found untyped across the goldens ───────────────
    // The golden coverage gate (tests/unit/state-schema-coverage.test.mjs) lists any
    // numeric leaf still resolving to `unknown`; add the type here, not an allow-list row.

    // Position fields. Money ones are stamped per account in registerAccount; these
    // code-less globs are the fallback for a record that never registered.
    this.registerPattern('*.holdings.*.units',                 ParameterValueType.decimal(4));
    this.registerPattern('*.holdings.*.pricePerUnit',          ParameterValueType.currency());
    this.registerPattern('*.holdings.*.faceValue',             ParameterValueType.currency());
    this.registerPattern('*.holdings.*.parPerUnit',            ParameterValueType.currency());
    this.registerPattern('*.holdings.*.couponFrequency',       ParameterValueType.integer());
    this.registerPattern('*.holdings.*.rollTermYears',         ParameterValueType.integer());
    this.registerPattern('*.holdings.*.tipsCouponMode',        ParameterValueType.text());
    this.registerPattern('*.holdings.*.cpiIndexRatio',         ParameterValueType.decimal(4));
    this.registerPattern('*.holdings.*.acquisitionPriceLevel', ParameterValueType.decimal(4));
    // Design 142 — the AUD rate of a foreign-currency lot's AU acquisition.
    this.registerPattern('*.holdings.*.auFxBasisRate', ParameterValueType.fxRate());
    // Design 149 (and 87 G9 on a bond) — units of the account's currency per USD at the lot's
    // US acquisition.
    this.registerPattern('*.holdings.*.fxBasisRate',   ParameterValueType.fxRate());
    // Design 150 — a PFIC lot's §1296(d) unreversed inclusions, always USD.
    this.registerPattern('*.holdings.*.usPficUnreversed', ParameterValueType.currency('USD'));
    // #882 — a PFIC lot's §1296(l) step-up, always USD.
    this.registerPattern('*.holdings.*.usPficStepUp', ParameterValueType.currency('USD'));

    // Account / asset settings that are not money.
    this.registerPattern('*.drawdownPriority',      ParameterValueType.integer());
    this.registerPattern('*.minimumAge',            ParameterValueType.decimal(1)); // 59.5
    this.registerPattern('*.targetBand',            ParameterValueType.percentage());
    this.registerPattern('*.targetComposition.*',   ParameterValueType.percentage());
    this.registerPattern('*._bondLadderRungs',      ParameterValueType.integer());
    // Design 128 — the ladder's intent, read by the rebalance buy leg.
    this.registerPattern('*.bondLadderIntent.rungs',        ParameterValueType.integer());
    this.registerPattern('*.bondLadderIntent.spacingYears', ParameterValueType.decimal(2));
    this.registerPattern('*.bondLadderIntent.anchorMs',     ParameterValueType.date());
    this.registerPattern('*.bondLadderIntent.couponRate',   ParameterValueType.rate());
    this.registerPattern('*.bondLadderIntent.minSlotBuy',   ParameterValueType.currency());
    // The design 125 inflation-process config the ladder's TIPS yield reads (rates, speeds,
    // shares and correlations: plain fractions, some keyed by country).
    this.registerPattern('*.bondLadderIntent.inflationExpectation.process.*',   ParameterValueType.decimal(4));
    this.registerPattern('*.bondLadderIntent.inflationExpectation.process.*.*', ParameterValueType.decimal(4));
    this.registerPattern('*.fxBasisRate',           ParameterValueType.fxRate());
    this.registerPattern('*.fxBasisUsd',            ParameterValueType.currency('USD'));
    // Design 147 — a USD deposit's AUD forex cost base (s775-85), and its FIFO lots: USD
    // units, the AUD they cost, and the day they arrived.
    this.registerPattern('*.auFxBasisAud',          ParameterValueType.currency('AUD'));
    this.registerPattern('*.auFxLots.*.units',      ParameterValueType.currency());
    this.registerPattern('*.auFxLots.*.basis',      ParameterValueType.currency('AUD'));
    this.registerPattern('*.auFxLots.*.date',       ParameterValueType.text());
    this.registerPattern('*.bookingFxRate',         ParameterValueType.fxRate());
    this.registerPattern('*.interestRate',          ParameterValueType.rate());
    this.registerPattern('*.primeSpread',           ParameterValueType.rate());
    this.registerPattern('*.maturityDate',          ParameterValueType.date());
    this.registerPattern('*.interestOnlyUntil',     ParameterValueType.date());
    this.registerPattern('*.fixedRateUntil',        ParameterValueType.date());
    // Design 113 loan stamps. Their money is stamped per loan, in the loan's currency.
    this.registerPattern('*.fixedAtPrimeRate',      ParameterValueType.rate());
    this.registerPattern('*.postFixedFromMonth',    ParameterValueType.integer()); // year × 12 + month
    this.registerPattern('*.fixedExtraYear',        ParameterValueType.year());
    this.registerPattern('*.paymentSchedule.rate',      ParameterValueType.rate());
    this.registerPattern('*.paymentSchedule.fromMonth', ParameterValueType.integer()); // year × 12 + month
    this.registerPattern('*.paymentSchedule.months',    ParameterValueType.integer());
    this.registerPattern('*.plannedSaleDate',       ParameterValueType.date());
    this.registerPattern('*.purchaseDate',          ParameterValueType.date());
    this.registerPattern('*.acquisitionPriceLevel', ParameterValueType.decimal(4));
    // Design 142 Q3 — the AUD rate of a foreign dwelling, collectible or stake's AU base.
    this.registerPattern('*.auFxBasisRate',         ParameterValueType.fxRate());
    this.registerPattern('*.appreciationRate',      ParameterValueType.rate());
    // Property running costs and the repair model (design 75). Money is stamped per asset.
    this.registerPattern('*.runningCostGrowth',     ParameterValueType.rate());
    this.registerPattern('*.runningCostValuePct',   ParameterValueType.percentage());
    this.registerPattern('*.capitalizeRepairs',     ParameterValueType.percentage());
    this.registerPattern('*.repairProb',            ParameterValueType.percentage());
    this.registerPattern('*.repairValuePct',        ParameterValueType.percentage());
    this.registerPattern('*.repairLambda',          ParameterValueType.decimal(2)); // events / yr
    this.registerPattern('*.repairSigma',           ParameterValueType.decimal(2)); // lognormal shape

    // Yield curves: each point is { tenor (years), spread (a rate) }.
    for (const curve of ['baseYieldCurve', 'yieldCurve', 'priorMarkCurve']) {
      this.registerPattern(`${curve}.*.*.spread`, ParameterValueType.rate());
      this.registerPattern(`${curve}.*.*.tenor`,  ParameterValueType.decimal(2));
    }
    this.registerPattern('yieldCurveLevelDev.*',  ParameterValueType.rate());
    this.registerPattern('primeLinks.*.spread',   ParameterValueType.rate());

    // Stochastic return deviations, drift compensation and overlays (designs 74, 90, 94).
    this.registerPattern('equityReturnDev.*',         ParameterValueType.rate());
    this.registerPattern('equityReturnDriftComp.*',   ParameterValueType.rate());
    this.register('equityReturnMarketDev',            ParameterValueType.rate());
    // Design 127 §4.7 — the monthly log-return shape inside the year, per sleeve: drawn
    // (`…Next`) and in force.
    this.registerPattern('equityReturnMonthShapeNext.*.*', ParameterValueType.decimal(4));
    this.registerPattern('equityMonthShape.*.*',           ParameterValueType.decimal(4));
    // The stochastic inflation path (design 103 §4.2, §5.2).
    this.registerPattern('inflationDev.*',               ParameterValueType.rate());
    // The standardized global and per-country inflation factors (design 103 §10).
    this.registerPattern('inflationLatent.*',            ParameterValueType.decimal(4));
    this.registerPattern('inflationLatentPrior.*',       ParameterValueType.decimal(4));
    this.register('inflationFloor',                      ParameterValueType.rate());
    // Design 154 — where a run's first price window opened, until its first step.
    this.registerPattern('priceStepFrom.*',              ParameterValueType.date());
    // The inflation ledger (inflation-ledger.js): the regime inflation rate in force, and
    // per advance window its start, opening rate and time integral (rate × ms).
    this.register('inflationLedger.atMs',                ParameterValueType.date());
    this.registerPattern('inflationLedger.rates.*',      ParameterValueType.rate());
    this.registerPattern('inflationLedger.windows.*.startMs', ParameterValueType.date());
    this.registerPattern('inflationLedger.windows.*.rate0.*', ParameterValueType.rate());
    this.registerPattern('inflationLedger.windows.*.sum.*',   ParameterValueType.decimal(4));
    // The random path's ledger, the same shape (design 154 D1).
    this.register('inflationPathLedger.atMs',                ParameterValueType.date());
    this.registerPattern('inflationPathLedger.rates.*',      ParameterValueType.rate());
    this.registerPattern('inflationPathLedger.windows.*.startMs', ParameterValueType.date());
    this.registerPattern('inflationPathLedger.windows.*.rate0.*', ParameterValueType.rate());
    this.registerPattern('inflationPathLedger.windows.*.sum.*',   ParameterValueType.decimal(4));
    this.registerPattern('equityInflationPassThrough.*', ParameterValueType.rate());
    // The prime rate's response to inflation (design 104).
    this.registerPattern('primeDev.*',                   ParameterValueType.rate());
    this.registerPattern('primeFloor.*',                 ParameterValueType.rate());
    // Each equity market's near-term and long-run anchor and the glide between (design 141 §4).
    this.register('equityAnchor.startYear',           ParameterValueType.integer());
    this.register('equityAnchor.nearYears',           ParameterValueType.decimal(2));
    this.register('equityAnchor.glideYears',          ParameterValueType.decimal(2));
    this.registerPattern('equityAnchor.near.*',       ParameterValueType.rate());
    this.registerPattern('equityAnchor.long.*',       ParameterValueType.rate());
    // Bond yields and cash that start off their long-run level (design 141 §5).
    this.register('startingRates.startMs',            ParameterValueType.date());
    this.register('startingRates.speed',              ParameterValueType.decimal(4));
    this.registerPattern('startingRates.dev.*',       ParameterValueType.rate());
    this.registerPattern('startingRates.inflation.dev.*', ParameterValueType.rate());
    this.register('startingRates.inflation.w',        ParameterValueType.decimal(4));
    this.register('startingRates.inflation.kg',       ParameterValueType.decimal(4));
    this.registerPattern('startingRates.inflation.k.*', ParameterValueType.decimal(4));
    // The historical bootstrap's block cursor (design 102 §4.3).
    this.register('equityReturnBootstrap.index',      ParameterValueType.integer());
    this.register('equityReturnBootstrap.year',       ParameterValueType.integer());
    this.register('equityReturnBootstrap.remaining',  ParameterValueType.integer());
    this.register('equityReturnBootstrap.pinned',     ParameterValueType.boolean());   // design 133 §4.2
    this.registerPattern('propertyReturnDev.*',       ParameterValueType.rate());
    this.registerPattern('propertyReturnDriftComp.*', ParameterValueType.rate());
    this.register('propertyReturnMarketDev',          ParameterValueType.rate());
    this.registerPattern('securityReturnDev.*',       ParameterValueType.rate());
    this.registerPattern('securityReturnDriftComp.*', ParameterValueType.rate());
    this.registerPattern('securityReturnOverlay.*',   ParameterValueType.rate());

    // Active regimes (design 21): adjustments are rates, severity is the trough depth.
    this.registerPattern('activeRegimes.*.returnAdjustment.*',       ParameterValueType.rate());
    this.registerPattern('activeRegimes.*.interestRateAdjustment.*', ParameterValueType.rate());
    this.registerPattern('activeRegimes.*.yieldCurveTwist.*.*.spread', ParameterValueType.rate());
    this.registerPattern('activeRegimes.*.yieldCurveTwist.*.*.tenor',  ParameterValueType.decimal(2));
    this.registerPattern('activeRegimes.*.severity',       ParameterValueType.percentage());
    this.registerPattern('activeRegimes.*.currentFactor',  ParameterValueType.decimal(4));
    this.registerPattern('activeRegimes.*.durationMonths', ParameterValueType.integer());
    this.registerPattern('activeRegimes.*.reboundStart',   ParameterValueType.decimal(4));
    this.registerPattern('activeRegimes.*.reboundPeak',    ParameterValueType.decimal(4));

    // The security registry (design 94): config projected into state.
    this.registerPattern('securities.*.beta',          ParameterValueType.decimal(2));
    this.registerPattern('securities.*.idioVol',       ParameterValueType.decimal(2));
    this.registerPattern('securities.*.dividendYield', ParameterValueType.rate());
    this.registerPattern('securities.*.frankingCredit', ParameterValueType.percentage());
    this.registerPattern('securities.*.hedgeRatio',    ParameterValueType.percentage());

    // The currency hedge overlay (design 120): its rates, the year-end FX mark and the
    // losses INCOME-treated funds carry (per dollar of value), and the equity market shock
    // the FX tick correlates with.
    this.register('hedgeOverlay.cost',                 ParameterValueType.rate());
    this.register('hedgeOverlay.foreignCashRate',      ParameterValueType.rate());
    this.registerPattern('hedgeOverlay.fxMark.*',      ParameterValueType.fxRate());
    // Design 127 §4.3 — the distribution periods' mark under MONTHLY earnings.
    this.registerPattern('hedgeOverlay.fxMarkDist.*',  ParameterValueType.fxRate());
    this.registerPattern('hedgeOverlay.carriedLoss.*', ParameterValueType.rate());
    // Design 141 §7 — the long-run shift inside the marked rates, netted out of the ex-AU total.
    this.registerPattern('hedgeOverlay.fxShiftMark.*',     ParameterValueType.decimal(6));
    this.registerPattern('hedgeOverlay.fxShiftMarkDist.*', ParameterValueType.decimal(6));
    this.register('equityMarketShock.year',            ParameterValueType.integer());
    this.register('equityMarketShock.z',               ParameterValueType.decimal(4));

    // US payroll, withholding, §988 and 401(k) accumulators — the US return is in USD.
    this.register('usSeEarningsYTD',               ParameterValueType.currency('USD'));
    // Design 134 step 4e — §199A inputs and the qualified business loss carried forward.
    this.register('usQbiYTD',                      ParameterValueType.currency('USD'));
    this.register('usQbiW2WagesYTD',               ParameterValueType.currency('USD'));
    this.register('usQbiJobYTD',                   ParameterValueType.currency('USD'));
    this.register('usQbiSstbYTD',                  ParameterValueType.currency('USD'));
    this.register('usQbiUbiaYTD',                  ParameterValueType.currency('USD'));
    this.register('usQbiLossCarryforward',         ParameterValueType.currency('USD'));
    this.register('usNolCarryforward',             ParameterValueType.currency('USD'));   // design 134 step 4g
    // #795 — the year's §461(l) and §172 figures, left for the state settle.
    this.register('usNolForState.year',            ParameterValueType.year());
    for (const f of ['excessBusinessLoss', 'arising', 'allowedLoss', 'base', 'stateExemptInterest']) {
      this.register(`usNolForState.${f}`,          ParameterValueType.currency('USD'));
    }
    // Design 144 phase 5 — the year's §21 credit and federal AGI, left for the state settle.
    this.register('usDependentCareForState.year',  ParameterValueType.year());
    for (const f of ['credit', 'agi', 'allowable']) {
      this.register(`usDependentCareForState.${f}`, ParameterValueType.currency('USD'));
    }
    // Design 134 step 4g-3: the elections, and the last three returns' figures.
    this.register('usFarmingLossCarryback',        ParameterValueType.boolean());
    this.register('usFarmIncomeAveraging',         ParameterValueType.boolean());
    this.registerPattern('usReturnHistory.*.year',            ParameterValueType.year());
    for (const f of ['ordinary', 'gain', 'jBase', 'nolBase', 'nolUsed']) {
      this.registerPattern(`usReturnHistory.*.${f}`, ParameterValueType.currency('USD'));
    }
    this.registerPattern('usReturnHistory.*.brackets.*.*',     ParameterValueType.decimal(4));
    this.registerPattern('usReturnHistory.*.ltcgBrackets.*.*', ParameterValueType.decimal(4));
    this.register('usSsWagesYTD',                  ParameterValueType.currency('USD'));
    this.registerPattern('usSsWagesByPersonYTD.*', ParameterValueType.currency('USD'));
    // Design 144 phase 4 — §21: per-person SE earnings and the year's dependent care paid.
    this.registerPattern('usSeEarningsByPersonYTD.*', ParameterValueType.currency('USD'));
    this.register('usDependentCareYTD',            ParameterValueType.currency('USD'));
    this.register('usWithheldYTD',                 ParameterValueType.currency('USD'));
    this.register('statePrepaidTaxYTD',            ParameterValueType.currency('USD'));
    this.register('usSection988GainYTD',           ParameterValueType.currency('USD'));
    this.register('usSection988DisallowedLossYTD', ParameterValueType.currency('USD'));
    this.register('usBondInterestYTD',             ParameterValueType.currency('USD'));
    // Design 150 — §1296 ordinary income and ordinary loss (mark and sale).
    this.register('usPficInclusionYTD',            ParameterValueType.currency('USD'));
    this.register('usPficDeductionYTD',            ParameterValueType.currency('USD'));
    this.register('usStateExemptInterestYTD',      ParameterValueType.currency('USD'));   // #859
    this.registerPattern('k401ContributionsYTD.*.*', ParameterValueType.currency('USD'));
    this.registerPattern('auPersonDiscountableGainsYTD.*', ParameterValueType.currency('AUD'));
    // The return held open for a pending wash-sale re-file (tax-file-classes.js) is a
    // copy of the top-level YTD fields, so it types exactly as they do.
    this.registerMirrorPrefix('usPendingReturn.');

    // Wash-sale bookkeeping (design 94 §8.1). The loss amounts are left untyped until
    // their currency is pinned (see the coverage gate's allow-list).
    this.registerPattern('washPendingLosses.*.units',         ParameterValueType.decimal(4));
    this.registerPattern('washSaleLedger.*.matchedFraction',  ParameterValueType.percentage());
    this.registerPattern('washSaleLedger.*.filedYear',        ParameterValueType.year());

    // Market and security index levels (design 101 §6): 100 at sim start.
    this.registerPattern('marketIndex.*.price',   ParameterValueType.index());
    this.registerPattern('marketIndex.*.total',   ParameterValueType.index());
    this.registerPattern('securityIndex.*.price', ParameterValueType.index());
    this.registerPattern('securityIndex.*.total', ParameterValueType.index());
    this.register('marketIndexAsOfMs',            ParameterValueType.date());

    // Plan-level scalars.
    this.registerPattern('people.*.lifeExpectancy',     ParameterValueType.integer());
    // Design 118: Social Security claim age (null = FRA) and the stamped claim month.
    this.registerPattern('people.*.ssClaimAge',         ParameterValueType.integer());
    this.registerPattern('people.*.ssEntitledMs',       ParameterValueType.date());
    // Design 118 phase 4: what a widow(er) inherits, set at the spouse's death.
    this.registerPattern('people.*.ssSurvivorPia',       ParameterValueType.currency('USD'));
    this.registerPattern('people.*.ssSurvivorRatio',     ParameterValueType.decimal(6));
    this.registerPattern('people.*.ssSurvivorRibLimCap', ParameterValueType.decimal(6));
    this.registerPattern('people.*.ssSurvivorFromMs',    ParameterValueType.date());
    this.register('deficitMonths',                      ParameterValueType.integer());
    this.register('discretionarySharePct',              ParameterValueType.percentage());
    this.register('drawdownRebalanceWeight',            ParameterValueType.decimal(2));
    // Design 65 Lever A: one [0,1] sell-order weight per asset class. Always stamped once a load
    // runs the scenario schema (issue #802), so the leaves need a type like every other weight.
    this.registerPattern('drawdownSleeveWeights.*',     ParameterValueType.decimal(4));
    this.register('cumulativeConsumptionMarginalUtility', ParameterValueType.decimal(6));
    this.register('cumulativeConsumptionUtilityCount',  ParameterValueType.integer());
  }

  /**
   * Register an exact-path → ValueType mapping.
   * Overwrites any prior registration for the same path.
   */
  register(path, valueType) {
    this._exact.set(path, valueType);
  }

  /**
   * Register a glob pattern → ValueType mapping.
   * Patterns are tested in registration order; first match wins.
   * Supported wildcards: `*` = one segment (no dots), `**` = any segments.
   * Idempotent: re-registering the same glob replaces the prior entry (the
   * registry is reused across scenario rebuilds, so callers may re-register).
   */
  registerPattern(glob, valueType) {
    this._removePattern(glob);
    this._patterns.push({ glob, re: _globToRegex(glob), vt: valueType });
  }

  /**
   * Like registerPattern but inserts at the front, so this glob is tested
   * before any previously-registered (less specific) pattern. Used for
   * per-account / per-asset holdings paths that must win over the generic
   * code-less `*.holdings.*` globs registered in the constructor.
   */
  registerPatternFront(glob, valueType) {
    this._removePattern(glob);
    this._patterns.unshift({ glob, re: _globToRegex(glob), vt: valueType });
  }

  _removePattern(glob) {
    const i = this._patterns.findIndex(p => p.glob === glob);
    if (i !== -1) this._patterns.splice(i, 1);
  }

  /**
   * Register exact field paths for an account, using the account's currency.
   * Call once per account immediately after _assignAccount() stamps stateKey.
   * Exact registrations override any matching glob pattern for that account.
   *
   * @param {string}  stateKey  - e.g. 'usSavingsAccount'
   * @param {object}  account   - Account instance; reads account.currency?.code
   */
  registerAccount(stateKey, account) {
    this.registerDisplayRecord(stateKey, account, 'account');
    const code = account?.currency?.code ?? null;
    const vt   = ParameterValueType.currency(code);
    this.register(`${stateKey}.balance`,          vt);
    // The contribution/earnings ledger lives only on RetirementAccount (design 53 §2);
    // register its display paths only when the account actually carries them.
    if ('contributionBasis' in account) this.register(`${stateKey}.contributionBasis`, vt);
    if ('earningsBasis' in account)     this.register(`${stateKey}.earningsBasis`,     vt);
    if ('derivedIncomeBasis' in account) this.register(`${stateKey}.derivedIncomeBasis`, vt);
    // Loan (liability) interest rate (design 54).
    if ('interestRate' in account)      this.register(`${stateKey}.interestRate`, ParameterValueType.rate());
    if (account?.type === 'loan') {
      for (const f of LOAN_MONEY_STAMPS) this.register(`${stateKey}.${f}`, vt);
    }
    this.register(`${stateKey}.minimumBalance`,   vt);
    this.register(`${stateKey}.loanBalance`,      vt);
    // Holdings per-account stamp with the account's currency (design 25 §5.6).
    // Front-inserted so the coded per-account pattern wins over the generic
    // code-less `*.holdings.*` globs registered in the constructor.
    this.registerPatternFront(`${stateKey}.holdings.*.marketValue`, vt);
    this.registerPatternFront(`${stateKey}.holdings.*.costBasis`,   vt);
    // Unit prices and bond face are the account's money too. So is the per-country
    // cost base: the residency step-up stamps it from the lot's marketValue
    // (AccountService.recordResidencyChange), so `.AU` on a USD account is USD.
    this.registerPatternFront(`${stateKey}.holdings.*.pricePerUnit`,        vt);
    this.registerPatternFront(`${stateKey}.holdings.*.faceValue`,           vt);
    this.registerPatternFront(`${stateKey}.holdings.*.parPerUnit`,          vt);
    this.registerPatternFront(`${stateKey}.holdings.*.costBaseByCountry.*`, vt);
    this.registerPatternFront(`${stateKey}.costBaseStepUpByCountry.*`,      vt);
    // #840 — the AU base of a US retirement interest, in the account's currency.
    this.registerPatternFront(`${stateKey}.auInterest.costBaseByCountry.*`, vt);
    this.register(`${stateKey}.balanceAtResidencyChange`, vt);
    // IRA rollover basis (design 53) and each recorded conversion.
    this.register(`${stateKey}.rolloverContribBasis`,  vt);
    this.register(`${stateKey}.rolloverEarningsBasis`, vt);
    // Super's tax-free component (s307-210, #690).
    this.register(`${stateKey}.taxFreeComponent`, vt);
    this.registerPatternFront(`${stateKey}.rolloverConversions.*.amount`,        vt);
    this.registerPatternFront(`${stateKey}.rolloverConversions.*.taxableAmount`, vt);
  }

  /**
   * Register exact money field paths for a RealProperty / Collectible, using
   * the asset's currency code (falling back to its country when the currency
   * descriptor is absent). Mirrors registerAccount() for non-account assets so
   * the display layer can resolve a native currency for conversion (design 10).
   *
   * @param {string} stateKey  - e.g. 'usHouseProperty'
   * @param {object} asset     - RealProperty | Collectible; reads currency?.code or country
   */
  registerAsset(stateKey, asset) {
    this.registerDisplayRecord(stateKey, asset, 'asset');
    const code = asset?.currency?.code ?? currencyForCountry(asset?.country);
    const vt   = ParameterValueType.currency(code);
    this.register(`${stateKey}.value`,                   vt);
    this.register(`${stateKey}.costBasis`,               vt);
    this.register(`${stateKey}.mortgageBalance`,         vt);
    this.register(`${stateKey}.monthlyMortgage`,         vt);
    this.register(`${stateKey}.balanceAtResidencyChange`, vt);
    // Rental income (design 48)
    this.register(`${stateKey}.monthlyRent`,             vt);
    this.register(`${stateKey}.accumulatedDepreciation`, vt);
    this.register(`${stateKey}.occupancyRate`,           ParameterValueType.rate());
    this.register(`${stateKey}.rentalExpenseRatio`,      ParameterValueType.rate());
    this.register(`${stateKey}.mortgageInterestRate`,    ParameterValueType.rate());
    this.register(`${stateKey}.landValueRatio`,          ParameterValueType.rate());
    // Running costs and repairs (design 75), all in the asset's currency.
    this.register(`${stateKey}.annualRunningCost`,       vt);
    this.register(`${stateKey}.capitalizedImprovements`, vt);
    this.register(`${stateKey}.repairMedian`,            vt);
    // Per-country cost base, stepped up from the asset's own value (design 36 §12.2).
    this.registerPatternFront(`${stateKey}.costBaseByCountry.*`, vt);
    // The 1 July 2027 deemed-sale record on a dwelling (design 132 §7.2).
    this.register(`${stateKey}.auDeemedSale2027.value`,                   vt);
    this.register(`${stateKey}.auDeemedSale2027.accumulatedDepreciation`, vt);
    this.register(`${stateKey}.auDeemedSale2027.capitalizedImprovements`, vt);
    this.register(`${stateKey}.auDeemedSale2027.priceLevel`,              ParameterValueType.decimal(4));
    this.register(`${stateKey}.auDeemedSale2027.fxRate`,                  ParameterValueType.fxRate());
  }

  /**
   * Register exact income field paths for a person, using the person's
   * per-field native currency (design 10 §Phase 5). wageCurrency stamps
   * `people.<id>.monthlyWage`; ssCurrency stamps
   * `people.<id>.socialSecurityMonthly`. Each defaults from residency /
   * citizenship when the person carries no explicit code.
   *
   * @param {object} person  Person instance; reads id, wageCurrency, ssCurrency
   */
  registerPerson(person) {
    const id = person?.id;
    if (!id) return;
    // Design 70: persons both *carry* a display name (`people.<id>.*` rows) and
    // *supply* one (they disambiguate same-named accounts by owner).
    if (person.name) { this._personNames.set(id, person.name); this._labels = null; }
    this.registerDisplayRecord(`people.${id}`, person, 'person');
    const fallback = _personDefaultCurrency(person);
    const wage = person.wageCurrency ?? fallback;
    const ss   = person.ssCurrency   ?? fallback;
    this.register(`people.${id}.monthlyWage`,           ParameterValueType.currency(wage));
    this.register(`people.${id}.socialSecurityMonthly`, ParameterValueType.currency(ss));
  }

  /**
   * Register the state paths of a person's job spells (design 116 §4.3). Index-keyed
   * because `spells` is an array sorted by start; each base wage is stamped with its
   * own spell's currency, which may differ from the person's (a US job, then an AU one).
   *
   * @param {object}        person  Person instance; reads id, wageCurrency
   * @param {Array<object>} jobs    this person's `cfg.jobs` rows, any order
   */
  registerSpells(person, jobs) {
    const id = person?.id;
    if (!id || !Array.isArray(jobs) || jobs.length === 0) return;
    const fallback = person.wageCurrency ?? _personDefaultCurrency(person);
    const sorted = [...jobs].sort((a, b) =>
      (Date.parse(a.startDate ?? '') || -Infinity) - (Date.parse(b.startDate ?? '') || -Infinity));
    sorted.forEach((j, i) => {
      const base = `people.${id}.spells.${i}`;
      this.register(`${base}.baseMonthlyWage`, ParameterValueType.currency(j.wageCurrency ?? fallback));
      this.register(`${base}.startMs`,         ParameterValueType.date());
      this.register(`${base}.endMs`,           ParameterValueType.date());
      this.register(`${base}.realGrowth`,      ParameterValueType.rate());
      this.register(`${base}.selfEmployed`,    ParameterValueType.boolean());
    });
  }

  /**
   * Stamp a list of exact state paths to a single currency code. Used for
   * free-standing money params (design 10 §Phase 5) whose native currency is
   * chosen in the param editor (e.g. monthlyExpenses → its expense breakdown).
   *
   * @param {string[]} paths  exact state field paths
   * @param {string}   code   currency code (e.g. 'USD' / 'AUD')
   */
  registerCurrencyPaths(paths, code) {
    if (!code || !Array.isArray(paths)) return;
    for (const path of paths) {
      const had = this._exact?.get?.(path);
      this.register(path, had?.kind === 'currency'
        ? ParameterValueType.currency(code, { priceIndex: had.priceIndex, fxAt: had.fxAt })
        : ParameterValueType.currency(code));
    }
  }

  /**
   * Stamp EXPENSE_FIGURE_PATHS with the units MonthlyExpensesHandler keeps them in:
   * `code` is its base currency, `mode` its expense denomination. Only RESIDENCE re-bases
   * at the anchor; USD/AUD hold the figure in that currency and convert at spot. Every
   * mode indexes at the residence rate (InflationAdjustReducer).
   *
   * @param {string} code  the handler's base currency, 'USD' | 'AUD'
   * @param {string} [mode='RESIDENCE']  'RESIDENCE' | 'USD' | 'AUD'
   */
  stampExpenseFigure(code, mode = 'RESIDENCE') {
    const fixed = mode === 'USD' || mode === 'AUD';
    const vt = ParameterValueType.expenseFigure(fixed ? mode : (code ?? 'USD'), fixed ? 'spot' : 'anchor');
    for (const path of EXPENSE_FIGURE_PATHS) this.register(path, vt);
  }

  // ─── Display names (design 70) ─────────────────────────────────────────────

  /**
   * Retain a record's human name against its stateKey so the display layer can
   * show "US Marge IRA" where it renders `beq1IraAccount` today. Called for free
   * by registerAccount / registerAsset / registerPerson; call it directly only
   * for records that stamp currency paths without a model instance (design 63
   * inline bequest assets).
   *
   * The stateKey remains the identity everywhere (params, journal rows, state
   * map); this is a *label* layer only — nothing here is serialized, and the map
   * is rebuilt from the records on every load, so a rename never re-keys.
   *
   * @param {string} stateKey
   * @param {object} record    - reads name, country, ownerId
   * @param {'account'|'asset'|'person'|'loan'} [kind]  only 'account' joins accountBalanceKeys()
   */
  registerDisplayRecord(stateKey, record, kind = 'asset') {
    if (!stateKey || !record) return;
    this._displayRecords.set(stateKey, {
      name:    record.name    ?? null,
      country: record.country ?? null,
      ownerId: record.ownerId ?? null,
      kind,
    });
    this._labels = null; // a new record can create (or resolve) a collision
  }

  /**
   * The display label for a stateKey, or null when the key names no known
   * record (a bare metric, an intermediate state path). Callers own the
   * fallback — the contract is `displayNameFor(k) ?? toLabel(k)` — so an
   * unregistered key renders exactly as it does today.
   *
   * @param {string} stateKey  - e.g. 'usSavings2Account'
   * @returns {string|null}    - e.g. 'US Shared Checking'
   */
  displayNameFor(stateKey) {
    if (!stateKey) return null;
    if (this._labels === null) this._rebuildLabels();
    return this._labels.get(stateKey) ?? null;
  }

  /**
   * The `<stateKey>.balance` paths of every registered account. Lets the
   * per-account journal reports scope themselves to the real account set
   * instead of the `contains 'account.balance'` substring (design 63 §14.6),
   * which silently drops any key not spelled `…Account`.
   *
   * @returns {string[]}
   */
  accountBalanceKeys() {
    const keys = [];
    for (const [sk, rec] of this._displayRecords) {
      if (rec.kind === 'account') keys.push(`${sk}.balance`);
    }
    return keys;
  }

  /**
   * Derive every label at once. Two passes: the base label first, then a
   * disambiguating suffix on *only* the names that collide — so the common
   * (unique) case stays clean and the rare case stays distinguishable.
   * @private
   */
  _rebuildLabels() {
    this._labels = new Map();
    const byBase = new Map(); // base label → [stateKey]
    for (const [sk, rec] of this._displayRecords) {
      const base = _baseLabel(rec, sk);
      this._labels.set(sk, base);
      if (!byBase.has(base)) byBase.set(base, []);
      byBase.get(base).push(sk);
    }
    for (const [base, keys] of byBase) {
      if (keys.length < 2) continue;
      // Owner first (the human-meaningful tiebreaker); fall back to the stateKey
      // when the owner does not disambiguate (unowned, or same owner twice).
      const owners = keys.map(sk => this._personNames.get(this._displayRecords.get(sk).ownerId) ?? null);
      const ownersDisambiguate = owners.every(o => o) && new Set(owners).size === keys.length;
      keys.forEach((sk, i) => {
        this._labels.set(sk, `${base} · ${ownersDisambiguate ? owners[i] : sk}`);
      });
    }
  }

  /**
   * Resolve the ValueType for a field path.
   * Returns ValueType.unknown() when no registration matches.
   *
   * @param {string} fieldPath - e.g. 'usSavingsAccount.balance'
   * @returns {ParameterValueType}
   */
  resolve(fieldPath) {
    const exact = this._exact.get(fieldPath);
    if (exact) return exact;
    const path = _canonicalPath(fieldPath);
    if (path !== fieldPath) {
      const canonExact = this._exact.get(path);
      if (canonExact) return canonExact;
    }
    for (const { re, vt } of this._patterns) {
      if (re.test(path)) return vt;
    }
    for (const prefix of this._mirrors) {
      if (path.startsWith(prefix)) return this.resolve(path.slice(prefix.length));
    }
    return ParameterValueType.unknown();
  }

  /**
   * Declare that the subtree under `prefix` holds copies of top-level fields, so
   * `usPendingReturn.usCapitalGainsYTD` types as `usCapitalGainsYTD` does. Tried
   * only after every exact path and glob misses.
   *
   * @param {string} prefix  e.g. 'usPendingReturn.' (include the trailing dot)
   */
  registerMirrorPrefix(prefix) {
    if (!this._mirrors.includes(prefix)) this._mirrors.push(prefix);
  }

  /**
   * Whether a numeric field is a quantity worth plotting over time. Dates and years
   * are numbers but name a position, so they render as static rows (design 101 R-3).
   */
  isChartable(fieldPath) {
    return !NON_CHARTABLE_KINDS.has(this.resolve(fieldPath).kind);
  }

  /** Whether a non-numeric field reports live status rather than identity/config (§9.5). */
  isStatus(fieldPath) {
    return this.resolve(fieldPath).status === true;
  }

  /** Inject the AppDisplaySettings (read for the active display currency). */
  set displaySettings(ds)   { this._displaySettings   = ds ?? null; }
  /** The injected AppDisplaySettings, or null. Read by plugins for timezone-aware
   *  date formatting (formatDate) and the active display currency. */
  get displaySettings()     { return this._displaySettings; }

  /** Inject the CurrencyConverter used for native → display conversion. */
  set currencyConverter(c)  { this._currencyConverter = c ?? null; }

  /**
   * Inject a provider returning the state snapshot whose recorded exchange
   * rate should be used when a caller does not pass an explicit `{ state }`.
   * Typically `() => sim.state`.
   */
  set rateStateProvider(fn) { this._rateStateProvider = fn ?? null; }

  /**
   * Inject the dated price-level history a real display deflates by when a caller
   * passes `{ at: <timestamp> }` (design 79 §3). Duck-typed `{ levelAt(ts, cc) }` —
   * a `JournalPriceLevels` in the app. `{ at: 'live' }` needs no source: it reads the
   * same state the FX conversion does.
   */
  set priceLevelSource(src) { this._priceLevelSource = src ?? null; }

  /**
   * Format a value using its registered ValueType.
   * For unknown or non-numeric types that need richer formatting
   * (dates, objects, arrays), returns null so the caller can fall back
   * to its own renderer.
   *
   * When a display currency is wired and differs from a currency field's native
   * code, the value is converted (design 10 §Phase 4) and formatted with the
   * display currency's symbol. Conversion uses `opts.state` when provided (the
   * snapshot relevant to that value), else the injected rate-state provider. If
   * no rate is available the value renders in its native currency unchanged.
   *
   * A real value basis (design 79) applies only when the caller says which instant
   * the value belongs to — see {@link presentForDisplay} for `at` / `priceLevel`.
   *
   * @param {string} fieldPath
   * @param {*}      value
   * @param {{ state?: object, at?: 'live'|number|Date, priceLevel?: object }} [opts]
   * @returns {string|null}  formatted string, or null for unknown/non-scalar
   */
  format(fieldPath, value, opts = {}) {
    if (value == null) return '—';
    const vt = this.resolve(fieldPath);
    if (vt.kind === 'unknown' && typeof value !== 'number') return null;
    // Dates go through the display timezone (UTC or local) when one is wired.
    const fmtDate = this._displaySettings?.formatDate;
    if (vt.kind === 'date' && fmtDate && (typeof value === 'number' || value instanceof Date)) {
      return fmtDate(value instanceof Date ? value : new Date(value));
    }
    if (vt.kind === 'currency' && typeof value === 'number') {
      const display = this._toDisplayCurrency(vt, fieldPath, value, opts.state ?? this._datedRateState(opts.at));
      const shown   = display ?? { vt, value };
      // Deflate AFTER conversion, by the country of the currency now shown (design
      // 79 §7), or by the field's own index when it names one (an expense figure).
      // Not inside _toDisplayCurrency: that returns null for a value already in the
      // display currency, and those need deflating too.
      const level = this._realPriceLevel(shown.vt.currencyCode, { ...opts, ...vt.displayOpts() });
      return _fmt(shown.vt, level == null ? shown.value : shown.value / level);
    }
    return _fmt(vt, value);
  }

  /**
   * Resolve a currency value to the active display currency, or null when no
   * conversion should apply (no display preference, already native, code-less
   * source, or no rate available).
   *
   * @returns {{ vt: ParameterValueType, value: number } | null}
   */
  _toDisplayCurrency(vt, fieldPath, value, state) {
    const display = this._displaySettings?.displayCurrency;
    if (!display || !this._currencyConverter) return null;
    const native = vt.currencyCode;
    if (!native) { this._warnCodeless(fieldPath); return null; }
    if (native === display) return null;
    const src       = state ?? this._rateStateProvider?.() ?? null;
    const anchored  = vt.fxAt === 'anchor' ? this._atAnchor(value, native, display, src) : null;
    const converted = anchored ?? this._currencyConverter.convert(value, native, display, src);
    if (converted == null) return null; // no recorded rate → render native
    return { vt: ParameterValueType.currency(display), value: converted };
  }

  /** The active display currency code, or null when none is wired. */
  displayCurrencyCode() { return this._displaySettings?.displayCurrency ?? null; }

  /**
   * Read a dotted path off the injected rate state — the same snapshot
   * `_toDisplayCurrency` converts against. Lets a non-display consumer (the
   * report currency normaliser) reach the run's recorded FX rate without
   * wiring a second provider. Returns null when no state is injected.
   *
   * @param {string} path  e.g. 'effectiveExchangeRates.USD_AUD'
   * @returns {*|null}
   */
  currentStateValue(path) {
    const state = this._rateStateProvider?.() ?? null;
    if (!state || !path) return null;
    return path.split('.').reduce((o, k) => (o == null ? null : o[k]), state) ?? null;
  }

  /**
   * The one money hop for display (design 10 §Phase 4, design 79 §3): convert a raw
   * amount from its native code to the active display currency, then — only when the
   * value basis is real AND the caller named the instant the value belongs to —
   * deflate it by that instant's price level for the country of the currency shown.
   *
   * Deflation is opt-in on purpose. The same hop formats MC ensemble aggregates (no
   * single state), journal rows (each its own date) and tax documents (statutory,
   * always nominal). A blanket deflator would read the live sim state for all three:
   * two wrong answers and one misrepresented filing. So a caller that passes neither
   * `at` nor `priceLevel` gets nominal, exactly as before design 79.
   *
   * @param {number} value
   * @param {string} nativeCode  e.g. 'USD'
   * @param {object} [opts]
   * @param {object} [opts.state]  the snapshot to convert against (default: the injected rate state)
   * @param {'live'|number|Date} [opts.at]  the instant the value belongs to: 'live' reads the
   *   price level off `opts.state` / the rate state; a timestamp reads the injected price-level source
   * @param {object} [opts.priceLevel]  an explicit `{ US, AU }` level map, e.g. a state's
   *   `inflationAccumulator`
   * @param {string} [opts.priceIndex]  the accumulator to deflate by instead of the shown
   *   currency's country ('RESIDENCE' for an expense figure; a type's displayOpts())
   * @param {'spot'|'anchor'} [opts.fxAt]  'anchor' converts USD↔AUD at the expense
   *   re-basing rate, which is one rate per run (see _atAnchor)
   * @returns {{ value: number, code: string, symbol: string, basis: 'real'|'nominal' }}
   *   `basis` is what was APPLIED: 'nominal' whenever no level was found, so a caller
   *   never labels an undeflated number real.
   */
  presentForDisplay(value, nativeCode, opts = {}) {
    let code = nativeCode, amount = value;
    const display = this._displaySettings?.displayCurrency;
    if (display && display !== nativeCode) {
      const anchored = opts.fxAt === 'anchor' ? this._atAnchor(value, nativeCode, display, opts.state) : null;
      if (anchored != null) { code = display; amount = anchored; }
      else if (this._currencyConverter) {
        const state = opts.state ?? this._datedRateState(opts.at) ?? this._rateStateProvider?.() ?? null;
        const conv  = this._currencyConverter.convert(value, nativeCode, display, state);
        if (conv != null) { code = display; amount = conv; }
      }
    }
    const level = this._realPriceLevel(code, opts);
    if (level != null) amount /= level;
    return { value: amount, code, symbol: _currencySymbol(code), basis: level == null ? 'nominal' : 'real' };
  }

  /**
   * Convert a raw amount to the active display currency, returning the pieces for
   * callers that do their own (e.g. compact "$1.5M") formatting. Same hop as
   * {@link presentForDisplay}; kept for its existing callers.
   *
   * @param {number} value
   * @param {string} nativeCode  e.g. 'USD'
   * @param {object} [opts]  see presentForDisplay
   * @returns {{ value: number, code: string, symbol: string, basis: 'real'|'nominal' }}
   */
  convertForDisplay(value, nativeCode, opts = {}) {
    return this.presentForDisplay(value, nativeCode, opts);
  }

  /**
   * Format a raw amount given its native currency code (not a state path),
   * converting to the active display currency when one is set and differs.
   * Used for action-payload money fields whose currency comes from the
   * TypeRegistry rather than a registered state path. Returns null for
   * non-numeric input.
   *
   * @param {number} value
   * @param {string} nativeCode  e.g. 'USD'
   * @param {{ maximumFractionDigits?: number, state?: object, at?: 'live'|number|Date, priceLevel?: object }} [opts]
   * @returns {string|null}
   */
  formatAmount(value, nativeCode, opts = {}) {
    if (typeof value !== 'number' || !nativeCode) return null;
    const { value: amount, code } = this.presentForDisplay(value, nativeCode, opts);
    const max = opts.maximumFractionDigits ?? 2;
    return new Intl.NumberFormat('en-US', {
      style: 'currency', currency: code,
      minimumFractionDigits: Math.min(2, max), maximumFractionDigits: max,
    }).format(amount);
  }

  /**
   * The FX rates in force at a dated value's own date, for a REAL display only (design
   * 79 §7): deflating by one date's price level while converting at another date's rate
   * is internally inconsistent. Nominal keeps converting at the live rate (design 10's
   * single-rate behaviour, unchanged), so this returns null unless the basis is real
   * and `at` is a date.
   */
  _datedRateState(at) {
    if (at == null || at === 'live' || this.valueBasis() !== 'real') return null;
    return this._priceLevelSource?.stateAt?.(at instanceof Date ? at.getTime() : at) ?? null;
  }

  /**
   * Restate a dated series for display (design 79 §5/§6), ALL OR NOTHING: every point
   * converted at its own date's rate and, under a real basis, divided by its own date's
   * price level. If any point cannot be restated the way its neighbours were, the whole
   * series comes back nominal — a series that is partly real is worse than one that is
   * plainly nominal, because nothing on the axis can say which points are which.
   *
   * @param {Array<number|null>} values
   * @param {Array<Date|number>} dates   same length as `values`
   * @param {string} nativeCode
   * @param {object} [typeOpts]  the field type's displayOpts() (price index, FX rule)
   * @returns {{ values: Array<number|null>, code: string, basis: 'real'|'nominal' }}
   *   `basis` 'real' only when every point was deflated; nominal otherwise, with the
   *   values exactly as given and `code` the native code.
   */
  restateSeries(values, dates, nativeCode, typeOpts = {}) {
    const nominal = { values, code: nativeCode, basis: 'nominal' };
    if (this.valueBasis() !== 'real' || !values?.length) return nominal;
    const out = new Array(values.length);
    let code = null;
    for (let i = 0; i < values.length; i++) {
      const v = values[i];
      if (v == null) { out[i] = v; continue; }
      const p = this.presentForDisplay(v, nativeCode, { ...typeOpts, at: dates[i] });
      if (p.basis !== 'real' || (code != null && p.code !== code)) return nominal;
      code = p.code;
      out[i] = p.value;
    }
    return code == null ? nominal : { values: out, code, basis: 'real' };
  }

  /** The active value basis ('nominal' | 'real'); nominal when no settings are wired. */
  valueBasis() { return this._displaySettings?.valueBasis === 'real' ? 'real' : 'nominal'; }

  /**
   * The price level a real display divides by, or null when the value stays nominal:
   * the basis is nominal, the caller named no instant, the currency has no country,
   * or no positive level is recorded. Never an assumed 1.0 — a nominal number under a
   * real label is the defect design 79 exists to remove (`JournalPriceLevels.toReal`).
   */
  _realPriceLevel(shownCode, { at, priceLevel, state, priceIndex } = {}) {
    if (this.valueBasis() !== 'real') return null;
    const cc = priceIndex ?? countryForCurrency(shownCode);
    if (!cc) return null;
    let level = null, map = null;
    if (priceLevel != null)  level = (map = priceLevel)[cc];
    else if (at === 'live')  level = (map = (state ?? this._rateStateProvider?.() ?? null)?.inflationAccumulator)?.[cc];
    else if (at != null)     level = this._priceLevelSource?.levelAt?.(at instanceof Date ? at.getTime() : at, cc);
    // The residence index is born at 1.0 and first written at the first yearly advance,
    // so a recorded level map without it is a state from before that advance (or a
    // scenario whose saved initial state predates the index): exactly 1, not unknown.
    if (level == null && cc === 'RESIDENCE' && map != null && Object.keys(map).length > 0) level = 1;
    return typeof level === 'number' && level > 0 ? level : null;
  }

  /**
   * Convert an expense-figure amount USD↔AUD at the anchor it was re-based at
   * (MonthlyExpensesHandler, rebaseAtAnchor): the rate frozen at the move, else the
   * authored anchor. One rate per run, read off `state` when it carries one, else the
   * live rate state: a dated chart sample records only spot. Null when no anchor is
   * known (a single-country plan), so the caller falls back to spot.
   */
  _atAnchor(value, fromCode, toCode, state) {
    const src = (state?.expenseRebaseRates || state?.baseExchangeRates) ? state : this._rateStateProvider?.() ?? null;
    const audPerUsd = src?.expenseRebaseRates?.USD_AUD ?? src?.baseExchangeRates?.USD_AUD;
    if (!Number.isFinite(audPerUsd) || audPerUsd <= 0) return null;
    if (fromCode === 'USD' && toCode === 'AUD') return value * audPerUsd;
    if (fromCode === 'AUD' && toCode === 'USD') return value / audPerUsd;
    return null;
  }

  /** Warn once per path when a currency value cannot be converted (no code). */
  _warnCodeless(fieldPath) {
    if (this._warnedCodeless.has(fieldPath)) return;
    this._warnedCodeless.add(fieldPath);
    console.warn(
      `[StateSchemaRegistry] currency conversion requested for '${fieldPath}' but ` +
      `no native currencyCode is registered; rendering native.`,
    );
  }

}

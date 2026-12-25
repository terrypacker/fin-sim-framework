/*
 * Copyright (c) 2026 Terry Packer.
 *
 * Licensed under the Apache License, Version 2.0 (the "License");
 * you may not use this file except in compliance with the License.
 * You may obtain a copy of the License at
 *
 *     http://www.apache.org/licenses/LICENSE-2.0
 */

import { BaseComponent } from '../components/base-component.js';
import { LoanRateTermsForm } from '../common/loan-rate-terms-form.js';
import { bindParamLinkedField } from '../scenario/param-linked-field.js';
import { defaultCurrencyForCountry } from '../../finance/country-codes.js';
import { RATE_KEYS } from '../../finance/economic-regimes/rate-keys.js';
import { ALLOCATION_VALUES } from '../../finance/holdings/allocation.js';
import { DIVIDEND_ELECTION_ROLES } from '../../finance/state/account-roles.js';
import { SYNTHETIC_SECURITY_PREFIX } from '../../finance/holdings/security.js';
import { rateKeyOptionsHtml } from './rate-key-options.js';
import { effectiveEquityReturn } from '../../finance/holdings/effective-return.js';
import { hasCashFloor } from '../../finance/account-rules/cash-floor.js';
import { drawdownOrderAdvisory } from '../../finance/services/drawdown-order-advisory.js';
import { normalizeForwardLadder } from '../../finance/behavioral/forward-ladder.js';

const FIXED_COUNTRY    = new Set(['401k', 'roth', 'ira', 'super']);
// Liability types: `balance` is debt owed (positive), net worth subtracts it, and
// neither a drawdown priority nor a minimum balance means anything — the ctor forces
// drawdownPriority null and nothing reads minimumBalance on a loan (design 54 §8).
const LIABILITY_TYPES  = new Set(['loan']);
// Cash account types eligible to be flagged the country's transaction account
// (design 55 §7). Only these expose the isTransactionAccount checkbox + param.
const CASH_TYPES       = new Set(['checking', 'savings']);
// Account types that expose the Prime-relative cash-rate field (design 56). Cash
// accounts (the whole balance is cash) plus brokerage (its CASH sleeve, if any).
const CASH_RATE_TYPES  = new Set(['checking', 'savings', 'brokerage']);
// Holdings-bearing types (brokerage + retirement) — drive holdings-editor visibility.
const INVESTMENT_TYPES = new Set(['brokerage', '401k', 'roth', 'ira', 'super']);
// Deposit types the Div 775 ledger can track (design 147, `isAuForexPool`).
const AU_FOREX_TYPES   = new Set(['checking', 'savings', 'brokerage', 'offset']);
// Types carrying the contribution/earnings ledger — the only ones that show (and
// persist) the basis fields (design 53 §2). Brokerage is holdings-only.
const RETIREMENT_TYPES = new Set(['401k', 'roth', 'ira', 'super']);
/** The MSBS funded-benefit mix inputs, `[data-id, rate key]` (design 119 §6.4). */
const MSBS_MIX_INPUTS = [
  ['msbsMixEquityAu', 'EQUITY_AU'], ['msbsMixEquityIntl', 'EQUITY_INTL_EX_AU'],
  ['msbsMixBonds', 'FIXED_INCOME_AU'], ['msbsMixCash', 'SAVINGS_AU'],
];
const ALLOCATIONS      = [...ALLOCATION_VALUES];

// Rate Key choices live in `rate-key-options.js` — shared with the securities editor,
// which picks the same key for an INSTRUMENT that this one picks for a lot (design 94
// step 10). Two lists composed slightly differently would drift.

/**
 * Default native currency for an account, by type then country. Fixed-country
 * retirement accounts pin their currency (super→AUD; 401k/roth/ira→USD);
 * variable-country accounts follow the selected country.
 */
function _defaultCurrency(type, country) {
  if (type === 'super') return 'AUD';
  if (FIXED_COUNTRY.has(type)) return 'USD';
  return defaultCurrencyForCountry(country);
}

/**
 * Properties a standalone loan may be linked to: every one. A loan linked to a property
 * that carries its own mortgage is the other part of a SPLIT (design 113 §8) — an AU
 * fixed part beside a variable one — and the sale, offset and rental paths all read
 * every loan on the property (`findLoansForProperty`). Before that, a second loan on a
 * mortgaged property was the invisible half of a double-count, which is why this list
 * used to exclude them. The author reduces the property's own Mortgage Bal. to its part.
 */
function _linkableProperties(properties, _currentKey) {
  return (properties ?? []).filter(p => p?.stateKey);
}

/**
 * AccountEditor — renders the account edit form from tpl-account-editor into
 * a given container (typically a modal body).
 *
 * Communicates outward via callbacks:
 *   onSave(data)         — user clicked Save
 *   onDelete(id)         — user clicked Delete
 *   onHistory(node)      — user clicked History
 */
export class AccountEditor extends BaseComponent {
  /**
   * @param {{
   *   parent?:   BaseComponent,
   *   container: HTMLElement,
   *   node:      object|null,    — Account graph node, or null for a new account
   *   people:    object[],       — Person graph nodes for owner dropdown
   *   realProperties: object[],  — RealProperty nodes for the offset/loan property picker
   *   accounts:  object[],       — sibling Account nodes for the loan payment-source picker
   *   onSave:    function(object): void,
   *   onDelete:  function(string): void,
   *   onHistory: function(object): void,
   * }}
   */
  constructor({ parent, container, node, people = [], realProperties = [], accounts = [],
                onSave, onDelete, onHistory,
                links = null, onParamChange = null, onOpenParam = null, primeRates = {},
                securities = null, marketRates = null }) {
    super({ parent });
    this._container = container;
    this._node      = node;
    this._people    = people;
    this._realProperties = realProperties;
    this._accounts  = accounts;
    // Central-bank Prime rates by country (design 56), e.g. { US: 0.045, AU: 0.0435 }.
    // Used to render the cash "Interest Rate" field as an absolute (Prime + spread)
    // and to convert the entered absolute back to a stored `primeSpread` on save.
    this._primeRates = primeRates ?? {};
    // The scenario's instrument registry (design 94 §4), `id → frozen Security`. Supplied
    // by the host from `scenarioSecurityRegistry(cfg)` — the SAME composition the loader
    // projects into `state.securities`, so the picker can never offer an instrument the
    // run does not have. Null when the host predates step 9: the picker then renders the
    // holding's own id as the only option, which preserves a value it cannot enumerate
    // rather than silently clearing it.
    this._securities = securities ?? null;
    // The scenario's equity market returns (design 99 P3), `rateKey → { total, yield }`,
    // supplied by the host from `marketRatesOf(cfg)` — the plan's CURRENT market params,
    // as `primeRates` is for Prime. Null (a host that does not supply them) hides the
    // derived expected-return line rather than showing one computed off the defaults.
    this._marketRates = marketRates ?? null;
    this.onSave     = onSave    ?? null;
    this.onDelete   = onDelete  ?? null;
    this.onHistory  = onHistory ?? null;
    this._links     = links;          // ParamFieldLinks — fields backed by a param (design/32)
    this.onParamChange = onParamChange ?? null;
    this.onOpenParam   = onOpenParam   ?? null;
    this._linkedFields = new Set();   // domain fields routed through a param (excluded from save)
    this._holdings  = [];   // mutable working copy of the holdings array
    this._tbodyEl   = null; // cached tbody reference for refreshes
    this._rootEl    = null;
  }

  render() {
    const el     = this._getTemplate('tpl-account-editor');
    const isEdit = !!(this._node?.id);
    this._applyInheritedBadge(el, this._node);

    // Initialise working holdings copy before anything touches the DOM. Normalize the
    // legacy design-59 `treasury` boolean to the design-66 taxExemption enum so an
    // older node still round-trips through the editor (mirrors Holding.fromJSON).
    this._holdings = (this._node?.holdings ?? []).map(h => {
      const { treasury, ...rest } = h;
      return {
        ...rest,
        taxExemption: h.taxExemption ?? (treasury ? 'state' : 'none'),
        issuingState: h.issuingState ?? null,
      };
    });

    // Which holdings' detail sub-rows are expanded (by holding id). Persisted here so
    // the disclosure state survives the re-renders that field edits trigger. Existing
    // holdings load collapsed; newly added ones auto-expand (see the "+ Add" handler).
    this._expanded = new Set();

    // Populate fields
    el.querySelector('[data-id="name"]').value    = this._node?.name ?? '';
    el.querySelector('[data-id="balance"]').value = this._node?.balance ?? 0;

    const typeSelect         = el.querySelector('[data-id="type"]');
    typeSelect.value         = this._node?.type ?? 'checking';
    typeSelect.disabled      = isEdit; // type cannot change after creation

    el.querySelector('[data-id="country"]').value        = this._node?.country ?? 'US';

    // Native currency (design 10 §Phase 5): default by type/country, overridable.
    const curSelect = el.querySelector('[data-id="currency"]');
    curSelect.value = this._node?.currency?.code
      ?? _defaultCurrency(typeSelect.value, this._node?.country ?? 'US');
    // Keep the currency default in sync when the country changes (variable-country
    // accounts only); leaves an explicit user choice for fixed-country types.
    this.listen(el.querySelector('[data-id="country"]'), 'change', (e) => {
      if (!FIXED_COUNTRY.has(typeSelect.value)) {
        curSelect.value = _defaultCurrency(typeSelect.value, e.target.value);
      }
      // The Prime baseline is country-specific, so the "= Prime + spread" hint
      // (and the absolute the entered value implies) shifts when the country does.
      this._refreshCashRateHint(el);
      // …and so does the market a lot with no Rate Key of its own resolves to.
      this._refreshExpectedReturn();
      // Country drives the currency default, and currency gates the §988 fields.
      this._applyFxBasisVisibility(el, typeSelect.value);
      // On a NEW account the country also decides the ROLE a brokerage will be given,
      // and the role is what gates the DRIP election (design 106 §4) — a US brokerage
      // flipped to AU stops being able to act on one until phase 1b.
      const reinvestRow = el.querySelector('[data-id="reinvestDividendsRow"]');
      if (reinvestRow) reinvestRow.style.display = this._showsReinvestElection(el) ? '' : 'none';
    });

    // §988 currency basis (design 87). Populated here and re-gated whenever the
    // currency changes — an account flipped to USD is no longer a §988 pool.
    el.querySelector('[data-id="fxBasisRate"]').value = this._node?.fxBasisRate ?? '';
    el.querySelector('[data-id="cashDeductibleFraction"]').value =
      this._node?.deductibleFraction ?? '';
    this.listen(curSelect, 'change', () => this._applyFxBasisVisibility(el, typeSelect.value));
    this.listen(el.querySelector('[data-id="fxBasisRate"]'), 'input',
      () => this._refreshFxBasisHint(el));

    el.querySelector('[data-id="ownershipType"]').value  = this._node?.ownershipType ?? 'sole';
    el.querySelector('[data-id="minimumBalance"]').value = this._node?.minimumBalance ?? 0;
    el.querySelector('[data-id="isTransactionAccount"]').checked = !!this._node?.isTransactionAccount;
    const holdOnly = el.querySelector('[data-id="rebalanceExcluded"]');
    if (holdOnly) holdOnly.checked = this._node?.rebalanceExcluded === true;
    const forexPrivate = el.querySelector('[data-id="auForexPrivate"]');
    if (forexPrivate) forexPrivate.checked = this._node?.auForexPrivate === true;
    // Dividend-reinvestment election (design 106 §4). Tri-state: '' is "no opinion",
    // which is why the record's null must map to '' and not to 'false'.
    const reinvestSel = el.querySelector('[data-id="reinvestDividends"]');
    if (reinvestSel) {
      reinvestSel.value = this._node?.reinvestDividends == null
        ? '' : String(!!this._node.reinvestDividends);
      // Per-security overrides read the account's default for their "Default" label, so
      // re-render the list whenever the account-level answer changes.
      this.listen(reinvestSel, 'change', () => this._refreshReinvestBySecurity(el));
    }
    // Working copy: edited by the rows, written back on save. Entries for securities the
    // account no longer holds are dropped there, not here — see `_readForm`.
    this._reinvestBySecurity = { ...(this._node?.reinvestDividendsBySecurity ?? {}) };
    this._refreshReinvestBySecurity(el);

    // Forward ladder (design 135 §3.3) — brokerage only; see _renderForwardLadder.
    this._renderForwardLadder(el);

    // Cash "Interest Rate" (design 56): the user edits the ABSOLUTE rate; on save it
    // is stored as `primeSpread = absolute − Prime(country)`. Show the absolute the
    // account currently implies (Prime + spread, or its legacy absolute interestRate).
    const cashRateInput = el.querySelector('[data-id="cashRate"]');
    const absNow = this._cashRateAbsolute(this._node, this._node?.country ?? 'US');
    cashRateInput.value = absNow == null ? '' : +absNow.toFixed(6);
    this.listen(cashRateInput, 'input', () => this._refreshCashRateHint(el));
    this._refreshCashRateHint(el);

    const dp = this._node?.drawdownPriority;
    const dpInput = el.querySelector('[data-id="drawdownPriority"]');
    dpInput.value = dp ?? '';
    this.listen(dpInput, 'input', () => this._refreshDrawdownHint(el));
    this.listen(el.querySelector('[data-id="type"]'), 'change', () => this._refreshDrawdownHint(el));
    this._refreshDrawdownHint(el);

    // contributionBasis: a NEW account is left blank (placeholder "= balance"), so the
    // derived earningsBasis defaults to 0 — "all principal" (design 53 §8, the chosen
    // default). An existing account shows its stored contributions. earningsBasis is
    // computed read-only from balance − contributionBasis; _syncEarningsBasis owns it.
    el.querySelector('[data-id="contributionBasis"]').value = this._node?.contributionBasis ?? '';
    // Super draw date (design 119 §6.1): blank = from the lawful release date.
    const ds = this._node?.drawStartDate;
    el.querySelector('[data-id="drawStartDate"]').value = ds ? String(ds).slice(0, 10) : '';
    // Super tax-free component (#690): blank = none.
    el.querySelector('[data-id="taxFreeComponent"]').value = this._node?.taxFreeComponent ?? '';
    // MSBS (design 119 §6.4). The scheme is fixed once the account exists, like its type.
    const schemeSel = el.querySelector('[data-id="superScheme"]');
    schemeSel.value    = this._node?.scheme === 'MSBS' ? 'MSBS' : '';
    schemeSel.disabled = !!this._node?.id;
    this.listen(schemeSel, 'change', () => this._applyTypeVisibility(el, typeSelect.value));
    el.querySelector('[data-id="unfundedEmployerBenefit"]').value = this._node?.unfundedEmployerBenefit ?? '';
    el.querySelector('[data-id="fundedEmployerBenefit"]').value   = this._node?.fundedEmployerBenefit ?? '';
    const se = this._node?.serviceEndDate;
    el.querySelector('[data-id="serviceEndDate"]').value = se ? String(se).slice(0, 10) : '';
    el.querySelector('[data-id="officerOnExit"]').checked = !!this._node?.officerOnExit;
    el.querySelector('[data-id="pensionShare"]').value = this._node?.pensionShare ?? '';
    const mix = this._node?.fundedAllocation ?? {};
    for (const [id, key] of MSBS_MIX_INPUTS) {
      el.querySelector(`[data-id="${id}"]`).value = mix[key] ?? '';
    }

    // Owner dropdown
    this._populateOwnerSelect(el, this._people, this._node?.ownerId ?? null);

    // Offset → property picker (design 53 §3 / 54 P3)
    this._populatePropertySelect(el, this._realProperties, this._node?.offsetsPropertyKey ?? null);

    // Loan (liability) fields — design 54 §2 terms + design 86 G2/G3/G6/G7.
    this._renderLoanFields(el);

    // Show/hide conditional sections
    this._applyTypeVisibility(el, typeSelect.value);
    this.listen(typeSelect, 'change', () => {
      this._applyTypeVisibility(el, typeSelect.value);
      curSelect.value = _defaultCurrency(typeSelect.value, el.querySelector('[data-id="country"]').value);
    });

    // earningsBasis is derived (design 53 §8): recompute it live whenever either
    // input — a free-scalar balance or the contributions — changes. (Holdings-driven
    // balance edits cascade through _syncBalance, which also calls _syncEarningsBasis.)
    this.listen(el.querySelector('[data-id="balance"]'),          'input', () => this._syncEarningsBasis(el));
    this.listen(el.querySelector('[data-id="contributionBasis"]'), 'input', () => this._syncEarningsBasis(el));

    // Holdings — editable table (design 25 §9 + design 29 taxLossPartner)
    this._renderHoldings(el);

    // Delete / History buttons (edit only)
    const deleteBtn  = el.querySelector('[data-id="deleteBtn"]');
    const historyBtn = el.querySelector('[data-id="historyBtn"]');
    deleteBtn.style.display  = isEdit ? '' : 'none';
    historyBtn.style.display = isEdit ? '' : 'none';

    this.listen(el.querySelector('[data-id="saveBtn"]'), 'click', () => {
      // A forward ladder the engine would refuse is refused HERE, with its reason beside the
      // fields, rather than saved and discovered as a Rebuild that will not compile.
      if (this._forwardLadderError(el)) { this._refreshForwardLadderHint(el); return; }
      if (this.onSave) this.onSave(this._readForm(el));
    });

    this.listen(deleteBtn, 'click', () => {
      if (this.onDelete && this._node?.id) this.onDelete(this._node.id);
    });

    this.listen(historyBtn, 'click', () => {
      if (this.onHistory) this.onHistory(this._node);
    });

    this._bindParamLinks(el);

    this._container.replaceChildren(el);
    this._rootEl = el;
  }

  /**
   * Route fields backed by a scenario param through that param (design/32):
   * show the param value, write the param on change, badge + click-through, and
   * record the field so _readForm omits it from the service payload. Only an
   * existing account (with a stateKey) can match a node-linked param; a brand-new
   * account never does. `balance` is only linked when it is a free scalar — when
   * holdings drive the balance it is computed, so the param-link would mislead.
   */
  _bindParamLinks(el) {
    this._linkedFields = new Set();
    const stateKey = this._node?.stateKey;
    if (!stateKey || !this._links) return;

    // contributionBasis is a generated param (design 55) on retirement accounts;
    // linking it routes edits through the param so the param→record cascade applies
    // the user's value on Rebuild instead of overwriting it with the stale param.
    // getParamFor returns null for account types without the param, so listing it
    // unconditionally is safe.
    const toNumber = (raw) => Number(raw) || 0;
    const candidates = [
      { dataId: 'minimumBalance',      field: 'minimumBalance',      coerce: toNumber },
      { dataId: 'contributionBasis',   field: 'contributionBasis',   coerce: toNumber },
      // Boolean transaction-account flag (§7) — the checkbox passes its `.checked`.
      { dataId: 'isTransactionAccount', field: 'isTransactionAccount', coerce: (raw) => !!raw },
      // Tri-state Boolean (design 106 §4): the select passes its string value, and ''
      // — "follow the plan-wide default" — has to survive as null rather than collapsing
      // to false, which is a different election.
      { dataId: 'reinvestDividends', field: 'reinvestDividends',
        coerce: (raw) => (raw === '' || raw == null ? null : raw === 'true' || raw === true) },
      { dataId: 'drawStartDate', field: 'drawStartDate', coerce: (raw) => raw || null },
      { dataId: 'taxFreeComponent', field: 'taxFreeComponent',
        coerce: (raw) => (raw === '' || raw == null ? null : Number(raw)) },
      // MSBS pension share (design 119 D7): blank is the default full pension.
      { dataId: 'pensionShare', field: 'pensionShare', coerce: (raw) => (raw === '' || raw == null ? 1 : Number(raw)) },
    ];
    // `balance` is param-linked only when it is a free scalar. When holdings drive the
    // balance it is computed (and no balance param is generated), so linking would
    // mislead — see _syncBalance / the generator skip.
    if (this._holdings.length === 0) candidates.push({ dataId: 'balance', field: 'balance', coerce: toNumber });

    for (const { dataId, field, coerce } of candidates) {
      const param = this._links.getParamFor('account', stateKey, field);
      if (!param) continue;
      const input   = el.querySelector(`[data-id="${dataId}"]`);
      const labelEl = input?.closest('.node-field')?.querySelector('label');
      bindParamLinkedField({
        input, labelEl, param, coerce,
        onChange: () => this.onParamChange?.(),
        onOpen:   (p) => this.onOpenParam?.(p),
      });
      this._linkedFields.add(field);
    }
  }

  // ─── Loan (liability) — design 54 §2 + design 86 ────────────────────────────

  /**
   * Populate and wire the loan section. Every design-86 field is blank/off by default,
   * which reproduces the pre-86 loan exactly: no term, no interest-only, the
   * "deductible iff a linked property rents" rule, and a §988 booking rate stamped at
   * the first payment. Blanks must round-trip as **null**, not 0 — 0 is a real maturity
   * year and a real "nothing is deductible" fraction.
   */
  _renderLoanFields(el) {
    const n = this._node;
    // The rate field edits the ABSOLUTE the lender quotes; storage is Prime-relative
    // (design 56), exactly as on a cash account and on the property's mortgage rate.
    // The rate type (design 113) decides whether that storage applies at all: a FIXED loan
    // stores the absolute, and a FIXED_PERIOD loan stores its REVERT rate that way.
    this._loanRateTerms = new LoanRateTermsForm({
      el, prefix: '', rateId: 'loanRate', rateHintId: 'loanRateHint',
      ioId: 'interestOnly', maturityId: 'maturityDate', primeRates: this._primeRates,
      listen: (target, evt, fn) => this.listen(target, evt, fn),
    });
    this._loanRateTerms.render(n, { isNew: !n || n.type !== 'loan' });

    el.querySelector('[data-id="monthlyPayment"]').value        = n?.monthlyPayment        ?? 0;
    el.querySelector('[data-id="interestOnly"]').checked        = n?.interestOnly          ?? false;
    // Loan-term dates (design 117): a date input takes 'YYYY-MM-DD' only.
    el.querySelector('[data-id="interestOnlyUntil"]').value = n?.interestOnlyUntil ? String(n.interestOnlyUntil).slice(0, 10) : '';
    el.querySelector('[data-id="maturityDate"]').value      = n?.maturityDate      ? String(n.maturityDate).slice(0, 10)      : '';
    el.querySelector('[data-id="deductibleFraction"]').value    = n?.deductibleFraction    ?? '';
    el.querySelector('[data-id="bookingFxRate"]').value         = n?.bookingFxRate         ?? '';

    this._populateLoanPropertySelect(el, n?.linkedPropertyKey ?? null);
    this._populatePaymentSourceSelect(el, n?.paymentSourceKey ?? null);

    const refreshTerm = () => this._refreshLoanTermHint(el);
    for (const id of ['interestOnly', 'interestOnlyUntil', 'maturityDate']) {
      this.listen(el.querySelector(`[data-id="${id}"]`), 'change', refreshTerm);
      this.listen(el.querySelector(`[data-id="${id}"]`), 'input',  refreshTerm);
    }
    refreshTerm();
  }

  /**
   * Describe the loan's life from the three term fields, because their interaction is
   * the part that is easy to author wrong — in particular an IO expiry with no maturity
   * date has nothing to amortise over, so `scheduledLoanPayment` falls back to the
   * authored fixed payment (a real behaviour, almost never the intended one).
   */
  _refreshLoanTermHint(el) {
    const hint = el.querySelector('[data-id="loanTermHint"]');
    if (!hint) return;
    const io       = el.querySelector('[data-id="interestOnly"]').checked;
    const ioUntil  = el.querySelector('[data-id="interestOnlyUntil"]').value;
    const maturity = el.querySelector('[data-id="maturityDate"]').value;

    if (!io && !ioUntil && !maturity) { hint.textContent = ''; return; }
    if (!io) {
      hint.textContent = maturity
        ? `P&I, discharged in full on ${maturity}.`
        : 'IO Until applies to an interest-only loan only — tick Interest Only.';
      return;
    }
    if (!ioUntil) { hint.textContent = 'Interest-only for life — Monthly Payment is inert.'; return; }
    hint.textContent = maturity
      ? `Interest-only to ${ioUntil}, then P&I re-amortised over the remaining term to ${maturity}.`
      : `Interest-only to ${ioUntil}, then the fixed Monthly Payment — set a Maturity Date to re-amortise instead.`;
  }

  /** Loan → property picker; see {@link _linkableProperties} for what is offered. */
  _populateLoanPropertySelect(el, selectedKey) {
    const sel = el.querySelector('[data-id="linkedPropertyKey"]');
    if (!sel) return;
    sel.innerHTML = '<option value="">— none (standalone) —</option>';
    for (const p of _linkableProperties(this._realProperties, selectedKey)) {
      const opt       = document.createElement('option');
      opt.value       = p.stateKey;
      opt.textContent = p.name || p.stateKey;
      if (p.stateKey === selectedKey) opt.selected = true;
      sel.appendChild(opt);
    }
  }

  /**
   * Loan → payment-source picker (design 54 P4). Keyed by **stateKey**, the only form
   * `resolveLoanCashKey` can look up; the loan itself is excluded (it cannot pay
   * itself), as are other loans.
   */
  _populatePaymentSourceSelect(el, selectedKey) {
    const sel = el.querySelector('[data-id="paymentSourceKey"]');
    if (!sel) return;
    sel.innerHTML = '<option value="">— default —</option>';
    let matched = false;
    for (const a of (this._accounts ?? [])) {
      if (!a?.stateKey || a.type === 'loan') continue;
      const opt       = document.createElement('option');
      opt.value       = a.stateKey;
      opt.textContent = a.name || a.stateKey;
      if (a.stateKey === selectedKey) { opt.selected = true; matched = true; }
      sel.appendChild(opt);
    }
    // Preserve a key that no longer names a live account rather than silently
    // re-defaulting the loan's payment source on the next save.
    if (selectedKey && !matched) {
      const opt       = document.createElement('option');
      opt.value       = selectedKey;
      opt.textContent = `${selectedKey} (missing)`;
      opt.selected    = true;
      sel.appendChild(opt);
    }
  }

  // ─── Holdings ───────────────────────────────────────────────────────────────

  _renderHoldings(el) {
    const section = el.querySelector('[data-id="holdingsSection"]');
    const tbody   = el.querySelector('[data-id="holdingsTbody"]');
    const addBtn  = el.querySelector('[data-id="addHoldingBtn"]');
    if (!section || !tbody) return;

    this._tbodyEl = tbody;
    this._expectedReturnEl = el.querySelector('[data-id="expectedReturn"]');
    this._countryEl        = el.querySelector('[data-id="country"]');

    // Visibility: always show for investment account types
    const type = this._node?.type ?? el.querySelector('[data-id="type"]')?.value ?? '';
    section.style.display = (INVESTMENT_TYPES.has(type) || this._holdings.length > 0) ? '' : 'none';

    this._refreshHoldingsTbody();
    this._syncBalance(el);

    if (addBtn) {
      this.listen(addBtn, 'click', () => {
        const newId = `h-${Date.now()}`;
        this._holdings.push({
          id:             newId,
          label:          '',
          allocation:     'EQUITY',
          rateKey:        '',
          marketValue:    0,
          costBasis:      0,
          dividendYield:  null,
          couponRate:     null,
          couponFrequency: 2,     // design 66 §G10a: semi-annual default
          duration:       null,
          taxLossPartner: null,
          taxExemption:   'none',
          issuingState:   null,
          purchaseDate:   null,
          maturityDate:   null,   // design 66 §G4: null ⇒ perpetual bond fund
          faceValue:      null,
          zeroCoupon:      false,  // design 66 §G6
          inflationLinked: false,  // design 66 §G5
        });
        this._expanded.add(newId);   // open its detail so the fields are visible
        this._refreshHoldingsTbody();
        this._syncBalance(this._rootEl);
      });
    }

    this._wireLadderBuilder(el);
  }

  /**
   * Bond-ladder builder (design 66 §G8). "+ Bond ladder" reveals an inline form;
   * "Build" expands (total, rungs, spacing, first term, tax, coupon, roll, zero/TIPS)
   * into N staggered *individual* BOND rungs appended to the holdings table. Each rung
   * is a plain Holding the existing table then renders/edits — the ladder is "baked",
   * not a hidden object. With roll ON every rung carries `rollAtMaturity` +
   * `rollTermYears = rungs·spacing` (the ladder length), so BondMaturityReducer rolls
   * a maturing near rung to the far end and the {1,…,N} spacing self-perpetuates.
   */
  _wireLadderBuilder(el) {
    const ladderBtn   = el.querySelector('[data-id="ladderBtn"]');
    const builder     = el.querySelector('[data-id="ladderBuilder"]');
    const buildBtn    = el.querySelector('[data-id="ladderBuildBtn"]');
    const cancelBtn   = el.querySelector('[data-id="ladderCancelBtn"]');
    if (!ladderBtn || !builder) return;

    const lf = (name) => builder.querySelector(`[data-lf="${name}"]`);

    this.listen(ladderBtn, 'click', () => {
      builder.style.display = builder.style.display === 'none' ? '' : 'none';
    });
    if (cancelBtn) this.listen(cancelBtn, 'click', () => { builder.style.display = 'none'; });

    if (buildBtn) {
      this.listen(buildBtn, 'click', () => {
        const total   = Number(lf('total')?.value) || 0;
        const rungs   = Math.max(2, Math.min(30, Math.round(Number(lf('rungs')?.value) || 5)));
        const spacing = Math.max(0.5, Number(lf('spacing')?.value)   || 1);
        const first   = Math.max(0,   Number(lf('firstTerm')?.value) || 1);
        const te      = lf('taxExemption')?.value ?? 'none';
        const couponRaw = lf('couponRate')?.value;
        const coupon  = couponRaw === '' || couponRaw == null ? null : Number(couponRaw);
        const roll    = !!lf('roll')?.checked;
        const zero    = !!lf('zeroCoupon')?.checked;
        const tips    = !!lf('inflationLinked')?.checked;
        const freq    = Number(lf('couponFrequency')?.value) || 2;  // design 66 §G10a
        if (total <= 0) { lf('total')?.focus(); return; }

        // Even face split across rungs; the ladder length (roll-to-tail term) is the
        // span from the first rung to the last: first + (rungs−1)·spacing.
        const face = +(total / rungs).toFixed(2);
        const ladderTermYears = +(first + (rungs - 1) * spacing).toFixed(4);
        const now  = new Date();
        const stamp = Date.now();

        for (let k = 0; k < rungs; k++) {
          const yearsOut = first + k * spacing;
          const maturity = new Date(now.getTime() + yearsOut * 365.25 * 24 * 60 * 60 * 1000);
          this._holdings.push({
            id:             `ladder-${stamp}-${k}`,
            label:          `Ladder ${k + 1}/${rungs}`,
            allocation:     'BOND',
            rateKey:        '',
            marketValue:    face,
            costBasis:      face,
            dividendYield:  null,
            couponRate:     coupon,
            couponFrequency: freq,                   // design 66 §G10a
            duration:       +yearsOut.toFixed(2),   // ≈ time-to-maturity at issue
            taxLossPartner: null,
            taxExemption:   te,
            issuingState:   null,
            purchaseDate:   now,
            maturityDate:   maturity,
            faceValue:      face,
            rollAtMaturity: roll,
            rollTermYears:  roll ? ladderTermYears : null,
            zeroCoupon:      zero,
            inflationLinked: tips,
          });
        }

        builder.style.display = 'none';
        this._refreshHoldingsTbody();
        this._syncBalance(this._rootEl);
      });
    }
  }

  /**
   * The holdings table keeps only the columns every allocation shares — Label,
   * Allocation, Rate Key, Market Value — on one line. Everything allocation-specific
   * (cost basis, dividend/coupon rate, TLH partner, and the design-66 bond terms)
   * moves into a per-row detail sub-row that expands under a disclosure chevron, so
   * the grid no longer carries a stack of N/A cells or a crammed bond column. CASH has
   * no per-holding detail, so it shows no chevron. Expanded state is tracked by holding
   * id in `this._expanded` and survives the re-renders that field edits trigger.
   */
  _refreshHoldingsTbody() {
    // The per-security election list is derived from the holdings, so it follows them:
    // change a lot's security, add a lot or delete one, and the rows must agree.
    queueMicrotask(() => this._refreshReinvestBySecurity());
    const tbody = this._tbodyEl;
    if (!tbody) return;
    tbody.replaceChildren();

    const COL_COUNT = 6; // expand · label · allocation · rateKey · marketValue · delete

    for (let i = 0; i < this._holdings.length; i++) {
      const h        = this._holdings[i];
      const alloc    = h.allocation ?? 'EQUITY';
      const hasDetail = this._holdingHasDetail(alloc);
      const expanded  = hasDetail && this._expanded.has(h.id);

      const allocOpts = ALLOCATIONS.map(a =>
        `<option value="${a}"${h.allocation === a ? ' selected' : ''}>${a}</option>`
      ).join('');

      const expandCell = hasDetail
        ? `<td class="h-expand-cell"><button class="h-expand${expanded ? ' is-open' : ''}" type="button" aria-expanded="${expanded}" title="${expanded ? 'Hide' : 'Show'} details">▸</button></td>`
        : '<td class="h-expand-cell"></td>';

      const tr = document.createElement('tr');
      tr.className = 'h-row';
      tr.innerHTML = `
        ${expandCell}
        <td><input class="h-input" data-f="label" value="${_escape(h.label ?? '')}" placeholder="Label"/></td>
        <td><select class="h-input" data-f="allocation">${allocOpts}</select></td>
        <td>${_rateKeyCellHtml(h, this._instrumentOverride(h, 'rateKey'))}</td>
        <td><input class="h-input h-num" type="number" data-f="marketValue" value="${h.marketValue ?? 0}"${_bySharesTitle(h)}/></td>
        <td class="h-actions"><button class="btn btn-xs btn-warn h-delete" type="button">✕</button></td>
      `;
      tbody.appendChild(tr);

      // Allocation-specific fields live in a full-width detail sub-row.
      let detailTr = null;
      if (hasDetail) {
        detailTr = document.createElement('tr');
        detailTr.className = 'h-detail-row';
        detailTr.style.display = expanded ? '' : 'none';
        detailTr.innerHTML = `
          <td class="h-detail-gutter"></td>
          <td class="h-detail-cell" colspan="${COL_COUNT - 1}">
            <div class="h-detail">${this._holdingDetailHtml(h, i)}</div>
          </td>
        `;
        tbody.appendChild(detailTr);
      }

      this._wireHoldingRow(tr, detailTr, i);

      // Disclosure toggle — flip persisted state + show/hide without a full re-render.
      const expandBtn = tr.querySelector('.h-expand');
      if (expandBtn && detailTr) {
        expandBtn.addEventListener('click', () => {
          const open = !this._expanded.has(h.id);
          if (open) this._expanded.add(h.id); else this._expanded.delete(h.id);
          detailTr.style.display = open ? '' : 'none';
          expandBtn.classList.toggle('is-open', open);
          expandBtn.setAttribute('aria-expanded', String(open));
          expandBtn.title = open ? 'Hide details' : 'Show details';
        });
      }

      tr.querySelector('.h-delete').addEventListener('click', () => {
        // Null out any taxLossPartner references to this holding
        const removedId = this._holdings[i].id;
        this._expanded.delete(removedId);
        this._holdings.splice(i, 1);
        for (const h2 of this._holdings) {
          if (h2.taxLossPartner === removedId) h2.taxLossPartner = null;
        }
        this._refreshHoldingsTbody();
        this._syncBalance(this._rootEl);
      });
    }
  }

  /** Does this allocation carry any per-holding detail fields? (CASH does not.) */
  _holdingHasDetail(alloc) {
    return alloc === 'EQUITY' || alloc === 'GOLD' || alloc === 'BOND';
  }

  /**
   * The instrument a position is held IN (design 94 §4), or null.
   *
   * @param {object} h - a holding
   * @returns {object|null} the frozen Security record
   */
  _securityFor(h) {
    if (h?.securityId == null) return null;
    return this._securities?.[h.securityId] ?? null;
  }

  /**
   * What the SECURITY says about one instrument-level field, or `undefined` when it is
   * silent — and `undefined` is the whole point of the return type.
   *
   * `instrumentOf` merges `{ ...holding, ...security }`, so any key PRESENT on the
   * security wins, INCLUDING one holding an explicit `null` (design 94 §4 rule 2). An
   * editor that showed a writable box for such a field would be lying twice over: the
   * number in it is not the one the engine reads, and typing into it changes nothing.
   * So the test has to be `in`, not `!= null` — `??` is precisely the mistake the
   * `destinationKey` guard was written for.
   *
   * @returns {*} the security's value, or `undefined` if it declares none
   */
  _instrumentOverride(h, field) {
    const sec = this._securityFor(h);
    if (!sec || !(field in sec)) return undefined;
    return sec[field];
  }

  /**
   * Render a control as INHERITED: disabled, showing the security's value, captioned
   * with where it came from.
   *
   * Deliberately still rendered rather than hidden. A field that vanishes when a
   * security is picked leaves the reader unable to see what the instrument actually
   * says — which is the same "lying by omission" the cube's security column fixes on
   * the reporting side (design 94 §3 item 6).
   */
  _inheritedFieldHtml(label, value, symbol) {
    const shown = value == null || value === '' ? '—' : String(value);
    return `<label class="h-df h-df--inherited" title="From the security '${_escape(symbol)}' — edit the instrument, not the lot (design 94 §5.1)">`
      + `<span class="h-df-label">${_escape(label)} <span class="h-df-from">· ${_escape(symbol)}</span></span>`
      + `<input class="h-input" value="${_escape(shown)}" disabled/></label>`;
  }

  /**
   * Options for the security picker: every instrument in the scenario's registry, with
   * the four synthetic market securities grouped apart from the authored ones.
   *
   * The split matters. `sec-auto-EQUITY_US` is what design 94 step 3's migration gave
   * every equity lot, so it is by far the most common value and would otherwise sit in
   * an undifferentiated list looking like something an author chose. Grouping says which
   * ones are the plan's own.
   *
   * A value not in the registry is preserved as its own option rather than dropped —
   * a scenario edited against a stale registry must not silently lose a lot's instrument.
   */
  _securityOptionsHtml(selected) {
    const cur  = selected ?? '';
    const all  = Object.values(this._securities ?? {});
    const label = (sec) => sec.symbol || sec.name || sec.id;
    const opt   = (sec) =>
      `<option value="${_escape(sec.id)}"${sec.id === cur ? ' selected' : ''}>${_escape(label(sec))}</option>`;

    const authored  = all.filter(sec => !sec.id.startsWith(SYNTHETIC_SECURITY_PREFIX));
    const synthetic = all.filter(sec =>  sec.id.startsWith(SYNTHETIC_SECURITY_PREFIX));

    const parts = [`<option value=""${cur === '' ? ' selected' : ''}>— none —</option>`];
    if (authored.length)  parts.push(`<optgroup label="Scenario securities">${authored.map(opt).join('')}</optgroup>`);
    if (synthetic.length) parts.push(`<optgroup label="Market (auto)">${synthetic.map(opt).join('')}</optgroup>`);
    if (cur && !all.some(sec => sec.id === cur)) {
      parts.push(`<optgroup label="Not in this scenario"><option value="${_escape(cur)}" selected>${_escape(cur)}</option></optgroup>`);
    }
    return parts.join('');
  }

  /**
   * Build the labeled detail fields for one holding, gated by allocation (design 53
   * §5.2). Each field is a `<label class="h-df">` with a caption + control so the
   * sub-row reads as a small form rather than a run of bare inputs.
   */
  _holdingDetailHtml(h, i) {
    const alloc = h.allocation ?? 'EQUITY';
    // GOLD (design 56 §7): a commodity sleeve — like equity it carries a cost basis
    // (for the 28% collectibles CGT on disposal) but pays no dividend/coupon and has
    // no duration; it grows via its GOLD rate key.
    const showCostBasis = alloc === 'EQUITY' || alloc === 'GOLD'; // BOND: hidden (=MV); CASH: no CGT
    const showPartner   = alloc === 'EQUITY';   // TLH is equity-oriented
    const isBond        = alloc === 'BOND';
    // Periodic income binds dividendYield (EQUITY) or couponRate (BOND); GOLD
    // earn none.
    const incomeField   = alloc === 'EQUITY' ? 'dividendYield'
                        : isBond             ? 'couponRate'
                        : null;

    // A labeled cell: caption above the control.
    const field = (label, controlHtml, title = '') =>
      `<label class="h-df"${title ? ` title="${title}"` : ''}><span class="h-df-label">${label}</span>${controlHtml}</label>`;

    // ── design 94 step 9: the instrument, and what it takes over ────────────────
    //
    // `field` renders an editable box; `instrumentField` renders the SAME caption as an
    // inherited, disabled one whenever the named security declares that field. Every
    // instrument-level control below routes through it, so a lot that names a security
    // cannot show an editable value the engine will not read. That is the editor's half
    // of design 94 §5.1's partition — the position fields stay editable, the instrument
    // fields move behind the reference.
    const sec       = this._securityFor(h);
    const secLabel  = sec ? (sec.symbol || sec.name || sec.id) : '';
    // Design 150 — a PFIC under the §1296 election. A bond fund one is stock to the US
    // (#883), so its cost basis carries its US basis and is shown as an equity lot's is.
    const isPfic    = sec?.usTaxVehicle === 'PFIC_MTM' && alloc !== 'CASH';
    const instrumentField = (label, fieldName, controlHtml, title = '') => {
      const override = this._instrumentOverride(h, fieldName);
      return override === undefined
        ? field(label, controlHtml, title)
        : this._inheritedFieldHtml(label, override, secLabel);
    };

    const parts = [];

    // First, because it changes what every field under it means.
    parts.push(field('Security',
      `<select class="h-input" data-f="securityId">${this._securityOptionsHtml(h.securityId ?? '')}</select>`,
      'The INSTRUMENT this position is held in (design 94 §4). Fields the instrument '
      + 'declares are shown inherited below — edit the security, not the lot.'));

    if (showCostBasis || isPfic) {
      parts.push(field('Cost basis',
        `<input class="h-input h-num" type="number" data-f="costBasis" value="${h.costBasis ?? 0}"/>`));
    }

    // ── Shares (design 94 §9.2) — POSITION fields, so `field`, not `instrumentField` ──
    //
    // The broker's share count and this lot's price per share. Both set, Market Value is
    // their product: `syncHolding` derives the value from the two at boot, so a typed value
    // beside them would be overwritten silently. Both blank, the lot is a dollar position
    // and the run counts synthetic $100 units, as every lot did before imports carried
    // counts. EQUITY only — GOLD is never unitised, and a bond's units are its par, which
    // the run derives from its face value.
    if (alloc === 'EQUITY') {
      parts.push(field('Shares',
        `<input class="h-input h-num" type="number" step="any" min="0" data-f="units" value="${h.units ?? ''}" placeholder="—"/>`));
      parts.push(field('Price / share',
        `<input class="h-input h-num" type="number" step="any" min="0" data-f="pricePerUnit" value="${h.pricePerUnit ?? ''}" placeholder="—"/>`));
      parts.push(field('Cost / share',
        `<input class="h-input h-num" data-out="costPerShare" value="${_costPerShare(h)}" disabled/>`));
    }

    // ── Acquisition date — a POSITION field, and deliberately not an instrument one ──
    //
    // Note this goes through `field`, NOT `instrumentField`. Design 94 §5.1 puts the
    // acquisition date on the position, and `SECURITY_FIELDS` carries no such key: two
    // lots of one security, bought years apart, are two different tax lots and that is
    // the whole reason a lot exists. Routing this through the inherited path would let
    // an instrument dictate when you bought it.
    //
    // `purchaseDate` has always been read by the engine — FIFO/HIFO order
    // (`holdings-selection`), the per-country long/short split and the AU Division 115
    // ≥12-month gate (`holdings-fifo`, `holding-period`), the §1091 61-day window
    // (`wash-sale.js`, which SKIPS a lot with no date) and the design 57 §6.3 CPI
    // back-cast. Until now nothing but the bond-ladder builder could write it, so every
    // authored lot booted null, which `_purchaseTs` reads as epoch 0: oldest under FIFO,
    // long-term in both countries, past every gate. Right by accident for a position
    // genuinely held for decades, and wrong for a recent one — an RSU vest sold early
    // took long-term rates it had not earned.
    //
    // Shown for every detail-bearing allocation including GOLD. The US collectibles
    // rules that a gold ETF turns on are a long/short test too (§1(h)(4)'s 28% rate
    // reaches LONG-term collectible gain; a short-term one is ordinary), and those rules
    // are not modelled yet — but the date they need is the same date, so authoring it
    // now is what the modelling will read later.
    const purchaseVal = h.purchaseDate
      ? (h.purchaseDate instanceof Date ? h.purchaseDate.toISOString().slice(0, 10) : String(h.purchaseDate).slice(0, 10))
      : '';
    parts.push(field('Acquired',
      `<input class="h-input" type="date" data-f="purchaseDate" value="${purchaseVal}"/>`,
      'Acquisition date of this lot — drives FIFO order, the long-term/short-term split '
      + '(US >1yr, AU >=12mo) and the AU CGT cost-base indexation. Empty means "carried in '
      + 'from before the run", which is treated as held since forever.'));

    // ── Design 150 Q4 — a PFIC lot's US adjusted basis at the start of the run ──────────
    //
    // Position fields, so `field`. Shown only for a lot whose security is a PFIC under the
    // §1296 election: for it, `costBasis ÷ fxBasisRate` is the US adjusted basis in dollars
    // (the last 31 December value, if it was already being marked) and `usPficUnreversed`
    // the inclusions not yet reversed, which cap next year's deduction. Blank rate: the
    // plan's opening rate, so the first mark measures from cost. Blank sum: none.
    if (isPfic) {
      parts.push(field('US basis rate',
        `<input class="h-input h-num" type="number" step="any" min="0" data-f="fxBasisRate" value="${h.fxBasisRate ?? ''}" placeholder="opening"/>`,
        'Units of the account\'s currency per US dollar of this lot\'s US adjusted basis: cost basis '
        + '÷ this rate is the basis in dollars (design 150 Q4). Blank: the plan\'s opening rate. '
        + 'Not read in a USD account, where the cost basis is the US basis (#884).'));
      parts.push(field('Unreversed (USD)',
        `<input class="h-input h-num" type="number" step="0.01" min="0" data-f="usPficUnreversed" value="${h.usPficUnreversed ?? ''}" placeholder="0"/>`,
        '§1296(d): mark-to-market income already included for this lot, less deductions already '
        + 'taken. A later fall in value is deductible only up to this amount.'));
      // #882 — given by hand only for an arrival before the plan's first 31 December.
      parts.push(field('§1296(l) step-up (USD)',
        `<input class="h-input h-num" type="number" step="0.01" min="0" data-f="usPficStepUp" value="${h.usPficStepUp ?? ''}" placeholder="0"/>`,
        '§1296(l): for an owner who became a US person while holding this lot, how far its value on '
        + '1 January of that year exceeded its US basis. The mark measures from the US basis plus '
        + 'this; a sale\'s capital gain does not. The model stamps it itself for a move during the run.'));
    }

    if (incomeField) {
      const title = incomeField === 'dividendYield' ? 'Dividend yield' : 'Coupon rate';
      parts.push(instrumentField(title, incomeField,
        `<input class="h-input h-num" type="number" step="0.001" data-f="${incomeField}" value="${h[incomeField] ?? ''}"/>`));
    }

    if (isBond) {
      // Duration + (design 66 §G4) individual-bond terms. A `maturityDate` promotes the
      // sleeve from a perpetual bond *fund* to an *individual bond*: it pulls to par over
      // its life (duration decays, rate-driven markdowns recover) and is redeemed at
      // `faceValue` when it matures. Empty maturity ⇒ fund (the default).
      const maturityVal = h.maturityDate
        ? (h.maturityDate instanceof Date ? h.maturityDate.toISOString().slice(0, 10) : String(h.maturityDate).slice(0, 10))
        : '';
      parts.push(instrumentField('Duration (yr)', 'duration',
        `<input class="h-input h-num" type="number" step="0.1" data-f="duration" value="${h.duration ?? ''}"/>`,
        'Modified duration (years)'));
      parts.push(instrumentField('Maturity', 'maturityDate',
        `<input class="h-input" type="date" data-f="maturityDate" value="${maturityVal}"/>`,
        'Maturity date — set to model an individual bond (pulls to par, redeems at maturity); empty ⇒ a perpetual bond fund'));
      parts.push(field('Face value',
        `<input class="h-input h-num" type="number" data-f="faceValue" value="${h.faceValue ?? ''}"/>`,
        'Par / face value redeemed at maturity'));

      // Tax treatment (design 66 §G2, generalizing the design-59 Treasury flag):
      //   Taxable (none) | Treasury (state-exempt, 31 U.S.C. § 3124) |
      //   Municipal (federal-exempt; state-exempt only when the issuing state matches
      //   residence) | Muni all-state (unconditionally state-exempt).
      const te = h.taxExemption ?? 'none';
      parts.push(instrumentField('Tax treatment', 'taxExemption',
        `<select class="h-input" data-f="taxExemption">`
          + `<option value="none"${te === 'none' ? ' selected' : ''}>Taxable</option>`
          + `<option value="state"${te === 'state' ? ' selected' : ''}>Treasury</option>`
          + `<option value="federal"${te === 'federal' ? ' selected' : ''}>Municipal</option>`
          + `<option value="both"${te === 'both' ? ' selected' : ''}>Muni (all-state)</option>`
          + `</select>`,
        'Bond coupon tax treatment'));
      // The issuing-state input appears only for a (residence-dependent) Municipal.
      if (te === 'federal') {
        parts.push(field('Issuing state',
          `<input class="h-input" data-f="issuingState" value="${_escape(h.issuingState ?? '')}" maxlength="2" placeholder="ST"/>`,
          "Issuing state — coupon is state-exempt only when it matches the resident's state"));
      }

      // Coupon frequency (design 66 §G10a): payments per year; each firing pays
      // couponRate / frequency and the firings sum to the annual coupon.
      const freq = h.couponFrequency ?? 2;
      parts.push(field('Coupon freq',
        `<select class="h-input" data-f="couponFrequency">`
          + `<option value="1"${freq === 1 ? ' selected' : ''}>Annual</option>`
          + `<option value="2"${freq === 2 ? ' selected' : ''}>Semi-ann.</option>`
          + `<option value="4"${freq === 4 ? ' selected' : ''}>Quarterly</option>`
          + `</select>`,
        'Coupon frequency — payments per year (design 66 §G10a)'));

      // Accreting-bond flags (design 66 §G5/§G6): a Zero-coupon/OID bond pays no cash
      // coupon and accretes to par (annual OID = imputed ordinary income); a TIPS
      // indexes its principal to CPI (the inflation accretion is imputed "phantom"
      // income). Both step up basis and are excluded from the fixed-face pull-to-par.
      parts.push(`<label class="h-df-check" title="Zero-coupon / OID: no cash coupon; price accretes to par; annual OID is imputed ordinary income (design 66 §G6)"><input class="h-input h-check" type="checkbox" data-f="zeroCoupon"${h.zeroCoupon ? ' checked' : ''}/>Zero-coupon</label>`);
      parts.push(`<label class="h-df-check" title="TIPS / inflation-linked: principal indexes to CPI; the accretion is imputed ordinary income; coupon pays on the adjusted principal (design 66 §G5)"><input class="h-input h-check" type="checkbox" data-f="inflationLinked"${h.inflationLinked ? ' checked' : ''}/>TIPS</label>`);
      // Issue #895 — only a scalar lot needs it; a unitised one already carries its own.
      if (h.inflationLinked && h.maturityDate) {
        parts.push(field('Index ratio',
          `<input class="h-input h-num" type="number" step="0.00001" min="0" data-f="cpiIndexRatio" value="${h.cpiIndexRatio ?? ''}" placeholder="from price"/>`,
          'The bond\'s published index ratio on the plan\'s start date. Face value × this is what it would pay today. Blank infers it from the market value, which is right for a bond priced near par and too low for one bought at a discount (issue #895).'));
      }
      // #886 — held to maturity: outside the rebalance and the bond ladder, and never sold,
      // until it matures; the redeemed cash is then ordinary cash. Needs a maturity date.
      parts.push(`<label class="h-df-check" title="Hold to maturity: the rebalancer, the bond ladder and spending drawdowns leave this bond alone until it matures; its proceeds are then ordinary cash that the next rebalance invests. Needs a maturity date."><input class="h-input h-check" type="checkbox" data-f="holdToMaturity"${h.holdToMaturity ? ' checked' : ''}/>Hold to maturity</label>`);
    }

    if (showPartner) {
      // Build taxLossPartner options from sibling holdings.
      const partnerOpts = ['<option value="">— none —</option>',
        ...this._holdings
          .filter((_, j) => j !== i)
          .map(other => {
            const sel   = h.taxLossPartner === other.id ? ' selected' : '';
            const label = _escape(other.label || other.id || '');
            return `<option value="${_escape(other.id)}"${sel}>${label}</option>`;
          }),
      ].join('');
      parts.push(field('Loss partner',
        `<select class="h-input" data-f="taxLossPartner">${partnerOpts}</select>`,
        'Tax-loss-harvesting substitute'));
    }

    return parts.join('');
  }

  /**
   * Wire every `[data-f]` input across a holding's main row and (optional) detail row
   * back to `this._holdings[i]`. Extracted so the field handlers are shared by both
   * rows even though the controls now span two `<tr>`s.
   */
  _wireHoldingRow(tr, detailTr, i) {
    // Nullable per-holding number fields: an empty input means "unset" (fall back
    // to the account/regime default), not 0.
    const NULLABLE_NUM = new Set(['dividendYield', 'couponRate', 'duration', 'faceValue',
      'fxBasisRate', 'usPficUnreversed', 'usPficStepUp', 'cpiIndexRatio']);
    const rows = detailTr ? [tr, detailTr] : [tr];

    for (const row of rows) {
      row.querySelectorAll('[data-f]').forEach(input => {
        const field   = input.dataset.f;
        const isNum   = input.type === 'number';
        const isCheck = input.type === 'checkbox';
        // Shares and Price / share commit on change, not per keystroke: backspacing one to
        // empty on the way to a new number would otherwise clear the pair.
        const isShare = field === 'units' || field === 'pricePerUnit';
        const evtName = (input.tagName === 'SELECT' || isCheck || isShare) ? 'change' : 'input';

        input.addEventListener(evtName, () => {
          if (isCheck) {
            // Boolean per-holding flag — read `.checked`.
            this._holdings[i][field] = input.checked;
            if (field === 'inflationLinked') this._refreshHoldingsTbody();   // shows Index ratio
          } else if (field === 'units' || field === 'pricePerUnit') {
            _setShareField(this._holdings[i], field, input.value);
            this._refreshShareCells(this._holdings[i], tr, detailTr);
            this._syncBalance(this._rootEl);
          } else if (field === 'allocation') {
            // A share count is an EQUITY lot's: GOLD is never unitised and a bond's units
            // are par the run derives, so a count carried across would be read as either.
            if (this._holdings[i].allocation === 'EQUITY' && input.value !== 'EQUITY') {
              delete this._holdings[i].units;
              delete this._holdings[i].pricePerUnit;
            }
            this._holdings[i].allocation = input.value;
            // Bond Cost Basis is hidden and defaulted to Market Value (§5.3.4):
            // on switch to BOND, snap basis to MV so no embedded gain is authored.
            if (input.value === 'BOND') {
              this._holdings[i].costBasis = Number(this._holdings[i].marketValue) || 0;
            }
            // GOLD grows on its own commodity series (design 56 §7): pin the rate key to
            // GOLD so the sleeve doesn't inherit the account's equity/cash rate. (An empty
            // rateKey would fall through to the account default at growth time.)
            if (input.value === 'GOLD') {
              this._holdings[i].rateKey = RATE_KEYS.GOLD;
            }
            // Reveal the new allocation's detail fields immediately (no-op for CASH,
            // which has no detail row).
            if (this._holdingHasDetail(input.value)) this._expanded.add(this._holdings[i].id);
            // Re-render so the row shows exactly this allocation's inputs.
            this._refreshHoldingsTbody();
            this._syncBalance(this._rootEl);
          } else if (field === 'securityId') {
            // Which INSTRUMENT this position is in. A full re-render, because the choice
            // decides which of the fields below are still the lot's to set: the new
            // security may declare a market, a yield or a tax treatment, and each of
            // those flips its control from editable to inherited.
            this._holdings[i].securityId = input.value || null;
            this._refreshHoldingsTbody();
          } else if (field === 'taxLossPartner') {
            this._holdings[i].taxLossPartner = input.value || null;
          } else if (field === 'taxExemption') {
            // Switching to/from 'federal' (Municipal) shows/hides the issuing-state
            // input, so re-render the row (design 66 §G2).
            this._holdings[i].taxExemption = input.value;
            this._refreshHoldingsTbody();
          } else if (field === 'couponFrequency') {
            // Numeric select (design 66 §G10a): store as a Number, not the string value.
            this._holdings[i].couponFrequency = Number(input.value);
          } else if (field === 'issuingState') {
            // Store a normalized 2-letter code; empty ⇒ null (out-of-state).
            const v = input.value.trim().toUpperCase();
            this._holdings[i].issuingState = v || null;
          } else if (field === 'purchaseDate') {
            // Empty ⇒ null, i.e. "carried in from boot" — NOT epoch 0 written out as a
            // real date. The distinction is load-bearing: `_purchaseMs` in holdings-fifo
            // returns null for an absent date and the design 57 §6.3 CPI back-cast is
            // gated on that null, so materialising a 1970 date here would index a lot's
            // cost base over fifty-odd years of inflation it never lived through.
            this._holdings[i].purchaseDate = input.value ? new Date(input.value) : null;
          } else if (field === 'maturityDate') {
            // design 66 §G4: an empty date ⇒ perpetual fund; a date ⇒ individual bond.
            this._holdings[i].maturityDate = input.value ? new Date(input.value) : null;
            // Convenience: default face value to par (market value) when first set.
            if (input.value && this._holdings[i].faceValue == null) {
              this._holdings[i].faceValue = Number(this._holdings[i].marketValue) || 0;
            }
            this._refreshHoldingsTbody();
          } else if (isNum) {
            if (NULLABLE_NUM.has(field)) {
              this._holdings[i][field] = input.value === '' ? null : Number(input.value);
            } else {
              this._holdings[i][field] = Number(input.value) || 0;
            }
            if (field === 'costBasis') this._refreshShareCells(this._holdings[i], tr, detailTr);
            if (field === 'marketValue') {
              // Editor-time MV edit on a BOND keeps costBasis synced to MV (§5.3.4).
              if (this._holdings[i].allocation === 'BOND') {
                this._holdings[i].costBasis = Number(input.value) || 0;
              }
              this._syncBalance(this._rootEl);
            }
          } else {
            this._holdings[i][field] = input.value;
          }
        });
      });
    }
  }

  /**
   * Re-derive the cells a share edit moves, in place rather than by re-rendering, so the
   * input being typed into keeps its focus: Market Value (shares × price, locked while
   * both are set) and Cost / share.
   */
  _refreshShareCells(h, tr, detailTr) {
    const mv = tr.querySelector('[data-f="marketValue"]');
    if (mv) {
      mv.value    = h.marketValue ?? 0;
      mv.disabled = _pricedByShares(h);
      mv.title    = _pricedByShares(h) ? BY_SHARES_TITLE : '';
    }
    const cps = detailTr?.querySelector('[data-out="costPerShare"]');
    if (cps) cps.value = _costPerShare(h);
  }

  _syncBalance(el) {
    if (!el) return;
    const balInput = el.querySelector('[data-id="balance"]');
    if (!balInput) return;
    if (this._holdings.length > 0) {
      const total = this._holdings.reduce((s, h) => s + (Number(h.marketValue) || 0), 0);
      balInput.value    = total.toFixed(2);
      balInput.disabled = true;
      balInput.title    = 'Computed from holdings — edit holdings to change';
    } else {
      balInput.disabled = false;
      balInput.title    = '';
    }
    // Balance drives the derived earnings; keep it in step (design 53 §8).
    this._syncEarningsBasis(el);
    // Every holdings mutation (add, delete, ladder, a value or yield edit) lands here, and
    // the market-value weights move with it.
    this._refreshExpectedReturn();
  }

  /**
   * The account's expected equity return, READ-ONLY and derived from its holdings
   * (design 99 P3). An account has no growth rate of its own since design 99 P2 — each lot
   * earns its market's total return — so this shows what that adds up to, and where it
   * comes from, instead of a field that would pretend to set it. Hidden when there is
   * nothing to derive (no equity lots, or a host that supplies no market rates).
   */
  _refreshExpectedReturn() {
    const hint = this._expectedReturnEl;
    if (!hint) return;
    const r = this._marketRates ? effectiveEquityReturn({
      holdings:    this._holdings,
      country:     this._countryEl?.value ?? this._node?.country ?? null,
      role:        this._node?.role ?? null,
      securities:  this._securities,
      marketRates: this._marketRates,
    }) : null;
    if (!r) { hint.style.display = 'none'; hint.textContent = ''; return; }

    const pct = x => this._fmtPct(x);
    let text = r.taxable
      ? `Expected return ${pct(r.total)} a year = ${pct(r.price)} growth + ${pct(r.yield)} paid as dividends`
      : `Expected return ${pct(r.total)} a year (${pct(r.yield)} of it dividends)`;
    if (r.scheduled) {
      text += ` · ${r.scheduled} lot${r.scheduled === 1 ? '' : 's'} on an appreciation schedule not included`;
    }
    hint.textContent = text;
    hint.title = 'Derived from the holdings: each equity lot earns its market\'s total return '
      + '(Market Rates, set in the scenario), blended by market value. Change it there, or '
      + 'by holding a different security — an account has no rate of its own.';
    hint.style.display = '';
  }

  /**
   * earningsBasis is DERIVED, read-only (design 53 §8): the deferred-tax remainder
   * the user cannot know directly, just as `balance` is the remainder of Σ holdings.
   * Compute `earningsBasis = max(0, balance − contributionBasis)` from the live
   * balance (holdings-computed or free-scalar) and contributions, disable the input,
   * and hint the formula. A blank contributions field means "= balance" → earnings 0
   * ("all principal", the chosen default). No-op for non-retirement types (the field
   * is hidden and omitted from the payload).
   */
  _syncEarningsBasis(el) {
    if (!el) return;
    const earnInput = el.querySelector('[data-id="earningsBasis"]');
    if (!earnInput) return;
    const balance    = Number(el.querySelector('[data-id="balance"]').value) || 0;
    const contribRaw = el.querySelector('[data-id="contributionBasis"]').value;
    const contrib    = contribRaw === '' ? balance : (Number(contribRaw) || 0);
    const earnings   = Math.max(0, balance - contrib);
    earnInput.value    = earnings.toFixed(2);
    earnInput.disabled = true;
    earnInput.title    = 'Computed = balance − contributions';
  }

  // ─── Form read ──────────────────────────────────────────────────────────────

  _readForm(el) {
    // par-reviewed: UI normalisation of user-entered numbers on the editor form, before
    // anything is committed to state.
    const holdings = this._holdings.map(h => {
      const out = {
        ...h,
        marketValue:    Number(h.marketValue)  || 0,
        costBasis:      Number(h.costBasis)    || 0,
        taxLossPartner: h.taxLossPartner || null,
      };
      // A count without a price would boot at $0 (`syncHolding` multiplies the two), so
      // a half-entered pair is saved as the dollar position it still is.
      if (out.allocation === 'EQUITY') {
        if (_pricedByShares(out)) out.marketValue = +(out.units * out.pricePerUnit).toFixed(2);
        else { delete out.units; delete out.pricePerUnit; }
      }
      return out;
    });
    const balance = holdings.length > 0
      ? holdings.reduce((s, h) => s + h.marketValue, 0)
      : (Number(el.querySelector('[data-id="balance"]').value) || 0);

    const data = {
      id:               this._node?.id ?? null,
      name:             el.querySelector('[data-id="name"]').value.trim(),
      type:             el.querySelector('[data-id="type"]').value,
      balance,
      country:          el.querySelector('[data-id="country"]').value,
      currency:         el.querySelector('[data-id="currency"]').value, // code; mapped to descriptor in the controller
      ownershipType:    el.querySelector('[data-id="ownershipType"]').value,
      ownerId:          el.querySelector('[data-id="ownerId"]').value || null,
      minimumBalance:   el.querySelector('[data-id="minimumBalance"]').value,
      drawdownPriority: el.querySelector('[data-id="drawdownPriority"]').value,
      holdings,
    };
    // Basis ledger only exists on retirement accounts (design 53 §2); emitting it for
    // a brokerage would re-add the field via the update path. Gate on type. Only
    // `contributionBasis` is an input — `earningsBasis` is DERIVED (design 53 §8) by
    // the controller/service from balance − contributions, so it is NOT emitted here.
    const type = data.type;
    if (RETIREMENT_TYPES.has(type)) {
      data.contributionBasis = el.querySelector('[data-id="contributionBasis"]').value;
    }
    if (type === 'super') {
      data.drawStartDate = el.querySelector('[data-id="drawStartDate"]').value || null;
      const tf = el.querySelector('[data-id="taxFreeComponent"]').value;
      data.taxFreeComponent = tf === '' ? null : Number(tf);
      if (el.querySelector('[data-id="superScheme"]').value === 'MSBS') {
        const num = id => {
          const raw = el.querySelector(`[data-id="${id}"]`).value;
          return raw === '' ? null : Number(raw);
        };
        data.scheme                  = 'MSBS';
        data.unfundedEmployerBenefit = num('unfundedEmployerBenefit') ?? 0;
        data.fundedEmployerBenefit   = num('fundedEmployerBenefit') ?? 0;
        data.serviceEndDate          = el.querySelector('[data-id="serviceEndDate"]').value || null;
        data.officerOnExit           = el.querySelector('[data-id="officerOnExit"]').checked;
        data.pensionShare            = num('pensionShare') ?? 1;
        // All four blank ⇒ null ⇒ CSC's Balanced mix; otherwise the weights as typed.
        const mix = Object.fromEntries(MSBS_MIX_INPUTS.map(([id, key]) => [key, num(id)])
          .filter(([, v]) => v != null));
        data.fundedAllocation = Object.keys(mix).length ? mix : null;
      }
    }
    // Transaction-account flag (design 55 §7) — cash accounts only. When param-linked
    // it is dropped below (owned by the scenario param); a brand-new account has no
    // param yet, so the flag rides the create payload.
    if (CASH_TYPES.has(type)) {
      data.isTransactionAccount = el.querySelector('[data-id="isTransactionAccount"]').checked;
    }
    // Hold only (never rebalanced) — investment accounts. false is sent as false so that
    // clearing the box on an existing account removes the flag.
    if (INVESTMENT_TYPES.has(type)) {
      data.rebalanceExcluded = !!el.querySelector('[data-id="rebalanceExcluded"]')?.checked;
    }
    // Personal spending (design 147 Q4) — deposit types. false is sent so unticking clears it.
    if (AU_FOREX_TYPES.has(type)) {
      data.auForexPrivate = !!el.querySelector('[data-id="auForexPrivate"]')?.checked;
    }
    // Forward ladder (design 135 §3.3) — brokerage only. null clears it, so unticking the
    // box on an existing ladder removes the field rather than leaving it in force unseen.
    if (type === 'brokerage') data.forwardLadder = this._readForwardLadder(el);
    // Dividend-reinvestment election (design 106 §4) — only for the roles that can act
    // on it. '' ⇒ null ⇒ follow the plan-wide default. When param-linked the generic
    // drop at the end of this method removes it, the same as isTransactionAccount.
    if (this._showsReinvestElection(el)) {
      const raw = el.querySelector('[data-id="reinvestDividends"]')?.value ?? '';
      data.reinvestDividends = raw === '' ? null : raw === 'true';
      // Per-security overrides (design 106 §5), PRUNED to the securities the account still
      // holds — the same reconciliation design 55 §14 does for orphaned generated params.
      // An election left behind by a sold position is a rule nothing applies, and it comes
      // back to life if that security is ever bought again, which is not what the user
      // asked for years earlier.
      const held = new Set(this._heldSecurityIds());
      const map  = {};
      for (const [id, v] of Object.entries(this._reinvestBySecurity ?? {})) {
        if (held.has(id) && typeof v === 'boolean') map[id] = v;
      }
      data.reinvestDividendsBySecurity = Object.keys(map).length ? map : null;
    }
    // Prime-relative cash rate (design 56): the input is the ABSOLUTE rate the bank
    // quotes; store it as `primeSpread = absolute − Prime(country)` so a Prime move fans
    // out to this account. primeSpread wins over interestRate in seeding, so a linked
    // account clears its absolute. Blank → unset (global default). When no Prime is
    // configured, fall back to storing the absolute interestRate. On a brokerage this is
    // the rate for its CASH sleeve; its equity/bond holdings keep their own rates.
    if (CASH_RATE_TYPES.has(type)) {
      const raw   = el.querySelector('[data-id="cashRate"]').value;
      const prime = this._primeRates?.[data.country];
      if (raw === '' || raw == null) {
        data.primeSpread  = null;
        data.interestRate = null;
      } else if (prime != null) {
        data.primeSpread  = Number(raw) - prime;
        data.interestRate = null;
      } else if (type === 'brokerage') {
        // Design 99 P3b: a brokerage has no absolute rate of its own — its cash sleeve
        // is Prime-linked or earns the country's savings rate. With no Prime to link to,
        // there is nothing to store (the hint says so).
        data.primeSpread  = null;
        data.interestRate = null;
      } else {
        data.primeSpread  = null;
        data.interestRate = Number(raw);
      }
    }
    // Offset link (design 53 §3 / 54 P3) — the property whose loan this offset reduces.
    if (type === 'offset') {
      data.offsetsPropertyKey = el.querySelector('[data-id="offsetsPropertyKey"]').value || null;
    }
    // §988 currency basis (design 87). Read only for a non-USD cash pool — the same gate
    // the fields are shown under, so flipping an account to USD clears them rather than
    // leaving an invisible rate behind. Blank round-trips as **null** ("unset ⇒ stamp at
    // the first disposition"), never 0, which would be an infinite basis.
    if (AccountEditor.FX_POOL_TYPES.has(type) && data.currency && data.currency !== 'USD') {
      const numOrNull = (dataId) => {
        const raw = el.querySelector(`[data-id="${dataId}"]`)?.value;
        if (raw === '' || raw == null) return null;
        const v = Number(raw);
        return Number.isFinite(v) ? v : null;
      };
      const rate = numOrNull('fxBasisRate');
      data.fxBasisRate = rate != null && rate > 0 ? rate : null;
      const frac = numOrNull('cashDeductibleFraction');
      data.deductibleFraction = frac == null ? null : Math.min(1, Math.max(0, frac));
    } else if (AccountEditor.FX_POOL_TYPES.has(type)) {
      data.fxBasisRate        = null;
      data.deductibleFraction = null;
    }
    // Loan terms (design 54 §2 + design 86). A blank numeric field is `null` ("unset"),
    // never 0 — see _renderLoanFields. The rate follows the same Prime-relative storage
    // as the cash rate above, but writes the LOAN's `interestRate`, so it is read here
    // rather than in the CASH_RATE_TYPES branch (loan is deliberately not in that set).
    if (LIABILITY_TYPES.has(type)) {
      const num = (dataId, round = false) => {
        const raw = el.querySelector(`[data-id="${dataId}"]`).value;
        if (raw === '' || raw == null) return null;
        const v = Number(raw);
        if (!Number.isFinite(v)) return null;
        return round ? Math.round(v) : v;
      };
      // Rate, rate type and fixed-period terms (design 113) — see LoanRateTermsForm.
      Object.assign(data, this._loanRateTerms.read());
      data.monthlyPayment        = Number(el.querySelector('[data-id="monthlyPayment"]').value) || 0;
      data.interestOnly          = el.querySelector('[data-id="interestOnly"]').checked;
      // Blank dates stay null — "no term" — never a default day (design 117).
      data.interestOnlyUntil     = el.querySelector('[data-id="interestOnlyUntil"]').value || null;
      data.maturityDate          = el.querySelector('[data-id="maturityDate"]').value      || null;
      // The post-IO payment anchor is DERIVED, not edited — there is no field for it.
      // It has to be carried across an edit explicitly, because rebuilding the account
      // from the form alone would re-derive it from the CURRENT balance, and for a loan
      // already amortising that re-anchors it low and quietly restores the self-damping
      // schedule scheduledLoanPayment exists to prevent. Preserve an existing anchor;
      // default a newly interest-only loan from its balance (an IO loan's balance has
      // not amortised); clear it when the loan is not interest-only at all.
      data.postIoPrincipal = data.interestOnly
        ? (this._node?.postIoPrincipal ?? (Number(data.balance) || null))
        : null;
      // Clamped to [0,1] because it is a share: a stray 50 (percent, not fraction)
      // would otherwise multiply both the s8-1 deduction and the §988(e) business
      // split by fifty.
      const frac = num('deductibleFraction');
      data.deductibleFraction    = frac == null ? null : Math.min(1, Math.max(0, frac));
      data.bookingFxRate         = num('bookingFxRate');
      data.linkedPropertyKey     = el.querySelector('[data-id="linkedPropertyKey"]').value || null;
      data.paymentSourceKey      = el.querySelector('[data-id="paymentSourceKey"]').value  || null;
      data.drawdownPriority      = null;   // a liability is never a source of drawdown cash
    }
    // Param-backed fields are owned by their scenario param (design/32) — drop
    // them so the service update doesn't write a competing value on the account.
    for (const f of this._linkedFields) delete data[f];
    return data;
  }

  // ─── Prime-relative cash rate (design 56) ───────────────────────────────────

  /** Format a decimal rate as a percent string, e.g. 0.045 → "4.50%". */
  _fmtPct(x) { return `${(x * 100).toFixed(2)}%`; }

  /**
   * The absolute cash rate an account currently implies (design 56): Prime(country) +
   * primeSpread when Prime-linked, else the legacy absolute interestRate, else null
   * (unset → the account's global default applies). `node` may be null (new account).
   */
  _cashRateAbsolute(node, country) {
    const prime = this._primeRates?.[country];
    if (node?.primeSpread != null && prime != null) return prime + node.primeSpread;
    if (node?.interestRate != null) return node.interestRate;
    return null;
  }

  /** Update the "= Prime (x%) + spread" hint from the current country + input value. */
  _refreshCashRateHint(el) {
    const hint = el.querySelector('[data-id="cashRateHint"]');
    if (!hint) return;
    const country = el.querySelector('[data-id="country"]').value;
    const prime   = this._primeRates?.[country];
    const raw     = el.querySelector('[data-id="cashRate"]').value;
    if (raw === '' || raw == null) {
      hint.textContent = prime != null
        ? `Prime (${this._fmtPct(prime)}) — blank uses the account's default rate`
        : '';
      return;
    }
    const abs = Number(raw);
    if (!Number.isFinite(abs)) { hint.textContent = ''; return; }
    if (prime == null) {
      // Design 99 P3b: only a bank account keeps an absolute rate of its own.
      hint.textContent = el.querySelector('[data-id="type"]')?.value === 'brokerage'
        ? 'Prime not configured — the cash sleeve earns the country\'s savings rate; not stored'
        : 'Prime not configured — stored as an absolute rate';
      return;
    }
    const spread = abs - prime;
    hint.textContent = `= Prime (${this._fmtPct(prime)}) ${spread >= 0 ? '+' : '−'} ${this._fmtPct(Math.abs(spread))}`;
  }

  // ─── §988 currency basis (design 87) ────────────────────────────────────────

  /**
   * Cash-like pools that hold actual currency. Deliberately NOT `CASH_RATE_TYPES`: a
   * brokerage's cash sleeve is currency too, but its §988 basis belongs on the sleeve
   * rather than the account (design 87 G9 covers the per-holding case), and an account
   * -level rate there would silently claim the equity sleeves as well.
   */
  static FX_POOL_TYPES = new Set(['checking', 'savings', 'offset']);

  /**
   * Show the §988 basis fields only for a NON-USD cash pool.
   *
   * Split out of `_applyTypeVisibility` because it depends on the CURRENCY select as
   * well as the type — flipping an account AUD→USD must hide it, and that fires no
   * type-change event.
   */
  _applyFxBasisVisibility(el, type) {
    const fields = el.querySelector('[data-id="fxBasisFields"]');
    if (!fields) return;
    const ccy  = el.querySelector('[data-id="currency"]')?.value;
    const show = AccountEditor.FX_POOL_TYPES.has(type) && ccy && ccy !== 'USD';
    fields.style.display = show ? '' : 'none';
    if (show) this._refreshFxBasisHint(el);
  }

  /**
   * A Roth ranked ahead of taxed accounts in the drawdownPriority walk, from this account's side
   * (`drawdownOrderAdvisory`). Read against the siblings with THIS account's priority as typed,
   * so the hint follows the edit rather than the saved value.
   */
  _refreshDrawdownHint(el) {
    const hint = el.querySelector('[data-id="drawdownHint"]');
    if (!hint) return;
    const raw  = el.querySelector('[data-id="drawdownPriority"]')?.value;
    const type = el.querySelector('[data-id="type"]')?.value ?? this._node?.type;
    const self = { ...(this._node ?? {}), type, drawdownPriority: raw === '' ? null : raw };
    const key  = this._node?.stateKey ?? this._node?.id;
    const others = (this._accounts ?? []).filter(a => (a?.stateKey ?? a?.id) !== key);
    hint.textContent = drawdownOrderAdvisory(self, [...others, self]) ?? '';
  }

  /** Restates the entered rate as what it means, and flags the understatement default. */
  _refreshFxBasisHint(el) {
    const hint = el.querySelector('[data-id="fxBasisHint"]');
    if (!hint) return;
    const ccy = el.querySelector('[data-id="currency"]')?.value ?? 'AUD';
    const raw = el.querySelector('[data-id="fxBasisRate"]')?.value;
    if (raw === '' || raw == null) {
      hint.textContent = 'Blank ⇒ stamped at the first disposition, so §988 is understated.';
      return;
    }
    const r = Number(raw);
    if (!Number.isFinite(r) || r <= 0) { hint.textContent = ''; return; }
    hint.textContent = `Acquired at ${r} ${ccy}/USD — 1 ${ccy} carries a basis of `
                     + `$${(1 / r).toFixed(4)}.`;
  }

  // ─── Visibility ─────────────────────────────────────────────────────────────

  /**
   * The distinct securities this account actually holds, in holdings order (design 106 §5).
   *
   * Lots with no `securityId` are deliberately absent: an un-securitised sleeve is not an
   * instrument anyone can elect for, and it follows the account's own answer. Nothing is
   * offered for a security the account does not hold — an election for one would be an
   * entry that changes nothing and then quietly rots when the holding it referred to is
   * sold.
   */
  _heldSecurityIds() {
    const seen = [];
    for (const h of this._holdings) {
      const id = h?.securityId;
      if (id && !seen.includes(id)) seen.push(id);
    }
    return seen;
  }

  /**
   * Render one row per held security: a tri-state select, defaulting to the ACCOUNT's
   * answer rather than to a value of its own (design 106 §5, step 2b).
   *
   * "Default" here means the account, which is itself possibly "Default (plan-wide)" — two
   * levels of inheritance, so the label spells out what the account currently resolves to
   * rather than making the reader hold the chain in their head.
   */
  _refreshReinvestBySecurity(el = this._rootEl) {
    const row  = el?.querySelector('[data-id="reinvestBySecurityRow"]');
    const list = el?.querySelector('[data-id="reinvestBySecurityList"]');
    if (!row || !list) return;

    const ids = this._showsReinvestElection(el) ? this._heldSecurityIds() : [];
    row.style.display = ids.length ? '' : 'none';
    if (!ids.length) { list.innerHTML = ''; return; }

    const acctRaw = el.querySelector('[data-id="reinvestDividends"]')?.value ?? '';
    const acctSays = acctRaw === '' ? 'plan-wide' : (acctRaw === 'true' ? 'reinvest' : 'pay cash');
    const label = (id) => {
      const sec = this._securities?.[id];
      return sec ? (sec.symbol || sec.name || sec.id) : id;
    };

    list.innerHTML = ids.map((id) => {
      const v = this._reinvestBySecurity?.[id];
      const cur = typeof v === 'boolean' ? String(v) : '';
      const opt = (value, text) =>
        `<option value="${value}"${value === cur ? ' selected' : ''}>${_escape(text)}</option>`;
      return `<div style="display:flex;gap:6px;align-items:center">`
        + `<span style="flex:1;font-size:0.9em">${_escape(label(id))}</span>`
        + `<select class="h-input" data-sec="${_escape(id)}" style="flex:1">`
        + opt('', `Account default (${acctSays})`) + opt('true', 'Reinvest') + opt('false', 'Pay cash')
        + `</select></div>`;
    }).join('');

    for (const sel of list.querySelectorAll('select[data-sec]')) {
      this.listen(sel, 'change', () => {
        const id = sel.getAttribute('data-sec');
        if (sel.value === '') delete this._reinvestBySecurity[id];
        else this._reinvestBySecurity[id] = sel.value === 'true';
      });
    }
  }

  /**
   * True when this account's role can act on a dividend-reinvestment election
   * (design 106 §4).
   *
   * An existing account knows its role. A NEW one has none yet — the controller derives
   * it from type + country on save — so predict it the same way, or the election would be
   * unreachable until after the account had been created and reopened.
   */
  // ─── Forward ladder — design 135 §3.3 ───────────────────────────────────────

  /**
   * Populate and wire the Forward Ladder group. Every drawn field is blank when the spec
   * leaves it to its default, so a saved ladder round-trips key for key; the keys the form
   * does not draw (`rateKey`, `taxExemption`) ride along from the record (`_readForwardLadder`).
   */
  _renderForwardLadder(el) {
    const q    = (id) => el.querySelector(`[data-id="${id}"]`);
    const spec = this._node?.forwardLadder ?? null;
    q('forwardLadderOn').checked             = spec != null;
    q('forwardLadderYears').value            = spec?.years ?? '';
    q('forwardLadderAnnualReal').value       = spec?.annualReal ?? '';
    q('forwardLadderPaymentDates').value     = Array.isArray(spec?.paymentDates) ? spec.paymentDates.join(', ') : '';
    q('forwardLadderInflationLinked').checked = spec?.inflationLinked !== false;
    q('forwardLadderNetOfSocialSecurity').checked = spec?.netOfSocialSecurity === true;
    q('forwardLadderPriceIndex').value       = spec?.priceIndex ?? '';
    q('forwardLadderMinTopUp').value         = spec?.minTopUp ?? '';
    q('forwardLadderStartDate').value        = spec?.startDate ? String(spec.startDate).slice(0, 10) : '';
    q('forwardLadderEndDate').value          = spec?.endDate ? String(spec.endDate).slice(0, 10) : '';

    // Covered By: the OTHER brokerage accounts, by stateKey (what `coveredBy` stores). A key
    // that names no live account is kept, selected and marked, rather than silently dropped
    // on the next save — the same rule as the loan's payment source.
    const sel  = q('forwardLadderCoveredBy');
    const mine = new Set(spec?.coveredBy ?? []);
    sel.innerHTML = '';
    const offered = (this._accounts ?? [])
      .filter(a => a?.stateKey && a.type === 'brokerage' && a.stateKey !== this._node?.stateKey);
    const add = (value, text) => {
      const opt = document.createElement('option');
      opt.value = value; opt.textContent = text; opt.selected = mine.has(value);
      sel.appendChild(opt);
    };
    for (const a of offered) add(a.stateKey, a.forwardLadder ? `${a.name || a.stateKey} (ladder)` : (a.name || a.stateKey));
    for (const key of mine) if (!offered.some(a => a.stateKey === key)) add(key, `${key} (no such account)`);

    const refresh = () => this._refreshForwardLadderHint(el);
    for (const id of ['forwardLadderOn', 'forwardLadderYears', 'forwardLadderAnnualReal',
      'forwardLadderPaymentDates', 'forwardLadderInflationLinked', 'forwardLadderNetOfSocialSecurity',
      'forwardLadderPriceIndex', 'forwardLadderMinTopUp', 'forwardLadderStartDate', 'forwardLadderEndDate',
      'forwardLadderCoveredBy',
      'rebalanceExcluded', 'country']) {
      const node = q(id);
      if (!node) continue;
      this.listen(node, 'input', refresh);
      this.listen(node, 'change', refresh);
    }
    refresh();
  }

  /**
   * The authored `forwardLadder` the form says, or null when the box is off. Starts from the
   * record so the undrawn keys survive, then sets or removes each drawn one: a blank field is
   * the DEFAULT, and the default is written as an absent key, never as the value it resolves
   * to (a plan saved today must not freeze tomorrow's default).
   */
  _readForwardLadder(el) {
    const q = (id) => el.querySelector(`[data-id="${id}"]`);
    if (!q('forwardLadderOn')?.checked) return null;
    const orig = this._node?.forwardLadder ?? {};
    const out  = { ...orig };
    const put  = (k, v) => { if (v == null) delete out[k]; else out[k] = v; };
    const num  = (id) => { const raw = q(id).value; return raw === '' || raw == null ? null : Number(raw); };
    put('years',      num('forwardLadderYears'));
    put('annualReal', num('forwardLadderAnnualReal'));
    const dates = q('forwardLadderPaymentDates').value.split(/[\s,;]+/).filter(Boolean);
    put('paymentDates', dates.length ? dates : null);
    // Inflation-linked is the default; only `false` is a decision worth writing. An explicit
    // `true` already in the record is kept, so reopening and saving changes nothing.
    put('inflationLinked', q('forwardLadderInflationLinked').checked
      ? (orig.inflationLinked === true ? true : null) : false);
    put('priceIndex', q('forwardLadderPriceIndex').value || null);
    // Design 151 §17 — off is the default and is not written.
    put('netOfSocialSecurity', q('forwardLadderNetOfSocialSecurity').checked ? true : null);
    put('minTopUp',   num('forwardLadderMinTopUp'));
    put('startDate',  q('forwardLadderStartDate').value || null);
    put('endDate',    q('forwardLadderEndDate').value || null);
    const covered = [...q('forwardLadderCoveredBy').selectedOptions].map(o => o.value);
    put('coveredBy', covered.length ? covered : null);
    return out;
  }

  /** The engine's own refusal of the ladder on screen, or null. Off is never an error. */
  _forwardLadderError(el) {
    if (el.querySelector('[data-id="type"]')?.value !== 'brokerage') return null;
    const spec = this._readForwardLadder(el);
    if (spec == null) return null;
    try {
      normalizeForwardLadder(spec, { country: el.querySelector('[data-id="country"]')?.value ?? 'US' });
      return null;
    } catch (e) {
      return e.message;
    }
  }

  /**
   * What the ladder will do, in one line — or the reason the engine would refuse it, from
   * `normalizeForwardLadder` itself so the form and the compiler cannot disagree.
   */
  _refreshForwardLadderHint(el) {
    const on     = el.querySelector('[data-id="forwardLadderOn"]')?.checked;
    const fields = el.querySelector('[data-id="forwardLadderFields"]');
    const hint   = el.querySelector('[data-id="forwardLadderHint"]');
    if (fields) fields.style.display = on ? '' : 'none';
    if (!hint) return;
    hint.style.color = '';
    if (!on) { hint.textContent = ''; return; }
    const error = this._forwardLadderError(el);
    if (error) { hint.textContent = error; hint.style.color = 'var(--danger, #c0392b)'; return; }
    const country = el.querySelector('[data-id="country"]')?.value ?? 'US';
    const n = normalizeForwardLadder(this._readForwardLadder(el), { country });
    const holdOnly = el.querySelector('[data-id="rebalanceExcluded"]')?.checked;
    hint.textContent = `Each purchase into this account's BOND sleeve buys rungs maturing `
      + `${n.paymentDates.join(' and ')} in the ${n.years} years after it, nearest gap first: `
      + `${Math.round(n.annualReal).toLocaleString('en-US')} a year in today's money, grown by `
      + `${n.priceIndex} CPI, ${n.inflationLinked ? 'inflation-linked' : 'nominal'} rungs. `
      + 'A pool flow into a pool claiming that sleeve does the buying.'
      + (holdOnly ? '' : ' Tick Hold Only as well: a forward ladder is not the rebalancer\'s to trade.');
  }

  _showsReinvestElection(el = this._rootEl) {
    if (this._node?.role) return DIVIDEND_ELECTION_ROLES.has(this._node.role);
    const type    = el?.querySelector('[data-id="type"]')?.value;
    const country = el?.querySelector('[data-id="country"]')?.value;
    if (type !== 'brokerage') return false;
    return DIVIDEND_ELECTION_ROLES.has(country === 'AU' ? 'au-stock' : 'us-stock');
  }

  _applyTypeVisibility(el, type) {
    el.querySelector('[data-id="countryRow"]').style.display      = FIXED_COUNTRY.has(type)    ? 'none' : '';
    el.querySelector('[data-id="investmentFields"]').style.display = RETIREMENT_TYPES.has(type) ? ''    : 'none';
    el.querySelector('[data-id="drawStartDateRow"]').style.display  = type === 'super'            ? ''    : 'none';
    el.querySelector('[data-id="taxFreeComponentRow"]').style.display = type === 'super'          ? ''    : 'none';
    el.querySelector('[data-id="superSchemeRow"]').style.display    = type === 'super'            ? ''    : 'none';
    const msbs = type === 'super' && el.querySelector('[data-id="superScheme"]').value === 'MSBS';
    el.querySelector('[data-id="msbsFields"]').style.display        = msbs                        ? ''    : 'none';
    // The transaction-account flag only applies to cash accounts (§7).
    const txnRow = el.querySelector('[data-id="transactionAccountRow"]');
    if (txnRow) txnRow.style.display = CASH_TYPES.has(type) ? '' : 'none';
    const holdOnlyRow = el.querySelector('[data-id="rebalanceExcludedRow"]');
    if (holdOnlyRow) holdOnlyRow.style.display = INVESTMENT_TYPES.has(type) ? '' : 'none';
    const forexPrivateRow = el.querySelector('[data-id="auForexPrivateRow"]');
    if (forexPrivateRow) forexPrivateRow.style.display = AU_FOREX_TYPES.has(type) ? '' : 'none';
    const ladderRow = el.querySelector('[data-id="forwardLadderRow"]');
    if (ladderRow) ladderRow.style.display = type === 'brokerage' ? '' : 'none';
    // The DRIP election is gated on ROLE, not type: every brokerage is the same TYPE,
    // but only a us-stock account today has a dividend that is separated from price
    // return and a cash branch to route it to (design 106 §4 / DIVIDEND_ELECTION_ROLES).
    const reinvestRow = el.querySelector('[data-id="reinvestDividendsRow"]');
    if (reinvestRow) reinvestRow.style.display = this._showsReinvestElection(el) ? '' : 'none';
    // Prime-relative cash rate (design 56) — cash accounts + a brokerage's cash sleeve.
    const cashRateRow = el.querySelector('[data-id="cashRateRow"]');
    if (cashRateRow) {
      const showRate = CASH_RATE_TYPES.has(type);
      cashRateRow.style.display = showRate ? '' : 'none';
      if (showRate) {
        // On a brokerage the field is the rate for its CASH holdings only; on a cash
        // account it is the whole-account rate. Label accordingly.
        const label = cashRateRow.querySelector('label');
        if (label) label.textContent = type === 'brokerage' ? 'Cash Rate' : 'Interest Rate';
        this._refreshCashRateHint(el);
      }
    }
    const offsetFields = el.querySelector('[data-id="offsetFields"]');
    if (offsetFields) offsetFields.style.display = type === 'offset' ? '' : 'none';

    // §988 currency basis (design 87) — gated on CURRENCY, not type. The statute reaches
    // any bank deposit denominated in nonfunctional currency, so savings/checking/offset
    // are on the same footing and USD never qualifies (it IS the functional currency,
    // §985(b)(1)). Re-evaluated on currency change, not only on type change.
    this._applyFxBasisVisibility(el, type);

    // Loan (liability): show its terms, and hide the drawdown row — the ctor forces
    // drawdownPriority null (a loan is never a source of drawdown cash, design 54 §8).
    const loanFields = el.querySelector('[data-id="loanFields"]');
    if (loanFields) loanFields.style.display = LIABILITY_TYPES.has(type) ? '' : 'none';
    const drawdownRow = el.querySelector('[data-id="drawdownRow"]');
    if (drawdownRow) drawdownRow.style.display = LIABILITY_TYPES.has(type) ? 'none' : '';
    // The cash floor is read on cash accounts only (cash-floor.js): on an investment or
    // retirement account it would protect total value, not cash, and a loan has none.
    const minimumBalanceRow = el.querySelector('[data-id="minimumBalanceRow"]');
    if (minimumBalanceRow) minimumBalanceRow.style.display = hasCashFloor(type) ? '' : 'none';
    const balanceLabel = el.querySelector('[data-id="balance"]')?.closest('.node-field')?.querySelector('label');
    if (balanceLabel) balanceLabel.textContent = LIABILITY_TYPES.has(type) ? 'Principal Owed' : 'Balance';

    const holdingsSection = el.querySelector('[data-id="holdingsSection"]');
    if (holdingsSection) {
      holdingsSection.style.display = (INVESTMENT_TYPES.has(type) || this._holdings.length > 0) ? '' : 'none';
    }
    this._syncBalance(el);
  }

  _populateOwnerSelect(el, people, selectedId) {
    const sel = el.querySelector('[data-id="ownerId"]');
    sel.innerHTML = '<option value="">— none —</option>';
    for (const p of people) {
      const opt       = document.createElement('option');
      opt.value       = p.id;
      opt.textContent = p.name || p.id;
      if (p.id === selectedId) opt.selected = true;
      sel.appendChild(opt);
    }
  }

  /**
   * Populate the offset property picker. Options are keyed by the property's
   * stateKey (what `offsetsPropertyKey` stores); the offset reduces that
   * property's linked loan interest (design 53 §3 / 54 P3).
   */
  _populatePropertySelect(el, properties, selectedKey) {
    const sel = el.querySelector('[data-id="offsetsPropertyKey"]');
    if (!sel) return;
    sel.innerHTML = '<option value="">— none —</option>';
    for (const p of properties) {
      if (!p?.stateKey) continue;
      const opt       = document.createElement('option');
      opt.value       = p.stateKey;
      opt.textContent = p.name || p.stateKey;
      if (p.stateKey === selectedKey) opt.selected = true;
      sel.appendChild(opt);
    }
  }

  destroy() {
    this._rootEl?.remove();
    super.destroy();
  }
}

const BY_SHARES_TITLE = 'Shares × Price / share. Edit those, or clear Shares to type a value.';

/** An EQUITY lot whose value is its share count × its price (design 94 §9.2). */
function _pricedByShares(h) {
  return (h?.allocation ?? 'EQUITY') === 'EQUITY' && h.units > 0 && h.pricePerUnit > 0;
}

/** The disabled + title attributes for a lot's Market Value input. */
function _bySharesTitle(h) {
  return _pricedByShares(h) ? ` disabled title="${BY_SHARES_TITLE}"` : '';
}

/** Cost basis ÷ shares, for display; blank when the lot has no share count. */
function _costPerShare(h) {
  return h?.units > 0 ? (+(h.costBasis ?? 0) / h.units).toFixed(4) : '';
}

/**
 * Apply one Shares or Price / share edit to a lot, keeping value, count and price in step.
 *
 * Entering the first of the two derives the other from the lot's current value, so typing
 * a share count does not move the money. Once both are set, either edit re-derives the
 * value. Clearing either makes the lot a dollar position again, at the value it stands at.
 *
 * @param {object} h     - the working holding (mutated)
 * @param {'units'|'pricePerUnit'} field
 * @param {string} raw   - the input's value
 */
function _setShareField(h, field, raw) {
  const n  = raw === '' ? null : Number(raw);
  const v  = Number.isFinite(n) && n > 0 ? n : null;
  const mv = Number(h.marketValue) || 0;
  if (v == null) {
    delete h.units;
    delete h.pricePerUnit;
    return;
  }
  const other = field === 'units' ? 'pricePerUnit' : 'units';
  h[field] = v;
  if (!(h[other] > 0)) {
    if (!(mv > 0)) return;    // nothing to derive from yet: the pair waits for its other half
    h[other] = +(mv / v).toFixed(8);
  }
  h.marketValue = +(h.units * h.pricePerUnit).toFixed(2);
}

function _escape(s) {
  return String(s ?? '').replace(/[&<>"]/g, c => (
    { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]
  ));
}

/**
 * The Rate Key cell — a picker, or the security's own market shown read-only.
 *
 * `rateKey` is on the INSTRUMENT side of design 94 §5.1's partition, so once a lot names
 * a security that declares one, the lot's own value is dead: `instrumentOf` merges the
 * security over the holding and the engine never reads it again. Leaving an enabled
 * dropdown there is the editor's version of the defect design 94 §9.5b measured — a
 * control that looks live, changes state, and moves nothing.
 *
 * `undefined` means the security is SILENT about the market (or there is no security),
 * and then the lot's own value is authoritative and editable. Explicit null is not
 * silence — see `_instrumentOverride`.
 */
function _rateKeyCellHtml(h, override) {
  if (override === undefined) {
    return `<select class="h-input" data-f="rateKey">${rateKeyOptionsHtml(h.rateKey ?? '')}</select>`;
  }
  return `<input class="h-input h-input--inherited" value="${_escape(override ?? '—')}" disabled`
    + ` title="From the security this position names — design 94 §5.1"/>`;
}

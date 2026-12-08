/*
 * Copyright (c) 2026 Terry Packer.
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

import { BaseComponent } from '../components/base-component.js';
import { bindParamLinkedField } from '../scenario/param-linked-field.js';
import { LoanRateTermsForm } from '../common/loan-rate-terms-form.js';
import { LOAN_RATE_TERM_FIELDS } from '../../finance/account-rules/loan-classes.js';
import { defaultCurrencyForCountry as _countryCurrency } from '../../finance/country-codes.js';

/**
 * RealPropertyEditor — renders the real-property edit form from
 * tpl-real-property-editor into a given container.
 *
 * Communicates outward via callbacks:
 *   onSave(data)    — user clicked Save
 *   onDelete(id)    — user clicked Delete
 */
/**
 * Which of design 83 §7b.2c's four histories a stored property is in.
 *
 * Derived rather than stored. The engine reads three fields — `isPrimaryResidence`,
 * `mainResidenceFrom`, `mainResidenceUntil` — and adding a fourth to remember which
 * radio was clicked would create a piece of state that can disagree with them, which is
 * exactly the class of bug the dropdown exists to prevent. A spec-file scenario, or one
 * saved before this UI existed, therefore shows the right option with no migration.
 */
export function _mainResidenceMode(node) {
  const from  = node?.mainResidenceFrom  ?? null;
  const until = node?.mainResidenceUntil ?? null;
  if (from != null)  return 'moved-in';
  if (until != null) return 'moved-out';
  return node?.isPrimaryResidence === true ? 'throughout' : 'never';
}

/**
 * The three stored fields implied by the current dropdown selection.
 *
 * Every mode writes all three, so switching away from "became one later" clears the
 * move-in date rather than leaving it behind to contradict the new answer. `moved-out`
 * deliberately writes NO start date: the start is the acquisition, and the engine's
 * `mainResidenceWindow` reads that combination directly — storing a sentinel to mean
 * "from the beginning" would put a magic constant into saved scenarios.
 */
export function _mainResidenceFields(el) {
  const mode  = el.querySelector('[data-id="mainResidenceMode"]').value;
  const from  = el.querySelector('[data-id="mainResidenceFrom"]').value  || null;
  const until = el.querySelector('[data-id="mainResidenceUntil"]').value || null;
  switch (mode) {
    case 'throughout':
      return { isPrimaryResidence: true,  mainResidenceFrom: null, mainResidenceUntil: null };
    case 'moved-out':
      return { isPrimaryResidence: true,  mainResidenceFrom: null, mainResidenceUntil: until };
    case 'moved-in':
      return { isPrimaryResidence: false, mainResidenceFrom: from, mainResidenceUntil: null };
    case 'never':
    default:
      return { isPrimaryResidence: false, mainResidenceFrom: null, mainResidenceUntil: null };
  }
}


/** A property's mortgage rate fields under the loan's field names (design 113). */
function _mortgageAsLoan(node) {
  if (!node) return null;
  const v = { interestRate: node.mortgageInterestRate, primeSpread: node.mortgagePrimeSpread };
  for (const [f, pf] of Object.entries(LOAN_RATE_TERM_FIELDS)) v[f] = node[pf] ?? null;
  return v;
}

/** The inverse of {@link _mortgageAsLoan}, for saving. */
function _loanAsMortgage(v) {
  const out = { mortgageInterestRate: v.interestRate, mortgagePrimeSpread: v.primeSpread };
  for (const [f, pf] of Object.entries(LOAN_RATE_TERM_FIELDS)) out[pf] = v[f] ?? null;
  return out;
}

export class RealPropertyEditor extends BaseComponent {
  /**
   * @param {{
   *   parent?:   BaseComponent,
   *   container: HTMLElement,
   *   node:      object|null,
   *   people:    object[],
   *   accounts:  object[],
   *   onSave:    function(object): void,
   *   onDelete:  function(string): void,
   * }}
   */
  constructor({ parent, container, node, people = [], accounts = [], onSave, onDelete,
                links = null, onParamChange = null, onOpenParam = null, primeRates = null }) {
    super({ parent });
    this._container = container;
    this._node      = node;
    this._people    = people;
    this._accounts  = accounts;
    this.onSave     = onSave   ?? null;
    this.onDelete   = onDelete ?? null;
    this._links     = links;          // ParamFieldLinks (design/32)
    this.onParamChange = onParamChange ?? null;
    this.onOpenParam   = onOpenParam   ?? null;
    this._linkedFields = new Set();
    // Per-country Prime rates (design 56) — used to render the mortgage rate as an
    // ABSOLUTE the bank quotes and to convert it back to a stored `mortgagePrimeSpread`.
    this._primeRates   = primeRates;  // { US: number, AU: number } | null
  }

  /**
   * Describe the loan's life from the three term fields (design 86 G2/G6), because
   * their interaction is the part that is easy to author wrong:
   *
   *   · IO with no expiry  → interest-only forever, and `monthlyMortgage` is inert.
   *   · IO with an expiry but NO maturity year → `scheduledLoanPayment` has no term to
   *     amortise over, so at expiry it falls back to the authored fixed payment. That
   *     is a real behaviour, not an error, but it is almost never what was meant.
   *   · IO with both → the reversion this whole gap exists to model.
   *   · maturity alone  → the balance is discharged in that month, in one payment.
   */
  _updateMortgageTermHint(el) {
    const hint = el.querySelector('[data-id="mortgageTermHint"]');
    if (!hint) return;
    const io       = el.querySelector('[data-id="mortgageInterestOnly"]').checked;
    const ioUntil  = el.querySelector('[data-id="mortgageInterestOnlyUntil"]').value;
    const maturity = el.querySelector('[data-id="mortgageMaturityDate"]').value;

    if (!io && !ioUntil && !maturity) { hint.textContent = ''; return; }
    if (!io) {
      hint.textContent = maturity
        ? `P&I, discharged in full on ${maturity}.`
        : 'IO Until applies to an interest-only loan only — tick Interest Only.';
      return;
    }
    if (!ioUntil) { hint.textContent = 'Interest-only for life — Monthly Mtg. is inert.'; return; }
    hint.textContent = maturity
      ? `Interest-only to ${ioUntil}, then P&I re-amortised over the remaining term to ${maturity}.`
      : `Interest-only to ${ioUntil}, then the fixed Monthly Mtg. — set a Maturity Date to re-amortise instead.`;
  }

  render() {
    const el     = this._getTemplate('tpl-real-property-editor');
    const isEdit = !!(this._node?.id);
    this._applyInheritedBadge(el, this._node);

    el.querySelector('[data-id="name"]').value              = this._node?.name              ?? '';
    el.querySelector('[data-id="value"]').value             = this._node?.value             ?? 0;
    el.querySelector('[data-id="costBasis"]').value         = this._node?.costBasis         ?? 0;
    el.querySelector('[data-id="country"]').value           = this._node?.country           ?? 'US';

    // Native currency (design 10 §Phase 5): default by country, overridable.
    const curSelect = el.querySelector('[data-id="currency"]');
    curSelect.value = this._node?.currency?.code ?? _countryCurrency(this._node?.country ?? 'US');
    this.listen(el.querySelector('[data-id="country"]'), 'change', (e) => {
      curSelect.value = _countryCurrency(e.target.value);
    });

    el.querySelector('[data-id="appreciationRate"]').value  = this._node?.appreciationRate  ?? 0.035;
    el.querySelector('[data-id="mortgageBalance"]').value   = this._node?.mortgageBalance   ?? 0;
    el.querySelector('[data-id="monthlyMortgage"]').value   = this._node?.monthlyMortgage   ?? 0;

    el.querySelector('[data-id="plannedSaleDate"]').value = this._node?.plannedSaleDate ?? '';
    el.querySelector('[data-id="sellingCostRate"]').value = this._node?.sellingCostRate ?? '';

    el.querySelector('[data-id="ownershipType"]').value = this._node?.ownershipType ?? 'sole';

    // Design 88: the recognition switch — see the company-equity editor. A
    // pre-construction lot or a dwelling with no buyer is speculative in exactly the
    // sense a private stake is.
    el.querySelector('[data-id="speculative"]').checked = this._node?.speculative === true;
    el.querySelector('[data-id="auValueJune2027"]').value = this._node?.auValueJune2027 ?? '';
    el.querySelector('[data-id="auNewResidentialDwelling"]').checked = this._node?.auNewResidentialDwelling === true;

    // Rental income (design 48)
    el.querySelector('[data-id="rentalEnabled"]').checked      = this._node?.rentalEnabled      ?? false;
    el.querySelector('[data-id="monthlyRent"]').value          = this._node?.monthlyRent          ?? 0;
    el.querySelector('[data-id="occupancyRate"]').value        = this._node?.occupancyRate         ?? 0.95;
    el.querySelector('[data-id="rentalExpenseRatio"]').value   = this._node?.rentalExpenseRatio    ?? 0.25;
    // Mortgage rate and rate type (design 56 + 113): the rate field shows the ABSOLUTE the
    // bank quotes, and the rate type decides how it is stored — see LoanRateTermsForm.
    this._mortgageRateTerms = new LoanRateTermsForm({
      el, prefix: 'mortgage', rateId: 'mortgageInterestRate', rateHintId: 'mortgageRateHint',
      ioId: 'mortgageInterestOnly', maturityId: 'mortgageMaturityDate', primeRates: this._primeRates,
      listen: (target, evt, fn) => this.listen(target, evt, fn),
    });
    this._mortgageRateTerms.render(_mortgageAsLoan(this._node), { isNew: !this._node });
    // Mortgage terms + deductibility (design 86 G2/G3/G6/G7). Every one is blank/off
    // by default, which reproduces the pre-86 loan exactly: no term, no IO, the
    // "deductible iff the property rents" rule, and a §988 booking rate stamped at the
    // first payment. A blank date/fraction must round-trip as null, NOT 0 — 0 is a real
    // "nothing is deductible" fraction.
    el.querySelector('[data-id="mortgageInterestOnly"]').checked = this._node?.mortgageInterestOnly ?? false;
    const termDay = (v) => (v ? String(v).slice(0, 10) : '');   // dates since design 117
    el.querySelector('[data-id="mortgageInterestOnlyUntil"]').value = termDay(this._node?.mortgageInterestOnlyUntil);
    el.querySelector('[data-id="mortgageMaturityDate"]').value      = termDay(this._node?.mortgageMaturityDate);
    el.querySelector('[data-id="mortgageDeductibleFraction"]').value    = this._node?.mortgageDeductibleFraction    ?? '';
    el.querySelector('[data-id="mortgageBookingFxRate"]').value         = this._node?.mortgageBookingFxRate         ?? '';
    // The cash pool the mortgage direct-debits (design 54 P4). The data path has always
    // existed — `synthesizeLoanForProperty` copies it onto the loan's `paymentSourceKey`,
    // which `resolveLoanCashKey` reads first — but only a STANDALONE loan account had a
    // control for it, and a property mortgage never has one, so the field was unreachable
    // for the case it was added for: an offset mortgage, where it decides whether the
    // offset is drained (and so whether the interest-bearing principal rises).
    this._populatePaymentSourceSelect(el, this._accounts, this._node?.mortgagePaymentSourceKey ?? null);
    // The IO-expiry / re-amortisation branch needs a term to amortise over, and an IO
    // mortgage derives its own payment, so the payment field goes inert. Both are
    // easy to get silently wrong, so say so under the fields rather than in a tooltip.
    const refreshTerm = () => this._updateMortgageTermHint(el);
    for (const id of ['mortgageInterestOnly', 'mortgageInterestOnlyUntil', 'mortgageMaturityDate']) {
      this.listen(el.querySelector(`[data-id="${id}"]`), 'change', refreshTerm);
      this.listen(el.querySelector(`[data-id="${id}"]`), 'input',  refreshTerm);
    }
    refreshTerm();

    el.querySelector('[data-id="landValueRatio"]').value       = this._node?.landValueRatio         ?? 0.2;
    el.querySelector('[data-id="annualDepreciationOverride"]').value =
      this._node?.annualDepreciationOverride ?? '';
    // Depreciation already claimed before the run starts: the opening value of the
    // running total the rental reducers accrue into, and the sale reducers take off basis.
    el.querySelector('[data-id="accumulatedDepreciation"]').value =
      this._node?.accumulatedDepreciation ?? 0;

    // Owner-occupied running cost + stochastic repairs (design 75) — a holding cost distinct
    // from the rental opex above. Defaults mirror the RealProperty class / serializer (all 0 ⇒
    // inert, except repairSigma 0.6 and repairModel NONE).
    el.querySelector('[data-id="annualRunningCost"]').value    = this._node?.annualRunningCost    ?? 0;
    el.querySelector('[data-id="runningCostValuePct"]').value  = this._node?.runningCostValuePct  ?? 0;
    el.querySelector('[data-id="runningCostGrowth"]').value    = this._node?.runningCostGrowth    ?? 0;
    el.querySelector('[data-id="repairModel"]').value          = this._node?.repairModel          ?? 'NONE';
    el.querySelector('[data-id="repairProb"]').value           = this._node?.repairProb           ?? 0;
    el.querySelector('[data-id="repairLambda"]').value         = this._node?.repairLambda         ?? 0;
    el.querySelector('[data-id="repairMedian"]').value         = this._node?.repairMedian         ?? 0;
    el.querySelector('[data-id="repairValuePct"]').value       = this._node?.repairValuePct       ?? 0;
    el.querySelector('[data-id="repairSigma"]').value          = this._node?.repairSigma          ?? 0.6;
    el.querySelector('[data-id="capitalizeRepairs"]').value    = this._node?.capitalizeRepairs    ?? 0;

    this._populateOwnerSelect(el, this._people, this._node?.ownerId ?? null);
    this._populateAccountSelect(el, this._accounts, this._node?.saleDestinationAccount ?? null);
    // Purchase + main-residence history (design 83 G7 and its follow-on). Dates are
    // rendered as yyyy-mm-dd because <input type="date"> accepts nothing else; the
    // model stores epoch ms, an ISO string or a Date interchangeably, so the read side
    // hands back whatever the picker produced and `toMs` normalises it downstream.
    const asDateValue = (v) => {
      if (v == null || v === '') return '';
      const t = typeof v === 'number' ? v : Date.parse(v);
      return Number.isNaN(t) ? '' : new Date(t).toISOString().slice(0, 10);
    };
    el.querySelector('[data-id="purchaseDate"]').value  = asDateValue(this._node?.purchaseDate);
    el.querySelector('[data-id="purchasePrice"]').value = this._node?.purchasePrice ?? '';
    el.querySelector('[data-id="purchasePriceIsNominal"]').checked = this._node?.purchasePriceIsNominal ?? false;
    el.querySelector('[data-id="acquisitionDate"]').value    = asDateValue(this._node?.acquisitionDate);
    el.querySelector('[data-id="mainResidenceFrom"]').value  = asDateValue(this._node?.mainResidenceFrom);
    el.querySelector('[data-id="mainResidenceUntil"]').value = asDateValue(this._node?.mainResidenceUntil);
    el.querySelector('[data-id="claimDownsizerContribution"]').checked =
      this._node?.claimDownsizerContribution ?? false;
    // The history dropdown is DERIVED from the stored fields, not stored itself — there
    // is no fifth piece of state to drift out of sync with the three the engine reads,
    // and a scenario authored from a spec file (or by an older build) still shows the
    // right option without a migration.
    const modeSel = el.querySelector('[data-id="mainResidenceMode"]');
    modeSel.value = _mainResidenceMode(this._node);
    const syncRows = () => {
      const mode = modeSel.value;
      el.querySelector('[data-id="mainResidenceMovedInRow"]').style.display  = mode === 'moved-in'  ? '' : 'none';
      el.querySelector('[data-id="mainResidenceMovedOutRow"]').style.display = mode === 'moved-out' ? '' : 'none';
    };
    syncRows();
    this.listen(modeSel, 'change', syncRows);
    this._populatePurchaseFundSelect(el, this._accounts, this._node?.purchaseFundFrom ?? null);

    const deleteBtn = el.querySelector('[data-id="deleteBtn"]');
    deleteBtn.style.display = isEdit ? '' : 'none';

    this.listen(el.querySelector('[data-id="saveBtn"]'), 'click', () => {
      const data = this._readForm(el);
      this._syncMainResidenceParam(data);
      if (this.onSave) this.onSave(data);
    });

    this.listen(deleteBtn, 'click', () => {
      if (this.onDelete && this._node?.id) this.onDelete(this._node.id);
    });

    this._bindParamLinks(el);

    this._container.replaceChildren(el);
    this._rootEl = el;
  }

  /**
   * Route param-backed real-property fields through their param (design/32, design 55 §14.3).
   * All generated real-property fields (value, appreciationRate, plannedSaleDate,
   * monthlyRent, occupancyRate, isPrimaryResidence) are bound so a direct edit writes the param (the source of truth)
   * rather than only the record — otherwise the param→record cascade clobbers the edit on
   * the next Rebuild.
   */
  _bindParamLinks(el) {
    this._linkedFields = new Set();
    const stateKey = this._node?.stateKey;
    if (!stateKey || !this._links) return;

    const bindField = (field, dataId, coerce) => {
      const param = this._links.getParamFor('realProperty', stateKey, field);
      if (!param) return;
      const input   = el.querySelector(`[data-id="${dataId}"]`);
      const labelEl = input?.closest('.node-field')?.querySelector('label');
      bindParamLinkedField({
        input, labelEl, param, coerce,
        onChange: () => this.onParamChange?.(),
        onOpen:   (p) => this.onOpenParam?.(p),
      });
      this._linkedFields.add(field);
    };

    bindField('value',            'value',            (raw) => Number(raw));
    bindField('appreciationRate', 'appreciationRate', (raw) => Number(raw));
    bindField('plannedSaleDate',  'plannedSaleDate',
      (raw) => (raw === '' || raw == null) ? null : String(raw));
    // Generated only while the property is a rental (the template's `appliesTo`).
    bindField('monthlyRent',      'monthlyRent',      (raw) => Math.round(Number(raw)));
    bindField('occupancyRate',    'occupancyRate',    (raw) => Number(raw));
    // `isPrimaryResidence` has no field of its own any more: the Main Residence History
    // dropdown owns it (design 83 §7b.2c). A checkbox alongside that dropdown could be
    // set to contradict it — "not a primary residence" ticked against "main residence
    // throughout" — and the two would then disagree about the same property.
  }

  /**
   * Keep the move-in lever (`prop.<sk>.mainResidenceFrom`) in step with the date the
   * history dropdown just wrote. The param is the source of truth on Rebuild, and the
   * cascade runs BEFORE the generated params are re-read from their records — so a stale
   * lever date would be written straight back over "Never a main residence". Not a
   * bindParamLinkedField: the dropdown owns three fields at once.
   */
  _syncMainResidenceParam(data) {
    const param = this._links?.getParamFor('realProperty', this._node?.stateKey, 'mainResidenceFrom');
    if (!param) return;
    const date = data.mainResidenceFrom ?? null;
    if (param.value === date) return;
    param.value = date;
    this.onParamChange?.();
  }

  _readForm(el) {
    /** A blank numeric input means "unset" (null), never 0 — see the render comment. */
    const nullableNum = (dataId, round = false) => {
      const raw = el.querySelector(`[data-id="${dataId}"]`).value;
      if (raw === '' || raw == null) return null;
      const n = Number(raw);
      if (!Number.isFinite(n)) return null;
      return round ? Math.round(n) : n;
    };
    const data = {
      id:                   this._node?.id ?? null,
      name:                 el.querySelector('[data-id="name"]').value.trim(),
      value:                +el.querySelector('[data-id="value"]').value,
      costBasis:            +el.querySelector('[data-id="costBasis"]').value,
      country:              el.querySelector('[data-id="country"]').value,
      currency:             el.querySelector('[data-id="currency"]').value, // code; mapped to descriptor on save
      appreciationRate:     +el.querySelector('[data-id="appreciationRate"]').value,
      mortgageBalance:      +el.querySelector('[data-id="mortgageBalance"]').value,
      monthlyMortgage:      +el.querySelector('[data-id="monthlyMortgage"]').value,
      // A blank date is "no planned sale" (design 117); the picker gives 'YYYY-MM-DD'.
      plannedSaleDate:      el.querySelector('[data-id="plannedSaleDate"]').value || null,
      saleDestinationAccount: el.querySelector('[data-id="saleDestinationAccount"]').value || null,
      sellingCostRate:      nullableNum('sellingCostRate'),
      // Purchase (design 83 §10 follow-on). A blank date or price means "no purchase",
      // never 0 — a free house is a real value that differs from "unset", which is the
      // same trap the loan term fields document.
      purchaseDate:           el.querySelector('[data-id="purchaseDate"]').value || null,
      purchasePrice:          nullableNum('purchasePrice'),
      purchasePriceIsNominal: el.querySelector('[data-id="purchasePriceIsNominal"]').checked,
      purchaseFundFrom:       el.querySelector('[data-id="purchaseFundFrom"]').value || null,
      // Main-residence history (design 83 G7). Blank dates stay NULL: an absent
      // acquisition date denies the day-count concessions rather than being filled in
      // from the simulation start, and a blank mainResidenceFrom defers to the
      // isPrimaryResidence checkbox above.
      acquisitionDate:    el.querySelector('[data-id="acquisitionDate"]').value || null,
      claimDownsizerContribution: el.querySelector('[data-id="claimDownsizerContribution"]').checked,
      // The dropdown writes ALL THREE stored fields, so a mode change cannot leave a
      // stale date behind from a previous choice. That is the whole point of the dropdown:
      // "moved out before you moved in" is not merely rejected, it is unreachable.
      ..._mainResidenceFields(el),
      ownershipType:        el.querySelector('[data-id="ownershipType"]').value,
      ownerId:              el.querySelector('[data-id="ownerId"]').value || null,
      speculative:          el.querySelector('[data-id="speculative"]').checked,
      // #788 — blank means "not known": the late-start stamp interpolates instead.
      auValueJune2027: el.querySelector('[data-id="auValueJune2027"]').value === ''
        ? null : +el.querySelector('[data-id="auValueJune2027"]').value,
      auNewResidentialDwelling: el.querySelector('[data-id="auNewResidentialDwelling"]').checked,
      // Rental income (design 48)
      rentalEnabled:        el.querySelector('[data-id="rentalEnabled"]').checked,
      monthlyRent:          +el.querySelector('[data-id="monthlyRent"]').value,
      occupancyRate:        +el.querySelector('[data-id="occupancyRate"]').value,
      rentalExpenseRatio:   +el.querySelector('[data-id="rentalExpenseRatio"]').value,
      // Mortgage terms + deductibility (design 86). Years are whole numbers; the
      // deductible fraction is clamped to [0,1] because it is a share, and a stray
      // 50 (percent, not fraction) would otherwise multiply the deduction by fifty.
      mortgageInterestOnly:          el.querySelector('[data-id="mortgageInterestOnly"]').checked,
      mortgageInterestOnlyUntil:     el.querySelector('[data-id="mortgageInterestOnlyUntil"]').value || null,
      mortgageMaturityDate:          el.querySelector('[data-id="mortgageMaturityDate"]').value      || null,
      mortgageDeductibleFraction:    (() => {
        const f = nullableNum('mortgageDeductibleFraction');
        return f == null ? null : Math.min(1, Math.max(0, f));
      })(),
      mortgageBookingFxRate:         nullableNum('mortgageBookingFxRate'),
      mortgagePaymentSourceKey:
        el.querySelector('[data-id="mortgagePaymentSourceKey"]')?.value || null,
      landValueRatio:       +el.querySelector('[data-id="landValueRatio"]').value,
      annualDepreciationOverride:
        el.querySelector('[data-id="annualDepreciationOverride"]').value === ''
          ? null
          : +el.querySelector('[data-id="annualDepreciationOverride"]').value,
      accumulatedDepreciation:
        Math.max(0, +el.querySelector('[data-id="accumulatedDepreciation"]').value || 0),
      // Owner-occupied running cost + stochastic repairs (design 75)
      annualRunningCost:    +el.querySelector('[data-id="annualRunningCost"]').value,
      runningCostValuePct:  +el.querySelector('[data-id="runningCostValuePct"]').value,
      runningCostGrowth:    +el.querySelector('[data-id="runningCostGrowth"]').value,
      repairModel:          el.querySelector('[data-id="repairModel"]').value,
      repairProb:           +el.querySelector('[data-id="repairProb"]').value,
      repairLambda:         +el.querySelector('[data-id="repairLambda"]').value,
      repairMedian:         +el.querySelector('[data-id="repairMedian"]').value,
      repairValuePct:       +el.querySelector('[data-id="repairValuePct"]').value,
      repairSigma:          +el.querySelector('[data-id="repairSigma"]').value,
      capitalizeRepairs:    +el.querySelector('[data-id="capitalizeRepairs"]').value,
    };
    // Mortgage rate, rate type and fixed-period terms (design 56 + 113), renamed from the
    // loan's field names to the property's `mortgage…` ones.
    Object.assign(data, _loanAsMortgage(this._mortgageRateTerms.read()));
    // Param-backed fields are owned by their scenario param (design/32).
    for (const f of this._linkedFields) delete data[f];
    return data;
  }

  _populateOwnerSelect(el, people, selectedId) {
    const sel = el.querySelector('[data-id="ownerId"]');
    sel.innerHTML = '<option value="">— none —</option>';
    for (const p of people) {
      const opt = document.createElement('option');
      opt.value       = p.id;
      opt.textContent = p.name || p.id;
      if (p.id === selectedId) opt.selected = true;
      sel.appendChild(opt);
    }
  }

  /**
   * Fill the sale-destination select. The option value is always the account's
   * **stateKey** — the only form the engine can resolve, since runtime account
   * state carries `stateKey` but not `id`. The former `a.stateKey ?? a.id`
   * fallback persisted an id whenever the account had none yet, and that value
   * silently never matched at sale time: the proceeds fell back to the country
   * cash pool (design 72 §2). An account with no stateKey has no state to credit
   * at all, so it is not offered. A legacy value stored as a bare id still
   * selects its account here, so re-saving migrates it.
   */
  _populateAccountSelect(el, accounts, selectedKey) {
    const sel = el.querySelector('[data-id="saleDestinationAccount"]');
    sel.innerHTML = '<option value="">— none —</option>';
    for (const a of accounts) {
      if (!a.stateKey) continue;
      const opt = document.createElement('option');
      opt.value       = a.stateKey;
      opt.textContent = a.name || a.stateKey;
      if (a.stateKey === selectedKey || a.id === selectedKey) opt.selected = true;
      sel.appendChild(opt);
    }
  }

  /**
   * Fill the purchase funding select. Same stateKey-only rule as the sale destination
   * above, and for the same reason design 72 §2 records: runtime account state carries
   * `stateKey` and not `id`, so an id persisted here resolves to nothing at purchase
   * time and the debit falls back to the country cash pool — a silently different plan.
   * Blank is a real, useful choice ("wherever the country's cash lives"), so it stays
   * the first option rather than being forced.
   */
  _populatePurchaseFundSelect(el, accounts, selectedKey) {
    const sel = el.querySelector('[data-id="purchaseFundFrom"]');
    if (!sel) return;
    sel.innerHTML = '<option value="">— country cash pool —</option>';
    for (const a of accounts) {
      if (!a.stateKey) continue;
      const opt = document.createElement('option');
      opt.value       = a.stateKey;
      opt.textContent = a.name || a.stateKey;
      if (a.stateKey === selectedKey || a.id === selectedKey) opt.selected = true;
      sel.appendChild(opt);
    }
  }

  /**
   * Fill the mortgage payment-source select — the pool the monthly payment debits.
   *
   * Same stateKey-only rule as the two selects above, for the same design-72 §2 reason.
   * Two extra exclusions:
   *   · LOANS. A liability is never a source of cash (design 54 §8), and the drawdown
   *     walk skips `type === 'loan'` outright, so offering one would author a payment
   *     source that silently resolves to the country cash pool instead.
   *   · this property's OWN synthesized loan, which cannot pay itself.
   *
   * Blank is the useful default and stays first: it means "a same-currency offset linked
   * to this property if one exists, else the flagged transaction account / country
   * savings pool" — precedence 2 and 3 of `resolveLoanCashKey`. A stored key that no
   * longer names a live account is preserved as a "(missing)" option rather than silently
   * re-defaulting the mortgage's payment source on the next save, matching the loan
   * account editor.
   */
  _populatePaymentSourceSelect(el, accounts, selectedKey) {
    const sel = el.querySelector('[data-id="mortgagePaymentSourceKey"]');
    if (!sel) return;
    const ownLoanKey = this._node?.stateKey ? `${this._node.stateKey}Loan` : null;
    sel.innerHTML = '<option value="">— default (linked offset, else cash pool) —</option>';
    let matched = false;
    for (const a of (accounts ?? [])) {
      if (!a?.stateKey || a.type === 'loan' || a.stateKey === ownLoanKey) continue;
      const opt       = document.createElement('option');
      opt.value       = a.stateKey;
      opt.textContent = a.name || a.stateKey;
      if (a.stateKey === selectedKey) { opt.selected = true; matched = true; }
      sel.appendChild(opt);
    }
    if (selectedKey && !matched) {
      const opt       = document.createElement('option');
      opt.value       = selectedKey;
      opt.textContent = `${selectedKey} (missing)`;
      opt.selected    = true;
      sel.appendChild(opt);
    }
  }

  destroy() {
    this._rootEl?.remove();
    super.destroy();
  }
}

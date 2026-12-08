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
import { defaultCurrencyForCountry as _countryCurrency } from '../../finance/country-codes.js';

/**
 * CollectibleEditor — renders the collectible edit form from
 * tpl-collectible-editor into a given container.
 *
 * Communicates outward via callbacks:
 *   onSave(data)    — user clicked Save
 *   onDelete(id)    — user clicked Delete
 */
export class CollectibleEditor extends BaseComponent {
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
                links = null, onParamChange = null, onOpenParam = null }) {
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
  }

  render() {
    const el     = this._getTemplate('tpl-collectible-editor');
    const isEdit = !!(this._node?.id);
    this._applyInheritedBadge(el, this._node);

    el.querySelector('[data-id="name"]').value             = this._node?.name             ?? '';
    el.querySelector('[data-id="value"]').value            = this._node?.value            ?? 0;
    el.querySelector('[data-id="costBasis"]').value        = this._node?.costBasis        ?? 0;
    el.querySelector('[data-id="country"]').value          = this._node?.country          ?? 'US';

    // Native currency (design 10 §Phase 5): default by country, overridable.
    const curSelect = el.querySelector('[data-id="currency"]');
    curSelect.value = this._node?.currency?.code ?? _countryCurrency(this._node?.country ?? 'US');
    this.listen(el.querySelector('[data-id="country"]'), 'change', (e) => {
      curSelect.value = _countryCurrency(e.target.value);
    });

    el.querySelector('[data-id="appreciationRate"]').value = this._node?.appreciationRate ?? 0.035;

    el.querySelector('[data-id="plannedSaleDate"]').value = this._node?.plannedSaleDate ?? '';

    el.querySelector('[data-id="ownershipType"]').value = this._node?.ownershipType ?? 'sole';

    // Design 88: the recognition switch — see the company-equity editor.
    el.querySelector('[data-id="speculative"]').checked = this._node?.speculative === true;
    el.querySelector('[data-id="auValueJune2027"]').value = this._node?.auValueJune2027 ?? '';
    el.querySelector('[data-id="auCgtExemption"]').value = this._node?.auCgtExemption ?? '';

    this._populateOwnerSelect(el, this._people, this._node?.ownerId ?? null);
    this._populateAccountSelect(el, this._accounts, this._node?.saleDestinationAccount ?? null);

    const deleteBtn = el.querySelector('[data-id="deleteBtn"]');
    deleteBtn.style.display = isEdit ? '' : 'none';

    this.listen(el.querySelector('[data-id="saveBtn"]'), 'click', () => {
      if (this.onSave) this.onSave(this._readForm(el));
    });

    this.listen(deleteBtn, 'click', () => {
      if (this.onDelete && this._node?.id) this.onDelete(this._node.id);
    });

    this._bindParamLinks(el);

    this._container.replaceChildren(el);
    this._rootEl = el;
  }

  /** Route param-backed collectible fields through their param (design/32). */
  _bindParamLinks(el) {
    this._linkedFields = new Set();
    const stateKey = this._node?.stateKey;
    if (!stateKey || !this._links) return;

    const param = this._links.getParamFor('collectible', stateKey, 'plannedSaleDate');
    if (!param) return;
    const input   = el.querySelector('[data-id="plannedSaleDate"]');
    const labelEl = input?.closest('.node-field')?.querySelector('label');
    bindParamLinkedField({
      input, labelEl, param,
      coerce:   (raw) => (raw === '' || raw == null) ? null : String(raw),
      onChange: () => this.onParamChange?.(),
      onOpen:   (p) => this.onOpenParam?.(p),
    });
    this._linkedFields.add('plannedSaleDate');
  }

  _readForm(el) {
    const data = {
      id:                   this._node?.id ?? null,
      name:                 el.querySelector('[data-id="name"]').value.trim(),
      value:                +el.querySelector('[data-id="value"]').value,
      costBasis:            +el.querySelector('[data-id="costBasis"]').value,
      country:              el.querySelector('[data-id="country"]').value,
      currency:             el.querySelector('[data-id="currency"]').value, // code; mapped to descriptor on save
      appreciationRate:     +el.querySelector('[data-id="appreciationRate"]').value,
      plannedSaleDate:      el.querySelector('[data-id="plannedSaleDate"]').value || null,
      saleDestinationAccount: el.querySelector('[data-id="saleDestinationAccount"]').value || null,
      ownershipType:        el.querySelector('[data-id="ownershipType"]').value,
      ownerId:              el.querySelector('[data-id="ownerId"]').value || null,
      speculative:          el.querySelector('[data-id="speculative"]').checked,
      // #788 — blank means "not known": the late-start stamp interpolates instead.
      auValueJune2027: el.querySelector('[data-id="auValueJune2027"]').value === ''
        ? null : +el.querySelector('[data-id="auValueJune2027"]').value,
      auCgtExemption:       el.querySelector('[data-id="auCgtExemption"]').value || null,
    };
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

  destroy() {
    this._rootEl?.remove();
    super.destroy();
  }
}

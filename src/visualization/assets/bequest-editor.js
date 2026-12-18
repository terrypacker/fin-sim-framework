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
import { bindParamLinkedField } from '../scenario/param-linked-field.js';
import { usStateOptionPairs } from '../../finance/tax/state/us-states.js';

const RELATIONSHIPS = [
  ['immediate', 'Immediate (Class 1 — child/parent/sibling)'],
  ['remote',    'Remote (Class 2 — aunt/uncle/niece/nephew)'],
  ['unrelated', 'Unrelated (Class 3)'],
];
// Decedent situs — the same modelled US states as everywhere else (only NE
// currently levies an inheritance tax; the others are inert but selectable).
const SITUS = usStateOptionPairs({ blankLabel: '— none —' });
const ASSET_TYPES = [
  ['BrokerageAccount',      'Brokerage'],
  ['TraditionalIRAAccount', 'Traditional IRA'],
  ['FourOhOneKAccount',     '401(k)'],
  ['RothAccount',           'Roth IRA'],
  ['SuperannuationAccount', 'Superannuation (AU)'],
  ['RealProperty',          'Real Property'],
  ['Collectible',           'Collectible'],
];
const STRATEGIES = [['', '— default —'], ['equal', 'Equal'], ['lump', 'Lump'], ['maxDefer', 'Max defer'], ['bracketFill', 'Bracket fill'], ['weights', 'Weights']];

/**
 * Every field the decedent section renders, in render order (design 111 §3).
 *
 * This editor has no HTML template — it builds its rows in JS — so without a declared
 * inventory the help generator cannot see its fields and the `?` affordance has nothing to
 * attach to. Driving `render()` from the same list is what keeps the inventory true: a
 * field added to the form without an entry here does not appear on the form at all.
 *
 * The repeatable inherited-asset rows below are deliberately NOT in it: they are a row
 * table, not node fields (design 111 §9).
 */
export const BEQUEST_FORM_FIELDS = Object.freeze([
  { field: 'name',           label: 'Name',                                        kind: 'text' },
  { field: 'decedentName',   label: 'Decedent name',                               kind: 'text' },
  { field: 'relationship',   label: 'Relationship (NE class)',                     kind: 'select', options: RELATIONSHIPS },
  { field: 'decedentState',  label: 'Decedent state (situs)',                      kind: 'select', options: SITUS },
  { field: 'heirId',         label: 'Heir',                                        kind: 'select' },
  { field: 'inheritanceDate', label: 'Inheritance date (blank = inert)',           kind: 'date' },
  { field: 'paidViaEstate',  label: 'AU super paid via estate (no +2% Medicare)',  kind: 'check' },
]);

/**
 * BequestEditor — edit form for a Bequest container (design 63). Built
 * programmatically (no HTML template): a decedent section plus a repeatable
 * inherited-asset sub-editor. Emits onSave(data) / onDelete(id).
 */
export class BequestEditor extends BaseComponent {
  constructor({ parent, container, node, people = [], promotedAssets = [], onSave, onDelete,
                links = null, onParamChange = null, onOpenParam = null }) {
    super({ parent });
    this._container = container;
    this._node      = node;
    this._people    = people;
    this.onSave     = onSave   ?? null;
    this.onDelete   = onDelete ?? null;
    this._links        = links;             // ParamFieldLinks (design/32)
    this.onParamChange = onParamChange ?? null;
    this.onOpenParam   = onOpenParam   ?? null;
    this._linkedFields = new Set();
    // Working copy of the INLINE asset rows (retirement / super, and — while the
    // bequest is inert — any not-yet-promoted brokerage / property / collectible).
    this._assets = (node?.assets ?? []).map(a => ({ ...a }));
    // Read-only view of assets already PROMOTED to first-class records (design 63
    // §14): once the bequest is active, its brokerage / property / collectible are
    // real accounts / properties / collectibles, edited in the Accounts / Assets
    // panels. Surfaced here so they stay visible in the bequest's context.
    this._promotedAssets = promotedAssets ?? [];
  }

  render() {
    const root = this._el('div', { class: 'node-editor bequest-editor' });
    const isEdit = !!(this._node?.id);

    root.appendChild(this._el('h3', { text: isEdit ? 'Edit Inheritance' : 'New Inheritance' }));

    // One pass over BEQUEST_FORM_FIELDS, so the form and its declared inventory cannot
    // disagree. Every control carries `data-id` — the attribute the help decorator and the
    // param-link badge both look for.
    this._inputs = {};
    for (const spec of BEQUEST_FORM_FIELDS) this._inputs[spec.field] = this._specField(root, spec);

    this._name          = this._inputs.name;
    this._decedent      = this._inputs.decedentName;
    this._relationship  = this._inputs.relationship;
    this._decedentState = this._inputs.decedentState;
    this._heir          = this._inputs.heirId;
    this._date          = this._inputs.inheritanceDate;
    this._paidViaEstate = this._inputs.paidViaEstate;

    // ── Inherited assets ──────────────────────────────────────────────────────
    root.appendChild(this._el('h4', { text: 'Inherited assets' }));
    this._assetsBox = this._el('div', { class: 'bequest-assets' });
    root.appendChild(this._assetsBox);
    this._renderAssets();

    const addBtn = this._el('button', { type: 'button', class: 'btn', text: '+ Add asset' });
    this.listen(addBtn, 'click', () => {
      this._assets.push({ __type: 'BrokerageAccount', name: '', inheritedValue: 0 });
      this._renderAssets();
    });
    root.appendChild(addBtn);

    // ── Promoted (first-class) inherited assets ─────────────────────────────────
    // Design 63 §14: an active bequest's brokerage / property / collectible are real
    // records — edited in the Accounts / Assets panels, tuned by their per-record
    // params. Show them read-only here so they stay visible in the bequest's context.
    if (this._promotedAssets.length > 0) {
      root.appendChild(this._el('h4', { text: 'Promoted assets (edit in Accounts / Assets)' }));
      const box = this._el('div', { class: 'bequest-promoted' });
      for (const p of this._promotedAssets) {
        const v = p.inheritedValue ?? p.value ?? p.balance ?? 0;
        const kind = p.type ?? p.kind ?? p.__type ?? p.constructor?.name ?? 'asset';
        box.appendChild(this._el('div', {
          class: 'bequest-promoted-row',
          text: `${p.name || p.stateKey} — ${kind} · FMV ${Number(v).toLocaleString()}`,
        }));
      }
      root.appendChild(box);
    }

    // ── Actions ───────────────────────────────────────────────────────────────
    const actions = this._el('div', { class: 'node-editor-actions' });
    const saveBtn = this._el('button', { type: 'button', class: 'btn btn-primary', text: 'Save' });
    this.listen(saveBtn, 'click', () => this.onSave?.(this._readForm()));
    actions.appendChild(saveBtn);
    if (isEdit) {
      const delBtn = this._el('button', { type: 'button', class: 'btn btn-danger', text: 'Delete' });
      this.listen(delBtn, 'click', () => this._node?.id && this.onDelete?.(this._node.id));
      actions.appendChild(delBtn);
    }
    root.appendChild(actions);

    this._bindParamLinks();

    this._container.replaceChildren(root);
    this._rootEl = root;
  }

  /**
   * Route the param-backed `inheritanceDate` field through its generated
   * `bequest.<stateKey>.inheritanceDate` param (design/32, design 55 §14.3): a
   * direct edit writes the param (the source of truth) rather than only the
   * record, and a 🔗 badge jumps to the param in the Scenario panel. Without
   * this, the param→record cascade clobbers a form edit on the next Rebuild.
   */
  _bindParamLinks() {
    this._linkedFields = new Set();
    const stateKey = this._node?.stateKey;
    if (!stateKey || !this._links) return;

    const param = this._links.getParamFor('bequest', stateKey, 'inheritanceDate');
    if (!param) return;
    const labelEl = this._date?.closest('.node-field')?.querySelector('label');
    bindParamLinkedField({
      input: this._date, labelEl, param,
      coerce: (raw) => (raw === '' || raw == null) ? null : String(raw),
      onChange: () => this.onParamChange?.(),
      onOpen:   (p) => this.onOpenParam?.(p),
    });
    this._linkedFields.add('inheritanceDate');
  }

  _renderAssets() {
    this._assetsBox.replaceChildren();
    this._assets.forEach((a, i) => {
      const row = this._el('div', { class: 'bequest-asset-row' });
      const type = this._select(row, 'Type', ASSET_TYPES, a.__type ?? 'BrokerageAccount', true);
      this.listen(type, 'change', () => { a.__type = type.value; });
      const name = this._field(row, 'Name', 'text', a.name ?? '', true);
      this.listen(name, 'input', () => { a.name = name.value; });
      const val = this._field(row, 'Value (FMV)', 'number', a.inheritedValue ?? 0, true);
      this.listen(val, 'input', () => { a.inheritedValue = +val.value; });
      const basis = this._field(row, 'Deceased cost base (AU)', 'number', a.deceasedCostBase ?? '', true);
      this.listen(basis, 'input', () => { a.deceasedCostBase = basis.value === '' ? null : +basis.value; });
      // Design 150 D9 — what an inherited brokerage holds, and for a PFIC under the §1296
      // election the decedent's adjusted basis, which §1296(i) caps the heir's at.
      const sec = this._field(row, 'Security id (brokerage)', 'text', a.inheritedSecurityId ?? '', true);
      this.listen(sec, 'input', () => { a.inheritedSecurityId = sec.value.trim() || null; });
      const usBasis = this._field(row, "Decedent's §1296 basis (USD)", 'number', a.deceasedUsAdjustedBasis ?? '', true);
      this.listen(usBasis, 'input', () => { a.deceasedUsAdjustedBasis = usBasis.value === '' ? null : +usBasis.value; });
      const mode = this._select(row, 'RA strategy', STRATEGIES, a.distributionMode ?? '', true);
      this.listen(mode, 'change', () => { a.distributionMode = mode.value || undefined; });

      // Sale date (design 63 §13; a date since design 117): a set date liquidates an
      // inherited real property / collectible to cash. Ignored for account types.
      const sale = this._field(row, 'Sale date (property/collectible)', 'date', a.plannedSaleDate ?? '', true);
      this.listen(sale, 'change', () => { a.plannedSaleDate = sale.value || null; });

      const rm = this._el('button', { type: 'button', class: 'btn btn-danger btn-sm', text: '×' });
      this.listen(rm, 'click', () => { this._assets.splice(i, 1); this._renderAssets(); });
      row.appendChild(rm);
      this._assetsBox.appendChild(row);
    });
  }

  _readForm() {
    const data = {
      id:             this._node?.id ?? null,
      name:           this._name.value.trim(),
      decedentName:   this._decedent.value.trim(),
      relationship:   this._relationship.value,
      decedentState:  this._decedentState.value || null,
      heirId:         this._heir.value || null,
      inheritanceDate: this._date.value || null,   // blank = inert (design 117: a date)
      paidViaEstate:  this._paidViaEstate.checked,
      assets:         this._assets.map(a => ({ ...a })),
    };
    // Param-backed fields are owned by their scenario param (design/32) — the
    // editor wrote the change onto the param; excluding it here keeps the record
    // from carrying a divergent value the cascade would then overwrite.
    for (const f of this._linkedFields) delete data[f];
    return data;
  }

  // ── DOM helpers ─────────────────────────────────────────────────────────────

  /**
   * One control from its spec, tagged with `data-id` so the field is addressable.
   *
   * `heirId`'s options are the household's people and so cannot be a constant in the spec
   * list; every other select carries its own.
   */
  _specField(root, spec) {
    const value = this._node?.[spec.field];
    let input;
    if (spec.kind === 'select') {
      const options = spec.options ?? this._people.map(p => [p.id, p.name || p.id]);
      const fallback = spec.field === 'relationship' ? 'immediate' : '';
      input = this._select(root, spec.label, options, value ?? fallback);
    } else if (spec.kind === 'check') {
      input = this._checkbox(root, spec.label, !!value);
    } else {
      input = this._field(root, spec.label, spec.kind, value ?? '');
    }
    input.dataset.id = spec.field;
    return input;
  }

  _el(tag, { class: cls, text, type } = {}) {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text != null) e.textContent = text;
    if (type) e.type = type;
    return e;
  }

  _field(parent, label, type, value, inline = false) {
    const wrap = this._el('div', { class: inline ? 'node-field inline' : 'node-field' });
    wrap.appendChild(this._el('label', { text: label }));
    const input = this._el('input', { type });
    input.value = value;
    wrap.appendChild(input);
    parent.appendChild(wrap);
    return input;
  }

  _select(parent, label, options, value, inline = false) {
    const wrap = this._el('div', { class: inline ? 'node-field inline' : 'node-field' });
    wrap.appendChild(this._el('label', { text: label }));
    const sel = this._el('select');
    for (const [v, l] of options) {
      const o = this._el('option', { text: l });
      o.value = v;
      if (v === value) o.selected = true;
      sel.appendChild(o);
    }
    wrap.appendChild(sel);
    parent.appendChild(wrap);
    return sel;
  }

  _checkbox(parent, label, checked) {
    const wrap = this._el('div', { class: 'node-field checkbox' });
    const input = this._el('input', { type: 'checkbox' });
    input.checked = checked;
    const lab = this._el('label');
    lab.appendChild(input);
    lab.appendChild(document.createTextNode(' ' + label));
    wrap.appendChild(lab);
    parent.appendChild(wrap);
    return input;
  }

  destroy() {
    this._rootEl?.remove();
    super.destroy();
  }
}

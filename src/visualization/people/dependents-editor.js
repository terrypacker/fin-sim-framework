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
import { buildRowListEditor } from '../components/row-list-editor.js';
import { DEPENDENT_RELATIONSHIPS, hasSsn, isUsCitizen } from '../../finance/dependents.js';

/**
 * dependents-editor.js — the household's Dependents table (design 144 phase 1).
 *
 * One row per dependent, `cfg.dependents`, edited as one household table rather than inside a
 * person, because the US return claims a dependent for the household and the survivor keeps
 * them after a death (design 144 Q11). Save runs the loader's own checks
 * (`replaceScenarioDependents`) and shows what it refuses.
 */

/**
 * The table's columns, as the help generator reads them (design 111: `NODE_EDITORS.dependent`).
 * `dataId` is `dep_<field>`.
 */
export const DEPENDENT_FORM_FIELDS = Object.freeze([
  { field: 'name',               label: 'Name',            kind: 'text' },
  { field: 'birthDate',          label: 'Born',            kind: 'date' },
  { field: 'relationship',       label: 'Relationship',    kind: 'select' },
  { field: 'usCitizen',          label: 'US Citizen',      kind: 'checkbox' },
  { field: 'hasSsn',             label: 'SSN',             kind: 'checkbox' },
  { field: 'studentThroughYear', label: 'Student Through', kind: 'number' },
  { field: 'disabled',           label: 'Disabled',        kind: 'checkbox' },
  { field: 'fromDate',           label: 'Joins',           kind: 'date' },
  { field: 'untilDate',          label: 'Leaves',          kind: 'date' },
  { field: 'careExpenseAnnual',  label: 'Care / Year',     kind: 'number' },
]);

/** The DOM id prefix of a dependent cell. */
export const DEPENDENT_ID_PREFIX = 'dep_';

const RELATIONSHIP_LABELS = {
  CHILD: 'Child', ADOPTED_CHILD: 'Adopted child', STEPCHILD: 'Stepchild',
  FOSTER_CHILD: 'Foster child', GRANDCHILD: 'Grandchild', SIBLING: 'Sibling',
  NIECE_NEPHEW: 'Niece / nephew', PARENT: 'Parent', OTHER_RELATIVE: 'Other relative',
};

const COLUMN_EXTRAS = {
  name:               { width: '1.3fr', placeholder: 'Name' },
  birthDate:          { width: '1.2fr' },
  relationship:       { width: '1.3fr' },
  usCitizen:          { width: '0.6fr' },
  hasSsn:             { width: '0.5fr' },
  studentThroughYear: { width: '0.8fr', step: '1', min: '1900', placeholder: 'year' },
  disabled:           { width: '0.6fr' },
  fromDate:           { width: '1.2fr' },
  untilDate:          { width: '1.2fr' },
  careExpenseAnnual:  { width: '0.9fr', step: '100', min: '0', placeholder: 'today\'s money' },
};

export class DependentsEditor extends BaseComponent {
  /**
   * @param {object} o
   * @param {HTMLElement} o.container
   * @param {Array<object>} o.dependents  the scenario's `cfg.dependents` rows (copied, never mutated)
   * @param {function(Array<object>): string[]} o.onSave  writes the rows; returns the problems
   *        that stopped it (empty on success)
   */
  constructor({ parent, container, dependents = [], onSave }) {
    super({ parent });
    this._container = container;
    // The defaults are drawn as what they mean, so an untouched box shows the stored answer.
    this._rows = (dependents ?? []).map(d => ({
      ...d, usCitizen: isUsCitizen(d), hasSsn: hasSsn(d), disabled: d.disabled === true,
    }));
    this.onSave = onSave ?? null;
  }

  render() {
    const el = this._getTemplate('tpl-dependents-editor');
    const columns = DEPENDENT_FORM_FIELDS.map(f => ({
      field:  f.field,
      label:  f.label,
      type:   f.kind === 'number' ? undefined : f.kind,
      dataId: `${DEPENDENT_ID_PREFIX}${f.field}`,
      ...(f.field === 'relationship'
        ? { options: () => DEPENDENT_RELATIONSHIPS.map(r => [r, RELATIONSHIP_LABELS[r] ?? r]) } : {}),
      ...COLUMN_EXTRAS[f.field],
    }));
    const table = buildRowListEditor({
      rows:      this._rows,
      columns,
      newRow:    () => ({ name: '', birthDate: null, relationship: 'CHILD',
        usCitizen: true, hasSsn: true, disabled: false }),
      addLabel:  '+ Add Dependent',
      emptyText: 'No dependents. Add one row per child or other dependent the household claims.',
      sortBy:    (a, b) => String(a.birthDate ?? '').localeCompare(String(b.birthDate ?? '')),
    });
    table.classList.add('dependents-table');
    el.querySelector('[data-id="fields"]').appendChild(table);

    const errorEl = el.querySelector('[data-id="error"]');
    this.listen(el.querySelector('[data-id="saveBtn"]'), 'click', () => {
      const problems = this.onSave ? this.onSave(this.readDependents()) : [];
      errorEl.textContent   = problems.join('\n');
      errorEl.style.display = problems.length > 0 ? '' : 'none';
    });

    this._container.replaceChildren(el);
    this._rootEl = el;
  }

  /** The rows to save, as edited (ids kept; a new row has none until it is written). */
  readDependents() {
    return this._rows.map(r => ({
      ...(r.id ? { id: r.id } : {}),
      name:               r.name ?? '',
      birthDate:          r.birthDate ? String(r.birthDate).slice(0, 10) : null,
      relationship:       r.relationship,
      usCitizen:          r.usCitizen !== false,
      hasSsn:             r.hasSsn === true,
      studentThroughYear: r.studentThroughYear ?? null,
      disabled:           r.disabled === true,
      fromDate:           r.fromDate ? String(r.fromDate).slice(0, 10) : null,
      untilDate:          r.untilDate ? String(r.untilDate).slice(0, 10) : null,
      careExpenseAnnual:  r.careExpenseAnnual ?? null,
    }));
  }
}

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
import { usStateOptionPairs } from '../../finance/tax/state/us-states.js';
import { MOVE_COUNTRIES } from '../../finance/residency-moves.js';

/**
 * residency-moves-editor.js — the household's Residency Moves table (design 143 phase 1a).
 *
 * One row per move, `cfg.residencyMoves`. The whole table is edited at once, because whether a
 * row is valid depends on the rows before it: each move must change the country. Save runs
 * the loader's own checks (`replaceScenarioResidencyMoves`) and shows what it refuses.
 */

/**
 * The table's columns, as the help generator reads them (design 111: `NODE_EDITORS
 * ['residency-move']`). `dataId` is `move_<field>`.
 */
export const RESIDENCY_MOVE_FORM_FIELDS = Object.freeze([
  { field: 'date',    label: 'Date',     kind: 'date' },
  { field: 'country', label: 'Move To',  kind: 'select' },
  { field: 'usState', label: 'US State', kind: 'select' },
  { field: 'i1Electors', label: 'Defer I1', kind: 'checkset' },
]);

/** The DOM id prefix of a move cell. */
export const RESIDENCY_MOVE_ID_PREFIX = 'move_';

const COUNTRY_LABELS = { US: 'United States', AU: 'Australia' };

export class ResidencyMovesEditor extends BaseComponent {
  /**
   * @param {object} o
   * @param {HTMLElement} o.container
   * @param {Array<object>} o.moves  the scenario's `cfg.residencyMoves` rows (copied, never mutated)
   * @param {Array<{id: string, name?: string}>} [o.people]  the plan's people, for the electors
   * @param {function(Array<object>): string[]} o.onSave  writes the rows; returns the problems
   *        that stopped it (empty on success)
   */
  constructor({ parent, container, moves = [], people = [], onSave }) {
    super({ parent });
    this._container = container;
    this._rows      = (moves ?? []).map(m => ({ ...m, i1Electors: [...(m.i1Electors ?? [])] }));
    this._people    = (people ?? []).filter(p => p?.id != null);
    this.onSave     = onSave ?? null;
  }

  render() {
    const el = this._getTemplate('tpl-residency-moves-editor');
    const options = {
      country: () => MOVE_COUNTRIES.map(c => [c, COUNTRY_LABELS[c] ?? c]),
      // A US state is offered only on a move to the US, so it cannot be set where it is refused.
      usState: (row) => (row.country === 'US'
        ? usStateOptionPairs({ blankLabel: 'Keep current', labelStyle: 'codeAndName' })
        : [['', '—']]),
      // Design 143 phase 2 — who makes the s104-165 election, on a move out of Australia only.
      i1Electors: (row) => (row.country === 'US'
        ? this._people.map(p => [p.id, p.name || p.id]) : []),
    };
    const columns = RESIDENCY_MOVE_FORM_FIELDS.map(f => ({
      field:  f.field,
      label:  f.label,
      type:   f.kind,
      dataId: `${RESIDENCY_MOVE_ID_PREFIX}${f.field}`,
      ...(options[f.field] ? { options: options[f.field] } : {}),
      // Changing the country re-draws the row, so the state cell follows it.
      ...(f.field === 'country' ? { rerender: true } : {}),
      ...(f.field === 'i1Electors' ? { emptyText: '—' } : {}),
      width: f.field === 'usState' || f.field === 'i1Electors' ? '1.4fr' : '1fr',
    }));
    const table = buildRowListEditor({
      rows:      this._rows,
      columns,
      newRow:    () => {
        const last = this._rows.at(-1);
        return { date: null, country: last?.country === 'AU' ? 'US' : 'AU', i1Electors: [] };
      },
      addLabel:  '+ Add Move',
      emptyText: 'No moves. Add one per move between the US and Australia, on any day.',
      sortBy:    (a, b) => (a.date ?? '').localeCompare(b.date ?? ''),
    });
    table.classList.add('residency-moves-table');
    el.querySelector('[data-id="fields"]').appendChild(table);

    const errorEl = el.querySelector('[data-id="error"]');
    this.listen(el.querySelector('[data-id="saveBtn"]'), 'click', () => {
      for (const r of this._rows) if (r.country !== 'US') { delete r.usState; r.i1Electors = []; }
      const problems = this.onSave ? this.onSave(this.readMoves()) : [];
      errorEl.textContent   = problems.join('\n');
      errorEl.style.display = problems.length > 0 ? '' : 'none';
    });

    this._container.replaceChildren(el);
    this._rootEl = el;
  }

  /** The rows to save, as edited (ids kept; a new row has none until it is written). */
  readMoves() {
    return this._rows.map(r => ({
      ...(r.id ? { id: r.id } : {}),
      date:    r.date ? String(r.date).slice(0, 10) : null,
      country: r.country,
      ...(r.country === 'US' && r.usState ? { usState: r.usState } : {}),
      ...(r.country === 'US' && r.i1Electors?.length > 0 ? { i1Electors: [...r.i1Electors] } : {}),
    }));
  }
}

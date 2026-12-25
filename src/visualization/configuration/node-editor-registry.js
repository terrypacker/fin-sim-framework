/*
 * Copyright (c) 2026 Terry Packer.
 *
 * Licensed under the Apache License, Version 2.0 (the "License");
 * you may not use this file except in compliance with the License.
 * You may obtain a copy of the License at
 *
 *     http://www.apache.org/licenses/LICENSE-2.0
 */

/**
 * NODE_EDITORS — the config-graph node kinds, and where each kind's edit form comes from
 * (design 111 §3).
 *
 * This is deliberately ONE registry doing two jobs, and the second is what keeps the first
 * honest:
 *
 * 1. **The Nodes panel renders from it.** `ConfigurationListComponent` builds its kind
 *    dropdown from `label`, which it used to hold in a private `KIND_LABELS` of its own.
 * 2. **The help generator reads from it.** `collectNodes()` resolves each kind's fields
 *    through `templates` / `specs` and emits them as tier 1.
 *
 * Design 108 §2.1 measured what happens to a table that exists only to be documentation:
 * three of them had drifted, every one because a commit added the thing and nothing failed.
 * A registry the UI renders from cannot drift that way — a kind removed from here vanishes
 * from the panel, which is not a failure anyone ships.
 *
 * `templates` names `<template>` ids in `index.html`, exactly as `_getTemplate()` clones
 * them at runtime, including the per-subtype config sub-editors (an Action's fields are its
 * own three plus whichever of the four sub-editors its class selects). `specs` names a
 * module export for the sections that build their fields in JS instead — with `idPrefix`
 * when the rendered `data-id` is not the field name, as the payroll section's is not.
 *
 * What it deliberately does NOT name: the repeating row tables inside the Account editor
 * (holdings, loans) and the other row-list sub-editors. A row's columns want column help,
 * which is a different affordance from a node field — see design 111 §9.
 */
export const NODE_EDITORS = Object.freeze({
  person: {
    label: 'People',
    templates: ['tpl-person-editor'],
    // The payroll elections (design 95) are rendered by `PayrollSection` from its own
    // declarative meta, under `pe_`-prefixed ids. Thirteen real controls on this form:
    // leaving them out would let the gate call Person documented with a third of it silent.
    specs: [{ module: 'src/finance/payroll/payroll-election-meta.js#PAYROLL_ELECTION_META',
              idPrefix: 'pe_' }],
  },
  // Design 116 — employment spells. Scenario data (`cfg.jobs`), listed in the Nodes panel
  // and edited in their person's Jobs table, whose columns `JOB_FORM_FIELDS` declares.
  job: {
    label: 'Jobs',
    specs: [{ module: 'src/visualization/people/jobs-section.js#JOB_FORM_FIELDS',
              idPrefix: 'job_' }],
  },
  // Dated one-off bonuses. Scenario data (`cfg.bonuses`), edited in their person's
  // Bonuses table, whose columns `BONUS_FORM_FIELDS` declares.
  bonus: {
    label: 'Bonuses',
    specs: [{ module: 'src/visualization/people/bonuses-section.js#BONUS_FORM_FIELDS',
              idPrefix: 'bonus_' }],
  },
  // Design 144 phase 1 — the household's dependents. Scenario data (`cfg.dependents`),
  // edited as one table whose columns `DEPENDENT_FORM_FIELDS` declares.
  dependent: {
    label: 'Dependents',
    specs: [{ module: 'src/visualization/people/dependents-editor.js#DEPENDENT_FORM_FIELDS',
              idPrefix: 'dep_' }],
  },
  // Issue #897 — income and returns from before the plan starts. Scenario data
  // (`cfg.usPriorReturns`, `cfg.usIncomeToDate`, `cfg.auIncomeToDate`), edited on one form.
  'tax-history': {
    label: 'Tax History',
    specs: [
      { module: 'src/visualization/people/tax-history-editor.js#US_INCOME_FORM_FIELDS', idPrefix: 'us_' },
      { module: 'src/visualization/people/tax-history-editor.js#AU_INCOME_FORM_FIELDS', idPrefix: 'au_' },
      { module: 'src/visualization/people/tax-history-editor.js#PRIOR_RETURN_FORM_FIELDS', idPrefix: 'prior_' },
    ],
  },
  // Design 143 phase 1a — the household's residency moves. Scenario data
  // (`cfg.residencyMoves`), edited as one table whose columns `RESIDENCY_MOVE_FORM_FIELDS`
  // declares.
  'residency-move': {
    label: 'Residency Moves',
    specs: [{ module: 'src/visualization/residency/residency-moves-editor.js#RESIDENCY_MOVE_FORM_FIELDS',
              idPrefix: 'move_' }],
  },
  account: {
    label: 'Accounts',
    templates: ['tpl-account-editor'],
  },
  'real-property': {
    label: 'Real Property',
    templates: ['tpl-real-property-editor'],
  },
  collectible: {
    label: 'Collectibles',
    templates: ['tpl-collectible-editor'],
  },
  company: {
    label: 'Company Equity',
    templates: ['tpl-company-equity-editor'],
  },
  bequest: {
    label: 'Inheritance',
    specs: [{ module: 'src/visualization/assets/bequest-editor.js#BEQUEST_FORM_FIELDS' }],
  },
  security: {
    label: 'Securities',
    specs: [{ module: 'src/visualization/assets/security-editor.js#SECURITY_FORM_FIELDS' }],
  },
  event: {
    label: 'Events',
    templates: ['tpl-event-editor', 'tpl-event-series-editor', 'tpl-event-one-off-editor'],
  },
  handler: {
    label: 'Handlers',
    templates: ['tpl-handler-editor'],
  },
  action: {
    label: 'Actions',
    templates: ['tpl-action-editor', 'tpl-amount-action-editor', 'tpl-field-action-editor',
                'tpl-field-value-action-editor', 'tpl-scripted-action-editor'],
  },
  reducer: {
    label: 'Reducers',
    templates: ['tpl-reducer-editor', 'tpl-account-transaction-reducer-editor',
                'tpl-field-reducer-editor', 'tpl-field-value-reducer-editor',
                'tpl-scripted-reducer-editor'],
  },
});

/** Kind → dropdown label, the shape the Nodes panel wants. */
export const NODE_KIND_LABELS = Object.freeze(
  Object.fromEntries(Object.entries(NODE_EDITORS).map(([kind, e]) => [kind, e.label])));

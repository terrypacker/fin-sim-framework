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
 * Issue #766 — what a deleted record leaves behind, and taking it away.
 *
 * Deleting a property in the workbench removed the record and tombstoned it, but the saved
 * scenario kept everything else that named its stateKey: the compiled sale event, its
 * `prop.<key>.*` params, the running-cost and repair handlers' `propertyKeys`, watchlist
 * entries and, the serious one, `initialState.<key>` and `initialState.<key>Loan`. A
 * headless run of that file boots its state from `initialState`, so it held the deleted
 * property at its last value and its loan at its full balance to the end, and net worth was
 * overstated every year.
 *
 * The same holds for any record keyed by stateKey: accounts, collectibles, company equity.
 * Persons are keyed by id and handled where they are deleted (`deletePersonJobs`).
 *
 * Pure, and in a module of its own so `record-edits.js` (the node Save) and the loader's
 * warning share one definition of "a reference to a record".
 */

import { GENERATED_KEY_PREFIXES } from './params/generated-param-keys.js';

/** The record collections keyed by stateKey. */
export const STATE_KEYED_RECORD_FIELDS = Object.freeze([
  'accounts', 'realProperties', 'collectibles', 'companyEquities',
]);

/** Namespaces of params generated from a stateKey-keyed record. */
const STATE_KEYED_PARAM_PREFIXES = Object.freeze(
  GENERATED_KEY_PREFIXES.filter(p => ['acct.', 'prop.', 'coll.', 'equity.'].includes(p)));

/**
 * Every live stateKey-keyed record's stateKey. A bequest's inherited assets count too: they
 * live inline in `cfg.bequests[].assets` until the loader hoists them (design 63 §14), and
 * their references are not leftovers.
 */
export function recordStateKeys(cfg) {
  const out = new Set();
  const add = (r) => { if (typeof r?.stateKey === 'string' && r.stateKey) out.add(r.stateKey); };
  for (const field of STATE_KEYED_RECORD_FIELDS) {
    for (const r of (Array.isArray(cfg?.[field]) ? cfg[field] : [])) add(r);
  }
  for (const b of (Array.isArray(cfg?.bequests) ? cfg.bequests : [])) {
    for (const a of (Array.isArray(b?.assets) ? b.assets : [])) add(a);
  }
  return out;
}

/** The stateKey a record param names, or null. `prop.<stateKey>.<field>` (design 55 §3). */
export function paramRecordStateKey(name) {
  if (typeof name !== 'string') return null;
  const prefix = STATE_KEYED_PARAM_PREFIXES.find(p => name.startsWith(p));
  if (!prefix) return null;
  const last = name.lastIndexOf('.');
  return last > prefix.length ? name.slice(prefix.length, last) : null;
}

/** A record's own state keys: itself and the loan a property carries beside it. */
function _targets(keys) {
  const t = new Set();
  for (const k of keys) { t.add(k); t.add(`${k}Loan`); }
  return t;
}

/** The record a watchlist path is rooted at: `<stateKey>.value` → `stateKey`. */
const _pathRoot = (path) => (typeof path === 'string' ? path.split('.')[0] : null);

/**
 * Remove every reference to the given record stateKeys from `cfg`, in place.
 *
 * Generic machinery shared with other records (the US_HOUSE_SALE handler, its actions and
 * reducers) stays: only an event whose `data.stateKey` names a deleted record goes, and only
 * the deleted key leaves a handler's `propertyKeys`. `deletedDefaults` is not touched: the
 * tombstone is what keeps a deleted default deleted across Rebuild.
 *
 * @param {object} cfg
 * @param {Iterable<string>} stateKeys - records that no longer exist
 * @returns {object} cfg
 */
export function pruneRecordReferences(cfg, stateKeys) {
  const keys = new Set(stateKeys ?? []);
  if (!cfg || keys.size === 0) return cfg;
  const targets = _targets(keys);

  if (Array.isArray(cfg.events)) {
    const gone = new Set();
    cfg.events = cfg.events.filter(e => {
      if (!targets.has(e?.data?.stateKey)) return true;
      if (e?.id != null) gone.add(e.id);
      return false;
    });
    if (gone.size > 0 && Array.isArray(cfg.handlers)) {
      for (const h of cfg.handlers) {
        if (Array.isArray(h?.handledEventIds)) h.handledEventIds = h.handledEventIds.filter(id => !gone.has(id));
      }
    }
  }
  if (Array.isArray(cfg.handlers)) {
    for (const h of cfg.handlers) {
      if (Array.isArray(h?.propertyKeys)) h.propertyKeys = h.propertyKeys.filter(k => !targets.has(k));
    }
  }

  const ownedParam = (name) => {
    const sk = paramRecordStateKey(name);
    return sk != null && keys.has(sk);
  };
  if (Array.isArray(cfg.params)) cfg.params = cfg.params.filter(p => !ownedParam(p?.name));
  if (cfg.parameters && typeof cfg.parameters === 'object') {
    for (const name of Object.keys(cfg.parameters)) {
      // A Money param's currency rides beside it as `<key>Currency` (design 10 §Phase 5);
      // the field segment then ends in `Currency`, and the stateKey decodes the same.
      if (ownedParam(name)) delete cfg.parameters[name];
    }
  }

  if (Array.isArray(cfg.watchlists)) {
    for (const list of cfg.watchlists) {
      if (Array.isArray(list?.entries)) list.entries = list.entries.filter(e => !targets.has(_pathRoot(e?.path)));
    }
  }

  if (cfg.initialState && typeof cfg.initialState === 'object') {
    for (const k of targets) delete cfg.initialState[k];
  }
  return cfg;
}

/**
 * The references in `cfg` to stateKey-keyed records that do not exist: a tombstoned default,
 * or a key a record param, an event or a handler's `propertyKeys` names. For the loader's
 * warning, so a scenario exported before #766 says what it still carries.
 *
 * @returns {{ key: string, where: string[] }[]} one row per orphaned key
 */
export function orphanRecordReferences(cfg) {
  const live = recordStateKeys(cfg);
  const candidates = new Set();
  for (const field of STATE_KEYED_RECORD_FIELDS) {
    for (const k of (cfg?.deletedDefaults?.[field] ?? [])) candidates.add(k);
  }
  for (const p of (Array.isArray(cfg?.params) ? cfg.params : [])) {
    const sk = paramRecordStateKey(p?.name);
    if (sk != null) candidates.add(sk);
  }
  for (const h of (Array.isArray(cfg?.handlers) ? cfg.handlers : [])) {
    for (const k of (Array.isArray(h?.propertyKeys) ? h.propertyKeys : [])) candidates.add(k);
  }
  const out = [];
  for (const key of candidates) {
    if (live.has(key)) continue;
    const t = _targets([key]);
    const where = [];
    for (const k of t) if (cfg?.initialState && Object.hasOwn(cfg.initialState, k)) where.push(`initialState.${k}`);
    if ((cfg?.events ?? []).some(e => t.has(e?.data?.stateKey))) where.push('events');
    if ((cfg?.handlers ?? []).some(h => (h?.propertyKeys ?? []).some(k => t.has(k)))) where.push('handlers');
    if ((cfg?.params ?? []).some(p => paramRecordStateKey(p?.name) === key)) where.push('params');
    if ((cfg?.watchlists ?? []).some(l => (l?.entries ?? []).some(e => t.has(_pathRoot(e?.path))))) where.push('watchlists');
    if (where.length > 0) out.push({ key, where });
  }
  return out;
}

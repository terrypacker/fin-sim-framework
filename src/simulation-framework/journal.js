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


/**
 * A single reducer execution recorded in the journal.
 *
 * Dual-mode architecture:
 *   Journal  → "What changed?" — durable, ordered, state-centric
 *   ExGraph  → "Why/how?"     — runtime causal DAG (ephemeral)
 *
 * Names (event.name, action.name, reducer.name) are denormalized here so
 * the Timeline can render without graph lookups.  nodeId fields carry the
 * config-graph node ID so the UI can open the NodeEditModal on demand.
 *
 * Parentage:
 *   action.parentId = the action that *emitted* this one (causal parent).
 *   action.siblingIndex = position among actions emitted by the same parent
 *                         in the same call (temporal order within siblings).
 *   Temporal predecessor across the whole journal = entry at seq - 1.
 *   These are NOT the same concept.
 *
 * action.data holds the action-instance payload fields needed for UI display
 * and reporting — extracted via TypeRegistry.pickPayload (declared fields) or
 * the heuristic fallback (all non-framework, non-underscore fields) when no
 * TypeRegistry is available.
 *
 * emittedInstanceIds — UUID[] — causal forward-links to the execution graph.
 * emittedTypes       — string[] — type strings for display without graph lookup.
 */
export class JournalEntry {
  constructor({
    id,
    seq,
    date,
    executionId,
    event,
    action,
    reducer,
    stateDiff,
    emittedInstanceIds,
    emittedTypes,
  }) {
    this.id  = id;   // UUID — unique identity for this journal entry
    this.seq = seq;  // monotonic int — total order; set by Journal.addEntry()

    this.date        = date;
    this.executionId = executionId; // hierarchical exec ID, e.g. 'e1.1:h1.1:a1.1:r1.1'

    // { nodeId: string|null, type: string, name: string, color: string|null }
    this.event = event;

    // { instanceId: UUID, parentId: UUID|null, rootId: UUID|null,
    //   siblingIndex: number, nodeId: string|null, type: string, name: string,
    //   data: { ...declared fields from TypeRegistry, or heuristic-picked fields } }
    this.action = action;

    // { nodeId: string|null, name: string }
    this.reducer = reducer;

    this.stateDiff          = stateDiff;
    this.emittedInstanceIds = emittedInstanceIds; // UUID[] — for graph cross-reference
    this.emittedTypes       = emittedTypes;       // string[] — for display without graph lookup
  }
}

/**
 * The run's journal, and the entries it hands on as they are written (design 136 §7).
 *
 * **Sinks.** A sink is an object with `add(entry)`, called once per entry, in `seq`
 * order, as `addEntry` records it. It may also declare:
 *   - `wantsPayload(entry)` — asked before the action payload is picked, with `data`
 *     still null and `stateDiff` set. The payload pick is skipped on a non-retaining
 *     journal unless some sink says yes (`needsPayload`).
 *   - `reset()` — called by `reset()`, so a replay feeds a fresh fold.
 * Sinks see the run forward only: `truncate()` (the undo log's rewind) refuses a
 * journal that has any, because a fold cannot un-add what it has already folded in.
 *
 * **retain.** `false` is the `stream` telemetry level: entries go to the sinks and are
 * not kept, so `journal` stays empty and the query methods below answer over nothing.
 */
export class Journal {
  constructor({ enabled = false, retain = true, sinks = [] } = {}) {
    this.enabled   = enabled;
    this.retain    = retain;
    this.sinks     = [...sinks];
    this.journal   = [];
    this._seq      = 0;
  }

  /** Hand every later entry to `sink` too. */
  addSink(sink) {
    this.sinks.push(sink);
    return sink;
  }

  /**
   * Whether an entry needs its action payload. A retaining journal keeps every entry, so
   * every entry needs one; a streaming one only when a sink asks.
   */
  needsPayload(entry) {
    if (this.retain) return true;
    for (const sink of this.sinks) if (sink.wantsPayload?.(entry)) return true;
    return false;
  }

  /**
   * Empty the journal for a replay: the entries and the `seq` counter together, so the
   * replayed entries are numbered as a fresh run numbers them (#810). Sinks reset too.
   */
  reset() {
    this.journal.length = 0;
    this._seq = 0;
    for (const sink of this.sinks) sink.reset?.();
  }

  /**
   * Cut the journal back to `length` entries and the counter to `seq` (design 139's undo).
   * Refused when sinks are attached: what they folded cannot be taken back out.
   */
  truncate(length, seq) {
    if (this.sinks.length > 0) {
      throw new Error('Journal.truncate: a journal with sinks cannot be rewound; the sinks have already folded the entries');
    }
    this.journal.length = length;
    this._seq = seq;
  }

  addEntry(entry) {
    entry.seq = this._seq++;
    if (this.retain) this.journal.push(entry);
    for (let i = 0; i < this.sinks.length; i++) this.sinks[i].add(entry);
  }

  getActions(type) {
    return this.journal.filter(e => e.action.type === type);
  }

  getStateTimeline(field) {
    return this.journal
      .map(e => ({ date: e.date, diff: e.stateDiff?.find(d => d.field === field) }))
      .filter(({ diff }) => diff != null)
      .map(({ date, diff }) => ({ date, value: diff.after }));
  }

  /** Look up a journal entry by action.instanceId. */
  getByInstanceId(instanceId) {
    return this.journal.find(e => e.action.instanceId === instanceId) ?? null;
  }

  /**
   * Return the change history for a given state field up to (and including) seq.
   * Each element: { date, seq, eventType, actionType, before, after, delta }.
   */
  getStateTimelineUpTo(field, seq) {
    return this.journal
      .filter(e => e.seq <= seq && e.stateDiff?.some(d => d.field === field))
      .map(e => {
        const diff = e.stateDiff.find(d => d.field === field);
        return {
          date:       e.date,
          seq:        e.seq,
          eventType:  e.event?.type ?? null,
          actionType: e.action?.type ?? null,
          before:     diff.before,
          after:      diff.after,
          delta:      diff.delta ?? null,
        };
      });
  }

  traceEvent(date) {
    return this.journal.filter(e => e.date.getTime() === date.getTime());
  }

  /** Return sorted unique action types present in the journal. */
  getActionTypes() {
    return [...new Set(this.journal.map(e => e.action?.type).filter(Boolean))].sort();
  }

  /** Return sorted unique state-diff field names across all journal entries. */
  getChangedFields() {
    const fields = new Set();
    for (const e of this.journal) for (const d of e.stateDiff ?? []) fields.add(d.field);
    return [...fields].sort();
  }
}

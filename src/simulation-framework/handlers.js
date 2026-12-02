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

import {SimGraphNode} from "../graph/sim-graph-node.js";

/**
 * A single registered handler for an event type.
 *
 * generatedActionTypes    — string[] of action type discriminators this handler
 *                           may emit (used by the config graph to draw edges).
 * generatedActionDefinitions — ActionDefinition[] used by defaultFunction to
 *                           instantiate concrete Action objects at runtime.
 */
export class HandlerEntry extends SimGraphNode {
  static description = 'Returns generated actions.';
  static type        = 'HandlerEntry';
  static category    = 'handler';

  /**
   * Does this handler write a top-level state record IN PLACE before it returns its
   * actions (`accountService.replenishSavings`, `accountService.transaction`, …)? Design
   * 139 §4.2: the undo log copies the scenario's records before a declared handler runs,
   * as it does before a declared reducer (`Reducer.mutatesInPlace`). False by default;
   * a handler that only returns actions needs nothing. A plain function registered with
   * `sim.register` cannot declare, so it is treated as declared.
   *
   * A handler that writes in place WITHOUT declaring it leaves an undo log that cannot
   * put the write back. `UNDO_VERIFY=on` names the event when it happens.
   */
  static mutatesInPlace = false;

  constructor(fn, name = 'anonymous') {
    super({id: null, kind: 'handler', layer: 'config', name})
    this.fn   = fn ?? this.defaultFunction;
    this.handledEvents             = [];
    this.generatedActionTypes      = [];   // string[] — declared types for graph edges
    this.generatedActionDefinitions = [];  // ActionDefinition[] — runtime instantiation
  }

  call(ctx) {
    return this.fn(ctx);
  }

  defaultFunction(ctx) {
    return this.generatedActionDefinitions.map(def => def.instantiate(ctx));
  }

  /** Always matches constructor.name — can never drift from the actual class. */
  get handlerClass() { return this.constructor.name; }

  static getDescription() {
    return this.description;
  }

  getDescription() {
    return this.constructor.getDescription();
  }

  toJSON() {
    return {
      __type:                     this.constructor.type,
      id:                         this.id,
      name:                       this.name,
      handledEventIds:            (this.handledEvents ?? []).map(e => e.id),
      generatedActionTypes:       [...(this.generatedActionTypes ?? [])],
      generatedActionDefinitions: (this.generatedActionDefinitions ?? []).map(
        def => ({ type: def.type, config: def.config })
      ),
    };
  }

  static fromJSON(d, _ctx) {
    const h = new this(null, d.name);
    h.id = d.id;
    return h;
  }

}

// ─── Class registry ────────────────────────────────────────────────────────────

/**
 * Maps handlerClass string → class.
 * Used by HandlerService.replaceHandler to instantiate the correct subclass
 * when the user changes the type of an existing handler in the UI.
 */
export const HANDLER_CLASSES = {
  HandlerEntry,
};

/**
 * Registry that maps event types to ordered lists of HandlerEntry instances.
 * Mirrors the ReducerPipeline API style.
 */
export class HandlerRegistry {
  constructor() {
    this.map = new Map(); // eventType -> [HandlerEntry]
  }

  register(type, fnOrEntry, name = 'anonymous') {
    if (!this.map.has(type)) this.map.set(type, []);
    const entry = fnOrEntry instanceof HandlerEntry
      ? fnOrEntry
      : new HandlerEntry(fnOrEntry, name);
    this.map.get(type).push(entry);
  }

  get(type) {
    return this.map.get(type) || [];
  }

  has(type) {
    return this.map.has(type);
  }

  /**
   * Remove a HandlerEntry from every event-type list it appears in.
   * Used when re-syncing a handler's handledEvents after a UI edit.
   */
  unregisterFromAll(handler) {
    for (const [type, entries] of this.map) {
      const idx = entries.indexOf(handler);
      if (idx !== -1) {
        entries.splice(idx, 1);
        if (entries.length === 0) this.map.delete(type);
      }
    }
  }

  /**
   * Top count of n handler entries
   * @return {{}}
   */
  getStats(n) {
     return [...this.map]
      .map(([key, value]) => ({type: key, count: value.length}))
      .sort((a, b) => b.count - a.count)
      .splice(0, n);
  }
}

/** Marks a plain-function handler that only schedules events and never writes state. */
const QUEUE_ONLY = Symbol('queueOnly');

/**
 * Mark a plain-function handler as one that only schedules (the engine's recurring-event
 * closures), so the undo log need not copy records before it runs (design 139 §4.2).
 *
 * @template {Function} F
 * @param {F} fn
 * @returns {F} the same function
 */
export function markQueueOnly(fn) {
  fn[QUEUE_ONLY] = true;
  return fn;
}

/**
 * Whether the undo log must copy in-place records before `entry` runs (design 139 §4.2):
 * a handler class that declares `mutatesInPlace`, or a plain function, which cannot
 * declare, unless it was marked queue-only.
 *
 * @param {HandlerEntry} entry
 * @returns {boolean}
 */
export function handlerMayWriteInPlace(entry) {
  if (entry.constructor === HandlerEntry) return entry.fn?.[QUEUE_ONLY] !== true;
  return entry.constructor.mutatesInPlace === true;
}

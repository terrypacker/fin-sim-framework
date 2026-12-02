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

// ─── Execution message constants ─────────────────────────────────────────────

export const EXECUTION_KINDS = {
  EVENT:   'EVENT',
  HANDLER: 'HANDLER',
  ACTION:  'ACTION',
  REDUCER: 'REDUCER',
};

export const EXECUTION_PHASES = {
  BEGIN: 'BEGIN',
  END:   'END',
};

export const SIMULATION_BUS_MESSAGES = {
  SCENARIO_READY: 'SCENARIO_READY',
  BREAKPOINT_HIT: 'BREAKPOINT_HIT',
  SIM_REWOUND:    'SIM_REWOUND',
};

// ─── Base ─────────────────────────────────────────────────────────────────────

/**
 * Base class for all messages published to the EventBus.
 *
 * type    — primary discriminator   (e.g. 'EXECUTION_BEGIN', 'SERVICE_ACTION')
 * subtype — secondary discriminator (e.g. 'BEGIN'|'END', 'CREATE'|'UPDATE'|'DELETE')
 * kind    — tertiary discriminator  (e.g. 'EVENT'|'HANDLER'|'ACTION'|'REDUCER')
 */
export class BusMessage {
  constructor({ type, subtype = null, kind = null, date }) {
    this.type    = type;
    this.subtype = subtype;
    this.kind    = kind;
    this.date    = date;
  }
}

/**
 * Base for messages that carry simulation context and optional state data.
 *
 * stateDiff     — array of {field, before, after, delta}; attached at EXECUTION_END (REDUCER)
 *                 and EXECUTION_END (EVENT).
 *
 * No message carries a copy of state (design 136 §5.3). A subscriber that wants values
 * reads them from `msg.sim.state` while the message is being published, when live state
 * is exactly the state the message describes, and copies what it keeps.
 */
export class SimulationBusMessage extends BusMessage {
  constructor({ type, subtype = null, kind = null, date, sim, payload, stateDiff = null }) {
    super({ type, subtype, kind, date });
    this.sim           = sim;
    this.payload       = payload;
    this.stateDiff     = stateDiff;
  }
}

// ─── New execution messages (Phase 4 will wire these into simulation.js) ──────

/**
 * Published at the start and end of every execution unit (event / handler / action / reducer).
 *
 * type        — 'EXECUTION_BEGIN' | 'EXECUTION_END'
 * kind        — EXECUTION_KINDS value
 * executionId — hierarchical path id, e.g. 'e1.1:h1.1:a1.1'
 * parentId    — parent segment of executionId, or null for root events
 * nodeId      — config-graph node id (e.g. 'e1', 'h2') — kept separate for perf
 * meta        — arbitrary metadata (reason, flags, etc.)
 * data        — payload-specific data for this execution unit
 * stateDiff   — populated at EXECUTION_END (REDUCER) and EXECUTION_END (EVENT)
 */
export class ExecutionBusMessage extends SimulationBusMessage {
  constructor({ phase, kind, executionId, parentId = null, nodeId, meta = null, data = null,
                date, sim, stateDiff = null }) {
    super({
      type:          `EXECUTION_${phase}`,
      subtype:       phase,
      kind,
      date,
      sim,
      payload:       { phase, kind, executionId, parentId, nodeId, meta, data },
      stateDiff,
    });
    this.executionId = executionId;
    this.parentId    = parentId;
    this.nodeId      = nodeId;
  }
}

// ─── Breakpoint control message ───────────────────────────────────────────────

/**
 * Published when execution pauses at a breakpoint.
 * Not routed through services — UI subscribes directly.
 * Not tracked in the execution graph.
 *
 * nodeId — config-graph node id of the paused node
 * kind   — 'event' | 'handler' | 'action' | 'reducer'
 * stage  — 'event:start' | 'handler:before' | 'action' | 'reducer:before'
 */
export class BreakpointHitMessage extends BusMessage {
  constructor({ date, nodeId, kind, stage }) {
    super({ type: 'BREAKPOINT_HIT', date });
    this.nodeId = nodeId;
    this.kind   = kind;
    this.stage  = stage;
  }
}

/**
 * Published once after the sim steps back (design 139 §5): `undoEvent`, `undoTo` once
 * for the whole rewind, and `rewindToStart` (#818). Nothing is replayed, so no
 * EXECUTION_END follows. A store that accumulates per event keeps only what events still
 * done recorded (and the journal entries below `seq`); a panel that only reads
 * `sim.state` re-renders.
 *
 * date       — the clock after the rewind
 * seq        — the journal's next seq: entries numbered at or above it are gone
 * eventIndex — events still done in the undo log (its length; it restarts at an edit)
 * eventCount — events still done in the RUN: `sim.eventExecutions`, which an undo rolls
 *              back. A store tags each point with `msg.sim.eventExecutions` at the
 *              EXECUTION_END(EVENT) that made it and keeps those ≤ eventCount. Cutting
 *              back by `date` instead keeps the points of undone events that share it.
 * sim        — the sim, whose live state is now the state after event `eventCount`
 */
export class SimRewoundMessage extends BusMessage {
  constructor({ date, seq, eventIndex, eventCount = null, sim = null }) {
    super({ type: 'SIM_REWOUND', date });
    this.seq        = seq;
    this.eventIndex = eventIndex;
    this.eventCount = eventCount;
    this.sim        = sim;
  }
}

/**
 * Whether a point a store tagged with event count `n` (undefined when untagged, e.g. a
 * backfill) at time `t` survives the rewind `msg`: by count when both have one, else by
 * date (points on the date stay).
 * @param {{date: *, eventCount?: number|null}} msg
 */
export function keptByRewind(msg, n, t) {
  if (n !== undefined && n !== null && Number.isFinite(msg.eventCount)) return n <= msg.eventCount;
  return t <= new Date(msg.date).getTime();
}

/**
 * Call `fn` whenever the sim's state moves: after each event (EXECUTION_END of kind
 * EVENT) and after a rewind (SIM_REWOUND). For a panel that only reads `sim.state`.
 * @param {import('./event-bus.js').EventBus} bus the per-run sim bus
 * @param {(msg: BusMessage) => void} fn
 * @returns {() => void} unsubscribe from both
 */
export function onSimStateChange(bus, fn) {
  const a = bus.subscribe(`EXECUTION_${EXECUTION_PHASES.END}`, { kind: EXECUTION_KINDS.EVENT }, fn);
  const b = bus.subscribe(SIMULATION_BUS_MESSAGES.SIM_REWOUND, fn);
  return () => { a(); b(); };
}

// ─── Service messages ─────────────────────────────────────────────────────────

/**
 * Published by service-layer CRUD operations.
 *
 * subtype      — 'CREATE' | 'UPDATE' | 'DELETE'  (authoritative field)
 * actionType   — alias for subtype; kept for backward compat, removed in Phase 8
 * item         — the item after the operation; use instanceof to identify type
 * originalItem — the item before the operation (null for CREATE)
 */
export class ServiceActionEvent extends BusMessage {
  constructor({ subtype, actionType, item, originalItem = null }) {
    const resolvedSubtype = subtype ?? actionType;
    super({ type: 'SERVICE_ACTION', subtype: resolvedSubtype });
    this.subtype      = resolvedSubtype;
    this.actionType   = resolvedSubtype;  // backward compat — removed in Phase 8
    this.item         = item;
    this.originalItem = originalItem;
  }
}

export class ServiceBulkActionEvent extends BusMessage {
  constructor({ actionType, changes }) {
    super({ type: 'SERVICE_BULK_ACTION', subtype: actionType });
    this.actionType = actionType;
    this.changes    = changes;
  }
}

/**
 * Published by base-service when a graph edge is added or removed.
 * Replaces the Graph edgeModificationWatcher pattern (Phase 8).
 *
 * subtype  — 'ADD' | 'REMOVE'
 * edge     — Edge instance (populated on ADD)
 * from     — source node id (populated on REMOVE)
 * to       — target node id (populated on REMOVE)
 * edgeType — EDGE_TYPES value (populated on REMOVE)
 */
export class ServiceEdgeActionEvent extends BusMessage {
  constructor({ subtype, edge = null, from = null, to = null, edgeType = null }) {
    super({ type: 'SERVICE_EDGE_ACTION', subtype });
    this.edge     = edge;
    this.from     = from;
    this.to       = to;
    this.edgeType = edgeType;
  }
}


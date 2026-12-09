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

import { QueryApi } from "../query/query-api.js";
import { createEdgeId } from "./edge.js";
import { EXECUTION_EDGE_TYPES } from '../simulation-framework/execution-graph.js';


export class GraphQueryApi extends QueryApi {

  constructor(graph) {
    super(graph);
    this._kindIndex = new Map();  // kind  → Set<node>
    this._layerIndex = new Map(); // layer → Set<node>
    graph.setIndexObserver(this);
  }

  /**
   * Optimization to filter by kind once for repeated queries
   * @param where
   * @return {*}
   * @private
   */
  /** The graph is QueryApi's data source; one reference, not two. */
  get _graph() {
    return this._dataSource;
  }

  _createDataSource(where) {
    const kind = this._extractKind(where);
    return kind
        ? this.getByKind(kind)
        : this.getAll();
  }

  // =========================================================
  // Public API
  // =========================================================

  getByKind(kind) {
    if(this.rebuildIndexes) this._buildIndexes();
    return Array.from(this._kindIndex.get(kind) || []);
  }

  getByLayer(layer) {
    if(this.rebuildIndexes) this._buildIndexes();
    return Array.from(this._layerIndex.get(layer) || []);
  }

  getOneByKind(kind, field, value) {
    const items = this.getByKind(kind);
    return items.find(n => n[field] === value) || null;
  }

  getOneBy(field, value) {
    if (this.rebuildIndexes) this._buildIndexes();

    // Fast path for indexed fields
    if (field === 'id') {
      return this._idIndex.get(String(value)) || null;
    }

    if (field === 'name') {
      const bucket = this._nameIndex.get(String(value).toLowerCase());
      return bucket ? bucket[0] : null;
    }

    // Fallback scan
    for (const item of this._dataSource.getAll()) {
      if (item[field] === value) return item;
    }

    return null;
  }

  getManyBy(field, value) {
    if (this.rebuildIndexes) this._buildIndexes();

    // Fast path for indexed fields
    if (field === 'id') {
      const item = this._idIndex.get(String(value));
      return item ? [item] : [];
    }

    if (field === 'name') {
      return this._nameIndex.get(String(value).toLowerCase()) || [];
    }

    // Fallback scan
    const results = [];
    for (const item of this._dataSource.getAll()) {
      if (item[field] === value) results.push(item);
    }

    return results;
  }

  getManyByKind(kind, field, value) {
    const items = this.getByKind(kind);
    if (!items || !items.length) return [];

    const results = [];
    for (const item of items) {
      if (item[field] === value) results.push(item);
    }

    return results;
  }

  getOutgoing(nodeId, type = null) {
    return this._graph.getOutgoing(nodeId, type);
  }
  getIncoming(nodeId, type = null) {
    return this._graph.getIncoming(nodeId, type);
  }

  // outgoing → nodes
  getTargets(nodeId, type = null) {
    return this._graph
      .getOutgoing(nodeId, type)
      .map(e => this._graph.getNode(e.to));
  }

  // incoming → node
  getSources(nodeId, type = null) {
    return this._graph
    .getIncoming(nodeId, type)
    .map(e => this._graph.getNode(e.from));
  }

  getRelated(nodeId, {
    edgeType = null,
    direction = 'out',
    where = null   // predicate function, NOT DSL
  }) {
    const nodes =
        direction === 'in'
            ? this.getSources(nodeId, edgeType)
            : this.getTargets(nodeId, edgeType);

    return where ? nodes.filter(where) : nodes;
  }

  existsBy(field, value) {
    if (this.rebuildIndexes) this._buildIndexes();

    // Fast path
    if (field === 'id') {
      return this._idIndex.has(String(value));
    }

    if (field === 'name') {
      return this._nameIndex.has(String(value).toLowerCase());
    }

    // Fallback
    for (const item of this._dataSource.getAll()) {
      if (item[field] === value) return true;
    }

    return false;
  }

  existsEdge(from, to, type) {
    // Use edge ID directly (fastest possible path)
    const edgeId = createEdgeId(from, type, to);
    return this._graph.getEdge(edgeId) != null;
  }

  getEdgesFrom(nodeId, type = null) {
    return this._graph.getEdges({from: nodeId, type: type})
  }

  getEdgesTo(nodeId, type = null) {
    return this._graph.getEdges({to: nodeId, type: type})
  }

  // =========================================================
  // Graph View
  // =========================================================

  getGraphView(layer) {
    const nodes = this.getByLayer(layer);

    const nodeIds = new Set(nodes.map(n => n.id));

    const edges = [];

    for (const node of nodes) {
      const outgoing = this.getOutgoing(node.id);

      for (const edge of outgoing) {
        if (!nodeIds.has(edge.to)) continue;
        edges.push(edge);
      }
    }

    return { nodes, edges };
  }

  // =========================================================
  // Traversals
  // =========================================================

  /**
   * DFS forward from startId along edges of the given type.
   * Returns all reachable nodes (including the start node) in visit order.
   * @param {string} startId
   * @param {string|null} edgeType
   * @returns {object[]}
   */
  traceForward(startId, edgeType = null) {
    const visited = new Set();
    const result  = [];

    const dfs = (id) => {
      if (visited.has(id)) return;
      visited.add(id);

      const node = this._graph.getNode(id);
      if (!node) return;

      result.push(node);

      for (const edge of this._graph.getOutgoing(id, edgeType)) {
        dfs(edge.to);
      }
    };

    dfs(startId);
    return result;
  }

  /**
   * Walk backward from startId following the first incoming edge of the
   * given type at each step. Returns the chain in root-first order.
   * @param {string} startId
   * @param {string|null} edgeType
   * @returns {object[]}
   */
  traceBackward(startId, edgeType = null) {
    const result  = [];
    const visited = new Set();
    let   current = this._graph.getNode(startId);

    while (current && !visited.has(current.id)) {
      visited.add(current.id);
      result.push(current);

      const incoming = this._graph.getIncoming(current.id, edgeType);
      current = incoming.length ? this._graph.getNode(incoming[0].from) : null;
    }

    result.reverse();
    return result;
  }

  // ─── Cross-layer queries ──────────────────────────────────────────────────

  /**
   * Returns the config-layer definition node for a runtime execution instance.
   * Walks the INSTANCE_OF out-edge wired by GraphRecorder.
   * @param {string} nodeId — UUID of an execution-layer node.
   */
  getDefinition(nodeId) {
    const targets = this.getTargets(nodeId, EXECUTION_EDGE_TYPES.INSTANCE_OF);
    return targets[0] ?? null;
  }

  /**
   * Returns all runtime execution nodes that are instances of a config-layer
   * definition node.  Walks INSTANCE_OF in-edges.
   * @param {string} definitionId — id of a config-layer node.
   */
  getInstances(definitionId) {
    return this.getSources(definitionId, EXECUTION_EDGE_TYPES.INSTANCE_OF);
  }

  // ─── Domain-specific traversals ───────────────────────────────────────────

  /**
   * Forward execution chain from an execution node via EXECUTES edges.
   * Returns all descendants in visit order (DFS), including the start node.
   * @param {string} nodeId — UUID of an execution-layer node.
   */
  traceExecution(nodeId) {
    return this.traceForward(nodeId, EXECUTION_EDGE_TYPES.EXECUTES);
  }

  /**
   * Backward causality chain to an execution node. Returns [rootEvent, ..., node],
   * root-first.
   *
   * An action a reducer emitted is recorded as EXECUTED by the enclosing handler, with an
   * EMITS edge from that reducer. The reducer is its cause, so the walk takes EMITS first and
   * EXECUTES otherwise: event → handler → action → reducer → action → reducer, the path the
   * config graph draws (#225). Following EXECUTES alone jumped from the second action back to
   * the handler, a step no config edge joins.
   * @param {string} nodeId — UUID of an execution-layer node.
   */
  traceCausality(nodeId) {
    const result  = [];
    const visited = new Set();
    let   current = this._graph.getNode(nodeId);
    while (current && !visited.has(current.id)) {
      visited.add(current.id);
      result.push(current);
      const parent = this._graph.getIncoming(current.id, EXECUTION_EDGE_TYPES.EMITS)[0]
                  ?? this._graph.getIncoming(current.id, EXECUTION_EDGE_TYPES.EXECUTES)[0];
      current = parent ? this._graph.getNode(parent.from) : null;
    }
    return result.reverse();
  }

  /**
   * The config-node ids along an instance's causal chain, root first: what the config graph
   * highlights for it. An action built by handler code (not from an ActionDefinition) carries no
   * definition id, so it resolves to the config action node of its type (#225). An event the
   * run scheduled for itself (a bond's maturity, the April US filing) carries the id of an event
   * that was never registered, so it has no config node and is left out (#845): the lineage
   * then starts at the handler, the first step the config graph draws.
   * @param {string} instanceId — UUID of an execution-layer node.
   * @returns {string[]}
   */
  configLineage(instanceId) {
    const ids = [];
    for (const n of this.traceCausality(instanceId)) {
      let id = n.definitionId ?? null;
      if (!id && n.kind === 'action') {
        id = this.getByKind('action').find(c => c.layer !== 'execution' && c.type === n.name)?.id ?? null;
      }
      if (id && this._graph.getNode(id)) ids.push(id);
    }
    return ids;
  }

  /**
   * The state changes an execution made, from the reducers under it (#823): each reducer
   * execution node keeps its own diff (the one its journal entry carries), so an event's,
   * handler's or action's changes are those of the reducers it ran, merged per field in run
   * order: the first `before`, the last `after`, the delta recomputed. Changes no reducer made
   * (a handler's in-place write, a derived metric) are not in it.
   * @param {string} instanceId — UUID of an execution-layer node.
   * @returns {Array<{field: string, before: *, after: *, delta: number|null}>}
   */
  reducerChanges(instanceId) {
    const byField = new Map();
    for (const n of this.traceExecution(instanceId)) {
      if (n.kind !== 'reducer') continue;
      for (const d of n.meta?.stateDiff ?? []) {
        const m = byField.get(d.field);
        if (m) m.after = d.after;
        else byField.set(d.field, { field: d.field, before: d.before, after: d.after });
      }
    }
    const out = [];
    for (const m of byField.values()) {
      const delta = typeof m.before === 'number' && typeof m.after === 'number' ? m.after - m.before : null;
      if (delta === 0) continue;
      out.push({ ...m, delta });
    }
    return out;
  }

  /**
   * Config path forward from a definition node via config-layer edges
   * (HANDLED_BY, GENERATES_ACTION, REDUCES_ACTION).  Uses null edge-type
   * filter which, starting from a config node, only reaches other config
   * nodes because execution edges are never outgoing from config nodes.
   * @param {string} definitionId — id of a config-layer node.
   */
  getConfigPath(definitionId) {
    return this.traceForward(definitionId, null);
  }

  /**
   * Compare the static config path of a definition against the actual causal
   * chain of a runtime instance.
   *
   * @param {string} definitionId — config-layer node id (e.g. an event node).
   * @param {string} instanceId   — execution-layer node UUID.
   * @returns {{ missing: string[], extra: string[] }}
   *   missing: config-node ids expected in the chain but absent from execution.
   *   extra:   definition ids that fired but are not in the config path.
   */
  diffExecution(definitionId, instanceId) {
    const configNodes = this.getConfigPath(definitionId);
    const configIds   = new Set(configNodes.map(n => n.id));

    const execChain  = this.traceCausality(instanceId);
    const execDefIds = new Set(
      execChain.map(n => n.definitionId).filter(Boolean)
    );

    return {
      missing: [...configIds].filter(id => !execDefIds.has(id)),
      extra:   [...execDefIds].filter(id => !configIds.has(id)),
    };
  }

  // =========================================================
  // Optimization — incremental index maintenance
  // =========================================================

  _buildIndexes() {
    this._kindIndex.clear();
    this._layerIndex.clear();
    super._buildIndexes(); // calls _buildIndexesFrom → _addToIndexes (overridden below) for each item
  }

  _addToIndexes(item) {
    super._addToIndexes(item);
    if (item.kind != null) {
      const key = String(item.kind);
      if (!this._kindIndex.has(key)) this._kindIndex.set(key, new Set());
      this._kindIndex.get(key).add(item);
    }
    if (item.layer != null) {
      const key = String(item.layer);
      if (!this._layerIndex.has(key)) this._layerIndex.set(key, new Set());
      this._layerIndex.get(key).add(item);
    }
  }

  _removeFromIndexes(item) {
    super._removeFromIndexes(item);
    if (item.kind != null) {
      const key = String(item.kind);
      const set = this._kindIndex.get(key);
      if (set) {
        set.delete(item);
        if (set.size === 0) this._kindIndex.delete(key);
      }
    }
    if (item.layer != null) {
      const key = String(item.layer);
      const set = this._layerIndex.get(key);
      if (set) {
        set.delete(item);
        if (set.size === 0) this._layerIndex.delete(key);
      }
    }
  }

  // _updateIndexes is inherited: the base evicts `prev` then inserts `item`
  // through _removeFromIndexes/_addToIndexes, which this class overrides to
  // cover the kind and layer indexes too.

  _validateIndexes() {
    const rebuiltKind  = new Map();
    const rebuiltLayer = new Map();
    for (const item of this.getAll()) {
      if (item.kind  != null) { const k = String(item.kind);  if (!rebuiltKind.has(k))  rebuiltKind.set(k,  new Set()); rebuiltKind.get(k).add(item);  }
      if (item.layer != null) { const k = String(item.layer); if (!rebuiltLayer.has(k)) rebuiltLayer.set(k, new Set()); rebuiltLayer.get(k).add(item); }
    }
    for (const [key, set] of rebuiltKind)  { const actual = this._kindIndex.get(key);  if (!actual || actual.size !== set.size) console.warn('kindIndex mismatch',  key); }
    for (const [key, set] of rebuiltLayer) { const actual = this._layerIndex.get(key); if (!actual || actual.size !== set.size) console.warn('layerIndex mismatch', key); }
  }

  _extractKind(node) {
    if (!node) return null;

    if (node.op === 'eq' && node.field === 'kind') {
      return node.value;
    }

    if (node.conditions) {
      for (const c of node.conditions) {
        const k = this._extractKind(c);
        if (k) return k;
      }
    }

    if (node.condition) {
      return this._extractKind(node.condition);
    }

    return null;
  }

}

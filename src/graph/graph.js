/*
 * Copyright (c) 2026 Terry Packer.
 *
 * Licensed under the Apache License, Version 2.0 (the "License");
 * you may not use this file except in compliance with the License.
 * You may obtain a copy of the License at
 *
 *     http://www.apache.org/licenses/LICENSE-2.0
 */
export class Graph {
  constructor() {
    this.nodes = new Map();
    this.edges = new Map();
    this.out   = new Map(); // nodeId -> Set<edgeId>
    this.in    = new Map(); // nodeId -> Set<edgeId>
    this._indexObserver = null;
  }

  /**
   * Register an observer that will be notified on node mutations.
   * The observer must implement _addToIndexes(node), _removeFromIndexes(node),
   * and _updateIndexes(node, prev).
   */
  setIndexObserver(observer) {
    this._indexObserver = observer;
  }

  addNode(node) {
    if (!node.id) throw new Error("Node must have id");

    const prev = this.nodes.get(node.id);
    if (!prev) {
      this.out.set(node.id, new Set());
      this.in.set(node.id, new Set());
    }

    this.nodes.set(node.id, node);

    if (prev) this._indexObserver?._updateIndexes(node, prev);
    else      this._indexObserver?._addToIndexes(node);
  }

  getNode(id) {
    return this.nodes.get(id);
  }

  updateNode(id, node) {
    if (id !== node.id) {
      throw new Error("Cannot change node id");
    }
    const prev = this.nodes.get(id);
    this.nodes.set(id, node);
    if (prev) this._indexObserver?._updateIndexes(node, prev);
    else      this._indexObserver?._addToIndexes(node);
  }

  getNodes() {
    return [...this.nodes.values()];
  }

  // The QueryApi data-source contract: GraphQueryApi (via QueryApi) reads every
  // item through dataSource.getAll(), the same method the services expose.
  getAll() {
    return this.getNodes();
  }

  getOutgoing(id, type = null) {
    const edges = this.out.get(id) || [];
    return type ? [...edges].filter(e => e.type === type) : [...edges];
  }

  getIncoming(id, type = null) {
    const edges = this.in.get(id) || [];
    return type ? [...edges].filter(e => e.type === type) : [...edges];
  }

  removeNode(id) {
    const node = this.nodes.get(id);
    if (node) this._indexObserver?._removeFromIndexes(node);

    for (const edge of this.getOutgoing(id)) this.removeEdge(edge.id);
    for (const edge of this.getIncoming(id)) this.removeEdge(edge.id);

    this.nodes.delete(id);
    this.out.delete(id);
    this.in.delete(id);
  }

  byLayer(layer) {
    return this.getNodes().filter(n => n.layer === layer);
  }

  /**
   * Remove every node of `layer` and every edge touching one.
   *
   * When the layer is most of the graph — a run's execution layer is ~170k nodes and
   * ~280k edges on the reference plan, beside a few hundred config nodes (#811) — the
   * maps are rebuilt from what stays, and an index observer that can rebuild lazily
   * (`rebuildIndexes`) is told to, instead of deleting entry by entry.
   */
  clearLayer(layer) {
    let removed = 0;
    for (const node of this.nodes.values()) if (node.layer === layer) removed++;
    if (removed === 0) return;
    if (removed * 2 < this.nodes.size) {
      for (const node of [...this.nodes.values()]) if (node.layer === layer) this.removeNode(node.id);
      return;
    }
    // Most of the graph goes: keep the rest. Edges are tested against the kept nodes,
    // the small map, not against the removed ones.
    const nodes = new Map(), out = new Map(), inn = new Map(), edges = new Map();
    for (const [id, node] of this.nodes) {
      if (node.layer === layer) continue;
      nodes.set(id, node);
      out.set(id, new Set());
      inn.set(id, new Set());
    }
    for (const [edgeId, edge] of this.edges) {
      if (!nodes.has(edge.from) || !nodes.has(edge.to)) continue;
      edges.set(edgeId, edge);
      out.get(edge.from).add(edgeId);
      inn.get(edge.to).add(edgeId);
    }
    const obs = this._indexObserver;
    if (obs && 'rebuildIndexes' in obs) obs.rebuildIndexes = true;
    else if (obs) for (const node of this.nodes.values()) if (node.layer === layer) obs._removeFromIndexes(node);
    this.nodes = nodes;
    this.edges = edges;
    this.out   = out;
    this.in    = inn;
  }

  // ─── Edges ───────────────────────────────────────────────────────────────

  addEdge(edge) {
    if (!edge?.id) throw new Error("Edge must have id");
    if (!this.nodes.has(edge.from) || !this.nodes.has(edge.to)) {
      throw new Error("Edge references missing nodes");
    }

    if (this.edges.has(edge.id)) return this.edges.get(edge.id);

    this.edges.set(edge.id, edge);
    this.out.get(edge.from).add(edge.id);
    this.in.get(edge.to).add(edge.id);

    return edge;
  }

  getEdge(id) {
    return this.edges.get(id) ?? null;
  }

  removeEdge(edgeId) {
    const edge = this.edges.get(edgeId);
    if (!edge) return;

    this.out.get(edge.from)?.delete(edgeId);
    this.in.get(edge.to)?.delete(edgeId);
    this.edges.delete(edgeId);
  }

  // ─── Edge Queries ─────────────────────────────────────────────────────────

  getOutgoing(nodeId, type = null) {
    const ids = this.out.get(nodeId);
    if (!ids) return [];

    const edges = [...ids].map(id => this.edges.get(id));
    return type ? edges.filter(e => e.type === type) : edges;
  }

  getIncoming(nodeId, type = null) {
    const ids = this.in.get(nodeId);
    if (!ids) return [];

    const edges = [...ids].map(id => this.edges.get(id));
    return type ? edges.filter(e => e.type === type) : edges;
  }

  // This is the one your UI will use constantly
  getNeighbors(nodeId, { type = null, direction = 'out' } = {}) {
    const edges =
        direction === 'in'
            ? this.getIncoming(nodeId, type)
            : this.getOutgoing(nodeId, type);

    return edges.map(e =>
        direction === 'in' ? this.getNode(e.from) : this.getNode(e.to)
    );
  }

  // Very useful for debugging + UI overlays
  getEdges({ from = null, to = null, type = null } = {}) {
    let edges = [...this.edges.values()];

    if (from !== null) edges = edges.filter(e => e.from === from);
    if (to !== null)   edges = edges.filter(e => e.to === to);
    if (type !== null) edges = edges.filter(e => e.type === type);

    return edges;
  }

  // Bulk removal
  removeEdges({ from = null, to = null, type = null } = {}) {
    const edges = this.getEdges({ from, to, type });
    for (const e of edges) {
      this.removeEdge(e.id);
    }
  }
}

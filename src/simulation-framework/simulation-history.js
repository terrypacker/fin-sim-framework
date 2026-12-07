/*
 * Copyright (c) 2026 Terry Packer.
 *
 * Licensed under the Apache License, Version 2.0 (the "License");
 * you may not use this file except in compliance with the License.
 * You may obtain a copy of the License at
 *
 *     http://www.apache.org/licenses/LICENSE-2.0
 */

import { cloneState } from './state-utils.js';

/**
 * Manages snapshot, replay, and branching state for a Simulation.
 *
 * Holds the snapshots array and all navigation logic, keeping it separate
 * from the event/action processing in Simulation. Requires a reference to
 * the owning sim in order to read and write currentDate, state, rngState,
 * queue and actionGraph.
 */
export class SimulationHistory {
  constructor(sim) {
    this._sim = sim;
    this.snapshots = [];
    this.snapshotCursor = -1;
    this.enableSnapshots = true;
    this.snapshotInterval = 1;
    this.eventCounter = 0;
  }

  /**
   * Checkpoint the sim. Taken at an event's END (or before the first event), never
   * between two handlers of one event (#809).
   *
   * Beyond the state, the clock, the RNG cursor and the queue, it records what a
   * restored run needs to reproduce a fresh run exactly: `nextEventInstanceId` (ids
   * reach the journal) and the execution counters. The queue copies each event's
   * `data` one level down, as `Simulation.cloneQueue` does, so a later in-place
   * rewrite of a queued event cannot reach into the checkpoint.
   */
  takeSnapshot() {
    const sim = this._sim;
    const snap = {
      date: new Date(sim.currentDate),
      state: cloneState(sim.state),
      rngState: sim.rngState,
      queue: sim.cloneQueue(),
      eventCounter: this.eventCounter,
      nextEventInstanceId: sim.nextEventInstanceId,
      counters: {
        eventExecutions:   sim.eventExecutions,
        handlerExecutions: sim.handlerExecutions,
        actionExecutions:  sim.actionExecutions,
        reducerExecutions: sim.reducerExecutions,
        executionCounts:   new Map(sim._executionCounts),
      },
    };
    this.snapshots.push(snap);
    this.snapshotCursor = this.snapshots.length - 1;
  }

  restoreSnapshot(index) {
    const snap = this.snapshots[index];
    if (!snap) return;
    const sim = this._sim;
    // The undo log's records describe the run it leaves; they do not apply to this one.
    sim._undo?.clear();
    sim.currentDate = new Date(snap.date);
    sim.state = cloneState(snap.state);
    sim.rngState = snap.rngState;
    sim.queue.restoreData(snap.queue.map(e => ({
      ...e, date: new Date(e.date), ...(e.data ? { data: { ...e.data } } : {}),
    })));
    // Snapshots from before #809's fix, or built by hand, may lack these.
    if (snap.eventCounter !== undefined) this.eventCounter = snap.eventCounter;
    if (snap.nextEventInstanceId !== undefined) sim.nextEventInstanceId = snap.nextEventInstanceId;
    if (snap.counters) {
      sim.eventExecutions   = snap.counters.eventExecutions;
      sim.handlerExecutions = snap.counters.handlerExecutions;
      sim.actionExecutions  = snap.counters.actionExecutions;
      sim.reducerExecutions = snap.counters.reducerExecutions;
      sim._executionCounts  = new Map(snap.counters.executionCounts);
      sim._executionStack   = [];
    }
    this.snapshotCursor = index;
  }

  rewindToStart() {
    // The start checkpoint has no execution graph in it: the run's nodes go, or a replay
    // adds a second run's beside them (#811).
    this._sim._clearExecutionGraph();
    // Nor any samples: it is taken before the first event, which is before the first
    // sample at either cadence. Left in place, an interval-cadence replay appends a
    // second copy of the run (#816).
    this._sim._clearSamples();
    if (!this.snapshots[0]) {
      // No valid initial snapshot yet (stepTo has not been called, or was called
      // to a date before the first event).  Reset counters so the next stepTo
      // creates a fresh snap0 before the first event fires.
      this.snapshots.length = 0;
      this.snapshotCursor = -1;
      this.eventCounter = 0;
      return;
    }
    this.restoreSnapshot(0);
    this.eventCounter = 0;
    this.snapshots.length = 1;   // prevent unbounded growth on repeated rewinds
    this.snapshotCursor = 0;
    this._resetExecutionCounters();
  }

  rewind(steps = 1) {
    const target = Math.max(0, this.snapshotCursor - steps);
    this.restoreSnapshot(target);
  }

  rewindToDate(targetDate) {
    const target = this._sim.normalizeDate(targetDate);
    const index = this.findSnapshotIndex(target);
    this.restoreSnapshot(index);
    this._sim.stepTo(target);
  }

  replayTo(targetDate) {
    this._sim.stepTo(targetDate);
  }

  findSnapshotIndex(target) {
    let lo = 0;
    let hi = this.snapshots.length - 1;
    let best = 0;
    while (lo <= hi) {
      const mid = Math.floor((lo + hi) / 2);
      if (this.snapshots[mid].date <= target) {
        best = mid;
        lo = mid + 1;
      } else {
        hi = mid - 1;
      }
    }
    return best;
  }

  /**
   * Reset the action graph and execution counters before a replay.
   * Called by TimeControls.rewindTo() alongside journal and view resets.
   */
  resetForReplay() {
    this._resetExecutionCounters();
  }

  _resetExecutionCounters() {
    this._sim.eventExecutions   = 0;
    this._sim.handlerExecutions = 0;
    this._sim.actionExecutions  = 0;
    this._sim.reducerExecutions = 0;
    this._sim._executionCounts  = new Map();
    this._sim._executionStack   = [];
  }
}

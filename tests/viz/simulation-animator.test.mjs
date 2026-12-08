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
 * SimulationAnimator (#132): playback, breakpoint status and bus wiring. The tests that
 * were here went with #124; the animator reads the page's status row, so these run in jsdom.
 */
import { SimulationAnimator } from '../../src/visualization/simulation/simulation-animator.js';
import { EventBus }           from '../../src/simulation-framework/event-bus.js';

function page() {
  document.body.innerHTML = `
    <input id="timeSlider" type="range" min="0" max="100" value="0">
    <button id="playPause">▶</button>
    <span id="statusDot" class="status-dot stopped"></span>
    <span id="simStatus">STOPPED</span>`;
}

/** A view stub that records every throttle it is given. */
const throttled = () => ({ throttles: [], setRenderThrottle(ms) { this.throttles.push(ms); } });

function makeAnimator({ pauseAt = null } = {}) {
  page();
  const control = { paused: false, breakpointHit: null, pendingExecution: null };
  const sim = {
    control,
    toggled: [], cleared: 0,
    toggleNodeBreakpoint(n) { this.toggled.push(n); },
    clearAllBreakpoints() { this.cleared++; },
  };
  const steps = [];
  const timelineView = throttled();
  const timeControls = {
    timelineView,
    historyCleared: 0,
    clearStepHistory() { this.historyCleared++; },
    stepTo(pct) {
      steps.push(pct);
      if (pauseAt != null && pct >= pauseAt) {
        control.paused = true;
        control.breakpointHit = { node: { name: 'Payroll' }, stage: 'EVENT' };
      }
    },
    wired: null, wireSimBus(b) { this.wired = b; },
  };
  const views = { graphRenderer: throttled(), statePanelView: throttled(), chartView: throttled(), accountsPresenter: throttled() };
  const animator = new SimulationAnimator({ scenario: { sim }, timeControls, ...views });
  return { animator, sim, control, steps, timeControls, timelineView, views };
}

let rafQueue;
beforeEach(() => {
  rafQueue = [];
  global.requestAnimationFrame = (fn) => { rafQueue.push(fn); return rafQueue.length; };
});
const drainFrames = (max = 500) => { for (let i = 0; i < max && rafQueue.length; i++) rafQueue.shift()(); };

describe('SimulationAnimator (#132)', () => {
  test('playing steps 1% per frame to the end, then stops and restores the views', () => {
    const { animator, steps, views, timelineView, timeControls } = makeAnimator();
    animator.startPlaying();
    expect(animator.playing).toBe(true);
    expect(document.getElementById('simStatus').textContent).toBe('RUNNING');
    expect(document.getElementById('playPause').textContent).toBe('⏸');
    expect(timeControls.historyCleared).toBe(1);
    drainFrames();
    expect(steps).toHaveLength(100);
    expect(steps[0]).toBeCloseTo(0.01);
    expect(steps.at(-1)).toBe(1);
    expect(animator.playing).toBe(false);
    expect(document.getElementById('playPause').textContent).toBe('▶');
    expect(document.getElementById('simStatus').textContent).toBe('STOPPED');
    for (const v of [...Object.values(views), timelineView]) expect(v.throttles).toEqual([1000, 0]);
  });

  test('a breakpoint pause stops playback and names the node and stage', () => {
    const { animator, steps } = makeAnimator({ pauseAt: 0.05 });
    animator.startPlaying();
    drainFrames();
    expect(steps).toHaveLength(5);
    expect(animator.playing).toBe(false);
    expect(document.getElementById('statusDot').className).toBe('status-dot breakpoint');
    expect(document.getElementById('simStatus').textContent).toBe('PAUSED @ Payroll [EVENT]');
  });

  test('play after a pause resumes the sim (resuming only when no execution is pending)', () => {
    const a = makeAnimator();
    Object.assign(a.control, { paused: true, breakpointHit: { stage: 'X' } });
    a.animator.startPlaying();
    expect(a.control).toMatchObject({ paused: false, breakpointHit: null, resuming: true });

    const b = makeAnimator();
    Object.assign(b.control, { paused: true, pendingExecution: { id: 1 } });
    b.animator.startPlaying();
    expect(b.control.paused).toBe(false);
    expect(b.control.resuming).toBeUndefined();
  });

  test('stopping while paused keeps the PAUSED status', () => {
    const { animator, control } = makeAnimator();
    animator.showBreakpointPaused(null);
    control.paused = true;
    animator.stopPlaying();
    expect(document.getElementById('simStatus').textContent).toBe('PAUSED');
  });

  test('toggleBreakpoint toggles one node; no node clears them all', () => {
    const { animator, sim } = makeAnimator();
    animator.toggleBreakpoint({ id: 'n1' });
    animator.toggleBreakpoint(null);
    expect(sim.toggled).toEqual([{ id: 'n1' }]);
    expect(sim.cleared).toBe(1);
    expect(() => new SimulationAnimator({ scenario: null }).toggleBreakpoint({})).not.toThrow();
  });

  test('wireSimBus wires the views and shows a BREAKPOINT_HIT published on the bus', () => {
    const { animator, timeControls } = makeAnimator();
    const wired = [];
    animator._graphRenderer.wireSimBus = (b) => wired.push(['graph', b]);
    animator._chartView.wireSimBus = (b) => wired.push(['chart', b]);
    animator._statePanelView.wireSimBus = (b, o) => wired.push(['state', b, o.chartPresenter]);
    const bus = new EventBus();
    animator.wireSimBus(bus);
    expect(wired.map(w => w[0])).toEqual(['graph', 'chart', 'state']);
    expect(wired[2][2]).toBe(animator._chartView);
    expect(timeControls.wired).toBe(bus);
    bus.publish({ type: 'BREAKPOINT_HIT', nodeId: 'n7', stage: 'ACTION' });
    expect(document.getElementById('simStatus').textContent).toBe('PAUSED @ n7 [ACTION]');
    animator.destroy();
    expect(animator._dashCards).toBeNull();
  });
});

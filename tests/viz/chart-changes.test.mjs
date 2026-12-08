/*
 * Copyright (c) 2026 Terry Packer.
 *
 * Licensed under the Apache License, Version 2.0 (the "License");
 * you may not use this file except in compliance with the License.
 * You may obtain a copy of the License at
 *
 *     http://www.apache.org/licenses/LICENSE-2.0
 */

/** Issue #692 — a chart click lists what changed in that sample window. */
const host = () => {
  const outer = document.createElement('div');
  const el = document.createElement('div');
  outer.appendChild(el);
  document.body.appendChild(outer);
  return el;
};

describe('chart: what changed here (#692)', () => {
  test('the clicked window spans the samples under the click, opening after the one before', async () => {
    const { ChartView } = await import('../../src/visualization/chart/chart-view.js');
    const view = new ChartView({ container: host(), simStart: new Date(Date.UTC(2026, 0, 1)), simEnd: new Date(Date.UTC(2041, 0, 1)) });
    const t = (y, m = 0) => Date.UTC(y, m, 1);
    view._seriesMap.set('metrics.netWorth', { colorIdx: 0,
      dataArr: [[t(2030), 1], [t(2030, 1), 2], [t(2030, 2), 9], [t(2030, 3), 9]], spans: [] });
    expect(view.sampleWindowAt(t(2030, 1) - 5, t(2030, 2) + 5))
      .toEqual({ fromMs: t(2030), toMs: t(2030, 2), keys: ['metrics.netWorth'] });
    expect(view.sampleWindowAt(t(2029), t(2029, 6)))
      .toEqual({ fromMs: -Infinity, toMs: t(2030), keys: ['metrics.netWorth'] });
  });

  test('the presenter reads the run journal and the view shows the rows; ✕ closes', async () => {
    const { ChartView } = await import('../../src/visualization/chart/chart-view.js');
    const { ChartPresenter } = await import('../../src/visualization/chart/chart-presenter.js');
    const { ChartController } = await import('../../src/visualization/chart/chart-controller.js');
    const container = host();
    const view = new ChartView({ container, simStart: new Date(Date.UTC(2026, 0, 1)), simEnd: new Date(Date.UTC(2041, 0, 1)) });
    const presenter = new ChartPresenter({ controller: new ChartController(), view });
    presenter._sim = { journal: { journal: [{ date: new Date(Date.UTC(2031, 5, 1)), event: { name: 'Inheritance' },
      action: { name: 'Bequest' }, stateDiff: [{ field: 'usSavingsAccount.balance', before: 0, after: 500000, delta: 500000 }] }] } };
    view.onPointClick({ fromMs: Date.UTC(2031, 0, 1), toMs: Date.UTC(2032, 0, 1), keys: ['metrics.netWorth'] });
    const box = container.parentElement.querySelector('[data-id="chart-changes"]');
    expect(box).toBeTruthy();
    expect(box.textContent).toContain('2031-01-01 → 2032-01-01');
    expect(box.textContent).toContain('+500,000');
    expect(box.textContent).toContain('Inheritance › Bequest');
    box.querySelector('.chart-changes-close').click();
    expect(container.parentElement.querySelector('[data-id="chart-changes"]')).toBeNull();
    presenter._sim = { journal: { journal: [] } };
    view.onPointClick({ fromMs: 0, toMs: 1, keys: [] });
    expect(container.parentElement.textContent).toContain('kept no journal');
  });
});

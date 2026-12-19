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
 * Account editor — a PFIC lot's US adjusted basis at the start of the run (design 150 Q4).
 *
 * A lot whose security is a PFIC under the §1296 election shows two position fields: its US
 * basis rate (cost basis ÷ rate = the US adjusted basis in dollars) and its unreversed
 * inclusions. Any other lot shows neither: a box the engine ignores is a lie.
 */

import { loadHtml, makeMockContainer } from '../../helpers/viz-utils.js';
import { AccountEditor } from '../../../src/visualization/accounts/account-editor.js';
import { scenarioSecurityRegistry } from '../../../src/finance/holdings/security.js';

const REGISTRY = scenarioSecurityRegistry({
  securities: [
    { id: 'VAS', symbol: 'VAS', usTaxVehicle: 'PFIC_MTM' },
    { id: 'BHP', symbol: 'BHP', usTaxVehicle: 'DIRECT' },
  ],
});

function editorFor(securityId) {
  const node = {
    id: 'b1', name: 'AU Broker', type: 'brokerage', country: 'AU',
    currency: { code: 'AUD', symbol: 'A$' },
    holdings: [{ id: 'h1', allocation: 'EQUITY', marketValue: 1000, costBasis: 800, securityId }],
  };
  const editor = new AccountEditor({ container: makeMockContainer(), node, people: [], securities: REGISTRY });
  editor.render();
  editor._expanded.add('h1');
  editor._refreshHoldingsTbody();
  return editor;
}

const cell = (root, f) => root.querySelector(`[data-f="${f}"]`);

describe('holdings editor — PFIC lot fields', () => {
  beforeEach(() => loadHtml('../../index.html'));

  test('a PFIC_MTM lot shows the US basis rate and unreversed inclusions, and saves them', () => {
    const editor = editorFor('VAS');
    const rate = cell(editor._rootEl, 'fxBasisRate');
    const unrev = cell(editor._rootEl, 'usPficUnreversed');
    expect(rate).not.toBeNull();
    expect(unrev).not.toBeNull();
    rate.value = '1.27';
    rate.dispatchEvent(new window.Event('input'));
    unrev.value = '1190';
    unrev.dispatchEvent(new window.Event('input'));
    const saved = editor._readForm(editor._rootEl).holdings[0];
    expect(saved.fxBasisRate).toBe(1.27);
    expect(saved.usPficUnreversed).toBe(1190);
    unrev.value = '';
    unrev.dispatchEvent(new window.Event('input'));
    expect(editor._readForm(editor._rootEl).holdings[0].usPficUnreversed).toBeNull();
  });

  test('a PFIC_MTM lot takes a §1296(l) step-up, blank meaning none (#882)', () => {
    const editor = editorFor('VAS');
    const step = cell(editor._rootEl, 'usPficStepUp');
    expect(step).not.toBeNull();
    step.value = '50';
    step.dispatchEvent(new window.Event('input'));
    expect(editor._readForm(editor._rootEl).holdings[0].usPficStepUp).toBe(50);
    step.value = '';
    step.dispatchEvent(new window.Event('input'));
    expect(editor._readForm(editor._rootEl).holdings[0].usPficStepUp).toBeNull();
  });

  test('a DIRECT share, or a lot with no security, shows neither field', () => {
    for (const id of ['BHP', null]) {
      const root = editorFor(id)._rootEl;
      expect(cell(root, 'fxBasisRate')).toBeNull();
      expect(cell(root, 'usPficUnreversed')).toBeNull();
      expect(cell(root, 'usPficStepUp')).toBeNull();
    }
  });
});

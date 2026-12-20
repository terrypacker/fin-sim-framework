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
 * Account editor — the Forward Ladder group (design 135 §3.3, phase 4).
 *
 * The properties worth pinning:
 *
 *   · a saved ladder round-trips KEY FOR KEY, including the keys the form does not draw
 *     (`rateKey`, `taxExemption`) and without writing a default it did not have;
 *   · unticking the box clears the field (null), and an account that never had one writes
 *     nothing at all;
 *   · a spec the engine would refuse is refused at Save, with the engine's own reason.
 */

import { loadHtml, makeMockContainer } from '../../helpers/viz-utils.js';
import { AccountEditor } from '../../../src/visualization/accounts/account-editor.js';

const ACCOUNTS = [
  { stateKey: 'tipsLadderAccount', name: 'TIPS ladder', type: 'brokerage' },
  { stateKey: 'nomLadderAccount',  name: 'Nominal ladder', type: 'brokerage', forwardLadder: { years: 4, annualReal: 1 } },
  { stateKey: 'usSavingsAccount',  name: 'Savings', type: 'savings' },
];

function render(node) {
  const editor = new AccountEditor({
    container: makeMockContainer(), node, people: [],
    realProperties: [], accounts: ACCOUNTS, primeRates: { US: 0.045, AU: 0.0435 },
  });
  let saved = null;
  editor.onSave = (d) => { saved = d; };
  editor.render();
  return { editor, el: editor._rootEl, save: () => { saved = null; editor._rootEl.querySelector('[data-id="saveBtn"]').click(); return saved; } };
}

const ladderAcct = (forwardLadder, over = {}) => ({
  id: 'a1', stateKey: 'tipsLadderAccount', name: 'TIPS ladder', type: 'brokerage', country: 'US',
  currency: { code: 'USD' }, balance: 0, rebalanceExcluded: true, forwardLadder, ...over,
});

const q   = (el, id) => el.querySelector(`[data-id="${id}"]`);
const set = (el, id, v) => { const n = q(el, id); n.value = v; n.dispatchEvent(new Event('input')); n.dispatchEvent(new Event('change')); };

describe('account editor — forward ladder (design 135)', () => {
  beforeEach(() => loadHtml('../../index.html'));

  test('brokerage only', () => {
    expect(q(render(ladderAcct(null)).el, 'forwardLadderRow').style.display).toBe('');
    expect(q(render(ladderAcct(null, { type: 'savings' })).el, 'forwardLadderRow').style.display).toBe('none');
  });

  test('an account with no ladder saves none', () => {
    const { save } = render(ladderAcct(undefined));
    expect(save().forwardLadder).toBeNull();
  });

  test('a saved ladder round-trips key for key, undrawn keys included', () => {
    const spec = { years: 4, annualReal: 80000, paymentDates: ['01-15', '07-15'], inflationLinked: true,
                   rateKey: 'FIXED_INCOME_US', taxExemption: 'state', coveredBy: ['nomLadderAccount'] };
    const { el, save } = render(ladderAcct(JSON.parse(JSON.stringify(spec))));
    expect(q(el, 'forwardLadderOn').checked).toBe(true);
    expect(q(el, 'forwardLadderPaymentDates').value).toBe('01-15, 07-15');
    expect(save().forwardLadder).toEqual(spec);
  });

  test('a minimal ladder stays minimal — defaults are not written', () => {
    const { save } = render(ladderAcct({ years: 4, annualReal: 80000 }));
    expect(save().forwardLadder).toEqual({ years: 4, annualReal: 80000 });
  });

  test('each drawn field writes its key, and a nominal ladder writes inflationLinked: false', () => {
    const { el, save } = render(ladderAcct(null));
    q(el, 'forwardLadderOn').checked = true;
    q(el, 'forwardLadderOn').dispatchEvent(new Event('change'));
    expect(q(el, 'forwardLadderFields').style.display).toBe('');
    set(el, 'forwardLadderYears', '5');
    set(el, 'forwardLadderAnnualReal', '60000');
    set(el, 'forwardLadderPaymentDates', '04-15 10-15');
    q(el, 'forwardLadderInflationLinked').checked = false;
    set(el, 'forwardLadderPriceIndex', 'AU');
    set(el, 'forwardLadderMinTopUp', '0.1');
    set(el, 'forwardLadderStartDate', '2033-01-01');
    q(el, 'forwardLadderCoveredBy').options[0].selected = true;
    expect(save().forwardLadder).toEqual({
      years: 5, annualReal: 60000, paymentDates: ['04-15', '10-15'], inflationLinked: false,
      priceIndex: 'AU', minTopUp: 0.1, startDate: '2033-01-01', coveredBy: ['nomLadderAccount'] });
  });

  test('Net of Social Security writes its key only when ticked, and reads it back (design 151 §17)', () => {
    const { el, save } = render(ladderAcct({ years: 5, annualReal: 72000, netOfSocialSecurity: true }));
    expect(q(el, 'forwardLadderNetOfSocialSecurity').checked).toBe(true);
    expect(save().forwardLadder.netOfSocialSecurity).toBe(true);
    q(el, 'forwardLadderNetOfSocialSecurity').checked = false;
    expect('netOfSocialSecurity' in save().forwardLadder).toBe(false);
  });

  test('No Rung After writes endDate, and reads it back (design 151 §17)', () => {
    const { el, save } = render(ladderAcct({ years: 5, annualReal: 72000, endDate: '2070-01-01' }));
    expect(q(el, 'forwardLadderEndDate').value).toBe('2070-01-01');
    expect(save().forwardLadder.endDate).toBe('2070-01-01');
    set(el, 'forwardLadderEndDate', '');
    expect('endDate' in save().forwardLadder).toBe(false);
  });

  test('Covered By offers the other brokerages and keeps a key that names none', () => {
    const { el, save } = render(ladderAcct({ years: 4, annualReal: 1, coveredBy: ['goneAccount'] }));
    const opts = [...q(el, 'forwardLadderCoveredBy').options].map(o => [o.value, o.selected]);
    expect(opts).toEqual([['nomLadderAccount', false], ['goneAccount', true]]);
    expect(save().forwardLadder.coveredBy).toEqual(['goneAccount']);
  });

  test('unticking clears the ladder', () => {
    const { el, save } = render(ladderAcct({ years: 4, annualReal: 80000 }));
    q(el, 'forwardLadderOn').checked = false;
    expect(save().forwardLadder).toBeNull();
  });

  test('a spec the engine refuses is refused at Save, with its reason', () => {
    const { el, save } = render(ladderAcct({ years: 4, annualReal: 80000 }));
    set(el, 'forwardLadderPaymentDates', '1-15');
    expect(save()).toBeNull();
    expect(q(el, 'forwardLadderHint').textContent).toMatch(/not MM-DD/);
    set(el, 'forwardLadderPaymentDates', '01-15');
    expect(save().forwardLadder.paymentDates).toEqual(['01-15']);
  });

  test('the hint says what the ladder does, and asks for Hold Only when it is off', () => {
    const { el } = render(ladderAcct({ years: 4, annualReal: 80000 }, { rebalanceExcluded: false }));
    const text = q(el, 'forwardLadderHint').textContent;
    expect(text).toMatch(/01-15 and 07-15 in the 4 years/);
    expect(text).toMatch(/80,000 a year in today's money, grown by US CPI/);
    expect(text).toMatch(/Tick Hold Only/);
    q(el, 'rebalanceExcluded').checked = true;
    q(el, 'rebalanceExcluded').dispatchEvent(new Event('change'));
    expect(q(el, 'forwardLadderHint').textContent).not.toMatch(/Tick Hold Only/);
  });
});

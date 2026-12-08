/*
 * Copyright (c) 2026 Terry Packer.
 *
 * Licensed under the Apache License, Version 2.0 (the "License");
 * you may not use this file except in compliance with the License.
 * You may obtain a copy of the License at
 *
 *     http://www.apache.org/licenses/LICENSE-2.0
 */

/** Issue #332 — money inputs show thousands separators and read back plain numbers. */
import { enhanceMoneyInput, enhanceMoneyInputs, formatMoneyText, parseMoneyText }
  from '../../src/visualization/common/money-input.js';

describe('money input (#332)', () => {
  test('format and parse', () => {
    expect(formatMoneyText('1250000')).toBe('1,250,000');
    expect(formatMoneyText('-1234.5')).toBe('-1,234.5');
    expect(formatMoneyText('1234.567')).toBe('1,234.56');
    expect(formatMoneyText('1234.5', { currency: 'JPY' })).toBe('1,234');
    expect(formatMoneyText('')).toBe('');
    expect(formatMoneyText('-')).toBe('-');
    expect(parseMoneyText('$1,250,000')).toBe('1250000');
    expect(parseMoneyText('A$ 2,000.50')).toBe('2000.50');
  });

  test('shows separators, reads back the number, and keeps a written value exact', () => {
    const input = document.createElement('input');
    input.type = 'number';
    enhanceMoneyInput(input);
    expect(input.type).toBe('text');
    input.value = 1250000;
    expect(input.value).toBe('1250000');
    expect(+input.value).toBe(1250000);
    input.value = 14370.5480915;
    expect(Number(input.value)).toBe(14370.5480915);       // not rounded by the display
    // The user types: the display regroups and the read follows what was typed.
    HTMLInputElement.prototype.__lookupSetter__('value').call(input, '98765.4');
    input.dispatchEvent(new Event('input'));
    expect(input.value).toBe('98765.4');
    expect(Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').get.call(input)).toBe('98,765.4');
  });

  test('enhanceMoneyInputs upgrades only [data-money] inputs, once', () => {
    const root = document.createElement('div');
    root.innerHTML = '<input type="number" data-money data-id="balance" value="5000"/><input type="number" data-id="rate" value="0.05"/>';
    enhanceMoneyInputs(root);
    enhanceMoneyInputs(root);
    const [bal, rate] = root.querySelectorAll('input');
    expect(bal.type).toBe('text');
    expect(bal.value).toBe('5000');
    expect(rate.type).toBe('number');
  });
});

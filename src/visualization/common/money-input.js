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
 * Money inputs with thousands separators (issue #332).
 *
 * A money field shows `1,250,000` but reads back as `1250000`. The input's own `value`
 * property is overridden on the element: the getter strips the separators, the setter
 * formats. So every editor that already reads `el.value` (with `+`, `parseFloat` or
 * `toNumber`) and writes `el.value = n` keeps working without a change. The input becomes
 * `type="text"` with a decimal keypad, because a `type="number"` input cannot hold a comma.
 *
 * Decimals follow the currency: two at most for USD/AUD; none for a zero-decimal currency.
 * Mark a template input with `data-money` (optionally `data-currency="AUD"`), and
 * `enhanceMoneyInputs(root)` upgrades it. `BaseComponent._getTemplate` calls that for
 * every editor it clones.
 */

// Absent outside a DOM (a node script importing an editor module); enhancing then no-ops.
const NATIVE = typeof HTMLInputElement === 'undefined'
  ? null : Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value');

/** Separators and a leading currency symbol removed; '' stays ''. */
export function parseMoneyText(text) {
  return String(text ?? '').replace(/[,\s]/g, '').replace(/^[A-Z]{0,3}\$/, '');
}

/** Grouped for display; non-numeric text (mid-edit "-" or ".") is left as typed. */
export function formatMoneyText(raw, { currency = 'USD' } = {}) {
  const s = parseMoneyText(raw);
  if (s === '' || !/^-?\d*\.?\d*$/.test(s) || s === '-' || s === '.') return s;
  const neg = s.startsWith('-');
  const [int, frac] = (neg ? s.slice(1) : s).split('.');
  const maxFrac = fractionDigits(currency);
  const grouped = (int === '' ? '0' : int).replace(/^0+(?=\d)/, '').replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  const tail = frac === undefined || maxFrac === 0 ? '' : '.' + frac.slice(0, maxFrac);
  return (neg ? '-' : '') + grouped + tail;
}

function fractionDigits(currency) {
  try {
    return new Intl.NumberFormat('en-US', { style: 'currency', currency }).resolvedOptions().maximumFractionDigits;
  } catch { return 2; }
}

/**
 * Upgrade one input in place. Idempotent.
 * @param {HTMLInputElement} input
 * @param {{currency?: string}} [opts]
 * @returns {HTMLInputElement}
 */
export function enhanceMoneyInput(input, { currency } = {}) {
  if (!NATIVE || !input || input.dataset.moneyEnhanced === '1') return input;
  const ccy = currency ?? input.dataset.currency ?? 'USD';
  const initial = NATIVE.get.call(input);
  input.type = 'text';
  input.inputMode = 'decimal';
  input.autocomplete = 'off';
  input.classList.add('money-input');
  input.dataset.moneyEnhanced = '1';
  // The display is rounded to the currency's cents, but a value the code wrote is read back
  // EXACTLY until the user edits the field, so opening and saving an editor never rounds a
  // stored balance (14370.5480915 shows 14,370.54 and saves 14370.5480915).
  let exact = null, shownForExact = null;
  Object.defineProperty(input, 'value', {
    configurable: true,
    get() {
      const shown = NATIVE.get.call(this);
      return shown === shownForExact ? exact : parseMoneyText(shown);
    },
    set(v) {
      exact = v == null ? '' : String(v);
      shownForExact = formatMoneyText(exact, { currency: ccy });
      NATIVE.set.call(this, shownForExact);
    },
  });
  input.value = initial;

  // Re-group as the user types, keeping the caret after the same number of digits.
  input.addEventListener('input', () => {
    const shown = NATIVE.get.call(input);
    const caret = input.selectionStart ?? shown.length;
    const digitsBefore = shown.slice(0, caret).replace(/[^\d.-]/g, '').length;
    const next = formatMoneyText(shown, { currency: ccy });
    if (next === shown) return;
    NATIVE.set.call(input, next);
    let pos = 0, seen = 0;
    while (pos < next.length && seen < digitsBefore) { if (/[\d.-]/.test(next[pos])) seen++; pos++; }
    try { input.setSelectionRange(pos, pos); } catch { /* not focusable in a detached tree */ }
  }, true);
  return input;
}

/** Upgrade every `[data-money]` input under `root`. */
export function enhanceMoneyInputs(root) {
  for (const el of root?.querySelectorAll?.('input[data-money]') ?? []) enhanceMoneyInput(el);
  return root;
}

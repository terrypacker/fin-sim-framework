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
 * to-base-currency.js — the one *valuation* FX convention (design 82 §5.1a).
 *
 * Distinct from `fx-conversion.js`, which owns *transfer* math: moving money across
 * a border costs a fee and is a transaction (design 44). This is the cheaper,
 * different question of what a foreign-denominated holding is WORTH in the base
 * currency at an instant — no fee, no transaction, just a rate.
 *
 * The convention, which every caller must share:
 *
 *     pair id = `${base}_${quote}`   — e.g. USD_AUD = AUD per 1 USD
 *     value   = amount / rate        — so AUD 1.55 at USD_AUD 1.55 is USD 1.00
 *
 * ─── why this is a module and not a private helper ───────────────────────────
 *
 * `computeNetWorth` and `buildAllocationCube` are held together by an invariant —
 * Σ cube rows === computeNetWorth (design 82 §3) — and an allocation report's every
 * share depends on it, because a denominator that misvalues an asset misstates every
 * slice, not just that one. When each side carried its own copy of these six lines,
 * that invariant was guarded by a COMMENT asking the next editor to change both. A
 * divergence would not have thrown: both sides would still be internally consistent
 * and the shares would simply be wrong.
 *
 * ─── every valuation site now routes through here ────────────────────────────
 *
 * Phase 1b wired only `computeNetWorth` + `buildAllocationCube` and left four
 * copies standing, deliberately, because each was a golden-locked metric. They
 * were converged afterwards (design 82 §5.3): `net-liquidity.js`, `after-tax.js`,
 * `guardrail-portfolio-value.js` and the MC runner's `computeHouseValueUsd`.
 *
 * That was not cosmetic. **One of the five copies had already drifted** —
 * `computeGuardrailPortfolioValue` compared `val.currency` against a bare code,
 * but a runtime account carries a `{code, symbol}` descriptor, so the comparison
 * never matched, the pair id came out `USD_[object Object]`, and the
 * missing-rate fallback silently valued every FOREIGN drawdown account at face.
 * The failure mode is exactly the one this module exists to prevent: nothing
 * threw, each copy stayed internally consistent, and only the numbers were wrong.
 * Adding a copy of these six lines is therefore a bug waiting for a currency —
 * import this instead.
 */

/**
 * Value `amount` of `currency` in `baseCurrency`, using the state's effective rates.
 *
 * The direct pair `${base}_${currency}` is read first, then the inverse
 * `${currency}_${base}` (multiplied, not divided). Only when neither exists does it
 * fall back to 1:1 rather than throwing: these are display and
 * valuation paths, where a scenario mid-edit can legitimately hold a currency no
 * rate has been seeded for yet, and refusing to value it would take down the whole
 * readout over one account.
 *
 * @param {number} amount
 * @param {string} currency        - the amount's own currency code
 * @param {string} baseCurrency    - currency to express the result in
 * @param {object} state           - carries `effectiveExchangeRates`
 * @returns {number}
 */
export function toBaseCurrency(amount, currency, baseCurrency, state) {
  if (!Number.isFinite(amount)) return 0;
  if (!currency || currency === baseCurrency) return amount;
  const rates = state?.effectiveExchangeRates;
  const rate = rates?.[`${baseCurrency}_${currency}`];
  if (rate) return amount / rate;
  // The model writes only USD_AUD, so an AUD base finds no AUD_USD pair. Read the
  // inverse pair rather than fall to par: AUD base, USD 1 at USD_AUD 1.5 is A$1.50
  // (#877 — a guardrail on an AUD base counted every USD account at a third off).
  const inverse = rates?.[`${currency}_${baseCurrency}`];
  return inverse ? amount * inverse : amount;
}

/**
 * The currency code of a state entry. Accounts carry `currency` as a `{code}`
 * object; other entries carry a bare string. Both shapes are live in saved
 * scenarios, so every valuation site needs this normalization — and got it wrong
 * often enough to be worth centralizing next to the conversion it feeds.
 *
 * @param {object} entry
 * @param {string} [fallback]
 * @returns {string|undefined}
 */
export function currencyOf(entry, fallback) {
  return entry?.currency?.code ?? entry?.currency ?? fallback;
}

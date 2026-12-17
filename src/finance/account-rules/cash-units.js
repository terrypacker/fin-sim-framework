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
 * cash-units.js — design 148 (#865) and #869: how much foreign currency an account holds.
 *
 * Both currency ledgers measure CASH, never what cash bought: the §988 ledger
 * (`currency-lot-observer.js`, a US person's non-USD cash) and the Div 775 ledger
 * (`au/au-forex-observer.js`, an AU resident's non-AUD cash). A deposit's cash is its
 * balance. An investment account's cash is its CASH sleeves; its equity and bonds carry
 * their own currency movement per lot (designs 87 G9 and 142), so they are not units of
 * either ledger, and their price moves are not withdrawals.
 */

/**
 * Per holdings array: the sum of its CASH sleeves' market value, or null when every sleeve
 * is CASH (the balance is the cash then). Keyed by the array itself: holdings are never
 * edited in place (a reducer that changes one writes a new array, which the undo log relies
 * on, design 139 §4.2), so the same array always has the same sleeves.
 */
const sleeveCash = new WeakMap();

/**
 * The CASH sleeves of `holdings`, or null when it holds nothing else.
 * @param {object[]} holdings
 * @returns {number|null}
 */
export function cashOfMixed(holdings) {
  let v = sleeveCash.get(holdings);
  if (v !== undefined) return v;
  let cash = 0;
  let mixed = false;
  for (const h of holdings) {
    if (h?.allocation === 'CASH') cash += h.marketValue ?? 0;
    else if (h) mixed = true;
  }
  v = mixed ? cash : null;
  sleeveCash.set(holdings, v);
  return v;
}

/**
 * Units of currency the account holds: its balance when it holds only cash, else its CASH
 * sleeves.
 * @param {object} account
 * @returns {number}
 */
export function cashUnitsOf(account) {
  const holdings = account?.holdings;
  if (Array.isArray(holdings) && holdings.length > 0) {
    const cash = cashOfMixed(holdings);
    if (cash !== null) return cash;
  }
  return account?.balance ?? 0;
}

/**
 * Does the account hold any cash a ledger could watch: no sleeves (a plain deposit), or at
 * least one CASH sleeve? An account holding only equity or bonds has no units to move, and
 * watching it would cost a read before and after every reducer of the run for nothing.
 * @param {object} account
 * @returns {boolean}
 */
export function holdsCash(account) {
  const h = account?.holdings;
  if (!Array.isArray(h) || h.length === 0) return true;
  for (const x of h) if (x?.allocation === 'CASH') return true;
  return false;
}

/**
 * Can this account hold anything but cash, so that its cash must be read from its sleeves?
 * A brokerage can (it buys and sells), and so can any account found holding a non-CASH
 * sleeve. A plain deposit cannot, and its balance is its cash. The observers decide this at
 * each re-list (monthly) and read a plain deposit's balance alone on every bracket in
 * between, which is the cost the ledger paid before sleeves were measured.
 * @param {object} account
 * @returns {boolean}
 */
export function hasSleeves(account) {
  if (account?.type === 'brokerage') return true;
  const h = account?.holdings;
  return Array.isArray(h) && h.length > 0 && cashOfMixed(h) !== null;
}

/** The first instant of the UTC month after `t`: when a ledger next re-lists its pools. */
export const nextMonthMs = (t) => { const d = new Date(t); return Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1); };

/** Actions that move value between sleeves, or reprice one, with no currency moving. */
export const RESCALE_ACTION_TYPES = new Set(['HOLDING_REVALUE', 'HOLDING_RETITLE']);

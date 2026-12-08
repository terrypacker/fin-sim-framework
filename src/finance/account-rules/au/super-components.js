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
 * super-components.js — the tax-free / taxable split of a super interest (ITAA 1997
 * Subdiv 307-C, design 95 §15.1, #690).
 *
 * One field carries it: `taxFreeComponent` on the super account, in the account's currency.
 * It is the contributions segment (s307-220: post-June-2007 contributions the fund was not
 * assessed on, i.e. non-concessional and downsizer contributions) plus the crystallised
 * segment (s307-225, pre-July-2007 money), which the author enters as the opening figure.
 * The taxable component is the rest of the value (s307-215).
 *
 * It sits BESIDE the design 53 ledger, not inside it. `contributionBasis` is the
 * cross-wrapper "already taxed" basis and is drawn first by `reduceLedgerForWithdrawal`;
 * the component split is a different question with a different rule (s307-125:
 * proportional, not electable), so it is a separate tag that never enters the
 * `balance === contributionBasis + earningsBasis` invariant.
 *
 * The rules, from the Act on disk (docs/au-tax/ITAA-1997/C2026C00324VOL06.txt):
 *   - s307-210(1): the tax-free component is "so much of the value of the interest as
 *     consists of" the two segments, so it is capped at the value. A fall in value below
 *     the segment leaves no taxable component; the segment itself is not reduced by it.
 *   - s307-125(2): a benefit carries each component in the proportion the interest does.
 *     s307-125(3)(b): for a lump sum, the proportion just before payment.
 *   - s307-210(2): the segment then falls by the benefit's tax-free component.
 *   - s307-125(3)(a): for an income-stream benefit, the proportion fixed when the stream
 *     COMMENCED. The model already treats a super account as paying a retirement-phase
 *     income stream from its draw start (design 119 §6.1, `superEarningsTaxRate`), so from
 *     then the proportion is held: fund earnings grow the tax-free component pro rata
 *     ({@link growSuperTaxFree}). Before it, earnings are all taxable component.
 *
 * Simplification (labelled): a contribution made after commencement goes into the same
 * account rather than a separate accumulation interest. It is blended in as though the
 * pension were commuted and restarted with it, a common real-world step; a concessional
 * contribution dilutes the proportion, a non-concessional one raises it.
 *
 * Absent field ⇒ the account has no tax-free component, and nothing here writes one: a
 * plan with no non-concessional money stays byte-identical.
 */

/** True when the account carries a component split at all. */
export function hasSuperTaxFree(account) {
  return Number.isFinite(account?.taxFreeComponent);
}

/**
 * The tax-free component of the interest at `value` (s307-210(1)): the segment, capped at
 * the value. 0 when the account carries no split.
 * @param {object} account
 * @param {number} [value=account.balance]
 * @returns {number}
 */
export function superTaxFreeOf(account, value = account?.balance ?? 0) {
  if (!hasSuperTaxFree(account) || !(value > 0)) return 0;
  return Math.min(Math.max(0, account.taxFreeComponent), value);
}

/**
 * The taxable component of the interest at `value` (s307-215): value less tax-free.
 * @param {object} account
 * @param {number} [value=account.balance]
 * @returns {number}
 */
export function superTaxableOf(account, value = account?.balance ?? 0) {
  return Math.max(0, (value ?? 0) - superTaxFreeOf(account, value));
}

/**
 * Pay a benefit of `draw` out of an interest worth `valueBefore` (s307-125(2),
 * s307-210(2)): the benefit's tax-free part is in the interest's proportion, and the
 * segment falls by it. Mutates `account.taxFreeComponent` in place; a no-op on an account
 * with no split.
 * @param {object} account
 * @param {number} draw
 * @param {number} valueBefore
 * @returns {number} the benefit's tax-free component
 */
export function drawSuperTaxFree(account, draw, valueBefore) {
  if (!hasSuperTaxFree(account) || !(draw > 0) || !(valueBefore > 0)) return 0;
  const fromTaxFree = superTaxFreeOf(account, valueBefore) * Math.min(1, draw / valueBefore);
  account.taxFreeComponent = Math.max(0, account.taxFreeComponent - fromTaxFree);
  return fromTaxFree;
}

/**
 * The fields to spread onto a super account after a contribution the fund is not assessed
 * on (s307-220(1)(b): non-concessional, downsizer): its new tax-free component. Empty when
 * there is nothing to record, so no account sprouts the field without cause.
 * @param {object} account  the account before the contribution
 * @param {number} amount
 * @returns {{taxFreeComponent?: number}}
 */
export function taxFreeContributionFields(account, amount) {
  if (!(amount > 0)) return {};
  return { taxFreeComponent: (hasSuperTaxFree(account) ? Math.max(0, account.taxFreeComponent) : 0) + amount };
}

/**
 * The tax-free component after fund earnings in PENSION phase (s307-125(3)(a)): the
 * proportion fixed at commencement holds, so earnings and losses move the tax-free part
 * with the value. In accumulation the segment is a fixed amount and earnings are all
 * taxable component, so the caller does not call this.
 * @param {object} account
 * @param {number} valueBefore
 * @param {number} valueAfter
 * @returns {number}
 */
export function growSuperTaxFree(account, valueBefore, valueAfter) {
  if (!(valueBefore > 0)) return account.taxFreeComponent;
  return superTaxFreeOf(account, valueBefore) * Math.max(0, valueAfter) / valueBefore;
}

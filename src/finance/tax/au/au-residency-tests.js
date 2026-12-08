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
 * The AU CGT residency tests for one asset and one disposal (design 143 phase 5, #779),
 * read from the owner's residency spells over the asset's holding period.
 *
 * - **s115-105(2)(d)–(e).** The owner was a foreign resident on some day after 8 May 2012
 *   in the discount testing period, from the AU acquisition to the event. The discount is
 *   then the s115-115 percentage, and the 1 July 2027 deemed sale does not happen
 *   (s112-155(1)(d) assumes a discount gain from the realisation event and asks whether
 *   s115-105 would apply to it).
 * - **s114-25(2).** Indexation (s110-36(1A)) needs no foreign day from the later of
 *   1 July 2027 and the acquisition, to the event.
 * - **s115-115(2)–(3).** Resident days over twice the days in the testing period. Days
 *   before 9 May 2012 count as resident: (3)'s formula takes away only the apportionable
 *   days after 8 May 2012.
 *
 * Moves are household-wide (design 143 Q13), so one person's spells answer for every owner.
 * The AU acquisition is the s855-45 deemed one where the move stamped it, else the
 * purchase. The 1 July 2027 reacquisition is disregarded for the discount (s112-160(5)).
 *
 * Leaf module: the FIFO reads it, and it sits beneath nearly everything.
 */

import { AU_DEEMED_SALE_MS, AU_PRE2027_KEY } from './au-cgt-2027-constants.js';

/** s115-105(2)(d)–(e): only foreign residence AFTER 8 May 2012 counts. */
export const S115_105_EPOCH_MS = Date.UTC(2012, 4, 9);

const DAY_MS = 24 * 60 * 60 * 1000;

const _ms = (v) => {
  if (v == null) return null;
  if (typeof v === 'number') return Number.isFinite(v) ? v : null;
  const t = v instanceof Date ? v.getTime() : Date.parse(v);
  return Number.isNaN(t) ? null : t;
};

/**
 * A person's residency as spells, `[{ fromMs, country }]`, oldest first; the first starts
 * at `null` (before the run). `residencyHistory` when the person has moved. Without one,
 * `residencySinceMs` gives two spells: somewhere else, then the current residency. That is
 * the single interval design 132 read, so a person with no history gets its answers.
 */
export function residencySpells(person) {
  const h = person?.residencyHistory;
  if (Array.isArray(h) && h.length > 0) return h;
  const now = person?.residency ?? null;
  const since = _ms(person?.residencySinceMs);
  if (since == null) return [{ fromMs: null, country: now }];
  return [{ fromMs: null, country: null }, { fromMs: since, country: now }];
}

/** Whether the spells hold any time not spent as an AU resident. */
export function hasForeignSpell(spells) {
  return Array.isArray(spells) && spells.some(s => s?.country !== 'AU');
}

/** Milliseconds of `[fromMs, toMs)` not spent as an AU resident. */
export function foreignMsIn(spells, fromMs, toMs) {
  if (!Array.isArray(spells) || !(toMs > fromMs)) return 0;
  let total = 0;
  for (let i = 0; i < spells.length; i++) {
    if (spells[i]?.country === 'AU') continue;
    const s = Math.max(spells[i].fromMs ?? -Infinity, fromMs);
    const e = Math.min(spells[i + 1]?.fromMs ?? Infinity, toMs);
    if (e > s) total += e - s;
  }
  return total;
}

/**
 * The s115-115 percentage as a fraction (0–0.5). An unknown acquisition is taken as
 * 9 May 2012: only days after it can reduce the percentage, so this is the most the
 * owner could be denied.
 */
export function s115_115Fraction(spells, acqMs, eventMs) {
  const start = acqMs ?? S115_105_EPOCH_MS;
  const testing = eventMs - start;
  if (!(testing > 0)) return 0;
  const foreign = foreignMsIn(spells, Math.max(start, S115_105_EPOCH_MS), eventMs);
  return 0.5 * Math.max(0, testing - foreign) / testing;
}

/**
 * The tests for one asset at one event. Null when s115-105 does not apply, the common
 * case: the disposal is then measured exactly as before. Otherwise:
 * - `caseA` — a foreign day on or after the later of 1 July 2027 and the acquisition.
 *   s114-25 denies indexation, so s115-20 is met and the gain is a discount gain at
 *   `fraction` (s115-100(c)). Without it (Case B, design 132 §7.1) the discount is 0%
 *   after 2027 and the pre-2027 cost is not indexed either (s960-275(1B)).
 * - `fraction` — the s115-115 percentage.
 *
 * @param {Array<{fromMs:?number,country:?string}>|null} spells
 * @param {?number} acqMs    the AU acquisition
 * @param {number}  eventMs  the CGT event
 * @returns {{ caseA: boolean, fraction: number }|null}
 */
export function auResidencyTest(spells, acqMs, eventMs) {
  if (!hasForeignSpell(spells) || eventMs == null) return null;
  // The event's own day is in the testing period.
  const end = eventMs + DAY_MS;
  if (!(foreignMsIn(spells, Math.max(acqMs ?? S115_105_EPOCH_MS, S115_105_EPOCH_MS), end) > 0)) return null;
  return {
    caseA: foreignMsIn(spells, Math.max(acqMs ?? AU_DEEMED_SALE_MS, AU_DEEMED_SALE_MS), end) > 0,
    fraction: s115_115Fraction(spells, acqMs, eventMs),
  };
}

/**
 * The spells the residency tests read for a household disposal, or null when they cannot
 * change anything: the primary person is not an AU resident (Australia books nothing),
 * or has never lived anywhere else. Moves are household-wide, so the primary answers for
 * every owner. Null keeps every plan without a foreign spell on the unchanged path.
 */
export function auSpellsForDisposal(state) {
  const people = state?.people;
  if (people == null) return null;
  const key = Object.keys(people)[0];
  const person = key != null ? people[key] : null;
  if (person?.residency !== 'AU') return null;
  const spells = residencySpells(person);
  return hasForeignSpell(spells) ? spells : null;
}

/**
 * The asset as s112-155(1)(d) leaves it when s115-105 applies: the 1 July 2027 deemed sale
 * did not happen, so its AU base is the pre-2027 one and there is no deferred gain. The
 * stamp re-expressed that base at the asset's 30 June 2027 rate, so its AUD rate still
 * translates it (design 142, #790). An asset never stamped is returned unchanged.
 */
export function withoutDeemedSale(a) {
  const pre = a?.costBaseByCountry?.[AU_PRE2027_KEY];
  if (pre == null) return a;
  const { [AU_PRE2027_KEY]: _undone, ...rest } = a.costBaseByCountry;
  return { ...a, costBaseByCountry: { ...rest, AU: pre } };
}

/**
 * A scalar asset (a collectible, a company stake) at a disposal: how it is measured when
 * s115-105 applies, or null when nothing changes. After 2027 `asset` has its deemed sale
 * undone and `indexable` is false (s114-25 in Case A; s960-275(1B) in Case B). The
 * acquisition is the s855-45 deemed one, else the asset's own date.
 *
 * @returns {{ asset: object, indexable: boolean, caseA: boolean, fraction: number,
 *   acqMs: ?number }|null}
 */
export function auScalarReform(state, a, eventMs) {
  const spells = auSpellsForDisposal(state);
  if (spells == null || eventMs == null) return null;
  const acqMs = _ms(a?.acquisitionDateByCountry?.AU) ?? _ms(a?.acquisitionDate) ?? _ms(a?.purchaseDate);
  const test = auResidencyTest(spells, acqMs, eventMs);
  if (test == null || eventMs < AU_DEEMED_SALE_MS) return null;
  return { asset: withoutDeemedSale(a), indexable: false, caseA: test.caseA, fraction: test.fraction, acqMs };
}

/**
 * The Case A action fields for a scalar's AU gain (`auGain`, ≥ 0, in its currency): the
 * gain is a discount gain at the s115-115 percentage when held 12 months from the original
 * acquisition (s115-25, s112-160(5)). Empty otherwise.
 */
export function scalarPost2027DiscountFields(reform, auGain, eventMs) {
  if (!reform?.caseA || !(auGain > 0)) return {};
  if (reform.acqMs != null && eventMs - reform.acqMs < 365 * DAY_MS) return {};
  return { auPost2027DiscountBase: +auGain.toFixed(2),
           auPost2027DiscountAllowance: +(auGain * reform.fraction).toFixed(2) };
}

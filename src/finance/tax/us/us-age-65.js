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
 * #863 — who on the US return is 65 for the year: the count behind the §63(f)(1) additional
 * standard deduction, the §151(d)(5)(C) senior deduction, and Nebraska's line 2a boxes.
 *
 * Both sections ask whether a person "has attained age 65 before the close of the taxable year".
 * A person is considered to reach 65 on the day before their 65th birthday (Pub. 501; Form 1040
 * instructions, Schedule 1-A Part V: "born before January 2, 1961" for 2025). A person who died
 * in the year counts only if they had reached 65 by the day they died: the same instructions'
 * example of a spouse born 14 February 1960 who qualifies on dying on 13 February 2025 and does
 * not on dying a day earlier.
 *
 * On the return: the living persons and those who died in the year, less the persons whose
 * income stays off it (`usOffReturnPersons`, design 146: a nonresident-alien spouse without the
 * §6013(g) election). The household's dependents are not in `state.people`.
 *
 * Not modelled: blindness (§63(f)(2)), which has no person field; the §151(d)(5)(C)(iv) SSN
 * test, taken as met; and on a separate return the §63(f)(1)(B) amount for a spouse with no
 * gross income, which the off-return spouse does not get here.
 */

const DAY_MS = 86_400_000;

/** Epoch ms of a stored date (a Date, epoch ms or an ISO string), or null. */
function toMs(date) {
  if (date == null) return null;
  const ms = date instanceof Date ? date.getTime() : typeof date === 'number' ? date : Date.parse(date);
  return Number.isFinite(ms) ? ms : null;
}

/** Has a person born on `birthDate` reached 65 by the UTC day of `asOfMs`? */
export function reached65By(birthDate, asOfMs) {
  const bornMs = toMs(birthDate);
  if (bornMs == null || asOfMs == null) return false;
  const b = new Date(bornMs);
  // The day before the 65th birthday. A 29 February birthday falls on 1 March in a common
  // year, so its eve is 28 February, as the IRS reads it.
  const eve = Date.UTC(b.getUTCFullYear() + 65, b.getUTCMonth(), b.getUTCDate()) - DAY_MS;
  return eve <= Math.floor(asOfMs / DAY_MS) * DAY_MS;
}

/**
 * The number of persons on the year's US return who are 65 for `taxYear`. Pure.
 * @param {object} state  needs `people`, `deceased` (with `birthDate`), `usOffReturnPersons`
 * @param {?number} taxYear  null (no US period): 0
 * @returns {number}
 */
export function usAge65Count(state, taxYear) {
  if (taxYear == null) return 0;
  const off = state?.usOffReturnPersons;
  const yearEnd = Date.UTC(taxYear, 11, 31);
  let n = 0;
  for (const [key, p] of Object.entries(state?.people ?? {})) {
    if (off?.includes(key)) continue;
    if (reached65By(p?.birthDate, yearEnd)) n++;
  }
  for (const [key, d] of Object.entries(state?.deceased ?? {})) {
    if (off?.includes(key)) continue;
    const diedMs = toMs(d?.date);
    if (diedMs == null || new Date(diedMs).getUTCFullYear() !== taxYear) continue;
    if (reached65By(d?.birthDate, diedMs)) n++;
  }
  return n;
}

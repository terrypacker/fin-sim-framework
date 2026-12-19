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
 * The calendar year a market tick's draw drives (issue #888).
 *
 * The equity, property, inflation and yield-curve ticks fire on 31 Dec, and each of those
 * draws the year AHEAD: it is folded on at the next period advance. The same series also
 * fires once on the run's start day, and that draw is for the year the run starts in, so
 * the first year is random rather than the anchor on every path. A run that starts on
 * 31 Dec is the one case where the start-day firing is itself a year-end tick.
 *
 * Every year-keyed thing a tick touches (its RNG substream, the month-shape streams, the
 * market-shock stamp the FX and yield ticks read) is keyed by this year, so the start-day
 * draw and the 31 Dec draw of the same calendar year never share a stream.
 *
 * @param {Date|null|undefined} date - the tick's date (`sim.currentDate`)
 * @returns {number}
 */
export function drawYear(date) {
  // No date (a handler called outside a run) is the ordinary 31 Dec tick, as before #888.
  if (date == null) return new Date().getUTCFullYear() + 1;
  const y = date.getUTCFullYear();
  return date.getUTCMonth() === 11 && date.getUTCDate() === 31 ? y + 1 : y;
}

/**
 * True for a start-day draw: one that drives the year already under way, so the step must
 * go live now (`RECOMPUTE_REGIMES`) rather than at the next period advance.
 *
 * @param {Date|null|undefined} date
 */
export function drawsCurrentYear(date) {
  return date != null && drawYear(date) === date.getUTCFullYear();
}

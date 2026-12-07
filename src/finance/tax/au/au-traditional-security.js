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
 * au-traditional-security.js — #806: a nominal bond sold by an Australian resident.
 *
 * A bond with no eligible return (or a de minimis one) is a TRADITIONAL SECURITY
 * (s26BB(1) ITAA 1936: docs/au-tax/ITAA-1936, VOL01). A gain on its disposal or redemption
 * is assessable income (s26BB(2)) and a loss is a deduction (s70B), so neither the CGT
 * discount nor capital-loss quarantining applies. The model treated it as a CGT asset:
 * after 12 months an AU resident got the 50% discount on a bond gain, and a bond loss could
 * only offset capital gains.
 *
 * Inflation-linked bonds (TIPS) are not traditional securities — their indexed principal is
 * an eligible return, making them Div 16E qualifying securities (s159GP(3)), with annual
 * accruals and possibly Div 230. That half is #805's, and they stay on the CGT path here.
 *
 * `consumeHoldings` tallies the AU slice of the nominal-bond lots it consumed
 * (`traditionalSecurityByCountry.AU`); this takes that slice back out of an emitter's AU
 * CGT fields and states it as `auTraditionalGain`, SIGNED. The US side is untouched — for
 * the US return it is still a capital gain. Measured from the lot's AU cost base, which
 * carries the s855-45 step-up where the CGT path has one; s26BB itself measures from cost,
 * a simplification noted on #806.
 */

/**
 * The AU fields of a disposal payload with the traditional-security slice removed, plus
 * `auTraditionalGain`. With no nominal bond in the disposal it returns the fields unchanged
 * and `auTraditionalGain: 0`, so every other disposal is exactly as before.
 *
 * The bases are the ones the EMITTER computed its AU gain from — several take a gold sleeve
 * out first — so the slice is removed from the same figure it sits in.
 *
 * @param {object} fifo  the `consumeHoldings` result the emitter built its fields from
 * @param {{proceeds:number, auBasis:number, auIndexedBasis?:number}} basis
 *        the proceeds and AU (indexed) cost bases behind the emitter's `auGain` / `auIndexedGain`
 * @param {{auGain:number, auIndexedGain:number, auDiscountableGain:number,
 *          auShortTermGain?:number, auLongTermGain?:number}} fields
 */
export function withoutTraditionalSecurity(fifo, { proceeds, auBasis, auIndexedBasis }, fields) {
  const t = fifo?.traditionalSecurityByCountry?.AU;
  if (!t || !(t.proceeds > 0)) return { ...fields, auTraditionalGain: 0 };

  const auIdxBasis = auIndexedBasis ?? auBasis;
  const restProceeds = proceeds - t.proceeds;
  const auGain        = Math.max(0, +(restProceeds - (auBasis - t.basis)).toFixed(2));
  const auIndexedGain = Math.max(0, +(restProceeds - (auIdxBasis - t.indexedBasis)).toFixed(2));
  const disc = fifo.realizedDiscountableGainByCountry?.AU;
  const out = {
    ...fields,
    auGain,
    auIndexedGain,
    auDiscountableGain: Math.min(auGain,
      disc == null ? auGain : Math.max(0, +(disc - t.discountable).toFixed(2))),
    auTraditionalGain: +(t.proceeds - t.basis).toFixed(2),
  };
  if (fields.auShortTermGain != null) out.auShortTermGain = +(fields.auShortTermGain - t.short).toFixed(2);
  if (fields.auLongTermGain  != null) out.auLongTermGain  = +(fields.auLongTermGain  - t.long).toFixed(2);
  return out;
}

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
 * Anytime-valid intervals for a streaming paired Monte Carlo comparison (design 138 §4).
 *
 * A fixed-n 95% interval is wrong 5% of the time AT that n. Watch it while paths land and
 * stop the first time it excludes zero, and a false "settled" becomes far likelier than 5%.
 * A confidence SEQUENCE holds at every n at once, `P(∃t: μ ∉ C_t) ≤ α`, so stopping
 * whenever it looks settled is safe.
 *
 * This is the predictable plug-in empirical-Bernstein sequence (PrPl-EB) of Waudby-Smith &
 * Ramdas, "Estimating means of bounded random variables by betting", arXiv:2010.09686v7,
 * §3.2, Theorem 2, Eqs. 13–15, for observations in [0, 1]. It adapts to the variance,
 * which matters here: a paired failure difference is mostly zeros. The running
 * intersection of the intervals is also a confidence sequence (same theorem), and it is
 * what `interval` reports, so an interval never widens as paths land.
 * STREAM-2 checks the coverage by simulation.
 */

/** The confidence sequence's α. 0.05 is a 95% sequence. */
export const DEFAULT_ALPHA = 0.05;

/** The truncation constant on λ, `c` in Eq. 15 (the paper suggests 1/2 or 3/4). */
const LAMBDA_CAP = 0.5;

/**
 * A confidence sequence for the mean of observations in [0, 1], one `push` at a time.
 */
export class BoundedMeanSequence {
  /** @param {object} [opts] @param {number} [opts.alpha=DEFAULT_ALPHA] */
  constructor({ alpha = DEFAULT_ALPHA } = {}) {
    if (!(alpha > 0 && alpha < 1)) throw new Error(`BoundedMeanSequence: alpha must be in (0, 1), got ${alpha}`);
    this.alpha = alpha;
    this._logTerm = Math.log(2 / alpha);
    this.t = 0;
    this._sumX = 0;
    this._sumSq = 0;         // Σ (X_i − μ̂_i)²
    this._muPrev = 0.5;      // μ̂_0
    this._sigma2Prev = 0.25; // σ̂²_0
    this._sumL = 0;
    this._sumLX = 0;
    this._sumVPsi = 0;
    this.lo = 0;
    this.hi = 1;
  }

  /** Add one observation in [0, 1]. */
  push(x) {
    if (!(x >= 0 && x <= 1)) throw new Error(`BoundedMeanSequence: observation must be in [0, 1], got ${x}`);
    const t = ++this.t;
    const lam = Math.min(Math.sqrt(2 * this._logTerm / (this._sigma2Prev * t * Math.log(1 + t))), LAMBDA_CAP);
    const v   = 4 * (x - this._muPrev) ** 2;
    const psi = (-Math.log(1 - lam) - lam) / 4;
    this._sumL    += lam;
    this._sumLX   += lam * x;
    this._sumVPsi += v * psi;

    const center = this._sumLX / this._sumL;
    const half   = (this._logTerm + this._sumVPsi) / this._sumL;
    const lo = Math.max(this.lo, center - half);
    const hi = Math.min(this.hi, center + half);
    // An empty intersection happens with probability ≤ α. Keep the last non-empty interval
    // rather than report a nonsense one.
    if (lo <= hi) { this.lo = lo; this.hi = hi; }

    this._sumX += x;
    const mu = (0.5 + this._sumX) / (t + 1);
    this._sumSq += (x - mu) ** 2;
    this._muPrev = mu;
    this._sigma2Prev = (0.25 + this._sumSq) / (t + 1);
  }

  /** The running-intersection interval so far: `{ lo, hi }` in [0, 1]. */
  get interval() { return { lo: this.lo, hi: this.hi }; }
}

/**
 * The confidence sequence for the mean of observations in [−1, 1], such as a paired
 * difference `d_i = b_i − a_i` of two 0/1 outcomes, or the sign of a paired difference.
 * Maps `X = (d + 1)/2` into [0, 1] and back.
 *
 * @param {number[]} ds  in seed order (the sequence's λ depends on the order)
 * @param {object}   [opts] @param {number} [opts.alpha=DEFAULT_ALPHA]
 * @returns {{ n: number, mean: number|null, lo: number, hi: number, settled: -1|0|1 }}
 *   `settled` is +1 when the whole interval is above 0, −1 when below, else 0.
 */
export function signedMeanSequence(ds, { alpha = DEFAULT_ALPHA } = {}) {
  const cs = new BoundedMeanSequence({ alpha });
  let sum = 0;
  for (const d of ds) { cs.push((d + 1) / 2); sum += d; }
  const lo = 2 * cs.lo - 1;
  const hi = 2 * cs.hi - 1;
  return {
    n: ds.length,
    mean: ds.length ? sum / ds.length : null,
    lo, hi,
    settled: !ds.length ? 0 : lo > 0 ? 1 : hi < 0 ? -1 : 0,
  };
}

/**
 * The two paired readouts of design 138 §4.3, over the seeds both arms have, in seed
 * order. Rows are `runsToRows` rows (`seed`, `failed`, and the money field).
 *
 *  - `failure`: the per-world change in failure, `failed_b − failed_a`; its mean is the
 *    change in failure rate (b − a). Negative is better.
 *  - `ahead`: the sign of `b − a` on the money field (a |Δ| at or below `tolerance` is a
 *    tie); its mean is (worlds ahead − worlds behind) / n. Positive is better.
 *
 * @param {Array}  aRows   baseline arm
 * @param {Array}  bRows   this arm
 * @param {object} [opts]
 * @param {string} [opts.metric='afterTaxNW']
 * @param {number} [opts.tolerance=0]
 * @param {number} [opts.alpha=DEFAULT_ALPHA]
 */
export function pairedSequences(aRows, bRows, { metric = 'afterTaxNW', tolerance = 0, alpha = DEFAULT_ALPHA } = {}) {
  const byA = new Map(aRows.map(r => [r.seed, r]));
  const shared = bRows.filter(r => byA.has(r.seed)).sort((x, y) => x.seed - y.seed);
  const fail = [];
  const sign = [];
  for (const rb of shared) {
    const ra = byA.get(rb.seed);
    fail.push((rb.failed ? 1 : 0) - (ra.failed ? 1 : 0));
    const a = ra[metric], b = rb[metric];
    if (Number.isFinite(a) && Number.isFinite(b)) {
      const d = b - a;
      sign.push(Math.abs(d) <= tolerance ? 0 : Math.sign(d));
    }
  }
  return {
    alpha,
    failure: signedMeanSequence(fail, { alpha }),
    ahead:   signedMeanSequence(sign, { alpha }),
  };
}

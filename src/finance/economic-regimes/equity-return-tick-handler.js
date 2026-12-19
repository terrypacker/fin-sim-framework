/*
 * Copyright (c) 2026 Terry Packer.
 *
 * Licensed under the Apache License, Version 2.0 (the "License");
 * you may not use this file except in compliance with the License.
 * You may obtain a copy of the License at
 *
 *     http://www.apache.org/licenses/LICENSE-2.0
 */

import { HandlerEntry }                    from '../../simulation-framework/handlers.js';
import { FX_PROCESS_MODELS, FX_PROCESS_MODEL_IDS, gaussianFrom } from '../fx/fx-process-models.js';
import { RATE_KEYS, EQUITY_SLEEVES, DEFAULT_EQUITY_BETA, DEFAULT_EQUITY_IDIO } from './rate-keys.js';
import { HISTORICAL_EQUITY_RETURNS }       from './historical-equity-returns.js';
import { HISTORICAL_GOLD_RETURNS }         from './historical-gold.js';
import { drawYear, drawsCurrentYear }      from './draw-year.js';

/**
 * The equity market-factor processes: the shared FX process library (design 47) plus the
 * historical block bootstrap (design 102). The bootstrap is not in `FX_PROCESS_MODELS`
 * because it isn't a one-step function of the prior deviation: it carries a cursor into the
 * bundled series and draws a uniform only when a new block starts.
 */
export const EQUITY_RETURN_MODEL_IDS = [...FX_PROCESS_MODEL_IDS, 'HISTORICAL_BOOTSTRAP'];

/**
 * Dropdown labels for `equityReturnModel` (design 102 §3). The ids are what saved scenarios
 * store, so they stay put; these labels say what each process does TO A RETURN. That's the
 * part the FX-derived ids get wrong: an OU step applied to a return makes the return
 * persist, and design 97 §20.9 measured that as momentum.
 */
export const EQUITY_RETURN_MODEL_LABELS = Object.freeze({
  WHITE_NOISE:          'White noise — independent years (default)',
  HISTORICAL_BOOTSTRAP: 'Historical bootstrap — replay market years in blocks (US 1871–2025, AU 1958–2025)',
  MEAN_REVERTING:       'Persistent returns (momentum) — stress test only',
  RANDOM_WALK:          'Random walk of the return — unbounded, not for equities',
  NONE:                 'None — no deviation (the anchor every year)',
});

/**
 * The bundled series, re-centred once at load (design 102 §4.2–4.4):
 *   - `deviations` — each year's return minus the series mean, so the scenario's anchor stays
 *     the centre and the bootstrap only contributes history's SHAPE;
 *   - `sd`         — the series' sample sd, the unit `vol` rescales against;
 *   - `dragVar`    — 2 × (arithmetic − geometric mean). This is the "variance" that makes the
 *     GEOMETRIC σ²/2 compensation exact on the historical data. History isn't Gaussian, so
 *     it differs from the sample σ² (about 4% smaller on this series).
 */
function bootstrapWindow(fromYear) {
  const all   = HISTORICAL_EQUITY_RETURNS.returns;
  const start = fromYear - HISTORICAL_EQUITY_RETURNS.firstYear;
  const r     = all.slice(start);
  const n     = r.length;
  const mean  = r.reduce((s, x) => s + x, 0) / n;
  const sd    = Math.sqrt(r.reduce((s, x) => s + (x - mean) ** 2, 0) / (n - 1));
  const geo   = Math.exp(r.reduce((s, x) => s + Math.log(1 + x), 0) / n) - 1;
  return Object.freeze({
    firstYear:  HISTORICAL_EQUITY_RETURNS.firstYear,   // calendar year of SERIES index 0
    start,                                            // series index of the window's first year
    mean,                                             // the window's mean: a pinned year outside it re-centres on this (design 133 §4.1)
    deviations: Object.freeze(r.map(x => x - mean)),  // indexed from `start`
    sd,
    dragVar:    2 * (mean - geo),
  });
}

/**
 * The windows the bootstrap can draw from. FULL is the whole series. POSTWAR (1951–) is
 * the window design 103's joint mode uses, so equity, inflation and yields share a monetary
 * era. Each window is re-centred on its OWN mean, so the anchor stays the centre whichever
 * window runs.
 */
export const HISTORICAL_BOOTSTRAP_WINDOWS = Object.freeze({
  FULL:    bootstrapWindow(HISTORICAL_EQUITY_RETURNS.firstYear),
  POSTWAR: bootstrapWindow(1951),
});

const _windowsByYear = new Map();
/**
 * The window that starts in `fromYear` and runs to the end of the series (design 133 §3),
 * built once per year. Throws outside the series, rather than silently replaying FULL.
 *
 * @param {number} fromYear
 */
export function bootstrapWindowFrom(fromYear) {
  const first = HISTORICAL_EQUITY_RETURNS.firstYear;
  const last  = first + HISTORICAL_EQUITY_RETURNS.returns.length - 1;
  if (!Number.isInteger(fromYear) || fromYear < first || fromYear >= last) {
    throw new Error(`bootstrap window: the first year must be a whole year from ${first} to ${last - 1} (got ${fromYear})`);
  }
  if (!_windowsByYear.has(fromYear)) _windowsByYear.set(fromYear, bootstrapWindow(fromYear));
  return _windowsByYear.get(fromYear);
}

/** The FULL window (design 102's series), kept under its original name. */
export const HISTORICAL_BOOTSTRAP_SERIES = HISTORICAL_BOOTSTRAP_WINDOWS.FULL;

/**
 * The AU market's own history, re-centred (design 102 §6): its real price return in each
 * year from 1958, minus the 1958– mean. The AU replay uses it in place of `β·market + idio`
 * for the EQUITY_AU sleeve whenever the bootstrap's year has AU data. `sd` is the unit the
 * replay rescales against.
 */
export const HISTORICAL_AU_SERIES = (() => {
  const { firstYear, returns } = HISTORICAL_EQUITY_RETURNS.au;
  const n    = returns.length;
  const mean = returns.reduce((s, x) => s + x, 0) / n;
  const sd   = Math.sqrt(returns.reduce((s, x) => s + (x - mean) ** 2, 0) / (n - 1));
  return Object.freeze({ firstYear, deviations: Object.freeze(returns.map(x => x - mean)), sd });
})();

/**
 * Gold's own history, re-centred (design 131 §3.2): its real return in each year from 1969
 * (the free market), minus the 1969– mean. The gold replay uses it in place of the
 * `ρ·z + ε` draw whenever the bootstrap's year has a gold row. `sd` is the unit the replay
 * rescales against, and `dragVar` is the series' own 2 × (arithmetic − geometric), so the
 * GEOMETRIC compensation is exact on history (design 102 §4.4).
 */
export const HISTORICAL_GOLD_SERIES = (() => {
  const { firstYear, returns } = HISTORICAL_GOLD_RETURNS;
  const n    = returns.length;
  const mean = returns.reduce((s, x) => s + x, 0) / n;
  const sd   = Math.sqrt(returns.reduce((s, x) => s + (x - mean) ** 2, 0) / (n - 1));
  const geo  = Math.exp(returns.reduce((s, x) => s + Math.log(1 + x), 0) / n) - 1;
  return Object.freeze({ firstYear, deviations: Object.freeze(returns.map(x => x - mean)), sd, dragVar: 2 * (mean - geo) });
})();

/**
 * Design 131 §3.5 — `goldReturnVol`'s default: the 1969– series' measured sd, rounded to the
 * percent. At this value a replayed year is history's year, very nearly unscaled.
 */
export const DEFAULT_GOLD_RETURN_VOL = Math.round(HISTORICAL_GOLD_SERIES.sd * 100) / 100;

/** The gold series' index for a calendar year, or -1 when gold has no row for it. */
function goldIndex(year) {
  const i = year - HISTORICAL_GOLD_SERIES.firstYear;
  return Number.isInteger(i) && i >= 0 && i < HISTORICAL_GOLD_SERIES.deviations.length ? i : -1;
}

/**
 * Design 127 §4.7, §10.1 — the monthly sd of a monthly-AVERAGE price series as a share of the
 * month-end sd. Measured on daily NASDAQ closes, 1971–2025 (0.051 vs 0.060). Shiller's and
 * the OECD's monthly series are both averages, so a replayed year's months are scaled up by
 * its inverse to stand in for month-end moves, which is where the engine acts.
 */
export const MONTHLY_AVERAGE_SD_RATIO = 0.848;

/**
 * A year's twelve monthly log returns as deviations from that year's mean month (they sum
 * to zero), from a flat `months` series where entry 12·i + m is month m of series year i.
 */
function monthDeviations(months, i) {
  const ys = months.slice(12 * i, 12 * i + 12);
  if (ys.length !== 12) return null;
  const mean = ys.reduce((a, x) => a + x, 0) / 12;
  return ys.map(x => x - mean);
}

/**
 * A Brownian bridge on a year (design 127 §4.7): twelve monthly log-return deviations with
 * sd `s` each, pinned to sum to zero, so a year's draw keeps its value and its months are
 * an ordinary random walk.
 */
function bridge(rng, s) {
  const z = Array.from({ length: 12 }, () => gaussianFrom(rng));
  const mean = z.reduce((a, x) => a + x, 0) / 12;
  return z.map(x => s * (x - mean));
}

/** The AU series' index for a calendar year, or -1 when AU has no data for it. */
function auIndex(year) {
  const i = year - HISTORICAL_AU_SERIES.firstYear;
  return Number.isInteger(i) && i >= 0 && i < HISTORICAL_AU_SERIES.deviations.length ? i : -1;
}

/**
 * EquityReturnTickHandler — stochastic equity RETURN PATH (design 74 §4/§5.1). The
 * third in-loop consumer of the seeded simulation RNG (after FxTickHandler, design 47,
 * and YieldCurveTickHandler, design 67), gated the same way: it is only *scheduled*
 * when `equityReturnStochastic` is on, so default scenarios draw no randomness and stay
 * bit-for-bit identical.
 *
 * Fires on the pre-scheduled EQUITY_RETURN_TICK EventSeries (annual). Produces ONE market
 * deviation per year from the chosen process:
 *   - WHITE_NOISE (default): an independent Gaussian draw. Equity returns are close to IID.
 *   - HISTORICAL_BOOTSTRAP (design 102): the next year of a block of consecutive historical
 *     years, re-centred on the anchor and rescaled to `vol`. Fat tails, skew and multi-year
 *     runs come from the data rather than from a fitted parameter.
 *   - MEAN_REVERTING: an OU step applied to the RETURN, which makes returns PERSIST
 *     (momentum, design 97 §20.9). Kept as a stress test.
 * Each equity sleeve then loads on that single deviation via its beta, plus an optional
 * idiosyncratic term:
 *
 *     dev[sleeve] = beta[sleeve] · marketDev  +  σ_idio[sleeve] · √dt · z_sleeve
 *
 * The one exception is the AU replay (design 102 §6, `auReplay`, bootstrap only): in a
 * historical year with AU data, the EQUITY_AU sleeve takes the AU market's OWN deviation
 * for that year instead, rescaled to the sleeve's model sd √(β²·vol² + σ_idio²). So the
 * AU market keeps the volatility its beta and idio settings imply, but its path, including
 * its co-movement with the US that year, is history's.
 *
 * One market draw drives every sleeve, so the *systematic* risk survives portfolio
 * aggregation (design 74 §4 rejects independent per-sleeve draws — they diversify away
 * the very risk the exercise measures). It emits EQUITY_RETURN_STEP_APPLY carrying the
 * mean-0 `deviation` AND a separate deterministic `driftComp` term (design 74 §5.3): under
 * GEOMETRIC (default) each sleeve gets +σ²/2 added back so the anchor reads as the CAGR
 * the user intends and the flag changes only the spread, not the centre; under NONE the
 * anchor is an arithmetic mean and the ≈σ²/2 volatility drag is left in. A pure reducer
 * stores both; EquityReturnReducer folds `deviation + driftComp` onto
 * `effectiveGrowthRates[<sleeve>]` (and its `<sleeve>::<stateKey>` variants) each period.
 *
 * After the sleeve loop it applies the PER-SECURITY overlay (design 94 §6.2): a security
 * loads on its SLEEVE's total deviation and carries only its DIFFERENCE from it, so β = 1
 * with σ_idio = 0 — every synthetic market security, and therefore every migrated equity
 * lot — is exactly the identity and costs nothing. The overlay rides on the action as
 * `securityDeviation` / `securityDriftComp`, and `computeHoldingsGrowth` adds it to the
 * holding's resolved rate directly rather than folding it onto `effectiveGrowthRates`
 * (design 94 §6.3, following design 75 §4.2 A2's property precedent).
 *
 * ⚠️ RNG-cursor ordering (design 74 §4). Idiosyncratic draws consume extra uniforms, so
 * enabling them shifts every subsequent draw. Sleeves are iterated in the stable sorted
 * `EQUITY_SLEEVES` order, and the idio draw is **skipped entirely** (not drawn-and-
 * multiplied-by-zero) when `σ_idio` is 0 — otherwise the idio-off path would not
 * reproduce the market-only path. **The same rule, and the same skip, now govern the
 * security loop — which iterates the REGISTRY in sorted `id` order, not the portfolio.
 * Declaring a security with idiosyncratic vol perturbs the run whether or not anything
 * holds it** (design 94 §6.2: conditioning the cursor on holdings would make the random
 * path a function of portfolio state, which changes under every MPC rollout, optimizer
 * probe and replay branch). The bootstrap draws its market uniform only in a year that
 * starts a block, so it consumes fewer uniforms than the Gaussian models, and an AU replay
 * year skips the AU idio draw. Both depend only on the historical year, never on the
 * portfolio, so the cursor stays deterministic.
 *
 * Determinism: the only randomness is drawn from the snapshot-safe sim.rng (its cursor
 * is captured/restored in every history snapshot), and the bootstrap's block cursor lives
 * in `state.equityReturnBootstrap`, so replays and MPC/optimizer forward rollouts
 * reproduce the same path byte-for-byte.
 */
export class EquityReturnTickHandler extends HandlerEntry {
  static description = 'Draws one market factor from the seeded sim.rng (or the next year of a historical block, design 102), loads each equity sleeve on it via beta (+ optional idiosyncratic term) — or replays the AU market\'s own year — applies the per-security overlay, and emits EQUITY_RETURN_STEP_APPLY (design 74 §5.1, design 94 §6.2).';
  static type        = 'EquityReturnTickHandler';
  static eventType   = 'EQUITY_RETURN_TICK';

  constructor({ vol = 0.18, model = 'WHITE_NOISE', reversionSpeed = 0.3, beta = {}, idioVol = {}, driftComp = 'GEOMETRIC', blockLength = 5, window = 'FULL', auReplay = true, dt = 1, stampMarketShock = false, gold = null, monthShape = false, pinned = null } = {}) {
    super(null, 'Equity Return Tick');
    this.vol                  = vol;             // annualized market-factor sd (rate units)
    this.model                = model;           // one of EQUITY_RETURN_MODEL_IDS
    this.reversionSpeed       = reversionSpeed;  // OU pull-back speed (MEAN_REVERTING only)
    this.beta                 = beta ?? {};      // per-sleeve override of DEFAULT_EQUITY_BETA
    this.idioVol              = idioVol ?? {};   // per-sleeve idiosyncratic sd; absent ⇒ 0
    this.driftComp            = driftComp;       // 'GEOMETRIC' (add σ²/2) or 'NONE' (design 74 §5.3)
    this.blockLength          = blockLength;     // consecutive historical years per block (HISTORICAL_BOOTSTRAP only)
    // Design 133 §4.1 — `{ startYear, years }`: the FIRST block replays these years in order,
    // capped at the series' end and never wrapping. null = every block random (as before).
    this.pinned               = pinned;
    this.window               = window;          // 'FULL', 'POSTWAR' (design 103 joint mode) or a first year (design 133) — HISTORICAL_BOOTSTRAP only
    this.auReplay             = auReplay;        // replay the AU market's own year where it has data (HISTORICAL_BOOTSTRAP only)
    this.dt                   = dt;              // tick interval in years (annual)
    // Design 120 §5.4 — publish the year's standardized market shock for the FX tick to
    // correlate with. Only when the FX path reads it, so no other run gains a state key.
    this.stampMarketShock     = stampMarketShock;
    // Design 121 §6 — gold's own annual draw, `{ vol, correlation, replay }`, or null for
    // none. `replay` (design 131 §3.2, absent ⇒ off) replays gold's own historical year
    // whenever the bootstrap's year has a gold row.
    this.gold                 = gold;
    // Design 127 §4.7 — under MONTHLY equity earnings, also emit the shape of the months
    // inside the drawn year. Off under ANNUAL, so its runs gain no draw and no state.
    this.monthShape           = monthShape;
    this.generatedActionTypes = ['EQUITY_RETURN_STEP_APPLY', 'RECOMPUTE_REGIMES'];
  }

  static fromJSON(d) {
    const h = new this({
      vol: d.vol, model: d.model, reversionSpeed: d.reversionSpeed,
      beta: d.beta, idioVol: d.idioVol, driftComp: d.driftComp, blockLength: d.blockLength,
      window: d.window, auReplay: d.auReplay, dt: d.dt, stampMarketShock: d.stampMarketShock ?? false,
      pinned: d.pinned ?? null,
      gold: d.gold ?? null, monthShape: d.monthShape ?? false,
    });
    h.id = d.id;
    return h;
  }

  toJSON() {
    return {
      ...super.toJSON(),
      vol: this.vol, model: this.model, reversionSpeed: this.reversionSpeed,
      beta: this.beta, idioVol: this.idioVol, driftComp: this.driftComp, blockLength: this.blockLength,
      window: this.window, auReplay: this.auReplay, dt: this.dt, stampMarketShock: this.stampMarketShock,
      // Only when set, so an unpinned handler's snapshot is byte-identical to before.
      ...(this.pinned ? { pinned: this.pinned } : {}),
      gold: this.gold, monthShape: this.monthShape,
    };
  }

  /**
   * The bootstrap window this handler draws from (FULL unless told otherwise). `window` is a
   * name, or a first year (design 133: the probe's `--from`; phase 2's custom window).
   */
  _window() {
    if (typeof this.window === 'number') return bootstrapWindowFrom(this.window);
    return HISTORICAL_BOOTSTRAP_WINDOWS[this.window] ?? HISTORICAL_BOOTSTRAP_WINDOWS.FULL;
  }

  call({ sim, state }) {
    // Design 107 §15.5 — draw from this process's OWN year-keyed substream, so an unrelated
    // process drawing more or fewer times cannot shift which year this value lands on. Falls
    // back to the shared cursor unless `useRngStreams` is on, so default runs are unchanged.
    const rng = sim.rngStream?.('equity', drawYear(sim.currentDate)) ?? sim.rng;

    const bootstrapping = this.model === 'HISTORICAL_BOOTSTRAP';
    let marketDev, marketVar, bootstrap = null, zMarket = null;
    if (bootstrapping) {
      ({ marketDev, bootstrap } = this._bootstrapStep(sim, state));
      // The drag the rescaled series actually has (design 102 §4.4). Scaling by s scales
      // the arithmetic-minus-geometric gap by ≈ s², the same way it scales a variance.
      const w     = this._window();
      const scale = this.vol / w.sd;
      marketVar   = scale * scale * w.dragVar;
    } else {
      const step = FX_PROCESS_MODELS[this.model] ?? FX_PROCESS_MODELS.WHITE_NOISE;
      const prev = state.equityReturnMarketDev ?? 0;
      // ONE market draw, shared across all sleeves (design 74 §4).
      zMarket = gaussianFrom(rng);
      marketDev = step(prev, { sigma: this.vol, dt: this.dt, k: this.reversionSpeed, z: zMarket });
      marketVar = this.vol * this.vol;
    }
    // Design 102 §6: the AU market replays its own year when the bootstrap's year has AU data.
    const auIdx = bootstrapping && this.auReplay ? auIndex(bootstrap.year) : -1;

    const geometric = this.driftComp === 'GEOMETRIC';
    const deviation = {};
    const driftComp = {};
    // Var(sleeveDev[k]) = β_k²·Var(market) + σ_idio,k² — captured in the sleeve loop
    // because the per-security drift compensation (§6.2) needs the variance of the
    // sleeve a security loads on, not the market factor's.
    const sleeveVar = {};
    const sleeveLoad = {};   // design 127 — each sleeve's beta, idio vol and replay scale, for the month shape
    for (const sleeve of EQUITY_SLEEVES) {
      const beta    = this.beta[sleeve]    ?? DEFAULT_EQUITY_BETA[sleeve] ?? 1.0;
      // Design 90 §7.4 — absent ⇒ the sourced default, not 0. An explicit 0 still skips.
      const idioVol = this.idioVol[sleeve] ?? DEFAULT_EQUITY_IDIO[sleeve] ?? 0;
      let dev;
      if (sleeve === RATE_KEYS.EQUITY_AU && auIdx >= 0) {
        // The AU replay: history's AU year, rescaled to the sd the sleeve's settings imply.
        // No idio draw, because history supplies AU's own part.
        const sleeveSd = Math.sqrt(beta * beta * this.vol * this.vol + idioVol * idioVol);
        dev = HISTORICAL_AU_SERIES.deviations[auIdx] * (sleeveSd / HISTORICAL_AU_SERIES.sd);
        sleeveLoad[sleeve] = { replayScale: sleeveSd / HISTORICAL_AU_SERIES.sd };
      } else {
        dev = beta * marketDev;
        // Skip the idio draw entirely when its vol is 0 so the RNG cursor is unadvanced
        // and the market-only path reproduces exactly (design 74 §4 ⚠️).
        if (idioVol > 0) {
          const zIdio = gaussianFrom(rng);
          dev += idioVol * Math.sqrt(this.dt) * zIdio;
        }
        sleeveLoad[sleeve] = { beta, idioVol };
      }
      deviation[sleeve] = dev;
      // Volatility-drag compensation (design 74 §5.3). Adding a mean-0 shock to a
      // multiplicatively-applied rate lowers the realized geometric return by ≈σ²/2,
      // where σ² is the sleeve's annualized return variance β²·Var(market) + σ_idio².
      // GEOMETRIC adds it back so the anchor reads as the CAGR the user intends and the
      // flag changes only the SPREAD, not the centre; NONE interprets the anchor as an
      // arithmetic mean and leaves the drag in. This is a deterministic, mean-nonzero
      // term kept SEPARATE from the stochastic deviation so `equityReturnDev` stays
      // pure mean-0. (Exact for WHITE_NOISE. For HISTORICAL_BOOTSTRAP the market "variance"
      // is the series' measured drag, which is exact on history itself; the AU replay is
      // rescaled to the same sleeve variance, so the same term applies. For MEAN_REVERTING
      // the stationary variance is HIGHER than σ², so GEOMETRIC under-compensates.)
      sleeveVar[sleeve]  = beta * beta * marketVar + idioVol * idioVol;
      driftComp[sleeve] = geometric
        ? sleeveVar[sleeve] / 2
        : 0;
    }

    // ── Gold (design 121 §6) ─────────────────────────────────────────────────────
    //
    // Without this gold was riskless in every Monte Carlo path: it returned exactly
    // `goldGrowthRate` every year, out-yielding the default bond with no drawdown. Measured
    // gold is a volatile diversifier — about 15 % real annual sd since 1985, with a
    // correlation to equity near zero (MEASUREMENTS §12c).
    //
    // One draw a year on the equity cadence, correlated with THIS year's market shock in
    // standardized units (the same z design 120 stamps for FX):
    //
    //     z_gold = ρ·z_market + √(1 − ρ²)·ε,      dev[GOLD] = vol·√dt·z_gold
    //
    // ε comes from gold's OWN keyed stream even when `rngStreams` is off: drawing it from the
    // shared cursor would shift every later draw in every stochastic run, gold or not. The
    // GEOMETRIC σ²/2 compensation applies as for a sleeve, so the anchor stays the CAGR.
    //
    // Design 131 §3.2 — the gold REPLAY. In a bootstrap year with a gold row (1969–) gold
    // takes that year's own real deviation instead, rescaled to `vol` (at the default vol,
    // history's own scale), exactly as the AU replay does for the AU market. In joint mode
    // that year's inflation and 10-year replay too, so gold's link to inflation, real rates
    // and equity is history's rather than a fitted coefficient's. No ε is drawn: the stream
    // is keyed, so skipping it shifts nothing else.
    if (this.gold?.vol > 0) {
      const year    = drawYear(sim.currentDate);
      const goldIdx = bootstrapping && this.gold.replay ? goldIndex(bootstrap.year) : -1;
      if (goldIdx >= 0) {
        const s   = this.gold.vol / HISTORICAL_GOLD_SERIES.sd;
        const replayVar = s * s * HISTORICAL_GOLD_SERIES.dragVar;   // the rescaled series' measured drag
        deviation[RATE_KEYS.GOLD] = HISTORICAL_GOLD_SERIES.deviations[goldIdx] * s;
        driftComp[RATE_KEYS.GOLD] = geometric ? replayVar / 2 : 0;
        sleeveVar[RATE_KEYS.GOLD] = replayVar;
      } else {
        const rho   = Math.max(-1, Math.min(1, this.gold.correlation ?? 0));
        const zEq   = bootstrapping ? marketDev / this.vol : zMarket;
        const eps   = gaussianFrom(sim.keyedRng?.('gold', year) ?? rng);
        const zGold = rho * zEq + Math.sqrt(1 - rho * rho) * eps;
        deviation[RATE_KEYS.GOLD] = this.gold.vol * Math.sqrt(this.dt) * zGold;
        driftComp[RATE_KEYS.GOLD] = geometric ? this.gold.vol * this.gold.vol / 2 : 0;
        sleeveVar[RATE_KEYS.GOLD] = this.gold.vol * this.gold.vol;
      }
    }

    // ── The per-security overlay (design 94 §6.2) ─────────────────────────────────
    //
    // A security loads on its SLEEVE's total deviation and stores only its DIFFERENCE
    // from it, so β=1 with σ_idio=0 — every synthetic market security, and therefore
    // every migrated lot — stores exactly zero and draws nothing:
    //
    //     secDev[s]  = (β_s − 1)·sleeveDev[s.rateKey] + (σ_idio,s > 0 ? σ_idio,s·√dt·z_s : 0)
    //     secComp[s] = geometric ? ((β_s² − 1)·Var(sleeveDev[s.rateKey]) + σ_idio,s²)/2 : 0
    //
    // Expressed as a deviation FROM the sleeve rather than as an absolute rate, so a
    // security tracks whatever its sleeve does — including design 90 §7.4's sleeve
    // dispersion when that arrives. The two compose instead of racing.
    //
    // ⚠️ **The draw set is the REGISTRY, not the portfolio.** Securities are iterated in
    // sorted `id` order, AFTER the sleeve loop, and a σ_idio > 0 security draws whether or
    // not any position currently holds it. Conditioning the cursor on holdings would make
    // the random path depend on portfolio state — which changes under every MPC rollout,
    // every optimizer probe and every replay branch — and the determinism guarantee would
    // not survive it. The price, which belongs wherever a registry is authored: **declaring
    // an unheld security with idiosyncratic vol perturbs the whole run.**
    const securities        = state.securities ?? null;
    const securityDeviation = {};
    const securityDriftComp = {};
    let   hasOverlay        = false;
    for (const id of Object.keys(securities ?? {}).sort()) {
      const sec     = securities[id];
      const secBeta = sec?.beta ?? 1.0;
      const secIdio = sec?.idioVol ?? 0;
      // The identity. Not "a small number" — exactly zero on both terms, so it takes no
      // draw, gets no state entry and costs no growth-path arithmetic. This is what keeps
      // §9's migration inert and a plan holding six index funds free.
      if (secBeta === 1 && !(secIdio > 0)) continue;
      hasOverlay = true;
      let dev = (secBeta - 1) * (deviation[sec.rateKey] ?? 0);
      // Same skip discipline as the sleeve loop: SKIPPED entirely at σ_idio = 0, not
      // drawn-and-multiplied-by-zero, so a beta-only security leaves the cursor alone.
      if (secIdio > 0) {
        const zIdio = gaussianFrom(rng);
        dev += secIdio * Math.sqrt(this.dt) * zIdio;
      }
      const comp = geometric
        ? ((secBeta * secBeta - 1) * (sleeveVar[sec.rateKey] ?? 0) + secIdio * secIdio) / 2
        : 0;
      // Sparse: an entry exists only where the overlay is non-zero.
      if (dev  !== 0) securityDeviation[id] = dev;
      if (comp !== 0) securityDriftComp[id] = comp;
    }

    const out = { type: 'EQUITY_RETURN_STEP_APPLY', marketDev, deviation, driftComp };
    if (this.monthShape) out.monthShape = this._monthShape({ sim, bootstrap, auIdx, sleeveLoad });
    // Emitted as a PAIR and only when the registry actually carries a non-identity
    // security, so a scenario whose securities are all identities gains no action field
    // and no state key. Once present they are emitted every tick even when empty, so a
    // year in which the overlay evaluates to zero CLEARS last year's entries rather than
    // leaving them to persist.
    if (hasOverlay) {
      out.securityDeviation = securityDeviation;
      out.securityDriftComp = securityDriftComp;
    }
    // Only the bootstrap carries a cursor, so every other model's action (and state) keeps
    // its exact pre-design-102 shape.
    if (bootstrap) out.bootstrap = bootstrap;
    // Design 120 §5.4 — the shock this draw puts on the market, standardized, labelled with
    // the calendar year it drives (`drawYear`). A draw on 31 Dec of Y is folded onto the
    // growth rates at the next period advance and is what the 31 Dec growth of Y + 1 applies,
    // so every FX tick of Y + 1 runs AFTER it and can read it from state: no keyed stream, no
    // peeking ahead, and the bootstrap's year is as readable as a Gaussian draw. The run
    // start's draw labels the start year, and every FX tick of the stub follows it. The
    // innovation for the Gaussian models (the persistence of MEAN_REVERTING is not news); the
    // replayed year's deviation in units of the market vol for the bootstrap.
    if (this.stampMarketShock) {
      const year = drawYear(sim.currentDate);
      out.marketShock = { year, z: bootstrapping ? marketDev / this.vol : zMarket };
    }
    // Issue #888 — the run start's draw is for the year already under way, so it goes live
    // now rather than at the next period advance. Under MONTHLY the stub's month-ends then
    // credit the last months of this year's shape, which is what gives the stub a random
    // walk's spread without any scaling.
    if (drawsCurrentYear(sim.currentDate)) return [out, { type: 'RECOMPUTE_REGIMES' }];
    return [out];
  }

  /**
   * The shape of the months inside the year just drawn (design 127 §4.7): per sleeve (and
   * GOLD), twelve monthly log-return deviations that sum to zero. The year's draw is not
   * touched: `computeHoldingsGrowth` multiplies the month's period factor by `exp(shape[m])`,
   * so the twelve months compound to exactly the year.
   *
   *   - The market factor is the bootstrap year's own months (deviations from their mean,
   *     at the bootstrap's vol rescale, ÷ MONTHLY_AVERAGE_SD_RATIO), or for every other
   *     process a Brownian bridge at σ/√12.
   *   - A sleeve takes β × the market's months plus its own idiosyncratic bridge; an AU
   *     replay year takes the AU market's own months at the replay's scale.
   *   - Gold: ρ × (σ_gold/σ) × the market's months plus √(1 − ρ²) × its own bridge.
   *
   * Every bridge draws from its own keyed stream, never the shared cursor, so turning the
   * shape on moves no other draw (the gold precedent, design 121 §6). The bootstrap shape
   * draws nothing: its year is already picked.
   *
   * @private
   */
  _monthShape({ sim, bootstrap, auIdx, sleeveLoad }) {
    const year  = drawYear(sim.currentDate);
    const keyed = label => sim.keyedRng?.(label, year) ?? sim.rng;
    const zero  = () => Array(12).fill(0);
    const scale = (xs, k) => xs.map(x => x * k);
    const add   = (a, b) => a.map((x, i) => x + b[i]);

    let market = zero();
    if (bootstrap) {
      const devs = monthDeviations(HISTORICAL_EQUITY_RETURNS.months, bootstrap.index);
      if (devs) market = scale(devs, (this.vol / this._window().sd) / MONTHLY_AVERAGE_SD_RATIO);
    } else if (this.model !== 'NONE' && this.vol > 0) {
      market = bridge(keyed('equity-shape'), this.vol / Math.sqrt(12));
    }

    const shape = {};
    for (const sleeve of EQUITY_SLEEVES) {
      const load = sleeveLoad[sleeve] ?? {};
      if (load.replayScale != null && auIdx >= 0) {
        const devs = monthDeviations(HISTORICAL_EQUITY_RETURNS.au.months, auIdx);
        shape[sleeve] = devs ? scale(devs, load.replayScale / MONTHLY_AVERAGE_SD_RATIO) : zero();
        continue;
      }
      let s = scale(market, load.beta ?? 1);
      if (load.idioVol > 0) s = add(s, bridge(keyed(`equity-shape:${sleeve}`), load.idioVol / Math.sqrt(12)));
      shape[sleeve] = s;
    }
    if (this.gold?.vol > 0) {
      const rho = Math.max(-1, Math.min(1, this.gold.correlation ?? 0));
      const own = bridge(keyed('gold-shape'), this.gold.vol / Math.sqrt(12));
      shape[RATE_KEYS.GOLD] = this.vol > 0
        ? add(scale(market, rho * this.gold.vol / this.vol), scale(own, Math.sqrt(1 - rho * rho)))
        : own;
    }
    return shape;
  }

  /**
   * One year of the circular block bootstrap (design 102 §4.3). While a block has years
   * left, replay the next consecutive historical year; once it's exhausted, draw ONE
   * uniform for a new start year and replay a fresh block of `blockLength` years. The
   * series wraps from its last year to its first.
   *
   * The cursor comes back as `{ index, year, remaining }`: the series index and calendar
   * year just replayed, and how many more years of this block are left to replay.
   *
   * @private
   */
  _bootstrapStep(sim, state) {
    // Design 107 §15.5 — its own substream. A separate label from the `equity` one the
    // WHITE_NOISE/OU path uses: only one of the two draws in any given run, so sharing a label
    // would be harmless today and would silently couple them the moment a mode drew both.
    const rng = sim.rngStream?.('equity-bootstrap', drawYear(sim.currentDate)) ?? sim.rng;
    // The cursor's `index` is a SERIES index; the window maps it to its own deviations.
    // Under FULL (start 0) this is design 102's arithmetic exactly. A prior cursor outside
    // the window (never, within one run) starts a fresh block rather than reading off it.
    const { deviations, sd, firstYear, start, mean } = this._window();
    const n     = deviations.length;
    const prior = state.equityReturnBootstrap;
    const scale = this.vol / sd;

    // Design 133 §4.1 — a pinned run. It reads the whole SERIES, not the window (a pinned 1929
    // under POSTWAR still replays 1929), re-centred on the window's mean so one centre holds
    // for the run, and it never wraps: `remaining` is capped at the series' last year.
    const all = HISTORICAL_EQUITY_RETURNS.returns;
    const pinnedStep = (index, remaining) => ({
      marketDev: (all[index] - mean) * scale,
      bootstrap: { index, year: firstYear + index, remaining, pinned: true },
    });
    if (prior == null && this.pinned) {
      rng();   // draw and discard the first block's uniform, so every later draw stays in place
      const index = this.pinned.startYear - firstYear;
      const years = Math.min(this.pinned.years ?? Infinity, all.length - index);
      return pinnedStep(index, years - 1);
    }
    if (prior?.pinned && prior.remaining > 0) return pinnedStep(prior.index + 1, prior.remaining - 1);

    const inWindow = prior != null && prior.index >= start && prior.index < start + n;
    let rel, remaining;
    if (prior?.remaining > 0 && inWindow) {
      rel       = (prior.index - start + 1) % n;
      remaining = prior.remaining - 1;
    } else {
      rel       = Math.floor(rng() * n);
      remaining = Math.max(1, Math.round(this.blockLength)) - 1;
    }
    const index = start + rel;
    return {
      marketDev: deviations[rel] * scale,
      bootstrap: { index, year: firstYear + index, remaining },
    };
  }
}

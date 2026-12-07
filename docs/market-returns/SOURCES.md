# Market-return sources — provenance (design 99 P5b)

The four equity markets' default TOTAL returns and dividend YIELDS
(`src/finance/economic-regimes/market-returns.js`) set every plan's baseline return, so
they get the same treatment as tax law and the shock calibration
(`docs/economic-shocks/SOURCES.md`): **fetch the source onto disk first, then cite it.**
Nothing here is quoted from memory or from a search-result summary. One search summary
quoted MSCI World ex Australia's AUD yield as 1.65%; the factsheet on disk says 1.47%.

Re-fetch the scripted sources with `docs/market-returns/fetch-sources.sh` (into `data/`).

## Decisions (with the user, 10 Sep 2026)

- **Totals: an average of several forward-looking capital-market-assumption (CMA)
  providers**, not one provider's view. The three providers below disagree by up to ~4
  points on US equity — the reason to average rather than pick.
- **International ex-US means DEVELOPED ex-US**, matching common fund types. Emerging
  markets become their own market later, rather than being blended in here.
- **Horizon: 10 years** (J.P. Morgan publishes 10–15 years).
- **Geometric (compound), nominal, gross of fees.** BlackRock states "All component numbers
  are geometric" and "The published returns are gross of fees"; Vanguard's VCMM figures
  are annualised 10-year returns.
- **AUD figures are UNHEDGED.** The engine applies no exchange-rate effect to equity
  growth (`holdings-earnings.js`), so an ex-AU lot in an AUD account earns its AUD rate
  and the unhedged AUD return is the right one — no double counting.
- **Yields: MSCI standard-index factsheets** — the same indices the CMA rows are defined on.

## Files

| file | publisher | what | as of |
|---|---|---|---|
| `Vanguard-US-VCMM-return-forecasts-2026-06-30.html` (+ `.txt`) | Vanguard | VCMM 10-year annualised nominal return RANGES, USD | June 30, 2026 |
| `Vanguard-AU-Asset-allocation-report-2026Q3.pdf` (+ `.txt`) | Vanguard Australia | Asset allocation report, September quarter 2026: Figure 5b, 10-year nominal return percentiles, AUD | 30 September 2026 VCMM simulation (fetched 7 Dec 2026; design 141 phase 0b) |
| `Vanguard-AU-Asset-allocation-report-2026Q2.pdf` (+ `.txt`) | Vanguard Australia | The June quarter 2026 report it replaced, kept for the figures quoted before phase 0b | 31 May 2026 VCMM simulation (the report's closing methodology note says December 2025; the figure notes say 31 May 2026) |
| `Vanguard-US-VCMM-10yr-2026-09-30.pdf`, `Vanguard-US-VCMM-30yr-2026-09-30.pdf` (+ `.txt`) | Vanguard | VCMM forecasts page printed to PDF (by hand, 7 Dec 2026) with the Table view at each horizon: 10- and 30-year percentiles (5th–95th) and median volatility, nominal, USD. The live page draws the table by script, so a saved HTML copy has only the commentary. | September 30, 2026 VCMM run (page dated October 21, 2026) |
| `BlackRock-CMA-2026.xlsx` | BlackRock Investment Institute | CMA workbook, sheet "Starting point" (the headline scenario), expected returns by horizon | August 2026, data as of 30 June 2026 |
| `BlackRock-CMA-page-2026.html` (+ `.txt`) | BlackRock | The CMA page: return definitions ("geometric", "gross of fees") | August 2026 |
| `MSCI-USA-Index-USD-factsheet.pdf` (+ `.txt`) | MSCI | MSCI USA Index factsheet | Aug 31, 2026 |
| `MSCI-World-ex-USA-Index-USD-factsheet.pdf` (+ `.txt`) | MSCI | MSCI World ex USA Index factsheet | Aug 31, 2026 |
| `MSCI-Australia-Index-AUD-factsheet.pdf` (+ `.txt`) | MSCI | MSCI Australia Index factsheet | Aug 31, 2026 |
| `MSCI-World-ex-Australia-Index-AUD-factsheet.pdf` (+ `.txt`) | MSCI | MSCI World ex Australia Index (AUD) factsheet | Aug 31, 2026 |
| `JPM-LTCMA-2026-full-report.pdf` (+ `.txt`) | J.P. Morgan Asset Management | 2026 Long-Term Capital Market Assumptions, full report; horizon 10–15 years | estimates as of September 30, 2025 (downloaded by hand, 10 Sep 2026) |
| `JPM-LTCMA-2026-matrix-USD.xlsx` | J.P. Morgan Asset Management | "2026 Long-Term Capital Market Assumptions – USD" assumptions matrix | as above |
| `JPM-LTCMA-2026-matrix-AUD.xlsx` | J.P. Morgan Asset Management | "2026 Long-Term Capital Market Assumptions – AUD" assumptions matrix | as above |
| `FRED-DGS5-latest.csv`, `FRED-DFEDTARU-latest.csv`, `FRED-DFEDTARL-latest.csv` | Federal Reserve Board via FRED | US 5-year Treasury constant-maturity yield; Fed funds target range, upper and lower bound; daily | fetched 7 Dec 2026 (last values 3 Dec / 6 Dec 2026) |
| `RBA-F2-government-bond-yields-latest.csv` | Reserve Bank of Australia | Table F2, Australian Government 2/3/5/10-year and indexed bond yields, daily | published 4 Dec 2026 (last value 2 Dec 2026) |
| `RBA-F1-cash-rate-daily-latest.csv`, `RBA-F1.1-cash-rate-latest.csv` | Reserve Bank of Australia | Tables F1 (daily) and F1.1 (monthly average): the cash rate target | published 1–4 Dec 2026 |
| `RBA-F11.1-exchange-rates-latest.csv` | Reserve Bank of Australia | Table F11.1, exchange rates, daily (FXRUSD: A\$1 in US dollars, WM/Reuters 4pm Sydney) | published 7 Dec 2026 (last value 7 Dec 2026) |

## Figures taken from them

### Total returns, 10-year, geometric, nominal

| market (model key) | index | Vanguard | BlackRock | J.P. Morgan |
|---|---|---|---|---|
| US — `usEquityGrowthRate` (USD) | MSCI USA | 5.8% (median, 30 Sep 2026 run)* | 8.97% | 6.7% (U.S. Large Cap) |
| Developed ex-US — `intlExUsEquityGrowthRate` (USD) | MSCI World ex-US | 6.3% (median, 30 Sep 2026 run)* | 7.77% | 7.5% (EAFE Equity)† |
| Australia — `auEquityGrowthRate` (AUD) | MSCI Australia | 6.3% (median, 30 Sep 2026 run)§ | 6.87% | 7.0% (Australian Equity) |
| International ex-AU — `intlExAuEquityGrowthRate` (AUD) | MSCI World ex Australia | 6.8% (median, "Global Equity (unhedged)", 30 Sep 2026 run)§ | 9.00% | no ex-Australia row‡ |

† EAFE is J.P. Morgan's nearest developed-ex-US row; it omits Canada (about 8% of MSCI
World ex-US). ‡ The AUD matrix has no world-ex-Australia equity row. Its nearest unhedged
row is AC World Equity at 6.5%, which also holds emerging markets (about 10%) and Australia
itself (about 2%); "Developed World Equity hedged" (7.3%) is hedged, the wrong basis.

**Reading the J.P. Morgan matrices.** Each row's four value columns (C–F) run in the
REVERSE order of the stacked labels in B5–B8: C = Compound Return 2026, D = Arithmetic
Return 2026, E = Annualized Volatility, F = Compound Return 2025. Two checks confirm it:
arithmetic ≈ compound + σ²/2 (U.S. Large Cap 6.7 + 1.36 ≈ 7.94; EAFE 7.5 + 1.55 ≈ 8.90),
and F reproduces the 2025 edition's EAFE 8.1%. The report's own printed matrix agrees
(EAFE 7.50 / 8.90 / 17.63 / 8.10). A search-result summary quoting "EAFE 7.4%" was wrong.
The COMPOUND column is the one used — the same basis as BlackRock's geometric figures and
Vanguard's annualised medians.

\* Design 141 Q6 (7 Dec 2026): the 50th percentile of Vanguard's 30 Sep 2026 run, from the
10-year table in `Vanguard-US-VCMM-10yr-2026-09-30.txt` ("U.S. equities" and "Developed
markets ex-U.S. equities (unhedged)"). Until then these cells held the midpoint of the June
page's ranges (4.2%–6.2% → 5.2%; 4.5%–6.5% → 5.5%): that page published ranges only, and the
midpoint was OUR computation, not a median Vanguard published. Vanguard's US index is the
MSCI US Broad Market Index, the nearest to MSCI USA.

§ Design 141 phase 0b (7 Dec 2026): Vanguard Australia's September quarter 2026 report, Figure
5b (30 Sep 2026 VCMM run), so both Vanguard runs now date from 30 Sep 2026. The June quarter
report (31 May 2026 run) gave 6.2% and 5.9%.

BlackRock's figures are the 10-year column of the "Starting point" sheet, rounded here to
two places; the workbook holds them to full precision. Its "Post-tax" sheets carry
different numbers (e.g. 7.00% for World ex-US) and are not used.

### Dividend yields — MSCI factsheets, Aug 31, 2026, "Div Yld (%)"

| market (model key) | index | yield |
|---|---|---|
| US — `usEquityDividendYield` | MSCI USA | 1.10% |
| Developed ex-US — `intlExUsEquityDividendYield` | MSCI World ex USA | 2.53% |
| Australia — `auEquityDividendYield` | MSCI Australia | 3.43% (cash yield; franking is applied by the AU dividend handler) |
| International ex-AU — `intlExAuEquityDividendYield` | MSCI World ex Australia (AUD) | 1.47% |

## Adopted defaults (design 99 P5b, 10 Sep 2026; US and developed ex-US refreshed by design 141 Q6, the AUD markets by phase 0b, 7 Dec 2026)

Total = the equal-weighted mean of the providers above, rounded to 0.1% — the precision
the sources publish at (BlackRock's workbook carries more digits, not more certainty).
International ex-AU averages Vanguard and BlackRock only: J.P. Morgan has no
world-ex-Australia row, and its AC World row (with EM and Australia in it) was not used
as a proxy (user decision). Yields are MSCI's, to the 0.01% MSCI publishes.

| market | mean | total | yield | price (taxable lot = total − yield) |
|---|---|---|---|---|
| US | (5.8 + 8.968 + 6.7) / 3 = 7.156 | **7.2%** | **1.10%** | 6.10% |
| Developed ex-US | (6.3 + 7.768 + 7.5) / 3 = 7.189 | **7.2%** | **2.53%** | 4.67% |
| Australia | (6.3 + 6.873 + 7.0) / 3 = 6.724 | **6.7%** | **3.43%** | 3.27% |
| International ex-AU | (6.8 + 9.002) / 2 = 7.901 | **7.9%** | **1.47%** | 6.43% |

Previous defaults: 7% total everywhere; yields US 2%, AU 4%, ex-US 2%, ex-AU 2%. Before
design 141 Q6: US 7.0% ((5.2 + 8.968 + 6.7) / 3 = 6.956) and developed ex-US 6.9%
((5.5 + 7.768 + 7.5) / 3 = 6.923). Before phase 0b: Australia (6.2 + 6.873 + 7.0) / 3 = 6.691,
also 6.7%; international ex-AU (5.9 + 9.002) / 2 = 7.451, 7.5%.

### Vanguard 10- vs 30-year medians (design 141 phase 1 input, 7 Dec 2026)
From the two September 30, 2026 PDFs, 50th percentile, nominal, USD. "Years 11–30" is OUR
computation, the forward rate the pair implies: ((1 + r30)^30 / (1 + r10)^10)^(1/20) − 1.

| asset class (Vanguard row) | 10 y | 30 y | years 11–30 |
|---|--:|--:|--:|
| U.S. equities | 5.8% | 5.9% | 6.0% |
| Developed markets ex-U.S. equities (unhedged) | 6.3% | 7.2% | 7.6% |
| U.S. Treasury bonds | 5.5% | 4.7% | 4.3% |
| U.S. TIPS (Bloomberg 1–10 y) | 4.4% | 3.8% | 3.5% |
| U.S. cash | 3.7% | 3.3% | 3.1% |
| U.S. inflation | 2.0% | 2.0% | 2.0% |

This run also publishes a 10-year **median** for U.S. equities (5.8%), where the June page gave
only a range. Design 141 Q6 took both 10-year medians into the adopted defaults above.

### Long-run defaults (design 141 phase 1b, 7 Dec 2026)
The rule (owner's decision, 7 Dec 2026): a blank `<market>LongRunReturn` is the near-term
total plus `longRunChange` = the mean, over the providers that publish a 30-year figure, of
(that provider's years-11–30 forward − its own 10-year figure). Taking each provider's CHANGE
keeps one provider mix in both values. The mean of the forwards themselves (design 141 §4.5
as first written) would mix a change of providers into the term structure: J.P. Morgan
publishes no 30-year figure, and Vanguard none in AUD. International ex-AU would then have
RISEN from 7.5% to 8.7%, although BlackRock, its only long-run source, has it falling.

BlackRock: the "Starting point" sheet of `BlackRock-CMA-2026.xlsx`, column G (10 year) and
K (30 year), full precision. Vanguard: the 30 Sep 2026 tables above. Forward =
((1 + r30)^30 / (1 + r10)^10)^(1/20) − 1.

| market | provider: 10 y → 30 y → years 11–30, change | mean change | near (above) | long = near + change | adopted |
|---|---|--:|--:|--:|--:|
| US | Vanguard 5.8 → 5.9 → 5.950, +0.150; BlackRock 8.968 → 8.435 → 8.170, −0.798 | −0.324 | 7.156 | 6.832 | **6.8%** (−0.4) |
| Developed ex-US | Vanguard 6.3 → 7.2 → 7.653, +1.353; BlackRock 7.768 → 8.660 → 9.109, +1.341 | +1.347 | 7.189 | 8.536 | **8.5%** (+1.3) |
| Australia (AUD) | BlackRock 6.873 → 6.860 → 6.853, −0.020 | −0.020 | 6.724 | 6.704 | **6.7%** (0) |
| International ex-AU (AUD) | BlackRock 9.002 → 8.830 → 8.744, −0.258 | −0.258 | 7.901 | 7.643 | **7.6%** (−0.3) |

`longRunChange` in `market-returns.js` is the adopted long run less the adopted near term
(rounded figures), so a library plan lands exactly on the adopted value. A plan that sets
its own near-term total but no long run gets its own figure plus the same change.

### Starting rates and long-run bond and cash levels (design 141 phase 2, 7 Dec 2026)
The model's fixed-income level is the 5-year point of the curve, and its "Prime" is the policy
rate (Fed funds, the RBA cash rate). Each gets a start (today) and a long-run level it decays
to at `yieldCurveReversionSpeed` (default 0.3: e^(−0.3·t) of the gap remains after t years).

**Starts: today's rates.**

| rate (param) | figure | source |
|---|--:|---|
| US 5-year (`usFixedIncomeStartRate`) | 4.92% | FRED DGS5, 3 Dec 2026 |
| US policy (`usPrimeStartRate`) | 3.875% | FRED DFEDTARL / DFEDTARU, 3.75–4.00%, midpoint, 6 Dec 2026 |
| AU 5-year (`auFixedIncomeStartRate`) | 4.59% | RBA F2 FCMYGBAG5D, 2 Dec 2026 |
| AU policy (`auPrimeStartRate`) | 4.85% | RBA F1 cash rate target, set 4 Nov 2026 |

**Long-run levels (adopted with the user, 7 Dec 2026).**

| rate (param) | adopted | basis |
|---|--:|---|
| US policy (`usPrimeRate`) | 3.0% | J.P. Morgan 2026 cycle-neutral USD cash 2.9% (full report Exhibit 4A); Vanguard years 11–30 U.S. cash 3.1% (table above). Mean. |
| US 5-year (`fixedIncomeInterestRate`) | 4.2% | Vanguard years 11–30 U.S. Treasury bonds 4.3%; J.P. Morgan U.S. Intermediate Treasuries 4.0% over 10–15 years, backed out to 4.1% (below). Mean. J.P. Morgan's cycle-neutral 10-year is 4.1%, with 120 bps of term premium over cash. |
| AU policy (`auPrimeRate`) | 3.65% | Backed out (below) of J.P. Morgan AUD Australian Cash 3.4% (10–15 years from 30 Sep 2025, cash then 3.60%) → 3.33%, and Vanguard Australia's 10-year Australian Cash median 4.1% (Figure 5b, from 30 Jun 2026, cash then 4.35%) → 3.98%. Mean 3.657. Phase 0b re-checked it on the September quarter report: 4.2% from 30 Sep 2026, when the cash target rose to 4.60% that day → 4.01%, mean 3.672; at the 0.05 precision adopted here, unchanged. |
| AU 5-year (`auFixedIncomeInterestRate`) | 4.8% | No provider publishes an AU long-run yield. AU long-run cash 3.65% plus the US cash-to-Treasury term premium of about 1.2 pp (J.P. Morgan 2.9 → 4.1; Vanguard 3.1 → 4.3). |

**The back-out.** A horizon cash return is the average rate over the horizon. Under the model's
decay, the average over H years is L + f(H)·(S − L), with S the rate on the forecast's date
and f(H) = (1 − e^(−0.3H)) / (0.3H): f(10) = 0.317, f(12.5) = 0.260. So L = (F − f·S) / (1 − f).

It does not work for bonds. A bond index return also carries roll-down and the price gain as
yields fall, so Vanguard's 10-year Treasury median of 5.5% backs out to 6.1%, 1.8 pp above
Vanguard's own years 11–30 Treasury figure (4.3%). The US 5-year back-out of J.P. Morgan's 4.0% (→ 4.1%) is kept
only as a cross-check on Vanguard's direct years 11–30 figure.

**What was looked for and not found.** The 2026 LTCMA's cycle-neutral yields (Exhibit 4A)
cover USD, GBP, EUR and JPY only; the AUD matrix gives horizon returns, not cycle-neutral
yields. Vanguard Australia publishes 10-year figures only (no 30-year).

### Inflation: today's rate and the long-run anchor (design 141 phase 3, 7 Dec 2026)
Each country's inflation-rate param is the long-run anchor; `<us|au>InflationStartRate` is
today's rate. The gap decays at the inflation process's own autocorrelation,
ρ(t) = w·e^(−k_g·t) + (1 − w)·e^(−k·t), with the defaults w 0.4, k_g 0.1, k 0.33 (design 103
§10). About half the gap remains after 3 years and a sixth after 10.

**Starts: today's rates.**

| param | figure | source |
|---|--:|---|
| `usInflationStartRate` | 3.74% | FRED CPIAUCNS (CPI-U, all items, not seasonally adjusted), Sep 2026 336.940 / Sep 2025 324.800 − 1 = 3.738%. Sep is the latest clean 12-month change: Oct 2025 has no index (the 2025 shutdown), so Oct 2026 has no year-on-year figure. |
| `auInflationStartRate` | 3.9% | RBA G1 GCPIAGYP (ABS CPI, all groups, year-ended), Sep 2026 quarter, published 29 Oct 2026 |

**Long-run anchors (owner's decision, 7 Dec 2026).**

| param | adopted | basis |
|---|--:|---|
| `inflationRate` (US) | 2.3% | Vanguard 30-year U.S. inflation median 2.0% (30 Sep 2026; its 10-year is also 2.0%, table above); J.P. Morgan 2026 LTCMA U.S. inflation 2.5% (10–15 years, Exhibit 2, as of 30 Sep 2025). Mean 2.25%, rounded to 2.3%. |
| `inflationRate` (AU-only plan), `auInflationRate` | 2.7% | Vanguard Australia 10-year Australian inflation median 2.7% (Figure 5b, 31 May 2026 VCMM); J.P. Morgan 2026 LTCMA Australia inflation 2.7% (Exhibit 2). |

BlackRock's 2026 workbook publishes no inflation figure. Before design 141 both anchors were 3%.

**A finding: the model's first decade runs above the forecasters'.** At the defaults, the
model's expected mean inflation is anchor + gap × mean ρ: mean ρ is 0.428 over 10 years and
0.187 over 30. That gives US 2.92% over 10 years and 2.57% over 30, against Vanguard's 2.0% and
2.0% and J.P. Morgan's 2.5%. AU comes out at 3.21% and 2.92%, against 2.7%. The forecasters'
horizon figures already include today's starting point, so they expect a faster return to the
anchor than the post-war record the process is fitted to. Backing the anchor out of the
horizon figures, as was done for AU cash, would put the US anchor near 1.6%, below the Fed's
own target, so the owner kept the sourced anchors and the process's own speed. The effect: a
plan's real returns over the first decade are somewhat lower than the forecasters' nominal
returns less their own inflation.

### USD/AUD: today's rate and the long run (design 141 phase 4, 7 Dec 2026)
`exchangeRateUsdToAud` stays today's rate S; `fxLongRunRateUsdAud` is the long run L, in the
plan's first-year prices. The rate's expected path is S · PPP(t) · exp(ln(L/S) · (1 − e^(−k·t))),
k = `fxReversionSpeed` 0.114 (half the gap in 6.1 years), PPP(t) the model's AU/US price ratio
(design 122). Owner's decisions, 7 Dec 2026: today's rate stays the param every base-year
conversion uses; the long run is the mean of the two sources below; the start moves to today;
Monte Carlo draws the long run (Normal, σ 0.15), not the start.

**Start: today's rate.** RBA F11.1 FXRUSD, 7 Dec 2026: A\$1 = US\$0.6578, so USD/AUD 1.5202,
adopted as **1.52** (was 1.55).

**Long run: each forecaster's view, backed out under the model's own path.** A forecaster's
nominal rate at a horizon already includes its own view of the inflation gap. The model adds
its own PPP drift on top of L, so L is solved from target = L · PPP(t) · (S/L)^(e^(−k·t)), with
PPP(t) at the default anchors and inflation starts (US 2.3%, AU 2.7%; 3.74% / 3.9% today),
from a 1 Jan 2027 start. `node scripts/lab/fx-long-run.mjs` reproduces the table;
`FX_LONG_RUN_SOURCES` and test FXL-12 pin it.

| source | the figure | nominal USD/AUD at horizon | t (years) | model PPP(t) | L |
|---|---|--:|--:|--:|--:|
| J.P. Morgan 2026 LTCMA, Exhibit 4B (as of 30 Sep 2025) | AUD terminal spot "10–15 years out" 0.70 (spot then 0.6588; 2025 edition 0.71) | 1/0.70 = 1.4286, at the horizon's middle, 31 Mar 2038 | 11.25 | 1.0338 | 1.3322 |
| BlackRock CMA, Aug 2026, "Starting point" (data 30 Jun 2026) | US large cap (MSCI USA), 30-year: 8.7364% in AUD, 8.4352% in USD, so USD/AUD rises 0.278% a year (0.305% over 10 years) | 1.4558 (RBA, 30 Jun 2026: 0.6869) × 1.002778^30 = 1.5821, June 2056 | 29.5 | 1.1071 | 1.4259 |
| | | | | mean | **1.379 → 1.38** |

- **Both put today's dollar above its long run.** J.P. Morgan says so directly ("we believe
  it remains about 10% overvalued in trade-weighted terms"). BlackRock's dollar still rises
  in nominal terms, but by less than the model's parity drift (0.35% a year over 30 years),
  so its implied long run in first-year prices is also below today. BlackRock's drift is
  close to the AU–US cash-rate gap (4.11% − 3.66% at 10 years), the interest-parity reading,
  with no fair-value view.
- **J.P. Morgan's figure leans harder on the decay.** At 11.25 years 28% of today's gap is
  still open at k = 0.114, so its L lies further from today than its target does. At the
  whole-series k of 0.072 the two would give 1.28 and 1.42 (mean 1.35).
- **Not used.** Vanguard's dollar index (−0.5% a year over 30 years, 30 Sep 2026) is a basket
  of five currencies, the AUD one of them, not the pair. Vanguard Australia publishes no
  currency forecast.

**The currency overlay (design 120) nets the expected move out.** The ex-AU sleeve's AUD
total is the forecasters' unhedged figure, which already includes their currency view, so
the overlay applies the move to the local return (1 + g)/(1 + e) − 1, where e is the year's
expected move from the long-run shift. An unhedged lot then expects the AUD total, and a
hedged one the local return plus carry. Gold, a USD price, keeps the whole move.

### Shiller CAPE and the subsequent real return (design 141 phases 0–1, 7 Dec 2026)
Input for the `VALUATION` basis (design 141 §4.3). Source: Shiller's `ie_data.xls`, fetched
from shillerdata.com on 7 Dec 2026 and converted to
`docs/economic-shocks/data/Shiller-SP500-monthly.csv` by `docs/economic-shocks/fetch-sources.sh`.
The file runs 1871-01 to 2026-12, with earnings and dividends to 2026-09. Prices are monthly
averages. The last months are Shiller's provisional figures, and 2026-12 is a partial month.
Computed by `node scripts/lab/cape-horizon.mjs`. Re-run it when the file is refreshed, then
update this table and `CAPE_FIT` in `src/finance/economic-regimes/market-returns.js`. The
test `tests/unit/cape-fit.test.mjs` fails until the three agree.

**Method.** CAPE is Shiller's own published column (P/E10, the workbook's "CAPE"), not a
re-derivation. The owner chose it on 7 Dec 2026: for the latest months it divides the latest
price by the latest earnings available, so the starting CAPE includes the Oct–Nov 2026 fall.
The return is the annualised real total return (`real_total_return_price`, dividends
reinvested) over the next h years. OLS: r = a + b · ln CAPE, with every month where both
exist as a start. The starts are monthly and overlap, so the independent evidence is about
n / 12h windows, not n.

| h | sample (start months) | n | a | b | R² | fitted at CAPE 38.3 |
|--:|---|--:|--:|--:|--:|--:|
| 10 y | 1881-01 .. 2016-12 | 1632 | 0.2458 | −0.0651 | 0.25 | 0.8% |
| 20 y | 1881-01 .. 2006-12 | 1512 | 0.1905 | −0.0462 | 0.38 | 2.2% |
| 30 y | 1881-01 .. 1996-12 | 1392 | 0.1200 | −0.0206 | 0.19 | 4.5% |
| 40 y | 1881-01 .. 1986-12 | 1272 | 0.1515 | −0.0326 | 0.61 | 3.3% |

**Starting CAPE: 38.3 at 2026-12** (Shiller's latest month). For 2026-09, the last month
with reported earnings, he gives 40.3. Our own re-derivation (the trailing 120-month mean of
his real earnings) gave 40.0 there. Earlier peaks on his column: 1929-09 32.6, 1999-12 44.2,
2021-12 38.3.

**By band** (median real return, % a year, [start months, distinct decades]): starts above
CAPE 30 were followed by −1.1% over 10 years [57, 3] and 4.3% over 20 [57, 3]. Over 30 and
40 years there are only 2 such starts, from 1 decade, so the band says nothing there. All
starts: 6.6% (10 y), 6.5% (20 y), 6.6% (30 y), 6.4% (40 y).

On the earlier file (to 2024-09, earnings to 2024-06), the 10-year fit gave about 0.0% at
CAPE 40 with R² 0.28.

## Volatility and correlation (design 90 §7.4, 11 Sep 2026)

`DEFAULT_EQUITY_BETA` / `DEFAULT_EQUITY_IDIO` (`src/finance/economic-regimes/rate-keys.js`)
and the factor volatility `equityReturnVol`. Used only when Stochastic Equity Returns is on.

**Model.** One factor, defined as the US market. Each market keeps its own volatility σ
and its correlation ρ with the US: β = ρ·σ / σ_F and σ_idio = σ·√(1 − ρ²), so the market's
variance is σ² and its correlation with the US is ρ exactly. Two non-US markets correlate
only through the US (ρ₁·ρ₂).

**Decisions (user):** the equal-weighted mean of the providers where both publish a
volatility (the P5b rule); correlations from the matrices; factor vol kept at 0.18.

| input | J.P. Morgan 2026 LTCMA | BlackRock CMA ("Starting point") | used |
|---|---|---|---|
| US vol (the factor), USD | U.S. Large Cap 16.47% | US large cap, USD block, 19.35% | mean 17.91% → **0.18** |
| Developed ex-US vol, USD | EAFE 17.63% | Global ex-US (MSCI World ex-US) 17.57% | **17.60%** |
| Developed ex-US ρ with US | EAFE ~ U.S. Large Cap 0.8745 (USD matrix) | — (correlations only to its own reference) | **0.8745** |
| Australia vol, AUD | Australian Equity 14.33% | Australia large cap, AUD block, 15.81% | **15.07%** |
| Australia ρ with US | Australian Equity ~ U.S. Large Cap 0.5105 (AUD matrix) | — | **0.5105** |
| Intl ex-AU vol, AUD | no world-ex-Australia row | Global ex-Australia (MSCI World ex Australia) 14.72% | **14.72%** |
| Intl ex-AU ρ with US | — | US large cap ~ Global ex-Australia 0.9904 (AUD block) | **0.9904** |

BlackRock's "Correlation" columns are to two references per currency block (Government
bonds, Equities); in the AUD block the Equities reference is MSCI World ex Australia (its
own row reads 1.0), which is what makes the ex-AU row usable. J.P. Morgan's matrices hold a
full lower-triangle correlation matrix (columns G onward, in row order); the volatility is
column E.

| market | β = ρσ/0.18 | σ_idio = σ√(1−ρ²) | adopted β / σ_idio |
|---|---|---|---|
| US | 1 | 0 | **1.00 / 0** |
| Developed ex-US | 0.8549 | 0.0854 | **0.85 / 8.5%** |
| Australia | 0.4275 | 0.1296 | **0.43 / 13.0%** |
| Intl ex-AU | 0.8102 | 0.0203 | **0.81 / 2.0%** |

Implied AU ~ ex-AU correlation 0.51 (BlackRock: 0.52). Previous defaults: β US 1.0 / ex-US
0.85 / ex-AU 0.95 / AU 0.8, all idio 0 — unsourced, and unable to disperse.

## Super's equity market mix (design 99 P5c, 11 Sep 2026)

`DEFAULT_EQUITY_MARKET_MIX_BY_ROLE` (`src/finance/holdings/default-allocations.js`): the
split an un-authored SUPER account bootstraps across `EQUITY_AU` / `EQUITY_INTL_EX_AU`.

**Decisions (user):** equity split only — super stays 100% equity, and the ~19% of a
MySuper fund in cash and fixed income is not modelled. SUPER only — an AU brokerage keeps
its domestic default (APRA describes funds, not a person's own holdings). No lifecycle
glide.

### Files

| file | publisher | what | as of |
|---|---|---|---|
| `APRA-Quarterly-superannuation-industry-publication-2026-06.xlsx` | APRA | Quarterly Superannuation Industry Publication; **Table 9a "MySuper asset allocation"** (entities with more than six members, effective exposure) and Table 9 (whole industry) | June 2026 (published Sep 2026) |
| `APRA-Quarterly-MySuper-statistics-2020-09-to-2026-06.xlsx` | APRA | Quarterly MySuper statistics; Table 1b lifecycle-stage benchmark allocations | Sep 2020 – Jun 2026 |
| `APRA-Quarterly-superannuation-performance-statistics-2004-12-to-2026-06.xlsx` | APRA | Quarterly superannuation performance statistics; old Table 6a MySuper allocation | series ends Sep 2023 |
| `APRA-CPPP-2026-MySuper.xlsx` | APRA | 2026 Comprehensive Product Performance Package, MySuper; strategic growth allocation per product | 30 June 2026 |
| `APRA-Quarterly-superannuation-product-publication-performance-2026-06.xlsx` | APRA | Quarterly Superannuation Product Publication – Performance; Tables 8a–d per-product strategic sector allocation (not used) | June 2026 |

### Figures — Table 9a, June 2026, MySuper, \$ million

| row | \$m | % of investments |
|---|---|---|
| Australian listed equity | 285,914 | 22.4 |
| International listed equity (hedged) | 110,764 | 8.7 |
| International listed equity (unhedged) | 323,642 | 25.4 |
| Listed equity | 720,320 | 56.5 |
| Total investments | 1,274,343 | 100 |

International share of listed equity = (110,764 + 323,642) / 720,320 = 434,406 / 720,320 =
**0.6031 → 60.3%**; Australian 285,914 / 720,320 = 0.3969 → **39.7%**. Rounded to 0.1%, as
the P5b totals are. Hedged and unhedged are pooled: the engine applies no exchange-rate
effect to equity growth (see P5b's decisions above).

Counting unlisted equity too (AU 18,448; international 38,151 + 15,609) gives 61.6%
international — not used, because unlisted equity is not what `EQUITY_INTL_EX_AU` (MSCI
World ex Australia) prices. For context, not modelled: cash (net of the FX-derivative
rows) + fixed income incl. private debt = 18.9%; everything else (equity, property,
infrastructure, alternatives, commodities) = 81.1%.

### Not used, and why

- **Quarterly MySuper statistics, Table 1a** — no product-level allocation targets in
  any quarter. APRA exempted single-strategy MySuper products from SRS 533.0.
- **Table 1b** (lifecycle-stage benchmarks, weighted by stage assets): 55.2% international
  of listed equity. Lifecycle products only (\$515bn), and targets, not holdings — the
  exempted single-strategy products include some of the largest funds.
- **Performance statistics Table 6a / 1d** — "This series has been superseded"; the
  series ends September 2023 (SRS 530.0 revoked, replaced by SRS 550.0).
- **CPPP** — one strategic *growth* percentage per product, no AU/international split.
  Single-strategy products (\$818.5bn): 75.0% growth, asset-weighted.

## Routes

| family | route |
|---|---|
| **Vanguard** | `fund-docs.vanguard.com/AU-Vanguard_Asset_allocation_report.pdf` (always the latest quarter — rename on fetch) and the US VCMM page (HTML; ranges in the prose). Both fetch headlessly. |
| **BlackRock** | the "Download the CMA data" workbook, `blackrock-capital-market-assumptions.xlsx`. Read with the standard library (`zipfile` + the shared-strings table); `openpyxl` is not installed and not needed. |
| **MSCI** | `msci.com/documents/10199/255599/<index-slug>.pdf`; the AUD World ex Australia sheet lives under `msci.com/resources/factsheets/index_fact_sheet/`. The "Div Yld (%)" value sits on the index's own row a few lines below the header — not on the header line. |
| **FRED, RBA** (starting rates) | `fetch-sources.sh`, plainly: FRED drops the connection and the RBA returns 403 for a browser user agent, and both serve curl's own. RBA tables are `rba.gov.au/statistics/tables/csv/<table>-data.csv` (f1 daily, f1.1 monthly, f2 bond yields). |
| **J.P. Morgan** | **manual.** The LTCMA landing page renders its downloads with JavaScript, and the direct full-report URL returns a genuine 404. Download from `am.jpmorgan.com/.../portfolio-insights/ltcma/` in a browser and save as `JPM-LTCMA-2026-full-report.pdf`, `JPM-LTCMA-2026-matrix-USD.{pdf,xlsx}`, `JPM-LTCMA-2026-matrix-AUD.{pdf,xlsx}`. |

# Economic-shock sources — provenance

The shock library (`src/finance/economic-shocks/shock-library.js`) asserts specific
numbers about specific historical episodes: how deep the S&P fell, how long it ground,
how far the Fed cut, how much the curve twisted, what happened to the AUD. Those numbers
are the *calibration*, so they get the same treatment as tax law
(`docs/us-tax/SOURCES.md`, and the rule in design 94 §8.1): **fetch the source onto disk
first, then cite it**. Nothing in the library or in `README.md` is quoted from memory.

Everything here has a scripted route. Re-fetch with:

```
docs/economic-shocks/fetch-sources.sh          # into data/
node scripts/probes/measure-shock-history.mjs --write   # regenerate MEASUREMENTS.md
```

## Routes

| family | filename pattern | route |
|---|---|---|
| **FRED** (Federal Reserve Bank of St. Louis) | `FRED-<series-id>.csv` | `https://fred.stlouisfed.org/graph/fredgraph.csv?id=<series-id>` — no key needed, returns CSV, follows redirects. A bad id returns **200 with an HTML error page**, not a 404-ish CSV, so check the first data row after fetching. |
| **RBA** | `RBA-<table>-<name>.csv` | `https://www.rba.gov.au/statistics/tables/csv/<table>-data.csv`. Serves a UTF-8 BOM and ~10 header rows before the data. |
| **NBER** | `NBER-*.txt` | The reference-date page is HTML; `nber-to-txt.py` flattens the table. |
| **MeasuringWorth** | `MeasuringWorth-gold-annual-<y0>-<y1>.csv` | POST `https://www.measuringworth.com/datasets/gold/result.php` with `london=CHECKED&newyork=on&year_source=&year_result=`; the result is HTML, flattened by `measuringworth-gold-to-csv.py`. London = annual average of the daily PM fix. The default checkboxes also return the **official** US price (\$42.22 after 1973), which is not a market price — do not read that column. |
| **World Bank** | `WorldBank-CMO-gold-monthly.csv` | The Pink Sheet workbook `CMO-Historical-Data-Monthly.xlsx` from `thedocs.worldbank.org` (the URL embeds a release id and moves on republication; the stable landing page is worldbank.org/en/research/commodity-markets). `worldbank-cmo-gold-to-csv.py` reads the "Monthly Prices" sheet with the standard library only. Gold, US\$/troy oz, 1960-01 onward. The 2026 workbook rounds every price to whole dollars (the 2025 one carried cents), so refresh with `--append`: the history to 2025-12 stays at cents and only later months are added. Last fetched 7 Dec 2026 (to 2026-11; design 141 phase 0b). |
| **Shiller** | `Shiller-SP500-monthly.csv` | `shillerdata.com` serves the *Irrational Exuberance* workbook from a CDN blob URL (`img1.wsimg.com/blobby/go/e5e77e0b-.../downloads/<upload id>/ie_data.xls`). The upload id changes when Shiller republishes, and the bare `.../downloads/ie_data.xls` keeps serving an old copy, so take the current link from the site's page. Last fetched 7 Dec 2026 (data to 2026-12, earnings and dividends to 2026-09; design 141 phase 0). Legacy `.xls`, so the conversion needs `python3 -m pip install xlrd`; `shiller-to-csv.py` does it. The copy still mirrored at `econ.yale.edu/~shiller/data/ie_data.xls` is a year staler — prefer the CDN one. |

Two gotchas worth not rediscovering:

- **Blank cells in FRED daily CSVs are empty strings, not `.`** — and `Number('')` is `0`,
  not `NaN`. A naive parser silently reads market holidays as a zero index level, which
  turns every drawdown into −100 %. `measure-shock-history.mjs` rejects empty and zero.
- **`DEXUSAL` is USD per AUD; the model's `USD_AUD` is AUD per USD.** The two move in
  opposite directions. Every FX figure in `MEASUREMENTS.md` is printed in both.

## What each series is here for

### Equity

| series | what | used for |
|---|---|---|
| `Shiller-SP500-monthly.csv` | S&P 500 monthly average price, dividend per share, earnings, CPI and GS10, 1871– | the level-effect depths, and the **only** free long-history S&P **dividend** series — which is what `dividendAdjustment` is calibrated against |
| `FRED-SPASTT01USM661N` | OECD share prices, United States, monthly | the US half of the US-vs-AU asymmetry |
| `FRED-SPASTT01AUM661N` | OECD share prices, Australia, monthly | the AU half. Same methodology as the US series, which is the whole point: it makes `EQUITY_AU −0.18` vs `EQUITY_US −0.35` a like-for-like claim rather than two indices talking past each other |
| `FRED-NASDAQCOM` | Nasdaq Composite, daily 1971– | the tech leg of the dot-com bust; the reason a broad-index preset understates what a concentrated holder felt |
| `FRED-VIXCLS` | CBOE VIX, daily 1990– | context for how violent an episode was. The model has no equity-vol knob, so this calibrates nothing — it is here to keep the FX-vol multipliers honest by comparison |
| `FRED-DIVIDEND` | BEA net corporate dividend payments, quarterly 1947– | economy-wide cross-check on the S&P payout cut |

### Prices

`FRED-CPIAUCSL` (US CPI-U, SA, 1947–), `FRED-CPIAUCNS` (NSA, 1913–),
`FRED-CPALTT01AUQ659N` (OECD CPI Australia, YoY). These set `inflationAdjustment` — and
they are what says a 1970s preset needs roughly **+5 pp over a 2.5 % baseline sustained
for years**, not a one-year spike.

The OECD Australian series (OECD MEI) **ends at 2025 Q1**. The bundled AU series (the AU
bootstrap's deflator and `HISTORICAL_MACRO.auInflation`) take the years it lacks from the
RBA's G1 index below, December quarter over December quarter (2025: 3.63 %). Since 2000 the
two agree within 0.12 points, the G1 index being rounded and rebased; only missing years are
taken from it (design 141 phase 0b). `tests/helpers/au-cpi-q4.js` makes the same splice for
the tests that check the bundled series against these CSVs.

### Rates and the term structure

| series | what | used for |
|---|---|---|
| `FRED-FEDFUNDS` | effective fed funds, monthly 1954– | the size of a policy cut/hike |
| `FRED-MPRIME`, `FRED-DPRIME` | bank prime loan rate | `PRIME_US`. The library moves policy rates on `PRIME_*` only (design 21 §18.4), so this is the series that preset field literally means |
| `FRED-MORTGAGE30US` | Freddie Mac 30-year fixed | the pass-through from policy to a household's loan rate |
| `FRED-DGS1/2/5/10/30` | Treasury constant maturity, daily | `yieldCurveTwist`, stated per tenor |
| `FRED-GS1`, `FRED-GS10` | monthly equivalents, 1953– | the pre-1962 and pre-1977 history the daily series do not cover |
| `FRED-FII10` | 10-year TIPS real yield (market yield on inflation-indexed constant maturity), monthly, 2003– | gold against the real rate (design 131 §2) |
| `FRED-T10Y2Y` | 10y−2y spread, daily 1976– | dating the inversion episodes |
| `RBA-G1-consumer-price-inflation` | AU CPI all groups, quarterly INDEX 1922– (series GCPIAG; quarter-end dates) | AU real returns (study gold-usefulness-2026 AUD view), and AU CPI after the OECD series ends (see Prices). The OECD `CPALTT01AUQ659N` above is year-on-year % only, not chainable. The RBA serves curl's own user agent, not a browser's. Last fetched 7 Dec 2026 (published 29 Oct 2026, to the September 2026 quarter) |
| `FRED-IR3TIB01AUM156N` | AU 3-month interbank, monthly 1968– | `PRIME_AU`, and the evidence that AU policy does **not** track the Fed one-for-one |
| `FRED-IRLTLT01AUM156N` | AU 10-year government bond yield, monthly 1969– | `FIXED_INCOME_AU` |
| `RBA-F1.1-money-market.csv` | RBA cash rate target and money-market yields | the authoritative AU policy rate; the FRED interbank series is a market proxy for it |

### FX

| series | what | used for |
|---|---|---|
| `FRED-DEXUSAL` | USD per AUD, daily 1971– | `fxAdjustment` and `fxVolAdjustment` for `USD_AUD`. **Only usable from 12 December 1983**, when the AUD floated — before that the rate was administered |
| `FRED-TWEXMMTH`, `FRED-DTWEXM` | trade-weighted USD vs major currencies, 1973–2019 | the 1970s "broad USD weakness" claim, which is a trade-weighted claim and does *not* transfer to a pegged AUD |

### Real estate

`FRED-CSUSHPINSA` (Case-Shiller US national) and `FRED-SFXRSA` (Case-Shiller San
Francisco) calibrate `SF_BAY_HOUSING_CRASH` — including the fact that the regional index
fell far further and recovered far later than the national one, which is why that preset
is scoped to a `market` rather than a country. `FRED-QUSN628BIS` / `QAUN628BIS` /
`QAUR628BIS` (BIS residential property prices) give the AU comparison, and say that
Australia had no GFC housing bust worth modelling.

### The 1890s — `RAILROAD_PANIC_1893`

The NBER Macrohistory Database (digitized from the NBER's pre-war research files) is the
only scripted monthly record of the 1890s, and FRED serves it under `M…NNBR` / `A…NNBR`
ids. Titles are FRED's; the page notes carry no units beyond "index" or "percent".

| series | what | used for |
|---|---|---|
| `FRED-M11005USM293NNBR` | American railroad stock prices, monthly 1855–1937 | the sector the bust was about. Railroads dominated the Cowles index, so it runs almost on top of Shiller's S&P — which is the evidence that the S&P depth IS the railroad depth |
| `FRED-M11016USM052NNBR`, `FRED-M13019USM156NNBR` | high-grade railroad bond prices and yields, 1857–1937 | `FIXED_INCOME_US` — and only the *surviving* grade; there is no default series |
| `FRED-M13002US35620M156NNBR` | NY commercial paper rates, 1857–1971 | `PRIME_US` in a decade with no central bank: the panic spike and the easy money after it |
| `FRED-M13001USM156NNBR` | call money rates, 1857–1970 | cross-check on the commercial-paper spike |
| `FRED-M04051USM324NNBR` | Snyder's general price level, 1860–1939 | `inflationAdjustment`. Preferred over Shiller's pre-1913 CPI, which is a wholesale splice and shows twice the deflation |
| `FRED-M1476AUSM027NNBR` | US monetary gold stock, 1878–1914 | context: the Treasury gold drain of 1893–96 |
| `FRED-M09028USM474NNBR` | number of business failures, monthly 1893– | context: how hard 1893 hit; starts in the crisis year, so it has no pre-crisis baseline |
| `FRED-A02082USA374NNBR` | miles of railroad built per year, 1831–1911 | the capex bust itself (−87 % peak to trough). Calibrates nothing — the model has no sector axis — but it is why the preset exists |
| `RBA-RDP1999-06-two-depressions.pdf` (+ `.txt`) | Fisher & Kent, *Two Depressions, One Banking Collapse*, RBA Research Discussion Paper 1999-06 | Australia's 1893: 13 trading banks suspended in five months; real GDP −10 % in 1892 and −7 % in 1893, not back to peak until 1899; retail prices −20 %+ over 1891–97. No share prices, so it supports the SIGN of every AU figure in the preset, never the magnitude. Route: `rba.gov.au/publications/rdp/1999/pdf/rdp1999-06.pdf`, flattened with `pdftotext -layout` |

`RAILROAD_PANIC_1873` uses the same files and needs none of its own. The NBER series all
start before 1860, and Shiller starts in 1871.

Not on disk, and therefore not in either preset: railroad mileage in receivership, bank
suspension counts for the US, and any pre-1900 non-US share-price index. FRED's NBER UK
share series were checked: British railway shares (`M11014GB00LONM324NNBR`) begin in 1887
and the industrial indices in 1919. The only 1870s UK series is consols (government bonds).

### Cycle dating

`NBER-business-cycle-dates.txt` and `FRED-USREC`. These fix the *duration* half of every
preset: NBER's peak-to-trough months are the outer bound on how long a recession-shaped
regime should hold at full strength.

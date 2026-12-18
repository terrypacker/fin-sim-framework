# AU tax sources — provenance for the root-level files

`docs/au-tax/ITAA-1936`, `ITAA-1997` and `SGAA-1992` are Federal Register of Legislation
compilations and carry their own compilation number and date in the text. `ato-forms/` has
its own `SOURCES.md`, and it explains the routes ATO material has to take: **`ato.gov.au`
returns 403 to every automated fetch**, so anything from the ATO arrives by hand.

This file covers the loose files at this level. `ato-hedging/` (TOFA hedging election,
MIT capital treatment, forex; design 120) has its own `SOURCES.md`.

| File | Source | Route |
|---|---|---|
| `ATO-TR-2008-1-Wash-Sale-Part-IVA.txt` | **TR 2008/1** *Income tax: application of Part IVA of the Income Tax Assessment Act 1936 to 'wash sale' arrangements* — the Commissioner's public ruling, 47 pages including the examples and Appendix 1's explanation. The authority behind design 94 §8.1d. | Downloaded by hand from the ATO Legal database as PDF, converted with `pdftotext -layout`. Text layer, verbatim; the ruling is two-column in places, so a `cut`-style column extract can interleave — read whole paragraphs. |
| `ATO-TA-2008-7-Wash-Sale-Part-IVA.txt` | **TA 2008/7** — the Taxpayer Alert. Kept alongside the ruling because it is the shorter statement of the same position and its worked example is TR 2008/1's Example 2. | Same route. |
| `EM-2003-NBTS-TOFA-Bill-No1.txt` | **Explanatory Memorandum** to the *New Business Tax System (Taxation of Financial Arrangements) Bill (No. 1) 2003*, circulated by authority of the Treasurer, 143 pages. Schedule 4 of the bill inserted Division 775 (forex). Kept for **para 2.304**: the s775-255 notional realisation "ensures that any gain or loss which accrued during the period of breach is brought to account upon re-entry". That settles design 147 Q11 (#881). Para 2.296 also lists the original paragraph (b) of "qualifying forex account" ("maintained with an ADI or similar institution"), which a later amendment removed (see the `ITAA-1997/` note below). | Downloaded by hand from the bill's ParlInfo page as PDF on 18 Dec 2026, converted with `pdftotext -layout`. The PDF isn't kept. Text layer, verbatim. |

Both arrived by hand because **`ato.gov.au` and AustLII return 403 to every automated
fetch** — there is no scripted path to ATO rulings, and there is no point rediscovering
that. Ask for the PDF.

## `TAA-1953/` — and the scripted route to the Federal Register (found 16 Sep 2026)

`TAA-1953/C2026C00393VOL02.txt` is the **Taxation Administration Act 1953**, Compilation
No. 226 (compilation date 27 August 2026), **volumes 1 and 2 of 4**:

* `C2026C00393VOL01.txt` — Parts I to V, sections 1 to 18, then Schedule 1 Chapter 2
  Parts 2-1 to 2-5 (sections 6-1 to 21-5). Carries **Part IIA, the general interest
  charge** — `s 8AAD` is the GIC rate (base rate + 7 points, the base being the RBA's
  90-day Bank Accepted Bill yield on the lag table in `8AAD(2)`).
* `C2026C00393VOL02.txt` — Schedule 1, Chapter 2, Part 2-10 to Chapter 4, Part 4-25,
  sections 45-1 to 298-110. Carries **Division 45 (PAYG instalments)** in full.

Both are relied on by design 107. Volumes 3 and 4 are not on disk; add them the same way
if a section outside those ranges is ever needed.

**`www.legislation.gov.au` is an Angular SPA and every human-looking URL returns the same
62 KB shell with a 200** — including the `/downloads` tab, which is why this looked blocked.
It is not. There is a working scripted route, in two steps:

1. **Find the current compilation** through the OData API, which is open and needs no key:

   ```sh
   # entity sets: Titles, Versions, Documents, …   (see /v1/$metadata)
   curl -s "https://api.prod.legislation.gov.au/v1/Versions?\$filter=titleId%20eq%20'C1953A00001'%20and%20isCurrent%20eq%20true"
   # → registerId C2026C00393, compilationNumber 226, start 2026-08-27
   curl -s "https://api.prod.legislation.gov.au/v1/Documents?\$filter=registerId%20eq%20'C2026C00393'"
   # → one row per (format, volumeNumber): Pdf vols 1-4, Word vols 1-4, one Epub
   ```

   `titleId` is the *principal Act's* id (`C1953A00001` = Act No. 1 of 1953), **not** the
   compilation id. ITAA 1997 is `C2004A00138`, ITAA 1936 is `C1936A00027`.

2. **Download the volume** from the public site, at a path the SPA builds client-side and
   which is therefore documented nowhere:

   ```
   https://www.legislation.gov.au/<titleId>/<start>/<retrospectiveStart>/text/<rect>/<format>/<volume>
   ```

   `start` and `retrospectiveStart` are the version dates as `YYYY-MM-DD` (both, even when
   identical); `text` is the literal word for a `type: "Primary"` document; `<rect>` is
   `original` unless `rectificationVersionNumber > 0`, in which case it is that number;
   `<format>` is lower-case (`pdf`); `<volume>` is omitted for single-volume titles. So:

   ```sh
   curl -sL -o TAA-vol2.pdf \
     "https://www.legislation.gov.au/C1953A00001/2026-08-27/2026-08-27/text/original/pdf/2"
   pdftotext -layout TAA-vol2.pdf TAA-1953/C2026C00393VOL02.txt
   ```

   A wrong path does **not** 404 — it returns the SPA shell as `text/html`. Always check
   `content_type` is `application/pdf` before converting, or you will `pdftotext` an HTML
   page and get an empty file.

**This does not contradict the ATO note above.** Two different sites: `ato.gov.au` (rulings,
guidance, rates) still 403s every automated fetch and still arrives by hand. The Federal
Register of Legislation (Acts and Regulations) is scriptable by the route above.

## `SISA-1993/` and `SISR-1994/` — added 27 Sep 2026 (design 115)

| directory | instrument | compilation |
|---|---|---|
| `SISA-1993/C2026C00361VOL0{1,2}.txt` | *Superannuation Industry (Supervision) Act 1993*, titleId `C2004A04633` | No. 131, compilation date 10 Aug 2026 |
| `SISR-1994/F2026C00541VOL0{1,2}.txt` | *Superannuation Industry (Supervision) Regulations 1994*, titleId `F1996B00580` | No. 159, compilation date 1 Jul 2026, **rectification version 1** |

Both by the scripted route above. The Regulations' current version has
`rectificationVersionNumber: 1`, so its `<rect>` segment is `1`, not `original`:
`https://www.legislation.gov.au/F1996B00580/2026-07-01/2026-07-01/text/1/pdf/<vol>`.

Cited by design 115: SIS Act **s17A** (an SMSF's members are its trustees or its corporate
trustee's directors), **s62A** (the collectables head of power), SIS Regs **reg 13.18AA**
(the collectables list — coins are on it, bullion is not), and ITAA 1997 **s295-95(2)–(4)**
(already on disk: central management and control ordinarily in Australia, 2-year absence).

## `MSBA-1991/` and `MSB-Trust-Deed/` — added 5 Oct 2026 (design 119)

| directory | instrument | compilation |
|---|---|---|
| `MSBA-1991/C2022C00261.txt` | *Military Superannuation and Benefits Act 1991*, titleId `C2004A04210` | No. 27, compilation date 28 Sep 2022 |
| `MSB-Trust-Deed/F2022C00514.txt` | *Military Superannuation and Benefits Trust Deed*, titleId `F2005B00244` (the MSBS Rules are its Schedule) | No. 19, compilation date 8 Apr 2022 |

Both by the scripted route above, single volume, `original`. Both were `isCurrent` on
5 Oct 2026. The Trust Deed is the instrument that holds the benefit rules: contributions
(rr 4, 10), benefits on retirement (rr 12–14), preserved benefits (rr 49–53), pension
indexation (r 56), unfunded preserved benefit indexation (r 61A), and the formulas in
Schedules 3, 5, 7 and 8.

## `csc-msbs/` — CSC's MilitarySuper documents, added 5 Oct 2026 (design 119)

`www.csc.gov.au` returns **403** to scripted fetches. CSC's PDFs, however, are served from
a separate content host, `csc.sitecorecontenthub.cloud/api/public/content/<id>?v=<ver>`,
which downloads with a browser User-Agent. The ids were found by web search; the site's own
pages could not be crawled. All of these have a text layer (`pdftotext -layout`).

| File | Document | Source id |
|---|---|---|
| `MSBS-PDS-ed10-2025-10-31.txt` | MilitarySuper Product Disclosure Statement, tenth edition, 31 Oct 2025 | `769dc68630a14a798542ed40e444849b` |
| `Tax-and-your-MilitarySuper-2026-07-01.txt` | *Tax and your MilitarySuper*, part of the PDS, issued 1 Jul 2026 | `99d2d36f16e742f09cb77eec0af865f4` |
| `MS08-Tax-and-your-MilitarySuper-pension-05-22.txt` | MS08 fact sheet, 05/22 | `dcf49317088b4fb98be9df9fd6c0712e` |
| `MB13-The-productivity-benefit-07-13.txt` | MB13 fact sheet, 07/13 | `www.csc.gov.au/-/media/Files/MilitarySuper/Factsheets/MB13-the-productivity-benefit.pdf` (this one path on the main domain did download) |
| `MSC02-Preserved-benefits-summary-02-22.txt` | MSC02 preserved benefits summary (a flow chart; the text extract is laid out in columns) | `b17802e9a6fd421082e870e0a4ec4cfb` |
| `M65-Claim-preserved-benefit-after-55-05-26.txt` | M65 claim form, 05/26, with its options summary | `f7930891628c4f7dbd84b428c96f3d8c` |
| `Death-and-invalidity-benefits-2025-10-31.txt` | *Death and invalidity benefits* booklet, part of the PDS | `0911e72c78694e17bdc20a8786c54b7c` |
| `militarysuper-book-2011-06-30.txt` | *militarysuper book*, ComSuper, 30 June 2011 (the scheme's member handbook at the time). **Superseded**; kept only for its "Preserved benefits" chapter, which describes what a preserved member's statement shows. | `archive.dfwa.org.au/files/original/b427fcaf97452a621f882c660240a865.pdf` (Defence Force Welfare Association archive) |

These are the trustee's statements, not law. Where one states a rule, the Trust Deed above
is the authority. Where one states a tax figure (a cap or threshold for 2026–27), it is
CSC's restatement, and the Act decides.

## `ITAR-2021/` and `FLSR-2025/` — valuation of a defined benefit interest, added 5 Oct 2026 (design 119)

| file | instrument | compilation |
|---|---|---|
| `ITAR-2021/F2026C00602.txt` | *Income Tax Assessment (1997 Act) Regulations 2021*, titleId `F2021L00206` | No. 16, 27 Jun 2026 |
| `FLSR-2025/F2026C00775.txt` | *Family Law (Superannuation) Regulations 2025*, titleId `F2025L00178` | 23 Jul 2026 |
| `FLSR-2025/F2026C00100VOL03.txt` | *Family Law (Superannuation) (Methods and Factors for Valuing Particular Superannuation Interests) Approval 2025*, titleId `F2025L00281`, **volume 3 of 8 only** (it holds Sch 1 Part 4, MSBS) | No. 1, 10 Jan 2026 |

All by the scripted route above. Why they are here: ITAA 1997 s307-205 leaves the value of a
super interest to the regulations. ITAR reg 307-230A.01 makes a defined benefit interest's
total super balance value its **family law value**. Reg 307-230A.04 points that at the
Approval, read as if the member were male and had no reversionary beneficiary. The Approval's
Sch 1 Part 4 gives the MSBS formulas and factor tables.

## `ato-rates/` additions, 16 Sep 2026 (design 107)

| File | Source | Route |
|---|---|---|
| `ato-gdp-adjustment-2026-27.txt` | **ATO Software Developers**, *GDP adjustment for 2026–27 GST and PAYG instalments*, version 2027, published 11/06/2026 | `softwaredevelopers.ato.gov.au` **hangs** on automated fetch — no response at all, not even the 403 the main domain gives. The page is almost entirely metadata plus one "Description" field, so it was **transcribed from the live page by hand** rather than saved as a PDF. Corroborated by the row below, which is an independent ATO page carrying the same 5% figure. |
| `ato-payg-instalment-calculation-2026.{pdf,txt}` | **ATO QC 68098**, *How we calculate your PAYG instalment amount or rate*, page last updated 20 May 2025 | Saved to PDF by hand. **The print-to-PDF has no text layer** — `pdftotext` returns only the five running headers — so the `.txt` is OCR: `pdftoppm -r 200 -png` then `tesseract --psm 6`. The PDF is kept beside it and is the thing to read before transcribing a figure into a test. |

Two lessons worth carrying, both found here:

1. **A hand-saved ATO page may have no text layer.** Always check that `pdftotext` returned
   body text and not just headers before treating the conversion as done — a 2.5 MB five-page
   PDF that extracts to 30 lines of URLs is an image scan. `tesseract` is installed and
   handles these cleanly at 200 dpi.
2. **Prefer a corroborating second ATO page over a single transcription.** Where a figure has
   to be typed in by hand rather than converted, find a second ATO publication that states it
   and cite both — see [`published-base-guard`]: a rate that reaches a test must come from the
   authority, and one hand-typed number is exactly the failure mode that guard exists for.

## `Domicile-Act-1982/` and `ato-rulings/` — added 10 Nov 2026 (residency on leaving Australia)

| file | source | route |
|---|---|---|
| `Domicile-Act-1982/C2019C00077.{pdf,txt}` | *Domicile Act 1982*, titleId `C2004A02560`, compilation No. 4, start 25 Jan 2019. Defines the "domicile" that the ITAA 1936 s6(1) domicile test reads (s10: a domicile of choice needs the intention to make one's home *indefinitely* in that country; s7: a domicile continues until a different one is acquired). | Federal Register scripted route (see `TAA-1953/` above): `/v1/Versions` → `https://www.legislation.gov.au/C2004A02560/2019-01-25/2019-01-25/text/original/pdf` (single volume). Asserted `application/pdf`; `pdftotext -layout`. |
| `ato-rulings/ATO-TR-2023-1-Residency-Tests-Individuals.{pdf,txt}` | **TR 2023/1** *Income tax: residency tests for individuals*, the Commissioner's public ruling (legally binding), 27 pages incl. Examples 1–11. Permanent place of abode ¶63–82 (2-year rule of thumb ¶77; moving country to country keeps you resident ¶68); 183-day test ¶83–95; part-year residency ¶105–107; dual residency ¶108. | Downloaded by hand from the ATO Legal database (cover sheet generated 10 Nov 2026), converted with `pdftotext -layout`. Text layer, verbatim. |
| `ITRA-1986/C2026C00300.txt` | *Income Tax Rates Act 1986*, titleId `C2004A03348`, compilation No. 66, start 1 Jul 2026. Cited by design 143 phase 1b (#440): s3 "resident taxpayer" / "prescribed non-resident" (a part-year resident is a resident taxpayer), s18 part-year residency periods, s20 pro-rated tax-free threshold. | Federal Register scripted route: `https://www.legislation.gov.au/C2004A03348/2026-07-01/2026-07-01/text/original/pdf` (single volume). Asserted `application/pdf`; `pdftotext -layout`. Fetched 8 Dec 2026. |
| `MLA-1986/C2026C00295.txt` | *Medicare Levy Act 1986*, titleId `C2004A03351`, compilation No. 53, start 1 Jul 2026. Cited by design 143 phase 1b: s9(1) reduces the levy by the days a person is a prescribed person (ITAA 1936 s251U(1)(d): a non-resident for the whole period). | Same route: `https://www.legislation.gov.au/C2004A03351/2026-07-01/2026-07-01/text/original/pdf`. Fetched 8 Dec 2026. |

## `AATA-2015-469-Baker-IRA-Not-A-Superannuation-Fund.txt` — added 10 Dec 2026 (design 143 §10, #840)

*Baker and Commissioner of Taxation* [2015] AATA 469, from
http://www.austlii.edu.au/au/cases/cth/AATA/2015/469.html. AustLII returns 403 to scripts, so the
owner saved the page from a browser and the HTML was stripped to text: AustLII navigation and the
trailing links removed, the reasons, Annexure A (facts) and footnotes kept. A single-member AAT
decision holding that a US IRA is not a superannuation fund (s305-80(1)) nor a scheme under
s305-55(2). Cite it by the line numbers in this file.


## `ITAA-1997/` — "qualifying forex account" has no paragraph (b), checked 15 Dec 2026 (design 147)

The s995-1 definition of *qualifying forex account* in the volume 10 text extract runs (a), then
(c), with no (b). The definition falls across a page break, so the gap looked like an extraction
error. It is not. The authorised PDF and the Word rendition of C2026C00324 volume 10, fetched from
`https://www.legislation.gov.au/C2004A05138/2026-07-01/2026-07-01/text/original/{pdf|word}/10`,
both show only (a) "is denominated in a particular *foreign currency; and" and (c) "either: (i) has
the primary purpose of facilitating transactions; or (ii) is a credit card account." The endnotes in
volumes 11 and 12 record no repeal of a (b). Design 147 phase 3 reads the definition as (a) and (c).
Neither rendition is kept: the text extract already on disk is verbatim apart from the page break.

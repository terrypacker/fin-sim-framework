# US state income tax sources — provenance

Added 10 Dec 2026 for design 145 (part-year state residency, #839). PDFs converted with
`pdftotext -layout`; cite by line number in the `.txt`.

| file | from | what it gives |
|---|---|---|
| `HI-2025-Form-N-15-Instructions-Nonresident-And-Part-Year.txt` | https://files.hawaii.gov/tax/forms/2025/n15ins.pdf | Part-year Column B (all income while resident + Hawaii-source income while not), line 37 ratio of Hawaii AGI to total AGI (2 decimals, line 1743), line 40b prorated standard deduction and line 42b prorated exemption (multiply by the ratio, lines 2199 and 2276), line 43 taxable income. |
| `NE-2025-Individual-Income-Tax-Booklet.txt` | https://revenue.nebraska.gov/sites/default/files/doc/tax-forms/2025/f_Individual_Income_Tax_Booklet.pdf | Partial-year residents file Schedule III (line 567); Schedule III line 4 ratio to 5 decimals, capped at 1 (line 1598); tax on full taxable income, less the $171 exemption credit, times the ratio (lines 1606–1618). |
| `NE-2025-Form-1040N-Schedules-I-II-III.txt` | https://revenue.nebraska.gov/sites/default/files/doc/tax-forms/2025/f_1040N_Schs.pdf | The Schedule III form itself (line 111 onward). |

Not on disk: the Hawaii statute (HRS §235-4, §235-5). capitol.hawaii.gov returns 403 to scripts.
Nebraska Rev. Stat. 77-2733 timed out (nebraskalegislature.gov is unreachable from here; see #795).
The forms' instructions are the rule the model transcribes until the statutes are fetched.
| `NE-2025-Form-NOL-Worksheet-And-Schedule-I.txt` | https://revenue.nebraska.gov/sites/default/files/doc/tax-forms/2025/f_NOL_and_SchI.pdf (fetched 15 Dec 2026 over a US VPN) | #795. The Nebraska NOL worksheet: the federal NOL (line 1), less the Schedule I increasing adjustments (lines 2–29), plus the decreasing ones (lines 31–40), gives the Nebraska NOL (line 41). The booklet on disk says Schedule I line 7 adds back the federal NOL deduction and line 27 deducts the Nebraska NOL. |

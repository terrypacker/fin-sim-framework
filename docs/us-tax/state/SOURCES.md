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
| `NE-2024-Tax-Calculation-Schedule.txt` | https://revenue.nebraska.gov/sites/default/files/doc/tax-forms/2024/2024_Tax_Calculation_Schedule.pdf (fetched 15 Dec 2026) | Design 144 phase 5. The 2024 brackets for Single/MFS, MFJ/QSS and head of household (top rate 5.84%). |
| `NE-2024-Individual-Income-Tax-Booklet.txt` | https://revenue.nebraska.gov/sites/default/files/doc/tax-forms/2024/f_Individual_Income_Tax_Booklet.pdf (fetched 15 Dec 2026) | 2024 standard deduction chart (line 524: \$8,350 / \$16,700 / HOH \$12,250), personal exemption credit \$166 (line 582), child/dependent care credit 25% of federal above \$29,000 AGI (line 615). |
| `NE-2025-Tax-Calculation-Schedule.txt` | https://revenue.nebraska.gov/sites/default/files/doc/tax-forms/2025/2025_Tax_Calculation_Schedule.pdf (fetched 15 Dec 2026) | 2025 brackets for all four statuses (top rate 5.20%). The booklet's tax table agrees (checked row by row). The booklet above gives the 2025 deductions (line 625, HOH line 643), the \$171 exemption credit (line 693) and the care credit (line 740). |
| `NE-Tax-Rate-Chronology-Table-1-Rev-2-2026.txt` | https://revenue.nebraska.gov/sites/default/files/doc/research/chronology/4-607table1.pdf (Rev. 2-2026, fetched 15 Dec 2026) | #858. Rates, exemption credit and Single/joint standard deductions by year (lines 7-20), and the 2025 and 2026 bracket tables (lines 91-104). 2026: 2.46 / 3.51 / 4.55 / 4.55%, \$176, \$8,850 / \$17,700. |
| `NE-2026-Form-1040N-ES.txt` | https://revenue.nebraska.gov/sites/default/files/doc/tax-forms/2025/f_1040N-ES.pdf (the 2026 vouchers, filed under 2025; fetched 15 Dec 2026) | 2026 standard deductions incl. head of household \$12,950 (line 141), \$176 per exemption (line 271), and the 2026 rate schedule (line 273). |
| `NE-2027-Form-1040N-ES.txt` | https://revenue.nebraska.gov/sites/default/files/doc/tax-forms/2026/f_1040n-es.pdf (the 2027 vouchers; fetched 15 Dec 2026) | #858. LB 754's last step: 3.99% on the top two brackets; 2027 deductions \$9,100 / \$18,200 / HOH \$13,400 (line 141) and \$181 per exemption (line 271). An estimate the DOR publishes ahead of the year; replace with the 2027 schedule when it is out. |

| `NE-2025-Form-2441N-Child-And-Dependent-Care.txt` | https://revenue.nebraska.gov/sites/default/files/doc/tax-forms/2025/f_2441N.pdf (fetched 15 Dec 2026 over a US VPN) | #864. The refundable care credit at federal AGI of \$29,000 or less: line 10 the federal credit (line 6 × the federal decimal), line 9 the state decimal (1.00 to \$22,000, then .90 … .30 by \$1,000), line 11 the credit (Form 1040N line 42), line 12 a part-year resident's times the Schedule III ratio. The statute is 77-2715.07(2)(b), in docs/ne-law/. |

Not on disk: Neb. Rev. Stat. 77-2715.03 (the bracket and rate statute). The DOR forms above
are what the model transcribes.

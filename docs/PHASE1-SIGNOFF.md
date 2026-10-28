# Phase 1 sign-off: the Directory seed

Numbers from the dry run of pnpm seed:irs against the IRS Exempt Organizations Business Master File, California extract, Last-Modified October 13, 2026 (203,805 rows read). Nothing has been written to a database yet; the same run against Supabase happens after the project exists and supabase/seed.sql has been applied.

## What the import keeps

- Organizations imported: 3,855, all with an active exemption (the file lists only active exemptions).
- By subsection: 501(c)(3) 3,642; 501(c)(4) 117; 501(c)(6) 96. The c4 and c6 rows are listed with a "Not a charity" note and kept out of Donor Match pending SPEC 14 item 3.
- Donor Match eligible: 3,291 (not eligible: the c4 and c6 rows, private foundations and NTEE group T grantmakers).
- Reported revenue: $3,869,560,770 across 2,729 organizations with a revenue amount in the file.
- Rows for review: 1,200 (821 reviewed without import: addresses in Chatsworth, West Hills, Malibu, Carpinteria, Canoga Park and Frazier Park on ZIPs that straddle the county line; the rest imported with a flag, including every Westlake Village row).
- Rows skipped by subsection: 288 (social clubs, labor and agricultural organizations, fraternal societies, utilities and the like).

## By city

| Place                                             | Organizations |
| ------------------------------------------------- | ------------- |
| Ventura                                           | 667           |
| Oxnard                                            | 506           |
| Simi Valley                                       | 453           |
| Thousand Oaks                                     | 453           |
| Camarillo                                         | 429           |
| Westlake Village                                  | 354           |
| Ojai                                              | 241           |
| Newbury Park (Thousand Oaks)                      | 171           |
| Moorpark                                          | 170           |
| Santa Paula                                       | 111           |
| Fillmore                                          | 72            |
| Port Hueneme                                      | 63            |
| Oak Park                                          | 45            |
| Somis                                             | 31            |
| Ojai Valley                                       | 24            |
| Santa Rosa Valley                                 | 23            |
| Bell Canyon                                       | 20            |
| Unmatched place (misspelled city on a county ZIP) | 12            |
| Lake Sherwood                                     | 5             |
| Piru                                              | 3             |
| Point Mugu                                        | 2             |

Source: IRS Exempt Organizations Business Master File, October 2026.

## Cross-check against your list

Your spreadsheet of 4,120 county nonprofits (data/reference/ventura_county_nonprofits.csv) agrees with the filter:

- Every ZIP in your list is on the county ZIP list.
- 288 organizations in your list are not imported, and all of them are 501(c) subsections other than 3, 4 and 6, which SPEC 7.3 leaves out.
- 23 imported organizations are not in your list: 20 with Bell Canyon addresses (named in SPEC 7.2, on the 91307 ZIP shared with Los Angeles County), 2 in Simi Valley and 1 in Ventura.

## Founding partners

- New West Symphony Association, EIN 77-0406042, Thousand Oaks, NTEE A68, revenue $1,916,153 (tax period 2024-12), ruling 1996. EIN and website still need your confirmation (SPEC 14 item 5).
- Startup Ventura, EIN 39-2204612, Ventura, NTEE S20, Form 990-N filer, ruling 2025. Website not set.

## What you are signing off

1. The count by city above.
2. The ZIP list in src/data/ventura-county-zips.ts, in particular the twenty PO Box ZIPs that came from a non-authoritative site.
3. Whether 501(c)(4) and 501(c)(6) organizations appear in the Directory at all.
4. Whether the 821 county-line rows should be reviewed or dropped silently.

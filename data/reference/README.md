# Reference data

Files here are cross-checks, not sources. The Directory is seeded only from the IRS Exempt Organizations Business Master File (SPEC 7.1).

- `ventura_county_nonprofits.csv`: a list of 4,120 Ventura County organizations supplied by Luke on October 27, 2026 (converted from `ventura_county_nonprofits.xlsx`), with EIN, address, 501(c) subsection, NTEE code, ProPublica category, ruling year, asset, income and revenue amounts and a ProPublica link. Its origin appears to be a ProPublica Nonprofit Explorer export; the vintage of the amounts is not recorded in the file, so nothing from it is written to the database. It is used to check the county filter: every ZIP in it is on the county ZIP list, and the organizations it lists that the seed does not keep are 501(c) subsections other than 3, 4 and 6, which SPEC 7.3 leaves out.

# data

Data the site can run on without a database, under `data/fixtures`. Two kinds of file live
there side by side:

- Generated files, written by the IRS seed script and never edited by hand:
  `organizations.json`, `stats.json` and `import-summary.txt`.
- Hand-written preview data owned by the data unit (`src/lib/data/fixtures.ts`): `news.json`,
  `policy-positions.json`, `settings.json` and `sign-ons.json`. Each opens with a `_comment`
  that says what it is.

## Generated fixtures

The organization data is written by the IRS seed script in dry-run mode:

```
pnpm seed:irs --dry-run
```

The script reads the cached IRS Exempt Organizations Business Master File for California
(`.cache/irs/eo_ca.csv`, downloaded by the same script and not committed), keeps the Ventura
County rows, and writes three files.

- `organizations.json`: one `organizations` row per line, in the exact Row shape of
  `src/lib/supabase/database.types.ts`, with every column present. Ids are deterministic (a
  version 5 style UUID derived from the EIN), so a row keeps its id from one run to the next;
  `created_at` and `updated_at` are the run time. The two founding partners carry the flags,
  cities, website and Donor Match vectors from `supabase/seed.sql` on top of their IRS rows. Rows
  with `irs_status` other than `active` are included and must be filtered out the way the
  database policies do. `revenue_tax_period` is set only beside a revenue a Form 990 or 990-EZ
  filer reported; a Form 990-N filer's zero and a blank revenue carry no period, because the
  BMF TAX_PERIOD is the latest return of any kind, not the return the revenue came from.
- `stats.json`: the `settings` rows for the home page and About Stats, as `{ key, value }`
  objects where `value` is `{ value, source }`. The totals (`stats.organizations_count`,
  `stats.cities_count`, `stats.revenue_sum`, `stats.revenue_count`, `stats.as_of`) come first,
  then the breakdowns the summary prints (`stats.by_city`, `stats.by_cause_area` and
  `stats.by_subsection`, keyed by IRS subsection code), each a map of counts ordered largest
  first. The source line is generated, never typed.
- `import-summary.txt`: the quotable summary (totals by city, subsection and cause area, revenue
  sum and count, source line), the review and skipped counts, and the run date.

The site's preview mode reads these files when Supabase is not configured, so pages render with
real county data on a machine without a database. They are committed on purpose;
`organizations.json` is a few megabytes. A Netlify deploy preview or branch deploy whose
Supabase variables have no value for its deploy context runs on them too. The production deploy
refuses preview mode, so a production build leaves `data/fixtures` out of its server functions
(`tracingExcludes` in `next.config.ts`).

To regenerate against the current IRS file, run the command above with `--fresh`. Never edit
the generated files directly: the next dry run would overwrite the change, and a hand-typed
number would break the rule that every public figure is generated from its source.

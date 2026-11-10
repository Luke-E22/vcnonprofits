# Supabase

The database for vcnonprofits.org: Postgres tables, row level security, query functions, storage
buckets and the seed. Everything here is applied to a Supabase project by hand or with the
Supabase CLI. Nothing in the app creates tables at runtime.

## Files

```
supabase/
  migrations/
    20261027000100_extensions.sql   pgcrypto, pg_trgm
    20261027000200_tables.sql       every table in SPEC.md section 4, indexes, updated_at triggers
    20261027000300_rls.sql          is_admin(), my_org_id(), membership_in_good_standing(), can_sign_on(), guard triggers, policies
    20261027000400_functions.sql    search_organizations, match_candidates, reconcile_featured, the news quota trigger and so on
    20261027000500_storage.sql      logos (public) and claim-evidence (private) buckets and policies
    20261027000600_revenue_source.sql  revenue_source, revenue_tax_period and the ProPublica columns
    20261027000700_verified_at.sql  organizations.verified_at and one open claim per person
    20261028000100_integration.sql  admin hide and merge, News moderation, shown_count, the rss_guid
                                    constraint, the waitlist key, search_organizations with cities
    20261028000200_search_cause_labels.sql  cause_areas(), cause_area_labels() and search_tsv over
                                    the cause area labels as well as the keys
    20261028000300_member_write_guards.sql  own-organization answers from the standing and quota
                                    helpers, match_vector, claim, RSS feed and member story guards
    20261028000400_followups.sql    rss_feeds.last_modified for If-Modified-Since, kept from members
                                    like etag, and match_candidates with verified
    20261110000100_filing_enrichment.sql  source columns for what the IRS filings fill in, the
                                    trigger that clears a source on an edit and remembers a
                                    field a person removed in filing_removed,
                                    apply_filing_enrichment, match_candidates with can_act, and
                                    claim_email_domain_matches with the home page rule
  seed.sql                          settings, the three founding partners, the first policy position
  migrations.test.ts                static checks on the SQL (RLS everywhere, timestamps, no em dash)
```

## Apply the migrations and the seed

Either path works. Run the files in filename order; each one depends on the one before it.

**SQL editor.** In the Supabase dashboard open SQL editor, then paste and run each file in this
order:

1. `20261027000100_extensions.sql`
2. `20261027000200_tables.sql`
3. `20261027000300_rls.sql`
4. `20261027000400_functions.sql`
5. `20261027000500_storage.sql`
6. `20261027000600_revenue_source.sql`
7. `20261027000700_verified_at.sql`
8. `20261028000100_integration.sql`
9. `20261028000200_search_cause_labels.sql`
10. `20261028000300_member_write_guards.sql`
11. `20261028000400_followups.sql`
12. `20261110000100_filing_enrichment.sql`

Then paste and run `seed.sql`.

**CLI.** With the Supabase CLI installed and the project linked:

```
supabase link --project-ref <project-ref>
supabase db push
psql "$DATABASE_URL" -f supabase/seed.sql
```

`supabase db push` applies every file in `migrations/` that the project has not seen. The seed is
not part of `db push`; run it once with `psql` (the connection string is under Project settings,
Database). The seed is safe to run again: settings use `on conflict do nothing`, the founding
partners are matched by EIN, and the policy position is matched by slug.

Run the seed before `pnpm seed:irs`. The IRS import upserts by EIN and must never clear
`founding_partner`, `featured`, `verified`, `countywide`, `website` or `match_vector`.

Apply every migration before the first Netlify deploy that uses the project. The hourly RSS
import reads `rss_feeds.last_modified` (`20261028000400_followups.sql`) and fails with a 500 that
names the column on a database without it.

## Auth

Magic link sign-in only. In the dashboard under Authentication:

- URL configuration: set Site URL to the production address (`https://vcnonprofits.org`, or
  `https://<site-name>.netlify.app` until the domain is live). Under Redirect URLs add
  `https://vcnonprofits.org/**`, `https://<site-name>.netlify.app/**` and
  `http://localhost:3300/**`. The magic link returns to `/auth/callback` on the address that asked
  for it. Netlify deploy previews run in preview mode when the Supabase variables have a value
  for the Production deploy context only, and sign nobody in; add the deploy preview pattern
  `https://deploy-preview-*--<site-name>.netlify.app/**` only if previews get Supabase values of
  their own. `docs/LAUNCH.md` step 2 walks through this.
- Email templates: Supabase sends the magic link itself, so its text is set under Authentication,
  Email templates, not in app code. Paste the templates from
  `src/lib/email/supabase-auth-templates.md`, which also lists the custom SMTP settings that send
  them through Resend. The other transactional emails (claims, membership, quiz results) go out
  through Resend from the app.
- Providers: Email with "Confirm email" off and "Secure email change" on. No social providers.

A trigger on `auth.users` creates the `profiles` row with role `donor` and the sign-in email.
Roles move to `member` or `admin` only through an approved claim or an admin, never from the
client: a trigger rejects any client change to `role`, `org_id` or `email`. A member may take
their organization out of Donor Match (`donor_match_eligible` to false) but only an admin puts
one in, since false is also how private foundations and 501(c)(4) and (c)(6) organizations are
kept out. On a member write to `match_vector` the same trigger keeps `giving.money` at 1 and
`size.small` and `size.established` as stored, or seeds them from `revenue_amount` when the stored
vector has none (SPEC 6.4), which is what the dashboard sends anyway. `profiles.email`
mirrors the sign-in email through a trigger on `auth.users`, so the email-domain claim path
(SPEC 5.10) must read the domain from the verified auth user (`getUser()` in
`src/lib/auth/session.ts`), never from the profile row.

A person writes only their own pending claim. A document claim must point at their own upload for
that organization (`<user id>/<org id>/<file>`). An email domain claim carries no document and
needs `claim_email_domain_matches(org_id)`: the confirmed sign-in email in `auth.users` is at the
organization's website host or a subdomain of it. Every claim the claim page's own domain match
accepts passes that test; an address at any other domain cannot write a row the admin queue
labels Email domain.

## The service role rule

`SUPABASE_SERVICE_ROLE_KEY` bypasses row level security. It is read only by
`src/lib/supabase/admin.ts` (which imports `server-only`), by route handlers for webhooks and
cron, by the Netlify background functions in `netlify/functions-src` (through the same
`admin.ts`), and by the scripts in `scripts/`. On Netlify it needs the Functions scope. It never
reaches a client component, the browser bundle or a log line. Anything a page can do with the anon key and the signed-in session should use
`src/lib/supabase/server.ts` instead.

Writes to `memberships` come from the Stripe webhook through the service role and from admins
(comped and founding memberships, SPEC 5.12). A member reads their own organization's row and
never writes it: there is no member insert, update or delete policy.

`quiz_results` is written only by the Donor Match API through the service role and read by id
the same way. There is no anon or authenticated write policy on the table, so nobody can forge a
results page or a Featured placement by writing a row directly. Every row records the
`question_bank_version` it was scored with, so results can be re-scored after the bank changes.

Member news posts are gated in the database as well as in the dashboard. The `news_items`
policies require a membership in good standing (`membership_in_good_standing()`: active, trialing,
comped, or past due for fewer than 14 days), and the `news_items_guard_member_quota` trigger
enforces `posts_per_year` when a story is published. Drafts never count, and RSS and coalition
items come through the service role. A member story is dated now or later when it is published
(a missing or past `published_at` becomes now), a story already out of draft keeps its date, and
a story scheduled past the end of the membership year counts in the year it was posted, so no
date can step around the count.

Two more triggers hold member writes to what the dashboard writes. `news_items_guard_member_columns`
takes a member story only under one of the ten cause area labels (`cause_areas()`, never
Coalition), with `external` false, no `url` or `rss_guid`, and an excerpt of 240 characters or
fewer whose characters, whitespace and one closing ellipsis aside, appear in the body in order, as
every excerpt `excerptFromMarkdown` makes does. After that a member changes only `status` and
`published_at`. `rss_feeds_guard_member_write` keeps one feed per organization (a second member
insert fails with `23505`) and leaves `last_fetched_at`, `last_status`, `etag`, `last_modified` and
`error_count` to the hourly import, except for the dashboard's start-over: `error_count` to 0,
`last_status` and `last_fetched_at` cleared, and `etag` and `last_modified` cleared beside a new
address. `last_modified` (20261028000400) is the Last-Modified header the feed server sent with the
last full read; the import sends it back as If-Modified-Since and keeps it through a 304 or a
failure. An admin merge moves feeds through the service role and may leave an organization with
two.

Supabase grants execute on every new function in `public` to `anon`, `authenticated` and
`service_role` by name, so `revoke ... from public` alone leaves those grants in place. The
migrations also revoke by name: `reconcile_featured()`, `match_candidates()` and
`featured_membership_active()` run for the service role only, and `membership_in_good_standing()`,
`news_quota_used()` and `claim_email_domain_matches()` for signed-in callers and the service role.
A signed-in caller gets an answer from `membership_in_good_standing()` and `news_quota_used()`
only about their own organization (false and 0 for any other), so membership standing stays
"own org; admin all" (SPEC 4); the `news_items` policies and the dashboard only ever ask about
their own.

`settings_get()` is callable with the anon key but returns only the `match.*`, `stats.*` and
`featured.*` keys, which hold tunables and the generated home page stats. Every other key is admin
only.

## Admin hides, merges and News moderation

`20261028000100_integration.sql` gives the admin screens columns of their own, so a hide never
rides on a column the IRS refresh or a member writes:

- `organizations.admin_hidden`: an admin hides an organization. A merge sets `admin_hidden` and
  `merged_into` (the organization it was merged into, never itself) on the source. Neither
  touches `irs_status`, which stays the IRS's word on the exemption.
- `news_items.moderated`: an admin hides a story by setting it and unhides by clearing it; the
  story's `status` is not touched. A member hides and unhides their own story through `status`
  (`published` and `hidden`), and only while `moderated` is false.

The public sees an organization only while `irs_status = 'active' and not admin_hidden`, and a
story only while it is published, due, not moderated and from an organization the public sees
(coalition announcements have none). `search_organizations`,
`organization_by_slug` and `match_candidates` leave hidden organizations out for every caller.
`match_candidates` also returns `verified` since 20261028000400, which breaks ties in the Donor
Match ranking, with the same filters and the same service-role-only grant.
Two guard triggers, `organizations_guard_admin_columns` and `news_items_guard_moderation`, refuse
a change to any of the three columns from anyone but an admin, the service role or a direct
connection, and the member update and delete policies on `news_items` skip a moderated story.

The IRS refresh never writes `admin_hidden`, `merged_into` or `moderated` (`IRS_REFRESH_COLUMNS`
in `src/lib/irs/map-row.ts`), so a hide or a merge outlives every monthly run. A hidden
organization the file stops listing is still marked `unknown`, which changes nothing the public
sees.

The same file makes `(org_id, rss_guid)` on `news_items` a real unique constraint, so the RSS
import can upsert with `onConflict: 'org_id,rss_guid'`, and adds one Featured waitlist row per
organization, cause area and email address in any case (a repeat insert fails with `23505`).
`search_organizations` takes `cities`, every place a Directory city option covers, and returns
`updated_at` for the sitemap.

## Types

`src/lib/supabase/database.types.ts` is hand-written to match these migrations column for column.
Once a project exists, regenerate it from the live schema:

```
SUPABASE_PROJECT_ID=<project-ref> pnpm db:types
```

That runs `supabase gen types typescript --project-id ... --schema public` and overwrites the
file. Re-run it after every migration and commit the result. The convenience row types in
`src/lib/supabase/types.ts` read from the generated file and do not need editing.

## Nightly reconcile of Featured

`organizations.featured` is derived: founding partner, admin comp (`featured_comped`), or a
membership with the Featured add-on that is active, trialing, comped, or past due for fewer than
14 days. The Stripe webhook sets it immediately; `reconcile_featured()` corrects drift every night
and returns the number of rows it changed.

The schedule lives in the repo, not in the database. On Netlify the scheduled function
`netlify/functions-src/cron-reconcile.ts` runs every day at 10:15 UTC (`15 10 * * *`) on the
published production deploy and starts the background function `reconcile-background`, which
runs `runReconcileJob` (`src/lib/jobs/reconcile.ts`): `reconcile_featured()` through the service
role client, a count of past due memberships inside and past the grace, and a prune of processed
Stripe event ids older than seven days. `GET /api/cron/reconcile` with
`Authorization: Bearer <CRON_SECRET>` runs the same job by hand. Nothing needs to be set up in
Supabase for it.

pg_cron is the alternative only if the Netlify schedule is ever removed. Do not run both: the
Netlify job already calls `reconcile_featured()` every night, and a pg_cron job would only repeat
that call without the Stripe event prune. If it is ever needed, enable the `pg_cron` extension
under Database, Extensions, then run this in the SQL editor:

```sql
select cron.schedule(
  'reconcile-featured-nightly',
  '15 10 * * *',            -- 10:15 UTC, the same time as cron-reconcile
  $$ select public.reconcile_featured(); $$
);
```

The other scheduled jobs (the hourly RSS import, the monthly IRS refresh and the weekly admin
digest) are Netlify functions in the same folder; `docs/LAUNCH.md` lists their schedules.

## Storage

- `logos` is public. A member uploads to `logos/<org_id>/<file>`; anyone reads. 2 MB limit, PNG,
  JPEG or WebP. SVG is not accepted: a public SVG can carry script, and the profile only needs a
  rendered image.
- `claim-evidence` is private. A claimant uploads to `claim-evidence/<user_id>/<file>` and can read
  their own files; admins read everything. A document claim's `evidence_path` must be under the
  claimant's own user id and the claimed organization's id, so a claim never points at someone
  else's upload or at one made for another organization. 10 MB limit, PDF, PNG or JPEG.

The size and type limits are starting values, set in `20261027000500_storage.sql`, and can be
changed in the dashboard without a migration.

## Local checks

No database runs on the build machine, so the tests here read the SQL as text:

```
pnpm exec vitest run supabase
```

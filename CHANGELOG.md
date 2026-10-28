# Changelog

One line per shipped change. Newest first within a phase.

## Assumptions

- Tailwind 4 ships with Next.js 16, so tokens reach Tailwind through an `@theme inline` block in `tokens.css` instead of a `tailwind.config.js` `theme.extend`. Classes such as `bg-surface`, `text-ink`, `border-line-strong` and `font-serif` resolve to the same CSS variables.

- Cache Components and partial prefetching, which create-next-app turned on, are off: pages render per request and no Suspense boundary is required around a database read. Revisit in Phase 9 if Lighthouse needs it.
- Next's agentRules is off because next dev would rewrite an AGENTS.md (with an em dash in it) on every run.
- Vitest runs component and page tests in jsdom and everything else in node through test.projects. pnpm test prints the founding partner clearance report.
- Where the kit's reference.css and the written rules disagree on icon size, the written rules win: 16px inside buttons and Tags. The check inside the QuizOption radio stays 14px at stroke 2.5, as the kit draws it, because it carries the selected state.
- A Stat with no source throws in development and renders nothing in production.
- The header shows the navy lockup on sand and the reverse lockup in the dark theme. Footer columns are Explore, Coalition and Legal; Policy Agenda links to /about. The footer carries no contact line and no data source line until SPEC 14 item 8 is answered and settings.stats exists.
- The home member strip links to /directory until a /claim index route ships in Phase 4, since SPEC 3 defines only /claim/[slug].
- Schema: organizations gets featured_comped (an admin comp) and memberships gets status_changed_at (the start of the 14 day grace). Member edits are limited to member-editable columns by a trigger. The posting quota and membership good standing are enforced by a trigger and policies, not only in the dashboard. quiz_results has no public insert policy (the match API writes through the service role) and carries question_bank_version. profiles.email mirrors auth.users and cannot be edited from the client. settings_get exposes only match., stats. and featured. keys. can_sign_on requires a verified profile, not a paid membership (open question below). The seed gives both founding partners a comped founding membership.
- Donor Match: a blank or unknown NTEE code seeds the Z (unknown) row rather than zeros, so a quarter of the county's organizations are not locked out of results. A 990-N filer with no reported revenue seeds size.small 1 from the IRS filing requirement code. cause_areas are the causes weighted 0.5 or more, else the single strongest. A Featured member below the threshold is excluded rather than shown unlabeled. Featured slots are capped at results_count minus 1. Revenue of exactly $1M counts as established. The clearance report uses the fixed seed 20261027.
- IRS import: names, streets and cities are title-cased for display from the IRS all-caps text, with a conservative acronym list. revenue_amount stores REVENUE_AMT as reported, zeros included; only a blank becomes null. STATUS 01, 02 and 25 are active, any other code present on a row is treated as revoked, a blank is unknown. Rows on a county-line ZIP whose city is outside the county are sent to review and not imported. Westlake Village rows are always reviewed. The import never writes cities_served or countywide, and a refresh writes only IRS_REFRESH_COLUMNS. The ZIP list comes from the Census 2020 ZCTA to county relationship file plus twenty PO Box ZIPs that still need confirmation.
- RSS and email: a paused feed is recorded in rss_feeds.last_status (there is no paused column). RSS story slugs carry a short hash so they never collide. Undated items are dated at import time. send.ts and fetch.ts are server-only and skip quietly when keys are missing. Email HTML is the one place hex values appear, read from tokens.json.

- Phase 1 seed: settings.stats.* rows hold { value, source } so the caption travels with the number, plus stats.by_city, stats.by_cause_area and stats.by_subsection. Subsections 03, 04 and 06 are imported (04 and 06 with donor_match_eligible false) through one INCLUDE_SUBSECTIONS constant pending SPEC 14 item 3. On refresh, an organization absent from this run's kept county rows is marked unknown; a file that would keep fewer than 90 percent of the last run's organizations is refused before anything is written (MIN_KEPT_SHARE); review rows are deduplicated on EIN and reason; the hidden-profile notice goes to claimed organizations from the cron route and the script; founding partners keep source manual but receive the IRS columns; revenue_tax_period is stored only beside a Form 990 or 990-EZ revenue; ProPublica enrichment refuses to run without --terms-confirmed. Fixture ids are deterministic UUIDs from the EIN.
- Data layer: pages read through one DataSource chosen per process. With no Supabase variables the site runs in preview mode on data/fixtures (refused when VERCEL_ENV is production). The preview search approximates Postgres websearch plus trigram similarity. Both backends show active organizations only; drafts are returned only with includeDrafts in preview. Preview quiz results live in .cache/quiz-results. Admin-published stats are one settings row, stats.extra, as a list of { label, value, source }. Dates format in America/Los_Angeles. A page past the end returns an empty page with total 0.
- Stripe: one subscription per organization (checkout refuses with membership_exists; events for another subscription are ignored). Stripe statuses map to the schema as active, trialing, canceled (canceled, incomplete, incomplete_expired) and past_due (past_due, unpaid, paused, unknown). The Featured add-on is a subscription item on the existing subscription, invoiced now with payment_behavior error_if_incomplete after an in-dashboard confirmation, not a second Checkout. The per-cause cap applies to every cause the buyer lists. Event idempotency rows live in settings under stripe.event.* and are pruned nightly by the reconcile cron. Emails link to /dashboard. Payment methods are cards only.
- Place names: Santa Rosa Valley and Point Mugu count as unincorporated county for Donor Match. Organizations with a blank, unrecognized or Z NTEE code carry no cause area in the Directory.

## Phase 0: Scaffold and design

- Scaffold Next.js 16 (App Router, TypeScript, Tailwind 4, pnpm) with the VCN build kit copied in unchanged under `design/`.

### Design system and site chrome

- Add scripts/tokens.ts, which generates src/design/tokens.css from tokens.json (light root, dark under prefers-color-scheme and data-theme, a Tailwind @theme inline block, the t-* type classes) and a --check mode; pnpm tokens is idempotent.
- Self-host Newsreader and Public Sans through next/font/local in src/app/fonts.ts and drop the Geist Google Fonts imports.
- Rewrite globals.css: Tailwind, tokens.css, ui.css in the components layer, the font stacks, base styles, the global focus ring (and its on-navy variant), color-scheme by theme, .vcn-container, .vcn-prose links, theme-dependent asset helpers and the reduced-motion rule.
- Port design/components/reference.css to src/components/ui/ui.css with the same classes and tokens, plus .vcn-org-grid and .vcn-news-list.
- Add the seven UI components (Button, Tag, SearchField, OrgCard, NewsItem, QuizOption, Stat) with the index.d.ts props, lucide icons, and an OrgCard featured prop; export them from @/components/ui.
- Add ui.test.tsx covering anchors, aria-pressed, aria-describedby, the three-cause cap with Verified and Featured, external links, the radio role and the Stat source warning.
- Add the site chrome: SkipLink, Header with the lockup and primary navigation (aria-current, 44px mobile menu that closes on route change), navy Footer with the reverse lockup, tagline, link columns, ThemeToggle and the IRS source line, plus Container, Section and NavyBand.
- Add src/config/site.ts with the site name, tagline, URL, navigation and null contact fields marked [CONFIRM].
- Rebuild the root layout: font variables, a pre-paint theme script, SkipLink, Header, main#main, Footer, Vercel Analytics, the title template and metadataBase; serve the favicon from src/app/icon.svg.
- Add a provisional home page (navy hero with the display-xl headline, the two buttons and the Claim your profile strip) with no Stat until sources are generated.
- Add not-found.tsx and error.tsx in voice with a quiet Return home button and a Try again button.
- Add /styleguide (noindex): every component in its preview states including the navy plate, the type ramp, the color swatches read from tokens.json and the theme toggle.
- Export src/app/favicon.ico from design/logos/vcn-favicon.svg at 16, 32 and 48 px in place of the create-next-app icon, so browsers that ignore SVG favicons show the micro mark.
- Give OrgCard featured the gold top rule (.vcn-org-featured) beside the gold Featured Tag, matching the featured NewsItem.
- Set icons inside buttons and Tags to 16px in ui.css as CLAUDE.md and BRAND.md say; the kit's reference.css drew 18px and 14px.
- Make Stat enforce its rule: a missing source throws in development and renders nothing anywhere else.
- Apply a theme choice made in another tab to the listening tab's html as well as its toggle buttons.
- Remove the second theme toggle from /styleguide; the footer toggle is the only one on the site.
- Give the styleguide QuizOption group roving focus: one tab stop, arrow keys move selection and focus and wrap, space selects.
- Drop the untrue We have logged it line from error.tsx and the hand-typed, undated IRS source line from the footer.
- Add site chrome tests (aria-current, mobile menu closing on route change, skip link, inline theme script, theme toggle round trip and cross-tab sync) and a keyboard test for the styleguide quiz demo.

### Supabase schema and client layer

- Add Supabase migrations for every table in SPEC section 4 plus import_review, import_logs, featured_waitlist and settings, with check constraints, the SPEC indexes, a generated search_tsv and updated_at triggers.
- Enable row level security on every table with policies for the public, members, admins and the service role, plus is_admin(), my_org_id() and can_sign_on() helpers.
- Guard member edits of organizations and profiles with triggers so only the member-editable columns and never role or org_id can change without an admin.
- Add organizations.featured_comped for the admin Featured comp and memberships.status_changed_at for the 14-day past_due grace.
- Add search_organizations, organization_by_slug, match_candidates, sign_on_count, news_quota_used, reconcile_featured, settings_get and featured_membership_active database functions with role-scoped execute grants.
- Create the logos (public) and claim-evidence (private) storage buckets with per-org and per-claimant policies.
- Seed the match settings, the two founding partners with their SPEC 6.4 vectors and the first policy position as a draft with marked evidence placeholders.
- Add the Supabase README covering migrations, seed, auth templates, the service role rule, pnpm db:types and the nightly reconcile_featured schedule.
- Add hand-written database.types.ts in the supabase gen types shape and convenience row and literal union types.
- Add the Supabase env, server, browser and admin clients, the Next.js 16 proxy that refreshes the session cookie, and the getUser, getProfile, requireUser, requireMember and requireAdmin session helpers.
- Add static tests for the migrations, the types file, the seed, the env helpers, the session helpers and the proxy.
- Gate member News posts in the database: the news_items policies require a membership in good standing and a trigger enforces posts_per_year when a story is published.
- Seed a comped founding membership with unlimited posts and Featured for New West Symphony and Startup Ventura.
- Block client edits to profiles.email so the email-domain claim path cannot be spoofed; domain matching reads the verified auth user.
- Remove the anon insert policy on quiz_results; the Donor Match API writes results through the service role and admins hold the only table policy.
- Record question_bank_version on every quiz result so results can be re-scored after the bank changes.
- Add an admin write policy on memberships for comped and founding memberships; members read their own row only.
- Require a published or adopted position before a sign-on row can be inserted.
- Limit settings_get to the match, stats and featured keys.
- Pin news_items.url to http or https and drop SVG from the public logos bucket.
- Share one membership_in_good_standing helper between the news policies and the Featured derivation.
- Seed New West Symphony's NTEE code as A680 to match the IRS file, mark its EIN and website [CONFIRM], and keep the first policy position to the one sentence SPEC 5.9 gives.
- Re-export the revenue bands and IRS status type from src/data instead of redeclaring them in the Supabase types.

### Donor Match logic

- Add Donor Match dimension keys, vector helpers, DonorProfile, OrgCandidate and the default match settings (src/lib/match/types.ts).
- Add the twelve-question Donor Match bank, version 1, with option weights, the city select and its visibility rule (src/lib/match/questions.ts).
- Add buildDonorProfile: sum option weights, scale each group to a max of 1, read the city and the countywide bonus (src/lib/match/donor.ts).
- Add cosine scoring with the SPEC 6.6 weights, the city penalty, the countywide bonus and the eligibility check (src/lib/match/score.ts).
- Add result assembly: Featured slots above the threshold, organic fill, one organic slot always, the next five, and both id lists (src/lib/match/assemble.ts).
- Add the Why this matched line from the top two overlapping dimensions in plain words (src/lib/match/explain.ts).
- Add the NTEE major group table and seed vectors, cause areas from NTEE, the grantmaker check and the founding partner vectors (src/data/ntee-map.ts, src/lib/match/vectors.ts).
- Add runMatch, which builds the profile, filters, scores, assembles and explains in one call (src/lib/match/index.ts).
- Add Donor Match unit tests and the founding partner clearance report over 200 seeded random answer sets (src/lib/match/*.test.ts).
- Seed a blank or unrecognized NTEE code from the Z Unknown row so an organization the IRS never classified still has a Donor Match vector and a cause area (src/data/ntee-map.ts, src/lib/match/vectors.ts).
- Rename the NTEE seed table to NTEE_SEED_GROUPS, NTEE_SEED_MAP and nteeSeedGroupFor, drop its paraphrased group names, and read letters, names and nteeMajorGroup from src/data/irs-codes.ts.
- Derive founding partner sizes from IRS revenue or the Form 990-N filing code through seedSize, cite the October 2026 IRS EO BMF, and assert FOUNDING_PARTNER_VECTORS equal the match_vector jsonb in supabase/seed.sql.
- Add sizeFromFilingRequirement and seedSize, and an optional filing requirement code argument to seedVectorFromNtee, so a 990-N filer with no reported revenue seeds as small.
- Count a founding partner as Featured in result assembly even when featured_active is false (isFeaturedCandidate), per SPEC 6.6 step 2.
- Derive CAUSE_DIMENSION_KEYS from src/data/cause-areas.ts instead of retyping the ten keys; the old CAUSE_KEYS export of @/lib/match is gone.
- List the strongest cause as an organization's cause area when no seed weight reaches CAUSE_AREA_MIN_WEIGHT (0.5), so every eligible NTEE letter has at least one.
- Print the founding partner clearance report under plain pnpm test and attach it as a test annotation for the verbose, junit and GitHub reporters; read its threshold from DEFAULT_MATCH_SETTINGS.

### IRS import library

- Add IRS EO BMF code tables (subsection, classification, foundation, status, deductibility, filing requirement, NTEE major groups) copied from the IRS field definitions, with isPrivateFoundation, irsStatusFrom, isCharity and nonCharityNote.
- Add revenue bands with the Form 990-N small organization rule, the OrgCard revenue label and the Directory Size filter options.
- Add the Ventura County ZIP list from the Census 2020 ZCTA to county relationship file, with SHARED_ZIPS for the nine ZIPs that straddle a county line and a PO Box list from a secondary source marked [CONFIRM].
- Add the IRS import library under src/lib/irs: streaming BMF parser, county filter with review reasons, name and EIN normalizers, row to organization mapping, first-run summary with settings.stats rows, and a weekly download cache for eo_ca.csv.
- Add tests for every IRS import module plus a smoke test over the real California file (4,964 rows kept, 1,420 for review, both founding partners present).
- Add IRS EO BMF code tables (subsection, classification, foundation, status, deductibility, filing requirement, NTEE major groups) copied from the IRS field definitions, with isPrivateFoundation, irsStatusFrom (active, revoked for a present non-active code, unknown for a blank), isCharity and nonCharityNote.
- Add the IRS import library under src/lib/irs: streaming BMF parser, county filter that keeps city or listed-ZIP matches and sends shared-ZIP-only rows to review without importing them, name and EIN normalizers, row to organization mapping split into refresh columns and first-insert columns (refreshFields, IRS_REFRESH_COLUMNS), first-run summary with settings.stats rows that omit revenue when none is reported, and a weekly download cache for eo_ca.csv that cleans up after a failed download.
- Add tests for every IRS import module plus a smoke test over the real California file (4,143 rows kept, 405 kept rows for review, 821 reviewed without being kept, both founding partners present).

### RSS and email

- Add the RSS feed parser for RSS 2.0, RSS 1.0 (RDF) and Atom: plain text titles and summaries, relative link resolution, a typed FeedParseError for documents that are not feeds.
- Add RSS dedupe keys (guid, else link, else a short hash of title and date) and the import filter with the 90 day rule on a feed's first import.
- Add conditional feed fetching with ETag and Last-Modified, a 10 second timeout, a 2 MB cap, hand-followed redirects, and a refusal of private or local hosts on every hop.
- Add pure RSS import planning (news_items rows plus the rss_feeds update) and failure planning that pauses a feed after 10 consecutive failures.
- Add the news excerpt helper (first paragraph as plain text, 240 characters at a word boundary, ellipsis only when cut) for markdown, HTML and plain text, and the news slug helper.
- Add the Resend email layer: sendEmail with an injectable transport that skips without a key and never throws, a token-based HTML layout, a shared text and HTML composer, and the ten transactional templates.
- Add Supabase auth email copy in voice for the magic link, confirm signup, change email and reset password templates.
- Make HTML stripping and CDATA unwrapping in the RSS parser and the excerpt helper linear, so a 2 MB feed description of unclosed tags costs milliseconds instead of a minute of the hourly cron.
- Give imported RSS items a globally unique slug: the headline-and-date slug plus a short hash of the organization and the dedupe key.
- Return justPaused from planFailure and add isFeedPaused, so a member is emailed once when a feed is paused and a dashboard save that resets error_count resumes it.
- Resolve each feed host and redirect target before fetching and refuse names that point at private addresses; mark the feed fetcher and the Resend sender server-only.
- Never take an Atom self or enclosure link as a story link; fall back to an http id instead.
- Send the Featured disclosure line with every quiz results email and label a featured match with the gold Featured tag in the HTML version.
- Document the Resend SMTP settings Supabase needs so magic link email goes out through Resend.

## Phase 1: Seed

- Add the IRS import pipeline (src/lib/irs/run-import.ts): streams the EO BMF, inserts new county organizations with seed vectors and cause areas, refreshes existing ones through refreshFields only, writes import_review, import_logs and the settings.stats.* rows, with a Supabase store and an in-memory store.
- Add pnpm seed:irs with --dry-run, --refresh, --fresh and --cache-dir; a dry run writes data/fixtures/organizations.json, stats.json and import-summary.txt and touches no database.
- Run the first dry-run import against the October 2026 IRS file: 3,855 Ventura County organizations, both founding partners flagged, fixtures committed under data/fixtures.
- Add /api/cron/irs-refresh: the monthly refresh behind the CRON_SECRET header, 503 without Supabase, organizations missing from the file go to irs_status unknown.
- Add migration 20261027000600_revenue_source: organizations.revenue_source, revenue_tax_period, propublica_url and propublica_checked_at, with matching types.
- Add ProPublica enrichment (src/lib/irs/propublica.ts, pnpm seed:propublica): one request a second, retry on 429, replaces IRS revenue only with a newer filing; --limit, --offset and --dry-run.
- Add data/README.md describing the generated fixtures and the rule that they are never edited by hand.
- Refuse an IRS file that keeps fewer than 90 percent of the organizations the last file had (MIN_KEPT_SHARE) before anything is written, so a truncated or reorganized extract can never mark the Directory unknown or publish a zero Stat; the refusal, and every other failed run, is recorded in import_logs.
- Chunk every in filter of SupabaseImportStore by encoded length as well as by count (FILTER_CHAR_BUDGET), so the slug collision lookup stays under the Supabase gateway URL limit on the first seed.
- Write an import_review row once per EIN and reason, resolved or not, so a monthly refresh does not re-insert the review set.
- Keep source manual on the founding partners through the refresh, so they never join the absent-from-file check.
- Store revenue_tax_period only beside a revenue a Form 990 or 990-EZ filer reported; Form 990-N filers and a blank revenue carry no period, and the column comment says why.
- Email the member of every claimed profile the refresh hides (SPEC 12) with the organizationRevoked template, from the cron route through sendEmail and from pnpm seed:irs through Resend; count notices in import_logs and list every hidden EIN there.
- Write stats.by_city, stats.by_cause_area and stats.by_subsection to settings beside the totals (SPEC 7.5), each with its source line.
- Require --terms-confirmed on pnpm seed:propublica until ProPublica's terms are confirmed [CONFIRM].
- Move the .env and argv helpers out of the import library into scripts/seed-irs.ts so they stay out of the server bundle.
- Test SupabaseImportStore and SupabaseEnrichmentStore on a supabase-js client with a recorded fetch.
- Regenerate data/fixtures from the October 2026 file: 3,855 organizations, 8 stats rows, tax periods only where a 990 or 990-EZ reported revenue.
- Reword data/README.md: only the three generated files are never edited by hand; the four preview fixtures beside them belong to the data unit.

### Data access layer and preview mode

- Add the data access layer in src/lib/data: one DataSource interface every page reads through, a Supabase backend that calls the migration's SQL functions through rpc under RLS, and a fixture backend for preview mode on a laptop with no database.
- Add preview fixtures under data/fixtures: three sample News stories, the first policy position published for preview only, the match.* and featured.* settings with the seed values, and the two founding partner sign-ons.
- Add page formatting helpers in src/lib/data/format.ts: card and long dates per BRAND in the county time zone, revenue band labels, and OrgCard and NewsItem props from data rows.
- Add preview fixtures under data/fixtures: three sample News stories that say they are samples, the first policy position as the draft seed.sql seeds it, the match.* and featured.* settings with the seed values, and an empty sign-on list.
- Add getOrganizationsByIds for the Donor Match results page: OrgCard data plus the vector, countywide flag and cities served, in the order of a saved result's ids, active organizations only.
- Hide a profile whose IRS status is not active from both data backends, the rule the public organizations policy and SPEC 7.3 and 12 apply, so preview mode shows what production shows.
- Return an empty News page instead of an error when ?page= is past the end, and order the feed by published_at, created_at and id so equal timestamps page stably.
- Count Policy Agenda sign-ons for every position in one query and from the rows a position page already reads, instead of one sign_on_count call and one client per position.
- Add includeDrafts to the policy position reads so an admin, or a preview page behind isPreviewMode(), can render a draft position; the public reads never return one.
- Read stats.extra, a list of admin-published Stats with label, value and source, through settings_get for About; an entry without a source is dropped.
- Make the preview Directory search match Postgres more closely: a term matches a word by equal stem or as a prefix within three characters, possessives are dropped, and the fallback is pg_trgm's trigram similarity at the 0.3 threshold instead of substring matching.
- Count an admin Featured comp as a live placement in preview Donor Match candidates, as match_candidates does.
- Warn in every environment when pages read data/fixtures, and refuse preview mode when VERCEL_ENV is production so sample content is never served as the live site.

### Stripe membership library

- Add the Stripe client with a pinned API version, tier data and live Price reads with a ten minute cache for the join page (src/lib/stripe/client, tiers, price-ids, prices)
- Add Featured derivation, posting rights and the 14 day grace helpers as the TypeScript twin of reconcile_featured (src/lib/stripe/featured)
- Wire Stripe webhook handlers for checkout completed, subscription created, updated and deleted, and failed payments, with event id idempotency and the welcome, ending and payment failed emails (src/lib/stripe/webhook, src/app/api/webhooks/stripe)
- Add membership Checkout in subscription mode, the Featured add-on as a subscription item on the existing subscription, the per-cause cap check and Customer Portal sessions (src/lib/stripe/checkout)
- Add the Supabase-backed membership store on the service role client for the webhook and checkout (src/lib/stripe/store)
- Add the nightly reconcile cron route that runs reconcile_featured() and reports grace counts (src/app/api/cron/reconcile)
- Enforce one Stripe subscription per organization: checkout refuses an organization with a live or comped membership (membership_exists) and the webhook ignores events about any other subscription while the tracked one is live (src/lib/stripe/checkout, webhook, featured canStartNewSubscription)
- Give an incomplete Stripe subscription no standing: it mirrors as canceled with no posting, no Featured and no welcome until the payment completes (src/lib/stripe/webhook)
- Record processed Stripe events as processing then done, retry a delivery that meets a fresh claim (409) and take over a claim older than five minutes, so a webhook cut off mid-request no longer loses the event (src/lib/stripe/webhook, store, src/app/api/webhooks/stripe)
- Add the Featured add-on to an existing subscription only when its prorated invoice is paid (payment_behavior error_if_incomplete, payment_failed on a decline) and rename the call addFeaturedToMembership (src/lib/stripe/checkout)
- Send the membership welcome when a new subscription takes over a canceled row, and send the ending and welcome emails to the Stripe customer when the organization has no claimant (src/lib/stripe/webhook)
- Check the per-cause Featured cap on every cause area the buyer lists, matching how Featured organizations are counted (src/lib/stripe/featured featuredCausesFull, checkout)
- Prune processed Stripe event ids older than seven days from the nightly reconcile cron and report the count (src/app/api/cron/reconcile)
- Guard the checkout tier at runtime (invalid_tier) and mark the tier cadence copy [CONFIRM] (src/lib/stripe/checkout, tiers)
- Add the Stripe Dashboard, keys, webhook, portal and cron setup checklist (src/lib/stripe/README.md)

### Shared form and content components

- Add form.css and the form components TextField, TextArea, SelectField, CheckboxField, FileField, Fieldset, Notice, FormMessage and SubmitButton (@/components/form) with visible labels, hint and error linked by aria-describedby, aria-invalid on error, Notice roles, and a pending label with aria-busy on SubmitButton.
- Add content.css and the content components Markdown (react-markdown with GFM, no raw HTML, headings demoted one level, external links in a new tab), Pagination, PageHeader and EmptyState (@/components/content).
- Add Forms and Content sections to /styleguide with 24 tests across both kits.

### Corrections after review

- Add Santa Rosa Valley, Point Mugu and the USPS spelling Westlake Vlg to the county place names (23, 2 and 319 rows in the October 2026 file); the county filter's alias table is gone.
- Stop listing a cause area for organizations with a blank, unrecognized or Z (unknown) NTEE code; Donor Match still scores them with the Z row. Community and civic life drops from 1,625 to 677 organizations in the Directory.
- Save Luke's reference list of 4,120 county nonprofits as data/reference/ventura_county_nonprofits.csv with a README; it is a cross-check, not a source.
- Regenerate data/fixtures from the October 2026 file: 3,855 organizations, 1,200 rows for review, 12 unmatched place names.
- Turn off Cache Components and Next's agentRules; move the Vitest config to two projects (jsdom for components and pages, node for the rest).

## Phase 2: Directory

- Add /directory: PageHeader, the debounced SearchForm (250ms, 2 characters minimum, router.replace of ?q= keeping the other params), the FilterBar (cause area chips, a labeled city select from CITY_OPTIONS, Size chips, Verified only, Clear filters), the count line with its IRS source caption, the OrgCard grid, ?page= pagination at 24 per page and the empty state in voice (src/app/directory/page.tsx, src/components/directory).
- Resolve the Directory city filter to the places it covers (Thousand Oaks with Newbury Park (Thousand Oaks) and Westlake Village, Ojai with Ojai Valley, Unincorporated Ventura County with its unincorporated places) and merge them verified first, then by name (src/app/directory/search.ts).
- Send a ?page= past the end of a Directory list to its last page, and mark search and filter views noindex, follow.
- Add /directory/[slug]: name, Verified and Featured Tags with the Featured member line, the metadata row (city, cause Tags, revenue band, Founded year, EIN in code style) with its IRS source caption, the Not a charity notice for 501(c)(4) and 501(c)(6), mission and Markdown description, website link, Donate link out in a new tab, logo from the public logos bucket, News from the organization, the claim panel or the Verified by the organization line, Organization JSON-LD with < escaped, and metadata with Open Graph (src/app/directory/[slug]).
- Add /sitemap.xml with the six static routes and every active profile read through searchOrganizations in pages of 48, lastModified from updated_at, and /robots.txt disallowing /admin, /dashboard, /api, /styleguide and /match/results (src/app/sitemap.ts, src/app/robots.ts, src/app/directory/sitemap-entries.ts).
- Add Directory tests: SearchForm debounce, minimum length and URL update; FilterBar aria-pressed, URL building and the Clear filters link; the page count line, empty state, Verified and Featured Tags, Not a charity notice, claim panel, JSON-LD and 404 on a FixtureDataSource; sitemap and robots (42 tests).
- Base the profile's claimed state on claimed_by, not verified: a profile verified without a claimant (the founding partners) keeps the Claim this profile panel, and 'Verified by the organization' shows only on a claimed, verified profile (src/app/directory/[slug]/page.tsx).
- Keep search relevance for a Directory city that covers several places: with a search, read the ranked results without a city and keep the rows in that city's places. Without one, merge the places verified first, then by name (src/app/directory/search.ts).
- Make the Directory city filter a row of single-choice filter Tags, as SPEC 5.4 says, in place of the select (src/components/directory/FilterBar.tsx).
- Send a Directory ?page= past the end to the last page using the merged total when there is one, and read page 1 only when the data layer reports 0 (src/app/directory/page.tsx).
- Stop the empty Directory list from repeating Clear filters; with a search and filters it offers Clear the search and filters (src/app/directory/page.tsx).
- List member and coalition stories and published or adopted policy positions in /sitemap.xml with their updated_at; drafts and RSS items are left out (src/app/sitemap.ts).
- Add Directory tests: founding partner claim panel, search order kept in a multi-place city, anchored redirect assertions including a last page of 3, one read pass for a merged city redirect, the Clear filters empty states, city Tags and sitemap story and position entries (47 tests).

## Phase 3: Donor Match

- Add the Donor Match quiz at /match: one question per screen from the question bank, roving-focus radio groups, the city select only after My city, a pacific progress bar with "Question n of m" over the visible questions, Back and Next, focus moved to each new question, and a pending state while the answers post (src/app/match/page.tsx, src/components/match/Quiz.tsx).
- Add POST /api/match: zod validation against the question bank (every visible question answered with a known option, nothing else), settings.match.* with a per-key fallback to the defaults, runMatch over every candidate, a saved quiz result with the shown and five more ids, the Featured ids and the bank version, plain 400, 429 and 500 messages, and a best-effort in-memory limit of 30 a minute per address (src/app/api/match).
- Add /match/results/[id]: Your matches with three OrgCards, the gold Featured Tag on Featured placements, a Why this matched line under each card, the disclosure caption on every result, See five more matches, Retake the quiz, a copy-link Share control with a visible-address fallback, noindex, and a 404 for a malformed or unknown id (src/app/match/results/[id]).
- Add the Email me my matches opt-in: a server action that validates the address, sends the quizResults email with the disclosure, records the address on quiz_results through the service role in Supabase mode only after a send, says plainly when email is not set up, and allows five sends per address per ten minutes (src/app/match/results/[id]/actions.ts, src/components/match/EmailMatchesForm.tsx).
- Add Donor Match page tests: quiz keyboard and flow, the match API route and its helpers, the results page and the email action (58 tests).
- Give the Donor Match results cards their IRS source line, "Source: IRS Exempt Organizations Business Master File, October 2026.", under the top row and under the five more, dated from stats.as_of (src/app/match/results/[id]).
- Split a saved Donor Match result before its five more ids instead of by the current match.results_count, so old results keep their shown matches and always include an organic result when the setting changes (src/app/match/results/[id]/load.ts).
- Count the results lead from the cards shown ("Two organizations that fit what you told us."), and set the top three results in one row from the lg breakpoint, stacked in rank order below it (src/app/match/results/[id]).
- Move focus to the email field after an invalid Email me my matches submit. When the clipboard refuses, say so in the Share status line and move focus to the address field (src/components/match).
- Add Donor Match tests for the result split, the counted copy and source line, the email focus, the share fallback, the Featured Tag in the results email and the 8 KB body limit (77 tests in the unit).

## Phase 4: Sign-in and claims

- Add migration 20261027000700_verified_at: organizations.verified_at (backfilled only from approved claims, never invented), a partial unique index for one open claim per organization per person, and the type and migrations test updates.
- Add /login: magic link sign-in through the request client (PKCE), a same-site next, a not-set-up notice in preview, a redirect for a signed-in visitor, and noindex.
- Add /auth/callback (code exchange), /auth/confirm (token_hash template style) and POST /auth/signout, all sending a failed link back to /login?error=link with the destination kept.
- Add the header account link (Sign in, Dashboard, Admin for an admin, nothing in preview) as AccountLink at the end of the navigation.
- Add /claim: search by name or EIN with up to ten rows of name, city, EIN and a Claim button, Claimed for claimed organizations, and an empty state in voice.
- Add /claim/[slug]: the two verification paths for a signed-out person, the one-click email domain claim, the document upload, the dispute, pending, owner and other-organization states, and noindex.
- Add src/lib/claims: domain matching on registrable domains with shared hosts refused, evidence file rules and paths, the claim page state, approveClaim and rejectClaim for the admin queue (idempotent, service role, decision emails), and the claim submission paths with claimReceived.
- Detach every other profile attached to an organization when a claim on it is approved, so the claimant a dispute was decided against keeps their account as a donor and loses edit, posting, RSS and sign-on rights (src/lib/claims/review.ts).
- Undo the organization and profile writes when a later step of a claim approval fails, report partially_applied when the undo fails too, and take an organization back from a claimant before rejecting them (src/lib/claims/review.ts).
- Open the email domain claim path only for a website on its own registrable domain that is not a shared host and not a government, military or school name; state names under .us are public suffixes (src/lib/claims/domain.ts).
- Land an approved email domain claim on its claim page, which offers membership in the SPEC 5.10 words with a Join the coalition button until the organization holds a membership (src/app/claim, src/components/claims/ClaimPanel.tsx).
- Show Dashboard in the header only to someone who manages an organization, add Sign out for every signed-in person, and send a sign-in with no destination to the dashboard, the admin or the claim search by role (src/components/site/AccountLink.tsx, src/app/auth, src/app/login).
- Refuse a sign-out posted from another site (src/app/auth/signout/route.ts).
- Link a claimed organization on /claim to its claim page as a dispute, tell a signed-out visitor that a claimed profile goes to an admin, and say on a preview that claims are not set up instead of offering sign-in (src/components/claims).
- Insert the email domain claim's pending row through the request client and check the dispute marker write (src/lib/claims/submit.ts).

## Phase 5: Join and checkout

- Add /join: the Join the coalition header with the three things membership gets you, one PlanCard per paid tier with its cadence line, included list and Stripe price or Pricing to be confirmed, one primary button on Member monthly, the Featured add-on card and an Already a member link to /dashboard (src/app/join, src/components/join)
- Add the Featured add-on card: what Featured means in Donor Match in two sentences, its price, the cap per cause area only when settings featured.cap_per_cause is set, and the Waitlist form when the chosen organization's cause is full (src/components/join/FeaturedCard, FeaturedWaitlistForm)
- Add /join/start?tier=: a sign-in prompt to /login with next when signed out (and in preview mode), and when signed in the organization picker, the Featured checkbox when its Price exists and Continue to payment (src/app/join/start, src/components/join/JoinStartForm)
- Add the OrgPicker: name or EIN search through GET /join/search with a 250ms debounce and a two character minimum, results as a QuizOption radio group with name, city and EIN, the member's own organization preselected (src/components/join/OrgPicker, src/app/join/search)
- Add the startCheckout server action: re-reads the tier, the signed-in person and the organization, calls createMembershipCheckout and redirects to Stripe, and maps every StripeSetupError code to a Notice in voice (src/app/join/actions, src/app/join/_lib/messages)
- Add the joinFeaturedWaitlist server action, which writes featured_waitlist through the service role with the chosen cause key (src/app/join/actions)
- Add /join/success, not indexed: reads the Checkout Session to welcome the member, says the claim is pending with a link to /claim/[slug], says the membership is on its way until the webhook writes it, and shows a plain confirmation without Stripe or a session (src/app/join/success, src/app/join/_lib/success)
- Add 81 tests for the join unit: plan cards with and without prices and the single primary rule, the Featured card and waitlist, the picker, the start page states, every StripeSetupError mapping, the search route and the success page states
- Record Featured waitlist emails from /join through the request client under the featured_waitlist public insert policy instead of the service role (src/app/join/actions)
- Report a pending claim on /join/success only when nobody has claimed the profile; when someone else holds it, say who manages the membership and link to the profile instead of the claim page (src/app/join/_lib/success, src/app/join/success)
- Show /join/success only to the person whose id is in the Checkout Session's metadata.user_id, and title it Membership checkout in every state (src/app/join/success)
- Announce a missing or unknown organization on /join/start: the error is linked to the search box and focus returns there after each failed submit (src/components/join/OrgPicker, JoinStartForm)
- Name only the cause areas a recount found full when checkout reports Featured full (src/app/join/actions, _lib/messages)
- Line up the plan names, prices, lists and buttons across the three plan cards with a CSS subgrid, state the posting quota once per card and label the buttons Choose the monthly plan (src/components/join/PlanCard, PlanCards)
- Share listOf and the form error line instead of duplicating them in the join components (src/components/join/text, OrgPicker)

## Phases 5 and 6: Member dashboard

- Add the member dashboard at /dashboard with the organization name as the PageHeader eyebrow and a Profile, News, RSS, Membership and Agenda tab bar with aria-current (src/app/dashboard/layout.tsx, src/components/dashboard/Tabs.tsx).
- Render a pacific notice, "The dashboard needs a Supabase project. This preview has none.", on every dashboard tab when Supabase is not configured, so each route still returns 200 in preview mode.
- Add the Profile tab: mission, Markdown description, website, phone, donate page, up to five cause areas, cities served, countywide, a logo upload and "What you do" sliders for the 18 editable Donor Match dimensions. Saving keeps giving.money at 1 and the size keys as seeded.
- Upload logos from the browser straight to logos/<org id>/logo.<ext> with upsert, under the member's own session. The profile action then saves logo_path, but only when the path belongs to the member's own organization.
- Add the News tab: the quota line from news_quota_used, compose with a read-only excerpt preview, publish now, schedule in Pacific time or save a draft, and a list with Hide, Unhide, Publish now and Delete for drafts. The compose button is disabled with the SPEC 5.11 sentence when the quota is used.
- Add the RSS tab: one feed per organization, Test fetch (fetchFeed plus parseFeed, imports nothing), the last import time and status in plain words, Resume for a paused feed and Remove feed.
- Add the Membership tab: plan, posts per year, status in plain words, renewal date, the 14 day grace notice, Manage billing through the Stripe Customer Portal, and the Featured upsell with its Stripe price and a required confirm box. A card decline or the per-cause cap (which opens the waitlist form) is reported in words. Founding and comped memberships show no billing buttons.
- Add the Agenda tab: the positions the organization signed, with dates and a Withdraw button, and the open published positions with a Sign on button. A sign-on refused by row level security is explained in words.
- Make every dashboard write a zod-validated server action on the request client that re-reads the member's org_id from their profile, and add 136 tests: the schemas, the excerpt preview, the quota sentence, the membership states, Tabs aria-current, the components, and every action against a recording fake Supabase client.
- Count founding partner status and an admin Featured comp as Featured on the dashboard Membership tab: the gold tag shows and the upsell is hidden. The addFeatured action also refuses to charge a comped or founding organization (src/app/dashboard/_lib/membership.ts, membership/actions.ts).
- Tell members on the RSS tab when the hourly import skips their feed (no membership in good standing, or a hidden profile), using the cron's own rule, and stop promising hourly imports in that case (src/app/dashboard/_lib/rss.ts, rss/page.tsx, rss/actions.ts).
- Show Sign on on the Agenda tab only to verified organizations. Everyone else sees "Claim your profile to sign on." (SPEC 5.9).
- Remove Unhide from the News tab and accept only hide in setNewsStatus, so the dashboard cannot reverse an admin moderation hide.
- Put the number in the posting quota sentence when the database trigger refuses a post (SPEC 5.11).
- List a member's own stories and their RSS imports separately on the News tab, show the Scheduled status in the neutral tone, and stop repeating the closed-posting sentence.
- Check profile fields before uploading a logo, keep an uploaded logo across a refused save, and link group errors to their checkboxes.
- Label Policy Agenda deadlines on the dashboard "Deadline {date}", as the public pages do, and point the field error message to the fields above it.
- Read the signed-in profile once per dashboard request, shared by the layout and the tab.

## Phase 6: News and RSS

- Add /news: the county feed as a single column of NewsItem rows at prose width, with category Tags, a city select and a Coalition only toggle in the URL, 30 to a page with Pagination that keeps the filters, an empty state in voice, a Subscribe by RSS link and a preview mode notice (src/app/news/page.tsx).
- Add the News FilterBar, the NewsList column and the URL state helpers shared by the feed page and the RSS route (src/components/news).
- Add /news/[slug]: one member or coalition story with the source line linked to the profile, the long date, the category Tag, the headline as the h1, the Markdown body, More from the organization (up to five) and NewsArticle structured data; RSS items, drafts and missing slugs are a 404 (src/app/news/[slug]/page.tsx).
- Add /news/feed.xml: RSS 2.0 of the newest 50 published items with atom self link, guid, pubDate, escaped description, category and source, a ?category= filter that takes a cause label, a cause key or Coalition, 404 for an unknown category, and public s-maxage 900 caching (src/app/news/feed.xml).
- Add a small tested XML writer that escapes every text and attribute value and drops characters XML 1.0 forbids (src/app/news/feed.xml/rss-xml.ts).
- Add /api/cron/rss: the hourly import of member feeds behind CRON_SECRET, 503 without Supabase, good-standing organizations only, paused feeds skipped, oldest first, 60 feeds and a 240 second start budget per run, conditional fetches, upsert that ignores (org_id, rss_guid) duplicates with a row by row fallback, failure counting and a single paused email to the claimant (src/app/api/cron/rss).
- Add tests for the feed output, the News page, the story page, the FilterBar and the RSS cron with a fake service role client and a fake fetch (56 tests).
- Add /news: the county feed as a single column of NewsItem rows at prose width, with category Tags, a city select and a Coalition only toggle in the URL, 30 to a page with Pagination that keeps the filters, a Subscribe by RSS link and a preview mode notice (src/app/news/page.tsx).
- Map the News city filter to the places each city covers (Thousand Oaks includes Newbury Park and Westlake Village, Ojai includes Ojai Valley, Unincorporated Ventura County the unincorporated places), merging and paging several places in the page's query (src/app/news/news-query.ts).
- Add the News FilterBar with 44px touch targets on every filter Tag, the NewsList column, the URL state helpers and empty state copy that fits the filters set and links back from past the last page (src/components/news).
- Leave a member or imported story out of News, its RSS output and its story page when its organization is hidden from the public, instead of crediting it to the coalition (src/components/news/source.ts).
- Add /news/[slug]: one member or coalition story with the source line linked to the profile, the long date, the category Tag, the headline as the h1, the Markdown body, More from the organization or the coalition (up to five) and NewsArticle structured data; RSS items, drafts, hidden profiles and missing slugs are a 404 (src/app/news/[slug]/page.tsx).
- Add /news/feed.xml: RSS 2.0 of the newest 50 published items with atom self link, guid, pubDate, an HTML-escaped description, category and dc:creator, a ?category= filter that takes a cause label, a cause key or Coalition, 404 for an unknown category, public s-maxage 900 caching and no caching for requests with a Supabase session cookie (src/app/news/feed.xml).
- Add a small tested XML writer that escapes every text and attribute value and drops characters XML 1.0 forbids, plus escapeHtml for plain text in descriptions (src/app/news/feed.xml/rss-xml.ts).
- Add /api/cron/rss: the hourly import of member feeds behind CRON_SECRET, 503 without Supabase, good-standing organizations with a public profile only, paused feeds skipped, oldest first, 60 feeds and a 240 second start budget per run, ETag and If-Modified-Since only from the last successful fetch, relative item links resolved against the feed URL, one insert per feed with a row by row fallback that ignores (org_id, rss_guid) duplicates, failure counting and a single paused email to the claimant (src/app/api/cron/rss).
- Add tests for the feed output, the News page, the story page, the FilterBar, the empty state and the RSS cron with a fake service role client and a fake fetch (79 tests).

## Phase 7: Home, About and Policy Agenda

- Replace the provisional home page: the navy hero keeps its Phase 0 headline, subhead and buttons and adds the generated Stats (registered nonprofits, cities, reported revenue), each with its stored source, dropping any Stat without a value or a source (src/app/page.tsx, src/components/home).
- Add the three latest News stories to the home page as NewsItem cards with coalition announcements featured and a quiet All news link, left out when there are no stories (src/components/home/LatestNews.tsx).
- Add the Policy Agenda teaser to the home page: the newest position's title, its sign-on count, a quiet Read the position button, and the gold Draft and deadline Tags (src/components/home/PolicyTeaser.tsx).
- Point the home member strip's Find your organization button to /claim as SPEC 5.1 says (src/components/home/MemberStrip.tsx).
- Add /about with What we are, Policy Agenda (a card per position with summary, sign-on count and Tags, or an empty state), Sector numbers (the home Stats plus every sourced stats.extra entry) and Contact (site config fields when set, otherwise Contact details are being finalized.) (src/app/about/page.tsx).
- Add /about/policy/[slug]: the Policy Agenda eyebrow, the title as h1, the summary as lead, the Position, Evidence and The ask sections in order, the coalition signature and the sign-on panel; drafts are read only in preview mode and are noindex (src/app/about/policy/[slug]/page.tsx).
- Mark placeholder evidence with a gold Evidence placeholders. Not published. notice wherever the text contains [PLACEHOLDER, and mark sections that still carry [CONFIRM items the same way (src/app/about/policy/[slug]/page.tsx).
- Add the sign-on panel: the count, the signed organizations linked to their profiles with their cities, Sign on or Signed for a verified member, and Claim your profile to sign on. for everyone else and in preview mode (src/components/policy).
- Add the Sign on server action, which inserts sign_ons through the request client so row level security and can_sign_on decide, treats a repeat sign-on as signed and revalidates the position, About and home (src/app/about/policy/[slug]/actions.ts).
- Add the default Open Graph image (1200 by 630): the stacked reverse lockup on navy read from tokens.json with the tagline in Newsreader, through a reusable renderOgImage({ title }) for other routes (src/app/opengraph-image.tsx, src/components/home/og.tsx).
- Add a WOFF2 decoder and a variable font instancer so the Open Graph image can draw Newsreader from public/fonts at the heading weight with its optical size following the font size; satori reads neither WOFF2 nor variable fonts (src/components/home/woff2.ts, font-instance.ts, sfnt.ts).
- Add /privacy and /terms as noindex draft placeholders: a gold notice naming SPEC 14 item 10, headings with one sentence each about what the code does, and membership fees and lobbying left as [CONFIRM entity type, SPEC 14 item 7] (src/app/privacy, src/app/terms, src/components/home/LegalDraft.tsx).
- Add tests for the home page, About, the position page and its sign-on states, the Sign on action, the sign-on viewer, the Stats helper, the legal pages, the Open Graph renderer, the WOFF2 decoder and the font instancer (95 tests).
- Drop the unsourced "run by its members" line from About: who runs the coalition is a [CONFIRM] placeholder shown as a gold notice in preview mode only, pending SPEC 5.8 and SPEC 14 item 7 (src/app/about/page.tsx).
- Say the Directory lists the county's nonprofits from public IRS records and that every listing is free, instead of claiming every nonprofit the IRS records (src/app/about/page.tsx).
- Label the cities Stat Incorporated cities, matching its source line (src/components/home/stats.ts).
- Lead with the ask on a policy position: the sign-on panel comes before the letter on phones and in reading order, moves to the right column from lg, and puts Sign on or the claim prompt above the list of signed organizations (src/app/about/policy/[slug]/page.tsx, src/components/policy/SignOnPanel.tsx).
- Complete the draft privacy page with the claim note and evidence document, published profile details, logos and News stories, Stripe-hosted billing, Vercel Analytics, shareable results links and the sign-in cookie (src/app/privacy/page.tsx).
- Word the legal draft notice in the coalition's voice and show Membership fees and Lobbying on /terms as not yet written, keeping the [CONFIRM entity type] marker in code only (src/components/home/LegalDraft.tsx, src/app/terms/page.tsx).
- Give each Policy Agenda position its own Open Graph image with the position title in Newsreader, drafts only in preview mode and a 404 for unknown slugs (src/app/about/policy/[slug]/opengraph-image.tsx).

## Phase 8: Admin and exports

- Add the admin shell: /admin layout with the Admin page header and a tab bar to Organizations, Claims, News, Policy, Donor Match, Exports and Data (aria-current on the section you are in), noindex, force-dynamic (src/app/admin/layout.tsx, src/components/admin/AdminTabs.tsx, AdminTabList.tsx).
- Gate every admin page, server action and export route on requireAdmin and then the service role client (getAdminContext); preview mode renders the pacific notice "Admin needs a Supabase project. This preview has none." and returns 200 (src/lib/admin/guard.ts, src/components/admin/AdminUnavailable.tsx).
- Add the plain admin table (body-sm rows, t-label headers on surface-sunken, tabular figures, its own horizontal scroll) and a useActionState form wrapper that reports every action outcome in text (src/components/admin/AdminTable.tsx, AdminActionForm.tsx, src/lib/admin/action-state.ts).
- Add the Organizations screen at /admin and /admin/organizations: name or EIN search, claimed, verified, featured, tier, city and cause filters as a GET form, 50 rows a page, hidden organizations included (src/app/admin/organizations).
- Add the organization edit page: inline edit of name, mission, website, donate link, cause areas, cities served, countywide, Donor Match eligibility, Featured comp, founding partner and IRS status, with reconcile_featured called right after every save (src/app/admin/organizations/[id]).
- Add Merge into: moves sign-ons (dropping duplicates), RSS feeds, News (hiding duplicate imports), claims, the membership when the target has none and an unclaimed target's claim, recomputes Featured, then marks the source unknown with [Merged into <ein>] in its mission, in explicit idempotent order with no transaction (src/lib/admin/merge.ts).
- Add the claims queue: pending claims oldest first with claimant email, method, note, a ten-minute signed link to the claim-evidence file and a dispute marker; Approve and Reject with a note through approveClaim and rejectClaim; resolved claims newest first (src/app/admin/claims).
- Add News moderation: every item newest first with status and source filters, Hide and Unhide, Feature and Unfeature on coalition announcements only, a category select per row, and a coalition announcement form that uses the member excerpt helper (src/app/admin/news).
- Add Policy Agenda admin: list with what blocks publishing, create and edit forms for the three sections, deadline and status, Publish and Mark adopted; any public save is refused while a section is empty or contains [PLACEHOLDER or [CONFIRM, naming the section (src/app/admin/policy, src/lib/admin/policy.ts).
- Add Donor Match admin: edit the four match.* settings and featured.cap_per_cause with ranges, preview assembled results with scores for a saved quiz id or pasted answers over match_candidates, and the Featured score distribution over the last 500 saved quizzes with its source line (src/app/admin/match, src/lib/admin/settings.ts, distribution.ts).
- Add the Prospects and members CSV exports at /admin/exports/prospects.csv and /admin/exports/members.csv: requireAdmin, streamed, every field quoted, quotes doubled, formula cells prefixed with an apostrophe, CRLF, dated attachment filenames (src/app/admin/exports, src/lib/admin/csv.ts, exports.ts).
- Add the Data screen: the last ten import_logs rows with counts, Run the IRS refresh now (runImport in refresh mode with the Supabase store, as the cron runs it, maxDuration 300) reporting counts or the refusal, and unresolved import_review rows 100 a page with Resolve (src/app/admin/data, src/lib/admin/imports.ts).
- Add admin tests: CSV writer, both export routes with a recording fake client and mocked auth, the publish guard, the merge write order, settings validation, the score distribution math, the claims queue with a mocked review module, every screen with sample rows and every page in preview mode (124 tests).
- Record every admin hide and merge in an admin-only settings row (admin.hidden.<org id>); put them back after the manual IRS refresh and list the ones the cron refresh undid on the Data screen with Hide them again (src/lib/admin/hides.ts, src/app/admin/data).
- Merge into no longer writes a note into the public mission: it records the merge as an admin hide, sets the source to IRS status unknown and out of Donor Match, clears its claim and Verified tag, and may run again on a source the IRS refresh showed again (src/lib/admin/merge.ts).
- Add comped memberships to the organization edit page: comp a founding, weekly, monthly or quarterly membership, change its tier or end it; Stripe-billed memberships are shown read-only; a new founding partner with no membership gets the comped founding membership automatically (src/lib/admin/memberships.ts, src/components/admin/MembershipCompForm.tsx).
- Add a Quick edit to each Organizations row for Donor Match eligibility, Featured comp, founding partner and Hidden from the site, saved through the same path as the full edit (src/components/admin/OrganizationQuickEdit.tsx).
- Show the claim decision outcome above the claims queue, so the admin always sees whether the claimant was emailed after the decided row leaves the list (ClaimDecisionQueue in src/components/admin/ClaimDecisionForm.tsx).
- Hide only published News items and Unhide only hidden ones, with the expected status in each write, so a member's draft is never published from the admin (src/app/admin/news).
- Add Delete to Policy Agenda positions: draft or archived positions with no sign-ons only, after a confirming tick; Publish no longer shows on an adopted position (src/app/admin/policy, src/components/admin/PolicyDeleteForm.tsx).
- Answer 200 with the preview notice from both CSV export routes when Supabase is not configured, as the admin pages do (src/lib/admin/export-route.ts).
- Give the CSV download links 44px button targets, link only active organizations to their public profile, show membership tiers as words on the edit page, warn that the IRS refresh resets a name edit, and link checkbox group errors to every box in the group (src/app/admin, src/components/admin).
- Send the hidden-profile notice from src/lib/admin/imports.ts instead of importing it from the cron route file.
- Add tests for admin hides, comped memberships, the delete guard, the claims queue message, News visibility, the row edit, founding membership creation and the Data screen re-hide (155 tests in the unit).

## Integration: shared changes and workaround removal

- Add migration 20261028000100_integration: organizations.admin_hidden and merged_into (never itself, on delete set null), news_items.moderated and quiz_results.shown_count, with guard triggers so only an admin or the service role changes admin_hidden, merged_into or moderated (supabase/migrations/20261028000100_integration.sql).
- Leave admin-hidden organizations and moderated stories out of organizations_public_select, news_items_public_select, search_organizations, organization_by_slug and match_candidates, and keep a member from updating or deleting a moderated story (supabase/migrations/20261028000100_integration.sql).
- Recreate search_organizations with a cities parameter (every place a city option covers, one ranked, paged list) and an updated_at column, the id breaking final ties so pages never overlap, with the same anon, authenticated and service role grants (supabase/migrations/20261028000100_integration.sql).
- Replace the news_items (org_id, rss_guid) partial index with a real unique constraint so the RSS upsert can use onConflict org_id,rss_guid, and keep one Featured waitlist row per organization, cause area and email in any case (supabase/migrations/20261028000100_integration.sql).
- Declare the integration columns in database.types.ts (admin_hidden and merged_into required in Row; moderated and shown_count optional in Row until every row builder sets them) with the merged_into relationship, and add ADMIN_ONLY_ORGANIZATION_COLUMNS, ADMIN_ONLY_NEWS_COLUMNS, UNIQUE_VIOLATION, NEWS_RSS_CONFLICT_TARGET and SearchOrganizationsArgs to src/lib/supabase/types.ts.
- Set admin_hidden false and merged_into null on every IRS seed row and founding partner row; the refresh never writes admin_hidden, merged_into or moderated, so an admin hide or merge survives every monthly run (src/lib/irs/run-import.ts, map-row.ts).
- Move notifyHiddenProfile into src/lib/irs/notify.ts, shared by the IRS refresh cron route and the admin Data screen (src/lib/irs/notify.ts, src/app/api/cron/irs-refresh/route.ts, src/lib/admin/imports.ts).
- Regenerate data/fixtures from the October 2026 file with the admin_hidden and merged_into columns: 3,855 organizations, stats.json unchanged.
- Add static tests for the integration migration and the new types, an IRS refresh test that keeps an admin hide and a merge, and the notifier tests (supabase/migrations.test.ts, src/lib/irs).
- List all eight migrations in apply order and document the admin hide, merge and News moderation rules in supabase/README.md.
- Add static tests for the integration migration and the new types, an IRS refresh test that keeps an admin hide and a merge (including a merged organization the file drops, which goes to unknown with its hide and merge target kept), and notifier tests that check both the cron route and the admin Data screen's manual refresh pass the shared notifier to runImport (supabase/migrations.test.ts, src/lib/irs).
- Add placesForCityOption to src/data/cities.ts. It returns every city_normalized value a city option covers: Thousand Oaks with Newbury Park (Thousand Oaks) and Westlake Village, Ojai with Ojai Valley, and Unincorporated Ventura County with its ten places. There is a test for each option (src/data/cities.test.ts).
- Map a city option to every place it covers in searchOrganizations and listNews in both data backends. Any other value counts as one place. In Supabase mode search_organizations gets the new cities parameter and News filters the embedded organization's city with in, so a page gets one ranked, paged result (src/lib/data).
- Carry updated_at on OrgCardData, and updated_at and revenue_source on MatchResultOrganization (src/lib/data).
- Leave admin_hidden organizations out of every public organization read, and the names of hidden organizations off the sign-on list. Leave moderated stories, and member or RSS stories whose organization is not public, out of every public News read. Both backends apply these filters explicitly so a member never sees their own hidden profile or story on a public page (src/lib/data).
- Credit the coalition as a story's source in newsToItemProps only for a coalition announcement (src/lib/data/format.ts).
- Add setQuizResultEmail to the DataSource: an update through the service role in Supabase mode and a rewrite of .cache/quiz-results in preview. Record shown_count through saveQuizResult's shownCount, and fill verified_at, admin_hidden and merged_into on fixture organizations (src/lib/data).
- Replace a data source kept on globalThis from before a hot reload, so next dev serves a changed backend without a restart (src/lib/data/index.ts).
- Reword the sample coalition story in data/fixtures/news.json. It now says it is a sample and that nonprofits the IRS lists in the county as charities, civic leagues and business leagues are in the Directory, instead of claiming every nonprofit has a profile.
- Break Donor Match ties by verified first, then by a stable hash of the organization id seeded with a fingerprint of the donor's answers. Equal scores no longer fall back to alphabetical order, and the same answers always give the same order (src/lib/match).
- Refuse the Featured add-on for a founding partner or an admin Featured comp with the new StripeSetupError code already_featured, before Stripe is called (src/lib/stripe/checkout.ts).
- Wrap getUser and getProfile in React cache() and have getProfile read through getUser, so a request checks the session with the Auth server once (src/lib/auth/session.ts).
- Add tests for hidden and moderated reads, city options in both backends, setQuizResultEmail, shown_count, the Donor Match tie-break, already_featured and one session check per request.
- Leave admin_hidden organizations out of every public organization read, and the names of hidden organizations off the sign-on list. Leave moderated stories, and member or RSS stories whose organization is not public, out of every public News read. Both backends apply these filters explicitly, so a member never sees their own hidden profile or story on a public page (src/lib/data).
- Read the Donor Match candidates from match_candidates in pages of 1000 ordered by id, so every eligible organization is scored past PostgREST's max rows and the order does not depend on the scan. Read the verified ids through the request client, paged the same way. readMatchCandidates is exported for the admin preview (src/lib/data/supabase.ts).
- Refuse the Featured add-on for a founding partner or an admin Featured comp with the new StripeSetupError code already_featured, both in addFeaturedToMembership and when membership Checkout is asked for Featured, before Stripe is called (src/lib/stripe/checkout.ts).
- Add tests for hidden and moderated reads, city options in both backends, setQuizResultEmail, shown_count, paged Donor Match candidates, the Donor Match tie-break, already_featured in both Stripe paths and one session check per request.
- Let SearchField submit with a form and report an error: name, autoComplete, required and form go on the input, error renders the FieldError line with the alert border and aria-invalid, and a given aria-describedby is kept ahead of the hint and error ids; the kit's seven props are unchanged (src/components/ui/SearchField.tsx, ui.css).
- Type Button as a link or a button: target and rel are accepted only beside href, target _blank without a rel gets rel noopener, and a same-site path still renders next/link; SubmitButton refuses both (src/components/ui/Button.tsx, src/components/form/SubmitButton.tsx).
- Give every filter chip (button.vcn-tag) a 44px touch target in ui.css itself, an invisible ::before extension on a position relative chip, and add the vcn-chips list class whose space-5 row gap keeps two rows of targets apart (src/components/ui/ui.css).
- Keep the gold top rule on a hovered Featured OrgCard, and let the card head wrap when it carries both Verified and Featured so the name is never squeezed beside the Tags (src/components/ui/OrgCard.tsx, ui.css).
- Export FieldError, FieldHint and describedBy from @/components/form, accept datetime-local in TextField, and give Fieldset an error prop shown under the legend and linked through the fieldset's aria-describedby (src/components/form).
- Import Container and Section in the client error boundary from their own files, so it no longer reaches the header's account link through the site barrel; AccountLink now imports the session reader directly and is marked server-only (src/app/error.tsx, src/components/site/AccountLink.tsx).
- Show a SearchField with an error, a Button that opens an outside page in a new tab, filter chips on vcn-chips with their touch targets outlined, a Verified and Featured OrgCard at card-min width, a datetime-local field and a Fieldset error on /styleguide (src/app/styleguide).
- Add tests for the Button link types, the chip touch target and row gap, the SearchField form props and error, the OrgCard head wrap and featured hover rule, the form helper exports, TextField types, the Fieldset error, the error boundary without the site barrel and the styleguide demos (61 new tests in the unit).
- Let Button take target and rel beside an href typed string. target _blank without a rel gets rel noopener, a same-site path still renders next/link, and a disabled link drops href, target and rel. A props object typed with the kit's ButtonProps still spreads into Button. Without href, target is refused and a button drops rel, and SubmitButton refuses both (src/components/ui/Button.tsx, src/components/form/SubmitButton.tsx).
- Add tests for the following, 64 new tests in the unit (src/components/ui/Button.test.tsx with next/link mocked): the Button link types; next/link for same-site paths only; a disabled link without href, target or rel; the kit ButtonProps spread; the chip touch target and row gap; the SearchField form props and error; the OrgCard head wrap and featured hover rule; the form helper exports; TextField types; the Fieldset error; the error boundary without the site barrel; and the styleguide demos.
- Read the Directory through one searchOrganizations call that takes the city option, so Thousand Oaks, Ojai and Unincorporated Ventura County are ranked and paged with every place they cover by the data layer; the multi-place merge, placesForCity and MAX_READ_PAGES are gone, and a page past the end still goes to the last page (src/app/directory/search.ts, page.tsx).
- Date /sitemap.xml profile entries from the updated_at every search row now carries, with no per-organization getOrganizationBySlug lookup in preview mode (src/app/directory/sitemap-entries.ts, src/app/sitemap.ts).
- Make the Directory search a GET form to /directory with the box named q and the active filters in hidden inputs, so Enter searches before the page hydrates and without JavaScript; once hydrated the debounced router.replace runs as before, with q first as directoryHref writes it, and the box sets autocomplete off (src/components/directory/SearchForm.tsx).
- Fold the Directory filters into a details element below 768px, labeled Filters with the number set (Filters (2)), open on a page with a filter set and closed otherwise; each filter group is one sideways-scrolling row on a phone, so an open panel is four rows of chips instead of seventeen, and a hidden pressed chip is scrolled into view; from 768px the summary is hidden and the filters always show through ::details-content (src/components/directory/FilterBar.tsx).
- Put the Directory filter chips on ui.css's vcn-chips and its 44px chip targets and drop the local hit-area classes (src/components/directory/FilterBar.tsx).
- Link the profile's website (now a quiet Button) and Donate through Button's typed target and rel instead of the untyped spread, with the separating space outside the screen reader text (src/app/directory/[slug]/page.tsx).
- Update Directory tests: one searchOrganizations call per page with the city option passed through, Unincorporated Ventura County with and without a search, the redirect from one read, sitemap dates from search rows with no per-row lookup, the GET form and its hidden inputs, the Filters details states and count, the pressed-chip scroll and the typed profile links (57 tests in the unit).
- Set the phone Filters panel by its rule again (open with a filter set, closed without one) whenever the Directory filters change through a link or Back, such as Clear the search and filters or the header's Directory link, since Next keeps the filter bar mounted across those navigations. The panel's own chips, its Clear filters link and a new search leave it as the person left it (src/components/directory/FilterBar.tsx).
- Add Directory filter panel tests for link and Back navigation, for chips and Clear filters clearing the last filter, and for a search that keeps the panel's state (59 tests in the unit).
- Pass the News city filter to listNews as a city option and drop the page's own city to place mapping and merged paging; news-query.ts is gone (src/app/news/page.tsx).
- Rely on the data layer for which stories /news, /news/[slug] and /news/feed.xml show: a story an admin moderated and every story from an organization that is not active or that an admin hid or merged are left out there, and the local visibility filter is gone (src/components/news/NewsList.tsx, src/app/news/feed.xml/news-feed.ts).
- Credit a News story to the coalition only when it is the coalition's own, through newsSourceName, for the story page source line, its NewsArticle author and the feed's dc:creator (src/components/news/source.ts).
- Answer 404 on /news/[slug] for a member story that comes back with no organization instead of crediting it to the coalition (src/app/news/[slug]/page.tsx).
- Put the News filter chips on the shared vcn-chips row from ui.css and drop the local 44px hit area classes (src/components/news/NewsFilters.tsx).
- Store RSS imports with one upsert on org_id,rss_guid that ignores duplicates, now that news_items_org_rss_guid_key is a real constraint; the row by row fallback is gone (src/app/api/cron/rss/import-feeds.ts).
- Skip the RSS feed of an organization an admin hid or merged into another (admin_hidden), as well as one the IRS does not list as active (src/app/api/cron/rss/import-feeds.ts).
- Add tests for the city option pass-through, moderated and admin-hidden stories on the feed, story page and RSS output, the coalition credit rule, the vcn-chips row, the upsert and its slug failure, admin-hidden feeds and If-Modified-Since across a failure and a recovery (89 tests in the unit).
- Add tests for the city option pass-through, moderated and admin-hidden stories, stories from organizations the IRS lists as revoked or unknown and from no organization row on the feed, story page and RSS output (city and category filters included), the coalition credit rule, the vcn-chips row, the upsert and its slug failure, admin-hidden feeds and If-Modified-Since across a failure and a recovery (89 tests in the unit).
- Save shown_count with every Donor Match result (how many top results come before the five more) and split the results page at it. A result saved without one keeps the Phase 3 split, and only then does the page read match.results_count (src/app/api/match/route.ts, src/app/match/results/[id]/load.ts).
- Store the Email me my matches address through data.setQuizResultEmail after a send, so preview mode stores it in .cache/quiz-results too. The action no longer creates its own service role client (src/app/match/results/[id]/actions.ts).
- Add the ProPublica Nonprofit Explorer revenue line to a Donor Match results source caption when a card's revenue came from ProPublica. When only some cards in the list are enriched, the line names those organizations (src/app/match/results/[id]/copy.ts, page.tsx).
- Add Donor Match tests for the saved shown_count split, the address write through the data layer, the ProPublica caption, and a tied-score order through POST /api/match that is reproducible and not alphabetical (90 tests in the unit).
- Add the ProPublica Nonprofit Explorer revenue line to a Donor Match results source caption when a card's revenue came from ProPublica. It is dated by the return's tax period when the card carries one, as on the profile, and names the organizations for each period when only some cards are enriched or their periods differ (src/app/match/results/[id]/copy.ts, page.tsx).
- Add Donor Match tests for the saved shown_count split, the address write through the data layer, the ProPublica caption with and without a tax period, and a tied-score order through POST /api/match that is reproducible and not alphabetical (93 tests in the unit).
- Submit the /claim search box as q itself through SearchField's name prop and drop the hidden mirror input and the client state, so the claim search works before hydration and without JavaScript (src/components/claims/ClaimSearchForm.tsx).
- Refuse a claim on a profile an admin hid or merged (admin_hidden): the claim actions stop with 'This profile is no longer listed in the Directory, so it cannot be claimed.', the claim page is a 404, and approveClaim refuses it with organization_hidden while a rejection still clears the queue; a domain claim hidden between the page and the click is taken back with no email (src/lib/claims, src/app/claim/[slug]).
- Read Sec-Fetch-Site first on POST /auth/signout: cross-site or same-site is refused whatever the Origin says, then an Origin must name this host (src/app/auth/signout/route.ts).
- Add tests for the no-JavaScript claim search, the hidden profile refusals on both claim paths, the claim page and the admin approval, and the extra sign-out cross-site cases (127 tests across the claims, auth, login and admin claims files).
- Refuse a claim on a profile an admin hid or merged (admin_hidden). The claim actions stop with 'This profile is no longer listed in the Directory, so it cannot be claimed.' and the claim page is a 404. approveClaim refuses it with organization_hidden, including when the hide lands between the approval's read and its organization write, which now requires admin_hidden false. A rejection still clears the queue. A domain claim hidden between the page and the approval is taken back with no email (src/lib/claims, src/app/claim/[slug]).
- Add tests for the no-JavaScript claim search, the hidden profile refusals on both claim paths (including a hide between the approval's read and its write), the claim page and the admin approval, and the extra sign-out cross-site cases (130 tests across the claims, auth, login and admin claims files).
- Pass the join organization picker's error to SearchField's error prop instead of setting aria-describedby and aria-invalid in an effect. The error now shows once, under the search box, with the alert border, and the results list points to the same line. The deep import of FieldError is gone (src/components/join/OrgPicker.tsx).
- Treat a repeat Featured waitlist request from /join as success. A unique violation (23505 on featured_waitlist_org_cause_email_key) gets the same You are on the Featured waitlist message as the first request (src/app/join/actions.ts).
- Map the StripeSetupError code already_featured to a gold Notice: Your organization is Featured already, with a line asking the person to clear the Featured box and continue with the plan alone. No waitlist is offered (src/app/join/_lib/messages.ts).
- Update the join tests for the SearchField error placement and its links, the error with no organization listed, the already_featured notice in the action and in the start form, and the waitlist unique violation (97 tests in the unit).
- Treat a repeat Featured waitlist request for an organization from /join as success. A unique violation (23505 on featured_waitlist_org_cause_email_key) gets the same You are on the Featured waitlist message as the first request (src/app/join/actions.ts).
- Map the StripeSetupError code already_featured to a gold Notice next to Continue to payment: Your organization is Featured already, with a line asking the person to clear the Featured box and continue with the plan alone. No waitlist is offered (src/app/join/_lib/messages.ts).
- Update the join tests for the SearchField error placement and its links, the error with no organization listed, the already_featured notice in the action and in the start form (including its place next to the button), and the waitlist unique violation (97 tests in the unit).
- Import FieldError, FieldHint and describedBy from @/components/form in the dashboard, build the News schedule field from TextField type datetime-local, and give the cause area and cities served groups their error through Fieldset, still linked to every box in the group (src/components/dashboard).
- Show a story an admin moderated as Hidden by the coalition on the News tab with no Hide, Unhide or Delete, and bring back Unhide for a story the member hid; every member write to a story filters on moderated = false (src/app/dashboard/news, _lib/news.ts, _lib/schemas.ts).
- Map already_featured from addFeaturedToMembership on the Membership tab to the no-charge sentence and drop the action's own founding and comp read, which the Stripe library now makes (src/app/dashboard/membership/actions.ts).
- Start a feed over on every save from the RSS tab: error_count 0, last_status and last_fetched_at cleared, and the ETag dropped only for a new address, so a paused feed resumes and the first-import window applies (src/app/dashboard/rss/actions.ts).
- Treat an admin hide like an IRS hide on the dashboard: the Profile tab drops the View your public profile link and says the coalition hid the profile, the News tab says stories are off News and links none, and the RSS tab says imports are paused (src/app/dashboard/_lib/visibility.ts, page.tsx, news/page.tsx, _lib/rss.ts).
- Read the signed-in profile through the cached getProfile in the dashboard layout and pages instead of a dashboard-only cache wrapper (src/app/dashboard/_lib/member.ts, layout.tsx).
- Add dashboard tests for moderated and member-hidden stories, unhide, the feed reset, already_featured, admin-hidden profiles, the schedule field and the group errors (17 files, 177 tests in the unit).
- Count a repeat Featured waitlist join from the Membership tab as joined: one insert per full cause area, with a unique violation on (org_id, cause_area, lower(email)) treated as already recorded, so one existing row no longer blocks a newly full cause (src/app/dashboard/membership/actions.ts).
- Answer a founding membership's Featured request with the no-charge sentence before the active check, as the Membership tab already shows founding as Featured (src/app/dashboard/membership/actions.ts).
- Stop saying stories stay on News on the RSS and News tabs while the profile is hidden: a lapsed membership on a hidden profile now gives the hidden reason and says imports wait for a public profile, and Remove feed says imported stories are kept (src/app/dashboard/_lib/rss.ts, news/page.tsx, rss/actions.ts).
- Hide and Unhide an organization through organizations.admin_hidden, in the row edit and as a Hidden from the site box on the edit page. The IRS status is read-only information again and no save writes it (src/lib/admin/organizations.ts, src/components/admin/OrganizationQuickEdit.tsx, OrganizationEditForm.tsx).
- Merge into now sets admin_hidden and merged_into on the source. It no longer sets IRS status unknown or turns off Donor Match. It points earlier merges into the source at the target, hides a duplicate RSS story with moderated, and refuses a target that the IRS lists as inactive, that an admin hid or that was itself merged (src/lib/admin/merge.ts).
- List the organizations merged into an organization on its edit page. Name and link the organization a merged one went into, and offer no second merge form (src/app/admin/organizations/[id]/page.tsx).
- Show Hidden with its reason (admin hide, merged into another organization, IRS status) in place of a public profile link for every organization the public cannot see (src/app/admin/organizations/screen.tsx, [id]/page.tsx).
- Unhiding a merged organization also clears merged_into. What the merge moved stays with the other organization (saveOrganizationChanges).
- Retire the admin.hidden settings record (src/lib/admin/hides.ts and its tests), the Data screen's list of hides the refresh undid with its Hide them again button, and the re-hide step after the manual IRS refresh. The refresh never writes admin_hidden or merged_into (src/app/admin/data).
- Hide and Unhide a News story through news_items.moderated only, never its status, so an admin never publishes a member's draft. Drafts get no Hide. The table shows Hidden by an admin beside the member's own status, has an Admin hide filter and links a story page only while the story is on the feed (src/app/admin/news, src/lib/admin/news.ts).
- Leave organizations an admin hid or merged out of the Prospects CSV, since their profile and claim links would not open (src/lib/admin/exports.ts).
- Make the CSV download links Buttons with href for 44px targets. The export routes answer the Next.js router's prefetch and navigation requests with an empty 204, so a prefetch never runs an export and a click falls back to a browser download (src/app/admin/exports, src/lib/admin/export-route.ts).
- Show the cause area and cities served errors through the Fieldset error prop, named by the group and every box in it, in place of the hand-made group error (src/components/admin/OrganizationEditForm.tsx).
- Update the admin tests for the new flags: merge order and refusals, hide and unhide saves, News moderation, the export router guard, the Fieldset errors and the Data screen (166 tests in the unit).
- Make the CSV download links on /admin/exports plain anchors with the Button classes (same look, 44px targets) instead of next/link Buttons, so a second download of the same file in one visit works. The Next.js router skips a repeat hard navigation to the same URL until the page reloads. The export routes still answer a router prefetch or navigation with an empty 204 (src/app/admin/exports/page.tsx, src/lib/admin/export-route.ts).
- Merge into leaves an open claim with the source when the same person already has an open claim on the target, including the same claimant on both. The one-open-claim index can no longer stop the merge, and the result says which claims stayed and asks the admin to settle a pending one in the claims queue (src/lib/admin/merge.ts).
- Merge into reads the source's imported stories a page at a time and sends the duplicate RSS lookups and hides in chunks under the gateway URL limit (chunkForFilter), so an organization with a long feed history can still be merged (src/lib/admin/merge.ts).
- Show the reason on screen when an admin lifts the hide on a story that stays off the feed because the member hid it or it is still a draft. A quiet row form now shows a success that carries details, and the Hide and Unhide form keeps its state through the page refresh (src/app/admin/news, src/components/admin/AdminActionForm.tsx).
- Reword the home hero subhead so it no longer claims the Policy Agenda speaks for the whole sector or that the Directory holds every county nonprofit: a Policy Agenda that organizations sign, a Directory of nonprofits across the county drawn from public IRS records, a News feed of what members publish (src/app/page.tsx).
- Render the home page's latest News exactly as listLatestNews returns it, without slicing it again; moderation and hidden organizations are left to the data layer (src/app/page.tsx).
- Label the organization count Stat Nonprofits in the Directory instead of Registered nonprofits, because the count is what the IRS import kept, not every exempt organization in the county (src/components/home/stats.ts).
- Call Ventura County Nonprofits a coalition for the nonprofits of Ventura County on About and in its description, not the coalition of every nonprofit, and say the Directory lists nonprofits across the county drawn from public IRS records (src/app/about/page.tsx).
- Say each Policy Agenda position shows how many organizations signed it, not that it lists every one, since a signature from a profile that is no longer public is counted but not named (src/app/about/page.tsx).
- Add a muted line to the sign-on panel when the count is larger than the list, saying how many signing organizations are not listed because their profiles are not public; hidden profiles are never linked (src/components/policy/SignOnPanel.tsx, format.ts unlistedSignOnLine).
- Complete the draft privacy page with the sign-in email for everyone who signs in, the Featured waitlist email and cause area, and the name and city shown on a signed Policy Agenda position (src/app/privacy/page.tsx).
- Say on /terms that the site lists nonprofits across Ventura County drawn from public IRS records instead of the county's nonprofits (src/app/terms/page.tsx).
- Add tests for the reworded home, About, terms and privacy copy, the unlisted sign-on line and panel, a position whose sign-on list is shorter than its count, and the home page passing News through unfiltered.
- Offer Sign on only to an organization whose profile is public: the position page shows the claim prompt, and the Sign on action refuses an organization the IRS no longer lists as active or an admin hid or merged, because can_sign_on checks only verified and the role (src/components/policy/viewer.ts, src/app/about/policy/[slug]/actions.ts).
- Label the organization count Stat 'Nonprofits drawn from IRS records', not 'Nonprofits in the Directory', because the import summary keeps counting an organization an admin hides or merges later (src/components/home/stats.ts).
- Say on /terms that the site links to an organization's own website and donate page when its profile has them, not to each organization's own pages (src/app/terms/page.tsx).
- Say on About that the Policy Agenda sets out the positions we take and how many organizations signed each one, not the organizations that sign them (src/app/about/page.tsx).
- Test the home page's News pass-through with four stories, one marked moderated, and test the sign-on refusal for hidden, merged and revoked organizations in the viewer and the action.

## Open questions for Luke

Beyond SPEC.md section 14, which still stands in full:

- Featured threshold: at featured_min_score 0.30 New West Symphony clears in 92.5% of 200 random quizzes and Startup Ventura in 95.5%. Keep 0.30 or tune it.
- Policy Agenda sign-on: the schema gates it on a verified profile (SPEC 4 and 5.9). If a paid membership should gate it too (SPEC 5.10 and 8.1 read that way), can_sign_on is the one-line change.
- ZIP list: the twenty PO Box ZIPs in src/data/ventura-county-zips.ts come from a non-authoritative site; confirm against USPS or HUD before the first production import. Decide whether 91377 (Oak Park, wholly in the county per the Census file) stays in the main list and whether 93067 (Summerland, Santa Barbara County) stays out.
- County-line ZIPs: about 820 rows with Chatsworth, West Hills, Malibu, Carpinteria, Canoga Park and Frazier Park addresses on shared ZIPs go to review and are not imported. Drop them silently instead if review is not worth it.
- Place names: the IRS file also uses SANTA ROSA VA (24 rows, Santa Rosa Valley) and POINT MUGU; today they are kept as ZIP-only matches for review. Add them to cities.ts or leave them.
- Westlake Village: all 364 rows are reviewed, including WESTLAKE VLG rows with a Thousand Oaks ZIP, as SPEC 7.2 says. Narrow it if that is review noise.
- IRS STATUS 12 (a 4947(a)(2) trust) is the only non-active code the file carries; it is treated as revoked. Choose a different word for the member email if that reads wrong.
- Emails say "reply to this email", which assumes EMAIL_FROM is a monitored inbox.
- ProPublica: confirm its terms allow the enrichment before running pnpm seed:propublica --terms-confirmed (SPEC 7.1 and 12).
- 501(c)(4) and 501(c)(6): the October 2026 file has 117 and 96 of them in the county; they are imported with a "Not a charity" note and kept out of Donor Match until SPEC 14 item 3 is answered.
- Refresh safety floor: a monthly file that would keep fewer than 90 percent of the previous organizations is refused. Keep 0.9 or choose another floor.
- Founding partners: today the refresh updates their IRS columns (address, revenue, status) but never their flags, website or vector. Say if they should be left entirely to seed.sql and the dashboard.
- Cron scheduling: vercel.json schedules the hourly RSS import, the monthly IRS refresh and the nightly reconcile. Do not also create the pg_cron job described in supabase/README.md.
- Stripe setup is manual: four Prices, the webhook endpoint subscribed to five event types, and the Customer Portal configuration; src/lib/stripe/README.md is the checklist.
- Featured add-on purchase from the dashboard charges the saved card after an in-site confirmation. Say if you want a Stripe-hosted confirmation screen instead.
- Westlake Village: 354 organizations carry that postal address (most inside Thousand Oaks city limits); all are flagged for review as SPEC 7.2 says.
- Featured quality: at featured_min_score 0.30 Startup Ventura took the top slot for an Oxnard food and housing donor with no shared cause area (giving and size overlap alone clear 0.30). Raise the threshold or require a cause overlap.
- Sign-ons: can_sign_on checks verified and role only; decide whether a hidden or inactive organization may sign, and whether counts include only public profiles.
- Hidden-profile email: an admin hide of a claimed organization sends no email; the IRS revocation does (SPEC 12).

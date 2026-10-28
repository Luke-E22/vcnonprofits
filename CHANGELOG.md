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

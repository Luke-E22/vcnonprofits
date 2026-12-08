# vcnonprofits.com build spec

Ventura County Nonprofits (VCN). A coalition site for every nonprofit in Ventura County, California: a Policy Agenda that speaks for the sector, a Directory of the county's nonprofits, a News feed of what they publish, and Donor Match, a quiz that matches donors to organizations.

It is also a business. Nonprofits pay an annual membership to claim and verify their Directory profile and to post to News. They pay more to be Featured in Donor Match results. Two founding partners, New West Symphony and Startup Ventura, hold Featured status from day one.

This file is the brief for Claude Code. Read `CLAUDE.md` for repo conventions and `design/BRAND.md` for voice and visual rules before writing anything. Where this spec says [CONFIRM], stop and ask Luke. Do not invent a number, a price, a statistic or a legal conclusion to fill a gap.

---

## 1. Decisions already made

| Decision | Choice |
|---|---|
| Membership model | Freemium. Every organization seeded from IRS data stays listed free. Paying members get a claimed, verified profile, News posting, and Donor Match Featured eligibility. |
| Payments | Stripe Checkout + Billing + Customer Portal. Webhooks drive membership state. |
| Founding partners in Donor Match | Featured tier, labeled. New West Symphony and Startup Ventura appear at the top of results with the gold Featured tag when they clear a minimum match score. Same product that is sold to other members. |
| News sourcing | Members post directly, and can connect an RSS feed that is auto-imported. Posting cadence is the paid tier lever. Non-members do not post. |
| Donations | The site never processes donations in v1. Every profile links out to the organization's own donate page. See section 12. |
| Stack | Next.js (App Router, TypeScript), Tailwind, Supabase (Postgres, Auth, Storage, RLS), Stripe, Resend for email, Vercel for hosting and cron. |
| Design | The VCN design system in `design/`. Tokens, fonts and logos are final. Components are reference implementations to port, not dependencies. |

---

## 2. Audiences and the decision each one makes

| Audience | Comes for | Decision we want |
|---|---|---|
| Donors | Donor Match, then the Directory | Take the quiz, give to a match, come back |
| Nonprofit leaders | Their own profile, the News feed, a seat at the table | Claim the profile, pay for membership, post |
| City councils, Board of Supervisors, agency staff | Policy Agenda, sector numbers, the sign-on count | Take the ask seriously, meet with us |
| Press | News, Policy Agenda | Quote us |

Every page knows which of these it is for. Officials get sourced `Stat` blocks and sign-on counts. Donors get Donor Match first. Nonprofit leaders are addressed in the second person: "Claim your profile."

---

## 3. Site map

Primary navigation, in this order: **Donor Match**, **Directory**, **News**, **Join**, **About**. The header carries `vcn-lockup-horizontal.svg`; the footer is a navy band with `vcn-lockup-horizontal-reverse.svg`.

```
/                         Home
/match                    Donor Match quiz (one question per screen)
/match/results/[id]       Results for a completed quiz
/directory                Directory with search and filters
/directory/[slug]         Organization profile
/news                     News feed
/news/[slug]              A single story (member-posted stories only; RSS items link out)
/join                     Membership plans and Featured add-on
/join/success             Post-checkout confirmation
/about                    About VCN, the coalition, the Policy Agenda
/about/policy/[slug]      One policy position with sign-on
/claim/[slug]             Claim an organization's profile
/login                    Magic link sign-in
/dashboard                Member dashboard (profile, news, membership, RSS)
/admin                    Admin (orgs, claims, featured, news moderation, exports)
/privacy  /terms          Legal pages
/sitemap.xml  /robots.txt /opengraph-image
```

API and jobs:

```
/api/webhooks/stripe      Stripe events -> memberships
/api/cron/rss             Hourly: fetch member RSS feeds
/api/cron/irs-refresh     Monthly: re-pull IRS BMF, upsert new orgs, flag closures
/api/match                POST answers -> scored results (server only)
```

---

## 4. Data model (Supabase Postgres)

All tables have `id uuid default gen_random_uuid()`, `created_at`, `updated_at`. RLS on every table. Public read only where noted.

### organizations  (public read)
```
ein                 text unique not null        -- 9 digits, no dash, from IRS
slug                text unique not null        -- kebab name + city, stable after first write
name                text not null
sort_name           text
street, city, state, zip  text
city_normalized     text                        -- one of the ten cities or an unincorporated area, see 7.2
website             text
website_source      text                        -- the filing label, as in mission_source, while website is as the filing import wrote it, else null
phone               text
mission             text                        -- seeded from IRS filings (7.6); member-editable; never overwritten once edited
mission_source      text                        -- 'Form 990, tax year 2024' while mission is as the filing import wrote it, else null
description         text                        -- longer, member-editable, markdown
description_source  text                        -- the filing label, as in mission_source, while description is as the filing import wrote it, else null
logo_path           text                        -- Supabase Storage, members only
ntee_code           text
cause_areas         text[]                      -- from the fixed list in 6.3
subsection          text                        -- IRS subsection code, '03' etc
foundation_code     text                        -- IRS foundation code; private foundations hidden from Donor Match
revenue_amount      numeric                     -- latest from BMF / ProPublica, nullable
revenue_band        text                        -- 'Small organization' | 'Under $250K' | '$250K to $1M' | '$1M to $5M' | '$5M to $10M' | 'Over $10M'
ruling_year         int
irs_status          text                        -- 'active' | 'revoked' | 'unknown'
claimed_by          uuid references profiles    -- null until a claim is approved
verified            boolean default false       -- true only when a claim is approved
featured            boolean default false       -- true only with an active Featured add-on or founding status
founding_partner    boolean default false       -- New West Symphony, Startup Ventura
donate_url          text                        -- member-editable
donate_url_source   text                        -- the page the link was found on, while donate_url is as the filing import wrote it, else null
donor_match_eligible boolean default true       -- false for private foundations, revoked orgs, and orgs that opt out
match_vector        jsonb                       -- see 6.4; seeded from NTEE and IRS filings (7.6); member-editable; never overwritten once edited
vector_source       text                        -- 'filing_text' while match_vector and cause_areas are as the filing import wrote them, else null
cities_served       text[]                      -- member-editable; empty = unknown
countywide          boolean default false
source              text                        -- 'irs_bmf' | 'manual'
irs_last_seen_at    timestamptz
filings_checked_at  timestamptz                 -- when the filing import last examined this organization
filing_removed      text[] default '{}'         -- which of mission, description, website and donate_url a person blanked; the import never refills these
search_tsv          tsvector generated          -- name, mission, city, cause_areas
```
Indexes: `gin(search_tsv)`, `gin(name gin_trgm_ops)`, `btree(city_normalized)`, `gin(cause_areas)`, `btree(featured) where featured`.

Luke's decision of November 10, 2026: `mission`, `description`, `website`, `donate_url`, `cause_areas` and `match_vector` are seeded from public IRS filings (section 7.6). A source column being set means the value is still exactly what the import wrote. An edit by a member or an admin clears it, and the import never writes over an edit. A field a person removes stays removed: blanking `mission`, `description`, `website` or `donate_url` adds it to `filing_removed`, and the import will not refill it. Members cannot write the source columns or `filing_removed`.

### profiles  (own row read/write; admin all)
```
id          uuid references auth.users primary key
email       text
full_name   text
role        text default 'donor'               -- 'donor' | 'member' | 'admin'
org_id      uuid references organizations      -- set when a claim is approved
```

### org_claims  (own rows; admin all)
```
org_id, user_id
status          text  -- 'pending' | 'approved' | 'rejected'
method          text  -- 'email_domain' | 'document'
evidence_path   text  -- Storage path if a document was uploaded
note            text
reviewed_by, reviewed_at
```

### memberships  (own org; admin all)
```
org_id                  uuid unique
stripe_customer_id      text
stripe_subscription_id  text
tier                    text  -- 'quarterly' | 'monthly' | 'weekly' | 'founding'
status                  text  -- mirrors Stripe: 'active' | 'past_due' | 'canceled' | 'trialing' | 'comped'
featured_addon          boolean default false
posts_per_year          int   -- 4 | 12 | 52 | null for founding (unlimited)
current_period_end      timestamptz
```

### news_items  (public read where status='published')
```
org_id          uuid references organizations
slug            text unique
headline        text not null
excerpt         text                 -- first paragraph of the body, trimmed to 240 chars, never editorialized
body            text                 -- markdown, member-posted only
url             text                 -- external link for RSS items
external        boolean default false
category        text                 -- one of the cause areas, or 'Coalition'
featured        boolean default false  -- coalition announcements only
status          text default 'published'  -- 'draft' | 'published' | 'hidden'
source          text                 -- 'member' | 'rss' | 'coalition'
published_at    timestamptz
rss_guid        text                 -- dedupe key for imported items
```
Unique on `(org_id, rss_guid)` where rss_guid is not null.

### rss_feeds  (own org; admin all)
```
org_id, url, last_fetched_at, last_status, etag, error_count
```

### quiz_results  (insert public; read by id only; admin all)
```
answers         jsonb        -- { q1: 'option_id', ... }
donor_vector    jsonb
result_org_ids  uuid[]       -- in display order
featured_org_ids uuid[]      -- which of the results were featured placements
email           text         -- only if the donor opts in to receive results
```
No other PII. Results pages are public by unguessable id so donors can share them.

### policy_positions  (public read where status='published')
```
slug, title, summary
position_md, evidence_md, ask_md     -- the three fixed sections, in that order
status          text   -- 'draft' | 'published' | 'adopted' | 'archived'
deadline        date   -- optional, shows a gold Tag
```

### sign_ons  (public read of counts; insert by members)
```
position_id, org_id, signed_by (profile), signed_at
```
Unique on `(position_id, org_id)`. Only orgs with `verified = true` can sign.

### settings  (admin only)
Key/value for tunables: `match.results_count` (3), `match.featured_max_slots` (2), `match.featured_min_score` (0.30), `match.city_penalty` (0.5), `featured.cap_per_cause` ([CONFIRM]).

---

## 5. Pages in detail

### 5.1 Home `/`
- Navy hero band. `display-xl` headline: "One voice for every nonprofit in Ventura County." Subhead in `on-navy-muted`. One primary button: "Take the quiz" (inverted on navy). Secondary: "Browse the directory".
- Three `Stat` blocks on the hero band, each with a real source line computed at seed time, never typed by hand: registered nonprofits in the county ("Source: IRS Exempt Organizations Business Master File, {month year}"), cities ("10"), and combined reported revenue of listed organizations ("Source: IRS EO BMF revenue field, {month year}"). If the revenue sum is not available at build time, show two Stats, not a placeholder.
- "Three latest" from News as `NewsItem` cards. Coalition announcements use `featured`.
- A Policy Agenda teaser: the current position's title, sign-on count, "Read the position" quiet button.
- A member strip: "Claim your profile" in the second person, one secondary button to `/claim`.

### 5.2 Donor Match `/match`
- One question per screen, 560px column on `surface-sunken`, `heading-1` question, 3 to 5 `QuizOption` radios in a `role="radiogroup"` labeled by the question. Next button advances; selecting does not. Back button always present. Progress bar in `pacific`, pill radius, with "Question 4 of 12" text.
- Question 2 (city) is a native `<select>` styled like `SearchField`, not radios, because it has more than five choices. It only shows if question 1 was "My city".
- Answers live in client state; on the last Next they POST to `/api/match`, which scores server-side, writes `quiz_results`, and redirects to `/match/results/[id]`.
- No account needed. At the end, an optional email field: "Email me my matches" (Resend). This is the only place a donor's email is collected.

### 5.3 Results `/match/results/[id]`
- `display` title: "Your matches". `lead`: "Three organizations that fit what you told us."
- Three `OrgCard`s in a row. Featured placements carry the gold Featured Tag in the card head next to Verified. Each card gets a "Why this matched" line in `body-sm` listing the top two overlapping dimensions in plain words ("Arts and culture · Countywide").
- Directly under the results, in `caption`: "Featured organizations are coalition members that support Ventura County Nonprofits. Every result also had to match your answers." This line is not optional.
- "See five more matches" expands the next five organic results.
- "Retake the quiz" quiet button. Share link.

### 5.4 Directory `/directory`
- `SearchField` (label "Find a nonprofit", hint 'Try "food", "Ojai" or an EIN.'), debounce 250ms, min 2 characters. Filter Tags beneath: cause areas (multi), city (single), Verified only, Size.
- Grid of `OrgCard` per the design system. Default sort: Verified first, then name. 24 per page with real pagination (`?page=`), not infinite scroll, so pages are linkable.
- Empty state in voice: "No organizations match. Try a wider search or a different city."
- Server-rendered; search runs in Postgres (`search_tsv` + trigram on name). No client-side search library.

### 5.5 Profile `/directory/[slug]`
- `display` name, Verified Tag if verified, Featured Tag if featured. Metadata row: city, cause Tags, revenue band, "Founded {ruling_year}" when known, EIN in `code` style.
- Mission and description (markdown, `prose-max`). Website and "Donate" link (secondary button, opens the org's own donate page in a new tab). Logo only if the member uploaded one.
- "News from {name}": `NewsItem` rows for this org.
- Unclaimed profile: a `surface-sunken` panel, "Is this your organization? Claim this profile to update it, post news and join the coalition." Primary button "Claim this profile" to `/claim/[slug]`.
- Claimed profile: "Verified by the organization" in `body-strong` with the verification date.
- Structured data: `Organization` JSON-LD with name, url, address, `taxID`.

### 5.6 News `/news`
- Single column of `NewsItem` rows at `prose-max`. Filters: category Tags, city, "Coalition only". 30 per page.
- RSS items (`external`) open the source in a new tab. Member-posted stories open `/news/[slug]`.
- Site-wide RSS output at `/news/feed.xml` so press and partners can subscribe.
- Coalition announcements (`source='coalition'`, `featured=true`) get the gold top rule.

### 5.7 Join `/join`
- `display`: "Join the coalition". `lead` in the second person: what membership gets them, in one sentence: a verified profile in the Directory, your stories in News, and your name on the positions the coalition takes to the county.
- Plan cards, one primary button on the recommended plan only. Prices from Stripe Prices via env, never hardcoded in JSX. See section 8 for the tier structure. [CONFIRM prices].
- Featured add-on card explains what Featured means in Donor Match, with the cap per cause area if one is set.
- Checkout flow: pick plan, sign in by magic link if not signed in, pick the organization to attach (search by name or EIN), Stripe Checkout, back to `/join/success` which tells them the claim is pending if the org was not already claimed.
- A small "Already a member?" link to `/dashboard`.

### 5.8 About `/about`
Four sections, each under a `heading-1`:
1. **What we are.** Three paragraphs max. The coalition, the four pillars by their fixed names, who runs it. Founding partners named with their logos only if they provide them.
2. **Policy Agenda.** The list of published positions, each as a card: title, one-line summary, sign-on count, deadline Tag if any.
3. **Sector numbers.** Three or four `Stat`s with sources, same data as the home page plus any that admin publishes.
4. **Contact.** Email, mailing address [CONFIRM], press line.

### 5.9 Policy position `/about/policy/[slug]`
Three fixed `heading-2` sections in this order: **Position**, **Evidence**, **The ask**. Signed "Ventura County Nonprofits", never by a person. Sign-on panel: count, the list of signed organizations (name, city, linked to profile), and a "Sign on" primary button that only verified members see. Everyone else sees "Claim your profile to sign on."

The first position to ship, drafted by Luke, is the county contracting study. Working title: "Fund the organizations already doing the work." Shape:
- Position: Ventura County should study contracting more social services to the county's nonprofits instead of expanding direct agency delivery.
- Evidence: [CONFIRM: county budget figures for the relevant service lines, cost comparisons, examples from other California counties]. Claude Code writes the section structure and leaves the evidence paragraphs as clearly marked placeholders. It does not fill them.
- The ask: The Board of Supervisors directs the County Executive Office to produce a public cost-and-outcomes study comparing nonprofit contracting with direct county delivery for [CONFIRM service lines], reporting by [CONFIRM date].

### 5.10 Claim `/claim/[slug]`
- Sign in by magic link. Two verification paths:
  1. Email domain match: the signer's email domain equals the org's website domain. Auto-approve, set `verified=true`, `claimed_by`, `profiles.role='member'`, `profiles.org_id`. A website past the home page, such as a chapter page on a national site, does not open this path (section 7.6).
  2. Document: upload an IRS determination letter or a board resolution to private Storage. Creates a pending claim. Admin approves in `/admin/claims`. Email the claimant on decision.
- A claim does not require payment. Membership is a separate step, offered immediately after approval: "Your profile is verified. Join to post news and sign the agenda."
- One claim per org. A second claim on a claimed org goes to admin as a dispute.

### 5.11 Dashboard `/dashboard`  (members)
Tabs: **Profile** (mission, description, website, donate URL, logo, cause areas, cities served, countywide, "What you do" form that edits `match_vector` with plain-language sliders), **News** (compose with markdown, schedule, quota remaining this year, list of posts with status), **RSS** (add a feed URL, test fetch, last import), **Membership** (plan, renewal date, invoices, "Manage billing" to the Stripe Customer Portal, Featured add-on upsell), **Agenda** (positions signed, positions open).

Posting quota: `posts_per_year` per membership year. The compose button disables with the message "You have used your {n} posts for this year. Upgrade to post more." when the quota is reached. RSS imports do not count against the quota.

### 5.12 Admin `/admin`  (role = admin)
- **Organizations**: table with search, filters (claimed, verified, featured, tier, city, cause), inline edit, merge duplicates, hide, set `donor_match_eligible`, set `featured` manually (comped), set `founding_partner`.
- **Claims**: queue with evidence preview, approve or reject with a note.
- **News**: all items, hide, feature (coalition only), edit category.
- **Policy**: CRUD positions, publish, mark adopted.
- **Donor Match**: edit `settings.match.*`, preview results for a saved answer set, see score distribution for a given org (how often each featured org clears the threshold across the last 500 results).
- **Prospects export**: CSV of every org with `verified=false`, columns `ein, name, city, website, phone, revenue_band, cause_areas, profile_url, claim_url`, for loading into the Notion CRM. Also an "all members" export with tier, status, renewal date.
- **Data**: run or re-run the IRS refresh, see the last import log.

---

## 6. Donor Match: question bank and scoring

### 6.1 Rules
- 12 questions. Fast. No images, no icons on options. One screen each.
- Every option contributes weights to a donor vector. Nothing is a hard filter except an explicit city choice, which applies a multiplier, not an exclusion, so results are never empty.
- Scoring is server-side in `/api/match`. The question bank lives in `src/lib/match/questions.ts`, versioned (`version: 1`), so results can be re-scored if the bank changes.

### 6.2 Dimensions
Donor and organization vectors share these keys, each 0 to 1:

```
cause.arts_culture      cause.education        cause.youth
cause.economic_opportunity                     cause.basic_needs   (food, housing, crisis)
cause.health            cause.environment      cause.animals
cause.seniors           cause.community_civic  (advocacy, civic life, public benefit)
beneficiary.children    beneficiary.adults_families
beneficiary.seniors     beneficiary.community
giving.money            giving.time            giving.events
horizon.relief          horizon.build
size.small              size.established
```
Plus `cities_served[]` and `countywide` on the organization, and `city` on the donor.

### 6.3 Cause areas shown to the public
The ten `cause.*` keys above are the Directory's cause area list, with these display names: Arts and culture, Education, Youth, Economic opportunity, Food, housing and crisis, Health, Environment, Animals, Seniors, Community and civic life.

### 6.4 Seeding organization vectors from NTEE
Map the NTEE major group letter to a starting vector. Members can edit theirs in the dashboard. An unclaimed org keeps the seed unless its IRS filing says enough (below).

| NTEE | cause weights | beneficiary | horizon |
|---|---|---|---|
| A Arts, culture, humanities | arts_culture 1.0, education 0.3, youth 0.3 | community 0.6, children 0.4 | build 0.8 |
| B Education | education 1.0, youth 0.6 | children 0.7 | build 0.9 |
| C Environment, D Animals | environment 1.0 (C) or animals 1.0 (D) | community 0.8 | build 0.7 |
| E, F, G, H Health | health 1.0, basic_needs 0.4 | adults_families 0.6 | relief 0.6 |
| I Crime and legal, R Civil rights, W Public benefit | community_civic 1.0 | community 0.8 | build 0.6 |
| J Employment, S Community improvement | economic_opportunity 1.0, community_civic 0.3 | adults_families 0.7 | build 0.9 |
| K Food, L Housing, P Human services | basic_needs 1.0 | adults_families 0.7 | relief 0.9 |
| N Recreation, O Youth development | youth 1.0 | children 0.9 | build 0.6 |
| M Public safety, Q International | community_civic 0.7 | community 0.7 | relief 0.5 |
| T Philanthropy and grantmaking | donor_match_eligible = false (private foundations and grantmakers) | | |
| X Religion | community_civic 0.5, basic_needs 0.3 | community 0.7 | relief 0.5 |
| U, V, Y, Z | community_civic 0.4 | community 0.5 | build 0.5 |

`size.small = 1` when revenue is under $1M, `size.established = 1` when over $1M, both 0.5 when unknown. `giving.money = 1` for everyone; `giving.time` and `giving.events` default 0.5 and are member-editable.

When the filing says enough, its text overrides the NTEE seed (Luke's decision of November 10, 2026; the import is section 7.6). Fixed rules in `src/lib/match/classify-text.ts` read the organization's name, mission and program descriptions. The cause weights and `cause_areas` come from the text, and beneficiaries and horizon come from it when it speaks to them. `size.*` stays as seeded, `giving.money` stays 1, and `giving.time` and `giving.events` rise only on evidence. Overturning an IRS category that names a cause takes more evidence than agreeing with it. When the text says too little, the organization keeps its seed. Founding partners and vectors someone has edited are never touched.

Founding partner seed vectors, set in the seed script and marked `founding_partner=true, featured=true, countywide=true, verified=true`:
- **New West Symphony**: arts_culture 1.0, education 0.7, youth 0.7, community_civic 0.3; children 0.6, community 0.7; events 1.0, money 1.0, time 0.4; build 0.8, relief 0.1. [CONFIRM EIN and website with Luke; he sits on the board.]
- **Startup Ventura**: economic_opportunity 1.0, education 0.6, youth 0.4, community_civic 0.5; adults_families 0.8, community 0.6; money 1.0, time 0.7, events 0.7; build 1.0, relief 0.1. EIN 39-2204612.

### 6.5 The twelve questions
Each option lists the weights it adds to the donor vector. Options per question: three to five.

1. **Where should your giving land?**
   - My city: sets `city` from Q2
   - Across the county: countywide bonus 0.2 (see scoring)
   - Wherever the need is greatest: relief 0.5
   - Not sure yet: nothing
2. **Which city?** (only after "My city") Native select: Camarillo, Fillmore, Moorpark, Ojai, Oxnard, Port Hueneme, Santa Paula, Simi Valley, Thousand Oaks, Ventura, plus Unincorporated Ventura County.
3. **What kind of change do you want to see first?**
   - Immediate help: food, shelter, crisis: basic_needs 1.0, health 0.4, relief 1.0
   - Opportunity: education, jobs, skills: education 0.8, economic_opportunity 1.0, build 1.0
   - Culture: arts, music, heritage: arts_culture 1.0, education 0.3, build 0.7
   - Place: land, water, animals, parks: environment 1.0, animals 0.6, build 0.7
4. **Who do you most want to help?**
   - Children and teens: children 1.0, youth 0.8, education 0.5
   - Working adults and families: adults_families 1.0, economic_opportunity 0.5, basic_needs 0.4
   - Seniors: seniors 1.0, beneficiary.seniors 1.0, health 0.4
   - The whole community: community 1.0, community_civic 0.5, arts_culture 0.3
5. **Pick the one you would rather make happen.**
   - A kid in Oxnard learns an instrument: arts_culture 0.9, youth 0.6, children 0.6
   - A founder keeps their company and its jobs in the county: economic_opportunity 1.0, build 0.5
   - A family gets a month of groceries: basic_needs 1.0, relief 0.6
   - A trail reopens after a storm: environment 1.0
   - A senior gets a ride to the doctor: seniors 0.9, health 0.5, relief 0.4
6. **How do you like to give?**
   - Money: money 1.0
   - Time: time 1.0
   - Both: money 0.7, time 0.7
   - Showing up to events: events 1.0, arts_culture 0.3
7. **What size of organization suits you?**
   - Small, where my gift is a big share of the budget: size.small 1.0
   - Established, with a track record: size.established 1.0
   - No preference: both 0.5
8. **What should an organization show you?**
   - Numbers and outcomes: build 0.4, economic_opportunity 0.2, education 0.2
   - People and stories: relief 0.3, basic_needs 0.2, youth 0.2
   - A plan for the whole county: community_civic 0.6, countywide bonus 0.2
   - Just do the work: nothing
9. **How involved do you want to be?**
   - Give and go: money 0.5
   - Updates a few times a year: nothing
   - Volunteer or attend events: time 0.7, events 0.7
   - Serve on a board or committee: time 0.8, community_civic 0.4, size.established 0.3
10. **Which headline would you rather read?**
    - "Youth orchestra fills the Oxnard Performing Arts Center": arts_culture 1.0, youth 0.6, events 0.4
    - "Twelve startups graduate, forty jobs stay in Ventura County": economic_opportunity 1.0, build 0.5
    - "Shelter adds fifty beds before winter": basic_needs 1.0, relief 0.8
    - "River cleanup draws four hundred volunteers": environment 1.0, time 0.5
    - "Free clinic adds Saturday hours": health 1.0, relief 0.5
11. **What worries you most about the county right now?**
    - Young people leave for Los Angeles: economic_opportunity 0.8, education 0.4, youth 0.4, build 0.6
    - Not enough for kids to do: youth 0.8, arts_culture 0.5, children 0.5
    - Cost of living: basic_needs 0.8, economic_opportunity 0.4, relief 0.5
    - Losing open space: environment 1.0
    - People feel disconnected: community_civic 0.8, arts_culture 0.4, events 0.4
12. **How soon do you want to see the result?**
    - This month: relief 1.0
    - Over years: build 1.0
    - Both: relief 0.5, build 0.5

### 6.6 Scoring
```
donor = sum of option weights, then each group (cause, beneficiary, giving, horizon, size) normalized to max 1
score(org) = 0.50 * cosine(donor.cause, org.cause)
           + 0.15 * cosine(donor.beneficiary, org.beneficiary)
           + 0.15 * cosine(donor.giving, org.giving)
           + 0.10 * cosine(donor.horizon, org.horizon)
           + 0.10 * cosine(donor.size, org.size)
if donor.city set and not org.countywide and donor.city not in org.cities_served:
    score *= settings.match.city_penalty (0.5)
if countywide bonus > 0 and org.countywide: score += bonus * 0.1
clamp 0..1
```
Only `donor_match_eligible = true` and `irs_status = 'active'` organizations are scored.

Result assembly:
1. Rank all eligible organizations by score. Equal scores go to an organization a donor can act on, one with a website or a Donate link (Luke's decision of November 10, 2026), then to a verified organization, then order by a hash of the organization id seeded with the donor's answers, then by id. This only orders the list: a score itself never changes, the threshold in step 2 reads the real score, and Featured organizations rank on their real score.
2. Featured set = `featured = true` with an active membership (or founding partner) and `score >= settings.match.featured_min_score`.
3. Take up to `settings.match.featured_max_slots` from the featured set, highest real score first.
4. Fill the remaining slots up to `settings.match.results_count` with the highest non-featured organic results.
5. Never show the same org twice. Always leave at least one organic slot.
6. Record `result_org_ids` and `featured_org_ids` in `quiz_results`.

Write unit tests that assert: with the founding partner vectors above, each of New West Symphony and Startup Ventura clears 0.30 on at least 60% of a 200-answer random sample, and at least one organic result appears in every run. Report the actual percentages in the test output so Luke can tune `featured_min_score`.

---

## 7. Seeding the Directory

### 7.1 Sources
- **IRS Exempt Organizations Business Master File (EO BMF)**, California state file (CSV). Public domain, refreshed monthly. Fields used: EIN, NAME, SORT_NAME, STREET, CITY, STATE, ZIP, SUBSECTION, FOUNDATION, STATUS, RULING, NTEE_CD, REVENUE_AMT, INCOME_AMT, ASSET_AMT. Read the IRS field definitions PDF that ships with the extract for code meanings; do not guess code semantics.
- **ProPublica Nonprofit Explorer API v2** for enrichment by EIN: latest filing's total revenue, and the organization page URL. Respect their rate limits and terms [CONFIRM terms allow this use]. Enrichment runs as a slow background job after the base import, not during it.

### 7.2 Filter to Ventura County
Keep a row when STATE = CA and either:
- normalized CITY is in the city list: the ten incorporated cities plus these unincorporated or postal names: Newbury Park, Oak Park, Oak View, Piru, Somis, Casa Conejo, El Rio, Saticoy, Meiners Oaks, Lake Sherwood, Westlake Village (Ventura County side only, flag for review), Bell Canyon; or
- ZIP5 is in `src/data/ventura-county-zips.ts`.

Claude Code writes `ventura-county-zips.ts` from an authoritative county or USPS list and cites the source in a comment. [CONFIRM the list with Luke before the first production import.] Rows that match on ZIP but not city, or vice versa, go to an `import_review` table for a human look.

`city_normalized` maps postal names to the display list: Newbury Park → Thousand Oaks area shown as "Newbury Park (Thousand Oaks)", Oak View and Meiners Oaks → "Ojai Valley", others stay as written.

### 7.3 Include and exclude
- Include SUBSECTION 03 by default. Include 04 and 06 with `donor_match_eligible = false` and a "Not a charity" note on the profile, so the coalition still counts them. [CONFIRM whether Luke wants c4 and c6 orgs listed at all.]
- Private foundations (FOUNDATION codes for private non-operating and operating foundations per the IRS definitions) get `donor_match_eligible = false`.
- STATUS not active → `irs_status = 'revoked'`, hidden from Directory and Donor Match, kept in the table for the monthly refresh.
- Revenue band from REVENUE_AMT; null → "Revenue unknown" in the UI, never a guess. Under $50K → "Small organization".

### 7.4 Refresh
Monthly cron pulls the new BMF, upserts by EIN, marks orgs no longer present as `irs_status = 'unknown'` (they are not deleted), and logs counts: new, updated, dropped. Member-edited fields (mission, description, website, donate_url, cause_areas, match_vector, cities_served, logo) are never overwritten by the refresh.

### 7.5 First-run output
The seed script prints a summary Luke can quote with its date: total organizations imported, by city, by cause area, sum of REVENUE_AMT where present. It writes the same summary to `settings.stats.*` so the home page Stats and their source lines are generated, not typed.

### 7.6 Filing import
Luke's decision of November 10, 2026. The BMF carries no mission, website or Donate link, so most of the Directory has none. `pnpm seed:filings` fills those blanks from public IRS filings, then derives Donor Match data from the filed text. It runs after the BMF import and again each month; `docs/LAUNCH.md` has the steps.

**Sources.** The latest e-filed Form 990, 990-EZ or 990-PF, found through the IRS e-file index, and the latest Form 990-N e-Postcard. Latest means the newest tax period, then 990 over 990-EZ over 990-PF, then the later submission, because a second return for one period is an amendment.

| Form | Mission | Programs | Website |
|---|---|---|---|
| 990 | Part III line 1, else Part I line 1 | Part III program service descriptions | Yes |
| 990-EZ | Primary exempt purpose | Part III program service descriptions | Yes |
| 990-PF | No | No | Yes |
| 990-N | No | No | Yes, unless the filing is marked terminated or is more than three tax years behind the organization's newest filing |

The website comes from the newest filing that gives a usable one, and from the e-filed return when the two share a tax year. An organization whose newest filing is a final return or a terminated Form 990-N gets no website or Donate link, because no site is looked at for it. A website or Donate link an earlier run wrote is taken back, and the organization's mission, description and Donor Match data are still written. A mission line that points to Schedule O is read from the Schedule O entry it points to. Phone numbers are not imported, because small groups often list a personal number.

**Text.** Cleaned, never rewritten: whitespace, line-break artifacts, dashes used as punctuation, doubled small words, all-caps to sentence case. Typos stay as filed. Non-answers, pointers elsewhere, sentences that only point at a schedule, part or line of the form, form labels at the head of a program line and generic purposes of up to three words are dropped. A mission comes only from the lines in the table above or the Schedule O entry they point to. It is never replaced by a program line, however short it is, and with no usable filed mission it stays blank and the programs still go in the description. A mission the filer's software cut off ends at its last whole word with an ellipsis. `mission` holds at most 500 characters, cut at a sentence or a word. `description` is markdown of at most 10,000 characters: the whole mission when it had to be cut, then up to five program descriptions under "Programs reported to the IRS:", leaving out a program whose words sit inside the mission. Markdown is escaped only where it would act, and a bare web address is broken with an invisible character, so filed text cannot render a link.

**Fill rules.** Fill blanks only. The database function `apply_filing_enrichment`, the import's only write to `organizations`, holds the same rules under a row lock.
- An organization with `claimed_by` set is skipped entirely. A claimed organization is the member's.
- `mission`, `description`, `website` and `donate_url` are written only when the stored value is blank or its source column is set. A filing with an older tax year never replaces text from a newer one.
- A field a person removes stays removed: the import will not refill it. A trigger adds the field to `filing_removed` when a member or an admin blanks it.
- `match_vector` and `cause_areas` are written together, only when the organization is not a founding partner and either `vector_source` is set or the stored vector and cause areas are still the NTEE seed's.
- A website is written only from a site that passed the site check. A website someone typed stays, and the Donate link is looked for there. Otherwise it is looked for on the filed website.

**Taking a link back.** A website the import wrote is taken back on a later run when the site is parked, resold or no longer names the organization. A Donate link the import wrote goes then too, and also when the link is gone, when the site names more than one organization, when the website beside it can no longer be read as an address, and when the site stops serving a web page, closes itself to us in robots.txt or answers that the page is gone (404 or 410). A temporary failure takes nothing back: a site that does not answer, or answers 403, 429 or a server error, is asked again on the next run, for a page or, with a server error, for robots.txt. A failed check of a different address from a newer filing takes nothing back either, because it says nothing about the site on the profile. Only a value still marked as the import's own is taken back, and a founding partner keeps what it has.

**Site check.** A filed website reaches a profile only when it loads and belongs to the organization. When in doubt the answer is no: an empty website field costs little, and a stranger's site on a profile can cost a donor money. The check sends the generic user agent `Mozilla/5.0 (compatible; nonprofit-directory-link-check/1.0)`, honors robots.txt, where a group that names it replaces the group for everyone, and allows four page fetches per site, https first, then http. One verification request to a donation platform does not read that platform's robots.txt. It rejects a field that cannot be repaired into a web address, a site robots.txt closes to us, a host that does not answer, an HTTP error, a response that is not a web page, a parked or placeholder page, and a page that does not plainly name the organization. While robots.txt answers with a server error nothing else on that site is read, and the run counts it as an HTTP error. The name on the filing is tried as well as the Directory's, because some organizations are listed under a national or legal name. The website stored is the address the check landed on, without tracking parameters, and without its query if keeping it would pass the 500 characters the edit forms accept.

**Donate link rule.** A wrong link sends someone's money to the wrong place, so anything uncertain is left out and the profile shows no Donate button. A link is read only from a site that passed the site check. It is found only on the organization's own site or a known donation platform (the commented list in `src/lib/irs/filings/donate-link.ts`), and it has to say it takes money, not goods or in-kind gifts. It is kept only when the organization is named at the top of its site or on the donate page and, on the organization's own site, when the page really asks for money. A name with a dependent word such as PTA or Foundation needs that word where it is named, so a PTA does not get its school's link. Only a plain link a visitor can see counts: hidden links, links marked as written by visitors, and form or script buttons do not. A page that is a section of a larger site, such as a chapter page on a national site, gives only links inside that section. A platform link has to be a live page for one account, so a platform's home page or a PayPal form with no payee is not a link, and a page that carries more than one platform account gives no platform link, because nothing says which is its own. A link longer than the 500 characters the edit forms accept is never stored. A site that names more than one organization in the Directory gives none of them a link. The site still never processes a donation (section 12).

**What the public sees.** In About, under the mission and description, a `caption` line: "Source: IRS Form 990, tax year 2024, as filed by this organization." It shows only when `mission_source` or `description_source` is set, and names both when they differ. When the mission and description both show and only one has a source, the line names it: "Source for the mission: IRS Form 990, tax year 2024, as filed by this organization." or "Source for the description: IRS Form 990, tax year 2024, as filed by this organization." Under the website and Donate buttons, only when `donate_url_source` is set, a `caption` line: "We found this Donate link on the organization's website. It opens example.org." Directory cards, search results and Donor Match results carry the mission like any other, and the caption under each list ends with one static sentence: "Missions come from each organization or its latest IRS filing."

**What a member sees.** On the dashboard's Profile tab, a field that still has a source carries a `caption` hint under it, so the one person who can check the value knows where it came from. Mission and description: "From your latest IRS filing. Edit it to make it yours." Website: "From your latest IRS filing." Donate page: "We found this on your website. Check that it goes to your donation page." The tab reads the member's own row with `select('*')`, so it still works before the migration.

**Corrections.** An admin can correct or remove a filed mission, description (limit 10,000 characters), website or Donate link at `/admin/organizations/[id]`. Under the fill rules, a value removed there stays removed.

**Claims.** A website past the home page, such as a chapter page on a national site, no longer opens the instant email domain claim in 5.10, because an address at that domain proves nothing about one chapter. The claimant uploads a document instead. The claim page and `claim_email_domain_matches` hold the same rule.

**Shipping order.** The code and the migration `20261110000100_filing_enrichment.sql` can ship in either order. Without the migration the source columns and `can_act` are absent: no source lines or member hints show and Donor Match ranks by score alone. The sentence about missions under each list is static and shows either way.

---

## 8. Membership and Stripe

### 8.1 Products (Stripe Dashboard, then env)
| Product | Billing | Includes | Price |
|---|---|---|---|
| Member Quarterly | annual | claimed + verified profile, 4 posts/year, Policy Agenda sign-on, RSS import | [CONFIRM] |
| Member Monthly | annual | same, 12 posts/year | [CONFIRM] |
| Member Weekly | annual | same, 52 posts/year | [CONFIRM] |
| Featured add-on | annual, requires an active membership | Featured placement in Donor Match, gold Featured Tag on the profile and in results | [CONFIRM] |
| Founding partner | comped, admin-set | everything, unlimited posts, Featured | n/a |

Interpretation to confirm with Luke: "annually, quarterly, monthly, or weekly" is read here as the **posting cadence** of three tiers, all billed annually. If he meant billing frequency instead, add monthly Prices in Stripe and keep the same tiers; the code reads Prices from env and does not care. [CONFIRM]

Optional scarcity lever: cap Featured at N organizations per cause area (`settings.featured.cap_per_cause`). When the cap is reached, the add-on shows "Waitlist" and collects an email. [CONFIRM whether to cap and at what N.]

### 8.2 Flow
- Checkout: `stripe.checkout.sessions.create` in subscription mode with `client_reference_id = org_id` and `metadata.user_id`. Promotion codes on. Tax collection off unless Luke's CPA says otherwise [CONFIRM].
- Webhook `/api/webhooks/stripe` verifies the signature and handles: `checkout.session.completed` (create or update `memberships`, set tier and `posts_per_year`), `customer.subscription.updated` and `.deleted` (status, `current_period_end`, featured add-on presence), `invoice.payment_failed` (status `past_due`, email the member).
- `organizations.featured` is derived: true when `memberships.featured_addon` and status is active, or `founding_partner`, or an admin comp flag. A nightly job reconciles it; the webhook sets it immediately.
- Customer Portal link from the dashboard for upgrades, downgrades, card changes, cancellation.
- Grace: `past_due` keeps the profile verified and posts visible for 14 days, then posting is disabled and Featured is removed. Verified status is never removed for non-payment; the claim stays theirs.

### 8.3 Emails (Resend)
Magic link sign-in, claim received, claim approved or rejected, welcome to membership, payment failed, membership ending, quiz results (opt-in only), weekly admin digest of new claims and imports. All in voice, plain text plus a minimal HTML version using the tokens. No marketing emails from the product without an explicit opt-in checkbox.

---

## 9. News and RSS

- Member compose: headline, body (markdown), category, publish now or schedule. Excerpt is generated from the first paragraph, trimmed to 240 characters, and is not editable, so excerpts stay factual.
- RSS: members paste a feed URL in the dashboard. Hourly cron (`/api/cron/rss`, Vercel Cron, protected by a secret header) fetches each feed with conditional requests (ETag / Last-Modified), parses RSS 2.0 and Atom, dedupes on guid or link, creates `news_items` with `source='rss', external=true`, `category` defaulting to the org's primary cause area. Items older than 90 days at first import are skipped. Feeds that fail 10 times in a row are paused and the member is emailed.
- Moderation: admin can hide any item. Items from an org whose membership lapses stay visible; new imports stop.
- Output: `/news/feed.xml` (RSS 2.0) of everything published, and `/news/feed.xml?category=` per cause area.
- Social: out of scope for v1. The feed exists so Buffer or Zapier can be connected later without code.

---

## 10. Design implementation

- Copy `design/tokens.json`, `design/fonts/*`, `design/logos/*` into the repo (`src/design/`, `public/fonts/`, `public/logos/`). Generate `tokens.css` from `tokens.json` with a small script (`scripts/tokens.ts`) that emits `:root` light values, `@media (prefers-color-scheme: dark)` dark values guarded by `:root:not([data-theme="light"])`, and `:root[data-theme="dark"]`. Tailwind reads the same values through `theme.extend` so classes like `bg-surface`, `text-ink`, `border-line-strong`, `font-serif` resolve to the tokens. Never hardcode a hex in a component.
- Fonts: `next/font/local` for Newsreader and Public Sans variable files. No Google Fonts request.
- Port the seven components from `design/components/*/README.md` and `reference.js` into `src/components/ui/` as typed React components with the same props as `design/components/index.d.ts`. Use `lucide-react` for icons at 20px, 1.75 stroke; 16px inside Tags and buttons.
- Type scale, spacing, radii, shadows, motion and states exactly as `design/BRAND.md` describes. Below 640px `display-xl` is 40px and `display` is 32px.
- Dark theme works everywhere from the same tokens. Add a theme toggle in the footer only; default follows the system.
- Accessibility: one `h1` per page, visible focus rings, 44px targets, labels on every input, errors in text, `aria-describedby` for hints, the quiz as radio groups with arrow-key movement, alt text on every image, `prefers-reduced-motion` honored. Run axe in CI on the home, directory, profile, quiz, results and join pages; zero serious violations is the bar.
- Imagery: no stock, no AI-generated scenes. Until Luke supplies photos of county places, pages use navy bands and sand panels, not placeholders.
- Open Graph image route renders the stacked lockup on navy with the page title in Newsreader.

---

## 11. Repo layout, env, commands

```
/
  CLAUDE.md
  SPEC.md
  design/                      the kit, unchanged
  src/app/                     routes as in section 3
  src/components/ui/           Button, Tag, SearchField, OrgCard, NewsItem, QuizOption, Stat
  src/components/              page-level composites
  src/lib/supabase/            server and browser clients, typed from generated types
  src/lib/match/               questions.ts, score.ts, assemble.ts, tests
  src/lib/stripe/
  src/lib/rss/
  src/lib/email/               Resend templates
  src/data/                    ventura-county-zips.ts, cities.ts, ntee-map.ts, cause-areas.ts
  scripts/seed-irs.ts          download, filter, upsert, summarize
  scripts/enrich-propublica.ts
  scripts/tokens.ts
  supabase/migrations/         SQL, RLS policies, functions, indexes
  supabase/seed.sql            founding partners, settings, first policy position (structure only)
```

Env (`.env.example` committed, values never):
```
NEXT_PUBLIC_SITE_URL
NEXT_PUBLIC_SUPABASE_URL   NEXT_PUBLIC_SUPABASE_ANON_KEY   SUPABASE_SERVICE_ROLE_KEY
STRIPE_SECRET_KEY   STRIPE_WEBHOOK_SECRET
STRIPE_PRICE_MEMBER_QUARTERLY   STRIPE_PRICE_MEMBER_MONTHLY   STRIPE_PRICE_MEMBER_WEEKLY   STRIPE_PRICE_FEATURED
RESEND_API_KEY   EMAIL_FROM
CRON_SECRET
PROPUBLICA_USER_AGENT
```

Commands: `pnpm dev`, `pnpm build`, `pnpm test` (Vitest, includes match scoring tests), `pnpm lint`, `pnpm typecheck`, `pnpm db:types` (supabase gen types), `pnpm seed:irs`, `pnpm seed:propublica`, `pnpm tokens`.

---

## 12. Legal, trust and data flags

Claude Code builds around these. None of them is settled legal advice. Luke confirms each with a nonprofit attorney or CPA before launch.

- **Entity and lobbying.** VCN charges fees and lobbies. Whether it is a 501(c)(6), a 501(c)(4), a 501(c)(3) with a 501(h) election, or a for-profit affects what the site may say about lobbying and whether membership fees are deductible. The footer and `/terms` must not claim deductibility until this is settled. [CONFIRM entity]
- **California AB 488 (charitable fundraising platforms).** The site does not solicit or process donations and links out to each organization's own donate page. If donation processing, "Donate" buttons that route money, or a "give to your matches" flow is ever added, platform registration with the California Attorney General likely applies. Keep v1 link-out only. [CONFIRM with counsel before any donation feature]
- **Featured disclosure.** Paid placement in Donor Match is disclosed on every results page (section 5.3) and on each Featured profile ("Featured member"). Do not build a variant without the label.
- **Claims.** Verification by email domain or document only. No claim is approved on a say-so. Disputes go to admin.
- **Data.** IRS BMF is public. ProPublica terms [CONFIRM]. Donor email is collected only with the results opt-in and is used for nothing else. Privacy policy covers CCPA basics; Luke supplies the final text. No third-party analytics that set cross-site cookies; use Vercel Analytics or Plausible.
- **Revocation.** If the monthly refresh shows an organization's status is no longer active, the profile is hidden and the member is emailed, not deleted.

---

## 13. Build order

Each phase ends with `pnpm build`, `pnpm test`, `pnpm lint` green and a short note in `CHANGELOG.md`. Do not start the next phase with failures in the current one.

**Phase 0: Scaffold and design.** Next.js app, Tailwind, Supabase project, migrations for every table in section 4 with RLS, `tokens.ts` and `tokens.css`, fonts, logos, the seven UI components with a `/styleguide` route that renders each in both themes. Acceptance: styleguide matches `design/components/*/preview.html` by eye in light and dark.

**Phase 1: Seed.** `seed-irs.ts` with the county filter, review table, summary output, `settings.stats.*`. Run against the real BMF. Acceptance: a count by city that Luke signs off on, zero fabricated fields, founding partners present and flagged.

**Phase 2: Directory.** `/directory`, `/directory/[slug]`, search, filters, pagination, JSON-LD, sitemap. Acceptance: search for "food", "Ojai" and an EIN return sensible results under 300ms server time.

**Phase 3: Donor Match.** Question bank, scoring, assembly, `/match`, `/match/results/[id]`, results email opt-in, scoring tests with the founding partner clearance report. Acceptance: tests pass; Luke runs the quiz ten ways and signs off on the feel and on where the founding partners land.

**Phase 4: Auth and claims.** Magic link, `/claim/[slug]`, domain match auto-approve, document path, admin claims queue, member role. Acceptance: Luke claims a test org both ways.

**Phase 5: Membership.** Stripe products, `/join`, Checkout, webhook, dashboard Membership tab, Customer Portal, Featured derivation, grace logic, emails. Acceptance: test-mode purchase of each tier and the add-on updates `memberships` and `organizations.featured` correctly; cancellation removes Featured.

**Phase 6: News.** Compose, quota, `/news`, `/news/[slug]`, RSS import cron, `/news/feed.xml`, moderation. Acceptance: a real member feed imports hourly without duplicates.

**Phase 7: Home, About, Policy Agenda.** Home with generated Stats, About, position pages with the three sections, sign-on for verified members, the first position scaffolded with marked placeholders. Acceptance: no Stat without a source; placeholders visibly marked and not published.

**Phase 8: Admin and exports.** Everything in 5.12, including the Prospects CSV for the Notion CRM. Acceptance: Luke exports prospects and loads them into Notion.

**Phase 9: Launch.** axe pass, Lighthouse 90+ on performance and accessibility for the six key pages, OG images, robots, 404 and error pages in voice, Vercel cron wired, Stripe live keys, custom domain, `/privacy` and `/terms` with Luke's text.

After launch: Notion sync for prospects (v1.5), Buffer or Zapier hookup to the RSS output, a Featured waitlist if the cap is on, a sector data page with charts (navy, pacific, gold, kelp, in that order, with sources).

---

## 14. Open items for Luke

Listed once here so Claude Code can point at them instead of guessing.

1. Prices for the three member tiers and the Featured add-on, and whether tiers are posting cadence or billing frequency.
2. Whether to cap Featured per cause area, and at what number.
3. Whether 501(c)(4) and 501(c)(6) organizations appear in the Directory.
4. The Ventura County ZIP list and the unincorporated place names, signed off before the first production import.
5. New West Symphony's EIN and website for the founding partner seed.
6. Evidence paragraphs, service lines and the report date for the first policy position.
7. Entity type for VCN and what the site may say about lobbying and deductibility.
8. Mailing address, contact and press email for About and the footer.
9. Photos of county places for the home page and About, with credits.
10. Final privacy and terms text.

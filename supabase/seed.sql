-- Seed: settings, the three founding partners and the first policy position (structure only).
-- Safe to run more than once. Nothing in this file is a fabricated number: every figure below
-- was read from the October 2026 IRS Exempt Organizations Business Master File or from SPEC.md,
-- and the items still waiting on Luke are marked [CONFIRM].
--
-- Run after the migrations and before the IRS import. The import upserts by EIN and must never
-- clear founding_partner, featured, verified, countywide, website or match_vector, so the
-- founding partners keep their status when their IRS rows arrive.

-- ---------------------------------------------------------------------------
-- Settings (SPEC 4). do nothing on conflict so a re-run never overwrites a value an admin tuned.
-- ---------------------------------------------------------------------------

insert into public.settings (key, value) values
  ('match.results_count', '3'::jsonb),
  ('match.featured_max_slots', '2'::jsonb),
  ('match.featured_min_score', '0.30'::jsonb),
  ('match.city_penalty', '0.5'::jsonb),
  -- [CONFIRM] SPEC 8.1: whether to cap Featured per cause area, and at what number. null = no cap.
  ('featured.cap_per_cause', 'null'::jsonb)
on conflict (key) do nothing;

-- ---------------------------------------------------------------------------
-- Founding partners (SPEC 1, 6.4). Inserted with source 'manual' so they exist before the import.
-- ---------------------------------------------------------------------------

-- New West Symphony Association.
-- EIN, address, NTEE code, ruling year, revenue and filing codes were read from the October 2026
-- IRS file; the website was read from Luke's own orchestra site.
-- [CONFIRM] EIN and website with Luke (SPEC 14, item 5).
insert into public.organizations (
  ein, slug, name, street, city, state, zip, city_normalized, website,
  ntee_code, cause_areas, subsection, foundation_code, revenue_amount, revenue_band, ruling_year,
  irs_status, verified, featured, founding_partner, donor_match_eligible, match_vector,
  cities_served, countywide, source
) values (
  '770406042',
  'new-west-symphony-association-thousand-oaks',
  'New West Symphony Association',
  '2100 E Thousand Oaks Blvd Ste D',
  'Thousand Oaks',
  'CA',
  '91362',
  'Thousand Oaks',
  'https://newwestsymphony.org',
  'A680',
  array['arts_culture', 'education', 'youth'],
  '03',
  '16',
  1916153,
  '$1M to $5M',
  1996,
  'active',
  true,
  true,
  true,
  true,
  '{
    "cause.arts_culture": 1.0,
    "cause.education": 0.7,
    "cause.youth": 0.7,
    "cause.economic_opportunity": 0,
    "cause.basic_needs": 0,
    "cause.health": 0,
    "cause.environment": 0,
    "cause.animals": 0,
    "cause.seniors": 0,
    "cause.community_civic": 0.3,
    "beneficiary.children": 0.6,
    "beneficiary.adults_families": 0,
    "beneficiary.seniors": 0,
    "beneficiary.community": 0.7,
    "giving.money": 1.0,
    "giving.time": 0.4,
    "giving.events": 1.0,
    "horizon.relief": 0.1,
    "horizon.build": 0.8,
    "size.small": 0,
    "size.established": 1
  }'::jsonb,
  array['Camarillo', 'Fillmore', 'Moorpark', 'Ojai', 'Oxnard', 'Port Hueneme', 'Santa Paula', 'Simi Valley', 'Thousand Oaks', 'Ventura'],
  true,
  'manual'
)
on conflict (ein) do nothing;

-- Startup Ventura.
-- EIN from SPEC 6.4; address, NTEE code, ruling year and filing codes from the October 2026 IRS
-- file. The filing requirement code says it files a 990-N, so revenue is unknown and the band is
-- 'Small organization' (SPEC 7.3). Website confirmed by Luke on October 28, 2026.
insert into public.organizations (
  ein, slug, name, street, city, state, zip, city_normalized, website,
  ntee_code, cause_areas, subsection, foundation_code, revenue_amount, revenue_band, ruling_year,
  irs_status, verified, featured, founding_partner, donor_match_eligible, match_vector,
  cities_served, countywide, source
) values (
  '392204612',
  'startup-ventura-ventura',
  'Startup Ventura',
  '101 N Ashwood Ave Apt 1012',
  'Ventura',
  'CA',
  '93003',
  'Ventura',
  'https://startupventura.com',
  'S20',
  array['economic_opportunity', 'education', 'community_civic'],
  '03',
  '15',
  null,
  'Small organization',
  2025,
  'active',
  true,
  true,
  true,
  true,
  '{
    "cause.arts_culture": 0,
    "cause.education": 0.6,
    "cause.youth": 0.4,
    "cause.economic_opportunity": 1.0,
    "cause.basic_needs": 0,
    "cause.health": 0,
    "cause.environment": 0,
    "cause.animals": 0,
    "cause.seniors": 0,
    "cause.community_civic": 0.5,
    "beneficiary.children": 0,
    "beneficiary.adults_families": 0.8,
    "beneficiary.seniors": 0,
    "beneficiary.community": 0.6,
    "giving.money": 1.0,
    "giving.time": 0.7,
    "giving.events": 0.7,
    "horizon.relief": 0.1,
    "horizon.build": 1.0,
    "size.small": 1,
    "size.established": 0
  }'::jsonb,
  array['Camarillo', 'Fillmore', 'Moorpark', 'Ojai', 'Oxnard', 'Port Hueneme', 'Santa Paula', 'Simi Valley', 'Thousand Oaks', 'Ventura'],
  true,
  'manual'
)
on conflict (ein) do nothing;

-- Serra Cross Conservancy, the third founding partner (Luke, October 28, 2026).
-- EIN, address, NTEE code, ruling year, revenue and filing codes were read from the October 2026
-- IRS file; the website from Luke's own Serra Cross Park site. It files a 990-N, so the file's
-- revenue is 0 and the band is 'Small organization' (SPEC 7.3). Its vector is its IRS seed
-- (seedVectorFromNtee('A80', 0, '02') in src/lib/match/vectors.ts), and its cause areas follow
-- from it. It serves Ventura and is not countywide, so Donor Match features it only for donors
-- in Ventura.
insert into public.organizations (
  ein, slug, name, street, city, state, zip, city_normalized, website,
  ntee_code, cause_areas, subsection, foundation_code, revenue_amount, revenue_band, ruling_year,
  irs_status, verified, featured, founding_partner, donor_match_eligible, match_vector,
  cities_served, countywide, source
) values (
  '208615264',
  'serra-cross-conservancy-ventura',
  'Serra Cross Conservancy',
  'PO Box 48',
  'Ventura',
  'CA',
  '93002-0048',
  'Ventura',
  'https://serracrosspark.com',
  'A80',
  array['arts_culture'],
  '03',
  '15',
  0,
  'Small organization',
  2007,
  'active',
  true,
  true,
  true,
  true,
  '{
    "cause.arts_culture": 1,
    "cause.education": 0.3,
    "cause.youth": 0.3,
    "cause.economic_opportunity": 0,
    "cause.basic_needs": 0,
    "cause.health": 0,
    "cause.environment": 0,
    "cause.animals": 0,
    "cause.seniors": 0,
    "cause.community_civic": 0,
    "beneficiary.children": 0.4,
    "beneficiary.adults_families": 0,
    "beneficiary.seniors": 0,
    "beneficiary.community": 0.6,
    "giving.money": 1,
    "giving.time": 0.5,
    "giving.events": 0.5,
    "horizon.relief": 0,
    "horizon.build": 0.8,
    "size.small": 1,
    "size.established": 0
  }'::jsonb,
  array['Ventura'],
  false,
  'manual'
)
on conflict (ein) do nothing;

-- Founding status is re-asserted on every run, even when the rows already existed, so an import
-- that ran first cannot leave a founding partner unflagged.
update public.organizations
set
  founding_partner = true,
  featured = true,
  verified = true,
  donor_match_eligible = true,
  countywide = true
where ein in ('770406042', '392204612');

-- Serra Cross Conservancy's row came from the IRS import before it became a founding partner, so
-- the insert above does nothing where it exists and this sets its founding status, website and
-- Ventura-only reach, and source 'manual' as the other founding partners have. Its vector and
-- cause areas are left as they are, so a later tuning survives a re-run.
update public.organizations
set
  founding_partner = true,
  featured = true,
  verified = true,
  donor_match_eligible = true,
  website = 'https://serracrosspark.com',
  countywide = false,
  cities_served = array['Ventura'],
  source = 'manual'
where ein = '208615264';

-- The founding partner membership (SPEC 4 tier 'founding', SPEC 8.1): comped, Featured, unlimited
-- posts (posts_per_year null). do nothing on conflict so a re-run never resets a row Stripe or an
-- admin has since changed.
insert into public.memberships (org_id, tier, status, featured_addon, posts_per_year)
select o.id, 'founding', 'comped', true, null
from public.organizations o
where o.ein in ('770406042', '392204612', '208615264')
on conflict (org_id) do nothing;

-- ---------------------------------------------------------------------------
-- First policy position (SPEC 5.9), structure only, status draft.
-- The position is the one sentence SPEC 5.9 gives; Luke drafts the rest. The evidence section
-- holds three marked placeholders and nothing else. Luke supplies the budget figures, cost
-- comparisons and county examples (SPEC 14, item 6). Do not publish until every placeholder is
-- replaced.
-- ---------------------------------------------------------------------------

insert into public.policy_positions (slug, title, summary, position_md, evidence_md, ask_md, status)
values (
  'fund-the-organizations-already-doing-the-work',
  'Fund the organizations already doing the work',
  'We ask the Board of Supervisors to commission a public study comparing nonprofit contracting with direct county delivery before the county expands its own service lines.',
  $position$Ventura County should study contracting more of its social services to the county's nonprofits instead of expanding direct agency delivery.$position$,
  $evidence$> [PLACEHOLDER, CONFIRM with Luke: county budget figures for the relevant service lines]

> [PLACEHOLDER, CONFIRM with Luke: cost comparisons between nonprofit contracting and direct county delivery]

> [PLACEHOLDER, CONFIRM with Luke: examples from other California counties]$evidence$,
  $ask$The Board of Supervisors directs the County Executive Office to produce a public cost-and-outcomes study comparing nonprofit contracting with direct county delivery for [CONFIRM service lines], reporting by [CONFIRM date].$ask$,
  'draft'
)
on conflict (slug) do nothing;

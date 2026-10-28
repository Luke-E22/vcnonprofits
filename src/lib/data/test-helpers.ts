// Row builders for the data layer tests. Not part of the public module.

import type { NewsItem, Organization, PolicyPosition } from '@/lib/supabase/types';

type OrganizationSeed = Partial<Organization> & Pick<Organization, 'ein' | 'slug' | 'name'>;

/** A full organizations row with a stable id derived from the EIN. */
export function makeOrganization(seed: OrganizationSeed): Organization {
  return {
    id: `00000000-0000-4000-8000-000${seed.ein}`,
    sort_name: null,
    street: null,
    city: null,
    state: 'CA',
    zip: null,
    city_normalized: 'Ventura',
    website: null,
    phone: null,
    mission: null,
    description: null,
    logo_path: null,
    ntee_code: null,
    cause_areas: [],
    subsection: '03',
    foundation_code: '15',
    revenue_amount: null,
    revenue_band: null,
    revenue_source: 'irs_bmf',
    revenue_tax_period: null,
    propublica_url: null,
    propublica_checked_at: null,
    ruling_year: null,
    irs_status: 'active',
    claimed_by: null,
    verified: false,
    verified_at: null,
    admin_hidden: false,
    merged_into: null,
    featured: false,
    featured_comped: false,
    founding_partner: false,
    donate_url: null,
    donor_match_eligible: true,
    match_vector: null,
    cities_served: [],
    countywide: false,
    source: 'irs_bmf',
    irs_last_seen_at: '2026-10-01T00:00:00Z',
    search_tsv: null,
    created_at: '2026-10-01T00:00:00Z',
    updated_at: '2026-10-01T00:00:00Z',
    ...seed,
  };
}

type NewsSeed = Partial<NewsItem> & Pick<NewsItem, 'id' | 'headline'>;

export function makeNewsItem(seed: NewsSeed): NewsItem {
  return {
    org_id: null,
    slug: null,
    excerpt: null,
    body: null,
    url: null,
    external: false,
    category: null,
    featured: false,
    status: 'published',
    moderated: false,
    source: 'member',
    published_at: '2026-10-10T16:00:00Z',
    rss_guid: null,
    created_at: '2026-10-10T16:00:00Z',
    updated_at: '2026-10-10T16:00:00Z',
    ...seed,
  };
}

type PolicySeed = Partial<PolicyPosition> & Pick<PolicyPosition, 'id' | 'slug' | 'title'>;

export function makePolicyPosition(seed: PolicySeed): PolicyPosition {
  return {
    summary: null,
    position_md: null,
    evidence_md: null,
    ask_md: null,
    status: 'published',
    deadline: null,
    created_at: '2026-10-01T00:00:00Z',
    updated_at: '2026-10-01T00:00:00Z',
    ...seed,
  };
}

export const UUIDS = {
  a: '11111111-1111-4111-8111-111111111111',
  b: '22222222-2222-4222-8222-222222222222',
  c: '33333333-3333-4333-8333-333333333333',
  d: '44444444-4444-4444-8444-444444444444',
  e: '55555555-5555-4555-8555-555555555555',
} as const;

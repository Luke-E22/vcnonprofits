import { existsSync } from 'node:fs';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import { emptyVector } from '@/lib/match/types';
import { excerptFromMarkdown } from '@/lib/news/excerpt';
import { newsSlug } from '@/lib/news/slug';
import type { Organization } from '@/lib/supabase/types';

import {
  FixtureDataSource,
  ORGANIZATIONS_MISSING_WARNING,
  statsEntriesOf,
  type NewsFixtureRow,
  type SignOnFixtureRow,
} from './fixtures';
import { makeNewsItem, makeOrganization, makePolicyPosition, UUIDS } from './test-helpers';
import { DIRECTORY_MAX_PAGE_SIZE, DIRECTORY_PAGE_SIZE, NEWS_PAGE_SIZE } from './types';

const NOW = new Date('2026-10-27T12:00:00Z');

const FOOD_SHARE = makeOrganization({
  ein: '123456789',
  slug: 'food-share-of-ventura-county-oxnard',
  name: 'Food Share of Ventura County',
  city_normalized: 'Oxnard',
  cause_areas: ['basic_needs'],
  mission: 'Food for every family in the county.',
  revenue_band: '$5M to $10M',
  match_vector: { ...emptyVector(), 'cause.basic_needs': 1 },
});

const LAND_CONSERVANCY = makeOrganization({
  ein: '234567890',
  slug: 'ojai-valley-land-conservancy-ojai',
  name: 'Ojai Valley Land Conservancy',
  city_normalized: 'Ojai',
  cause_areas: ['environment'],
  verified: true,
  claimed_by: UUIDS.a,
  revenue_band: '$1M to $5M',
  match_vector: { ...emptyVector(), 'cause.environment': 1 },
});

const STARTUP_VENTURA = makeOrganization({
  ein: '392204612',
  slug: 'startup-ventura-ventura',
  name: 'Startup Ventura',
  city_normalized: 'Ventura',
  cause_areas: ['economic_opportunity', 'education', 'community_civic'],
  // A test mission, not the organization's own words.
  mission: 'Programs for founders across Ventura County.',
  verified: true,
  featured: true,
  founding_partner: true,
  countywide: true,
  revenue_band: 'Small organization',
  match_vector: { ...emptyVector(), 'cause.economic_opportunity': 1 },
});

const YOUTH_MUSIC = makeOrganization({
  ein: '345678901',
  slug: 'oxnard-youth-music-project-oxnard',
  name: 'Oxnard Youth Music Project',
  city_normalized: 'Oxnard',
  cause_areas: ['youth', 'arts_culture'],
  revenue_band: 'Under $250K',
  match_vector: { ...emptyVector(), 'cause.youth': 1 },
});

const REVOKED = makeOrganization({
  ein: '456789012',
  slug: 'revoked-example-society-ventura',
  name: 'Revoked Example Society',
  irs_status: 'revoked',
  cause_areas: ['health'],
  match_vector: { ...emptyVector(), 'cause.health': 1 },
});

const VERIFIED_UNKNOWN_STATUS = makeOrganization({
  ein: '567890123',
  slug: 'verified-but-unknown-status-ventura',
  name: 'Verified but Unknown Status',
  irs_status: 'unknown',
  verified: true,
  cause_areas: ['seniors'],
});

const FOOD_PANTRY = makeOrganization({
  ein: '678901234',
  slug: 'ventura-food-pantry-ventura',
  name: 'Ventura Food Pantry',
  cause_areas: ['basic_needs'],
  revenue_band: 'Under $250K',
  donor_match_eligible: false,
  match_vector: { ...emptyVector(), 'cause.basic_needs': 1 },
});

const NO_VECTOR = makeOrganization({
  ein: '789012345',
  slug: 'no-vector-club-camarillo',
  name: 'No Vector Club',
  city_normalized: 'Camarillo',
  cause_areas: ['community_civic'],
});

const HIDDEN = makeOrganization({
  ein: '711111111',
  slug: 'admin-hidden-society-ventura',
  name: 'Admin Hidden Society',
  admin_hidden: true,
  verified: true,
  claimed_by: UUIDS.b,
  cause_areas: ['health'],
  match_vector: { ...emptyVector(), 'cause.health': 1 },
});

const MERGED = makeOrganization({
  ein: '722222222',
  slug: 'merged-duplicate-ventura',
  name: 'Merged Duplicate',
  admin_hidden: true,
  merged_into: '00000000-0000-4000-8000-000123456789',
  cause_areas: ['basic_needs'],
  match_vector: { ...emptyVector(), 'cause.basic_needs': 1 },
});

const ORGANIZATIONS: Organization[] = [
  FOOD_SHARE,
  LAND_CONSERVANCY,
  STARTUP_VENTURA,
  YOUTH_MUSIC,
  REVOKED,
  VERIFIED_UNKNOWN_STATUS,
  FOOD_PANTRY,
  NO_VECTOR,
];

const NEWS: NewsFixtureRow[] = [
  {
    ...makeNewsItem({
      id: UUIDS.a,
      headline: 'Coalition announcement',
      slug: 'coalition-announcement-2026-10-06',
      category: 'Coalition',
      featured: true,
      source: 'coalition',
      published_at: '2026-10-06T16:00:00Z',
    }),
    org_slug: null,
  },
  {
    ...makeNewsItem({
      id: UUIDS.b,
      headline: 'Startup Ventura member story',
      slug: 'startup-ventura-member-story-2026-10-13',
      category: 'Economic opportunity',
      source: 'member',
      published_at: '2026-10-13T17:00:00Z',
    }),
    org_slug: 'startup-ventura-ventura',
    org_name: 'Startup Ventura',
  },
  {
    ...makeNewsItem({
      id: UUIDS.c,
      headline: 'Conservancy RSS item',
      slug: 'conservancy-rss-item-2026-10-16',
      category: 'Environment',
      source: 'rss',
      external: true,
      url: 'https://example.org/story',
      published_at: '2026-10-16T18:30:00Z',
    }),
    org_slug: 'ojai-valley-land-conservancy-ojai',
    org_name: 'Ojai Valley Land Conservancy',
  },
  {
    ...makeNewsItem({
      id: UUIDS.d,
      headline: 'Scheduled for next month',
      slug: 'scheduled-for-next-month-2026-11-03',
      source: 'member',
      published_at: '2026-11-03T16:00:00Z',
    }),
    org_slug: 'startup-ventura-ventura',
    org_name: 'Startup Ventura',
  },
  {
    ...makeNewsItem({
      id: UUIDS.e,
      headline: 'Still a draft',
      slug: 'still-a-draft-2026-10-20',
      status: 'draft',
      source: 'member',
      published_at: '2026-10-20T16:00:00Z',
    }),
    org_slug: 'startup-ventura-ventura',
    org_name: 'Startup Ventura',
  },
];

const POSITION_ID = '9f5a934a-345c-4b62-845f-e6519f0a7b58';
const ADOPTED_ID = '8e4a934a-345c-4b62-845f-e6519f0a7b59';
const DRAFT_ID = '7d3a934a-345c-4b62-845f-e6519f0a7b60';

const POSITIONS = [
  makePolicyPosition({
    id: POSITION_ID,
    slug: 'fund-the-organizations-already-doing-the-work',
    title: 'Fund the organizations already doing the work',
    created_at: '2026-10-01T16:00:00Z',
  }),
  makePolicyPosition({
    id: ADOPTED_ID,
    slug: 'an-adopted-position',
    title: 'An adopted position',
    status: 'adopted',
    created_at: '2026-09-01T16:00:00Z',
  }),
  makePolicyPosition({
    id: DRAFT_ID,
    slug: 'a-draft-position',
    title: 'A draft position',
    status: 'draft',
    created_at: '2026-10-20T16:00:00Z',
  }),
];

const SIGN_ONS: SignOnFixtureRow[] = [
  {
    position_slug: 'fund-the-organizations-already-doing-the-work',
    org_slug: 'startup-ventura-ventura',
    signed_at: '2026-10-15T18:00:00Z',
  },
  {
    position_slug: 'fund-the-organizations-already-doing-the-work',
    org_slug: 'ojai-valley-land-conservancy-ojai',
    signed_at: '2026-10-15T17:00:00Z',
  },
  {
    position_slug: 'a-draft-position',
    org_slug: 'startup-ventura-ventura',
    signed_at: '2026-10-21T17:00:00Z',
  },
  {
    position_slug: 'does-not-exist',
    org_slug: 'startup-ventura-ventura',
    signed_at: '2026-10-21T17:00:00Z',
  },
];

const SETTINGS = {
  'match.results_count': 3,
  'match.featured_min_score': 0.3,
  'secret.key': 'never',
};

const quiet = { warn: vi.fn() };

function source(overrides: ConstructorParameters<typeof FixtureDataSource>[0] = {}) {
  return new FixtureDataSource({
    now: () => NOW,
    log: quiet,
    organizations: ORGANIZATIONS,
    news: NEWS,
    policyPositions: POSITIONS,
    signOns: SIGN_ONS,
    settings: SETTINGS,
    stats: [],
    ...overrides,
  });
}

describe('FixtureDataSource searchOrganizations', () => {
  it('lists every active organization when q is empty, verified first then by name', async () => {
    const result = await source().searchOrganizations({});
    expect(result.items.map((item) => item.name)).toEqual([
      'Ojai Valley Land Conservancy',
      'Startup Ventura',
      'Food Share of Ventura County',
      'No Vector Club',
      'Oxnard Youth Music Project',
      'Ventura Food Pantry',
    ]);
    expect(result.total).toBe(6);
    expect(result.page).toBe(1);
    expect(result.perPage).toBe(DIRECTORY_PAGE_SIZE);
  });

  it('returns OrgCard data without the running total', async () => {
    const { items } = await source().searchOrganizations({ q: 'conservancy' });
    expect(items).toEqual([
      {
        id: LAND_CONSERVANCY.id,
        slug: 'ojai-valley-land-conservancy-ojai',
        name: 'Ojai Valley Land Conservancy',
        city_normalized: 'Ojai',
        revenue_band: '$1M to $5M',
        cause_areas: ['environment'],
        mission: null,
        verified: true,
        featured: false,
        updated_at: LAND_CONSERVANCY.updated_at,
      },
    ]);
  });

  it('finds organizations by a name token, ranking a name hit by name order on a tie', async () => {
    const { items } = await source().searchOrganizations({ q: 'food' });
    expect(items.map((item) => item.name)).toEqual([
      'Food Share of Ventura County',
      'Ventura Food Pantry',
    ]);
  });

  it('matches plural and singular forms like the english text search config', async () => {
    const { items } = await source().searchOrganizations({ q: 'foods' });
    expect(items.map((item) => item.name)).toContain('Food Share of Ventura County');
  });

  it('finds organizations by city name, since search_tsv indexes city_normalized', async () => {
    const { items } = await source().searchOrganizations({ q: 'Ojai' });
    expect(items.map((item) => item.name)).toEqual(['Ojai Valley Land Conservancy']);
  });

  it('finds organizations by cause area label and by mission text', async () => {
    const byCause = await source().searchOrganizations({ q: 'environment' });
    expect(byCause.items.map((item) => item.name)).toEqual(['Ojai Valley Land Conservancy']);
    const byMission = await source().searchOrganizations({ q: 'family' });
    expect(byMission.items.map((item) => item.name)).toEqual(['Food Share of Ventura County']);
  });

  it('requires every word to match in full text, like websearch_to_tsquery', async () => {
    const { items } = await source().searchOrganizations({ q: 'food environment' });
    expect(items).toEqual([]);
  });

  it('matches a term that is a prefix of a longer word within three characters, not beyond', async () => {
    const musical = makeOrganization({
      ein: '890123456',
      slug: 'musical-arts-society-ventura',
      name: 'Musical Arts Society',
      cause_areas: ['arts_culture'],
    });
    const artificial = makeOrganization({
      ein: '901234567',
      slug: 'artificial-reef-fund-oxnard',
      name: 'Artificial Reef Fund',
      cause_areas: ['environment'],
    });
    const data = source({ organizations: [...ORGANIZATIONS, musical, artificial] });
    expect((await data.searchOrganizations({ q: 'music' })).items.map((i) => i.name)).toEqual([
      'Musical Arts Society',
      'Oxnard Youth Music Project',
    ]);
    // "art" is "arts" stemmed: the name hit first, then the Arts and culture cause area hit.
    expect((await data.searchOrganizations({ q: 'art' })).items.map((i) => i.name)).toEqual([
      'Musical Arts Society',
      'Oxnard Youth Music Project',
    ]);
    expect((await data.searchOrganizations({ q: 'artificial' })).items.map((i) => i.name)).toEqual([
      'Artificial Reef Fund',
    ]);
    // No prefix hit (venture is not a prefix of ventura); Startup Ventura comes back through
    // trigram similarity alone, at 0.32, as name % q would return it in Postgres.
    expect((await data.searchOrganizations({ q: 'ventures' })).items.map((i) => i.name)).toEqual([
      'Startup Ventura',
    ]);
  });

  it('falls back to trigram similarity on the name, like name % q, for a typo', async () => {
    const { items } = await source().searchOrganizations({ q: 'Startp Ventura' });
    expect(items.map((item) => item.name)).toEqual(['Startup Ventura']);
    // "food conservancy" matches nothing in full text, but the name is similar enough (0.35).
    const partial = await source().searchOrganizations({ q: 'food conservancy' });
    expect(partial.items.map((item) => item.name)).toEqual(['Ojai Valley Land Conservancy']);
  });

  it('gives a short common word no matches, since it is a stop word and similar to no name', async () => {
    expect((await source().searchOrganizations({ q: 'the' })).items).toEqual([]);
    expect((await source().searchOrganizations({ q: 'of' })).items).toEqual([]);
  });

  it("drops a possessive so children's finds children", async () => {
    const hospital = makeOrganization({
      ein: '890123456',
      slug: 'childrens-hospital-guild-ventura',
      name: "Children's Hospital Guild",
      cause_areas: ['health'],
    });
    const data = source({ organizations: [...ORGANIZATIONS, hospital] });
    expect((await data.searchOrganizations({ q: "children's" })).items[0].name).toBe(
      "Children's Hospital Guild",
    );
    expect((await data.searchOrganizations({ q: 'children' })).items[0].name).toBe(
      "Children's Hospital Guild",
    );
  });

  it('matches a nine-digit EIN with and without the dash', async () => {
    const withDash = await source().searchOrganizations({ q: '12-3456789' });
    const withoutDash = await source().searchOrganizations({ q: '123456789' });
    expect(withDash.items.map((item) => item.name)).toEqual(['Food Share of Ventura County']);
    expect(withoutDash.items).toEqual(withDash.items);
  });

  it('filters by cause key or label', async () => {
    const byKey = await source().searchOrganizations({ causes: ['environment'] });
    const byLabel = await source().searchOrganizations({ causes: ['Environment'] });
    expect(byKey.items.map((item) => item.name)).toEqual(['Ojai Valley Land Conservancy']);
    expect(byLabel.items).toEqual(byKey.items);
    const either = await source().searchOrganizations({ causes: ['environment', 'youth'] });
    expect(either.total).toBe(2);
  });

  it('filters by city', async () => {
    const { items } = await source().searchOrganizations({ city: 'Oxnard' });
    expect(items.map((item) => item.name)).toEqual([
      'Food Share of Ventura County',
      'Oxnard Youth Music Project',
    ]);
  });

  it('filters a city option on every place it covers, in one ranked and paged list', async () => {
    const newburyPark = makeOrganization({
      ein: '810000001',
      slug: 'conejo-food-pantry-newbury-park',
      name: 'Conejo Food Pantry',
      city_normalized: 'Newbury Park (Thousand Oaks)',
      cause_areas: ['basic_needs'],
    });
    const westlake = makeOrganization({
      ein: '810000002',
      slug: 'westlake-arts-guild-westlake-village',
      name: 'Westlake Arts Guild',
      city_normalized: 'Westlake Village',
      verified: true,
    });
    const thousandOaks = makeOrganization({
      ein: '810000003',
      slug: 'thousand-oaks-food-bank-thousand-oaks',
      name: 'Thousand Oaks Food Bank',
      city_normalized: 'Thousand Oaks',
      cause_areas: ['basic_needs'],
    });
    const data = source({
      organizations: [...ORGANIZATIONS, newburyPark, westlake, thousandOaks],
    });
    const all = await data.searchOrganizations({ city: 'Thousand Oaks' });
    expect(all.items.map((item) => item.name)).toEqual([
      'Westlake Arts Guild',
      'Conejo Food Pantry',
      'Thousand Oaks Food Bank',
    ]);
    expect(all.total).toBe(3);
    const page2 = await data.searchOrganizations({ city: 'Thousand Oaks', perPage: 2, page: 2 });
    expect(page2.items.map((item) => item.name)).toEqual(['Thousand Oaks Food Bank']);
    expect(page2.total).toBe(3);
    // The search keeps its ranking inside the city.
    const food = await data.searchOrganizations({ city: 'Thousand Oaks', q: 'food' });
    expect(food.items.map((item) => item.name)).toEqual([
      'Conejo Food Pantry',
      'Thousand Oaks Food Bank',
    ]);
    // A raw place value is one place.
    const place = await data.searchOrganizations({ city: 'Westlake Village' });
    expect(place.items.map((item) => item.name)).toEqual(['Westlake Arts Guild']);
    const ojai = await source().searchOrganizations({ city: 'Ojai' });
    expect(ojai.items.map((item) => item.name)).toEqual(['Ojai Valley Land Conservancy']);
  });

  it('puts verified organizations first even when a search term ranks another higher', async () => {
    // Both words are in Food Share's name; Startup Ventura has "county" only in its mission, so
    // it scores lower and leads only because it is verified.
    const { items } = await source().searchOrganizations({ q: 'ventura county' });
    expect(items.map((item) => [item.name, item.verified])).toEqual([
      ['Startup Ventura', true],
      ['Food Share of Ventura County', false],
    ]);
    const unverified = source({
      organizations: ORGANIZATIONS.map((org) =>
        org === STARTUP_VENTURA ? { ...org, verified: false } : org,
      ),
    });
    const byScore = await unverified.searchOrganizations({ q: 'ventura county' });
    expect(byScore.items.map((item) => item.name)).toEqual([
      'Food Share of Ventura County',
      'Startup Ventura',
    ]);
  });

  it('filters to verified organizations only', async () => {
    const { items } = await source().searchOrganizations({ verifiedOnly: true });
    expect(items.map((item) => item.name)).toEqual([
      'Ojai Valley Land Conservancy',
      'Startup Ventura',
    ]);
  });

  it('filters by size with a revenue band or a Size filter value', async () => {
    const byBand = await source().searchOrganizations({ size: '$5M to $10M' });
    const byFilter = await source().searchOrganizations({ size: '5m-10m' });
    expect(byBand.items.map((item) => item.name)).toEqual(['Food Share of Ventura County']);
    expect(byFilter.items).toEqual(byBand.items);
    const unknown = await source().searchOrganizations({ size: 'bogus' });
    expect(unknown.total).toBe(6);
  });

  it('pages with a real total, defaults to 24 per page and caps at 48', async () => {
    const page2 = await source().searchOrganizations({ page: 2, perPage: 2 });
    expect(page2.items.map((item) => item.name)).toEqual([
      'Food Share of Ventura County',
      'No Vector Club',
    ]);
    expect(page2.total).toBe(6);
    expect(page2.page).toBe(2);
    const past = await source().searchOrganizations({ page: 9, perPage: 2 });
    expect(past.items).toEqual([]);
    expect(past.total).toBe(6);
    const capped = await source().searchOrganizations({ perPage: 500, page: 0 });
    expect(capped.perPage).toBe(DIRECTORY_MAX_PAGE_SIZE);
    expect(capped.page).toBe(1);
  });

  it('lists active organizations only', async () => {
    const { items } = await source().searchOrganizations({});
    const names = items.map((item) => item.name);
    expect(names).not.toContain('Revoked Example Society');
    expect(names).not.toContain('Verified but Unknown Status');
    const bySearch = await source().searchOrganizations({ q: 'revoked' });
    expect(bySearch.items).toEqual([]);
  });

  it('leaves out an organization an admin hid or merged, as the public policy does', async () => {
    const data = source({ organizations: [...ORGANIZATIONS, HIDDEN, MERGED] });
    const names = (await data.searchOrganizations({})).items.map((item) => item.name);
    expect(names).not.toContain(HIDDEN.name);
    expect(names).not.toContain(MERGED.name);
    expect((await data.searchOrganizations({ q: 'hidden' })).items).toEqual([]);
    expect((await data.searchOrganizations({})).total).toBe(6);
  });
});

describe('FixtureDataSource organization lookups', () => {
  it('finds an active organization by slug', async () => {
    const org = await source().getOrganizationBySlug('food-share-of-ventura-county-oxnard');
    expect(org?.ein).toBe('123456789');
    expect(await source().getOrganizationBySlug('nobody-here')).toBeNull();
  });

  it('hides a revoked or unknown organization even when verified, as the public policy does', async () => {
    expect(await source().getOrganizationBySlug('revoked-example-society-ventura')).toBeNull();
    expect(await source().getOrganizationBySlug('verified-but-unknown-status-ventura')).toBeNull();
    expect(await source().getOrganizationByEin('56-7890123')).toBeNull();
    const founding = await source().getOrganizationBySlug('startup-ventura-ventura');
    expect(founding?.founding_partner).toBe(true);
  });

  it('reads organizations by id for a results page, in the order asked, active only', async () => {
    const rows = await source().getOrganizationsByIds([
      YOUTH_MUSIC.id,
      REVOKED.id,
      'not-an-id',
      STARTUP_VENTURA.id,
      YOUTH_MUSIC.id,
      UUIDS.e,
    ]);
    expect(rows.map((row) => row.slug)).toEqual([
      'oxnard-youth-music-project-oxnard',
      'startup-ventura-ventura',
    ]);
    expect(rows[1]).toEqual({
      id: STARTUP_VENTURA.id,
      slug: 'startup-ventura-ventura',
      name: 'Startup Ventura',
      city_normalized: 'Ventura',
      revenue_band: 'Small organization',
      cause_areas: ['economic_opportunity', 'education', 'community_civic'],
      mission: 'Programs for founders across Ventura County.',
      verified: true,
      featured: true,
      updated_at: STARTUP_VENTURA.updated_at,
      match_vector: STARTUP_VENTURA.match_vector,
      countywide: true,
      cities_served: [],
      founding_partner: true,
      donor_match_eligible: true,
      irs_status: 'active',
      revenue_source: 'irs_bmf',
    });
    expect(await source().getOrganizationsByIds([])).toEqual([]);
    expect(await source().getOrganizationsByIds(['nope'])).toEqual([]);
  });

  it('finds an organization by EIN with or without the dash', async () => {
    expect((await source().getOrganizationByEin('39-2204612'))?.name).toBe('Startup Ventura');
    expect((await source().getOrganizationByEin('392204612'))?.name).toBe('Startup Ventura');
    expect(await source().getOrganizationByEin('12345')).toBeNull();
    expect(await source().getOrganizationByEin('45-6789012')).toBeNull();
  });

  it('finds organizations by name or EIN for the join and claim flows', async () => {
    const byName = await source().findOrganizationsByNameOrEin('ventura');
    expect(byName.map((pick) => pick.name)).toEqual([
      'Startup Ventura',
      'Food Share of Ventura County',
      'Ventura Food Pantry',
    ]);
    expect(byName[0]).toEqual({
      id: STARTUP_VENTURA.id,
      slug: 'startup-ventura-ventura',
      name: 'Startup Ventura',
      ein: '392204612',
      city_normalized: 'Ventura',
      verified: true,
      claimed: false,
    });
    const limited = await source().findOrganizationsByNameOrEin('ventura', 2);
    expect(limited).toHaveLength(2);
    const byEin = await source().findOrganizationsByNameOrEin('23-4567890');
    expect(byEin.map((pick) => pick.name)).toEqual(['Ojai Valley Land Conservancy']);
    expect(byEin[0].claimed).toBe(true);
    expect(await source().findOrganizationsByNameOrEin('v')).toEqual([]);
    expect(await source().findOrganizationsByNameOrEin('revoked')).toEqual([]);
  });

  it('hides an organization an admin hid or merged from every lookup, claimed or not', async () => {
    const data = source({ organizations: [...ORGANIZATIONS, HIDDEN, MERGED] });
    expect(await data.getOrganizationBySlug(HIDDEN.slug)).toBeNull();
    expect(await data.getOrganizationBySlug(MERGED.slug)).toBeNull();
    expect(await data.getOrganizationByEin(HIDDEN.ein)).toBeNull();
    expect(await data.findOrganizationsByNameOrEin('hidden')).toEqual([]);
    expect(await data.findOrganizationsByNameOrEin(MERGED.ein)).toEqual([]);
    expect(await data.getOrganizationsByIds([HIDDEN.id, MERGED.id, FOOD_SHARE.id])).toHaveLength(1);
    const slugs = (await data.getMatchCandidates()).map((c) => c.slug);
    expect(slugs).not.toContain(HIDDEN.slug);
    expect(slugs).not.toContain(MERGED.slug);
  });

  it('fills verified_at, admin_hidden and merged_into on a fixture row that lacks them', async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), 'vcn-coerce-'));
    try {
      const partial = Object.fromEntries(
        Object.entries(FOOD_SHARE).filter(
          ([key]) => !['verified_at', 'admin_hidden', 'merged_into'].includes(key),
        ),
      );
      expect(Object.keys(partial)).not.toContain('admin_hidden');
      await writeFile(path.join(dir, 'organizations.json'), JSON.stringify([partial, MERGED]));
      const data = new FixtureDataSource({ fixturesDir: dir, now: () => NOW, log: quiet });
      const org = await data.getOrganizationBySlug(FOOD_SHARE.slug);
      expect(org?.verified_at).toBeNull();
      expect(org?.admin_hidden).toBe(false);
      expect(org?.merged_into).toBeNull();
      expect(await data.getOrganizationBySlug(MERGED.slug)).toBeNull();
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});

describe('FixtureDataSource getMatchCandidates', () => {
  it('returns eligible, active organizations with a vector, Featured live for founding partners only', async () => {
    const candidates = await source().getMatchCandidates();
    expect(candidates.find((c) => c.slug === 'startup-ventura-ventura')?.verified).toBe(true);
    expect(candidates.find((c) => c.slug === 'oxnard-youth-music-project-oxnard')?.verified).toBe(
      false,
    );
    expect(candidates.map((c) => c.slug).sort()).toEqual([
      'food-share-of-ventura-county-oxnard',
      'ojai-valley-land-conservancy-ojai',
      'oxnard-youth-music-project-oxnard',
      'startup-ventura-ventura',
    ]);
    const startup = candidates.find((c) => c.slug === 'startup-ventura-ventura');
    expect(startup?.featured_active).toBe(true);
    expect(startup?.founding_partner).toBe(true);
    expect(startup?.countywide).toBe(true);
    expect(startup?.vector['cause.economic_opportunity']).toBe(1);
    expect(startup?.vector['cause.animals']).toBe(0);
    const conservancy = candidates.find((c) => c.slug === 'ojai-valley-land-conservancy-ojai');
    expect(conservancy?.featured_active).toBe(false);
  });

  it('counts an admin comp as a live Featured placement, as match_candidates does', async () => {
    const comped = makeOrganization({
      ein: '890123456',
      slug: 'comped-example-camarillo',
      name: 'Comped Example',
      featured: true,
      featured_comped: true,
      match_vector: { ...emptyVector(), 'cause.health': 1 },
    });
    const candidates = await source({
      organizations: [...ORGANIZATIONS, comped],
    }).getMatchCandidates();
    expect(candidates.find((c) => c.slug === 'comped-example-camarillo')?.featured_active).toBe(
      true,
    );
  });

  it('derives can_act from the website or the Donate link, as match_candidates does', async () => {
    const candidate = (slug: string, links: Partial<Organization>) =>
      makeOrganization({
        ein: '890123457',
        slug,
        name: slug,
        match_vector: { ...emptyVector(), 'cause.health': 1 },
        ...links,
      });
    const rows = [
      candidate('website-only', { website: 'https://example.org', donate_url: null }),
      candidate('donate-only', { website: null, donate_url: 'https://example.org/give' }),
      candidate('both', { website: 'example.org', donate_url: 'https://example.org/give' }),
      candidate('neither', { website: null, donate_url: null }),
      candidate('blank', { website: '   ', donate_url: '' }),
    ];
    const candidates = await source({ organizations: rows }).getMatchCandidates();
    expect(Object.fromEntries(candidates.map((c) => [c.slug, c.can_act]))).toEqual({
      'website-only': true,
      'donate-only': true,
      both: true,
      neither: false,
      blank: false,
    });
  });
});

describe('FixtureDataSource quiz results', () => {
  let dir: string;

  beforeAll(async () => {
    dir = await mkdtemp(path.join(os.tmpdir(), 'vcn-quiz-'));
  });

  afterAll(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  it('round trips a result through a JSON file named by a random UUID', async () => {
    const data = source({ cacheDir: dir });
    const input = {
      answers: { q1: 'my_city', q2: 'oxnard' },
      donorVector: { ...emptyVector(), 'cause.youth': 1 },
      resultOrgIds: [STARTUP_VENTURA.id, YOUTH_MUSIC.id],
      featuredOrgIds: [STARTUP_VENTURA.id],
      email: null,
      questionBankVersion: 1,
      shownCount: 1,
    };
    const { id } = await data.saveQuizResult(input);
    expect(id).toMatch(/^[0-9a-f-]{36}$/);
    expect(existsSync(path.join(dir, `${id}.json`))).toBe(true);

    const row = await data.getQuizResult(id);
    expect(row).toEqual({
      id,
      answers: input.answers,
      question_bank_version: 1,
      donor_vector: input.donorVector,
      result_org_ids: input.resultOrgIds,
      featured_org_ids: input.featuredOrgIds,
      email: null,
      shown_count: 1,
      created_at: NOW.toISOString(),
      updated_at: NOW.toISOString(),
    });
    const second = await data.saveQuizResult({ ...input, email: 'donor@example.org' });
    expect(second.id).not.toBe(id);
    expect((await data.getQuizResult(second.id))?.email).toBe('donor@example.org');
  });

  it('reads a result saved before shown_count existed with a null count', async () => {
    const id = '88888888-8888-4888-8888-888888888888';
    await writeFile(
      path.join(dir, `${id}.json`),
      JSON.stringify({ id, answers: {}, result_org_ids: [], featured_org_ids: [], email: null }),
    );
    expect((await source({ cacheDir: dir }).getQuizResult(id))?.shown_count).toBeNull();
  });

  it('records the opt-in email by rewriting the saved result file', async () => {
    let clock = NOW;
    const data = source({ cacheDir: dir, now: () => clock });
    const { id } = await data.saveQuizResult({
      answers: { q1: 'across_county' },
      donorVector: {},
      resultOrgIds: [STARTUP_VENTURA.id],
      featuredOrgIds: [],
      questionBankVersion: 1,
      shownCount: 1,
    });
    clock = new Date('2026-10-27T13:00:00Z');
    await data.setQuizResultEmail(id, 'donor@example.org');
    const row = await data.getQuizResult(id);
    expect(row?.email).toBe('donor@example.org');
    expect(row?.updated_at).toBe('2026-10-27T13:00:00.000Z');
    expect(row?.created_at).toBe(NOW.toISOString());
    expect(row?.result_org_ids).toEqual([STARTUP_VENTURA.id]);
    expect(row?.shown_count).toBe(1);
    const onDisk = JSON.parse(await readFile(path.join(dir, `${id}.json`), 'utf8')) as {
      email: string;
    };
    expect(onDisk.email).toBe('donor@example.org');

    await expect(data.setQuizResultEmail('../package', 'donor@example.org')).rejects.toThrow(
      'not a quiz result id',
    );
    await expect(
      data.setQuizResultEmail('99999999-9999-4999-8999-999999999999', 'donor@example.org'),
    ).rejects.toThrow('no quiz result has that id');
  });

  it('returns null for an unknown id and never treats an id as a path', async () => {
    const data = source({ cacheDir: dir });
    expect(await data.getQuizResult('99999999-9999-4999-8999-999999999999')).toBeNull();
    expect(await data.getQuizResult('../package')).toBeNull();
    expect(await data.getQuizResult('')).toBeNull();
  });
});

describe('FixtureDataSource news', () => {
  it('lists published stories dated in the past, newest first, joined with the organization', async () => {
    const { items, total, perPage } = await source().listNews({});
    expect(items.map((item) => item.id)).toEqual([UUIDS.c, UUIDS.b, UUIDS.a]);
    expect(total).toBe(3);
    expect(perPage).toBe(NEWS_PAGE_SIZE);
    expect(items[1].organization).toEqual({
      name: 'Startup Ventura',
      slug: 'startup-ventura-ventura',
      city_normalized: 'Ventura',
    });
    expect(items[1].org_id).toBe(STARTUP_VENTURA.id);
    expect(items[2].organization).toBeNull();
    expect(items[2].org_id).toBeNull();
  });

  it('filters by category, coalition only and the organization city', async () => {
    const byCategory = await source().listNews({ category: 'Environment' });
    expect(byCategory.items.map((item) => item.id)).toEqual([UUIDS.c]);
    const coalition = await source().listNews({ coalitionOnly: true });
    expect(coalition.items.map((item) => item.id)).toEqual([UUIDS.a]);
    const byCity = await source().listNews({ city: 'Ojai' });
    expect(byCity.items.map((item) => item.id)).toEqual([UUIDS.c]);
    const nowhere = await source().listNews({ city: 'Piru' });
    expect(nowhere.items).toEqual([]);
    expect(nowhere.total).toBe(0);
  });

  it('pages the feed', async () => {
    const page2 = await source().listNews({ page: 2, perPage: 2 });
    expect(page2.items.map((item) => item.id)).toEqual([UUIDS.a]);
    expect(page2.total).toBe(3);
    const capped = await source().listNews({ perPage: 1000 });
    expect(capped.perPage).toBe(60);
  });

  it('serves member and coalition stories by slug and no page for external items', async () => {
    const member = await source().getNewsBySlug('startup-ventura-member-story-2026-10-13');
    expect(member?.id).toBe(UUIDS.b);
    const coalition = await source().getNewsBySlug('coalition-announcement-2026-10-06');
    expect(coalition?.featured).toBe(true);
    expect(await source().getNewsBySlug('conservancy-rss-item-2026-10-16')).toBeNull();
    expect(await source().getNewsBySlug('still-a-draft-2026-10-20')).toBeNull();
    expect(await source().getNewsBySlug('scheduled-for-next-month-2026-11-03')).toBeNull();
    expect(await source().getNewsBySlug('')).toBeNull();
  });

  it('lists the latest stories and the stories of one organization', async () => {
    const latest = await source().listLatestNews(2);
    expect(latest.map((item) => item.id)).toEqual([UUIDS.c, UUIDS.b]);
    const startup = await source().listNewsForOrganization(STARTUP_VENTURA.id, 5);
    expect(startup.map((item) => item.id)).toEqual([UUIDS.b]);
    expect(await source().listNewsForOrganization(FOOD_SHARE.id, 5)).toEqual([]);
  });

  it('filters a city option on every place its organizations sit in', async () => {
    const ojaiValley = makeOrganization({
      ein: '820000001',
      slug: 'ojai-valley-museum-ojai-valley',
      name: 'Ojai Valley Museum',
      city_normalized: 'Ojai Valley',
    });
    const data = source({
      organizations: [...ORGANIZATIONS, ojaiValley],
      news: [
        ...NEWS,
        {
          ...makeNewsItem({
            id: '66666666-6666-4666-8666-666666666666',
            headline: 'Museum story',
            slug: 'museum-story-2026-10-18',
            published_at: '2026-10-18T16:00:00Z',
          }),
          org_slug: 'ojai-valley-museum-ojai-valley',
        },
      ],
    });
    const ojai = await data.listNews({ city: 'Ojai' });
    expect(ojai.items.map((item) => item.headline)).toEqual([
      'Museum story',
      'Conservancy RSS item',
    ]);
    expect(ojai.total).toBe(2);
    const place = await data.listNews({ city: 'Ojai Valley' });
    expect(place.items.map((item) => item.headline)).toEqual(['Museum story']);
  });

  it('leaves out a moderated story and a story whose organization is hidden, everywhere', async () => {
    const hiddenStory: NewsFixtureRow = {
      ...makeNewsItem({
        id: '77777777-7777-4777-8777-777777777777',
        headline: 'From a hidden organization',
        slug: 'from-a-hidden-organization-2026-10-19',
        published_at: '2026-10-19T16:00:00Z',
      }),
      org_slug: HIDDEN.slug,
      org_name: HIDDEN.name,
    };
    const moderatedStory: NewsFixtureRow = {
      ...makeNewsItem({
        id: '88888888-8888-4888-8888-888888888888',
        headline: 'Moderated by an admin',
        slug: 'moderated-by-an-admin-2026-10-21',
        published_at: '2026-10-21T16:00:00Z',
        moderated: true,
      }),
      org_slug: 'startup-ventura-ventura',
    };
    const moderatedCoalition: NewsFixtureRow = {
      ...makeNewsItem({
        id: '99999999-9999-4999-8999-999999999999',
        headline: 'Moderated coalition item',
        slug: 'moderated-coalition-item-2026-10-22',
        source: 'coalition',
        published_at: '2026-10-22T16:00:00Z',
        moderated: true,
      }),
      org_slug: null,
    };
    const revokedStory: NewsFixtureRow = {
      ...makeNewsItem({
        id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
        headline: 'From a revoked organization',
        slug: 'from-a-revoked-organization-2026-10-23',
        source: 'rss',
        external: true,
        url: 'https://example.org/revoked',
        published_at: '2026-10-23T16:00:00Z',
      }),
      org_slug: REVOKED.slug,
    };
    const data = source({
      organizations: [...ORGANIZATIONS, HIDDEN],
      news: [...NEWS, hiddenStory, moderatedStory, moderatedCoalition, revokedStory],
    });
    const feed = await data.listNews({});
    expect(feed.items.map((item) => item.id)).toEqual([UUIDS.c, UUIDS.b, UUIDS.a]);
    expect(feed.total).toBe(3);
    expect((await data.listLatestNews(10)).map((item) => item.id)).toEqual([
      UUIDS.c,
      UUIDS.b,
      UUIDS.a,
    ]);
    expect(await data.getNewsBySlug('from-a-hidden-organization-2026-10-19')).toBeNull();
    expect(await data.getNewsBySlug('moderated-by-an-admin-2026-10-21')).toBeNull();
    expect(await data.getNewsBySlug('moderated-coalition-item-2026-10-22')).toBeNull();
    expect(await data.listNewsForOrganization(HIDDEN.id, 5)).toEqual([]);
    expect(await data.listNewsForOrganization(REVOKED.id, 5)).toEqual([]);
    expect(
      (await data.listNewsForOrganization(STARTUP_VENTURA.id, 5)).map((item) => item.id),
    ).toEqual([UUIDS.b]);
  });

  it('keeps the organization name from the fixture when organizations.json has no such row', async () => {
    const data = source({ organizations: [] });
    const { items } = await data.listNews({});
    const member = items.find((item) => item.id === UUIDS.b);
    expect(member?.org_id).toBeNull();
    expect(member?.organization).toEqual({
      name: 'Startup Ventura',
      slug: 'startup-ventura-ventura',
      city_normalized: null,
    });
  });
});

describe('FixtureDataSource policy positions', () => {
  it('lists published and adopted positions newest first with their sign-on counts', async () => {
    const positions = await source().listPolicyPositions();
    expect(positions.map((p) => [p.slug, p.signOnCount])).toEqual([
      ['fund-the-organizations-already-doing-the-work', 2],
      ['an-adopted-position', 0],
    ]);
  });

  it('returns one position with its count and the signed organizations', async () => {
    const position = await source().getPolicyPosition(
      'fund-the-organizations-already-doing-the-work',
    );
    expect(position?.title).toBe('Fund the organizations already doing the work');
    expect(position?.signOnCount).toBe(2);
    expect(position?.signedOrganizations).toEqual([
      {
        name: 'Ojai Valley Land Conservancy',
        city: 'Ojai',
        slug: 'ojai-valley-land-conservancy-ojai',
      },
      { name: 'Startup Ventura', city: 'Ventura', slug: 'startup-ventura-ventura' },
    ]);
    expect(await source().getPolicyPosition('a-draft-position')).toBeNull();
    expect(await source().getPolicyPosition('nope')).toBeNull();
  });

  it('returns drafts too when includeDrafts is set, so a preview page can render one', async () => {
    const positions = await source().listPolicyPositions({ includeDrafts: true });
    expect(positions.map((p) => [p.slug, p.status, p.signOnCount])).toEqual([
      ['a-draft-position', 'draft', 1],
      ['fund-the-organizations-already-doing-the-work', 'published', 2],
      ['an-adopted-position', 'adopted', 0],
    ]);
    const draft = await source().getPolicyPosition('a-draft-position', { includeDrafts: true });
    expect(draft?.status).toBe('draft');
    expect(draft?.signedOrganizations.map((o) => o.slug)).toEqual(['startup-ventura-ventura']);
    expect(
      await source().getPolicyPosition('a-draft-position', { includeDrafts: false }),
    ).toBeNull();
  });

  it('counts sign-ons by position id', async () => {
    expect(await source().getSignOnCount(POSITION_ID)).toBe(2);
    expect(await source().getSignOnCount(DRAFT_ID)).toBe(1);
    expect(await source().getSignOnCount(UUIDS.e)).toBe(0);
  });

  it('counts a signature from a hidden organization without listing its name', async () => {
    const data = source({
      organizations: ORGANIZATIONS.map((org) =>
        org === LAND_CONSERVANCY ? { ...org, admin_hidden: true } : org,
      ),
    });
    const position = await data.getPolicyPosition('fund-the-organizations-already-doing-the-work');
    expect(position?.signOnCount).toBe(2);
    expect(position?.signedOrganizations).toEqual([
      { name: 'Startup Ventura', city: 'Ventura', slug: 'startup-ventura-ventura' },
    ]);
  });

  it('names a signed organization from the sign-on row when organizations.json lacks it', async () => {
    const data = source({
      organizations: [],
      signOns: [
        {
          position_slug: 'fund-the-organizations-already-doing-the-work',
          org_slug: 'startup-ventura-ventura',
          org_name: 'Startup Ventura',
          org_city: 'Ventura',
          signed_at: '2026-10-15T18:00:00Z',
        },
      ],
    });
    const position = await data.getPolicyPosition('fund-the-organizations-already-doing-the-work');
    expect(position?.signedOrganizations).toEqual([
      { name: 'Startup Ventura', city: 'Ventura', slug: 'startup-ventura-ventura' },
    ]);
  });
});

describe('FixtureDataSource listSitemapRecords', () => {
  it('lists every public profile, story page and published position, each in id order', async () => {
    const hiddenStory: NewsFixtureRow = {
      ...makeNewsItem({
        id: '77777777-7777-4777-8777-777777777777',
        headline: 'From a hidden organization',
        slug: 'from-a-hidden-organization-2026-10-19',
        published_at: '2026-10-19T16:00:00Z',
      }),
      org_slug: HIDDEN.slug,
      org_name: HIDDEN.name,
    };
    const moderatedStory: NewsFixtureRow = {
      ...makeNewsItem({
        id: '88888888-8888-4888-8888-888888888888',
        headline: 'Moderated by an admin',
        slug: 'moderated-by-an-admin-2026-10-21',
        published_at: '2026-10-21T16:00:00Z',
        moderated: true,
      }),
      org_slug: 'startup-ventura-ventura',
    };
    const records = await source({
      organizations: [...ORGANIZATIONS, HIDDEN, MERGED],
      news: [...NEWS, hiddenStory, moderatedStory],
    }).listSitemapRecords();

    // Active and not hidden or merged; Donor Match eligibility and a vector do not matter here.
    expect(records.organizations).toEqual(
      [FOOD_SHARE, LAND_CONSERVANCY, YOUTH_MUSIC, STARTUP_VENTURA, FOOD_PANTRY, NO_VECTOR].map(
        (org) => ({ slug: org.slug, updated_at: org.updated_at }),
      ),
    );
    // The coalition announcement and the published member story; never an RSS item, a scheduled
    // story, a draft, a moderated story or a story from a hidden organization.
    expect(records.stories).toEqual([
      { slug: 'coalition-announcement-2026-10-06', updated_at: '2026-10-10T16:00:00Z' },
      { slug: 'startup-ventura-member-story-2026-10-13', updated_at: '2026-10-10T16:00:00Z' },
    ]);
    expect(records.positions).toEqual([
      { slug: 'an-adopted-position', updated_at: '2026-10-01T00:00:00Z' },
      { slug: 'fund-the-organizations-already-doing-the-work', updated_at: '2026-10-01T00:00:00Z' },
    ]);
  });

  it('lists the same profiles the Directory does, and a row without updated_at with a null date', async () => {
    const undated = {
      ...FOOD_SHARE,
      updated_at: undefined,
    } as unknown as Organization;
    const data = source({ organizations: [undated, LAND_CONSERVANCY, REVOKED] });
    const records = await data.listSitemapRecords();
    const directory = await data.searchOrganizations({ perPage: DIRECTORY_MAX_PAGE_SIZE });
    expect(records.organizations.map((record) => record.slug).sort()).toEqual(
      directory.items.map((org) => org.slug).sort(),
    );
    expect(records.organizations[0]).toEqual({ slug: FOOD_SHARE.slug, updated_at: null });
  });

  it('reads nothing but the fixtures, so the sitemap needs no database', async () => {
    const empty = await source({
      organizations: [],
      news: [],
      policyPositions: [],
    }).listSitemapRecords();
    expect(empty).toEqual({ organizations: [], stories: [], positions: [] });
  });
});

describe('FixtureDataSource settings and stats', () => {
  it('returns only the requested public keys', async () => {
    const settings = await source().getPublicSettings([
      'match.results_count',
      'match.featured_min_score',
      'match.missing',
      'secret.key',
    ]);
    expect(settings).toEqual({ 'match.results_count': 3, 'match.featured_min_score': 0.3 });
  });

  it('returns null stats when the seed has not written stats.json', async () => {
    const stats = await source().getStats();
    expect(stats).toEqual({
      organizationsCount: null,
      citiesCount: null,
      revenueSum: null,
      revenueCount: null,
      asOf: null,
      sources: {
        organizationsCount: null,
        citiesCount: null,
        revenueSum: null,
        revenueCount: null,
      },
      extra: [],
    });
  });

  it('reads stats rows written by statsForSettings and keeps their source lines', async () => {
    const data = source({
      stats: [
        { key: 'stats.organizations_count', value: 4512, source: 'Source: A, October 2026' },
        { key: 'stats.cities_count', value: 10, source: 'Source: B, October 2026' },
        { key: 'stats.as_of', value: 'October 2026', source: 'Source: A, October 2026' },
        {
          key: 'stats.extra',
          value: [{ label: 'Verified members', value: 2, source: 'Source: C, October 2026' }],
        },
      ],
    });
    const stats = await data.getStats();
    expect(stats.organizationsCount).toBe(4512);
    expect(stats.citiesCount).toBe(10);
    expect(stats.revenueSum).toBeNull();
    expect(stats.asOf).toBe('October 2026');
    expect(stats.sources.organizationsCount).toBe('Source: A, October 2026');
    expect(stats.sources.revenueSum).toBeNull();
    expect(stats.extra).toEqual([
      { label: 'Verified members', value: '2', source: 'Source: C, October 2026' },
    ]);
  });

  it('accepts a key to value map for stats as well', () => {
    expect(statsEntriesOf({ 'stats.cities_count': 10, 'match.results_count': 3 })).toEqual({
      'stats.cities_count': 10,
    });
    expect(statsEntriesOf({ rows: [{ key: 'stats.cities_count', value: 10 }] })).toEqual({
      'stats.cities_count': 10,
    });
    expect(statsEntriesOf(undefined)).toEqual({});
  });
});

describe('FixtureDataSource files', () => {
  let dir: string;

  beforeAll(async () => {
    dir = await mkdtemp(path.join(os.tmpdir(), 'vcn-fixtures-'));
    await writeFile(
      path.join(dir, 'organizations.json'),
      JSON.stringify([FOOD_SHARE, { bad: true }]),
    );
    await writeFile(
      path.join(dir, 'news.json'),
      JSON.stringify({ _comment: 'x', items: NEWS.slice(0, 2) }),
    );
    await writeFile(path.join(dir, 'policy-positions.json'), JSON.stringify({ items: POSITIONS }));
    await writeFile(path.join(dir, 'sign-ons.json'), JSON.stringify({ items: SIGN_ONS }));
    await writeFile(
      path.join(dir, 'settings.json'),
      JSON.stringify({ _comment: 'x', values: { 'match.results_count': 3 } }),
    );
    await writeFile(
      path.join(dir, 'stats.json'),
      JSON.stringify([{ key: 'stats.organizations_count', value: 1, source: 'Source: test' }]),
    );
  });

  afterAll(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  it('reads every fixture file from the fixtures directory and skips malformed rows', async () => {
    const log = { warn: vi.fn() };
    const data = new FixtureDataSource({ fixturesDir: dir, now: () => NOW, log });
    const search = await data.searchOrganizations({});
    expect(search.items.map((item) => item.name)).toEqual(['Food Share of Ventura County']);
    expect((await data.listNews({})).total).toBe(2);
    expect((await data.listPolicyPositions()).map((p) => p.slug)).toEqual([
      'fund-the-organizations-already-doing-the-work',
      'an-adopted-position',
    ]);
    expect(await data.getPublicSettings(['match.results_count'])).toEqual({
      'match.results_count': 3,
    });
    expect((await data.getStats()).organizationsCount).toBe(1);
    expect(log.warn).not.toHaveBeenCalled();
  });

  it('warns once and returns empty results when organizations.json is missing', async () => {
    const empty = await mkdtemp(path.join(os.tmpdir(), 'vcn-empty-'));
    try {
      const log = { warn: vi.fn() };
      const data = new FixtureDataSource({ fixturesDir: empty, now: () => NOW, log });
      expect(await data.searchOrganizations({ q: 'food' })).toEqual({
        items: [],
        total: 0,
        page: 1,
        perPage: DIRECTORY_PAGE_SIZE,
      });
      expect(await data.getMatchCandidates()).toEqual([]);
      expect(await data.getOrganizationBySlug('x')).toBeNull();
      const warnings = log.warn.mock.calls.map((call) => String(call[0]));
      expect(warnings.filter((w) => w === ORGANIZATIONS_MISSING_WARNING)).toHaveLength(1);
    } finally {
      await rm(empty, { recursive: true, force: true });
    }
  });
});

describe('the committed fixtures in data/fixtures', () => {
  const root = process.cwd();
  const owned = ['news.json', 'policy-positions.json', 'settings.json', 'sign-ons.json'];
  const foundingPartnerSlugs = [
    'new-west-symphony-association-thousand-oaks',
    'startup-ventura-ventura',
  ];

  it('are valid JSON with no em dash', async () => {
    const emDash = String.fromCharCode(0x2014);
    for (const name of owned) {
      const text = await readFile(path.join(root, 'data', 'fixtures', name), 'utf8');
      expect(text, name).not.toContain(emDash);
      expect(() => JSON.parse(text), name).not.toThrow();
    }
  });

  it('news.json holds a coalition announcement, a member story and an external item in October 2026', async () => {
    const parsed = JSON.parse(
      await readFile(path.join(root, 'data', 'fixtures', 'news.json'), 'utf8'),
    ) as { items: NewsFixtureRow[] };
    expect(parsed.items).toHaveLength(3);
    const coalition = parsed.items.find((item) => item.source === 'coalition');
    expect(coalition?.featured).toBe(true);
    expect(coalition?.org_slug).toBeNull();
    const member = parsed.items.find((item) => item.source === 'member');
    expect(member?.external).toBe(false);
    expect(member?.body).toBeTruthy();
    const external = parsed.items.find((item) => item.source === 'rss');
    expect(external?.external).toBe(true);
    expect(external?.url).toMatch(/^https:\/\//);
    // The coalition story says what the import does, not more: subsections other than 03, 04
    // and 06 and county-line rows are left out, so it never says every nonprofit has a profile.
    expect(`${coalition?.headline}\n${coalition?.body}`).not.toMatch(/\bevery nonprofit\b/i);
    expect(coalition?.body).toMatch(/charities, civic leagues and business leagues/);
    for (const item of parsed.items) {
      expect(item.published_at, item.headline).toMatch(/^2026-10-/);
      expect(item.status).toBe('published');
      expect(item.headline).not.toMatch(/!/);
      expect(item.excerpt?.length ?? 0).toBeLessThanOrEqual(240);
      // Every story is clearly a sample, in its headline and its excerpt.
      expect(item.headline, item.headline).toMatch(/^Sample /);
      expect(item.excerpt, item.headline).toMatch(/sample for preview mode/);
      if (item.body) {
        expect(item.excerpt, item.headline).toBe(excerptFromMarkdown(item.body));
        expect(item.slug, item.headline).toBe(
          newsSlug(item.headline, new Date(item.published_at ?? '')),
        );
      }
      if (item.org_slug) {
        expect(foundingPartnerSlugs).toContain(item.org_slug);
        // A story under a real organization's name says it is a sample, in the headline and in
        // the excerpt, so it never reads as an event that happened (CLAUDE.md: never invent one).
        expect(`${item.excerpt}\n${item.body ?? ''}`, item.headline).toMatch(/stands in/);
      }
    }
  });

  it('policy-positions.json matches the first position in supabase/seed.sql, draft included', async () => {
    const seed = await readFile(path.join(root, 'supabase', 'seed.sql'), 'utf8');
    const parsed = JSON.parse(
      await readFile(path.join(root, 'data', 'fixtures', 'policy-positions.json'), 'utf8'),
    ) as { _comment: string; items: Record<string, string | null>[] };
    expect(parsed.items).toHaveLength(1);
    const position = parsed.items[0];
    expect(position.status).toBe('draft');
    expect(parsed._comment).toMatch(/includeDrafts/);
    for (const field of ['slug', 'title', 'summary', 'position_md', 'ask_md'] as const) {
      expect(seed, field).toContain(position[field] as string);
    }
    for (const line of (position.evidence_md as string).split('\n\n')) {
      expect(seed).toContain(line);
      expect(line).toMatch(/PLACEHOLDER/);
    }
  });

  it('settings.json carries the seed values for the match.* and featured.* keys', async () => {
    const parsed = JSON.parse(
      await readFile(path.join(root, 'data', 'fixtures', 'settings.json'), 'utf8'),
    ) as { values: Record<string, unknown> };
    expect(parsed.values).toEqual({
      'match.results_count': 3,
      'match.featured_max_slots': 2,
      'match.featured_min_score': 0.3,
      'match.city_penalty': 0.5,
      'featured.cap_per_cause': null,
    });
  });

  it('sign-ons.json holds no sign-ons, since no organization has signed anything', async () => {
    const parsed = JSON.parse(
      await readFile(path.join(root, 'data', 'fixtures', 'sign-ons.json'), 'utf8'),
    ) as { _comment: string; items: SignOnFixtureRow[] };
    expect(parsed.items).toEqual([]);
    expect(parsed._comment).toMatch(/draft/);
  });

  it('render through the fixture backend from the repository root', async () => {
    const log = { warn: vi.fn() };
    const data = new FixtureDataSource({ now: () => NOW, log });
    const feed = await data.listNews({});
    expect(feed.total).toBe(3);
    expect(feed.items[0].organization?.slug).toBe('new-west-symphony-association-thousand-oaks');
    expect(feed.items.at(-1)?.source).toBe('coalition');
    const story = await data.getNewsBySlug(
      'sample-member-story-how-a-post-from-the-dashboard-appears-in-2026-10-13',
    );
    expect(story?.organization?.name).toBe('Startup Ventura');
    expect(
      await data.getNewsBySlug('sample-story-imported-from-a-member-s-rss-feed-2026-10-16'),
    ).toBeNull();
    // The first position is a draft: the public reads hide it, a preview page reads it as a draft.
    expect(await data.listPolicyPositions()).toEqual([]);
    expect(
      await data.getPolicyPosition('fund-the-organizations-already-doing-the-work'),
    ).toBeNull();
    const draft = await data.getPolicyPosition('fund-the-organizations-already-doing-the-work', {
      includeDrafts: true,
    });
    expect(draft?.status).toBe('draft');
    expect(draft?.signOnCount).toBe(0);
    expect(draft?.signedOrganizations).toEqual([]);
    expect(draft?.evidence_md).toMatch(/PLACEHOLDER/);
    expect(await data.getPublicSettings(['match.results_count'])).toEqual({
      'match.results_count': 3,
    });
    // The sitemap lists the two sample stories with a page, no position (the first is a draft)
    // and every profile the Directory lists.
    const records = await data.listSitemapRecords();
    expect(records.stories.map((record) => record.slug).sort()).toEqual([
      'sample-coalition-announcement-the-directory-and-donor-match-2026-10-06',
      'sample-member-story-how-a-post-from-the-dashboard-appears-in-2026-10-13',
    ]);
    expect(records.positions).toEqual([]);
    expect(records.organizations).toHaveLength((await data.searchOrganizations({})).total);
    expect(new Set(records.organizations.map((record) => record.slug)).size).toBe(
      records.organizations.length,
    );
  });
});

describe('file tracing', () => {
  it('keeps the quiz results cache out of traced bundles and leaves data/fixtures in', async () => {
    const source = await readFile(path.join(process.cwd(), 'src/lib/data/fixtures.ts'), 'utf8');
    expect(source).toMatch(
      /path\.join\(\/\*turbopackIgnore: true\*\/ process\.cwd\(\), QUIZ_RESULTS_CACHE_DIR\)/,
    );
    // A Vercel preview deployment reads data/fixtures, so the bundler must still see it.
    expect(source).toMatch(/path\.join\(process\.cwd\(\), FIXTURES_DIR\)/);
  });
});

import { readFile } from 'node:fs/promises';
import path from 'node:path';

import { describe, expect, it, vi } from 'vitest';

import type { AdminSupabaseClient } from '@/lib/supabase/admin';
import type { ServerSupabaseClient } from '@/lib/supabase/server';
import type { Database } from '@/lib/supabase/types';

import { SupabaseDataSource } from './supabase';
import { makeNewsItem, makeOrganization, makePolicyPosition, UUIDS } from './test-helpers';
import { DIRECTORY_MAX_PAGE_SIZE, DIRECTORY_PAGE_SIZE, NEWS_PAGE_SIZE } from './types';

vi.mock('server-only', () => ({}));
vi.mock('@/lib/supabase/server', () => ({ createClient: vi.fn() }));
vi.mock('@/lib/supabase/admin', () => ({ createAdminClient: vi.fn() }));

const NOW = new Date('2026-10-27T12:00:00Z');

interface Call {
  table?: string;
  method: string;
  args: unknown[];
}

/**
 * A minimal client that records every from/rpc call and every chained method, and resolves to
 * the canned response for the table or the function. A response shaped { data, error } is
 * returned as is, so a test can inject an error.
 */
function fakeClient(responses: Record<string, unknown> = {}) {
  const calls: Call[] = [];
  const rpcNames: string[] = [];
  const tableNames: string[] = [];

  const resultFor = (key: string) => {
    const response = responses[key];
    if (response && typeof response === 'object' && 'error' in response) return response;
    return {
      data: response ?? null,
      error: null,
      count: Array.isArray(response) ? response.length : null,
    };
  };

  const builder = (table: string): unknown => {
    const proxy: unknown = new Proxy(
      {},
      {
        get(_target, prop) {
          if (prop === 'then') {
            return (resolve: (value: unknown) => unknown, reject?: (error: unknown) => unknown) =>
              Promise.resolve(resultFor(table)).then(resolve, reject);
          }
          return (...args: unknown[]) => {
            calls.push({ table, method: String(prop), args });
            return proxy;
          };
        },
      },
    );
    return proxy;
  };

  const client = {
    from(table: string) {
      tableNames.push(table);
      calls.push({ table, method: 'from', args: [table] });
      return builder(table);
    },
    rpc(name: string, args?: unknown) {
      rpcNames.push(name);
      calls.push({ method: 'rpc', args: [name, args] });
      return Promise.resolve(resultFor(`rpc:${name}`));
    },
  };

  return {
    calls,
    rpcNames,
    tableNames,
    client: client as unknown as ServerSupabaseClient & AdminSupabaseClient,
    chained: (table: string) =>
      calls.filter((call) => call.table === table && call.method !== 'from'),
    rpcCall: (name: string) => calls.find((call) => call.method === 'rpc' && call.args[0] === name),
  };
}

function dataSource(
  responses: Record<string, unknown> = {},
  adminResponses: Record<string, unknown> = {},
) {
  const pub = fakeClient(responses);
  const admin = fakeClient(adminResponses);
  const source = new SupabaseDataSource({
    getClient: async () => pub.client,
    getAdminClient: () => admin.client,
    now: () => NOW,
  });
  return { source, pub, admin };
}

const ORG = makeOrganization({
  ein: '123456789',
  slug: 'food-share-of-ventura-county-oxnard',
  name: 'Food Share of Ventura County',
  city_normalized: 'Oxnard',
});

const SEARCH_ROW = {
  id: ORG.id,
  slug: ORG.slug,
  name: ORG.name,
  city_normalized: 'Oxnard',
  revenue_band: '$5M to $10M',
  cause_areas: ['basic_needs'],
  mission: null,
  verified: false,
  featured: false,
  total_count: 57,
};

describe('SupabaseDataSource organizations', () => {
  it('searches through search_organizations with the normalized parameters', async () => {
    const { source, pub } = dataSource({ 'rpc:search_organizations': [SEARCH_ROW] });
    const result = await source.searchOrganizations({
      q: ' food ',
      causes: ['Environment', 'youth'],
      city: 'Ojai',
      verifiedOnly: true,
      size: '5m-10m',
      page: 2,
    });
    expect(pub.rpcCall('search_organizations')?.args[1]).toEqual({
      q: 'food',
      causes: ['environment', 'youth'],
      city: 'Ojai',
      verified_only: true,
      size: '$5M to $10M',
      page: 2,
      per_page: DIRECTORY_PAGE_SIZE,
    });
    expect(result.total).toBe(57);
    expect(result.page).toBe(2);
    expect(result.items).toEqual([
      {
        id: ORG.id,
        slug: ORG.slug,
        name: ORG.name,
        city_normalized: 'Oxnard',
        revenue_band: '$5M to $10M',
        cause_areas: ['basic_needs'],
        mission: null,
        verified: false,
        featured: false,
      },
    ]);
  });

  it('leaves empty filters out of the call, caps per page and reports zero for no rows', async () => {
    const { source, pub } = dataSource({ 'rpc:search_organizations': [] });
    const result = await source.searchOrganizations({ perPage: 1000 });
    expect(pub.rpcCall('search_organizations')?.args[1]).toEqual({
      q: '',
      causes: undefined,
      city: undefined,
      verified_only: false,
      size: undefined,
      page: 1,
      per_page: DIRECTORY_MAX_PAGE_SIZE,
    });
    expect(result).toEqual({ items: [], total: 0, page: 1, perPage: DIRECTORY_MAX_PAGE_SIZE });
  });

  it('reads a profile through organization_by_slug and hides a row that is no longer active', async () => {
    const { source, pub } = dataSource({ 'rpc:organization_by_slug': [ORG] });
    expect(await source.getOrganizationBySlug(' food-share-of-ventura-county-oxnard ')).toEqual(
      ORG,
    );
    expect(pub.rpcCall('organization_by_slug')?.args[1]).toEqual({
      slug: 'food-share-of-ventura-county-oxnard',
    });

    // A member reading their own revoked organization gets the row from RLS; the page still hides
    // it (SPEC 12), the same as the public policy does for everyone else.
    const revoked = dataSource({
      'rpc:organization_by_slug': [{ ...ORG, irs_status: 'revoked', verified: true }],
    });
    expect(await revoked.source.getOrganizationBySlug(ORG.slug)).toBeNull();
    const unknown = dataSource({
      'rpc:organization_by_slug': [{ ...ORG, irs_status: 'unknown', founding_partner: true }],
    });
    expect(await unknown.source.getOrganizationBySlug(ORG.slug)).toBeNull();
    expect(await source.getOrganizationBySlug('   ')).toBeNull();
  });

  it('reads organizations by id for a results page, in the order asked, active only', async () => {
    const second = { ...ORG, id: UUIDS.b, slug: 'second', name: 'Second' };
    const { source, pub } = dataSource({ organizations: [second, ORG] });
    const rows = await source.getOrganizationsByIds([
      ORG.id,
      'not-an-id',
      UUIDS.b,
      ORG.id,
      UUIDS.c,
    ]);
    expect(rows.map((row) => row.slug)).toEqual([ORG.slug, 'second']);
    expect(rows[0]).toEqual({
      id: ORG.id,
      slug: ORG.slug,
      name: ORG.name,
      city_normalized: 'Oxnard',
      revenue_band: null,
      cause_areas: [],
      mission: null,
      verified: false,
      featured: false,
      match_vector: null,
      countywide: false,
      cities_served: [],
      founding_partner: false,
      donor_match_eligible: true,
      irs_status: 'active',
    });
    expect(pub.chained('organizations').map((c) => [c.method, ...c.args])).toEqual([
      [
        'select',
        'id, slug, name, city_normalized, revenue_band, cause_areas, mission, verified, featured, match_vector, countywide, cities_served, founding_partner, donor_match_eligible, irs_status',
      ],
      ['in', 'id', [ORG.id, UUIDS.b, UUIDS.c]],
      ['eq', 'irs_status', 'active'],
    ]);
    const { source: noCall, pub: none } = dataSource();
    expect(await noCall.getOrganizationsByIds(['nope', ''])).toEqual([]);
    expect(none.calls).toEqual([]);
  });

  it('reads an organization by EIN from the organizations table', async () => {
    const { source, pub } = dataSource({ organizations: ORG });
    expect(await source.getOrganizationByEin('12-3456789')).toEqual(ORG);
    expect(pub.chained('organizations').map((c) => [c.method, ...c.args])).toEqual([
      ['select', '*'],
      ['eq', 'ein', '123456789'],
      ['maybeSingle'],
    ]);
    const { source: noCall, pub: none } = dataSource();
    expect(await noCall.getOrganizationByEin('1234')).toBeNull();
    expect(none.calls).toEqual([]);
  });

  it('finds organizations by name with ilike, verified first, and by EIN with eq', async () => {
    const { source, pub } = dataSource({ organizations: [{ ...ORG, claimed_by: UUIDS.a }] });
    const picks = await source.findOrganizationsByNameOrEin('Food, Share (Ventura)', 5);
    expect(picks).toEqual([
      {
        id: ORG.id,
        slug: ORG.slug,
        name: ORG.name,
        ein: '123456789',
        city_normalized: 'Oxnard',
        verified: false,
        claimed: true,
      },
    ]);
    expect(pub.chained('organizations').map((c) => [c.method, ...c.args])).toEqual([
      ['select', 'id, slug, name, ein, city_normalized, verified, claimed_by'],
      ['eq', 'irs_status', 'active'],
      ['ilike', 'name', '%Food Share Ventura%'],
      ['order', 'verified', { ascending: false }],
      ['order', 'name', { ascending: true }],
      ['limit', 5],
    ]);

    const byEin = dataSource({ organizations: [ORG] });
    await byEin.source.findOrganizationsByNameOrEin('12-3456789');
    expect(byEin.pub.chained('organizations').map((c) => c.method)).toContain('eq');
    expect(byEin.pub.chained('organizations').find((c) => c.method === 'ilike')).toBeUndefined();
    expect(byEin.pub.chained('organizations').find((c) => c.args[0] === 'ein')?.args[1]).toBe(
      '123456789',
    );
    expect(await byEin.source.findOrganizationsByNameOrEin('x')).toEqual([]);
  });
});

describe('SupabaseDataSource Donor Match', () => {
  it('reads candidates through match_candidates on the service role client only', async () => {
    const { source, pub, admin } = dataSource(
      {},
      {
        'rpc:match_candidates': [
          {
            id: ORG.id,
            slug: ORG.slug,
            name: ORG.name,
            city_normalized: 'Oxnard',
            cities_served: ['Oxnard'],
            countywide: false,
            featured: true,
            founding_partner: false,
            donor_match_eligible: true,
            irs_status: 'active',
            match_vector: { 'cause.basic_needs': 1, 'cause.bogus': 1, 'cause.health': 5 },
            featured_active: true,
          },
        ],
      },
    );
    const candidates = await source.getMatchCandidates();
    expect(admin.rpcCall('match_candidates')).toBeDefined();
    expect(pub.calls).toEqual([]);
    expect(candidates).toHaveLength(1);
    expect(candidates[0].featured_active).toBe(true);
    expect(candidates[0].cities_served).toEqual(['Oxnard']);
    expect(candidates[0].vector['cause.basic_needs']).toBe(1);
    expect(candidates[0].vector['cause.health']).toBe(1);
    expect(candidates[0].vector['cause.animals']).toBe(0);
    expect('cause.bogus' in candidates[0].vector).toBe(false);
  });

  it('writes and reads quiz results through the service role client', async () => {
    const { source, pub, admin } = dataSource({}, { quiz_results: { id: UUIDS.b } });
    const input = {
      answers: { q1: 'my_city' },
      donorVector: { 'cause.youth': 1 },
      resultOrgIds: [UUIDS.c],
      featuredOrgIds: [],
      email: 'donor@example.org',
      questionBankVersion: 1,
    };
    expect(await source.saveQuizResult(input)).toEqual({ id: UUIDS.b });
    expect(admin.chained('quiz_results').map((c) => [c.method, ...c.args])).toEqual([
      [
        'insert',
        {
          answers: { q1: 'my_city' },
          question_bank_version: 1,
          donor_vector: { 'cause.youth': 1 },
          result_org_ids: [UUIDS.c],
          featured_org_ids: [],
          email: 'donor@example.org',
        },
      ],
      ['select', 'id'],
      ['single'],
    ]);
    expect(pub.calls).toEqual([]);

    const read = dataSource({}, { quiz_results: { id: UUIDS.b, answers: {} } });
    expect(await read.source.getQuizResult(UUIDS.b)).toEqual({ id: UUIDS.b, answers: {} });
    expect(read.admin.chained('quiz_results').map((c) => [c.method, ...c.args])).toEqual([
      ['select', '*'],
      ['eq', 'id', UUIDS.b],
      ['maybeSingle'],
    ]);
    expect(await read.source.getQuizResult('not-a-uuid')).toBeNull();
    expect(read.admin.calls.filter((c) => c.method === 'from')).toHaveLength(1);
  });
});

const STORY = {
  ...makeNewsItem({
    id: UUIDS.a,
    headline: 'A member story',
    slug: 'a-member-story-2026-10-13',
    org_id: ORG.id,
    published_at: '2026-10-13T17:00:00Z',
  }),
  organizations: { name: ORG.name, slug: ORG.slug, city_normalized: 'Oxnard' },
};

describe('SupabaseDataSource news', () => {
  it('lists published, past-dated stories newest first, ties broken, with the organization joined', async () => {
    const { source, pub } = dataSource({ news_items: [STORY] });
    const result = await source.listNews({});
    expect(pub.chained('news_items').map((c) => [c.method, ...c.args])).toEqual([
      ['select', '*, organizations(name, slug, city_normalized)', { count: 'exact' }],
      ['eq', 'status', 'published'],
      ['not', 'published_at', 'is', null],
      ['lte', 'published_at', NOW.toISOString()],
      ['order', 'published_at', { ascending: false }],
      ['order', 'created_at', { ascending: false }],
      ['order', 'id', { ascending: true }],
      ['range', 0, NEWS_PAGE_SIZE - 1],
    ]);
    expect(result.total).toBe(1);
    expect(result.items[0].organization).toEqual({
      name: ORG.name,
      slug: ORG.slug,
      city_normalized: 'Oxnard',
    });
    expect('organizations' in result.items[0]).toBe(false);
  });

  it('returns an empty page, not an error, when ?page= is past the end', async () => {
    const pastEnd = {
      data: null,
      error: { message: 'Requested range not satisfiable', code: 'PGRST103' },
      status: 416,
    };
    const { source } = dataSource({ news_items: pastEnd });
    expect(await source.listNews({ page: 2 })).toEqual({
      items: [],
      total: 0,
      page: 2,
      perPage: NEWS_PAGE_SIZE,
    });
    const byStatus = dataSource({ news_items: { ...pastEnd, error: { message: '416' } } });
    expect((await byStatus.source.listNews({ page: 3 })).items).toEqual([]);
    const failure = dataSource({
      news_items: { data: null, error: { message: 'boom', code: 'XX000' }, status: 500 },
    });
    await expect(failure.source.listNews({})).rejects.toThrow('news_items list: boom');
  });

  it('applies the category, coalition and city filters and pages', async () => {
    const { source, pub } = dataSource({ news_items: [] });
    await source.listNews({
      category: 'Coalition',
      coalitionOnly: true,
      city: 'Ojai',
      page: 3,
      perPage: 10,
    });
    const methods = pub.chained('news_items').map((c) => [c.method, ...c.args]);
    expect(methods).toContainEqual(['eq', 'category', 'Coalition']);
    expect(methods).toContainEqual(['eq', 'source', 'coalition']);
    expect(methods).toContainEqual(['eq', 'organizations.city_normalized', 'Ojai']);
    expect(methods).toContainEqual(['filter', 'organizations', 'not.is', null]);
    expect(methods).toContainEqual(['range', 20, 29]);
  });

  it('reads a story by slug for member and coalition items only', async () => {
    const { source, pub } = dataSource({ news_items: STORY });
    const story = await source.getNewsBySlug('a-member-story-2026-10-13');
    expect(story?.id).toBe(UUIDS.a);
    expect(pub.chained('news_items').map((c) => [c.method, ...c.args])).toEqual([
      ['select', '*, organizations(name, slug, city_normalized)'],
      ['eq', 'slug', 'a-member-story-2026-10-13'],
      ['eq', 'status', 'published'],
      ['eq', 'external', false],
      ['in', 'source', ['member', 'coalition']],
      ['maybeSingle'],
    ]);

    const external = dataSource({
      news_items: { ...STORY, external: true, source: 'rss', url: 'https://example.org/x' },
    });
    expect(await external.source.getNewsBySlug('a-member-story-2026-10-13')).toBeNull();
    const future = dataSource({ news_items: { ...STORY, published_at: '2026-12-01T00:00:00Z' } });
    expect(await future.source.getNewsBySlug('a-member-story-2026-10-13')).toBeNull();
    const missing = dataSource({ news_items: null });
    expect(await missing.source.getNewsBySlug('a-member-story-2026-10-13')).toBeNull();
  });

  it("lists the latest stories and one organization's stories", async () => {
    const { source, pub } = dataSource({ news_items: [STORY] });
    expect(await source.listLatestNews(3)).toHaveLength(1);
    expect(pub.chained('news_items')).toContainEqual({
      table: 'news_items',
      method: 'range',
      args: [0, 2],
    });

    const forOrg = dataSource({ news_items: [STORY] });
    expect(await forOrg.source.listNewsForOrganization(ORG.id, 4)).toHaveLength(1);
    const methods = forOrg.pub.chained('news_items').map((c) => [c.method, ...c.args]);
    expect(methods).toContainEqual(['eq', 'org_id', ORG.id]);
    expect(methods.filter((m) => m[0] === 'order')).toEqual([
      ['order', 'published_at', { ascending: false }],
      ['order', 'created_at', { ascending: false }],
      ['order', 'id', { ascending: true }],
    ]);
    expect(methods).toContainEqual(['limit', 4]);
    expect(await forOrg.source.listNewsForOrganization('nope', 4)).toEqual([]);
  });
});

const POSITION = makePolicyPosition({
  id: UUIDS.d,
  slug: 'fund-the-organizations-already-doing-the-work',
  title: 'Fund the organizations already doing the work',
});

describe('SupabaseDataSource policy positions', () => {
  it('lists published and adopted positions newest first, counting sign-ons in one query', async () => {
    const other = { ...POSITION, id: UUIDS.e, slug: 'another-position' };
    const { source, pub } = dataSource({
      policy_positions: [POSITION, other],
      sign_ons: [{ position_id: UUIDS.d }, { position_id: UUIDS.d }, { position_id: UUIDS.e }],
    });
    const positions = await source.listPolicyPositions();
    expect(positions).toEqual([
      { ...POSITION, signOnCount: 2 },
      { ...other, signOnCount: 1 },
    ]);
    expect(pub.chained('policy_positions').map((c) => [c.method, ...c.args])).toEqual([
      ['select', '*'],
      ['in', 'status', ['published', 'adopted']],
      ['order', 'created_at', { ascending: false }],
    ]);
    expect(pub.chained('sign_ons').map((c) => [c.method, ...c.args])).toEqual([
      ['select', 'position_id'],
      ['in', 'position_id', [UUIDS.d, UUIDS.e]],
    ]);
    expect(pub.calls.filter((c) => c.method === 'rpc')).toEqual([]);

    const none = dataSource({ policy_positions: [] });
    expect(await none.source.listPolicyPositions()).toEqual([]);
    expect(none.pub.tableNames).toEqual(['policy_positions']);
  });

  it('includes drafts only when asked, leaving row level security to decide who sees them', async () => {
    const { source, pub } = dataSource({ policy_positions: [], sign_ons: [] });
    await source.listPolicyPositions({ includeDrafts: true });
    expect(pub.chained('policy_positions')).toContainEqual({
      table: 'policy_positions',
      method: 'in',
      args: ['status', ['draft', 'published', 'adopted']],
    });
    const one = dataSource({ policy_positions: { ...POSITION, status: 'draft' }, sign_ons: [] });
    const draft = await one.source.getPolicyPosition(POSITION.slug, { includeDrafts: true });
    expect(draft?.status).toBe('draft');
    expect(one.pub.chained('policy_positions')).toContainEqual({
      table: 'policy_positions',
      method: 'in',
      args: ['status', ['draft', 'published', 'adopted']],
    });
  });

  it('reads one position with its count and the signed organizations that RLS shows', async () => {
    const { source, pub } = dataSource({
      policy_positions: POSITION,
      sign_ons: [
        {
          signed_at: '2026-10-15T17:00:00Z',
          organizations: { name: ORG.name, slug: ORG.slug, city_normalized: 'Oxnard' },
        },
        { signed_at: '2026-10-15T18:00:00Z', organizations: null },
        {
          signed_at: '2026-10-15T19:00:00Z',
          organizations: [{ name: 'Array Shape', slug: 'array-shape', city_normalized: null }],
        },
      ],
    });
    const position = await source.getPolicyPosition(POSITION.slug);
    // Three rows, one whose organization RLS hid: the count is the rows, the list the visible ones.
    expect(position?.signOnCount).toBe(3);
    expect(position?.signedOrganizations).toEqual([
      { name: ORG.name, city: 'Oxnard', slug: ORG.slug },
      { name: 'Array Shape', city: null, slug: 'array-shape' },
    ]);
    expect(pub.chained('policy_positions').map((c) => [c.method, ...c.args])).toEqual([
      ['select', '*'],
      ['eq', 'slug', POSITION.slug],
      ['in', 'status', ['published', 'adopted']],
      ['maybeSingle'],
    ]);
    expect(pub.chained('sign_ons').map((c) => [c.method, ...c.args])).toEqual([
      ['select', 'signed_at, organizations(name, slug, city_normalized)'],
      ['eq', 'position_id', UUIDS.d],
      ['order', 'signed_at', { ascending: true }],
    ]);
    expect(pub.calls.filter((c) => c.method === 'rpc')).toEqual([]);
    const missing = dataSource({ policy_positions: null });
    expect(await missing.source.getPolicyPosition('nope')).toBeNull();
  });

  it('counts sign-ons only for a well-formed id', async () => {
    const { source, pub } = dataSource({ 'rpc:sign_on_count': 4 });
    expect(await source.getSignOnCount(UUIDS.d)).toBe(4);
    expect(await source.getSignOnCount('nope')).toBe(0);
    expect(pub.calls.filter((c) => c.method === 'rpc')).toHaveLength(1);
  });
});

describe('SupabaseDataSource settings and stats', () => {
  it('reads public settings through settings_get', async () => {
    const { source, pub } = dataSource({
      'rpc:settings_get': [
        { key: 'match.results_count', value: 3 },
        { key: 'featured.cap_per_cause', value: null },
      ],
    });
    expect(
      await source.getPublicSettings(['match.results_count', 'featured.cap_per_cause']),
    ).toEqual({
      'match.results_count': 3,
      'featured.cap_per_cause': null,
    });
    expect(pub.rpcCall('settings_get')?.args[1]).toEqual({
      keys: ['match.results_count', 'featured.cap_per_cause'],
    });
    expect(await source.getPublicSettings([])).toEqual({});
  });

  it('shapes the stats keys for the home page', async () => {
    const { source, pub } = dataSource({
      'rpc:settings_get': [
        {
          key: 'stats.organizations_count',
          value: { value: 4512, source: 'Source: IRS, October 2026' },
        },
        { key: 'stats.cities_count', value: 10 },
        { key: 'stats.as_of', value: 'October 2026' },
        {
          key: 'stats.extra',
          value: [{ label: 'Verified members', value: 42, source: 'Source: records' }],
        },
      ],
    });
    const stats = await source.getStats();
    expect(pub.rpcCall('settings_get')?.args[1]).toEqual({
      keys: [
        'stats.organizations_count',
        'stats.cities_count',
        'stats.revenue_sum',
        'stats.revenue_count',
        'stats.as_of',
        'stats.extra',
      ],
    });
    expect(stats.extra).toEqual([
      { label: 'Verified members', value: '42', source: 'Source: records' },
    ]);
    expect(stats.organizationsCount).toBe(4512);
    expect(stats.sources.organizationsCount).toBe('Source: IRS, October 2026');
    expect(stats.citiesCount).toBe(10);
    expect(stats.sources.citiesCount).toBe(
      'Source: incorporated cities of Ventura County, October 2026',
    );
    expect(stats.revenueSum).toBeNull();
    expect(stats.sources.revenueSum).toBeNull();
  });
});

describe('SupabaseDataSource errors', () => {
  it('throws with the query name when Supabase reports an error', async () => {
    const { source } = dataSource({
      'rpc:search_organizations': { data: null, error: { message: 'boom' } },
    });
    await expect(source.searchOrganizations({})).rejects.toThrow('search_organizations: boom');
  });

  it('throws a clear error when the client is not configured', async () => {
    const source = new SupabaseDataSource({
      getClient: async () => null,
      getAdminClient: () => null,
    });
    await expect(source.searchOrganizations({})).rejects.toThrow('Supabase is not configured');
    await expect(source.getMatchCandidates()).rejects.toThrow('service role is not configured');
  });
});

describe('the names the backend calls exist in the migrations', () => {
  it('drives every method and finds each rpc and table it used in the migration SQL', async () => {
    const { source, pub, admin } = dataSource(
      {
        'rpc:search_organizations': [],
        'rpc:organization_by_slug': [],
        organizations: [],
        news_items: [],
        policy_positions: [POSITION],
        sign_ons: [],
        'rpc:sign_on_count': 0,
        'rpc:settings_get': [],
      },
      { 'rpc:match_candidates': [], quiz_results: { id: UUIDS.b } },
    );
    await source.searchOrganizations({});
    await source.getOrganizationBySlug('x');
    await source.getOrganizationByEin('123456789');
    await source.findOrganizationsByNameOrEin('food');
    await source.getOrganizationsByIds([UUIDS.a]);
    await source.getMatchCandidates();
    await source.saveQuizResult({
      answers: {},
      donorVector: {},
      resultOrgIds: [],
      featuredOrgIds: [],
      questionBankVersion: 1,
    });
    await source.getQuizResult(UUIDS.b);
    await source.listNews({});
    await source.getNewsBySlug('x');
    await source.listLatestNews(3);
    await source.listNewsForOrganization(UUIDS.a, 3);
    await source.listPolicyPositions();
    await source.getPolicyPosition('x');
    await source.getSignOnCount(UUIDS.d);
    await source.getPublicSettings(['match.results_count']);
    await source.getStats();

    const expectedRpc: (keyof Database['public']['Functions'])[] = [
      'search_organizations',
      'organization_by_slug',
      'match_candidates',
      'sign_on_count',
      'settings_get',
    ];
    const expectedTables: (keyof Database['public']['Tables'])[] = [
      'organizations',
      'news_items',
      'policy_positions',
      'sign_ons',
      'quiz_results',
    ];
    const rpcNames = [...new Set([...pub.rpcNames, ...admin.rpcNames])].sort();
    const tableNames = [...new Set([...pub.tableNames, ...admin.tableNames])].sort();
    expect(rpcNames).toEqual([...expectedRpc].sort());
    expect(tableNames).toEqual([...expectedTables].sort());

    const dir = path.join(process.cwd(), 'supabase', 'migrations');
    const functions = await readFile(path.join(dir, '20261027000400_functions.sql'), 'utf8');
    const tables = await readFile(path.join(dir, '20261027000200_tables.sql'), 'utf8');
    for (const name of rpcNames) {
      expect(functions, name).toContain(`create or replace function public.${name}(`);
    }
    for (const name of tableNames) {
      expect(tables, name).toContain(`create table public.${name} (`);
    }
  });
});

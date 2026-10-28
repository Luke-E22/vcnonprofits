import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';

import { describe, expect, it, vi } from 'vitest';

import type { AdminSupabaseClient } from '@/lib/supabase/admin';
import type { ServerSupabaseClient } from '@/lib/supabase/server';
import type { Database } from '@/lib/supabase/types';

import {
  MATCH_CANDIDATES_TTL_MS,
  READ_ALL_PAGE_SIZE,
  readMatchCandidates,
  SupabaseDataSource,
} from './supabase';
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
 * returned as is, so a test can inject an error. A function response is called with the methods
 * chained on that one query, so a test can answer each page of a paged read (pagedById). Methods
 * chained on an rpc are recorded under the table name rpc:<name>.
 */
function fakeClient(responses: Record<string, unknown> = {}) {
  const calls: Call[] = [];
  const rpcNames: string[] = [];
  const tableNames: string[] = [];

  const resultFor = (key: string, chained: Call[]) => {
    const canned = responses[key];
    const response = typeof canned === 'function' ? canned(chained) : canned;
    if (response && typeof response === 'object' && 'error' in response) return response;
    return {
      data: response ?? null,
      error: null,
      count: Array.isArray(response) ? response.length : null,
    };
  };

  const builder = (table: string): unknown => {
    const chained: Call[] = [];
    const proxy: unknown = new Proxy(
      {},
      {
        get(_target, prop) {
          if (prop === 'then') {
            return (resolve: (value: unknown) => unknown, reject?: (error: unknown) => unknown) =>
              Promise.resolve(resultFor(table, chained)).then(resolve, reject);
          }
          return (...args: unknown[]) => {
            const call = { table, method: String(prop), args };
            calls.push(call);
            chained.push(call);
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
      return builder(`rpc:${name}`);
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

/**
 * Answers a paged read the way PostgREST would: rows in id order, after the id given to gt, cut
 * at the limit asked for and at the server's max rows.
 */
function pagedById<Row extends { id: string }>(rows: readonly Row[], maxRows = Infinity) {
  const sorted = [...rows].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  return (chained: Call[]) => {
    const after = chained.find((call) => call.method === 'gt' && call.args[0] === 'id')?.args[1];
    const limit = chained.find((call) => call.method === 'limit')?.args[0];
    const kept = typeof after === 'string' ? sorted.filter((row) => row.id > after) : sorted;
    return kept.slice(0, Math.min(typeof limit === 'number' ? limit : Infinity, maxRows));
  };
}

interface SignOnRow {
  id: string;
  position_id: string;
  signed_at?: string;
  organizations?: unknown;
}

/**
 * Answers the sign_ons reads the way PostgREST would: a head request with count exact gets the
 * number of the position's rows and no rows, and a list read gets one page of them in id order,
 * cut at the limit and at the server's max rows.
 */
function signOnsTable(rows: readonly SignOnRow[], maxRows = Infinity) {
  return (chained: Call[]) => {
    const position = chained.find((call) => call.method === 'eq' && call.args[0] === 'position_id')
      ?.args[1];
    const forPosition = rows.filter((row) => row.position_id === position);
    const select = chained.find((call) => call.method === 'select');
    if ((select?.args[1] as { head?: boolean } | undefined)?.head) {
      return { data: null, error: null, count: forPosition.length };
    }
    return pagedById(forPosition, maxRows)(chained);
  };
}

/** A uuid whose order follows its number. */
function rowId(index: number): string {
  return `00000000-0000-4000-8000-${String(index).padStart(12, '0')}`;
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
  updated_at: '2026-10-20T16:00:00Z',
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
    // A city option goes to cities as every place it covers; city is left out (null).
    expect(pub.rpcCall('search_organizations')?.args[1]).toEqual({
      q: 'food',
      causes: ['environment', 'youth'],
      cities: ['Ojai', 'Ojai Valley'],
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
        updated_at: '2026-10-20T16:00:00Z',
      },
    ]);
  });

  it('sends every place a city option covers in one call, and any other value as one place', async () => {
    const thousandOaks = dataSource({ 'rpc:search_organizations': [] });
    await thousandOaks.source.searchOrganizations({ city: 'Thousand Oaks' });
    const args = thousandOaks.pub.rpcCall('search_organizations')?.args[1] as Record<
      string,
      unknown
    >;
    expect(args.cities).toEqual([
      'Thousand Oaks',
      'Newbury Park (Thousand Oaks)',
      'Westlake Village',
    ]);
    expect('city' in args).toBe(false);
    expect(thousandOaks.pub.rpcNames).toEqual(['search_organizations']);

    const unincorporated = dataSource({ 'rpc:search_organizations': [] });
    await unincorporated.source.searchOrganizations({ city: 'Unincorporated Ventura County' });
    expect(
      (unincorporated.pub.rpcCall('search_organizations')?.args[1] as { cities: string[] }).cities,
    ).toContain('Bell Canyon');

    const place = dataSource({ 'rpc:search_organizations': [] });
    await place.source.searchOrganizations({ city: 'Ojai Valley' });
    expect(
      (place.pub.rpcCall('search_organizations')?.args[1] as { cities: string[] }).cities,
    ).toEqual(['Ojai Valley']);
  });

  it('leaves empty filters out of the call, caps per page and reports zero for no rows', async () => {
    const { source, pub } = dataSource({ 'rpc:search_organizations': [] });
    const result = await source.searchOrganizations({ perPage: 1000 });
    expect(pub.rpcCall('search_organizations')?.args[1]).toEqual({
      q: '',
      causes: undefined,
      cities: undefined,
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

    // A member reading their own organization after an admin hid or merged it gets the row from
    // RLS; the page still hides it, as the public policy does.
    const hidden = dataSource({
      'rpc:organization_by_slug': [{ ...ORG, admin_hidden: true, merged_into: UUIDS.b }],
    });
    expect(await hidden.source.getOrganizationBySlug(ORG.slug)).toBeNull();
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
      updated_at: ORG.updated_at,
      match_vector: null,
      countywide: false,
      cities_served: [],
      founding_partner: false,
      donor_match_eligible: true,
      irs_status: 'active',
      revenue_source: 'irs_bmf',
    });
    expect(pub.chained('organizations').map((c) => [c.method, ...c.args])).toEqual([
      [
        'select',
        'id, slug, name, city_normalized, revenue_band, cause_areas, mission, verified, featured, updated_at, match_vector, countywide, cities_served, founding_partner, donor_match_eligible, irs_status, revenue_source',
      ],
      ['in', 'id', [ORG.id, UUIDS.b, UUIDS.c]],
      ['eq', 'irs_status', 'active'],
      ['eq', 'admin_hidden', false],
    ]);
    const { source: noCall, pub: none } = dataSource();
    expect(await noCall.getOrganizationsByIds(['nope', ''])).toEqual([]);
    expect(none.calls).toEqual([]);
  });

  it('reads an organization by EIN from the organizations table, public rows only', async () => {
    const { source, pub } = dataSource({ organizations: ORG });
    expect(await source.getOrganizationByEin('12-3456789')).toEqual(ORG);
    expect(pub.chained('organizations').map((c) => [c.method, ...c.args])).toEqual([
      ['select', '*'],
      ['eq', 'ein', '123456789'],
      ['eq', 'irs_status', 'active'],
      ['eq', 'admin_hidden', false],
      ['maybeSingle'],
    ]);
    const hidden = dataSource({ organizations: { ...ORG, admin_hidden: true } });
    expect(await hidden.source.getOrganizationByEin('123456789')).toBeNull();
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
      ['eq', 'admin_hidden', false],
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
  const CANDIDATE_ROW = {
    id: ORG.id,
    slug: ORG.slug,
    name: ORG.name,
    city_normalized: 'Oxnard',
    cities_served: [] as string[],
    countywide: false,
    featured: false,
    founding_partner: false,
    donor_match_eligible: true,
    irs_status: 'active',
    match_vector: { 'cause.basic_needs': 1 },
    featured_active: false,
  };

  /** n candidate rows with distinct ids, out of id order. */
  function candidateRows(n: number) {
    return Array.from({ length: n }, (_, i) => {
      const hex = ((i * 7919) % n).toString(16).padStart(12, '0');
      return { ...CANDIDATE_ROW, id: `00000000-0000-4000-8000-${hex}`, slug: `org-${i}` };
    });
  }

  it('reads candidates through match_candidates on the service role client, in id order', async () => {
    const { source, admin } = dataSource(
      { organizations: pagedById([]) },
      {
        'rpc:match_candidates': pagedById([
          {
            ...CANDIDATE_ROW,
            cities_served: ['Oxnard'],
            featured: true,
            match_vector: { 'cause.basic_needs': 1, 'cause.bogus': 1, 'cause.health': 5 },
            featured_active: true,
          },
        ]),
      },
    );
    const candidates = await source.getMatchCandidates();
    expect(admin.rpcCall('match_candidates')).toBeDefined();
    expect(new Set(admin.rpcNames)).toEqual(new Set(['match_candidates']));
    expect(admin.tableNames).toEqual([]);
    expect(
      admin
        .chained('rpc:match_candidates')
        .slice(0, 2)
        .map((call) => [call.method, ...call.args]),
    ).toEqual([
      ['order', 'id', { ascending: true }],
      ['limit', READ_ALL_PAGE_SIZE],
    ]);
    expect(candidates).toHaveLength(1);
    expect(candidates[0].featured_active).toBe(true);
    expect(candidates[0].verified).toBe(false);
    expect(candidates[0].cities_served).toEqual(['Oxnard']);
    expect(candidates[0].vector['cause.basic_needs']).toBe(1);
    expect(candidates[0].vector['cause.health']).toBe(1);
    expect(candidates[0].vector['cause.animals']).toBe(0);
    expect('cause.bogus' in candidates[0].vector).toBe(false);
  });

  it('pages match_candidates by id past max rows, so every candidate is scored', async () => {
    const rows = candidateRows(2 * READ_ALL_PAGE_SIZE + 291);
    const ids = rows.map((row) => row.id).sort();

    // The hosted default: max rows equals the page size. Three requests, the last one short.
    const hosted = dataSource(
      { organizations: pagedById([]) },
      { 'rpc:match_candidates': pagedById(rows, READ_ALL_PAGE_SIZE) },
    );
    const all = await hosted.source.getMatchCandidates();
    expect(all.map((candidate) => candidate.id)).toEqual(ids);
    const afterIds = hosted.admin
      .chained('rpc:match_candidates')
      .filter((call) => call.method === 'gt')
      .map((call) => call.args[1]);
    expect(afterIds).toEqual([ids[READ_ALL_PAGE_SIZE - 1], ids[2 * READ_ALL_PAGE_SIZE - 1]]);

    // Max rows set below the page size: every page is short, and the read goes on to an empty one.
    const lowered = dataSource(
      { organizations: pagedById([]) },
      { 'rpc:match_candidates': pagedById(rows, 400) },
    );
    expect((await lowered.source.getMatchCandidates()).map((candidate) => candidate.id)).toEqual(
      ids,
    );
  });

  it('refuses a paged read that does not move past the last id', async () => {
    // A server that ignores gt would hand back the same page forever.
    const { source } = dataSource(
      { organizations: pagedById([]) },
      { 'rpc:match_candidates': () => candidateRows(READ_ALL_PAGE_SIZE) },
    );
    await expect(source.getMatchCandidates()).rejects.toThrow(
      'match_candidates: a page did not move past the last id it was given',
    );
  });

  it('reads the verified ids beside match_candidates through the request client', async () => {
    const other = { ...CANDIDATE_ROW, id: UUIDS.b, slug: 'other', name: 'Other' };
    const { source, pub, admin } = dataSource(
      { organizations: pagedById([{ id: ORG.id }]) },
      { 'rpc:match_candidates': pagedById([CANDIDATE_ROW, other]) },
    );
    const candidates = await source.getMatchCandidates();
    expect(candidates.map((c) => [c.id, c.verified])).toEqual([
      [ORG.id, true],
      [UUIDS.b, false],
    ]);
    // match_candidates is service role only; the verified rows are public.
    expect(admin.tableNames).toEqual([]);
    expect(new Set(pub.tableNames)).toEqual(new Set(['organizations']));
    expect(
      pub
        .chained('organizations')
        .slice(0, 6)
        .map((c) => [c.method, ...c.args]),
    ).toEqual([
      ['select', 'id'],
      ['eq', 'verified', true],
      ['eq', 'irs_status', 'active'],
      ['eq', 'admin_hidden', false],
      ['order', 'id', { ascending: true }],
      ['limit', READ_ALL_PAGE_SIZE],
    ]);

    // Rows that already carry verified need no second read; no rows need none either.
    const carried = dataSource(
      {},
      {
        'rpc:match_candidates': pagedById([
          { ...CANDIDATE_ROW, verified: true },
          { ...other, verified: false },
        ]),
      },
    );
    expect((await carried.source.getMatchCandidates()).map((c) => c.verified)).toEqual([
      true,
      false,
    ]);
    expect(carried.pub.calls).toEqual([]);
    const none = dataSource({}, { 'rpc:match_candidates': pagedById([]) });
    expect(await none.source.getMatchCandidates()).toEqual([]);
    expect(none.pub.calls).toEqual([]);
    expect(none.admin.tableNames).toEqual([]);
  });

  it('reads the candidates once a minute per instance and shares the read between quizzes', async () => {
    let at = NOW.getTime();
    const pub = fakeClient({ organizations: pagedById([{ id: ORG.id }]) });
    const admin = fakeClient({ 'rpc:match_candidates': pagedById([CANDIDATE_ROW]) });
    const source = new SupabaseDataSource({
      getClient: async () => pub.client,
      getAdminClient: () => admin.client,
      now: () => new Date(at),
    });
    const rpcReads = () => admin.calls.filter((call) => call.method === 'rpc').length;

    // Two quizzes at once share one read; each gets its own array.
    const [first, second] = await Promise.all([
      source.getMatchCandidates(),
      source.getMatchCandidates(),
    ]);
    expect(first).toEqual(second);
    expect(first).not.toBe(second);
    const perRead = rpcReads();
    expect(perRead).toBeGreaterThan(0);

    at += MATCH_CANDIDATES_TTL_MS - 1;
    expect(await source.getMatchCandidates()).toEqual(first);
    expect(rpcReads()).toBe(perRead);

    at += 1;
    await source.getMatchCandidates();
    expect(rpcReads()).toBe(2 * perRead);

    source.invalidateMatchCandidates();
    await source.getMatchCandidates();
    expect(rpcReads()).toBe(3 * perRead);
    expect(MATCH_CANDIDATES_TTL_MS).toBe(60_000);
  });

  it('does not keep a failed candidate read', async () => {
    let fail = true;
    const admin = fakeClient({
      'rpc:match_candidates': (chained: Call[]) =>
        fail ? { data: null, error: { message: 'timeout' } } : pagedById([CANDIDATE_ROW])(chained),
    });
    const source = new SupabaseDataSource({
      getClient: async () => fakeClient({ organizations: pagedById([]) }).client,
      getAdminClient: () => admin.client,
      now: () => NOW,
    });
    await expect(source.getMatchCandidates()).rejects.toThrow('match_candidates: timeout');
    fail = false;
    expect(await source.getMatchCandidates()).toHaveLength(1);
  });

  it('lets the admin preview read the candidates and verified ids with one service role client', async () => {
    const admin = fakeClient({
      'rpc:match_candidates': pagedById([CANDIDATE_ROW]),
      organizations: pagedById([{ id: ORG.id }]),
    });
    const candidates = await readMatchCandidates(admin.client, async () => admin.client);
    expect(candidates.map((c) => [c.id, c.verified])).toEqual([[ORG.id, true]]);
    expect(new Set(admin.tableNames)).toEqual(new Set(['organizations']));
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
      shownCount: 1,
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
          shown_count: 1,
        },
      ],
      ['select', 'id'],
      ['single'],
    ]);
    expect(pub.calls).toEqual([]);

    const noCount = dataSource({}, { quiz_results: { id: UUIDS.c } });
    await noCount.source.saveQuizResult({ ...input, shownCount: undefined });
    expect(noCount.admin.chained('quiz_results')[0].args[0]).toMatchObject({ shown_count: null });

    const read = dataSource({}, { quiz_results: { id: UUIDS.b, answers: {} } });
    expect(await read.source.getQuizResult(UUIDS.b)).toEqual({
      id: UUIDS.b,
      answers: {},
      shown_count: null,
    });
    const counted = dataSource({}, { quiz_results: { id: UUIDS.b, shown_count: 3 } });
    expect((await counted.source.getQuizResult(UUIDS.b))?.shown_count).toBe(3);
    expect(read.admin.chained('quiz_results').map((c) => [c.method, ...c.args])).toEqual([
      ['select', '*'],
      ['eq', 'id', UUIDS.b],
      ['maybeSingle'],
    ]);
    expect(await read.source.getQuizResult('not-a-uuid')).toBeNull();
    expect(read.admin.calls.filter((c) => c.method === 'from')).toHaveLength(1);
  });

  it('records the opt-in email on a saved result through the service role client', async () => {
    const { source, pub, admin } = dataSource({}, { quiz_results: [{ id: UUIDS.b }] });
    await source.setQuizResultEmail(UUIDS.b, 'donor@example.org');
    expect(admin.chained('quiz_results').map((c) => [c.method, ...c.args])).toEqual([
      ['update', { email: 'donor@example.org' }],
      ['eq', 'id', UUIDS.b],
      ['select', 'id'],
    ]);
    expect(pub.calls).toEqual([]);

    const bad = dataSource({}, { quiz_results: [{ id: UUIDS.b }] });
    await expect(bad.source.setQuizResultEmail('../x', 'donor@example.org')).rejects.toThrow(
      'not a quiz result id',
    );
    expect(bad.admin.calls).toEqual([]);

    const missing = dataSource({}, { quiz_results: [] });
    await expect(missing.source.setQuizResultEmail(UUIDS.c, 'donor@example.org')).rejects.toThrow(
      'no quiz result has that id',
    );
    const failure = dataSource({}, { quiz_results: { data: null, error: { message: 'boom' } } });
    await expect(failure.source.setQuizResultEmail(UUIDS.c, 'donor@example.org')).rejects.toThrow(
      'quiz_results email: boom',
    );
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

/** The filters every public News read adds, in order (publicNewsFilters in supabase.ts). */
const PUBLIC_NEWS_FILTERS = [
  ['eq', 'status', 'published'],
  ['eq', 'moderated', false],
  ['eq', 'organizations.irs_status', 'active'],
  ['eq', 'organizations.admin_hidden', false],
  ['or', 'source.eq.coalition,organizations.not.is.null'],
];

describe('SupabaseDataSource news', () => {
  it('lists published, past-dated stories newest first, ties broken, with the organization joined', async () => {
    const { source, pub } = dataSource({ news_items: [STORY] });
    const result = await source.listNews({});
    expect(pub.chained('news_items').map((c) => [c.method, ...c.args])).toEqual([
      ['select', '*, organizations(name, slug, city_normalized)', { count: 'exact' }],
      ...PUBLIC_NEWS_FILTERS,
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

  it('asks for unmoderated stories with a public source, and drops any member item without one', async () => {
    const hiddenOrg = { ...STORY, id: UUIDS.b, organizations: null };
    const coalition = {
      ...STORY,
      id: UUIDS.c,
      source: 'coalition',
      org_id: null,
      organizations: null,
    };
    const { source } = dataSource({ news_items: [STORY, hiddenOrg, coalition] });
    const result = await source.listNews({});
    expect(result.items.map((item) => item.id)).toEqual([UUIDS.a, UUIDS.c]);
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
    expect(methods).toContainEqual([
      'in',
      'organizations.city_normalized',
      ['Ojai', 'Ojai Valley'],
    ]);
    expect(methods).toContainEqual(['filter', 'organizations', 'not.is', null]);
    expect(methods).toContainEqual(['range', 20, 29]);
  });

  it('filters on every place a city option covers in one query, or on one place', async () => {
    const thousandOaks = dataSource({ news_items: [] });
    await thousandOaks.source.listNews({ city: 'Thousand Oaks' });
    expect(thousandOaks.pub.chained('news_items').map((c) => [c.method, ...c.args])).toContainEqual(
      [
        'in',
        'organizations.city_normalized',
        ['Thousand Oaks', 'Newbury Park (Thousand Oaks)', 'Westlake Village'],
      ],
    );
    expect(thousandOaks.pub.tableNames).toEqual(['news_items']);
    const place = dataSource({ news_items: [] });
    await place.source.listNews({ city: 'Piru' });
    expect(place.pub.chained('news_items').map((c) => [c.method, ...c.args])).toContainEqual([
      'in',
      'organizations.city_normalized',
      ['Piru'],
    ]);
  });

  it('reads a story by slug for member and coalition items only', async () => {
    const { source, pub } = dataSource({ news_items: STORY });
    const story = await source.getNewsBySlug('a-member-story-2026-10-13');
    expect(story?.id).toBe(UUIDS.a);
    expect(pub.chained('news_items').map((c) => [c.method, ...c.args])).toEqual([
      ['select', '*, organizations(name, slug, city_normalized)'],
      ['eq', 'slug', 'a-member-story-2026-10-13'],
      ...PUBLIC_NEWS_FILTERS,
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
    // A member's own moderated story, or a story whose organization is hidden, has no public page.
    const moderated = dataSource({ news_items: { ...STORY, moderated: true } });
    expect(await moderated.source.getNewsBySlug('a-member-story-2026-10-13')).toBeNull();
    const hiddenOrg = dataSource({ news_items: { ...STORY, organizations: null } });
    expect(await hiddenOrg.source.getNewsBySlug('a-member-story-2026-10-13')).toBeNull();
    const coalition = dataSource({
      news_items: { ...STORY, source: 'coalition', org_id: null, organizations: null },
    });
    expect((await coalition.source.getNewsBySlug('a-member-story-2026-10-13'))?.id).toBe(UUIDS.a);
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
    for (const filter of PUBLIC_NEWS_FILTERS) expect(methods).toContainEqual(filter);
    expect(methods.filter((m) => m[0] === 'order')).toEqual([
      ['order', 'published_at', { ascending: false }],
      ['order', 'created_at', { ascending: false }],
      ['order', 'id', { ascending: true }],
    ]);
    expect(methods).toContainEqual(['limit', 4]);
    expect(await forOrg.source.listNewsForOrganization('nope', 4)).toEqual([]);
    const hidden = dataSource({ news_items: [{ ...STORY, organizations: null }] });
    expect(await hidden.source.listNewsForOrganization(ORG.id, 4)).toEqual([]);
  });
});

const POSITION = makePolicyPosition({
  id: UUIDS.d,
  slug: 'fund-the-organizations-already-doing-the-work',
  title: 'Fund the organizations already doing the work',
});

describe('SupabaseDataSource policy positions', () => {
  it('lists published and adopted positions newest first, with sign-ons counted by Postgres', async () => {
    const other = { ...POSITION, id: UUIDS.e, slug: 'another-position' };
    const { source, pub } = dataSource({
      policy_positions: [POSITION, other],
      sign_ons: signOnsTable([
        { id: rowId(1), position_id: UUIDS.d },
        { id: rowId(2), position_id: UUIDS.d },
        { id: rowId(3), position_id: UUIDS.e },
      ]),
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
      ['select', 'id', { count: 'exact', head: true }],
      ['eq', 'position_id', UUIDS.d],
      ['select', 'id', { count: 'exact', head: true }],
      ['eq', 'position_id', UUIDS.e],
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

  it('counts sign-ons past the 1000 row cut on the positions list', async () => {
    const other = { ...POSITION, id: UUIDS.e, slug: 'another-position' };
    const rows: SignOnRow[] = Array.from({ length: 1500 }, (_, index) => ({
      id: rowId(index),
      position_id: index < 900 ? UUIDS.d : UUIDS.e,
    }));
    // A hosted project cuts every response at 1000 rows; a count is not a response of rows.
    const { source } = dataSource({
      policy_positions: [POSITION, other],
      sign_ons: signOnsTable(rows, 1000),
    });
    const positions = await source.listPolicyPositions();
    expect(positions.map((position) => position.signOnCount)).toEqual([900, 600]);
  });

  it('reads one position with its count and the signed organizations that RLS shows', async () => {
    const { source, pub } = dataSource({
      policy_positions: POSITION,
      sign_ons: signOnsTable([
        {
          id: rowId(3),
          position_id: UUIDS.d,
          signed_at: '2026-10-15T17:00:00Z',
          organizations: { name: ORG.name, slug: ORG.slug, city_normalized: 'Oxnard' },
        },
        {
          id: rowId(1),
          position_id: UUIDS.d,
          signed_at: '2026-10-15T18:00:00Z',
          organizations: null,
        },
        {
          id: rowId(2),
          position_id: UUIDS.d,
          signed_at: '2026-10-15T19:00:00Z',
          organizations: [{ name: 'Array Shape', slug: 'array-shape', city_normalized: null }],
        },
      ]),
    });
    const position = await source.getPolicyPosition(POSITION.slug);
    // Three rows, one whose organization RLS hid: the count is every row, the list the visible
    // ones in signing order.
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
      ['select', 'id', { count: 'exact', head: true }],
      ['eq', 'position_id', UUIDS.d],
      ['select', 'id, signed_at, organizations(name, slug, city_normalized)'],
      ['eq', 'position_id', UUIDS.d],
      ['eq', 'organizations.irs_status', 'active'],
      ['eq', 'organizations.admin_hidden', false],
      ['order', 'id', { ascending: true }],
      ['limit', 1000],
      ['select', 'id, signed_at, organizations(name, slug, city_normalized)'],
      ['eq', 'position_id', UUIDS.d],
      ['eq', 'organizations.irs_status', 'active'],
      ['eq', 'organizations.admin_hidden', false],
      ['order', 'id', { ascending: true }],
      ['limit', 1000],
      ['gt', 'id', rowId(3)],
    ]);
    expect(pub.calls.filter((c) => c.method === 'rpc')).toEqual([]);
    const missing = dataSource({ policy_positions: null });
    expect(await missing.source.getPolicyPosition('nope')).toBeNull();
  });

  it('names and counts every signer of one position past the 1000 row cut', async () => {
    const rows: SignOnRow[] = Array.from({ length: 1200 }, (_, index) => ({
      id: rowId(index),
      position_id: UUIDS.d,
      signed_at: new Date(Date.UTC(2026, 9, 1) + (1200 - index) * 60_000).toISOString(),
      organizations: { name: `Signer ${index}`, slug: `signer-${index}`, city_normalized: 'Ojai' },
    }));
    const { source } = dataSource({
      policy_positions: POSITION,
      sign_ons: signOnsTable(rows, 1000),
    });
    const position = await source.getPolicyPosition(POSITION.slug);
    expect(position?.signOnCount).toBe(1200);
    expect(position?.signedOrganizations).toHaveLength(1200);
    // Signing order, oldest first, whatever order the pages came in.
    expect(position?.signedOrganizations[0].name).toBe('Signer 1199');
    expect(position?.signedOrganizations.at(-1)?.name).toBe('Signer 0');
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
  it('drives every method and finds each rpc, table and column it relies on in the migration SQL', async () => {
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
      { 'rpc:match_candidates': [], quiz_results: [{ id: UUIDS.b }] },
    );
    await source.searchOrganizations({ city: 'Thousand Oaks' });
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
    await source.setQuizResultEmail(UUIDS.b, 'donor@example.org');
    await source.listNews({ city: 'Ojai' });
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

    // Every migration in order, so a function an integration migration drops and creates again
    // (search_organizations, with its cities parameter) is read in its latest form.
    const dir = path.join(process.cwd(), 'supabase', 'migrations');
    const files = (await readdir(dir)).filter((name) => name.endsWith('.sql')).sort();
    const sql = (
      await Promise.all(files.map((name) => readFile(path.join(dir, name), 'utf8')))
    ).join('\n');
    for (const name of rpcNames) {
      expect(sql, name).toMatch(new RegExp(`create (or replace )?function public\\.${name}\\(`));
    }
    for (const name of tableNames) {
      expect(sql, name).toContain(`create table public.${name} (`);
    }

    // The parameters and columns the public reads filter on, the results page reads and the quiz
    // writes, each added by a migration.
    const searchArgs = pub.rpcCall('search_organizations')?.args[1] as Record<string, unknown>;
    expect(Object.keys(searchArgs)).toContain('cities');
    expect(sql).toMatch(/create function public\.search_organizations\([^)]*cities text\[\]/);
    expect(sql).toMatch(/returns table \([^)]*updated_at timestamptz,\s+total_count bigint/);
    expect(sql).toMatch(/add column admin_hidden boolean not null default false/);
    expect(sql).toMatch(/add column merged_into uuid/);
    expect(sql).toMatch(
      /alter table public\.news_items\s+add column moderated boolean not null default false/,
    );
    expect(sql).toMatch(/add column shown_count int/);
    expect(sql).toMatch(/add column revenue_source/);
    const filteredColumns = [...pub.calls, ...admin.calls]
      .filter((call) => call.method === 'eq' || call.method === 'in')
      .map((call) => String(call.args[0]).split('.').at(-1));
    for (const column of ['admin_hidden', 'moderated', 'irs_status', 'city_normalized']) {
      expect(filteredColumns, column).toContain(column);
    }
  });
});

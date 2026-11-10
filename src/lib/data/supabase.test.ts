import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';

import { describe, expect, it, vi } from 'vitest';

import type { AdminSupabaseClient } from '@/lib/supabase/admin';
import type { ServerSupabaseClient } from '@/lib/supabase/server';
import type { Database } from '@/lib/supabase/types';

import { createClient as createServerClient } from '@/lib/supabase/server';

import {
  createAnonClient,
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

/**
 * A data source on three fake clients: pub is the request client (cookies), admin the service role
 * and anon the anon client with no session that the sitemap reads through.
 */
function dataSource(
  responses: Record<string, unknown> = {},
  adminResponses: Record<string, unknown> = {},
  anonResponses: Record<string, unknown> = {},
) {
  const pub = fakeClient(responses);
  const admin = fakeClient(adminResponses);
  const anon = fakeClient(anonResponses);
  const source = new SupabaseDataSource({
    getClient: async () => pub.client,
    getAdminClient: () => admin.client,
    getPublicClient: () => anon.client,
    now: () => NOW,
  });
  return { source, pub, admin, anon };
}

/** How many requests a fake client was sent: one per from or rpc call. */
function requestCount(client: { calls: Call[] }): number {
  return client.calls.filter((call) => call.method === 'from' || call.method === 'rpc').length;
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
  /** A match_candidates row as the function returns it since 20261028000400, verified included. */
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
    verified: false,
  };

  /** The same row from a database whose match_candidates predates 20261028000400: no verified. */
  function legacyRow<Row extends { id: string; verified?: boolean }>(
    row: Row,
  ): Omit<Row, 'verified'> {
    return Object.fromEntries(Object.entries(row).filter(([key]) => key !== 'verified')) as Omit<
      Row,
      'verified'
    >;
  }

  /** n candidate rows with distinct ids, out of id order. */
  function candidateRows(n: number) {
    return Array.from({ length: n }, (_, i) => {
      const hex = ((i * 7919) % n).toString(16).padStart(12, '0');
      return { ...CANDIDATE_ROW, id: `00000000-0000-4000-8000-${hex}`, slug: `org-${i}` };
    });
  }

  it('reads candidates through match_candidates on the service role client, in id order', async () => {
    const { source, pub, admin } = dataSource(
      {},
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
    // One page with the row, then the empty page that ends the read; nothing else.
    expect(admin.rpcNames).toEqual(['match_candidates', 'match_candidates']);
    expect(admin.tableNames).toEqual([]);
    expect(pub.calls).toEqual([]);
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

    // The hosted default: max rows equals the page size. Three requests, the last one short, and
    // no verified read, since every row carries the flag.
    const hosted = dataSource({}, { 'rpc:match_candidates': pagedById(rows, READ_ALL_PAGE_SIZE) });
    const all = await hosted.source.getMatchCandidates();
    expect(all.map((candidate) => candidate.id)).toEqual(ids);
    const afterIds = hosted.admin
      .chained('rpc:match_candidates')
      .filter((call) => call.method === 'gt')
      .map((call) => call.args[1]);
    expect(afterIds).toEqual([ids[READ_ALL_PAGE_SIZE - 1], ids[2 * READ_ALL_PAGE_SIZE - 1]]);
    expect(requestCount(hosted.admin)).toBe(3);
    expect(requestCount(hosted.pub)).toBe(0);

    // Max rows set below the page size: every page is short, and the read goes on until a page
    // comes back shorter than the one before (2,291 rows at 400 a page is six requests).
    const lowered = dataSource({}, { 'rpc:match_candidates': pagedById(rows, 400) });
    expect((await lowered.source.getMatchCandidates()).map((candidate) => candidate.id)).toEqual(
      ids,
    );
    expect(requestCount(lowered.admin)).toBe(6);
    expect(requestCount(lowered.pub)).toBe(0);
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

  it('takes verified from the match_candidates rows and reads nothing else', async () => {
    const other = { ...CANDIDATE_ROW, id: UUIDS.b, slug: 'other', name: 'Other' };
    const { source, pub, admin } = dataSource(
      // A verified read would find nothing here, so the flags can only come from the rows.
      { organizations: pagedById([]) },
      { 'rpc:match_candidates': pagedById([{ ...CANDIDATE_ROW, verified: true }, other]) },
    );
    const candidates = await source.getMatchCandidates();
    expect(candidates.map((c) => [c.id, c.verified])).toEqual([
      [ORG.id, true],
      [UUIDS.b, false],
    ]);
    expect(pub.calls).toEqual([]);
    expect(admin.tableNames).toEqual([]);
    expect(requestCount(admin)).toBe(2);

    // No rows need no verified read either.
    const none = dataSource({}, { 'rpc:match_candidates': pagedById([]) });
    expect(await none.source.getMatchCandidates()).toEqual([]);
    expect(none.pub.calls).toEqual([]);
    expect(none.admin.tableNames).toEqual([]);
    expect(requestCount(none.admin)).toBe(1);
  });

  it('reads the verified ids through the request client on a database from before 20261028000400', async () => {
    const other = { ...CANDIDATE_ROW, id: UUIDS.b, slug: 'other', name: 'Other' };
    const { source, pub, admin } = dataSource(
      { organizations: pagedById([{ id: ORG.id }]) },
      { 'rpc:match_candidates': pagedById([legacyRow(CANDIDATE_ROW), legacyRow(other)]) },
    );
    const candidates = await source.getMatchCandidates();
    expect(candidates.map((c) => [c.id, c.verified])).toEqual([
      [ORG.id, true],
      [UUIDS.b, false],
    ]);
    // match_candidates is service role only; the verified rows are public. Two requests each: a
    // page of rows and the empty page after it.
    expect(admin.tableNames).toEqual([]);
    expect(pub.tableNames).toEqual(['organizations', 'organizations']);
    expect(requestCount(admin)).toBe(2);
    expect(requestCount(pub)).toBe(2);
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

    // One row without the flag is enough to need the read, and the read then decides every row.
    const mixed = dataSource(
      { organizations: pagedById([{ id: UUIDS.b }]) },
      {
        'rpc:match_candidates': pagedById([{ ...CANDIDATE_ROW, verified: true }, legacyRow(other)]),
      },
    );
    expect((await mixed.source.getMatchCandidates()).map((c) => [c.id, c.verified])).toEqual([
      [ORG.id, false],
      [UUIDS.b, true],
    ]);
    expect(requestCount(mixed.pub)).toBe(2);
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
    const requests = () => requestCount(admin) + requestCount(pub);

    // Two quizzes at once share one read; each gets its own array. One read is two requests to
    // match_candidates (the row, then the empty page) and none for verified.
    const [first, second] = await Promise.all([
      source.getMatchCandidates(),
      source.getMatchCandidates(),
    ]);
    expect(first).toEqual(second);
    expect(first).not.toBe(second);
    expect(requests()).toBe(2);
    expect(pub.calls).toEqual([]);

    at += MATCH_CANDIDATES_TTL_MS - 1;
    expect(await source.getMatchCandidates()).toEqual(first);
    expect(requests()).toBe(2);

    at += 1;
    await source.getMatchCandidates();
    expect(requests()).toBe(4);

    source.invalidateMatchCandidates();
    await source.getMatchCandidates();
    expect(requests()).toBe(6);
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

  it('passes can_act through from the match_candidates rows', async () => {
    const other = { ...CANDIDATE_ROW, id: UUIDS.b, slug: 'other', name: 'Other' };
    const { source, admin } = dataSource(
      {},
      {
        'rpc:match_candidates': pagedById([
          { ...CANDIDATE_ROW, can_act: true },
          { ...other, can_act: false },
        ]),
      },
    );
    const candidates = await source.getMatchCandidates();
    expect(candidates.map((c) => [c.id, c.can_act])).toEqual([
      [ORG.id, true],
      [UUIDS.b, false],
    ]);
    expect(admin.tableNames).toEqual([]);
  });

  it('reads a database without can_act as false, and asks it for no new column', async () => {
    const { source, admin } = dataSource(
      {},
      { 'rpc:match_candidates': pagedById([CANDIDATE_ROW]) },
    );
    const [candidate] = await source.getMatchCandidates();
    expect(candidate.can_act).toBe(false);
    // The function is read whole: no select list, so a database that lacks the column still answers.
    expect(admin.chained('rpc:match_candidates').map((call) => call.method)).not.toContain(
      'select',
    );

    const older = dataSource(
      { organizations: pagedById([]) },
      { 'rpc:match_candidates': pagedById([legacyRow(CANDIDATE_ROW)]) },
    );
    const [fromOlder] = await older.source.getMatchCandidates();
    expect(fromOlder.can_act).toBe(false);
  });

  it('lets the admin preview read the candidates, and any verified ids, with one service role client', async () => {
    const admin = fakeClient({
      'rpc:match_candidates': pagedById([{ ...CANDIDATE_ROW, verified: true }]),
      organizations: pagedById([]),
    });
    const candidates = await readMatchCandidates(admin.client, async () => admin.client);
    expect(candidates.map((c) => [c.id, c.verified])).toEqual([[ORG.id, true]]);
    expect(admin.tableNames).toEqual([]);

    const legacy = fakeClient({
      'rpc:match_candidates': pagedById([legacyRow(CANDIDATE_ROW)]),
      organizations: pagedById([{ id: ORG.id }]),
    });
    const fromLegacy = await readMatchCandidates(legacy.client, async () => legacy.client);
    expect(fromLegacy.map((c) => [c.id, c.verified])).toEqual([[ORG.id, true]]);
    expect(new Set(legacy.tableNames)).toEqual(new Set(['organizations']));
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

describe('SupabaseDataSource sitemap records', () => {
  /** A story row as the sitemap select returns it (SITEMAP_NEWS_SELECT). */
  function storyRow(id: string, seed: Record<string, unknown> = {}) {
    return {
      id,
      slug: `story-${id.slice(-4)}`,
      updated_at: '2026-10-12T16:00:00Z',
      source: 'member',
      external: false,
      organizations: { slug: ORG.slug },
      ...seed,
    };
  }

  it('reads the three lists through the anon client in pages by id, with the public filters', async () => {
    const { source, pub, admin, anon } = dataSource(
      {},
      {},
      {
        organizations: pagedById([
          { id: UUIDS.b, slug: 'second', updated_at: '2026-10-20T00:00:00Z' },
          { id: UUIDS.a, slug: ORG.slug, updated_at: '2026-10-21T00:00:00Z' },
        ]),
        news_items: pagedById([storyRow(UUIDS.c)]),
        policy_positions: pagedById([
          { id: POSITION.id, slug: POSITION.slug, updated_at: '2026-10-05T00:00:00Z' },
        ]),
      },
    );
    expect(await source.listSitemapRecords()).toEqual({
      organizations: [
        { slug: ORG.slug, updated_at: '2026-10-21T00:00:00Z' },
        { slug: 'second', updated_at: '2026-10-20T00:00:00Z' },
      ],
      stories: [{ slug: 'story-3333', updated_at: '2026-10-12T16:00:00Z' }],
      positions: [{ slug: POSITION.slug, updated_at: '2026-10-05T00:00:00Z' }],
    });
    // No cookie-bound request client and no service role: the anon client alone.
    expect(pub.calls).toEqual([]);
    expect(admin.calls).toEqual([]);
    expect(anon.rpcNames).toEqual([]);
    expect(
      anon
        .chained('organizations')
        .slice(0, 6)
        .map((c) => [c.method, ...c.args]),
    ).toEqual([
      ['select', 'id, slug, updated_at'],
      ['eq', 'irs_status', 'active'],
      ['eq', 'admin_hidden', false],
      ['order', 'id', { ascending: true }],
      ['limit', READ_ALL_PAGE_SIZE],
      // The second page starts after the last id of the first.
      ['select', 'id, slug, updated_at'],
    ]);
    expect(anon.chained('organizations').find((c) => c.method === 'gt')?.args).toEqual([
      'id',
      UUIDS.b,
    ]);
    expect(
      anon
        .chained('news_items')
        .slice(0, 13)
        .map((c) => [c.method, ...c.args]),
    ).toEqual([
      ['select', 'id, slug, updated_at, source, external, organizations(slug)'],
      ...PUBLIC_NEWS_FILTERS,
      ['eq', 'external', false],
      ['in', 'source', ['member', 'coalition']],
      ['not', 'slug', 'is', null],
      ['not', 'published_at', 'is', null],
      ['lte', 'published_at', NOW.toISOString()],
      ['order', 'id', { ascending: true }],
      ['limit', READ_ALL_PAGE_SIZE],
    ]);
    expect(
      anon
        .chained('policy_positions')
        .slice(0, 4)
        .map((c) => [c.method, ...c.args]),
    ).toEqual([
      ['select', 'id, slug, updated_at'],
      ['in', 'status', ['published', 'adopted']],
      ['order', 'id', { ascending: true }],
      ['limit', READ_ALL_PAGE_SIZE],
    ]);
  });

  it('keeps paging every list past 1,000 rows, so none is cut at max rows', async () => {
    const organizations = Array.from({ length: 2345 }, (_, index) => ({
      id: rowId(index),
      slug: `org-${index}`,
      updated_at: '2026-10-01T00:00:00Z',
    }));
    const stories = Array.from({ length: 1500 }, (_, index) =>
      storyRow(rowId(index), { slug: `story-${index}` }),
    );
    const positions = Array.from({ length: 1001 }, (_, index) => ({
      id: rowId(index),
      slug: `position-${index}`,
      updated_at: '2026-10-01T00:00:00Z',
    }));
    // A hosted project cuts every response at 1000 rows.
    const { source, anon } = dataSource(
      {},
      {},
      {
        organizations: pagedById(organizations, 1000),
        news_items: pagedById(stories, 1000),
        policy_positions: pagedById(positions, 1000),
      },
    );
    const records = await source.listSitemapRecords();
    expect(records.organizations).toHaveLength(2345);
    expect(records.organizations.at(-1)?.slug).toBe('org-2344');
    expect(new Set(records.organizations.map((record) => record.slug)).size).toBe(2345);
    expect(records.stories).toHaveLength(1500);
    expect(records.stories.at(-1)?.slug).toBe('story-1499');
    expect(records.positions).toHaveLength(1001);
    expect(records.positions.at(-1)?.slug).toBe('position-1000');
    const afterIds = (table: string) =>
      anon
        .chained(table)
        .filter((call) => call.method === 'gt')
        .map((call) => call.args[1]);
    expect(afterIds('organizations')).toEqual([rowId(999), rowId(1999)]);
    expect(afterIds('news_items')).toEqual([rowId(999)]);
    expect(afterIds('policy_positions')).toEqual([rowId(999)]);
    // 1000, 1000, then 345: the short page ends the read.
    expect(anon.tableNames.filter((table) => table === 'organizations')).toHaveLength(3);
  });

  it('lists only stories with a public page, checking the rows again as listNews does', async () => {
    const { source } = dataSource(
      {},
      {},
      {
        organizations: pagedById([]),
        policy_positions: pagedById([]),
        news_items: pagedById([
          storyRow(rowId(1), { slug: 'member-story' }),
          storyRow(rowId(2), { slug: 'coalition-story', source: 'coalition', organizations: null }),
          storyRow(rowId(3), { slug: 'hidden-organization', organizations: null }),
          storyRow(rowId(4), { slug: 'empty-embed', organizations: [] }),
          storyRow(rowId(5), { slug: 'array-embed', organizations: [{ slug: ORG.slug }] }),
          storyRow(rowId(6), { slug: 'rss-item', source: 'rss', external: true }),
          storyRow(rowId(7), { slug: 'external-member', external: true }),
          storyRow(rowId(8), { slug: null }),
        ]),
      },
    );
    const { stories } = await source.listSitemapRecords();
    expect(stories.map((record) => record.slug)).toEqual([
      'member-story',
      'coalition-story',
      'array-embed',
    ]);
  });

  it('names the list a failed page belongs to', async () => {
    const { source } = dataSource(
      {},
      {},
      {
        organizations: pagedById([]),
        news_items: { data: null, error: { message: 'boom' } },
        policy_positions: pagedById([]),
      },
    );
    await expect(source.listSitemapRecords()).rejects.toThrow('news_items for the sitemap: boom');
  });

  it('builds its anon client from the public variables, with no session and no cookies', async () => {
    vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', '');
    vi.stubEnv('NEXT_PUBLIC_SUPABASE_ANON_KEY', '');
    try {
      expect(createAnonClient()).toBeNull();
      // The default data source asks for the anon client, never the cookie-bound request client.
      await expect(new SupabaseDataSource().listSitemapRecords()).rejects.toThrow(
        'Supabase is not configured',
      );
      expect(createServerClient).not.toHaveBeenCalled();

      vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', 'https://example.supabase.co');
      vi.stubEnv('NEXT_PUBLIC_SUPABASE_ANON_KEY', 'test-anon-key');
      const client = createAnonClient();
      expect(typeof client?.from).toBe('function');
      expect((await client?.auth.getSession())?.data.session).toBeNull();
    } finally {
      vi.unstubAllEnvs();
    }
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
      getPublicClient: () => null,
    });
    await expect(source.searchOrganizations({})).rejects.toThrow('Supabase is not configured');
    await expect(source.getMatchCandidates()).rejects.toThrow('service role is not configured');
    await expect(source.listSitemapRecords()).rejects.toThrow('Supabase is not configured');
  });
});

describe('the names the backend calls exist in the migrations', () => {
  it('drives every method and finds each rpc, table and column it relies on in the migration SQL', async () => {
    const { source, pub, admin, anon } = dataSource(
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
      { organizations: [], news_items: [], policy_positions: [] },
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
    await source.listSitemapRecords();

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
    const rpcNames = [...new Set([...pub.rpcNames, ...admin.rpcNames, ...anon.rpcNames])].sort();
    const tableNames = [
      ...new Set([...pub.tableNames, ...admin.tableNames, ...anon.tableNames]),
    ].sort();
    // The sitemap reads three tables through the anon client and calls no function.
    expect([...new Set(anon.tableNames)].sort()).toEqual([
      'news_items',
      'organizations',
      'policy_positions',
    ]);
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
    const filteredColumns = [...pub.calls, ...admin.calls, ...anon.calls]
      .filter((call) => call.method === 'eq' || call.method === 'in')
      .map((call) => String(call.args[0]).split('.').at(-1));
    for (const column of [
      'admin_hidden',
      'moderated',
      'irs_status',
      'city_normalized',
      'external',
      'source',
      'status',
    ]) {
      expect(filteredColumns, column).toContain(column);
    }

    // match_candidates returns verified from 20261028000400_followups on. readMatchCandidates
    // reads the verified ids itself on an older database, so the check applies once that
    // migration is in the folder: its latest definition must return the column.
    if (files.some((name) => name.startsWith('20261028000400'))) {
      const latest =
        sql.split(/create (?:or replace )?function public\.match_candidates\(\)/).at(-1) ?? '';
      // The returns table ends where the body opens with its dollar quote.
      expect(latest.slice(0, latest.indexOf('$'))).toMatch(/\bverified boolean\b/);
    }
  });
});

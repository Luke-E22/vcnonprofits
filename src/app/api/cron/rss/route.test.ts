// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  createAdminClient: vi.fn(),
  sendEmail: vi.fn(),
  lookup: vi.fn(),
}));
vi.mock('server-only', () => ({}));
vi.mock('@/lib/supabase/admin', () => ({ createAdminClient: mocks.createAdminClient }));
// fetchFeed resolves every host before it fetches; the fake answers with a public address.
vi.mock('node:dns/promises', () => ({ lookup: mocks.lookup, default: { lookup: mocks.lookup } }));
vi.mock('@/lib/email', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/email')>();
  return { ...actual, sendEmail: mocks.sendEmail };
});
// fetchFeed's default transport opens its own sockets over node:http and node:https, which the
// fetch stub below cannot reach. Route it through globalThis.fetch so the stub answers instead;
// the host lookup above still runs first, so the private-address refusal stays exercised.
vi.mock('@/lib/rss/fetch', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/rss/fetch')>();
  return {
    ...actual,
    fetchFeed: (url: string, options: Parameters<typeof actual.fetchFeed>[1] = {}) =>
      actual.fetchFeed(url, { fetch: (input, init) => globalThis.fetch(input, init), ...options }),
  };
});

import type { AdminSupabaseClient } from '@/lib/supabase/admin';

import {
  FEEDS_PER_RUN,
  FEED_PAGE_SIZE,
  RSS_BACKGROUND_TIME_BUDGET_MS,
  RSS_CONFLICT_COLUMNS,
  RSS_ROUTE_TIME_BUDGET_MS,
  firstFeedPerOrganization,
  hasPublicProfile,
  ifModifiedSince,
  lastModifiedToStore,
  runRssImport,
  toMemberFeed,
  type MemberFeed,
} from '@/lib/jobs/rss-import';
import { GET, maxDuration, runtime } from './route';

// ---------------------------------------------------------------------------
// A fake service role client: an in-memory table store behind the query chains the import uses.
// ---------------------------------------------------------------------------

type Row = Record<string, unknown>;
type Tables = Record<
  'rss_feeds' | 'organizations' | 'memberships' | 'news_items' | 'profiles',
  Row[]
>;
type DbError = { code?: string; message: string };
type Result = { data: unknown; error: DbError | null };

interface FakeOptions {
  /** The existing rss_guid read comes back empty, as if another run inserted after it. */
  staleKeys?: boolean;
  /** Every news_items write fails with an error that is not a unique violation. */
  failInsert?: boolean;
  /** The rss_feeds list read fails. */
  failFeedList?: boolean;
  /** Every rss_feeds update fails. */
  failFeedUpdate?: boolean;
  /** PostgREST's max rows: no read returns more rows than this, whatever range it asks for. */
  maxRows?: number;
  /** A column rss_feeds does not have yet, as before the migration that adds it. */
  missingColumn?: string;
}

interface Call {
  table: string;
  op: string;
  payload?: unknown;
  options?: UpsertOptions;
  /** For a read: the columns, the order column, the range asked for and the rows returned. */
  columns?: string;
  order?: string;
  range?: [number, number];
  returned?: number;
}

/** A hosted Supabase project's default max rows. */
const DEFAULT_MAX_ROWS = 1000;

interface UpsertOptions {
  onConflict?: string;
  ignoreDuplicates?: boolean;
}

function createFakeAdmin(tables: Tables, options: FakeOptions = {}) {
  const calls: Call[] = [];
  let nextId = 1;

  /** news_items_org_rss_guid_key: a real unique constraint on (org_id, rss_guid). */
  function guidTaken(row: Row): boolean {
    return (
      row.rss_guid !== null &&
      row.rss_guid !== undefined &&
      tables.news_items.some(
        (other) => other.org_id === row.org_id && other.rss_guid === row.rss_guid,
      )
    );
  }

  function slugTaken(row: Row): boolean {
    return tables.news_items.some((other) => other.slug === row.slug);
  }

  function store(row: Row): Row {
    const stored = { id: `news-${nextId++}`, ...row };
    tables.news_items.push(stored);
    return stored;
  }

  class Query implements PromiseLike<Result> {
    private op: 'select' | 'update' | 'insert' | 'upsert' = 'select';
    private options: UpsertOptions | undefined;
    private columns = '*';
    private readonly filters: Array<(row: Row) => boolean> = [];
    private payload: unknown;
    private single = false;
    private orderBy: { column: string; ascending: boolean } | null = null;
    private window: [number, number] | null = null;

    constructor(private readonly table: keyof Tables) {}

    select(columns = '*') {
      if (this.op === 'select') this.columns = columns;
      return this;
    }
    order(column: string, options: { ascending?: boolean } = {}) {
      this.orderBy = { column, ascending: options.ascending !== false };
      return this;
    }
    range(from: number, to: number) {
      this.window = [from, to];
      return this;
    }
    eq(column: string, value: unknown) {
      this.filters.push((row) => row[column] === value);
      return this;
    }
    in(column: string, values: unknown[]) {
      this.filters.push((row) => values.includes(row[column]));
      return this;
    }
    not(column: string, operator: string, value: unknown) {
      if (operator === 'is' && value === null) {
        this.filters.push((row) => row[column] !== null && row[column] !== undefined);
      }
      return this;
    }
    maybeSingle() {
      this.single = true;
      return this;
    }
    update(payload: Row) {
      this.op = 'update';
      this.payload = payload;
      return this;
    }
    insert(rows: Row | Row[]) {
      this.op = 'insert';
      this.payload = rows;
      return this;
    }
    upsert(rows: Row | Row[], options?: UpsertOptions) {
      this.op = 'upsert';
      this.payload = rows;
      this.options = options;
      return this;
    }

    then<A = Result, B = never>(
      onFulfilled?: ((value: Result) => A | PromiseLike<A>) | null,
      onRejected?: ((reason: unknown) => B | PromiseLike<B>) | null,
    ): PromiseLike<A | B> {
      return Promise.resolve()
        .then(() => this.run())
        .then(onFulfilled, onRejected);
    }

    private matching(): Row[] {
      return tables[this.table].filter((row) => this.filters.every((filter) => filter(row)));
    }

    private run(): Result {
      const call: Call = {
        table: this.table,
        op: this.op,
        payload: this.payload,
        ...(this.options ? { options: this.options } : {}),
      };
      calls.push(call);
      if (this.op === 'select') {
        call.columns = this.columns;
        if (this.orderBy) call.order = this.orderBy.column;
        if (this.window) call.range = this.window;
        const result = this.runSelect();
        if (Array.isArray(result.data)) call.returned = result.data.length;
        return result;
      }
      if (this.op === 'update') {
        if (this.table === 'rss_feeds' && options.failFeedUpdate) {
          return { data: null, error: { message: 'write refused' } };
        }
        for (const row of this.matching()) Object.assign(row, this.payload);
        return { data: null, error: null };
      }
      return this.runWrite();
    }

    /**
     * A read as PostgREST answers it: filtered, ordered, cut to the range asked for and then to
     * max rows. A column the table does not have is an error, as Postgres reports it.
     */
    private runSelect(): Result {
      if (this.table === 'rss_feeds' && options.failFeedList) {
        return { data: null, error: { message: 'connection refused' } };
      }
      const missing = options.missingColumn;
      if (this.table === 'rss_feeds' && missing && this.columns.includes(missing)) {
        return {
          data: null,
          error: { code: '42703', message: `column rss_feeds.${missing} does not exist` },
        };
      }
      if (this.table === 'news_items' && this.columns === 'rss_guid' && options.staleKeys) {
        return { data: [], error: null };
      }
      let rows: Row[] = this.matching().map((row) => ({ ...row }));
      if (this.orderBy) {
        const { column, ascending } = this.orderBy;
        rows.sort((a, b) => {
          const left = String(a[column]);
          const right = String(b[column]);
          return (left < right ? -1 : left > right ? 1 : 0) * (ascending ? 1 : -1);
        });
      }
      if (this.window) rows = rows.slice(this.window[0], this.window[1] + 1);
      rows = rows.slice(0, options.maxRows ?? DEFAULT_MAX_ROWS);
      if (this.table === 'rss_feeds') {
        const organizations = new Map(tables.organizations.map((org) => [org.id, org]));
        rows = rows.map((row) => {
          const org = organizations.get(row.org_id);
          return {
            ...row,
            organizations: org
              ? {
                  name: org.name,
                  cause_areas: org.cause_areas,
                  claimed_by: org.claimed_by,
                  irs_status: org.irs_status,
                  admin_hidden: org.admin_hidden,
                }
              : null,
          };
        });
      }
      return { data: this.single ? (rows[0] ?? null) : rows, error: null };
    }

    /**
     * One statement, as Postgres runs it. A plain insert refuses every row on any unique violation.
     * An upsert with ignoreDuplicates on org_id,rss_guid is insert ... on conflict (org_id, rss_guid)
     * do nothing: a row whose key is already stored, by an earlier statement or an earlier row of
     * this one, is skipped, and only the inserted rows come back. A slug taken by another key is
     * still a unique violation, since the conflict clause names one constraint.
     */
    private runWrite(): Result {
      if (options.failInsert) {
        return { data: null, error: { code: '23502', message: 'null value in column' } };
      }
      const rows = Array.isArray(this.payload) ? (this.payload as Row[]) : [this.payload as Row];
      const skipsKey =
        this.op === 'upsert' &&
        this.options?.ignoreDuplicates === true &&
        this.options.onConflict === 'org_id,rss_guid';
      const snapshot = tables.news_items.length;
      const stored: Row[] = [];
      for (const row of rows) {
        if (skipsKey && guidTaken(row)) continue;
        if (guidTaken(row) || slugTaken(row)) {
          tables.news_items.length = snapshot;
          return { data: null, error: { code: '23505', message: 'duplicate key value' } };
        }
        stored.push(store(row));
      }
      return { data: stored.map((row) => ({ id: row.id })), error: null };
    }
  }

  return {
    admin: { from: (table: keyof Tables) => new Query(table) },
    calls,
    tables,
  };
}

// ---------------------------------------------------------------------------
// Fixtures
// ---------------------------------------------------------------------------

const DAY = 24 * 60 * 60 * 1000;
const ORG_ID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const USER_ID = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const FEED_ID = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
const FEED_URL = 'https://feeds.example.org/harbor.xml';
const CLAIMANT_EMAIL = 'director@harbor.example.org';

function isoDaysAgo(days: number): string {
  return new Date(Date.now() - days * DAY).toISOString();
}

function organization(id: string, name: string, extra: Row = {}): Row {
  return {
    id,
    name,
    cause_areas: ['basic_needs'],
    claimed_by: null,
    irs_status: 'active',
    admin_hidden: false,
    ...extra,
  };
}

function membership(orgId: string, status: string, changedDaysAgo = 30): Row {
  return {
    org_id: orgId,
    status,
    featured_addon: false,
    status_changed_at: isoDaysAgo(changedDaysAgo),
  };
}

/** An rss_feeds row as it reads once rss_feeds has its last_modified column. */
function feed(extra: Row = {}): Row {
  return {
    id: FEED_ID,
    org_id: ORG_ID,
    url: FEED_URL,
    last_fetched_at: null,
    last_status: null,
    etag: null,
    last_modified: null,
    error_count: 0,
    ...extra,
  };
}

function baseTables(feedRow: Row = feed()): Tables {
  return {
    rss_feeds: [feedRow],
    organizations: [organization(ORG_ID, 'Harbor & Hills Shelter', { claimed_by: USER_ID })],
    memberships: [membership(ORG_ID, 'active')],
    news_items: [],
    profiles: [{ id: USER_ID, email: CLAIMANT_EMAIL }],
  };
}

/** A zero-padded index, so ids and addresses sort in index order. */
function pad(index: number): string {
  return String(index).padStart(5, '0');
}

function memberFeedUrl(index: number): string {
  return `https://feeds.example.org/${pad(index)}.xml`;
}

/**
 * count organizations in good standing with a public profile, each with one feed: org-<n>,
 * feed-<n> and memberFeedUrl(n).
 */
function memberTables(count: number, feedExtra: (index: number) => Row = () => ({})): Tables {
  const tables: Tables = {
    rss_feeds: [],
    organizations: [],
    memberships: [],
    news_items: [],
    profiles: [],
  };
  for (let index = 0; index < count; index++) {
    const orgId = `org-${pad(index)}`;
    tables.organizations.push(organization(orgId, `Organization ${pad(index)}`));
    tables.memberships.push(membership(orgId, 'active'));
    tables.rss_feeds.push(
      feed({
        id: `feed-${pad(index)}`,
        org_id: orgId,
        url: memberFeedUrl(index),
        ...feedExtra(index),
      }),
    );
  }
  return tables;
}

/** Every feed in the tables answers 304 Not Modified. */
function stubNotModified(tables: Tables) {
  return stubFetch(
    Object.fromEntries(
      tables.rss_feeds.map((row) => [row.url as string, () => new Response(null, { status: 304 })]),
    ),
  );
}

/** The rss_feeds list reads the import made. */
function feedReads(fake: ReturnType<typeof createFakeAdmin>): Call[] {
  return fake.calls.filter((call) => call.table === 'rss_feeds' && call.op === 'select');
}

function rssBody(items: Array<{ guid: string; title: string; daysAgo?: number }>): string {
  const entries = items
    .map(
      (item) => `<item>
        <title>${item.title}</title>
        <link>https://harbor.example.org/news/${item.guid}</link>
        <guid isPermaLink="false">${item.guid}</guid>
        <pubDate>${new Date(Date.now() - (item.daysAgo ?? 1) * DAY).toUTCString()}</pubDate>
        <description>&lt;p&gt;About ${item.title}.&lt;/p&gt;</description>
      </item>`,
    )
    .join('\n');
  return `<?xml version="1.0" encoding="UTF-8"?>
    <rss version="2.0"><channel><title>Harbor and Hills</title>
    <link>https://harbor.example.org</link>${entries}</channel></rss>`;
}

type FetchHandler = (headers: Record<string, string>) => Response;

function stubFetch(handlers: Record<string, FetchHandler>) {
  const requests: Array<{ url: string; headers: Record<string, string> }> = [];
  const fetchMock = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input);
    const headers = (init?.headers ?? {}) as Record<string, string>;
    requests.push({ url, headers });
    const handler = handlers[url];
    return handler ? handler(headers) : new Response('missing', { status: 404 });
  });
  vi.stubGlobal('fetch', fetchMock);
  return { fetchMock, requests };
}

const ORIGINAL_SECRET = process.env.CRON_SECRET;

function cronRequest(authorization: string | null = 'Bearer s3cret'): Request {
  const headers = new Headers();
  if (authorization) headers.set('authorization', authorization);
  return new Request('http://localhost:3300/api/cron/rss', { headers });
}

/** The writes the import sent to news_items, in order. */
function newsWrites(fake: ReturnType<typeof createFakeAdmin>): Call[] {
  return fake.calls.filter((call) => call.table === 'news_items' && call.op !== 'select');
}

async function run(fake: ReturnType<typeof createFakeAdmin>) {
  mocks.createAdminClient.mockReturnValue(fake.admin);
  const response = await GET(cronRequest());
  return { response, body: await response.json() };
}

let logSpy: ReturnType<typeof vi.spyOn>;

beforeEach(() => {
  process.env.CRON_SECRET = 's3cret';
  mocks.createAdminClient.mockReset();
  mocks.sendEmail.mockReset();
  mocks.sendEmail.mockResolvedValue({ sent: true, id: 'email-1' });
  mocks.lookup.mockReset();
  mocks.lookup.mockResolvedValue([{ address: '93.184.216.34', family: 4 }]);
  logSpy = vi.spyOn(console, 'log').mockImplementation(() => undefined);
});

afterEach(() => {
  vi.unstubAllGlobals();
  logSpy.mockRestore();
  if (ORIGINAL_SECRET === undefined) delete process.env.CRON_SECRET;
  else process.env.CRON_SECRET = ORIGINAL_SECRET;
});

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

describe('GET /api/cron/rss', () => {
  it('runs on Node.js inside the 60 second limit of a synchronous Netlify function', () => {
    expect(runtime).toBe('nodejs');
    expect(maxDuration).toBe(60);
    expect(RSS_ROUTE_TIME_BUDGET_MS).toBe(50_000);
    expect(RSS_BACKGROUND_TIME_BUDGET_MS).toBe(14 * 60_000);
    expect(FEEDS_PER_RUN).toBe(60);
    expect(FEED_PAGE_SIZE).toBe(1000);
  });

  it('answers 401 without the cron secret and touches nothing', async () => {
    const { fetchMock } = stubFetch({});
    expect((await GET(cronRequest(null))).status).toBe(401);
    expect((await GET(cronRequest('Bearer wrong'))).status).toBe(401);
    expect(mocks.createAdminClient).not.toHaveBeenCalled();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('answers 503 when Supabase is not configured', async () => {
    mocks.createAdminClient.mockReturnValue(null);
    const response = await GET(cronRequest());
    expect(response.status).toBe(503);
    const body = await response.json();
    expect(body.ok).toBe(false);
    expect(body.error).toMatch(
      /^Supabase is not configured\. Set .+ before the RSS import can run\.$/,
    );
  });

  it('answers 500 with the reason when the feed list cannot be read', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const fake = createFakeAdmin(baseTables(), { failFeedList: true });
    const { response, body } = await run(fake);
    expect(response.status).toBe(500);
    expect(body).toEqual({ ok: false, error: 'Could not read rss_feeds: connection refused' });
    error.mockRestore();
  });

  it('sends the conditional headers and records a 304 as not modified', async () => {
    const lastFetched = '2026-10-27T10:17:00.000Z';
    // The feed server's own Last-Modified, earlier than our fetch and not in our clock's format.
    const serverLastModified = 'Tue, 27 Oct 2026 09:41:12 GMT';
    const fake = createFakeAdmin(
      baseTables(
        feed({
          etag: '"v1"',
          last_modified: serverLastModified,
          last_fetched_at: lastFetched,
          last_status: 'ok',
          error_count: 0,
        }),
      ),
    );
    const { requests } = stubFetch({ [FEED_URL]: () => new Response(null, { status: 304 }) });

    const { response, body } = await run(fake);
    expect(response.status).toBe(200);
    expect(body).toMatchObject({
      ok: true,
      feeds: 1,
      fetched: 0,
      notModified: 1,
      inserted: 0,
      failed: 0,
      paused: 0,
    });
    expect(requests).toHaveLength(1);
    expect(requests[0].headers['if-none-match']).toBe('"v1"');
    // Sent back verbatim, never our own last_fetched_at.
    expect(requests[0].headers['if-modified-since']).toBe(serverLastModified);
    expect(requests[0].headers['if-modified-since']).not.toBe('Tue, 27 Oct 2026 10:17:00 GMT');

    const row = fake.tables.rss_feeds[0];
    expect(row.last_status).toBe('not-modified');
    expect(row.error_count).toBe(0);
    expect(row.etag).toBe('"v1"');
    expect(row.last_modified).toBe(serverLastModified);
    expect(Date.parse(row.last_fetched_at as string)).toBeGreaterThan(Date.parse(lastFetched));
    expect(fake.calls.some((call) => call.op === 'upsert')).toBe(false);
  });

  it('imports new items, skips ones already stored and records the feed as ok', async () => {
    const tables = baseTables(feed({ last_fetched_at: isoDaysAgo(1), last_status: 'ok' }));
    tables.news_items.push({
      id: 'existing-1',
      org_id: ORG_ID,
      slug: 'already-here',
      rss_guid: 'one',
      headline: 'One',
    });
    const fake = createFakeAdmin(tables);
    stubFetch({
      [FEED_URL]: () =>
        new Response(
          rssBody([
            { guid: 'one', title: 'One' },
            { guid: 'two', title: 'Two & more' },
            { guid: 'two', title: 'Two & more' },
            { guid: 'three', title: 'Three' },
          ]),
          {
            status: 200,
            headers: {
              etag: '"v2"',
              'last-modified': 'Mon, 26 Oct 2026 22:05:00 GMT',
              'content-type': 'application/rss+xml',
            },
          },
        ),
    });

    const { body } = await run(fake);
    expect(body).toMatchObject({ feeds: 1, fetched: 1, notModified: 0, inserted: 2, failed: 0 });

    // One statement for the new items that skips a key the database already holds.
    const writes = newsWrites(fake);
    expect(writes).toHaveLength(1);
    expect(writes[0]).toMatchObject({
      op: 'upsert',
      options: { onConflict: 'org_id,rss_guid', ignoreDuplicates: true },
    });
    expect(RSS_CONFLICT_COLUMNS).toBe('org_id,rss_guid');
    expect((writes[0].payload as Row[]).map((row) => row.rss_guid)).toEqual(['two', 'three']);

    const imported = fake.tables.news_items.filter((row) => row.id !== 'existing-1');
    expect(imported.map((row) => row.rss_guid)).toEqual(['two', 'three']);
    expect(imported[0]).toMatchObject({
      org_id: ORG_ID,
      headline: 'Two & more',
      excerpt: 'About Two & more.',
      url: 'https://harbor.example.org/news/two',
      external: true,
      source: 'rss',
      status: 'published',
      category: 'Food, housing and crisis',
    });
    expect(fake.tables.news_items.filter((row) => row.rss_guid === 'one')).toHaveLength(1);

    const row = fake.tables.rss_feeds[0];
    expect(row).toMatchObject({
      last_status: 'ok',
      etag: '"v2"',
      last_modified: 'Mon, 26 Oct 2026 22:05:00 GMT',
      error_count: 0,
    });
  });

  it('skips an item another run stored after the keys were read', async () => {
    const tables = baseTables(feed({ last_fetched_at: isoDaysAgo(1), last_status: 'ok' }));
    tables.news_items.push({
      id: 'raced-1',
      org_id: ORG_ID,
      slug: 'raced-in',
      rss_guid: 'one',
      headline: 'One',
    });
    const fake = createFakeAdmin(tables, { staleKeys: true });
    stubFetch({
      [FEED_URL]: () =>
        new Response(
          rssBody([
            { guid: 'one', title: 'One' },
            { guid: 'two', title: 'Two' },
          ]),
        ),
    });

    const { body } = await run(fake);
    expect(body).toMatchObject({ fetched: 1, inserted: 1, failed: 0 });
    expect(newsWrites(fake)).toHaveLength(1);
    expect(fake.tables.news_items.filter((row) => row.rss_guid === 'one')).toHaveLength(1);
    expect(fake.tables.news_items.filter((row) => row.rss_guid === 'two')).toHaveLength(1);

    // The next hour sees the same items again and writes nothing.
    const again = await run(fake);
    expect(again.body).toMatchObject({ fetched: 1, inserted: 0, failed: 0 });
    expect(fake.tables.news_items).toHaveLength(2);
  });

  it('keeps the rest of the batch in the same statement when one item was stored in between', async () => {
    const tables = baseTables(feed({ last_fetched_at: isoDaysAgo(1), last_status: 'ok' }));
    tables.news_items.push({
      id: 'raced-1',
      org_id: ORG_ID,
      slug: 'raced-in',
      rss_guid: 'one',
      headline: 'One',
    });
    const fake = createFakeAdmin(tables, { staleKeys: true });
    stubFetch({
      [FEED_URL]: () =>
        new Response(
          rssBody([
            { guid: 'one', title: 'One' },
            { guid: 'two', title: 'Two' },
            { guid: 'three', title: 'Three' },
          ]),
        ),
    });

    const { body } = await run(fake);
    expect(body).toMatchObject({ fetched: 1, inserted: 2, failed: 0 });
    // One upsert carries all three; the stored one is skipped and nothing is retried row by row.
    const writes = newsWrites(fake);
    expect(writes).toHaveLength(1);
    expect((writes[0].payload as Row[]).map((row) => row.rss_guid)).toEqual([
      'one',
      'two',
      'three',
    ]);
    expect(fake.calls.some((call) => call.op === 'insert')).toBe(false);
    expect(fake.tables.news_items.map((row) => row.rss_guid).sort()).toEqual([
      'one',
      'three',
      'two',
    ]);
  });

  it('reports a slug another item holds as a failure of the run, with no row by row retry', async () => {
    const fake = createFakeAdmin(
      baseTables(feed({ last_fetched_at: isoDaysAgo(1), last_status: 'ok' })),
    );
    stubFetch({ [FEED_URL]: () => new Response(rssBody([{ guid: 'one', title: 'One' }])) });
    expect((await run(fake)).body).toMatchObject({ inserted: 1, failed: 0 });
    // The stored item now carries another key, so the next run plans the same slug again.
    fake.tables.news_items[0].rss_guid = 'another-key';
    const before = { ...fake.tables.rss_feeds[0] };
    const okAt = before.last_fetched_at;
    const writesBefore = newsWrites(fake).length;

    const { body } = await run(fake);
    expect(body).toMatchObject({ feeds: 1, fetched: 0, inserted: 0, failed: 1 });
    expect(body.errors).toEqual([
      `${FEED_ID}: Could not insert imported items: duplicate key value`,
    ]);
    expect(newsWrites(fake)).toHaveLength(writesBefore + 1);
    expect(fake.tables.news_items).toHaveLength(1);
    // The status, count and validators stay as the last success wrote them, so the next turn asks
    // the same question; only the turn itself is recorded.
    const row = fake.tables.rss_feeds[0];
    expect(row).toMatchObject({
      last_status: 'ok',
      error_count: 0,
      etag: before.etag,
      last_modified: before.last_modified,
    });
    expect(Date.parse(row.last_fetched_at as string)).toBeGreaterThanOrEqual(
      Date.parse(okAt as string),
    );
    const updates = fake.calls.filter((call) => call.table === 'rss_feeds' && call.op === 'update');
    expect(updates.at(-1)?.payload).toEqual({ last_fetched_at: row.last_fetched_at });
  });

  it('skips items older than 90 days on a first import', async () => {
    const fake = createFakeAdmin(baseTables());
    stubFetch({
      [FEED_URL]: () =>
        new Response(
          rssBody([
            { guid: 'fresh', title: 'Fresh', daysAgo: 3 },
            { guid: 'old', title: 'Old', daysAgo: 120 },
          ]),
        ),
    });
    const { body } = await run(fake);
    expect(body).toMatchObject({ fetched: 1, inserted: 1 });
    expect(fake.tables.news_items.map((row) => row.rss_guid)).toEqual(['fresh']);
  });

  it('resolves relative item links against the feed address, in RSS and in Atom', async () => {
    const atomUrl = 'https://blog.example.org/feeds/atom.xml';
    const atomOrg = '66666666-6666-4666-8666-666666666666';
    const tables = baseTables(feed({ last_fetched_at: isoDaysAgo(1), last_status: 'ok' }));
    tables.organizations.push(organization(atomOrg, 'Blog'));
    tables.memberships.push(membership(atomOrg, 'active'));
    tables.rss_feeds.push(
      feed({
        id: 'feed-atom',
        org_id: atomOrg,
        url: atomUrl,
        last_fetched_at: isoDaysAgo(1),
        last_status: 'ok',
      }),
    );
    const fake = createFakeAdmin(tables);
    const published = new Date(Date.now() - DAY);
    stubFetch({
      [FEED_URL]: () =>
        new Response(`<?xml version="1.0" encoding="UTF-8"?>
          <rss version="2.0"><channel><title>Harbor and Hills</title>
          <link>https://harbor.example.org</link>
          <item><title>Relative post</title><link>/news/relative-post</link>
          <pubDate>${published.toUTCString()}</pubDate></item>
          </channel></rss>`),
      [atomUrl]: () =>
        new Response(`<?xml version="1.0" encoding="UTF-8"?>
          <feed xmlns="http://www.w3.org/2005/Atom"><title>Blog</title>
          <entry><title>Atom post</title><link href="/blog/post"/>
          <id>tag:blog.example.org,2026:post-1</id>
          <published>${published.toISOString()}</published>
          <summary>About the post.</summary></entry></feed>`),
    });

    const { body } = await run(fake);
    expect(body).toMatchObject({ feeds: 2, fetched: 2, inserted: 2, failed: 0 });
    const urls = Object.fromEntries(fake.tables.news_items.map((row) => [row.headline, row.url]));
    expect(urls).toEqual({
      'Relative post': 'https://feeds.example.org/news/relative-post',
      'Atom post': 'https://blog.example.org/blog/post',
    });
  });

  it('sends the stored Last-Modified after a failed run, so changes before the failure still import', async () => {
    // A server that answers by Last-Modified only. The last import stored its Last-Modified; the
    // feed changed after that import and before the failed run.
    const storedLastModified = new Date(Date.now() - 2 * DAY).toUTCString();
    const lastModified = new Date(Date.now() - 0.75 * DAY).toUTCString();
    const fake = createFakeAdmin(
      baseTables(
        feed({
          etag: null,
          last_modified: storedLastModified,
          last_fetched_at: isoDaysAgo(0.5),
          last_status: 'error: HTTP 500',
          error_count: 1,
        }),
      ),
    );
    const { requests } = stubFetch({
      [FEED_URL]: (headers) => {
        const since = headers['if-modified-since'];
        if (since && Date.parse(since) >= Date.parse(lastModified)) {
          return new Response(null, { status: 304 });
        }
        return new Response(rssBody([{ guid: 'between', title: 'Between' }]), {
          headers: { 'last-modified': lastModified },
        });
      },
    });

    const { body } = await run(fake);
    expect(requests[0].headers['if-modified-since']).toBe(storedLastModified);
    expect(body).toMatchObject({ fetched: 1, notModified: 0, inserted: 1, failed: 0 });
    expect(fake.tables.news_items.map((row) => row.rss_guid)).toEqual(['between']);
    expect(fake.tables.rss_feeds[0]).toMatchObject({
      last_status: 'ok',
      error_count: 0,
      last_modified: lastModified,
    });
  });

  it('imports an item a feed server with a slower clock stamped just after the last fetch', async () => {
    // The skew case: our run at 12:00 reads the feed, whose server says Last-Modified 11:00. Ten
    // seconds later the feed gains an item, which the server, 30 seconds behind, stamps 11:59:40.
    // Asking "modified since 12:00" by our clock would get a 304 and miss it.
    const base = Date.parse('2026-10-28T12:00:00Z');
    let serverLastModified = new Date(base - 3600_000).toUTCString();
    let items: Array<{ guid: string; title: string; daysAgo?: number }> = [
      { guid: 'a', title: 'A' },
    ];
    const fake = createFakeAdmin(baseTables());
    const sent: Array<string | undefined> = [];
    const fetchMock = vi.fn(async (_input: string | URL | Request, init?: RequestInit) => {
      const since = (init?.headers as Record<string, string>)['if-modified-since'];
      sent.push(since);
      // Apache style: 304 when the feed is not newer than the date asked about.
      if (since && Date.parse(serverLastModified) <= Date.parse(since)) {
        return new Response(null, { status: 304 });
      }
      return new Response(rssBody(items), { headers: { 'last-modified': serverLastModified } });
    });
    const runAt = (at: number) =>
      runRssImport({
        admin: fake.admin as unknown as AdminSupabaseClient,
        now: () => new Date(at),
        log: () => undefined,
        fetchOptions: {
          fetch: fetchMock as unknown as typeof fetch,
          lookup: async () => ['93.184.216.34'],
        },
      });

    expect(await runAt(base)).toMatchObject({ fetched: 1, inserted: 1 });
    items = [{ guid: 'b', title: 'B', daysAgo: 0 }, ...items];
    serverLastModified = new Date(base - 20_000).toUTCString();
    expect(await runAt(base + 3600_000)).toMatchObject({ fetched: 1, notModified: 0, inserted: 1 });
    expect(sent).toEqual([undefined, new Date(base - 3600_000).toUTCString()]);
    expect(fake.tables.news_items.map((row) => row.rss_guid).sort()).toEqual(['a', 'b']);
    expect(fake.tables.rss_feeds[0].last_modified).toBe(serverLastModified);
  });

  it('clears the stored Last-Modified when the server stops sending one', async () => {
    const fake = createFakeAdmin(
      baseTables(
        feed({
          last_modified: 'Mon, 26 Oct 2026 22:05:00 GMT',
          last_fetched_at: isoDaysAgo(1),
          last_status: 'ok',
        }),
      ),
    );
    stubFetch({ [FEED_URL]: () => new Response(rssBody([{ guid: 'one', title: 'One' }])) });
    const { body } = await run(fake);
    expect(body).toMatchObject({ fetched: 1, inserted: 1 });
    expect(fake.tables.rss_feeds[0].last_modified).toBeNull();
  });

  it('reads and writes rss_feeds.last_modified as a column of its own', async () => {
    const fake = createFakeAdmin(
      baseTables(
        feed({
          etag: '"v1"',
          last_modified: 'Mon, 26 Oct 2026 22:05:00 GMT',
          last_fetched_at: isoDaysAgo(1),
          last_status: 'ok',
        }),
      ),
    );
    stubFetch({
      [FEED_URL]: () =>
        new Response(rssBody([{ guid: 'one', title: 'One' }]), {
          headers: { etag: '"v2"', 'last-modified': 'Tue, 27 Oct 2026 09:41:12 GMT' },
        }),
    });
    const { body } = await run(fake);
    expect(body).toMatchObject({ fetched: 1, inserted: 1, failed: 0 });
    expect(feedReads(fake)[0].columns).toMatch(/(^|, )last_modified(,|$)/);
    const update = fake.calls.find((call) => call.table === 'rss_feeds' && call.op === 'update');
    expect(update?.payload).toMatchObject({
      etag: '"v2"',
      last_modified: 'Tue, 27 Oct 2026 09:41:12 GMT',
    });
  });

  it('writes no last_modified on a 304 or a failure, so the stored value stays', async () => {
    const stored = 'Mon, 26 Oct 2026 22:05:00 GMT';
    const tables = memberTables(2, () => ({
      last_modified: stored,
      last_fetched_at: isoDaysAgo(1),
      last_status: 'ok',
    }));
    const fake = createFakeAdmin(tables);
    stubFetch({
      [memberFeedUrl(0)]: () => new Response(null, { status: 304 }),
      [memberFeedUrl(1)]: () => new Response('down', { status: 500 }),
    });
    const { body } = await run(fake);
    expect(body).toMatchObject({ feeds: 2, notModified: 1, failed: 1 });
    const updates = fake.calls.filter((call) => call.table === 'rss_feeds' && call.op === 'update');
    expect(updates).toHaveLength(2);
    for (const update of updates) expect(update.payload).not.toHaveProperty('last_modified');
    expect(fake.tables.rss_feeds.map((row) => row.last_modified)).toEqual([stored, stored]);
  });

  it('answers 500 naming the column, before any fetch or write, when last_modified is missing', async () => {
    // A database that has not run 20261028000400_followups.sql: the read fails loudly instead of
    // importing without If-Modified-Since.
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const fake = createFakeAdmin(baseTables(), { missingColumn: 'last_modified' });
    const { fetchMock } = stubFetch({
      [FEED_URL]: () => new Response(rssBody([{ guid: 'one', title: 'One' }])),
    });
    const { response, body } = await run(fake);
    expect(response.status).toBe(500);
    expect(body).toEqual({
      ok: false,
      error: 'Could not read rss_feeds: column rss_feeds.last_modified does not exist',
    });
    expect(fetchMock).not.toHaveBeenCalled();
    expect(fake.calls.filter((call) => call.op !== 'select')).toEqual([]);
    error.mockRestore();
  });

  it('asks If-Modified-Since only with the Last-Modified the feed server sent, as it sent it', () => {
    const stored = 'Tue, 27 Oct 2026 09:41:12 GMT';
    expect(ifModifiedSince({ last_modified: stored })).toBe(stored);
    expect(ifModifiedSince({ last_modified: '  ' + stored + ' ' })).toBe(stored);
    // Nothing stored, or a value that could not be a header: no header at all.
    expect(ifModifiedSince({ last_modified: null })).toBeNull();
    expect(ifModifiedSince({ last_modified: '' })).toBeNull();
    expect(ifModifiedSince({ last_modified: 'Tue\r\nX-Injected: 1' })).toBeNull();
    expect(ifModifiedSince({ last_modified: 'x'.repeat(101) })).toBeNull();
    // The row read carries the column, null when nothing is stored.
    expect(
      toMemberFeed({ id: FEED_ID, org_id: ORG_ID, url: FEED_URL, last_modified: stored }),
    ).toMatchObject({ last_modified: stored });
    expect(
      toMemberFeed({ id: FEED_ID, org_id: ORG_ID, url: FEED_URL, last_modified: null }),
    ).toMatchObject({ last_modified: null });
    // What a run that read the whole feed stores: the server's value, or null so it is not resent.
    expect(lastModifiedToStore(stored)).toBe(stored);
    expect(lastModifiedToStore(` ${stored} `)).toBe(stored);
    expect(lastModifiedToStore(null)).toBeNull();
    expect(lastModifiedToStore(undefined)).toBeNull();
    expect(lastModifiedToStore('   ')).toBeNull();
    expect(lastModifiedToStore('x'.repeat(101))).toBeNull();
  });

  it('imports nothing for an organization whose profile is hidden by its IRS status', async () => {
    const tables = baseTables(feed({ last_fetched_at: isoDaysAgo(1), last_status: 'ok' }));
    tables.organizations[0].irs_status = 'revoked';
    const fake = createFakeAdmin(tables);
    const { fetchMock } = stubFetch({
      [FEED_URL]: () => new Response(rssBody([{ guid: 'one', title: 'One' }])),
    });
    const { body } = await run(fake);
    expect(body).toMatchObject({ feeds: 0, skipped: 1, inserted: 0, failed: 0 });
    expect(fetchMock).not.toHaveBeenCalled();
    expect(fake.tables.news_items).toHaveLength(0);
  });

  it('imports nothing for an organization an admin hid or merged into another', async () => {
    const merged = '55555555-5555-4555-8555-555555555555';
    const tables = baseTables(feed({ last_fetched_at: isoDaysAgo(1), last_status: 'ok' }));
    tables.organizations[0].admin_hidden = true;
    tables.organizations.push(
      organization(merged, 'Merged duplicate', { admin_hidden: true, merged_into: ORG_ID }),
    );
    tables.rss_feeds.push(
      feed({ id: 'feed-merged', org_id: merged, url: 'https://feeds.example.org/merged.xml' }),
    );
    tables.memberships.push(membership(merged, 'active'));
    const fake = createFakeAdmin(tables);
    const { fetchMock } = stubFetch({
      [FEED_URL]: () => new Response(rssBody([{ guid: 'one', title: 'One' }])),
    });
    const { body } = await run(fake);
    expect(body).toMatchObject({ feeds: 0, skipped: 2, inserted: 0, failed: 0 });
    expect(fetchMock).not.toHaveBeenCalled();
    expect(fake.tables.news_items).toHaveLength(0);
  });

  it('imports for a profile only while it is active and not hidden by an admin', () => {
    const raw = (organizations: unknown) =>
      toMemberFeed({ id: FEED_ID, org_id: ORG_ID, url: FEED_URL, organizations });
    const org = { name: 'Harbor', cause_areas: [], claimed_by: null, irs_status: 'active' };
    const shown = raw([{ ...org, admin_hidden: false }]);
    expect(shown?.organization?.admin_hidden).toBe(false);
    expect(hasPublicProfile(shown!)).toBe(true);
    expect(hasPublicProfile(raw({ ...org, admin_hidden: true })!)).toBe(false);
    expect(hasPublicProfile(raw({ ...org, irs_status: 'unknown', admin_hidden: false })!)).toBe(
      false,
    );
    // A row that does not say it is shown is read as hidden.
    expect(hasPublicProfile(raw(org)!)).toBe(false);
    expect(hasPublicProfile(raw(null)!)).toBe(false);
  });

  it('counts an insert refused for another reason as a failure and records only the turn', async () => {
    const lastFetched = isoDaysAgo(1);
    const stored = 'Mon, 26 Oct 2026 22:05:00 GMT';
    const fake = createFakeAdmin(
      baseTables(
        feed({
          last_fetched_at: lastFetched,
          last_status: 'ok',
          error_count: 0,
          etag: '"v1"',
          last_modified: stored,
        }),
      ),
      { failInsert: true },
    );
    stubFetch({
      [FEED_URL]: () =>
        new Response(rssBody([{ guid: 'one', title: 'One' }]), {
          headers: { etag: '"v2"', 'last-modified': 'Tue, 27 Oct 2026 09:41:12 GMT' },
        }),
    });
    const { body } = await run(fake);
    expect(body).toMatchObject({ feeds: 1, fetched: 0, failed: 1, inserted: 0 });
    expect(body.errors).toEqual([
      `${FEED_ID}: Could not insert imported items: null value in column`,
    ]);
    // Not the feed's fault: no error is counted and the validators of the last full read stay.
    const row = fake.tables.rss_feeds[0];
    expect(row).toMatchObject({
      last_status: 'ok',
      error_count: 0,
      etag: '"v1"',
      last_modified: stored,
    });
    expect(Date.parse(row.last_fetched_at as string)).toBeGreaterThan(Date.parse(lastFetched));
  });

  it("passes an organization's turn to its next feed while a database write keeps failing", async () => {
    // One organization with two feeds, the news_items write refused every time. Before, the feed
    // that waited longest stayed first and the other never ran.
    const hour = 3600_000;
    const base = Math.floor(Date.now() / 1000) * 1000;
    const urlA = 'https://feeds.example.org/a.xml';
    const urlB = 'https://feeds.example.org/b.xml';
    const tables = baseTables(
      feed({
        id: 'feed-a',
        url: urlA,
        last_fetched_at: new Date(base - 48 * hour).toISOString(),
        last_status: 'ok',
      }),
    );
    tables.rss_feeds.push(
      feed({
        id: 'feed-b',
        url: urlB,
        last_fetched_at: new Date(base - 24 * hour).toISOString(),
        last_status: 'ok',
      }),
    );
    const fake = createFakeAdmin(tables, { failInsert: true });
    const fetched: string[] = [];
    const fetchMock = vi.fn(async (input: string | URL | Request) => {
      fetched.push(String(input));
      return new Response(rssBody([{ guid: 'one', title: 'One' }]));
    });
    const runAt = (at: number) =>
      runRssImport({
        admin: fake.admin as unknown as AdminSupabaseClient,
        now: () => new Date(at),
        log: () => undefined,
        fetchOptions: {
          fetch: fetchMock as unknown as typeof fetch,
          lookup: async () => ['93.184.216.34'],
        },
      });

    for (const hours of [0, 1, 2, 3]) {
      expect(await runAt(base + hours * hour)).toMatchObject({
        feeds: 1,
        failed: 1,
        extraFeeds: 1,
        inserted: 0,
      });
    }
    expect(fetched).toEqual([urlA, urlB, urlA, urlB]);
    expect(fake.tables.rss_feeds.map((row) => row.error_count)).toEqual([0, 0]);
  });

  it('records a failure by raising error_count and keeping the feed running', async () => {
    const fake = createFakeAdmin(
      baseTables(
        feed({ last_fetched_at: isoDaysAgo(1), last_status: 'error: HTTP 500', error_count: 3 }),
      ),
    );
    stubFetch({ [FEED_URL]: () => new Response('down', { status: 500 }) });

    const { response, body } = await run(fake);
    expect(response.status).toBe(200);
    expect(body).toMatchObject({ feeds: 1, fetched: 0, failed: 1, paused: 0, inserted: 0 });
    expect(body.errors).toEqual([`${FEED_ID}: HTTP 500`]);
    expect(fake.tables.rss_feeds[0]).toMatchObject({
      error_count: 4,
      last_status: 'error: HTTP 500',
    });
    expect(mocks.sendEmail).not.toHaveBeenCalled();
  });

  it('counts a document that is not a feed as a failure', async () => {
    const fake = createFakeAdmin(baseTables());
    stubFetch({ [FEED_URL]: () => new Response('<html><body>Not a feed</body></html>') });
    const { body } = await run(fake);
    expect(body).toMatchObject({ failed: 1, fetched: 0 });
    expect(fake.tables.rss_feeds[0].error_count).toBe(1);
    expect(String(fake.tables.rss_feeds[0].last_status)).toMatch(/^error: /);
  });

  it('pauses a feed on its tenth failure and emails the claimant exactly once', async () => {
    const fake = createFakeAdmin(
      baseTables(
        feed({ last_fetched_at: isoDaysAgo(1), last_status: 'error: HTTP 500', error_count: 9 }),
      ),
    );
    const { fetchMock } = stubFetch({ [FEED_URL]: () => new Response('down', { status: 500 }) });

    const first = await run(fake);
    expect(first.body).toMatchObject({ feeds: 1, failed: 1, paused: 1 });
    expect(fake.tables.rss_feeds[0]).toMatchObject({
      error_count: 10,
      last_status: 'paused: HTTP 500',
    });
    expect(mocks.sendEmail).toHaveBeenCalledTimes(1);
    const email = mocks.sendEmail.mock.calls[0][0];
    expect(email.to).toBe(CLAIMANT_EMAIL);
    expect(email.subject).toBe('Your RSS feed is paused');
    expect(email.text).toContain(FEED_URL);
    expect(email.text).toContain('Harbor & Hills Shelter');
    expect(email.text).toContain('/dashboard');

    const second = await run(fake);
    expect(second.body).toMatchObject({ feeds: 0, failed: 0, paused: 0, skipped: 1 });
    expect(mocks.sendEmail).toHaveBeenCalledTimes(1);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('fetches only feeds of organizations in good standing, inside the 14 day grace', async () => {
    const ids = {
      active: ORG_ID,
      canceled: '11111111-1111-4111-8111-111111111111',
      lapsed: '22222222-2222-4222-8222-222222222222',
      grace: '33333333-3333-4333-8333-333333333333',
      none: '44444444-4444-4444-8444-444444444444',
    };
    const url = (name: string) => `https://feeds.example.org/${name}.xml`;
    const tables: Tables = {
      rss_feeds: Object.entries(ids).map(([name, orgId], index) =>
        feed({ id: `feed-${index}`, org_id: orgId, url: url(name) }),
      ),
      organizations: Object.entries(ids).map(([name, orgId]) => organization(orgId, name)),
      memberships: [
        membership(ids.active, 'active'),
        membership(ids.canceled, 'canceled'),
        membership(ids.lapsed, 'past_due', 20),
        membership(ids.grace, 'past_due', 2),
      ],
      news_items: [],
      profiles: [],
    };
    const fake = createFakeAdmin(tables);
    const notModified = () => new Response(null, { status: 304 });
    const { requests } = stubFetch(
      Object.fromEntries(Object.keys(ids).map((name) => [url(name), notModified])),
    );

    const { body } = await run(fake);
    expect(body).toMatchObject({ feeds: 2, notModified: 2, skipped: 3, deferred: 0 });
    expect(requests.map((request) => request.url).sort()).toEqual([url('active'), url('grace')]);
  });

  it('takes the 60 feeds fetched longest ago, never-fetched first, and leaves the rest', async () => {
    const tables = memberTables(65, (index) => ({
      // Feed 64 has never been fetched; the others were fetched index hours ago.
      last_fetched_at: index === 64 ? null : new Date(Date.now() - index * 3600_000).toISOString(),
      last_status: 'ok',
    }));
    const fake = createFakeAdmin(tables);
    const { requests } = stubNotModified(tables);

    const { body } = await run(fake);
    expect(body).toMatchObject({ feeds: 60, notModified: 60, extraFeeds: 0, deferred: 5 });
    expect(requests[0].url).toBe(memberFeedUrl(64));
    expect(requests[1].url).toBe(memberFeedUrl(63));
    const fetched = new Set(requests.map((request) => request.url));
    for (const index of [0, 1, 2, 3, 4]) expect(fetched.has(memberFeedUrl(index))).toBe(false);
  });

  it.each([
    {
      total: 2150,
      maxRows: 1000,
      pages: [
        [0, 999, 1000],
        [1000, 1999, 1000],
        [2000, 2999, 150],
      ],
    },
    {
      total: 2000,
      maxRows: 1000,
      pages: [
        [0, 999, 1000],
        [1000, 1999, 1000],
        [2000, 2999, 0],
      ],
    },
    {
      // A project whose max rows is set below the page size: the first page is cut, not the end.
      total: 1050,
      maxRows: 400,
      pages: [
        [0, 999, 400],
        [400, 1399, 400],
        [800, 1799, 250],
      ],
    },
    {
      total: 3,
      maxRows: 1000,
      pages: [
        [0, 999, 3],
        [3, 1002, 0],
      ],
    },
  ])(
    'reads all $total feeds in id order, a page at a time, under max rows of $maxRows',
    async ({ total, maxRows, pages }) => {
      // Every feed was fetched an hour ago but the one with the last id, which never was: it goes
      // first only when the read reaches the last page.
      const hourAgo = new Date(Date.now() - 3600_000).toISOString();
      const tables = memberTables(total, (index) => ({
        last_fetched_at: index === total - 1 ? null : hourAgo,
        last_status: 'ok',
      }));
      const fake = createFakeAdmin(tables, { maxRows });
      const { requests } = stubNotModified(tables);

      const { body } = await run(fake);
      const reads = feedReads(fake);
      expect(reads.map((call) => [...(call.range ?? []), call.returned])).toEqual(pages);
      expect(reads.every((call) => call.order === 'id')).toBe(true);
      const fetchedCount = Math.min(total, FEEDS_PER_RUN);
      expect(body).toMatchObject({
        feeds: fetchedCount,
        notModified: fetchedCount,
        skipped: 0,
        extraFeeds: 0,
        deferred: total - fetchedCount,
      });
      expect(requests[0].url).toBe(memberFeedUrl(total - 1));
    },
  );

  it('gives an organization one feed a run however many rows it holds', async () => {
    // One member holds 100 feed rows that were never fetched; five others hold one each, fetched
    // an hour ago. Before, the 100 rows took all 60 places and the five waited.
    const hourAgo = new Date(Date.now() - 3600_000).toISOString();
    const tables = memberTables(5, () => ({ last_fetched_at: hourAgo, last_status: 'ok' }));
    const many = '99999999-9999-4999-8999-999999999999';
    const manyUrl = (index: number) => `https://many.example.org/${pad(index)}.xml`;
    tables.organizations.push(organization(many, 'Many feeds'));
    tables.memberships.push(membership(many, 'active'));
    for (let index = 0; index < 100; index++) {
      tables.rss_feeds.push(feed({ id: `many-${pad(index)}`, org_id: many, url: manyUrl(index) }));
    }
    const fake = createFakeAdmin(tables);
    const { requests } = stubNotModified(tables);

    const first = await run(fake);
    expect(first.body).toMatchObject({ feeds: 6, notModified: 6, extraFeeds: 99, deferred: 0 });
    expect(requests.map((request) => request.url)).toEqual([
      manyUrl(0),
      ...[0, 1, 2, 3, 4].map(memberFeedUrl),
    ]);

    // The next hour the member's next feed waits longest and again takes one place.
    const second = await run(fake);
    expect(second.body).toMatchObject({ feeds: 6, extraFeeds: 99, deferred: 0 });
    expect(requests.slice(6).map((request) => request.url)).toEqual([
      manyUrl(1),
      ...[0, 1, 2, 3, 4].map(memberFeedUrl),
    ]);
  });

  it('counts one place per organization before the cap of 60', async () => {
    // 70 organizations with two never-fetched feeds each: 60 organizations go, one feed each.
    const tables = memberTables(70);
    for (let index = 0; index < 70; index++) {
      tables.rss_feeds.push(
        feed({
          id: `second-${pad(index)}`,
          org_id: `org-${pad(index)}`,
          url: `https://second.example.org/${pad(index)}.xml`,
        }),
      );
    }
    const fake = createFakeAdmin(tables);
    const { requests } = stubNotModified(tables);
    const { body } = await run(fake);
    expect(body).toMatchObject({ feeds: 60, skipped: 0, extraFeeds: 70, deferred: 10 });
    const orgs = requests.map((request) => request.url.match(/(\d{5})\.xml$/)?.[1]);
    expect(new Set(orgs).size).toBe(60);
  });

  it("takes an organization's next feed when its longest waiting one is paused", async () => {
    const tables = baseTables(
      feed({ last_fetched_at: isoDaysAgo(3), last_status: 'paused: HTTP 500', error_count: 10 }),
    );
    const second = 'https://feeds.example.org/second.xml';
    const third = 'https://feeds.example.org/third.xml';
    tables.rss_feeds.push(
      feed({ id: 'feed-second', url: second, last_fetched_at: isoDaysAgo(2), last_status: 'ok' }),
      feed({ id: 'feed-third', url: third, last_fetched_at: isoDaysAgo(1), last_status: 'ok' }),
    );
    const fake = createFakeAdmin(tables);
    const { requests } = stubNotModified(tables);
    const { body } = await run(fake);
    expect(body).toMatchObject({ feeds: 1, skipped: 1, extraFeeds: 1, deferred: 0 });
    expect(requests.map((request) => request.url)).toEqual([second]);
  });
});

describe('runRssImport', () => {
  const lookup = async () => ['93.184.216.34'];

  it('keeps the first feed of each organization in the order given', () => {
    const at = (id: string, orgId: string) =>
      toMemberFeed({ id, org_id: orgId, url: `https://feeds.example.org/${id}.xml` }) as MemberFeed;
    const feeds = [
      at('c', 'one'),
      at('a', 'two'),
      at('b', 'one'),
      at('d', 'three'),
      at('e', 'two'),
    ];
    expect(firstFeedPerOrganization(feeds).map((feed) => feed.id)).toEqual(['c', 'a', 'd']);
    expect(firstFeedPerOrganization([])).toEqual([]);
  });

  it('starts no feed once the time budget has passed and leaves the rest for the next run', async () => {
    const tables = memberTables(4);
    const fake = createFakeAdmin(tables);
    const fetchMock = vi.fn(async () => new Response(null, { status: 304 }));
    // Every call to now() moves the clock a minute; the budget is two and a half minutes.
    let clock = Date.parse('2026-10-28T12:00:00Z');
    const now = () => new Date((clock += 60_000));
    const log = vi.fn();

    const result = await runRssImport({
      admin: fake.admin as unknown as AdminSupabaseClient,
      now,
      log,
      timeBudgetMs: 150_000,
      fetchOptions: { fetch: fetchMock as unknown as typeof fetch, lookup },
    });
    expect(result).toMatchObject({
      feeds: 1,
      notModified: 1,
      deferred: 3,
      deferredByTimeBudget: 3,
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(log).toHaveBeenCalledWith('time budget reached; 3 feeds left for the next run');
  });

  it("keeps the server's Last-Modified through a failure and takes the new one on recovery", async () => {
    const hour = 3600_000;
    const base = Math.floor(Date.now() / 1000) * 1000;
    const storedLastModified = new Date(base - 5 * hour).toUTCString();
    const recoveredLastModified = new Date(base - 90 * 60_000).toUTCString();
    const fake = createFakeAdmin(
      baseTables(
        feed({
          last_fetched_at: new Date(base - 3 * hour).toISOString(),
          last_status: 'ok',
          last_modified: storedLastModified,
        }),
      ),
    );
    const sent: Array<string | undefined> = [];
    let down = true;
    const fetchMock = vi.fn(async (_input: string | URL | Request, init?: RequestInit) => {
      sent.push((init?.headers as Record<string, string>)['if-modified-since']);
      return down
        ? new Response('down', { status: 500 })
        : new Response(rssBody([{ guid: 'one', title: 'One' }]), {
            headers: { 'last-modified': recoveredLastModified },
          });
    });
    const runAt = (at: Date) =>
      runRssImport({
        admin: fake.admin as unknown as AdminSupabaseClient,
        now: () => at,
        log: () => undefined,
        fetchOptions: { fetch: fetchMock as unknown as typeof fetch, lookup },
      });

    // The failed run sends the stored value and keeps it; no run ever sends its own time.
    expect(await runAt(new Date(base - 2 * hour))).toMatchObject({ failed: 1 });
    expect(fake.tables.rss_feeds[0].last_modified).toBe(storedLastModified);
    down = false;
    expect(await runAt(new Date(base - hour))).toMatchObject({ fetched: 1, failed: 0 });
    expect(await runAt(new Date(base))).toMatchObject({ fetched: 1, failed: 0 });
    expect(sent).toEqual([storedLastModified, storedLastModified, recoveredLastModified]);
  });

  it('counts a failed database write once and leaves error_count alone', async () => {
    const fake = createFakeAdmin(
      baseTables(feed({ last_fetched_at: isoDaysAgo(1), last_status: 'ok', error_count: 2 })),
      { failFeedUpdate: true },
    );
    const log = vi.fn();
    const result = await runRssImport({
      admin: fake.admin as unknown as AdminSupabaseClient,
      log,
      fetchOptions: {
        fetch: (async () => new Response(null, { status: 304 })) as unknown as typeof fetch,
        lookup,
      },
    });
    expect(result).toMatchObject({ feeds: 1, failed: 1, notModified: 0 });
    expect(result.errors).toEqual([`${FEED_ID}: Could not update the feed: write refused`]);
    expect(fake.tables.rss_feeds[0].error_count).toBe(2);
    // Recording the turn is tried too; when that write is refused as well it is only logged.
    const updates = fake.calls.filter((call) => call.table === 'rss_feeds' && call.op === 'update');
    expect(updates).toHaveLength(2);
    expect(Object.keys(updates[1].payload as Row)).toEqual(['last_fetched_at']);
    expect(log).toHaveBeenCalledWith(
      `feed ${FEED_ID}: Could not record the feed's turn: write refused`,
    );
  });

  it('pauses a feed whose organization has no claimant without sending anything', async () => {
    const tables = baseTables(
      feed({ last_fetched_at: isoDaysAgo(1), last_status: 'error: HTTP 500', error_count: 9 }),
    );
    tables.organizations[0].claimed_by = null;
    const fake = createFakeAdmin(tables);
    const log = vi.fn();
    const send = vi.fn();
    const result = await runRssImport({
      admin: fake.admin as unknown as AdminSupabaseClient,
      log,
      send,
      fetchOptions: {
        fetch: (async () => new Response('down', { status: 503 })) as unknown as typeof fetch,
        lookup,
      },
    });
    expect(result).toMatchObject({ failed: 1, paused: 1 });
    expect(send).not.toHaveBeenCalled();
    expect(log).toHaveBeenCalledWith(
      `feed ${FEED_ID} paused; the organization has no claimant to email`,
    );
  });
});

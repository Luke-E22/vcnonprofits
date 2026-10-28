// The four scheduled jobs with their dependencies injected: the client, the environment, the
// clock and fetch. The cron route tests under src/app/api/cron run the same jobs end to end.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  runRssImport: vi.fn(),
  runImport: vi.fn(),
  sendAdminDigest: vi.fn(),
}));

vi.mock('server-only', () => ({}));
vi.mock('./rss-import', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./rss-import')>()),
  runRssImport: mocks.runRssImport,
}));
vi.mock('@/lib/irs/run-import', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/irs/run-import')>()),
  runImport: mocks.runImport,
}));
vi.mock('@/lib/admin/digest', () => ({ sendAdminDigest: mocks.sendAdminDigest }));

import { fakeSupabase } from '@/lib/admin/test-helpers';
import { notifyHiddenProfile } from '@/lib/irs/notify';
import { ImportRefusedError, SupabaseImportStore } from '@/lib/irs/run-import';
import type { AdminSupabaseClient } from '@/lib/supabase/admin';

import {
  claimIrsRefresh,
  EVENT_RETENTION_DAYS,
  IRS_CACHE_DIR,
  IRS_REFRESH_RUNNING_NOTE,
  IRS_REFRESH_RUNNING_WINDOW_MS,
  irsRefreshImportOptions,
  irsRefreshRunIdFrom,
  jobResponse,
  RSS_BACKGROUND_TIME_BUDGET_MS,
  RSS_ROUTE_TIME_BUDGET_MS,
  runAdminDigestJob,
  runIrsRefreshJob,
  runReconcileJob,
  runRssJob,
  supabaseNotConfigured,
} from './index';
import { importLogTable, runRowId } from './test-helpers';

const ADMIN = { tag: 'service role client' } as unknown as AdminSupabaseClient;
const AT = new Date('2026-11-02T11:30:00.000Z');
const clock = () => AT;
const DAY = 24 * 60 * 60 * 1000;

let errorSpy: ReturnType<typeof vi.spyOn>;

beforeEach(() => {
  mocks.runRssImport.mockReset();
  mocks.runImport.mockReset();
  mocks.sendAdminDigest.mockReset();
  errorSpy = vi.spyOn(console, 'error').mockImplementation(() => undefined);
});

afterEach(() => {
  errorSpy.mockRestore();
});

describe('supabaseNotConfigured', () => {
  it('names the variables the environment lacks', () => {
    expect(supabaseNotConfigured('the RSS import', {})).toEqual({
      status: 503,
      body: {
        ok: false,
        error:
          'Supabase is not configured. Set NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY before the RSS import can run.',
      },
    });
    expect(
      supabaseNotConfigured('the IRS refresh', {
        NEXT_PUBLIC_SUPABASE_URL: 'https://x.supabase.co',
      }).body.error,
    ).toBe(
      'Supabase is not configured. Set SUPABASE_SERVICE_ROLE_KEY before the IRS refresh can run.',
    );
    // Both set and still no client: both are named, since one of them must be wrong.
    expect(
      supabaseNotConfigured('the admin digest', {
        NEXT_PUBLIC_SUPABASE_URL: 'https://x.supabase.co',
        SUPABASE_SERVICE_ROLE_KEY: 'key',
      }).body.error,
    ).toMatch(/Set NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY before the admin digest/);
  });

  it('answers 503 from every job without a client, before anything runs', async () => {
    const env = { SUPABASE_SERVICE_ROLE_KEY: 'key' };
    const results = await Promise.all([
      runRssJob({ admin: null, env }),
      runIrsRefreshJob({ admin: null, env }),
      runReconcileJob({ admin: null, env }),
      runAdminDigestJob({ admin: null, env }),
    ]);
    expect(results.map((result) => result.status)).toEqual([503, 503, 503, 503]);
    expect(results.map((result) => result.body.error)).toEqual([
      'Supabase is not configured. Set NEXT_PUBLIC_SUPABASE_URL before the RSS import can run.',
      'Supabase is not configured. Set NEXT_PUBLIC_SUPABASE_URL before the IRS refresh can run.',
      'Supabase is not configured. Set NEXT_PUBLIC_SUPABASE_URL before the Featured reconcile can run.',
      'Supabase is not configured. Set NEXT_PUBLIC_SUPABASE_URL before the admin digest can run.',
    ]);
    expect(mocks.runRssImport).not.toHaveBeenCalled();
    expect(mocks.runImport).not.toHaveBeenCalled();
    expect(mocks.sendAdminDigest).not.toHaveBeenCalled();
  });
});

describe('jobResponse', () => {
  it('answers with the job status and body as JSON', async () => {
    const response = jobResponse({ status: 202, body: { ok: true, n: 1 } });
    expect(response.status).toBe(202);
    expect(response.headers.get('content-type')).toMatch(/application\/json/);
    expect(await response.json()).toEqual({ ok: true, n: 1 });
  });
});

describe('runRssJob', () => {
  const counts = {
    feeds: 2,
    fetched: 1,
    notModified: 1,
    inserted: 3,
    failed: 0,
    paused: 0,
    skipped: 0,
    extraFeeds: 0,
    deferred: 4,
    deferredByTimeBudget: 4,
    errors: [],
  };

  it('gives the route 50 seconds and the background function 14 minutes', () => {
    expect(RSS_ROUTE_TIME_BUDGET_MS).toBe(50_000);
    expect(RSS_BACKGROUND_TIME_BUDGET_MS).toBe(840_000);
  });

  it('runs the import with the route budget by default and reports what it left for the next run', async () => {
    mocks.runRssImport.mockResolvedValue(counts);
    const log = vi.fn();
    const result = await runRssJob({ admin: ADMIN, now: clock, log });
    expect(result).toEqual({
      status: 200,
      body: { ok: true, ...counts, timeBudgetMs: 50_000, ranAt: AT.toISOString() },
    });
    const options = mocks.runRssImport.mock.calls[0][0];
    expect(options.admin).toBe(ADMIN);
    expect(options.timeBudgetMs).toBe(50_000);
    expect(options.now).toBe(clock);
    expect(options.log).toBe(log);
    expect('fetchOptions' in options).toBe(false);
  });

  it('passes a longer budget, fetch and the sender through', async () => {
    mocks.runRssImport.mockResolvedValue(counts);
    const fetchImpl = vi.fn() as unknown as typeof fetch;
    const send = vi.fn();
    const result = await runRssJob({
      admin: ADMIN,
      now: clock,
      timeBudgetMs: RSS_BACKGROUND_TIME_BUDGET_MS,
      fetchOptions: { fetch: fetchImpl },
      send,
      feedsPerRun: 10,
    });
    expect(result.body.timeBudgetMs).toBe(840_000);
    const options = mocks.runRssImport.mock.calls[0][0];
    expect(options.timeBudgetMs).toBe(840_000);
    expect(options.fetchOptions).toEqual({ fetch: fetchImpl });
    expect(options.send).toBe(send);
    expect(options.feedsPerRun).toBe(10);
  });

  it('answers 500 with the reason when the feed list cannot be read', async () => {
    mocks.runRssImport.mockRejectedValue(new Error('Could not read rss_feeds: timeout'));
    expect(await runRssJob({ admin: ADMIN, now: clock })).toEqual({
      status: 500,
      body: { ok: false, error: 'Could not read rss_feeds: timeout' },
    });
    expect(errorSpy).toHaveBeenCalledWith('[rss-import] failed: Could not read rss_feeds: timeout');
  });
});

describe('runIrsRefreshJob', () => {
  const imported = {
    asOf: { month: 'November', year: 2026 },
    counts: { new: 1, updated: 2, dropped: 0 },
    rowsRead: 10,
    kept: 3,
    hidden: [{ ein: '100000001' }],
    summary: { total: 3 },
  };
  const MINUTE = 60 * 1000;

  function withLog(rows: Parameters<typeof importLogTable>[0] = []) {
    const table = importLogTable(rows);
    const fake = fakeSupabase((call) => table.respond(call));
    return { table, fake, admin: fake.client };
  }

  it('runs a fresh refresh with the Supabase store, the notice, the clock and fetch', async () => {
    mocks.runImport.mockResolvedValue(imported);
    const fetchImpl = vi.fn() as unknown as typeof fetch;
    const { admin } = withLog();
    const result = await runIrsRefreshJob({
      admin,
      now: clock,
      fetch: fetchImpl,
      cacheDir: '/tmp/vcn-test-irs',
      log: () => undefined,
    });
    expect(result).toEqual({
      status: 200,
      body: {
        ok: true,
        asOf: { month: 'November', year: 2026 },
        counts: { new: 1, updated: 2, dropped: 0 },
        rowsRead: 10,
        kept: 3,
        hidden: 1,
        organizationsCount: 3,
      },
    });
    const options = mocks.runImport.mock.calls[0][0];
    expect(options).toMatchObject({
      mode: 'refresh',
      dryRun: false,
      fresh: true,
      cacheDir: '/tmp/vcn-test-irs',
      fixturesDir: '/tmp/vcn-test-irs/fixtures',
      now: AT,
      fetchImpl,
      notify: notifyHiddenProfile,
    });
    expect(options.store).toBeInstanceOf(SupabaseImportStore);
  });

  it('downloads to the temporary directory by default', () => {
    const options = irsRefreshImportOptions(ADMIN, { now: AT, log: () => undefined });
    expect(options.cacheDir).toBe(IRS_CACHE_DIR);
    expect('fetchImpl' in options).toBe(false);
  });

  it('answers 500 with the reason when the file is refused or the run fails', async () => {
    const { admin, table } = withLog();
    mocks.runImport.mockRejectedValueOnce(
      new ImportRefusedError('The file keeps 10 organizations, fewer than 90 percent.', 10, 3855),
    );
    expect(await runIrsRefreshJob({ admin, now: clock })).toEqual({
      status: 500,
      body: { ok: false, error: 'The file keeps 10 organizations, fewer than 90 percent.' },
    });
    mocks.runImport.mockRejectedValueOnce(new Error('Download of eo_ca.csv failed: 503'));
    expect((await runIrsRefreshJob({ admin, now: clock })).body.error).toBe(
      'Download of eo_ca.csv failed: 503',
    );
    // Each failed run removed its run row, so the next one could start.
    expect(table.rows).toEqual([]);
  });

  it('marks the run as running in the import log while it goes and removes the mark after', async () => {
    const { admin, fake, table } = withLog();
    mocks.runImport.mockImplementation(async () => {
      expect(table.rows).toEqual([
        {
          id: runRowId(1),
          source: 'irs_bmf',
          started_at: AT.toISOString(),
          finished_at: null,
          counts: null,
          note: IRS_REFRESH_RUNNING_NOTE,
        },
      ]);
      return imported;
    });
    expect((await runIrsRefreshJob({ admin, now: clock, log: () => undefined })).status).toBe(200);
    expect(table.rows).toEqual([]);
    expect(fake.sequence()).toEqual([
      'select import_logs',
      'insert import_logs',
      'select import_logs',
      'delete import_logs',
    ]);
  });

  it('answers 409 and runs nothing while another refresh is running', async () => {
    const running = new Date(AT.getTime() - 5 * MINUTE).toISOString();
    const { admin, table } = withLog([{ id: runRowId(500), started_at: running }]);
    expect(await runIrsRefreshJob({ admin, now: clock })).toEqual({
      status: 409,
      body: {
        ok: false,
        error: `Another refresh, started at ${running}, is still running. This one did not start.`,
        runningSince: running,
      },
    });
    expect(mocks.runImport).not.toHaveBeenCalled();
    // The other run's row is left alone.
    expect(table.rows.map((row) => row.id)).toEqual([runRowId(500)]);
  });

  it('starts over a run row older than the window, a run that stopped, and a finished row', async () => {
    mocks.runImport.mockResolvedValue(imported);
    const stopped = new Date(AT.getTime() - IRS_REFRESH_RUNNING_WINDOW_MS - MINUTE).toISOString();
    const finished = new Date(AT.getTime() - MINUTE).toISOString();
    const { admin, table } = withLog([
      { id: runRowId(501), started_at: stopped },
      { id: runRowId(502), started_at: finished, finished_at: finished },
      { id: runRowId(503), started_at: finished, source: 'rss' },
    ]);
    expect((await runIrsRefreshJob({ admin, now: clock, log: () => undefined })).status).toBe(200);
    expect(IRS_REFRESH_RUNNING_WINDOW_MS).toBe(20 * MINUTE);
    // The stopped run keeps its row, which says it never finished; nothing else is touched.
    expect(table.rows.map((row) => row.id)).toEqual([runRowId(501), runRowId(502), runRowId(503)]);
  });

  it('runs under the run row the Data screen claimed, and removes that row after', async () => {
    mocks.runImport.mockResolvedValue(imported);
    const { admin, fake, table } = withLog([{ id: runRowId(7), started_at: AT.toISOString() }]);
    const result = await runIrsRefreshJob({
      admin,
      now: clock,
      runId: runRowId(7),
      log: () => undefined,
    });
    expect(result.status).toBe(200);
    expect(fake.sequence()).toEqual(['delete import_logs']);
    expect(table.rows).toEqual([]);
  });

  it('answers 500 and runs nothing when the import log cannot be read', async () => {
    const { admin, table } = withLog();
    table.failNext('select', 'permission denied');
    expect(await runIrsRefreshJob({ admin, now: clock })).toEqual({
      status: 500,
      body: { ok: false, error: 'Could not read the import log: permission denied' },
    });
    expect(mocks.runImport).not.toHaveBeenCalled();
  });

  it('keeps the answer of the run when its row cannot be removed', async () => {
    mocks.runImport.mockResolvedValue(imported);
    const { admin, table } = withLog();
    table.failNext('delete', 'timeout');
    expect((await runIrsRefreshJob({ admin, now: clock, log: () => undefined })).status).toBe(200);
    expect(errorSpy).toHaveBeenCalledWith(
      '[irs-refresh] Could not remove the running row from the import log: timeout',
    );
  });
});

describe('claimIrsRefresh', () => {
  it('lets the older of two starts in the same moment keep the claim', async () => {
    const table = importLogTable();
    let selects = 0;
    const fake = fakeSupabase((call) => {
      // A second start writes its row between this start's check and its write.
      if (call.kind === 'query' && call.action === 'select' && ++selects === 2) {
        table.rows.unshift({
          id: runRowId(0),
          source: 'irs_bmf',
          started_at: AT.toISOString(),
          finished_at: null,
          counts: null,
          note: IRS_REFRESH_RUNNING_NOTE,
        });
      }
      return table.respond(call);
    });
    expect(await claimIrsRefresh(fake.client, AT)).toEqual({
      status: 'running',
      startedAt: AT.toISOString(),
    });
    // This start took its own row back; the other start keeps its claim.
    expect(table.rows.map((row) => row.id)).toEqual([runRowId(0)]);
  });

  it('throws when the run row cannot be written', async () => {
    const table = importLogTable();
    table.failNext('insert', 'duplicate key');
    const fake = fakeSupabase((call) => table.respond(call));
    await expect(claimIrsRefresh(fake.client, AT)).rejects.toThrow(
      'Could not write to the import log: duplicate key',
    );
  });
});

describe('irsRefreshRunIdFrom', () => {
  function post(body?: string): Request {
    return new Request(
      'https://vcnonprofits.example.org/.netlify/functions/irs-refresh-background',
      {
        method: 'POST',
        ...(body === undefined ? {} : { body }),
      },
    );
  }

  it('reads the run row id the Data screen sends, and nothing else', async () => {
    expect(await irsRefreshRunIdFrom(post(JSON.stringify({ runId: runRowId(3) })))).toBe(
      runRowId(3),
    );
    expect(await irsRefreshRunIdFrom(post())).toBeUndefined();
    expect(await irsRefreshRunIdFrom(post(''))).toBeUndefined();
    expect(await irsRefreshRunIdFrom(post('not json'))).toBeUndefined();
    expect(await irsRefreshRunIdFrom(post('null'))).toBeUndefined();
    expect(await irsRefreshRunIdFrom(post(JSON.stringify({ runId: 'abc' })))).toBeUndefined();
    expect(await irsRefreshRunIdFrom(post(JSON.stringify({ runId: 7 })))).toBeUndefined();
  });
});

describe('runReconcileJob', () => {
  function fakeAdmin() {
    const lt = vi.fn(async () => ({ count: 2, error: null }));
    const admin = {
      rpc: vi.fn(async () => ({ data: 1, error: null })),
      from: vi.fn((table: string) =>
        table === 'settings'
          ? { delete: () => ({ like: () => ({ lt }) }) }
          : {
              select: () => ({
                eq: async () => ({
                  data: [
                    {
                      status: 'past_due',
                      featured_addon: true,
                      status_changed_at: new Date(AT.getTime() - 3 * DAY).toISOString(),
                    },
                  ],
                  error: null,
                }),
              }),
            },
      ),
    };
    return { admin: admin as unknown as AdminSupabaseClient, lt };
  }

  it('dates the grace and the prune cutoff from the injected clock', async () => {
    const { admin, lt } = fakeAdmin();
    expect(await runReconcileJob({ admin, now: clock })).toEqual({
      status: 200,
      body: {
        ok: true,
        featuredChanged: 1,
        pastDueInGrace: 1,
        pastDuePastGrace: 0,
        eventsPruned: 2,
        ranAt: AT.toISOString(),
      },
    });
    expect(lt).toHaveBeenCalledWith(
      'created_at',
      new Date(AT.getTime() - EVENT_RETENTION_DAYS * DAY).toISOString(),
    );
  });

  it('answers 500 when the client throws', async () => {
    const admin = {
      rpc: vi.fn(async () => {
        throw new Error('socket hang up');
      }),
    } as unknown as AdminSupabaseClient;
    expect(await runReconcileJob({ admin, now: clock })).toEqual({
      status: 500,
      body: { ok: false, error: 'The reconcile failed: socket hang up' },
    });
  });
});

describe('runAdminDigestJob', () => {
  it('sends with the injected clock and keeps the recipient out of the answer', async () => {
    mocks.sendAdminDigest.mockResolvedValue({
      status: 'sent',
      to: 'admin@example.org',
      claims: 2,
      feeds: 5,
    });
    const result = await runAdminDigestJob({ admin: ADMIN, now: clock });
    expect(result).toEqual({
      status: 200,
      body: { ok: true, status: 'sent', claims: 2, feeds: 5, ranAt: AT.toISOString() },
    });
    expect(JSON.stringify(result)).not.toContain('admin@example.org');
    expect(mocks.sendAdminDigest).toHaveBeenCalledWith(ADMIN, { now: AT });
  });

  it('answers 200 for a skipped digest and 500 for a failed one or a failed read', async () => {
    mocks.sendAdminDigest.mockResolvedValueOnce({
      status: 'skipped',
      reason: 'No admin email address is set.',
      claims: 0,
      feeds: 0,
    });
    expect(await runAdminDigestJob({ admin: ADMIN, now: clock })).toMatchObject({
      status: 200,
      body: { ok: true, status: 'skipped', reason: 'No admin email address is set.' },
    });
    mocks.sendAdminDigest.mockResolvedValueOnce({
      status: 'failed',
      error: 'Resend answered 422',
      claims: 1,
      feeds: 0,
    });
    expect(await runAdminDigestJob({ admin: ADMIN, now: clock })).toMatchObject({
      status: 500,
      body: { ok: false, status: 'failed', error: 'Resend answered 422' },
    });
    mocks.sendAdminDigest.mockRejectedValueOnce(new Error('connection reset'));
    expect(await runAdminDigestJob({ admin: ADMIN, now: clock })).toEqual({
      status: 500,
      body: { ok: false, status: 'failed', error: 'connection reset', ranAt: AT.toISOString() },
    });
  });
});

// @vitest-environment node

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));

const runImportMock = vi.hoisted(() => vi.fn());
vi.mock('@/lib/irs/run-import', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/irs/run-import')>()),
  runImport: runImportMock,
}));

const sendEmailMock = vi.hoisted(() => vi.fn());
vi.mock('@/lib/email', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/email')>()),
  sendEmail: sendEmailMock,
}));

// The service role client is the real one only when the two variables are missing (null); with
// them it is a fake whose import_logs holds the run row, so no request leaves the test.
const adminMocks = vi.hoisted(() => ({ client: null as unknown }));
vi.mock('@/lib/supabase/admin', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/supabase/admin')>();
  return {
    ...actual,
    createAdminClient: () => (actual.isServiceRoleConfigured() ? adminMocks.client : null),
  };
});

import { fakeSupabase } from '@/lib/admin/test-helpers';
import { importLogTable } from '@/lib/jobs/test-helpers';
import { notifyHiddenProfile } from '@/lib/irs/notify';
import { SupabaseImportStore, type HiddenOrganization } from '@/lib/irs/run-import';
import * as route from './route';

const { GET, maxDuration, runtime } = route;

const ENV_KEYS = ['CRON_SECRET', 'NEXT_PUBLIC_SUPABASE_URL', 'SUPABASE_SERVICE_ROLE_KEY'] as const;
const original = Object.fromEntries(ENV_KEYS.map((key) => [key, process.env[key]]));

function setEnv(values: Partial<Record<(typeof ENV_KEYS)[number], string>>) {
  for (const key of ENV_KEYS) {
    const value = values[key];
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
}

function request(authorization?: string): Request {
  return new Request('http://localhost:3300/api/cron/irs-refresh', {
    headers: authorization ? { authorization } : {},
  });
}

const COUNTS = {
  new: 3,
  updated: 4_500,
  dropped: 2,
  reviewed: 40,
  skipped_subsection: 300,
  revoked: 1,
  notified: 1,
};

describe('GET /api/cron/irs-refresh', () => {
  let table = importLogTable();

  beforeEach(() => {
    runImportMock.mockReset();
    sendEmailMock.mockReset();
    setEnv({ CRON_SECRET: 's3cret' });
    table = importLogTable();
    adminMocks.client = fakeSupabase((call) => table.respond(call)).client;
  });

  afterEach(() => {
    setEnv(original);
  });

  it('runs on Node.js and names the 60 second limit of a synchronous Netlify function', () => {
    expect(runtime).toBe('nodejs');
    expect(maxDuration).toBe(60);
  });

  it('returns 401 without the cron header', async () => {
    const response = await GET(request());
    expect(response.status).toBe(401);
    expect(runImportMock).not.toHaveBeenCalled();
  });

  it('returns 401 with the wrong secret', async () => {
    const response = await GET(request('Bearer wrong'));
    expect(response.status).toBe(401);
  });

  it('returns 503 when Supabase is not configured', async () => {
    const response = await GET(request('Bearer s3cret'));
    expect(response.status).toBe(503);
    const body = (await response.json()) as { error: string };
    expect(body.error).toBe(
      'Supabase is not configured. Set NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY before the IRS refresh can run.',
    );
    expect(runImportMock).not.toHaveBeenCalled();
  });

  it('runs a fresh refresh with the Supabase store, the notice hook, and returns the counts', async () => {
    setEnv({
      CRON_SECRET: 's3cret',
      NEXT_PUBLIC_SUPABASE_URL: 'https://example.supabase.co',
      SUPABASE_SERVICE_ROLE_KEY: 'service-role',
    });
    const hidden: HiddenOrganization[] = [
      { ein: '100000001', name: 'Gone', email: 'gone@example.org', reason: 'unknown' },
    ];
    runImportMock.mockResolvedValue({
      asOf: { month: 'November', year: 2026 },
      counts: COUNTS,
      rowsRead: 200_000,
      kept: 4_503,
      hidden,
      summary: { total: 4_490 },
    });

    const response = await GET(request('Bearer s3cret'));
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      ok: true,
      asOf: { month: 'November', year: 2026 },
      counts: COUNTS,
      rowsRead: 200_000,
      kept: 4_503,
      hidden: 1,
      organizationsCount: 4_490,
    });
    expect(runImportMock).toHaveBeenCalledTimes(1);
    const options = runImportMock.mock.calls[0][0];
    expect(options.mode).toBe('refresh');
    expect(options.dryRun).toBe(false);
    expect(options.fresh).toBe(true);
    expect(options.store).toBeInstanceOf(SupabaseImportStore);
    expect(options.notify).toBe(notifyHiddenProfile);
    // The run row was written before the import and removed after it.
    expect(table.rows).toEqual([]);
  });

  it('returns 409 without running while another refresh is running', async () => {
    setEnv({
      CRON_SECRET: 's3cret',
      NEXT_PUBLIC_SUPABASE_URL: 'https://example.supabase.co',
      SUPABASE_SERVICE_ROLE_KEY: 'service-role',
    });
    table = importLogTable([{ started_at: new Date().toISOString() }]);
    adminMocks.client = fakeSupabase((call) => table.respond(call)).client;
    const response = await GET(request('Bearer s3cret'));
    expect(response.status).toBe(409);
    expect(((await response.json()) as { ok: boolean }).ok).toBe(false);
    expect(runImportMock).not.toHaveBeenCalled();
  });

  it('exports only route fields, with the work in src/lib/jobs and the notice in src/lib/irs/notify.ts', () => {
    expect(Object.keys(route).sort()).toEqual(['GET', 'maxDuration', 'runtime']);
  });

  it('returns 500 with the message when the run fails', async () => {
    setEnv({
      CRON_SECRET: 's3cret',
      NEXT_PUBLIC_SUPABASE_URL: 'https://example.supabase.co',
      SUPABASE_SERVICE_ROLE_KEY: 'service-role',
    });
    runImportMock.mockRejectedValue(new Error('Download of eo_ca.csv failed: 503'));
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const response = await GET(request('Bearer s3cret'));
    expect(response.status).toBe(500);
    expect(await response.json()).toEqual({
      ok: false,
      error: 'Download of eo_ca.csv failed: 503',
    });
    errorSpy.mockRestore();
  });
});

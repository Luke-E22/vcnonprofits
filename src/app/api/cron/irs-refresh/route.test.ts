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

import { SupabaseImportStore, type HiddenOrganization } from '@/lib/irs/run-import';
import { GET, maxDuration, notifyHiddenProfile } from './route';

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
  beforeEach(() => {
    runImportMock.mockReset();
    sendEmailMock.mockReset();
    setEnv({ CRON_SECRET: 's3cret' });
  });

  afterEach(() => {
    setEnv(original);
  });

  it('allows five minutes', () => {
    expect(maxDuration).toBe(300);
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
    expect(body.error).toMatch(/NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY/);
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

describe('notifyHiddenProfile', () => {
  const organization: HiddenOrganization = {
    ein: '100000001',
    name: 'Oxnard Learning Center',
    email: 'director@example.org',
    reason: 'revoked',
  };

  beforeEach(() => {
    sendEmailMock.mockReset();
  });

  it('sends the SPEC 12 notice to the member and reports whether it went out', async () => {
    sendEmailMock.mockResolvedValueOnce({ sent: true, id: 'em_1' });
    expect(await notifyHiddenProfile(organization)).toBe(true);
    expect(sendEmailMock).toHaveBeenCalledTimes(1);
    const message = sendEmailMock.mock.calls[0][0] as {
      to: string;
      subject: string;
      text: string;
      html: string;
    };
    expect(message.to).toBe('director@example.org');
    expect(message.subject).toBe('Your profile for Oxnard Learning Center is hidden for now');
    expect(message.text).toContain('no longer lists Oxnard Learning Center as active');
    expect(message.text).toContain('Nothing was deleted');

    sendEmailMock.mockResolvedValueOnce({ skipped: true, reason: 'RESEND_API_KEY is not set' });
    expect(await notifyHiddenProfile(organization)).toBe(false);
    sendEmailMock.mockResolvedValueOnce({ error: 'boom' });
    expect(await notifyHiddenProfile(organization)).toBe(false);
  });

  it('sends nothing when the member has no email', async () => {
    expect(await notifyHiddenProfile({ ...organization, email: null })).toBe(false);
    expect(sendEmailMock).not.toHaveBeenCalled();
  });
});

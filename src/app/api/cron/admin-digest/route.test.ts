// @vitest-environment node
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  createAdminClient: vi.fn(),
  sendAdminDigest: vi.fn(),
}));
vi.mock('server-only', () => ({}));
vi.mock('@/lib/supabase/admin', () => ({ createAdminClient: mocks.createAdminClient }));
vi.mock('@/lib/admin/digest', () => ({ sendAdminDigest: mocks.sendAdminDigest }));

import { GET, runtime } from './route';

const ORIGINAL_SECRET = process.env.CRON_SECRET;
const ADMIN = { tag: 'service role client' };
const ROOT = path.resolve(__dirname, '../../../../..');

function get(authorization?: string) {
  const headers = new Headers();
  if (authorization) headers.set('authorization', authorization);
  return new Request('http://localhost:3300/api/cron/admin-digest', { headers });
}

beforeEach(() => {
  process.env.CRON_SECRET = 's3cret';
  mocks.createAdminClient.mockReset();
  mocks.sendAdminDigest.mockReset();
});

afterEach(() => {
  if (ORIGINAL_SECRET === undefined) delete process.env.CRON_SECRET;
  else process.env.CRON_SECRET = ORIGINAL_SECRET;
});

describe('GET /api/cron/admin-digest', () => {
  it('runs on the Node.js runtime', () => {
    expect(runtime).toBe('nodejs');
  });

  it('returns 401 without the cron secret and reads nothing', async () => {
    mocks.createAdminClient.mockReturnValue(ADMIN);
    expect((await GET(get())).status).toBe(401);
    expect((await GET(get('Bearer wrong'))).status).toBe(401);
    expect(mocks.createAdminClient).not.toHaveBeenCalled();
    expect(mocks.sendAdminDigest).not.toHaveBeenCalled();
  });

  it('returns 401 when no cron secret is configured', async () => {
    delete process.env.CRON_SECRET;
    mocks.createAdminClient.mockReturnValue(ADMIN);
    expect((await GET(get('Bearer '))).status).toBe(401);
    expect(mocks.sendAdminDigest).not.toHaveBeenCalled();
  });

  it('returns 503 without the service role client', async () => {
    mocks.createAdminClient.mockReturnValue(null);
    const response = await GET(get('Bearer s3cret'));
    expect(response.status).toBe(503);
    expect(await response.json()).toEqual({ error: 'Supabase is not configured' });
    expect(mocks.sendAdminDigest).not.toHaveBeenCalled();
  });

  it('answers 200 when the digest was sent, without the recipient address', async () => {
    mocks.createAdminClient.mockReturnValue(ADMIN);
    mocks.sendAdminDigest.mockResolvedValue({
      status: 'sent',
      to: 'admin@example.org',
      claims: 2,
      feeds: 1,
    });
    const before = Date.now();
    const response = await GET(get('Bearer s3cret'));
    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body).toMatchObject({ ok: true, status: 'sent', claims: 2, feeds: 1 });
    expect(JSON.stringify(body)).not.toContain('admin@example.org');
    expect(Date.parse(body.ranAt)).toBeGreaterThanOrEqual(before);

    // The digest reads through the service role client, with the run's own clock.
    expect(mocks.sendAdminDigest).toHaveBeenCalledTimes(1);
    const [client, options] = mocks.sendAdminDigest.mock.calls[0];
    expect(client).toBe(ADMIN);
    expect(options.now).toBeInstanceOf(Date);
    expect(options.now.toISOString()).toBe(body.ranAt);
  });

  it('answers 200 with the reason when the digest was skipped', async () => {
    mocks.createAdminClient.mockReturnValue(ADMIN);
    const reason =
      'No admin email address is set (SPEC 8.3 and 14 item 8), so the digest was not sent.';
    mocks.sendAdminDigest.mockResolvedValue({ status: 'skipped', reason, claims: 0, feeds: 3 });
    const response = await GET(get('Bearer s3cret'));
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({
      ok: true,
      status: 'skipped',
      reason,
      claims: 0,
      feeds: 3,
    });
  });

  it('answers 500 when the email failed', async () => {
    mocks.createAdminClient.mockReturnValue(ADMIN);
    mocks.sendAdminDigest.mockResolvedValue({
      status: 'failed',
      error: 'Resend answered 422',
      claims: 1,
      feeds: 0,
    });
    const response = await GET(get('Bearer s3cret'));
    expect(response.status).toBe(500);
    expect(await response.json()).toMatchObject({
      ok: false,
      status: 'failed',
      error: 'Resend answered 422',
      claims: 1,
      feeds: 0,
    });
  });

  it('answers 500 when the week could not be read', async () => {
    mocks.createAdminClient.mockReturnValue(ADMIN);
    mocks.sendAdminDigest.mockRejectedValue(
      new Error("Could not read the week's claims: connection reset"),
    );
    const response = await GET(get('Bearer s3cret'));
    expect(response.status).toBe(500);
    expect(await response.json()).toMatchObject({
      ok: false,
      status: 'failed',
      error: "Could not read the week's claims: connection reset",
    });
  });
});

describe('vercel.json', () => {
  const config = JSON.parse(readFileSync(path.join(ROOT, 'vercel.json'), 'utf8')) as {
    crons: Array<{ path: string; schedule: string }>;
  };

  it('schedules the admin digest weekly, on Monday at 15:00 UTC', () => {
    expect(config.crons.filter((cron) => cron.path === '/api/cron/admin-digest')).toEqual([
      { path: '/api/cron/admin-digest', schedule: '0 15 * * 1' },
    ]);
  });

  it('points every cron entry at a route that exists', () => {
    for (const cron of config.crons) {
      expect(existsSync(path.join(ROOT, 'src/app', cron.path, 'route.ts')), cron.path).toBe(true);
    }
  });
});

// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const createAdminClientMock = vi.hoisted(() => vi.fn());
vi.mock('server-only', () => ({}));
vi.mock('@/lib/supabase/admin', () => ({ createAdminClient: createAdminClientMock }));

import { EVENT_RETENTION_DAYS } from '@/lib/jobs/reconcile';

import { GET, runtime } from './route';

const ORIGINAL_SECRET = process.env.CRON_SECRET;
const DAY = 24 * 60 * 60 * 1000;

function get(authorization?: string) {
  const headers = new Headers();
  if (authorization) headers.set('authorization', authorization);
  return new Request('http://localhost:3300/api/cron/reconcile', { headers });
}

function fakeAdmin(options: {
  reconcile?: { data: number | null; error: { message: string } | null };
  pastDue?: { data: unknown[] | null; error: { message: string } | null };
  prune?: { count: number | null; error: { message: string } | null };
}) {
  const rpc = vi.fn(async () => options.reconcile ?? { data: 0, error: null });
  const eq = vi.fn(async () => options.pastDue ?? { data: [], error: null });
  const select = vi.fn(() => ({ eq }));
  const lt = vi.fn<(column: string, value: string) => Promise<unknown>>(
    async () => options.prune ?? { count: 0, error: null },
  );
  const like = vi.fn(() => ({ lt }));
  const del = vi.fn(() => ({ like }));
  const from = vi.fn((table: string) => (table === 'settings' ? { delete: del } : { select }));
  return { admin: { rpc, from }, rpc, from, select, eq, del, like, lt };
}

beforeEach(() => {
  process.env.CRON_SECRET = 's3cret';
  createAdminClientMock.mockReset();
});

afterEach(() => {
  if (ORIGINAL_SECRET === undefined) delete process.env.CRON_SECRET;
  else process.env.CRON_SECRET = ORIGINAL_SECRET;
});

describe('GET /api/cron/reconcile', () => {
  it('runs on the Node.js runtime', () => {
    expect(runtime).toBe('nodejs');
  });

  it('returns 401 without the cron secret', async () => {
    const { admin } = fakeAdmin({});
    createAdminClientMock.mockReturnValue(admin);
    expect((await GET(get())).status).toBe(401);
    expect((await GET(get('Bearer wrong'))).status).toBe(401);
    expect(createAdminClientMock).not.toHaveBeenCalled();
  });

  it('returns 503 without Supabase', async () => {
    createAdminClientMock.mockReturnValue(null);
    const response = await GET(get('Bearer s3cret'));
    expect(response.status).toBe(503);
    expect(await response.json()).toMatchObject({
      ok: false,
      error: expect.stringMatching(
        /^Supabase is not configured\. .+ before the Featured reconcile can run\.$/,
      ),
    });
  });

  it('runs reconcile_featured and reports counts', async () => {
    const now = Date.now();
    const { admin, rpc, from, select, eq } = fakeAdmin({
      reconcile: { data: 3, error: null },
      pastDue: {
        data: [
          {
            status: 'past_due',
            featured_addon: true,
            status_changed_at: new Date(now - 2 * DAY).toISOString(),
          },
          {
            status: 'past_due',
            featured_addon: false,
            status_changed_at: new Date(now - 20 * DAY).toISOString(),
          },
        ],
        error: null,
      },
    });
    createAdminClientMock.mockReturnValue(admin);
    const response = await GET(get('Bearer s3cret'));
    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body).toMatchObject({
      ok: true,
      featuredChanged: 3,
      pastDueInGrace: 1,
      pastDuePastGrace: 1,
      eventsPruned: 0,
    });
    expect(typeof body.ranAt).toBe('string');
    expect(rpc).toHaveBeenCalledWith('reconcile_featured');
    expect(from).toHaveBeenCalledWith('memberships');
    expect(select).toHaveBeenCalledWith('status, featured_addon, status_changed_at');
    expect(eq).toHaveBeenCalledWith('status', 'past_due');
  });

  it('prunes processed Stripe event ids older than the retention window and reports the count', async () => {
    const before = Date.now();
    const { admin, from, del, like, lt } = fakeAdmin({ prune: { count: 12, error: null } });
    createAdminClientMock.mockReturnValue(admin);
    const response = await GET(get('Bearer s3cret'));
    const after = Date.now();
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ ok: true, eventsPruned: 12 });
    expect(from).toHaveBeenCalledWith('settings');
    expect(del).toHaveBeenCalledWith({ count: 'exact' });
    expect(like).toHaveBeenCalledWith('key', 'stripe.event.%');
    const cutoff = Date.parse(lt.mock.calls[0][1]);
    expect(lt.mock.calls[0][0]).toBe('created_at');
    expect(EVENT_RETENTION_DAYS).toBe(7);
    // The cutoff is the request's own now minus the retention window.
    expect(after - cutoff).toBeGreaterThanOrEqual(EVENT_RETENTION_DAYS * DAY);
    expect(before - cutoff).toBeLessThanOrEqual(EVENT_RETENTION_DAYS * DAY);
  });

  it('returns 500 when the function or the count fails', async () => {
    const failing = fakeAdmin({ reconcile: { data: null, error: { message: 'boom' } } });
    createAdminClientMock.mockReturnValue(failing.admin);
    const first = await GET(get('Bearer s3cret'));
    expect(first.status).toBe(500);
    expect(await first.json()).toEqual({ ok: false, error: 'reconcile_featured failed: boom' });

    const countFailing = fakeAdmin({ pastDue: { data: null, error: { message: 'no table' } } });
    createAdminClientMock.mockReturnValue(countFailing.admin);
    expect((await GET(get('Bearer s3cret'))).status).toBe(500);

    const pruneFailing = fakeAdmin({ prune: { count: null, error: { message: 'denied' } } });
    createAdminClientMock.mockReturnValue(pruneFailing.admin);
    const third = await GET(get('Bearer s3cret'));
    expect(third.status).toBe(500);
    expect(await third.json()).toEqual({
      ok: false,
      error: 'Could not prune processed Stripe events: denied',
    });
  });
});

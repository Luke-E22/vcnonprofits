import { describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));

import type { EmailMessage } from '@/lib/email/send';

import { DIGEST_WINDOW_DAYS, digestWindowStart, readAdminDigest, sendAdminDigest } from './digest';
import { eqValue, fakeSupabase, type RecordedCall, type RecordedQuery } from './test-helpers';

const NOW = new Date('2026-10-26T15:00:00Z');
const SINCE = '2026-10-19T15:00:00.000Z';

function world(overrides: { failOn?: string } = {}) {
  return (call: RecordedCall) => {
    if (call.kind !== 'query') return undefined;
    if (overrides.failOn === call.table) return { error: { message: 'connection reset' } };
    if (call.table === 'org_claims') {
      return {
        data: [
          {
            method: 'document',
            status: 'pending',
            created_at: '2026-10-20T17:00:00Z',
            organizations: { name: 'Food Share of Ventura County' },
          },
          {
            method: 'email_domain',
            status: 'approved',
            created_at: '2026-10-22T17:00:00Z',
            organizations: [{ name: 'Startup Ventura' }],
          },
        ],
      };
    }
    if (call.table === 'rss_feeds') {
      return {
        data: [
          {
            org_id: 'org-a',
            url: 'https://foodshare.example.org/feed',
            last_status: 'ok',
            organizations: { name: 'Food Share of Ventura County' },
          },
          {
            org_id: 'org-b',
            url: 'https://arts.example.org/feed',
            last_status: 'error: HTTP 404',
            organizations: null,
          },
        ],
      };
    }
    if (call.table === 'news_items') {
      return { data: null, count: eqValue(call, 'org_id') === 'org-a' ? 4 : 0 };
    }
    return undefined;
  };
}

describe('readAdminDigest', () => {
  it("reads the last seven days' claims and imports", async () => {
    const fake = fakeSupabase(world());
    const digest = await readAdminDigest(fake.client, NOW);
    expect(DIGEST_WINDOW_DAYS).toBe(7);
    expect(digest.weekOf).toEqual(new Date(SINCE));
    expect(digestWindowStart(NOW).toISOString()).toBe(SINCE);
    expect(digest.newClaims).toEqual([
      {
        orgName: 'Food Share of Ventura County',
        method: 'document',
        status: 'pending',
        submittedOn: '2026-10-20T17:00:00Z',
        reviewUrl: 'http://localhost:3300/admin/claims',
      },
      {
        orgName: 'Startup Ventura',
        method: 'email_domain',
        status: 'approved',
        submittedOn: '2026-10-22T17:00:00Z',
        reviewUrl: 'http://localhost:3300/admin/claims',
      },
    ]);
    expect(digest.imports).toEqual([
      {
        orgName: 'Food Share of Ventura County',
        feedUrl: 'https://foodshare.example.org/feed',
        itemsImported: 4,
        status: 'ok',
      },
      {
        orgName: 'An organization no longer listed',
        feedUrl: 'https://arts.example.org/feed',
        itemsImported: 0,
        status: 'error: HTTP 404',
      },
    ]);

    const queries = fake.calls.filter((call): call is RecordedQuery => call.kind === 'query');
    const claims = queries.find((call) => call.table === 'org_claims');
    expect(claims?.filters).toEqual([{ method: 'gte', args: ['created_at', SINCE] }]);
    const feeds = queries.find((call) => call.table === 'rss_feeds');
    expect(feeds?.filters).toEqual([{ method: 'gte', args: ['last_fetched_at', SINCE] }]);
    // The stories are counted by Postgres, never fetched.
    const counts = queries.filter((call) => call.table === 'news_items');
    expect(counts).toHaveLength(2);
    for (const count of counts) {
      expect(count.options).toEqual({ count: 'exact', head: true });
      expect(count.filters).toContainEqual({ method: 'eq', args: ['source', 'rss'] });
      expect(count.filters).toContainEqual({ method: 'gte', args: ['created_at', SINCE] });
    }
    expect(fake.writes()).toEqual([]);
  });

  it('names the read that failed', async () => {
    await expect(
      readAdminDigest(fakeSupabase(world({ failOn: 'rss_feeds' })).client, NOW),
    ).rejects.toThrow("Could not read the week's RSS feeds: connection reset");
  });
});

describe('sendAdminDigest', () => {
  it('sends the digest to the admin address', async () => {
    const sent: EmailMessage[] = [];
    const outcome = await sendAdminDigest(fakeSupabase(world()).client, {
      now: NOW,
      to: 'admin@example.org',
      send: async (message) => {
        sent.push(message);
        return { sent: true, id: 'email_1' };
      },
    });
    expect(outcome).toEqual({ status: 'sent', to: 'admin@example.org', claims: 2, feeds: 2 });
    expect(sent).toHaveLength(1);
    expect(sent[0].to).toBe('admin@example.org');
    expect(sent[0].subject).toBe('Weekly digest for the week of October 19, 2026');
    expect(sent[0].text).toContain('Waiting for review');
    expect(sent[0].text).toContain('4 items from 2 feeds.');
  });

  it('skips without an admin address, which is still to be confirmed, and sends nothing', async () => {
    const send = vi.fn();
    // The default recipient is adminNoticeAddress(), null until the site config has one.
    const outcome = await sendAdminDigest(fakeSupabase(world()).client, { now: NOW, send });
    expect(outcome).toMatchObject({ status: 'skipped', claims: 2, feeds: 2 });
    expect(outcome.status === 'skipped' && outcome.reason).toMatch(/No admin email address/);
    expect(send).not.toHaveBeenCalled();
  });

  it('reports a skipped or failed email without throwing', async () => {
    const client = fakeSupabase(world()).client;
    expect(
      await sendAdminDigest(client, {
        now: NOW,
        to: 'admin@example.org',
        send: async () => ({ skipped: true, reason: 'RESEND_API_KEY is not set' }),
      }),
    ).toMatchObject({ status: 'skipped', reason: 'RESEND_API_KEY is not set' });
    expect(
      await sendAdminDigest(client, {
        now: NOW,
        to: 'admin@example.org',
        send: async () => ({ error: 'rate limited' }),
      }),
    ).toMatchObject({ status: 'failed', error: 'rate limited' });
  });
});

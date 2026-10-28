// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));

const fake = vi.hoisted(() => ({ client: null as unknown }));
vi.mock('@/lib/supabase/server', () => ({ createClient: async () => fake.client }));
const revalidatePath = vi.hoisted(() => vi.fn());
vi.mock('next/cache', () => ({ revalidatePath }));
vi.mock('@/lib/auth/session', () => ({ getProfile: vi.fn(), loginPath: vi.fn() }));
const fetchFeed = vi.hoisted(() => vi.fn());
vi.mock('@/lib/rss/fetch', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/rss/fetch')>()),
  fetchFeed,
}));

import { FEED_SAVED_MESSAGE } from '../_lib/rss';
import { FEED_URL_ERROR } from '../_lib/schemas';
import { IDLE_STATE } from '../_lib/state';
import {
  TEST_FETCH_LIMITED_MESSAGE,
  TEST_FETCH_RATE_LIMIT,
  testFetchRateLimiter,
} from '../_lib/test-fetch-limit';
import {
  ORG_ID,
  OTHER_ORG_ID,
  createFakeSupabase,
  formDataOf,
  type FakeSupabase,
  type FakeSupabaseOptions,
} from '../_lib/test-helpers';
import { removeFeed, resumeFeed, saveFeed, testFetch } from './actions';

const FEED_ID = '55555555-5555-4555-8555-555555555555';

const RSS = `<?xml version="1.0"?>
<rss version="2.0"><channel><title>Food Share news</title><link>https://foodshare.example.org</link>
<item><title>Second warehouse opens</title><link>https://foodshare.example.org/1</link><guid>1</guid></item>
<item><title>Volunteers needed</title><link>https://foodshare.example.org/2</link><guid>2</guid></item>
<item><title>Fall drive</title><link>https://foodshare.example.org/3</link><guid>3</guid></item>
<item><title>Board news</title><link>https://foodshare.example.org/4</link><guid>4</guid></item>
</channel></rss>`;

function setup(options: FakeSupabaseOptions = {}): FakeSupabase {
  const supabase = createFakeSupabase(options);
  fake.client = supabase.client;
  return supabase;
}

beforeEach(() => {
  revalidatePath.mockClear();
  fetchFeed.mockReset();
  testFetchRateLimiter().reset();
});

afterEach(() => {
  vi.useRealTimers();
});

describe('saveFeed', () => {
  it('inserts the first feed for the profile org', async () => {
    const supabase = setup({ responses: { 'rss_feeds.select': { data: [] } } });
    const state = await saveFeed(
      IDLE_STATE,
      formDataOf({ url: 'foodshare.example.org/feed', org_id: OTHER_ORG_ID }),
    );
    expect(state.status).toBe('success');
    const read = supabase.find('rss_feeds', 'select');
    // Every column, so the row shows whether rss_feeds has last_modified yet.
    expect(read?.columns).toBe('*');
    expect(read?.filters).toEqual([['eq', 'org_id', ORG_ID]]);
    expect(supabase.find('rss_feeds', 'insert')?.values).toEqual({
      org_id: ORG_ID,
      url: 'https://foodshare.example.org/feed',
    });
    expect(JSON.stringify(supabase.queries)).not.toContain(OTHER_ORG_ID);
    expect(revalidatePath).toHaveBeenCalledWith('/dashboard/rss');
  });

  it('replaces the address of the existing feed and starts it over', async () => {
    const supabase = setup({
      responses: {
        'rss_feeds.select': { data: [{ id: FEED_ID, url: 'https://old.example.org/rss' }] },
      },
    });
    await saveFeed(IDLE_STATE, formDataOf({ url: 'https://foodshare.example.org/feed' }));
    const update = supabase.find('rss_feeds', 'update');
    expect(update?.values).toEqual({
      url: 'https://foodshare.example.org/feed',
      etag: null,
      last_fetched_at: null,
      last_status: null,
      error_count: 0,
    });
    expect(update?.filters).toEqual([
      ['eq', 'id', FEED_ID],
      ['eq', 'org_id', ORG_ID],
    ]);
    expect(supabase.find('rss_feeds', 'insert')).toBeUndefined();
  });

  it('drops the stored Last-Modified with the ETag for a new address once the column exists', async () => {
    const supabase = setup({
      responses: {
        'rss_feeds.select': {
          data: [
            {
              id: FEED_ID,
              url: 'https://old.example.org/rss',
              etag: '"v1"',
              last_modified: 'Tue, 27 Oct 2026 09:41:12 GMT',
            },
          ],
        },
      },
    });
    await saveFeed(IDLE_STATE, formDataOf({ url: 'https://foodshare.example.org/feed' }));
    expect(supabase.find('rss_feeds', 'update')?.values).toEqual({
      url: 'https://foodshare.example.org/feed',
      etag: null,
      last_modified: null,
      last_fetched_at: null,
      last_status: null,
      error_count: 0,
    });
  });

  it('keeps the ETag and Last-Modified of the same address', async () => {
    const supabase = setup({
      responses: {
        'rss_feeds.select': {
          data: [
            {
              id: FEED_ID,
              url: 'https://foodshare.example.org/feed',
              etag: '"v1"',
              last_modified: 'Tue, 27 Oct 2026 09:41:12 GMT',
            },
          ],
        },
      },
    });
    await saveFeed(IDLE_STATE, formDataOf({ url: 'https://foodshare.example.org/feed' }));
    expect(supabase.find('rss_feeds', 'update')?.values).toEqual({
      error_count: 0,
      last_status: null,
      last_fetched_at: null,
    });
  });

  it('starts the same address over too, keeping its ETag, so a paused feed resumes', async () => {
    const supabase = setup({
      responses: {
        'rss_feeds.select': { data: [{ id: FEED_ID, url: 'https://foodshare.example.org/feed' }] },
      },
    });
    const state = await saveFeed(
      IDLE_STATE,
      formDataOf({ url: 'https://foodshare.example.org/feed' }),
    );
    expect(state.status).toBe('success');
    const update = supabase.find('rss_feeds', 'update');
    expect(update?.values).toEqual({
      error_count: 0,
      last_status: null,
      last_fetched_at: null,
    });
    expect(update?.filters).toEqual([
      ['eq', 'id', FEED_ID],
      ['eq', 'org_id', ORG_ID],
    ]);
  });

  it('promises the hourly check only when the import will take the feed', async () => {
    const url = formDataOf({ url: 'https://foodshare.example.org/feed' });
    const active = {
      data: { status: 'active', status_changed_at: '2026-01-01T00:00:00Z', featured_addon: false },
    };
    const running = setup({
      responses: {
        'rss_feeds.select': { data: [] },
        'memberships.select': active,
        'organizations.select': { data: { irs_status: 'active' } },
      },
    });
    expect((await saveFeed(IDLE_STATE, url)).message).toBe(FEED_SAVED_MESSAGE);
    expect(running.find('memberships', 'select')?.filters).toEqual([['eq', 'org_id', ORG_ID]]);
    expect(running.find('organizations', 'select')?.columns).toBe('irs_status, admin_hidden');
    expect(running.find('organizations', 'select')?.filters).toEqual([['eq', 'id', ORG_ID]]);

    setup({
      responses: {
        'rss_feeds.select': { data: [] },
        'memberships.select': { data: null },
        'organizations.select': { data: { irs_status: 'active' } },
      },
    });
    expect((await saveFeed(IDLE_STATE, url)).message).toBe(
      'Your feed is saved. Imports need a membership in good standing.',
    );

    setup({
      responses: {
        'rss_feeds.select': { data: [] },
        'memberships.select': active,
        'organizations.select': { data: { irs_status: 'revoked' } },
      },
    });
    expect((await saveFeed(IDLE_STATE, url)).message).toBe(
      'Your feed is saved. Imports are paused while your profile is hidden from the Directory.',
    );

    setup({
      responses: {
        'rss_feeds.select': { data: [] },
        'memberships.select': active,
        'organizations.select': { data: { irs_status: 'active', admin_hidden: true } },
      },
    });
    expect((await saveFeed(IDLE_STATE, url)).message).toBe(
      'Your feed is saved. Imports are paused while your profile is hidden from the Directory.',
    );

    setup({
      responses: {
        'rss_feeds.select': { data: [] },
        'memberships.select': { error: { message: 'timeout' } },
        'organizations.select': { data: { irs_status: 'active' } },
      },
    });
    const unknown = await saveFeed(IDLE_STATE, url);
    expect(unknown).toMatchObject({ status: 'success', message: 'Your feed is saved.' });
  });

  it('refuses a non-http address and a private host without writing', async () => {
    const supabase = setup();
    const bad = await saveFeed(IDLE_STATE, formDataOf({ url: 'ftp://example.org/feed' }));
    expect(bad.fieldErrors).toEqual({ url: FEED_URL_ERROR });
    const local = await saveFeed(IDLE_STATE, formDataOf({ url: 'http://192.168.1.10/feed' }));
    expect(local.fieldErrors.url).toBe('The feed address points to a private or local host.');
    expect(supabase.writes()).toEqual([]);
  });
});

describe('testFetch', () => {
  it('fetches and parses the feed, shows the first three titles and writes nothing', async () => {
    const supabase = setup();
    fetchFeed.mockResolvedValue({ status: 'ok', body: RSS, etag: null, lastModified: null });
    const state = await testFetch(IDLE_STATE, formDataOf({ url: 'foodshare.example.org/feed' }));
    expect(fetchFeed).toHaveBeenCalledWith('https://foodshare.example.org/feed');
    expect(state.status).toBe('success');
    expect(state.message).toBe('The feed works. It has 4 stories. Nothing was imported.');
    expect(state.preview).toEqual({
      title: 'Food Share news',
      items: ['Second warehouse opens', 'Volunteers needed', 'Fall drive'],
      total: 4,
    });
    expect(supabase.writes()).toEqual([]);
  });

  it('reports a failed fetch and a page that is not a feed in words', async () => {
    setup();
    fetchFeed.mockResolvedValueOnce({ status: 'error', message: 'HTTP 404' });
    const missing = await testFetch(IDLE_STATE, formDataOf({ url: 'https://example.org/feed' }));
    expect(missing.message).toBe('We could not fetch the feed: HTTP 404.');

    fetchFeed.mockResolvedValueOnce({
      status: 'ok',
      body: '<html><body>Hello</body></html>',
      etag: null,
      lastModified: null,
    });
    const page = await testFetch(IDLE_STATE, formDataOf({ url: 'https://example.org/' }));
    expect(page.status).toBe('error');
    expect(page.message).toMatch(/did not return an RSS or Atom feed/);
  });

  it('needs a signed-in member and a valid address before it fetches', async () => {
    setup({ user: null });
    await testFetch(IDLE_STATE, formDataOf({ url: 'https://example.org/feed' }));
    setup();
    await testFetch(IDLE_STATE, formDataOf({ url: 'javascript:alert(1)' }));
    expect(fetchFeed).not.toHaveBeenCalled();
  });
});

describe('testFetch rate limit', () => {
  const FEED_URL = 'https://foodshare.example.org/feed';

  function okFeed() {
    fetchFeed.mockResolvedValue({ status: 'ok', body: RSS, etag: null, lastModified: null });
  }

  it('allows five test fetches a minute and refuses the sixth before fetching', async () => {
    expect(TEST_FETCH_RATE_LIMIT).toEqual({ limit: 5, windowMs: 60_000 });
    const supabase = setup();
    okFeed();
    for (let i = 0; i < 5; i += 1) {
      const state = await testFetch(IDLE_STATE, formDataOf({ url: FEED_URL }));
      expect(state.status).toBe('success');
    }
    const refused = await testFetch(IDLE_STATE, formDataOf({ url: FEED_URL }));
    expect(refused).toEqual({
      status: 'error',
      message: 'You have tested a feed several times in the last minute. Try again in a minute.',
      fieldErrors: {},
      values: { url: FEED_URL },
    });
    expect(TEST_FETCH_LIMITED_MESSAGE).toBe(refused.message);
    expect(refused).not.toHaveProperty('preview');
    expect(fetchFeed).toHaveBeenCalledTimes(5);
    expect(supabase.writes()).toEqual([]);
  });

  it('keys the limit by the org id on the member profile, not by the form', async () => {
    setup();
    okFeed();
    for (let i = 0; i < 5; i += 1) {
      await testFetch(IDLE_STATE, formDataOf({ url: FEED_URL, org_id: OTHER_ORG_ID }));
    }
    const refused = await testFetch(
      IDLE_STATE,
      formDataOf({ url: FEED_URL, org_id: OTHER_ORG_ID }),
    );
    expect(refused.message).toBe(TEST_FETCH_LIMITED_MESSAGE);

    // A member of another organization has their own five.
    setup({ profile: { role: 'member', org_id: OTHER_ORG_ID } });
    const other = await testFetch(IDLE_STATE, formDataOf({ url: FEED_URL }));
    expect(other.status).toBe('success');
    expect(fetchFeed).toHaveBeenCalledTimes(6);
  });

  it('opens again once the minute has passed', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-10-28T19:00:00Z'));
    setup();
    okFeed();
    for (let i = 0; i < 5; i += 1) await testFetch(IDLE_STATE, formDataOf({ url: FEED_URL }));

    vi.setSystemTime(new Date('2026-10-28T19:00:59Z'));
    expect((await testFetch(IDLE_STATE, formDataOf({ url: FEED_URL }))).message).toBe(
      TEST_FETCH_LIMITED_MESSAGE,
    );

    vi.setSystemTime(new Date('2026-10-28T19:01:00Z'));
    const again = await testFetch(IDLE_STATE, formDataOf({ url: FEED_URL }));
    expect(again.status).toBe('success');
    expect(fetchFeed).toHaveBeenCalledTimes(6);
  });

  it('does not count a signed-out visitor or an address refused before the fetch', async () => {
    setup({ user: null });
    for (let i = 0; i < 6; i += 1) await testFetch(IDLE_STATE, formDataOf({ url: FEED_URL }));
    setup();
    for (let i = 0; i < 6; i += 1) {
      await testFetch(IDLE_STATE, formDataOf({ url: 'http://192.168.1.10/feed' }));
      await testFetch(IDLE_STATE, formDataOf({ url: 'ftp://example.org/feed' }));
    }
    expect(fetchFeed).not.toHaveBeenCalled();

    okFeed();
    for (let i = 0; i < 5; i += 1) {
      expect((await testFetch(IDLE_STATE, formDataOf({ url: FEED_URL }))).status).toBe('success');
    }
    expect((await testFetch(IDLE_STATE, formDataOf({ url: FEED_URL }))).message).toBe(
      TEST_FETCH_LIMITED_MESSAGE,
    );
  });

  it('counts a fetch that fails, since it still reached the other server', async () => {
    setup();
    fetchFeed.mockResolvedValue({ status: 'error', message: 'HTTP 500' });
    for (let i = 0; i < 5; i += 1) {
      expect((await testFetch(IDLE_STATE, formDataOf({ url: FEED_URL }))).message).toBe(
        'We could not fetch the feed: HTTP 500.',
      );
    }
    expect((await testFetch(IDLE_STATE, formDataOf({ url: FEED_URL }))).message).toBe(
      TEST_FETCH_LIMITED_MESSAGE,
    );
    expect(fetchFeed).toHaveBeenCalledTimes(5);
  });
});

describe('resumeFeed', () => {
  it('resets error_count to 0 on a paused feed of the profile org', async () => {
    const supabase = setup({
      responses: {
        'rss_feeds.select': {
          data: [{ id: FEED_ID, last_status: 'paused: HTTP 500', error_count: 10 }],
        },
      },
    });
    const state = await resumeFeed();
    expect(state.message).toBe('Your feed is resumed. The next hourly check tries it again.');
    const update = supabase.find('rss_feeds', 'update');
    expect(update?.values).toEqual({ error_count: 0, last_status: null });
    expect(update?.filters).toEqual([
      ['eq', 'id', FEED_ID],
      ['eq', 'org_id', ORG_ID],
    ]);
  });

  it('leaves a feed that is not paused alone', async () => {
    const supabase = setup({
      responses: {
        'rss_feeds.select': {
          data: [{ id: FEED_ID, last_status: 'error: HTTP 500', error_count: 3 }],
        },
      },
    });
    const state = await resumeFeed();
    expect(state.message).toBe('Your feed is not paused. Nothing to resume.');
    expect(supabase.find('rss_feeds', 'update')).toBeUndefined();
  });
});

describe('removeFeed', () => {
  it("deletes the profile org's feed only", async () => {
    const supabase = setup();
    const state = await removeFeed();
    expect(supabase.find('rss_feeds', 'delete')?.filters).toEqual([['eq', 'org_id', ORG_ID]]);
    // Whether imported stories are on News depends on the profile, so the message does not say.
    expect(state.message).toBe('Your feed is removed. Stories it already imported are kept.');
  });
});

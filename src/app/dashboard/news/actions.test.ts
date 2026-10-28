// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));

const fake = vi.hoisted(() => ({ client: null as unknown }));
vi.mock('@/lib/supabase/server', () => ({ createClient: async () => fake.client }));
const revalidatePath = vi.hoisted(() => vi.fn());
vi.mock('next/cache', () => ({ revalidatePath }));
vi.mock('@/lib/auth/session', () => ({ getProfile: vi.fn(), loginPath: vi.fn() }));

import { NOT_CONFIGURED_MESSAGE } from '../_lib/member';
import { POSTING_PAUSED_MESSAGE } from '../_lib/news';
import { NEWS_STATUS_ERROR } from '../_lib/schemas';
import { IDLE_STATE } from '../_lib/state';
import {
  ITEM_ID,
  ORG_ID,
  OTHER_ORG_ID,
  createFakeSupabase,
  formDataOf,
  type FakeSupabase,
  type FakeSupabaseOptions,
} from '../_lib/test-helpers';
import { composeNews, deleteDraft, publishDraft, setNewsStatus } from './actions';

const NOW = new Date('2026-10-28T19:00:00Z');
const ACTIVE = {
  status: 'active',
  status_changed_at: '2026-01-01T00:00:00Z',
  featured_addon: false,
  posts_per_year: 12,
};

function setup(options: FakeSupabaseOptions = {}): FakeSupabase {
  const supabase = createFakeSupabase({
    ...options,
    responses: { 'memberships.select': { data: ACTIVE }, ...options.responses },
    rpc: { news_quota_used: { data: 3 }, ...options.rpc },
  });
  fake.client = supabase.client;
  return supabase;
}

function story(overrides: Record<string, string> = {}): FormData {
  return formDataOf({
    headline: 'Food Share opens a second warehouse',
    body: '# Update\n\nWe opened a **second** warehouse in Oxnard.\n\nMore to come.',
    category: 'Food, housing and crisis',
    when: 'now',
    ...overrides,
  });
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(NOW);
  revalidatePath.mockClear();
});

afterEach(() => {
  vi.useRealTimers();
});

describe('composeNews', () => {
  it('inserts a member story for the profile org with the generated excerpt and slug', async () => {
    const supabase = setup();
    const state = await composeNews(IDLE_STATE, story());

    expect(state).toEqual({
      status: 'success',
      message: 'Your story is published on News.',
      fieldErrors: {},
    });
    const membership = supabase.find('memberships', 'select');
    expect(membership?.columns).toBe('status, status_changed_at, featured_addon, posts_per_year');
    expect(membership?.filters).toEqual([['eq', 'org_id', ORG_ID]]);
    expect(supabase.rpcCalls).toEqual([{ name: 'news_quota_used', args: { org_id: ORG_ID } }]);

    const insert = supabase.find('news_items', 'insert');
    expect(insert?.values).toEqual({
      org_id: ORG_ID,
      slug: 'food-share-opens-a-second-warehouse-2026-10-28',
      headline: 'Food Share opens a second warehouse',
      body: '# Update\n\nWe opened a **second** warehouse in Oxnard.\n\nMore to come.',
      excerpt: 'We opened a second warehouse in Oxnard.',
      category: 'Food, housing and crisis',
      source: 'member',
      external: false,
      featured: false,
      status: 'published',
      published_at: NOW.toISOString(),
    });
    expect(revalidatePath).toHaveBeenCalledWith('/dashboard/news');
  });

  it('never takes the organization from the form', async () => {
    const supabase = setup();
    await composeNews(
      IDLE_STATE,
      story({ org_id: OTHER_ORG_ID, source: 'coalition', featured: 'true' }),
    );
    expect(supabase.find('news_items', 'insert')?.values).toMatchObject({
      org_id: ORG_ID,
      source: 'member',
      featured: false,
    });
    expect(JSON.stringify(supabase.queries)).not.toContain(OTHER_ORG_ID);
  });

  it('schedules a story for a Pacific time', async () => {
    const supabase = setup();
    const state = await composeNews(
      IDLE_STATE,
      story({ when: 'schedule', schedule_at: '2026-11-02T09:00' }),
    );
    expect(state.message).toBe(
      'Your story is scheduled for Nov 2, 2026, 9:00 AM. It appears on News then.',
    );
    expect(supabase.find('news_items', 'insert')?.values).toMatchObject({
      status: 'published',
      published_at: '2026-11-02T17:00:00.000Z',
      slug: 'food-share-opens-a-second-warehouse-2026-11-02',
    });
  });

  it('saves a draft without a date and without counting it against the quota', async () => {
    const supabase = setup({ rpc: { news_quota_used: { data: 12 } } });
    const state = await composeNews(IDLE_STATE, story({ when: 'draft' }));
    expect(state.status).toBe('success');
    expect(supabase.rpcCalls).toEqual([]);
    expect(supabase.find('news_items', 'insert')?.values).toMatchObject({
      status: 'draft',
      published_at: null,
    });
  });

  it('refuses with the exact quota sentence and writes nothing when the quota is used', async () => {
    const supabase = setup({ rpc: { news_quota_used: { data: 12 } } });
    const state = await composeNews(IDLE_STATE, story());
    expect(state.status).toBe('error');
    expect(state.message).toBe('You have used your 12 posts for this year. Upgrade to post more.');
    expect(state.values).toMatchObject({ headline: 'Food Share opens a second warehouse' });
    expect(supabase.find('news_items', 'insert')).toBeUndefined();
  });

  it('does not count posts for an unlimited membership', async () => {
    const supabase = setup({
      responses: { 'memberships.select': { data: { ...ACTIVE, posts_per_year: null } } },
    });
    expect((await composeNews(IDLE_STATE, story())).status).toBe('success');
    expect(supabase.rpcCalls).toEqual([]);
  });

  it('refuses when the membership is past due beyond the grace', async () => {
    const supabase = setup({
      responses: {
        'memberships.select': {
          data: { ...ACTIVE, status: 'past_due', status_changed_at: '2026-10-01T00:00:00Z' },
        },
      },
    });
    const state = await composeNews(IDLE_STATE, story());
    expect(state.message).toBe(POSTING_PAUSED_MESSAGE);
    expect(supabase.find('news_items', 'insert')).toBeUndefined();
  });

  it('still posts inside the grace', async () => {
    setup({
      responses: {
        'memberships.select': {
          data: { ...ACTIVE, status: 'past_due', status_changed_at: '2026-10-25T00:00:00Z' },
        },
      },
    });
    expect((await composeNews(IDLE_STATE, story())).status).toBe('success');
  });

  it('turns the quota trigger into the quota sentence', async () => {
    setup({
      rpc: { news_quota_used: { data: null, error: { message: 'rpc failed' } } },
      responses: {
        'news_items.insert': {
          error: {
            code: '42501',
            message: 'This organization has used its 12 posts for the membership year',
          },
        },
      },
    });
    // SPEC 5.11 names the number, so the trigger's refusal does too.
    expect((await composeNews(IDLE_STATE, story())).message).toBe(
      'You have used your 12 posts for this year. Upgrade to post more.',
    );
  });

  it('adds a short suffix when the slug is taken', async () => {
    let calls = 0;
    const supabase = setup({
      responses: {
        'news_items.insert': () => {
          calls += 1;
          return calls === 1 ? { error: { code: '23505', message: 'duplicate key' } } : {};
        },
      },
    });
    expect((await composeNews(IDLE_STATE, story())).status).toBe('success');
    const inserts = supabase.queries.filter((q) => q.operation === 'insert');
    expect(inserts).toHaveLength(2);
    expect((inserts[1].values as { slug: string }).slug).toMatch(
      /^food-share-opens-a-second-warehouse-2026-10-28-[0-9a-f]{6}$/,
    );
  });

  it('returns field errors for an empty story or a past schedule', async () => {
    const supabase = setup();
    const empty = await composeNews(IDLE_STATE, story({ headline: '', body: '' }));
    expect(empty.fieldErrors).toEqual({ headline: 'Write a headline.', body: 'Write the story.' });
    const past = await composeNews(
      IDLE_STATE,
      story({ when: 'schedule', schedule_at: '2026-10-01T09:00' }),
    );
    expect(past.fieldErrors).toEqual({
      schedule_at: 'Choose a time in the future, or publish now.',
    });
    const headingOnly = await composeNews(IDLE_STATE, story({ body: '## Only a heading' }));
    expect(headingOnly.fieldErrors).toHaveProperty('body');
    expect(supabase.find('news_items', 'insert')).toBeUndefined();
  });

  it('refuses without Supabase', async () => {
    fake.client = null;
    expect((await composeNews(IDLE_STATE, story())).message).toBe(NOT_CONFIGURED_MESSAGE);
  });
});

describe('setNewsStatus', () => {
  it("hides a published member story of the member's own organization", async () => {
    const supabase = setup({ responses: { 'news_items.update': { data: [{ id: ITEM_ID }] } } });
    const state = await setNewsStatus(
      IDLE_STATE,
      formDataOf({ id: ITEM_ID, status: 'hidden', org_id: OTHER_ORG_ID }),
    );
    expect(state.message).toBe('The story is hidden from News.');
    const update = supabase.find('news_items', 'update');
    expect(update?.values).toEqual({ status: 'hidden' });
    expect(update?.filters).toEqual([
      ['eq', 'id', ITEM_ID],
      ['eq', 'org_id', ORG_ID],
      ['eq', 'source', 'member'],
      ['eq', 'status', 'published'],
      ['eq', 'moderated', false],
    ]);
    expect(revalidatePath).toHaveBeenCalledWith('/dashboard/news');
  });

  it('unhides a story the member hid, and never one the coalition moderated', async () => {
    const supabase = setup({
      responses: {
        'news_items.update': { data: [{ id: ITEM_ID, published_at: '2026-10-01T16:00:00Z' }] },
      },
    });
    const state = await setNewsStatus(IDLE_STATE, formDataOf({ id: ITEM_ID, status: 'published' }));
    expect(state).toMatchObject({ status: 'success', message: 'The story is back on News.' });
    const update = supabase.find('news_items', 'update');
    expect(update?.values).toEqual({ status: 'published' });
    expect(update?.columns).toBe('id, published_at');
    expect(update?.filters).toEqual([
      ['eq', 'id', ITEM_ID],
      ['eq', 'org_id', ORG_ID],
      ['eq', 'source', 'member'],
      ['eq', 'status', 'hidden'],
      ['eq', 'moderated', false],
    ]);
  });

  it('says when an unhidden story goes back to its schedule', async () => {
    setup({
      responses: {
        'news_items.update': { data: [{ id: ITEM_ID, published_at: '2026-11-02T17:00:00Z' }] },
      },
    });
    const state = await setNewsStatus(IDLE_STATE, formDataOf({ id: ITEM_ID, status: 'published' }));
    expect(state.message).toBe(
      'The story is no longer hidden. It is scheduled for Nov 2, 2026, 9:00 AM and appears on News then.',
    );
  });

  it('reports a moderated or missing story as not changed, and writes nothing else', async () => {
    const supabase = setup({ responses: { 'news_items.update': { data: [] } } });
    const state = await setNewsStatus(IDLE_STATE, formDataOf({ id: ITEM_ID, status: 'published' }));
    expect(state).toMatchObject({
      status: 'error',
      message: 'That story could not be changed. Reload the page to see where it stands.',
    });
    expect(revalidatePath).not.toHaveBeenCalled();
    expect(supabase.writes()).toHaveLength(1);
  });

  it('refuses other statuses before any write', async () => {
    const supabase = setup();
    for (const status of ['draft', 'moderated', '']) {
      const state = await setNewsStatus(IDLE_STATE, formDataOf({ id: ITEM_ID, status }));
      expect(state).toMatchObject({ status: 'error', message: NEWS_STATUS_ERROR });
    }
    expect(supabase.find('news_items', 'update')).toBeUndefined();
  });

  it('explains a refusal for a membership that is not in good standing', async () => {
    setup({
      responses: {
        'news_items.update': {
          error: { code: '42501', message: 'new row violates row-level security' },
        },
      },
    });
    const state = await setNewsStatus(IDLE_STATE, formDataOf({ id: ITEM_ID, status: 'published' }));
    expect(state.message).toBe(
      'That change needs a membership in good standing. See the Membership tab.',
    );
  });
});

describe('deleteDraft', () => {
  it("deletes only a draft of the member's own organization", async () => {
    const supabase = setup({ responses: { 'news_items.delete': { data: [{ id: ITEM_ID }] } } });
    const state = await deleteDraft(IDLE_STATE, formDataOf({ id: ITEM_ID }));
    expect(state.message).toBe('The draft is deleted.');
    const removal = supabase.find('news_items', 'delete');
    expect(removal?.filters).toEqual([
      ['eq', 'id', ITEM_ID],
      ['eq', 'org_id', ORG_ID],
      ['eq', 'status', 'draft'],
      ['eq', 'moderated', false],
    ]);
  });

  it('says so when nothing matched', async () => {
    setup({ responses: { 'news_items.delete': { data: [] } } });
    expect((await deleteDraft(IDLE_STATE, formDataOf({ id: ITEM_ID }))).message).toBe(
      'That draft could not be found.',
    );
  });
});

describe('publishDraft', () => {
  it('publishes a draft now, after the quota check', async () => {
    const supabase = setup({ responses: { 'news_items.update': { data: [{ id: ITEM_ID }] } } });
    const state = await publishDraft(IDLE_STATE, formDataOf({ id: ITEM_ID }));
    expect(state.message).toBe('Your story is published on News.');
    const update = supabase.find('news_items', 'update');
    expect(update?.values).toEqual({ status: 'published', published_at: NOW.toISOString() });
    expect(update?.filters).toEqual([
      ['eq', 'id', ITEM_ID],
      ['eq', 'org_id', ORG_ID],
      ['eq', 'source', 'member'],
      ['eq', 'status', 'draft'],
      ['eq', 'moderated', false],
    ]);
  });

  it('refuses at the quota', async () => {
    const supabase = setup({ rpc: { news_quota_used: { data: 12 } } });
    const state = await publishDraft(IDLE_STATE, formDataOf({ id: ITEM_ID }));
    expect(state.message).toBe('You have used your 12 posts for this year. Upgrade to post more.');
    expect(supabase.find('news_items', 'update')).toBeUndefined();
  });
});

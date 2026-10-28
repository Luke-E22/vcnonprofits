/**
 * @vitest-environment jsdom
 */
import { cleanup, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));
const state = vi.hoisted(() => ({ page: null as unknown }));
vi.mock('../_lib/member', () => ({ loadMemberPage: async () => state.page }));
vi.mock('./actions', () => ({
  composeNews: vi.fn(),
  deleteDraft: vi.fn(),
  publishDraft: vi.fn(),
  setNewsStatus: vi.fn(),
}));

import {
  ITEM_ID,
  createFakeSupabase,
  dashboardOrganization,
  readyMemberPage,
} from '../_lib/test-helpers';
import DashboardNewsPage from './page';

const NOW = new Date('2026-10-28T19:00:00Z');
const MEMBERSHIP = {
  tier: 'monthly',
  status: 'active',
  featured_addon: false,
  posts_per_year: 12,
  current_period_end: '2027-10-24T19:00:00Z',
  status_changed_at: '2026-01-10T00:00:00Z',
  stripe_customer_id: 'cus_123',
  stripe_subscription_id: 'sub_123',
};

function story(id: string, headline: string, overrides: Record<string, unknown> = {}) {
  return {
    id,
    slug: headline.toLowerCase().replace(/[^a-z]+/g, '-'),
    headline,
    status: 'published',
    source: 'member',
    external: false,
    url: null,
    published_at: '2026-10-20T16:00:00Z',
    created_at: '2026-10-20T16:00:00Z',
    moderated: false,
    ...overrides,
  };
}

const STORIES = [
  story(ITEM_ID, 'Clinic adds Saturday hours'),
  story('33333333-3333-4333-8333-000000000002', 'Volunteers needed', { status: 'hidden' }),
  story('33333333-3333-4333-8333-000000000003', 'Gala recap', { moderated: true }),
  story('33333333-3333-4333-8333-000000000004', 'Board retreat', {
    status: 'hidden',
    moderated: true,
  }),
  story('33333333-3333-4333-8333-000000000005', 'Spring appeal', {
    status: 'draft',
    published_at: null,
  }),
];

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(NOW);
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

async function renderNews(
  organization = dashboardOrganization(),
  membership: Record<string, unknown> = MEMBERSHIP,
  imports: unknown[] = [],
) {
  const supabase = createFakeSupabase({
    responses: {
      'memberships.select': { data: membership },
      'news_items.select': (query) =>
        query.filters.some(([, column, value]) => column === 'source' && value === 'rss')
          ? { data: imports }
          : { data: STORIES },
    },
    rpc: { news_quota_used: { data: 3 } },
  });
  state.page = readyMemberPage(supabase, organization);
  render(await DashboardNewsPage());
  return supabase;
}

/** The list row for a headline. */
function row(headline: string): HTMLElement {
  const item = screen.getByText(headline).closest('li');
  if (!item) throw new Error(`No row for ${headline}`);
  return item;
}

describe('News tab', () => {
  it('reads the moderated flag with the member stories', async () => {
    const supabase = await renderNews();
    const read = supabase.queries.find(
      (query) =>
        query.table === 'news_items' &&
        query.filters.some(([, column, value]) => column === 'source' && value === 'member'),
    );
    expect(read?.columns).toContain('moderated');
  });

  it('offers Hide on a published story and Unhide on a story the member hid', async () => {
    await renderNews();
    const published = row('Clinic adds Saturday hours');
    expect(within(published).getByText('Published')).toBeInTheDocument();
    expect(
      within(published).getByRole('button', { name: 'Hide: Clinic adds Saturday hours' }),
    ).toBeInTheDocument();
    expect(
      within(published).getByRole('link', { name: 'Clinic adds Saturday hours' }),
    ).toHaveAttribute('href', '/news/clinic-adds-saturday-hours');

    const hidden = row('Volunteers needed');
    expect(within(hidden).getByText('Hidden')).toBeInTheDocument();
    expect(
      within(hidden).getByRole('button', { name: 'Unhide: Volunteers needed' }),
    ).toBeInTheDocument();
    expect(within(hidden).queryByRole('button', { name: /^Hide/ })).toBeNull();
  });

  it('shows a story the coalition hid as Hidden by the coalition, with no buttons', async () => {
    await renderNews();
    for (const headline of ['Gala recap', 'Board retreat']) {
      const moderated = row(headline);
      expect(within(moderated).getByText('Hidden by the coalition')).toBeInTheDocument();
      expect(within(moderated).queryByRole('button')).toBeNull();
      expect(within(moderated).queryByRole('link')).toBeNull();
    }
    expect(
      screen.getByText(
        'Hide takes a story off News and Unhide puts it back. A story the coalition has hidden stays off News and cannot be changed or deleted here.',
      ),
    ).toBeInTheDocument();
  });

  it('keeps Publish now and Delete on a draft', async () => {
    await renderNews();
    const draft = row('Spring appeal');
    expect(within(draft).getByText('Draft')).toBeInTheDocument();
    expect(
      within(draft).getByRole('button', { name: 'Publish now: Spring appeal' }),
    ).toBeInTheDocument();
    expect(
      within(draft).getByRole('button', { name: 'Delete: Spring appeal' }),
    ).toBeInTheDocument();
  });

  it('says the stories are off News while the profile is hidden, and links none of them', async () => {
    await renderNews(dashboardOrganization({ admin_hidden: true }));
    expect(
      screen.getByText('Your stories are off News while your profile is hidden.'),
    ).toBeInTheDocument();
    expect(screen.getByText(/^The coalition has hidden your profile\./)).toBeInTheDocument();
    expect(within(row('Clinic adds Saturday hours')).queryByRole('link')).toBeNull();
  });

  it('says an imported story opens in a new tab, and a member story does not', async () => {
    await renderNews(dashboardOrganization(), MEMBERSHIP, [
      story('33333333-3333-4333-8333-000000000006', 'Second warehouse opens', {
        source: 'rss',
        external: true,
        slug: null,
        url: 'https://foodshare.example.org/news/second-warehouse',
      }),
    ]);
    const imported = within(row('Second warehouse opens')).getByRole('link', {
      name: 'Second warehouse opens (opens in a new tab)',
    });
    expect(imported).toHaveAttribute('href', 'https://foodshare.example.org/news/second-warehouse');
    expect(imported).toHaveAttribute('target', '_blank');
    expect(imported).toHaveAttribute('rel', 'noopener noreferrer');
    // Visually hidden, with the space before it outside the hidden text.
    const cue = within(imported).getByText('(opens in a new tab)');
    expect(cue).toHaveClass('sr-only');
    expect(imported.textContent).toBe('Second warehouse opens (opens in a new tab)');

    const member = within(row('Clinic adds Saturday hours')).getByRole('link');
    expect(member).toHaveAccessibleName('Clinic adds Saturday hours');
    expect(member).not.toHaveAttribute('target');
    expect(within(member).queryByText(/opens in a new tab/)).toBeNull();
  });

  it('shows no hidden profile notice for a public profile', async () => {
    await renderNews();
    expect(screen.queryByText(/while your profile is hidden/)).toBeNull();
  });

  it('says stories stay on News when the membership ended on a public profile', async () => {
    await renderNews(dashboardOrganization(), { ...MEMBERSHIP, status: 'canceled' });
    expect(
      screen.getByText('Your membership has ended, so posting is closed.'),
    ).toBeInTheDocument();
    expect(screen.getByText(/^Your stories stay on News\./)).toBeInTheDocument();
  });

  it('does not say stories stay on News when the membership ended on a hidden profile', async () => {
    for (const hidden of [{ admin_hidden: true }, { irs_status: 'revoked' }]) {
      await renderNews(dashboardOrganization(hidden), { ...MEMBERSHIP, status: 'canceled' });
      expect(
        screen.getByText('Your membership has ended, so posting is closed.'),
      ).toBeInTheDocument();
      expect(
        screen.getByText('Your stories are off News while your profile is hidden.'),
      ).toBeInTheDocument();
      expect(screen.queryByText(/stay on News/)).toBeNull();
      expect(
        screen.getByText(/^Join again from the Membership tab to post new ones\./),
      ).toBeInTheDocument();
      cleanup();
    }
  });
});

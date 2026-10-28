/**
 * @vitest-environment jsdom
 */
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));
const state = vi.hoisted(() => ({ page: null as unknown }));
vi.mock('../_lib/member', () => ({ loadMemberPage: async () => state.page }));
vi.mock('./actions', () => ({
  removeFeed: vi.fn(),
  resumeFeed: vi.fn(),
  saveFeed: vi.fn(),
  testFetch: vi.fn(),
}));

import {
  createFakeSupabase,
  dashboardOrganization,
  readyMemberPage,
  type FakeResponse,
} from '../_lib/test-helpers';
import DashboardRssPage from './page';

const FEED = {
  id: 'feed',
  url: 'https://foodshare.example.org/feed',
  last_fetched_at: null,
  last_status: null,
  error_count: 0,
};
const ACTIVE = {
  status: 'active',
  status_changed_at: '2026-01-01T00:00:00Z',
  featured_addon: false,
};

afterEach(cleanup);

async function renderRss(membership: FakeResponse, irsStatus = 'active', adminHidden = false) {
  const supabase = createFakeSupabase({
    responses: { 'rss_feeds.select': { data: [FEED] }, 'memberships.select': membership },
  });
  state.page = readyMemberPage(
    supabase,
    dashboardOrganization({ irs_status: irsStatus, admin_hidden: adminHidden }),
  );
  render(await DashboardRssPage());
}

describe('RSS tab', () => {
  it('promises the hourly check to a member in good standing with a public profile', async () => {
    await renderRss({ data: ACTIVE });
    expect(screen.getByText('Not checked yet. The import runs every hour.')).toBeInTheDocument();
    expect(screen.queryByText(/Imports need a membership/)).toBeNull();
  });

  it('says imports need a membership instead of promising them', async () => {
    await renderRss({ data: null });
    expect(screen.getByText('Imports need a membership in good standing.')).toBeInTheDocument();
    expect(screen.queryByText(/The import runs every hour/)).toBeNull();
    expect(
      screen.getByText('Not checked yet. Imports are stopped, as the notice above explains.'),
    ).toBeInTheDocument();
  });

  it('says imports are paused while the profile is hidden', async () => {
    await renderRss({ data: ACTIVE }, 'revoked');
    expect(
      screen.getByText('Imports are paused while your profile is hidden from the Directory.'),
    ).toBeInTheDocument();
  });

  it('says the coalition hid the profile when an admin did', async () => {
    await renderRss({ data: ACTIVE }, 'active', true);
    expect(
      screen.getByText('Imports are paused while your profile is hidden from the Directory.'),
    ).toBeInTheDocument();
    expect(screen.getByText(/^The coalition has hidden your profile\./)).toBeInTheDocument();
    expect(screen.queryByText(/The import runs every hour/)).toBeNull();
  });

  it('does not guess when the membership cannot be read', async () => {
    await renderRss({ error: { message: 'timeout' } });
    expect(screen.getByText(/We could not check your membership/)).toBeInTheDocument();
    expect(screen.queryByText(/Imports need a membership/)).toBeNull();
  });
});

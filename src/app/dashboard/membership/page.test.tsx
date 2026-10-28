/**
 * @vitest-environment jsdom
 */
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));
const state = vi.hoisted(() => ({ page: null as unknown }));
vi.mock('../_lib/member', () => ({ loadMemberPage: async () => state.page }));
vi.mock('@/lib/stripe/prices', () => ({
  getDisplayPrices: async () => ({ featured: { formatted: '$240 a year' } }),
}));
vi.mock('./actions', () => ({
  addFeatured: vi.fn(),
  joinFeaturedWaitlist: vi.fn(),
  openBillingPortal: vi.fn(),
}));

import { createFakeSupabase, dashboardOrganization, readyMemberPage } from '../_lib/test-helpers';
import DashboardMembershipPage from './page';

const MONTHLY = {
  tier: 'monthly',
  status: 'active',
  featured_addon: false,
  posts_per_year: 12,
  current_period_end: '2027-10-24T19:00:00Z',
  status_changed_at: '2026-01-10T00:00:00Z',
  stripe_customer_id: 'cus_123',
  stripe_subscription_id: 'sub_123',
};

afterEach(cleanup);

async function renderMembership(featuredComped: boolean) {
  const supabase = createFakeSupabase({ responses: { 'memberships.select': { data: MONTHLY } } });
  state.page = readyMemberPage(
    supabase,
    dashboardOrganization({ featured_comped: featuredComped, featured: featuredComped }),
  );
  render(await DashboardMembershipPage());
}

describe('Membership tab', () => {
  it('offers the Featured add-on with a charge form to a paid plan without it', async () => {
    await renderMembership(false);
    expect(screen.getByRole('heading', { name: 'Featured add-on' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Add Featured' })).toBeInTheDocument();
  });

  it('never offers a charge to an organization with an admin Featured comp, and tags it', async () => {
    await renderMembership(true);
    expect(screen.queryByRole('heading', { name: 'Featured add-on' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Add Featured' })).toBeNull();
    expect(screen.getByText('Featured')).toBeInTheDocument();
    expect(
      screen.getByText(
        'Featured placement is complimentary for your organization, so there is nothing to add.',
      ),
    ).toBeInTheDocument();
  });
});

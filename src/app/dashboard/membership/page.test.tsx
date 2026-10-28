/**
 * @vitest-environment jsdom
 */
import { cleanup, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));
const state = vi.hoisted(() => ({ page: null as unknown }));
vi.mock('../_lib/member', () => ({ loadMemberPage: async () => state.page }));
const invoices = vi.hoisted(() => ({ list: vi.fn() }));
vi.mock('../_lib/invoices', () => ({ listMembershipInvoices: invoices.list }));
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

const PAID_INVOICE = {
  id: 'in_1',
  number: 'VCN-0001',
  issuedAt: '2026-10-24T19:00:00.000Z',
  amount: '$240',
  status: 'Paid',
  url: 'https://invoice.stripe.com/i/acct_1/test_in_1',
};

afterEach(() => {
  cleanup();
  invoices.list.mockReset();
});

async function renderMembership(featuredComped: boolean, membership: object = MONTHLY) {
  invoices.list.mockResolvedValue({ kind: 'listed', invoices: [] });
  const supabase = createFakeSupabase({
    responses: { 'memberships.select': { data: membership } },
  });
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

  it('lists the invoices of a membership Stripe bills, with a link to each hosted invoice', async () => {
    invoices.list.mockResolvedValue({
      kind: 'listed',
      invoices: [
        PAID_INVOICE,
        { ...PAID_INVOICE, id: 'in_2', number: null, url: null, status: 'Voided' },
      ],
    });
    const supabase = createFakeSupabase({ responses: { 'memberships.select': { data: MONTHLY } } });
    state.page = readyMemberPage(supabase, dashboardOrganization());
    render(await DashboardMembershipPage());
    expect(invoices.list).toHaveBeenCalledWith('cus_123');
    const section = screen.getByRole('region', { name: 'Invoices' });
    const table = within(section).getByRole('table');
    const rows = within(table).getAllByRole('row');
    expect(rows).toHaveLength(3);
    expect(rows[1]).toHaveTextContent('Oct 24, 2026');
    expect(rows[1]).toHaveTextContent('$240');
    expect(rows[1]).toHaveTextContent('Paid');
    const link = within(rows[1]).getByRole('link', {
      name: 'View the invoice of Oct 24, 2026, number VCN-0001 (opens in a new tab)',
    });
    expect(link).toHaveAttribute('href', PAID_INVOICE.url);
    expect(link).toHaveAttribute('target', '_blank');
    expect(link).toHaveAttribute('rel', 'noopener noreferrer');
    expect(within(rows[2]).queryByRole('link')).toBeNull();
    expect(rows[2]).toHaveTextContent('Not available');
  });

  it('says there are no invoices yet for a new paid membership', async () => {
    await renderMembership(false);
    expect(screen.getByRole('heading', { name: 'Invoices' })).toBeInTheDocument();
    expect(screen.getByText('There are no invoices yet.')).toBeInTheDocument();
  });

  it('reads no invoices for a founding or comped membership, which Stripe never bills', async () => {
    await renderMembership(false, {
      ...MONTHLY,
      tier: 'founding',
      status: 'comped',
      stripe_customer_id: null,
      stripe_subscription_id: null,
    });
    await renderMembership(false, { ...MONTHLY, tier: 'weekly', status: 'comped' });
    expect(invoices.list).not.toHaveBeenCalled();
    expect(screen.queryByRole('heading', { name: 'Invoices' })).toBeNull();
  });

  it('leaves the list out without a Stripe key and says so when Stripe fails', async () => {
    const supabase = createFakeSupabase({ responses: { 'memberships.select': { data: MONTHLY } } });
    state.page = readyMemberPage(supabase, dashboardOrganization());
    invoices.list.mockResolvedValue({ kind: 'unavailable' });
    render(await DashboardMembershipPage());
    expect(screen.queryByRole('heading', { name: 'Invoices' })).toBeNull();
    cleanup();
    invoices.list.mockResolvedValue({ kind: 'error' });
    render(await DashboardMembershipPage());
    expect(
      screen.getByText('We could not load your invoices. Reload the page in a minute.'),
    ).toBeInTheDocument();
  });
});

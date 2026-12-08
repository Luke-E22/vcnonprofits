import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';

const mocks = vi.hoisted(() => ({
  getProfile: vi.fn(),
  getDisplayPrices: vi.fn(),
  getPublicSettings: vi.fn(),
  getOrganizationBySlug: vi.fn(),
  getOrganizationsByIds: vi.fn(),
  createAdminClient: vi.fn(),
}));

vi.mock('server-only', () => ({}));
vi.mock('@/lib/auth/session', () => ({ getProfile: mocks.getProfile }));
vi.mock('@/lib/stripe/prices', () => ({ getDisplayPrices: mocks.getDisplayPrices }));
vi.mock('@/lib/data', () => ({
  data: {
    getPublicSettings: mocks.getPublicSettings,
    getOrganizationBySlug: mocks.getOrganizationBySlug,
    getOrganizationsByIds: mocks.getOrganizationsByIds,
  },
}));
vi.mock('@/lib/supabase/admin', () => ({ createAdminClient: mocks.createAdminClient }));
vi.mock('@/app/join/actions', () => ({
  startCheckout: vi.fn(async () => ({ status: 'idle' })),
  joinFeaturedWaitlist: vi.fn(async () => ({ status: 'idle' })),
}));

import { capFromSetting } from './_lib/featured';
import JoinPage, { metadata } from './page';

const NO_PRICES = { quarterly: null, monthly: null, weekly: null, featured: null };
const ORG_ID = '11111111-1111-4111-8111-111111111111';
const ORGANIZATION = {
  id: ORG_ID,
  slug: 'food-bank-oxnard',
  name: 'Food Bank',
  cause_areas: ['basic_needs', 'health'],
};

/** A service role client whose Featured count per cause comes from the map. */
function adminCounting(counts: Record<string, number>) {
  return {
    from: () => ({
      select: () => ({
        eq: () => ({
          contains: async (_column: string, [cause]: string[]) => ({
            count: counts[cause] ?? 0,
            error: null,
          }),
        }),
      }),
    }),
  };
}

async function renderPage(params: Record<string, string> = {}) {
  render(await JoinPage({ searchParams: Promise.resolve(params) }));
}

beforeEach(() => {
  for (const mock of Object.values(mocks)) mock.mockReset();
  mocks.getProfile.mockResolvedValue(null);
  mocks.getDisplayPrices.mockResolvedValue(NO_PRICES);
  mocks.getPublicSettings.mockResolvedValue({ 'featured.cap_per_cause': null });
  mocks.getOrganizationBySlug.mockResolvedValue(null);
  mocks.getOrganizationsByIds.mockResolvedValue([]);
  mocks.createAdminClient.mockReturnValue(null);
});

afterEach(cleanup);

describe('/join', () => {
  it('has a title and a description', () => {
    expect(metadata.title).toBe('Join the coalition');
    expect(metadata.description).toBeTruthy();
  });

  it('renders in preview mode: every card says pricing is to be confirmed', async () => {
    await renderPage();
    expect(screen.getAllByRole('heading', { level: 1 })).toHaveLength(1);
    expect(
      screen.getByRole('heading', { level: 1, name: 'Join the coalition' }),
    ).toBeInTheDocument();
    expect(
      screen.getByText(/^As a member, you get a verified profile in the Directory/),
    ).toBeInTheDocument();
    expect(screen.getAllByText('Pricing to be confirmed')).toHaveLength(4);
    for (const tier of ['quarterly', 'monthly', 'weekly']) {
      expect(screen.getByRole('link', { name: `Choose the ${tier} plan` })).toHaveAttribute(
        'href',
        `/join/start?tier=${tier}`,
      );
    }
    expect(document.querySelectorAll('.vcn-btn-primary')).toHaveLength(1);
    expect(
      screen.getByRole('link', { name: 'Already a member? Go to your dashboard' }),
    ).toHaveAttribute('href', '/dashboard');
    expect(screen.getByRole('heading', { name: 'Featured add-on' })).toBeInTheDocument();
    expect(screen.queryByText(/limited to/)).not.toBeInTheDocument();
    expect(screen.queryByText('Waitlist')).not.toBeInTheDocument();
    expect(document.body.textContent).not.toMatch(/deductib|tax/i);
  });

  it('shows Stripe prices as formatted', async () => {
    mocks.getDisplayPrices.mockResolvedValue({
      ...NO_PRICES,
      // A made-up test amount, never shown on the site.
      monthly: {
        key: 'monthly',
        priceId: 'price_test',
        unitAmount: 12345,
        currency: 'usd',
        interval: 'year',
        intervalCount: 1,
        formatted: '$123.45 a year',
      },
    });
    await renderPage();
    expect(screen.getByText('$123.45 a year')).toBeInTheDocument();
    expect(screen.getAllByText('Pricing to be confirmed')).toHaveLength(3);
  });

  it('mentions the cap per cause area only when one is set', async () => {
    mocks.getPublicSettings.mockResolvedValue({ 'featured.cap_per_cause': 3 });
    await renderPage();
    expect(
      screen.getByText('Featured is limited to 3 organizations in each cause area.'),
    ).toBeInTheDocument();
    expect(mocks.getPublicSettings).toHaveBeenCalledWith(['featured.cap_per_cause']);
  });

  it('shows the waitlist when the chosen organization has a full cause', async () => {
    mocks.getPublicSettings.mockResolvedValue({ 'featured.cap_per_cause': 2 });
    mocks.getOrganizationBySlug.mockResolvedValue(ORGANIZATION);
    mocks.createAdminClient.mockReturnValue(adminCounting({ basic_needs: 2, health: 1 }));
    await renderPage({ org: 'food-bank-oxnard' });
    expect(mocks.getOrganizationBySlug).toHaveBeenCalledWith('food-bank-oxnard');
    expect(screen.getByText('Waitlist')).toBeInTheDocument();
    expect(
      screen.getByText(/Featured is full in Food, housing and crisis for now/),
    ).toBeInTheDocument();
    expect(screen.getByLabelText('Email')).toBeInTheDocument();
  });

  it('uses the signed-in member organization when no org is given', async () => {
    mocks.getProfile.mockResolvedValue({ id: 'user-1', org_id: ORG_ID });
    mocks.getOrganizationsByIds.mockResolvedValue([ORGANIZATION]);
    mocks.getPublicSettings.mockResolvedValue({ 'featured.cap_per_cause': 2 });
    mocks.createAdminClient.mockReturnValue(adminCounting({ health: 5 }));
    await renderPage();
    expect(mocks.getOrganizationsByIds).toHaveBeenCalledWith([ORG_ID]);
    expect(screen.getByText(/Featured is full in Health for now/)).toBeInTheDocument();
  });

  it('explains without a waitlist when no cap is set', async () => {
    mocks.getOrganizationBySlug.mockResolvedValue(ORGANIZATION);
    mocks.createAdminClient.mockReturnValue(adminCounting({ basic_needs: 9 }));
    await renderPage({ org: 'food-bank-oxnard' });
    expect(screen.queryByText('Waitlist')).not.toBeInTheDocument();
    expect(screen.getByText(/Add Featured when you choose a plan/)).toBeInTheDocument();
  });

  it('explains without a waitlist when a cap is set and every cause has room', async () => {
    mocks.getPublicSettings.mockResolvedValue({ 'featured.cap_per_cause': 10 });
    mocks.getOrganizationBySlug.mockResolvedValue(ORGANIZATION);
    mocks.createAdminClient.mockReturnValue(adminCounting({ basic_needs: 9, health: 0 }));
    await renderPage({ org: 'food-bank-oxnard' });
    expect(
      screen.getByText('Featured is limited to 10 organizations in each cause area.'),
    ).toBeInTheDocument();
    expect(screen.queryByText('Waitlist')).not.toBeInTheDocument();
    expect(screen.getByText(/Add Featured when you choose a plan/)).toBeInTheDocument();
  });
});

describe('capFromSetting', () => {
  it('accepts only a positive whole number', () => {
    expect(capFromSetting(3)).toBe(3);
    for (const value of [null, undefined, 0, -1, 2.5, '3', {}]) {
      expect(capFromSetting(value)).toBeNull();
    }
  });
});

describe('/join when the Featured count fails', () => {
  it('still renders the Featured card without a waitlist', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    mocks.getPublicSettings.mockResolvedValue({ 'featured.cap_per_cause': 2 });
    mocks.getOrganizationBySlug.mockResolvedValue(ORGANIZATION);
    mocks.createAdminClient.mockReturnValue({
      from: () => ({
        select: () => ({
          eq: () => ({
            contains: async () => ({ count: null, error: { message: 'gateway timeout' } }),
          }),
        }),
      }),
    });
    await renderPage({ org: 'food-bank-oxnard' });
    expect(screen.getByRole('heading', { name: 'Featured add-on' })).toBeInTheDocument();
    expect(screen.queryByText('Waitlist')).not.toBeInTheDocument();
  });
});

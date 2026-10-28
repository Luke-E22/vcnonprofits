import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';

const mocks = vi.hoisted(() => ({
  getUser: vi.fn(),
  getProfile: vi.fn(),
  getDisplayPrices: vi.fn(),
  getOrganizationsByIds: vi.fn(),
  getOrganizationBySlug: vi.fn(),
}));

vi.mock('server-only', () => ({}));
vi.mock('@/lib/auth/session', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/auth/session')>()),
  getUser: mocks.getUser,
  getProfile: mocks.getProfile,
}));
vi.mock('@/lib/data', () => ({
  data: {
    getOrganizationsByIds: mocks.getOrganizationsByIds,
    getOrganizationBySlug: mocks.getOrganizationBySlug,
  },
}));
vi.mock('@/lib/stripe/prices', () => ({ getDisplayPrices: mocks.getDisplayPrices }));
vi.mock('@/app/join/actions', () => ({
  startCheckout: vi.fn(async () => ({ status: 'idle' })),
  joinFeaturedWaitlist: vi.fn(async () => ({ status: 'idle' })),
}));

import type { DisplayPrice } from '@/lib/stripe/prices';

import JoinStartPage, { metadata } from './page';

const NO_PRICES = { quarterly: null, monthly: null, weekly: null, featured: null };

// A made-up test amount, never shown on the site.
function price(key: DisplayPrice['key'], formatted: string): DisplayPrice {
  return {
    key,
    priceId: `price_test_${key}`,
    unitAmount: 12345,
    currency: 'usd',
    interval: 'year',
    intervalCount: 1,
    formatted,
  };
}

const ORG_ID = '11111111-1111-4111-8111-111111111111';
const ORGANIZATION = {
  id: ORG_ID,
  slug: 'food-bank-oxnard',
  name: 'Food Bank',
  ein: '123456789',
  city_normalized: 'Oxnard',
  verified: true,
  claimed_by: 'user-1',
};

async function renderPage(params: Record<string, string>) {
  render(await JoinStartPage({ searchParams: Promise.resolve(params) }));
}

beforeEach(() => {
  for (const mock of Object.values(mocks)) mock.mockReset();
  mocks.getUser.mockResolvedValue(null);
  mocks.getProfile.mockResolvedValue(null);
  mocks.getDisplayPrices.mockResolvedValue(NO_PRICES);
  mocks.getOrganizationsByIds.mockResolvedValue([]);
  mocks.getOrganizationBySlug.mockResolvedValue(null);
});

afterEach(cleanup);

describe('/join/start', () => {
  it('has a title, a description and stays out of search results', () => {
    expect(metadata.title).toBe('Start your membership');
    expect(metadata.description).toBeTruthy();
    expect(metadata.robots).toMatchObject({ index: false });
  });

  it('sends an unknown or missing tier back to the plans', async () => {
    await renderPage({ tier: 'founding' });
    expect(screen.getByRole('heading', { level: 1, name: 'Choose a plan' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'See the plans' })).toHaveAttribute('href', '/join');
    expect(mocks.getUser).not.toHaveBeenCalled();
  });

  it('signed out (and in preview mode) explains and links to sign-in with next', async () => {
    await renderPage({ tier: 'monthly' });
    expect(screen.getAllByRole('heading', { level: 1 })).toHaveLength(1);
    expect(screen.getByRole('heading', { level: 1, name: 'Sign in to join' })).toBeInTheDocument();
    const signIn = screen.getByRole('link', { name: 'Sign in to continue' });
    expect(signIn).toHaveAttribute('href', '/login?next=%2Fjoin%2Fstart%3Ftier%3Dmonthly');
    expect(signIn).toHaveClass('vcn-btn-primary');
    expect(screen.getByText('Member monthly')).toBeInTheDocument();
    expect(screen.getByText('Pricing to be confirmed')).toBeInTheDocument();
    expect(screen.queryByLabelText('Find your organization')).not.toBeInTheDocument();
  });

  it('signed in shows the picker, preselecting the profile organization', async () => {
    mocks.getUser.mockResolvedValue({ id: 'user-1', email: 'a@b.org' });
    mocks.getProfile.mockResolvedValue({ id: 'user-1', org_id: ORG_ID, role: 'member' });
    mocks.getOrganizationsByIds.mockResolvedValue([{ id: ORG_ID, slug: ORGANIZATION.slug }]);
    mocks.getOrganizationBySlug.mockResolvedValue(ORGANIZATION);
    mocks.getDisplayPrices.mockResolvedValue({
      ...NO_PRICES,
      monthly: price('monthly', '$123.45 a year'),
    });

    await renderPage({ tier: 'monthly' });
    expect(
      screen.getByRole('heading', { level: 1, name: 'Choose your organization' }),
    ).toBeInTheDocument();
    expect(screen.getByLabelText('Find your organization')).toBeInTheDocument();
    expect(
      screen.getByText('Pick the nonprofit your monthly membership is for.', { exact: false }),
    ).toBeInTheDocument();
    const chosen = screen.getByRole('radio', { name: /Food Bank/ });
    expect(chosen).toHaveAttribute('aria-checked', 'true');
    expect(chosen).toHaveTextContent('Oxnard · EIN 12-3456789');
    expect(document.querySelector<HTMLInputElement>('input[name="orgId"]')?.value).toBe(ORG_ID);
    expect(document.querySelector<HTMLInputElement>('input[name="tier"]')?.value).toBe('monthly');
    expect(screen.getByRole('button', { name: 'Continue to payment' })).toBeInTheDocument();
    expect(screen.getByText('$123.45 a year')).toBeInTheDocument();
    expect(screen.queryByText('Payment is not set up yet.')).not.toBeInTheDocument();
    // No Featured price, no Featured checkbox.
    expect(screen.queryByRole('checkbox')).not.toBeInTheDocument();
    expect(mocks.getOrganizationsByIds).toHaveBeenCalledWith([ORG_ID]);
  });

  it('signed in without an organization starts with nothing chosen', async () => {
    mocks.getUser.mockResolvedValue({ id: 'user-1', email: 'a@b.org' });
    mocks.getProfile.mockResolvedValue({ id: 'user-1', org_id: null, role: 'donor' });
    await renderPage({ tier: 'weekly' });
    expect(screen.queryByRole('radio')).not.toBeInTheDocument();
    expect(document.querySelector<HTMLInputElement>('input[name="orgId"]')?.value).toBe('');
    expect(mocks.getOrganizationsByIds).not.toHaveBeenCalled();
  });

  it('shows the Featured add-on when its price exists, and flags a missing plan price', async () => {
    mocks.getUser.mockResolvedValue({ id: 'user-1', email: 'a@b.org' });
    mocks.getDisplayPrices.mockResolvedValue({
      ...NO_PRICES,
      featured: price('featured', '$67.89 a year'),
    });
    await renderPage({ tier: 'quarterly' });
    expect(
      screen.getByRole('checkbox', { name: 'Add Featured placement in Donor Match' }),
    ).toBeInTheDocument();
    expect(screen.getByText(/\$67\.89 a year, on top of your plan/)).toBeInTheDocument();
    expect(screen.getByText('Payment is not set up yet.')).toBeInTheDocument();
    expect(screen.getByText('Pricing to be confirmed')).toBeInTheDocument();
  });
});

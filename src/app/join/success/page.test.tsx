import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';

const mocks = vi.hoisted(() => ({
  getStripe: vi.fn(),
  retrieve: vi.fn(),
  getUser: vi.fn(),
  getOrganizationsByIds: vi.fn(),
  getOrganizationBySlug: vi.fn(),
  createAdminClient: vi.fn(),
}));

vi.mock('server-only', () => ({}));
vi.mock('@/lib/stripe/client', () => ({ getStripe: mocks.getStripe }));
vi.mock('@/lib/auth/session', () => ({ getUser: mocks.getUser }));
vi.mock('@/lib/data', () => ({
  data: {
    getOrganizationsByIds: mocks.getOrganizationsByIds,
    getOrganizationBySlug: mocks.getOrganizationBySlug,
  },
}));
vi.mock('@/lib/supabase/admin', () => ({ createAdminClient: mocks.createAdminClient }));

import { claimStateFor, isCheckoutSessionId, loadSuccessView } from '../_lib/success';
import JoinSuccessPage, { metadata } from './page';

const SESSION_ID = 'cs_test_a1B2c3D4e5F6g7H8';
const ORG_ID = '11111111-1111-4111-8111-111111111111';
const USER = { id: 'user-1', email: 'director@foodbank.example' };
const ORGANIZATION = {
  id: ORG_ID,
  slug: 'food-bank-oxnard',
  name: 'Food Bank',
  claimed_by: 'user-1',
};

function session(overrides: Record<string, unknown> = {}) {
  return {
    id: SESSION_ID,
    status: 'complete',
    client_reference_id: ORG_ID,
    subscription: 'sub_123',
    metadata: { org_id: ORG_ID, user_id: 'user-1', tier: 'monthly' },
    ...overrides,
  };
}

/** A service role client whose memberships read answers with this row. */
function adminWith(row: Record<string, unknown> | null) {
  const maybeSingle = vi.fn(async () => ({ data: row, error: null }));
  const eq = vi.fn(() => ({ maybeSingle }));
  const select = vi.fn(() => ({ eq }));
  const from = vi.fn(() => ({ select }));
  return { from, select, eq };
}

async function renderPage(params: Record<string, string> = {}) {
  render(await JoinSuccessPage({ searchParams: Promise.resolve(params) }));
}

beforeEach(() => {
  for (const mock of Object.values(mocks)) mock.mockReset();
  mocks.getStripe.mockReturnValue({ checkout: { sessions: { retrieve: mocks.retrieve } } });
  mocks.retrieve.mockResolvedValue(session());
  mocks.getUser.mockResolvedValue(USER);
  mocks.getOrganizationsByIds.mockResolvedValue([{ id: ORG_ID, slug: ORGANIZATION.slug }]);
  mocks.getOrganizationBySlug.mockResolvedValue(ORGANIZATION);
  mocks.createAdminClient.mockReturnValue(
    adminWith({ status: 'active', stripe_subscription_id: 'sub_123' }),
  );
});

afterEach(cleanup);

describe('/join/success', () => {
  it('is not indexed and has a title that fits every state', () => {
    expect(metadata.robots).toMatchObject({ index: false });
    expect(metadata.title).toBe('Membership checkout');
    expect(metadata.description).toBeTruthy();
  });

  it('shows a plain confirmation without Stripe', async () => {
    mocks.getStripe.mockReturnValue(null);
    await renderPage({ session_id: SESSION_ID });
    expect(
      screen.getByRole('heading', { level: 1, name: 'Thank you for joining' }),
    ).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Go to your dashboard' })).toHaveAttribute(
      'href',
      '/dashboard',
    );
    expect(mocks.retrieve).not.toHaveBeenCalled();
  });

  it('shows a plain confirmation without a session id, or with a malformed one', async () => {
    await renderPage();
    expect(
      screen.getByRole('heading', { level: 1, name: 'Thank you for joining' }),
    ).toBeInTheDocument();
    cleanup();
    await renderPage({ session_id: '../../etc' });
    expect(
      screen.getByRole('heading', { level: 1, name: 'Thank you for joining' }),
    ).toBeInTheDocument();
    expect(mocks.retrieve).not.toHaveBeenCalled();
  });

  it('welcomes a member whose claim is approved and whose membership has arrived', async () => {
    await renderPage({ session_id: SESSION_ID });
    expect(mocks.retrieve).toHaveBeenCalledWith(SESSION_ID);
    expect(
      screen.getByRole('heading', { level: 1, name: 'Welcome to the coalition.' }),
    ).toBeInTheDocument();
    expect(screen.getByText('Thank you for joining on behalf of Food Bank.')).toBeInTheDocument();
    expect(screen.getByText('Your membership is active.')).toBeInTheDocument();
    expect(screen.getByText('Your plan: Member monthly.')).toBeInTheDocument();
    expect(screen.queryByText(/claim on this profile is pending/)).not.toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Go to your dashboard' })).toHaveAttribute(
      'href',
      '/dashboard',
    );
    expect(document.querySelectorAll('.vcn-btn-primary')).toHaveLength(1);
  });

  it('says the claim is pending and links to the claim page when nobody has claimed it', async () => {
    mocks.getOrganizationBySlug.mockResolvedValue({ ...ORGANIZATION, claimed_by: null });
    await renderPage({ session_id: SESSION_ID });
    expect(screen.getByText('Your claim on this profile is pending.')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Finish your claim' })).toHaveAttribute(
      'href',
      '/claim/food-bank-oxnard',
    );
    expect(screen.queryByRole('link', { name: 'Go to your dashboard' })).not.toBeInTheDocument();
  });

  it('does not send the payer into a second claim when someone else holds the profile', async () => {
    mocks.getOrganizationBySlug.mockResolvedValue({ ...ORGANIZATION, claimed_by: 'someone-else' });
    await renderPage({ session_id: SESSION_ID });
    expect(screen.getByText('Someone else has already claimed this profile.')).toBeInTheDocument();
    expect(screen.queryByText(/claim on this profile is pending/)).not.toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Finish your claim' })).not.toBeInTheDocument();
    expect(document.querySelector('a[href^="/claim/"]')).toBeNull();
    expect(screen.getByRole('link', { name: 'View the profile' })).toHaveAttribute(
      'href',
      '/directory/food-bank-oxnard',
    );
    expect(document.querySelectorAll('.vcn-btn-primary')).toHaveLength(0);
  });

  it('says the membership is on its way while the webhook has not written it', async () => {
    mocks.createAdminClient.mockReturnValue(adminWith(null));
    await renderPage({ session_id: SESSION_ID });
    expect(
      screen.getByText('Your membership is on its way. Refresh in a moment.'),
    ).toBeInTheDocument();
    expect(screen.queryByText('Your membership is active.')).not.toBeInTheDocument();
  });

  it('does not count an older, still active subscription on the row as this membership', async () => {
    mocks.createAdminClient.mockReturnValue(
      adminWith({ status: 'active', stripe_subscription_id: 'sub_old' }),
    );
    await renderPage({ session_id: SESSION_ID });
    expect(screen.getByText(/Your membership is on its way/)).toBeInTheDocument();
  });

  it('does not count a canceled row as this membership', async () => {
    mocks.createAdminClient.mockReturnValue(
      adminWith({ status: 'canceled', stripe_subscription_id: 'sub_123' }),
    );
    await renderPage({ session_id: SESSION_ID });
    expect(screen.getByText(/Your membership is on its way/)).toBeInTheDocument();
  });

  it('says checkout did not finish for an open or expired session', async () => {
    mocks.retrieve.mockResolvedValue(session({ status: 'expired' }));
    await renderPage({ session_id: SESSION_ID });
    expect(
      screen.getByRole('heading', { level: 1, name: 'Checkout did not finish' }),
    ).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'See the plans' })).toHaveAttribute('href', '/join');
  });

  it('shows only the plain confirmation to someone who did not start the checkout', async () => {
    mocks.getUser.mockResolvedValue({ id: 'someone-else' });
    await renderPage({ session_id: SESSION_ID });
    expect(
      screen.getByRole('heading', { level: 1, name: 'Thank you for joining' }),
    ).toBeInTheDocument();
    expect(screen.queryByText(/Food Bank/)).not.toBeInTheDocument();
    cleanup();
    mocks.getUser.mockResolvedValue(null);
    await renderPage({ session_id: SESSION_ID });
    expect(screen.queryByText(/Food Bank/)).not.toBeInTheDocument();
  });

  it('names no organization for a session without metadata.user_id', async () => {
    mocks.retrieve.mockResolvedValue(session({ metadata: { tier: 'monthly' } }));
    mocks.getUser.mockResolvedValue({ id: 'someone-else' });
    expect(await loadSuccessView(SESSION_ID)).toEqual({ kind: 'plain' });
    mocks.getUser.mockResolvedValue(USER);
    expect(await loadSuccessView(SESSION_ID)).toEqual({ kind: 'plain' });
    expect(mocks.getOrganizationsByIds).not.toHaveBeenCalled();
  });

  it('falls back to the plain confirmation when Stripe cannot read the session', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    mocks.retrieve.mockRejectedValue(new Error('No such checkout.session'));
    await renderPage({ session_id: SESSION_ID });
    expect(
      screen.getByRole('heading', { level: 1, name: 'Thank you for joining' }),
    ).toBeInTheDocument();
  });
});

describe('loadSuccessView', () => {
  it('reads the membership row by organization with the service role', async () => {
    const admin = adminWith({ status: 'active', stripe_subscription_id: 'sub_123' });
    mocks.createAdminClient.mockReturnValue(admin);
    const view = await loadSuccessView(SESSION_ID);
    expect(admin.from).toHaveBeenCalledWith('memberships');
    expect(admin.eq).toHaveBeenCalledWith('org_id', ORG_ID);
    expect(view).toEqual({
      kind: 'welcome',
      organization: { name: 'Food Bank', slug: 'food-bank-oxnard' },
      planName: 'Member monthly',
      claim: 'yours',
      membershipArrived: true,
    });
  });

  it('takes an injected Stripe and reports no membership without a service role', async () => {
    mocks.createAdminClient.mockReturnValue(null);
    const retrieve = vi.fn(async () => session({ subscription: { id: 'sub_123' } }));
    const view = await loadSuccessView(SESSION_ID, {
      stripe: { checkout: { sessions: { retrieve } } } as never,
    });
    expect(retrieve).toHaveBeenCalledWith(SESSION_ID);
    expect(view).toMatchObject({ kind: 'welcome', membershipArrived: false });
  });

  it('tells the three claim states apart', () => {
    expect(claimStateFor(null, 'user-1')).toBe('unclaimed');
    expect(claimStateFor(undefined, 'user-1')).toBe('unclaimed');
    expect(claimStateFor('user-1', 'user-1')).toBe('yours');
    expect(claimStateFor('user-2', 'user-1')).toBe('claimed_by_other');
  });

  it('accepts only Checkout Session ids', () => {
    expect(isCheckoutSessionId(SESSION_ID)).toBe(true);
    expect(isCheckoutSessionId('cs_live_a1B2c3D4e5F6')).toBe(true);
    for (const value of [null, '', 'pi_123456789', 'cs_x', 'cs_test_abc/../../x']) {
      expect(isCheckoutSessionId(value)).toBe(false);
    }
  });
});

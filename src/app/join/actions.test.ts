import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  getUser: vi.fn(),
  getOrganizationsByIds: vi.fn(),
  createMembershipCheckout: vi.fn(),
  createAdminClient: vi.fn(),
  createClient: vi.fn(),
  readFeaturedCap: vi.fn(),
  fullCausesFor: vi.fn(),
  redirect: vi.fn((url: string) => {
    throw new Error(`REDIRECT ${url}`);
  }),
}));

vi.mock('server-only', () => ({}));
vi.mock('next/navigation', () => ({ redirect: mocks.redirect }));
vi.mock('@/lib/auth/session', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/auth/session')>()),
  getUser: mocks.getUser,
}));
vi.mock('@/lib/data', () => ({
  data: { getOrganizationsByIds: mocks.getOrganizationsByIds },
}));
vi.mock('@/lib/stripe/checkout', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/stripe/checkout')>()),
  createMembershipCheckout: mocks.createMembershipCheckout,
}));
vi.mock('@/lib/supabase/admin', () => ({ createAdminClient: mocks.createAdminClient }));
vi.mock('@/lib/supabase/server', () => ({ createClient: mocks.createClient }));
vi.mock('./_lib/featured', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./_lib/featured')>()),
  readFeaturedCap: mocks.readFeaturedCap,
  fullCausesFor: mocks.fullCausesFor,
}));

import {
  INITIAL_CHECKOUT_STATE,
  INITIAL_WAITLIST_STATE,
  type CheckoutState,
} from '@/components/join/types';
import { StripeSetupError, type StripeSetupErrorCode } from '@/lib/stripe/checkout';

import {
  ALREADY_FEATURED,
  CHECKOUT_FAILED,
  CHOOSE_A_PLAN,
  FEATURED_FULL_UNNAMED,
  MEMBERSHIP_EXISTS,
  ORG_NOT_FOUND,
  ORG_REQUIRED,
  PAYMENT_NOT_SET_UP,
  SIGN_IN_TO_CONTINUE,
  WAITLIST_CAUSE_ERROR,
  WAITLIST_EMAIL_ERROR,
  WAITLIST_FAILED,
  WAITLIST_NOT_SET_UP,
} from './_lib/messages';
import { joinFeaturedWaitlist, startCheckout } from './actions';

const ORG_ID = '11111111-1111-4111-8111-111111111111';
const USER = { id: 'user-1', email: 'director@foodbank.example' };
const ORG = {
  id: ORG_ID,
  slug: 'food-bank-oxnard',
  name: 'Food Bank',
  cause_areas: ['basic_needs', 'health'],
};

function form(fields: Record<string, string>): FormData {
  const formData = new FormData();
  for (const [key, value] of Object.entries(fields)) formData.set(key, value);
  return formData;
}

const VALID = { tier: 'monthly', orgId: ORG_ID };

function errorOf(state: CheckoutState) {
  if (state.status !== 'error') throw new Error(`expected an error state, got ${state.status}`);
  return state;
}

beforeEach(() => {
  for (const mock of Object.values(mocks)) mock.mockClear();
  mocks.getUser.mockResolvedValue(USER);
  mocks.getOrganizationsByIds.mockResolvedValue([ORG]);
  mocks.createMembershipCheckout.mockResolvedValue({
    sessionId: 'cs_test_123',
    url: 'https://checkout.stripe.com/c/pay/cs_test_123',
  });
  mocks.readFeaturedCap.mockResolvedValue(2);
  mocks.fullCausesFor.mockResolvedValue(['basic_needs']);
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe('startCheckout', () => {
  it('creates the Checkout Session and redirects to it', async () => {
    await expect(
      startCheckout(INITIAL_CHECKOUT_STATE, form({ ...VALID, featured: 'on' })),
    ).rejects.toThrow('REDIRECT https://checkout.stripe.com/c/pay/cs_test_123');
    expect(mocks.getOrganizationsByIds).toHaveBeenCalledWith([ORG_ID]);
    expect(mocks.createMembershipCheckout).toHaveBeenCalledWith({
      orgId: ORG_ID,
      userId: 'user-1',
      tier: 'monthly',
      featured: true,
      successUrl: 'http://localhost:3300/join/success',
      cancelUrl: 'http://localhost:3300/join',
      customerEmail: 'director@foodbank.example',
    });
  });

  it('sends featured false when the box is not checked', async () => {
    await expect(startCheckout(INITIAL_CHECKOUT_STATE, form(VALID))).rejects.toThrow('REDIRECT');
    expect(mocks.createMembershipCheckout.mock.calls[0]?.[0]).toMatchObject({ featured: false });
  });

  it('refuses a tier that is not a paid plan before anything else', async () => {
    for (const tier of ['', 'founding', 'yearly']) {
      const state = errorOf(await startCheckout(INITIAL_CHECKOUT_STATE, form({ ...VALID, tier })));
      expect(state.code).toBe('invalid_tier');
      expect(state.notice?.title).toBe(CHOOSE_A_PLAN);
      expect(state.notice?.action).toEqual({ label: 'See the plans', href: '/join' });
    }
    expect(mocks.getUser).not.toHaveBeenCalled();
    expect(mocks.createMembershipCheckout).not.toHaveBeenCalled();
  });

  it('asks a signed-out person to sign in, keeping the plan', async () => {
    mocks.getUser.mockResolvedValue(null);
    const state = errorOf(await startCheckout(INITIAL_CHECKOUT_STATE, form(VALID)));
    expect(state.code).toBe('signed_out');
    expect(state.notice?.title).toBe(SIGN_IN_TO_CONTINUE);
    expect(state.notice?.action?.href).toBe('/login?next=%2Fjoin%2Fstart%3Ftier%3Dmonthly');
    expect(mocks.createMembershipCheckout).not.toHaveBeenCalled();
  });

  it('asks for an organization when none was chosen', async () => {
    for (const orgId of ['', 'not-a-uuid']) {
      const state = errorOf(
        await startCheckout(INITIAL_CHECKOUT_STATE, form({ ...VALID, orgId, featured: 'on' })),
      );
      expect(state.code).toBe('org_required');
      expect(state.orgError).toBe(ORG_REQUIRED);
      expect(state.notice).toBeNull();
      expect(state.values.featured).toBe(true);
    }
    expect(mocks.getOrganizationsByIds).not.toHaveBeenCalled();
  });

  it('re-reads the organization and refuses one that is not there', async () => {
    mocks.getOrganizationsByIds.mockResolvedValue([]);
    const state = errorOf(await startCheckout(INITIAL_CHECKOUT_STATE, form(VALID)));
    expect(state.code).toBe('org_not_found');
    expect(state.orgError).toBe(ORG_NOT_FOUND);
    expect(state.values.orgId).toBe(ORG_ID);
    expect(mocks.createMembershipCheckout).not.toHaveBeenCalled();
  });

  const NOTICE_TITLES: Record<StripeSetupErrorCode, string> = {
    stripe_not_configured: PAYMENT_NOT_SET_UP,
    price_not_configured: PAYMENT_NOT_SET_UP,
    membership_exists: MEMBERSHIP_EXISTS,
    already_featured: ALREADY_FEATURED,
    featured_cap_reached: 'Featured is full in Food, housing and crisis.',
    invalid_tier: CHOOSE_A_PLAN,
    membership_not_active: CHECKOUT_FAILED,
    payment_failed: CHECKOUT_FAILED,
    no_customer: CHECKOUT_FAILED,
  };

  for (const [code, title] of Object.entries(NOTICE_TITLES) as [StripeSetupErrorCode, string][]) {
    it(`maps the StripeSetupError ${code} to a notice in voice`, async () => {
      mocks.createMembershipCheckout.mockRejectedValue(new StripeSetupError(code, 'internal'));
      const state = errorOf(
        await startCheckout(INITIAL_CHECKOUT_STATE, form({ ...VALID, featured: 'on' })),
      );
      expect(state.code).toBe(code);
      expect(state.notice?.title).toBe(title);
      expect(state.notice?.body ?? '').not.toContain('internal');
      expect(state.values).toEqual({ orgId: ORG_ID, featured: true });
      expect(mocks.redirect).not.toHaveBeenCalled();
      if (code === 'featured_cap_reached') {
        expect(state.waitlist).toEqual({
          orgId: ORG_ID,
          causes: [{ key: 'basic_needs', label: 'Food, housing and crisis' }],
        });
        expect(mocks.fullCausesFor).toHaveBeenCalledWith(ORG.cause_areas, 2);
      } else {
        expect(state.waitlist).toBeNull();
      }
    });
  }

  it('sends an existing member to the dashboard', async () => {
    mocks.createMembershipCheckout.mockRejectedValue(
      new StripeSetupError('membership_exists', 'internal'),
    );
    const state = errorOf(await startCheckout(INITIAL_CHECKOUT_STATE, form(VALID)));
    expect(state.notice?.action).toEqual({ label: 'Go to your dashboard', href: '/dashboard' });
  });

  it('asks an organization that is Featured already to clear the box, with no waitlist', async () => {
    mocks.createMembershipCheckout.mockRejectedValue(
      new StripeSetupError('already_featured', 'Founding partners are Featured already.'),
    );
    const state = errorOf(
      await startCheckout(INITIAL_CHECKOUT_STATE, form({ ...VALID, featured: 'on' })),
    );
    expect(state.code).toBe('already_featured');
    expect(state.notice).toEqual({
      tone: 'gold',
      title: 'Your organization is Featured already.',
      body: 'It carries the Featured tag through the coalition, so there is no add-on to buy. Clear the Featured box to continue with your plan alone.',
    });
    expect(state.orgError).toBeNull();
    expect(state.waitlist).toBeNull();
    expect(mocks.fullCausesFor).not.toHaveBeenCalled();
    expect(state.values).toEqual({ orgId: ORG_ID, featured: true });
  });

  it('offers every listed cause on the waitlist when the cap cannot be re-read, naming none as full', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    mocks.fullCausesFor.mockRejectedValue(new Error('no database'));
    mocks.createMembershipCheckout.mockRejectedValue(
      new StripeSetupError('featured_cap_reached', 'internal'),
    );
    const state = errorOf(
      await startCheckout(INITIAL_CHECKOUT_STATE, form({ ...VALID, featured: 'on' })),
    );
    expect(state.waitlist?.causes.map((cause) => cause.key)).toEqual(['basic_needs', 'health']);
    expect(state.notice?.title).toBe(FEATURED_FULL_UNNAMED);
    expect(state.notice?.title).not.toMatch(/Health|Food/);
  });

  it('names no cause as full when the recount finds none', async () => {
    mocks.fullCausesFor.mockResolvedValue([]);
    mocks.createMembershipCheckout.mockRejectedValue(
      new StripeSetupError('featured_cap_reached', 'internal'),
    );
    const state = errorOf(await startCheckout(INITIAL_CHECKOUT_STATE, form(VALID)));
    expect(state.notice?.title).toBe(FEATURED_FULL_UNNAMED);
    expect(state.waitlist?.causes).toHaveLength(2);
  });

  it('reports any other failure without leaking it', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    mocks.createMembershipCheckout.mockRejectedValue(new Error('Stripe is down'));
    const state = errorOf(await startCheckout(INITIAL_CHECKOUT_STATE, form(VALID)));
    expect(state.code).toBe('unexpected');
    expect(state.notice?.title).toBe(CHECKOUT_FAILED);
    expect(JSON.stringify(state)).not.toContain('Stripe is down');
    expect(log).toHaveBeenCalled();
  });

  it('treats a session without a url as a failure', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    mocks.createMembershipCheckout.mockResolvedValue({ sessionId: 'cs_test_1', url: null });
    const state = errorOf(await startCheckout(INITIAL_CHECKOUT_STATE, form(VALID)));
    expect(state.code).toBe('unexpected');
    expect(mocks.redirect).not.toHaveBeenCalled();
  });
});

describe('joinFeaturedWaitlist', () => {
  /** The request client: featured_waitlist_public_insert lets anon and authenticated insert. */
  function fakeClient(error: { message: string; code?: string } | null = null) {
    const insert = vi.fn(async () => ({ error }));
    const from = vi.fn(() => ({ insert }));
    return { client: { from }, from, insert };
  }

  it('records the email, cause and organization through the request client', async () => {
    const { client, from, insert } = fakeClient();
    mocks.createClient.mockResolvedValue(client);
    const state = await joinFeaturedWaitlist(
      INITIAL_WAITLIST_STATE,
      form({ email: ' director@foodbank.example ', cause: 'basic_needs', orgId: ORG_ID }),
    );
    expect(state).toEqual({
      status: 'success',
      message: 'You are on the Featured waitlist for Food, housing and crisis.',
    });
    expect(from).toHaveBeenCalledWith('featured_waitlist');
    expect(mocks.createAdminClient).not.toHaveBeenCalled();
    expect(insert).toHaveBeenCalledWith({
      email: 'director@foodbank.example',
      cause_area: 'basic_needs',
      org_id: ORG_ID,
    });
  });

  it('drops an organization id that matches no active profile', async () => {
    const { client, insert } = fakeClient();
    mocks.createClient.mockResolvedValue(client);
    mocks.getOrganizationsByIds.mockResolvedValue([]);
    await joinFeaturedWaitlist(
      INITIAL_WAITLIST_STATE,
      form({ email: 'a@b.org', cause: 'youth', orgId: ORG_ID }),
    );
    expect(insert).toHaveBeenCalledWith({ email: 'a@b.org', cause_area: 'youth', org_id: null });
  });

  it('checks the email and the cause before writing', async () => {
    const { client, insert } = fakeClient();
    mocks.createClient.mockResolvedValue(client);
    const state = await joinFeaturedWaitlist(
      INITIAL_WAITLIST_STATE,
      form({ email: 'not-an-email', cause: 'Arts and culture' }),
    );
    expect(state).toEqual({
      status: 'error',
      message: null,
      emailError: WAITLIST_EMAIL_ERROR,
      causeError: WAITLIST_CAUSE_ERROR,
      values: { email: 'not-an-email', cause: 'Arts and culture' },
    });
    expect(insert).not.toHaveBeenCalled();
  });

  it('says the waitlist is not set up without Supabase', async () => {
    mocks.createClient.mockResolvedValue(null);
    const state = await joinFeaturedWaitlist(
      INITIAL_WAITLIST_STATE,
      form({ email: 'a@b.org', cause: 'youth' }),
    );
    expect(state).toMatchObject({ status: 'error', message: WAITLIST_NOT_SET_UP });
  });

  it('answers a repeat request with the same success: the person is on the list already', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    const { client, insert } = fakeClient({
      message:
        'duplicate key value violates unique constraint "featured_waitlist_org_cause_email_key"',
      code: '23505',
    });
    mocks.createClient.mockResolvedValue(client);
    const state = await joinFeaturedWaitlist(
      INITIAL_WAITLIST_STATE,
      form({ email: 'Director@FoodBank.example', cause: 'basic_needs', orgId: ORG_ID }),
    );
    expect(insert).toHaveBeenCalledTimes(1);
    expect(state).toEqual({
      status: 'success',
      message: 'You are on the Featured waitlist for Food, housing and crisis.',
    });
    expect(log).not.toHaveBeenCalled();
  });

  it('reports a failed insert in voice', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const { client } = fakeClient({ message: 'violates check constraint', code: '23514' });
    mocks.createClient.mockResolvedValue(client);
    const state = await joinFeaturedWaitlist(
      INITIAL_WAITLIST_STATE,
      form({ email: 'a@b.org', cause: 'youth' }),
    );
    expect(state).toMatchObject({ status: 'error', message: WAITLIST_FAILED });
  });
});

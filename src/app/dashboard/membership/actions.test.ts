// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));

const fake = vi.hoisted(() => ({ client: null as unknown }));
vi.mock('@/lib/supabase/server', () => ({ createClient: async () => fake.client }));
const revalidatePath = vi.hoisted(() => vi.fn());
vi.mock('next/cache', () => ({ revalidatePath }));
const redirect = vi.hoisted(() =>
  vi.fn((url: string) => {
    throw new Error(`NEXT_REDIRECT:${url}`);
  }),
);
vi.mock('next/navigation', () => ({ redirect }));
vi.mock('@/lib/auth/session', () => ({ getProfile: vi.fn(), loginPath: vi.fn() }));
const stripe = vi.hoisted(() => ({ addFeatured: vi.fn(), portal: vi.fn() }));
vi.mock('@/lib/stripe/checkout', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/stripe/checkout')>()),
  addFeaturedToMembership: stripe.addFeatured,
  createPortalSession: stripe.portal,
}));

import { site } from '@/config/site';
import { StripeSetupError } from '@/lib/stripe/checkout';

import {
  FEATURED_ALREADY_GRANTED_MESSAGE,
  FEATURED_DECLINED_MESSAGE,
  FEATURED_NOT_ON_SALE_MESSAGE,
  NO_BILLING_MESSAGE,
} from '../_lib/membership';
import { SAVE_FAILED_MESSAGE } from '../_lib/errors';
import { FEATURED_CONFIRM_ERROR } from '../_lib/schemas';
import { IDLE_STATE } from '../_lib/state';
import {
  ORG_ID,
  OTHER_ORG_ID,
  createFakeSupabase,
  formDataOf,
  type FakeSupabase,
  type FakeSupabaseOptions,
  type RecordedQuery,
} from '../_lib/test-helpers';
import { addFeatured, joinFeaturedWaitlist, openBillingPortal } from './actions';

function setup(options: FakeSupabaseOptions = {}): FakeSupabase {
  const supabase = createFakeSupabase(options);
  fake.client = supabase.client;
  return supabase;
}

beforeEach(() => {
  revalidatePath.mockClear();
  redirect.mockClear();
  stripe.addFeatured.mockReset();
  stripe.portal.mockReset();
});

describe('openBillingPortal', () => {
  it("opens the portal for the profile org's Stripe customer and redirects to it", async () => {
    const supabase = setup({
      responses: {
        'memberships.select': {
          data: { tier: 'monthly', status: 'active', stripe_customer_id: 'cus_123' },
        },
      },
    });
    stripe.portal.mockResolvedValue({ url: 'https://billing.stripe.com/session/abc' });
    await expect(openBillingPortal()).rejects.toThrow(
      'NEXT_REDIRECT:https://billing.stripe.com/session/abc',
    );
    const read = supabase.find('memberships', 'select');
    expect(read?.columns).toBe('tier, status, stripe_customer_id');
    expect(read?.filters).toEqual([['eq', 'org_id', ORG_ID]]);
    expect(stripe.portal).toHaveBeenCalledWith({
      customerId: 'cus_123',
      returnUrl: `${site.url.replace(/\/+$/, '')}/dashboard/membership`,
    });
  });

  it('has nothing to open for founding, comped or customer-less memberships', async () => {
    for (const data of [
      { tier: 'founding', status: 'comped', stripe_customer_id: null },
      { tier: 'weekly', status: 'comped', stripe_customer_id: 'cus_1' },
      { tier: 'monthly', status: 'active', stripe_customer_id: null },
      null,
    ]) {
      setup({ responses: { 'memberships.select': { data } } });
      expect((await openBillingPortal()).message).toBe(NO_BILLING_MESSAGE);
    }
    expect(stripe.portal).not.toHaveBeenCalled();
    expect(redirect).not.toHaveBeenCalled();
  });

  it('explains a Stripe that is not configured', async () => {
    setup({
      responses: {
        'memberships.select': {
          data: { tier: 'monthly', status: 'active', stripe_customer_id: 'cus_1' },
        },
      },
    });
    stripe.portal.mockRejectedValue(new StripeSetupError('stripe_not_configured', 'no key'));
    const state = await openBillingPortal();
    expect(state.status).toBe('error');
    expect(redirect).not.toHaveBeenCalled();
  });
});

describe('addFeatured', () => {
  const active = {
    'memberships.select': { data: { status: 'active', featured_addon: false } },
  };

  it('needs the confirm box before any charge', async () => {
    setup({ responses: active });
    const state = await addFeatured(IDLE_STATE, new FormData());
    expect(state.fieldErrors).toEqual({ confirm: FEATURED_CONFIRM_ERROR });
    expect(stripe.addFeatured).not.toHaveBeenCalled();
  });

  it('adds Featured for the profile org, never a form-supplied one', async () => {
    const supabase = setup({ responses: active });
    stripe.addFeatured.mockResolvedValue({
      subscriptionId: 'sub_1',
      subscriptionItemId: 'si_1',
      added: true,
    });
    const state = await addFeatured(IDLE_STATE, formDataOf({ confirm: 'on', orgId: OTHER_ORG_ID }));
    expect(stripe.addFeatured).toHaveBeenCalledWith({ orgId: ORG_ID });
    expect(state.status).toBe('success');
    expect(state.message).toMatch(/^Featured is added and the prorated charge went through\./);
    const read = supabase.find('memberships', 'select');
    expect(read?.columns).toBe('tier, status, featured_addon');
    expect(read?.filters).toEqual([['eq', 'org_id', ORG_ID]]);
    expect(revalidatePath).toHaveBeenCalledWith('/dashboard/membership');
  });

  it('says the exact decline sentence when the card fails', async () => {
    setup({ responses: active });
    stripe.addFeatured.mockRejectedValue(new StripeSetupError('payment_failed', 'declined'));
    const state = await addFeatured(IDLE_STATE, formDataOf({ confirm: 'on' }));
    expect(state).toMatchObject({ status: 'error', message: FEATURED_DECLINED_MESSAGE });
    expect(FEATURED_DECLINED_MESSAGE).toBe(
      'The card on file was declined or needs authentication. Nothing changed. Update it in Manage billing.',
    );
  });

  it('returns the full cause areas for the waitlist when the cap is reached', async () => {
    const supabase = setup({
      responses: {
        ...active,
        // Two Featured organizations already in each of this organization's causes.
        'organizations.select': (query) =>
          query.selectOptions ? { count: 2 } : { data: { cause_areas: ['arts_culture', 'youth'] } },
      },
      rpc: { settings_get: { data: [{ key: 'featured.cap_per_cause', value: 2 }] } },
    });
    stripe.addFeatured.mockRejectedValue(new StripeSetupError('featured_cap_reached', 'full'));
    const state = await addFeatured(IDLE_STATE, formDataOf({ confirm: 'on' }));
    expect(state).toMatchObject({
      status: 'error',
      message: 'Featured placement is full for your cause areas. Join the waitlist.',
      capFull: ['Arts and culture', 'Youth'],
    });
    expect(supabase.rpcCalls).toContainEqual({
      name: 'settings_get',
      args: { keys: ['featured.cap_per_cause'] },
    });
    expect(supabase.find('organizations', 'select')?.filters).toEqual([['eq', 'id', ORG_ID]]);
  });

  it('refuses a membership that is not active', async () => {
    setup({
      responses: { 'memberships.select': { data: { status: 'past_due', featured_addon: false } } },
    });
    const state = await addFeatured(IDLE_STATE, formDataOf({ confirm: 'on' }));
    expect(state.message).toBe('The Featured add-on needs an active membership.');
    expect(stripe.addFeatured).not.toHaveBeenCalled();
  });

  it('says a founding membership already holds Featured without calling Stripe', async () => {
    // Founding partners are seeded with tier founding and status comped.
    setup({
      responses: {
        'memberships.select': {
          data: { tier: 'founding', status: 'comped', featured_addon: false },
        },
      },
    });
    const state = await addFeatured(IDLE_STATE, formDataOf({ confirm: 'on' }));
    expect(state).toEqual({
      status: 'success',
      message: FEATURED_ALREADY_GRANTED_MESSAGE,
      fieldErrors: {},
    });
    expect(stripe.addFeatured).not.toHaveBeenCalled();
  });

  it('treats a founding comp an admin ended as an ended membership, not as Featured', async () => {
    // End the comp leaves tier founding and featured_addon set, with status canceled.
    setup({
      responses: {
        'memberships.select': {
          data: { tier: 'founding', status: 'canceled', featured_addon: false },
        },
      },
    });
    const state = await addFeatured(IDLE_STATE, formDataOf({ confirm: 'on' }));
    expect(state.status).toBe('error');
    expect(state.message).toBe('The Featured add-on needs an active membership.');
    expect(stripe.addFeatured).not.toHaveBeenCalled();
  });

  it('refuses a complimentary membership, which has no subscription to add to', async () => {
    setup({
      responses: {
        'memberships.select': { data: { tier: 'weekly', status: 'comped', featured_addon: false } },
      },
    });
    const state = await addFeatured(IDLE_STATE, formDataOf({ confirm: 'on' }));
    expect(state.message).toBe('The Featured add-on needs an active membership.');
    expect(stripe.addFeatured).not.toHaveBeenCalled();
  });

  it('says an active member with an admin Featured comp already holds Featured when Stripe refuses it', async () => {
    // addFeaturedToMembership refuses an admin comp or a founding partner with already_featured
    // before it reads Stripe or charges anything.
    const supabase = setup({ responses: active });
    stripe.addFeatured.mockRejectedValue(
      new StripeSetupError('already_featured', 'Featured is already included.'),
    );
    const state = await addFeatured(IDLE_STATE, formDataOf({ confirm: 'on' }));
    expect(state).toEqual({
      status: 'success',
      message: FEATURED_ALREADY_GRANTED_MESSAGE,
      fieldErrors: {},
    });
    expect(FEATURED_ALREADY_GRANTED_MESSAGE).toBe(
      'Your organization already holds Featured placement at no charge. Nothing was charged.',
    );
    expect(stripe.addFeatured).toHaveBeenCalledWith({ orgId: ORG_ID });
    expect(revalidatePath).toHaveBeenCalledWith('/dashboard/membership');
    expect(supabase.find('organizations', 'select')).toBeUndefined();
  });

  it('explains a Featured price or Stripe that is not set up', async () => {
    for (const code of ['price_not_configured', 'stripe_not_configured'] as const) {
      setup({ responses: active });
      stripe.addFeatured.mockRejectedValueOnce(new StripeSetupError(code, 'not set up'));
      const state = await addFeatured(IDLE_STATE, formDataOf({ confirm: 'on' }));
      expect(state).toMatchObject({ status: 'error', message: FEATURED_NOT_ON_SALE_MESSAGE });
    }
  });

  it('does not charge again when Featured is already on', async () => {
    setup({
      responses: { 'memberships.select': { data: { status: 'active', featured_addon: true } } },
    });
    const state = await addFeatured(IDLE_STATE, formDataOf({ confirm: 'on' }));
    expect(state.message).toBe('Featured is already on your membership.');
    expect(stripe.addFeatured).not.toHaveBeenCalled();
  });
});

describe('joinFeaturedWaitlist', () => {
  it('adds one waitlist row per full cause area for the profile org', async () => {
    const supabase = setup({
      responses: {
        'organizations.select': (query) =>
          query.selectOptions
            ? {
                count: query.filters.some(([, , value]) => JSON.stringify(value) === '["youth"]')
                  ? 3
                  : 0,
              }
            : { data: { cause_areas: ['arts_culture', 'youth'] } },
      },
      rpc: { settings_get: { data: [{ key: 'featured.cap_per_cause', value: 3 }] } },
    });
    const state = await joinFeaturedWaitlist(
      IDLE_STATE,
      formDataOf({ email: ' director@example.org ', org_id: OTHER_ORG_ID }),
    );
    expect(state.message).toBe('You are on the Featured waitlist for Youth.');
    const inserts = supabase.queries.filter(
      (q) => q.table === 'featured_waitlist' && q.operation === 'insert',
    );
    expect(inserts.map((q) => q.values)).toEqual([
      { org_id: ORG_ID, email: 'director@example.org', cause_area: 'youth' },
    ]);
    const counts = supabase.queries.filter(
      (q) => q.table === 'organizations' && q.selectOptions !== undefined,
    );
    expect(counts.map((q) => q.filters)).toEqual([
      [
        ['eq', 'featured', true],
        ['contains', 'cause_areas', ['arts_culture']],
      ],
      [
        ['eq', 'featured', true],
        ['contains', 'cause_areas', ['youth']],
      ],
    ]);
  });

  const bothFull = {
    'organizations.select': (query: RecordedQuery) =>
      query.selectOptions ? { count: 3 } : { data: { cause_areas: ['arts_culture', 'youth'] } },
  };
  const capOfThree = { settings_get: { data: [{ key: 'featured.cap_per_cause', value: 3 }] } };
  const duplicate = {
    code: '23505',
    message:
      'duplicate key value violates unique constraint "featured_waitlist_org_cause_email_key"',
  };

  it('counts a repeat join as joined', async () => {
    setup({
      responses: { ...bothFull, 'featured_waitlist.insert': { error: duplicate } },
      rpc: capOfThree,
    });
    const state = await joinFeaturedWaitlist(
      IDLE_STATE,
      formDataOf({ email: 'director@example.org' }),
    );
    expect(state).toMatchObject({
      status: 'success',
      message: 'You are on the Featured waitlist for Arts and culture, Youth.',
    });
  });

  it('records a newly full cause when the address is already listed for another', async () => {
    const supabase = setup({
      responses: {
        ...bothFull,
        'featured_waitlist.insert': (query) =>
          (query.values as { cause_area: string }).cause_area === 'arts_culture'
            ? { error: duplicate }
            : {},
      },
      rpc: capOfThree,
    });
    const state = await joinFeaturedWaitlist(
      IDLE_STATE,
      formDataOf({ email: 'Director@Example.org' }),
    );
    expect(state.status).toBe('success');
    const inserts = supabase.queries.filter(
      (q) => q.table === 'featured_waitlist' && q.operation === 'insert',
    );
    expect(inserts.map((q) => (q.values as { cause_area: string }).cause_area)).toEqual([
      'arts_culture',
      'youth',
    ]);
  });

  it('reports any other write error', async () => {
    setup({
      responses: {
        ...bothFull,
        'featured_waitlist.insert': { error: { code: '42501', message: 'permission denied' } },
      },
      rpc: capOfThree,
    });
    const state = await joinFeaturedWaitlist(
      IDLE_STATE,
      formDataOf({ email: 'director@example.org' }),
    );
    expect(state).toMatchObject({ status: 'error', message: SAVE_FAILED_MESSAGE });
  });

  it('checks the email first', async () => {
    const supabase = setup();
    const state = await joinFeaturedWaitlist(IDLE_STATE, formDataOf({ email: 'nope' }));
    expect(state.fieldErrors).toHaveProperty('email');
    expect(supabase.find('featured_waitlist', 'insert')).toBeUndefined();
  });
});

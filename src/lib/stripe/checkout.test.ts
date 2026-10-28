import { describe, expect, it, vi } from 'vitest';
import type Stripe from 'stripe';

vi.mock('server-only', () => ({}));
vi.mock('@/lib/supabase/admin', () => ({
  createAdminClient: () => null,
  isServiceRoleConfigured: () => false,
}));

import {
  StripeSetupError,
  addFeaturedToMembership,
  createFeaturedAddonCheckout,
  createMembershipCheckout,
  createPortalSession,
  withSessionIdPlaceholder,
  type CheckoutStripe,
} from './checkout';
import { PRICE_ENV, fakeMembership, fakeStore, fakeSubscription } from './test-helpers';

function fakeStripe(subscription = fakeSubscription({ priceIds: ['price_quarterly'] })) {
  const sessionsCreate = vi.fn(async (params: Stripe.Checkout.SessionCreateParams) => ({
    id: 'cs_test',
    url: 'https://checkout.stripe.com/c/pay/cs_test',
    mode: params.mode,
  }));
  const retrieve = vi.fn(async () => subscription);
  const itemsCreate = vi.fn(async (params: Stripe.SubscriptionItemCreateParams) => ({
    id: 'si_new',
    price: { id: params.price },
  }));
  const portalCreate = vi.fn(async () => ({ url: 'https://billing.stripe.com/session/test' }));
  const stripe = {
    checkout: { sessions: { create: sessionsCreate } },
    subscriptions: { retrieve },
    subscriptionItems: { create: itemsCreate },
    billingPortal: { sessions: { create: portalCreate } },
  } as unknown as CheckoutStripe;
  return { stripe, sessionsCreate, retrieve, itemsCreate, portalCreate };
}

const input = {
  orgId: 'org_1',
  userId: 'user_1',
  tier: 'quarterly' as const,
  featured: false,
  successUrl: 'https://example.org/join/success',
  cancelUrl: 'https://example.org/join',
  customerEmail: 'treasurer@example.org',
};

async function codeOf(promise: Promise<unknown>): Promise<string | undefined> {
  try {
    await promise;
    return undefined;
  } catch (error) {
    return error instanceof StripeSetupError ? error.code : `not a StripeSetupError: ${error}`;
  }
}

describe('createMembershipCheckout', () => {
  it('builds a subscription Checkout for the tier with metadata, promotion codes on and tax off', async () => {
    const { stripe, sessionsCreate } = fakeStripe();
    const store = fakeStore({ organizations: { org_1: {} } });
    const result = await createMembershipCheckout(input, { stripe, store, env: PRICE_ENV });

    expect(result).toEqual({
      sessionId: 'cs_test',
      url: 'https://checkout.stripe.com/c/pay/cs_test',
    });
    const params = sessionsCreate.mock.calls[0][0];
    expect(params).toMatchObject({
      mode: 'subscription',
      line_items: [{ price: 'price_quarterly', quantity: 1 }],
      client_reference_id: 'org_1',
      metadata: { org_id: 'org_1', user_id: 'user_1', tier: 'quarterly' },
      subscription_data: { metadata: { org_id: 'org_1', user_id: 'user_1', tier: 'quarterly' } },
      allow_promotion_codes: true,
      automatic_tax: { enabled: false },
      cancel_url: 'https://example.org/join',
      customer_email: 'treasurer@example.org',
    });
    expect(params.success_url).toBe(
      'https://example.org/join/success?session_id={CHECKOUT_SESSION_ID}',
    );
    expect(params.customer).toBeUndefined();
  });

  it('adds the Featured price as a second line item', async () => {
    const { stripe, sessionsCreate } = fakeStripe();
    const store = fakeStore({ organizations: { org_1: {} } });
    await createMembershipCheckout(
      { ...input, tier: 'weekly', featured: true },
      { stripe, store, env: PRICE_ENV },
    );
    expect(sessionsCreate.mock.calls[0][0].line_items).toEqual([
      { price: 'price_weekly', quantity: 1 },
      { price: 'price_featured', quantity: 1 },
    ]);
  });

  it('reuses the stored Stripe customer when the same person bought the lapsed membership', async () => {
    const { stripe, sessionsCreate, retrieve } = fakeStripe(
      fakeSubscription({
        id: 'sub_1',
        customer: 'cus_existing',
        status: 'canceled',
        metadata: { org_id: 'org_1', user_id: 'user_1', tier: 'quarterly' },
      }),
    );
    const store = fakeStore({
      organizations: { org_1: {} },
      memberships: [fakeMembership({ stripe_customer_id: 'cus_existing', status: 'canceled' })],
    });
    await createMembershipCheckout(input, { stripe, store, env: PRICE_ENV });
    expect(retrieve).toHaveBeenCalledWith('sub_1');
    const params = sessionsCreate.mock.calls[0][0];
    expect(params.customer).toBe('cus_existing');
    expect(params.customer_email).toBeUndefined();
  });

  it("never hands another person the organization's earlier Stripe customer", async () => {
    // Alice paid for the lapsed membership on cus_existing; Bob buys for the same organization.
    // Reusing cus_existing would show Bob Alice's email, locked, and bill on her account.
    const earlier = fakeSubscription({
      id: 'sub_1',
      customer: 'cus_existing',
      status: 'canceled',
      metadata: { org_id: 'org_1', user_id: 'user_alice', tier: 'quarterly' },
    });
    const lapsed = fakeMembership({ stripe_customer_id: 'cus_existing', status: 'canceled' });
    for (const subscription of [
      earlier,
      // A subscription made outside the site carries no buyer.
      fakeSubscription({ id: 'sub_1', customer: 'cus_existing', status: 'canceled' }),
      // The row's customer and the subscription's do not agree.
      fakeSubscription({
        id: 'sub_1',
        customer: 'cus_other',
        status: 'canceled',
        metadata: { user_id: 'user_1' },
      }),
    ]) {
      const { stripe, sessionsCreate } = fakeStripe(subscription);
      const store = fakeStore({ organizations: { org_1: {} }, memberships: [lapsed] });
      await createMembershipCheckout(
        { ...input, userId: 'user_1', customerEmail: 'bob@example.org' },
        { stripe, store, env: PRICE_ENV },
      );
      const params = sessionsCreate.mock.calls[0][0];
      expect(params.customer).toBeUndefined();
      expect(params.customer_email).toBe('bob@example.org');
    }
  });

  it('starts a new customer when the earlier subscription cannot be read or there is none', async () => {
    const failing = fakeStripe();
    failing.retrieve.mockRejectedValueOnce(new Error('No such subscription: sub_1'));
    const store = fakeStore({
      organizations: { org_1: {} },
      memberships: [fakeMembership({ stripe_customer_id: 'cus_existing', status: 'canceled' })],
    });
    await createMembershipCheckout(input, { stripe: failing.stripe, store, env: PRICE_ENV });
    expect(failing.sessionsCreate.mock.calls[0][0]).toMatchObject({
      customer_email: 'treasurer@example.org',
    });
    expect(failing.sessionsCreate.mock.calls[0][0].customer).toBeUndefined();

    const noSubscription = fakeStripe();
    await createMembershipCheckout(input, {
      stripe: noSubscription.stripe,
      store: fakeStore({
        organizations: { org_1: {} },
        memberships: [
          fakeMembership({
            stripe_customer_id: 'cus_existing',
            stripe_subscription_id: null,
            status: 'canceled',
          }),
        ],
      }),
      env: PRICE_ENV,
    });
    expect(noSubscription.retrieve).not.toHaveBeenCalled();
    expect(noSubscription.sessionsCreate.mock.calls[0][0].customer).toBeUndefined();
  });

  it('works without a store and without an email', async () => {
    const { stripe, sessionsCreate } = fakeStripe();
    await createMembershipCheckout(
      { ...input, customerEmail: null },
      { stripe, store: null, env: PRICE_ENV },
    );
    const params = sessionsCreate.mock.calls[0][0];
    expect(params.customer).toBeUndefined();
    expect(params.customer_email).toBeUndefined();
  });

  it('throws stripe_not_configured without a Stripe client', async () => {
    expect(
      await codeOf(createMembershipCheckout(input, { stripe: null, store: null, env: PRICE_ENV })),
    ).toBe('stripe_not_configured');
  });

  it('throws price_not_configured when the tier or Featured price id is unset', async () => {
    const { stripe, sessionsCreate } = fakeStripe();
    expect(
      await codeOf(
        createMembershipCheckout(input, {
          stripe,
          store: null,
          env: { STRIPE_PRICE_FEATURED: 'x' },
        }),
      ),
    ).toBe('price_not_configured');
    expect(
      await codeOf(
        createMembershipCheckout(
          { ...input, featured: true },
          { stripe, store: null, env: { STRIPE_PRICE_MEMBER_QUARTERLY: 'price_quarterly' } },
        ),
      ),
    ).toBe('price_not_configured');
    expect(sessionsCreate).not.toHaveBeenCalled();
  });

  it('refuses an organization that already holds a live or comped membership', async () => {
    const { stripe, sessionsCreate } = fakeStripe();
    for (const membership of [
      fakeMembership({ status: 'active' }),
      fakeMembership({ status: 'trialing' }),
      fakeMembership({ status: 'past_due' }),
      fakeMembership({
        tier: 'founding',
        status: 'comped',
        stripe_subscription_id: null,
        posts_per_year: null,
      }),
    ]) {
      const store = fakeStore({ organizations: { org_1: {} }, memberships: [membership] });
      expect(
        await codeOf(createMembershipCheckout(input, { stripe, store, env: PRICE_ENV })),
        membership.status,
      ).toBe('membership_exists');
    }
    expect(sessionsCreate).not.toHaveBeenCalled();
  });

  it('names the comped case in its message', async () => {
    const { stripe } = fakeStripe();
    const store = fakeStore({
      organizations: { org_1: {} },
      memberships: [fakeMembership({ status: 'comped', stripe_subscription_id: null })],
    });
    await expect(
      createMembershipCheckout(input, { stripe, store, env: PRICE_ENV }),
    ).rejects.toThrow(/comped membership/);
  });

  it('throws invalid_tier for a tier that is not a paid tier, before any Stripe call', async () => {
    const { stripe, sessionsCreate } = fakeStripe();
    for (const tier of ['founding', 'gold', '', undefined]) {
      expect(
        await codeOf(
          createMembershipCheckout(
            { ...input, tier: tier as never },
            { stripe, store: null, env: PRICE_ENV },
          ),
        ),
        String(tier),
      ).toBe('invalid_tier');
    }
    expect(sessionsCreate).not.toHaveBeenCalled();
  });

  it("throws featured_cap_reached when any of the organization's causes is full", async () => {
    const { stripe, sessionsCreate } = fakeStripe();
    const secondaryFull = fakeStore({
      organizations: {
        org_1: { cause_areas: ['basic_needs', 'health'] },
        org_2: { cause_areas: ['health', 'youth'], featured: true },
      },
      cap: 1,
    });
    expect(
      await codeOf(
        createMembershipCheckout(
          { ...input, featured: true },
          { stripe, store: secondaryFull, env: PRICE_ENV },
        ),
      ),
    ).toBe('featured_cap_reached');
    await expect(
      createMembershipCheckout(
        { ...input, featured: true },
        { stripe, store: secondaryFull, env: PRICE_ENV },
      ),
    ).rejects.toThrow('Featured placement is full for health.');
    expect(sessionsCreate).not.toHaveBeenCalled();
  });

  it('throws featured_cap_reached when the primary cause is full, and ignores a null cap', async () => {
    const { stripe, sessionsCreate } = fakeStripe();
    const organizations = {
      org_1: { cause_areas: ['basic_needs', 'health'] },
      org_2: { cause_areas: ['basic_needs'], featured: true },
    };
    const capped = fakeStore({ organizations, cap: 1 });
    expect(
      await codeOf(
        createMembershipCheckout(
          { ...input, featured: true },
          { stripe, store: capped, env: PRICE_ENV },
        ),
      ),
    ).toBe('featured_cap_reached');
    expect(sessionsCreate).not.toHaveBeenCalled();

    const uncapped = fakeStore({ organizations, cap: null });
    await createMembershipCheckout(
      { ...input, featured: true },
      { stripe, store: uncapped, env: PRICE_ENV },
    );
    expect(sessionsCreate).toHaveBeenCalledTimes(1);
  });

  it('refuses the Featured line item for an admin Featured comp or a founding partner with already_featured', async () => {
    const { stripe, sessionsCreate } = fakeStripe();
    // An admin comp with no membership row passes the one-subscription check.
    const comped = fakeStore({
      organizations: { org_1: { featured_comped: true } },
      memberships: [],
    });
    expect(
      await codeOf(
        createMembershipCheckout(
          { ...input, tier: 'monthly', featured: true },
          { stripe, store: comped, env: PRICE_ENV },
        ),
      ),
    ).toBe('already_featured');
    const founding = fakeStore({ organizations: { org_1: { founding_partner: true } } });
    expect(
      await codeOf(
        createMembershipCheckout(
          { ...input, featured: true },
          { stripe, store: founding, env: PRICE_ENV },
        ),
      ),
    ).toBe('already_featured');
    expect(sessionsCreate).not.toHaveBeenCalled();

    // The same organization may still buy a plan without the add-on.
    await createMembershipCheckout(
      { ...input, tier: 'monthly' },
      { stripe, store: comped, env: PRICE_ENV },
    );
    expect(sessionsCreate.mock.calls[0][0].line_items).toEqual([
      { price: 'price_monthly', quantity: 1 },
    ]);
  });
});

describe('addFeaturedToMembership', () => {
  it('adds the Featured price to the existing subscription, invoiced now and only if paid', async () => {
    const { stripe, itemsCreate, retrieve } = fakeStripe();
    const store = fakeStore({ organizations: { org_1: {} }, memberships: [fakeMembership()] });
    const result = await addFeaturedToMembership(
      { orgId: 'org_1' },
      { stripe, store, env: PRICE_ENV },
    );
    expect(retrieve).toHaveBeenCalledWith('sub_1');
    expect(itemsCreate.mock.calls[0][0]).toEqual({
      subscription: 'sub_1',
      price: 'price_featured',
      quantity: 1,
      proration_behavior: 'always_invoice',
      payment_behavior: 'error_if_incomplete',
    });
    expect(result).toEqual({ subscriptionId: 'sub_1', subscriptionItemId: 'si_new', added: true });
  });

  it('keeps the old name as an alias', () => {
    expect(createFeaturedAddonCheckout).toBe(addFeaturedToMembership);
  });

  it('throws payment_failed when Stripe refuses the item for an unpaid invoice', async () => {
    const { stripe, itemsCreate } = fakeStripe();
    const store = fakeStore({ organizations: { org_1: {} }, memberships: [fakeMembership()] });
    const declined = Object.assign(new Error('Your card was declined.'), {
      type: 'card_error',
      statusCode: 402,
      code: 'card_declined',
    });
    itemsCreate.mockRejectedValueOnce(declined);
    expect(
      await codeOf(addFeaturedToMembership({ orgId: 'org_1' }, { stripe, store, env: PRICE_ENV })),
    ).toBe('payment_failed');

    const needsAction = Object.assign(new Error('This payment requires authentication.'), {
      type: 'invalid_request_error',
      statusCode: 402,
      code: 'subscription_payment_intent_requires_action',
    });
    itemsCreate.mockRejectedValueOnce(needsAction);
    expect(
      await codeOf(addFeaturedToMembership({ orgId: 'org_1' }, { stripe, store, env: PRICE_ENV })),
    ).toBe('payment_failed');
  });

  it('rethrows any other Stripe error unchanged', async () => {
    const { stripe, itemsCreate } = fakeStripe();
    const store = fakeStore({ organizations: { org_1: {} }, memberships: [fakeMembership()] });
    const outage = Object.assign(new Error('Stripe is down'), {
      type: 'api_error',
      statusCode: 500,
    });
    itemsCreate.mockRejectedValueOnce(outage);
    await expect(
      addFeaturedToMembership({ orgId: 'org_1' }, { stripe, store, env: PRICE_ENV }),
    ).rejects.toBe(outage);
  });

  it('returns the existing item without creating another', async () => {
    const { stripe, itemsCreate } = fakeStripe(
      fakeSubscription({ priceIds: ['price_quarterly', 'price_featured'] }),
    );
    const store = fakeStore({ organizations: { org_1: {} }, memberships: [fakeMembership()] });
    const result = await addFeaturedToMembership(
      { orgId: 'org_1' },
      { stripe, store, env: PRICE_ENV },
    );
    expect(result).toEqual({ subscriptionId: 'sub_1', subscriptionItemId: 'si_2', added: false });
    expect(itemsCreate).not.toHaveBeenCalled();
  });

  it('refuses without an active membership', async () => {
    const { stripe, itemsCreate } = fakeStripe();
    const none = fakeStore({ organizations: { org_1: {} } });
    expect(
      await codeOf(
        addFeaturedToMembership({ orgId: 'org_1' }, { stripe, store: none, env: PRICE_ENV }),
      ),
    ).toBe('membership_not_active');
    const canceled = fakeStore({
      organizations: { org_1: {} },
      memberships: [fakeMembership({ status: 'canceled' })],
    });
    expect(
      await codeOf(
        addFeaturedToMembership({ orgId: 'org_1' }, { stripe, store: canceled, env: PRICE_ENV }),
      ),
    ).toBe('membership_not_active');
    expect(itemsCreate).not.toHaveBeenCalled();
  });

  it('refuses a founding partner or an admin Featured comp with already_featured, charging nothing', async () => {
    const { stripe, itemsCreate, retrieve } = fakeStripe();
    const founding = fakeStore({
      organizations: { org_1: { founding_partner: true } },
      memberships: [
        fakeMembership({
          tier: 'founding',
          status: 'comped',
          stripe_subscription_id: null,
          posts_per_year: null,
        }),
      ],
    });
    expect(
      await codeOf(
        addFeaturedToMembership({ orgId: 'org_1' }, { stripe, store: founding, env: PRICE_ENV }),
      ),
    ).toBe('already_featured');

    // A comped organization can still hold a paid membership; the add-on would charge it for
    // something it already has.
    const comped = fakeStore({
      organizations: { org_1: { featured_comped: true, featured: true } },
      memberships: [fakeMembership()],
    });
    const error = await addFeaturedToMembership(
      { orgId: 'org_1' },
      { stripe, store: comped, env: PRICE_ENV },
    ).catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(StripeSetupError);
    expect((error as StripeSetupError).code).toBe('already_featured');
    expect((error as StripeSetupError).message).not.toMatch(/!/);

    const foundingWithPaidPlan = fakeStore({
      organizations: { org_1: { founding_partner: true } },
      memberships: [fakeMembership()],
    });
    expect(
      await codeOf(
        addFeaturedToMembership(
          { orgId: 'org_1' },
          { stripe, store: foundingWithPaidPlan, env: PRICE_ENV },
        ),
      ),
    ).toBe('already_featured');
    expect(retrieve).not.toHaveBeenCalled();
    expect(itemsCreate).not.toHaveBeenCalled();
  });

  it('refuses when the cause is full and without the Featured price or a store', async () => {
    const { stripe, itemsCreate } = fakeStripe();
    const capped = fakeStore({
      organizations: {
        org_1: { cause_areas: ['arts_culture'] },
        org_2: { cause_areas: ['arts_culture'], featured: true },
      },
      memberships: [fakeMembership()],
      cap: 1,
    });
    expect(
      await codeOf(
        addFeaturedToMembership({ orgId: 'org_1' }, { stripe, store: capped, env: PRICE_ENV }),
      ),
    ).toBe('featured_cap_reached');
    expect(
      await codeOf(addFeaturedToMembership({ orgId: 'org_1' }, { stripe, store: capped, env: {} })),
    ).toBe('price_not_configured');
    expect(
      await codeOf(
        addFeaturedToMembership({ orgId: 'org_1' }, { stripe, store: null, env: PRICE_ENV }),
      ),
    ).toBe('membership_not_active');
    expect(itemsCreate).not.toHaveBeenCalled();
  });
});

describe('createPortalSession', () => {
  it('opens the Customer Portal for the customer with the return url', async () => {
    const { stripe, portalCreate } = fakeStripe();
    const result = await createPortalSession(
      { customerId: 'cus_1', returnUrl: 'https://example.org/dashboard' },
      { stripe },
    );
    expect(portalCreate).toHaveBeenCalledWith({
      customer: 'cus_1',
      return_url: 'https://example.org/dashboard',
    });
    expect(result).toEqual({ url: 'https://billing.stripe.com/session/test' });
  });

  it('throws no_customer for a membership with no Stripe customer', async () => {
    const { stripe } = fakeStripe();
    expect(
      await codeOf(
        createPortalSession({ customerId: null, returnUrl: 'https://example.org' }, { stripe }),
      ),
    ).toBe('no_customer');
  });

  it('throws stripe_not_configured without a Stripe client', async () => {
    expect(
      await codeOf(
        createPortalSession(
          { customerId: 'cus_1', returnUrl: 'https://example.org' },
          { stripe: null },
        ),
      ),
    ).toBe('stripe_not_configured');
  });
});

describe('withSessionIdPlaceholder', () => {
  it('appends the placeholder once, after an existing query when there is one', () => {
    expect(withSessionIdPlaceholder('https://example.org/join/success')).toBe(
      'https://example.org/join/success?session_id={CHECKOUT_SESSION_ID}',
    );
    expect(withSessionIdPlaceholder('https://example.org/join/success?org=1')).toBe(
      'https://example.org/join/success?org=1&session_id={CHECKOUT_SESSION_ID}',
    );
    expect(withSessionIdPlaceholder('https://example.org/s?sid={CHECKOUT_SESSION_ID}')).toBe(
      'https://example.org/s?sid={CHECKOUT_SESSION_ID}',
    );
  });
});

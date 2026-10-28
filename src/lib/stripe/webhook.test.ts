import { describe, expect, it, vi } from 'vitest';

import { canStartNewSubscription, postingAllowed } from './featured';
import {
  DAY,
  HOUR,
  PRICE_ENV,
  T0,
  fakeCustomer,
  fakeEvent,
  fakeInvoice,
  fakeMembership,
  fakeSession,
  fakeStore,
  fakeSubscription,
  type FakeStore,
} from './test-helpers';
import {
  STALE_EVENT_CLAIM_MS,
  handleCheckoutCompleted,
  handleEvent,
  handleInvoicePaymentFailed,
  handleSubscriptionDeleted,
  handleSubscriptionUpdated,
  mapSubscriptionStatus,
  subscriptionPeriodEnd,
  type HandlerContext,
  type SubscriptionReader,
} from './webhook';

function reader(...subscriptions: ReturnType<typeof fakeSubscription>[]): SubscriptionReader & {
  retrieve: ReturnType<typeof vi.fn>;
} {
  const retrieve = vi.fn(async (id: string) => {
    const found = subscriptions.find((subscription) => subscription.id === id);
    if (!found) throw new Error(`No such subscription: ${id}`);
    return found;
  });
  return { subscriptions: { retrieve }, retrieve };
}

/**
 * A Stripe fake whose customers.retrieve answers with the given customer, or throws, and whose
 * subscriptions.retrieve answers with the given subscriptions as Stripe holds them now.
 */
function customers(
  customer: ReturnType<typeof fakeCustomer> | Error,
  ...subscriptions: ReturnType<typeof fakeSubscription>[]
): SubscriptionReader & { retrieveCustomer: ReturnType<typeof vi.fn> } {
  const retrieveCustomer = vi.fn(async () => {
    if (customer instanceof Error) throw customer;
    return customer;
  });
  return {
    subscriptions: reader(...subscriptions).subscriptions,
    customers: { retrieve: retrieveCustomer },
    retrieveCustomer,
  };
}

function context(store: FakeStore, extra: Partial<HandlerContext> = {}): HandlerContext {
  return {
    store,
    env: PRICE_ENV,
    now: () => store.clock.now,
    stripe: null,
    log: { warn: vi.fn() },
    ...extra,
  };
}

const PERIOD_END = new Date(T0.getTime() + 365 * DAY);

describe('handleCheckoutCompleted', () => {
  it('creates the membership from the subscription behind the session and sets Featured for a Featured line item', async () => {
    const store = fakeStore({ organizations: { org_1: {} } });
    const subscription = fakeSubscription({
      priceIds: ['price_quarterly', 'price_featured'],
      periodEnd: PERIOD_END,
    });
    const stripe = reader(subscription);
    const result = await handleCheckoutCompleted(fakeSession(), context(store, { stripe }));

    expect(result).toEqual({
      handled: true,
      action: 'checkout.completed',
      orgId: 'org_1',
      featured: true,
    });
    expect(stripe.retrieve).toHaveBeenCalledWith('sub_1');
    expect(store.memberships.get('org_1')).toMatchObject({
      org_id: 'org_1',
      stripe_customer_id: 'cus_1',
      stripe_subscription_id: 'sub_1',
      tier: 'quarterly',
      status: 'active',
      featured_addon: true,
      posts_per_year: 4,
      current_period_end: PERIOD_END.toISOString(),
    });
    expect(store.organizations.get('org_1')?.featured).toBe(true);
  });

  it('leaves Featured off without the Featured line item', async () => {
    const store = fakeStore({ organizations: { org_1: {} } });
    const session = fakeSession({
      subscription: fakeSubscription({ priceIds: ['price_quarterly'] }),
    });
    const result = await handleCheckoutCompleted(session, context(store));
    expect(result).toMatchObject({ handled: true, featured: false });
    expect(store.memberships.get('org_1')?.featured_addon).toBe(false);
    expect(store.organizations.get('org_1')?.featured).toBe(false);
  });

  it('reads the subscription from the session when it is expanded, with no Stripe client', async () => {
    const store = fakeStore({ organizations: { org_1: {} } });
    const session = fakeSession({ subscription: fakeSubscription({ id: 'sub_inline' }) });
    await handleCheckoutCompleted(session, context(store, { stripe: null }));
    expect(store.memberships.get('org_1')?.stripe_subscription_id).toBe('sub_inline');
  });

  it('sets tier and posts_per_year for the monthly and weekly tiers', async () => {
    for (const [priceId, tier, posts] of [
      ['price_monthly', 'monthly', 12],
      ['price_weekly', 'weekly', 52],
    ] as const) {
      const store = fakeStore({ organizations: { org_1: {} } });
      const session = fakeSession({ subscription: fakeSubscription({ priceIds: [priceId] }) });
      await handleCheckoutCompleted(session, context(store));
      expect(store.memberships.get('org_1')).toMatchObject({ tier, posts_per_year: posts });
    }
  });

  it('mirrors a trialing subscription', async () => {
    const store = fakeStore({ organizations: { org_1: {} } });
    const session = fakeSession({
      subscription: fakeSubscription({
        status: 'trialing',
        priceIds: ['price_quarterly', 'price_featured'],
      }),
    });
    const result = await handleCheckoutCompleted(session, context(store));
    expect(store.memberships.get('org_1')?.status).toBe('trialing');
    expect(result).toMatchObject({ featured: true });
  });

  it('welcomes a new member at the checkout email', async () => {
    const store = fakeStore({ organizations: { org_1: {} } });
    const session = fakeSession({ subscription: fakeSubscription() });
    await handleCheckoutCompleted(session, context(store));
    expect(store.emails).toHaveLength(1);
    expect(store.emails[0].to).toBe('treasurer@example.org');
    expect(store.emails[0].subject).toBe('Welcome to Ventura County Nonprofits');
    expect(store.emails[0].text).toContain('quarterly plan, with 4 posts a year');
    expect(store.emails[0].text).toContain('/dashboard');
  });

  it('falls back to the claimant email when Checkout has none', async () => {
    const store = fakeStore({
      organizations: { org_1: { contact_email: 'director@example.org' } },
    });
    const session = fakeSession({ subscription: fakeSubscription(), email: null });
    await handleCheckoutCompleted(session, context(store));
    expect(store.emails.map((email) => email.to)).toEqual(['director@example.org']);
  });

  it('does not welcome again when the same subscription is reported twice', async () => {
    const store = fakeStore({
      organizations: { org_1: {} },
      memberships: [fakeMembership({ stripe_subscription_id: 'sub_1' })],
    });
    const session = fakeSession({ subscription: fakeSubscription({ id: 'sub_1' }) });
    await handleCheckoutCompleted(session, context(store));
    expect(store.emails).toHaveLength(0);
  });

  it('keeps the stored customer id when the session has none', async () => {
    const store = fakeStore({
      organizations: { org_1: {} },
      memberships: [fakeMembership({ stripe_customer_id: 'cus_old', status: 'canceled' })],
    });
    const session = fakeSession({
      subscription: fakeSubscription({ id: 'sub_2', customer: undefined }),
      customer: null,
    });
    await handleCheckoutCompleted(session, context(store));
    expect(store.memberships.get('org_1')).toMatchObject({
      stripe_customer_id: 'cus_1',
      stripe_subscription_id: 'sub_2',
      status: 'active',
    });
  });

  it('falls back to the metadata tier when no price is a tier price', async () => {
    const store = fakeStore({ organizations: { org_1: {} } });
    const session = fakeSession({
      subscription: fakeSubscription({ priceIds: ['price_unknown'] }),
      metadata: { org_id: 'org_1', user_id: 'user_1', tier: 'monthly' },
    });
    await handleCheckoutCompleted(session, context(store));
    expect(store.memberships.get('org_1')).toMatchObject({ tier: 'monthly', posts_per_year: 12 });
  });

  it('reports a subscription with no known tier and writes nothing', async () => {
    const store = fakeStore({ organizations: { org_1: {} } });
    const ctx = context(store);
    const session = fakeSession({
      subscription: fakeSubscription({ priceIds: ['price_unknown'] }),
      metadata: { org_id: 'org_1' },
    });
    const result = await handleCheckoutCompleted(session, ctx);
    expect(result).toMatchObject({ handled: false, reason: expect.stringContaining('tier') });
    expect(store.memberships.size).toBe(0);
    expect(ctx.log?.warn).toHaveBeenCalledTimes(1);
  });

  it('ignores a session with no organization, no subscription or another mode', async () => {
    const store = fakeStore({ organizations: { org_1: {} } });
    expect(
      await handleCheckoutCompleted(fakeSession({ orgId: null, metadata: {} }), context(store)),
    ).toMatchObject({ handled: false });
    expect(
      await handleCheckoutCompleted(fakeSession({ subscription: null }), context(store)),
    ).toMatchObject({ handled: false });
    expect(
      await handleCheckoutCompleted(fakeSession({ mode: 'payment' }), context(store)),
    ).toMatchObject({ handled: false });
    expect(store.memberships.size).toBe(0);
  });

  it('mirrors a subscription that is still incomplete as canceled, without a welcome', async () => {
    const store = fakeStore({ organizations: { org_1: {} } });
    const session = fakeSession({
      subscription: fakeSubscription({
        status: 'incomplete',
        priceIds: ['price_quarterly', 'price_featured'],
      }),
    });
    const result = await handleCheckoutCompleted(session, context(store));
    expect(result).toMatchObject({ handled: true, featured: false });
    expect(store.memberships.get('org_1')).toMatchObject({
      status: 'canceled',
      stripe_subscription_id: 'sub_1',
      featured_addon: true,
    });
    expect(postingAllowed(store.memberships.get('org_1'), T0)).toBe(false);
    expect(store.emails).toHaveLength(0);
  });

  it('follows the paid subscription and warns when the organization held another live one', async () => {
    const store = fakeStore({
      organizations: { org_1: {} },
      memberships: [fakeMembership({ stripe_subscription_id: 'sub_old', status: 'active' })],
    });
    const ctx = context(store);
    const session = fakeSession({ subscription: fakeSubscription({ id: 'sub_new' }) });
    await handleCheckoutCompleted(session, ctx);
    expect(store.memberships.get('org_1')?.stripe_subscription_id).toBe('sub_new');
    expect(ctx.log?.warn).toHaveBeenCalledTimes(1);
    expect(String((ctx.log?.warn as ReturnType<typeof vi.fn>).mock.calls[0][0])).toContain(
      'sub_old',
    );
  });

  it('throws when the session carries only a subscription id and there is no Stripe client', async () => {
    const store = fakeStore({ organizations: { org_1: {} } });
    await expect(
      handleCheckoutCompleted(
        fakeSession({ subscription: 'sub_1' }),
        context(store, { stripe: null }),
      ),
    ).rejects.toThrow(/Stripe client/);
  });
});

describe('handleSubscriptionUpdated', () => {
  function featuredStore() {
    return fakeStore({
      organizations: { org_1: { featured: true } },
      memberships: [fakeMembership({ featured_addon: true })],
    });
  }

  it('mirrors past_due, keeps Featured inside the grace and removes it after', async () => {
    const store = featuredStore();
    const ctx = context(store);
    const subscription = fakeSubscription({
      status: 'past_due',
      priceIds: ['price_quarterly', 'price_featured'],
    });

    const first = await handleSubscriptionUpdated(subscription, ctx);
    expect(first).toMatchObject({ handled: true, action: 'subscription.updated', featured: true });
    expect(store.memberships.get('org_1')).toMatchObject({
      status: 'past_due',
      status_changed_at: T0.toISOString(),
    });
    expect(store.organizations.get('org_1')?.featured).toBe(true);

    store.clock.now = new Date(T0.getTime() + 13 * DAY + 23 * HOUR);
    expect(await handleSubscriptionUpdated(subscription, ctx)).toMatchObject({ featured: true });
    expect(store.memberships.get('org_1')?.status_changed_at).toBe(T0.toISOString());

    store.clock.now = new Date(T0.getTime() + 14 * DAY + 1 * HOUR);
    expect(await handleSubscriptionUpdated(subscription, ctx)).toMatchObject({ featured: false });
    expect(store.organizations.get('org_1')?.featured).toBe(false);
    expect(store.memberships.get('org_1')?.status).toBe('past_due');
  });

  it('restores Featured when a past_due subscription becomes active again', async () => {
    const store = featuredStore();
    const ctx = context(store);
    const pastDue = fakeSubscription({
      status: 'past_due',
      priceIds: ['price_quarterly', 'price_featured'],
    });
    await handleSubscriptionUpdated(pastDue, ctx);
    store.clock.now = new Date(T0.getTime() + 20 * DAY);
    await handleSubscriptionUpdated(pastDue, ctx);
    expect(store.organizations.get('org_1')?.featured).toBe(false);

    const active = fakeSubscription({
      status: 'active',
      priceIds: ['price_quarterly', 'price_featured'],
    });
    expect(await handleSubscriptionUpdated(active, ctx)).toMatchObject({ featured: true });
    expect(store.memberships.get('org_1')?.status).toBe('active');
  });

  it('mirrors trialing, canceled, incomplete and the lapsed statuses', async () => {
    for (const [stripeStatus, status] of [
      ['trialing', 'trialing'],
      ['canceled', 'canceled'],
      ['incomplete', 'canceled'],
      ['incomplete_expired', 'canceled'],
      ['unpaid', 'past_due'],
      ['paused', 'past_due'],
    ] as const) {
      const store = featuredStore();
      await handleSubscriptionUpdated(fakeSubscription({ status: stripeStatus }), context(store));
      expect(store.memberships.get('org_1')?.status, stripeStatus).toBe(status);
    }
  });

  it('adds and removes the Featured add-on with the price', async () => {
    const store = fakeStore({
      organizations: { org_1: {} },
      memberships: [fakeMembership({ featured_addon: false })],
    });
    const ctx = context(store);
    await handleSubscriptionUpdated(
      fakeSubscription({ priceIds: ['price_quarterly', 'price_featured'] }),
      ctx,
    );
    expect(store.memberships.get('org_1')?.featured_addon).toBe(true);
    expect(store.organizations.get('org_1')?.featured).toBe(true);

    await handleSubscriptionUpdated(fakeSubscription({ priceIds: ['price_quarterly'] }), ctx);
    expect(store.memberships.get('org_1')?.featured_addon).toBe(false);
    expect(store.organizations.get('org_1')?.featured).toBe(false);
  });

  it('changes tier and posts_per_year when the tier price changes', async () => {
    const store = fakeStore({ organizations: { org_1: {} }, memberships: [fakeMembership()] });
    const later = new Date(T0.getTime() + 400 * DAY);
    await handleSubscriptionUpdated(
      fakeSubscription({ priceIds: ['price_monthly'], periodEnd: later }),
      context(store),
    );
    expect(store.memberships.get('org_1')).toMatchObject({
      tier: 'monthly',
      posts_per_year: 12,
      current_period_end: later.toISOString(),
    });
  });

  it('keeps the stored tier and quota when no tier price is present', async () => {
    const store = fakeStore({
      organizations: { org_1: {} },
      memberships: [fakeMembership({ tier: 'weekly', posts_per_year: 52 })],
    });
    await handleSubscriptionUpdated(
      fakeSubscription({ priceIds: ['price_featured'] }),
      context(store),
    );
    expect(store.memberships.get('org_1')).toMatchObject({ tier: 'weekly', posts_per_year: 52 });
  });

  it('lets a new subscription take over a canceled row by metadata org_id and welcomes the member', async () => {
    const store = fakeStore({
      organizations: { org_1: {} },
      memberships: [fakeMembership({ stripe_subscription_id: 'sub_old', status: 'canceled' })],
    });
    const ctx = context(store);
    const created = fakeSubscription({
      id: 'sub_new',
      metadata: { org_id: 'org_1' },
      priceIds: ['price_monthly'],
    });
    await handleSubscriptionUpdated(created, ctx);
    expect(store.memberships.get('org_1')).toMatchObject({
      stripe_subscription_id: 'sub_new',
      status: 'active',
      tier: 'monthly',
    });
    expect(store.emails).toHaveLength(1);
    expect(store.emails[0].to).toBe('director@example.org');
    expect(store.emails[0].subject).toBe('Welcome to Ventura County Nonprofits');
    expect(store.emails[0].text).toContain('monthly plan, with 12 posts a year');

    // The checkout event that follows knows the subscription and does not welcome again.
    await handleCheckoutCompleted(fakeSession({ subscription: created }), ctx);
    await handleSubscriptionUpdated(created, ctx);
    expect(store.emails).toHaveLength(1);
  });

  it('welcomes at the Stripe customer email when the organization has no claimant', async () => {
    const store = fakeStore({
      organizations: { org_1: { contact_email: null } },
      memberships: [fakeMembership({ stripe_subscription_id: 'sub_old', status: 'canceled' })],
    });
    const created = fakeSubscription({ id: 'sub_new', metadata: { org_id: 'org_1' } });
    const stripe = customers(fakeCustomer({ email: 'billing@example.org' }), created);
    await handleSubscriptionUpdated(created, context(store, { stripe }));
    expect(stripe.retrieveCustomer).toHaveBeenCalledWith('cus_1');
    expect(store.emails.map((email) => email.to)).toEqual(['billing@example.org']);
  });

  it('does not welcome on a takeover that has not started', async () => {
    const store = fakeStore({
      organizations: { org_1: {} },
      memberships: [fakeMembership({ stripe_subscription_id: 'sub_old', status: 'canceled' })],
    });
    await handleSubscriptionUpdated(
      fakeSubscription({ id: 'sub_new', status: 'past_due', metadata: { org_id: 'org_1' } }),
      context(store),
    );
    expect(store.memberships.get('org_1')?.stripe_subscription_id).toBe('sub_new');
    expect(store.emails).toHaveLength(0);
  });

  it('ignores an event about another subscription while the tracked one is live', async () => {
    for (const status of ['active', 'trialing', 'past_due'] as const) {
      const store = fakeStore({
        organizations: { org_1: { featured: true } },
        memberships: [
          fakeMembership({ stripe_subscription_id: 'sub_new', status, featured_addon: true }),
        ],
      });
      const ctx = context(store);
      const result = await handleSubscriptionUpdated(
        fakeSubscription({
          id: 'sub_old',
          status: 'canceled',
          metadata: { org_id: 'org_1' },
          priceIds: ['price_quarterly'],
        }),
        ctx,
      );
      expect(result, status).toEqual({
        handled: false,
        reason: 'No membership for subscription sub_old',
      });
      expect(store.memberships.get('org_1'), status).toMatchObject({
        stripe_subscription_id: 'sub_new',
        status,
        featured_addon: true,
      });
      expect(store.organizations.get('org_1')?.featured, status).toBe(true);
      expect(store.calls.upsert, status).toBe(0);
      expect(ctx.log?.warn, status).toHaveBeenCalledTimes(1);
    }
  });

  it('never takes over a comped membership', async () => {
    const store = fakeStore({
      organizations: { org_1: { founding_partner: true, featured: true } },
      memberships: [
        fakeMembership({
          tier: 'founding',
          status: 'comped',
          stripe_subscription_id: null,
          posts_per_year: null,
        }),
      ],
    });
    const result = await handleSubscriptionUpdated(
      fakeSubscription({ id: 'sub_x', metadata: { org_id: 'org_1' } }),
      context(store),
    );
    expect(result).toMatchObject({ handled: false });
    expect(store.memberships.get('org_1')).toMatchObject({ status: 'comped', tier: 'founding' });
  });

  it('gives an incomplete subscription no standing and no Featured', async () => {
    const store = fakeStore({
      organizations: { org_1: {} },
      memberships: [fakeMembership({ stripe_subscription_id: 'sub_old', status: 'canceled' })],
    });
    const ctx = context(store);
    const result = await handleSubscriptionUpdated(
      fakeSubscription({
        id: 'sub_new',
        status: 'incomplete',
        metadata: { org_id: 'org_1' },
        priceIds: ['price_quarterly', 'price_featured'],
      }),
      ctx,
    );
    expect(result).toMatchObject({ handled: true, featured: false });
    expect(store.memberships.get('org_1')).toMatchObject({
      stripe_subscription_id: 'sub_new',
      status: 'canceled',
      featured_addon: true,
    });
    expect(postingAllowed(store.memberships.get('org_1'), store.clock.now)).toBe(false);
    expect(store.organizations.get('org_1')?.featured).toBe(false);
    expect(store.emails).toHaveLength(0);

    // The payment completes: the active event, found by subscription id, corrects the row.
    expect(
      await handleSubscriptionUpdated(
        fakeSubscription({
          id: 'sub_new',
          status: 'active',
          priceIds: ['price_quarterly', 'price_featured'],
        }),
        ctx,
      ),
    ).toMatchObject({ handled: true, featured: true });
    expect(store.memberships.get('org_1')?.status).toBe('active');
    expect(postingAllowed(store.memberships.get('org_1'), store.clock.now)).toBe(true);
  });

  it('sends the membership ending email once when cancel at period end turns on', async () => {
    const store = fakeStore({ organizations: { org_1: {} }, memberships: [fakeMembership()] });
    const ctx = context(store);
    const ending = fakeSubscription({ cancelAtPeriodEnd: true, periodEnd: PERIOD_END });

    await handleSubscriptionUpdated(ending, ctx, { cancel_at_period_end: false });
    expect(store.emails).toHaveLength(1);
    expect(store.emails[0].to).toBe('director@example.org');
    expect(store.emails[0].subject).toBe('Your membership ends on October 27, 2027');

    await handleSubscriptionUpdated(ending, ctx, { metadata: {} });
    await handleSubscriptionUpdated(ending, ctx);
    expect(store.emails).toHaveLength(1);
  });

  it('sends the membership ending email to the Stripe customer when there is no claimant', async () => {
    const store = fakeStore({
      organizations: { org_1: { contact_email: null } },
      memberships: [fakeMembership()],
    });
    const ending = fakeSubscription({ cancelAtPeriodEnd: true, periodEnd: PERIOD_END });
    const stripe = customers(fakeCustomer({ email: 'billing@example.org' }), ending);
    await handleSubscriptionUpdated(ending, context(store, { stripe }), {
      cancel_at_period_end: false,
    });
    expect(stripe.retrieveCustomer).toHaveBeenCalledWith('cus_1');
    expect(store.emails.map((email) => email.to)).toEqual(['billing@example.org']);
    expect(store.emails[0].subject).toBe('Your membership ends on October 27, 2027');
  });

  it('prefers the claimant and does not look up the customer when there is one', async () => {
    const store = fakeStore({ organizations: { org_1: {} }, memberships: [fakeMembership()] });
    const ending = fakeSubscription({ cancelAtPeriodEnd: true });
    const stripe = customers(fakeCustomer({ email: 'billing@example.org' }), ending);
    await handleSubscriptionUpdated(ending, context(store, { stripe }), {
      cancel_at_period_end: false,
    });
    expect(stripe.retrieveCustomer).not.toHaveBeenCalled();
    expect(store.emails.map((email) => email.to)).toEqual(['director@example.org']);
  });

  it('still mirrors the subscription when no recipient can be found', async () => {
    const ending = fakeSubscription({ cancelAtPeriodEnd: true });
    for (const stripe of [
      null,
      customers(fakeCustomer({ deleted: true }), ending),
      customers(fakeCustomer({ email: null }), ending),
      customers(new Error('rate limited'), ending),
    ]) {
      const store = fakeStore({
        organizations: { org_1: { contact_email: null } },
        memberships: [fakeMembership()],
      });
      const ctx = context(store, { stripe });
      const result = await handleSubscriptionUpdated(ending, ctx, {
        cancel_at_period_end: false,
      });
      expect(result).toMatchObject({ handled: true });
      expect(store.emails).toHaveLength(0);
    }
  });

  it('ignores an unknown subscription', async () => {
    const store = fakeStore({ organizations: { org_1: {} } });
    const result = await handleSubscriptionUpdated(
      fakeSubscription({ id: 'sub_x' }),
      context(store),
    );
    expect(result).toEqual({ handled: false, reason: 'No membership for subscription sub_x' });
    expect(store.memberships.size).toBe(0);
  });
});

describe('handleSubscriptionDeleted', () => {
  it('cancels the membership and removes Featured', async () => {
    const store = fakeStore({
      organizations: { org_1: { featured: true } },
      memberships: [fakeMembership({ featured_addon: true })],
    });
    const result = await handleSubscriptionDeleted(
      fakeSubscription({ status: 'canceled', priceIds: ['price_quarterly', 'price_featured'] }),
      context(store),
    );
    expect(result).toEqual({
      handled: true,
      action: 'subscription.deleted',
      orgId: 'org_1',
      featured: false,
    });
    expect(store.memberships.get('org_1')).toMatchObject({
      status: 'canceled',
      tier: 'quarterly',
      posts_per_year: 4,
    });
    expect(store.organizations.get('org_1')?.featured).toBe(false);
  });

  it('keeps Featured for a founding partner and for an admin comp', async () => {
    for (const flags of [{ founding_partner: true }, { featured_comped: true }]) {
      const store = fakeStore({
        organizations: { org_1: { featured: true, ...flags } },
        memberships: [fakeMembership({ featured_addon: true })],
      });
      const result = await handleSubscriptionDeleted(
        fakeSubscription({ status: 'canceled' }),
        context(store),
      );
      expect(result).toMatchObject({ handled: true, featured: true });
      expect(store.memberships.get('org_1')?.status).toBe('canceled');
      expect(store.organizations.get('org_1')?.featured).toBe(true);
    }
  });

  it('ignores the deletion of an older subscription while a newer one is live', async () => {
    const store = fakeStore({
      organizations: { org_1: { featured: true } },
      memberships: [fakeMembership({ stripe_subscription_id: 'sub_new', featured_addon: true })],
    });
    const ctx = context(store);
    const result = await handleSubscriptionDeleted(
      fakeSubscription({ id: 'sub_old', status: 'canceled', metadata: { org_id: 'org_1' } }),
      ctx,
    );
    expect(result).toEqual({ handled: false, reason: 'No membership for subscription sub_old' });
    expect(store.memberships.get('org_1')).toMatchObject({
      stripe_subscription_id: 'sub_new',
      status: 'active',
      featured_addon: true,
    });
    expect(store.organizations.get('org_1')?.featured).toBe(true);
    expect(store.calls.upsert).toBe(0);
  });

  it('cancels a row that a stray deletion names when it tracked no live subscription', async () => {
    const store = fakeStore({
      organizations: { org_1: {} },
      memberships: [fakeMembership({ stripe_subscription_id: 'sub_old', status: 'canceled' })],
    });
    await handleSubscriptionDeleted(
      fakeSubscription({ id: 'sub_x', status: 'canceled', metadata: { org_id: 'org_1' } }),
      context(store),
    );
    expect(store.memberships.get('org_1')).toMatchObject({
      stripe_subscription_id: 'sub_x',
      status: 'canceled',
    });
  });

  it('ignores an unknown subscription', async () => {
    const store = fakeStore({ organizations: { org_1: {} } });
    expect(
      await handleSubscriptionDeleted(fakeSubscription({ id: 'sub_x' }), context(store)),
    ).toMatchObject({
      handled: false,
    });
  });
});

describe('handleInvoicePaymentFailed', () => {
  it('sets past_due, keeps Featured inside the grace and emails the member once', async () => {
    const store = fakeStore({
      organizations: { org_1: { featured: true } },
      memberships: [fakeMembership({ featured_addon: true })],
    });
    const result = await handleInvoicePaymentFailed(fakeInvoice(), context(store));
    expect(result).toEqual({
      handled: true,
      action: 'invoice.payment_failed',
      orgId: 'org_1',
      featured: true,
    });
    expect(store.memberships.get('org_1')).toMatchObject({
      status: 'past_due',
      status_changed_at: T0.toISOString(),
      tier: 'quarterly',
      featured_addon: true,
    });
    expect(store.emails).toHaveLength(1);
    expect(store.emails[0].to).toBe('treasurer@example.org');
    expect(store.emails[0].subject).toBe('Your membership payment did not go through');
    expect(store.emails[0].text).toContain('14 days');
  });

  it('does not restart the grace on a second failed attempt', async () => {
    const store = fakeStore({ organizations: { org_1: {} }, memberships: [fakeMembership()] });
    const ctx = context(store);
    await handleInvoicePaymentFailed(fakeInvoice({ id: 'in_1' }), ctx);
    store.clock.now = new Date(T0.getTime() + 7 * DAY);
    await handleInvoicePaymentFailed(fakeInvoice({ id: 'in_2' }), ctx);
    expect(store.memberships.get('org_1')?.status_changed_at).toBe(T0.toISOString());
  });

  it('falls back to the claimant email when the invoice has none', async () => {
    const store = fakeStore({ organizations: { org_1: {} }, memberships: [fakeMembership()] });
    await handleInvoicePaymentFailed(fakeInvoice({ email: null }), context(store));
    expect(store.emails.map((email) => email.to)).toEqual(['director@example.org']);
  });

  it('ignores an invoice that is not for a subscription or for an unknown one', async () => {
    const store = fakeStore({ organizations: { org_1: {} }, memberships: [fakeMembership()] });
    expect(
      await handleInvoicePaymentFailed(fakeInvoice({ subscriptionId: null }), context(store)),
    ).toMatchObject({ handled: false });
    expect(
      await handleInvoicePaymentFailed(fakeInvoice({ subscriptionId: 'sub_x' }), context(store)),
    ).toMatchObject({ handled: false });
    expect(store.memberships.get('org_1')?.status).toBe('active');
    expect(store.emails).toHaveLength(0);
  });
});

describe('events delivered out of order', () => {
  function liveStore() {
    return fakeStore({
      organizations: { org_1: { featured: true } },
      memberships: [fakeMembership({ featured_addon: true })],
    });
  }

  it('leaves a canceled membership canceled when the last failed payment arrives after the deletion', async () => {
    // Dunning ends: invoice.payment_failed and customer.subscription.deleted are created
    // together, and the payment failure is handled second (or retried after a 500).
    const store = liveStore();
    const canceled = fakeSubscription({
      status: 'canceled',
      priceIds: ['price_quarterly', 'price_featured'],
    });
    const ctx = context(store, { stripe: reader(canceled) });
    await handleEvent(fakeEvent('customer.subscription.deleted', canceled, { id: 'evt_del' }), ctx);
    const afterDeletion = { ...store.memberships.get('org_1') };
    expect(afterDeletion.status).toBe('canceled');

    store.clock.now = new Date(T0.getTime() + HOUR);
    const result = await handleEvent(
      fakeEvent('invoice.payment_failed', fakeInvoice(), { id: 'evt_fail' }),
      ctx,
    );
    expect(result).toMatchObject({ handled: false });
    expect(store.memberships.get('org_1')).toEqual(afterDeletion);
    expect(store.organizations.get('org_1')?.featured).toBe(false);
    expect(store.emails).toHaveLength(0);
    // The organization can join again: nothing holds it on a dead subscription.
    store.clock.now = new Date(T0.getTime() + 20 * DAY);
    expect(canStartNewSubscription(store.memberships.get('org_1') ?? null)).toBe(true);
  });

  it('never moves a canceled row back to past_due, even without a Stripe client', async () => {
    const store = fakeStore({
      organizations: { org_1: {} },
      memberships: [fakeMembership({ status: 'canceled' })],
    });
    const result = await handleInvoicePaymentFailed(fakeInvoice(), context(store));
    expect(result).toMatchObject({ handled: false });
    expect(store.memberships.get('org_1')?.status).toBe('canceled');
    expect(store.calls.upsert).toBe(0);
    expect(store.emails).toHaveLength(0);
  });

  it('keeps a canceled membership canceled when a stale active update arrives after the deletion', async () => {
    const store = liveStore();
    const canceled = fakeSubscription({
      status: 'canceled',
      priceIds: ['price_quarterly', 'price_featured'],
    });
    const ctx = context(store, { stripe: reader(canceled) });
    await handleSubscriptionDeleted(canceled, ctx);
    const stale = fakeSubscription({
      status: 'active',
      priceIds: ['price_quarterly', 'price_featured'],
    });
    await handleSubscriptionUpdated(stale, ctx);
    expect(store.memberships.get('org_1')?.status).toBe('canceled');
    expect(store.organizations.get('org_1')?.featured).toBe(false);
    expect(postingAllowed(store.memberships.get('org_1'), store.clock.now)).toBe(false);
  });

  it('keeps a recovered membership active when a late failed payment arrives', async () => {
    const store = liveStore();
    const active = fakeSubscription({ priceIds: ['price_quarterly', 'price_featured'] });
    const ctx = context(store, { stripe: reader(active) });
    await handleSubscriptionUpdated(active, ctx);
    const result = await handleInvoicePaymentFailed(fakeInvoice(), ctx);
    expect(result).toMatchObject({ handled: false });
    expect(store.memberships.get('org_1')?.status).toBe('active');
    expect(store.emails).toHaveLength(0);
  });

  it('keeps a paid membership active when a stale incomplete created event arrives last', async () => {
    const store = fakeStore({
      organizations: { org_1: {} },
      memberships: [fakeMembership({ stripe_subscription_id: 'sub_old', status: 'canceled' })],
    });
    const active = fakeSubscription({ id: 'sub_new', metadata: { org_id: 'org_1' } });
    const ctx = context(store, { stripe: reader(active) });
    await handleSubscriptionUpdated(active, ctx);
    const staleCreated = fakeSubscription({
      id: 'sub_new',
      status: 'incomplete',
      metadata: { org_id: 'org_1' },
    });
    await handleSubscriptionUpdated(staleCreated, ctx);
    expect(store.memberships.get('org_1')).toMatchObject({
      stripe_subscription_id: 'sub_new',
      status: 'active',
    });
    expect(postingAllowed(store.memberships.get('org_1'), store.clock.now)).toBe(true);
  });

  it('sets past_due from a failed payment while the subscription is past due now', async () => {
    const store = liveStore();
    const pastDue = fakeSubscription({
      status: 'past_due',
      priceIds: ['price_quarterly', 'price_featured'],
    });
    const result = await handleInvoicePaymentFailed(
      fakeInvoice(),
      context(store, { stripe: reader(pastDue) }),
    );
    expect(result).toMatchObject({ handled: true, action: 'invoice.payment_failed' });
    expect(store.memberships.get('org_1')).toMatchObject({
      status: 'past_due',
      featured_addon: true,
      tier: 'quarterly',
    });
    expect(store.emails.map((email) => email.subject)).toEqual([
      'Your membership payment did not go through',
    ]);
  });

  it('sends no ending email when the subscription no longer ends at the period close', async () => {
    const store = fakeStore({ organizations: { org_1: {} }, memberships: [fakeMembership()] });
    // The member set the subscription to end and then changed their mind before this delivery.
    const snapshot = fakeSubscription({ cancelAtPeriodEnd: true });
    const now = fakeSubscription({ cancelAtPeriodEnd: false });
    await handleSubscriptionUpdated(snapshot, context(store, { stripe: reader(now) }), {
      cancel_at_period_end: false,
    });
    expect(store.emails).toHaveLength(0);
  });

  it('releases the event when the current subscription cannot be read, so Stripe retries', async () => {
    const store = liveStore();
    const ctx = context(store, { stripe: reader() });
    const event = fakeEvent(
      'customer.subscription.updated',
      fakeSubscription({ status: 'past_due' }),
      { id: 'evt_unread' },
    );
    await expect(handleEvent(event, ctx)).rejects.toThrow('No such subscription: sub_1');
    expect(store.events.has('evt_unread')).toBe(false);
    expect(store.calls.upsert).toBe(0);
  });
});

describe('handleEvent', () => {
  it('dispatches checkout.session.completed', async () => {
    const store = fakeStore({ organizations: { org_1: {} } });
    const event = fakeEvent(
      'checkout.session.completed',
      fakeSession({ subscription: fakeSubscription() }),
    );
    const result = await handleEvent(event, context(store));
    expect(result).toMatchObject({ handled: true, action: 'checkout.completed' });
    expect(store.events.has(event.id)).toBe(true);
  });

  it('dispatches subscription created, updated and deleted, with previous attributes', async () => {
    const store = fakeStore({ organizations: { org_1: {} }, memberships: [fakeMembership()] });
    const ctx = context(store);
    const created = fakeEvent('customer.subscription.created', fakeSubscription(), { id: 'evt_c' });
    expect(await handleEvent(created, ctx)).toMatchObject({ action: 'subscription.updated' });

    const updated = fakeEvent(
      'customer.subscription.updated',
      fakeSubscription({ cancelAtPeriodEnd: true }),
      { id: 'evt_u', previous: { cancel_at_period_end: false } },
    );
    expect(await handleEvent(updated, ctx)).toMatchObject({ action: 'subscription.updated' });
    expect(store.emails).toHaveLength(1);

    const deleted = fakeEvent(
      'customer.subscription.deleted',
      fakeSubscription({ status: 'canceled' }),
      {
        id: 'evt_d',
      },
    );
    expect(await handleEvent(deleted, ctx)).toMatchObject({ action: 'subscription.deleted' });
  });

  it('dispatches invoice.payment_failed', async () => {
    const store = fakeStore({ organizations: { org_1: {} }, memberships: [fakeMembership()] });
    const result = await handleEvent(
      fakeEvent('invoice.payment_failed', fakeInvoice()),
      context(store),
    );
    expect(result).toMatchObject({ handled: true, action: 'invoice.payment_failed' });
  });

  it('ignores a duplicate event id without a second write or email', async () => {
    const store = fakeStore({ organizations: { org_1: {} }, memberships: [fakeMembership()] });
    const ctx = context(store);
    const event = fakeEvent('invoice.payment_failed', fakeInvoice(), { id: 'evt_dup' });
    expect(await handleEvent(event, ctx)).toMatchObject({ handled: true });
    expect(store.events.get('evt_dup')?.status).toBe('done');
    expect(await handleEvent(event, ctx)).toEqual({
      handled: false,
      reason: 'Event evt_dup was already handled',
    });
    expect(store.calls.upsert).toBe(1);
    expect(store.emails).toHaveLength(1);
  });

  it('marks an event done even when no handler applied to it', async () => {
    const store = fakeStore({ organizations: { org_1: {} } });
    const event = fakeEvent('customer.subscription.deleted', fakeSubscription({ id: 'sub_x' }), {
      id: 'evt_none',
    });
    expect(await handleEvent(event, context(store))).toMatchObject({ handled: false });
    expect(store.events.get('evt_none')?.status).toBe('done');
  });

  it('asks for a retry while another delivery holds a fresh claim, then takes over a stale one', async () => {
    const store = fakeStore({ organizations: { org_1: {} }, memberships: [fakeMembership()] });
    const ctx = context(store);
    // A delivery claimed the event and was cut off before it could finish.
    expect(await store.claimEvent('evt_cut')).toBe('claimed');
    const event = fakeEvent(
      'customer.subscription.updated',
      fakeSubscription({ status: 'past_due' }),
      { id: 'evt_cut' },
    );

    store.clock.now = new Date(T0.getTime() + STALE_EVENT_CLAIM_MS - 1000);
    expect(await handleEvent(event, ctx)).toEqual({
      handled: false,
      reason: 'Event evt_cut is being handled by another delivery',
      retry: true,
    });
    expect(store.memberships.get('org_1')?.status).toBe('active');

    store.clock.now = new Date(T0.getTime() + STALE_EVENT_CLAIM_MS);
    expect(await handleEvent(event, ctx)).toMatchObject({ handled: true });
    expect(store.memberships.get('org_1')?.status).toBe('past_due');
    expect(store.events.get('evt_cut')?.status).toBe('done');
  });

  it('acknowledges the event when the done marker cannot be written', async () => {
    const store = fakeStore({ organizations: { org_1: {} }, memberships: [fakeMembership()] });
    const ctx = context(store);
    store.completeEvent = async () => {
      throw new Error('settings unavailable');
    };
    const event = fakeEvent('invoice.payment_failed', fakeInvoice(), { id: 'evt_nomark' });
    expect(await handleEvent(event, ctx)).toMatchObject({ handled: true });
    expect(store.memberships.get('org_1')?.status).toBe('past_due');
    expect(store.events.get('evt_nomark')?.status).toBe('processing');
    expect(ctx.log?.warn).toHaveBeenCalledTimes(1);
  });

  it('ignores unknown event types without recording them', async () => {
    const store = fakeStore({ organizations: { org_1: {} }, memberships: [fakeMembership()] });
    const result = await handleEvent(
      fakeEvent('customer.updated', { id: 'cus_1' }),
      context(store),
    );
    expect(result).toEqual({
      handled: false,
      reason: 'Event type customer.updated is not handled',
    });
    expect(store.events.size).toBe(0);
    expect(store.calls.upsert).toBe(0);
  });

  it('releases the event id when a handler throws, so a retry is processed', async () => {
    const store = fakeStore({ organizations: { org_1: {} }, memberships: [fakeMembership()] });
    const ctx = context(store);
    const upsert = store.upsert.bind(store);
    let failed = false;
    store.upsert = async (values) => {
      if (!failed) {
        failed = true;
        throw new Error('database unavailable');
      }
      return upsert(values);
    };
    const event = fakeEvent('invoice.payment_failed', fakeInvoice(), { id: 'evt_retry' });
    await expect(handleEvent(event, ctx)).rejects.toThrow('database unavailable');
    expect(store.events.has('evt_retry')).toBe(false);
    expect(await handleEvent(event, ctx)).toMatchObject({ handled: true });
    expect(store.events.has('evt_retry')).toBe(true);
  });
});

describe('mapSubscriptionStatus and subscriptionPeriodEnd', () => {
  it('maps every Stripe status onto the memberships check constraint', () => {
    expect(mapSubscriptionStatus('active')).toBe('active');
    expect(mapSubscriptionStatus('trialing')).toBe('trialing');
    expect(mapSubscriptionStatus('past_due')).toBe('past_due');
    expect(mapSubscriptionStatus('unpaid')).toBe('past_due');
    expect(mapSubscriptionStatus('incomplete')).toBe('canceled');
    expect(mapSubscriptionStatus('paused')).toBe('past_due');
    expect(mapSubscriptionStatus('canceled')).toBe('canceled');
    expect(mapSubscriptionStatus('incomplete_expired')).toBe('canceled');
    expect(mapSubscriptionStatus('something_new')).toBe('past_due');
  });

  it('takes the tier item period, else the latest item period, else null', () => {
    const subscription = fakeSubscription({ priceIds: ['price_quarterly', 'price_featured'] });
    subscription.items.data[1].current_period_end += 1000;
    expect(subscriptionPeriodEnd(subscription, PRICE_ENV)).toBe(PERIOD_END.toISOString());

    const addonOnly = fakeSubscription({ priceIds: ['price_featured', 'price_other'] });
    addonOnly.items.data[1].current_period_end += 1000;
    expect(subscriptionPeriodEnd(addonOnly, PRICE_ENV)).toBe(
      new Date(PERIOD_END.getTime() + 1000 * 1000).toISOString(),
    );

    const empty = fakeSubscription({ priceIds: [] });
    expect(subscriptionPeriodEnd(empty, PRICE_ENV)).toBeNull();
  });
});

// Checkout, the Featured add-on and the Customer Portal (SPEC 8.2). The join page and the dashboard
// Membership tab call these; the webhook finishes the job when Stripe reports back.
//
// One subscription per organization: a Checkout is refused while the organization holds a live
// subscription or a comped membership (membership_exists), because a second subscription would
// bill the nonprofit twice and its events would fight over the one memberships row. Upgrades,
// downgrades, card changes and cancellation go through the Customer Portal (createPortalSession).

import 'server-only';

import type Stripe from 'stripe';

import { createAdminClient } from '@/lib/supabase/admin';

import { getStripe } from './client';
import { canStartNewSubscription, featuredCausesFull } from './featured';
import { getPriceIds, type StripePriceEnv } from './price-ids';
import { createSupabaseMembershipStore } from './store';
import { FEATURED, TIERS, isPaidTier, type PaidTier } from './tiers';
import type { MembershipStore, OrganizationFlags } from './webhook';

export type StripeSetupErrorCode =
  | 'stripe_not_configured'
  | 'price_not_configured'
  | 'invalid_tier'
  | 'membership_exists'
  | 'membership_not_active'
  | 'already_featured'
  | 'featured_cap_reached'
  | 'payment_failed'
  | 'no_customer';

/** A condition the page can explain: nothing was created or changed in Stripe. */
export class StripeSetupError extends Error {
  readonly code: StripeSetupErrorCode;

  constructor(code: StripeSetupErrorCode, message: string) {
    super(message);
    this.name = 'StripeSetupError';
    this.code = code;
  }
}

/** The store methods checkout reads. */
export type CheckoutStore = Pick<
  MembershipStore,
  'getByOrgId' | 'getOrganizationFlags' | 'getFeaturedCapPerCause' | 'countFeaturedByCause'
>;

/** The Stripe calls this module makes, so tests inject a fake. A real Stripe instance fits. */
export type CheckoutStripe = {
  checkout: {
    sessions: {
      create(params: Stripe.Checkout.SessionCreateParams): Promise<Stripe.Checkout.Session>;
    };
  };
  subscriptions: { retrieve(id: string): Promise<Stripe.Subscription> };
  subscriptionItems: {
    create(params: Stripe.SubscriptionItemCreateParams): Promise<Stripe.SubscriptionItem>;
  };
  billingPortal: {
    sessions: {
      create(
        params: Stripe.BillingPortal.SessionCreateParams,
      ): Promise<Stripe.BillingPortal.Session>;
    };
  };
};

export type CheckoutDeps = {
  /** Defaults to getStripe(); null behaves as unconfigured. */
  stripe?: CheckoutStripe | null;
  /** Defaults to the Supabase store on the service role client; null skips the membership read. */
  store?: CheckoutStore | null;
  env?: StripePriceEnv;
};

function resolveStripe(deps: CheckoutDeps): CheckoutStripe {
  const stripe = deps.stripe === undefined ? getStripe() : deps.stripe;
  if (!stripe) {
    throw new StripeSetupError(
      'stripe_not_configured',
      'Stripe is not configured. Set STRIPE_SECRET_KEY.',
    );
  }
  return stripe;
}

function resolveStore(deps: CheckoutDeps): CheckoutStore | null {
  if (deps.store !== undefined) return deps.store;
  const admin = createAdminClient();
  return admin ? createSupabaseMembershipStore(admin) : null;
}

function resolveEnv(deps: CheckoutDeps): StripePriceEnv {
  return deps.env ?? (process.env as StripePriceEnv);
}

function requireFeaturedPrice(env: StripePriceEnv): string {
  const id = getPriceIds(env).featured;
  if (!id) {
    throw new StripeSetupError(
      'price_not_configured',
      `Set ${FEATURED.envName} to the Stripe Price for the ${FEATURED.name}.`,
    );
  }
  return id;
}

/**
 * The per-cause cap (SPEC 8.1), checked on every cause area the organization lists, the same
 * reading countFeaturedByCause applies when it counts a Featured organization under each of its
 * causes. No cap, no check.
 */
async function assertFeaturedAvailable(
  orgId: string,
  store: CheckoutStore | null,
  knownFlags?: OrganizationFlags | null,
): Promise<void> {
  if (!store) return;
  const flags = knownFlags === undefined ? await store.getOrganizationFlags(orgId) : knownFlags;
  const full = await featuredCausesFull(flags?.cause_areas ?? [], store);
  if (full.length > 0) {
    throw new StripeSetupError(
      'featured_cap_reached',
      `Featured placement is full for ${full.join(', ')}. Join the waitlist instead.`,
    );
  }
}

/**
 * A founding partner or an organization with an admin Featured comp is Featured already, and
 * Stripe knows nothing about either, so selling it the add-on would charge for something it has.
 */
function assertNotFeaturedAlready(flags: OrganizationFlags | null | undefined): void {
  if (!flags?.founding_partner && !flags?.featured_comped) return;
  throw new StripeSetupError(
    'already_featured',
    flags.founding_partner
      ? 'Founding partners are Featured already, so there is nothing to buy.'
      : 'This organization is Featured already through the coalition, so there is nothing to buy.',
  );
}

/** Stripe fills {CHECKOUT_SESSION_ID} on redirect, so the success page can read the session. */
export function withSessionIdPlaceholder(url: string): string {
  if (url.includes('{CHECKOUT_SESSION_ID}')) return url;
  return `${url}${url.includes('?') ? '&' : '?'}session_id={CHECKOUT_SESSION_ID}`;
}

export type MembershipCheckoutInput = {
  orgId: string;
  userId: string;
  tier: PaidTier;
  featured: boolean;
  successUrl: string;
  cancelUrl: string;
  /**
   * The buyer's sign-in email. Prefills Checkout, which creates a new Stripe customer from it,
   * unless the organization's earlier customer is this same buyer's (reusableCustomerId).
   */
  customerEmail?: string | null;
};

/**
 * The organization's stored Stripe customer, when Checkout may reuse it for this buyer: only when
 * the subscription the memberships row last tracked was started by the same signed-in person
 * (its metadata.user_id, which every Checkout from this site sets) on that same customer. Stripe
 * prefills and locks an existing customer's email in Checkout and sends that customer the
 * receipts and invoices, so handing another person's customer to whoever buys for the
 * organization next would show them the earlier payer's email and bill on that person's account.
 * Anything that cannot be confirmed (no subscription id, a subscription made outside the site, a
 * failed lookup) gets a new customer from the buyer's own email.
 */
async function reusableCustomerId(
  existing: { stripe_customer_id: string | null; stripe_subscription_id: string | null } | null,
  userId: string,
  stripe: CheckoutStripe,
): Promise<string | null> {
  const customerId = existing?.stripe_customer_id ?? null;
  const subscriptionId = existing?.stripe_subscription_id ?? null;
  if (!customerId || !subscriptionId || !userId) return null;
  try {
    const subscription = await stripe.subscriptions.retrieve(subscriptionId);
    const subscriptionCustomer =
      typeof subscription.customer === 'string'
        ? subscription.customer
        : (subscription.customer?.id ?? null);
    if (subscriptionCustomer !== customerId) return null;
    return subscription.metadata?.user_id === userId ? customerId : null;
  } catch {
    return null;
  }
}

export type CheckoutSessionResult = { sessionId: string; url: string | null };

/**
 * A Checkout Session in subscription mode for a tier, with the Featured add-on as a second line
 * item when asked for. Refused with membership_exists while the organization holds a live
 * subscription (active, trialing or past_due) or a comped membership. With Featured asked for, an
 * organization that is Featured already (founding partner or admin comp) is refused with
 * already_featured. Tax collection is off until the CPA says otherwise (SPEC 8.2 [CONFIRM]).
 */
export async function createMembershipCheckout(
  input: MembershipCheckoutInput,
  deps: CheckoutDeps = {},
): Promise<CheckoutSessionResult> {
  const stripe = resolveStripe(deps);
  const env = resolveEnv(deps);
  const store = resolveStore(deps);
  if (!isPaidTier(input.tier)) {
    throw new StripeSetupError(
      'invalid_tier',
      `Choose one of the member plans: ${Object.keys(TIERS).join(', ')}.`,
    );
  }
  const definition = TIERS[input.tier];
  const tierPrice = getPriceIds(env)[input.tier];
  if (!tierPrice) {
    throw new StripeSetupError(
      'price_not_configured',
      `Set ${definition.envName} to the Stripe Price for ${definition.name}.`,
    );
  }

  // One subscription per organization: a live one is managed in the portal, not bought again. A
  // purchase after a lapse reuses the organization's Stripe customer only when it is the same
  // buyer's (reusableCustomerId), so the portal keeps their invoices together and nobody else is
  // shown their email or billed on their account.
  const existing = store ? await store.getByOrgId(input.orgId) : null;
  if (existing && !canStartNewSubscription(existing)) {
    throw new StripeSetupError(
      'membership_exists',
      existing.status === 'comped'
        ? 'This organization holds a comped membership, so there is nothing to buy.'
        : 'This organization already has a membership. Change the plan or add Featured from the dashboard.',
    );
  }

  const lineItems: Stripe.Checkout.SessionCreateParams.LineItem[] = [
    { price: tierPrice, quantity: 1 },
  ];
  if (input.featured) {
    const featuredPrice = requireFeaturedPrice(env);
    // An organization with an admin Featured comp and no membership reaches this point, since
    // nothing above refuses it; it may buy a plan, but not the add-on.
    const flags = store ? await store.getOrganizationFlags(input.orgId) : null;
    assertNotFeaturedAlready(flags);
    await assertFeaturedAvailable(input.orgId, store, flags);
    lineItems.push({ price: featuredPrice, quantity: 1 });
  }

  const customerId = await reusableCustomerId(existing, input.userId, stripe);
  const customerEmail = input.customerEmail?.trim() || undefined;

  const metadata = { org_id: input.orgId, user_id: input.userId, tier: input.tier };
  const session = await stripe.checkout.sessions.create({
    mode: 'subscription',
    line_items: lineItems,
    client_reference_id: input.orgId,
    metadata,
    subscription_data: { metadata },
    allow_promotion_codes: true,
    automatic_tax: { enabled: false },
    success_url: withSessionIdPlaceholder(input.successUrl),
    cancel_url: input.cancelUrl,
    ...(customerId
      ? { customer: customerId }
      : customerEmail
        ? { customer_email: customerEmail }
        : {}),
  });
  return { sessionId: session.id, url: session.url };
}

export type FeaturedAddonInput = { orgId: string };

export type FeaturedAddonResult = {
  subscriptionId: string;
  subscriptionItemId: string;
  /** False when the subscription already carried the Featured price. */
  added: boolean;
};

/**
 * Stripe answers 402 when a subscription change cannot be paid under error_if_incomplete: a card
 * error (a decline) or an invalid request that needs customer action (authentication).
 */
function isPaymentFailure(error: unknown): boolean {
  if (typeof error !== 'object' || error === null) return false;
  const { statusCode, type } = error as { statusCode?: unknown; type?: unknown };
  return statusCode === 402 || type === 'card_error';
}

/**
 * Add the Featured price to an existing active membership's subscription, charging the saved
 * payment method now.
 *
 * This is a subscription item, not a second Checkout Session, on purpose. memberships holds one
 * stripe_subscription_id per organization, and a second subscription would bring its own renewal
 * date, its own invoices and its own cancellation, which the webhook would then have to merge
 * into one row. Adding an item keeps one subscription, one renewal, one invoice and one portal
 * page, and the customer.subscription.updated event that follows sets featured_addon.
 *
 * The amount is invoiced right away, prorated to the current period, against the saved payment
 * method, and payment_behavior error_if_incomplete makes Stripe refuse the item when that invoice
 * cannot be paid: Featured is never on before it is paid for, and a decline comes back as
 * payment_failed with nothing changed. There is no Stripe confirmation screen on this path, so the
 * dashboard must show the Featured price (getDisplayPrices) and ask before calling this.
 *
 * A founding partner or an organization with an admin Featured comp is Featured already, and
 * Stripe knows nothing about either, so it is refused with already_featured before anything is
 * read from Stripe or charged.
 */
export async function addFeaturedToMembership(
  { orgId }: FeaturedAddonInput,
  deps: CheckoutDeps = {},
): Promise<FeaturedAddonResult> {
  const stripe = resolveStripe(deps);
  const env = resolveEnv(deps);
  const store = resolveStore(deps);
  const featuredPrice = requireFeaturedPrice(env);
  if (!store) {
    throw new StripeSetupError(
      'membership_not_active',
      'Supabase is not configured, so the membership cannot be read.',
    );
  }
  const flags = await store.getOrganizationFlags(orgId);
  assertNotFeaturedAlready(flags);
  const membership = await store.getByOrgId(orgId);
  const active = membership?.status === 'active' || membership?.status === 'trialing';
  if (!membership?.stripe_subscription_id || !active) {
    throw new StripeSetupError(
      'membership_not_active',
      'The Featured add-on needs an active membership.',
    );
  }

  const subscription = await stripe.subscriptions.retrieve(membership.stripe_subscription_id);
  const existingItem = subscription.items.data.find((item) => item.price.id === featuredPrice);
  if (existingItem) {
    return { subscriptionId: subscription.id, subscriptionItemId: existingItem.id, added: false };
  }

  await assertFeaturedAvailable(orgId, store, flags);
  let item: Stripe.SubscriptionItem;
  try {
    item = await stripe.subscriptionItems.create({
      subscription: subscription.id,
      price: featuredPrice,
      quantity: 1,
      proration_behavior: 'always_invoice',
      payment_behavior: 'error_if_incomplete',
    });
  } catch (error) {
    if (isPaymentFailure(error)) {
      throw new StripeSetupError(
        'payment_failed',
        'The payment for the Featured add-on did not go through, so it was not added. Update your billing details and try again.',
      );
    }
    throw error;
  }
  return { subscriptionId: subscription.id, subscriptionItemId: item.id, added: true };
}

/** @deprecated Renamed addFeaturedToMembership: it charges the saved card, it is not a Checkout. */
export const createFeaturedAddonCheckout = addFeaturedToMembership;

export type PortalSessionInput = { customerId: string | null | undefined; returnUrl: string };

/** A Customer Portal session for upgrades, downgrades, card changes and cancellation (SPEC 8.2). */
export async function createPortalSession(
  { customerId, returnUrl }: PortalSessionInput,
  deps: CheckoutDeps = {},
): Promise<{ url: string }> {
  const stripe = resolveStripe(deps);
  if (!customerId) {
    throw new StripeSetupError(
      'no_customer',
      'This membership has no Stripe customer. Founding and comped memberships have no billing to manage.',
    );
  }
  const session = await stripe.billingPortal.sessions.create({
    customer: customerId,
    return_url: returnUrl,
  });
  return { url: session.url };
}

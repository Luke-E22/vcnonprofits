// Stripe webhook handlers for membership state (SPEC 8.2), written against a MembershipStore so
// the route hands in Supabase and the tests hand in a fake. Nothing here opens a connection: the
// route passes the store and the Stripe client in, and price ids come from ctx.env (default
// process.env).
//
// Per event: claim the event id through the store (idempotency), read the subscription, mirror it
// into memberships, derive organizations.featured with deriveFeatured (the twin of
// reconcile_featured in SQL) and send the email the event calls for. The claim is marked done
// once the handler returns and released when it throws, so Stripe's retry is processed either
// way. A claim that never finished (a function cut off mid-request) goes stale after
// STALE_EVENT_CLAIM_MS and the retry takes it over; a retry that meets a fresh claim is told to
// come back, never that the event is done.
//
// One subscription per organization. memberships holds one stripe_subscription_id per org, so an
// event about any other subscription that names the organization is ignored while that one is
// live (findMembership, canStartNewSubscription). Checkout refuses a second purchase for the same
// reason (checkout.ts).
//
// Event order. Stripe does not deliver events in order, and a retry after a 409 or a 500 lands
// after newer events, so event.data.object can be older than the row it would overwrite. The
// subscription and invoice handlers therefore mirror the subscription as Stripe holds it now
// (currentSubscription), not the event's snapshot: a late customer.subscription.updated cannot
// bring back a canceled membership, and a late invoice.payment_failed cannot set past_due on a
// subscription that has since been canceled or paid. A canceled subscription is final in Stripe,
// so customer.subscription.deleted mirrors its own event.
//
// Payment methods: cards only. Checkout completes with an active or trialing subscription, so
// checkout.session.completed is the welcome moment. A delayed payment method (a bank debit) would
// complete the session with an incomplete subscription and report the outcome later through
// checkout.session.async_payment_succeeded or async_payment_failed, which this webhook does not
// subscribe to. Turn those methods on in Checkout only after adding handlers here.

import Stripe from 'stripe';

import type { EmailMessage, SendEmailResult } from '@/lib/email/send';
import { siteUrl } from '@/lib/email/site-url';
import { membershipEnding, membershipWelcome, paymentFailed } from '@/lib/email/templates';
import type { Membership, MembershipInsert, MembershipStatus } from '@/lib/supabase/types';

import { canStartNewSubscription, deriveFeatured } from './featured';
import { isFeaturedPrice, tierFromPriceId, type StripePriceEnv } from './price-ids';
import { isPaidTier, postsPerYearForTier, type PaidTier } from './tiers';

/** What the handlers read about an organization. */
export type OrganizationFlags = {
  name: string;
  founding_partner: boolean;
  featured_comped: boolean;
  /** Cause keys from src/data/cause-areas.ts; the first is the primary cause. */
  cause_areas: string[];
  /** The sign-in email of the person who claimed the profile, when there is one. */
  contact_email: string | null;
};

/** A memberships row to insert or update by org_id. Columns left out keep their stored value. */
export type MembershipUpsert = Pick<MembershipInsert, 'org_id' | 'tier'> & {
  status: MembershipStatus;
} & Partial<
    Pick<
      MembershipInsert,
      | 'stripe_customer_id'
      | 'stripe_subscription_id'
      | 'featured_addon'
      | 'posts_per_year'
      | 'current_period_end'
    >
  >;

/** What claimEvent reports. */
export type EventClaim = 'claimed' | 'done' | 'in_progress';

/**
 * A processing claim older than this is treated as abandoned and may be taken over by a retry.
 * No webhook function runs this long: Vercel ends a function well inside five minutes.
 */
export const STALE_EVENT_CLAIM_MS = 5 * 60 * 1000;

export interface MembershipStore {
  getByOrgId(orgId: string): Promise<Membership | null>;
  getBySubscriptionId(subscriptionId: string): Promise<Membership | null>;
  /**
   * Insert or update by org_id and return the stored row. status_changed_at moves whenever status
   * changes (the memberships_track_status trigger); a fake must do the same.
   */
  upsert(values: MembershipUpsert): Promise<Membership>;
  setOrganizationFeatured(orgId: string, featured: boolean): Promise<void>;
  getOrganizationFlags(orgId: string): Promise<OrganizationFlags | null>;
  /** settings featured.cap_per_cause, or null while unset (SPEC 14 item 2). */
  getFeaturedCapPerCause(): Promise<number | null>;
  countFeaturedByCause(cause: string): Promise<number>;
  sendEmail(message: EmailMessage): Promise<SendEmailResult>;
  /**
   * Claim an event id before any work. 'claimed' means this call owns it and must finish with
   * completeEvent or releaseEvent. 'done' means an earlier delivery finished it. 'in_progress'
   * means another delivery holds a claim younger than STALE_EVENT_CLAIM_MS; an older claim is
   * taken over and reported as 'claimed'.
   */
  claimEvent(eventId: string): Promise<EventClaim>;
  /** Mark a claimed event as finished, so a redelivery is skipped. */
  completeEvent(eventId: string): Promise<void>;
  /** Forget an event id after its handler failed, so Stripe's retry is processed. */
  releaseEvent(eventId: string): Promise<void>;
}

/**
 * The Stripe calls the handlers make: a checkout session carries only its subscription id, and a
 * customer lookup finds the billing email when an organization has no claimant to write to. A
 * real Stripe instance fits; tests pass a fake, or null when a handler needs neither.
 */
export type SubscriptionReader = {
  subscriptions: { retrieve(id: string): Promise<Stripe.Subscription> };
  customers?: { retrieve(id: string): Promise<Stripe.Customer | Stripe.DeletedCustomer> };
};

export type HandlerContext = {
  store: MembershipStore;
  stripe?: SubscriptionReader | null;
  /** Price ids; defaults to process.env. */
  env?: StripePriceEnv;
  now?: () => Date;
  log?: Pick<Console, 'warn'>;
};

export type HandledAction =
  'checkout.completed' | 'subscription.updated' | 'subscription.deleted' | 'invoice.payment_failed';

export type HandleResult =
  | { handled: true; action: HandledAction; orgId: string; featured: boolean }
  | {
      handled: false;
      reason: string;
      /** True when the route should answer with a non-2xx status so Stripe delivers the event again. */
      retry?: boolean;
    };

/**
 * The event types this webhook subscribes to. Everything else is acknowledged and ignored,
 * including checkout.session.async_payment_succeeded and async_payment_failed (see the note on
 * payment methods at the top of this file).
 */
export const HANDLED_EVENT_TYPES = [
  'checkout.session.completed',
  'customer.subscription.created',
  'customer.subscription.updated',
  'customer.subscription.deleted',
  'invoice.payment_failed',
] as const;

/** Verify the Stripe-Signature header against the raw body and return the event. Throws on a bad signature. */
export function constructEvent(
  rawBody: string | Buffer,
  signature: string,
  secret: string,
): Stripe.Event {
  return Stripe.webhooks.constructEvent(rawBody, signature, secret);
}

/**
 * memberships.status for a Stripe subscription status. SPEC 4 lists no incomplete state: a
 * subscription whose first payment never completed carries no standing, so incomplete maps to
 * canceled, and the active event that follows a completed payment corrects the row. Every other
 * lapse maps to past_due, so the 14 day grace applies and then posting and Featured stop.
 */
export function mapSubscriptionStatus(status: Stripe.Subscription.Status): MembershipStatus {
  switch (status) {
    case 'active':
      return 'active';
    case 'trialing':
      return 'trialing';
    case 'canceled':
    case 'incomplete':
    case 'incomplete_expired':
      return 'canceled';
    case 'past_due':
    case 'unpaid':
    case 'paused':
      return 'past_due';
    default:
      // A status this code does not know is treated as a lapse: the 14 day grace applies, then
      // posting and Featured stop until Stripe reports a known good state.
      return 'past_due';
  }
}

/** A membership that has started: the statuses Checkout ends in when the payment went through. */
function hasStarted(status: MembershipStatus): boolean {
  return status === 'active' || status === 'trialing';
}

export function subscriptionPriceIds(subscription: Stripe.Subscription): string[] {
  return subscription.items.data.map((item) => item.price.id);
}

/** The paid tier among the subscription's prices, or null when none of them is a tier price. */
export function subscriptionTier(
  subscription: Stripe.Subscription,
  env?: StripePriceEnv,
): PaidTier | null {
  for (const priceId of subscriptionPriceIds(subscription)) {
    const tier = tierFromPriceId(priceId, env);
    if (tier) return tier;
  }
  return null;
}

export function subscriptionHasFeatured(
  subscription: Stripe.Subscription,
  env?: StripePriceEnv,
): boolean {
  return subscriptionPriceIds(subscription).some((priceId) => isFeaturedPrice(priceId, env));
}

/**
 * current_period_end as an ISO string. Stripe reports the period per subscription item; the tier
 * item's period is the membership year, and the latest item period stands in when no tier price
 * is present.
 */
export function subscriptionPeriodEnd(
  subscription: Stripe.Subscription,
  env?: StripePriceEnv,
): string | null {
  const items = subscription.items.data;
  const tierItem = items.find((item) => tierFromPriceId(item.price.id, env) !== null);
  const ends = items
    .map((item) => item.current_period_end)
    .filter((value): value is number => typeof value === 'number' && Number.isFinite(value));
  const seconds = tierItem?.current_period_end ?? (ends.length > 0 ? Math.max(...ends) : null);
  if (typeof seconds !== 'number' || !Number.isFinite(seconds)) return null;
  return new Date(seconds * 1000).toISOString();
}

function idOf(ref: string | { id: string } | null | undefined): string | null {
  if (!ref) return null;
  return typeof ref === 'string' ? ref : ref.id;
}

function dashboardUrl(): string {
  return `${siteUrl()}/dashboard`;
}

function nowOf(ctx: HandlerContext): Date {
  return ctx.now ? ctx.now() : new Date();
}

/**
 * The subscription as Stripe holds it now, for an event whose snapshot may be stale. With no
 * Stripe client (the tests' default) the snapshot stands in. A failed lookup throws, so the event
 * is released and Stripe delivers it again.
 */
async function currentSubscription(
  snapshot: Stripe.Subscription,
  ctx: HandlerContext,
): Promise<Stripe.Subscription> {
  if (!ctx.stripe) return snapshot;
  return ctx.stripe.subscriptions.retrieve(snapshot.id);
}

async function resolveSubscription(
  ref: string | Stripe.Subscription | null,
  ctx: HandlerContext,
): Promise<Stripe.Subscription | null> {
  if (!ref) return null;
  if (typeof ref !== 'string') return ref;
  if (!ctx.stripe) {
    throw new Error(`A Stripe client is needed to retrieve subscription ${ref}`);
  }
  return ctx.stripe.subscriptions.retrieve(ref);
}

/**
 * The billing email on the Stripe customer, for an organization with no claimant to write to.
 * Null without a customer lookup, for a deleted customer, or when the lookup fails: an email
 * recipient is never worth failing a membership write for.
 */
async function customerEmail(
  ref: string | { id: string } | null | undefined,
  ctx: HandlerContext,
): Promise<string | null> {
  const customerId = idOf(ref);
  const customers = ctx.stripe?.customers;
  if (!customerId || !customers) return null;
  try {
    const customer = await customers.retrieve(customerId);
    if ('deleted' in customer && customer.deleted) return null;
    return customer.email ?? null;
  } catch (error) {
    const reason = error instanceof Error ? error.message : 'request failed';
    ctx.log?.warn(`[stripe] Could not read customer ${customerId} for an email: ${reason}`);
    return null;
  }
}

/** The claimant's email, else the Stripe customer's. */
async function recipient(
  flags: OrganizationFlags,
  customerRef: string | { id: string } | null | undefined,
  ctx: HandlerContext,
): Promise<string | null> {
  return flags.contact_email ?? (await customerEmail(customerRef, ctx));
}

async function applyFeatured(
  ctx: HandlerContext,
  orgId: string,
  membership: Membership,
  flags: OrganizationFlags | null,
): Promise<boolean> {
  const featured = deriveFeatured({
    membership,
    founding_partner: flags?.founding_partner ?? false,
    featured_comped: flags?.featured_comped ?? false,
    now: nowOf(ctx),
  });
  await ctx.store.setOrganizationFeatured(orgId, featured);
  return featured;
}

async function send(
  ctx: HandlerContext,
  to: string | null,
  content: { subject: string; text: string; html: string },
): Promise<void> {
  if (!to) return;
  await ctx.store.sendEmail({ to, ...content });
}

/**
 * The membership a subscription event is about: by subscription id first. By metadata.org_id
 * only when the organization's row tracks no live subscription (canStartNewSubscription), so an
 * event about an older or a second subscription never overwrites the one that is billing. Such
 * an event is acknowledged and ignored.
 */
async function findMembership(
  subscription: Stripe.Subscription,
  ctx: HandlerContext,
): Promise<Membership | null> {
  const bySubscription = await ctx.store.getBySubscriptionId(subscription.id);
  if (bySubscription) return bySubscription;
  const orgId = subscription.metadata?.org_id;
  if (!orgId) return null;
  const byOrg = await ctx.store.getByOrgId(orgId);
  if (!byOrg) return null;
  if (!canStartNewSubscription(byOrg)) {
    ctx.log?.warn(
      `[stripe] Ignoring subscription ${subscription.id} for organization ${orgId}, which holds subscription ${byOrg.stripe_subscription_id ?? '(none)'} (${byOrg.status}). Cancel the extra subscription in the Stripe Dashboard.`,
    );
    return null;
  }
  return byOrg;
}

/**
 * checkout.session.completed: create or update the membership from the subscription the session
 * started, derive Featured, and welcome a new member (SPEC 8.2, 8.3). The welcome goes out when
 * the subscription is new for the organization and has started; a subscription that is still
 * incomplete here (a delayed payment method) is mirrored without a welcome.
 */
export async function handleCheckoutCompleted(
  session: Stripe.Checkout.Session,
  ctx: HandlerContext,
): Promise<HandleResult> {
  if (session.mode !== 'subscription') {
    return { handled: false, reason: `Checkout session ${session.id} is not a subscription` };
  }
  const orgId = session.client_reference_id ?? session.metadata?.org_id ?? null;
  if (!orgId) {
    return { handled: false, reason: `Checkout session ${session.id} names no organization` };
  }
  const subscription = await resolveSubscription(session.subscription, ctx);
  if (!subscription) {
    return { handled: false, reason: `Checkout session ${session.id} has no subscription` };
  }
  const metadataTier = session.metadata?.tier ?? subscription.metadata?.tier;
  const tier =
    subscriptionTier(subscription, ctx.env) ?? (isPaidTier(metadataTier) ? metadataTier : null);
  if (!tier) {
    ctx.log?.warn(
      `[stripe] Subscription ${subscription.id} has no tier price. Check the STRIPE_PRICE_MEMBER_* env.`,
    );
    return { handled: false, reason: `Subscription ${subscription.id} matches no membership tier` };
  }

  const existing = await ctx.store.getByOrgId(orgId);
  const isNewMembership = !existing || existing.stripe_subscription_id !== subscription.id;
  if (existing && isNewMembership && !canStartNewSubscription(existing)) {
    // Checkout refuses this purchase (checkout.ts), so the session came from outside the site.
    // The member paid for the new subscription, so it is the one the row follows; the older one
    // keeps billing until someone cancels it.
    ctx.log?.warn(
      `[stripe] Organization ${orgId} held subscription ${existing.stripe_subscription_id ?? '(none)'} (${existing.status}) when checkout session ${session.id} started ${subscription.id}. Cancel the older subscription in the Stripe Dashboard.`,
    );
  }
  const status = mapSubscriptionStatus(subscription.status);
  const membership = await ctx.store.upsert({
    org_id: orgId,
    stripe_customer_id:
      idOf(session.customer) ?? idOf(subscription.customer) ?? existing?.stripe_customer_id ?? null,
    stripe_subscription_id: subscription.id,
    tier,
    status,
    featured_addon: subscriptionHasFeatured(subscription, ctx.env),
    posts_per_year: postsPerYearForTier(tier),
    current_period_end: subscriptionPeriodEnd(subscription, ctx.env),
  });
  const flags = await ctx.store.getOrganizationFlags(orgId);
  const featured = await applyFeatured(ctx, orgId, membership, flags);

  if (isNewMembership && hasStarted(status) && flags) {
    const to = session.customer_details?.email ?? session.customer_email ?? flags.contact_email;
    await send(
      ctx,
      to,
      membershipWelcome({
        orgName: flags.name,
        tier,
        postsPerYear: postsPerYearForTier(tier),
        dashboardUrl: dashboardUrl(),
      }),
    );
  }
  return { handled: true, action: 'checkout.completed', orgId, featured };
}

/**
 * customer.subscription.created and .updated: mirror status, period end, tier and the Featured
 * add-on, then re-derive Featured. When the member has just set the subscription to end at the
 * period's close, send the membership ending email. When a new subscription takes over a row
 * that tracked none (an organization joining again), welcome the member here, because
 * customer.subscription.created usually arrives before checkout.session.completed and the
 * checkout handler then sees a subscription it already knows.
 */
export async function handleSubscriptionUpdated(
  snapshot: Stripe.Subscription,
  ctx: HandlerContext,
  previous?: Partial<Stripe.Subscription>,
): Promise<HandleResult> {
  const found = await findMembership(snapshot, ctx);
  if (!found) {
    return { handled: false, reason: `No membership for subscription ${snapshot.id}` };
  }
  // Mirror the subscription as it is now: this event may be older than one already applied.
  const subscription = await currentSubscription(snapshot, ctx);
  const tookOver = found.stripe_subscription_id !== subscription.id;
  const tier = subscriptionTier(subscription, ctx.env) ?? found.tier;
  const status = mapSubscriptionStatus(subscription.status);
  const membership = await ctx.store.upsert({
    org_id: found.org_id,
    stripe_customer_id: idOf(subscription.customer) ?? found.stripe_customer_id,
    stripe_subscription_id: subscription.id,
    tier,
    status,
    featured_addon: subscriptionHasFeatured(subscription, ctx.env),
    posts_per_year: isPaidTier(tier) ? postsPerYearForTier(tier) : found.posts_per_year,
    current_period_end: subscriptionPeriodEnd(subscription, ctx.env) ?? found.current_period_end,
  });
  const flags = await ctx.store.getOrganizationFlags(found.org_id);
  const featured = await applyFeatured(ctx, found.org_id, membership, flags);

  if (tookOver && hasStarted(status) && flags && isPaidTier(tier)) {
    await send(
      ctx,
      await recipient(flags, subscription.customer, ctx),
      membershipWelcome({
        orgName: flags.name,
        tier,
        postsPerYear: postsPerYearForTier(tier),
        dashboardUrl: dashboardUrl(),
      }),
    );
  }

  // This event turned cancel at period end on, and it is still on now.
  const justSetToEnd =
    snapshot.cancel_at_period_end === true &&
    previous?.cancel_at_period_end === false &&
    subscription.cancel_at_period_end === true &&
    subscription.status !== 'canceled';
  if (justSetToEnd && flags && membership.current_period_end) {
    await send(
      ctx,
      await recipient(flags, subscription.customer, ctx),
      membershipEnding({
        orgName: flags.name,
        endsOn: new Date(membership.current_period_end),
        portalUrl: dashboardUrl(),
      }),
    );
  }
  return { handled: true, action: 'subscription.updated', orgId: found.org_id, featured };
}

/** customer.subscription.deleted: status canceled; Featured goes unless founding or comped. */
export async function handleSubscriptionDeleted(
  subscription: Stripe.Subscription,
  ctx: HandlerContext,
): Promise<HandleResult> {
  const found = await findMembership(subscription, ctx);
  if (!found) {
    return { handled: false, reason: `No membership for subscription ${subscription.id}` };
  }
  const membership = await ctx.store.upsert({
    org_id: found.org_id,
    stripe_customer_id: idOf(subscription.customer) ?? found.stripe_customer_id,
    stripe_subscription_id: subscription.id,
    tier: found.tier,
    status: 'canceled',
    featured_addon: subscriptionHasFeatured(subscription, ctx.env),
    posts_per_year: found.posts_per_year,
    current_period_end: subscriptionPeriodEnd(subscription, ctx.env) ?? found.current_period_end,
  });
  const flags = await ctx.store.getOrganizationFlags(found.org_id);
  const featured = await applyFeatured(ctx, found.org_id, membership, flags);
  return { handled: true, action: 'subscription.deleted', orgId: found.org_id, featured };
}

/**
 * invoice.payment_failed: status past_due and the payment failed email (SPEC 8.2, 8.3). The 14 day
 * grace counts from status_changed_at, which the trigger sets on the first failure, so a retry
 * failure days later does not restart it.
 *
 * The invoice says a payment failed, not what the subscription is now. Past due is written, and
 * the member emailed, only while the subscription Stripe holds now is past due. One that has
 * since been paid (active or trialing), canceled at the end of dunning, or that never started
 * (incomplete) is left to its own subscription event, so a late or retried delivery cannot move
 * a canceled row back to past_due, restart its grace or lock the organization out of Checkout.
 * A declined Featured add-on (payment_behavior error_if_incomplete) leaves the subscription
 * active, so it changes nothing here either. Without a Stripe client a canceled row is never
 * moved.
 */
export async function handleInvoicePaymentFailed(
  invoice: Stripe.Invoice,
  ctx: HandlerContext,
): Promise<HandleResult> {
  const subscriptionId = idOf(invoice.parent?.subscription_details?.subscription ?? null);
  if (!subscriptionId) {
    return { handled: false, reason: `Invoice ${invoice.id} is not for a subscription` };
  }
  const found = await ctx.store.getBySubscriptionId(subscriptionId);
  if (!found) {
    return { handled: false, reason: `No membership for subscription ${subscriptionId}` };
  }
  const current = ctx.stripe ? await ctx.stripe.subscriptions.retrieve(subscriptionId) : null;
  const currentStatus = current ? mapSubscriptionStatus(current.status) : found.status;
  if (currentStatus !== 'past_due' && (current || found.status === 'canceled')) {
    return {
      handled: false,
      reason: `Subscription ${subscriptionId} is ${current?.status ?? found.status} now, so the failed payment on invoice ${invoice.id} changes nothing`,
    };
  }
  const tier = (current && subscriptionTier(current, ctx.env)) ?? found.tier;
  const membership = await ctx.store.upsert({
    org_id: found.org_id,
    stripe_customer_id: found.stripe_customer_id ?? idOf(invoice.customer),
    stripe_subscription_id: found.stripe_subscription_id,
    tier,
    status: 'past_due',
    featured_addon: current ? subscriptionHasFeatured(current, ctx.env) : found.featured_addon,
    posts_per_year: isPaidTier(tier) ? postsPerYearForTier(tier) : found.posts_per_year,
    current_period_end:
      (current && subscriptionPeriodEnd(current, ctx.env)) ?? found.current_period_end,
  });
  const flags = await ctx.store.getOrganizationFlags(found.org_id);
  const featured = await applyFeatured(ctx, found.org_id, membership, flags);
  if (flags) {
    await send(
      ctx,
      invoice.customer_email ?? flags.contact_email,
      paymentFailed({ orgName: flags.name, portalUrl: dashboardUrl() }),
    );
  }
  return { handled: true, action: 'invoice.payment_failed', orgId: found.org_id, featured };
}

async function dispatch(event: Stripe.Event, ctx: HandlerContext): Promise<HandleResult> {
  switch (event.type) {
    case 'checkout.session.completed':
      return handleCheckoutCompleted(event.data.object, ctx);
    case 'customer.subscription.created':
    case 'customer.subscription.updated':
      return handleSubscriptionUpdated(event.data.object, ctx, event.data.previous_attributes);
    case 'customer.subscription.deleted':
      return handleSubscriptionDeleted(event.data.object, ctx);
    case 'invoice.payment_failed':
      return handleInvoicePaymentFailed(event.data.object, ctx);
    default:
      return { handled: false, reason: `Event type ${event.type} is not handled` };
  }
}

/**
 * Dispatch one verified event. The event id is claimed through the store before any work and
 * marked done after it, so a redelivered event is acknowledged without a second write or a
 * second email. A delivery that meets a fresh claim from another delivery asks Stripe to retry
 * (retry: true) rather than declaring the event done. Types this webhook does not handle are
 * ignored without touching the store.
 */
export async function handleEvent(event: Stripe.Event, ctx: HandlerContext): Promise<HandleResult> {
  if (!(HANDLED_EVENT_TYPES as readonly string[]).includes(event.type)) {
    return { handled: false, reason: `Event type ${event.type} is not handled` };
  }
  const claim = await ctx.store.claimEvent(event.id);
  if (claim === 'done') {
    return { handled: false, reason: `Event ${event.id} was already handled` };
  }
  if (claim === 'in_progress') {
    return {
      handled: false,
      reason: `Event ${event.id} is being handled by another delivery`,
      retry: true,
    };
  }
  let result: HandleResult;
  try {
    result = await dispatch(event, ctx);
  } catch (error) {
    await ctx.store.releaseEvent(event.id).catch(() => undefined);
    throw error;
  }
  try {
    await ctx.store.completeEvent(event.id);
  } catch (error) {
    // The work is done, so the event is acknowledged. The claim stays as processing: a retry
    // inside STALE_EVENT_CLAIM_MS is told to come back, a later one would run the handler again,
    // and Stripe sends no retry after a 2xx, so the nightly prune removes the row in time.
    const reason = error instanceof Error ? error.message : 'write failed';
    ctx.log?.warn(`[stripe] Event ${event.id} was handled but not marked done: ${reason}`);
  }
  return result;
}

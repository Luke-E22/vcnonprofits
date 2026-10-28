// organizations.featured and posting rights, derived from a membership (SPEC 8.2). This is the
// TypeScript twin of membership_in_good_standing (supabase/migrations/20261027000300_rls.sql) and
// featured_membership_active plus reconcile_featured (20261027000400_functions.sql). The nightly
// cron runs the SQL, the webhook runs this right away, and the two must agree: change both.

import type { Membership } from '@/lib/supabase/types';

/** Days a past_due membership keeps posting and Featured placement (SPEC 8.2). */
export const GRACE_DAYS = 14;
export const GRACE_MS = GRACE_DAYS * 24 * 60 * 60 * 1000;

/** The membership columns the derivation reads. status_changed_at is kept by a trigger. */
export type MembershipStanding = Pick<
  Membership,
  'status' | 'featured_addon' | 'status_changed_at'
>;

/**
 * SQL: m.status_changed_at >= now() - interval '14 days'. Exactly fourteen days is still inside
 * the grace; a moment later is not.
 */
export function withinGrace(membership: MembershipStanding, now: Date = new Date()): boolean {
  const changed = Date.parse(membership.status_changed_at);
  if (Number.isNaN(changed)) return false;
  return now.getTime() - changed <= GRACE_MS;
}

/** When the grace ends for a past_due membership, else null. */
export function graceEndsAt(membership: MembershipStanding | null | undefined): Date | null {
  if (!membership || membership.status !== 'past_due') return null;
  const changed = Date.parse(membership.status_changed_at);
  if (Number.isNaN(changed)) return null;
  return new Date(changed + GRACE_MS);
}

/**
 * The membership still counts: active, trialing or comped, or past_due inside the grace. Canceled
 * never counts. A missing membership never counts.
 */
export function inGoodStanding(
  membership: MembershipStanding | null | undefined,
  now: Date = new Date(),
): boolean {
  if (!membership) return false;
  switch (membership.status) {
    case 'active':
    case 'trialing':
    case 'comped':
      return true;
    case 'past_due':
      return withinGrace(membership, now);
    default:
      return false;
  }
}

export type DeriveFeaturedInput = {
  membership: MembershipStanding | null | undefined;
  founding_partner: boolean;
  featured_comped: boolean;
  now?: Date;
};

/**
 * organizations.featured: founding partners and admin comps are always Featured; otherwise the
 * Featured add-on must be on a membership in good standing (SPEC 8.2). Verified status is never
 * part of this: non-payment never removes a claim.
 */
export function deriveFeatured({
  membership,
  founding_partner,
  featured_comped,
  now = new Date(),
}: DeriveFeaturedInput): boolean {
  if (founding_partner || featured_comped) return true;
  if (!membership || !membership.featured_addon) return false;
  return inGoodStanding(membership, now);
}

/**
 * Whether the organization may post to News right now: the same standing test the
 * news_items_member_insert policy applies in the database. The posts_per_year quota is separate
 * (news_quota_used).
 */
export function postingAllowed(
  membership: MembershipStanding | null | undefined,
  now: Date = new Date(),
): boolean {
  return inGoodStanding(membership, now);
}

/** The membership columns the one-subscription rule reads. */
export type MembershipSubscriptionState = Pick<Membership, 'status' | 'stripe_subscription_id'>;

/**
 * One Stripe subscription per organization (SPEC 4: memberships holds one stripe_subscription_id
 * per org). A new subscription may take the row over only when the row tracks no live one: it is
 * canceled, or it has no subscription id and is not an admin comp. Checkout refuses a purchase
 * while this is false, and the webhook ignores events about any other subscription that names
 * the organization, so the subscription that is billing is never overwritten.
 */
export function canStartNewSubscription(
  membership: MembershipSubscriptionState | null | undefined,
): boolean {
  if (!membership) return true;
  if (membership.status === 'canceled') return true;
  return membership.stripe_subscription_id === null && membership.status !== 'comped';
}

/** What featuredCapReached needs from a store. */
export type FeaturedCapStore = {
  /** settings featured.cap_per_cause, or null while it is unset (SPEC 14 item 2). */
  getFeaturedCapPerCause(): Promise<number | null>;
  /** Organizations with featured = true whose cause_areas include this cause key. */
  countFeaturedByCause(cause: string): Promise<number>;
};

/** A usable cap is a positive whole number; null or anything else means no cap. */
function usableCap(cap: number | null): cap is number {
  return cap !== null && Number.isInteger(cap) && cap >= 1;
}

/**
 * The optional per-cause cap on Featured organizations (SPEC 8.1). Null, or anything that is not
 * a positive whole number, means no cap, so nothing is capped until the number is decided.
 */
export async function featuredCapReached(cause: string, store: FeaturedCapStore): Promise<boolean> {
  const cap = await store.getFeaturedCapPerCause();
  if (!usableCap(cap)) return false;
  const count = await store.countFeaturedByCause(cause);
  return count >= cap;
}

/**
 * The cause areas among these whose cap is reached, in the order given, without repeats. An
 * organization is Featured under every cause area it lists (countFeaturedByCause counts it under
 * each), so a buyer needs room under each of its causes: the same reading on both sides. Empty
 * when there is no cap or every cause has room.
 */
export async function featuredCausesFull(
  causes: readonly string[],
  store: FeaturedCapStore,
): Promise<string[]> {
  const cap = await store.getFeaturedCapPerCause();
  if (!usableCap(cap)) return [];
  const full: string[] = [];
  for (const cause of new Set(causes)) {
    if ((await store.countFeaturedByCause(cause)) >= cap) full.push(cause);
  }
  return full;
}

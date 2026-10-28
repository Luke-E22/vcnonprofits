// What the Membership tab says about a memberships row (SPEC 5.11, 8.1, 8.2): the plan, the status
// in plain words, the renewal date, the grace notice, and which buttons and cards to show. Pure:
// the page reads the row and renders what this returns.

import { formatDateLong } from '@/lib/data/format';
import {
  canStartNewSubscription,
  deriveFeatured,
  graceEndsAt,
  inGoodStanding,
} from '@/lib/stripe/featured';
import { TIERS, isPaidTier } from '@/lib/stripe/tiers';
import type { Membership, Organization } from '@/lib/supabase/types';

/** The memberships columns the tab reads. */
export type MembershipRow = Pick<
  Membership,
  | 'tier'
  | 'status'
  | 'featured_addon'
  | 'posts_per_year'
  | 'current_period_end'
  | 'status_changed_at'
  | 'stripe_customer_id'
  | 'stripe_subscription_id'
>;

export const MEMBERSHIP_COLUMNS =
  'tier, status, featured_addon, posts_per_year, current_period_end, status_changed_at, stripe_customer_id, stripe_subscription_id';

/** The brief's payment_failed sentence, word for word. */
export const FEATURED_DECLINED_MESSAGE =
  'The card on file was declined or needs authentication. Nothing changed. Update it in Manage billing.';

export const FEATURED_NOT_ON_SALE_MESSAGE =
  'The Featured add-on is not on sale yet. Pricing to be confirmed.';

export const NO_BILLING_MESSAGE = 'This membership has no billing to manage.';

/**
 * The organization flags that make it Featured without the paid add-on: founding partner status
 * and an admin comp (SPEC 5.12, 8.2). deriveFeatured reads the same two.
 */
export type FeaturedGrant = Pick<Organization, 'featured_comped' | 'founding_partner'>;

export const NO_FEATURED_GRANT: FeaturedGrant = { featured_comped: false, founding_partner: false };

/** True when the organization holds Featured without buying the add-on. */
export function holdsFeaturedWithoutAddon(organization: FeaturedGrant): boolean {
  return organization.featured_comped || organization.founding_partner;
}

/** Why there is nothing to buy, for an organization that is Featured without the add-on. */
export function featuredGrantNote(organization: FeaturedGrant): string {
  return organization.founding_partner
    ? 'Featured placement comes with founding partner status, so there is nothing to add.'
    : 'Featured placement is complimentary for your organization, so there is nothing to add.';
}

export const FEATURED_ALREADY_GRANTED_MESSAGE =
  'Your organization already holds Featured placement at no charge. Nothing was charged.';

export type MembershipKind = 'none' | 'ended' | 'founding' | 'complimentary' | 'paid';

export interface GraceNotice {
  /** Inside the 14 day grace: posting and Featured continue. Outside: both are paused. */
  insideGrace: boolean;
  title: string;
  body: string;
}

export interface MembershipView {
  kind: MembershipKind;
  /** "Member monthly", "Founding partner", "Complimentary", or null without a membership. */
  planName: string | null;
  /** "12 posts a year" or "Unlimited posts". */
  postsLine: string | null;
  /** The status in plain words. */
  statusLabel: string | null;
  /** "October 24, 2027", or null when there is no period end to show. */
  renewalDate: string | null;
  grace: GraceNotice | null;
  /** The gold Featured tag: the add-on in good standing, founding partner status or an admin comp. */
  featuredOn: boolean;
  /** Why Featured needs no add-on (founding partner or comp), or null. */
  featuredNote: string | null;
  /** "Manage billing": only for a paid membership with a Stripe customer. */
  showManageBilling: boolean;
  /**
   * The Featured upsell: a paid membership that is active or trialing without the add-on, for an
   * organization that is not already Featured through founding partner status or a comp.
   */
  showFeaturedUpsell: boolean;
  /** The card pointing to /join: no membership, or one that has ended. */
  showJoin: boolean;
}

const STATUS_LABELS: Record<string, string> = {
  active: 'Active',
  trialing: 'Active, in a trial period',
  past_due: 'Payment past due',
  canceled: 'Ended',
  comped: 'Complimentary',
};

export function membershipStatusLabel(status: string): string {
  return STATUS_LABELS[status] ?? 'Unknown';
}

/**
 * The plan name for a row that is not comped: a paid tier's name, "Founding partner" for an
 * ended founding comp, "Membership" for anything else.
 */
function planNameFor(tier: string): string {
  if (tier === 'founding') return 'Founding partner';
  return isPaidTier(tier) ? TIERS[tier].name : 'Membership';
}

export function postsLine(postsPerYear: number | null): string {
  if (postsPerYear === null) return 'Unlimited posts';
  return `${postsPerYear} ${postsPerYear === 1 ? 'post' : 'posts'} a year`;
}

/** The grace sentence in SPEC 5.11 and this brief, word for word. */
export function graceNoticeTitle(endsOn: string): string {
  return `Your last payment failed. Posting and Featured placement continue until ${endsOn}.`;
}

/** featuredGranted: Featured comes from founding status or a comp, so the grace does not touch it. */
function graceNotice(row: MembershipRow, now: Date, featuredGranted: boolean): GraceNotice | null {
  const ends = graceEndsAt(row);
  if (!ends) return null;
  const endsOn = formatDateLong(ends);
  if (inGoodStanding(row, now)) {
    return {
      insideGrace: true,
      title: graceNoticeTitle(endsOn),
      body: 'Update your card in Manage billing. Your profile stays verified either way.',
    };
  }
  if (featuredGranted) {
    return {
      insideGrace: false,
      title: 'Your last payment failed. Posting is paused.',
      body: `The 14 day grace period ended on ${endsOn}. Update your card in Manage billing and posting starts again. Your profile stays verified.`,
    };
  }
  return {
    insideGrace: false,
    title: 'Your last payment failed. Posting and Featured placement are paused.',
    body: `The 14 day grace period ended on ${endsOn}. Update your card in Manage billing and both start again. Your profile stays verified.`,
  };
}

/**
 * Everything the Membership tab shows for a row, or for no row at all. The organization's
 * founding partner and comp flags count toward Featured exactly as deriveFeatured counts them, so
 * an organization that is already Featured is never offered the add-on.
 */
export function describeMembership(
  row: MembershipRow | null | undefined,
  now: Date = new Date(),
  organization: FeaturedGrant = NO_FEATURED_GRANT,
): MembershipView {
  const granted = holdsFeaturedWithoutAddon(organization);
  const empty: MembershipView = {
    kind: 'none',
    planName: null,
    postsLine: null,
    statusLabel: null,
    renewalDate: null,
    grace: null,
    featuredOn: granted,
    featuredNote: granted ? featuredGrantNote(organization) : null,
    showManageBilling: false,
    showFeaturedUpsell: false,
    showJoin: true,
  };
  if (!row) return empty;

  // A founding or complimentary membership holds only while its status is comped. An admin who
  // ends the comp leaves status canceled with tier founding and featured_addon still set; that row
  // has ended like any other, and Featured then comes from the organization's own flags alone, as
  // deriveFeatured and reconcile_featured read it.
  const founding = row.tier === 'founding';
  const comped = row.status === 'comped';
  if (comped) {
    return {
      ...empty,
      kind: founding ? 'founding' : 'complimentary',
      planName: founding ? 'Founding partner' : 'Complimentary',
      postsLine: postsLine(row.posts_per_year),
      statusLabel: founding ? 'Founding partner' : 'Complimentary',
      featuredOn: founding || granted || row.featured_addon,
      // A founding membership already says why Featured is included.
      featuredNote: !founding && granted ? featuredGrantNote(organization) : null,
      showJoin: false,
    };
  }

  const ended = row.status === 'canceled';
  const planName = planNameFor(row.tier);
  const renewalDate = formatDateLong(row.current_period_end) || null;
  if (ended) {
    return {
      ...empty,
      kind: 'ended',
      planName,
      postsLine: postsLine(row.posts_per_year),
      statusLabel: membershipStatusLabel(row.status),
      renewalDate: null,
      featuredOn: deriveFeatured({
        membership: row,
        founding_partner: organization.founding_partner,
        featured_comped: organization.featured_comped,
        now,
      }),
      showManageBilling: Boolean(row.stripe_customer_id),
      showJoin: canStartNewSubscription(row),
    };
  }

  const liveForFeatured = row.status === 'active' || row.status === 'trialing';
  return {
    kind: 'paid',
    planName,
    postsLine: postsLine(row.posts_per_year),
    statusLabel: membershipStatusLabel(row.status),
    renewalDate,
    grace: graceNotice(row, now, granted),
    featuredOn: deriveFeatured({
      membership: row,
      founding_partner: organization.founding_partner,
      featured_comped: organization.featured_comped,
      now,
    }),
    featuredNote: granted ? featuredGrantNote(organization) : null,
    showManageBilling: Boolean(row.stripe_customer_id),
    showFeaturedUpsell: liveForFeatured && !row.featured_addon && !granted,
    showJoin: false,
  };
}

// What /join/success shows (SPEC 5.7, 8.2). Stripe sends the person back with ?session_id=; the
// Checkout Session names the organization (client_reference_id) and who started it
// (metadata.user_id). The memberships row is written by the webhook, which can land a moment after
// the redirect, so the page says so instead of guessing.

import 'server-only';

import type Stripe from 'stripe';

import { getUser } from '@/lib/auth/session';
import { data } from '@/lib/data';
import { isUuid } from '@/lib/data/shared';
import { getStripe } from '@/lib/stripe/client';
import { isPaidTier, TIERS } from '@/lib/stripe/tiers';
import { createAdminClient } from '@/lib/supabase/admin';

/**
 * Who holds the claim on the organization's profile (SPEC 5.7, 5.10):
 * - yours: this person claimed it, so the dashboard is theirs;
 * - unclaimed: nobody has, so the page says the claim is pending and links to the claim page;
 * - claimed_by_other: someone else holds it, so the page sends no one into a second claim, which
 *   SPEC 5.10 routes to admin as a dispute.
 */
export type ClaimState = 'yours' | 'unclaimed' | 'claimed_by_other';

export function claimStateFor(claimedBy: string | null | undefined, userId: string): ClaimState {
  if (!claimedBy) return 'unclaimed';
  return claimedBy === userId ? 'yours' : 'claimed_by_other';
}

export type SuccessView =
  /** No Stripe, no session, or a session this person did not start: a plain confirmation. */
  | { kind: 'plain' }
  /** The Checkout Session exists but did not complete, so nothing was charged. */
  | { kind: 'incomplete' }
  | {
      kind: 'welcome';
      organization: { name: string; slug: string } | null;
      planName: string | null;
      /** Null when the organization is no longer an active profile. */
      claim: ClaimState | null;
      /** The webhook has written the memberships row for this subscription. */
      membershipArrived: boolean;
    };

/** The one Stripe call this module makes, so tests inject a fake. */
export type SessionReader = {
  checkout: { sessions: { retrieve(id: string): Promise<Stripe.Checkout.Session> } };
};

export type SuccessDeps = {
  /** Defaults to getStripe(); null behaves as unconfigured. */
  stripe?: SessionReader | null;
};

/** Checkout Session ids look like cs_test_a1B2... or cs_live_a1B2...; anything else is not read. */
const SESSION_ID = /^cs_[A-Za-z0-9_]{8,250}$/;

export function isCheckoutSessionId(value: unknown): value is string {
  return typeof value === 'string' && SESSION_ID.test(value);
}

function subscriptionIdOf(session: Stripe.Checkout.Session): string | null {
  const { subscription } = session;
  if (!subscription) return null;
  return typeof subscription === 'string' ? subscription : subscription.id;
}

/**
 * True once the memberships row for this organization tracks this subscription. Read with the
 * service role: the person may not be a member of the organization yet (a pending claim), and
 * memberships is readable only by the organization's own member.
 */
async function membershipRecorded(orgId: string, subscriptionId: string | null): Promise<boolean> {
  const admin = createAdminClient();
  if (!admin) return false;
  const { data: row, error } = await admin
    .from('memberships')
    .select('status, stripe_subscription_id')
    .eq('org_id', orgId)
    .maybeSingle();
  if (error || !row) return false;
  if (row.status === 'canceled') return false;
  return subscriptionId === null || row.stripe_subscription_id === subscriptionId;
}

export async function loadSuccessView(
  sessionId: string | null | undefined,
  deps: SuccessDeps = {},
): Promise<SuccessView> {
  if (!isCheckoutSessionId(sessionId)) return { kind: 'plain' };
  const stripe = deps.stripe === undefined ? getStripe() : deps.stripe;
  if (!stripe) return { kind: 'plain' };

  let session: Stripe.Checkout.Session;
  try {
    session = await stripe.checkout.sessions.retrieve(sessionId);
  } catch (error) {
    console.warn(
      '[join] Could not read the Checkout Session:',
      error instanceof Error ? error.message : error,
    );
    return { kind: 'plain' };
  }
  if (session.status !== 'complete') return { kind: 'incomplete' };

  // Only the person who started the checkout sees which organization it was for. A session
  // without metadata.user_id (one createMembershipCheckout did not make) names no one.
  const user = await getUser();
  const startedBy = session.metadata?.user_id ?? null;
  if (!user || startedBy === null || startedBy !== user.id) return { kind: 'plain' };

  const orgId = session.client_reference_id;
  if (!isUuid(orgId)) return { kind: 'plain' };

  const tier = session.metadata?.tier;
  const planName = isPaidTier(tier) ? TIERS[tier].name : null;

  const [match] = await data.getOrganizationsByIds([orgId]);
  const organization = match ? await data.getOrganizationBySlug(match.slug) : null;
  let membershipArrived = false;
  try {
    membershipArrived = await membershipRecorded(orgId, subscriptionIdOf(session));
  } catch (error) {
    console.warn(
      '[join] Could not read the membership:',
      error instanceof Error ? error.message : error,
    );
  }

  return {
    kind: 'welcome',
    organization: organization ? { name: organization.name, slug: organization.slug } : null,
    planName,
    claim: organization ? claimStateFor(organization.claimed_by, user.id) : null,
    membershipArrived,
  };
}

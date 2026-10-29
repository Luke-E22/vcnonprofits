// Comped memberships in the admin (SPEC 4 memberships, 5.12, 8.1). A founding partner is
// "comped, admin-set: everything, unlimited posts, Featured", and an admin may comp any tier. The
// row is what lets an organization post News: the news_items insert policy and the quota trigger
// both require a membership in good standing. Stripe-billed rows belong to the webhook and are
// never changed here; memberships_admin_all exists for exactly these comped rows.

import 'server-only';

import { postsPerYearForTier } from '@/lib/stripe/tiers';
import type { AdminSupabaseClient } from '@/lib/supabase/admin';
import { MEMBERSHIP_TIERS, type Membership, type MembershipTier } from '@/lib/supabase/types';

/** The columns the admin reads to decide what it may change. */
export type AdminMembership = Pick<
  Membership,
  'id' | 'tier' | 'status' | 'stripe_subscription_id' | 'featured_addon' | 'current_period_end'
>;

const MEMBERSHIP_COLUMNS =
  'id, tier, status, stripe_subscription_id, featured_addon, current_period_end' as const;

/** A membership change that cannot go ahead. Nothing was written. */
export class MembershipRefusedError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'MembershipRefusedError';
  }
}

export function isMembershipTier(value: string): value is MembershipTier {
  return (MEMBERSHIP_TIERS as readonly string[]).includes(value);
}

/**
 * Stripe bills this row: it tracks a subscription that is not canceled. The webhook owns it, so
 * the admin shows it and leaves it alone.
 */
export function isStripeManaged(
  membership: Pick<Membership, 'status' | 'stripe_subscription_id'> | null,
): boolean {
  if (!membership) return false;
  return (
    membership.stripe_subscription_id !== null &&
    membership.status !== 'canceled' &&
    membership.status !== 'comped'
  );
}

/**
 * The comped row for a tier. The founding tier carries the Featured add-on, as seed.sql gives the
 * three founding partners (New West Symphony, Startup Ventura and Serra Cross Conservancy); other
 * comped tiers are Featured only through the organization's Featured comp flag. posts_per_year
 * follows the tier and is null (unlimited) for founding.
 */
export function compedMembershipValues(tier: MembershipTier) {
  return {
    tier,
    status: 'comped' as const,
    featured_addon: tier === 'founding',
    posts_per_year: postsPerYearForTier(tier),
    stripe_subscription_id: null,
    current_period_end: null,
  };
}

export async function readMembership(
  admin: AdminSupabaseClient,
  orgId: string,
): Promise<AdminMembership | null> {
  const { data, error } = await admin
    .from('memberships')
    .select(MEMBERSHIP_COLUMNS)
    .eq('org_id', orgId)
    .maybeSingle();
  if (error) throw new Error(`Could not read the membership: ${error.message}`);
  return (data as AdminMembership | null) ?? null;
}

/**
 * Create or change the organization's comped membership. A Stripe-billed membership is refused;
 * a canceled one, or one with no subscription, becomes the comped row.
 */
export async function saveCompedMembership(
  admin: AdminSupabaseClient,
  orgId: string,
  tier: MembershipTier,
): Promise<'created' | 'updated'> {
  const current = await readMembership(admin, orgId);
  if (isStripeManaged(current)) {
    throw new MembershipRefusedError(
      'Stripe bills this membership. Change it in the Stripe Dashboard or from the billing portal, not here.',
    );
  }
  const values = compedMembershipValues(tier);
  if (!current) {
    const { error } = await admin.from('memberships').insert({ org_id: orgId, ...values });
    if (error) throw new Error(`The membership was not created: ${error.message}`);
    return 'created';
  }
  const { error } = await admin.from('memberships').update(values).eq('id', current.id);
  if (error) throw new Error(`The membership was not changed: ${error.message}`);
  return 'updated';
}

/** End a comped membership: it becomes canceled, so posting stops and Stripe may take over. */
export async function endCompedMembership(
  admin: AdminSupabaseClient,
  orgId: string,
): Promise<void> {
  const current = await readMembership(admin, orgId);
  if (!current || current.status !== 'comped') {
    throw new MembershipRefusedError('This organization has no comped membership to end.');
  }
  const { error } = await admin
    .from('memberships')
    .update({ status: 'canceled' })
    .eq('id', current.id)
    .eq('status', 'comped');
  if (error) throw new Error(`The membership was not ended: ${error.message}`);
}

/**
 * When an organization becomes a founding partner and has no membership, give it the comped
 * founding membership seed.sql gives the first two, so it can post News at once. Returns what was
 * done, for the admin's message.
 */
export async function ensureFoundingMembership(
  admin: AdminSupabaseClient,
  orgId: string,
): Promise<{ created: boolean; existing: AdminMembership | null }> {
  const existing = await readMembership(admin, orgId);
  if (existing) return { created: false, existing };
  const { error } = await admin
    .from('memberships')
    .insert({ org_id: orgId, ...compedMembershipValues('founding') });
  if (error) throw new Error(`The founding membership was not created: ${error.message}`);
  return { created: true, existing: null };
}

// Display words for membership rows in the admin (SPEC 4 memberships, 8.1). Plain data, safe to
// import from client components. The list and the edit page read the same words, so a tier never
// shows as its raw database value.

import { formatDateLong } from '@/lib/data/format';

export const MEMBERSHIP_TIER_LABELS: Record<string, string> = {
  quarterly: 'Quarterly',
  monthly: 'Monthly',
  weekly: 'Weekly',
  founding: 'Founding',
};

/** Lower case: the status always follows the tier after a comma. */
export const MEMBERSHIP_STATUS_LABELS: Record<string, string> = {
  active: 'active',
  trialing: 'trialing',
  past_due: 'past due',
  canceled: 'canceled',
  comped: 'comped',
};

export function membershipTierLabel(tier: string): string {
  return MEMBERSHIP_TIER_LABELS[tier] ?? tier;
}

export function membershipStatusLabel(status: string): string {
  return MEMBERSHIP_STATUS_LABELS[status] ?? status.replace(/_/g, ' ');
}

/** "Quarterly, past due" or "Founding, comped", with the renewal date when one is given. */
export function membershipText(
  membership: { tier: string; status: string | null; current_period_end?: string | null } | null,
): string {
  if (!membership) return 'None';
  const tier = membershipTierLabel(membership.tier);
  const status = membership.status ? `, ${membershipStatusLabel(membership.status)}` : '';
  const renews = membership.current_period_end
    ? `, renews ${formatDateLong(membership.current_period_end)}`
    : '';
  return `${tier}${status}${renews}`;
}

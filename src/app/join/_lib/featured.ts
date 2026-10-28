// The per-cause Featured cap for the join pages (SPEC 8.1, SPEC 14 item 2). The cap is read
// through the public settings, so preview mode reads the fixture's null and nothing is capped.
// Counting Featured organizations needs the service role (memberships and the featured flag are
// written by Stripe), so without it the count is skipped and no cause is reported full.

import 'server-only';

import { CAUSE_AREAS, causeLabel } from '@/data/cause-areas';
import type { WaitlistCause } from '@/components/join/types';
import { data } from '@/lib/data';
import { featuredCausesFull } from '@/lib/stripe/featured';
import { createSupabaseMembershipStore } from '@/lib/stripe/store';
import { createAdminClient } from '@/lib/supabase/admin';

export const FEATURED_CAP_SETTING = 'featured.cap_per_cause';

/** A usable cap is a positive whole number, as featuredCausesFull reads it; anything else is none. */
export function capFromSetting(value: unknown): number | null {
  return typeof value === 'number' && Number.isInteger(value) && value >= 1 ? value : null;
}

export async function readFeaturedCap(): Promise<number | null> {
  const settings = await data.getPublicSettings([FEATURED_CAP_SETTING]);
  return capFromSetting(settings[FEATURED_CAP_SETTING]);
}

/** The cause keys among these whose cap is reached. Empty without a cap or a service role. */
export async function fullCausesFor(
  causes: readonly string[],
  cap: number | null,
): Promise<string[]> {
  if (cap === null || causes.length === 0) return [];
  const admin = createAdminClient();
  if (!admin) return [];
  const store = createSupabaseMembershipStore(admin);
  return featuredCausesFull(causes, {
    getFeaturedCapPerCause: async () => cap,
    countFeaturedByCause: (cause) => store.countFeaturedByCause(cause),
  });
}

/** Cause keys as the waitlist form shows them; no keys means all ten cause areas. */
export function waitlistCauses(keys: readonly string[]): WaitlistCause[] {
  if (keys.length === 0) return CAUSE_AREAS.map(({ key, label }) => ({ key, label }));
  return [...new Set(keys)].map((key) => ({ key, label: causeLabel(key) }));
}

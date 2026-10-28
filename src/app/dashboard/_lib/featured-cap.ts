// The per-cause Featured cap (SPEC 8.1) read through the member's own request client, so the
// Membership tab can decide between the Featured upsell and the waitlist without the service role.
// settings_get returns featured.* keys to signed-in callers and organizations is public read.

import 'server-only';

import type { FeaturedCapStore } from '@/lib/stripe/featured';
import type { ServerSupabaseClient } from '@/lib/supabase/server';

export const FEATURED_CAP_KEY = 'featured.cap_per_cause';

export function requestFeaturedCapStore(supabase: ServerSupabaseClient): FeaturedCapStore {
  return {
    async getFeaturedCapPerCause() {
      const { data, error } = await supabase.rpc('settings_get', { keys: [FEATURED_CAP_KEY] });
      if (error) throw new Error(`Could not read the Featured cap: ${error.message}`);
      const value = data?.find((row) => row.key === FEATURED_CAP_KEY)?.value;
      return typeof value === 'number' ? value : null;
    },
    async countFeaturedByCause(cause) {
      const { count, error } = await supabase
        .from('organizations')
        .select('id', { count: 'exact', head: true })
        .eq('featured', true)
        .contains('cause_areas', [cause]);
      if (error) throw new Error(`Could not count Featured organizations: ${error.message}`);
      return count ?? 0;
    },
  };
}

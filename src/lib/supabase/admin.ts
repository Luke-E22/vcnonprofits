// The service role client. It bypasses row level security, so it must never be imported by a
// client component, a shared hook or anything that ends up in the browser bundle. The
// 'server-only' import makes Next.js fail the build if that happens. Use it for the Stripe
// webhook, the cron routes, the Donor Match API (match_candidates and quiz_results) and the
// results page lookup by id. Everything else goes through server.ts with the person's session.
//
// Scripts under scripts/ cannot import this file (server-only throws outside Next.js); they build
// their own client with createClient from @supabase/supabase-js and the same two variables.

import 'server-only';

import { createClient as createSupabaseClient, type SupabaseClient } from '@supabase/supabase-js';

import type { Database } from './database.types';

export type AdminSupabaseClient = SupabaseClient<Database>;

/** True when the URL and the service role key are both set. */
export function isServiceRoleConfigured(): boolean {
  return Boolean(process.env.NEXT_PUBLIC_SUPABASE_URL && process.env.SUPABASE_SERVICE_ROLE_KEY);
}

/**
 * A service role client, or null when the key is not set. No session is persisted and no token
 * is refreshed: the key is the credential.
 */
export function createAdminClient(): AdminSupabaseClient | null {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !serviceRoleKey) return null;

  return createSupabaseClient<Database>(url, serviceRoleKey, {
    auth: {
      autoRefreshToken: false,
      persistSession: false,
      detectSessionInUrl: false,
    },
  });
}

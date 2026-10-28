// The Supabase client for server components, server actions and route handlers. It carries the
// signed-in person's session from the request cookies, so row level security applies to every
// query. Create a new client per request; never cache one.

import 'server-only';

import { cookies } from 'next/headers';
import { createServerClient } from '@supabase/ssr';
import type { SupabaseClient } from '@supabase/supabase-js';

import type { Database } from './database.types';
import { getSupabaseEnv, isSupabaseConfigured } from './env';

export type ServerSupabaseClient = SupabaseClient<Database>;

/**
 * A request-scoped client, or null when Supabase is not configured so pages can render their
 * database-free state instead of crashing.
 */
export async function createClient(): Promise<ServerSupabaseClient | null> {
  if (!isSupabaseConfigured()) return null;
  const { url, anonKey } = getSupabaseEnv();
  const cookieStore = await cookies();

  return createServerClient<Database>(url, anonKey, {
    cookies: {
      getAll() {
        return cookieStore.getAll();
      },
      setAll(cookiesToSet) {
        try {
          cookiesToSet.forEach(({ name, value, options }) => {
            cookieStore.set(name, value, options);
          });
        } catch {
          // Called from a server component, where cookies are read-only. The proxy in
          // src/proxy.ts refreshes the session cookie on the next request instead.
        }
      },
    },
  });
}

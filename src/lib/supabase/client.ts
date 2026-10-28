// The Supabase client for client components (the search field, the quiz, forms, the theme
// toggle). It reads the session from the browser cookies that the proxy keeps fresh.

import { createBrowserClient } from '@supabase/ssr';
import type { SupabaseClient } from '@supabase/supabase-js';

import type { Database } from './database.types';
import { getSupabaseEnv, isSupabaseConfigured } from './env';

export type BrowserSupabaseClient = SupabaseClient<Database>;

/**
 * A browser client, or null when Supabase is not configured. @supabase/ssr keeps one instance
 * per page, so calling this from several components is fine.
 */
export function createClient(): BrowserSupabaseClient | null {
  if (!isSupabaseConfigured()) return null;
  const { url, anonKey } = getSupabaseEnv();
  return createBrowserClient<Database>(url, anonKey);
}

'use server';

// The session behind the header's account link (src/components/site/AccountLink.tsx).
//
// It lives in a 'use server' module on purpose. src/app/error.tsx is a client component that
// imports the site barrel, which reaches Header and AccountLink, so anything AccountLink imports
// is compiled for the browser too, and the Supabase server client (server-only, next/headers)
// cannot be. A client bundle receives only a reference to this function, never its imports. Called
// from the server component it is a plain function call. It returns the caller's own session
// only, so being callable as an action exposes nothing.

import { isSupabaseConfigured } from '@/lib/supabase/env';
import { createClient } from '@/lib/supabase/server';

export interface AccountSession {
  signedIn: boolean;
  /** profiles.role, or null when signed out or the profile could not be read. */
  role: string | null;
  /** profiles.org_id: the organization this person manages, or null. */
  orgId: string | null;
}

/**
 * Who is signed in, for display. getClaims checks the session token from the cookie without a
 * round trip to Auth on every page; pages behind the link check the user again with the require
 * helpers in src/lib/auth/session.ts. Null when Supabase is not configured.
 */
export async function readAccountSession(): Promise<AccountSession | null> {
  if (!isSupabaseConfigured()) return null;
  const supabase = await createClient();
  if (!supabase) return null;

  let userId: string | null = null;
  try {
    const { data } = await supabase.auth.getClaims();
    userId = typeof data?.claims?.sub === 'string' ? data.claims.sub : null;
  } catch {
    userId = null;
  }
  if (!userId) return { signedIn: false, role: null, orgId: null };

  const { data: profile } = await supabase
    .from('profiles')
    .select('role, org_id')
    .eq('id', userId)
    .maybeSingle();
  return { signedIn: true, role: profile?.role ?? null, orgId: profile?.org_id ?? null };
}

// Where a person goes once a sign-in link has worked, or when a signed-in person opens /login:
// the page that asked for them, else a place that fits their role (homeAfterSignIn).

import 'server-only';

import type { ServerSupabaseClient } from '@/lib/supabase/server';

import { homeAfterSignIn, type SignInProfile } from './next-path';

/** The signed-in person's role and organization, or null when signed out or unreadable. */
export async function readSignInProfile(
  supabase: ServerSupabaseClient,
): Promise<SignInProfile | null> {
  try {
    const { data, error } = await supabase.auth.getUser();
    if (error || !data.user) return null;
    const { data: profile } = await supabase
      .from('profiles')
      .select('role, org_id')
      .eq('id', data.user.id)
      .maybeSingle();
    return profile ? { role: profile.role, org_id: profile.org_id } : { role: null, org_id: null };
  } catch {
    return null;
  }
}

/** next when a page asked for the person, else where their role belongs. */
export async function destinationAfterSignIn(
  supabase: ServerSupabaseClient,
  next: string | null,
): Promise<string> {
  if (next) return next;
  return homeAfterSignIn(await readSignInProfile(supabase));
}

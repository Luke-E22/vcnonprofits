// Who is signed in, for server components, server actions and route handlers.
//
// getUser() and getProfile() answer quietly: null when signed out or when Supabase is not
// configured. The require helpers redirect instead: to /login?next=... when signed out and to /
// when the role is too low, and they also return null quietly when Supabase is not configured so
// a database-free build still renders.
//
// Both are wrapped in React cache(), so one request verifies the session with the Auth server
// once and reads the profile once, however many layouts, pages and helpers ask. getProfile reads
// the user through getUser, so the two share that one verification. Outside a server request
// (a test, a script) cache() calls straight through.

import 'server-only';

import { redirect } from 'next/navigation';
import { cache } from 'react';
import type { User } from '@supabase/supabase-js';

import { isSupabaseConfigured } from '@/lib/supabase/env';
import { createClient } from '@/lib/supabase/server';
import type { Profile } from '@/lib/supabase/types';

/** The signed-in user, verified against the Auth server once per request, or null. */
export const getUser = cache(async (): Promise<User | null> => {
  const supabase = await createClient();
  if (!supabase) return null;
  const { data, error } = await supabase.auth.getUser();
  if (error || !data.user) return null;
  return data.user;
});

/** The signed-in person's profiles row, read once per request, or null. */
export const getProfile = cache(async (): Promise<Profile | null> => {
  const user = await getUser();
  if (!user) return null;
  const supabase = await createClient();
  if (!supabase) return null;
  const { data: profile } = await supabase
    .from('profiles')
    .select('*')
    .eq('id', user.id)
    .maybeSingle();
  return profile ?? null;
});

/**
 * Only same-site paths may be used as the post-login destination, so a crafted link cannot send
 * someone off the site after they sign in.
 */
export function safeNextPath(nextPath: string | null | undefined): string {
  if (!nextPath) return '/';
  if (!nextPath.startsWith('/') || nextPath.startsWith('//') || nextPath.startsWith('/\\')) {
    return '/';
  }
  return nextPath;
}

export function loginPath(nextPath: string): string {
  return `/login?next=${encodeURIComponent(safeNextPath(nextPath))}`;
}

/** Redirects to /login when signed out. Returns null only when Supabase is not configured. */
export async function requireUser(nextPath: string): Promise<User | null> {
  if (!isSupabaseConfigured()) return null;
  const user = await getUser();
  if (!user) redirect(loginPath(nextPath));
  return user;
}

/**
 * Redirects to /login when signed out and to / when the person is not a member or an admin with
 * an organization to manage. Returns null only when Supabase is not configured.
 */
export async function requireMember(nextPath: string): Promise<Profile | null> {
  if (!isSupabaseConfigured()) return null;
  const profile = await getProfile();
  if (!profile) redirect(loginPath(nextPath));
  const allowed = profile.role === 'admin' || (profile.role === 'member' && profile.org_id);
  if (!allowed) redirect('/');
  return profile;
}

/** Redirects to /login when signed out and to / unless the role is admin. */
export async function requireAdmin(nextPath: string): Promise<Profile | null> {
  if (!isSupabaseConfigured()) return null;
  const profile = await getProfile();
  if (!profile) redirect(loginPath(nextPath));
  if (profile.role !== 'admin') redirect('/');
  return profile;
}

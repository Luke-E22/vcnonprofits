// Reads who is looking at a claim page: the verified auth user, their profile, their own claims
// on one organization and, for the organization they manage, whether it holds a membership,
// through the request client so row level security applies (profiles and org_claims are own-row
// reads, memberships an own-organization read).

import 'server-only';

import type { User } from '@supabase/supabase-js';

import { isSupabaseConfigured } from '@/lib/supabase/env';
import { createClient, type ServerSupabaseClient } from '@/lib/supabase/server';
import {
  CLAIM_METHODS,
  CLAIM_STATUSES,
  PROFILE_ROLES,
  type ClaimMethod,
  type ClaimStatus,
  type ProfileRole,
} from '@/lib/supabase/types';

import type { ClaimViewer, ViewerClaim } from './state';

function isOneOf<T extends string>(list: readonly T[], value: unknown): value is T {
  return typeof value === 'string' && (list as readonly string[]).includes(value);
}

/** The signed-in user from the Auth server, or null. */
export async function verifiedUser(supabase: ServerSupabaseClient): Promise<User | null> {
  const { data, error } = await supabase.auth.getUser();
  if (error || !data.user) return null;
  return data.user;
}

/** The viewer for an organization on an existing request client. */
export async function readClaimViewer(
  supabase: ServerSupabaseClient,
  orgId: string,
): Promise<ClaimViewer> {
  const user = await verifiedUser(supabase);
  if (!user) return { kind: 'signed_out' };

  const [profileResult, claimsResult] = await Promise.all([
    supabase.from('profiles').select('full_name, role, org_id').eq('id', user.id).maybeSingle(),
    supabase
      .from('org_claims')
      .select('id, status, method, note, created_at')
      .eq('org_id', orgId)
      .eq('user_id', user.id)
      .order('created_at', { ascending: false }),
  ]);

  const profile = profileResult.data;
  const manages = Boolean(profile?.org_id) && profile?.org_id === orgId;
  const membership = manages ? await hasMembership(supabase, orgId) : false;
  const claims: ViewerClaim[] = (claimsResult.data ?? []).flatMap((row) =>
    isOneOf<ClaimStatus>(CLAIM_STATUSES, row.status) &&
    isOneOf<ClaimMethod>(CLAIM_METHODS, row.method)
      ? [
          {
            id: row.id,
            status: row.status,
            method: row.method,
            note: row.note,
            created_at: row.created_at,
          },
        ]
      : [],
  );

  return {
    kind: 'signed_in',
    userId: user.id,
    email: user.email ?? null,
    emailConfirmed: Boolean(user.email_confirmed_at),
    fullName: profile?.full_name ?? null,
    role: isOneOf<ProfileRole>(PROFILE_ROLES, profile?.role) ? profile.role : null,
    orgId: profile?.org_id ?? null,
    membership,
    claims,
  };
}

/** True when the organization holds a membership that is not canceled (SPEC 4, 8.2). */
async function hasMembership(supabase: ServerSupabaseClient, orgId: string): Promise<boolean> {
  const { data, error } = await supabase
    .from('memberships')
    .select('status')
    .eq('org_id', orgId)
    .maybeSingle();
  if (error || !data) return false;
  return data.status !== 'canceled';
}

/** The viewer for an organization, or not_configured when Supabase is not set up (preview). */
export async function loadClaimViewer(orgId: string): Promise<ClaimViewer> {
  if (!isSupabaseConfigured()) return { kind: 'not_configured' };
  const supabase = await createClient();
  if (!supabase) return { kind: 'not_configured' };
  return readClaimViewer(supabase, orgId);
}

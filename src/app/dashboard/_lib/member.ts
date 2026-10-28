// Who the dashboard is acting for. Pages call loadMemberPage, which redirects a signed-out visitor
// to /login?next=... with the same rules as requireMember. Actions call resolveActionMember, which
// re-reads the member's org_id from their own profile on every call: no action ever takes an
// organization id from a form. Both use the request client, so row level security applies to every
// read and write.

import 'server-only';

import { redirect } from 'next/navigation';
import { cache } from 'react';

import { getProfile, loginPath } from '@/lib/auth/session';
import { isSupabaseConfigured } from '@/lib/supabase/env';
import { createClient, type ServerSupabaseClient } from '@/lib/supabase/server';
import type { Organization, Profile } from '@/lib/supabase/types';

export const NOT_CONFIGURED_MESSAGE =
  'The dashboard needs a Supabase project. This preview has none.';
export const SIGNED_OUT_MESSAGE = 'Your session has ended. Sign in again, then try once more.';
export const NO_ORGANIZATION_MESSAGE =
  'Your profile is not attached to an organization, so there is nothing to change here.';

/** The organizations columns the dashboard reads. All of them are the member's own row. */
export const DASHBOARD_ORGANIZATION_COLUMNS =
  'id, slug, name, mission, description, website, phone, donate_url, logo_path, cause_areas, cities_served, countywide, match_vector, verified, featured, featured_comped, founding_partner, irs_status, revenue_amount, updated_at';

export type DashboardOrganization = Pick<
  Organization,
  | 'id'
  | 'slug'
  | 'name'
  | 'mission'
  | 'description'
  | 'website'
  | 'phone'
  | 'donate_url'
  | 'logo_path'
  | 'cause_areas'
  | 'cities_served'
  | 'countywide'
  | 'match_vector'
  | 'verified'
  | 'featured'
  | 'featured_comped'
  | 'founding_partner'
  | 'irs_status'
  | 'revenue_amount'
  | 'updated_at'
>;

export interface ActionMember {
  supabase: ServerSupabaseClient;
  userId: string;
  /** From profiles.org_id, read on this call. */
  orgId: string;
  email: string | null;
}

export type ActionMemberResult =
  { ok: true; member: ActionMember } | { ok: false; message: string };

/**
 * The signed-in member behind a server action: a request client, their user id, and the org_id on
 * their profile, read fresh. A donor, a member without an organization, a signed-out visitor and
 * a site without Supabase all get a sentence instead.
 */
export async function resolveActionMember(): Promise<ActionMemberResult> {
  const supabase = await createClient();
  if (!supabase) return { ok: false, message: NOT_CONFIGURED_MESSAGE };
  const { data: userData, error: userError } = await supabase.auth.getUser();
  if (userError || !userData.user) return { ok: false, message: SIGNED_OUT_MESSAGE };
  const { data: profile, error } = await supabase
    .from('profiles')
    .select('id, role, org_id, email')
    .eq('id', userData.user.id)
    .maybeSingle();
  if (error || !profile) return { ok: false, message: SIGNED_OUT_MESSAGE };
  const allowed = profile.role === 'member' || profile.role === 'admin';
  if (!allowed || !profile.org_id) return { ok: false, message: NO_ORGANIZATION_MESSAGE };
  return {
    ok: true,
    member: {
      supabase,
      userId: userData.user.id,
      orgId: profile.org_id,
      email: profile.email ?? userData.user.email ?? null,
    },
  };
}

/**
 * The member's organization row, once per request: the layout and the page both ask for it.
 * The organizations_member_select policy lets a member read their own row even when the IRS
 * status hides it from the public.
 */
export const getDashboardOrganization = cache(
  async (orgId: string): Promise<DashboardOrganization | null> => {
    const supabase = await createClient();
    if (!supabase) return null;
    const { data, error } = await supabase
      .from('organizations')
      .select(DASHBOARD_ORGANIZATION_COLUMNS)
      .eq('id', orgId)
      .maybeSingle();
    if (error || !data) return null;
    return data as DashboardOrganization;
  },
);

export type MemberPage =
  | { kind: 'not-configured' }
  | { kind: 'no-organization' }
  | { kind: 'organization-missing' }
  | {
      kind: 'ready';
      supabase: ServerSupabaseClient;
      profile: Profile;
      orgId: string;
      organization: DashboardOrganization;
    };

/**
 * The signed-in person's profile, once per request: the layout reads it for the eyebrow and the
 * page reads it to decide who may see the tab, so the Auth server is asked once, not twice.
 */
export const getDashboardProfile = cache(() => getProfile());

/**
 * Everything a dashboard tab needs before it renders. Signed out: redirect to
 * /login?next=<path>. Signed in without the member role, or a member without an organization:
 * redirect to /. These are requireMember's rules (src/lib/auth/session.ts), applied to the
 * request's cached profile; keep the two in step. No Supabase: the not-configured state, so the
 * route still renders.
 */
export async function loadMemberPage(path: string): Promise<MemberPage> {
  if (!isSupabaseConfigured()) return { kind: 'not-configured' };
  const profile = await getDashboardProfile();
  if (!profile) redirect(loginPath(path));
  const allowed = profile.role === 'admin' || (profile.role === 'member' && profile.org_id);
  if (!allowed) redirect('/');
  if (!profile.org_id) return { kind: 'no-organization' };
  const supabase = await createClient();
  if (!supabase) return { kind: 'not-configured' };
  const organization = await getDashboardOrganization(profile.org_id);
  if (!organization) return { kind: 'organization-missing' };
  return { kind: 'ready', supabase, profile, orgId: profile.org_id, organization };
}

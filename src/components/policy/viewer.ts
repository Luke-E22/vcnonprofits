// Decides what the sign-on panel offers the person looking at a position (SPEC 5.9). Reads
// through the request client, so row level security applies: a member reads their own
// organization, and anyone may read sign_ons. Never throws; a failed read shows the claim prompt.
//
// A member reads their own organization even when the public cannot (organizations_member_select),
// so the profile's visibility is checked here: an organization the IRS refresh marked inactive or
// an admin hid or merged is not offered Sign on. can_sign_on checks only verified and the role, and
// a signature from a profile that is not public would raise the count without being listed.

import 'server-only';

import { getProfile } from '@/lib/auth/session';
import { isPublicOrganization } from '@/lib/data/shared';
import { createClient } from '@/lib/supabase/server';

import type { SignOnViewer } from './types';

/** The roles can_sign_on accepts (supabase/migrations/20261027000300_rls.sql). */
const SIGNING_ROLES = new Set(['member', 'admin']);

export async function getSignOnViewer(positionId: string): Promise<SignOnViewer> {
  try {
    const supabase = await createClient();
    if (!supabase) return { kind: 'preview' };

    const profile = await getProfile();
    if (!profile || !profile.org_id || !SIGNING_ROLES.has(profile.role)) return { kind: 'visitor' };

    const { data: organization, error } = await supabase
      .from('organizations')
      .select('id, name, verified, irs_status, admin_hidden')
      .eq('id', profile.org_id)
      .maybeSingle();
    if (error || !organization || !organization.verified || !isPublicOrganization(organization)) {
      return { kind: 'visitor' };
    }

    const { count, error: countError } = await supabase
      .from('sign_ons')
      .select('id', { count: 'exact', head: true })
      .eq('position_id', positionId)
      .eq('org_id', organization.id);
    if (countError) return { kind: 'visitor' };

    return { kind: 'member', orgName: organization.name, signed: (count ?? 0) > 0 };
  } catch {
    return { kind: 'visitor' };
  }
}

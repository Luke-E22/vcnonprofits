'use server';

// The Sign on action of a position page (SPEC 5.9). It writes through the request client, so row
// level security decides: sign_ons_member_insert lets a member insert only for their own
// organization, only through can_sign_on (a verified organization and the member or admin role),
// and only on a published or adopted position. Those checks here exist to give a clear message;
// the database is what enforces them. One check is this action's own: can_sign_on does not ask
// whether the organization's profile is public, so an organization the IRS refresh marked inactive
// or an admin hid or merged is refused here, since its signature would count without being listed.

import { revalidatePath } from 'next/cache';

import type { SignOnFormState } from '@/components/policy/types';
import { positionHref } from '@/components/policy/format';
import { getProfile } from '@/lib/auth/session';
import { data } from '@/lib/data';
import { isPublicOrganization } from '@/lib/data/shared';
import { createClient } from '@/lib/supabase/server';

const SIGNABLE_STATUSES = new Set(['published', 'adopted']);
const SIGNING_ROLES = new Set(['member', 'admin']);

/** Postgres unique_violation: the organization already signed (sign_ons_position_org_key). */
const UNIQUE_VIOLATION = '23505';

function failure(message: string): SignOnFormState {
  return { status: 'error', message };
}

export async function signOnAction(
  _previous: SignOnFormState,
  formData: FormData,
): Promise<SignOnFormState> {
  const slug = String(formData.get('slug') ?? '').trim();
  if (!slug)
    return failure('We could not tell which position this is. Reload the page and try again.');

  const supabase = await createClient();
  if (!supabase) return failure('Signing on is not available in preview mode.');

  const position = await data.getPolicyPosition(slug);
  if (!position || !SIGNABLE_STATUSES.has(position.status)) {
    return failure('This position is not open for sign-on.');
  }

  const profile = await getProfile();
  if (!profile) return failure('Sign in to sign on for your organization.');
  if (!profile.org_id || !SIGNING_ROLES.has(profile.role)) {
    return failure('Claim your profile to sign on.');
  }

  const { data: organization } = await supabase
    .from('organizations')
    .select('id, verified, irs_status, admin_hidden')
    .eq('id', profile.org_id)
    .maybeSingle();
  if (!organization?.verified) {
    return failure('Only verified organizations can sign. Claim your profile to sign on.');
  }
  if (!isPublicOrganization(organization)) {
    return failure("Your organization's profile is not public, so it cannot sign this position.");
  }

  const { error } = await supabase
    .from('sign_ons')
    .insert({ position_id: position.id, org_id: organization.id, signed_by: profile.id });
  if (error && error.code !== UNIQUE_VIOLATION) {
    return failure('We could not record your sign-on. Try again in a moment.');
  }

  revalidatePath(positionHref(slug));
  revalidatePath('/about');
  revalidatePath('/');
  return { status: 'success', message: 'Your organization signed this position.' };
}

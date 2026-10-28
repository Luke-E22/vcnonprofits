'use server';

// The Agenda tab's writes (SPEC 5.9, 5.11): sign a published Policy Agenda position for the
// member's organization, or withdraw that sign-on. Request client only: sign_ons_member_insert
// requires the member's own org_id, can_sign_on (a verified organization) and a published or
// adopted position, and sign_ons_member_delete limits a delete to the member's own org_id.
// can_sign_on does not ask whether the profile is public, so signOn reads the organization first
// and refuses one the IRS no longer lists as active or an admin hid or merged, as the position
// page's Sign on action does (src/app/about/policy/[slug]/actions.ts).

import { revalidatePath } from 'next/cache';

import {
  SAVE_FAILED_MESSAGE,
  isForeignKeyViolation,
  isPermissionError,
  isUniqueViolation,
} from '../_lib/errors';
import { resolveActionMember } from '../_lib/member';
import { signOnSchema } from '../_lib/schemas';
import { SIGN_ON_ORGANIZATION_COLUMNS, signOnRefusal } from '../_lib/sign-on';
import { actionError, actionSuccess, type ActionState } from '../_lib/state';

const AGENDA_PATH = '/dashboard/agenda';

export async function signOn(_previous: ActionState, formData: FormData): Promise<ActionState> {
  const resolved = await resolveActionMember();
  if (!resolved.ok) return actionError(resolved.message);
  const { supabase, orgId, userId } = resolved.member;
  const parsed = signOnSchema.safeParse({ position_id: formData.get('position_id') });
  if (!parsed.success) return actionError(parsed.error.issues[0].message);

  // organizations_member_select lets a member read their own row even while the public cannot.
  const { data: organization, error: readError } = await supabase
    .from('organizations')
    .select(SIGN_ON_ORGANIZATION_COLUMNS)
    .eq('id', orgId)
    .maybeSingle();
  if (readError || !organization) return actionError(SAVE_FAILED_MESSAGE);
  const refusal = signOnRefusal(organization);
  if (refusal) return actionError(refusal);

  const { error } = await supabase.from('sign_ons').insert({
    position_id: parsed.data.position_id,
    org_id: orgId,
    signed_by: userId,
  });
  if (isUniqueViolation(error)) {
    return actionError('Your organization has already signed this position.');
  }
  if (isForeignKeyViolation(error)) return actionError('That position could not be found.');
  if (isPermissionError(error)) {
    return actionError(
      'Your organization could not sign on. Only a verified organization can sign the Policy Agenda, and only while the position is published.',
    );
  }
  if (error) return actionError(SAVE_FAILED_MESSAGE);

  revalidatePath(AGENDA_PATH);
  return actionSuccess('Your organization has signed on.');
}

export async function withdrawSignOn(
  _previous: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const resolved = await resolveActionMember();
  if (!resolved.ok) return actionError(resolved.message);
  const { supabase, orgId } = resolved.member;
  const parsed = signOnSchema.safeParse({ position_id: formData.get('position_id') });
  if (!parsed.success) return actionError(parsed.error.issues[0].message);

  const { data, error } = await supabase
    .from('sign_ons')
    .delete()
    .eq('position_id', parsed.data.position_id)
    .eq('org_id', orgId)
    .select('id');
  if (error) return actionError(SAVE_FAILED_MESSAGE);
  if (!data || data.length === 0) {
    return actionError('Your organization has not signed this position.');
  }

  revalidatePath(AGENDA_PATH);
  return actionSuccess('Your sign-on is withdrawn.');
}

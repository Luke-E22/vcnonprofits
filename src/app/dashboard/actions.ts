'use server';

// The Profile tab's one write (SPEC 5.11): the member-editable organization columns, including
// match_vector from the "What you do" sliders and logo_path after a browser upload to
// logos/<org id>/logo.<ext>. Request client only, so organizations_member_update and the
// organizations_guard_member_update trigger decide what may change.

import { revalidatePath } from 'next/cache';

import { SAVE_FAILED_MESSAGE, isPermissionError } from './_lib/errors';
import { resolveActionMember } from './_lib/member';
import { isLogoPathFor, profileFormInput, profileSchema } from './_lib/schemas';
import {
  CHECK_FIELDS_MESSAGE,
  actionError,
  actionSuccess,
  fieldErrorsFrom,
  formValues,
  type ActionState,
} from './_lib/state';
import { vectorFromSliders } from './_lib/vector';

const PROFILE_LIST_FIELDS = ['cause_areas', 'cities_served'];

export async function saveProfile(
  _previous: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const values = formValues(formData, PROFILE_LIST_FIELDS);
  delete values.logo_path;

  const resolved = await resolveActionMember();
  if (!resolved.ok) return actionError(resolved.message, {}, values);
  const { supabase, orgId } = resolved.member;

  // The logo path first: once it is known to be this organization's own, a refused save echoes it
  // back and the form sends it again, so an uploaded logo is not lost to a typo elsewhere.
  const uploadedLogo = formData.get('logo_path');
  let logoPath: string | null = null;
  if (typeof uploadedLogo === 'string' && uploadedLogo !== '') {
    if (!isLogoPathFor(orgId, uploadedLogo)) {
      const message = 'The logo did not upload for your organization. Choose the file again.';
      return actionError(CHECK_FIELDS_MESSAGE, { logo: message }, values);
    }
    logoPath = uploadedLogo;
    values.logo_path = logoPath;
  }

  const parsed = profileSchema.safeParse(profileFormInput(formData));
  if (!parsed.success) {
    return actionError(CHECK_FIELDS_MESSAGE, fieldErrorsFrom(parsed.error.issues), values);
  }

  // The stored vector keeps giving.money and the size keys; the sliders set everything else.
  const { data: current, error: readError } = await supabase
    .from('organizations')
    .select('match_vector, revenue_amount')
    .eq('id', orgId)
    .maybeSingle();
  if (readError || !current) return actionError(SAVE_FAILED_MESSAGE, {}, values);

  const input = parsed.data;
  const update = {
    mission: input.mission,
    description: input.description,
    website: input.website,
    phone: input.phone,
    donate_url: input.donate_url,
    cause_areas: input.cause_areas,
    cities_served: input.cities_served,
    countywide: input.countywide,
    match_vector: vectorFromSliders(input.vector, current.match_vector, current.revenue_amount),
    ...(logoPath ? { logo_path: logoPath } : {}),
  };

  const { data: saved, error } = await supabase
    .from('organizations')
    .update(update)
    .eq('id', orgId)
    .select('id');
  if (error || !saved || saved.length === 0) {
    const message = isPermissionError(error)
      ? 'Your profile was not saved. Only a member of this organization can change it.'
      : SAVE_FAILED_MESSAGE;
    return actionError(message, {}, values);
  }

  revalidatePath('/dashboard');
  return actionSuccess('Your profile is saved.', values);
}

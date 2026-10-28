'use server';

// Approve or reject a claim from the queue (SPEC 5.10, 5.12). The decision, the profile and
// organization writes and the email all happen in approveClaim and rejectClaim. The outcome is
// shown above the queue (ClaimDecisionQueue), since the decided row leaves the list, so every
// message names the organization it is about.

import { revalidatePath } from 'next/cache';

import { approveClaim, rejectClaim, REVIEW_NOTE_MAX_LENGTH } from '@/lib/claims/review';
import {
  actionError,
  actionOk,
  errorText,
  formText,
  formValues,
  type AdminActionState,
} from '@/lib/admin/action-state';
import { getAdminContext, unavailableState } from '@/lib/admin/guard';
import { isUuid } from '@/lib/data/shared';

export async function decideClaim(
  _state: AdminActionState,
  formData: FormData,
): Promise<AdminActionState> {
  const context = await getAdminContext('/admin/claims');
  if (context.kind !== 'ready') return unavailableState(context);

  const values = formValues(formData);
  const claimId = formText(formData, 'claim_id');
  const decision = formText(formData, 'decision');
  const note = formText(formData, 'note');
  // Display only: the name the row showed, echoed back to the same admin.
  const organization = formText(formData, 'organization_name').slice(0, 200) || 'this organization';
  if (!isUuid(claimId)) return actionError('This claim could not be found.');
  if (decision !== 'approve' && decision !== 'reject') {
    return actionError('Choose Approve or Reject.', {}, [], values);
  }
  if (note.length > REVIEW_NOTE_MAX_LENGTH) {
    return actionError(
      'Check the fields marked below.',
      { note: `Keep the note to ${REVIEW_NOTE_MAX_LENGTH} characters or fewer.` },
      [],
      values,
    );
  }
  if (decision === 'reject' && !note) {
    return actionError(
      'Check the fields marked below.',
      { note: 'Add a note before rejecting. The claimant reads it in the email.' },
      [],
      values,
    );
  }

  const input = { claimId, reviewerId: context.profile.id, note: note || null };
  try {
    const result = decision === 'approve' ? await approveClaim(input) : await rejectClaim(input);
    revalidatePath('/admin/claims');
    if (!result.ok) {
      return actionError(
        `The claim on ${organization} was not decided. ${result.message}`,
        {},
        [],
        values,
      );
    }
    revalidatePath('/admin', 'layout');
    const emailed = result.emailed
      ? 'The claimant was emailed.'
      : result.alreadyDone
        ? 'It was already decided this way, so no email went out.'
        : 'No email went out, so tell the claimant yourself.';
    return actionOk(
      `Claim on ${organization} ${result.status === 'approved' ? 'approved' : 'rejected'}. ${emailed}`,
    );
  } catch (error) {
    return actionError(
      `The decision on ${organization} was not saved.`,
      {},
      [errorText(error)],
      values,
    );
  }
}

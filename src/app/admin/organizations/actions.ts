'use server';

// Organization edits, row edits, comped memberships and merges (SPEC 5.12, 8.1, 8.2). Every
// action checks the admin again: a server action is a public endpoint, whatever page rendered its
// form.

import { revalidatePath } from 'next/cache';

import {
  actionError,
  actionOk,
  errorText,
  formFlag,
  formList,
  formText,
  formValues,
  invalidState,
  type AdminActionState,
  type FormValues,
} from '@/lib/admin/action-state';
import { getAdminContext, unavailableState } from '@/lib/admin/guard';
import { membershipTierLabel } from '@/lib/admin/labels';
import {
  endCompedMembership,
  isMembershipTier,
  MembershipRefusedError,
  saveCompedMembership,
} from '@/lib/admin/memberships';
import { mergeOrganizations, MergeRefusedError, mergeSummary } from '@/lib/admin/merge';
import {
  organizationEditSchema,
  organizationQuickEditSchema,
  saveOrganizationChanges,
  type OrganizationChanges,
  type OrganizationSaveOutcome,
} from '@/lib/admin/organizations';
import type { AdminSupabaseClient } from '@/lib/supabase/admin';
import { isUuid } from '@/lib/data/shared';

const NOT_FOUND = 'This organization could not be found.';

function refreshAdmin(): void {
  revalidatePath('/admin', 'layout');
  revalidatePath('/directory', 'layout');
}

function editPath(id: string): string {
  return `/admin/organizations/${isUuid(id) ? id : ''}`;
}

/** The message after a save: what Featured is now, then anything else the save did. */
function savedState(outcome: OrganizationSaveOutcome, values: FormValues): AdminActionState {
  const featured =
    outcome.featured === null
      ? 'Saved.'
      : `Saved. Featured placement is ${outcome.featured ? 'on' : 'off'} after the recompute.`;
  if (outcome.warnings.length > 0) {
    return actionError(
      `${featured} Something after the save did not finish.`,
      {},
      [...outcome.warnings, ...outcome.notes],
      values,
    );
  }
  return actionOk(featured, outcome.notes, values);
}

async function save(
  admin: AdminSupabaseClient,
  id: string,
  changes: OrganizationChanges,
  values: FormValues,
  hidden?: boolean,
): Promise<AdminActionState> {
  try {
    const outcome = await saveOrganizationChanges(admin, id, changes, { hidden });
    refreshAdmin();
    if (!outcome) return actionError(NOT_FOUND);
    return savedState(outcome, values);
  } catch (error) {
    return actionError(`The changes were not saved: ${errorText(error)}`, {}, [], values);
  }
}

export async function updateOrganization(
  _state: AdminActionState,
  formData: FormData,
): Promise<AdminActionState> {
  const id = formText(formData, 'id');
  const context = await getAdminContext(editPath(id));
  if (context.kind !== 'ready') return unavailableState(context);
  if (!isUuid(id)) return actionError(NOT_FOUND);

  const values = formValues(formData);
  const parsed = organizationEditSchema.safeParse({
    name: formText(formData, 'name'),
    mission: formText(formData, 'mission'),
    website: formText(formData, 'website'),
    donate_url: formText(formData, 'donate_url'),
    cause_areas: formList(formData, 'cause_areas'),
    cities_served: formList(formData, 'cities_served'),
    countywide: formFlag(formData, 'countywide'),
    donor_match_eligible: formFlag(formData, 'donor_match_eligible'),
    featured_comped: formFlag(formData, 'featured_comped'),
    founding_partner: formFlag(formData, 'founding_partner'),
    irs_status: formText(formData, 'irs_status'),
  });
  if (!parsed.success) return invalidState(parsed.error, values);
  return save(context.admin, id, parsed.data, values);
}

/** The row edit in the Organizations table: Donor Match, Featured comp, founding partner, hidden. */
export async function quickEditOrganization(
  _state: AdminActionState,
  formData: FormData,
): Promise<AdminActionState> {
  const id = formText(formData, 'id');
  const context = await getAdminContext('/admin/organizations');
  if (context.kind !== 'ready') return unavailableState(context);
  if (!isUuid(id)) return actionError(NOT_FOUND);

  const values = formValues(formData);
  const parsed = organizationQuickEditSchema.safeParse({
    donor_match_eligible: formFlag(formData, 'donor_match_eligible'),
    featured_comped: formFlag(formData, 'featured_comped'),
    founding_partner: formFlag(formData, 'founding_partner'),
    hidden: formFlag(formData, 'hidden'),
  });
  if (!parsed.success) return invalidState(parsed.error, values);
  const { hidden, ...flags } = parsed.data;
  return save(context.admin, id, flags, values, hidden);
}

/** Create or change a comped membership (SPEC 8.1). Stripe-billed memberships are refused. */
export async function saveOrganizationMembership(
  _state: AdminActionState,
  formData: FormData,
): Promise<AdminActionState> {
  const id = formText(formData, 'id');
  const context = await getAdminContext(editPath(id));
  if (context.kind !== 'ready') return unavailableState(context);
  if (!isUuid(id)) return actionError(NOT_FOUND);

  const values = formValues(formData);
  const tier = formText(formData, 'tier');
  if (!isMembershipTier(tier)) {
    return actionError('Check the fields marked below.', { tier: 'Choose a tier.' }, [], values);
  }
  try {
    const done = await saveCompedMembership(context.admin, id, tier);
    const reconciled = await context.admin.rpc('reconcile_featured');
    refreshAdmin();
    const message = `Comped ${membershipTierLabel(tier).toLowerCase()} membership ${done === 'created' ? 'created' : 'saved'}.`;
    if (reconciled.error) {
      return actionError(
        `${message} Featured was not recomputed: ${reconciled.error.message}. The nightly job will catch up.`,
        {},
        [],
        values,
      );
    }
    return actionOk(message, [], values);
  } catch (error) {
    if (error instanceof MembershipRefusedError) return actionError(error.message, {}, [], values);
    return actionError('The membership was not saved.', {}, [errorText(error)], values);
  }
}

/** End a comped membership: it becomes canceled, so posting stops. */
export async function endOrganizationMembership(
  _state: AdminActionState,
  formData: FormData,
): Promise<AdminActionState> {
  const id = formText(formData, 'id');
  const context = await getAdminContext(editPath(id));
  if (context.kind !== 'ready') return unavailableState(context);
  if (!isUuid(id)) return actionError(NOT_FOUND);
  try {
    await endCompedMembership(context.admin, id);
    const reconciled = await context.admin.rpc('reconcile_featured');
    refreshAdmin();
    if (reconciled.error) {
      return actionError(
        `The comp ended. Featured was not recomputed: ${reconciled.error.message}. The nightly job will catch up.`,
      );
    }
    return actionOk('The comp ended. The organization can no longer post News.');
  } catch (error) {
    if (error instanceof MembershipRefusedError) return actionError(error.message);
    return actionError('The comp was not ended.', {}, [errorText(error)]);
  }
}

export async function mergeOrganization(
  _state: AdminActionState,
  formData: FormData,
): Promise<AdminActionState> {
  const id = formText(formData, 'id');
  const context = await getAdminContext(editPath(id));
  if (context.kind !== 'ready') return unavailableState(context);
  if (!isUuid(id)) return actionError(NOT_FOUND);

  const values = formValues(formData);
  const targetEin = formText(formData, 'target_ein');
  if (!targetEin) {
    return actionError(
      'Check the fields marked below.',
      { target_ein: 'Enter the target EIN.' },
      [],
      values,
    );
  }
  if (!formFlag(formData, 'confirm')) {
    return actionError(
      'Check the fields marked below.',
      { confirm: 'Confirm that this organization will be hidden after the merge.' },
      [],
      values,
    );
  }

  try {
    const outcome = await mergeOrganizations(context.admin, { sourceId: id, targetEin });
    refreshAdmin();
    revalidatePath('/news', 'layout');
    return actionOk(
      `Merged ${outcome.source.name} into ${outcome.target.name}. ${outcome.source.name} is now hidden.`,
      mergeSummary(outcome),
    );
  } catch (error) {
    if (error instanceof MergeRefusedError) {
      return actionError(error.message, { target_ein: error.message }, [], values);
    }
    refreshAdmin();
    return actionError(
      'The merge stopped part way. Rows already moved stay with the target; run the merge again to finish.',
      {},
      [errorText(error)],
      values,
    );
  }
}

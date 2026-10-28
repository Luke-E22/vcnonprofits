'use server';

// Policy Agenda positions (SPEC 5.9, 5.12): create, edit, publish, mark adopted and delete. Any save
// that leaves a position readable by the public runs the publish guard first, so a section with
// "[PLACEHOLDER" or "[CONFIRM" in it can never go out, whichever button was used. A delete is
// refused while the public can read the position or while any organization has signed it.

import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';

import {
  actionError,
  actionOk,
  formFlag,
  formText,
  formValues,
  invalidState,
  type AdminActionState,
} from '@/lib/admin/action-state';
import { getAdminContext, unavailableState } from '@/lib/admin/guard';
import {
  deleteRefusal,
  isPublicPolicyStatus,
  policyFormSchema,
  publishRefusal,
} from '@/lib/admin/policy';
import { isUuid } from '@/lib/data/shared';
import type { AdminSupabaseClient } from '@/lib/supabase/admin';

const UNIQUE_VIOLATION = '23505';

function refreshPolicy(id?: string): void {
  revalidatePath('/admin/policy');
  if (id) revalidatePath(`/admin/policy/${id}`);
  revalidatePath('/about', 'layout');
  revalidatePath('/');
}

function parseForm(formData: FormData) {
  return policyFormSchema.safeParse({
    slug: formText(formData, 'slug'),
    title: formText(formData, 'title'),
    summary: formText(formData, 'summary'),
    position_md: formText(formData, 'position_md'),
    evidence_md: formText(formData, 'evidence_md'),
    ask_md: formText(formData, 'ask_md'),
    deadline: formText(formData, 'deadline'),
    status: formText(formData, 'status'),
  });
}

export async function createPolicyPosition(
  _state: AdminActionState,
  formData: FormData,
): Promise<AdminActionState> {
  const context = await getAdminContext('/admin/policy');
  if (context.kind !== 'ready') return unavailableState(context);
  const values = formValues(formData);
  const parsed = parseForm(formData);
  if (!parsed.success) return invalidState(parsed.error, values);
  if (isPublicPolicyStatus(parsed.data.status)) {
    const refusal = publishRefusal(parsed.data);
    if (refusal)
      return actionError(`Not saved as ${parsed.data.status}. ${refusal}`, {}, [], values);
  }

  const { data, error } = await context.admin
    .from('policy_positions')
    .insert(parsed.data)
    .select('id')
    .single();
  if (error) {
    if (error.code === UNIQUE_VIOLATION) {
      return actionError(
        'Check the fields marked below.',
        { slug: 'Another position uses that slug.' },
        [],
        values,
      );
    }
    return actionError(`The position was not saved: ${error.message}`, {}, [], values);
  }
  refreshPolicy();
  redirect(`/admin/policy/${data.id}`);
}

export async function updatePolicyPosition(
  _state: AdminActionState,
  formData: FormData,
): Promise<AdminActionState> {
  const id = formText(formData, 'id');
  const context = await getAdminContext('/admin/policy');
  if (context.kind !== 'ready') return unavailableState(context);
  if (!isUuid(id)) return actionError('This position could not be found.');
  const values = formValues(formData);
  const parsed = parseForm(formData);
  if (!parsed.success) return invalidState(parsed.error, values);
  if (isPublicPolicyStatus(parsed.data.status)) {
    const refusal = publishRefusal(parsed.data);
    if (refusal)
      return actionError(`Not saved as ${parsed.data.status}. ${refusal}`, {}, [], values);
  }

  const { data, error } = await context.admin
    .from('policy_positions')
    .update(parsed.data)
    .eq('id', id)
    .select('id');
  if (error) {
    if (error.code === UNIQUE_VIOLATION) {
      return actionError(
        'Check the fields marked below.',
        { slug: 'Another position uses that slug.' },
        [],
        values,
      );
    }
    return actionError(`The position was not saved: ${error.message}`, {}, [], values);
  }
  if (!data || data.length === 0) return actionError('This position could not be found.');
  refreshPolicy(id);
  return actionOk('Saved.', [], values);
}

async function readPosition(admin: AdminSupabaseClient, id: string) {
  return admin
    .from('policy_positions')
    .select('id, status, position_md, evidence_md, ask_md')
    .eq('id', id)
    .maybeSingle();
}

/** Publish, or mark adopted: both make the position public, so both pass the guard. */
async function setPublicStatus(
  formData: FormData,
  status: 'published' | 'adopted',
): Promise<AdminActionState> {
  const id = formText(formData, 'id');
  const context = await getAdminContext('/admin/policy');
  if (context.kind !== 'ready') return unavailableState(context);
  if (!isUuid(id)) return actionError('This position could not be found.');
  const read = await readPosition(context.admin, id);
  if (read.error) return actionError(`The position could not be read: ${read.error.message}`);
  if (!read.data) return actionError('This position could not be found.');
  const refusal = publishRefusal(read.data);
  if (refusal) {
    return actionError(
      status === 'published' ? `Not published. ${refusal}` : `Not marked adopted. ${refusal}`,
    );
  }
  const { error } = await context.admin.from('policy_positions').update({ status }).eq('id', id);
  if (error) return actionError(`The status was not changed: ${error.message}`);
  refreshPolicy(id);
  return actionOk(status === 'published' ? 'Published.' : 'Marked adopted.');
}

export async function publishPolicyPosition(
  _state: AdminActionState,
  formData: FormData,
): Promise<AdminActionState> {
  return setPublicStatus(formData, 'published');
}

export async function markPolicyAdopted(
  _state: AdminActionState,
  formData: FormData,
): Promise<AdminActionState> {
  return setPublicStatus(formData, 'adopted');
}

/**
 * Delete a position for good (SPEC 5.12 "CRUD positions"). sign_ons rows cascade with it, so a
 * position any organization signed is kept: archive it instead and the record of who signed stays.
 * A published or adopted position must be archived first, so nothing the public can read vanishes
 * by one click.
 */
export async function deletePolicyPosition(
  _state: AdminActionState,
  formData: FormData,
): Promise<AdminActionState> {
  const id = formText(formData, 'id');
  const context = await getAdminContext('/admin/policy');
  if (context.kind !== 'ready') return unavailableState(context);
  if (!isUuid(id)) return actionError('This position could not be found.');
  if (!formFlag(formData, 'confirm')) {
    return actionError('Check the fields marked below.', {
      confirm: 'Confirm that the position will be deleted for good.',
    });
  }

  const read = await context.admin
    .from('policy_positions')
    .select('id, status')
    .eq('id', id)
    .maybeSingle();
  if (read.error) return actionError(`The position could not be read: ${read.error.message}`);
  if (!read.data) return actionError('This position could not be found.');
  const signed = await context.admin
    .from('sign_ons')
    .select('id', { count: 'exact', head: true })
    .eq('position_id', id);
  if (signed.error)
    return actionError(`The sign-ons could not be counted: ${signed.error.message}`);
  const refusal = deleteRefusal(read.data.status, signed.count ?? 0);
  if (refusal) return actionError(`Not deleted. ${refusal}`);

  const { error } = await context.admin.from('policy_positions').delete().eq('id', id);
  if (error) return actionError(`The position was not deleted: ${error.message}`);
  refreshPolicy(id);
  redirect('/admin/policy?deleted=1');
}

'use server';

// The Donor Match tunables (SPEC 4 settings, 6.6, 8.1).

import { revalidatePath } from 'next/cache';

import {
  actionError,
  actionOk,
  formText,
  formValues,
  invalidState,
  type AdminActionState,
} from '@/lib/admin/action-state';
import { getAdminContext, unavailableState } from '@/lib/admin/guard';
import { forgetMatchCandidates } from '@/lib/admin/match-cache';
import { parseSettingsForm, settingsWrites } from '@/lib/admin/settings';

export async function saveMatchSettings(
  _state: AdminActionState,
  formData: FormData,
): Promise<AdminActionState> {
  const context = await getAdminContext('/admin/match');
  if (context.kind !== 'ready') return unavailableState(context);
  const values = formValues(formData);
  const parsed = parseSettingsForm({
    results_count: formText(formData, 'results_count'),
    featured_max_slots: formText(formData, 'featured_max_slots'),
    featured_min_score: formText(formData, 'featured_min_score'),
    city_penalty: formText(formData, 'city_penalty'),
    cap_per_cause: formText(formData, 'cap_per_cause'),
  });
  if (!parsed.success) return invalidState(parsed.error, values);

  const writes = settingsWrites(parsed.data);
  const { error } = await context.admin
    .from('settings')
    .upsert(writes.upsert, { onConflict: 'key' });
  if (error) return actionError(`The settings were not saved: ${error.message}`, {}, [], values);
  // The settings changed: the next quiz on this server reads the candidates again rather than
  // reusing its cached copy.
  forgetMatchCandidates();
  if (writes.remove.length > 0) {
    const removed = await context.admin.from('settings').delete().in('key', writes.remove);
    if (removed.error) {
      return actionError(
        `The match settings were saved, but the cap was not cleared: ${removed.error.message}`,
        {},
        [],
        values,
      );
    }
  }
  revalidatePath('/admin/match');
  revalidatePath('/join');
  return actionOk('Saved. New quizzes use these settings now.', [], values);
}

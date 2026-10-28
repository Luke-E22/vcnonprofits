'use server';

// The extra Stats About shows under Sector numbers (SPEC 5.8, 5.12): add, edit, remove and move.
// Every change runs the admin check first, reads the stats.extra row, changes the list and upserts
// the whole list back through the service role client, as the Donor Match settings are written.
// Edit, remove and move carry the version of the list the page showed and are refused when the
// stored list has changed since, so a position never points at a different number.

import { revalidatePath } from 'next/cache';

import { HOME_STAT_LABELS } from '@/components/home/stats';
import {
  actionError,
  actionOk,
  errorText,
  formText,
  formValues,
  invalidState,
  type AdminActionState,
  type FormValues,
} from '@/lib/admin/action-state';
import {
  EXTRA_STAT_NOT_FOUND,
  EXTRA_STATS_CHANGED,
  extraStatCountSchema,
  extraStatMoveSchema,
  extraStatTargetSchema,
  extraStatsMoved,
  extraStatsReplaced,
  extraStatsWithout,
  parseExtraStat,
  type ExtraStatChange,
} from '@/lib/admin/extra-stats';
import {
  extraStatsRow,
  readExtraStats,
  type StoredExtraStats,
} from '@/lib/admin/extra-stats-store';
import { getAdminContext, unavailableState } from '@/lib/admin/guard';
import type { ExtraStat } from '@/lib/data/types';
import type { AdminSupabaseClient } from '@/lib/supabase/admin';

const PATH = '/admin/stats';

function statFields(formData: FormData) {
  return {
    label: formText(formData, 'label'),
    value: formText(formData, 'value'),
    source: formText(formData, 'source'),
  };
}

async function read(admin: AdminSupabaseClient): Promise<StoredExtraStats | AdminActionState> {
  try {
    return await readExtraStats(admin);
  } catch (error) {
    return actionError(`Nothing was saved. ${errorText(error)}`);
  }
}

function isState(value: StoredExtraStats | AdminActionState): value is AdminActionState {
  return 'status' in value;
}

/** Upsert the whole list as the single stats.extra row, then refresh the pages that show it. */
async function write(
  admin: AdminSupabaseClient,
  next: ExtraStat[],
  message: string,
  values: FormValues | null = null,
): Promise<AdminActionState> {
  const { error } = await admin.from('settings').upsert(extraStatsRow(next), { onConflict: 'key' });
  if (error) {
    return actionError(`The sector numbers were not saved: ${error.message}`, {}, [], values);
  }
  revalidatePath('/about');
  revalidatePath('/');
  revalidatePath(PATH);
  return actionOk(message, [], values);
}

/** The refusal when the list changed after the page loaded or the number is gone, else null. */
function staleRefusal(
  stored: StoredExtraStats,
  target: { index: number; version: string },
): AdminActionState | null {
  if (stored.version !== target.version) return actionError(EXTRA_STATS_CHANGED);
  if (target.index >= stored.stats.length) return actionError(EXTRA_STAT_NOT_FOUND);
  return null;
}

function changed(change: ExtraStatChange): ExtraStat[] | AdminActionState {
  return change.ok ? change.next : actionError(change.message);
}

export async function addExtraStat(
  _state: AdminActionState,
  formData: FormData,
): Promise<AdminActionState> {
  const context = await getAdminContext(PATH);
  if (context.kind !== 'ready') return unavailableState(context);
  const values = formValues(formData);
  const stored = await read(context.admin);
  if (isState(stored)) return { ...stored, values };

  const count = extraStatCountSchema.safeParse(stored.stats.length + 1);
  if (!count.success) return actionError(count.error.issues[0].message, {}, [], values);
  const parsed = parseExtraStat(statFields(formData), {
    otherLabels: stored.stats.map((stat) => stat.label),
    reservedLabels: HOME_STAT_LABELS,
  });
  if (!parsed.success) return invalidState(parsed.error, values);

  // The form clears after an add, so no values go back with the success.
  const saved = await write(
    context.admin,
    [...stored.stats, parsed.data],
    'Added. About shows it now.',
  );
  return saved.status === 'error' ? { ...saved, values } : saved;
}

export async function updateExtraStat(
  _state: AdminActionState,
  formData: FormData,
): Promise<AdminActionState> {
  const context = await getAdminContext(PATH);
  if (context.kind !== 'ready') return unavailableState(context);
  const values = formValues(formData);
  const target = extraStatTargetSchema.safeParse({
    index: formText(formData, 'index'),
    version: formText(formData, 'version'),
  });
  if (!target.success) return actionError(target.error.issues[0].message, {}, [], values);
  const stored = await read(context.admin);
  if (isState(stored)) return { ...stored, values };
  const refusal = staleRefusal(stored, target.data);
  if (refusal) return { ...refusal, values };

  const parsed = parseExtraStat(statFields(formData), {
    otherLabels: stored.stats.filter((_, at) => at !== target.data.index).map((stat) => stat.label),
    reservedLabels: HOME_STAT_LABELS,
  });
  if (!parsed.success) return invalidState(parsed.error, values);
  const next = changed(extraStatsReplaced(stored.stats, target.data.index, parsed.data));
  if (!Array.isArray(next)) return { ...next, values };
  return write(context.admin, next, 'Saved. About shows the change now.', values);
}

export async function removeExtraStat(
  _state: AdminActionState,
  formData: FormData,
): Promise<AdminActionState> {
  const context = await getAdminContext(PATH);
  if (context.kind !== 'ready') return unavailableState(context);
  const target = extraStatTargetSchema.safeParse({
    index: formText(formData, 'index'),
    version: formText(formData, 'version'),
  });
  if (!target.success) return actionError(target.error.issues[0].message);
  const stored = await read(context.admin);
  if (isState(stored)) return stored;
  const refusal = staleRefusal(stored, target.data);
  if (refusal) return refusal;

  const next = changed(extraStatsWithout(stored.stats, target.data.index));
  if (!Array.isArray(next)) return next;
  return write(context.admin, next, 'Removed. About no longer shows it.');
}

export async function moveExtraStat(
  _state: AdminActionState,
  formData: FormData,
): Promise<AdminActionState> {
  const context = await getAdminContext(PATH);
  if (context.kind !== 'ready') return unavailableState(context);
  const target = extraStatMoveSchema.safeParse({
    index: formText(formData, 'index'),
    version: formText(formData, 'version'),
    direction: formText(formData, 'direction'),
  });
  if (!target.success) return actionError(target.error.issues[0].message);
  const stored = await read(context.admin);
  if (isState(stored)) return stored;
  const refusal = staleRefusal(stored, target.data);
  if (refusal) return refusal;

  const { index, direction } = target.data;
  const next = changed(extraStatsMoved(stored.stats, index, direction));
  if (!Array.isArray(next)) return next;
  return write(context.admin, next, direction === 'up' ? 'Moved up.' : 'Moved down.');
}

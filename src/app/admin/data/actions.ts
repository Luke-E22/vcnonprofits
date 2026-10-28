'use server';

// The IRS data screen (SPEC 5.12, 7.4): run the monthly refresh now, put back the admin hides a
// refresh undid, and resolve review rows.

import { revalidatePath } from 'next/cache';

import {
  actionError,
  actionOk,
  errorText,
  formText,
  type AdminActionState,
} from '@/lib/admin/action-state';
import { getAdminContext, unavailableState } from '@/lib/admin/guard';
import { listUndoneHides, reapplyHides } from '@/lib/admin/hides';
import { countLines, runIrsRefresh } from '@/lib/admin/imports';
import { isUuid } from '@/lib/data/shared';
import { ImportRefusedError } from '@/lib/irs/run-import';
import type { AdminSupabaseClient } from '@/lib/supabase/admin';

function refreshData(): void {
  revalidatePath('/admin', 'layout');
  revalidatePath('/', 'layout');
}

/** Hide again every organization an admin hid or merged that a refresh showed again. */
async function rehide(admin: AdminSupabaseClient): Promise<string> {
  try {
    const hidden = await reapplyHides(admin, await listUndoneHides(admin));
    return `Admin hides and merges put back after the refresh: ${hidden.toLocaleString('en-US')}`;
  } catch (error) {
    return `Admin hides and merges were not put back: ${errorText(error)}. Use Hide them again below.`;
  }
}

// useActionState passes the previous state and the form data; this action needs neither.
export async function runIrsRefreshNow(): Promise<AdminActionState> {
  const context = await getAdminContext('/admin/data');
  if (context.kind !== 'ready') return unavailableState(context);
  try {
    const result = await runIrsRefresh(context.admin);
    // The refresh writes irs_status from the IRS file, so it can show an organization an admin
    // hid or merged. Put those back at once (src/lib/admin/hides.ts).
    const rehidden = await rehide(context.admin);
    refreshData();
    return actionOk(
      `The refresh finished: the ${result.asOf.month} ${result.asOf.year} IRS file, ${result.kept.toLocaleString('en-US')} county organizations kept.`,
      [
        ...countLines(result.counts),
        `Profiles hidden this run: ${result.hidden.length.toLocaleString('en-US')}`,
        rehidden,
      ],
    );
  } catch (error) {
    revalidatePath('/admin/data');
    if (error instanceof ImportRefusedError) {
      return actionError(`The refresh was refused. ${error.message}`);
    }
    return actionError('The refresh failed. The import log has the details.', {}, [
      errorText(error),
    ]);
  }
}

/** Put back the admin hides and merges the monthly cron refresh undid. */
export async function reapplyAdminHides(): Promise<AdminActionState> {
  const context = await getAdminContext('/admin/data');
  if (context.kind !== 'ready') return unavailableState(context);
  try {
    const hidden = await reapplyHides(context.admin, await listUndoneHides(context.admin));
    refreshData();
    return actionOk(
      hidden === 1
        ? '1 organization is hidden again.'
        : `${hidden} organizations are hidden again.`,
    );
  } catch (error) {
    return actionError('The organizations were not hidden again.', {}, [errorText(error)]);
  }
}

export async function resolveReview(
  _state: AdminActionState,
  formData: FormData,
): Promise<AdminActionState> {
  const context = await getAdminContext('/admin/data');
  if (context.kind !== 'ready') return unavailableState(context);
  const id = formText(formData, 'id');
  if (!isUuid(id)) return actionError('This review row could not be found.');
  const { error } = await context.admin
    .from('import_review')
    .update({ resolved: true })
    .eq('id', id);
  if (error) return actionError(`The row was not resolved: ${error.message}`);
  revalidatePath('/admin/data');
  return actionOk('Resolved.');
}

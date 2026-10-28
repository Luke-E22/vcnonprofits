'use server';

// The IRS data screen (SPEC 5.12, 7.4): run the monthly refresh now and resolve review rows. The
// refresh never writes admin_hidden or merged_into, so an admin hide or merge needs nothing after it.

import { revalidatePath } from 'next/cache';

import {
  actionError,
  actionOk,
  errorText,
  formText,
  type AdminActionState,
} from '@/lib/admin/action-state';
import { getAdminContext, unavailableState } from '@/lib/admin/guard';
import { countLines, runIrsRefresh } from '@/lib/admin/imports';
import { isUuid } from '@/lib/data/shared';
import { ImportRefusedError } from '@/lib/irs/run-import';

function refreshData(): void {
  revalidatePath('/admin', 'layout');
  revalidatePath('/', 'layout');
}

// useActionState passes the previous state and the form data; this action needs neither.
export async function runIrsRefreshNow(): Promise<AdminActionState> {
  const context = await getAdminContext('/admin/data');
  if (context.kind !== 'ready') return unavailableState(context);
  try {
    const result = await runIrsRefresh(context.admin);
    refreshData();
    return actionOk(
      `The refresh finished: the ${result.asOf.month} ${result.asOf.year} IRS file, ${result.kept.toLocaleString('en-US')} county organizations kept.`,
      [
        ...countLines(result.counts),
        `Profiles hidden this run: ${result.hidden.length.toLocaleString('en-US')}`,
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

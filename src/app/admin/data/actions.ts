'use server';

// The IRS data screen (SPEC 5.12, 7.4): run the monthly refresh now and resolve review rows. The
// refresh never writes admin_hidden or merged_into, so an admin hide or merge needs nothing after it.
//
// On a Netlify deploy (production or preview) a server action has 60 seconds, which a refresh does
// not fit, so Run the IRS refresh now starts the irs-refresh-background function on the site and
// says so; the counts reach the import log when the run finishes. While a refresh runs, the log
// shows it as not finished and the action refuses to start another. In local development it runs
// the refresh inline and reports the counts, as before.

import { revalidatePath } from 'next/cache';

import { site } from '@/config/site';
import {
  actionError,
  actionOk,
  errorText,
  formText,
  type AdminActionState,
} from '@/lib/admin/action-state';
import { getAdminContext, unavailableState } from '@/lib/admin/guard';
import {
  countLines,
  irsRefreshRunsInBackground,
  runIrsRefresh,
  startIrsRefreshInBackground,
} from '@/lib/admin/imports';
import { isUuid } from '@/lib/data/shared';
import { ImportRefusedError } from '@/lib/irs/run-import';
import type { AdminSupabaseClient } from '@/lib/supabase/admin';

const START_TIME = new Intl.DateTimeFormat('en-US', {
  month: 'short',
  day: 'numeric',
  hour: 'numeric',
  minute: '2-digit',
  timeZone: 'America/Los_Angeles',
  timeZoneName: 'short',
});

function startTime(value: string): string {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? value : START_TIME.format(date);
}

function refreshData(): void {
  revalidatePath('/admin', 'layout');
  revalidatePath('/', 'layout');
}

// useActionState passes the previous state and the form data; this action needs neither.
export async function runIrsRefreshNow(): Promise<AdminActionState> {
  const context = await getAdminContext('/admin/data');
  if (context.kind !== 'ready') return unavailableState(context);
  if (irsRefreshRunsInBackground()) return startRefreshInBackground(context.admin);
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

/** Start the refresh in the background function and say where its counts will appear. */
async function startRefreshInBackground(admin: AdminSupabaseClient): Promise<AdminActionState> {
  const started = await startIrsRefreshInBackground({ admin, siteUrl: site.url });
  revalidatePath('/admin/data');
  if (started.status === 'started') {
    return actionOk(
      'The refresh started. Its counts will appear in the import log within a few minutes.',
    );
  }
  if (started.status === 'running') {
    return actionError(
      `A refresh is already running. It started ${startTime(started.startedAt)}, and its counts will appear in the import log when it finishes.`,
    );
  }
  if (started.status === 'unconfirmed') {
    return actionError(
      'The background function did not answer within 10 seconds, so the refresh may have started. The import log shows it as not finished until it ends; if no counts appear within 20 minutes, run it again.',
    );
  }
  return actionError('The refresh did not start.', {}, [started.reason]);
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

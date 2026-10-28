// What the four background functions share. Netlify answers the caller 202 as soon as a
// background function is invoked and lets it run for up to 15 minutes, which the IRS refresh and
// a slow hour of RSS feeds need. A background function is reachable by anyone at
// /.netlify/functions/<name>, so each one first refuses a request whose Authorization header is not
// Bearer CRON_SECRET (a constant-time compare, src/lib/cron/auth.ts), then makes the service role
// client, runs its job and logs the job's answer.
//
// The answer is returned and logged, never thrown. Netlify discards a background function's
// response and retries one that throws after one and then two minutes; a failed job is not retried
// that way, so a job never runs twice within minutes. The RSS import runs again within the hour,
// and the IRS refresh can be run again from the admin Data screen.

import type { Context } from '@netlify/functions';

import { cronUnauthorized, isCronAuthorized } from '@/lib/cron/auth';
import { errorMessage, jobResponse, type JobResult } from '@/lib/jobs/types';
import { createAdminClient, type AdminSupabaseClient } from '@/lib/supabase/admin';

/**
 * A job as a background function runs it: with the service role client, or null, and the request,
 * whose body it may read once the secret has been checked.
 */
export type BackgroundJob = (
  admin: AdminSupabaseClient | null,
  request: Request,
) => Promise<JobResult>;

/**
 * The secret check, never a throw. isCronAuthorized compares the header with timingSafeEqual,
 * which throws when the two differ in bytes but not in characters (a header with a non-ASCII
 * character); that is a wrong secret, so it is refused like one.
 */
function hasCronSecret(request: Request): boolean {
  try {
    return isCronAuthorized(request);
  } catch {
    return false;
  }
}

/** The deploy context Netlify reports for the invocation, for the log line. */
function deployContextOf(context: Context | undefined): string {
  return context?.deploy?.context ?? 'unknown';
}

/**
 * Check the secret, run the job and log its answer. The 401 for a missing or wrong secret is
 * answered before the client is made or anything is read.
 */
export async function runBackgroundJob(
  name: string,
  request: Request,
  context: Context | undefined,
  job: BackgroundJob,
): Promise<Response> {
  if (!hasCronSecret(request)) {
    console.warn(`[${name}] refused a request without the cron secret`);
    return cronUnauthorized();
  }

  let result: JobResult;
  try {
    result = await job(createAdminClient(), request);
  } catch (error) {
    result = { status: 500, body: { ok: false, error: errorMessage(error) } };
  }

  const line = `[${name}] ${deployContextOf(context)} deploy: ${result.status} ${JSON.stringify(result.body)}`;
  if (result.status >= 200 && result.status < 300) console.log(line);
  else console.error(line);
  return jobResponse(result);
}

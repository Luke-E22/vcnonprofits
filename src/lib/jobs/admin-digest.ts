// The weekly admin digest job: new claims and RSS imports of the last seven days (SPEC 8.3). The
// read and the send are sendAdminDigest in src/lib/admin/digest.ts. A digest that was sent, or
// skipped because no admin address is set yet ([CONFIRM] SPEC 8.3 and 14 item 8) or no Resend key
// is configured, answers 200 with the reason; a failed email or a failed read answers 500, so the
// run shows as failed in the function log. The recipient's address never appears in the answer.
//
// On Netlify the scheduled function cron-admin-digest starts the admin-digest-background function
// every Monday at 15:00 UTC, which runs this job; /api/cron/admin-digest runs it by hand or in
// local development.

import 'server-only';

import { sendAdminDigest } from '@/lib/admin/digest';

import { errorMessage, supabaseNotConfigured, type JobDeps, type JobResult } from './types';

/** Send the weekly digest with the run's own clock. */
export async function runAdminDigestJob(options: JobDeps): Promise<JobResult> {
  const env = options.env ?? process.env;
  if (!options.admin) return supabaseNotConfigured('the admin digest', env);

  const ranAt = (options.now ?? (() => new Date()))();
  try {
    const outcome = await sendAdminDigest(options.admin, { now: ranAt });
    const counts = { claims: outcome.claims, feeds: outcome.feeds, ranAt: ranAt.toISOString() };
    if (outcome.status === 'failed') {
      return {
        status: 500,
        body: { ok: false, status: 'failed', error: outcome.error, ...counts },
      };
    }
    if (outcome.status === 'skipped') {
      return {
        status: 200,
        body: { ok: true, status: 'skipped', reason: outcome.reason, ...counts },
      };
    }
    return { status: 200, body: { ok: true, status: 'sent', ...counts } };
  } catch (error) {
    return {
      status: 500,
      body: { ok: false, status: 'failed', error: errorMessage(error), ranAt: ranAt.toISOString() },
    };
  }
}

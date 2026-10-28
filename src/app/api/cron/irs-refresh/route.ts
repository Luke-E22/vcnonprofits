// GET /api/cron/irs-refresh: the monthly IRS refresh (SPEC 3, 7.4), run by hand with the
// CRON_SECRET bearer header or in local development. On Netlify the schedule is the
// cron-irs-refresh function, which starts the irs-refresh-background function with 15 minutes.
// This route runs in a synchronous function bound by Netlify's 60 second limit, which a refresh of
// the 35 MB file does not fit, so on a Netlify deploy start the background function instead (the
// admin Data screen's Run the IRS refresh now does). The work is runIrsRefreshJob in
// src/lib/jobs/irs-refresh.ts.

import { cronUnauthorized, isCronAuthorized } from '@/lib/cron/auth';
import { runIrsRefreshJob } from '@/lib/jobs/irs-refresh';
import { jobResponse } from '@/lib/jobs/types';
import { createAdminClient } from '@/lib/supabase/admin';

export const runtime = 'nodejs';
/** Netlify's limit for a synchronous function. */
export const maxDuration = 60;

export async function GET(request: Request): Promise<Response> {
  if (!isCronAuthorized(request)) return cronUnauthorized();
  return jobResponse(await runIrsRefreshJob({ admin: createAdminClient() }));
}

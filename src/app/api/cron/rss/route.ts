// GET /api/cron/rss: the hourly import of member RSS feeds (SPEC 3, 9), run by hand with the
// CRON_SECRET bearer header or in local development. On Netlify the schedule is the cron-rss
// function, which starts the rss-import-background function with 14 minutes. This route runs in a
// synchronous function bound by Netlify's 60 second limit, so the job keeps its default budget
// here: no feed is started after 50 seconds, and the rest are left for the next run and counted.
// The work is runRssJob in src/lib/jobs/rss.ts.

import { cronUnauthorized, isCronAuthorized } from '@/lib/cron/auth';
import { runRssJob } from '@/lib/jobs/rss';
import { jobResponse } from '@/lib/jobs/types';
import { createAdminClient } from '@/lib/supabase/admin';

export const runtime = 'nodejs';
/** Netlify's limit for a synchronous function; the job's budget leaves room inside it. */
export const maxDuration = 60;

export async function GET(request: Request): Promise<Response> {
  if (!isCronAuthorized(request)) return cronUnauthorized();
  return jobResponse(await runRssJob({ admin: createAdminClient() }));
}

// GET /api/cron/admin-digest: the weekly admin digest of new claims and RSS imports (SPEC 8.3),
// run by hand with the CRON_SECRET bearer header or in local development. On Netlify the schedule
// is the cron-admin-digest function (Monday at 15:00 UTC), which starts the
// admin-digest-background function. This route runs in a synchronous function bound by Netlify's
// 60 second limit, which the digest fits. The work is runAdminDigestJob in
// src/lib/jobs/admin-digest.ts.

import { cronUnauthorized, isCronAuthorized } from '@/lib/cron/auth';
import { runAdminDigestJob } from '@/lib/jobs/admin-digest';
import { jobResponse } from '@/lib/jobs/types';
import { createAdminClient } from '@/lib/supabase/admin';

export const runtime = 'nodejs';

export async function GET(request: Request): Promise<Response> {
  if (!isCronAuthorized(request)) return cronUnauthorized();
  return jobResponse(await runAdminDigestJob({ admin: createAdminClient() }));
}

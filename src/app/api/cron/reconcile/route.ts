// GET /api/cron/reconcile: the nightly reconcile of organizations.featured and prune of processed
// Stripe event ids (SPEC 8.2), run by hand with the CRON_SECRET bearer header or in local
// development. On Netlify the schedule is the cron-reconcile function, which starts the
// reconcile-background function. This route runs in a synchronous function bound by Netlify's 60
// second limit, which the reconcile fits. The work is runReconcileJob in src/lib/jobs/reconcile.ts.

import { cronUnauthorized, isCronAuthorized } from '@/lib/cron/auth';
import { runReconcileJob } from '@/lib/jobs/reconcile';
import { jobResponse } from '@/lib/jobs/types';
import { createAdminClient } from '@/lib/supabase/admin';

export const runtime = 'nodejs';

export async function GET(request: Request): Promise<Response> {
  if (!isCronAuthorized(request)) return cronUnauthorized();
  return jobResponse(await runReconcileJob({ admin: createAdminClient() }));
}

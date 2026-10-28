// The weekly admin digest (SPEC 8.3) as a Netlify background function, started by
// cron-admin-digest. The recipient's address stays out of the job's answer and so out of the log.

import type { Config, Context } from '@netlify/functions';

import { runAdminDigestJob } from '@/lib/jobs/admin-digest';

import { runBackgroundJob } from './_shared/background';

export default async function adminDigestBackground(
  request: Request,
  context: Context,
): Promise<Response> {
  return runBackgroundJob('admin-digest-background', request, context, (admin) =>
    runAdminDigestJob({ admin }),
  );
}

export const config: Config = { background: true };

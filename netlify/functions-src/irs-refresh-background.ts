// The monthly IRS refresh (SPEC 7.4) as a Netlify background function, started by
// cron-irs-refresh and by the admin Data screen's Run the IRS refresh now. The download and the
// writes take minutes, which a background function's 15 minutes allow. The file goes to the
// system's temporary directory, the one writable place in a function. A start from the Data screen
// sends the id of the run row it claimed as { "runId": "<uuid>" }; a scheduled start sends no body,
// and the job claims its own row or answers 409 while another refresh is running.

import type { Config, Context } from '@netlify/functions';

import { irsRefreshRunIdFrom, runIrsRefreshJob } from '@/lib/jobs/irs-refresh';

import { runBackgroundJob } from './_shared/background';

export default async function irsRefreshBackground(
  request: Request,
  context: Context,
): Promise<Response> {
  return runBackgroundJob('irs-refresh-background', request, context, async (admin, received) =>
    runIrsRefreshJob({ admin, runId: await irsRefreshRunIdFrom(received) }),
  );
}

export const config: Config = { background: true };

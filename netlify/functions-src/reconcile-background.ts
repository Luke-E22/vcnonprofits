// The nightly Featured reconcile and Stripe event prune (SPEC 8.2) as a Netlify background
// function, started by cron-reconcile.

import type { Config, Context } from '@netlify/functions';

import { runReconcileJob } from '@/lib/jobs/reconcile';

import { runBackgroundJob } from './_shared/background';

export default async function reconcileBackground(
  request: Request,
  context: Context,
): Promise<Response> {
  return runBackgroundJob('reconcile-background', request, context, (admin) =>
    runReconcileJob({ admin }),
  );
}

export const config: Config = { background: true };

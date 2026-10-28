// The nightly Featured reconcile and Stripe event prune (SPEC 8.2): every day at 10:15 UTC. Netlify runs it on the
// published production deploy only, and it only starts reconcile-background, where the work is.

import type { Config, Context } from '@netlify/functions';

import { startBackgroundFunction } from './_shared/trigger';

export default async function cronReconcile(
  _request: Request,
  context: Context,
): Promise<Response> {
  return startBackgroundFunction('reconcile-background', context);
}

export const config: Config = { schedule: '15 10 * * *' };

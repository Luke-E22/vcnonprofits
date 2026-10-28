// The monthly IRS refresh (SPEC 7.4): the 2nd of every month at 11:30 UTC. Netlify runs it on the
// published production deploy only, and it only starts irs-refresh-background, where the work is.

import type { Config, Context } from '@netlify/functions';

import { startBackgroundFunction } from './_shared/trigger';

export default async function cronIrsRefresh(
  _request: Request,
  context: Context,
): Promise<Response> {
  return startBackgroundFunction('irs-refresh-background', context);
}

export const config: Config = { schedule: '30 11 2 * *' };

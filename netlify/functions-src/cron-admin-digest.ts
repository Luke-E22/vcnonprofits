// The weekly admin digest (SPEC 8.3): every Monday at 15:00 UTC. Netlify runs it on the
// published production deploy only, and it only starts admin-digest-background, where the work is.

import type { Config, Context } from '@netlify/functions';

import { startBackgroundFunction } from './_shared/trigger';

export default async function cronAdminDigest(
  _request: Request,
  context: Context,
): Promise<Response> {
  return startBackgroundFunction('admin-digest-background', context);
}

export const config: Config = { schedule: '0 15 * * 1' };

// The hourly RSS import (SPEC 9): every hour at 17 minutes past, UTC. Netlify runs it on the
// published production deploy only, and it only starts rss-import-background, where the work is.

import type { Config, Context } from '@netlify/functions';

import { startBackgroundFunction } from './_shared/trigger';

export default async function cronRss(_request: Request, context: Context): Promise<Response> {
  return startBackgroundFunction('rss-import-background', context);
}

export const config: Config = { schedule: '17 * * * *' };

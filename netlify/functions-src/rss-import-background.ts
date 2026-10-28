// The hourly RSS import (SPEC 9) as a Netlify background function, started by cron-rss. It runs
// the same job as /api/cron/rss with 14 minutes to start feeds instead of 50 seconds.

import type { Config, Context } from '@netlify/functions';

import { RSS_BACKGROUND_TIME_BUDGET_MS, runRssJob } from '@/lib/jobs/rss';

import { runBackgroundJob } from './_shared/background';

export default async function rssImportBackground(
  request: Request,
  context: Context,
): Promise<Response> {
  return runBackgroundJob('rss-import-background', request, context, (admin) =>
    runRssJob({ admin, timeBudgetMs: RSS_BACKGROUND_TIME_BUDGET_MS }),
  );
}

export const config: Config = { background: true };

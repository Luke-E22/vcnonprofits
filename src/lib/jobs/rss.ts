// The hourly RSS import job (SPEC 9). On Netlify the scheduled function cron-rss starts the
// rss-import-background function, which runs this job with RSS_BACKGROUND_TIME_BUDGET_MS. The
// route /api/cron/rss runs it for a manual run or in local development with the default
// RSS_ROUTE_TIME_BUDGET_MS, inside the 60 second limit of a synchronous function. Either way the
// run stops starting feeds when its budget is spent and reports how many it left for the next run.

import 'server-only';

import {
  RSS_BACKGROUND_TIME_BUDGET_MS,
  RSS_ROUTE_TIME_BUDGET_MS,
  runRssImport,
  type RssCronOptions,
} from './rss-import';
import { errorMessage, supabaseNotConfigured, type JobDeps, type JobResult } from './types';

export { RSS_BACKGROUND_TIME_BUDGET_MS, RSS_ROUTE_TIME_BUDGET_MS };

export interface RssJobOptions extends JobDeps {
  /** No feed is started once this much of the run has passed; RSS_ROUTE_TIME_BUDGET_MS by default. */
  timeBudgetMs?: number;
  /** Passed to fetchFeed; tests inject fetch and the host lookup here. */
  fetchOptions?: RssCronOptions['fetchOptions'];
  send?: RssCronOptions['send'];
  feedsPerRun?: number;
}

/**
 * Run the RSS import. 200 with the counts, the budget, how many feeds were left for the next run
 * (deferred, and deferredByTimeBudget for the part the budget left) and the run time; 503 without
 * Supabase; 500 when the feed list cannot be read.
 */
export async function runRssJob(options: RssJobOptions): Promise<JobResult> {
  const env = options.env ?? process.env;
  const now = options.now ?? (() => new Date());
  const log = options.log ?? ((line: string) => console.log(`[rss-import] ${line}`));
  if (!options.admin) return supabaseNotConfigured('the RSS import', env);

  const timeBudgetMs = options.timeBudgetMs ?? RSS_ROUTE_TIME_BUDGET_MS;
  try {
    const result = await runRssImport({
      admin: options.admin,
      now,
      log,
      timeBudgetMs,
      ...(options.fetchOptions ? { fetchOptions: options.fetchOptions } : {}),
      ...(options.send ? { send: options.send } : {}),
      ...(options.feedsPerRun !== undefined ? { feedsPerRun: options.feedsPerRun } : {}),
    });
    return {
      status: 200,
      body: { ok: true, ...result, timeBudgetMs, ranAt: now().toISOString() },
    };
  } catch (error) {
    const message = errorMessage(error);
    console.error(`[rss-import] failed: ${message}`);
    return { status: 500, body: { ok: false, error: message } };
  }
}

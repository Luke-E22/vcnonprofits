// The nightly reconcile job: organizations.featured through the reconcile_featured() SQL function
// (SPEC 8.2). Memberships past the 14 day grace need nothing else here: posting is refused by the
// news_items policies and Featured is removed by the same function. The same run prunes the
// processed Stripe event ids the webhook keeps in the settings table once they are older than
// Stripe's retry window, so the table does not grow for the life of the site.
//
// On Netlify the scheduled function cron-reconcile starts the reconcile-background function, which
// runs this job; /api/cron/reconcile runs it by hand or in local development.

import 'server-only';

import { withinGrace } from '@/lib/stripe/featured';
import { EVENT_KEY_PREFIX } from '@/lib/stripe/store';
import type { AdminSupabaseClient } from '@/lib/supabase/admin';

import { errorMessage, supabaseNotConfigured, type JobDeps, type JobResult } from './types';

/**
 * Stripe retries a failed delivery for up to three days; a recorded event id older than this is
 * never asked about again, except by a resend from the Dashboard, which is an operator's choice.
 */
export const EVENT_RETENTION_DAYS = 7;

const DAY_MS = 24 * 60 * 60 * 1000;

function failed(error: string): JobResult {
  return { status: 500, body: { ok: false, error } };
}

/**
 * Run the reconcile. 200 with how many organizations changed Featured, the past due memberships
 * inside and past the grace, and the Stripe event ids pruned; 503 without Supabase; 500 when a
 * step fails, naming it.
 */
export async function runReconcileJob(options: JobDeps): Promise<JobResult> {
  const env = options.env ?? process.env;
  const now = (options.now ?? (() => new Date()))();
  const admin = options.admin;
  if (!admin) return supabaseNotConfigured('the Featured reconcile', env);
  try {
    return await reconcile(admin, now);
  } catch (error) {
    return failed(`The reconcile failed: ${errorMessage(error)}`);
  }
}

async function reconcile(admin: AdminSupabaseClient, now: Date): Promise<JobResult> {
  const { data: featuredChanged, error } = await admin.rpc('reconcile_featured');
  if (error) return failed(`reconcile_featured failed: ${error.message}`);

  const { data: pastDue, error: pastDueError } = await admin
    .from('memberships')
    .select('status, featured_addon, status_changed_at')
    .eq('status', 'past_due');
  if (pastDueError) return failed(`Could not count past due memberships: ${pastDueError.message}`);

  const cutoff = new Date(now.getTime() - EVENT_RETENTION_DAYS * DAY_MS);
  const { count: eventsPruned, error: pruneError } = await admin
    .from('settings')
    .delete({ count: 'exact' })
    .like('key', `${EVENT_KEY_PREFIX}%`)
    .lt('created_at', cutoff.toISOString());
  if (pruneError) return failed(`Could not prune processed Stripe events: ${pruneError.message}`);

  const rows = pastDue ?? [];
  const pastDueInGrace = rows.filter((row) => withinGrace(row, now)).length;
  return {
    status: 200,
    body: {
      ok: true,
      featuredChanged: featuredChanged ?? 0,
      pastDueInGrace,
      pastDuePastGrace: rows.length - pastDueInGrace,
      eventsPruned: eventsPruned ?? 0,
      ranAt: now.toISOString(),
    },
  };
}

// GET /api/cron/reconcile: the nightly reconcile of organizations.featured (SPEC 8.2), through the
// reconcile_featured() SQL function. Memberships past the 14 day grace need nothing else here:
// posting is refused by the news_items policies and Featured is removed by the same function.
// The same run prunes the processed Stripe event ids the webhook keeps in the settings table once
// they are older than Stripe's retry window, so the table does not grow for the life of the site.

import { cronUnauthorized, isCronAuthorized } from '@/lib/cron/auth';
import { withinGrace } from '@/lib/stripe/featured';
import { EVENT_KEY_PREFIX } from '@/lib/stripe/store';
import { createAdminClient } from '@/lib/supabase/admin';

export const runtime = 'nodejs';

/**
 * Stripe retries a failed delivery for up to three days; a recorded event id older than this is
 * never asked about again, except by a resend from the Dashboard, which is an operator's choice.
 */
export const EVENT_RETENTION_DAYS = 7;

export async function GET(request: Request): Promise<Response> {
  if (!isCronAuthorized(request)) return cronUnauthorized();

  const admin = createAdminClient();
  if (!admin) {
    return Response.json({ error: 'Supabase is not configured' }, { status: 503 });
  }

  const { data: featuredChanged, error } = await admin.rpc('reconcile_featured');
  if (error) {
    return Response.json({ error: `reconcile_featured failed: ${error.message}` }, { status: 500 });
  }

  const { data: pastDue, error: pastDueError } = await admin
    .from('memberships')
    .select('status, featured_addon, status_changed_at')
    .eq('status', 'past_due');
  if (pastDueError) {
    return Response.json(
      { error: `Could not count past due memberships: ${pastDueError.message}` },
      { status: 500 },
    );
  }

  const now = new Date();
  const cutoff = new Date(now.getTime() - EVENT_RETENTION_DAYS * 24 * 60 * 60 * 1000);
  const { count: eventsPruned, error: pruneError } = await admin
    .from('settings')
    .delete({ count: 'exact' })
    .like('key', `${EVENT_KEY_PREFIX}%`)
    .lt('created_at', cutoff.toISOString());
  if (pruneError) {
    return Response.json(
      { error: `Could not prune processed Stripe events: ${pruneError.message}` },
      { status: 500 },
    );
  }

  const rows = pastDue ?? [];
  const pastDueInGrace = rows.filter((row) => withinGrace(row, now)).length;
  return Response.json({
    ok: true,
    featuredChanged: featuredChanged ?? 0,
    pastDueInGrace,
    pastDuePastGrace: rows.length - pastDueInGrace,
    eventsPruned: eventsPruned ?? 0,
    ranAt: now.toISOString(),
  });
}

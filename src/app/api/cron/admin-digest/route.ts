// GET /api/cron/admin-digest: the weekly admin digest of new claims and RSS imports (SPEC 8.3),
// scheduled in vercel.json for Monday at 15:00 UTC. The read and the send are sendAdminDigest in
// src/lib/admin/digest.ts. A digest that was sent, or skipped because no admin address is set yet
// ([CONFIRM] SPEC 8.3 and 14 item 8) or no Resend key is configured, answers 200 with the reason; a
// failed email or a failed read answers 500 so the run shows as failed in the Vercel logs.

import { sendAdminDigest } from '@/lib/admin/digest';
import { cronUnauthorized, isCronAuthorized } from '@/lib/cron/auth';
import { createAdminClient } from '@/lib/supabase/admin';

export const runtime = 'nodejs';

export async function GET(request: Request): Promise<Response> {
  if (!isCronAuthorized(request)) return cronUnauthorized();

  const admin = createAdminClient();
  if (!admin) {
    return Response.json({ error: 'Supabase is not configured' }, { status: 503 });
  }

  const ranAt = new Date();
  try {
    const outcome = await sendAdminDigest(admin, { now: ranAt });
    const counts = { claims: outcome.claims, feeds: outcome.feeds, ranAt: ranAt.toISOString() };
    if (outcome.status === 'failed') {
      return Response.json(
        { ok: false, status: 'failed', error: outcome.error, ...counts },
        { status: 500 },
      );
    }
    if (outcome.status === 'skipped') {
      return Response.json({ ok: true, status: 'skipped', reason: outcome.reason, ...counts });
    }
    // The recipient's address stays out of the response, and so out of the cron logs.
    return Response.json({ ok: true, status: 'sent', ...counts });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return Response.json(
      { ok: false, status: 'failed', error: message, ranAt: ranAt.toISOString() },
      { status: 500 },
    );
  }
}

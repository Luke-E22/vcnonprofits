// GET /api/cron/rss: the hourly import of member RSS feeds (SPEC 3, 9). Vercel Cron calls it with
// the CRON_SECRET bearer header (vercel.json). The work is in import-feeds.ts; this handler checks
// the secret, needs the service role client, and turns every outcome into a JSON response.

import { cronUnauthorized, isCronAuthorized } from '@/lib/cron/auth';
import { createAdminClient } from '@/lib/supabase/admin';

import { runRssImport } from './import-feeds';

export const runtime = 'nodejs';
export const maxDuration = 300;

export async function GET(request: Request): Promise<Response> {
  if (!isCronAuthorized(request)) return cronUnauthorized();

  try {
    const admin = createAdminClient();
    if (!admin) {
      return Response.json(
        {
          error:
            'Supabase is not configured. Set NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY before the RSS import can run.',
        },
        { status: 503 },
      );
    }
    const result = await runRssImport({ admin });
    return Response.json({ ok: true, ...result, ranAt: new Date().toISOString() });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    console.error(`[cron/rss] failed: ${message}`);
    return Response.json({ ok: false, error: message }, { status: 500 });
  }
}

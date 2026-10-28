// Monthly IRS refresh (SPEC 3, 7.4): Vercel Cron calls this with the CRON_SECRET bearer header,
// the handler re-pulls the EO BMF California file, upserts the county's organizations, marks the
// ones that left the file unknown, emails the member of every claimed profile that was hidden
// (SPEC 12, through notifyHiddenProfile in src/lib/irs/notify.ts) and returns the counts. The run
// streams a 35 MB file and writes a few thousand rows in batches, so it is allowed the five minutes
// below. A failed or refused run is recorded in import_logs by runImport before the 500 goes back.
// The refresh never writes admin_hidden or merged_into, so an admin hide or merge outlives it.

import os from 'node:os';
import path from 'node:path';

import { cronUnauthorized, isCronAuthorized } from '@/lib/cron/auth';
import { notifyHiddenProfile } from '@/lib/irs/notify';
import { runImport, SupabaseImportStore } from '@/lib/irs/run-import';
import { createAdminClient } from '@/lib/supabase/admin';

export const maxDuration = 300;

/** The only writable place on Vercel; the file is downloaded fresh on every run. */
const CACHE_DIR = path.join(os.tmpdir(), 'vcn-irs');

export async function GET(request: Request) {
  if (!isCronAuthorized(request)) return cronUnauthorized();

  const supabase = createAdminClient();
  if (!supabase) {
    return Response.json(
      {
        error:
          'Supabase is not configured. Set NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY before the IRS refresh can run.',
      },
      { status: 503 },
    );
  }

  try {
    const result = await runImport({
      mode: 'refresh',
      dryRun: false,
      fresh: true,
      cacheDir: CACHE_DIR,
      fixturesDir: path.join(CACHE_DIR, 'fixtures'),
      store: new SupabaseImportStore(supabase),
      log: (line) => console.log(`[irs-refresh] ${line}`),
      now: new Date(),
      notify: notifyHiddenProfile,
    });
    return Response.json({
      ok: true,
      asOf: result.asOf,
      counts: result.counts,
      rowsRead: result.rowsRead,
      kept: result.kept,
      hidden: result.hidden.length,
      organizationsCount: result.summary.total,
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    console.error(`[irs-refresh] failed: ${message}`);
    return Response.json({ ok: false, error: message }, { status: 500 });
  }
}

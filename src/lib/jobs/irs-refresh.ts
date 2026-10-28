// The monthly IRS refresh job (SPEC 3, 7.4): re-pull the EO BMF California file, upsert the
// county's organizations, mark the ones that left the file unknown, email the member of every
// claimed profile that was hidden (SPEC 12, through notifyHiddenProfile in src/lib/irs/notify.ts)
// and report the counts. A failed or refused run is recorded in import_logs by runImport before
// the 500 goes back. The refresh never writes admin_hidden or merged_into, so an admin hide or
// merge outlives it.
//
// The run streams a 35 MB file and writes a few thousand rows in batches. On Netlify the scheduled
// function cron-irs-refresh, and the admin Data screen's Run the IRS refresh now, start the
// irs-refresh-background function, which runs this job with 15 minutes. /api/cron/irs-refresh runs
// it too, for local development, where nothing stops it; on a Netlify deploy that route is bound by
// the 60 second limit of a synchronous function, which a refresh does not fit.
//
// One refresh at a time. Two runs side by side would read the same starting state and could send
// the same SPEC 12 notice twice, and a background start answers at once, so a second click on the
// Data screen is easy. Before it starts, a refresh writes an unfinished import_logs row (source
// irs_bmf, no finished_at, IRS_REFRESH_RUNNING_NOTE) and removes it when it ends, after runImport
// has written the row with the counts. While such a row younger than
// IRS_REFRESH_RUNNING_WINDOW_MS exists, another start is refused. The Data screen claims the row
// before it starts the background function and passes its id in the request body; a run started
// by the schedule or the route claims its own.

import 'server-only';

import os from 'node:os';
import path from 'node:path';

import { notifyHiddenProfile } from '@/lib/irs/notify';
import { runImport, SupabaseImportStore, type RunImportOptions } from '@/lib/irs/run-import';
import type { AdminSupabaseClient } from '@/lib/supabase/admin';

import { errorMessage, supabaseNotConfigured, type JobDeps, type JobResult } from './types';

/**
 * How long an unfinished run row keeps another refresh from starting: the background function's
 * 15 minutes and a margin. An older one belongs to a run that stopped before it finished.
 */
export const IRS_REFRESH_RUNNING_WINDOW_MS = 20 * 60 * 1000;

/** The import_logs source of a refresh, the one runImport writes. */
export const IRS_REFRESH_SOURCE = 'irs_bmf';

/** The note on the import_logs row that marks a refresh as running, shown on the Data screen. */
export const IRS_REFRESH_RUNNING_NOTE =
  'Running. A row with the counts replaces this one when the run finishes. If this row is still here after 20 minutes, the run stopped before it finished.';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** A claim on the next refresh: this run's row, or the start of the run already going. */
export type IrsRefreshClaim =
  { status: 'claimed'; runId: string } | { status: 'running'; startedAt: string };

interface RunningRow {
  id: string;
  started_at: string;
}

/** The unfinished refresh rows younger than the window, oldest first. */
async function runningRows(admin: AdminSupabaseClient, now: Date): Promise<RunningRow[]> {
  const since = new Date(now.getTime() - IRS_REFRESH_RUNNING_WINDOW_MS).toISOString();
  const { data, error } = await admin
    .from('import_logs')
    .select('id, started_at')
    .eq('source', IRS_REFRESH_SOURCE)
    .is('finished_at', null)
    .gte('started_at', since)
    .order('started_at', { ascending: true })
    .order('id', { ascending: true });
  if (error) throw new Error(`Could not read the import log: ${error.message}`);
  return (data ?? []) as RunningRow[];
}

/**
 * Claim the next refresh: refuse while another is running, otherwise write this run's unfinished
 * row. Two starts in the same moment can both find nothing and both write a row; the older row
 * keeps its claim and the other start removes its own. Throws when the import log cannot be read
 * or written.
 */
export async function claimIrsRefresh(
  admin: AdminSupabaseClient,
  now: Date,
): Promise<IrsRefreshClaim> {
  const before = await runningRows(admin, now);
  if (before.length > 0) return { status: 'running', startedAt: before[0].started_at };

  const { data, error } = await admin
    .from('import_logs')
    .insert({
      source: IRS_REFRESH_SOURCE,
      started_at: now.toISOString(),
      finished_at: null,
      note: IRS_REFRESH_RUNNING_NOTE,
    })
    .select('id')
    .single();
  const runId = (data as { id?: unknown } | null)?.id;
  if (error || typeof runId !== 'string') {
    throw new Error(`Could not write to the import log: ${error?.message ?? 'no row came back'}`);
  }

  const first = (await runningRows(admin, now))[0];
  if (first && first.id !== runId) {
    await releaseIrsRefresh(admin, runId);
    return { status: 'running', startedAt: first.started_at };
  }
  return { status: 'claimed', runId };
}

/**
 * Remove a run's unfinished row. Only an unfinished refresh row matches, so a finished row with
 * counts is never removed. Throws when the import log cannot be written.
 */
export async function releaseIrsRefresh(admin: AdminSupabaseClient, runId: string): Promise<void> {
  const { error } = await admin
    .from('import_logs')
    .delete()
    .eq('id', runId)
    .eq('source', IRS_REFRESH_SOURCE)
    .is('finished_at', null);
  if (error)
    throw new Error(`Could not remove the running row from the import log: ${error.message}`);
}

/**
 * The run row id the Data screen sends in the background function's body as { "runId": "<uuid>" },
 * or undefined for a scheduled start, which sends none, and for anything else.
 */
export async function irsRefreshRunIdFrom(request: Request): Promise<string | undefined> {
  let body: unknown;
  try {
    body = JSON.parse(await request.text());
  } catch {
    return undefined;
  }
  const runId = (body as { runId?: unknown } | null)?.runId;
  return typeof runId === 'string' && UUID.test(runId) ? runId : undefined;
}

/** The system's temporary directory, the writable place in a function; downloaded fresh each run. */
export const IRS_CACHE_DIR = path.join(os.tmpdir(), 'vcn-irs');

export interface IrsRefreshOptionsInput {
  now: Date;
  log: (line: string) => void;
  fetchImpl?: typeof fetch;
  cacheDir?: string;
}

/**
 * The runImport options of a refresh, the same for the job and the admin Data screen's inline run
 * in local development (src/lib/admin/imports.ts): a fresh download, the Supabase store and the
 * SPEC 12 notice to the member of every profile it hides.
 */
export function irsRefreshImportOptions(
  admin: AdminSupabaseClient,
  input: IrsRefreshOptionsInput,
): RunImportOptions {
  const cacheDir = input.cacheDir ?? IRS_CACHE_DIR;
  return {
    mode: 'refresh',
    dryRun: false,
    fresh: true,
    cacheDir,
    fixturesDir: path.join(cacheDir, 'fixtures'),
    store: new SupabaseImportStore(admin),
    log: input.log,
    now: input.now,
    notify: notifyHiddenProfile,
    ...(input.fetchImpl ? { fetchImpl: input.fetchImpl } : {}),
  };
}

export interface IrsRefreshJobOptions extends JobDeps {
  /** Downloads the IRS file; the global fetch by default. */
  fetch?: typeof fetch;
  /** Where the file is downloaded; IRS_CACHE_DIR by default. */
  cacheDir?: string;
  /**
   * The run row the Data screen claimed before it started the background function. Without one
   * the job claims its own and answers 409 while another refresh is running.
   */
  runId?: string;
}

/**
 * Run the IRS refresh. 200 with the counts; 503 without Supabase; 409 while another refresh is
 * running; 500 when it fails or is refused. The run row is removed when the run ends, whatever
 * the answer.
 */
export async function runIrsRefreshJob(options: IrsRefreshJobOptions): Promise<JobResult> {
  const env = options.env ?? process.env;
  const now = options.now ?? (() => new Date());
  const log = options.log ?? ((line: string) => console.log(`[irs-refresh] ${line}`));
  if (!options.admin) return supabaseNotConfigured('the IRS refresh', env);
  const admin = options.admin;
  const startedAt = now();

  let runId = options.runId;
  if (!runId) {
    let claim: IrsRefreshClaim;
    try {
      claim = await claimIrsRefresh(admin, startedAt);
    } catch (error) {
      const message = errorMessage(error);
      console.error(`[irs-refresh] not started: ${message}`);
      return { status: 500, body: { ok: false, error: message } };
    }
    if (claim.status === 'running') {
      return {
        status: 409,
        body: {
          ok: false,
          error: `Another refresh, started at ${claim.startedAt}, is still running. This one did not start.`,
          runningSince: claim.startedAt,
        },
      };
    }
    runId = claim.runId;
  }

  try {
    const result = await runImport(
      irsRefreshImportOptions(admin, {
        now: startedAt,
        log,
        ...(options.fetch ? { fetchImpl: options.fetch } : {}),
        ...(options.cacheDir ? { cacheDir: options.cacheDir } : {}),
      }),
    );
    return {
      status: 200,
      body: {
        ok: true,
        asOf: result.asOf,
        counts: result.counts,
        rowsRead: result.rowsRead,
        kept: result.kept,
        hidden: result.hidden.length,
        organizationsCount: result.summary.total,
      },
    };
  } catch (error) {
    const message = errorMessage(error);
    console.error(`[irs-refresh] failed: ${message}`);
    return { status: 500, body: { ok: false, error: message } };
  } finally {
    try {
      await releaseIrsRefresh(admin, runId);
    } catch (error) {
      console.error(`[irs-refresh] ${errorMessage(error)}`);
    }
  }
}

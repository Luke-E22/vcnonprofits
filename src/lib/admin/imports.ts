// The Data screen (SPEC 5.12, 7.4): the import log, the rows waiting in import_review, and the
// manual IRS refresh. On a Netlify deploy the refresh does not fit the 60 second limit of the
// server action, so Run the IRS refresh now starts the irs-refresh-background function, which runs
// the monthly job (src/lib/jobs/irs-refresh.ts) with 15 minutes; its counts reach the import log
// when it finishes. Before it starts the function, the action claims the run with an unfinished
// import_logs row (claimIrsRefresh in src/lib/jobs/irs-refresh.ts), so the log shows the run while
// it goes and a second click is refused instead of starting a second refresh. In local development
// the action runs the refresh inline with the same options and the same SPEC 12 notice to the
// member of every profile it hides.

import 'server-only';

import { deployContext } from '@/lib/env/deploy';
import type { FilingRunCounts } from '@/lib/irs/filings/enrich';
import { runImport, type ImportCounts, type RunImportResult } from '@/lib/irs/run-import';
import {
  claimIrsRefresh,
  irsRefreshImportOptions,
  releaseIrsRefresh,
  type IrsRefreshClaim,
} from '@/lib/jobs/irs-refresh';
import { errorMessage } from '@/lib/jobs/types';
import type { AdminSupabaseClient } from '@/lib/supabase/admin';
import type { ImportLog, ImportReview } from '@/lib/supabase/types';

export const IMPORT_LOG_LIMIT = 10;
export const REVIEW_PAGE_SIZE = 100;

export async function listImportLogs(admin: AdminSupabaseClient): Promise<ImportLog[]> {
  const { data, error } = await admin
    .from('import_logs')
    .select('*')
    .order('started_at', { ascending: false })
    .limit(IMPORT_LOG_LIMIT);
  if (error) throw new Error(`Could not read the import log: ${error.message}`);
  return (data ?? []) as ImportLog[];
}

export async function listPendingReviews(
  admin: AdminSupabaseClient,
  page: number,
): Promise<{ rows: ImportReview[]; total: number }> {
  const from = (page - 1) * REVIEW_PAGE_SIZE;
  const { data, error, count, status } = await admin
    .from('import_review')
    .select('*', { count: 'exact' })
    .eq('resolved', false)
    .order('created_at', { ascending: true })
    .order('id', { ascending: true })
    .range(from, from + REVIEW_PAGE_SIZE - 1);
  if (error) {
    if (error.code === 'PGRST103' || status === 416) return { rows: [], total: 0 };
    throw new Error(`Could not read the review rows: ${error.message}`);
  }
  return { rows: (data ?? []) as ImportReview[], total: count ?? 0 };
}

/**
 * The counts an import_logs row carries, as labeled lines: the IRS refresh in the order SPEC 7.4
 * names them, then the IRS filing import. A row carries only its own run's keys.
 */
export const COUNT_LABELS: ReadonlyArray<[keyof ImportCounts | keyof FilingRunCounts, string]> = [
  ['new', 'New'],
  ['updated', 'Updated'],
  ['dropped', 'Dropped'],
  ['reviewed', 'Sent to review'],
  ['skipped_subsection', 'Skipped by subsection'],
  ['revoked', 'Revoked'],
  ['notified', 'Members emailed'],
  ['examined', 'Organizations examined'],
  ['with_filing', 'With a filing'],
  ['missions', 'Missions'],
  ['descriptions', 'Descriptions'],
  ['websites', 'Websites'],
  ['donate_links', 'Donate links'],
  ['websites_retracted', 'Websites taken back'],
  ['donate_links_retracted', 'Donate links taken back'],
  ['vectors_changed', 'Vectors changed'],
  ['skipped_claimed', 'Skipped as claimed'],
  ['skipped_edited', 'Skipped as edited'],
  ['sites_rejected', 'Sites rejected'],
  ['failed', 'Failed'],
];

/** Labeled count lines from an import_logs.counts value; unknown or missing keys are skipped. */
export function countLines(counts: unknown): string[] {
  if (!counts || typeof counts !== 'object' || Array.isArray(counts)) return [];
  const record = counts as Record<string, unknown>;
  return COUNT_LABELS.filter(([key]) => typeof record[key] === 'number').map(
    ([key, label]) => `${label}: ${(record[key] as number).toLocaleString('en-US')}`,
  );
}

/** The monthly refresh, run now and inline: the same options the job passes to runImport. */
export async function runIrsRefresh(admin: AdminSupabaseClient): Promise<RunImportResult> {
  return runImport(
    irsRefreshImportOptions(admin, {
      now: new Date(),
      log: (line) => console.log(`[admin irs-refresh] ${line}`),
    }),
  );
}

/** Where the background refresh is started, on the site that serves the Data screen. */
export const IRS_REFRESH_FUNCTION_PATH = '/.netlify/functions/irs-refresh-background';

/** How long the start may take; Netlify answers a background invocation at once. */
export const IRS_REFRESH_START_TIMEOUT_MS = 10_000;

/**
 * True on a Netlify deploy, production or preview, where Run the IRS refresh now starts the
 * background function; false in local development, where it runs the refresh inline.
 */
export function irsRefreshRunsInBackground(): boolean {
  return deployContext() !== 'development';
}

export type IrsRefreshStart =
  | { status: 'started' }
  | { status: 'running'; startedAt: string }
  /** No answer in time: the run may have started, and its row stays. */
  | { status: 'unconfirmed' }
  | { status: 'failed'; reason: string };

export interface IrsRefreshStartOptions {
  /** The service role client, for the run row in import_logs. */
  admin: AdminSupabaseClient;
  /** The site origin; the background function lives on the same deploy as the site. */
  siteUrl: string;
  /** The bearer secret the function checks; CRON_SECRET by default. */
  secret?: string;
  fetchImpl?: typeof fetch;
  /** The clock for the run row; new Date() by default. */
  now?: Date;
}

/**
 * Start the irs-refresh-background function with the CRON_SECRET bearer header. First the run is
 * claimed with an unfinished import_logs row, and 'running' comes back while another refresh
 * holds one. The row's id goes in the body, so the function runs under that claim and removes the
 * row when it ends; when the start fails, the row is removed here. Netlify answers 202 at once and
 * the refresh runs for up to 15 minutes; a 2xx answer is a start. The secret goes only to the
 * configured site address, and a redirect is reported rather than followed.
 */
export async function startIrsRefreshInBackground(
  options: IrsRefreshStartOptions,
): Promise<IrsRefreshStart> {
  const secret = options.secret ?? process.env.CRON_SECRET;
  if (!secret) {
    return {
      status: 'failed',
      reason: 'CRON_SECRET is not set, so the background refresh cannot be started.',
    };
  }

  let claim: IrsRefreshClaim;
  try {
    claim = await claimIrsRefresh(options.admin, options.now ?? new Date());
  } catch (error) {
    return { status: 'failed', reason: errorMessage(error) };
  }
  if (claim.status === 'running') return claim;
  const { runId } = claim;

  const notStarted = async (reason: string): Promise<IrsRefreshStart> => {
    try {
      await releaseIrsRefresh(options.admin, runId);
    } catch (error) {
      console.error(`[admin irs-refresh] ${errorMessage(error)}`);
    }
    return { status: 'failed', reason };
  };

  const fetchImpl = options.fetchImpl ?? fetch;
  let response: Response;
  try {
    response = await fetchImpl(new URL(IRS_REFRESH_FUNCTION_PATH, options.siteUrl), {
      method: 'POST',
      headers: { authorization: `Bearer ${secret}`, 'content-type': 'application/json' },
      body: JSON.stringify({ runId }),
      redirect: 'manual',
      signal: AbortSignal.timeout(IRS_REFRESH_START_TIMEOUT_MS),
    });
  } catch (error) {
    // No answer in time is not a refusal: Netlify may have started the run, so its row stays and
    // keeps a second start away until the run ends or the window passes.
    if ((error as { name?: unknown } | null)?.name === 'TimeoutError') {
      return { status: 'unconfirmed' };
    }
    const message = error instanceof Error ? error.message : String(error);
    return notStarted(`The background function could not be reached: ${message}`);
  }
  if (response.status < 200 || response.status > 299) {
    return notStarted(`The background function answered ${response.status}.`);
  }
  return { status: 'started' };
}

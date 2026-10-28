// The Data screen (SPEC 5.12, 7.4): the import log, the rows waiting in import_review, and the
// manual IRS refresh, which runs what the monthly cron runs (src/app/api/cron/irs-refresh) with the
// same options and the same SPEC 12 notice to the member of every profile it hides.

import 'server-only';

import os from 'node:os';
import path from 'node:path';

import { organizationRevoked, sendEmail } from '@/lib/email';
import {
  runImport,
  SupabaseImportStore,
  type HiddenOrganization,
  type ImportCounts,
  type RunImportResult,
} from '@/lib/irs/run-import';
import type { AdminSupabaseClient } from '@/lib/supabase/admin';
import type { ImportLog, ImportReview } from '@/lib/supabase/types';

export const IMPORT_LOG_LIMIT = 10;
export const REVIEW_PAGE_SIZE = 100;

/** The only writable place on Vercel, as in the cron route. */
const CACHE_DIR = path.join(os.tmpdir(), 'vcn-irs');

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

/** The counts an import_logs row carries, as labeled lines, in the order SPEC 7.4 names them. */
export const COUNT_LABELS: ReadonlyArray<[keyof ImportCounts, string]> = [
  ['new', 'New'],
  ['updated', 'Updated'],
  ['dropped', 'Dropped'],
  ['reviewed', 'Sent to review'],
  ['skipped_subsection', 'Skipped by subsection'],
  ['revoked', 'Revoked'],
  ['notified', 'Members emailed'],
];

/** Labeled count lines from an import_logs.counts value; unknown or missing keys are skipped. */
export function countLines(counts: unknown): string[] {
  if (!counts || typeof counts !== 'object' || Array.isArray(counts)) return [];
  const record = counts as Record<string, unknown>;
  return COUNT_LABELS.filter(([key]) => typeof record[key] === 'number').map(
    ([key, label]) => `${label}: ${(record[key] as number).toLocaleString('en-US')}`,
  );
}

/**
 * The SPEC 12 notice: the profile is hidden, nothing is deleted, the claim stays theirs. The same
 * message the cron route sends; it lives here too so a library never imports a route file. Moving
 * one copy into src/lib/irs for both is an open question for the IRS unit.
 */
export async function notifyHiddenProfile(organization: HiddenOrganization): Promise<boolean> {
  if (!organization.email) return false;
  const result = await sendEmail({
    to: organization.email,
    ...organizationRevoked({ orgName: organization.name }),
  });
  return 'sent' in result && result.sent;
}

/** The monthly refresh, run now: the same options the cron route passes to runImport. */
export async function runIrsRefresh(admin: AdminSupabaseClient): Promise<RunImportResult> {
  return runImport({
    mode: 'refresh',
    dryRun: false,
    fresh: true,
    cacheDir: CACHE_DIR,
    fixturesDir: path.join(CACHE_DIR, 'fixtures'),
    store: new SupabaseImportStore(admin),
    log: (line) => console.log(`[admin irs-refresh] ${line}`),
    now: new Date(),
    notify: notifyHiddenProfile,
  });
}

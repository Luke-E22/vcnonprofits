// Fill organization profiles from public IRS filings: mission and programs from the latest Form
// 990, 990-EZ or 990-PF, the website from that return or the Form 990-N, a Donate link from a
// website that passed its check, and Donor Match data from the filed text. Run with:
//
//   pnpm seed:filings                                    every active organization, written to the database
//   pnpm seed:filings --dry-run --report report.json     do the work and write nothing; every would-be patch goes in report.json
//   pnpm seed:filings --dry-run --limit 25               the first 25 organizations by EIN
//   pnpm seed:filings --skip-sites                       no website checks, so no websites and no Donate links
//   pnpm seed:filings --refresh-sites                    check every site again, whatever the saved checks say
//
// The script needs NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY (from the environment or
// .env.local) in every mode, because even a dry run reads the organizations. A real run also needs
// supabase/migrations/20261110000100_filing_enrichment.sql, and stops before any work without it.
// A dry run works before the migration. The IRS files, the returns and the site checks are kept in
// .cache/irs-filings, so a real run after a dry run does not download or crawl them again.
//
// package.json runs this with the react-server condition, because the website fetcher shares
// src/lib/rss/fetch.ts, which imports server-only.

import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';

import {
  MissingMigrationError,
  runFilingEnrichment,
  type ClearableField,
  type FilingCandidate,
  type FilingPatch,
  type FilingStore,
  type RunFilingEnrichmentResult,
} from '@/lib/irs/filings/enrich';
import type { Database } from '@/lib/supabase/database.types';
import type { Json, Organization, TablesInsert } from '@/lib/supabase/types';
import { loadEnvLocal, missingDatabaseEnv, parseCliFlags } from './seed-irs';

const ROOT = path.resolve(__dirname, '..');
export const ENV_LOCAL_PATH = path.join(ROOT, '.env.local');
export const DEFAULT_CACHE_DIR = path.join(ROOT, '.cache', 'irs-filings');

/** Rows per page when reading candidates. */
export const PAGE_SIZE = 1000;
/** Attempts at one write when the connection drops, spread over about half a minute. */
const WRITE_ATTEMPTS = 5;
const firstWriteRetryMs = 2000;

export const USAGE = [
  'Usage: pnpm seed:filings [--dry-run] [--limit <n>] [--report <path>] [--skip-sites] [--refresh-sites]',
  '',
  '  --dry-run         do the work and write nothing to the database',
  '  --limit           stop after this many organizations, in EIN order',
  "  --report          write every organization's would-be patch to this file as JSON",
  '  --skip-sites      no website checks, so no websites and no Donate links',
  '  --refresh-sites   check every site again, whatever the saved checks say',
].join('\n');

export interface EnrichFilingsArgs {
  dryRun: boolean;
  limit: number | null;
  reportPath: string | null;
  skipSites: boolean;
  refreshSites: boolean;
  help: boolean;
}

const KNOWN_FLAGS = ['dry-run', 'limit', 'report', 'skip-sites', 'refresh-sites', 'help'];

/** The command line, or an error naming what is not understood. */
export function parseEnrichFilingsArgs(
  argv: readonly string[],
  cwd = process.cwd(),
): EnrichFilingsArgs {
  const parsed = parseCliFlags(argv, ['limit', 'report']);
  const unknown = [...parsed.flags, ...parsed.values.keys()].filter(
    (f) => !KNOWN_FLAGS.includes(f),
  );
  if (unknown.length > 0 || parsed.rest.length > 0) {
    throw new Error(
      `Unknown argument: ${[...unknown.map((f) => `--${f}`), ...parsed.rest].join(' ')}`,
    );
  }
  const limit = parsed.values.get('limit');
  if (limit !== undefined && !/^\d+$/.test(limit)) {
    throw new Error(`--limit needs a whole number, got ${limit}`);
  }
  const report = parsed.values.get('report');
  if (parsed.flags.has('skip-sites') && parsed.flags.has('refresh-sites')) {
    throw new Error('--skip-sites and --refresh-sites cannot be used together');
  }
  return {
    dryRun: parsed.flags.has('dry-run'),
    limit: limit === undefined ? null : Number(limit),
    reportPath: report ? path.resolve(cwd, report) : null,
    skipSites: parsed.flags.has('skip-sites'),
    refreshSites: parsed.flags.has('refresh-sites'),
    help: parsed.flags.has('help'),
  };
}

/** What PostgREST and Postgres say when the function or a column is not there. */
const MISSING_MIGRATION_CODES: ReadonlySet<string> = new Set([
  'PGRST202',
  'PGRST204',
  '42883',
  '42703',
]);

/** apply_filing_enrichment answers an empty list for an id that matches nothing and writes nothing. */
const NO_ORGANIZATION_ID = '00000000-0000-0000-0000-000000000000';

function candidateFrom(row: Organization): FilingCandidate {
  return {
    id: row.id,
    ein: row.ein,
    name: row.name,
    ntee_code: row.ntee_code,
    revenue_amount: row.revenue_amount,
    claimed_by: row.claimed_by,
    founding_partner: row.founding_partner,
    mission: row.mission,
    mission_source: row.mission_source ?? null,
    description: row.description,
    description_source: row.description_source ?? null,
    website: row.website,
    website_source: row.website_source ?? null,
    donate_url: row.donate_url,
    donate_url_source: row.donate_url_source ?? null,
    match_vector: row.match_vector,
    cause_areas: row.cause_areas,
    vector_source: row.vector_source ?? null,
    filing_removed: row.filing_removed ?? [],
  };
}

/** The store behind the script: the service role client, candidates read in pages. */
export class SupabaseFilingStore implements FilingStore {
  constructor(
    private readonly supabase: SupabaseClient<Database>,
    private readonly pageSize = PAGE_SIZE,
    private readonly retryDelayMs: (attempt: number) => number = (attempt) =>
      firstWriteRetryMs * 2 ** attempt,
  ) {}

  async assertMigrationApplied(): Promise<void> {
    await this.apply(
      NO_ORGANIZATION_ID,
      { filings_checked_at: new Date(0).toISOString() },
      null,
      [],
      [],
    );
  }

  async listCandidates({ limit }: { limit: number | null }): Promise<FilingCandidate[]> {
    const out: FilingCandidate[] = [];
    for (let from = 0; limit === null || out.length < limit; from += this.pageSize) {
      const want = limit === null ? this.pageSize : Math.min(this.pageSize, limit - out.length);
      // select('*') and no column names, so a dry run works before the migration adds the sources.
      const { data, error } = await this.supabase
        .from('organizations')
        .select('*')
        .eq('irs_status', 'active')
        .eq('admin_hidden', false)
        .order('ein', { ascending: true })
        .range(from, from + want - 1);
      if (error) throw new Error(`Reading organizations failed: ${error.message}`);
      const page = (data ?? []) as Organization[];
      out.push(...page.map(candidateFrom));
      if (page.length < want) break;
    }
    return out;
  }

  async apply(
    id: string,
    patch: FilingPatch,
    expectedVector: unknown,
    expectedCauseAreas: readonly string[],
    clear: readonly ClearableField[],
  ): Promise<string[]> {
    for (let attempt = 0; ; attempt += 1) {
      const { data, error } = await this.supabase.rpc('apply_filing_enrichment', {
        p_org_id: id,
        p_patch: patch,
        p_expected_vector: (expectedVector ?? null) as Json,
        p_expected_cause_areas: [...expectedCauseAreas],
        p_clear: [...clear],
      });
      if (!error) return data ?? [];
      if (MISSING_MIGRATION_CODES.has(error.code)) throw new MissingMigrationError();
      // A dropped connection says nothing about the row, and repeating this write changes nothing.
      if (!/fetch failed/i.test(error.message) || attempt + 1 >= WRITE_ATTEMPTS) {
        throw new Error(`Updating organization ${id} failed: ${error.message}`);
      }
      await new Promise((done) => setTimeout(done, this.retryDelayMs(attempt)));
    }
  }

  async insertRunLog(row: TablesInsert<'import_logs'>): Promise<void> {
    const { error } = await this.supabase.from('import_logs').insert(row);
    if (error) throw new Error(`Writing import_logs failed: ${error.message}`);
  }
}

export async function writeReport(
  file: string,
  dryRun: boolean,
  result: RunFilingEnrichmentResult,
): Promise<void> {
  await mkdir(path.dirname(file), { recursive: true });
  const report = { dryRun, counts: result.counts, organizations: result.entries };
  await writeFile(file, `${JSON.stringify(report, null, 2)}\n`, 'utf8');
}

export async function main(argv: readonly string[]): Promise<number> {
  let args: EnrichFilingsArgs;
  try {
    args = parseEnrichFilingsArgs(argv);
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    console.error(USAGE);
    return 2;
  }
  if (args.help) {
    console.log(USAGE);
    return 0;
  }

  loadEnvLocal(ENV_LOCAL_PATH);
  const missing = missingDatabaseEnv();
  if (missing.length > 0) {
    console.error(
      `Refusing to run: set ${missing.join(' and ')} in .env.local (see .env.example). The import reads organizations even on a dry run.`,
    );
    return 2;
  }
  const supabase = createClient<Database>(
    process.env.NEXT_PUBLIC_SUPABASE_URL as string,
    process.env.SUPABASE_SERVICE_ROLE_KEY as string,
    { auth: { autoRefreshToken: false, persistSession: false, detectSessionInUrl: false } },
  );

  let result: RunFilingEnrichmentResult;
  try {
    result = await runFilingEnrichment({
      store: new SupabaseFilingStore(supabase),
      cacheDir: DEFAULT_CACHE_DIR,
      limit: args.limit,
      dryRun: args.dryRun,
      skipSites: args.skipSites,
      refreshSites: args.refreshSites,
      log: (line) => console.log(line),
      now: new Date(),
    });
  } catch (error) {
    if (!(error instanceof MissingMigrationError)) throw error;
    console.error(error.message);
    return 1;
  }
  if (args.reportPath) {
    await writeReport(args.reportPath, args.dryRun, result);
    console.log(`Report: ${args.reportPath}`);
  }
  const attempted = result.counts.examined - result.counts.skipped_claimed;
  return result.counts.failed > 0 && result.counts.failed === attempted ? 1 : 0;
}

// Only run when invoked as a script (pnpm seed:filings), not when imported by a test.
if (process.argv[1] && /[\\/]enrich-filings\.ts$/.test(process.argv[1])) {
  main(process.argv.slice(2)).then(
    (code) => {
      process.exitCode = code;
    },
    (error: unknown) => {
      console.error(error instanceof Error ? (error.stack ?? error.message) : String(error));
      process.exitCode = 1;
    },
  );
}

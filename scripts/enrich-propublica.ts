// Enrich organizations from ProPublica Nonprofit Explorer (SPEC 7.1), a slow background job that
// runs after the IRS import. Run with:
//
//   pnpm seed:propublica --terms-confirmed                     every active organization not looked at in the last 30 days, newest ruling first
//   pnpm seed:propublica --terms-confirmed --limit 200         stop after 200 organizations
//   pnpm seed:propublica --terms-confirmed --offset 1000       skip the first 1,000 of the ordered list (resume a long run)
//   pnpm seed:propublica --terms-confirmed --dry-run --limit 20  print what would change for 20 organizations; write nothing
//
// [CONFIRM] SPEC 7.1 and 12: whether ProPublica's terms allow this use is an open item for Luke.
// Until he confirms it, the script refuses to call the API; --terms-confirmed records that he has.
// Every mode calls the live API, a dry run included.
//
// One request a second, so a full pass over the county takes about an hour and a half. The script
// needs NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY (from the environment or .env.local)
// in every mode, because even a dry run reads the organizations to look up. Set
// PROPUBLICA_USER_AGENT so ProPublica can see who is calling.

import path from 'node:path';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';

import {
  runEnrichment,
  type EnrichmentCandidate,
  type EnrichmentStore,
  type EnrichmentUpdate,
  type ListCandidatesOptions,
} from '@/lib/irs/propublica';
import type { Database } from '@/lib/supabase/database.types';
import { loadEnvLocal, missingDatabaseEnv, parseCliFlags } from './seed-irs';

const ROOT = path.resolve(__dirname, '..');
export const ENV_LOCAL_PATH = path.join(ROOT, '.env.local');

/** Rows per page when reading candidates. */
export const PAGE_SIZE = 1000;

export const USAGE = [
  'Usage: pnpm seed:propublica --terms-confirmed [--dry-run] [--limit <n>] [--offset <n>]',
  '',
  '  --terms-confirmed   Luke has confirmed that ProPublica terms allow this use (SPEC 7.1, [CONFIRM])',
  '  --dry-run           print what would change and write nothing',
  '  --limit             stop after this many organizations',
  '  --offset            skip this many organizations of the ordered list, to resume a run',
].join('\n');

/** Printed, and the run refused, until the ProPublica terms are confirmed. */
export const TERMS_UNCONFIRMED_MESSAGE =
  'Refusing to call the ProPublica API: SPEC 7.1 and 12 mark its terms of use [CONFIRM], and no run has recorded that Luke confirmed them. Once he has, pass --terms-confirmed.';

export interface EnrichArgs {
  dryRun: boolean;
  limit: number | null;
  offset: number;
  termsConfirmed: boolean;
  help: boolean;
}

const KNOWN_FLAGS = ['dry-run', 'limit', 'offset', 'terms-confirmed', 'help'];

function wholeNumber(name: string, value: string | undefined): number | null {
  if (value === undefined) return null;
  if (!/^\d+$/.test(value)) throw new Error(`--${name} needs a whole number, got ${value}`);
  return Number(value);
}

/** The command line, or an error naming the flag that is not understood. */
export function parseEnrichArgs(argv: readonly string[]): EnrichArgs {
  const parsed = parseCliFlags(argv, ['limit', 'offset']);
  const unknown = [...parsed.flags, ...parsed.values.keys()].filter(
    (f) => !KNOWN_FLAGS.includes(f),
  );
  if (unknown.length > 0 || parsed.rest.length > 0) {
    throw new Error(
      `Unknown argument: ${[...unknown.map((f) => `--${f}`), ...parsed.rest].join(' ')}`,
    );
  }
  return {
    dryRun: parsed.flags.has('dry-run'),
    limit: wholeNumber('limit', parsed.values.get('limit')),
    offset: wholeNumber('offset', parsed.values.get('offset')) ?? 0,
    termsConfirmed: parsed.flags.has('terms-confirmed'),
    help: parsed.flags.has('help'),
  };
}

/** The store behind the script: the service role client, candidates read in pages before any write. */
export class SupabaseEnrichmentStore implements EnrichmentStore {
  constructor(
    private readonly supabase: SupabaseClient<Database>,
    private readonly pageSize = PAGE_SIZE,
  ) {}

  async listCandidates({
    checkedBefore,
    offset,
    limit,
  }: ListCandidatesOptions): Promise<EnrichmentCandidate[]> {
    const out: EnrichmentCandidate[] = [];
    for (let from = offset; limit === null || out.length < limit; from += this.pageSize) {
      const want = limit === null ? this.pageSize : Math.min(this.pageSize, limit - out.length);
      const { data, error } = await this.supabase
        .from('organizations')
        .select(
          'id, ein, name, revenue_amount, revenue_tax_period, revenue_source, propublica_checked_at',
        )
        .eq('irs_status', 'active')
        .or(`propublica_checked_at.is.null,propublica_checked_at.lt.${checkedBefore}`)
        .order('ruling_year', { ascending: false, nullsFirst: false })
        .order('ein', { ascending: true })
        .range(from, from + want - 1);
      if (error) throw new Error(`Reading organizations failed: ${error.message}`);
      const page = data ?? [];
      out.push(...page);
      if (page.length < want) break;
    }
    return out;
  }

  async update(id: string, update: EnrichmentUpdate): Promise<void> {
    const { error } = await this.supabase.from('organizations').update(update).eq('id', id);
    if (error) throw new Error(`Updating organization ${id} failed: ${error.message}`);
  }
}

export async function main(argv: readonly string[]): Promise<number> {
  let args: EnrichArgs;
  try {
    args = parseEnrichArgs(argv);
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    console.error(USAGE);
    return 2;
  }
  if (args.help) {
    console.log(USAGE);
    return 0;
  }
  if (!args.termsConfirmed) {
    console.error(TERMS_UNCONFIRMED_MESSAGE);
    return 2;
  }

  loadEnvLocal(ENV_LOCAL_PATH);
  const missing = missingDatabaseEnv();
  if (missing.length > 0) {
    console.error(
      `Refusing to run: set ${missing.join(' and ')} in .env.local (see .env.example). The enrichment reads organizations even on a dry run.`,
    );
    return 2;
  }
  const supabase = createClient<Database>(
    process.env.NEXT_PUBLIC_SUPABASE_URL as string,
    process.env.SUPABASE_SERVICE_ROLE_KEY as string,
    { auth: { autoRefreshToken: false, persistSession: false, detectSessionInUrl: false } },
  );

  const result = await runEnrichment({
    store: new SupabaseEnrichmentStore(supabase),
    limit: args.limit,
    offset: args.offset,
    dryRun: args.dryRun,
    log: (line) => console.log(line),
    now: new Date(),
    userAgent: process.env.PROPUBLICA_USER_AGENT || undefined,
  });
  return result.failed > 0 && result.examined === result.failed ? 1 : 0;
}

// Only run when invoked as a script (pnpm seed:propublica), not when imported by a test.
if (process.argv[1] && /[\\/]enrich-propublica\.ts$/.test(process.argv[1])) {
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

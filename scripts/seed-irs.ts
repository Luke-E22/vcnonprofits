// Download and import the IRS EO BMF for Ventura County (SPEC 7, 13 Phase 1). Run with:
//
//   pnpm seed:irs                 first import, or a re-run that inserts what is new and refreshes the rest
//   pnpm seed:irs --refresh       the monthly refresh: the same, plus organizations that left the file go to irs_status 'unknown'
//   pnpm seed:irs --dry-run       touch no database; write data/fixtures/*.json and the summary instead
//   pnpm seed:irs --fresh         download the file again even when the cached copy is under a week old
//   pnpm seed:irs --cache-dir DIR where eo_ca.csv is cached (default .cache/irs)
//
// Without --dry-run the script needs NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY, read
// from the environment or from .env.local. The service role key never reaches a log line.
//
// A run that hides a claimed profile (the file says revoked, or no longer lists the organization)
// emails the member (SPEC 12) through Resend when RESEND_API_KEY and EMAIL_FROM are set, and says
// which notices it skipped when they are not. The sender in src/lib/email is server-only, so this
// script talks to Resend directly with the same template.
//
// A file that keeps far fewer county rows than the last one is refused before anything is written
// (MIN_KEPT_SHARE in src/lib/irs/run-import.ts); the refusal is recorded in import_logs.

import { readFileSync } from 'node:fs';
import path from 'node:path';
import { createClient } from '@supabase/supabase-js';
import { Resend } from 'resend';

import { organizationRevoked } from '@/lib/email/templates/organization-revoked';
import {
  FakeImportStore,
  runImport,
  SupabaseImportStore,
  type HiddenOrganization,
  type ImportMode,
  type ImportStore,
} from '@/lib/irs/run-import';
import type { Database } from '@/lib/supabase/database.types';

const ROOT = path.resolve(__dirname, '..');
export const DEFAULT_CACHE_DIR = path.join(ROOT, '.cache', 'irs');
export const DEFAULT_FIXTURES_DIR = path.join(ROOT, 'data', 'fixtures');
export const ENV_LOCAL_PATH = path.join(ROOT, '.env.local');

export const USAGE = [
  'Usage: pnpm seed:irs [--dry-run] [--refresh] [--fresh] [--cache-dir <dir>]',
  '',
  '  --dry-run     touch no database; write data/fixtures instead',
  '  --refresh     monthly refresh: organizations missing from the file become irs_status unknown',
  '  --fresh       download the IRS file again even when the cached copy is recent',
  '  --cache-dir   where eo_ca.csv is cached (default .cache/irs)',
].join('\n');

// ---------------------------------------------------------------------------
// Command line and environment helpers, shared with scripts/enrich-propublica.ts
// ---------------------------------------------------------------------------

/**
 * A tiny .env parser: KEY=value lines, # comments, optional export prefix, single or double quotes
 * around the value. No interpolation, no multi-line values. Enough for .env.local.
 */
export function parseDotEnv(text: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const match = /^(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/.exec(line);
    if (!match) continue;
    let value = match[2].trim();
    if (
      (value.startsWith('"') && value.endsWith('"') && value.length >= 2) ||
      (value.startsWith("'") && value.endsWith("'") && value.length >= 2)
    ) {
      value = value.slice(1, -1);
    } else {
      const comment = value.indexOf(' #');
      if (comment >= 0) value = value.slice(0, comment).trim();
    }
    out[match[1]] = value;
  }
  return out;
}

/** process.env, or a plain object standing in for it in tests. */
export type EnvRecord = Record<string, string | undefined>;

/** Set every variable from the parsed file that the environment does not already have. */
export function applyDotEnv(
  values: Record<string, string>,
  env: EnvRecord = process.env,
): string[] {
  const applied: string[] = [];
  for (const [key, value] of Object.entries(values)) {
    if (env[key] === undefined || env[key] === '') {
      env[key] = value;
      applied.push(key);
    }
  }
  return applied;
}

export interface CliFlags {
  /** --name flags that take no value, and --name values that do. */
  flags: Set<string>;
  values: Map<string, string>;
  /** Anything that did not start with --. */
  rest: string[];
}

/** Parse argv: "--flag", "--name value" and "--name=value". The caller knows which take a value. */
export function parseCliFlags(argv: readonly string[], withValue: readonly string[]): CliFlags {
  const flags = new Set<string>();
  const values = new Map<string, string>();
  const rest: string[] = [];
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (!arg.startsWith('--')) {
      rest.push(arg);
      continue;
    }
    const eq = arg.indexOf('=');
    const name = eq >= 0 ? arg.slice(2, eq) : arg.slice(2);
    if (withValue.includes(name)) {
      const value = eq >= 0 ? arg.slice(eq + 1) : argv[i + 1];
      if (value === undefined || (eq < 0 && value.startsWith('--'))) {
        throw new Error(`--${name} needs a value`);
      }
      values.set(name, value);
      if (eq < 0) i += 1;
    } else if (eq >= 0) {
      throw new Error(`--${name} does not take a value`);
    } else {
      flags.add(name);
    }
  }
  return { flags, values, rest };
}

/** Read .env.local into process.env when it exists. Values already in the environment win. */
export function loadEnvLocal(file = ENV_LOCAL_PATH, env: EnvRecord = process.env): string[] {
  let text: string;
  try {
    text = readFileSync(file, 'utf8');
  } catch {
    return [];
  }
  return applyDotEnv(parseDotEnv(text), env);
}

/** The variables a database run needs that are not set, in the order .env.example lists them. */
export function missingDatabaseEnv(env: EnvRecord = process.env): string[] {
  return ['NEXT_PUBLIC_SUPABASE_URL', 'SUPABASE_SERVICE_ROLE_KEY'].filter((name) => !env[name]);
}

// ---------------------------------------------------------------------------
// The seed command
// ---------------------------------------------------------------------------

export interface SeedIrsArgs {
  mode: ImportMode;
  dryRun: boolean;
  fresh: boolean;
  cacheDir: string;
  help: boolean;
}

const KNOWN_FLAGS = ['dry-run', 'refresh', 'fresh', 'help', 'cache-dir'];

/** The command line, or an error naming the flag that is not understood. */
export function parseSeedIrsArgs(argv: readonly string[], cwd = process.cwd()): SeedIrsArgs {
  const parsed = parseCliFlags(argv, ['cache-dir']);
  const unknown = [...parsed.flags, ...parsed.values.keys()].filter(
    (f) => !KNOWN_FLAGS.includes(f),
  );
  if (unknown.length > 0 || parsed.rest.length > 0) {
    throw new Error(
      `Unknown argument: ${[...unknown.map((f) => `--${f}`), ...parsed.rest].join(' ')}`,
    );
  }
  const cacheDir = parsed.values.get('cache-dir');
  return {
    mode: parsed.flags.has('refresh') ? 'refresh' : 'seed',
    dryRun: parsed.flags.has('dry-run'),
    fresh: parsed.flags.has('fresh'),
    cacheDir: cacheDir ? path.resolve(cwd, cacheDir) : DEFAULT_CACHE_DIR,
    help: parsed.flags.has('help'),
  };
}

function databaseStore(env: EnvRecord): ImportStore {
  const supabase = createClient<Database>(
    env.NEXT_PUBLIC_SUPABASE_URL as string,
    env.SUPABASE_SERVICE_ROLE_KEY as string,
    { auth: { autoRefreshToken: false, persistSession: false, detectSessionInUrl: false } },
  );
  return new SupabaseImportStore(supabase);
}

/** Anything that can deliver the hidden-profile notice; Resend in the script, a fake in tests. */
export interface NoticeTransport {
  send(email: {
    from: string;
    to: string;
    subject: string;
    text: string;
    html: string;
  }): Promise<{ error: string | null }>;
}

export function createResendNoticeTransport(apiKey: string): NoticeTransport {
  const client = new Resend(apiKey);
  return {
    async send(email) {
      const { error } = await client.emails.send(email);
      return { error: error ? `${error.name}: ${error.message}` : null };
    },
  };
}

/**
 * The SPEC 12 notice for one hidden claimed profile. Without RESEND_API_KEY and EMAIL_FROM it is
 * skipped and logged, never thrown, so a missing key never stops the refresh; the member's address
 * is never printed.
 */
export function createNotifier(
  env: EnvRecord,
  log: (line: string) => void,
  transport?: NoticeTransport,
): (organization: HiddenOrganization) => Promise<boolean> {
  return async (organization) => {
    const apiKey = env.RESEND_API_KEY?.trim();
    const from = env.EMAIL_FROM?.trim();
    const label = `${organization.ein} ${organization.name} (${organization.reason})`;
    if (!organization.email) {
      log(`Hidden claimed profile ${label}: the member has no email on file, notice skipped`);
      return false;
    }
    if (!transport && !apiKey) {
      log(`Hidden claimed profile ${label}: RESEND_API_KEY is not set, notice skipped`);
      return false;
    }
    if (!from) {
      log(`Hidden claimed profile ${label}: EMAIL_FROM is not set, notice skipped`);
      return false;
    }
    const content = organizationRevoked({ orgName: organization.name });
    const sender = transport ?? createResendNoticeTransport(apiKey as string);
    const { error } = await sender.send({ from, to: organization.email, ...content });
    if (error) {
      log(`Hidden claimed profile ${label}: notice failed, ${error}`);
      return false;
    }
    log(`Hidden claimed profile ${label}: member notified`);
    return true;
  };
}

export async function main(argv: readonly string[]): Promise<number> {
  let args: SeedIrsArgs;
  try {
    args = parseSeedIrsArgs(argv);
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    console.error(USAGE);
    return 2;
  }
  if (args.help) {
    console.log(USAGE);
    return 0;
  }

  let store: ImportStore;
  if (args.dryRun) {
    // A dry run never calls the store; the in-memory one fills the slot so no credentials are needed.
    store = new FakeImportStore();
  } else {
    loadEnvLocal();
    const missing = missingDatabaseEnv();
    if (missing.length > 0) {
      console.error(
        `Refusing to touch the database: set ${missing.join(' and ')} in .env.local (see .env.example), or pass --dry-run.`,
      );
      return 2;
    }
    store = databaseStore(process.env);
  }

  const log = (line: string) => console.log(line);
  const result = await runImport({
    mode: args.mode,
    dryRun: args.dryRun,
    fresh: args.fresh,
    cacheDir: args.cacheDir,
    fixturesDir: DEFAULT_FIXTURES_DIR,
    store,
    log,
    now: new Date(),
    notify: args.dryRun ? undefined : createNotifier(process.env, log),
  });
  if (result.fixtures) {
    console.log(`Fixtures: ${path.relative(ROOT, path.dirname(result.fixtures.organizations))}`);
  }
  return 0;
}

// Only run when invoked as a script (pnpm seed:irs), not when imported by a test.
if (process.argv[1] && /[\\/]seed-irs\.ts$/.test(process.argv[1])) {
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

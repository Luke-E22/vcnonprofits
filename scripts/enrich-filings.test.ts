import { mkdtemp, readFile, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createClient } from '@supabase/supabase-js';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  FILING_MIGRATION_FILE,
  MissingMigrationError,
  type FilingPatch,
  type RunFilingEnrichmentResult,
} from '@/lib/irs/filings/enrich';
import type { Database } from '@/lib/supabase/database.types';
import {
  main,
  parseEnrichFilingsArgs,
  SupabaseFilingStore,
  USAGE,
  writeReport,
} from './enrich-filings';

vi.mock('server-only', () => ({}));

// main must never read the real .env.local from a test.
vi.mock('./seed-irs', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./seed-irs')>()),
  loadEnvLocal: vi.fn(() => []),
}));

vi.mock('@supabase/supabase-js', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@supabase/supabase-js')>();
  return { ...actual, createClient: vi.fn(actual.createClient) };
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe('parseEnrichFilingsArgs', () => {
  it('defaults to a full real run', () => {
    expect(parseEnrichFilingsArgs([])).toEqual({
      dryRun: false,
      limit: null,
      reportPath: null,
      skipSites: false,
      refreshSites: false,
      help: false,
    });
  });

  it('reads every flag, and resolves the report path against the working folder', () => {
    expect(
      parseEnrichFilingsArgs(
        ['--dry-run', '--limit', '25', '--report=out/report.json', '--refresh-sites'],
        '/work',
      ),
    ).toEqual({
      dryRun: true,
      limit: 25,
      reportPath: path.join('/work', 'out', 'report.json'),
      skipSites: false,
      refreshSites: true,
      help: false,
    });
    expect(parseEnrichFilingsArgs(['--skip-sites']).skipSites).toBe(true);
    expect(parseEnrichFilingsArgs(['--help']).help).toBe(true);
  });

  it('rejects what it cannot read', () => {
    expect(() => parseEnrichFilingsArgs(['--fresh'])).toThrow(/Unknown argument: --fresh/);
    expect(() => parseEnrichFilingsArgs(['extra'])).toThrow(/Unknown argument: extra/);
    expect(() => parseEnrichFilingsArgs(['--limit', 'ten'])).toThrow(/whole number/);
    expect(() => parseEnrichFilingsArgs(['--limit', '-1'])).toThrow();
    expect(() => parseEnrichFilingsArgs(['--report'])).toThrow(/--report needs a value/);
    expect(() => parseEnrichFilingsArgs(['--skip-sites', '--refresh-sites'])).toThrow(
      /cannot be used together/,
    );
  });

  it('describes the flags in the usage text without an em dash', () => {
    for (const flag of ['--dry-run', '--limit', '--report', '--skip-sites', '--refresh-sites']) {
      expect(USAGE).toContain(flag);
    }
    expect(USAGE).not.toContain(String.fromCharCode(0x2014));
  });
});

describe('main', () => {
  it('prints the usage on --help, before it needs any credentials', async () => {
    vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', '');
    vi.stubEnv('SUPABASE_SERVICE_ROLE_KEY', '');
    const logSpy = vi.spyOn(console, 'log').mockImplementation(() => {});
    expect(await main(['--help'])).toBe(0);
    expect(logSpy).toHaveBeenCalledWith(USAGE);
  });

  it('refuses a flag it does not know', async () => {
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    expect(await main(['--nope'])).toBe(2);
    expect(errorSpy).toHaveBeenCalledWith(USAGE);
  });

  it('names the missing variables, on a dry run too', async () => {
    vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', '');
    vi.stubEnv('SUPABASE_SERVICE_ROLE_KEY', '');
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    expect(await main(['--dry-run'])).toBe(2);
    expect(String(errorSpy.mock.calls[0]?.[0])).toContain(
      'NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY',
    );
  });

  it('stops with the migration to apply, and never prints the key', async () => {
    const key = 'service-role-key-that-must-not-be-printed';
    vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', 'https://example.supabase.co');
    vi.stubEnv('SUPABASE_SERVICE_ROLE_KEY', key);
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const logSpy = vi.spyOn(console, 'log').mockImplementation(() => {});

    const actual =
      await vi.importActual<typeof import('@supabase/supabase-js')>('@supabase/supabase-js');
    const calls: string[] = [];
    vi.mocked(createClient).mockImplementationOnce(((url: string, secret: string) =>
      actual.createClient(url, secret, {
        global: {
          fetch: (async (input: string | URL | Request) => {
            calls.push(String(input));
            return new Response(
              JSON.stringify({ code: 'PGRST202', message: 'Could not find the function' }),
              { status: 404, headers: { 'content-type': 'application/json' } },
            );
          }) as unknown as typeof fetch,
        },
        auth: { autoRefreshToken: false, persistSession: false, detectSessionInUrl: false },
      })) as unknown as typeof createClient);

    expect(await main(['--limit', '1'])).toBe(1);
    expect(calls).toHaveLength(1);
    expect(calls[0]).toContain('/rest/v1/rpc/apply_filing_enrichment');
    const printed = [...errorSpy.mock.calls, ...logSpy.mock.calls].flat().join('\n');
    expect(printed).toContain(FILING_MIGRATION_FILE);
    expect(printed).not.toContain(key);
  });
});

describe('the seed:filings command', () => {
  it('runs under the react-server condition, because the fetcher imports server-only', async () => {
    const pkg = JSON.parse(await readFile(path.join(__dirname, '..', 'package.json'), 'utf8')) as {
      scripts: Record<string, string>;
    };
    expect(pkg.scripts['seed:filings']).toBe(
      'tsx --conditions=react-server scripts/enrich-filings.ts',
    );
  });
});

describe('writeReport', () => {
  it('writes every organization as JSON, making the folder when it has to', async () => {
    const folder = await mkdtemp(path.join(os.tmpdir(), 'filing-report-'));
    const file = path.join(folder, 'nested', 'report.json');
    const result = {
      counts: { examined: 1 },
      entries: [{ ein: '123456789', patch: { filings_checked_at: 'then' } }],
    } as unknown as RunFilingEnrichmentResult;
    await writeReport(file, true, result);
    expect(JSON.parse(await readFile(file, 'utf8'))).toEqual({
      dryRun: true,
      counts: { examined: 1 },
      organizations: [{ ein: '123456789', patch: { filings_checked_at: 'then' } }],
    });
    await rm(folder, { recursive: true, force: true });
  });
});

// ---------------------------------------------------------------------------
// SupabaseFilingStore on a recorded fetch
// ---------------------------------------------------------------------------

interface RecordedCall {
  method: string;
  url: string;
  body: unknown;
}

function recordedClient(
  respond: (call: RecordedCall) => unknown,
  status: (call: RecordedCall) => number = () => 200,
) {
  const calls: RecordedCall[] = [];
  const fetchImpl = (async (input: string | URL | Request, init?: RequestInit) => {
    const call: RecordedCall = {
      method: init?.method ?? 'GET',
      url: String(input),
      body: typeof init?.body === 'string' ? JSON.parse(init.body) : null,
    };
    calls.push(call);
    return new Response(JSON.stringify(respond(call)), {
      status: status(call),
      headers: { 'content-type': 'application/json' },
    });
  }) as unknown as typeof fetch;
  const client = createClient<Database>('https://example.supabase.co', 'service-role-key', {
    global: { fetch: fetchImpl },
    auth: { autoRefreshToken: false, persistSession: false, detectSessionInUrl: false },
  });
  return { calls, client };
}

function query(call: RecordedCall): URLSearchParams {
  return new URL(call.url).searchParams;
}

/** A row from a database the migration has not reached: no source columns at all. */
function row(i: number) {
  return {
    id: `id-${i}`,
    ein: String(100000000 + i),
    name: `Organization ${i}`,
    ntee_code: 'B20',
    revenue_amount: 1000,
    claimed_by: null,
    founding_partner: false,
    mission: null,
    description: null,
    website: null,
    donate_url: null,
    match_vector: { 'cause.education': 1 },
    cause_areas: ['education'],
    admin_hidden: false,
  };
}

const PATCH: FilingPatch = {
  filings_checked_at: '2026-11-10T12:00:00.000Z',
  mission: 'Teach reading.',
  mission_source: 'Form 990, tax year 2024',
};

describe('SupabaseFilingStore', () => {
  it('reads active, visible organizations in EIN order with select *, paging to the limit', async () => {
    const { calls, client } = recordedClient((call) => {
      const offset = Number(query(call).get('offset'));
      const limit = Number(query(call).get('limit'));
      return Array.from({ length: limit }, (_, i) => row(offset + i));
    });
    const rows = await new SupabaseFilingStore(client, 10).listCandidates({ limit: 25 });

    expect(rows).toHaveLength(25);
    expect(rows[0]?.ein).toBe('100000000');
    expect(calls.map((c) => [query(c).get('offset'), query(c).get('limit')])).toEqual([
      ['0', '10'],
      ['10', '10'],
      ['20', '5'],
    ]);
    const first = query(calls[0]!);
    expect(new URL(calls[0]!.url).pathname).toBe('/rest/v1/organizations');
    expect(first.get('select')).toBe('*');
    expect(first.get('irs_status')).toBe('eq.active');
    expect(first.get('admin_hidden')).toBe('eq.false');
    expect(first.get('order')).toBe('ein.asc');
  });

  it('reads a source column the database does not have yet as null', async () => {
    const { client } = recordedClient(() => [row(1)]);
    const [candidate] = await new SupabaseFilingStore(client, 10).listCandidates({ limit: null });
    expect(candidate).toMatchObject({
      mission_source: null,
      description_source: null,
      website_source: null,
      donate_url_source: null,
      vector_source: null,
      filing_removed: [],
    });
  });

  it('reads the fields a person removed', async () => {
    const { client } = recordedClient(() => [{ ...row(1), filing_removed: ['donate_url'] }]);
    const [candidate] = await new SupabaseFilingStore(client, 10).listCandidates({ limit: null });
    expect(candidate?.filing_removed).toEqual(['donate_url']);
  });

  it('reads every row without a limit and stops at a short page', async () => {
    const { calls, client } = recordedClient((call) => {
      const offset = Number(query(call).get('offset'));
      const limit = Number(query(call).get('limit'));
      const remaining = Math.max(0, 23 - offset);
      return Array.from({ length: Math.min(limit, remaining) }, (_, i) => row(offset + i));
    });
    const rows = await new SupabaseFilingStore(client, 10).listCandidates({ limit: null });
    expect(rows).toHaveLength(23);
    expect(calls).toHaveLength(3);
  });

  it('writes through the function, with what it read to compare and what to take back', async () => {
    const { calls, client } = recordedClient(() => ['mission', 'cleared:donate_url']);
    const written = await new SupabaseFilingStore(client).apply(
      'id-7',
      PATCH,
      { a: 1 },
      ['youth'],
      ['donate_url'],
    );
    expect(written).toEqual(['mission', 'cleared:donate_url']);
    expect(calls).toHaveLength(1);
    expect(calls[0]?.method).toBe('POST');
    expect(new URL(calls[0]!.url).pathname).toBe('/rest/v1/rpc/apply_filing_enrichment');
    expect(calls[0]?.body).toEqual({
      p_org_id: 'id-7',
      p_patch: PATCH,
      p_expected_vector: { a: 1 },
      p_expected_cause_areas: ['youth'],
      p_clear: ['donate_url'],
    });
  });

  function droppingClient(failures: number) {
    let calls = 0;
    const client = createClient<Database>('https://example.supabase.co', 'service-role-key', {
      global: {
        fetch: (async () => {
          calls += 1;
          if (calls <= failures) throw new TypeError('fetch failed');
          return new Response(JSON.stringify(['mission']), {
            status: 200,
            headers: { 'content-type': 'application/json' },
          });
        }) as unknown as typeof fetch,
      },
      auth: { autoRefreshToken: false, persistSession: false, detectSessionInUrl: false },
    });
    return { client, calls: () => calls };
  }

  it('tries a write again when the connection drops', async () => {
    const { client, calls } = droppingClient(3);
    const store = new SupabaseFilingStore(client, 10, () => 0);
    await expect(store.apply('id-7', PATCH, null, [], [])).resolves.toEqual(['mission']);
    expect(calls()).toBe(4);
  });

  it('gives up on a write after five dropped connections', async () => {
    const { client, calls } = droppingClient(99);
    const store = new SupabaseFilingStore(client, 10, () => 0);
    await expect(store.apply('id-7', PATCH, null, [], [])).rejects.toThrow('fetch failed');
    expect(calls()).toBe(5);
  });

  it('does not repeat a write the database refused', async () => {
    const { calls, client } = recordedClient(
      () => ({ code: '23514', message: 'violates check constraint' }),
      () => 400,
    );
    const store = new SupabaseFilingStore(client, 10, () => 0);
    await expect(store.apply('id-7', PATCH, null, [], [])).rejects.toThrow('violates check');
    expect(calls).toHaveLength(1);
  });

  it('sends a null for a stored vector that is not there', async () => {
    const { calls, client } = recordedClient(() => []);
    await new SupabaseFilingStore(client).apply('id-7', PATCH, undefined, [], []);
    expect((calls[0]?.body as { p_expected_vector: unknown }).p_expected_vector).toBeNull();
  });

  it.each(['PGRST202', 'PGRST204', '42883', '42703'])(
    'reads error %s as the missing migration',
    async (code) => {
      const { client } = recordedClient(
        () => ({ code, message: 'not there' }),
        () => 404,
      );
      await expect(
        new SupabaseFilingStore(client).apply('id-7', PATCH, null, [], []),
      ).rejects.toThrow(MissingMigrationError);
    },
  );

  it('reports any other failure by organization', async () => {
    const { client } = recordedClient(
      () => ({ code: '55P03', message: 'row is locked' }),
      () => 409,
    );
    await expect(
      new SupabaseFilingStore(client).apply('id-7', PATCH, null, [], []),
    ).rejects.toThrow(/Updating organization id-7 failed: row is locked/);
  });

  it('asks the function about an organization that does not exist, to see that it is there', async () => {
    const { calls, client } = recordedClient(() => []);
    await new SupabaseFilingStore(client).assertMigrationApplied();
    expect(calls).toHaveLength(1);
    expect(calls[0]?.body).toEqual({
      p_org_id: '00000000-0000-0000-0000-000000000000',
      p_patch: { filings_checked_at: new Date(0).toISOString() },
      p_expected_vector: null,
      p_expected_cause_areas: [],
      p_clear: [],
    });

    const { client: without } = recordedClient(
      () => ({ code: 'PGRST202', message: 'not there' }),
      () => 404,
    );
    await expect(new SupabaseFilingStore(without).assertMigrationApplied()).rejects.toThrow(
      FILING_MIGRATION_FILE,
    );
  });

  it('writes the run to import_logs and reports a failure', async () => {
    const { calls, client } = recordedClient(() => null);
    const log = { source: 'irs_filings', counts: { examined: 1 }, note: 'A run' };
    await new SupabaseFilingStore(client).insertRunLog(log);
    expect(new URL(calls[0]!.url).pathname).toBe('/rest/v1/import_logs');
    expect(calls[0]?.method).toBe('POST');
    expect(calls[0]?.body).toEqual(log);

    const { client: failing } = recordedClient(
      () => ({ message: 'no table' }),
      () => 500,
    );
    await expect(new SupabaseFilingStore(failing).insertRunLog(log)).rejects.toThrow(
      /Writing import_logs failed: no table/,
    );
  });
});

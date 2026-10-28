import { createClient } from '@supabase/supabase-js';
import { describe, expect, it, vi } from 'vitest';
import type { Database } from '@/lib/supabase/database.types';
import {
  main,
  parseEnrichArgs,
  SupabaseEnrichmentStore,
  TERMS_UNCONFIRMED_MESSAGE,
  USAGE,
} from './enrich-propublica';

describe('parseEnrichArgs', () => {
  it('defaults to a full run with the terms unconfirmed', () => {
    expect(parseEnrichArgs([])).toEqual({
      dryRun: false,
      limit: null,
      offset: 0,
      termsConfirmed: false,
      help: false,
    });
  });

  it('reads every flag', () => {
    expect(
      parseEnrichArgs(['--terms-confirmed', '--dry-run', '--limit', '20', '--offset=1000']),
    ).toEqual({
      dryRun: true,
      limit: 20,
      offset: 1000,
      termsConfirmed: true,
      help: false,
    });
    expect(parseEnrichArgs(['--help']).help).toBe(true);
  });

  it('rejects a flag it does not know or a number it cannot read', () => {
    expect(() => parseEnrichArgs(['--fresh'])).toThrow(/Unknown argument: --fresh/);
    expect(() => parseEnrichArgs(['--limit', 'ten'])).toThrow(/--limit needs a whole number/);
    expect(() => parseEnrichArgs(['--offset', '-1'])).toThrow(/--offset needs a whole number/);
  });

  it('describes the flags in the usage text without an em dash', () => {
    for (const flag of ['--terms-confirmed', '--dry-run', '--limit', '--offset']) {
      expect(USAGE).toContain(flag);
    }
    expect(USAGE).not.toContain(String.fromCharCode(0x2014));
  });
});

describe('main', () => {
  it('refuses to call the ProPublica API until the terms are confirmed, in every mode', async () => {
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    expect(await main([])).toBe(2);
    expect(await main(['--dry-run', '--limit', '1'])).toBe(2);
    expect(errorSpy).toHaveBeenCalledTimes(2);
    expect(errorSpy).toHaveBeenCalledWith(TERMS_UNCONFIRMED_MESSAGE);
    expect(TERMS_UNCONFIRMED_MESSAGE).toContain('[CONFIRM]');
    expect(TERMS_UNCONFIRMED_MESSAGE).toContain('--terms-confirmed');
    errorSpy.mockRestore();
  });

  it('prints the usage on --help', async () => {
    const logSpy = vi.spyOn(console, 'log').mockImplementation(() => {});
    expect(await main(['--help'])).toBe(0);
    expect(logSpy).toHaveBeenCalledWith(USAGE);
    logSpy.mockRestore();
  });
});

// ---------------------------------------------------------------------------
// SupabaseEnrichmentStore on a recorded fetch
// ---------------------------------------------------------------------------

interface RecordedCall {
  method: string;
  url: string;
  body: unknown;
}

function recordedClient(respond: (call: RecordedCall) => unknown) {
  const calls: RecordedCall[] = [];
  const fetchImpl = (async (input: string | URL | Request, init?: RequestInit) => {
    const call: RecordedCall = {
      method: init?.method ?? 'GET',
      url: String(input),
      body: typeof init?.body === 'string' ? JSON.parse(init.body) : null,
    };
    calls.push(call);
    return new Response(JSON.stringify(respond(call)), {
      status: 200,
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

function candidate(i: number) {
  return {
    id: `id-${i}`,
    ein: String(100000000 + i),
    name: `Organization ${i}`,
    revenue_amount: null,
    revenue_tax_period: null,
    revenue_source: 'irs_bmf',
    propublica_checked_at: null,
  };
}

describe('SupabaseEnrichmentStore', () => {
  const CHECKED_BEFORE = '2026-09-27T12:00:00.000Z';

  it('lists active, unchecked organizations newest ruling first, paging up to the limit', async () => {
    const { calls, client } = recordedClient((call) => {
      const offset = Number(query(call).get('offset'));
      const limit = Number(query(call).get('limit'));
      return Array.from({ length: limit }, (_, i) => candidate(offset + i));
    });
    const store = new SupabaseEnrichmentStore(client, 10);
    const rows = await store.listCandidates({
      checkedBefore: CHECKED_BEFORE,
      offset: 5,
      limit: 25,
    });

    expect(rows).toHaveLength(25);
    expect(rows[0].ein).toBe('100000005');
    expect(calls.map((c) => [query(c).get('offset'), query(c).get('limit')])).toEqual([
      ['5', '10'],
      ['15', '10'],
      ['25', '5'],
    ]);
    const first = query(calls[0]);
    expect(calls[0].method).toBe('GET');
    expect(new URL(calls[0].url).pathname).toBe('/rest/v1/organizations');
    expect(first.get('select')).toBe(
      'id,ein,name,revenue_amount,revenue_tax_period,revenue_source,propublica_checked_at',
    );
    expect(first.get('irs_status')).toBe('eq.active');
    expect(first.get('or')).toBe(
      `(propublica_checked_at.is.null,propublica_checked_at.lt.${CHECKED_BEFORE})`,
    );
    expect(first.get('order')).toBe('ruling_year.desc.nullslast,ein.asc');
  });

  it('reads every remaining row without a limit and stops at a short page', async () => {
    const { calls, client } = recordedClient((call) => {
      const offset = Number(query(call).get('offset'));
      const limit = Number(query(call).get('limit'));
      const remaining = Math.max(0, 23 - offset);
      return Array.from({ length: Math.min(limit, remaining) }, (_, i) => candidate(offset + i));
    });
    const store = new SupabaseEnrichmentStore(client, 10);
    const rows = await store.listCandidates({
      checkedBefore: CHECKED_BEFORE,
      offset: 0,
      limit: null,
    });
    expect(rows).toHaveLength(23);
    expect(calls).toHaveLength(3);
    expect(rows.at(-1)?.id).toBe('id-22');
  });

  it('writes one update per organization by id and reports a failure by id', async () => {
    const { calls, client } = recordedClient(() => []);
    const store = new SupabaseEnrichmentStore(client);
    await store.update('id-7', {
      propublica_checked_at: CHECKED_BEFORE,
      propublica_url: 'https://projects.propublica.org/nonprofits/organizations/100000007',
      revenue_amount: 48_000,
      revenue_band: 'Small organization',
      revenue_source: 'propublica',
      revenue_tax_period: '202306',
    });
    expect(calls).toHaveLength(1);
    expect(calls[0].method).toBe('PATCH');
    expect(query(calls[0]).get('id')).toBe('eq.id-7');
    expect(calls[0].body).toEqual({
      propublica_checked_at: CHECKED_BEFORE,
      propublica_url: 'https://projects.propublica.org/nonprofits/organizations/100000007',
      revenue_amount: 48_000,
      revenue_band: 'Small organization',
      revenue_source: 'propublica',
      revenue_tax_period: '202306',
    });

    const failing = createClient<Database>('https://example.supabase.co', 'k', {
      global: {
        fetch: (async () =>
          new Response(JSON.stringify({ message: 'row is locked' }), {
            status: 409,
            headers: { 'content-type': 'application/json' },
          })) as unknown as typeof fetch,
      },
      auth: { autoRefreshToken: false, persistSession: false, detectSessionInUrl: false },
    });
    await expect(
      new SupabaseEnrichmentStore(failing).update('id-7', {
        propublica_checked_at: CHECKED_BEFORE,
      }),
    ).rejects.toThrow(/Updating organization id-7 failed: row is locked/);
  });
});
